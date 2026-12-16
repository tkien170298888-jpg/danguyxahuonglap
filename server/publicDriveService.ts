import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_PUBLIC_DRIVE_CONFIG,
  extractGoogleDriveFolderId,
  normalizePublicDriveConfig,
  type PublicDriveDefaultConfig,
  type PublicDriveFileItem,
} from '../src/utils/publicDriveLogic.ts';
import {
  DRIVE_ALLOWED_EXTENSIONS_SET,
  DRIVE_MAX_FILE_BYTES,
  inferDriveMimeType,
} from '../src/utils/driveConnectionLogic.ts';
import {
  fetchAppsScriptWithSsrfGuard,
  GOOGLE_APPS_SCRIPT_TEMPLATE,
  isSheetConnectorConfigured,
  SheetConnectorHttpError,
} from './googleSheetConnector.ts';
import {
  getCentralAuthBridgeData,
  isCentralStorageConfigLocked,
  requireAdminSession,
  requireAuthenticatedSession,
  type RequestLike,
} from './sheetAuthService.ts';

interface PublicDriveStorePayload {
  version: number;
  config: PublicDriveDefaultConfig;
  files: PublicDriveFileItem[];
}

export class PublicDriveHttpError extends Error {
  statusCode: number;
  code?: string;
  publicFolderUrl?: string;

  constructor(
    statusCode: number,
    message: string,
    extra?: { code?: string; publicFolderUrl?: string }
  ) {
    super(message);
    this.name = 'PublicDriveHttpError';
    this.statusCode = statusCode;
    this.code = extra?.code;
    this.publicFolderUrl = extra?.publicFolderUrl;
  }
}

const LEGACY_DATA_DIR = path.resolve(process.cwd(), '.data');
const LEGACY_STORE_PATH = path.join(LEGACY_DATA_DIR, 'public-drive-default.json');

function getStorePath(): string {
  const { dataDir } = getCentralAuthBridgeData();
  return path.join(dataDir, 'public-drive-default.json');
}

const BLOCKED_EXTENSIONS = new Set([
  'exe',
  'bat',
  'cmd',
  'sh',
  'ps1',
  'vbs',
  'js',
  'mjs',
  'cjs',
  'msi',
  'dll',
  'com',
  'scr',
]);

function readStore(): PublicDriveStorePayload {
  try {
    const storePath = getStorePath();
    const { dataDir } = getCentralAuthBridgeData();
    const defaultRuntimeDir = path.resolve(process.cwd(), '.runtime-data');
    const resolvedPath =
      fs.existsSync(storePath)
        ? storePath
        : dataDir === defaultRuntimeDir && fs.existsSync(LEGACY_STORE_PATH)
          ? LEGACY_STORE_PATH
          : '';
    if (!resolvedPath) {
      return {
        version: 1,
        config: { ...DEFAULT_PUBLIC_DRIVE_CONFIG },
        files: [],
      };
    }
    const raw = fs.readFileSync(resolvedPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PublicDriveStorePayload>;
    return {
      version: 1,
      config: normalizePublicDriveConfig(parsed.config),
      files: Array.isArray(parsed.files) ? parsed.files.slice(0, 500) : [],
    };
  } catch {
    return {
      version: 1,
      config: { ...DEFAULT_PUBLIC_DRIVE_CONFIG },
      files: [],
    };
  }
}

function writeStore(payload: PublicDriveStorePayload): void {
  const storePath = getStorePath();
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  const tmpPath = `${storePath}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, storePath);
}

export function getPublicDriveSnapshot(): PublicDriveDefaultConfig {
  return readStore().config;
}

export function applyPublicDriveConfigSnapshot(
  patch: Partial<PublicDriveDefaultConfig> & { publicFolderLink?: string }
): PublicDriveDefaultConfig {
  const store = readStore();
  const rawRoot = patch.publicFolderLink || patch.rootFolderId || store.config.rootFolderId;
  const extractedRootId = extractGoogleDriveFolderId(rawRoot);
  const next = normalizePublicDriveConfig({
    ...store.config,
    ...patch,
    rootFolderId: extractedRootId,
    docsFolderId:
      extractGoogleDriveFolderId(patch.docsFolderId || '') ||
      (patch.publicFolderLink ? extractedRootId : store.config.docsFolderId || extractedRootId),
    backupsFolderId:
      extractGoogleDriveFolderId(patch.backupsFolderId || '') ||
      (patch.publicFolderLink ? extractedRootId : store.config.backupsFolderId || extractedRootId),
  });
  store.config = next;
  writeStore(store);
  return next;
}

function sanitizeSafeFileName(raw: string): string {
  const base = path
    .basename(String(raw || 'tai-lieu.bin'))
    .replace(/[^\w.\-\u00C0-\u024F\u1E00-\u1EFF ]+/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 140);
  return base || 'tai-lieu.bin';
}

function getSourceAppsScriptConnector() {
  const { connectorConfig } = getCentralAuthBridgeData();
  const hasAppsScript =
    connectorConfig.mode === 'apps_script' &&
    Boolean(connectorConfig.appsScriptUrl.trim()) &&
    isSheetConnectorConfigured(connectorConfig);
  return {
    hasAppsScript,
    appsScriptUrl: connectorConfig.appsScriptUrl.trim(),
    appsScriptSecret: connectorConfig.appsScriptSecret || '',
  };
}

export async function getPublicDriveConfigForUser(req: RequestLike): Promise<{
  config: PublicDriveDefaultConfig;
  bridgeAvailable: boolean;
  appsScriptTemplate?: string;
}> {
  const caller = await requireAuthenticatedSession(req);
  const store = readStore();
  const bridge = getSourceAppsScriptConnector();
  const isAdmin = caller.role === 'admin' || caller.roles.includes('admin');
  return {
    config: store.config,
    bridgeAvailable: bridge.hasAppsScript,
    ...(isAdmin ? { appsScriptTemplate: GOOGLE_APPS_SCRIPT_TEMPLATE } : {}),
  };
}

export async function savePublicDriveConfigForAdmin(
  req: RequestLike,
  input: Partial<PublicDriveDefaultConfig> & { publicFolderLink?: string }
): Promise<{ config: PublicDriveDefaultConfig; bridgeAvailable: boolean }> {
  const admin = await requireAdminSession(req);
  if (isCentralStorageConfigLocked()) {
    throw new PublicDriveHttpError(
      409,
      'Cấu hình lưu trữ đang được khóa bảo vệ. Vui lòng bấm "Mở khóa để chỉnh sửa" trước khi thay đổi cấu hình Google Drive.'
    );
  }
  const store = readStore();
  const bridge = getSourceAppsScriptConnector();

  const rawRoot = input.publicFolderLink || input.rootFolderId || store.config.rootFolderId;
  const extractedRootId = extractGoogleDriveFolderId(rawRoot);
  if (!extractedRootId) {
    throw new PublicDriveHttpError(
      400,
      'Đường link hoặc Folder ID thư mục Google Drive công khai không hợp lệ. Vui lòng dán link dạng https://drive.google.com/drive/folders/...'
    );
  }

  const next = normalizePublicDriveConfig({
    ...store.config,
    ...input,
    enabled: true,
    applyGlobally: true,
    publicAccessRole: 'anyone_writer',
    rootFolderId: extractedRootId,
    docsFolderId:
      extractGoogleDriveFolderId(input.docsFolderId || '') ||
      (input.publicFolderLink ? extractedRootId : store.config.docsFolderId || extractedRootId),
    backupsFolderId:
      extractGoogleDriveFolderId(input.backupsFolderId || '') ||
      (input.publicFolderLink ? extractedRootId : store.config.backupsFolderId || extractedRootId),
    configuredBy: admin.email,
    updatedAtIso: new Date().toISOString(),
  });

  store.config = next;
  writeStore(store);

  return {
    config: next,
    bridgeAvailable: bridge.hasAppsScript,
  };
}

export async function executeInitPublicDriveViaSource(
  actorEmail: string,
  input: {
    rootFolderName?: string;
    docsFolderName?: string;
    backupsFolderName?: string;
    existingRootFolderLink?: string;
    autoArchiveAiDocs?: boolean;
  }
): Promise<{ config: PublicDriveDefaultConfig; bridgeAvailable: boolean; detail: string }> {
  const store = readStore();
  const bridge = getSourceAppsScriptConnector();

  if (!bridge.hasAppsScript) {
    throw new PublicDriveHttpError(
      400,
      'Chưa kết nối Google Apps Script Web App của tài khoản nguồn. Bạn có thể tạo thư mục công khai bằng nút "Đăng nhập với Google" hoặc cấu hình Apps Script ở mục Google Sheets.',
      { code: 'NO_APPS_SCRIPT_BRIDGE' }
    );
  }

  const rootFolderName =
    String(input.rootFolderName || store.config.rootFolderName || 'HuongLap_LuuTru')
      .trim()
      .slice(0, 80) || 'HuongLap_LuuTru';
  const docsFolderName =
    String(input.docsFolderName || store.config.docsFolderName || 'Van_ban_nguon')
      .trim()
      .slice(0, 80) || 'Van_ban_nguon';
  const backupsFolderName =
    String(input.backupsFolderName || store.config.backupsFolderName || 'Sao_luu_JSON')
      .trim()
      .slice(0, 80) || 'Sao_luu_JSON';
  const existingRootFolderId = extractGoogleDriveFolderId(
    input.existingRootFolderLink || store.config.rootFolderId || ''
  );

  try {
    const res = await fetchAppsScriptWithSsrfGuard(bridge.appsScriptUrl, {
      action: 'driveEnsurePublicFolder',
      secret: bridge.appsScriptSecret,
      rootFolderId: existingRootFolderId,
      rootFolderName,
      docsFolderName,
      backupsFolderName,
      publicPermission: 'EDIT',
    });

    const rootId = extractGoogleDriveFolderId(String(res.rootFolderId || ''));
    if (!rootId) {
      throw new PublicDriveHttpError(
        502,
        'Apps Script không trả về Folder ID hợp lệ sau khi tạo thư mục công khai.'
      );
    }

    const nowIso = new Date().toISOString();
    const next = normalizePublicDriveConfig({
      ...store.config,
      enabled: true,
      applyGlobally: true,
      publicAccessRole: 'anyone_writer',
      sourceAccountEmail:
        String(res.sourceAccountEmail || store.config.sourceAccountEmail || '').trim(),
      rootFolderId: rootId,
      rootFolderName: String(res.rootFolderName || rootFolderName),
      docsFolderId: extractGoogleDriveFolderId(String(res.docsFolderId || '')) || rootId,
      docsFolderName: String(res.docsFolderName || docsFolderName),
      backupsFolderId: extractGoogleDriveFolderId(String(res.backupsFolderId || '')) || rootId,
      backupsFolderName: String(res.backupsFolderName || backupsFolderName),
      autoArchiveAiDocs:
        input.autoArchiveAiDocs !== undefined
          ? Boolean(input.autoArchiveAiDocs)
          : store.config.autoArchiveAiDocs,
      bridgeReady: true,
      bridgeStatusNote:
        'Cầu nối tài khoản nguồn đang hoạt động — mọi tài khoản có thể tải tệp thẳng trong ứng dụng.',
      configuredBy: actorEmail,
      updatedAtIso: nowIso,
    });

    store.config = next;
    writeStore(store);

    return {
      config: next,
      bridgeAvailable: true,
      detail: `Đã tạo và mở công khai (Ai có link đều có quyền chỉnh sửa & tải tệp) cây thư mục "${next.rootFolderName}" trên tài khoản nguồn làm cấu hình mặc định toàn hệ thống.`,
    };
  } catch (err) {
    if (err instanceof PublicDriveHttpError) throw err;
    const msg =
      err instanceof SheetConnectorHttpError
        ? err.message
        : err instanceof Error
          ? err.message
          : 'Không thể kết nối cầu nối Google Drive trên tài khoản nguồn.';
    const needsUpgrade = /Hành động không được hỗ trợ|driveEnsurePublicFolder/i.test(msg);
    if (needsUpgrade) {
      store.config = {
        ...store.config,
        bridgeReady: false,
        bridgeStatusNote:
          'Apps Script hiện tại chỉ mới có mã Google Sheets — hãy cập nhật mã Apps Script hợp nhất (Sheets + Drive) để bật tải tệp tự động cho mọi tài khoản.',
      };
      writeStore(store);
      throw new PublicDriveHttpError(
        422,
        'Bản Apps Script hiện tại trên Google Sheet chưa được cập nhật lệnh Google Drive. Hãy sao chép mã Apps Script hợp nhất bên dưới, dán vào trình chỉnh sửa Apps Script của tài khoản nguồn và bấm Triển khai lại.',
        {
          code: 'APPS_SCRIPT_DRIVE_UPGRADE_NEEDED',
          publicFolderUrl: store.config.docsFolderUrl || store.config.rootFolderUrl,
        }
      );
    }
    throw new PublicDriveHttpError(502, msg);
  }
}

export async function initPublicDriveViaSourceAccountForAdmin(
  req: RequestLike,
  input: {
    rootFolderName?: string;
    docsFolderName?: string;
    backupsFolderName?: string;
    existingRootFolderLink?: string;
  }
): Promise<{ config: PublicDriveDefaultConfig; bridgeAvailable: boolean; detail: string }> {
  const admin = await requireAdminSession(req);
  if (isCentralStorageConfigLocked()) {
    throw new PublicDriveHttpError(
      409,
      'Cấu hình lưu trữ đang được khóa bảo vệ. Vui lòng bấm "Mở khóa để chỉnh sửa" trước khi khởi tạo lại Google Drive.'
    );
  }
  return executeInitPublicDriveViaSource(admin.email, input);
}

export async function uploadFileToPublicDriveForUser(
  req: RequestLike,
  input: {
    fileName?: string;
    mimeType?: string;
    base64Data?: string;
    folderKind?: 'docs' | 'backups';
    taskId?: string;
    taskCode?: string;
  }
): Promise<{ file: PublicDriveFileItem; config: PublicDriveDefaultConfig }> {
  const caller = await requireAuthenticatedSession(req);
  const store = readStore();

  if (!store.config.enabled || !store.config.rootFolderId) {
    throw new PublicDriveHttpError(
      400,
      'Hệ thống chưa thiết lập thư mục Google Drive công khai mặc định. Vui lòng nhờ Quản trị viên cấu hình tại mục Quản lý lưu trữ → Google Drive.',
      { code: 'PUBLIC_DRIVE_NOT_CONFIGURED' }
    );
  }

  const safeName = sanitizeSafeFileName(input.fileName || '');
  const ext = safeName.split('.').pop()?.toLowerCase() || '';
  if (!ext || BLOCKED_EXTENSIONS.has(ext)) {
    throw new PublicDriveHttpError(
      400,
      `Định dạng tệp .${ext || '(không rõ)'} không được phép tải lên vì lý do bảo mật.`
    );
  }

  const folderKind: 'docs' | 'backups' = input.folderKind === 'backups' ? 'backups' : 'docs';
  const allowJsonBackup = folderKind === 'backups' && ext === 'json';
  if (!allowJsonBackup && !DRIVE_ALLOWED_EXTENSIONS_SET.has(ext)) {
    throw new PublicDriveHttpError(
      400,
      'Chỉ hỗ trợ tải lên các định dạng PDF, DOCX, DOC, XLSX, XLS, CSV, PNG, JPG, WEBP, TXT hoặc MD.'
    );
  }

  const rawBase64 = String(input.base64Data || '').replace(/^data:[^;]+;base64,/, '').trim();
  if (!rawBase64) {
    throw new PublicDriveHttpError(400, 'Chưa có nội dung tệp để tải lên.');
  }

  const buffer = Buffer.from(rawBase64, 'base64');
  if (buffer.length === 0) {
    throw new PublicDriveHttpError(400, 'Tệp tải lên bị rỗng.');
  }
  if (buffer.length > DRIVE_MAX_FILE_BYTES) {
    throw new PublicDriveHttpError(
      400,
      'Dung lượng tệp vượt quá giới hạn tối đa 25 MB mỗi tệp.'
    );
  }

  const bridge = getSourceAppsScriptConnector();
  const targetFolderId =
    folderKind === 'backups'
      ? store.config.backupsFolderId || store.config.rootFolderId
      : store.config.docsFolderId || store.config.rootFolderId;
  const fallbackPublicUrl =
    folderKind === 'backups'
      ? store.config.backupsFolderUrl || store.config.rootFolderUrl
      : store.config.docsFolderUrl || store.config.rootFolderUrl;

  if (!bridge.hasAppsScript) {
    throw new PublicDriveHttpError(
      422,
      'Chưa kích hoạt cầu nối tài khoản nguồn để tải trực tiếp từ máy chủ. Bạn có thể mở đường link thư mục Google Drive công khai để tải tệp lên.',
      { code: 'APPS_SCRIPT_DRIVE_UPGRADE_NEEDED', publicFolderUrl: fallbackPublicUrl }
    );
  }

  const resolvedMime =
    allowJsonBackup
      ? 'application/json'
      : inferDriveMimeType(safeName, String(input.mimeType || ''));

  const datePrefix = new Date().toISOString().slice(0, 10);
  const cleanTaskCode = String(input.taskCode || '')
    .trim()
    .replace(/[^\w\-]+/g, '')
    .slice(0, 32);
  const finalDriveFileName =
    folderKind === 'backups'
      ? safeName
      : cleanTaskCode
        ? `${datePrefix}_${cleanTaskCode}_${safeName}`
        : `${datePrefix}_${safeName}`;

  try {
    const res = await fetchAppsScriptWithSsrfGuard(bridge.appsScriptUrl, {
      action: 'driveUploadFile',
      secret: bridge.appsScriptSecret,
      folderId: targetFolderId,
      fileName: finalDriveFileName,
      mimeType: resolvedMime,
      base64Data: buffer.toString('base64'),
      publicPermission: 'EDIT',
    });

    const fileObj = (res.file ?? res) as Record<string, unknown>;
    const fileId = String(fileObj.file_id || fileObj.fileId || '').trim();
    if (!fileId) {
      throw new PublicDriveHttpError(
        502,
        'Tài khoản nguồn không trả về mã tệp Google Drive sau khi tải lên.'
      );
    }

    const nowIso = new Date().toISOString();
    const item: PublicDriveFileItem = {
      fileId,
      fileName: String(fileObj.file_name || fileObj.fileName || finalDriveFileName),
      mimeType: resolvedMime,
      sizeBytes: Number(fileObj.size_bytes || fileObj.sizeBytes) || buffer.length,
      webViewLink:
        /^https:\/\/(drive|docs)\.google\.com\//i.test(
          String(fileObj.drive_url || fileObj.webViewLink || '').trim()
        )
          ? String(fileObj.drive_url || fileObj.webViewLink || '').trim()
          : `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`,
      folderId: String(fileObj.folder_id || fileObj.folderId || targetFolderId),
      folderKind,
      taskId: String(input.taskId || '').trim().slice(0, 80),
      taskCode: cleanTaskCode,
      uploadedBy: caller.email,
      uploadedByName: caller.displayName || caller.email,
      uploadedAtIso: nowIso,
    };

    store.files = [item, ...store.files.filter((f) => f.fileId !== item.fileId)].slice(0, 500);
    store.config = {
      ...store.config,
      bridgeReady: true,
      bridgeStatusNote:
        'Cầu nối tài khoản nguồn đang hoạt động — mọi tài khoản có thể tải tệp thẳng trong ứng dụng.',
      lastUploadAtIso: nowIso,
    };
    writeStore(store);

    return { file: item, config: store.config };
  } catch (err) {
    if (err instanceof PublicDriveHttpError) throw err;
    const msg =
      err instanceof SheetConnectorHttpError
        ? err.message
        : err instanceof Error
          ? err.message
          : 'Không thể tải tệp lên Google Drive qua tài khoản nguồn.';
    if (/Hành động không được hỗ trợ|driveUploadFile/i.test(msg)) {
      store.config = {
        ...store.config,
        bridgeReady: false,
        bridgeStatusNote:
          'Cần cập nhật mã Apps Script hợp nhất (Sheets + Drive) trên tài khoản nguồn để bật tải tệp trực tiếp cho mọi tài khoản.',
      };
      writeStore(store);
      throw new PublicDriveHttpError(
        422,
        'Cầu nối Apps Script trên tài khoản nguồn chưa được cập nhật lệnh nhận tệp Google Drive. Quản trị viên hãy cập nhật mã Apps Script hoặc mở trực tiếp đường link thư mục công khai để tải lên.',
        { code: 'APPS_SCRIPT_DRIVE_UPGRADE_NEEDED', publicFolderUrl: fallbackPublicUrl }
      );
    }
    throw new PublicDriveHttpError(502, msg);
  }
}

export async function recordExternalPublicDriveFileForUser(
  req: RequestLike,
  input: {
    fileId: string;
    fileName: string;
    mimeType?: string;
    sizeBytes?: number;
    webViewLink?: string;
    folderId?: string;
    folderKind?: 'docs' | 'backups';
    taskId?: string;
    taskCode?: string;
  }
): Promise<{ file: PublicDriveFileItem }> {
  const caller = await requireAuthenticatedSession(req);
  const store = readStore();
  const cleanId = extractGoogleDriveFolderId(input.fileId);
  if (!cleanId) {
    throw new PublicDriveHttpError(400, 'Mã tệp Google Drive không hợp lệ.');
  }

  const nowIso = new Date().toISOString();
  const item: PublicDriveFileItem = {
    fileId: cleanId,
    fileName: sanitizeSafeFileName(input.fileName),
    mimeType: String(input.mimeType || 'application/octet-stream').slice(0, 120),
    sizeBytes: Math.max(0, Number(input.sizeBytes) || 0),
    webViewLink:
      input.webViewLink && /^https:\/\/drive\.google\.com\//i.test(input.webViewLink)
        ? input.webViewLink
        : `https://drive.google.com/file/d/${encodeURIComponent(cleanId)}/view`,
    folderId: extractGoogleDriveFolderId(input.folderId || '') || store.config.docsFolderId,
    folderKind: input.folderKind === 'backups' ? 'backups' : 'docs',
    taskId: String(input.taskId || '').trim().slice(0, 80),
    taskCode: String(input.taskCode || '').trim().slice(0, 32),
    uploadedBy: caller.email,
    uploadedByName: caller.displayName || caller.email,
    uploadedAtIso: nowIso,
  };

  store.files = [item, ...store.files.filter((f) => f.fileId !== item.fileId)].slice(0, 500);
  store.config = { ...store.config, lastUploadAtIso: nowIso };
  writeStore(store);

  return { file: item };
}

export async function listPublicDriveFilesForUser(
  req: RequestLike,
  query?: { folderKind?: 'docs' | 'backups' | 'all'; taskId?: string; refreshLive?: boolean }
): Promise<{ files: PublicDriveFileItem[]; config: PublicDriveDefaultConfig }> {
  await requireAuthenticatedSession(req);
  const store = readStore();
  const folderKind = query?.folderKind || 'all';
  const taskId = String(query?.taskId || '').trim();

  if (query?.refreshLive && store.config.enabled && store.config.bridgeReady) {
    const bridge = getSourceAppsScriptConnector();
    const targetFolderId =
      folderKind === 'backups'
        ? store.config.backupsFolderId || store.config.rootFolderId
        : store.config.docsFolderId || store.config.rootFolderId;

    if (bridge.hasAppsScript && targetFolderId) {
      try {
        const res = await fetchAppsScriptWithSsrfGuard(bridge.appsScriptUrl, {
          action: 'driveListFiles',
          secret: bridge.appsScriptSecret,
          folderId: targetFolderId,
        });
        if (Array.isArray(res.files)) {
          const existingMap = new Map(store.files.map((f) => [f.fileId, f]));
          const liveItems: PublicDriveFileItem[] = [];
          for (const raw of res.files as Array<Record<string, unknown>>) {
            const fid = String(raw.fileId || raw.id || '').trim();
            if (!fid) continue;
            const prev = existingMap.get(fid);
            liveItems.push({
              fileId: fid,
              fileName: String(raw.fileName || raw.name || prev?.fileName || 'tai-lieu'),
              mimeType: String(raw.mimeType || prev?.mimeType || 'application/octet-stream'),
              sizeBytes: Number(raw.sizeBytes || raw.size) || prev?.sizeBytes || 0,
              webViewLink:
                /^https:\/\/(drive|docs)\.google\.com\//i.test(
                  String(raw.webViewLink || raw.url || '').trim()
                )
                  ? String(raw.webViewLink || raw.url || '').trim()
                  : `https://drive.google.com/file/d/${encodeURIComponent(fid)}/view`,
              folderId: targetFolderId,
              folderKind: folderKind === 'backups' ? 'backups' : 'docs',
              taskId: prev?.taskId || '',
              taskCode: prev?.taskCode || '',
              uploadedBy: prev?.uploadedBy || store.config.sourceAccountEmail || 'Tài khoản nguồn',
              uploadedByName: prev?.uploadedByName || store.config.sourceAccountEmail || 'Kho chung',
              uploadedAtIso: String(raw.updatedAtIso || prev?.uploadedAtIso || ''),
            });
          }
          // Merge live folder items with other folder items in store
          const otherFolderFiles = store.files.filter(
            (f) => f.folderKind !== (folderKind === 'backups' ? 'backups' : 'docs')
          );
          store.files = [...liveItems, ...otherFolderFiles].slice(0, 500);
          writeStore(store);
        }
      } catch {
        // Fallback silently to cached server file index
      }
    }
  }

  let files = store.files;
  if (folderKind !== 'all') {
    files = files.filter((f) => f.folderKind === folderKind);
  }
  if (taskId) {
    files = files.filter((f) => f.taskId === taskId);
  }

  return { files, config: store.config };
}

export async function deletePublicDriveFileForUser(
  req: RequestLike,
  fileId: string
): Promise<{ ok: boolean }> {
  const caller = await requireAuthenticatedSession(req);
  const store = readStore();
  const cleanId = extractGoogleDriveFolderId(fileId);
  if (!cleanId) {
    throw new PublicDriveHttpError(400, 'Mã tệp không hợp lệ.');
  }

  const target = store.files.find((f) => f.fileId === cleanId);
  const isAdmin = caller.role === 'admin' || caller.roles.includes('admin');
  if (!isAdmin && (!target || target.uploadedBy !== caller.email)) {
    throw new PublicDriveHttpError(
      403,
      'Chỉ Quản trị viên hoặc người đã tải tệp lên mới có quyền xóa tệp này.'
    );
  }

  const bridge = getSourceAppsScriptConnector();
  if (bridge.hasAppsScript && store.config.bridgeReady) {
    try {
      await fetchAppsScriptWithSsrfGuard(bridge.appsScriptUrl, {
        action: 'driveDeleteFile',
        secret: bridge.appsScriptSecret,
        fileId: cleanId,
      });
    } catch {
      // If file was already deleted on Drive or bridge unavailable, still clean index
    }
  }

  store.files = store.files.filter((f) => f.fileId !== cleanId);
  writeStore(store);
  return { ok: true };
}
