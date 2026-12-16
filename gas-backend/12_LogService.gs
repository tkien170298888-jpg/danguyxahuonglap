/**
 * 12_LogService.gs - Activity, Error, Security & Exportable System Logs
 */

function logSystemEvent(severity, moduleCode, actionName, targetId, summary, resultStatus, actorEmail, metadataObj) {
  try {
    var ss = getCentralSpreadsheet();
    if (!ss.getSheetByName(CORE_SHEETS.ACTIVITY_LOGS)) return;
    appendObjectRow(ss, CORE_SHEETS.ACTIVITY_LOGS, {
      id: Utilities.getUuid(),
      severity: String(severity || 'INFO').toUpperCase(),
      actor_email: String(actorEmail || 'system'),
      actor_role: '',
      module_code: String(moduleCode || 'SYSTEM'),
      action_name: String(actionName || ''),
      target_id: String(targetId || ''),
      summary: String(summary || '').slice(0, 400),
      result_status: String(resultStatus || 'SUCCESS'),
      metadata_json: metadataObj ? JSON.stringify(metadataObj).slice(0, 500) : '',
      created_at: new Date().toISOString()
    });
  } catch (_ignored) {}
}

function querySystemLogs(filters) {
  var ss = getCentralSpreadsheet();
  var rows = readSheetObjects(ss, CORE_SHEETS.ACTIVITY_LOGS, false).reverse();
  var f = filters || {};
  var sev = String(f.severity || '').trim().toUpperCase();
  var mod = String(f.moduleCode || '').trim().toUpperCase();
  var q = String(f.search || '').trim().toLowerCase();
  var limit = Math.min(300, Math.max(10, Number(f.limit || 100)));

  var filtered = rows.filter(function (r) {
    if (sev && String(r.severity || '').toUpperCase() !== sev) return false;
    if (mod && String(r.module_code || '').toUpperCase() !== mod) return false;
    if (q && JSON.stringify(r).toLowerCase().indexOf(q) === -1) return false;
    return true;
  });

  return {
    ok: true,
    total: filtered.length,
    logs: filtered.slice(0, limit)
  };
}
