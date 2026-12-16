/**
 * 08_UserService.gs - User Account Directory CRUD & Role Assignments
 */

function listCentralUsers() {
  var ss = getCentralSpreadsheet();
  var rows = readSheetObjects(ss, CORE_SHEETS.USERS, false);
  return rows.map(function (u) {
    return {
      id: u.id,
      uid: u.uid,
      email: u.email,
      display_name: u.display_name,
      unit_id: u.unit_id,
      unit_name: u.unit_name,
      job_title: u.job_title,
      roles: safeJsonParseArray(u.roles_json, [u.primary_role || 'STAFF']),
      primary_role: u.primary_role,
      status: u.status,
      active: u.active === true || String(u.active).toLowerCase() === 'true',
      is_root_admin: u.is_root_admin === true || String(u.is_root_admin).toLowerCase() === 'true',
      last_login_at: u.last_login_at || '',
      updated_at: u.updated_at || ''
    };
  });
}

function createCentralUser(payload, actorEmail) {
  return withScriptLock(function () {
    var ss = getCentralSpreadsheet();
    var email = String(payload.email || '').trim().toLowerCase();
    if (!email) throw new Error('Thiếu email hoặc tên đăng nhập.');
    var existing = readSheetObjects(ss, CORE_SHEETS.USERS, false);
    for (var i = 0; i < existing.length; i++) {
      if (String(existing[i].email || '').trim().toLowerCase() === email) {
        throw new Error('Tài khoản đã tồn tại trong USERS.');
      }
    }
    var nowIso = new Date().toISOString();
    var roles = Array.isArray(payload.roles) && payload.roles.length > 0 ? payload.roles : [payload.primary_role || 'STAFF'];
    var id = Utilities.getUuid();
    var record = {
      id: id,
      uid: payload.uid || id,
      email: email,
      display_name: String(payload.display_name || email),
      password_hash: payload.password ? hashGasPassword(payload.password) : '',
      unit_id: String(payload.unit_id || ''),
      unit_name: String(payload.unit_name || ''),
      job_title: String(payload.job_title || ''),
      roles_json: JSON.stringify(roles),
      primary_role: String(roles[0] || 'STAFF'),
      status: payload.status || 'ACTIVE',
      active: payload.active !== false,
      is_root_admin: Boolean(payload.is_root_admin),
      last_login_at: '',
      note: String(payload.note || ''),
      created_at: nowIso,
      created_by: actorEmail || 'admin',
      updated_at: nowIso,
      updated_by: actorEmail || 'admin'
    };
    appendObjectRow(ss, CORE_SHEETS.USERS, record);
    logSystemEvent('INFO', 'USERS', 'createUser', email, 'Tạo tài khoản mới', 'SUCCESS', actorEmail);
    return { ok: true, id: id, email: email };
  });
}
