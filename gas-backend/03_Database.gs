/**
 * 03_Database.gs - Google Sheets Central Database Initialization, Locking & Validation
 */

function getCentralSpreadsheet() {
  var configuredId = getConfiguredSpreadsheetId();
  if (configuredId) {
    return SpreadsheetApp.openById(configuredId);
  }
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) {
    throw new Error('Chưa cấu hình CENTRAL_SPREADSHEET_ID và không tìm thấy Spreadsheet đang mở.');
  }
  setScriptProp('CENTRAL_SPREADSHEET_ID', active.getId());
  return active;
}

function withScriptLock(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(APP_CONFIG.LOCK_WAIT_MS);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function ensureSheetWithHeaders(ss, sheetName, headers) {
  var sheet = ss.getSheetByName(sheetName);
  var created = false;
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    created = true;
  }
  var lastRow = sheet.getLastRow();
  if (lastRow === 0 && headers && headers.length > 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  } else if (headers && headers.length > 0 && sheet.getLastColumn() > 0) {
    var existingHeaders = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    var missing = [];
    for (var i = 0; i < headers.length; i++) {
      if (existingHeaders.indexOf(headers[i]) === -1) {
        missing.push(headers[i]);
      }
    }
    if (missing.length > 0) {
      var startCol = existingHeaders.length + 1;
      sheet.getRange(1, startCol, 1, missing.length).setValues([missing]);
      sheet.getRange(1, startCol, 1, missing.length).setFontWeight('bold');
    }
  }
  return { sheet: sheet, created: created };
}

function initDatabaseStructure(actorEmail) {
  return withScriptLock(function () {
    var ss = getCentralSpreadsheet();
    var createdSheets = [];
    var existingSheets = [];
    var nowIso = new Date().toISOString();
    var actor = actorEmail || 'system';

    Object.keys(TABLE_SCHEMAS).forEach(function (tabName) {
      var res = ensureSheetWithHeaders(ss, tabName, TABLE_SCHEMAS[tabName]);
      if (res.created) createdSheets.push(tabName);
      else existingSheets.push(tabName);
    });

    // Seed ROLES if empty
    if (readSheetObjects(ss, CORE_SHEETS.ROLES).length === 0) {
      SYSTEM_ROLES.forEach(function (r) {
        appendObjectRow(ss, CORE_SHEETS.ROLES, {
          id: Utilities.getUuid(),
          role_code: r.code,
          role_name: r.name,
          priority: r.priority,
          description: r.description,
          status: 'ACTIVE',
          created_at: nowIso,
          created_by: actor,
          updated_at: nowIso,
          updated_by: actor
        });
      });
    }

    // Seed MODULES if empty
    if (readSheetObjects(ss, CORE_SHEETS.MODULES).length === 0) {
      DEFAULT_MODULES.forEach(function (m) {
        appendObjectRow(ss, CORE_SHEETS.MODULES, {
          id: Utilities.getUuid(),
          module_code: m.module_code,
          module_name: m.module_name,
          sheet_name: m.sheet_name,
          drive_folder_code: m.drive_folder_code,
          drive_folder_id: '',
          icon: m.icon,
          description: m.description,
          status: 'ACTIVE',
          created_at: nowIso,
          created_by: actor,
          updated_at: nowIso,
          updated_by: actor
        });
      });
    }

    // Seed default PERMISSIONS matrix if empty
    if (readSheetObjects(ss, CORE_SHEETS.PERMISSIONS).length === 0) {
      seedDefaultPermissionsMatrix(ss, actor, nowIso);
    }

    // Record SCHEMA_VERSION in SYSTEM_CONFIG
    upsertSystemConfigValue(ss, 'SCHEMA_VERSION', APP_CONFIG.SCHEMA_VERSION, 'SYSTEM', 'Phiên bản cấu trúc CSDL', actor);
    upsertSystemConfigValue(ss, 'FILE_POLICY', JSON.stringify(DEFAULT_FILE_POLICY), 'POLICY', 'Chính sách tải tệp', actor);

    // Ensure STORAGE_CONFIG has non-secret pointer row
    if (readSheetObjects(ss, CORE_SHEETS.STORAGE_CONFIG).length === 0) {
      appendObjectRow(ss, CORE_SHEETS.STORAGE_CONFIG, {
        id: 'CENTRAL_DEFAULT',
        config_key: 'PRIMARY',
        spreadsheet_id: ss.getId(),
        spreadsheet_name: ss.getName(),
        root_folder_id: getConfiguredRootFolderId(),
        root_folder_name: APP_CONFIG.DRIVE_ROOT_NAME,
        backup_schedule: 'manual',
        retention_days: 30,
        max_file_size_mb: DEFAULT_FILE_POLICY.max_file_size_mb,
        allowed_extensions: DEFAULT_FILE_POLICY.allowed_extensions.join(','),
        last_test_at: nowIso,
        last_sync_at: nowIso,
        status: 'ACTIVE',
        created_at: nowIso,
        created_by: actor,
        updated_at: nowIso,
        updated_by: actor
      });
    }

    invalidateSheetCache();
    return {
      ok: true,
      spreadsheetId: ss.getId(),
      spreadsheetTitle: ss.getName(),
      spreadsheetUrl: ss.getUrl(),
      schemaVersion: APP_CONFIG.SCHEMA_VERSION,
      createdSheets: createdSheets,
      existingSheets: existingSheets
    };
  });
}

function validateDatabaseStructure() {
  var ss = getCentralSpreadsheet();
  var issues = [];
  var sheetReports = [];

  Object.keys(TABLE_SCHEMAS).forEach(function (tabName) {
    var sheet = ss.getSheetByName(tabName);
    var expected = TABLE_SCHEMAS[tabName];
    if (!sheet) {
      issues.push('Thiếu trang tính bắt buộc: ' + tabName);
      sheetReports.push({ name: tabName, exists: false, rowCount: 0, missingColumns: expected });
      return;
    }
    var lastCol = sheet.getLastColumn();
    var headers = lastCol > 0 ? sheet.getRange(1, 1, 1, lastCol).getValues()[0] : [];
    var missingCols = expected.filter(function (c) { return headers.indexOf(c) === -1; });
    if (missingCols.length > 0) {
      issues.push('Trang ' + tabName + ' thiếu cột: ' + missingCols.join(', '));
    }
    sheetReports.push({
      name: tabName,
      exists: true,
      rowCount: Math.max(0, sheet.getLastRow() - 1),
      missingColumns: missingCols
    });
  });

  return {
    ok: issues.length === 0,
    spreadsheetId: ss.getId(),
    spreadsheetTitle: ss.getName(),
    schemaVersion: APP_CONFIG.SCHEMA_VERSION,
    issues: issues,
    sheets: sheetReports
  };
}

function syncDatabaseStructure(actorEmail) {
  return initDatabaseStructure(actorEmail);
}

function seedDefaultPermissionsMatrix(ss, actor, nowIso) {
  var modules = readSheetObjects(ss, CORE_SHEETS.MODULES);
  SYSTEM_ROLES.forEach(function (r) {
    modules.forEach(function (m) {
      var isSuper = r.code === 'SUPER_ADMIN' || r.code === 'ADMIN';
      var isMgr = r.code === 'MANAGER';
      var isStaff = r.code === 'STAFF';
      appendObjectRow(ss, CORE_SHEETS.PERMISSIONS, {
        id: Utilities.getUuid(),
        role_code: r.code,
        module_code: m.module_code,
        can_view: true,
        can_create: isSuper || isMgr || isStaff,
        can_edit: isSuper || isMgr || isStaff,
        can_delete: isSuper,
        can_export: isSuper || isMgr,
        can_upload: isSuper || isMgr || isStaff,
        can_download: true,
        status: 'ACTIVE',
        created_at: nowIso,
        created_by: actor,
        updated_at: nowIso,
        updated_by: actor
      });
    });
  });
}

function upsertSystemConfigValue(ss, key, value, category, description, actor) {
  var rows = readSheetObjects(ss, CORE_SHEETS.SYSTEM_CONFIG);
  var nowIso = new Date().toISOString();
  var found = null;
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].config_key) === key) {
      found = rows[i];
      break;
    }
  }
  if (found) {
    updateObjectRowById(ss, CORE_SHEETS.SYSTEM_CONFIG, found.id, {
      config_value: value,
      schema_version: APP_CONFIG.SCHEMA_VERSION,
      updated_at: nowIso,
      updated_by: actor
    });
  } else {
    appendObjectRow(ss, CORE_SHEETS.SYSTEM_CONFIG, {
      id: Utilities.getUuid(),
      config_key: key,
      config_value: value,
      category: category || 'SYSTEM',
      description: description || '',
      schema_version: APP_CONFIG.SCHEMA_VERSION,
      status: 'ACTIVE',
      created_at: nowIso,
      created_by: actor,
      updated_at: nowIso,
      updated_by: actor
    });
  }
}
