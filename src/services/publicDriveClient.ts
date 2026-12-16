import type {
  PublicDriveDefaultConfig,
  PublicDriveFileItem,
} from '../utils/publicDriveLogic';
import { resolveApiUrl } from './aiClient';
import { getAuthHeaders } from './sheetAuthClient';

export class PublicDriveClientError extends Error {
  statusCode: number;
  code?: string;
  publicFolderUrl?: string;

  constructor(
    statusCode: number,
    message: string,
    extra?: { code?: string; publicFolderUrl?: string }
  ) {
    super(message);
    this.name = 'PublicDriveClientError';
    this.statusCode = statusCode;
    this.code = extra?.code;
    this.publicFolderUrl = extra?.publicFolderUrl;
  }
}

async function requestPublicDriveJson<T>(
  url: string,
  init: RequestInit = {}
): Promise<T> {
  const hasBody = init.body !== undefined;
  const headers: Record<string, string> = {
    ...getAuthHeaders(hasBody),
    ...((init.headers as Record<string, string>) || {}),
  };

  const res = await fetch(resolveApiUrl(url), {
    ...init,
    headers,
    credentials: 'include',
  });
  const data = (await res.json().catch(() => null)) as
    | (T & { error?: string; code?: string; publicFolderUrl?: string })
    | null;

  if (!res.ok) {
    throw new PublicDriveClientError(
      res.status,
      data?.error || `Yêu cầu thất bại (HTTP ${res.status}).`,
      { code: data?.code, publicFolderUrl: data?.publicFolderUrl }
    );
  }
  return (data ?? {}) as T;
}

export async function fetchPublicDriveConfigApi(): Promise<{
  config: PublicDriveDefaultConfig;
  bridgeAvailable: boolean;
  appsScriptTemplate?: string;
}> {
  return requestPublicDriveJson('/api/public-drive/config', { method: 'GET' });
}

export async function savePublicDriveConfigApi(
  payload: Partial<PublicDriveDefaultConfig> & { publicFolderLink?: string }
): Promise<{ config: PublicDriveDefaultConfig; bridgeAvailable: boolean }> {
  return requestPublicDriveJson('/api/public-drive/config', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function initPublicDriveViaSourceApi(payload: {
  rootFolderName?: string;
  docsFolderName?: string;
  backupsFolderName?: string;
  existingRootFolderLink?: string;
}): Promise<{ config: PublicDriveDefaultConfig; bridgeAvailable: boolean; detail: string }> {
  return requestPublicDriveJson('/api/public-drive/init-via-source', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

function fileToBase64(file: File | Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Không thể đọc dữ liệu tệp trên trình duyệt.'));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

export async function uploadFileToPublicDriveApi(params: {
  file: File | Blob;
  fileName: string;
  mimeType?: string;
  folderKind?: 'docs' | 'backups';
  taskId?: string;
  taskCode?: string;
}): Promise<{ file: PublicDriveFileItem; config: PublicDriveDefaultConfig }> {
  const base64Data = await fileToBase64(params.file);
  return requestPublicDriveJson('/api/public-drive/upload', {
    method: 'POST',
    body: JSON.stringify({
      fileName: params.fileName,
      mimeType: params.mimeType || (params.file instanceof File ? params.file.type : ''),
      base64Data,
      folderKind: params.folderKind || 'docs',
      taskId: params.taskId || '',
      taskCode: params.taskCode || '',
    }),
  });
}

export async function recordExternalPublicDriveFileApi(payload: {
  fileId: string;
  fileName: string;
  mimeType?: string;
  sizeBytes?: number;
  webViewLink?: string;
  folderId?: string;
  folderKind?: 'docs' | 'backups';
  taskId?: string;
  taskCode?: string;
}): Promise<{ file: PublicDriveFileItem }> {
  return requestPublicDriveJson('/api/public-drive/files/record', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function listPublicDriveFilesApi(query?: {
  folderKind?: 'docs' | 'backups' | 'all';
  taskId?: string;
  refreshLive?: boolean;
}): Promise<{ files: PublicDriveFileItem[]; config: PublicDriveDefaultConfig }> {
  const sp = new URLSearchParams();
  if (query?.folderKind) sp.set('folderKind', query.folderKind);
  if (query?.taskId) sp.set('taskId', query.taskId);
  if (query?.refreshLive) sp.set('refresh', '1');
  const qs = sp.toString();
  return requestPublicDriveJson(`/api/public-drive/files${qs ? `?${qs}` : ''}`, {
    method: 'GET',
  });
}

export async function deletePublicDriveFileApi(fileId: string): Promise<{ ok: boolean }> {
  return requestPublicDriveJson(
    `/api/public-drive/files/${encodeURIComponent(fileId)}`,
    { method: 'DELETE' }
  );
}
