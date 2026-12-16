import test from 'node:test';
import assert from 'node:assert/strict';
import {
  estimateEnterpriseReadUnits,
  estimateEnterpriseWriteUnits,
  FIRESTORE_DAILY_CAPS,
  getClientApiUsageSnapshot,
  getPacificQuotaDateKey,
  getQuotaStatusLevel,
  registerFirestoreListener,
  resetClientApiUsage,
  subscribeClientApiUsage,
  trackDriveApiCall,
  trackFirestoreRead,
  trackFirestoreWrite,
  trackSheetsApiCall,
} from './apiUsageTracker';

test('estimateEnterpriseReadUnits computes min 1, doc count, and 4 KiB byte units', () => {
  assert.equal(estimateEnterpriseReadUnits(0, 0), 1);
  assert.equal(estimateEnterpriseReadUnits(5, 1024), 5);
  assert.equal(estimateEnterpriseReadUnits(1, 10_000), 3); // ceil(10000 / 4096) = 3
  assert.equal(estimateEnterpriseReadUnits(2, 500_000), 123); // large hero slide doc
});

test('estimateEnterpriseWriteUnits computes doc count and 1 KiB byte units', () => {
  assert.equal(estimateEnterpriseWriteUnits(1, 200), 1);
  assert.equal(estimateEnterpriseWriteUnits(3, 512), 3);
  assert.equal(estimateEnterpriseWriteUnits(1, 5_000), 5); // ceil(5000 / 1024) = 5
});

test('getQuotaStatusLevel classifies normal, watch, and critical thresholds', () => {
  assert.deepEqual(getQuotaStatusLevel(10_000, FIRESTORE_DAILY_CAPS.readUnits), {
    percent: 20,
    level: 'normal',
    label: 'Bình thường',
  });
  assert.deepEqual(getQuotaStatusLevel(35_000, FIRESTORE_DAILY_CAPS.readUnits), {
    percent: 70,
    level: 'watch',
    label: 'Cần theo dõi',
  });
  assert.deepEqual(getQuotaStatusLevel(45_000, FIRESTORE_DAILY_CAPS.readUnits), {
    percent: 90,
    level: 'critical',
    label: 'Gần chạm ngưỡng',
  });
});

test('getPacificQuotaDateKey returns YYYY-MM-DD formatted date', () => {
  const key = getPacificQuotaDateKey(new Date('2026-06-15T12:00:00Z'));
  assert.match(key, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(key, '2026-06-15');
});

test('registerFirestoreListener tracks initial read units, realtime update units, and unregister', () => {
  resetClientApiUsage();
  let notifications = 0;
  const unsub = subscribeClientApiUsage(() => {
    notifications += 1;
  });

  const handle = registerFirestoreListener({
    collection: 'tasks',
    scope: 'Toàn workspace',
    queryLimit: 250,
  });

  let snap = getClientApiUsageSnapshot();
  assert.equal(snap.activeListeners.length, 1);
  assert.equal(snap.activeListeners[0].collection, 'tasks');
  assert.equal(snap.activeListeners[0].queryLimit, 250);

  // First snapshot counts as estimatedReadUnits
  handle.onSnapshotData(12, 12 * 512);
  snap = getClientApiUsageSnapshot();
  assert.equal(snap.firestore.estimatedReadUnits, 12);
  assert.equal(snap.firestore.realtimeUpdateUnits, 0);
  assert.equal(snap.firestore.snapshotEvents, 1);
  assert.equal(snap.activeListeners[0].lastDocCount, 12);

  // Subsequent snapshot counts as realtimeUpdateUnits
  handle.onSnapshotData(13, 13 * 512);
  snap = getClientApiUsageSnapshot();
  assert.equal(snap.firestore.estimatedReadUnits, 12);
  assert.equal(snap.firestore.realtimeUpdateUnits, 13);
  assert.equal(snap.firestore.snapshotEvents, 2);

  handle.unregister();
  snap = getClientApiUsageSnapshot();
  assert.equal(snap.activeListeners.length, 0);
  assert.ok(notifications >= 3);

  unsub();
  resetClientApiUsage();
});

test('tracks one-time Firestore reads/writes, Drive folder cache hits, Sheets syncs, and reset', () => {
  resetClientApiUsage();

  trackFirestoreRead({
    collection: 'heroSlides',
    action: 'Tải danh sách ảnh bìa (1 lần)',
    docCount: 2,
    estimatedBytes: 16_384,
  });
  trackFirestoreWrite({
    collection: 'tasks',
    action: 'Lưu lô nhiệm vụ',
    kind: 'batch',
    docCount: 4,
    estimatedBytes: 4096,
  });
  trackDriveApiCall({
    kind: 'folder_verify',
    detail: 'Xác minh thư mục gốc',
  });
  trackDriveApiCall({
    kind: 'folder_cache_hit',
    detail: 'Trúng cache',
  });
  trackDriveApiCall({
    kind: 'upload_doc',
    bytes: 2 * 1024 * 1024,
    detail: 'cong-van.pdf',
  });
  trackSheetsApiCall({
    kind: 'sync',
    rowsSynced: 120,
    detail: 'Đồng bộ 3 trang tính',
  });

  const snap = getClientApiUsageSnapshot();
  assert.equal(snap.firestore.getCalls, 1);
  assert.equal(snap.firestore.estimatedReadUnits, 4); // 16384 / 4096 = 4
  assert.equal(snap.firestore.batchCommits, 1);
  assert.equal(snap.firestore.writeCalls, 4);
  assert.equal(snap.firestore.estimatedWriteUnits, 4);
  assert.equal(snap.drive.folderVerifyCalls, 1);
  assert.equal(snap.drive.folderVerifyCacheHits, 1);
  assert.equal(snap.drive.documentUploads, 1);
  assert.equal(snap.drive.totalBytesUploaded, 2 * 1024 * 1024);
  assert.equal(snap.sheets.syncCalls, 1);
  assert.equal(snap.sheets.totalRowsSynced, 120);
  assert.ok(snap.recentEvents.length >= 5);

  resetClientApiUsage();
  const cleared = getClientApiUsageSnapshot();
  assert.equal(cleared.firestore.getCalls, 0);
  assert.equal(cleared.drive.folderVerifyCacheHits, 0);
  assert.equal(cleared.sheets.totalRowsSynced, 0);
  assert.equal(cleared.recentEvents.length, 0);
});
