import type { GoogleDriveStorageConfig } from '../types/domain.ts';
import {
  isValidDriveFolderName,
  sanitizeFileNameForObjectKey,
} from './storageConfig.ts';

export const DRIVE_MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB

export const DRIVE_ALLOWED_EXTENSIONS = [
  'pdf',
  'docx',
  'doc',
  'xlsx',
  'xls',
  'csv',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'txt',
  'md',
] as const;

export const DRIVE_ALLOWED_EXTENSIONS_SET = new Set<string>(
  DRIVE_ALLOWED_EXTENSIONS
);

export const DRIVE_ALLOWED_MIMES_SET = new Set<string>([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
  'text/markdown',
]);

export const DRIVE_FILE_INPUT_ACCEPT =
  '.pdf,.docx,.doc,.xlsx,.xls,.csv,.png,.jpg,.jpeg,.webp,.txt,.md';

export interface TaskDriveAttachment {
  fileId: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  webViewLink: string;
  uploadedAtIso: string;
  uploadedBy: string;
  folderName: string;
}

export interface DriveFileValidationResult {
  valid: boolean;
  error?: string;
  inferredMimeType: string;
}

export interface DriveGuideStepStatus {
  id: 'connect' | 'folders' | 'sync_docs' | 'backup';
  stepNumber: number;
  title: string;
  description: string;
  completed: boolean;
  statusText: string;
}

export interface DriveTroubleshootingItem {
  id: string;
  symptom: string;
  cause: string;
  resolution: string;
}

export const DRIVE_TROUBLESHOOTING_ITEMS: readonly DriveTroubleshootingItem[] = [
  {
    id: 'popup-blocked',
    symptom: 'Bấm "Đăng nhập với Google" nhưng cửa sổ đăng nhập không hiện ra',
    cause: 'Trình duyệt đang chặn cửa sổ bật lên (popup) hoặc tiện ích chặn quảng cáo cản trở.',
    resolution:
      'Cho phép cửa sổ bật lên (Pop-ups and redirects) đối với tên miền ứng dụng trên thanh địa chỉ trình duyệt rồi bấm lại nút đăng nhập.',
  },
  {
    id: 'session-reload',
    symptom: 'Sau khi tải lại trang (F5) cần bấm kết nối lại Google Drive',
    cause:
      'Để đảm bảo an toàn bảo mật, mã truy cập Google Drive chỉ giữ tạm trong bộ nhớ RAM của phiên hiện tại và không lưu xuống bộ nhớ trình duyệt.',
    resolution:
      'Chỉ cần bấm lại "Đăng nhập với Google" (1 chạm). Cây thư mục chuẩn đã tạo trước đó vẫn được ghi nhớ tự động, không tạo trùng thư mục.',
  },
  {
    id: 'unauthorized-domain',
    symptom: 'Xuất hiện lỗi auth/unauthorized-domain khi triển khai sang tên miền mới',
    cause: 'Tên miền đang chạy chưa được khai báo trong danh sách tên miền cho phép của Firebase.',
    resolution:
      'Vào Firebase Console → Authentication → Settings → Authorized domains và thêm tên miền đang sử dụng của cơ quan.',
  },
  {
    id: 'scope-privacy',
    symptom: 'Ứng dụng có đọc được các tệp riêng tư khác trong Google Drive của tôi không?',
    cause: 'Lo ngại về quyền riêng tư khi cấp quyền kết nối tài khoản Google.',
    resolution:
      'Không. Ứng dụng chỉ dùng phạm vi tối thiểu (drive.file) — chỉ truy cập đúng thư mục và tệp do chính ứng dụng tạo ra, hoàn toàn không thấy các tệp khác của bạn.',
  },
] as const;

export function buildDriveFolderUrl(folderId: string): string {
  const clean = folderId.trim();
  if (!clean) return '';
  return `https://drive.google.com/drive/folders/${encodeURIComponent(clean)}`;
}

export function buildDriveFileUrl(fileId: string): string {
  const clean = fileId.trim();
  if (!clean) return '';
  return `https://drive.google.com/file/d/${encodeURIComponent(clean)}/view`;
}

export function inferDriveMimeType(fileName: string, providedType = ''): string {
  const trimmed = providedType.trim();
  if (trimmed) return trimmed;
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  switch (ext) {
    case 'pdf':
      return 'application/pdf';
    case 'doc':
      return 'application/msword';
    case 'docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'xls':
      return 'application/vnd.ms-excel';
    case 'xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case 'csv':
      return 'text/csv';
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'txt':
      return 'text/plain';
    case 'md':
      return 'text/markdown';
    default:
      return 'application/octet-stream';
  }
}

export function validateDriveAttachmentFile(input: {
  name: string;
  size: number;
  type?: string;
}): DriveFileValidationResult {
  const ext = input.name.split('.').pop()?.toLowerCase() ?? '';
  const inferredMimeType = inferDriveMimeType(input.name, input.type ?? '');

  if (
    !DRIVE_ALLOWED_EXTENSIONS_SET.has(ext) &&
    !DRIVE_ALLOWED_MIMES_SET.has(inferredMimeType)
  ) {
    return {
      valid: false,
      inferredMimeType,
      error:
        'Chỉ hỗ trợ tải lên Google Drive các định dạng PDF, DOCX, DOC, XLSX, XLS, CSV, PNG, JPG, WEBP, TXT hoặc MD.',
    };
  }

  if (!Number.isFinite(input.size) || input.size <= 0) {
    return {
      valid: false,
      inferredMimeType,
      error: 'Tệp trống hoặc kích thước không hợp lệ.',
    };
  }

  if (input.size > DRIVE_MAX_FILE_BYTES) {
    return {
      valid: false,
      inferredMimeType,
      error: 'Kích thước tệp vượt quá giới hạn tối đa 25 MB mỗi tệp.',
    };
  }

  return { valid: true, inferredMimeType };
}

export function buildTaskDriveFileName(
  taskCode: string,
  originalName: string,
  dateIso?: string
): string {
  const datePrefix = (dateIso || new Date().toISOString()).slice(0, 10);
  const cleanCode = sanitizeFileNameForObjectKey(taskCode || '').slice(0, 32);
  const safeName = sanitizeFileNameForObjectKey(originalName);
  return cleanCode
    ? `${datePrefix}_${cleanCode}_${safeName}`
    : `${datePrefix}_${safeName}`;
}

export function validateDriveFolderTreeNames(input: {
  rootFolderName: string;
  docsFolderName: string;
  backupsFolderName: string;
}): { valid: boolean; error?: string } {
  const root = input.rootFolderName.trim();
  const docs = input.docsFolderName.trim();
  const backups = input.backupsFolderName.trim();

  if (!isValidDriveFolderName(root)) {
    return {
      valid: false,
      error:
        'Tên thư mục gốc không hợp lệ (1–80 ký tự, không chứa dấu "/" hoặc "\\" hoặc "..").',
    };
  }
  if (!isValidDriveFolderName(docs)) {
    return {
      valid: false,
      error: 'Tên thư mục Tài liệu không hợp lệ (1–80 ký tự, không chứa ký tự đường dẫn).',
    };
  }
  if (!isValidDriveFolderName(backups)) {
    return {
      valid: false,
      error: 'Tên thư mục Sao lưu không hợp lệ (1–80 ký tự, không chứa ký tự đường dẫn).',
    };
  }
  if (docs.toLowerCase() === backups.toLowerCase()) {
    return {
      valid: false,
      error: 'Tên thư mục Tài liệu và thư mục Sao lưu phải khác nhau.',
    };
  }
  return { valid: true };
}

export function buildDriveConnectionChecklist(params: {
  tokenReady: boolean;
  connectedEmail?: string;
  driveConfig?: Partial<GoogleDriveStorageConfig> | null;
}): DriveGuideStepStatus[] {
  const gd = params.driveConfig;
  const foldersReady = Boolean(
    gd?.rootFolderId?.trim() &&
      gd?.docsFolderId?.trim() &&
      gd?.backupsFolderId?.trim()
  );
  const docsSyncReady = Boolean(gd?.enabled && gd?.autoArchiveAiDocs);
  const hasBackup = Boolean(gd?.lastBackupFileName?.trim());

  const rootName = gd?.rootFolderName?.trim() || 'HuongLap_LuuTru';
  const docsName = gd?.docsFolderName?.trim() || 'Van_ban_nguon';
  const backupsName = gd?.backupsFolderName?.trim() || 'Sao_luu_JSON';

  return [
    {
      id: 'connect',
      stepNumber: 1,
      title: 'Kết nối tài khoản Google trên trình duyệt',
      description:
        'Bấm "Đăng nhập với Google" để cấp quyền tối thiểu (drive.file) cho phiên làm việc hiện tại. Mã truy cập chỉ giữ tạm trong RAM.',
      completed: params.tokenReady,
      statusText: params.tokenReady
        ? `Đang kết nối: ${params.connectedEmail || gd?.linkedAccountEmail || 'Google Drive'}`
        : gd?.linkedAccountEmail
          ? `Đã liên kết trước đó (${gd.linkedAccountEmail}) — cần kết nối lại phiên`
          : 'Chưa kết nối trong phiên này',
    },
    {
      id: 'folders',
      stepNumber: 2,
      title: 'Khởi tạo cây thư mục chuẩn Tài liệu & Sao lưu',
      description: `Tự động tạo và xác minh thư mục gốc "${rootName}" gồm 2 nhánh "${docsName}" (văn bản AI, tệp nhiệm vụ) và "${backupsName}" (sao lưu JSON).`,
      completed: foldersReady,
      statusText: foldersReady
        ? `Đã sẵn sàng (${rootName} / ${docsName} & ${backupsName})`
        : 'Chưa khởi tạo cây thư mục',
    },
    {
      id: 'sync_docs',
      stepNumber: 3,
      title: 'Kích hoạt lưu văn bản AI & tệp đính kèm nhiệm vụ',
      description:
        'Bật tự động lưu bản gốc văn bản khi trích xuất bằng AI và cho phép tải tệp trực tiếp lên Google Drive ngay trong chi tiết từng nhiệm vụ.',
      completed: docsSyncReady,
      statusText: docsSyncReady
        ? 'Đang bật tự động lưu văn bản AI & tệp nhiệm vụ'
        : 'Chưa bật tự động lưu văn bản AI',
    },
    {
      id: 'backup',
      stepNumber: 4,
      title: 'Tạo bản sao lưu JSON kiểm chứng lên Google Drive',
      description:
        'Đóng gói toàn bộ nhiệm vụ, chỉ tiêu, đơn vị và nhật ký thành tệp JSON đặt tên theo ngày giờ và lưu vào thư mục Sao lưu.',
      completed: hasBackup,
      statusText: hasBackup
        ? `Bản gần nhất: ${gd?.lastBackupFileName}`
        : 'Chưa tạo bản sao lưu trên Drive',
    },
  ];
}

export function mergeAttachmentNameString(
  currentValue: string,
  addedFileName: string
): string {
  const cleanAdded = addedFileName.trim();
  if (!cleanAdded) return currentValue;
  const parts = currentValue
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.some((p) => p.toLowerCase() === cleanAdded.toLowerCase())) {
    return parts.join(', ');
  }
  return [...parts, cleanAdded].join(', ');
}

export function removeAttachmentNameString(
  currentValue: string,
  removedFileName: string
): string {
  const target = removedFileName.trim().toLowerCase();
  if (!target) return currentValue;
  return currentValue
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p && p.toLowerCase() !== target)
    .join(', ');
}

const TASK_DRIVE_ATTACHMENTS_STORAGE_KEY = 'hl_task_drive_attachments_v1';

/**
 * Persists only non-sensitive Google Drive file metadata (fileId, fileName, webViewLink)
 * mapped by taskId. Never stores OAuth access tokens.
 */
export function loadTaskDriveAttachments(taskId: string): TaskDriveAttachment[] {
  if (!taskId.trim() || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(TASK_DRIVE_ATTACHMENTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const list = parsed?.[taskId];
    if (!Array.isArray(list)) return [];
    return list.filter(
      (item): item is TaskDriveAttachment =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as TaskDriveAttachment).fileId === 'string' &&
        typeof (item as TaskDriveAttachment).fileName === 'string'
    );
  } catch {
    return [];
  }
}

export function saveTaskDriveAttachments(
  taskId: string,
  items: TaskDriveAttachment[]
): void {
  if (!taskId.trim() || typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(TASK_DRIVE_ATTACHMENTS_STORAGE_KEY);
    const parsed =
      raw && typeof raw === 'string'
        ? ((JSON.parse(raw) as Record<string, TaskDriveAttachment[]>) || {})
        : {};
    parsed[taskId] = items.slice(0, 50);
    window.localStorage.setItem(
      TASK_DRIVE_ATTACHMENTS_STORAGE_KEY,
      JSON.stringify(parsed)
    );
  } catch {
    // Ignore localStorage quota or private-mode errors
  }
}
