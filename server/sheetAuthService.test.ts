import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  bootstrapFirstAdmin,
  changeOwnPassword,
  clearSessionCookieHeader,
  createAccountByAdmin,
  deleteAccountByAdmin,
  ensureDefaultAdminAccount,
  formatSessionCookieHeader,
  getAuthBootstrapStatus,
  hashPassword,
  listDirectoryForAuthenticatedUser,
  listSheetUsersForAdmin,
  loginSheetAccount,
  loginWithFirebaseGoogle,
  registerSheetAccount,
  resetLoginRateLimiterForTest,
  setSheetAuthDataDirForTest,
  updateAccountByAdmin,
  verifyBearerOrCookieSession,
  verifyPassword,
  verifySessionToken,
} from './sheetAuthService.ts';
import { setFirebaseTokenVerifierForTest } from './firebaseTokenVerifier.ts';
import { ADMIN_EMAIL } from '../src/types/domain.ts';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'hl-sheet-auth-test-'));
}

test('scrypt password hashing & verification with constant-time compare', () => {
  const hash = hashPassword('MatKhauAnToan123');
  assert.ok(hash.startsWith('scrypt$'));
  assert.equal(verifyPassword('MatKhauAnToan123', hash), true);
  assert.equal(verifyPassword('SaiMatKhau', hash), false);
  assert.equal(verifyPassword('', hash), false);
  assert.equal(verifyPassword('MatKhauAnToan123', 'invalid-hash'), false);
});

test('first-run admin bootstrap claims root admin once and blocks second claim', async () => {
  const tmp = makeTempDir();
  setSheetAuthDataDirForTest(tmp);
  try {
    const statusBefore = await getAuthBootstrapStatus();
    assert.equal(statusBefore.needsFirstAdminSetup, true);
    assert.equal(statusBefore.activeAdminCount, 0);

    const claim = await bootstrapFirstAdmin({
      email: 'admin@huonglap.gov.vn',
      displayName: 'Quản trị viên Hệ thống',
      password: 'AdminPassword!99',
    });
    assert.equal(claim.user.email, 'admin@huonglap.gov.vn');
    assert.deepEqual(claim.user.roles, ['admin']);
    assert.equal(claim.user.isRootAdmin, true);
    assert.ok(claim.token.includes('.'));

    const statusAfter = await getAuthBootstrapStatus();
    assert.equal(statusAfter.needsFirstAdminSetup, false);
    assert.equal(statusAfter.activeAdminCount, 1);

    await assert.rejects(
      () =>
        bootstrapFirstAdmin({
          email: 'attacker@example.com',
          displayName: 'Kẻ tấn công',
          password: 'HackPassword123',
        }),
      /đã có Quản trị viên/
    );
  } finally {
    setSheetAuthDataDirForTest(null);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('self-registration saves pending account, admin grants multi-roles, and user logs in + changes password', async () => {
  const tmp = makeTempDir();
  setSheetAuthDataDirForTest(tmp);
  try {
    const adminClaim = await bootstrapFirstAdmin({
      email: 'quantri@huonglap.gov.vn',
      displayName: 'Quản trị viên',
      password: 'AdminPass#2026',
    });

    const reg = await registerSheetAccount({
      email: 'canbo1@huonglap.gov.vn',
      displayName: 'Lê Văn Cán Bộ',
      password: 'UserPass#2026',
      unitId: 'unit_xa_05',
      unitName: 'Phòng Kinh tế',
      jobTitle: 'Phó Trưởng phòng',
    });
    assert.equal(reg.status, 'pending');
    assert.equal(reg.active, false);
    assert.equal(reg.token, undefined);

    // Pending user cannot log in yet
    await assert.rejects(
      () =>
        loginSheetAccount({
          email: 'canbo1@huonglap.gov.vn',
          password: 'UserPass#2026',
        }),
      /Chờ cấp quyền/
    );

    const adminReq = {
      headers: { authorization: `Bearer ${adminClaim.token}` },
    };
    const listed = await listSheetUsersForAdmin(adminReq);
    assert.equal(listed.users.length, 2);
    // Ensure passwordHash is NEVER exposed
    assert.equal('passwordHash' in (listed.users[0] as unknown as Record<string, unknown>), false);

    // Admin approves pending user and assigns multiple roles
    const updated = await updateAccountByAdmin(adminReq, reg.user.uid, {
      roles: ['leader', 'unit_leader'],
      status: 'active',
    });
    assert.deepEqual(updated.user.roles, ['leader', 'unit_leader']);
    assert.equal(updated.user.active, true);

    // Approved user can now log in
    const login = await loginSheetAccount({
      email: 'canbo1@huonglap.gov.vn',
      password: 'UserPass#2026',
    });
    assert.equal(login.user.email, 'canbo1@huonglap.gov.vn');
    assert.deepEqual(login.user.roles, ['leader', 'unit_leader']);

    // Verify Bearer token hydration
    const userReq = { headers: { authorization: `Bearer ${login.token}` } };
    const hydrated = await verifyBearerOrCookieSession(userReq);
    assert.ok(hydrated);
    assert.equal(hydrated.uid, login.user.uid);

    // Non-admin leader can fetch non-PII directory (no email field)
    const dir = await listDirectoryForAuthenticatedUser(userReq);
    assert.equal(dir.length, 2);
    assert.equal('email' in (dir[0] as unknown as Record<string, unknown>), false);

    // User changes own password
    await changeOwnPassword(userReq, {
      currentPassword: 'UserPass#2026',
      newPassword: 'NewUserPass#2027',
    });
    await assert.rejects(
      () => loginSheetAccount({ email: 'canbo1@huonglap.gov.vn', password: 'UserPass#2026' }),
      /không chính xác/
    );
    const reLogin = await loginSheetAccount({
      email: 'canbo1@huonglap.gov.vn',
      password: 'NewUserPass#2027',
    });
    assert.equal(reLogin.user.uid, login.user.uid);

    // Root admin cannot be locked, demoted, or deleted; non-root can be deleted
    await assert.rejects(
      () => updateAccountByAdmin(adminReq, adminClaim.user.uid, { active: false }),
      /Quản trị gốc/
    );
    await assert.rejects(
      () => deleteAccountByAdmin(adminReq, adminClaim.user.uid),
      /Quản trị gốc/
    );

    // Admin creates & deletes another user
    const createdExtra = await createAccountByAdmin(adminReq, {
      email: 'tamthoi@huonglap.gov.vn',
      displayName: 'Nhân sự tạm thời',
      password: 'TempUser#99',
      roles: ['member'],
      status: 'active',
    });
    const deletedRes = await deleteAccountByAdmin(adminReq, createdExtra.user.uid);
    assert.equal(deletedRes.ok, true);
  } finally {
    setSheetAuthDataDirForTest(null);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('session cookie formatting sets Partitioned on HTTPS and respects persistent vs session-only rememberMe', () => {
  const httpsReq = { headers: { 'x-forwarded-proto': 'https' } };
  const httpReq = { headers: {} };

  const persistentHttps = formatSessionCookieHeader('tok.123', httpsReq, true);
  assert.match(persistentHttps, /HttpOnly/);
  assert.match(persistentHttps, /Max-Age=604800/);
  assert.match(persistentHttps, /SameSite=None/);
  assert.match(persistentHttps, /Secure/);
  assert.match(persistentHttps, /Partitioned/);

  const sessionOnlyHttps = formatSessionCookieHeader('tok.123', httpsReq, false);
  assert.doesNotMatch(sessionOnlyHttps, /Max-Age=/);
  assert.match(sessionOnlyHttps, /Partitioned/);

  const localHttp = formatSessionCookieHeader('tok.123', httpReq, false);
  assert.match(localHttp, /SameSite=Lax/);
  assert.doesNotMatch(localHttp, /Secure/);
  assert.doesNotMatch(localHttp, /Max-Age=/);

  const clearedHttps = clearSessionCookieHeader(httpsReq);
  assert.match(clearedHttps, /Max-Age=0/);
  assert.match(clearedHttps, /Partitioned/);
});

test('login supports username fallback, rememberMe TTL differences, and blocks brute force after 10 failures', async () => {
  const tmp = makeTempDir();
  setSheetAuthDataDirForTest(tmp);
  resetLoginRateLimiterForTest();
  try {
    await bootstrapFirstAdmin({
      email: 'canbo_quantri',
      displayName: 'Cán bộ Quản trị',
      password: 'ValidPass#2026',
    });

    const shortLogin = await loginSheetAccount(
      { username: 'canbo_quantri', password: 'ValidPass#2026', rememberMe: false },
      '10.0.0.5'
    );
    assert.equal(shortLogin.rememberMe, false);
    const shortPayload = verifySessionToken(shortLogin.token);
    assert.ok(shortPayload);
    assert.equal(shortPayload.exp - shortPayload.iat, 24 * 60 * 60);

    const longLogin = await loginSheetAccount(
      { identifier: 'canbo_quantri', password: 'ValidPass#2026', rememberMe: true },
      '10.0.0.5'
    );
    assert.equal(longLogin.rememberMe, true);
    const longPayload = verifySessionToken(longLogin.token);
    assert.ok(longPayload);
    assert.equal(longPayload.exp - longPayload.iat, 7 * 24 * 60 * 60);

    for (let i = 0; i < 10; i++) {
      await assert.rejects(
        () =>
          loginSheetAccount(
            { email: 'canbo_quantri', password: 'WrongPassword!' },
            '10.0.0.5'
          ),
        (err: unknown) =>
          err instanceof Error &&
          'statusCode' in err &&
          (err as { statusCode: number }).statusCode === 401
      );
    }

    await assert.rejects(
      () =>
        loginSheetAccount(
          { email: 'canbo_quantri', password: 'ValidPass#2026' },
          '10.0.0.5'
        ),
      (err: unknown) =>
        err instanceof Error &&
        'statusCode' in err &&
        (err as { statusCode: number }).statusCode === 429
    );

    resetLoginRateLimiterForTest();
    const recovered = await loginSheetAccount(
      { email: 'canbo_quantri', password: 'ValidPass#2026' },
      '10.0.0.5'
    );
    assert.equal(recovered.user.email, 'canbo_quantri');
  } finally {
    resetLoginRateLimiterForTest();
    setSheetAuthDataDirForTest(null);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('ensureDefaultAdminAccount seeds active root admin (admin/123456) and preserves custom passwords', async () => {
  const tmp = makeTempDir();
  setSheetAuthDataDirForTest(tmp);
  resetLoginRateLimiterForTest();
  try {
    const first = ensureDefaultAdminAccount();
    assert.equal(first.created, true);
    assert.equal(first.email, 'admin');

    const status = await getAuthBootstrapStatus();
    assert.equal(status.needsFirstAdminSetup, false);
    assert.equal(status.activeAdminCount, 1);

    const login = await loginSheetAccount({ email: 'admin', password: '123456' });
    assert.equal(login.user.email, 'admin');
    assert.deepEqual(login.user.roles, ['admin']);
    assert.equal(login.user.isRootAdmin, true);
    assert.equal(login.user.active, true);
    assert.equal(login.user.unitId, 'unit_xa_03');

    // Change password and ensure repeated seed does NOT overwrite it
    await changeOwnPassword(
      { headers: { authorization: `Bearer ${login.token}` } },
      { currentPassword: '123456', newPassword: 'CustomAdmin#2026' }
    );
    const second = ensureDefaultAdminAccount();
    assert.equal(second.created, false);
    assert.equal(second.updated, false);

    const relogin = await loginSheetAccount({
      email: 'admin',
      password: 'CustomAdmin#2026',
    });
    assert.equal(relogin.user.email, 'admin');
  } finally {
    resetLoginRateLimiterForTest();
    setSheetAuthDataDirForTest(null);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('loginWithFirebaseGoogle auto-activates owner admin email, queues new users pending, approves, and blocks locked users', async () => {
  const tmp = makeTempDir();
  setSheetAuthDataDirForTest(tmp);
  resetLoginRateLimiterForTest();
  try {
    ensureDefaultAdminAccount();

    const fakeToken = 'firebase_google_id_token_'.padEnd(64, 'x');

    // 1. Owner admin email auto-activates with google.com provider
    setFirebaseTokenVerifierForTest(async () => ({
      uid: 'fb_owner_1',
      email: ADMIN_EMAIL,
      emailVerified: true,
      displayName: 'Quản trị Google',
      photoURL: '',
      providerId: 'google.com',
    }));

    const ownerLogin = await loginWithFirebaseGoogle({
      idToken: fakeToken,
      rememberMe: true,
    });
    assert.equal(ownerLogin.active, true);
    assert.equal(ownerLogin.status, 'active');
    assert.ok(ownerLogin.token);
    assert.equal(ownerLogin.user.providerId, 'google.com');
    assert.deepEqual(ownerLogin.user.roles, ['admin']);

    const hydratedOwner = await verifyBearerOrCookieSession({
      headers: { authorization: `Bearer ${ownerLogin.token}` },
    });
    assert.ok(hydratedOwner);
    assert.equal(hydratedOwner.providerId, 'google.com');

    // 2. Non-admin new Google user is registered as pending without session token
    setFirebaseTokenVerifierForTest(async () => ({
      uid: 'fb_staff_1',
      email: 'canbo.google@gmail.com',
      emailVerified: true,
      displayName: 'Trần Văn Google',
      photoURL: '',
      providerId: 'google.com',
    }));

    const pendingRes = await loginWithFirebaseGoogle({ idToken: fakeToken });
    assert.equal(pendingRes.active, false);
    assert.equal(pendingRes.status, 'pending');
    assert.equal(pendingRes.token, undefined);

    // 3. Admin activates the Google user -> subsequent Google login succeeds
    const adminReq = { headers: { authorization: `Bearer ${ownerLogin.token}` } };
    await updateAccountByAdmin(adminReq, pendingRes.user.uid, {
      roles: ['unit_leader'],
      unitId: 'unit_xa_05',
      unitName: 'Phòng Kinh tế',
      status: 'active',
    });

    const approvedLogin = await loginWithFirebaseGoogle({ idToken: fakeToken });
    assert.equal(approvedLogin.active, true);
    assert.equal(approvedLogin.status, 'active');
    assert.ok(approvedLogin.token);
    assert.deepEqual(approvedLogin.user.roles, ['unit_leader']);
    assert.equal(approvedLogin.user.providerId, 'google.com');

    // 4. Locking the Google user blocks subsequent Google sign-in with 403
    await updateAccountByAdmin(adminReq, pendingRes.user.uid, {
      status: 'locked',
    });
    await assert.rejects(
      () => loginWithFirebaseGoogle({ idToken: fakeToken }),
      (err: unknown) =>
        err instanceof Error &&
        'statusCode' in err &&
        (err as { statusCode: number }).statusCode === 403
    );

    // 5. Invalid Firebase token fails cleanly with 401
    setFirebaseTokenVerifierForTest(async () => {
      throw new Error('Token Firebase không hợp lệ.');
    });
    await assert.rejects(
      () => loginWithFirebaseGoogle({ idToken: fakeToken }),
      (err: unknown) =>
        err instanceof Error &&
        'statusCode' in err &&
        (err as { statusCode: number }).statusCode === 401
    );
  } finally {
    setFirebaseTokenVerifierForTest(null);
    resetLoginRateLimiterForTest();
    setSheetAuthDataDirForTest(null);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});


