/**
 * 06_AuthService.gs - Salted Password Hashing, Session Tokens & Account Login
 */

function hashGasPassword(plainPassword, saltHex) {
  var salt = saltHex || Utilities.getUuid().replace(/-/g, '').slice(0, 24);
  var raw = salt + '::' + String(plainPassword || '');
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw, Utilities.Charset.UTF_8);
  var hex = digest.map(function (b) {
    var v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? '0' + v : v;
  }).join('');
  return 'sha256$' + salt + '$' + hex;
}

function verifyGasPassword(plainPassword, storedHash) {
  var parts = String(storedHash || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'sha256') return false;
  var computed = hashGasPassword(plainPassword, parts[1]);
  return computed === storedHash;
}

function loginGasUser(email, password) {
  var normalized = String(email || '').trim().toLowerCase();
  if (!normalized || !password) {
    throw new Error('Vui lòng nhập đầy đủ tài khoản và mật khẩu.');
  }
  var ss = getCentralSpreadsheet();
  var users = readSheetObjects(ss, CORE_SHEETS.USERS, false);
  var found = null;
  for (var i = 0; i < users.length; i++) {
    if (String(users[i].email || '').trim().toLowerCase() === normalized) {
      found = users[i];
      break;
    }
  }
  if (!found || !verifyGasPassword(password, found.password_hash)) {
    logSystemEvent('WARN', 'AUTH', 'login', normalized, 'Đăng nhập thất bại', 'DENIED');
    throw new Error('Tài khoản hoặc mật khẩu không chính xác.');
  }
  if (String(found.status || '').toUpperCase() !== 'ACTIVE' || String(found.active) === 'false') {
    throw new Error('Tài khoản đang bị khóa hoặc chờ kích hoạt.');
  }

  var token = Utilities.getUuid() + '-' + Utilities.getUuid();
  var sessionObj = {
    uid: found.uid || found.id,
    email: found.email,
    displayName: found.display_name,
    role: found.primary_role || 'STAFF',
    roles: safeJsonParseArray(found.roles_json, [found.primary_role || 'STAFF'])
  };
  CacheService.getScriptCache().put('SESSION_' + token, JSON.stringify(sessionObj), 21600);
  updateObjectRowById(ss, CORE_SHEETS.USERS, found.id, {
    last_login_at: new Date().toISOString()
  });
  logSystemEvent('INFO', 'AUTH', 'login', found.email, 'Đăng nhập thành công', 'SUCCESS');
  return { ok: true, token: token, user: sessionObj };
}

function verifyGasSessionToken(token) {
  if (!token) return null;
  try {
    var raw = CacheService.getScriptCache().get('SESSION_' + String(token));
    return raw ? JSON.parse(raw) : null;
  } catch (_ignored) {
    return null;
  }
}

function safeJsonParseArray(raw, fallback) {
  try {
    var parsed = JSON.parse(String(raw || ''));
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : fallback;
  } catch (_ignored) {
    return fallback;
  }
}
