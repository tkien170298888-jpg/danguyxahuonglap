import type { BackupScheduleFrequency, FilePolicyConfig } from '../types/centralStorage.ts';
import type { PublicDriveDefaultConfig } from './publicDriveLogic.ts';

export const SYSTEM_CONFIG_HEADERS = [
  'id',
  'config_key',
  'config_value',
  'category',
  'description',
  'schema_version',
  'updated_at',
  'updated_by',
] as const;

export const SYSTEM_CONFIG_KEYS = {
  SCHEMA_VERSION: 'SCHEMA_VERSION',
  SHEETS_CONNECTOR_SETTINGS: 'SHEETS_CONNECTOR_SETTINGS',
  DRIVE_DEFAULT_CONFIG: 'DRIVE_DEFAULT_CONFIG',
  AUTO_SYNC_AND_BACKUP: 'AUTO_SYNC_AND_BACKUP',
  FILE_POLICY: 'FILE_POLICY',
  STORAGE_SETUP_LOCK: 'STORAGE_SETUP_LOCK',
} as const;

export interface SystemConfigSheetsSettings {
  mode: 'apps_script' | 'service_account' | 'none';
  spreadsheetId: string;
  spreadsheetName: string;
  appsScriptUrl: string;
  hasAppsScriptSecret: boolean;
  hasServiceAccountJson: boolean;
  serviceAccountEmailHint: string;
}

export interface SystemConfigAutoSyncBackup {
  autoSyncEnabled: boolean;
  autoSyncIntervalSeconds: number;
  backupSchedule: BackupScheduleFrequency;
  lastSyncAtIso: string;
  lastBackupAtIso: string;
}

export interface SystemConfigSetupLock {
  locked: boolean;
  lockedAtIso: string;
  lockedBy: string;
  unlockedAtIso: string;
  unlockedBy: string;
}

export interface ParsedSystemConfigBundle {
  schemaVersion: string;
  sheetsSettings: SystemConfigSheetsSettings | null;
  driveDefault: Partial<PublicDriveDefaultConfig> | null;
  autoSyncAndBackup: SystemConfigAutoSyncBackup | null;
  filePolicy: Partial<FilePolicyConfig> | null;
  setupLock: SystemConfigSetupLock | null;
  foundKeys: string[];
}

export function clampAutoSyncIntervalSeconds(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 30;
  return Math.max(10, Math.min(300, Math.round(num)));
}

export function buildSystemConfigRows(params: {
  schemaVersion: string;
  updatedAtIso: string;
  updatedBy: string;
  sheetsSettings: SystemConfigSheetsSettings;
  driveDefault: PublicDriveDefaultConfig;
  autoSyncAndBackup: SystemConfigAutoSyncBackup;
  filePolicy: FilePolicyConfig;
  setupLock: SystemConfigSetupLock;
}): Array<Array<string | number>> {
  const actor = (params.updatedBy || 'system').trim().slice(0, 120) || 'system';
  const nowIso = params.updatedAtIso || new Date().toISOString();
  const ver = params.schemaVersion || '2.0.0';

  return [
    [...SYSTEM_CONFIG_HEADERS],
    [
      'cfg_schema_version',
      SYSTEM_CONFIG_KEYS.SCHEMA_VERSION,
      ver,
      'SYSTEM',
      'Phiên bản cấu trúc DATABASE_CENTRAL_SYSTEM',
      ver,
      nowIso,
      actor,
    ],
    [
      'cfg_sheets_connector',
      SYSTEM_CONFIG_KEYS.SHEETS_CONNECTOR_SETTINGS,
      JSON.stringify({
        mode: params.sheetsSettings.mode,
        spreadsheetId: params.sheetsSettings.spreadsheetId,
        spreadsheetName: params.sheetsSettings.spreadsheetName,
        appsScriptUrl: params.sheetsSettings.appsScriptUrl,
        hasAppsScriptSecret: Boolean(params.sheetsSettings.hasAppsScriptSecret),
        hasServiceAccountJson: Boolean(params.sheetsSettings.hasServiceAccountJson),
        serviceAccountEmailHint: params.sheetsSettings.serviceAccountEmailHint || '',
      }),
      'STORAGE_SHEETS',
      'Thông số kết nối Google Sheets & Apps Script Web App (/exec)',
      ver,
      nowIso,
      actor,
    ],
    [
      'cfg_drive_default',
      SYSTEM_CONFIG_KEYS.DRIVE_DEFAULT_CONFIG,
      JSON.stringify({
        enabled: Boolean(params.driveDefault.enabled),
        applyGlobally: params.driveDefault.applyGlobally !== false,
        publicAccessRole: 'anyone_writer',
        sourceAccountEmail: params.driveDefault.sourceAccountEmail || '',
        rootFolderId: params.driveDefault.rootFolderId || '',
        rootFolderName: params.driveDefault.rootFolderName || '',
        rootFolderUrl: params.driveDefault.rootFolderUrl || '',
        docsFolderId: params.driveDefault.docsFolderId || '',
        docsFolderName: params.driveDefault.docsFolderName || '',
        docsFolderUrl: params.driveDefault.docsFolderUrl || '',
        backupsFolderId: params.driveDefault.backupsFolderId || '',
        backupsFolderName: params.driveDefault.backupsFolderName || '',
        backupsFolderUrl: params.driveDefault.backupsFolderUrl || '',
        autoArchiveAiDocs: params.driveDefault.autoArchiveAiDocs !== false,
        bridgeReady: Boolean(params.driveDefault.bridgeReady),
        bridgeStatusNote: params.driveDefault.bridgeStatusNote || '',
        configuredBy: params.driveDefault.configuredBy || actor,
        updatedAtIso: params.driveDefault.updatedAtIso || nowIso,
      }),
      'STORAGE_DRIVE',
      'Cấu hình kho Google Drive mặc định & thư mục văn bản/sao lưu',
      ver,
      nowIso,
      actor,
    ],
    [
      'cfg_auto_sync_backup',
      SYSTEM_CONFIG_KEYS.AUTO_SYNC_AND_BACKUP,
      JSON.stringify({
        autoSyncEnabled: Boolean(params.autoSyncAndBackup.autoSyncEnabled),
        autoSyncIntervalSeconds: clampAutoSyncIntervalSeconds(
          params.autoSyncAndBackup.autoSyncIntervalSeconds
        ),
        backupSchedule: params.autoSyncAndBackup.backupSchedule || 'manual',
        lastSyncAtIso: params.autoSyncAndBackup.lastSyncAtIso || '',
        lastBackupAtIso: params.autoSyncAndBackup.lastBackupAtIso || '',
      }),
      'AUTOMATION',
      'Thiết lập tự động đồng bộ dữ liệu & lịch sao lưu định kỳ',
      ver,
      nowIso,
      actor,
    ],
    [
      'cfg_file_policy',
      SYSTEM_CONFIG_KEYS.FILE_POLICY,
      JSON.stringify(params.filePolicy),
      'POLICY',
      'Giới hạn dung lượng và định dạng tệp tải lên',
      ver,
      nowIso,
      actor,
    ],
    [
      'cfg_setup_lock',
      SYSTEM_CONFIG_KEYS.STORAGE_SETUP_LOCK,
      JSON.stringify({
        locked: Boolean(params.setupLock.locked),
        lockedAtIso: params.setupLock.lockedAtIso || '',
        lockedBy: params.setupLock.lockedBy || '',
        unlockedAtIso: params.setupLock.unlockedAtIso || '',
        unlockedBy: params.setupLock.unlockedBy || '',
      }),
      'SECURITY',
      'Trạng thái khóa biểu mẫu sau khi cấu hình lưu trữ thành công',
      ver,
      nowIso,
      actor,
    ],
  ];
}

function safeParseJsonObject<T>(raw: string): T | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed || (!trimmed.startsWith('{') && !trimmed.startsWith('['))) {
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed) as T;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function parseSystemConfigRows(rows: unknown[][]): ParsedSystemConfigBundle {
  const result: ParsedSystemConfigBundle = {
    schemaVersion: '',
    sheetsSettings: null,
    driveDefault: null,
    autoSyncAndBackup: null,
    filePolicy: null,
    setupLock: null,
    foundKeys: [],
  };

  if (!Array.isArray(rows) || rows.length < 2) {
    return result;
  }

  const headerRow = Array.isArray(rows[0])
    ? rows[0].map((c) => String(c || '').trim().toLowerCase())
    : [];
  const keyColIdx = Math.max(0, headerRow.indexOf('config_key'));
  const valColIdx = Math.max(0, headerRow.indexOf('config_value'));
  const hasNamedCols = headerRow.includes('config_key') && headerRow.includes('config_value');
  const kIdx = hasNamedCols ? keyColIdx : 1;
  const vIdx = hasNamedCols ? valColIdx : 2;

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (!Array.isArray(row)) continue;
    const key = String(row[kIdx] ?? '').trim().toUpperCase();
    const rawVal = String(row[vIdx] ?? '').trim();
    if (!key) continue;
    result.foundKeys.push(key);

    if (key === SYSTEM_CONFIG_KEYS.SCHEMA_VERSION) {
      result.schemaVersion = rawVal;
      continue;
    }

    if (key === SYSTEM_CONFIG_KEYS.SHEETS_CONNECTOR_SETTINGS) {
      const parsed = safeParseJsonObject<Record<string, unknown>>(rawVal);
      if (parsed) {
        const mode =
          parsed.mode === 'service_account' || parsed.mode === 'apps_script'
            ? parsed.mode
            : 'none';
        result.sheetsSettings = {
          mode,
          spreadsheetId: String(parsed.spreadsheetId ?? '').trim(),
          spreadsheetName: String(parsed.spreadsheetName ?? '').trim(),
          appsScriptUrl: String(parsed.appsScriptUrl ?? '').trim(),
          hasAppsScriptSecret: Boolean(parsed.hasAppsScriptSecret),
          hasServiceAccountJson: Boolean(parsed.hasServiceAccountJson),
          serviceAccountEmailHint: String(parsed.serviceAccountEmailHint ?? '').trim(),
        };
      }
      continue;
    }

    if (key === SYSTEM_CONFIG_KEYS.DRIVE_DEFAULT_CONFIG) {
      const parsed = safeParseJsonObject<Partial<PublicDriveDefaultConfig>>(rawVal);
      if (parsed) {
        result.driveDefault = parsed;
      }
      continue;
    }

    if (key === SYSTEM_CONFIG_KEYS.AUTO_SYNC_AND_BACKUP) {
      const parsed = safeParseJsonObject<Record<string, unknown>>(rawVal);
      if (parsed) {
        const rawSched = String(parsed.backupSchedule ?? 'manual').toLowerCase();
        const backupSchedule: BackupScheduleFrequency =
          rawSched === 'daily' || rawSched === 'weekly' || rawSched === 'monthly'
            ? rawSched
            : 'manual';
        result.autoSyncAndBackup = {
          autoSyncEnabled: parsed.autoSyncEnabled !== false,
          autoSyncIntervalSeconds: clampAutoSyncIntervalSeconds(parsed.autoSyncIntervalSeconds),
          backupSchedule,
          lastSyncAtIso: String(parsed.lastSyncAtIso ?? '').trim(),
          lastBackupAtIso: String(parsed.lastBackupAtIso ?? '').trim(),
        };
      }
      continue;
    }

    if (key === SYSTEM_CONFIG_KEYS.FILE_POLICY) {
      const parsed = safeParseJsonObject<Partial<FilePolicyConfig>>(rawVal);
      if (parsed) {
        result.filePolicy = parsed;
      }
      continue;
    }

    if (key === SYSTEM_CONFIG_KEYS.STORAGE_SETUP_LOCK) {
      const parsed = safeParseJsonObject<Record<string, unknown>>(rawVal);
      if (parsed) {
        result.setupLock = {
          locked: Boolean(parsed.locked),
          lockedAtIso: String(parsed.lockedAtIso ?? '').trim(),
          lockedBy: String(parsed.lockedBy ?? '').trim(),
          unlockedAtIso: String(parsed.unlockedAtIso ?? '').trim(),
          unlockedBy: String(parsed.unlockedBy ?? '').trim(),
        };
      }
    }
  }

  return result;
}

export function buildBootstrapEnvSnippet(params: {
  sheetsMode: 'apps_script' | 'service_account' | 'none';
  appsScriptUrl: string;
  hasAppsScriptSecret: boolean;
  spreadsheetId: string;
  rootFolderId: string;
}): string {
  const lines = [
    '# Điểm neo khởi động nhanh (tùy chọn gắn vào biến môi trường Cloud Run / .env để tự nạp toàn bộ SYSTEM_CONFIG khi khởi tạo máy chủ mới)',
    `GOOGLE_ACCOUNTS_SPREADSHEET_ID="${params.spreadsheetId || ''}"`,
  ];
  if (params.sheetsMode === 'apps_script' && params.appsScriptUrl) {
    lines.push(`GOOGLE_APPS_SCRIPT_URL="${params.appsScriptUrl}"`);
    if (params.hasAppsScriptSecret) {
      lines.push('GOOGLE_APPS_SCRIPT_SECRET="<NHẬP_APP_SECRET_CỦA_BẠN_NẾU_CÓ>"');
    }
  } else if (params.sheetsMode === 'service_account') {
    lines.push('GOOGLE_SERVICE_ACCOUNT_JSON=\'<DÁN_NỘI_DUNG_JSON_SERVICE_ACCOUNT_TRÊN_1_DÒNG>\'');
  }
  if (params.rootFolderId) {
    lines.push(`GOOGLE_DRIVE_ROOT_FOLDER_ID="${params.rootFolderId}"`);
  }
  return lines.join('\n');
}
