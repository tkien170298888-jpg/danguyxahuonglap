import { createSign } from 'node:crypto';
import {
  extractSpreadsheetId,
  isValidAppsScriptWebAppUrl,
} from '../src/utils/sheetAccountCodec.ts';

export class SheetConnectorHttpError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'SheetConnectorHttpError';
    this.statusCode = statusCode;
  }
}

export type SheetConnectorMode = 'apps_script' | 'service_account' | 'none';

export interface SheetConnectorConfig {
  mode: SheetConnectorMode;
  appsScriptUrl: string;
  appsScriptSecret: string;
  spreadsheetId: string;
  serviceAccountJson: string;
  accountsSheetName: string;
  unitsSheetName: string;
  tasksSheetName: string;
  targetsSheetName: string;
  logsSheetName: string;
}

export interface ServiceAccountCredentials {
  client_email: string;
  private_key: string;
  project_id?: string;
  token_uri?: string;
}

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const MAX_REDIRECT_HOPS = 5;
const CONNECTOR_TIMEOUT_MS = 22_000;

interface CachedSaToken {
  accessToken: string;
  expiresAtMs: number;
}

const serviceAccountTokenCache = new Map<string, CachedSaToken>();

export function clearServiceAccountTokenCache(): void {
  serviceAccountTokenCache.clear();
}

export function parseServiceAccountCredentials(rawJson: string): ServiceAccountCredentials {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    throw new SheetConnectorHttpError(
      400,
      'Chưa cung cấp nội dung Service Account JSON cho kết nối Google Sheets API.'
    );
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    throw new SheetConnectorHttpError(
      400,
      'Service Account JSON không đúng định dạng JSON hợp lệ.'
    );
  }
  const clientEmail = typeof parsed.client_email === 'string' ? parsed.client_email.trim() : '';
  const privateKey = typeof parsed.private_key === 'string' ? parsed.private_key.trim() : '';
  if (!clientEmail || !clientEmail.includes('@') || !privateKey.includes('PRIVATE KEY')) {
    throw new SheetConnectorHttpError(
      400,
      'Service Account JSON thiếu client_email hoặc private_key hợp lệ.'
    );
  }
  return {
    client_email: clientEmail,
    private_key: privateKey.replace(/\\n/g, '\n'),
    project_id: typeof parsed.project_id === 'string' ? parsed.project_id.trim() : undefined,
    token_uri:
      typeof parsed.token_uri === 'string' && parsed.token_uri.startsWith('https://')
        ? parsed.token_uri.trim()
        : DEFAULT_TOKEN_URI,
  };
}

function base64UrlEncode(input: string | Buffer): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export async function getServiceAccountAccessToken(
  rawJson: string,
  scope: string = SHEETS_SCOPE
): Promise<string> {
  const creds = parseServiceAccountCredentials(rawJson);
  const nowMs = Date.now();
  const cacheKey = `${creds.client_email}::${scope}`;
  const cached = serviceAccountTokenCache.get(cacheKey);
  if (cached && cached.expiresAtMs > nowMs + 60_000) {
    return cached.accessToken;
  }

  const iatSec = Math.floor(nowMs / 1000);
  const expSec = iatSec + 3600;
  const tokenUri = creds.token_uri || DEFAULT_TOKEN_URI;

  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: creds.client_email,
      scope,
      aud: tokenUri,
      iat: iatSec,
      exp: expSec,
    })
  );
  const unsignedJwt = `${header}.${claim}`;

  let signature: string;
  try {
    const signer = createSign('RSA-SHA256');
    signer.update(unsignedJwt);
    signer.end();
    signature = base64UrlEncode(signer.sign(creds.private_key));
  } catch {
    throw new SheetConnectorHttpError(
      400,
      'Không thể ký xác thực bằng private_key trong Service Account JSON. Vui lòng kiểm tra lại khóa JSON.'
    );
  }

  const assertion = `${unsignedJwt}.${signature}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONNECTOR_TIMEOUT_MS);

  try {
    const res = await fetch(tokenUri, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => null)) as
      | { access_token?: string; expires_in?: number; error_description?: string; error?: string }
      | null;
    if (!res.ok || !data?.access_token) {
      throw new SheetConnectorHttpError(
        502,
        `Không thể lấy access token từ Google cho Service Account (${data?.error_description || data?.error || res.status}).`
      );
    }
    const expiresInSec = Number(data.expires_in ?? 3500);
    serviceAccountTokenCache.set(cacheKey, {
      accessToken: data.access_token,
      expiresAtMs: nowMs + Math.max(300, expiresInSec - 120) * 1000,
    });
    return data.access_token;
  } catch (err) {
    if (err instanceof SheetConnectorHttpError) throw err;
    throw new SheetConnectorHttpError(
      502,
      'Không thể kết nối máy chủ Google OAuth2 cho Service Account. Vui lòng kiểm tra mạng.'
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchAppsScriptWithSsrfGuard(
  targetUrl: string,
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  if (!isValidAppsScriptWebAppUrl(targetUrl)) {
    throw new SheetConnectorHttpError(
      400,
      'URL Apps Script Web App không hợp lệ. Phải bắt đầu bằng https://script.google.com/ hoặc https://script.googleusercontent.com/.'
    );
  }

  let currentUrl = targetUrl.trim();
  let method: 'POST' | 'GET' = 'POST';
  let bodyStr: string | undefined = JSON.stringify(payload);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONNECTOR_TIMEOUT_MS);

  try {
    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
      if (!isValidAppsScriptWebAppUrl(currentUrl)) {
        throw new SheetConnectorHttpError(
          400,
          'Đường dẫn chuyển hướng của Apps Script nằm ngoài tên miền Google Apps Script được phép.'
        );
      }

      const res = await fetch(currentUrl, {
        method,
        headers:
          method === 'POST'
            ? {
                'Content-Type': 'application/json',
                Accept: 'application/json',
              }
            : { Accept: 'application/json' },
        body: method === 'POST' ? bodyStr : undefined,
        redirect: 'manual',
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) {
          throw new SheetConnectorHttpError(
            502,
            `Apps Script trả về chuyển hướng ${res.status} nhưng thiếu Location.`
          );
        }
        const resolvedUrl = new URL(location, currentUrl).toString();
        if (!isValidAppsScriptWebAppUrl(resolvedUrl)) {
          throw new SheetConnectorHttpError(
            400,
            'Apps Script chuyển hướng sang URL không thuộc Google Apps Script.'
          );
        }
        currentUrl = resolvedUrl;
        if (res.status === 301 || res.status === 302 || res.status === 303) {
          method = 'GET';
          bodyStr = undefined;
        }
        continue;
      }

      const text = await res.text();
      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = null;
      }

      if (!res.ok) {
        throw new SheetConnectorHttpError(
          res.status === 401 || res.status === 403 ? 403 : 502,
          typeof parsed?.error === 'string'
            ? parsed.error
            : `Apps Script Web App trả về lỗi HTTP ${res.status}. Kiểm tra lại quyền truy cập "Anyone" (Bất kỳ ai) khi triển khai Web App.`
        );
      }

      if (!parsed || typeof parsed !== 'object') {
        throw new SheetConnectorHttpError(
          502,
          'Phản hồi từ Apps Script Web App không phải JSON hợp lệ. Hãy kiểm tra lại mã Code.gs và chọn quyền truy cập "Anyone".'
        );
      }

      if (parsed.ok === false) {
        throw new SheetConnectorHttpError(
          400,
          typeof parsed.error === 'string'
            ? parsed.error
            : 'Apps Script Web App báo lỗi xử lý.'
        );
      }

      return parsed;
    }

    throw new SheetConnectorHttpError(
      502,
      'Apps Script Web App chuyển hướng quá nhiều lần.'
    );
  } catch (err) {
    if (err instanceof SheetConnectorHttpError) throw err;
    if (err instanceof Error && err.name === 'AbortError') {
      throw new SheetConnectorHttpError(
        504,
        'Kết nối tới Google Apps Script bị quá thời gian (timeout).'
      );
    }
    throw new SheetConnectorHttpError(
      502,
      'Không thể kết nối tới Google Apps Script Web App. Vui lòng kiểm tra đường dẫn và kết nối mạng.'
    );
  } finally {
    clearTimeout(timer);
  }
}

async function sheetsApiRequest<T>(
  accessToken: string,
  url: string,
  init: RequestInit = {}
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONNECTOR_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => null)) as
      | (T & { error?: { message?: string; status?: string } })
      | null;
    if (!res.ok) {
      const msg = data?.error?.message || `HTTP ${res.status}`;
      if (res.status === 403 || res.status === 404) {
        throw new SheetConnectorHttpError(
          res.status,
          `Service Account chưa có quyền truy cập Spreadsheet hoặc không tìm thấy file Google Sheet (${msg}). Hãy chia sẻ file Google Sheet cho email của Service Account với quyền Người chỉnh sửa (Editor).`
        );
      }
      throw new SheetConnectorHttpError(502, `Lỗi Google Sheets API: ${msg}`);
    }
    if (!data) {
      throw new SheetConnectorHttpError(502, 'Google Sheets API không trả về dữ liệu hợp lệ.');
    }
    return data;
  } catch (err) {
    if (err instanceof SheetConnectorHttpError) throw err;
    throw new SheetConnectorHttpError(502, 'Không thể kết nối Google Sheets API v4.');
  } finally {
    clearTimeout(timer);
  }
}

function escapeSheetTitleForA1(title: string): string {
  const clean = title.trim().replace(/'/g, "''");
  return `'${clean}'`;
}

async function ensureServiceAccountTabs(
  accessToken: string,
  spreadsheetId: string,
  tabNames: string[]
): Promise<{ spreadsheetTitle: string; existingTabs: string[] }> {
  const metaUrl = `${SHEETS_API_BASE}/${encodeURIComponent(
    spreadsheetId
  )}?fields=properties.title,sheets.properties.title`;
  const meta = await sheetsApiRequest<{
    properties?: { title?: string };
    sheets?: Array<{ properties?: { title?: string } }>;
  }>(accessToken, metaUrl, { method: 'GET' });

  const existingTabs = (meta.sheets ?? [])
    .map((s) => s.properties?.title?.trim() ?? '')
    .filter(Boolean);
  const existingSet = new Set(existingTabs);
  const missingTabs = Array.from(
    new Set(tabNames.map((t) => t.trim()).filter((t) => t && !existingSet.has(t)))
  );

  if (missingTabs.length > 0) {
    await sheetsApiRequest(
      accessToken,
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: missingTabs.map((title) => ({
            addSheet: { properties: { title } },
          })),
        }),
      }
    );
    existingTabs.push(...missingTabs);
  }

  return {
    spreadsheetTitle: meta.properties?.title?.trim() || spreadsheetId,
    existingTabs,
  };
}

export function isSheetConnectorConfigured(cfg: SheetConnectorConfig): boolean {
  if (cfg.mode === 'apps_script') {
    return isValidAppsScriptWebAppUrl(cfg.appsScriptUrl);
  }
  if (cfg.mode === 'service_account') {
    return (
      Boolean(extractSpreadsheetId(cfg.spreadsheetId)) &&
      Boolean(cfg.serviceAccountJson.trim())
    );
  }
  return false;
}

export interface SheetConnectionTestReport {
  ok: boolean;
  mode: SheetConnectorMode;
  spreadsheetTitle: string;
  spreadsheetId: string;
  tabs: string[];
  testedAtIso: string;
  detail: string;
}

export async function testGoogleSheetConnection(
  cfg: SheetConnectorConfig
): Promise<SheetConnectionTestReport> {
  const testedAtIso = new Date().toISOString();
  if (!isSheetConnectorConfigured(cfg)) {
    throw new SheetConnectorHttpError(
      400,
      'Chưa cấu hình đầy đủ thông tin kết nối Google Sheet (Apps Script Web App URL hoặc Service Account JSON + Spreadsheet ID).'
    );
  }

  if (cfg.mode === 'apps_script') {
    const res = await fetchAppsScriptWithSsrfGuard(cfg.appsScriptUrl, {
      action: 'ping',
      secret: cfg.appsScriptSecret || '',
      requiredTabs: [
        cfg.accountsSheetName,
        cfg.unitsSheetName,
        cfg.tasksSheetName,
        cfg.targetsSheetName,
        cfg.logsSheetName,
      ].filter(Boolean),
    });
    const tabs = Array.isArray(res.tabs)
      ? res.tabs.map((x) => String(x))
      : [];
    const spreadsheetTitle =
      typeof res.spreadsheetTitle === 'string' && res.spreadsheetTitle.trim()
        ? res.spreadsheetTitle.trim()
        : 'Google Sheet (Apps Script)';
    const spreadsheetId =
      typeof res.spreadsheetId === 'string' && res.spreadsheetId.trim()
        ? res.spreadsheetId.trim()
        : extractSpreadsheetId(cfg.spreadsheetId);

    return {
      ok: true,
      mode: 'apps_script',
      spreadsheetTitle,
      spreadsheetId,
      tabs,
      testedAtIso,
      detail: `Đã kết nối thành công tới "${spreadsheetTitle}" qua Google Apps Script Web App (${tabs.length} trang tính).`,
    };
  }

  const spreadsheetId = extractSpreadsheetId(cfg.spreadsheetId);
  const accessToken = await getServiceAccountAccessToken(cfg.serviceAccountJson);
  const meta = await ensureServiceAccountTabs(accessToken, spreadsheetId, [
    cfg.accountsSheetName,
    cfg.unitsSheetName,
    cfg.tasksSheetName,
    cfg.targetsSheetName,
    cfg.logsSheetName,
  ]);
  return {
    ok: true,
    mode: 'service_account',
    spreadsheetTitle: meta.spreadsheetTitle,
    spreadsheetId,
    tabs: meta.existingTabs,
    testedAtIso,
    detail: `Đã kết nối thành công tới "${meta.spreadsheetTitle}" qua Service Account (${meta.existingTabs.length} trang tính).`,
  };
}

export async function readGoogleSheetTab(
  cfg: SheetConnectorConfig,
  tabName: string
): Promise<unknown[][]> {
  if (!isSheetConnectorConfigured(cfg)) {
    throw new SheetConnectorHttpError(400, 'Chưa cấu hình kết nối Google Sheet trên máy chủ.');
  }

  if (cfg.mode === 'apps_script') {
    const res = await fetchAppsScriptWithSsrfGuard(cfg.appsScriptUrl, {
      action: 'readTab',
      secret: cfg.appsScriptSecret || '',
      tabName,
    });
    return Array.isArray(res.rows) ? (res.rows as unknown[][]) : [];
  }

  const spreadsheetId = extractSpreadsheetId(cfg.spreadsheetId);
  const accessToken = await getServiceAccountAccessToken(cfg.serviceAccountJson);
  await ensureServiceAccountTabs(accessToken, spreadsheetId, [tabName]);

  const range = `${escapeSheetTitleForA1(tabName)}!A1:Z5000`;
  const url = `${SHEETS_API_BASE}/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(range)}?majorDimension=ROWS`;
  const data = await sheetsApiRequest<{ values?: unknown[][] }>(accessToken, url, {
    method: 'GET',
  });
  return Array.isArray(data.values) ? data.values : [];
}

export async function writeGoogleSheetTab(
  cfg: SheetConnectorConfig,
  tabName: string,
  rows: Array<Array<string | number>>
): Promise<{ rowsWritten: number }> {
  if (!isSheetConnectorConfigured(cfg)) {
    throw new SheetConnectorHttpError(400, 'Chưa cấu hình kết nối Google Sheet trên máy chủ.');
  }

  if (cfg.mode === 'apps_script') {
    await fetchAppsScriptWithSsrfGuard(cfg.appsScriptUrl, {
      action: 'writeTab',
      secret: cfg.appsScriptSecret || '',
      tabName,
      rows,
    });
    return { rowsWritten: rows.length };
  }

  const spreadsheetId = extractSpreadsheetId(cfg.spreadsheetId);
  const accessToken = await getServiceAccountAccessToken(cfg.serviceAccountJson);
  await ensureServiceAccountTabs(accessToken, spreadsheetId, [tabName]);

  const clearRange = `${escapeSheetTitleForA1(tabName)}!A1:Z5000`;
  await sheetsApiRequest(
    accessToken,
    `${SHEETS_API_BASE}/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(clearRange)}:clear`,
    {
      method: 'POST',
      body: JSON.stringify({}),
    }
  );

  if (rows.length > 0) {
    const writeRange = `${escapeSheetTitleForA1(tabName)}!A1`;
    await sheetsApiRequest(
      accessToken,
      `${SHEETS_API_BASE}/${encodeURIComponent(
        spreadsheetId
      )}/values/${encodeURIComponent(writeRange)}?valueInputOption=RAW`,
      {
        method: 'PUT',
        body: JSON.stringify({
          range: writeRange,
          majorDimension: 'ROWS',
          values: rows,
        }),
      }
    );
  }

  return { rowsWritten: rows.length };
}

export async function readGoogleSheetTabsBatch(
  cfg: SheetConnectorConfig,
  tabNames: string[]
): Promise<Record<string, unknown[][]>> {
  if (!isSheetConnectorConfigured(cfg)) {
    throw new SheetConnectorHttpError(400, 'Chưa cấu hình kết nối Google Sheet trên máy chủ.');
  }

  if (cfg.mode === 'apps_script') {
    const res = await fetchAppsScriptWithSsrfGuard(cfg.appsScriptUrl, {
      action: 'readTabs',
      secret: cfg.appsScriptSecret || '',
      tabNames,
    });
    const out: Record<string, unknown[][]> = {};
    const tabsObj =
      res.tabsData && typeof res.tabsData === 'object'
        ? (res.tabsData as Record<string, unknown>)
        : {};
    for (const tab of tabNames) {
      out[tab] = Array.isArray(tabsObj[tab]) ? (tabsObj[tab] as unknown[][]) : [];
    }
    return out;
  }

  const spreadsheetId = extractSpreadsheetId(cfg.spreadsheetId);
  const accessToken = await getServiceAccountAccessToken(cfg.serviceAccountJson);
  await ensureServiceAccountTabs(accessToken, spreadsheetId, tabNames);

  const params = new URLSearchParams();
  for (const tab of tabNames) {
    params.append('ranges', `${escapeSheetTitleForA1(tab)}!A1:Z5000`);
  }
  params.set('majorDimension', 'ROWS');
  const data = await sheetsApiRequest<{
    valueRanges?: Array<{ range?: string; values?: unknown[][] }>;
  }>(
    accessToken,
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchGet?${params.toString()}`,
    { method: 'GET' }
  );

  const out: Record<string, unknown[][]> = {};
  tabNames.forEach((tab, idx) => {
    const vr = data.valueRanges?.[idx];
    out[tab] = Array.isArray(vr?.values) ? vr.values : [];
  });
  return out;
}

export async function writeGoogleSheetTabsBatch(
  cfg: SheetConnectorConfig,
  tabsData: Record<string, Array<Array<string | number>>>
): Promise<Record<string, number>> {
  if (!isSheetConnectorConfigured(cfg)) {
    throw new SheetConnectorHttpError(400, 'Chưa cấu hình kết nối Google Sheet trên máy chủ.');
  }

  const tabNames = Object.keys(tabsData);
  if (cfg.mode === 'apps_script') {
    await fetchAppsScriptWithSsrfGuard(cfg.appsScriptUrl, {
      action: 'writeTabs',
      secret: cfg.appsScriptSecret || '',
      tabsData,
    });
    const counts: Record<string, number> = {};
    for (const tab of tabNames) {
      counts[tab] = tabsData[tab]?.length ?? 0;
    }
    return counts;
  }

  const counts: Record<string, number> = {};
  for (const tab of tabNames) {
    const { rowsWritten } = await writeGoogleSheetTab(cfg, tab, tabsData[tab] ?? []);
    counts[tab] = rowsWritten;
  }
  return counts;
}

export const GOOGLE_APPS_SCRIPT_TEMPLATE = `/**
 * Google Apps Script Bridge hợp nhất (Google Sheets + Google Drive công khai & Lưu trữ Tập trung)
 * Hướng dẫn cài đặt:
 * 1. Mở Google Sheet của tài khoản nguồn -> Tiện ích mở rộng (Extensions) -> Apps Script.
 * 2. Dán toàn bộ mã này vào Code.gs (tùy chọn đặt SHARED_SECRET nếu muốn tăng bảo mật).
 * 3. Bấm Triển khai (Deploy) -> Quản lý các bản triển khai (hoặc Triển khai mới) -> Ứng dụng web (Web app).
 * 4. Thực thi dưới danh nghĩa: "Tôi (Me)" | Ai có quyền truy cập: "Bất kỳ ai (Anyone)".
 * 5. Cấp quyền Google Sheets & Google Drive khi Google hỏi xác nhận.
 * 6. Dán URL Web App (/exec) vào mục Cấu hình 1 lần (Quản trị Hệ thống / Lưu trữ).
 */
var SHARED_SECRET = ''; // Đặt giống mã bí mật trong ứng dụng (nếu có)

function doPost(e) {
  try {
    var payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (SHARED_SECRET && String(payload.secret || '') !== SHARED_SECRET) {
      return jsonResponse({ ok: false, error: 'Sai mã bí mật Apps Script (secret).' });
    }

    var action = String(payload.action || 'ping');

    // ===== STORAGE IDS PERSISTENCE =====
    if (action === 'saveStorageIds') {
      var nextSheetId = String(payload.spreadsheetId || '').trim();
      var nextRootFolderId = String(payload.rootFolderId || '').trim();
      if (nextSheetId) {
        SpreadsheetApp.openById(nextSheetId);
        setGasScriptProp('CENTRAL_SPREADSHEET_ID', nextSheetId);
      }
      if (nextRootFolderId) {
        DriveApp.getFolderById(nextRootFolderId);
        setGasScriptProp('CENTRAL_ROOT_FOLDER_ID', nextRootFolderId);
      }
      return jsonResponse({
        ok: true,
        spreadsheetId: getGasScriptProp('CENTRAL_SPREADSHEET_ID', ''),
        rootFolderId: getGasScriptProp('CENTRAL_ROOT_FOLDER_ID', '')
      });
    }

    // ===== GOOGLE DRIVE (Cả Thư mục công khai mặc định & Cây Lưu trữ Tập trung) =====
    if (action === 'driveEnsurePublicFolder') {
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
        rootFolder = findOrCreateDriveChildFolder(DriveApp.getRootFolder(), rootName);
      }

      var docsFolder = findOrCreateDriveChildFolder(rootFolder, docsName);
      var backupsFolder = findOrCreateDriveChildFolder(rootFolder, backupsName);

      // Cấp quyền công khai: Ai có đường link đều có quyền chỉnh sửa & tải tệp
      applyPublicEditSharing(rootFolder);
      applyPublicEditSharing(docsFolder);
      applyPublicEditSharing(backupsFolder);

      if (!getGasScriptProp('CENTRAL_ROOT_FOLDER_ID', '')) {
        setGasScriptProp('CENTRAL_ROOT_FOLDER_ID', rootFolder.getId());
      }

      var sourceEmail = '';
      try {
        sourceEmail = Session.getEffectiveUser().getEmail() || '';
      } catch (_emailErr) {
        sourceEmail = '';
      }

      return jsonResponse({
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
      });
    }

    if (action === 'drivePing') {
      var pingFolderId = String(payload.folderId || getGasScriptProp('CENTRAL_ROOT_FOLDER_ID', '')).trim();
      if (!pingFolderId) {
        return jsonResponse({ ok: false, error: 'Chưa nhập Root Folder ID của Google Drive.' });
      }
      var pingFolder = DriveApp.getFolderById(pingFolderId);
      var childNames = [];
      var pIter = pingFolder.getFolders();
      while (pIter.hasNext() && childNames.length < 30) {
        var child = pIter.next();
        if (!child.isTrashed()) childNames.push(child.getName());
      }
      return jsonResponse({
        ok: true,
        folderId: pingFolder.getId(),
        folderName: pingFolder.getName(),
        folderUrl: pingFolder.getUrl(),
        childFolders: childNames,
        testedAtIso: new Date().toISOString()
      });
    }

    if (action === 'driveEnsureTree') {
      var treeRootId = String(payload.folderId || getGasScriptProp('CENTRAL_ROOT_FOLDER_ID', '')).trim();
      if (!treeRootId) {
        return jsonResponse({ ok: false, error: 'Chưa cấu hình Root Folder ID cho Google Drive.' });
      }
      setGasScriptProp('CENTRAL_ROOT_FOLDER_ID', treeRootId);
      var treeRoot = DriveApp.getFolderById(treeRootId);
      var dataRoot = findOrCreateDriveChildFolder(treeRoot, '01_DATA_FILES');
      var backupRoot = findOrCreateDriveChildFolder(treeRoot, '02_SYSTEM_BACKUP');
      var archiveRoot = findOrCreateDriveChildFolder(treeRoot, '03_ARCHIVE');
      var tempRoot = findOrCreateDriveChildFolder(treeRoot, '04_TEMPORARY');

      var backupSubs = {};
      ['DATABASE_BACKUP', 'FILE_BACKUP', 'CONFIG_BACKUP'].forEach(function (subName) {
        backupSubs[subName] = findOrCreateDriveChildFolder(backupRoot, subName).getId();
      });

      var ssTree = getTargetSpreadsheet();
      var modSheet = ssTree ? ssTree.getSheetByName('MODULES') : null;
      var moduleEntries = [];
      if (modSheet && modSheet.getLastRow() > 1) {
        var modRows = readAllRows(modSheet);
        var headers = modRows[0] || [];
        var codeIdx = headers.indexOf('module_code');
        var folderCodeIdx = headers.indexOf('drive_folder_code');
        var statusIdx = headers.indexOf('status');
        for (var mr = 1; mr < modRows.length; mr++) {
          var row = modRows[mr];
          var modStatus = statusIdx >= 0 ? String(row[statusIdx] || '').toUpperCase() : 'ACTIVE';
          if (modStatus === 'DELETED') continue;
          var modCode = codeIdx >= 0 ? String(row[codeIdx] || '').trim() : '';
          var folderCode = folderCodeIdx >= 0 ? String(row[folderCodeIdx] || '').trim() : modCode;
          if (modCode) {
            moduleEntries.push({ moduleCode: modCode, folderCode: folderCode || modCode });
          }
        }
      }
      if (moduleEntries.length === 0) {
        moduleEntries = [
          { moduleCode: 'MOD_UNITS', folderCode: 'MODULE_01' },
          { moduleCode: 'MOD_TASKS', folderCode: 'MODULE_02' },
          { moduleCode: 'MOD_TARGETS', folderCode: 'MODULE_03' },
          { moduleCode: 'MOD_DOCUMENTS', folderCode: 'MODULE_04' },
          { moduleCode: 'MOD_STORAGE_ADMIN', folderCode: 'MODULE_05' }
        ];
      }

      var moduleTree = [];
      moduleEntries.forEach(function (entry) {
        var modFolder = findOrCreateDriveChildFolder(dataRoot, entry.folderCode);
        ['DOCUMENTS', 'IMAGES', 'ATTACHMENTS'].forEach(function (subName) {
          findOrCreateDriveChildFolder(modFolder, subName);
        });
        moduleTree.push({
          moduleCode: entry.moduleCode,
          folderCode: entry.folderCode,
          folderId: modFolder.getId()
        });
      });

      setGasScriptProp('DRIVE_DATA_FILES_ID', dataRoot.getId());
      setGasScriptProp('DRIVE_BACKUP_ROOT_ID', backupRoot.getId());
      setGasScriptProp('DRIVE_ARCHIVE_ID', archiveRoot.getId());
      setGasScriptProp('DRIVE_TEMP_ID', tempRoot.getId());

      return jsonResponse({
        ok: true,
        rootFolderId: treeRoot.getId(),
        rootFolderName: treeRoot.getName(),
        rootFolderUrl: treeRoot.getUrl(),
        folders: {
          dataFilesId: dataRoot.getId(),
          backupRootId: backupRoot.getId(),
          backupSubs: backupSubs,
          archiveId: archiveRoot.getId(),
          temporaryId: tempRoot.getId(),
          modules: moduleTree
        }
      });
    }

    if (action === 'driveBrowse') {
      var browseId = String(payload.folderId || getGasScriptProp('CENTRAL_ROOT_FOLDER_ID', '')).trim();
      if (!browseId) {
        return jsonResponse({ ok: false, error: 'Chưa cấu hình Root Folder ID của Google Drive.' });
      }
      var browseFolder = DriveApp.getFolderById(browseId);
      var subFolders = [];
      var bfIter = browseFolder.getFolders();
      while (bfIter.hasNext() && subFolders.length < 100) {
        var sub = bfIter.next();
        if (sub.isTrashed()) continue;
        subFolders.push({
          id: sub.getId(),
          name: sub.getName(),
          url: sub.getUrl(),
          updatedAtIso: sub.getLastUpdated().toISOString()
        });
      }
      var subFiles = [];
      var bFileIter = browseFolder.getFiles();
      while (bFileIter.hasNext() && subFiles.length < 100) {
        var bf = bFileIter.next();
        if (bf.isTrashed()) continue;
        subFiles.push({
          id: bf.getId(),
          name: bf.getName(),
          mimeType: bf.getMimeType(),
          sizeBytes: bf.getSize(),
          url: bf.getUrl(),
          updatedAtIso: bf.getLastUpdated().toISOString()
        });
      }
      return jsonResponse({
        ok: true,
        currentFolder: {
          id: browseFolder.getId(),
          name: browseFolder.getName(),
          url: browseFolder.getUrl(),
          updatedAtIso: browseFolder.getLastUpdated().toISOString()
        },
        folders: subFolders,
        files: subFiles
      });
    }

    if (action === 'driveUploadFile') {
      var targetFolderId = String(payload.folderId || '').trim();
      var fileName = String(payload.fileName || 'tai-lieu.bin').trim() || 'tai-lieu.bin';
      var mimeType = String(payload.mimeType || 'application/octet-stream').trim();
      var base64Data = String(payload.base64Data || '').trim();
      if (!base64Data) {
        return jsonResponse({ ok: false, error: 'Thiếu dữ liệu tệp base64Data.' });
      }
      var targetFolder = null;
      if (targetFolderId) {
        targetFolder = DriveApp.getFolderById(targetFolderId);
      } else {
        var cfgRootId = getGasScriptProp('CENTRAL_ROOT_FOLDER_ID', '');
        if (!cfgRootId) {
          return jsonResponse({ ok: false, error: 'Thiếu folderId thư mục đích trên Google Drive.' });
        }
        var rootDrive = DriveApp.getFolderById(cfgRootId);
        var dataFilesRoot = findOrCreateDriveChildFolder(rootDrive, '01_DATA_FILES');
        var modCode = String(payload.module_code || 'MOD_DOCUMENTS').trim() || 'MOD_DOCUMENTS';
        var subCat = String(payload.sub_folder || 'ATTACHMENTS').trim().toUpperCase() || 'ATTACHMENTS';
        var modDir = findOrCreateDriveChildFolder(dataFilesRoot, modCode);
        targetFolder = findOrCreateDriveChildFolder(modDir, subCat);
      }
      var bytes = Utilities.base64Decode(base64Data);
      var blob = Utilities.newBlob(bytes, mimeType, fileName);
      var createdFile = targetFolder.createFile(blob);
      var publicPerm = String(payload.publicPermission || '').trim().toUpperCase();
      if (publicPerm === 'EDIT' || publicPerm === 'VIEW') {
        try {
          createdFile.setSharing(
            DriveApp.Access.ANYONE_WITH_LINK,
            publicPerm === 'EDIT' ? DriveApp.Permission.EDIT : DriveApp.Permission.VIEW
          );
        } catch (_shareErr) {
          try {
            createdFile.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
          } catch (_shareFallbackErr) {}
        }
      } else {
        try {
          createdFile.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
        } catch (_privErr) {}
      }
      return jsonResponse({
        ok: true,
        file: {
          file_id: createdFile.getId(),
          fileId: createdFile.getId(),
          file_name: createdFile.getName(),
          fileName: createdFile.getName(),
          folder_id: targetFolder.getId(),
          folderId: targetFolder.getId(),
          folder_path: targetFolder.getName(),
          drive_url: createdFile.getUrl(),
          webViewLink: createdFile.getUrl(),
          size_bytes: createdFile.getSize(),
          sizeBytes: createdFile.getSize()
        }
      });
    }

    if (action === 'driveDownloadFile') {
      var dlFileId = String(payload.fileId || '').trim();
      if (!dlFileId) {
        return jsonResponse({ ok: false, error: 'Thiếu fileId cần tải xuống.' });
      }
      var dlFile = DriveApp.getFileById(dlFileId);
      var dlBlob = dlFile.getBlob();
      return jsonResponse({
        ok: true,
        fileId: dlFile.getId(),
        fileName: dlFile.getName(),
        mimeType: dlBlob.getContentType(),
        sizeBytes: dlFile.getSize(),
        base64Data: Utilities.base64Encode(dlBlob.getBytes())
      });
    }

    if (action === 'driveMoveFile') {
      var moveId = String(payload.fileId || '').trim();
      var destId = String(payload.targetFolderId || '').trim();
      if (!moveId || !destId) {
        return jsonResponse({ ok: false, error: 'Thiếu fileId hoặc targetFolderId.' });
      }
      var mFile = DriveApp.getFileById(moveId);
      var mDest = DriveApp.getFolderById(destId);
      mFile.moveTo(mDest);
      return jsonResponse({ ok: true, folderId: mDest.getId(), folderName: mDest.getName() });
    }

    if (action === 'driveSoftDeleteFile') {
      var softId = String(payload.fileId || '').trim();
      if (!softId) {
        return jsonResponse({ ok: false, error: 'Thiếu fileId cần lưu trữ tạm.' });
      }
      var sFile = DriveApp.getFileById(softId);
      var archiveDestId = String(payload.targetFolderId || getGasScriptProp('DRIVE_ARCHIVE_ID', '')).trim();
      var archiveDest = null;
      if (archiveDestId) {
        archiveDest = DriveApp.getFolderById(archiveDestId);
      } else {
        var rIdForArch = getGasScriptProp('CENTRAL_ROOT_FOLDER_ID', '');
        if (!rIdForArch) {
          return jsonResponse({ ok: false, error: 'Chưa cấu hình thư mục 03_ARCHIVE.' });
        }
        archiveDest = findOrCreateDriveChildFolder(DriveApp.getFolderById(rIdForArch), '03_ARCHIVE');
      }
      sFile.moveTo(archiveDest);
      return jsonResponse({ ok: true, folderId: archiveDest.getId(), folderName: archiveDest.getName() });
    }

    if (action === 'driveRestoreFile') {
      var resId = String(payload.fileId || '').trim();
      if (!resId) {
        return jsonResponse({ ok: false, error: 'Thiếu fileId cần khôi phục.' });
      }
      var rFile = DriveApp.getFileById(resId);
      var resDestId = String(payload.targetFolderId || getGasScriptProp('DRIVE_DATA_FILES_ID', '')).trim();
      var resDest = null;
      if (resDestId) {
        resDest = DriveApp.getFolderById(resDestId);
      } else {
        var rIdForRes = getGasScriptProp('CENTRAL_ROOT_FOLDER_ID', '');
        if (!rIdForRes) {
          return jsonResponse({ ok: false, error: 'Chưa cấu hình thư mục 01_DATA_FILES.' });
        }
        resDest = findOrCreateDriveChildFolder(DriveApp.getFolderById(rIdForRes), '01_DATA_FILES');
      }
      rFile.moveTo(resDest);
      return jsonResponse({ ok: true, folderId: resDest.getId(), folderName: resDest.getName() });
    }

    if (action === 'driveListFiles') {
      var listFolderId = String(payload.folderId || '').trim();
      if (!listFolderId) {
        return jsonResponse({ ok: true, files: [] });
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
      return jsonResponse({ ok: true, files: items });
    }

    if (action === 'driveDeleteFile') {
      var deleteFileId = String(payload.fileId || '').trim();
      if (!deleteFileId) {
        return jsonResponse({ ok: false, error: 'Thiếu fileId cần xóa.' });
      }
      try {
        var fileToTrash = DriveApp.getFileById(deleteFileId);
        fileToTrash.setTrashed(true);
      } catch (_delErr) {
        // Bỏ qua nếu tệp đã được xóa trước đó
      }
      return jsonResponse({ ok: true });
    }

    // ===== GOOGLE SHEETS =====
    var ss = getTargetSpreadsheet();
    if (!ss) {
      return jsonResponse({ ok: false, error: 'Không tìm thấy Google Spreadsheet đang gắn với Apps Script.' });
    }

    if (action === 'ping') {
      var requiredTabs = Array.isArray(payload.requiredTabs) ? payload.requiredTabs : [];
      requiredTabs.forEach(function (name) {
        if (name) ensureSheetTab(ss, String(name));
      });
      var tabs = ss.getSheets().map(function (s) { return s.getName(); });
      return jsonResponse({
        ok: true,
        spreadsheetId: ss.getId(),
        spreadsheetTitle: ss.getName(),
        tabs: tabs
      });
    }

    if (action === 'readTab') {
      var sheet = ensureSheetTab(ss, String(payload.tabName || 'Tai_khoan'));
      return jsonResponse({ ok: true, rows: readAllRows(sheet) });
    }

    if (action === 'writeTab') {
      var target = ensureSheetTab(ss, String(payload.tabName || 'Tai_khoan'));
      writeAllRows(target, Array.isArray(payload.rows) ? payload.rows : []);
      return jsonResponse({ ok: true });
    }

    if (action === 'readTabs') {
      var names = Array.isArray(payload.tabNames) ? payload.tabNames : [];
      var tabsData = {};
      names.forEach(function (name) {
        if (!name) return;
        var s = ensureSheetTab(ss, String(name));
        tabsData[name] = readAllRows(s);
      });
      return jsonResponse({ ok: true, tabsData: tabsData });
    }

    if (action === 'writeTabs') {
      var map = payload.tabsData || {};
      Object.keys(map).forEach(function (name) {
        var s = ensureSheetTab(ss, String(name));
        writeAllRows(s, Array.isArray(map[name]) ? map[name] : []);
      });
      return jsonResponse({ ok: true });
    }

    return jsonResponse({ ok: false, error: 'Hành động không được hỗ trợ: ' + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function getGasScriptProp(key, fallbackVal) {
  var val = PropertiesService.getScriptProperties().getProperty(key);
  return val !== null && val !== undefined && String(val).trim() ? String(val).trim() : (fallbackVal || '');
}

function setGasScriptProp(key, value) {
  PropertiesService.getScriptProperties().setProperty(key, String(value || ''));
}

function getTargetSpreadsheet() {
  var cfgId = getGasScriptProp('CENTRAL_SPREADSHEET_ID', '');
  if (cfgId) {
    try {
      return SpreadsheetApp.openById(cfgId);
    } catch (_openErr) {}
  }
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) {
    setGasScriptProp('CENTRAL_SPREADSHEET_ID', active.getId());
  }
  return active;
}

function findOrCreateDriveChildFolder(parent, name) {
  var it = parent.getFoldersByName(name);
  while (it.hasNext()) {
    var candidate = it.next();
    if (!candidate.isTrashed()) return candidate;
  }
  return parent.createFolder(name);
}

function applyPublicEditSharing(folder) {
  try {
    folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.EDIT);
  } catch (_err) {
    // Fallback nếu miền Workspace giới hạn quyền chia sẻ bên ngoài
    try {
      folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    } catch (_err2) {}
  }
}

function ensureSheetTab(ss, name) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  return sheet;
}

function readAllRows(sheet) {
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < 1 || lastCol < 1) return [];
  return sheet.getRange(1, 1, lastRow, lastCol).getDisplayValues();
}

function writeAllRows(sheet, rows) {
  sheet.clearContents();
  if (!rows || !rows.length) return;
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

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
`;
