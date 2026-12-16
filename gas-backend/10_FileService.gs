/**
 * 10_FileService.gs - Google Drive Upload, Metadata Tracking, Preview, Move & Soft Delete
 */

function uploadCentralDriveFile(payload, actorEmail) {
  return withScriptLock(function () {
    var policy = getActiveFilePolicy();
    var rawName = sanitizeGasFileName(payload.fileName || 'tai-lieu');
    var ext = extractFileExtension(rawName);
    var mimeType = String(payload.mimeType || 'application/octet-stream');
    var base64 = String(payload.base64Data || '');
    if (!base64) throw new Error('Thiếu nội dung tệp tải lên.');

    var bytes = Utilities.base64Decode(base64);
    var maxBytes = Number(policy.max_file_size_mb || 25) * 1024 * 1024;
    if (bytes.length > maxBytes) {
      throw new Error('Dung lượng tệp vượt quá giới hạn cho phép (' + policy.max_file_size_mb + ' MB).');
    }
    if (policy.blocked_extensions.indexOf(ext) !== -1) {
      throw new Error('Định dạng tệp .' + ext + ' bị chặn vì lý do bảo mật.');
    }
    var isPublicBridge = Boolean(String(payload.publicPermission || '').trim());
    var allowJsonExt = ext === 'json' && (isPublicBridge || String(payload.sub_folder || '').toUpperCase().indexOf('BACKUP') !== -1);
    if (!allowJsonExt && policy.allowed_extensions.length > 0 && policy.allowed_extensions.indexOf(ext) === -1) {
      throw new Error('Định dạng tệp .' + ext + ' không nằm trong danh sách cho phép.');
    }

    var moduleCode = String(payload.module_code || 'MOD_DOCUMENTS');
    var subCategory = String(payload.sub_folder || 'ATTACHMENTS').toUpperCase();
    if (DRIVE_TREE_SPEC.MODULE_SUBS.indexOf(subCategory) === -1) subCategory = 'ATTACHMENTS';

    var targetFolder = resolveTargetDriveFolder(payload.folderId, moduleCode, subCategory);
    var blob = Utilities.newBlob(bytes, mimeType, rawName);
    var driveFile = targetFolder.createFile(blob);
    var publicPerm = String(payload.publicPermission || '').trim().toUpperCase();
    if (publicPerm === 'EDIT' || publicPerm === 'VIEW') {
      try {
        driveFile.setSharing(
          DriveApp.Access.ANYONE_WITH_LINK,
          publicPerm === 'EDIT' ? DriveApp.Permission.EDIT : DriveApp.Permission.VIEW
        );
      } catch (_shareErr) {
        try {
          driveFile.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
        } catch (_shareFallbackErr) {}
      }
    } else {
      driveFile.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
    }

    var ss = getCentralSpreadsheet();
    ensureSheetWithHeaders(ss, CORE_SHEETS.FILE_METADATA, TABLE_SCHEMAS.FILE_METADATA);
    var nowIso = new Date().toISOString();
    var actor = actorEmail || 'admin';
    var metaId = Utilities.getUuid();

    var record = {
      id: metaId,
      file_id: driveFile.getId(),
      file_name: rawName,
      mime_type: mimeType,
      size_bytes: bytes.length,
      extension: ext,
      module_code: moduleCode,
      record_id: String(payload.record_id || ''),
      folder_id: targetFolder.getId(),
      folder_path: targetFolder.getName(),
      drive_url: driveFile.getUrl(),
      checksum_sha256: computeBytesSha256(bytes),
      uploaded_by: actor,
      uploaded_at: nowIso,
      archived_at: '',
      status: 'ACTIVE',
      created_at: nowIso,
      created_by: actor,
      updated_at: nowIso,
      updated_by: actor
    };
    appendObjectRow(ss, CORE_SHEETS.FILE_METADATA, record);
    try {
      logSystemEvent('INFO', moduleCode, 'uploadFile', driveFile.getId(), 'Tải lên tệp ' + rawName, 'SUCCESS', actor);
    } catch (_logErr) {}
    return { ok: true, file: record };
  });
}

function downloadCentralDriveFile(fileId) {
  var f = DriveApp.getFileById(String(fileId || ''));
  var blob = f.getBlob();
  return {
    ok: true,
    fileId: f.getId(),
    fileName: f.getName(),
    mimeType: blob.getContentType(),
    sizeBytes: f.getSize(),
    base64Data: Utilities.base64Encode(blob.getBytes())
  };
}

function moveCentralDriveFile(fileId, targetFolderId, actorEmail) {
  return withScriptLock(function () {
    var f = DriveApp.getFileById(String(fileId));
    var dest = DriveApp.getFolderById(String(targetFolderId));
    f.moveTo(dest);

    var ss = getCentralSpreadsheet();
    var rows = readSheetObjects(ss, CORE_SHEETS.FILE_METADATA, false);
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].file_id) === String(fileId)) {
        updateObjectRowById(ss, CORE_SHEETS.FILE_METADATA, rows[i].id, {
          folder_id: dest.getId(),
          folder_path: dest.getName(),
          updated_at: new Date().toISOString(),
          updated_by: actorEmail || 'admin'
        });
      }
    }
    logSystemEvent('INFO', 'FILES', 'moveFile', fileId, 'Di chuyển tệp sang ' + dest.getName(), 'SUCCESS', actorEmail);
    return { ok: true, folderId: dest.getId(), folderName: dest.getName() };
  });
}

function softDeleteCentralDriveFile(fileId, actorEmail) {
  return withScriptLock(function () {
    var f = DriveApp.getFileById(String(fileId));
    var archiveId = getScriptProp('DRIVE_ARCHIVE_ID', '');
    var archiveFolder = archiveId ? DriveApp.getFolderById(archiveId) : getOrCreateChildFolder(getConfiguredRootFolder(), DRIVE_TREE_SPEC.ARCHIVE);
    f.moveTo(archiveFolder);

    var ss = getCentralSpreadsheet();
    var nowIso = new Date().toISOString();
    var rows = readSheetObjects(ss, CORE_SHEETS.FILE_METADATA, false);
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].file_id) === String(fileId)) {
        updateObjectRowById(ss, CORE_SHEETS.FILE_METADATA, rows[i].id, {
          folder_id: archiveFolder.getId(),
          folder_path: archiveFolder.getName(),
          archived_at: nowIso,
          status: 'DELETED',
          updated_at: nowIso,
          updated_by: actorEmail || 'admin'
        });
      }
    }
    logSystemEvent('WARN', 'FILES', 'softDeleteFile', fileId, 'Chuyển tệp vào kho lưu trữ tạm 03_ARCHIVE', 'SUCCESS', actorEmail);
    return { ok: true };
  });
}

function restoreCentralDriveFile(fileId, targetFolderId, actorEmail) {
  return withScriptLock(function () {
    var f = DriveApp.getFileById(String(fileId));
    var dest = targetFolderId
      ? DriveApp.getFolderById(String(targetFolderId))
      : getOrCreateChildFolder(getConfiguredRootFolder(), DRIVE_TREE_SPEC.DATA_FILES);
    f.moveTo(dest);

    var ss = getCentralSpreadsheet();
    var nowIso = new Date().toISOString();
    var rows = readSheetObjects(ss, CORE_SHEETS.FILE_METADATA, false);
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].file_id) === String(fileId)) {
        updateObjectRowById(ss, CORE_SHEETS.FILE_METADATA, rows[i].id, {
          folder_id: dest.getId(),
          folder_path: dest.getName(),
          archived_at: '',
          status: 'ACTIVE',
          updated_at: nowIso,
          updated_by: actorEmail || 'admin'
        });
      }
    }
    logSystemEvent('INFO', 'FILES', 'restoreFile', fileId, 'Khôi phục tệp từ 03_ARCHIVE', 'SUCCESS', actorEmail);
    return { ok: true };
  });
}

function resolveTargetDriveFolder(folderId, moduleCode, subCategory) {
  if (folderId) return DriveApp.getFolderById(String(folderId));
  var root = getConfiguredRootFolder();
  var dataRoot = getOrCreateChildFolder(root, DRIVE_TREE_SPEC.DATA_FILES);
  var modFolder = getOrCreateChildFolder(dataRoot, moduleCode);
  return getOrCreateChildFolder(modFolder, subCategory);
}
