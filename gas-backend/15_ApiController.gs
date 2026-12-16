/**
 * 15_ApiController.gs - Centralized Action Router & Authorization Gate
 */

function dispatchCentralApi(action, payload, ctx) {
  var actorEmail = (ctx && ctx.actorEmail) || 'system';
  var actorRole = (ctx && ctx.actorRole) || 'VIEWER';
  var isAdmin = actorRole === 'SUPER_ADMIN' || actorRole === 'ADMIN';

  switch (action) {
    case 'ping': {
      var ss = getCentralSpreadsheet();
      return {
        ok: true,
        spreadsheetId: ss.getId(),
        spreadsheetTitle: ss.getName(),
        tabs: ss.getSheets().map(function (s) { return s.getName(); }),
        schemaVersion: APP_CONFIG.SCHEMA_VERSION
      };
    }
    case 'readTab': {
      var tab = ensureSheetWithHeaders(getCentralSpreadsheet(), String(payload.tabName || 'Tai_khoan')).sheet;
      var lr = tab.getLastRow();
      var lc = tab.getLastColumn();
      return { ok: true, rows: lr > 0 && lc > 0 ? tab.getRange(1, 1, lr, lc).getDisplayValues() : [] };
    }
    case 'writeTab': {
      var target = ensureSheetWithHeaders(getCentralSpreadsheet(), String(payload.tabName || 'Tai_khoan')).sheet;
      writeRowsMatrix(target, payload.rows || []);
      return { ok: true };
    }
    case 'readTabs': {
      var ssRead = getCentralSpreadsheet();
      var tabsData = {};
      (payload.tabNames || []).forEach(function (name) {
        var s = ensureSheetWithHeaders(ssRead, String(name)).sheet;
        var r = s.getLastRow();
        var c = s.getLastColumn();
        tabsData[name] = r > 0 && c > 0 ? s.getRange(1, 1, r, c).getDisplayValues() : [];
      });
      return { ok: true, tabsData: tabsData };
    }
    case 'writeTabs': {
      var ssWrite = getCentralSpreadsheet();
      var map = payload.tabsData || {};
      Object.keys(map).forEach(function (name) {
        var s = ensureSheetWithHeaders(ssWrite, String(name)).sheet;
        writeRowsMatrix(s, map[name] || []);
      });
      return { ok: true };
    }
    case 'login':
      return loginGasUser(payload.email, payload.password);
    case 'systemOverview':
      return getSystemOverviewStats();
    case 'initDatabase':
      if (!isAdmin) throw new Error('Forbidden');
      return initDatabaseStructure(actorEmail);
    case 'validateDatabase':
      if (!isAdmin) throw new Error('Forbidden');
      return validateDatabaseStructure();
    case 'querySheetTable':
      return querySheetTable(payload.sheetName, payload);
    case 'driveEnsurePublicFolder':
      if (!isAdmin) throw new Error('Forbidden');
      return ensurePublicDriveFolders(payload, actorEmail);
    case 'driveListFiles':
      return listPublicDriveFolderFiles(payload.folderId);
    case 'driveDeleteFile':
      return deletePublicDriveFileById(payload.fileId, actorEmail);
    case 'drivePing':
      return testDriveFolderAccess(payload.folderId);
    case 'driveEnsureTree':
      if (!isAdmin) throw new Error('Forbidden');
      return ensureCentralDriveTree(actorEmail);
    case 'driveBrowse':
      return browseDriveTree(payload.folderId);
    case 'driveUploadFile':
      return uploadCentralDriveFile(payload, actorEmail);
    case 'driveDownloadFile':
      return downloadCentralDriveFile(payload.fileId);
    case 'driveMoveFile':
      if (!isAdmin) throw new Error('Forbidden');
      return moveCentralDriveFile(payload.fileId, payload.targetFolderId, actorEmail);
    case 'driveSoftDeleteFile':
      if (!isAdmin) throw new Error('Forbidden');
      return softDeleteCentralDriveFile(payload.fileId, actorEmail);
    case 'driveRestoreFile':
      if (!isAdmin) throw new Error('Forbidden');
      return restoreCentralDriveFile(payload.fileId, payload.targetFolderId, actorEmail);
    case 'listModules':
      return { ok: true, modules: listModules() };
    case 'saveModule':
      if (!isAdmin) throw new Error('Forbidden');
      return createOrUpdateModule(payload, actorEmail);
    case 'getPermissionsMatrix':
      return getPermissionsMatrix();
    case 'updatePermissionRule':
      return updateModulePermissionRule(payload, actorEmail, actorRole);
    case 'listUsers':
      if (!isAdmin) throw new Error('Forbidden');
      return { ok: true, users: listCentralUsers() };
    case 'createUser':
      if (!isAdmin) throw new Error('Forbidden');
      return createCentralUser(payload, actorEmail);
    case 'createBackup':
      if (!isAdmin) throw new Error('Forbidden');
      return createCentralBackup(payload.backupType, payload.triggerMode, actorEmail);
    case 'validateBackup':
      if (!isAdmin) throw new Error('Forbidden');
      return validateCentralBackupFile(payload.fileId);
    case 'restoreBackup':
      if (!isAdmin) throw new Error('Forbidden');
      return restoreCentralBackupFile(payload.fileId, payload.confirmRestore, actorEmail);
    case 'configureBackupSchedule':
      if (!isAdmin) throw new Error('Forbidden');
      return configureBackupScheduleTrigger(payload.frequency);
    case 'queryLogs':
      if (!isAdmin) throw new Error('Forbidden');
      return querySystemLogs(payload);
    case 'saveStorageIds':
      if (!isAdmin) throw new Error('Forbidden');
      return saveStorageIdsWithConfirmation(payload, actorEmail);
    default:
      throw new Error('Action không được hỗ trợ: ' + action);
  }
}

function writeRowsMatrix(sheet, rows) {
  sheet.clearContents();
  if (!Array.isArray(rows) || rows.length === 0) return;
  var maxCols = 1;
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].length > maxCols) maxCols = rows[i].length;
  }
  var normalized = rows.map(function (r) {
    var copy = r.slice();
    while (copy.length < maxCols) copy.push('');
    return copy;
  });
  sheet.getRange(1, 1, normalized.length, maxCols).setValues(normalized);
  sheet.setFrozenRows(1);
}
