import type {
  ActivityLogItem,
  GoogleDriveStorageConfig,
  TargetItem,
  TaskItem,
  UnitConfig,
} from '../types/domain';
import { clearSheetsAccessToken } from '../firebase';
import {
  buildBackupSnapshot,
  isValidDriveFolderName,
  sanitizeFileNameForObjectKey,
} from '../utils/storageConfig';
import {
  buildTaskDriveFileName,
  DRIVE_ALLOWED_EXTENSIONS_SET,
  DRIVE_ALLOWED_MIMES_SET,
  inferDriveMimeType,
  validateDriveAttachmentFile,
} from '../utils/driveConnectionLogic';
import {
  parseDriveWorkspaceSnapshot,
  type WorkspaceDataset,
} from '../utils/sheetsCodec';
import { trackDriveApiCall } from '../utils/apiUsageTracker';

export const DRIVE_WORKSPACE_LIVE_FILENAME = 'huong-lap-workspace-live.json';

const FOLDER_VERIFY_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes session cache
const verifiedFoldersSessionCache = new Map<
  string,
  { info: DriveFoldersInfo; expiresAtMs: number }
>();

function buildFolderCacheKey(
  rootFolderName: string,
  docsFolderName: string,
  backupsFolderName: string,
  driveConfig: GoogleDriveStorageConfig
): string {
  return [
    rootFolderName,
    docsFolderName,
    backupsFolderName,
    driveConfig.rootFolderId.trim(),
    driveConfig.docsFolderId.trim(),
    driveConfig.backupsFolderId.trim(),
  ].join('|');
}

export function clearDriveFolderSessionCache(): void {
  verifiedFoldersSessionCache.clear();
}

const DRIVE_FILES_BASE = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';

const MAX_BACKUP_BYTES = 25 * 1024 * 1024; // 25 MB

export interface DriveFoldersInfo {
  rootFolderId: string;
  rootFolderName: string;
  rootFolderUrl: string;
  docsFolderId: string;
  docsFolderName: string;
  docsFolderUrl: string;
  backupsFolderId: string;
  backupsFolderName: string;
  backupsFolderUrl: string;
  checkedAtIso: string;
}

export interface DriveBackupResult {
  folders: DriveFoldersInfo;
  fileId: string;
  fileName: string;
  webViewLink: string;
  byteSize: number;
  syncedAtIso: string;
}

export interface DriveUploadResult {
  folders: DriveFoldersInfo;
  fileId: string;
  fileName: string;
  webViewLink: string;
  byteSize: number;
  uploadedAtIso: string;
}

interface DriveFileResource {
  id: string;
  name?: string;
  mimeType?: string;
  trashed?: boolean;
  parents?: string[];
  size?: string;
  webViewLink?: string;
}

function escapeDriveQueryLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function buildFolderWebUrl(folderId: string): string {
  return `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`;
}

function buildFileWebUrl(fileId: string): string {
  return `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`;
}

async function parseDriveApiError(
  res: Response,
  fallback: string
): Promise<Error> {
  const payload = (await res.json().catch(() => null)) as {
    error?: { message?: string; status?: string };
  } | null;
  const rawMsg = payload?.error?.message || '';

  if (res.status === 401) {
    clearSheetsAccessToken();
    return new Error(
      'Phiên kết nối Google Drive đã hết hạn. Vui lòng bấm "Kết nối Google Drive" để cấp lại quyền.'
    );
  }
  if (res.status === 403) {
    return new Error(
      'Tài khoản Google chưa cấp quyền truy cập Google Drive (drive.file) hoặc đã vượt hạn mức API.'
    );
  }
  if (res.status === 404) {
    return new Error(
      'Không tìm thấy thư mục hoặc tệp trên Google Drive (có thể đã bị xóa hoặc tạo bởi phiên khác).'
    );
  }
  if (res.status === 429) {
    return new Error(
      'Google Drive đang giới hạn tần suất truy cập tạm thời. Vui lòng thử lại sau ít phút.'
    );
  }

  return new Error(rawMsg ? `${fallback}: ${rawMsg}` : fallback);
}

async function getFolderIfValid(
  accessToken: string,
  folderId: string,
  expectedName: string,
  expectedParentId?: string
): Promise<DriveFileResource | null> {
  if (!folderId.trim()) return null;
  const res = await fetch(
    `${DRIVE_FILES_BASE}/${encodeURIComponent(
      folderId.trim()
    )}?fields=id,name,mimeType,trashed,parents,webViewLink`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );

  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    throw await parseDriveApiError(res, 'Không thể kiểm tra thư mục Google Drive');
  }

  const file = (await res.json()) as DriveFileResource;
  if (file.trashed || file.mimeType !== FOLDER_MIME_TYPE) {
    return null;
  }
  if (file.name && file.name !== expectedName) {
    return null;
  }
  if (
    expectedParentId &&
    (!Array.isArray(file.parents) || !file.parents.includes(expectedParentId))
  ) {
    return null;
  }
  return file;
}

async function findFolderByName(
  accessToken: string,
  folderName: string,
  parentId?: string
): Promise<DriveFileResource | null> {
  const escaped = escapeDriveQueryLiteral(folderName);
  const parentClause = parentId
    ? `'${escapeDriveQueryLiteral(parentId)}' in parents and `
    : `'root' in parents and `;
  const q = `${parentClause}mimeType = '${FOLDER_MIME_TYPE}' and trashed = false and name = '${escaped}'`;

  const url = `${DRIVE_FILES_BASE}?q=${encodeURIComponent(
    q
  )}&fields=files(id,name,webViewLink)&pageSize=5&orderBy=createdTime`;

  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    throw await parseDriveApiError(res, `Không thể tìm thư mục "${folderName}"`);
  }

  const data = (await res.json()) as { files?: DriveFileResource[] };
  return data.files?.[0] ?? null;
}

async function createFolder(
  accessToken: string,
  folderName: string,
  parentId?: string
): Promise<DriveFileResource> {
  const body: { name: string; mimeType: string; parents?: string[] } = {
    name: folderName,
    mimeType: FOLDER_MIME_TYPE,
  };
  if (parentId) {
    body.parents = [parentId];
  }

  const res = await fetch(`${DRIVE_FILES_BASE}?fields=id,name,webViewLink`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    throw await parseDriveApiError(
      res,
      `Không thể tạo thư mục "${folderName}" trên Google Drive`
    );
  }

  return (await res.json()) as DriveFileResource;
}

async function ensureSingleFolder(
  accessToken: string,
  folderName: string,
  existingId: string,
  parentId?: string
): Promise<DriveFileResource> {
  const existing = await getFolderIfValid(
    accessToken,
    existingId,
    folderName,
    parentId
  );
  if (existing) return existing;

  const found = await findFolderByName(accessToken, folderName, parentId);
  if (found) return found;

  return createFolder(accessToken, folderName, parentId);
}

export async function verifyOrCreateAppFolders(
  accessToken: string,
  driveConfig: GoogleDriveStorageConfig,
  options?: { forceRefresh?: boolean }
): Promise<DriveFoldersInfo> {
  const rootFolderName = driveConfig.rootFolderName.trim() || 'HuongLap_LuuTru';
  const docsFolderName = driveConfig.docsFolderName.trim() || 'Van_ban_nguon';
  const backupsFolderName = driveConfig.backupsFolderName.trim() || 'Sao_luu_JSON';

  if (
    !isValidDriveFolderName(rootFolderName) ||
    !isValidDriveFolderName(docsFolderName) ||
    !isValidDriveFolderName(backupsFolderName)
  ) {
    throw new Error(
      'Tên thư mục Google Drive không hợp lệ. Vui lòng kiểm tra lại cấu hình.'
    );
  }
  if (docsFolderName.toLowerCase() === backupsFolderName.toLowerCase()) {
    throw new Error(
      'Tên thư mục văn bản nguồn và thư mục sao lưu JSON phải khác nhau.'
    );
  }

  const cacheKey = buildFolderCacheKey(
    rootFolderName,
    docsFolderName,
    backupsFolderName,
    driveConfig
  );
  if (
    !options?.forceRefresh &&
    driveConfig.rootFolderId.trim() &&
    driveConfig.docsFolderId.trim() &&
    driveConfig.backupsFolderId.trim()
  ) {
    const cached = verifiedFoldersSessionCache.get(cacheKey);
    if (cached && cached.expiresAtMs > Date.now()) {
      trackDriveApiCall({
        kind: 'folder_cache_hit',
        detail: `${rootFolderName}/${docsFolderName}`,
      });
      return cached.info;
    }
  }

  try {
    const root = await ensureSingleFolder(
      accessToken,
      rootFolderName,
      driveConfig.rootFolderId
    );
    const docs = await ensureSingleFolder(
      accessToken,
      docsFolderName,
      driveConfig.docsFolderId,
      root.id
    );
    const backups = await ensureSingleFolder(
      accessToken,
      backupsFolderName,
      driveConfig.backupsFolderId,
      root.id
    );

    const info: DriveFoldersInfo = {
      rootFolderId: root.id,
      rootFolderName,
      rootFolderUrl: root.webViewLink || buildFolderWebUrl(root.id),
      docsFolderId: docs.id,
      docsFolderName,
      docsFolderUrl: docs.webViewLink || buildFolderWebUrl(docs.id),
      backupsFolderId: backups.id,
      backupsFolderName,
      backupsFolderUrl: backups.webViewLink || buildFolderWebUrl(backups.id),
      checkedAtIso: new Date().toISOString(),
    };

    const resolvedKey = [
      rootFolderName,
      docsFolderName,
      backupsFolderName,
      info.rootFolderId,
      info.docsFolderId,
      info.backupsFolderId,
    ].join('|');
    const expiry = Date.now() + FOLDER_VERIFY_CACHE_TTL_MS;
    verifiedFoldersSessionCache.set(cacheKey, { info, expiresAtMs: expiry });
    verifiedFoldersSessionCache.set(resolvedKey, { info, expiresAtMs: expiry });

    trackDriveApiCall({
      kind: 'folder_verify',
      detail: `${rootFolderName}/${docsFolderName}`,
      status: 'ok',
    });

    return info;
  } catch (err) {
    trackDriveApiCall({
      kind: 'folder_verify',
      detail: `${rootFolderName}/${docsFolderName}`,
      status: 'error',
    });
    throw err;
  }
}

/**
 * Grants "Anyone with the link can edit" (`type: 'anyone', role: 'writer'`) permission
 * to a Google Drive folder created by this app on the source Google account.
 * Callers MUST present an explicit user confirmation modal before invoking this function.
 */
export async function grantPublicEditorPermission(
  accessToken: string,
  folderId: string
): Promise<void> {
  const cleanId = folderId.trim();
  if (!cleanId) return;
  const res = await fetch(
    `${DRIVE_FILES_BASE}/${encodeURIComponent(cleanId)}/permissions`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        role: 'writer',
        type: 'anyone',
      }),
    }
  );
  if (!res.ok) {
    throw await parseDriveApiError(
      res,
      'Không thể bật quyền công khai chỉnh sửa cho thư mục trên Google Drive'
    );
  }
}

/**
 * Creates or verifies the standard 3-folder tree on the source Google account and
 * enables public link Editor permission (`anyone` + `writer`) on the root and child folders.
 */
export async function verifyOrCreatePublicAppFolders(
  accessToken: string,
  driveConfig: GoogleDriveStorageConfig
): Promise<DriveFoldersInfo> {
  const folders = await verifyOrCreateAppFolders(accessToken, driveConfig, {
    forceRefresh: true,
  });
  await grantPublicEditorPermission(accessToken, folders.rootFolderId);
  await grantPublicEditorPermission(accessToken, folders.docsFolderId);
  await grantPublicEditorPermission(accessToken, folders.backupsFolderId);
  return {
    ...folders,
    rootFolderUrl: `https://drive.google.com/drive/folders/${encodeURIComponent(folders.rootFolderId)}?usp=sharing`,
    docsFolderUrl: `https://drive.google.com/drive/folders/${encodeURIComponent(folders.docsFolderId)}?usp=sharing`,
    backupsFolderUrl: `https://drive.google.com/drive/folders/${encodeURIComponent(folders.backupsFolderId)}?usp=sharing`,
  };
}

async function uploadMultipartToDrive(
  accessToken: string,
  params: {
    folderId: string;
    fileName: string;
    mimeType: string;
    bodyBlob: Blob;
  }
): Promise<DriveFileResource> {
  const boundary = `huonglap_drive_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 8)}`;

  const metadataPart = JSON.stringify({
    name: params.fileName,
    parents: [params.folderId],
  });

  const safeMime = params.mimeType || 'application/octet-stream';
  const multipartBody = new Blob(
    [
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
      metadataPart,
      `\r\n--${boundary}\r\nContent-Type: ${safeMime}\r\n\r\n`,
      params.bodyBlob,
      `\r\n--${boundary}--`,
    ],
    { type: `multipart/related; boundary=${boundary}` }
  );

  const res = await fetch(
    `${DRIVE_UPLOAD_BASE}?uploadType=multipart&fields=id,name,size,webViewLink`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );

  if (!res.ok) {
    throw await parseDriveApiError(
      res,
      `Không thể tải tệp "${params.fileName}" lên Google Drive`
    );
  }

  return (await res.json()) as DriveFileResource;
}

export async function backupSnapshotToGoogleDrive(
  accessToken: string,
  driveConfig: GoogleDriveStorageConfig,
  data: {
    units: UnitConfig[];
    tasks: TaskItem[];
    targets: TargetItem[];
    logs: ActivityLogItem[];
    exportedBy: string;
  }
): Promise<DriveBackupResult> {
  const folders = await verifyOrCreateAppFolders(accessToken, driveConfig);
  const snapshot = buildBackupSnapshot(data);
  const jsonText = JSON.stringify(snapshot, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json; charset=utf-8' });

  if (blob.size > MAX_BACKUP_BYTES) {
    throw new Error(
      'Bản sao lưu JSON vượt quá giới hạn 25 MB mỗi lần tải lên Google Drive.'
    );
  }

  const stamp = snapshot.exportedAtIso.replace(/[:.]/g, '-').slice(0, 19);
  const fileName = `huong-lap-backup-${stamp}.json`;

  try {
    const uploaded = await uploadMultipartToDrive(accessToken, {
      folderId: folders.backupsFolderId,
      fileName,
      mimeType: 'application/json',
      bodyBlob: blob,
    });
    const finalBytes = Number(uploaded.size) || blob.size;
    trackDriveApiCall({
      kind: 'upload_backup',
      bytes: finalBytes,
      detail: fileName,
      status: 'ok',
    });

    return {
      folders,
      fileId: uploaded.id,
      fileName: uploaded.name || fileName,
      webViewLink: uploaded.webViewLink || buildFileWebUrl(uploaded.id),
      byteSize: finalBytes,
      syncedAtIso: snapshot.exportedAtIso,
    };
  } catch (err) {
    clearDriveFolderSessionCache();
    trackDriveApiCall({
      kind: 'upload_backup',
      bytes: blob.size,
      detail: fileName,
      status: 'error',
    });
    throw err;
  }
}

export async function uploadDocumentToGoogleDrive(
  accessToken: string,
  driveConfig: GoogleDriveStorageConfig,
  file: File,
  options?: { taskCode?: string }
): Promise<DriveUploadResult> {
  const validation = validateDriveAttachmentFile({
    name: file.name,
    size: file.size,
    type: file.type,
  });
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const mimeType = inferDriveMimeType(file.name, file.type);

  if (
    !validation.valid ||
    (!DRIVE_ALLOWED_EXTENSIONS_SET.has(ext) &&
      !DRIVE_ALLOWED_MIMES_SET.has(mimeType))
  ) {
    throw new Error(
      validation.error ||
        'Chỉ hỗ trợ tải lên Google Drive các định dạng PDF, DOCX, DOC, XLSX, XLS, CSV, PNG, JPG, WEBP, TXT hoặc MD (tối đa 25 MB).'
    );
  }

  const folders = await verifyOrCreateAppFolders(accessToken, driveConfig);
  const driveFileName = options?.taskCode
    ? buildTaskDriveFileName(options.taskCode, file.name)
    : `${new Date().toISOString().slice(0, 10)}_${sanitizeFileNameForObjectKey(
        file.name
      )}`;

  try {
    const uploaded = await uploadMultipartToDrive(accessToken, {
      folderId: folders.docsFolderId,
      fileName: driveFileName,
      mimeType,
      bodyBlob: file,
    });
    const finalBytes = Number(uploaded.size) || file.size;
    trackDriveApiCall({
      kind: 'upload_doc',
      bytes: finalBytes,
      detail: driveFileName,
      status: 'ok',
    });

    return {
      folders,
      fileId: uploaded.id,
      fileName: uploaded.name || driveFileName,
      webViewLink: uploaded.webViewLink || buildFileWebUrl(uploaded.id),
      byteSize: finalBytes,
      uploadedAtIso: new Date().toISOString(),
    };
  } catch (err) {
    clearDriveFolderSessionCache();
    trackDriveApiCall({
      kind: 'upload_doc',
      bytes: file.size,
      detail: driveFileName,
      status: 'error',
    });
    throw err;
  }
}

export interface DriveListedFileEntry {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  size: number;
  webViewLink: string;
}

export async function listDriveFolderFiles(
  accessToken: string,
  folderId: string,
  pageSize = 30
): Promise<DriveListedFileEntry[]> {
  if (!folderId.trim()) return [];
  const q = `'${escapeDriveQueryLiteral(folderId.trim())}' in parents and trashed = false and mimeType != '${FOLDER_MIME_TYPE}'`;
  const url = `${DRIVE_FILES_BASE}?q=${encodeURIComponent(
    q
  )}&fields=files(id,name,mimeType,modifiedTime,size,webViewLink)&pageSize=${Math.min(
    Math.max(pageSize, 1),
    100
  )}&orderBy=modifiedTime desc`;

  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    throw await parseDriveApiError(
      res,
      'Không thể tải danh sách tệp trong thư mục Google Drive'
    );
  }

  const data = (await res.json()) as {
    files?: Array<{
      id: string;
      name?: string;
      mimeType?: string;
      modifiedTime?: string;
      size?: string;
      webViewLink?: string;
    }>;
  };

  return (data.files ?? []).map((f) => ({
    id: f.id,
    name: f.name || 'tep-khong-ten',
    mimeType: f.mimeType || 'application/octet-stream',
    modifiedTime: f.modifiedTime || '',
    size: Number(f.size) || 0,
    webViewLink: f.webViewLink || buildFileWebUrl(f.id),
  }));
}

/**
 * Deletes a file created by this app on Google Drive.
 * Callers MUST obtain explicit user confirmation via a confirmation modal before invoking this function.
 */
export async function deleteDriveFile(
  accessToken: string,
  fileId: string
): Promise<void> {
  if (!fileId.trim()) return;
  const res = await fetch(`${DRIVE_FILES_BASE}/${encodeURIComponent(fileId.trim())}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (res.status === 404) {
    return;
  }

  if (!res.ok) {
    throw await parseDriveApiError(res, 'Không thể xóa tệp trên Google Drive');
  }
}

export interface DriveWorkspaceFileEntry {
  id: string;
  name: string;
  modifiedTime: string;
  size: number;
  webViewLink: string;
  isLiveFile: boolean;
}

export interface DriveWorkspaceLoadResult extends WorkspaceDataset {
  folders: DriveFoldersInfo;
  fileId: string;
  fileName: string;
  webViewLink: string;
  exportedAtIso: string;
  exportedBy: string;
  loadedAtIso: string;
}

export async function listDriveWorkspaceFiles(
  accessToken: string,
  driveConfig: GoogleDriveStorageConfig
): Promise<{ folders: DriveFoldersInfo; files: DriveWorkspaceFileEntry[] }> {
  const folders = await verifyOrCreateAppFolders(accessToken, driveConfig);
  const q = `'${escapeDriveQueryLiteral(folders.backupsFolderId)}' in parents and trashed = false and mimeType = 'application/json'`;
  const url = `${DRIVE_FILES_BASE}?q=${encodeURIComponent(
    q
  )}&fields=files(id,name,modifiedTime,size,webViewLink)&pageSize=20&orderBy=modifiedTime desc`;

  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    throw await parseDriveApiError(
      res,
      'Không thể đọc danh sách tệp dữ liệu trên Google Drive'
    );
  }

  const data = (await res.json()) as {
    files?: Array<{
      id: string;
      name?: string;
      modifiedTime?: string;
      size?: string;
      webViewLink?: string;
    }>;
  };

  const files: DriveWorkspaceFileEntry[] = (data.files ?? []).map((f) => ({
    id: f.id,
    name: f.name || 'workspace.json',
    modifiedTime: f.modifiedTime || '',
    size: Number(f.size) || 0,
    webViewLink: f.webViewLink || buildFileWebUrl(f.id),
    isLiveFile: (f.name || '') === DRIVE_WORKSPACE_LIVE_FILENAME,
  }));

  return { folders, files };
}

/**
 * Saves the active workspace state to a single canonical file
 * (`huong-lap-workspace-live.json`) inside the app's Google Drive backups folder.
 * Updates the file in-place when it already exists to keep Drive clean.
 */
export async function saveWorkspaceLiveStateToGoogleDrive(
  accessToken: string,
  driveConfig: GoogleDriveStorageConfig,
  data: {
    units: UnitConfig[];
    tasks: TaskItem[];
    targets: TargetItem[];
    logs: ActivityLogItem[];
    exportedBy: string;
  }
): Promise<DriveBackupResult> {
  const folders = await verifyOrCreateAppFolders(accessToken, driveConfig);
  const snapshot = buildBackupSnapshot(data);
  const jsonText = JSON.stringify(snapshot, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json; charset=utf-8' });

  if (blob.size > MAX_BACKUP_BYTES) {
    throw new Error(
      'Tệp dữ liệu làm việc vượt quá giới hạn 25 MB mỗi lần ghi lên Google Drive.'
    );
  }

  const q = `'${escapeDriveQueryLiteral(folders.backupsFolderId)}' in parents and trashed = false and name = '${escapeDriveQueryLiteral(DRIVE_WORKSPACE_LIVE_FILENAME)}'`;
  const searchRes = await fetch(
    `${DRIVE_FILES_BASE}?q=${encodeURIComponent(q)}&fields=files(id,name,webViewLink)&pageSize=1`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  if (!searchRes.ok) {
    throw await parseDriveApiError(
      searchRes,
      'Không thể kiểm tra tệp dữ liệu làm việc trên Google Drive'
    );
  }

  const existing = ((await searchRes.json()) as { files?: DriveFileResource[] })
    .files?.[0];

  try {
    let saved: DriveFileResource;
    if (existing?.id) {
      const patchRes = await fetch(
        `${DRIVE_UPLOAD_BASE}/${encodeURIComponent(existing.id)}?uploadType=media&fields=id,name,size,webViewLink`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json; charset=UTF-8',
          },
          body: blob,
        }
      );
      if (!patchRes.ok) {
        throw await parseDriveApiError(
          patchRes,
          'Không thể cập nhật tệp dữ liệu làm việc trên Google Drive'
        );
      }
      saved = (await patchRes.json()) as DriveFileResource;
    } else {
      saved = await uploadMultipartToDrive(accessToken, {
        folderId: folders.backupsFolderId,
        fileName: DRIVE_WORKSPACE_LIVE_FILENAME,
        mimeType: 'application/json',
        bodyBlob: blob,
      });
    }

    const finalBytes = Number(saved.size) || blob.size;
    trackDriveApiCall({
      kind: 'upload_backup',
      bytes: finalBytes,
      detail: DRIVE_WORKSPACE_LIVE_FILENAME,
      status: 'ok',
    });

    return {
      folders,
      fileId: saved.id,
      fileName: saved.name || DRIVE_WORKSPACE_LIVE_FILENAME,
      webViewLink: saved.webViewLink || buildFileWebUrl(saved.id),
      byteSize: finalBytes,
      syncedAtIso: snapshot.exportedAtIso,
    };
  } catch (err) {
    clearDriveFolderSessionCache();
    trackDriveApiCall({
      kind: 'upload_backup',
      bytes: blob.size,
      detail: DRIVE_WORKSPACE_LIVE_FILENAME,
      status: 'error',
    });
    throw err;
  }
}

/**
 * Reads the live workspace file (`huong-lap-workspace-live.json`) or a chosen backup
 * JSON file directly from Google Drive without touching Firebase Firestore.
 */
export async function loadWorkspaceStateFromGoogleDrive(
  accessToken: string,
  driveConfig: GoogleDriveStorageConfig,
  options?: { fileId?: string }
): Promise<DriveWorkspaceLoadResult> {
  const { folders, files } = await listDriveWorkspaceFiles(accessToken, driveConfig);

  let targetFile: DriveWorkspaceFileEntry | undefined;
  if (options?.fileId) {
    targetFile = files.find((f) => f.id === options.fileId);
  } else {
    targetFile = files.find((f) => f.isLiveFile) ?? files[0];
  }

  if (!targetFile) {
    throw new Error(
      `Chưa tìm thấy tệp dữ liệu JSON nào trong thư mục "${folders.rootFolderName} / ${folders.backupsFolderName}" trên Google Drive. Hãy bấm "Ghi dữ liệu lên Google Drive" trước.`
    );
  }

  const res = await fetch(
    `${DRIVE_FILES_BASE}/${encodeURIComponent(targetFile.id)}?alt=media`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );

  if (!res.ok) {
    throw await parseDriveApiError(
      res,
      `Không thể đọc tệp "${targetFile.name}" từ Google Drive`
    );
  }

  const rawJson = (await res.json().catch(() => null)) as unknown;
  const parsed = parseDriveWorkspaceSnapshot(rawJson);

  return {
    ...parsed,
    folders,
    fileId: targetFile.id,
    fileName: targetFile.name,
    webViewLink: targetFile.webViewLink,
    loadedAtIso: new Date().toISOString(),
  };
}
