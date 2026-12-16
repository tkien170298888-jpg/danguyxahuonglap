import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyEmailPasswordAuthError,
  classifyGoogleAuthError,
  extractFirebaseAuthCode,
} from './authError';

test('extractFirebaseAuthCode extracts code property or regex match from Error messages', () => {
  assert.equal(
    extractFirebaseAuthCode({ code: 'auth/unauthorized-domain', message: 'Domain not allowed' }),
    'auth/unauthorized-domain'
  );
  assert.equal(
    extractFirebaseAuthCode(new Error('Firebase: Error (auth/popup-blocked).')),
    'auth/popup-blocked'
  );
  assert.equal(extractFirebaseAuthCode(new Error('Plain failure')), '');
  assert.equal(extractFirebaseAuthCode(null), '');
});

test('classifyGoogleAuthError identifies auth/unauthorized-domain with exact hostname and projectId (never blames popup)', () => {
  const result = classifyGoogleAuthError(
    { code: 'auth/unauthorized-domain' },
    { hostname: 'danguyxahuonglap-abc.run.app', projectId: 'oceanic-list-098sv' }
  );
  assert.equal(result.category, 'unauthorized_domain');
  assert.equal(result.shouldAutoFallbackRedirect, false);
  assert.equal(result.shouldOfferRedirect, false);
  assert.equal(result.isUserCancelled, false);
  assert.ok(result.message.includes('danguyxahuonglap-abc.run.app'));
  assert.ok(result.message.includes('oceanic-list-098sv'));
  assert.ok(!result.message.includes('cửa sổ bật lên'));
});

test('classifyGoogleAuthError triggers auto-redirect on auth/popup-blocked in top-level window and manual redirect option in iframe', () => {
  const topLevel = classifyGoogleAuthError(
    { code: 'auth/popup-blocked' },
    { isEmbedded: false }
  );
  assert.equal(topLevel.category, 'popup_blocked');
  assert.equal(topLevel.shouldAutoFallbackRedirect, true);
  assert.equal(topLevel.shouldOfferRedirect, true);
  assert.equal(topLevel.isUserCancelled, false);

  const embedded = classifyGoogleAuthError(
    { code: 'auth/popup-blocked' },
    { isEmbedded: true }
  );
  assert.equal(embedded.category, 'popup_blocked');
  assert.equal(embedded.shouldAutoFallbackRedirect, false);
  assert.equal(embedded.shouldOfferRedirect, true);
});

test('classifyGoogleAuthError distinguishes user cancellation (popup-closed-by-user) from popup blocking', () => {
  const closed = classifyGoogleAuthError({ code: 'auth/popup-closed-by-user' });
  assert.equal(closed.category, 'popup_closed');
  assert.equal(closed.isUserCancelled, true);
  assert.equal(closed.shouldAutoFallbackRedirect, false);
  assert.equal(closed.shouldOfferRedirect, false);
  assert.ok(!closed.message.includes('chặn cửa sổ bật lên'));

  const cancelled = classifyGoogleAuthError({ code: 'auth/cancelled-popup-request' });
  assert.equal(cancelled.category, 'popup_cancelled');
  assert.equal(cancelled.isUserCancelled, true);
  assert.equal(cancelled.shouldAutoFallbackRedirect, false);
});

test('classifyGoogleAuthError classifies network, disabled account, storage blocked, and unknown errors accurately', () => {
  const network = classifyGoogleAuthError({ code: 'auth/network-request-failed' });
  assert.equal(network.category, 'network');
  assert.ok(!network.message.includes('cửa sổ bật lên'));

  const disabled = classifyGoogleAuthError({ code: 'auth/user-disabled' });
  assert.equal(disabled.category, 'access_denied');
  assert.ok(disabled.message.includes('vô hiệu hóa'));

  const storage = classifyGoogleAuthError({ code: 'auth/web-storage-unsupported' });
  assert.equal(storage.category, 'storage_blocked');
  assert.ok(storage.message.includes('Cookie'));

  const unknown = classifyGoogleAuthError({ code: 'auth/custom-weird-error' });
  assert.equal(unknown.category, 'unknown');
  assert.ok(unknown.message.includes('auth/custom-weird-error'));
  assert.ok(!unknown.message.includes('cửa sổ bật lên'));
});

test('classifyEmailPasswordAuthError uses anti-enumeration messages and guides Firebase Console setup', () => {
  const invalidLogin = classifyEmailPasswordAuthError(
    { code: 'auth/user-not-found' },
    { mode: 'login' }
  );
  const wrongPw = classifyEmailPasswordAuthError(
    { code: 'auth/wrong-password' },
    { mode: 'login' }
  );
  assert.equal(invalidLogin.category, 'invalid_credentials');
  assert.equal(invalidLogin.message, wrongPw.message);

  const disabled = classifyEmailPasswordAuthError(
    { code: 'auth/operation-not-allowed' },
    { mode: 'register', projectId: 'demo-proj' }
  );
  assert.equal(disabled.category, 'provider_disabled');
  assert.ok(disabled.message.includes('Email/Password'));
  assert.ok(disabled.message.includes('demo-proj'));

  const weak = classifyEmailPasswordAuthError(
    { code: 'auth/weak-password' },
    { mode: 'register' }
  );
  assert.equal(weak.category, 'weak_password');

  const inUse = classifyEmailPasswordAuthError(
    { code: 'auth/email-already-in-use' },
    { mode: 'register' }
  );
  assert.equal(inUse.category, 'email_in_use');
});
