/**
 * 14_SystemService.gs - Overview Telemetry, Config Migration & System Policies
 */

function getSystemOverviewStats() {
  var ss = getCentralSpreadsheet();
  var sheets = ss.getSheets();
  var totalRecords = 0;
  var sheetStats = [];
  sheets.forEach(function (s) {
    var count = Math.max(0, s.getLastRow() - 1);
    totalRecords += count;
    sheetStats.push({ name: s.getName(), recordCount: count });
  });

  var files = readSheetObjects(ss, CORE_SHEETS.FILE_METADATA, false).filter(function (f) {
    return String(f.status || '').toUpperCase() !== 'DELETED';
  });
  var totalBytes = files.reduce(function (acc, f) { return acc + Number(f.size_bytes || 0); }, 0);
  var backups = readSheetObjects(ss, CORE_SHEETS.BACKUP_LOGS, false);
  var lastBackup = backups.length > 0 ? backups[backups.length - 1] : null;
  var rootFolderId = getConfiguredRootFolderId();

  return {
    ok: true,
    schemaVersion: APP_CONFIG.SCHEMA_VERSION,
    spreadsheetId: ss.getId(),
    spreadsheetTitle: ss.getName(),
    spreadsheetUrl: ss.getUrl(),
    sheetCount: sheets.length,
    totalRecords: totalRecords,
    sheetStats: sheetStats,
    driveConnected: Boolean(rootFolderId),
    rootFolderId: rootFolderId,
    totalFiles: files.length,
    totalStorageBytes: totalBytes,
    lastBackupAtIso: lastBackup ? lastBackup.created_at : ''
  };
}

function saveStorageIdsWithConfirmation(payload, actorEmail) {
  var nextSpreadsheetId = String(payload.spreadsheetId || '').trim();
  var nextRootFolderId = String(payload.rootFolderId || '').trim();
  var curSpreadsheetId = getConfiguredSpreadsheetId();
  var curRootFolderId = getConfiguredRootFolderId();

  if (
    ((nextSpreadsheetId && curSpreadsheetId && nextSpreadsheetId !== curSpreadsheetId) ||
      (nextRootFolderId && curRootFolderId && nextRootFolderId !== curRootFolderId)) &&
    !payload.confirmMigration
  ) {
    throw new Error('Cần xác nhận chuyển đổi Spreadsheet ID hoặc Root Folder ID để tránh mất liên kết dữ liệu.');
  }

  if (nextSpreadsheetId) {
    SpreadsheetApp.openById(nextSpreadsheetId);
    setScriptProp('CENTRAL_SPREADSHEET_ID', nextSpreadsheetId);
  }
  if (nextRootFolderId) {
    DriveApp.getFolderById(nextRootFolderId);
    setScriptProp('CENTRAL_ROOT_FOLDER_ID', nextRootFolderId);
  }
  logSystemEvent('WARN', 'STORAGE_CONFIG', 'saveStorageIds', nextSpreadsheetId || nextRootFolderId, 'Cập nhật ID lưu trữ trung tâm', 'SUCCESS', actorEmail);
  return { ok: true, spreadsheetId: getConfiguredSpreadsheetId(), rootFolderId: getConfiguredRootFolderId() };
}
