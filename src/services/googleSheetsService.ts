import type { ActivityLogItem, TargetItem, TaskItem, UnitConfig } from '../types/domain';
import { extractSpreadsheetIdFromInput } from '../utils/storageConfig';
import {
  decodeWorkspaceFromGoogleSheets,
  DEFAULT_UNITS_SHEET_NAME,
  encodeWorkspaceToGoogleSheets,
  type WorkspaceDataset,
} from '../utils/sheetsCodec';
import { trackSheetsApiCall } from '../utils/apiUsageTracker';

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

export interface SpreadsheetInspectionResult {
  spreadsheetId: string;
  title: string;
  sheetNames: string[];
  spreadsheetUrl: string;
}

export interface SheetsSyncResult {
  spreadsheetId: string;
  title: string;
  spreadsheetUrl: string;
  totalRowsSynced: number;
  syncedAtIso: string;
}

export interface SheetsReadResult extends WorkspaceDataset {
  spreadsheetId: string;
  title: string;
  spreadsheetUrl: string;
  loadedAtIso: string;
  sheetNames: string[];
}

async function parseGoogleApiError(res: Response, fallback: string): Promise<Error> {
  const payload = (await res.json().catch(() => null)) as {
    error?: { message?: string; status?: string };
  } | null;
  const rawMsg = payload?.error?.message || '';
  if (res.status === 401) {
    return new Error(
      'Phiên kết nối Google Sheets đã hết hạn. Vui lòng bấm "Kết nối lại Google Sheets".'
    );
  }
  if (res.status === 403) {
    return new Error(
      'Tài khoản Google chưa được cấp quyền chỉnh sửa tệp Google Sheet này hoặc chưa cấp quyền Google Sheets.'
    );
  }
  if (res.status === 404) {
    return new Error(
      'Không tìm thấy Google Spreadsheet theo ID đã nhập. Vui lòng kiểm tra lại đường dẫn hoặc ID.'
    );
  }
  return new Error(rawMsg ? `${fallback}: ${rawMsg}` : fallback);
}

function escapeSheetRange(sheetName: string, range = ''): string {
  const safeName = sheetName.replace(/'/g, "''");
  const full = range ? `'${safeName}'!${range}` : `'${safeName}'`;
  return encodeURIComponent(full);
}

export async function inspectGoogleSpreadsheet(
  rawIdOrUrl: string,
  accessToken: string
): Promise<SpreadsheetInspectionResult> {
  const spreadsheetId = extractSpreadsheetIdFromInput(rawIdOrUrl);
  if (!spreadsheetId) {
    throw new Error('Vui lòng nhập Spreadsheet ID hoặc đường dẫn Google Sheet.');
  }

  const res = await fetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(
      spreadsheetId
    )}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties.title`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );

  if (!res.ok) {
    trackSheetsApiCall({
      kind: 'inspect',
      detail: spreadsheetId,
      status: 'error',
    });
    throw await parseGoogleApiError(res, 'Không thể đọc thông tin Google Sheet');
  }

  const data = (await res.json()) as {
    spreadsheetId?: string;
    spreadsheetUrl?: string;
    properties?: { title?: string };
    sheets?: Array<{ properties?: { title?: string } }>;
  };

  const title = data.properties?.title || 'Bảng tính Google Sheets';
  trackSheetsApiCall({
    kind: 'inspect',
    detail: title,
    status: 'ok',
  });

  return {
    spreadsheetId: data.spreadsheetId || spreadsheetId,
    title,
    sheetNames:
      data.sheets
        ?.map((s) => s.properties?.title || '')
        .filter((t) => t.length > 0) ?? [],
    spreadsheetUrl:
      data.spreadsheetUrl ||
      `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/edit`,
  };
}

export async function createGoogleSpreadsheetForApp(
  params: {
    title: string;
    tasksSheetName: string;
    targetsSheetName: string;
    logsSheetName: string;
  },
  accessToken: string
): Promise<SpreadsheetInspectionResult> {
  const sheetTitles = [
    params.tasksSheetName.trim() || 'Nhiem_vu',
    params.targetsSheetName.trim() || 'Chi_tieu',
    params.logsSheetName.trim() || 'Nhat_ky',
    DEFAULT_UNITS_SHEET_NAME,
  ];

  const res = await fetch(SHEETS_API_BASE, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      properties: {
        title: params.title.trim() || 'Theo dõi nhiệm vụ Đảng ủy xã Hướng Lập',
      },
      sheets: sheetTitles.map((title, idx) => ({
        properties: {
          title,
          index: idx,
          gridProperties: { frozenRowCount: 1 },
        },
      })),
    }),
  });

  if (!res.ok) {
    trackSheetsApiCall({
      kind: 'create',
      detail: params.title || 'Bảng tính mới',
      status: 'error',
    });
    throw await parseGoogleApiError(res, 'Không thể tạo Google Sheet mới');
  }

  const data = (await res.json()) as {
    spreadsheetId: string;
    spreadsheetUrl?: string;
    properties?: { title?: string };
    sheets?: Array<{ properties?: { title?: string } }>;
  };

  const title = data.properties?.title || params.title;
  trackSheetsApiCall({
    kind: 'create',
    detail: title,
    status: 'ok',
  });

  return {
    spreadsheetId: data.spreadsheetId,
    title,
    sheetNames:
      data.sheets?.map((s) => s.properties?.title || '').filter(Boolean) ??
      sheetTitles,
    spreadsheetUrl:
      data.spreadsheetUrl ||
      `https://docs.google.com/spreadsheets/d/${encodeURIComponent(data.spreadsheetId)}/edit`,
  };
}

async function ensureSheetTabsExist(
  spreadsheetId: string,
  requiredTabs: string[],
  existingTabs: string[],
  accessToken: string
): Promise<void> {
  const existingSet = new Set(existingTabs);
  const missingTabs = requiredTabs.filter((t) => !existingSet.has(t));
  if (missingTabs.length === 0) return;

  const res = await fetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: missingTabs.map((title) => ({
          addSheet: {
            properties: {
              title,
              gridProperties: { frozenRowCount: 1 },
            },
          },
        })),
      }),
    }
  );

  if (!res.ok) {
    throw await parseGoogleApiError(
      res,
      'Không thể tạo bổ sung trang tính trong Google Sheet'
    );
  }
}

async function replaceSheetValues(
  spreadsheetId: string,
  sheetName: string,
  rows: Array<Array<string | number>>,
  accessToken: string
): Promise<void> {
  const clearRes = await fetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(
      spreadsheetId
    )}/values/${escapeSheetRange(sheetName)}:clear`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
    }
  );

  if (!clearRes.ok) {
    throw await parseGoogleApiError(
      clearRes,
      `Không thể làm sạch trang tính "${sheetName}"`
    );
  }

  const updateRes = await fetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(
      spreadsheetId
    )}/values/${escapeSheetRange(sheetName, 'A1')}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        range: `'${sheetName.replace(/'/g, "''")}'!A1`,
        majorDimension: 'ROWS',
        values: rows,
      }),
    }
  );

  if (!updateRes.ok) {
    throw await parseGoogleApiError(
      updateRes,
      `Không thể ghi dữ liệu vào trang tính "${sheetName}"`
    );
  }
}

export async function syncWorkspaceToGoogleSheets(params: {
  spreadsheetId: string;
  tasksSheetName: string;
  targetsSheetName: string;
  logsSheetName: string;
  unitsSheetName?: string;
  units?: UnitConfig[];
  tasks: TaskItem[];
  targets: TargetItem[];
  logs: ActivityLogItem[];
  accessToken: string;
}): Promise<SheetsSyncResult> {
  const info = await inspectGoogleSpreadsheet(
    params.spreadsheetId,
    params.accessToken
  );

  const tasksTab = params.tasksSheetName.trim() || 'Nhiem_vu';
  const targetsTab = params.targetsSheetName.trim() || 'Chi_tieu';
  const logsTab = params.logsSheetName.trim() || 'Nhat_ky';
  const unitsTab = (params.unitsSheetName ?? DEFAULT_UNITS_SHEET_NAME).trim() || DEFAULT_UNITS_SHEET_NAME;
  const includeUnits = Array.isArray(params.units);

  const requiredTabs = includeUnits
    ? [tasksTab, targetsTab, logsTab, unitsTab]
    : [tasksTab, targetsTab, logsTab];

  try {
    await ensureSheetTabsExist(
      info.spreadsheetId,
      requiredTabs,
      info.sheetNames,
      params.accessToken
    );

    const { taskRows, targetRows, logRows, unitRows } = encodeWorkspaceToGoogleSheets({
      units: params.units ?? [],
      tasks: params.tasks,
      targets: params.targets,
      logs: params.logs,
    });

    await replaceSheetValues(info.spreadsheetId, tasksTab, taskRows, params.accessToken);
    await replaceSheetValues(info.spreadsheetId, targetsTab, targetRows, params.accessToken);
    await replaceSheetValues(info.spreadsheetId, logsTab, logRows, params.accessToken);
    if (includeUnits) {
      await replaceSheetValues(info.spreadsheetId, unitsTab, unitRows, params.accessToken);
    }

    const dataRowCount =
      Math.max(0, taskRows.length - 1) +
      Math.max(0, targetRows.length - 1) +
      Math.max(0, logRows.length - 1) +
      (includeUnits ? Math.max(0, unitRows.length - 1) : 0);

    trackSheetsApiCall({
      kind: 'sync',
      rowsSynced: dataRowCount,
      detail: info.title,
      status: 'ok',
    });

    return {
      spreadsheetId: info.spreadsheetId,
      title: info.title,
      spreadsheetUrl: info.spreadsheetUrl,
      totalRowsSynced: dataRowCount,
      syncedAtIso: new Date().toISOString(),
    };
  } catch (err) {
    trackSheetsApiCall({
      kind: 'sync',
      detail: info.title,
      status: 'error',
    });
    throw err;
  }
}

export async function readWorkspaceFromGoogleSheets(params: {
  spreadsheetId: string;
  tasksSheetName: string;
  targetsSheetName: string;
  logsSheetName: string;
  unitsSheetName?: string;
  accessToken: string;
}): Promise<SheetsReadResult> {
  const info = await inspectGoogleSpreadsheet(params.spreadsheetId, params.accessToken);
  const existingSet = new Set(info.sheetNames);

  const tasksTab = params.tasksSheetName.trim() || 'Nhiem_vu';
  const targetsTab = params.targetsSheetName.trim() || 'Chi_tieu';
  const logsTab = params.logsSheetName.trim() || 'Nhat_ky';
  const unitsTab = (params.unitsSheetName ?? DEFAULT_UNITS_SHEET_NAME).trim() || DEFAULT_UNITS_SHEET_NAME;

  const rangesToFetch: Array<{ key: 'tasks' | 'targets' | 'logs' | 'units'; tab: string }> = [];
  if (existingSet.has(tasksTab)) rangesToFetch.push({ key: 'tasks', tab: tasksTab });
  if (existingSet.has(targetsTab)) rangesToFetch.push({ key: 'targets', tab: targetsTab });
  if (existingSet.has(logsTab)) rangesToFetch.push({ key: 'logs', tab: logsTab });
  if (existingSet.has(unitsTab)) rangesToFetch.push({ key: 'units', tab: unitsTab });

  if (rangesToFetch.length === 0) {
    return {
      spreadsheetId: info.spreadsheetId,
      title: info.title,
      spreadsheetUrl: info.spreadsheetUrl,
      loadedAtIso: new Date().toISOString(),
      sheetNames: info.sheetNames,
      units: [],
      tasks: [],
      targets: [],
      logs: [],
    };
  }

  const queryParams = rangesToFetch
    .map((r) => `ranges=${escapeSheetRange(r.tab)}`)
    .join('&');

  const res = await fetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(info.spreadsheetId)}/values:batchGet?${queryParams}&valueRenderOption=UNFORMATTED_VALUE`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
      },
    }
  );

  if (!res.ok) {
    trackSheetsApiCall({
      kind: 'inspect',
      detail: `Đọc dữ liệu: ${info.title}`,
      status: 'error',
    });
    throw await parseGoogleApiError(res, 'Không thể đọc dữ liệu từ Google Sheets');
  }

  const payload = (await res.json()) as {
    valueRanges?: Array<{ range?: string; values?: unknown[][] }>;
  };

  const rowsByKey: Record<'tasks' | 'targets' | 'logs' | 'units', unknown[][]> = {
    tasks: [],
    targets: [],
    logs: [],
    units: [],
  };

  const valueRanges = Array.isArray(payload.valueRanges) ? payload.valueRanges : [];
  rangesToFetch.forEach((item, idx) => {
    const vr = valueRanges[idx];
    if (vr && Array.isArray(vr.values)) {
      rowsByKey[item.key] = vr.values;
    }
  });

  const decoded = decodeWorkspaceFromGoogleSheets({
    taskRows: rowsByKey.tasks,
    targetRows: rowsByKey.targets,
    logRows: rowsByKey.logs,
    unitRows: rowsByKey.units,
  });

  const totalLoaded =
    decoded.tasks.length +
    decoded.targets.length +
    decoded.units.length +
    decoded.logs.length;

  trackSheetsApiCall({
    kind: 'sync',
    rowsSynced: totalLoaded,
    detail: `Đọc từ Sheet: ${info.title}`,
    status: 'ok',
  });

  return {
    ...decoded,
    spreadsheetId: info.spreadsheetId,
    title: info.title,
    spreadsheetUrl: info.spreadsheetUrl,
    loadedAtIso: new Date().toISOString(),
    sheetNames: info.sheetNames,
  };
}
