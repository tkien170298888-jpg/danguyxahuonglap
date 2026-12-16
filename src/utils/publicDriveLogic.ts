export interface PublicDriveDefaultConfig {
  enabled: boolean;
  applyGlobally: boolean;
  publicAccessRole: 'anyone_writer';
  sourceAccountEmail: string;
  rootFolderId: string;
  rootFolderName: string;
  rootFolderUrl: string;
  docsFolderId: string;
  docsFolderName: string;
  docsFolderUrl: string;
  backupsFolderId: string;
  backupsFolderName: string;
  backupsFolderUrl: string;
  autoArchiveAiDocs: boolean;
  bridgeReady: boolean;
  bridgeStatusNote: string;
  configuredBy: string;
  updatedAtIso: string;
  lastUploadAtIso: string;
}

export interface PublicDriveFileItem {
  fileId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  webViewLink: string;
  folderId: string;
  folderKind: 'docs' | 'backups';
  taskId: string;
  taskCode: string;
  uploadedBy: string;
  uploadedByName: string;
  uploadedAtIso: string;
}

export const DEFAULT_PUBLIC_DRIVE_CONFIG: PublicDriveDefaultConfig = {
  enabled: false,
  applyGlobally: true,
  publicAccessRole: 'anyone_writer',
  sourceAccountEmail: '',
  rootFolderId: '',
  rootFolderName: 'HuongLap_LuuTru',
  rootFolderUrl: '',
  docsFolderId: '',
  docsFolderName: 'Van_ban_nguon',
  docsFolderUrl: '',
  backupsFolderId: '',
  backupsFolderName: 'Sao_luu_JSON',
  backupsFolderUrl: '',
  autoArchiveAiDocs: true,
  bridgeReady: false,
  bridgeStatusNote: '',
  configuredBy: '',
  updatedAtIso: '',
  lastUploadAtIso: '',
};

const VALID_DRIVE_ID_RE = /^[a-zA-Z0-9_-]{10,160}$/;

/**
 * Extracts a safe Google Drive folder ID from either a share URL
 * (https://drive.google.com/drive/folders/<ID>, /drive/u/0/folders/<ID>?usp=sharing,
 * /open?id=<ID>) or a raw Drive folder ID. Rejects non-Google URLs and unsafe schemes.
 */
export function extractGoogleDriveFolderId(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';

  // Reject unsafe schemes immediately
  if (/^(javascript|data|vbscript|file):/i.test(trimmed)) {
    return '';
  }

  if (trimmed.includes('://')) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return '';
      }
      const host = parsed.hostname.toLowerCase();
      if (host !== 'drive.google.com' && host !== 'docs.google.com') {
        return '';
      }
      const folderMatch = parsed.pathname.match(/\/folders\/([a-zA-Z0-9_-]{10,160})/);
      if (folderMatch && folderMatch[1]) {
        return folderMatch[1];
      }
      const idParam = parsed.searchParams.get('id')?.trim() || '';
      if (VALID_DRIVE_ID_RE.test(idParam)) {
        return idParam;
      }
      return '';
    } catch {
      return '';
    }
  }

  return VALID_DRIVE_ID_RE.test(trimmed) ? trimmed : '';
}

export function isValidPublicDriveFolderId(raw: string): boolean {
  return Boolean(extractGoogleDriveFolderId(raw));
}

export function buildPublicDriveShareUrl(folderId: string): string {
  const clean = extractGoogleDriveFolderId(folderId);
  if (!clean) return '';
  return `https://drive.google.com/drive/folders/${encodeURIComponent(clean)}?usp=sharing`;
}

export function normalizePublicDriveConfig(
  raw?: Partial<PublicDriveDefaultConfig> | null
): PublicDriveDefaultConfig {
  const src = raw ?? {};
  const rootFolderId = extractGoogleDriveFolderId(src.rootFolderId || '');
  const docsFolderId = extractGoogleDriveFolderId(src.docsFolderId || '') || rootFolderId;
  const backupsFolderId = extractGoogleDriveFolderId(src.backupsFolderId || '') || rootFolderId;

  const rootFolderUrl = buildPublicDriveShareUrl(rootFolderId);
  const docsFolderUrl = buildPublicDriveShareUrl(docsFolderId);
  const backupsFolderUrl = buildPublicDriveShareUrl(backupsFolderId);

  return {
    enabled: Boolean(src.enabled && rootFolderId),
    applyGlobally: src.applyGlobally !== false,
    publicAccessRole: 'anyone_writer',
    sourceAccountEmail: String(src.sourceAccountEmail || '').trim().slice(0, 160),
    rootFolderId,
    rootFolderName:
      String(src.rootFolderName || DEFAULT_PUBLIC_DRIVE_CONFIG.rootFolderName)
        .trim()
        .slice(0, 80) || DEFAULT_PUBLIC_DRIVE_CONFIG.rootFolderName,
    rootFolderUrl,
    docsFolderId,
    docsFolderName:
      String(src.docsFolderName || DEFAULT_PUBLIC_DRIVE_CONFIG.docsFolderName)
        .trim()
        .slice(0, 80) || DEFAULT_PUBLIC_DRIVE_CONFIG.docsFolderName,
    docsFolderUrl,
    backupsFolderId,
    backupsFolderName:
      String(src.backupsFolderName || DEFAULT_PUBLIC_DRIVE_CONFIG.backupsFolderName)
        .trim()
        .slice(0, 80) || DEFAULT_PUBLIC_DRIVE_CONFIG.backupsFolderName,
    backupsFolderUrl,
    autoArchiveAiDocs: src.autoArchiveAiDocs !== false,
    bridgeReady: Boolean(src.bridgeReady && rootFolderId),
    bridgeStatusNote: String(src.bridgeStatusNote || '').trim().slice(0, 260),
    configuredBy: String(src.configuredBy || '').trim().slice(0, 160),
    updatedAtIso: String(src.updatedAtIso || '').trim(),
    lastUploadAtIso: String(src.lastUploadAtIso || '').trim(),
  };
}

export type DriveUploadStrategy =
  | 'source_bridge'
  | 'browser_oauth'
  | 'public_link_only'
  | 'unconfigured';

export function resolveDriveUploadStrategy(params: {
  publicDrive: PublicDriveDefaultConfig | null | undefined;
  driveTokenReady: boolean;
  bridgeAvailable?: boolean;
}): DriveUploadStrategy {
  const pub = params.publicDrive;
  if (pub?.enabled && pub.rootFolderId) {
    if (pub.bridgeReady || params.bridgeAvailable) {
      return 'source_bridge';
    }
    if (params.driveTokenReady) {
      return 'browser_oauth';
    }
    return 'public_link_only';
  }
  if (params.driveTokenReady) {
    return 'browser_oauth';
  }
  return 'unconfigured';
}
