/**
 * 07_PermissionService.gs - Server-Enforced Role & Module Matrix Checks
 */

function getPermissionsMatrix() {
  var ss = getCentralSpreadsheet();
  return {
    ok: true,
    roles: readSheetObjects(ss, CORE_SHEETS.ROLES, true),
    permissions: readSheetObjects(ss, CORE_SHEETS.PERMISSIONS, true)
  };
}

function checkUserModulePermission(actorRole, moduleCode, capabilityKey) {
  var role = String(actorRole || 'VIEWER').toUpperCase();
  if (role === 'SUPER_ADMIN') return true;
  var ss = getCentralSpreadsheet();
  var perms = readSheetObjects(ss, CORE_SHEETS.PERMISSIONS, true);
  for (var i = 0; i < perms.length; i++) {
    var row = perms[i];
    if (String(row.role_code).toUpperCase() === role && String(row.module_code) === String(moduleCode)) {
      return row[capabilityKey] === true || String(row[capabilityKey]).toLowerCase() === 'true';
    }
  }
  return role === 'ADMIN';
}

function updateModulePermissionRule(payload, actorEmail, actorRole) {
  var role = String(actorRole || '').toUpperCase();
  if (role !== 'SUPER_ADMIN' && role !== 'ADMIN') {
    throw new Error('Chỉ Quản trị viên mới được phép thay đổi ma trận phân quyền.');
  }
  var ss = getCentralSpreadsheet();
  var perms = readSheetObjects(ss, CORE_SHEETS.PERMISSIONS, false);
  var nowIso = new Date().toISOString();
  var targetRole = String(payload.role_code || '').toUpperCase();
  var moduleCode = String(payload.module_code || '');

  if (targetRole === 'SUPER_ADMIN' && role !== 'SUPER_ADMIN') {
    throw new Error('Không được phép chỉnh sửa quyền của SUPER_ADMIN.');
  }

  var found = null;
  for (var i = 0; i < perms.length; i++) {
    if (String(perms[i].role_code).toUpperCase() === targetRole && String(perms[i].module_code) === moduleCode) {
      found = perms[i];
      break;
    }
  }

  var patch = {
    can_view: Boolean(payload.can_view),
    can_create: Boolean(payload.can_create),
    can_edit: Boolean(payload.can_edit),
    can_delete: Boolean(payload.can_delete),
    can_export: Boolean(payload.can_export),
    can_upload: Boolean(payload.can_upload),
    can_download: Boolean(payload.can_download),
    updated_at: nowIso,
    updated_by: actorEmail || 'admin'
  };

  if (found) {
    updateObjectRowById(ss, CORE_SHEETS.PERMISSIONS, found.id, patch);
  } else {
    appendObjectRow(ss, CORE_SHEETS.PERMISSIONS, Object.assign({
      id: Utilities.getUuid(),
      role_code: targetRole,
      module_code: moduleCode,
      status: 'ACTIVE',
      created_at: nowIso,
      created_by: actorEmail || 'admin'
    }, patch));
  }
  invalidateSheetCache(CORE_SHEETS.PERMISSIONS);
  logSystemEvent('INFO', CORE_SHEETS.PERMISSIONS, 'updatePermission', targetRole + ':' + moduleCode, 'Cập nhật ma trận phân quyền', 'SUCCESS', actorEmail);
  return { ok: true };
}
