import type {
  BackupScheduleFrequency,
  BackupType,
  CentralActivityLogRecord,
  CentralBackupRecord,
  CentralFileMetadata,
  CentralModuleDefinition,
  CentralRoleCode,
  CentralRoleDefinition,
  CentralStorageOverview,
  DriveTreeFileItem,
  DriveTreeFolderItem,
  FilePolicyConfig,
  GasBundleFile,
  LogSeverity,
  ModulePermissionRule,
  SafeCentralStorageConfig,
  SheetStructureReport,
  SheetTablePreview,
  UnifiedStorageSetupInput,
  UnifiedStorageSetupStep,
} from '../types/centralStorage';
import type { PublicDriveDefaultConfig } from '../utils/publicDriveLogic';
import { resolveApiUrl } from './aiClient';
import { getSessionAuthHeaders } from './authTokenStore';

async function centralJson<T>(
  path: string,
  options: RequestInit = {},
  fallbackError = 'Không thể kết nối máy chủ lưu trữ trung tâm.'
): Promise<T> {
  const hasBody = options.body !== undefined;
  const headers = {
    ...getSessionAuthHeaders(hasBody),
    ...(options.headers as Record<string, string> | undefined),
  };
  const res = await fetch(resolveApiUrl(path), {
    ...options,
    headers,
    credentials: 'include',
  });
  const data = (await res.json().catch(() => null)) as
    | (T & { error?: string })
    | null;
  if (!res.ok) {
    throw new Error(data?.error || fallbackError);
  }
  if (!data) {
    throw new Error('Phản hồi từ máy chủ lưu trữ trung tâm không hợp lệ.');
  }
  return data;
}

export function fetchCentralOverviewApi(): Promise<{
  config: SafeCentralStorageConfig;
  overview: CentralStorageOverview;
}> {
  return centralJson('/api/central-storage/overview', { method: 'GET' });
}

export function setupUnifiedStorageOnceApi(input: UnifiedStorageSetupInput): Promise<{
  ok: true;
  steps: UnifiedStorageSetupStep[];
  syncedTabs: string[];
  config: SafeCentralStorageConfig;
  publicDrive: PublicDriveDefaultConfig;
}> {
  return centralJson('/api/central-storage/setup-once', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function unlockCentralStorageApi(confirmUnlock: boolean): Promise<{
  ok: true;
  config: SafeCentralStorageConfig;
}> {
  return centralJson('/api/central-storage/unlock', {
    method: 'POST',
    body: JSON.stringify({ confirmUnlock }),
  });
}

export function hydrateCentralFromSystemConfigApi(): Promise<{
  hydrated: boolean;
  foundKeys: string[];
  config: SafeCentralStorageConfig;
  error?: string;
}> {
  return centralJson('/api/central-storage/hydrate', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function flushAutoSyncNowApi(): Promise<{
  synced: boolean;
  syncedAtIso: string;
  error?: string;
}> {
  return centralJson('/api/central-storage/sync-now', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function saveCentralConfigApi(input: {
  sheetsMode?: 'apps_script' | 'service_account' | 'none';
  appsScriptUrl?: string;
  appsScriptSecret?: string;
  clearAppsScriptSecret?: boolean;
  spreadsheetId?: string;
  spreadsheetName?: string;
  serviceAccountJson?: string;
  clearServiceAccountJson?: boolean;
  rootFolderId?: string;
  rootFolderName?: string;
  filePolicy?: Partial<FilePolicyConfig>;
  confirmMigration?: boolean;
}): Promise<{ config: SafeCentralStorageConfig }> {
  return centralJson('/api/central-storage/config', {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export function testCentralSheetsApi(): Promise<{
  ok: boolean;
  detail: string;
  spreadsheetId: string;
  spreadsheetTitle: string;
  tabs: string[];
  config: SafeCentralStorageConfig;
}> {
  return centralJson('/api/central-storage/sheets/test', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function initCentralDatabaseApi(): Promise<{
  ok: true;
  syncedTabs: string[];
  syncedAtIso: string;
  config: SafeCentralStorageConfig;
}> {
  return centralJson('/api/central-storage/sheets/init', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function validateCentralDatabaseApi(): Promise<SheetStructureReport> {
  return centralJson('/api/central-storage/sheets/validate', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function previewCentralSheetTableApi(
  sheetName: string,
  search = '',
  limit = 50
): Promise<SheetTablePreview> {
  const qs = new URLSearchParams({
    sheetName,
    search,
    limit: String(limit),
  });
  return centralJson(`/api/central-storage/sheets/preview?${qs.toString()}`, {
    method: 'GET',
  });
}

export function testCentralDriveApi(rootFolderId?: string): Promise<{
  ok: boolean;
  folderId: string;
  folderName: string;
  folderUrl: string;
  childFolders: string[];
  config: SafeCentralStorageConfig;
}> {
  return centralJson('/api/central-storage/drive/test', {
    method: 'POST',
    body: JSON.stringify({ rootFolderId }),
  });
}

export function initCentralDriveTreeApi(): Promise<{
  ok: true;
  treeIds: SafeCentralStorageConfig['driveTreeIds'];
  config: SafeCentralStorageConfig;
}> {
  return centralJson('/api/central-storage/drive/init-tree', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function browseCentralDriveApi(folderId?: string): Promise<{
  currentFolder: DriveTreeFolderItem;
  folders: DriveTreeFolderItem[];
  files: DriveTreeFileItem[];
}> {
  const qs = folderId ? `?folderId=${encodeURIComponent(folderId)}` : '';
  return centralJson(`/api/central-storage/drive/browse${qs}`, { method: 'GET' });
}

export function fetchCentralModulesApi(): Promise<{
  modules: CentralModuleDefinition[];
}> {
  return centralJson('/api/central-storage/modules', { method: 'GET' });
}

export function saveCentralModuleApi(input: {
  id?: string;
  moduleCode: string;
  moduleName: string;
  sheetName: string;
  driveFolderCode?: string;
  icon?: string;
  description?: string;
  status?: 'ACTIVE' | 'INACTIVE';
  autoProvision?: boolean;
}): Promise<{
  module: CentralModuleDefinition;
  provisioned: { sheet: boolean; drive: boolean };
}> {
  return centralJson('/api/central-storage/modules', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function fetchPermissionsMatrixApi(): Promise<{
  roles: CentralRoleDefinition[];
  modules: CentralModuleDefinition[];
  permissions: ModulePermissionRule[];
}> {
  return centralJson('/api/central-storage/permissions', { method: 'GET' });
}

export function updatePermissionRuleApi(input: {
  roleCode: CentralRoleCode;
  moduleCode: string;
  can_view: boolean;
  can_create: boolean;
  can_edit: boolean;
  can_delete: boolean;
  can_export: boolean;
  can_upload: boolean;
  can_download: boolean;
}): Promise<{ rule: ModulePermissionRule }> {
  return centralJson('/api/central-storage/permissions', {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export function listCentralFilesApi(filters?: {
  moduleCode?: string;
  recordId?: string;
  status?: 'ACTIVE' | 'DELETED' | 'ALL';
  search?: string;
}): Promise<{ files: CentralFileMetadata[] }> {
  const qs = new URLSearchParams();
  if (filters?.moduleCode) qs.set('moduleCode', filters.moduleCode);
  if (filters?.recordId) qs.set('recordId', filters.recordId);
  if (filters?.status) qs.set('status', filters.status);
  if (filters?.search) qs.set('search', filters.search);
  const query = qs.toString();
  return centralJson(`/api/central-storage/files${query ? `?${query}` : ''}`, {
    method: 'GET',
  });
}

export function uploadCentralFileApi(input: {
  fileName: string;
  mimeType: string;
  base64Data: string;
  moduleCode?: string;
  recordId?: string;
  folderId?: string;
  subFolder?: 'DOCUMENTS' | 'IMAGES' | 'ATTACHMENTS';
}): Promise<{ file: CentralFileMetadata }> {
  return centralJson('/api/central-storage/files/upload', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function downloadCentralFileBlobApi(fileId: string): Promise<{
  blob: Blob;
  fileName: string;
  mimeType: string;
}> {
  const res = await fetch(
    resolveApiUrl(`/api/central-storage/files/${encodeURIComponent(fileId)}/download`),
    {
      method: 'GET',
      headers: getSessionAuthHeaders(false),
      credentials: 'include',
    }
  );
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(err?.error || 'Không thể tải tệp từ Google Drive.');
  }
  const blob = await res.blob();
  const disp = res.headers.get('content-disposition') || '';
  const match = disp.match(/filename="?([^";]+)"?/i);
  return {
    blob,
    fileName: match ? decodeURIComponent(match[1]) : 'tai-lieu',
    mimeType: res.headers.get('content-type') || 'application/octet-stream',
  };
}

export function updateCentralFileLifecycleApi(
  idOrFileId: string,
  action: 'move' | 'soft_delete' | 'restore',
  targetFolderId?: string
): Promise<{ file: CentralFileMetadata }> {
  return centralJson(
    `/api/central-storage/files/${encodeURIComponent(idOrFileId)}/lifecycle`,
    {
      method: 'POST',
      body: JSON.stringify({ action, targetFolderId }),
    }
  );
}

export function listCentralBackupsApi(): Promise<{
  backups: CentralBackupRecord[];
  schedule: BackupScheduleFrequency;
}> {
  return centralJson('/api/central-storage/backups', { method: 'GET' });
}

export function createCentralBackupApi(
  backupType: BackupType
): Promise<{ backup: CentralBackupRecord }> {
  return centralJson('/api/central-storage/backups', {
    method: 'POST',
    body: JSON.stringify({ backupType }),
  });
}

export function validateCentralBackupApi(backupId: string): Promise<{
  ok: boolean;
  backupId: string;
  fileName: string;
  checksumMatches: boolean;
  counts: { units: number; tasks: number; targets: number; files: number; modules: number };
}> {
  return centralJson(
    `/api/central-storage/backups/${encodeURIComponent(backupId)}/validate`,
    {
      method: 'POST',
      body: JSON.stringify({}),
    }
  );
}

export function restoreCentralBackupApi(
  backupId: string,
  confirmRestore: boolean
): Promise<{ ok: true; restoredAtIso: string; fileName: string }> {
  return centralJson(
    `/api/central-storage/backups/${encodeURIComponent(backupId)}/restore`,
    {
      method: 'POST',
      body: JSON.stringify({ confirmRestore }),
    }
  );
}

export function updateCentralBackupScheduleApi(
  schedule: BackupScheduleFrequency
): Promise<{ ok: true; schedule: BackupScheduleFrequency }> {
  return centralJson('/api/central-storage/backups/schedule', {
    method: 'PUT',
    body: JSON.stringify({ schedule }),
  });
}

export function queryCentralLogsApi(filters?: {
  severity?: LogSeverity | '';
  moduleCode?: string;
  search?: string;
  limit?: number;
}): Promise<{ logs: CentralActivityLogRecord[]; total: number }> {
  const qs = new URLSearchParams();
  if (filters?.severity) qs.set('severity', filters.severity);
  if (filters?.moduleCode) qs.set('moduleCode', filters.moduleCode);
  if (filters?.search) qs.set('search', filters.search);
  if (filters?.limit) qs.set('limit', String(filters.limit));
  const query = qs.toString();
  return centralJson(`/api/central-storage/logs${query ? `?${query}` : ''}`, {
    method: 'GET',
  });
}

export function fetchGasBundleApi(): Promise<{ files: GasBundleFile[] }> {
  return centralJson('/api/central-storage/gas-bundle', { method: 'GET' });
}
