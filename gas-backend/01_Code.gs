/**
 * 01_Code.gs - Entry Point for Centralized Google Sheets + Drive Backend
 * Supports both standalone Apps Script HtmlService (Index / Admin) and
 * authenticated server-to-server JSON RPC via doPost(e).
 */

function doGet(e) {
  var view = (e && e.parameter && String(e.parameter.view || '')).toLowerCase();
  var templateName = view === 'admin' ? 'Admin' : 'Index';
  var t = HtmlService.createTemplateFromFile(templateName);
  t.initialState = JSON.stringify({
    appTitle: APP_CONFIG.SYSTEM_NAME,
    schemaVersion: APP_CONFIG.SCHEMA_VERSION,
    view: templateName
  });
  return t
    .evaluate()
    .setTitle(APP_CONFIG.SYSTEM_NAME)
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function doPost(e) {
  try {
    var rawBody = (e && e.postData && e.postData.contents) || '{}';
    var payload = JSON.parse(rawBody);
    var configuredSecret = PropertiesService.getScriptProperties().getProperty('APP_SECRET') || '';
    if (configuredSecret && String(payload.secret || '') !== configuredSecret) {
      return jsonHttpResponse({ ok: false, error: 'Unauthorized: Invalid APP_SECRET.' });
    }

    var action = String(payload.action || 'ping');
    var result = dispatchCentralApi(action, payload, {
      transport: 'http_post',
      actorEmail: String(payload.actorEmail || 'server-proxy'),
      actorRole: String(payload.actorRole || 'SUPER_ADMIN')
    });
    return jsonHttpResponse(result);
  } catch (err) {
    try {
      logSystemEvent('ERROR', 'SYSTEM', 'doPost', '', 'Unhandled doPost error: ' + String(err), 'FAILED');
    } catch (_ignored) {}
    return jsonHttpResponse({
      ok: false,
      error: String(err && err.message ? err.message : err)
    });
  }
}

/**
 * Google.script.run entrypoint for HtmlService UI
 */
function apiCallFromClient(action, payload, sessionToken) {
  var session = verifyGasSessionToken(sessionToken);
  return dispatchCentralApi(String(action || ''), payload || {}, {
    transport: 'html_service',
    sessionToken: sessionToken || '',
    actorUid: session ? session.uid : '',
    actorEmail: session ? session.email : 'anonymous',
    actorRole: session ? session.role : 'VIEWER'
  });
}

function onOpen() {
  try {
    SpreadsheetApp.getUi()
      .createMenu('Quản trị Lưu trữ Trung tâm')
      .addItem('Khởi tạo cấu trúc Database & Drive', 'runManualSystemInit')
      .addItem('Kiểm tra sức khỏe hệ thống', 'runManualHealthCheck')
      .addItem('Chạy sao lưu dữ liệu ngay', 'runScheduledBackupJob')
      .addToUi();
  } catch (_ignored) {}
}

function runManualSystemInit() {
  var dbRes = initDatabaseStructure('system');
  var driveRes = ensureCentralDriveTree('system');
  return { ok: true, database: dbRes, drive: driveRes };
}

function runManualHealthCheck() {
  return getSystemOverviewStats();
}

function jsonHttpResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
