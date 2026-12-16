/**
 * 05_DriveService.gs - Google Drive Hierarchical Storage, Archiving & Safe Access
 */

function getConfiguredRootFolder() {
  var folderId = getConfiguredRootFolderId();
  if (!folderId) {
    throw new Error('Chưa cấu hình CENTRAL_ROOT_FOLDER_ID cho Google Drive.');
  }
  return DriveApp.getFolderById(folderId);
}

function getOrCreateChildFolder(parentFolder, folderName) {
  var iter = parentFolder.getFoldersByName(folderName);
  while (iter.hasNext()) {
    var candidate = iter.next();
    if (!candidate.isTrashed()) {
      return candidate;
    }
  }
  return parentFolder.createFolder(folderName);
}

function applyPublicEditSharing(folder) {
  try {
    folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.EDIT);
  } catch (_err) {
    try {
      folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    } catch (_err2) {}
  }
}

function ensurePublicDriveFolders(payload, actorEmail) {
  return withScriptLock(function () {
    var rootName = String(payload.rootFolderName || 'HuongLap_LuuTru').trim() || 'HuongLap_LuuTru';
    var docsName = String(payload.docsFolderName || 'Van_ban_nguon').trim() || 'Van_ban_nguon';
    var backupsName = String(payload.backupsFolderName || 'Sao_luu_JSON').trim() || 'Sao_luu_JSON';
    var existingRootId = String(payload.rootFolderId || '').trim();

    var rootFolder = null;
    if (existingRootId) {
      try {
        rootFolder = DriveApp.getFolderById(existingRootId);
        if (rootFolder.isTrashed()) rootFolder = null;
      } catch (_err) {
        rootFolder = null;
      }
    }
    if (!rootFolder) {
      rootFolder = getOrCreateChildFolder(DriveApp.getRootFolder(), rootName);
    }

    var docsFolder = getOrCreateChildFolder(rootFolder, docsName);
    var backupsFolder = getOrCreateChildFolder(rootFolder, backupsName);

    applyPublicEditSharing(rootFolder);
    applyPublicEditSharing(docsFolder);
    applyPublicEditSharing(backupsFolder);

    if (!getConfiguredRootFolderId()) {
      setScriptProp('CENTRAL_ROOT_FOLDER_ID', rootFolder.getId());
    }

    var sourceEmail = '';
    try {
      sourceEmail = Session.getEffectiveUser().getEmail() || '';
    } catch (_emailErr) {
      sourceEmail = '';
    }

    try {
      logSystemEvent('INFO', 'FILES', 'driveEnsurePublicFolder', rootFolder.getId(), 'Khởi tạo thư mục Drive công khai ' + rootFolder.getName(), 'SUCCESS', actorEmail);
    } catch (_logErr) {}

    return {
      ok: true,
      sourceAccountEmail: sourceEmail,
      rootFolderId: rootFolder.getId(),
      rootFolderName: rootFolder.getName(),
      rootFolderUrl: rootFolder.getUrl(),
      docsFolderId: docsFolder.getId(),
      docsFolderName: docsFolder.getName(),
      docsFolderUrl: docsFolder.getUrl(),
      backupsFolderId: backupsFolder.getId(),
      backupsFolderName: backupsFolder.getName(),
      backupsFolderUrl: backupsFolder.getUrl()
    };
  });
}

function listPublicDriveFolderFiles(folderId) {
  var listFolderId = String(folderId || getConfiguredRootFolderId() || '').trim();
  if (!listFolderId) {
    return { ok: true, files: [] };
  }
  var listFolder = DriveApp.getFolderById(listFolderId);
  var iter = listFolder.getFiles();
  var items = [];
  while (iter.hasNext() && items.length < 50) {
    var f = iter.next();
    if (f.isTrashed()) continue;
    items.push({
      fileId: f.getId(),
      fileName: f.getName(),
      mimeType: f.getMimeType(),
      sizeBytes: f.getSize(),
      webViewLink: f.getUrl(),
      updatedAtIso: f.getLastUpdated().toISOString()
    });
  }
  items.sort(function (a, b) {
    return String(b.updatedAtIso).localeCompare(String(a.updatedAtIso));
  });
  return { ok: true, files: items };
}

function deletePublicDriveFileById(fileId, actorEmail) {
  var deleteFileId = String(fileId || '').trim();
  if (!deleteFileId) {
    throw new Error('Thiếu fileId cần xóa.');
  }
  try {
    var fileToTrash = DriveApp.getFileById(deleteFileId);
    fileToTrash.setTrashed(true);
    try {
      logSystemEvent('WARN', 'FILES', 'driveDeleteFile', deleteFileId, 'Xóa tạm tệp Google Drive', 'SUCCESS', actorEmail);
    } catch (_logErr) {}
  } catch (_delErr) {
    // Bỏ qua nếu tệp đã bị xóa trước đó
  }
  return { ok: true };
}

function testDriveFolderAccess(folderIdOverride) {
  var targetId = String(folderIdOverride || getConfiguredRootFolderId() || '').trim();
  if (!targetId) {
    throw new Error('Chưa nhập Root Folder ID của Google Drive.');
  }
  var folder = DriveApp.getFolderById(targetId);
  var childNames = [];
  var iter = folder.getFolders();
  while (iter.hasNext() && childNames.length < 30) {
    childNames.push(iter.next().getName());
  }
  return {
    ok: true,
    folderId: folder.getId(),
    folderName: folder.getName(),
    folderUrl: folder.getUrl(),
    childFolders: childNames,
    testedAtIso: new Date().toISOString()
  };
}

function ensureCentralDriveTree(actorEmail) {
  return withScriptLock(function () {
    var root = getConfiguredRootFolder();
    var dataRoot = getOrCreateChildFolder(root, DRIVE_TREE_SPEC.DATA_FILES);
    var backupRoot = getOrCreateChildFolder(root, DRIVE_TREE_SPEC.SYSTEM_BACKUP);
    var archiveRoot = getOrCreateChildFolder(root, DRIVE_TREE_SPEC.ARCHIVE);
    var tempRoot = getOrCreateChildFolder(root, DRIVE_TREE_SPEC.TEMPORARY);

    var backupSubs = {};
    DRIVE_TREE_SPEC.BACKUP_SUBS.forEach(function (subName) {
      var sub = getOrCreateChildFolder(backupRoot, subName);
      backupSubs[subName] = sub.getId();
    });

    // Provision folders for all active modules
    var ss = getCentralSpreadsheet();
    var modules = readSheetObjects(ss, CORE_SHEETS.MODULES, false);
    var moduleTree = [];
    modules.forEach(function (mod) {
      if (String(mod.status || '').toUpperCase() === 'DELETED') return;
      var code = String(mod.drive_folder_code || mod.module_code || 'MODULE_00');
      var modFolder = getOrCreateChildFolder(dataRoot, code);
      DRIVE_TREE_SPEC.MODULE_SUBS.forEach(function (subName) {
        getOrCreateChildFolder(modFolder, subName);
      });
      updateObjectRowById(ss, CORE_SHEETS.MODULES, mod.id, {
        drive_folder_id: modFolder.getId(),
        updated_at: new Date().toISOString(),
        updated_by: actorEmail || 'system'
      });
      moduleTree.push({
        moduleCode: mod.module_code,
        folderCode: code,
        folderId: modFolder.getId()
      });
    });

    setScriptProp('DRIVE_DATA_FILES_ID', dataRoot.getId());
    setScriptProp('DRIVE_BACKUP_ROOT_ID', backupRoot.getId());
    setScriptProp('DRIVE_ARCHIVE_ID', archiveRoot.getId());
    setScriptProp('DRIVE_TEMP_ID', tempRoot.getId());

    return {
      ok: true,
      rootFolderId: root.getId(),
      rootFolderName: root.getName(),
      rootFolderUrl: root.getUrl(),
      folders: {
        dataFilesId: dataRoot.getId(),
        backupRootId: backupRoot.getId(),
        backupSubs: backupSubs,
        archiveId: archiveRoot.getId(),
        temporaryId: tempRoot.getId(),
        modules: moduleTree
      }
    };
  });
}

function browseDriveTree(folderIdOverride) {
  var folder = folderIdOverride
    ? DriveApp.getFolderById(String(folderIdOverride))
    : getConfiguredRootFolder();

  var folders = [];
  var fIter = folder.getFolders();
  while (fIter.hasNext() && folders.length < 100) {
    var sub = fIter.next();
    if (sub.isTrashed()) continue;
    folders.push({
      id: sub.getId(),
      name: sub.getName(),
      url: sub.getUrl(),
      updatedAtIso: sub.getLastUpdated().toISOString()
    });
  }

  var files = [];
  var fileIter = folder.getFiles();
  while (fileIter.hasNext() && files.length < 100) {
    var f = fileIter.next();
    if (f.isTrashed()) continue;
    files.push({
      id: f.getId(),
      name: f.getName(),
      mimeType: f.getMimeType(),
      sizeBytes: f.getSize(),
      url: f.getUrl(),
      updatedAtIso: f.getLastUpdated().toISOString()
    });
  }

  return {
    ok: true,
    currentFolder: {
      id: folder.getId(),
      name: folder.getName(),
      url: folder.getUrl()
    },
    folders: folders,
    files: files
  };
}
