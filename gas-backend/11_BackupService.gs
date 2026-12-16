/**
 * 11_BackupService.gs - Database, File Metadata, Full Backup, Triggers & Restore
 */

function createCentralBackup(backupType, triggerMode, actorEmail) {
  return withScriptLock(function () {
    var ss = getCentralSpreadsheet();
    var type = String(backupType || 'DATABASE').toUpperCase();
    var mode = String(triggerMode || 'MANUAL').toUpperCase();
    var actor = actorEmail || 'system';
    var nowIso = new Date().toISOString();
    var stamp = Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'yyyyMMdd_HHmmss');

    var snapshot = {
      schemaVersion: APP_CONFIG.SCHEMA_VERSION,
      backupType: type,
      triggerMode: mode,
      spreadsheetId: ss.getId(),
      spreadsheetName: ss.getName(),
      createdAtIso: nowIso,
      createdBy: actor,
      sheets: {}
    };

    var totalRecords = 0;
    ss.getSheets().forEach(function (sheet) {
      var name = sheet.getName();
      if (type === 'FILES' && name !== CORE_SHEETS.FILE_METADATA) return;
      var lastRow = sheet.getLastRow();
      var lastCol = sheet.getLastColumn();
      if (lastRow > 0 && lastCol > 0) {
        var vals = sheet.getRange(1, 1, lastRow, lastCol).getValues();
        if (name === CORE_SHEETS.USERS && vals.length > 0) {
          var pwIdx = vals[0].indexOf('password_hash');
          if (pwIdx !== -1 && type !== 'FULL') {
            vals = vals.map(function (r, idx) {
              if (idx === 0) return r;
              var copy = r.slice();
              copy[pwIdx] = '[REDACTED_IN_PARTIAL_BACKUP]';
              return copy;
            });
          }
        }
        snapshot.sheets[name] = vals;
        totalRecords += Math.max(0, vals.length - 1);
      }
    });

    var jsonStr = JSON.stringify(snapshot);
    var subName = type === 'FILES' ? 'FILE_BACKUP' : (type === 'CONFIG' ? 'CONFIG_BACKUP' : 'DATABASE_BACKUP');
    var root = getConfiguredRootFolder();
    var backupRoot = getOrCreateChildFolder(root, DRIVE_TREE_SPEC.SYSTEM_BACKUP);
    var destFolder = getOrCreateChildFolder(backupRoot, subName);
    var fileName = 'BACKUP_' + type + '_' + stamp + '.json';
    var file = destFolder.createFile(fileName, jsonStr, MimeType.PLAIN_TEXT);

    var logEntry = {
      id: Utilities.getUuid(),
      backup_type: type,
      trigger_mode: mode,
      file_id: file.getId(),
      file_name: fileName,
      folder_id: destFolder.getId(),
      size_bytes: jsonStr.length,
      record_count: totalRecords,
      checksum: computeBytesSha256(Utilities.newBlob(jsonStr).getBytes()),
      status: 'SUCCESS',
      error_message: '',
      created_at: nowIso,
      created_by: actor,
      validated_at: nowIso
    };
    appendObjectRow(ss, CORE_SHEETS.BACKUP_LOGS, logEntry);
    logSystemEvent('INFO', 'BACKUP', 'createBackup', file.getId(), 'Tạo bản sao lưu ' + fileName, 'SUCCESS', actor);
    return { ok: true, backup: logEntry };
  });
}

function validateCentralBackupFile(fileId) {
  var file = DriveApp.getFileById(String(fileId));
  var parsed = JSON.parse(file.getBlob().getDataAsString('UTF-8'));
  var sheetKeys = parsed && parsed.sheets ? Object.keys(parsed.sheets) : [];
  if (sheetKeys.length === 0) throw new Error('Tệp sao lưu không chứa dữ liệu trang tính hợp lệ.');
  return {
    ok: true,
    fileId: file.getId(),
    fileName: file.getName(),
    schemaVersion: parsed.schemaVersion || '',
    sheetCount: sheetKeys.length,
    sheets: sheetKeys,
    createdAtIso: parsed.createdAtIso || ''
  };
}

function restoreCentralBackupFile(fileId, confirmRestore, actorEmail) {
  if (!confirmRestore) {
    throw new Error('Yêu cầu xác nhận trước khi khôi phục dữ liệu từ bản sao lưu.');
  }
  return withScriptLock(function () {
    var file = DriveApp.getFileById(String(fileId));
    var parsed = JSON.parse(file.getBlob().getDataAsString('UTF-8'));
    if (!parsed || !parsed.sheets) throw new Error('Bản sao lưu không hợp lệ.');
    var ss = getCentralSpreadsheet();
    var restoredSheets = [];

    Object.keys(parsed.sheets).forEach(function (tabName) {
      if (tabName === CORE_SHEETS.BACKUP_LOGS || tabName === CORE_SHEETS.ACTIVITY_LOGS) return;
      var rows = parsed.sheets[tabName];
      if (!Array.isArray(rows) || rows.length === 0) return;
      var sheet = ss.getSheetByName(tabName) || ss.insertSheet(tabName);
      sheet.clearContents();
      sheet.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
      sheet.setFrozenRows(1);
      restoredSheets.push(tabName);
    });

    invalidateSheetCache();
    logSystemEvent('WARN', 'BACKUP', 'restoreBackup', fileId, 'Khôi phục hệ thống từ ' + file.getName(), 'SUCCESS', actorEmail);
    return { ok: true, restoredSheets: restoredSheets };
  });
}

function configureBackupScheduleTrigger(frequency) {
  var triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(function (t) {
    if (t.getHandlerFunction() === 'runScheduledBackupJob') {
      ScriptApp.deleteTrigger(t);
    }
  });
  var mode = String(frequency || 'manual').toLowerCase();
  if (mode === 'daily') {
    ScriptApp.newTrigger('runScheduledBackupJob').timeBased().everyDays(1).atHour(2).create();
  } else if (mode === 'weekly') {
    ScriptApp.newTrigger('runScheduledBackupJob').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(2).create();
  } else if (mode === 'monthly') {
    ScriptApp.newTrigger('runScheduledBackupJob').timeBased().onMonthDay(1).atHour(2).create();
  }
  return { ok: true, frequency: mode };
}

function runScheduledBackupJob() {
  return createCentralBackup('FULL', 'SCHEDULED', 'scheduler');
}
