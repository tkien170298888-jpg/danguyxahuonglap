import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatBytesCompact,
  formatTimestampVi,
  getConnectionStatusMeta,
} from './StorageUtils.ts';

test('formatBytesCompact formats 0, bytes, KB, MB, and GB accurately', () => {
  assert.equal(formatBytesCompact(0), '0 B');
  assert.equal(formatBytesCompact(-10), '0 B');
  assert.equal(formatBytesCompact(512), '512 B');
  assert.equal(formatBytesCompact(1536), '1.5 KB');
  assert.equal(formatBytesCompact(2 * 1024 * 1024), '2.00 MB');
  assert.equal(formatBytesCompact(3 * 1024 * 1024 * 1024), '3.00 GB');
});

test('formatTimestampVi handles empty, invalid, and ISO timestamps', () => {
  assert.equal(formatTimestampVi(''), 'Chưa có');
  assert.equal(formatTimestampVi('not-a-date'), 'not-a-date');
  const formatted = formatTimestampVi('2026-12-13T10:30:00.000Z');
  assert.ok(formatted.length >= 10);
});

test('getConnectionStatusMeta maps all 5 honest connection states', () => {
  assert.equal(getConnectionStatusMeta('connected').label, 'Đã kết nối');
  assert.equal(getConnectionStatusMeta('connecting').label, 'Đang kiểm tra');
  assert.equal(getConnectionStatusMeta('disconnected').label, 'Chưa xác minh kết nối');
  assert.equal(getConnectionStatusMeta('error').label, 'Lỗi kết nối');
  assert.equal(getConnectionStatusMeta('unconfigured').label, 'Chưa cấu hình');
});
