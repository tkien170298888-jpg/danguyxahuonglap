import type {
  DriveTreeFileItem,
  DriveTreeFolderItem,
} from '../src/types/centralStorage.ts';
import {
  fetchAppsScriptWithSsrfGuard,
  getServiceAccountAccessToken,
  SheetConnectorHttpError,
  type SheetConnectorMode,
} from './googleSheetConnector.ts';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3/files';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
const DRIVE_TIMEOUT_MS = 25_000;

export class DriveConnectorHttpError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'DriveConnectorHttpError';
    this.statusCode = statusCode;
  }
}

export interface DriveConnectorConfig {
  mode: SheetConnectorMode;
  appsScriptUrl: string;
  appsScriptSecret: string;
  serviceAccountJson: string;
  rootFolderId: string;
}

export function extractDriveFolderId(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderMatch && folderMatch[1]) {
    return folderMatch[1].slice(0, 160);
  }
  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idParamMatch && idParamMatch[1]) {
    return idParamMatch[1].slice(0, 160);
  }
  return trimmed.slice(0, 160);
}

export function isValidDriveIdFormat(raw: string): boolean {
  const id = extractDriveFolderId(raw);
  return /^[a-zA-Z0-9_-]{10,160}$/.test(id);
}

export function isDriveConnectorConfigured(cfg: DriveConnectorConfig): boolean {
  const folderId = extractDriveFolderId(cfg.rootFolderId);
  if (!folderId) return false;
  if (cfg.mode === 'apps_script') {
    return Boolean(cfg.appsScriptUrl.trim());
  }
  if (cfg.mode === 'service_account') {
    return Boolean(cfg.serviceAccountJson.trim());
  }
  return false;
}

async function callDriveApiJson<T>(
  accessToken: string,
  url: string,
  init: RequestInit = {}
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DRIVE_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(init.headers ?? {}),
      },
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => null)) as
      | (T & { error?: { message?: string } })
      | null;
    if (!res.ok) {
      const msg = data?.error?.message || `HTTP ${res.status}`;
      if (res.status === 403 || res.status === 404) {
        throw new DriveConnectorHttpError(
          res.status,
          `Không truy cập được thư mục/tệp Google Drive (${msg}). Vui lòng kiểm tra Folder ID và quyền chia sẻ Editor cho Service Account.`
        );
      }
      throw new DriveConnectorHttpError(502, `Lỗi Google Drive API: ${msg}`);
    }
    if (!data) {
      throw new DriveConnectorHttpError(502, 'Google Drive API không trả về dữ liệu hợp lệ.');
    }
    return data;
  } catch (err) {
    if (err instanceof DriveConnectorHttpError) throw err;
    throw new DriveConnectorHttpError(502, 'Không thể kết nối Google Drive API v3.');
  } finally {
    clearTimeout(timer);
  }
}

async function getDriveToken(cfg: DriveConnectorConfig): Promise<string> {
  try {
    return await getServiceAccountAccessToken(cfg.serviceAccountJson, DRIVE_SCOPE);
  } catch (err) {
    if (err instanceof SheetConnectorHttpError) {
      throw new DriveConnectorHttpError(err.statusCode, err.message);
    }
    throw new DriveConnectorHttpError(502, 'Không thể xác thực Google Drive Service Account.');
  }
}

async function callDriveAppsScript(
  cfg: DriveConnectorConfig,
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  try {
    return await fetchAppsScriptWithSsrfGuard(cfg.appsScriptUrl, {
      ...payload,
      secret: cfg.appsScriptSecret || '',
    });
  } catch (err) {
    if (err instanceof SheetConnectorHttpError) {
      throw new DriveConnectorHttpError(err.statusCode, err.message);
    }
    throw new DriveConnectorHttpError(502, 'Không thể gọi Google Apps Script Drive bridge.');
  }
}

async function findOrCreateServiceAccountFolder(
  token: string,
  parentId: string,
  name: string
): Promise<string> {
  const safeName = name.replace(/'/g, "\\'");
  const q = `'${parentId}' in parents and name='${safeName}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const listUrl = `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&supportsAllDrives=true&includeItemsFromAllDrives=true`;
  const existing = await callDriveApiJson<{ files?: Array<{ id: string; name: string }> }>(
    token,
    listUrl,
    { method: 'GET' }
  );
  if (existing.files && existing.files.length > 0) {
    return existing.files[0].id;
  }

  const created = await callDriveApiJson<{ id: string }>(
    token,
    `${DRIVE_API_BASE}/files?fields=id&supportsAllDrives=true`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [parentId],
      }),
    }
  );
  return created.id;
}

export async function testGoogleDriveConnection(
  cfg: DriveConnectorConfig
): Promise<{
  ok: boolean;
  folderId: string;
  folderName: string;
  folderUrl: string;
  childFolders: string[];
  testedAtIso: string;
}> {
  const folderId = extractDriveFolderId(cfg.rootFolderId);
  if (!folderId) {
    throw new DriveConnectorHttpError(400, 'Vui lòng nhập Root Folder ID hoặc liên kết thư mục Google Drive.');
  }

  if (cfg.mode === 'apps_script') {
    const res = await callDriveAppsScript(cfg, {
      action: 'drivePing',
      folderId,
    });
    return {
      ok: true,
      folderId: String(res.folderId || folderId),
      folderName: String(res.folderName || 'CENTRAL_STORAGE_SYSTEM'),
      folderUrl:
        String(res.folderUrl || '') ||
        `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`,
      childFolders: Array.isArray(res.childFolders) ? res.childFolders.map(String) : [],
      testedAtIso: String(res.testedAtIso || new Date().toISOString()),
    };
  }

  if (cfg.mode !== 'service_account' || !cfg.serviceAccountJson.trim()) {
    throw new DriveConnectorHttpError(
      400,
      'Chưa cấu hình Google Apps Script URL hoặc Service Account JSON để kết nối Google Drive.'
    );
  }

  const token = await getDriveToken(cfg);
  const meta = await callDriveApiJson<{ id: string; name: string; webViewLink?: string; mimeType?: string }>(
    token,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(folderId)}?fields=id,name,webViewLink,mimeType&supportsAllDrives=true`,
    { method: 'GET' }
  );
  if (meta.mimeType && meta.mimeType !== 'application/vnd.google-apps.folder') {
    throw new DriveConnectorHttpError(400, 'ID đã nhập không phải là thư mục Google Drive.');
  }
  const q = `'${folderId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const children = await callDriveApiJson<{ files?: Array<{ name: string }> }>(
    token,
    `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=files(name)&pageSize=30&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    { method: 'GET' }
  );

  return {
    ok: true,
    folderId: meta.id,
    folderName: meta.name,
    folderUrl:
      meta.webViewLink || `https://drive.google.com/drive/folders/${encodeURIComponent(meta.id)}`,
    childFolders: (children.files ?? []).map((f) => f.name),
    testedAtIso: new Date().toISOString(),
  };
}

export async function ensureCentralDriveTreeRemote(
  cfg: DriveConnectorConfig,
  moduleFolders: Array<{ moduleCode: string; driveFolderCode: string }>
): Promise<{
  ok: true;
  treeIds: {
    dataFilesId: string;
    backupRootId: string;
    databaseBackupId: string;
    fileBackupId: string;
    configBackupId: string;
    archiveId: string;
    temporaryId: string;
  };
  moduleFolderMap: Record<string, string>;
}> {
  const rootId = extractDriveFolderId(cfg.rootFolderId);
  if (!isDriveConnectorConfigured(cfg)) {
    throw new DriveConnectorHttpError(400, 'Chưa kết nối Google Drive Root Folder.');
  }

  if (cfg.mode === 'apps_script') {
    await callDriveAppsScript(cfg, {
      action: 'saveStorageIds',
      rootFolderId: rootId,
      confirmMigration: true,
    }).catch(() => undefined);
    const res = await callDriveAppsScript(cfg, {
      action: 'driveEnsureTree',
      folderId: rootId,
    });
    const folders = (res.folders ?? {}) as Record<string, unknown>;
    const backupSubs = (folders.backupSubs ?? {}) as Record<string, unknown>;
    const modList = Array.isArray(folders.modules)
      ? (folders.modules as Array<{ moduleCode?: string; folderId?: string }>)
      : [];
    const moduleFolderMap: Record<string, string> = {};
    for (const item of modList) {
      if (item.moduleCode && item.folderId) {
        moduleFolderMap[String(item.moduleCode)] = String(item.folderId);
      }
    }
    return {
      ok: true,
      treeIds: {
        dataFilesId: String(folders.dataFilesId || ''),
        backupRootId: String(folders.backupRootId || ''),
        databaseBackupId: String(backupSubs.DATABASE_BACKUP || ''),
        fileBackupId: String(backupSubs.FILE_BACKUP || ''),
        configBackupId: String(backupSubs.CONFIG_BACKUP || ''),
        archiveId: String(folders.archiveId || ''),
        temporaryId: String(folders.temporaryId || ''),
      },
      moduleFolderMap,
    };
  }

  const token = await getDriveToken(cfg);
  const [dataFilesId, backupRootId, archiveId, temporaryId] = await Promise.all([
    findOrCreateServiceAccountFolder(token, rootId, '01_DATA_FILES'),
    findOrCreateServiceAccountFolder(token, rootId, '02_SYSTEM_BACKUP'),
    findOrCreateServiceAccountFolder(token, rootId, '03_ARCHIVE'),
    findOrCreateServiceAccountFolder(token, rootId, '04_TEMPORARY'),
  ]);

  const [databaseBackupId, fileBackupId, configBackupId] = await Promise.all([
    findOrCreateServiceAccountFolder(token, backupRootId, 'DATABASE_BACKUP'),
    findOrCreateServiceAccountFolder(token, backupRootId, 'FILE_BACKUP'),
    findOrCreateServiceAccountFolder(token, backupRootId, 'CONFIG_BACKUP'),
  ]);

  const moduleFolderMap: Record<string, string> = {};
  for (const mod of moduleFolders) {
    const code = mod.driveFolderCode || mod.moduleCode;
    const modId = await findOrCreateServiceAccountFolder(token, dataFilesId, code);
    await Promise.all([
      findOrCreateServiceAccountFolder(token, modId, 'DOCUMENTS'),
      findOrCreateServiceAccountFolder(token, modId, 'IMAGES'),
      findOrCreateServiceAccountFolder(token, modId, 'ATTACHMENTS'),
    ]);
    moduleFolderMap[mod.moduleCode] = modId;
  }

  return {
    ok: true,
    treeIds: {
      dataFilesId,
      backupRootId,
      databaseBackupId,
      fileBackupId,
      configBackupId,
      archiveId,
      temporaryId,
    },
    moduleFolderMap,
  };
}

export async function browseGoogleDriveFolderRemote(
  cfg: DriveConnectorConfig,
  folderIdOverride?: string
): Promise<{
  currentFolder: DriveTreeFolderItem;
  folders: DriveTreeFolderItem[];
  files: DriveTreeFileItem[];
}> {
  const folderId = extractDriveFolderId(folderIdOverride || cfg.rootFolderId);
  if (!folderId || !isDriveConnectorConfigured(cfg)) {
    throw new DriveConnectorHttpError(400, 'Google Drive chưa được cấu hình hoặc chưa kết nối.');
  }

  if (cfg.mode === 'apps_script') {
    const res = await callDriveAppsScript(cfg, {
      action: 'driveBrowse',
      folderId,
    });
    return {
      currentFolder: (res.currentFolder as DriveTreeFolderItem) ?? {
        id: folderId,
        name: 'CENTRAL_STORAGE_SYSTEM',
        url: `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`,
        updatedAtIso: '',
      },
      folders: Array.isArray(res.folders) ? (res.folders as DriveTreeFolderItem[]) : [],
      files: Array.isArray(res.files) ? (res.files as DriveTreeFileItem[]) : [],
    };
  }

  const token = await getDriveToken(cfg);
  const currentMeta = await callDriveApiJson<{
    id: string;
    name: string;
    webViewLink?: string;
    modifiedTime?: string;
  }>(
    token,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(folderId)}?fields=id,name,webViewLink,modifiedTime&supportsAllDrives=true`,
    { method: 'GET' }
  );

  const q = `'${folderId}' in parents and trashed=false`;
  const listRes = await callDriveApiJson<{
    files?: Array<{
      id: string;
      name: string;
      mimeType: string;
      size?: string;
      webViewLink?: string;
      modifiedTime?: string;
    }>;
  }>(
    token,
    `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType,size,webViewLink,modifiedTime)&pageSize=100&orderBy=folder,name&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    { method: 'GET' }
  );

  const folders: DriveTreeFolderItem[] = [];
  const files: DriveTreeFileItem[] = [];
  for (const item of listRes.files ?? []) {
    if (item.mimeType === 'application/vnd.google-apps.folder') {
      folders.push({
        id: item.id,
        name: item.name,
        url: item.webViewLink || `https://drive.google.com/drive/folders/${encodeURIComponent(item.id)}`,
        updatedAtIso: item.modifiedTime || '',
      });
    } else {
      files.push({
        id: item.id,
        name: item.name,
        mimeType: item.mimeType,
        sizeBytes: Number(item.size ?? 0),
        url: item.webViewLink || `https://drive.google.com/file/d/${encodeURIComponent(item.id)}/view`,
        updatedAtIso: item.modifiedTime || '',
      });
    }
  }

  return {
    currentFolder: {
      id: currentMeta.id,
      name: currentMeta.name,
      url:
        currentMeta.webViewLink ||
        `https://drive.google.com/drive/folders/${encodeURIComponent(currentMeta.id)}`,
      updatedAtIso: currentMeta.modifiedTime || '',
    },
    folders,
    files,
  };
}

export async function uploadFileToGoogleDriveRemote(
  cfg: DriveConnectorConfig,
  params: {
    fileName: string;
    mimeType: string;
    buffer: Buffer;
    folderId?: string;
    moduleCode: string;
    subFolder: 'DOCUMENTS' | 'IMAGES' | 'ATTACHMENTS' | 'DATABASE_BACKUP' | 'FILE_BACKUP' | 'CONFIG_BACKUP';
    recordId?: string;
  }
): Promise<{
  fileId: string;
  folderId: string;
  folderPath: string;
  driveUrl: string;
}> {
  if (!isDriveConnectorConfigured(cfg)) {
    throw new DriveConnectorHttpError(400, 'Chưa kết nối Google Drive.');
  }

  if (cfg.mode === 'apps_script') {
    const res = await callDriveAppsScript(cfg, {
      action: 'driveUploadFile',
      fileName: params.fileName,
      mimeType: params.mimeType,
      base64Data: params.buffer.toString('base64'),
      folderId: params.folderId || '',
      module_code: params.moduleCode,
      sub_folder: params.subFolder,
      record_id: params.recordId || '',
    });
    const fileObj = (res.file ?? {}) as Record<string, unknown>;
    return {
      fileId: String(fileObj.file_id || ''),
      folderId: String(fileObj.folder_id || params.folderId || ''),
      folderPath: String(fileObj.folder_path || params.subFolder),
      driveUrl: String(fileObj.drive_url || ''),
    };
  }

  const token = await getDriveToken(cfg);
  const targetFolderId = extractDriveFolderId(params.folderId || cfg.rootFolderId);
  const boundary = `hl_drive_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const metadata = JSON.stringify({
    name: params.fileName,
    parents: [targetFolderId],
  });

  const head = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: ${params.mimeType || 'application/octet-stream'}\r\n\r\n`,
    'utf8'
  );
  const tail = Buffer.from(`\r\n--${boundary}--`, 'utf8');
  const multipartBody = Buffer.concat([head, params.buffer, tail]);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DRIVE_TIMEOUT_MS);
  try {
    const res = await fetch(
      `${DRIVE_UPLOAD_BASE}?uploadType=multipart&fields=id,name,webViewLink,parents&supportsAllDrives=true`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: multipartBody,
        signal: controller.signal,
      }
    );
    const data = (await res.json().catch(() => null)) as {
      id?: string;
      webViewLink?: string;
      error?: { message?: string };
    } | null;
    if (!res.ok || !data?.id) {
      throw new DriveConnectorHttpError(
        502,
        data?.error?.message || `Không thể tải tệp lên Google Drive (HTTP ${res.status}).`
      );
    }
    return {
      fileId: data.id,
      folderId: targetFolderId,
      folderPath: params.subFolder,
      driveUrl: data.webViewLink || `https://drive.google.com/file/d/${encodeURIComponent(data.id)}/view`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function downloadFileFromGoogleDriveRemote(
  cfg: DriveConnectorConfig,
  fileId: string
): Promise<{
  fileId: string;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
}> {
  if (!isDriveConnectorConfigured(cfg)) {
    throw new DriveConnectorHttpError(400, 'Chưa kết nối Google Drive.');
  }

  if (cfg.mode === 'apps_script') {
    const res = await callDriveAppsScript(cfg, {
      action: 'driveDownloadFile',
      fileId,
    });
    return {
      fileId: String(res.fileId || fileId),
      fileName: String(res.fileName || 'tai-lieu'),
      mimeType: String(res.mimeType || 'application/octet-stream'),
      buffer: Buffer.from(String(res.base64Data || ''), 'base64'),
    };
  }

  const token = await getDriveToken(cfg);
  const meta = await callDriveApiJson<{ id: string; name: string; mimeType: string }>(
    token,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType&supportsAllDrives=true`,
    { method: 'GET' }
  );

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DRIVE_TIMEOUT_MS);
  try {
    const res = await fetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      }
    );
    if (!res.ok) {
      throw new DriveConnectorHttpError(502, `Không thể tải xuống tệp từ Google Drive (HTTP ${res.status}).`);
    }
    const arrayBuf = await res.arrayBuffer();
    return {
      fileId: meta.id,
      fileName: meta.name,
      mimeType: meta.mimeType,
      buffer: Buffer.from(arrayBuf),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function moveGoogleDriveFileRemote(
  cfg: DriveConnectorConfig,
  fileId: string,
  targetFolderId: string,
  action: 'move' | 'soft_delete' | 'restore' = 'move'
): Promise<void> {
  if (!isDriveConnectorConfigured(cfg)) {
    throw new DriveConnectorHttpError(400, 'Chưa kết nối Google Drive.');
  }

  if (cfg.mode === 'apps_script') {
    const gasAction =
      action === 'soft_delete'
        ? 'driveSoftDeleteFile'
        : action === 'restore'
          ? 'driveRestoreFile'
          : 'driveMoveFile';
    await callDriveAppsScript(cfg, {
      action: gasAction,
      fileId,
      targetFolderId,
    });
    return;
  }

  const token = await getDriveToken(cfg);
  const meta = await callDriveApiJson<{ parents?: string[] }>(
    token,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=parents&supportsAllDrives=true`,
    { method: 'GET' }
  );
  const previousParents = (meta.parents ?? []).join(',');
  const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(
    fileId
  )}?addParents=${encodeURIComponent(targetFolderId)}&removeParents=${encodeURIComponent(
    previousParents
  )}&supportsAllDrives=true`;
  await callDriveApiJson(token, url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
}
