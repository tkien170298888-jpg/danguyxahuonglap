import test from 'node:test';
import assert from 'node:assert/strict';
import { formatUserFacingError } from './errorFormat';

test('formatUserFacingError translates JSON Firestore permission-denied errors', () => {
  const payload = JSON.stringify({
    error: 'Missing or insufficient permissions.',
    operationType: 'update',
    path: 'tasks/task_123',
  });
  const msg = formatUserFacingError(new Error(payload));
  assert.match(msg, /không đủ quyền/i);
});

test('formatUserFacingError translates JSON Firestore unavailable errors', () => {
  const payload = JSON.stringify({
    error: 'The service is currently unavailable.',
    operationType: 'write',
    path: 'targets/tg_1',
  });
  const msg = formatUserFacingError(new Error(payload));
  assert.match(msg, /gián đoạn/i);
});

test('formatUserFacingError preserves plain Vietnamese messages and falls back on empty input', () => {
  assert.equal(
    formatUserFacingError(new Error('Mã nhiệm vụ đã tồn tại.')),
    'Mã nhiệm vụ đã tồn tại.'
  );
  assert.equal(
    formatUserFacingError(null, 'Lỗi mặc định'),
    'Lỗi mặc định'
  );
});

test('formatUserFacingError translates session, permission, and network errors cleanly', () => {
  const unauthJson = formatUserFacingError(
    new Error(JSON.stringify({ error: 'Unauthenticated session token.' }))
  );
  assert.match(unauthJson, /Phiên đăng nhập đã hết hạn/i);

  const networkMsg = formatUserFacingError(new Error('Failed to fetch /api/auth/login'));
  assert.match(networkMsg, /Không thể kết nối máy chủ/i);
});
