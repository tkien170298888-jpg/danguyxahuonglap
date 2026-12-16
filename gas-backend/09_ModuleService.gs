/**
 * 09_ModuleService.gs - Dynamic Module Registry, Sheet & Drive Auto-Provisioning
 */

function listModules() {
  var ss = getCentralSpreadsheet();
  return readSheetObjects(ss, CORE_SHEETS.MODULES, false).map(function (m) {
    var sheet = ss.getSheetByName(String(m.sheet_name || ''));
    return {
      id: m.id,
      module_code: m.module_code,
      module_name: m.module_name,
      sheet_name: m.sheet_name,
      drive_folder_code: m.drive_folder_code,
      drive_folder_id: m.drive_folder_id || '',
      icon: m.icon || 'layers',
      description: m.description || '',
      status: m.status || 'ACTIVE',
      sheet_exists: Boolean(sheet),
      record_count: sheet ? Math.max(0, sheet.getLastRow() - 1) : 0,
      updated_at: m.updated_at || ''
    };
  });
}

function createOrUpdateModule(payload, actorEmail) {
  return withScriptLock(function () {
    var ss = getCentralSpreadsheet();
    var code = String(payload.module_code || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    var name = String(payload.module_name || '').trim();
    var sheetName = String(payload.sheet_name || '').trim();
    var folderCode = String(payload.drive_folder_code || code).trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    if (!code || !name || !sheetName) {
      throw new Error('Thiếu mã phân hệ, tên phân hệ hoặc tên trang tính.');
    }

    var nowIso = new Date().toISOString();
    var actor = actorEmail || 'admin';
    var modules = readSheetObjects(ss, CORE_SHEETS.MODULES, false);
    var existing = null;
    for (var i = 0; i < modules.length; i++) {
      if (String(modules[i].module_code).toUpperCase() === code) {
        existing = modules[i];
        break;
      }
    }

    // Ensure target module sheet exists with base audit headers if new
    ensureSheetWithHeaders(ss, sheetName, ['id', 'code', 'title', 'status', 'created_at', 'created_by', 'updated_at', 'updated_by']);

    // Ensure Drive subfolder if Root Folder is configured
    var driveFolderId = '';
    if (getConfiguredRootFolderId()) {
      var dataRootId = getScriptProp('DRIVE_DATA_FILES_ID', '');
      var dataRoot = dataRootId ? DriveApp.getFolderById(dataRootId) : getOrCreateChildFolder(getConfiguredRootFolder(), DRIVE_TREE_SPEC.DATA_FILES);
      var modFolder = getOrCreateChildFolder(dataRoot, folderCode);
      DRIVE_TREE_SPEC.MODULE_SUBS.forEach(function (subName) {
        getOrCreateChildFolder(modFolder, subName);
      });
      driveFolderId = modFolder.getId();
    }

    if (existing) {
      updateObjectRowById(ss, CORE_SHEETS.MODULES, existing.id, {
        module_name: name,
        sheet_name: sheetName,
        drive_folder_code: folderCode,
        drive_folder_id: driveFolderId || existing.drive_folder_id || '',
        description: String(payload.description || existing.description || ''),
        status: payload.status || existing.status || 'ACTIVE',
        updated_at: nowIso,
        updated_by: actor
      });
    } else {
      appendObjectRow(ss, CORE_SHEETS.MODULES, {
        id: Utilities.getUuid(),
        module_code: code,
        module_name: name,
        sheet_name: sheetName,
        drive_folder_code: folderCode,
        drive_folder_id: driveFolderId,
        icon: String(payload.icon || 'layers'),
        description: String(payload.description || ''),
        status: 'ACTIVE',
        created_at: nowIso,
        created_by: actor,
        updated_at: nowIso,
        updated_by: actor
      });
      // Seed permissions for new module
      SYSTEM_ROLES.forEach(function (r) {
        var isSuper = r.code === 'SUPER_ADMIN' || r.code === 'ADMIN';
        var isMgr = r.code === 'MANAGER';
        var isStaff = r.code === 'STAFF';
        appendObjectRow(ss, CORE_SHEETS.PERMISSIONS, {
          id: Utilities.getUuid(),
          role_code: r.code,
          module_code: code,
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
    }

    invalidateSheetCache(CORE_SHEETS.MODULES);
    logSystemEvent('INFO', 'MODULES', existing ? 'updateModule' : 'createModule', code, 'Lưu cấu hình phân hệ ' + name, 'SUCCESS', actor);
    return { ok: true, module_code: code, drive_folder_id: driveFolderId };
  });
}
