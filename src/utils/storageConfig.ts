import type {
  ActivityLogItem,
  GoogleDriveStorageConfig,
  GoogleSheetsStorageConfig,
  StorageConfigRecord,
  SupabaseStorageConfig,
  TargetItem,
  TaskItem,
  UnitConfig,
} from '../types/domain.ts';
import {
  DEFAULT_STORAGE_CONFIG,
  TARGET_CATEGORY_META,
  TARGET_PERIOD_META,
} from '../types/domain.ts';

export type EditableStorageConfig = Omit<
  StorageConfigRecord,
  'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'
>;

export interface StorageValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

const SQL_IDENTIFIER_REGEX = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;
const SPREADSHEET_ID_REGEX = /^[a-zA-Z0-9_-]{10,160}$/;
const INVALID_SHEET_TAB_CHARS = /[:\\/?*[\]]/;
const INVALID_DRIVE_FOLDER_CHARS = /[/\\\x00-\x1f]/;

export function extractSpreadsheetIdFromInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (urlMatch && urlMatch[1]) {
    return urlMatch[1].slice(0, 160);
  }
  return trimmed.slice(0, 160);
}

export function isValidSqlIdentifier(value: string): boolean {
  return SQL_IDENTIFIER_REGEX.test(value.trim());
}

export function isValidDriveFolderName(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 80) return false;
  if (trimmed === '.' || trimmed === '..' || trimmed.includes('..')) return false;
  return !INVALID_DRIVE_FOLDER_CHARS.test(trimmed);
}

export function sanitizeDriveFolderName(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .replace(/[/\\\x00-\x1f]+/g, '-')
    .replace(/\.\.+/g, '.')
    .slice(0, 80);
  return isValidDriveFolderName(cleaned) ? cleaned : fallback;
}

export function sanitizeFileNameForObjectKey(rawName: string): string {
  const base = rawName
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return (base || 'van-ban').slice(0, 120);
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    return true;
  }

  // IPv4 private / loopback / link-local ranges
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [, a, b] = ipv4Match.map(Number);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  // IPv6 loopback / unique local / link-local
  if (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
    return true;
  }

  return false;
}

export function isSafeExternalHttpsUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (isPrivateOrLocalHostname(parsed.hostname)) return false;
    return parsed.hostname.includes('.');
  } catch {
    return false;
  }
}

export function validateStorageConfigInput(
  config: EditableStorageConfig
): StorageValidationResult {
  const errors: Record<string, string> = {};

  // Google Sheets
  const sheetId = extractSpreadsheetIdFromInput(config.googleSheets.spreadsheetId);
  if (sheetId && !SPREADSHEET_ID_REGEX.test(sheetId)) {
    errors.spreadsheetId =
      'Mã Spreadsheet ID không hợp lệ (chỉ gồm chữ, số, "_" hoặc "-", tối thiểu 10 ký tự).';
  }
  if (config.googleSheets.enabled && !sheetId) {
    errors.spreadsheetId =
      'Vui lòng nhập Spreadsheet ID hoặc bấm "Tạo Google Sheet mới" trước khi bật đồng bộ.';
  }

  const tasksTab = config.googleSheets.tasksSheetName.trim();
  const targetsTab = config.googleSheets.targetsSheetName.trim();
  const logsTab = config.googleSheets.logsSheetName.trim();

  if (!tasksTab || tasksTab.length > 80 || INVALID_SHEET_TAB_CHARS.test(tasksTab)) {
    errors.tasksSheetName = 'Tên trang tính Nhiệm vụ không hợp lệ (1–80 ký tự, không chứa : \\ / ? * [ ]).';
  }
  if (!targetsTab || targetsTab.length > 80 || INVALID_SHEET_TAB_CHARS.test(targetsTab)) {
    errors.targetsSheetName = 'Tên trang tính Chỉ tiêu không hợp lệ (1–80 ký tự, không chứa : \\ / ? * [ ]).';
  }
  if (!logsTab || logsTab.length > 80 || INVALID_SHEET_TAB_CHARS.test(logsTab)) {
    errors.logsSheetName = 'Tên trang tính Nhật ký không hợp lệ (1–80 ký tự, không chứa : \\ / ? * [ ]).';
  }
  if (
    tasksTab &&
    targetsTab &&
    logsTab &&
    new Set([tasksTab.toLowerCase(), targetsTab.toLowerCase(), logsTab.toLowerCase()]).size < 3
  ) {
    errors.logsSheetName = 'Tên 3 trang tính (Nhiệm vụ, Chỉ tiêu, Nhật ký) phải khác nhau.';
  }

  // Google Drive
  const rootFolder = config.googleDrive.rootFolderName.trim();
  const docsFolder = config.googleDrive.docsFolderName.trim();
  const backupsFolder = config.googleDrive.backupsFolderName.trim();

  if (!isValidDriveFolderName(rootFolder)) {
    errors.driveRootFolderName =
      'Tên thư mục gốc Google Drive không hợp lệ (1–80 ký tự, không chứa "/" hoặc "\\" hoặc "..").';
  }
  if (!isValidDriveFolderName(docsFolder)) {
    errors.driveDocsFolderName =
      'Tên thư mục văn bản nguồn không hợp lệ (1–80 ký tự, không chứa "/" hoặc "\\" hoặc "..").';
  }
  if (!isValidDriveFolderName(backupsFolder)) {
    errors.driveBackupsFolderName =
      'Tên thư mục sao lưu JSON không hợp lệ (1–80 ký tự, không chứa "/" hoặc "\\" hoặc "..").';
  }
  if (
    docsFolder &&
    backupsFolder &&
    docsFolder.toLowerCase() === backupsFolder.toLowerCase()
  ) {
    errors.driveBackupsFolderName =
      'Tên thư mục văn bản nguồn và thư mục sao lưu JSON phải khác nhau.';
  }

  // Supabase
  const supaUrl = config.supabase.projectUrl.trim();
  if (supaUrl && !isSafeExternalHttpsUrl(supaUrl)) {
    errors.supabaseProjectUrl =
      'Project URL Supabase phải bắt đầu bằng https:// (VD: https://xyzcompany.supabase.co).';
  }
  if (!isValidSqlIdentifier(config.supabase.schemaName)) {
    errors.supabaseSchemaName = 'Tên schema SQL không hợp lệ (chỉ gồm chữ, số, "_" và bắt đầu bằng chữ hoặc "_").';
  }
  const tableFields: Array<[keyof EditableStorageConfig['supabase'], string, string]> = [
    ['tasksTable', 'supabaseTasksTable', 'Tên bảng Nhiệm vụ'],
    ['targetsTable', 'supabaseTargetsTable', 'Tên bảng Chỉ tiêu'],
    ['unitsTable', 'supabaseUnitsTable', 'Tên bảng Đơn vị'],
    ['logsTable', 'supabaseLogsTable', 'Tên bảng Nhật ký'],
  ];
  const seenTables = new Set<string>();
  for (const [key, errKey, label] of tableFields) {
    const val = String(config.supabase[key] ?? '').trim();
    if (!isValidSqlIdentifier(val)) {
      errors[errKey] = `${label} không hợp lệ (chỉ gồm chữ, số, "_", tối đa 64 ký tự).`;
    } else {
      const lower = val.toLowerCase();
      if (seenTables.has(lower)) {
        errors[errKey] = `${label} bị trùng với một bảng khác trong cùng schema.`;
      }
      seenTables.add(lower);
    }
  }

  if ((config.googleSheets.linkedAccountEmail ?? '').trim().length > 160) {
    errors.sheetsAccountEmail = 'Email tài khoản Google Sheets quá dài (tối đa 160 ký tự).';
  }
  if ((config.googleDrive.linkedAccountEmail ?? '').trim().length > 160) {
    errors.driveAccountEmail = 'Email tài khoản Google Drive quá dài (tối đa 160 ký tự).';
  }
  if ((config.supabase.accountLabel ?? '').trim().length > 120) {
    errors.supabaseAccountLabel = 'Nhãn tài khoản/dự án Supabase tối đa 120 ký tự.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export function resetGoogleSheetsLink(
  cfg: GoogleSheetsStorageConfig,
  nextAccountEmail?: string
): GoogleSheetsStorageConfig {
  return {
    ...cfg,
    enabled: false,
    spreadsheetId: '',
    spreadsheetTitle: '',
    linkedAccountEmail:
      nextAccountEmail !== undefined
        ? nextAccountEmail.trim().slice(0, 160)
        : cfg.linkedAccountEmail ?? '',
    lastSyncAtIso: '',
    lastSyncCount: 0,
  };
}

export function resetGoogleDriveFolderLinks(
  cfg: GoogleDriveStorageConfig,
  nextAccountEmail?: string
): GoogleDriveStorageConfig {
  return {
    ...cfg,
    rootFolderId: '',
    docsFolderId: '',
    backupsFolderId: '',
    linkedAccountEmail:
      nextAccountEmail !== undefined
        ? nextAccountEmail.trim().slice(0, 160)
        : cfg.linkedAccountEmail ?? '',
    lastTestAtIso: '',
    lastSyncAtIso: '',
    lastBackupFileName: '',
    lastBackupFileUrl: '',
  };
}

export function resetSupabaseProjectLink(
  cfg: SupabaseStorageConfig
): SupabaseStorageConfig {
  return {
    ...cfg,
    enabled: false,
    projectUrl: '',
    accountLabel: '',
    lastTestAtIso: '',
    lastSyncAtIso: '',
    lastSyncCount: 0,
  };
}

export function buildSupabaseSchemaSql(
  supabaseCfg: EditableStorageConfig['supabase']
): string {
  const schema = isValidSqlIdentifier(supabaseCfg.schemaName)
    ? supabaseCfg.schemaName.trim()
    : 'public';
  const unitsTable = isValidSqlIdentifier(supabaseCfg.unitsTable)
    ? supabaseCfg.unitsTable.trim()
    : 'units';
  const tasksTable = isValidSqlIdentifier(supabaseCfg.tasksTable)
    ? supabaseCfg.tasksTable.trim()
    : 'tasks';
  const targetsTable = isValidSqlIdentifier(supabaseCfg.targetsTable)
    ? supabaseCfg.targetsTable.trim()
    : 'targets';
  const logsTable = isValidSqlIdentifier(supabaseCfg.logsTable)
    ? supabaseCfg.logsTable.trim()
    : 'activity_logs';

  return `-- Khởi tạo bảng lưu trữ đồng bộ trên Supabase PostgreSQL
-- Dán toàn bộ đoạn SQL này vào Supabase -> SQL Editor -> Run
CREATE SCHEMA IF NOT EXISTS "${schema}";

CREATE TABLE IF NOT EXISTS "${schema}"."${unitsTable}" (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('commune', 'party_cell')),
  is_focal_agency BOOLEAN NOT NULL DEFAULT FALSE,
  head_name TEXT NOT NULL DEFAULT '',
  head_title TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 1,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS "${schema}"."${tasksTable}" (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  document_ref TEXT NOT NULL DEFAULT '',
  attachment_name TEXT NOT NULL DEFAULT '',
  field TEXT NOT NULL DEFAULT '',
  unit_id TEXT NOT NULL DEFAULT '',
  lead_unit TEXT NOT NULL DEFAULT '',
  unit_category TEXT NOT NULL CHECK (unit_category IN ('commune', 'party_cell')),
  assignee_name TEXT NOT NULL DEFAULT '',
  coordinating_units TEXT NOT NULL DEFAULT '',
  focal_agency TEXT NOT NULL DEFAULT '',
  primary_leader TEXT NOT NULL DEFAULT '',
  leader_role TEXT NOT NULL DEFAULT '',
  weight INTEGER NOT NULL DEFAULT 1,
  deadline TEXT NOT NULL DEFAULT '',
  completed_date TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('in_progress', 'completed', 'paused')),
  progress INTEGER NOT NULL DEFAULT 0,
  result_summary TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS "${schema}"."${targetsTable}" (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('kt_xh', 'nq_57', 'ket_nap', 'dau_tu_cong')),
  period_type TEXT NOT NULL DEFAULT 'annual' CHECK (period_type IN ('term', 'annual', 'adhoc')),
  period_label TEXT NOT NULL DEFAULT 'Năm 2026',
  source_document TEXT NOT NULL DEFAULT '',
  order_index INTEGER NOT NULL DEFAULT 1,
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT '',
  plan_value TEXT NOT NULL DEFAULT '',
  actual_value TEXT NOT NULL DEFAULT '',
  plan_numeric DOUBLE PRECISION NOT NULL DEFAULT 0,
  actual_numeric DOUBLE PRECISION NOT NULL DEFAULT 0,
  unit_id TEXT NOT NULL DEFAULT '',
  lead_unit TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS "${schema}"."${logsTable}" (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL DEFAULT '',
  task_code TEXT NOT NULL DEFAULT '',
  action_type TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  status_label TEXT NOT NULL DEFAULT '',
  actor_name TEXT NOT NULL DEFAULT '',
  unit_id TEXT NOT NULL DEFAULT '',
  unit_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Bật Row Level Security để chỉ service_role từ máy chủ ứng dụng mới được ghi dữ liệu
ALTER TABLE "${schema}"."${unitsTable}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${schema}"."${tasksTable}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${schema}"."${targetsTable}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${schema}"."${logsTable}" ENABLE ROW LEVEL SECURITY;`;
}

export function buildEnvTemplateSnippet(config: EditableStorageConfig): string {
  const supaUrl = config.supabase.projectUrl.trim() || 'https://<project-ref>.supabase.co';
  return `# --- SUPABASE POSTGRESQL (Kho dữ liệu quan hệ & đối chiếu báo cáo) ---
SUPABASE_URL="${supaUrl}"
SUPABASE_SERVICE_ROLE_KEY="<Supabase-service_role-key-bắt-đầu-bằng-eyJ...>"`;
}

const STATUS_LABEL_MAP: Record<TaskItem['status'], string> = {
  in_progress: 'Đang thực hiện',
  completed: 'Đã hoàn thành',
  paused: 'Tạm dừng',
};

const WEIGHT_LABEL_MAP: Record<number, string> = {
  1: 'Thường xuyên',
  2: 'Trọng tâm',
  3: 'Đột xuất',
};

export function buildGoogleSheetsMatrix(params: {
  tasks: TaskItem[];
  targets: TargetItem[];
  logs: ActivityLogItem[];
}): {
  taskRows: Array<Array<string | number>>;
  targetRows: Array<Array<string | number>>;
  logRows: Array<Array<string | number>>;
} {
  const taskRows: Array<Array<string | number>> = [
    [
      'Mã NV',
      'Nội dung nhiệm vụ',
      'Nguồn giao',
      'Số văn bản',
      'Lĩnh vực',
      'Đơn vị chủ trì',
      'Phân loại ĐV',
      'Cán bộ phụ trách',
      'Đơn vị phối hợp',
      'Cơ quan đầu mối',
      'Lãnh đạo chỉ đạo',
      'Mức độ',
      'Hạn xử lý',
      'Ngày hoàn thành',
      'Trạng thái',
      'Tiến độ (%)',
      'Kết quả thực hiện',
      'Cập nhật lần cuối',
    ],
    ...params.tasks.map((t) => [
      t.code,
      t.title,
      t.source,
      t.documentRef,
      t.field,
      t.leadUnit,
      t.unitCategory === 'party_cell' ? 'Tổ chức Đảng' : 'Cấp xã',
      t.assigneeName,
      t.coordinatingUnits,
      t.focalAgency,
      t.primaryLeader,
      WEIGHT_LABEL_MAP[t.weight] ?? 'Thường xuyên',
      t.deadline,
      t.completedDate,
      STATUS_LABEL_MAP[t.status] ?? t.status,
      t.progress,
      t.resultSummary,
      t.updatedAtIso,
    ]),
  ];

  const targetRows: Array<Array<string | number>> = [
    [
      'STT',
      'Nhóm chỉ tiêu',
      'Kỳ chỉ tiêu',
      'Mốc kỳ / năm',
      'Tên chỉ tiêu / Dự án',
      'Đơn vị tính',
      'Kế hoạch',
      'Thực hiện',
      'Số kế hoạch',
      'Số thực hiện',
      'Đơn vị phụ trách',
      'Văn bản giao',
      'Ghi chú',
      'Cập nhật lần cuối',
    ],
    ...params.targets.map((tg) => [
      tg.orderIndex,
      TARGET_CATEGORY_META[tg.category]?.label ?? tg.category,
      TARGET_PERIOD_META[tg.periodType]?.label ?? 'Chỉ tiêu năm',
      tg.periodLabel || 'Năm 2026',
      tg.name,
      tg.unit,
      tg.planValue,
      tg.actualValue,
      tg.planNumeric,
      tg.actualNumeric,
      tg.leadUnit,
      tg.sourceDocument || '',
      tg.note,
      tg.updatedAtIso,
    ]),
  ];

  const logRows: Array<Array<string | number>> = [
    [
      'Thời gian',
      'Mã liên quan',
      'Loại thao tác',
      'Nội dung nhật ký',
      'Trạng thái',
      'Người thực hiện',
      'Đơn vị',
    ],
    ...params.logs.slice(0, 200).map((l) => [
      l.createdAtIso,
      l.taskCode,
      l.actionType,
      l.summary,
      l.statusLabel,
      l.actorName,
      l.unitName,
    ]),
  ];

  return { taskRows, targetRows, logRows };
}

export function buildBackupSnapshot(params: {
  units: UnitConfig[];
  tasks: TaskItem[];
  targets: TargetItem[];
  logs: ActivityLogItem[];
  exportedBy: string;
}) {
  const exportedAtIso = new Date().toISOString();
  return {
    schemaVersion: '1.0',
    systemName: 'Hệ thống theo dõi nhiệm vụ Đảng ủy xã Hướng Lập',
    exportedAtIso,
    exportedBy: params.exportedBy,
    counts: {
      units: params.units.length,
      tasks: params.tasks.length,
      targets: params.targets.length,
      logs: params.logs.length,
    },
    units: params.units,
    tasks: params.tasks,
    targets: params.targets,
    logs: params.logs,
  };
}

export type AiDriveSyncState =
  | 'hidden'
  | 'preview_only'
  | 'disabled'
  | 'auto_archive_off'
  | 'needs_token'
  | 'ready';

export interface AiDriveArchiveStatus {
  state: AiDriveSyncState;
  label: string;
  detail: string;
  targetPath: string;
  canSyncNow: boolean;
  folderUrl: string;
  lastSyncAtIso: string;
  lastFileName: string;
  lastFileUrl: string;
}

export function deriveAiDriveArchiveStatus(params: {
  isAdmin: boolean;
  isCloudActive: boolean;
  googleDrive?: Partial<GoogleDriveStorageConfig> | null;
  hasDriveToken: boolean;
}): AiDriveArchiveStatus {
  const gd: GoogleDriveStorageConfig = {
    ...DEFAULT_STORAGE_CONFIG.googleDrive,
    ...(params.googleDrive ?? {}),
  };
  const rootName = gd.rootFolderName.trim() || DEFAULT_STORAGE_CONFIG.googleDrive.rootFolderName;
  const docsName = gd.docsFolderName.trim() || DEFAULT_STORAGE_CONFIG.googleDrive.docsFolderName;
  const targetPath = `${rootName} / ${docsName}`;
  const targetFolderId = gd.docsFolderId.trim() || gd.rootFolderId.trim();
  const folderUrl = targetFolderId
    ? `https://drive.google.com/drive/folders/${encodeURIComponent(targetFolderId)}`
    : '';

  if (!params.isAdmin) {
    return {
      state: 'hidden',
      label: '',
      detail: '',
      targetPath,
      canSyncNow: false,
      folderUrl,
      lastSyncAtIso: gd.lastSyncAtIso,
      lastFileName: gd.lastBackupFileName,
      lastFileUrl: gd.lastBackupFileUrl,
    };
  }

  if (!params.isCloudActive) {
    return {
      state: 'preview_only',
      label: 'Chế độ xem thử cục bộ',
      detail: `Đăng nhập tài khoản Google Quản trị để kích hoạt tự động lưu tệp văn bản gốc vào ${targetPath}.`,
      targetPath,
      canSyncNow: false,
      folderUrl,
      lastSyncAtIso: gd.lastSyncAtIso,
      lastFileName: gd.lastBackupFileName,
      lastFileUrl: gd.lastBackupFileUrl,
    };
  }

  if (!gd.enabled) {
    return {
      state: 'disabled',
      label: 'Chưa bật Google Drive',
      detail: `Lưu trữ Google Drive đang tắt. Bật để tự động lưu tệp văn bản gốc vào ${targetPath}.`,
      targetPath,
      canSyncNow: false,
      folderUrl,
      lastSyncAtIso: gd.lastSyncAtIso,
      lastFileName: gd.lastBackupFileName,
      lastFileUrl: gd.lastBackupFileUrl,
    };
  }

  if (!gd.autoArchiveAiDocs) {
    return {
      state: 'auto_archive_off',
      label: 'Chưa bật tự động lưu văn bản AI',
      detail: `Google Drive đã bật nhưng tùy chọn tự động tải tệp văn bản AI lên ${targetPath} đang tắt.`,
      targetPath,
      canSyncNow: false,
      folderUrl,
      lastSyncAtIso: gd.lastSyncAtIso,
      lastFileName: gd.lastBackupFileName,
      lastFileUrl: gd.lastBackupFileUrl,
    };
  }

  if (!params.hasDriveToken) {
    return {
      state: 'needs_token',
      label: 'Cần kết nối phiên Google Drive',
      detail: `Cấu hình đã bật; bấm "Kết nối Google Drive" để cấp quyền cho phiên hiện tại trước khi lưu tệp vào ${targetPath}.`,
      targetPath,
      canSyncNow: false,
      folderUrl,
      lastSyncAtIso: gd.lastSyncAtIso,
      lastFileName: gd.lastBackupFileName,
      lastFileUrl: gd.lastBackupFileUrl,
    };
  }

  return {
    state: 'ready',
    label: 'Sẵn sàng đồng bộ tự động',
    detail: gd.docsFolderId
      ? `Tệp văn bản gốc bóc tách bằng AI sẽ tự động lưu vào ${targetPath}.`
      : `Tệp văn bản gốc AI sẽ tự động lưu vào ${targetPath} (tự khởi tạo thư mục ở lần đồng bộ đầu tiên).`,
    targetPath,
    canSyncNow: true,
    folderUrl,
    lastSyncAtIso: gd.lastSyncAtIso,
    lastFileName: gd.lastBackupFileName,
    lastFileUrl: gd.lastBackupFileUrl,
  };
}

export function buildEnableAiDriveSyncConfig(
  current: StorageConfigRecord | EditableStorageConfig | null | undefined
): EditableStorageConfig {
  return {
    googleSheets: {
      ...DEFAULT_STORAGE_CONFIG.googleSheets,
      ...(current?.googleSheets ?? {}),
    },
    googleDrive: {
      ...DEFAULT_STORAGE_CONFIG.googleDrive,
      ...(current?.googleDrive ?? {}),
      enabled: true,
      autoArchiveAiDocs: true,
    },
    supabase: {
      ...DEFAULT_STORAGE_CONFIG.supabase,
      ...(current?.supabase ?? {}),
    },
  };
}

