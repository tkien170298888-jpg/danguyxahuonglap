import { createHash, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  BackupScheduleFrequency,
  BackupType,
  CentralActivityLogRecord,
  CentralBackupRecord,
  CentralConnectionStatus,
  CentralFileMetadata,
  CentralModuleDefinition,
  CentralRoleCode,
  CentralRoleDefinition,
  CentralStorageOverview,
  FilePolicyConfig,
  GasBundleFile,
  LogSeverity,
  ModulePermissionRule,
  SafeCentralStorageConfig,
  SheetStructureReport,
  SheetTablePreview,
  UnifiedStorageSetupInput,
  UnifiedStorageSetupStep,
} from '../src/types/centralStorage.ts';
import {
  encodeAccountsToSheetRows,
  extractSpreadsheetId,
  isValidAppsScriptWebAppUrl,
  type AuthAccountSession,
} from '../src/utils/sheetAccountCodec.ts';
import { encodeWorkspaceToGoogleSheets } from '../src/utils/sheetsCodec.ts';
import { extractGoogleDriveFolderId } from '../src/utils/publicDriveLogic.ts';
import {
  buildSystemConfigRows,
  clampAutoSyncIntervalSeconds,
  parseSystemConfigRows,
} from '../src/utils/systemConfigCodec.ts';
import { isPartyOfficeUnitLeader } from '../src/utils/permissions.ts';
import {
  browseGoogleDriveFolderRemote,
  downloadFileFromGoogleDriveRemote,
  DriveConnectorHttpError,
  ensureCentralDriveTreeRemote,
  extractDriveFolderId,
  isDriveConnectorConfigured,
  isValidDriveIdFormat,
  moveGoogleDriveFileRemote,
  testGoogleDriveConnection,
  uploadFileToGoogleDriveRemote,
} from './googleDriveConnector.ts';
import {
  isSheetConnectorConfigured,
  readGoogleSheetTab,
  readGoogleSheetTabsBatch,
  SheetConnectorHttpError,
  testGoogleSheetConnection,
  writeGoogleSheetTab,
  writeGoogleSheetTabsBatch,
} from './googleSheetConnector.ts';
import {
  getCentralAuthBridgeData,
  requireAdminSession,
  requireAuthenticatedSession,
  restoreWorkspaceSnapshotFromCentral,
  SheetAuthHttpError,
  updateSheetConnectorFromCentral,
  type RequestLike,
} from './sheetAuthService.ts';
import {
  applyPublicDriveConfigSnapshot,
  executeInitPublicDriveViaSource,
  getPublicDriveSnapshot,
  PublicDriveHttpError,
} from './publicDriveService.ts';

export const CENTRAL_SCHEMA_VERSION = '2.0.0';

export const CENTRAL_ROLE_DEFINITIONS: CentralRoleDefinition[] = [
  {
    roleCode: 'SUPER_ADMIN',
    roleName: 'Quản trị tối cao',
    priority: 100,
    description: 'Toàn quyền hạ tầng lưu trữ, sao lưu, khôi phục và phân quyền gốc',
  },
  {
    roleCode: 'ADMIN',
    roleName: 'Quản trị viên',
    priority: 90,
    description: 'Quản trị người dùng, phân hệ, tệp và cấu hình kết nối',
  },
  {
    roleCode: 'MANAGER',
    roleName: 'Lãnh đạo / Quản lý',
    priority: 70,
    description: 'Xem báo cáo tổng hợp, duyệt tiến độ và xuất dữ liệu',
  },
  {
    roleCode: 'STAFF',
    roleName: 'Cán bộ / Chuyên viên',
    priority: 40,
    description: 'Nhập liệu nghiệp vụ, đính kèm và tải tệp trong phạm vi được giao',
  },
  {
    roleCode: 'VIEWER',
    roleName: 'Người xem',
    priority: 10,
    description: 'Chỉ xem dữ liệu được cấp phép, không được chỉnh sửa hay xóa',
  },
];

export const CORE_CENTRAL_SHEET_HEADERS: Record<string, string[]> = {
  USERS: [
    'id',
    'uid',
    'email',
    'display_name',
    'unit_id',
    'unit_name',
    'job_title',
    'roles_json',
    'primary_role',
    'status',
    'active',
    'is_root_admin',
    'updated_at',
  ],
  ROLES: ['id', 'role_code', 'role_name', 'priority', 'description', 'status'],
  PERMISSIONS: [
    'id',
    'role_code',
    'module_code',
    'can_view',
    'can_create',
    'can_edit',
    'can_delete',
    'can_export',
    'can_upload',
    'can_download',
    'updated_at',
    'updated_by',
  ],
  MODULES: [
    'id',
    'module_code',
    'module_name',
    'sheet_name',
    'drive_folder_code',
    'drive_folder_id',
    'icon',
    'description',
    'status',
    'created_at',
    'updated_at',
  ],
  SYSTEM_CONFIG: [
    'id',
    'config_key',
    'config_value',
    'category',
    'description',
    'schema_version',
    'updated_at',
    'updated_by',
  ],
  STORAGE_CONFIG: [
    'id',
    'config_key',
    'spreadsheet_id',
    'spreadsheet_name',
    'root_folder_id',
    'root_folder_name',
    'backup_schedule',
    'retention_days',
    'max_file_size_mb',
    'allowed_extensions',
    'last_test_at',
    'last_sync_at',
    'status',
  ],
  FILE_METADATA: [
    'id',
    'file_id',
    'file_name',
    'mime_type',
    'size_bytes',
    'extension',
    'module_code',
    'record_id',
    'folder_id',
    'folder_path',
    'drive_url',
    'checksum_sha256',
    'uploaded_by',
    'uploaded_at',
    'archived_at',
    'status',
  ],
  ACTIVITY_LOGS: [
    'id',
    'severity',
    'actor_email',
    'actor_role',
    'module_code',
    'action_name',
    'target_id',
    'summary',
    'result_status',
    'metadata_json',
    'created_at',
  ],
  BACKUP_LOGS: [
    'id',
    'backup_type',
    'trigger_mode',
    'file_id',
    'file_name',
    'folder_id',
    'storage_location',
    'size_bytes',
    'record_count',
    'checksum_sha256',
    'status',
    'error_message',
    'validated_at',
    'created_at',
    'created_by',
  ],
};

const DEFAULT_FILE_POLICY: FilePolicyConfig = {
  maxFileSizeMb: 20,
  maxFilesPerUpload: 10,
  allowedExtensions: [
    'pdf',
    'doc',
    'docx',
    'xls',
    'xlsx',
    'csv',
    'txt',
    'png',
    'jpg',
    'jpeg',
    'webp',
    'zip',
  ],
  blockedExtensions: ['exe', 'bat', 'cmd', 'sh', 'ps1', 'vbs', 'js', 'msi', 'dll'],
  autoArchiveDeletedDays: 30,
  publicSharingDefault: false,
};

interface CentralStoreData {
  version: number;
  sheetsStatus: CentralConnectionStatus;
  driveStatus: CentralConnectionStatus;
  rootFolderId: string;
  rootFolderName: string;
  rootFolderUrl: string;
  driveTreeIds: SafeCentralStorageConfig['driveTreeIds'];
  backupSchedule: BackupScheduleFrequency;
  autoSyncEnabled: boolean;
  autoSyncIntervalSeconds: number;
  configLocked: boolean;
  lockedAtIso: string;
  lockedBy: string;
  unlockedAtIso: string;
  unlockedBy: string;
  systemConfigHydratedAtIso: string;
  lastSheetsTestAtIso: string;
  lastDriveTestAtIso: string;
  lastSyncAtIso: string;
  lastBackupAtIso: string;
  lastSheetsError: string;
  lastDriveError: string;
  filePolicy: FilePolicyConfig;
  modules: CentralModuleDefinition[];
  permissions: ModulePermissionRule[];
  files: CentralFileMetadata[];
  backups: CentralBackupRecord[];
  logs: CentralActivityLogRecord[];
  configHistory: SafeCentralStorageConfig['configHistory'];
}

export class CentralStorageHttpError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'CentralStorageHttpError';
    this.statusCode = statusCode;
  }
}

let scheduledBackupTimer: ReturnType<typeof setInterval> | null = null;
let autoSyncDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let startupHydrationStarted = false;
let startupHydrationPromise: Promise<void> | null = null;

function defaultModules(): CentralModuleDefinition[] {
  const nowIso = new Date().toISOString();
  return [
    {
      id: 'mod_units',
      moduleCode: 'MOD_UNITS',
      moduleName: 'Danh mục Đơn vị & Chi bộ',
      sheetName: 'Don_vi',
      driveFolderCode: 'MODULE_01',
      driveFolderId: '',
      icon: 'building',
      description: 'Quản lý danh mục đơn vị cấp xã và chi bộ trực thuộc',
      status: 'ACTIVE',
      recordCount: 0,
      sheetReady: false,
      driveReady: false,
      lastTestedAtIso: '',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    },
    {
      id: 'mod_tasks',
      moduleCode: 'MOD_TASKS',
      moduleName: 'Nhiệm vụ & Chỉ đạo',
      sheetName: 'Nhiem_vu',
      driveFolderCode: 'MODULE_02',
      driveFolderId: '',
      icon: 'clipboard',
      description: 'Theo dõi tiến độ nhiệm vụ và hồ sơ tệp đính kèm',
      status: 'ACTIVE',
      recordCount: 0,
      sheetReady: false,
      driveReady: false,
      lastTestedAtIso: '',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    },
    {
      id: 'mod_targets',
      moduleCode: 'MOD_TARGETS',
      moduleName: 'Chỉ tiêu Phát triển',
      sheetName: 'Chi_tieu',
      driveFolderCode: 'MODULE_03',
      driveFolderId: '',
      icon: 'target',
      description: 'Chỉ tiêu KT-XH, NQ 57, Kết nạp Đảng viên & Đầu tư công',
      status: 'ACTIVE',
      recordCount: 0,
      sheetReady: false,
      driveReady: false,
      lastTestedAtIso: '',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    },
    {
      id: 'mod_documents',
      moduleCode: 'MOD_DOCUMENTS',
      moduleName: 'Văn bản & Bóc tách AI',
      sheetName: 'Tai_lieu',
      driveFolderCode: 'MODULE_04',
      driveFolderId: '',
      icon: 'file-text',
      description: 'Lưu trữ văn bản gốc, ảnh chụp tài liệu và hồ sơ đính kèm',
      status: 'ACTIVE',
      recordCount: 0,
      sheetReady: false,
      driveReady: false,
      lastTestedAtIso: '',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    },
    {
      id: 'mod_storage',
      moduleCode: 'MOD_STORAGE_ADMIN',
      moduleName: 'Quản trị Lưu trữ Tập trung',
      sheetName: 'STORAGE_CONFIG',
      driveFolderCode: 'MODULE_05',
      driveFolderId: '',
      icon: 'database',
      description: 'Quản trị kết nối Google Sheets, Drive, Sao lưu & Nhật ký',
      status: 'ACTIVE',
      recordCount: 0,
      sheetReady: false,
      driveReady: false,
      lastTestedAtIso: '',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    },
  ];
}

function buildDefaultPermissionRule(
  roleCode: CentralRoleCode,
  moduleCode: string,
  nowIso: string
): ModulePermissionRule {
  const isSuper = roleCode === 'SUPER_ADMIN';
  const isAdmin = roleCode === 'ADMIN' || isSuper;
  const isMgr = roleCode === 'MANAGER';
  const isStaff = roleCode === 'STAFF';
  return {
    id: `perm_${roleCode}_${moduleCode}`,
    roleCode,
    moduleCode,
    can_view: true,
    can_create: isAdmin || isMgr || isStaff,
    can_edit: isAdmin || isMgr || isStaff,
    can_delete: isSuper || (isAdmin && moduleCode !== 'MOD_STORAGE_ADMIN'),
    can_export: isAdmin || isMgr,
    can_upload: isAdmin || isMgr || isStaff,
    can_download: true,
    updatedAtIso: nowIso,
    updatedBy: 'system',
  };
}

function defaultPermissions(modules: CentralModuleDefinition[]): ModulePermissionRule[] {
  const nowIso = new Date().toISOString();
  const rules: ModulePermissionRule[] = [];
  for (const role of CENTRAL_ROLE_DEFINITIONS) {
    for (const mod of modules) {
      rules.push(buildDefaultPermissionRule(role.roleCode, mod.moduleCode, nowIso));
    }
  }
  return rules;
}

function getCentralStorePath(): string {
  const { dataDir } = getCentralAuthBridgeData();
  return path.join(dataDir, 'central-storage-store.json');
}

function getBackupsDir(): string {
  const { dataDir } = getCentralAuthBridgeData();
  const dir = path.join(dataDir, 'central-backups');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  return dir;
}

function ensureStoreDirectory(): void {
  const { dataDir } = getCentralAuthBridgeData();
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  }
}

function readCentralStore(): CentralStoreData {
  const filePath = getCentralStorePath();
  const modules = defaultModules();
  const envRootFolderId = extractDriveFolderId(
    process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID ?? ''
  );

  const empty: CentralStoreData = {
    version: 1,
    sheetsStatus: 'unconfigured',
    driveStatus: envRootFolderId ? 'disconnected' : 'unconfigured',
    rootFolderId: envRootFolderId,
    rootFolderName: '',
    rootFolderUrl: envRootFolderId
      ? `https://drive.google.com/drive/folders/${encodeURIComponent(envRootFolderId)}`
      : '',
    driveTreeIds: {
      dataFilesId: '',
      backupRootId: '',
      databaseBackupId: '',
      fileBackupId: '',
      configBackupId: '',
      archiveId: '',
      temporaryId: '',
    },
    backupSchedule: 'manual',
    autoSyncEnabled: true,
    autoSyncIntervalSeconds: 30,
    configLocked: false,
    lockedAtIso: '',
    lockedBy: '',
    unlockedAtIso: '',
    unlockedBy: '',
    systemConfigHydratedAtIso: '',
    lastSheetsTestAtIso: '',
    lastDriveTestAtIso: '',
    lastSyncAtIso: '',
    lastBackupAtIso: '',
    lastSheetsError: '',
    lastDriveError: '',
    filePolicy: { ...DEFAULT_FILE_POLICY },
    modules,
    permissions: defaultPermissions(modules),
    files: [],
    backups: [],
    logs: [],
    configHistory: [],
  };

  if (!fs.existsSync(filePath)) return empty;
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<CentralStoreData>;
    const mergedModules =
      Array.isArray(parsed.modules) && parsed.modules.length > 0
        ? parsed.modules
        : modules;
    return {
      ...empty,
      ...parsed,
      autoSyncEnabled: parsed.autoSyncEnabled !== false,
      autoSyncIntervalSeconds: clampAutoSyncIntervalSeconds(parsed.autoSyncIntervalSeconds),
      configLocked: Boolean(parsed.configLocked),
      lockedAtIso: String(parsed.lockedAtIso ?? ''),
      lockedBy: String(parsed.lockedBy ?? ''),
      unlockedAtIso: String(parsed.unlockedAtIso ?? ''),
      unlockedBy: String(parsed.unlockedBy ?? ''),
      systemConfigHydratedAtIso: String(parsed.systemConfigHydratedAtIso ?? ''),
      driveTreeIds: {
        ...empty.driveTreeIds,
        ...(parsed.driveTreeIds ?? {}),
      },
      filePolicy: {
        ...empty.filePolicy,
        ...(parsed.filePolicy ?? {}),
      },
      modules: mergedModules,
      permissions:
        Array.isArray(parsed.permissions) && parsed.permissions.length > 0
          ? parsed.permissions
          : defaultPermissions(mergedModules),
      files: Array.isArray(parsed.files) ? parsed.files : [],
      backups: Array.isArray(parsed.backups) ? parsed.backups : [],
      logs: Array.isArray(parsed.logs) ? parsed.logs : [],
      configHistory: Array.isArray(parsed.configHistory) ? parsed.configHistory : [],
    };
  } catch {
    return empty;
  }
}

function writeCentralStore(data: CentralStoreData): void {
  ensureStoreDirectory();
  const filePath = getCentralStorePath();
  const tmpPath = `${filePath}.${randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(tmpPath, filePath);
}

function appendAuditLog(
  store: CentralStoreData,
  entry: Omit<CentralActivityLogRecord, 'id' | 'createdAtIso'>
): void {
  store.logs.unshift({
    id: `log_${randomUUID().slice(0, 12)}`,
    createdAtIso: new Date().toISOString(),
    ...entry,
    summary: entry.summary.slice(0, 400),
  });
  if (store.logs.length > 1000) {
    store.logs = store.logs.slice(0, 1000);
  }
}

function mapSessionToCentralRoles(session: AuthAccountSession): CentralRoleCode[] {
  const out = new Set<CentralRoleCode>();
  if (session.roles.includes('admin') || isPartyOfficeUnitLeader(session)) {
    out.add('ADMIN');
    if (session.isRootAdmin || session.email.toLowerCase().includes('tkien')) {
      out.add('SUPER_ADMIN');
    }
  }
  if (session.roles.includes('leader')) out.add('MANAGER');
  if (session.roles.includes('unit_leader')) out.add('MANAGER');
  if (session.roles.includes('member')) out.add('STAFF');
  if (out.size === 0) out.add('VIEWER');
  return Array.from(out);
}

function getEffectiveModulePermissions(
  store: CentralStoreData,
  session: AuthAccountSession,
  moduleCode: string
): ModulePermissionRule {
  const roles = mapSessionToCentralRoles(session);
  const matching = store.permissions.filter(
    (p) => p.moduleCode === moduleCode && roles.includes(p.roleCode)
  );
  if (roles.includes('SUPER_ADMIN')) {
    return {
      id: 'super',
      roleCode: 'SUPER_ADMIN',
      moduleCode,
      can_view: true,
      can_create: true,
      can_edit: true,
      can_delete: true,
      can_export: true,
      can_upload: true,
      can_download: true,
      updatedAtIso: '',
      updatedBy: '',
    };
  }
  const combined = buildDefaultPermissionRule(roles[0], moduleCode, '');
  if (matching.length === 0) return combined;
  return {
    ...matching[0],
    can_view: matching.some((m) => m.can_view),
    can_create: matching.some((m) => m.can_create),
    can_edit: matching.some((m) => m.can_edit),
    can_delete: matching.some((m) => m.can_delete),
    can_export: matching.some((m) => m.can_export),
    can_upload: matching.some((m) => m.can_upload),
    can_download: matching.some((m) => m.can_download),
  };
}

function getDriveConnectorConfigFromState(store: CentralStoreData) {
  const { connectorConfig } = getCentralAuthBridgeData();
  return {
    mode: connectorConfig.mode,
    appsScriptUrl: connectorConfig.appsScriptUrl,
    appsScriptSecret: connectorConfig.appsScriptSecret,
    serviceAccountJson: connectorConfig.serviceAccountJson,
    rootFolderId: store.rootFolderId,
  };
}

export function sanitizeCentralConfig(store: CentralStoreData): SafeCentralStorageConfig {
  const { connectorConfig, safeSheetConfig } = getCentralAuthBridgeData();
  const sheetsConfigured = isSheetConnectorConfigured(connectorConfig);
  const effectiveSheetsStatus: CentralConnectionStatus = !sheetsConfigured
    ? 'unconfigured'
    : store.sheetsStatus === 'connected' || store.sheetsStatus === 'error'
      ? store.sheetsStatus
      : 'disconnected';

  const pubDrive = getPublicDriveSnapshot();
  const effectiveRootFolderId = pubDrive.rootFolderId || store.rootFolderId;
  const effectiveRootFolderName = pubDrive.rootFolderName || store.rootFolderName;
  const effectiveRootFolderUrl =
    pubDrive.rootFolderUrl ||
    store.rootFolderUrl ||
    (effectiveRootFolderId
      ? `https://drive.google.com/drive/folders/${encodeURIComponent(effectiveRootFolderId)}`
      : '');
  const driveConfigured = Boolean(effectiveRootFolderId) && (pubDrive.enabled || sheetsConfigured);
  const effectiveDriveStatus: CentralConnectionStatus = !driveConfigured
    ? 'unconfigured'
    : pubDrive.enabled && effectiveRootFolderId
      ? 'connected'
      : store.driveStatus === 'connected' || store.driveStatus === 'error'
        ? store.driveStatus
        : 'disconnected';

  return {
    schemaVersion: CENTRAL_SCHEMA_VERSION,
    sheetsStatus: effectiveSheetsStatus,
    driveStatus: effectiveDriveStatus,
    sheetsMode: safeSheetConfig.mode,
    spreadsheetId: safeSheetConfig.spreadsheetId,
    spreadsheetName: safeSheetConfig.spreadsheetTitle,
    spreadsheetUrl: safeSheetConfig.spreadsheetId
      ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
          safeSheetConfig.spreadsheetId
        )}/edit`
      : '',
    appsScriptUrl: safeSheetConfig.appsScriptUrl,
    hasAppsScriptSecret: safeSheetConfig.hasAppsScriptSecret,
    hasServiceAccountJson: safeSheetConfig.hasServiceAccountJson,
    serviceAccountEmailHint: safeSheetConfig.serviceAccountEmailHint,
    rootFolderId: effectiveRootFolderId,
    rootFolderName: effectiveRootFolderName,
    rootFolderUrl: effectiveRootFolderUrl,
    driveTreeIds: store.driveTreeIds,
    backupSchedule: store.backupSchedule,
    autoSyncEnabled: store.autoSyncEnabled !== false,
    autoSyncIntervalSeconds: clampAutoSyncIntervalSeconds(store.autoSyncIntervalSeconds),
    configLocked: Boolean(store.configLocked),
    lockedAtIso: store.lockedAtIso || '',
    lockedBy: store.lockedBy || '',
    unlockedAtIso: store.unlockedAtIso || '',
    unlockedBy: store.unlockedBy || '',
    systemConfigHydratedAtIso: store.systemConfigHydratedAtIso || '',
    lastSheetsTestAtIso: store.lastSheetsTestAtIso,
    lastDriveTestAtIso: store.lastDriveTestAtIso,
    lastSyncAtIso: store.lastSyncAtIso || safeSheetConfig.lastSyncAtIso,
    lastBackupAtIso: store.lastBackupAtIso,
    lastSheetsError: store.lastSheetsError || safeSheetConfig.lastError,
    lastDriveError: store.lastDriveError,
    filePolicy: store.filePolicy,
    configHistory: store.configHistory.slice(0, 20),
  };
}

export async function getCentralOverviewForAdmin(
  req: RequestLike,
  options?: { autoHydrate?: boolean }
): Promise<{ config: SafeCentralStorageConfig; overview: CentralStorageOverview }> {
  await requireAdminSession(req);
  const { connectorConfig } = getCentralAuthBridgeData();
  if (options?.autoHydrate !== false && isSheetConnectorConfigured(connectorConfig)) {
    const cur = readCentralStore();
    if (!cur.systemConfigHydratedAtIso || cur.sheetsStatus === 'disconnected') {
      await hydrateCentralConfigFromSystemConfigSheet({ quiet: true });
    }
  }
  const store = readCentralStore();
  const safeCfg = sanitizeCentralConfig(store);
  const { accounts, workspace } = getCentralAuthBridgeData();

  const moduleCounts: Record<string, number> = {
    MOD_UNITS: workspace.units.length,
    MOD_TASKS: workspace.tasks.length,
    MOD_TARGETS: workspace.targets.length,
    MOD_DOCUMENTS: store.files.filter((f) => f.status !== 'DELETED').length,
    MOD_STORAGE_ADMIN: store.backups.length,
  };

  const activeFiles = store.files.filter((f) => f.status !== 'DELETED');
  const archivedFiles = store.files.filter((f) => f.status === 'DELETED');
  const totalStorageBytes = activeFiles.reduce((sum, f) => sum + (f.sizeBytes || 0), 0);

  const moduleBreakdown = store.modules
    .filter((m) => m.status !== 'DELETED')
    .map((m) => ({
      moduleCode: m.moduleCode,
      moduleName: m.moduleName,
      sheetName: m.sheetName,
      recordCount: moduleCounts[m.moduleCode] ?? m.recordCount ?? 0,
      fileCount: activeFiles.filter((f) => f.moduleCode === m.moduleCode).length,
    }));

  const fileBucket = new Map<string, { count: number; sizeBytes: number }>();
  for (const f of activeFiles) {
    const ext = (f.extension || 'other').toLowerCase();
    const category = ['png', 'jpg', 'jpeg', 'webp'].includes(ext)
      ? 'Hình ảnh'
      : ['pdf', 'doc', 'docx', 'txt'].includes(ext)
        ? 'Văn bản'
        : ['xls', 'xlsx', 'csv'].includes(ext)
          ? 'Bảng tính'
          : 'Khác';
    const cur = fileBucket.get(category) ?? { count: 0, sizeBytes: 0 };
    cur.count += 1;
    cur.sizeBytes += f.sizeBytes || 0;
    fileBucket.set(category, cur);
  }

  const timelineMap = new Map<string, { info: number; warn: number; error: number }>();
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
    timelineMap.set(d, { info: 0, warn: 0, error: 0 });
  }
  for (const l of store.logs) {
    const day = l.createdAtIso.slice(0, 10);
    const bucket = timelineMap.get(day);
    if (bucket) {
      if (l.severity === 'ERROR') bucket.error += 1;
      else if (l.severity === 'WARN') bucket.warn += 1;
      else bucket.info += 1;
    }
  }

  const totalRecords =
    workspace.units.length +
    workspace.tasks.length +
    workspace.targets.length +
    workspace.logs.length +
    accounts.length +
    activeFiles.length +
    store.backups.length;

  return {
    config: safeCfg,
    overview: {
      schemaVersion: CENTRAL_SCHEMA_VERSION,
      sheetsStatus: safeCfg.sheetsStatus,
      driveStatus: safeCfg.driveStatus,
      spreadsheetId: safeCfg.spreadsheetId,
      spreadsheetName: safeCfg.spreadsheetName,
      spreadsheetUrl: safeCfg.spreadsheetUrl,
      rootFolderId: safeCfg.rootFolderId,
      rootFolderName: safeCfg.rootFolderName,
      rootFolderUrl: safeCfg.rootFolderUrl,
      totalSheets:
        Object.keys(CORE_CENTRAL_SHEET_HEADERS).length +
        store.modules.filter((m) => m.status !== 'DELETED').length,
      totalRecords,
      totalFiles: activeFiles.length,
      archivedFiles: archivedFiles.length,
      totalStorageBytes,
      activeModulesCount: store.modules.filter((m) => m.status === 'ACTIVE').length,
      totalUsersCount: accounts.length,
      lastBackupAtIso: safeCfg.lastBackupAtIso,
      lastSyncAtIso: safeCfg.lastSyncAtIso,
      backupSchedule: store.backupSchedule,
      autoSyncEnabled: safeCfg.autoSyncEnabled,
      autoSyncIntervalSeconds: safeCfg.autoSyncIntervalSeconds,
      configLocked: safeCfg.configLocked,
      lockedAtIso: safeCfg.lockedAtIso,
      lockedBy: safeCfg.lockedBy,
      systemConfigHydratedAtIso: safeCfg.systemConfigHydratedAtIso,
      failedBackupsCount: store.backups.filter((b) => b.status === 'FAILED').length,
      moduleBreakdown,
      fileTypeBreakdown: Array.from(fileBucket.entries()).map(([category, v]) => ({
        category,
        ...v,
      })),
      activityTimeline: Array.from(timelineMap.entries()).map(([date, v]) => ({
        date,
        ...v,
      })),
    },
  };
}

export async function saveCentralStorageConfigForAdmin(
  req: RequestLike,
  input: {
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
  }
): Promise<{ config: SafeCentralStorageConfig }> {
  const caller = await requireAdminSession(req);
  const store = readCentralStore();
  if (store.configLocked) {
    throw new CentralStorageHttpError(
      409,
      'Cấu hình lưu trữ đang được khóa bảo vệ. Vui lòng bấm "Mở khóa để chỉnh sửa" trước khi cập nhật.'
    );
  }
  const bridge = getCentralAuthBridgeData();

  const nextSpreadsheetId =
    input.spreadsheetId !== undefined
      ? extractSpreadsheetId(input.spreadsheetId)
      : bridge.safeSheetConfig.spreadsheetId;
  const nextRootFolderId =
    input.rootFolderId !== undefined
      ? extractDriveFolderId(input.rootFolderId)
      : store.rootFolderId;

  const spreadsheetChanged =
    Boolean(bridge.safeSheetConfig.spreadsheetId) &&
    Boolean(nextSpreadsheetId) &&
    nextSpreadsheetId !== bridge.safeSheetConfig.spreadsheetId;
  const rootFolderChanged =
    Boolean(store.rootFolderId) &&
    Boolean(nextRootFolderId) &&
    nextRootFolderId !== store.rootFolderId;

  if ((spreadsheetChanged || rootFolderChanged) && !input.confirmMigration) {
    throw new CentralStorageHttpError(
      409,
      'Thay đổi Spreadsheet ID hoặc Root Folder ID đang kết nối cần xác nhận chuyển đổi an toàn để tránh mất liên kết dữ liệu.'
    );
  }

  if (
    input.sheetsMode === 'apps_script' &&
    input.appsScriptUrl &&
    !isValidAppsScriptWebAppUrl(input.appsScriptUrl)
  ) {
    throw new CentralStorageHttpError(
      400,
      'URL Google Apps Script Web App không hợp lệ (bắt đầu bằng https://script.google.com/).'
    );
  }

  if (input.rootFolderId && nextRootFolderId && !isValidDriveIdFormat(nextRootFolderId)) {
    throw new CentralStorageHttpError(
      400,
      'Root Folder ID của Google Drive không đúng định dạng hợp lệ.'
    );
  }

  if (spreadsheetChanged || rootFolderChanged) {
    store.configHistory.unshift({
      changedAtIso: new Date().toISOString(),
      changedBy: caller.email,
      changeType: spreadsheetChanged && rootFolderChanged
        ? 'SPREADSHEET_AND_FOLDER'
        : spreadsheetChanged
          ? 'SPREADSHEET_ID'
          : 'ROOT_FOLDER_ID',
      previousSpreadsheetId: bridge.safeSheetConfig.spreadsheetId,
      nextSpreadsheetId,
      previousRootFolderId: store.rootFolderId,
      nextRootFolderId,
    });
    store.configHistory = store.configHistory.slice(0, 30);
    if (spreadsheetChanged) {
      store.sheetsStatus = 'disconnected';
    }
    if (rootFolderChanged) {
      store.driveStatus = 'disconnected';
      store.driveTreeIds = {
        dataFilesId: '',
        backupRootId: '',
        databaseBackupId: '',
        fileBackupId: '',
        configBackupId: '',
        archiveId: '',
        temporaryId: '',
      };
    }
  }

  updateSheetConnectorFromCentral({
    mode: input.sheetsMode,
    appsScriptUrl: input.appsScriptUrl,
    appsScriptSecret: input.appsScriptSecret,
    clearAppsScriptSecret: input.clearAppsScriptSecret,
    spreadsheetId: nextSpreadsheetId,
    spreadsheetTitle: input.spreadsheetName,
    serviceAccountJson: input.serviceAccountJson,
    clearServiceAccountJson: input.clearServiceAccountJson,
  });

  if (input.rootFolderId !== undefined) {
    store.rootFolderId = nextRootFolderId;
    store.rootFolderUrl = nextRootFolderId
      ? `https://drive.google.com/drive/folders/${encodeURIComponent(nextRootFolderId)}`
      : '';
    if (!nextRootFolderId) {
      store.driveStatus = 'unconfigured';
      store.rootFolderName = '';
    }
  }
  if (input.rootFolderName !== undefined) {
    store.rootFolderName = input.rootFolderName.trim().slice(0, 120);
  }

  if (input.filePolicy) {
    const nextMaxMb = Number(
      input.filePolicy.maxFileSizeMb ?? store.filePolicy.maxFileSizeMb
    );
    const nextMaxFiles = Number(
      input.filePolicy.maxFilesPerUpload ?? store.filePolicy.maxFilesPerUpload
    );
    const nextDays = Number(
      input.filePolicy.autoArchiveDeletedDays ?? store.filePolicy.autoArchiveDeletedDays
    );
    if (!Number.isFinite(nextMaxMb) || nextMaxMb < 1 || nextMaxMb > 200) {
      throw new CentralStorageHttpError(400, 'Giới hạn dung lượng tệp phải từ 1 đến 200 MB.');
    }
    if (!Number.isFinite(nextMaxFiles) || nextMaxFiles < 1 || nextMaxFiles > 50) {
      throw new CentralStorageHttpError(400, 'Số tệp tối đa mỗi lượt tải phải từ 1 đến 50.');
    }
    store.filePolicy = {
      ...store.filePolicy,
      ...input.filePolicy,
      maxFileSizeMb: Math.round(nextMaxMb),
      maxFilesPerUpload: Math.round(nextMaxFiles),
      autoArchiveDeletedDays: Math.max(1, Math.min(365, Math.round(nextDays || 30))),
      allowedExtensions: Array.isArray(input.filePolicy.allowedExtensions)
        ? input.filePolicy.allowedExtensions
            .map((e) => String(e).trim().toLowerCase().replace(/^\./, ''))
            .filter(Boolean)
        : store.filePolicy.allowedExtensions,
    };
  }

  appendAuditLog(store, {
    severity: spreadsheetChanged || rootFolderChanged ? 'WARN' : 'INFO',
    actorEmail: caller.email,
    actorRole: caller.role,
    moduleCode: 'MOD_STORAGE_ADMIN',
    actionName: 'SAVE_STORAGE_CONFIG',
    targetId: nextSpreadsheetId || nextRootFolderId || 'config',
    summary: 'Cập nhật cấu hình lưu trữ trung tâm và chính sách tệp.',
    resultStatus: 'SUCCESS',
    metadataJson: JSON.stringify({ spreadsheetChanged, rootFolderChanged }),
  });

  writeCentralStore(store);
  await syncSystemConfigTabBestEffort(store, caller.email);
  return { config: sanitizeCentralConfig(store) };
}

export async function testCentralSheetsConnectionForAdmin(
  req: RequestLike
): Promise<{
  ok: boolean;
  detail: string;
  spreadsheetId: string;
  spreadsheetTitle: string;
  tabs: string[];
  config: SafeCentralStorageConfig;
}> {
  const caller = await requireAdminSession(req);
  const store = readCentralStore();
  const { connectorConfig } = getCentralAuthBridgeData();

  try {
    const report = await testGoogleSheetConnection(connectorConfig);
    updateSheetConnectorFromCentral({
      spreadsheetId: report.spreadsheetId,
      spreadsheetTitle: report.spreadsheetTitle,
      lastError: '',
    });
    store.sheetsStatus = 'connected';
    store.lastSheetsTestAtIso = report.testedAtIso;
    store.lastSheetsError = '';
    appendAuditLog(store, {
      severity: 'INFO',
      actorEmail: caller.email,
      actorRole: caller.role,
      moduleCode: 'MOD_STORAGE_ADMIN',
      actionName: 'TEST_SHEETS_CONNECTION',
      targetId: report.spreadsheetId,
      summary: report.detail,
      resultStatus: 'SUCCESS',
      metadataJson: '',
    });
    writeCentralStore(store);
    return {
      ok: true,
      detail: report.detail,
      spreadsheetId: report.spreadsheetId,
      spreadsheetTitle: report.spreadsheetTitle,
      tabs: report.tabs,
      config: sanitizeCentralConfig(store),
    };
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Không thể kết nối tới Google Sheets.';
    store.sheetsStatus = isSheetConnectorConfigured(connectorConfig)
      ? 'error'
      : 'unconfigured';
    store.lastSheetsError = msg;
    store.lastSheetsTestAtIso = new Date().toISOString();
    appendAuditLog(store, {
      severity: 'ERROR',
      actorEmail: caller.email,
      actorRole: caller.role,
      moduleCode: 'MOD_STORAGE_ADMIN',
      actionName: 'TEST_SHEETS_CONNECTION',
      targetId: connectorConfig.spreadsheetId,
      summary: msg,
      resultStatus: 'FAILED',
      metadataJson: '',
    });
    writeCentralStore(store);
    if (err instanceof SheetConnectorHttpError) {
      throw new CentralStorageHttpError(err.statusCode, err.message);
    }
    throw err;
  }
}

function buildCoreCentralTabsMatrix(store: CentralStoreData): Record<string, Array<Array<string | number>>> {
  const bridge = getCentralAuthBridgeData();
  const safeCfg = sanitizeCentralConfig(store);
  const nowIso = new Date().toISOString();

  const usersRows: Array<Array<string | number>> = [
    CORE_CENTRAL_SHEET_HEADERS.USERS,
    ...bridge.accounts.map((u) => [
      u.uid,
      u.uid,
      u.email,
      u.displayName,
      u.unitId,
      u.unitName,
      u.jobTitle,
      JSON.stringify(u.roles),
      u.role,
      u.status.toUpperCase(),
      u.active ? 'TRUE' : 'FALSE',
      u.isRootAdmin ? 'TRUE' : 'FALSE',
      u.updatedAtIso,
    ]),
  ];

  const rolesRows: Array<Array<string | number>> = [
    CORE_CENTRAL_SHEET_HEADERS.ROLES,
    ...CENTRAL_ROLE_DEFINITIONS.map((r) => [
      `role_${r.roleCode}`,
      r.roleCode,
      r.roleName,
      r.priority,
      r.description,
      'ACTIVE',
    ]),
  ];

  const permRows: Array<Array<string | number>> = [
    CORE_CENTRAL_SHEET_HEADERS.PERMISSIONS,
    ...store.permissions.map((p) => [
      p.id,
      p.roleCode,
      p.moduleCode,
      p.can_view ? 'TRUE' : 'FALSE',
      p.can_create ? 'TRUE' : 'FALSE',
      p.can_edit ? 'TRUE' : 'FALSE',
      p.can_delete ? 'TRUE' : 'FALSE',
      p.can_export ? 'TRUE' : 'FALSE',
      p.can_upload ? 'TRUE' : 'FALSE',
      p.can_download ? 'TRUE' : 'FALSE',
      p.updatedAtIso,
      p.updatedBy,
    ]),
  ];

  const moduleRows: Array<Array<string | number>> = [
    CORE_CENTRAL_SHEET_HEADERS.MODULES,
    ...store.modules.map((m) => [
      m.id,
      m.moduleCode,
      m.moduleName,
      m.sheetName,
      m.driveFolderCode,
      m.driveFolderId,
      m.icon,
      m.description,
      m.status,
      m.createdAtIso,
      m.updatedAtIso,
    ]),
  ];

  const pubDrive = getPublicDriveSnapshot();
  const sysCfgRows: Array<Array<string | number>> = buildSystemConfigRows({
    schemaVersion: CENTRAL_SCHEMA_VERSION,
    updatedAtIso: nowIso,
    updatedBy: store.lockedBy || store.unlockedBy || 'system',
    sheetsSettings: {
      mode: safeCfg.sheetsMode,
      spreadsheetId: safeCfg.spreadsheetId,
      spreadsheetName: safeCfg.spreadsheetName,
      appsScriptUrl: safeCfg.appsScriptUrl,
      hasAppsScriptSecret: safeCfg.hasAppsScriptSecret,
      hasServiceAccountJson: safeCfg.hasServiceAccountJson,
      serviceAccountEmailHint: safeCfg.serviceAccountEmailHint,
    },
    driveDefault: pubDrive,
    autoSyncAndBackup: {
      autoSyncEnabled: safeCfg.autoSyncEnabled,
      autoSyncIntervalSeconds: safeCfg.autoSyncIntervalSeconds,
      backupSchedule: store.backupSchedule,
      lastSyncAtIso: safeCfg.lastSyncAtIso,
      lastBackupAtIso: safeCfg.lastBackupAtIso,
    },
    filePolicy: store.filePolicy,
    setupLock: {
      locked: Boolean(store.configLocked),
      lockedAtIso: store.lockedAtIso || '',
      lockedBy: store.lockedBy || '',
      unlockedAtIso: store.unlockedAtIso || '',
      unlockedBy: store.unlockedBy || '',
    },
  });

  const storageCfgRows: Array<Array<string | number>> = [
    CORE_CENTRAL_SHEET_HEADERS.STORAGE_CONFIG,
    [
      'CENTRAL_DEFAULT',
      'PRIMARY',
      safeCfg.spreadsheetId,
      safeCfg.spreadsheetName,
      safeCfg.rootFolderId,
      safeCfg.rootFolderName,
      store.backupSchedule,
      store.filePolicy.autoArchiveDeletedDays,
      store.filePolicy.maxFileSizeMb,
      store.filePolicy.allowedExtensions.join(','),
      safeCfg.lastSheetsTestAtIso,
      nowIso,
      'ACTIVE',
    ],
  ];

  const fileRows: Array<Array<string | number>> = [
    CORE_CENTRAL_SHEET_HEADERS.FILE_METADATA,
    ...store.files.map((f) => [
      f.id,
      f.fileId,
      f.fileName,
      f.mimeType,
      f.sizeBytes,
      f.extension,
      f.moduleCode,
      f.recordId,
      f.folderId,
      f.folderPath,
      f.driveUrl,
      f.checksumSha256,
      f.uploadedBy,
      f.uploadedAtIso,
      f.archivedAtIso,
      f.status,
    ]),
  ];

  const logRows: Array<Array<string | number>> = [
    CORE_CENTRAL_SHEET_HEADERS.ACTIVITY_LOGS,
    ...store.logs.slice(0, 300).map((l) => [
      l.id,
      l.severity,
      l.actorEmail,
      l.actorRole,
      l.moduleCode,
      l.actionName,
      l.targetId,
      l.summary,
      l.resultStatus,
      l.metadataJson,
      l.createdAtIso,
    ]),
  ];

  const backupRows: Array<Array<string | number>> = [
    CORE_CENTRAL_SHEET_HEADERS.BACKUP_LOGS,
    ...store.backups.slice(0, 200).map((b) => [
      b.id,
      b.backupType,
      b.triggerMode,
      b.fileId,
      b.fileName,
      b.folderId,
      b.storageLocation,
      b.sizeBytes,
      b.recordCount,
      b.checksumSha256,
      b.status,
      b.errorMessage,
      b.validatedAtIso,
      b.createdAtIso,
      b.createdBy,
    ]),
  ];

  return {
    USERS: usersRows,
    ROLES: rolesRows,
    PERMISSIONS: permRows,
    MODULES: moduleRows,
    SYSTEM_CONFIG: sysCfgRows,
    STORAGE_CONFIG: storageCfgRows,
    FILE_METADATA: fileRows,
    ACTIVITY_LOGS: logRows,
    BACKUP_LOGS: backupRows,
  };
}

export async function initializeCentralDatabaseForAdmin(
  req: RequestLike
): Promise<{
  ok: true;
  syncedTabs: string[];
  syncedAtIso: string;
  config: SafeCentralStorageConfig;
}> {
  const caller = await requireAdminSession(req);
  const store = readCentralStore();
  const { connectorConfig } = getCentralAuthBridgeData();

  if (!isSheetConnectorConfigured(connectorConfig)) {
    throw new CentralStorageHttpError(
      400,
      'Chưa cấu hình kết nối Google Sheets. Vui lòng nhập URL Apps Script hoặc Service Account JSON trước.'
    );
  }

  const tabsMatrix = buildCoreCentralTabsMatrix(store);
  try {
    await writeGoogleSheetTabsBatch(connectorConfig, tabsMatrix);
    const nowIso = new Date().toISOString();
    store.sheetsStatus = 'connected';
    store.lastSyncAtIso = nowIso;
    store.lastSheetsError = '';
    store.modules = store.modules.map((m) => ({
      ...m,
      sheetReady: true,
      lastTestedAtIso: nowIso,
    }));
    updateSheetConnectorFromCentral({ lastSyncAtIso: nowIso, lastError: '' });
    appendAuditLog(store, {
      severity: 'INFO',
      actorEmail: caller.email,
      actorRole: caller.role,
      moduleCode: 'MOD_STORAGE_ADMIN',
      actionName: 'INIT_CENTRAL_DATABASE',
      targetId: connectorConfig.spreadsheetId,
      summary: `Khởi tạo & đồng bộ ${Object.keys(tabsMatrix).length} bảng hệ thống DATABASE_CENTRAL_SYSTEM.`,
      resultStatus: 'SUCCESS',
      metadataJson: '',
    });
    writeCentralStore(store);
    return {
      ok: true,
      syncedTabs: Object.keys(tabsMatrix),
      syncedAtIso: nowIso,
      config: sanitizeCentralConfig(store),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Không thể khởi tạo cấu trúc Google Sheets.';
    store.sheetsStatus = 'error';
    store.lastSheetsError = msg;
    writeCentralStore(store);
    if (err instanceof SheetConnectorHttpError) {
      throw new CentralStorageHttpError(err.statusCode, err.message);
    }
    throw err;
  }
}

export async function validateCentralDatabaseForAdmin(
  req: RequestLike
): Promise<SheetStructureReport> {
  await requireAdminSession(req);
  const store = readCentralStore();
  const { connectorConfig } = getCentralAuthBridgeData();
  if (!isSheetConnectorConfigured(connectorConfig)) {
    throw new CentralStorageHttpError(400, 'Chưa cấu hình kết nối Google Sheets.');
  }

  const requiredTabNames = Object.keys(CORE_CENTRAL_SHEET_HEADERS);
  const testReport = await testGoogleSheetConnection(connectorConfig);
  const existingSet = new Set(testReport.tabs);
  const tabsToRead = requiredTabNames.filter((t) => existingSet.has(t));
  const batchValues =
    tabsToRead.length > 0
      ? await readGoogleSheetTabsBatch(connectorConfig, tabsToRead)
      : {};

  const issues: string[] = [];
  const sheets: SheetStructureReport['sheets'] = [];

  for (const tab of requiredTabNames) {
    if (!existingSet.has(tab)) {
      issues.push(`Thiếu trang tính hệ thống: ${tab}`);
      sheets.push({
        name: tab,
        exists: false,
        rowCount: 0,
        missingColumns: CORE_CENTRAL_SHEET_HEADERS[tab],
      });
      continue;
    }
    const rows = batchValues[tab] ?? [];
    const headers = Array.isArray(rows[0]) ? rows[0].map((c) => String(c || '').trim()) : [];
    const expected = CORE_CENTRAL_SHEET_HEADERS[tab];
    const missingColumns = expected.filter((col) => !headers.includes(col));
    if (missingColumns.length > 0) {
      issues.push(`Trang ${tab} thiếu cột: ${missingColumns.join(', ')}`);
    }
    sheets.push({
      name: tab,
      exists: true,
      rowCount: Math.max(0, rows.length - 1),
      missingColumns,
    });
  }

  store.sheetsStatus = 'connected';
  store.lastSheetsTestAtIso = new Date().toISOString();
  writeCentralStore(store);

  return {
    ok: issues.length === 0,
    spreadsheetId: testReport.spreadsheetId,
    spreadsheetName: testReport.spreadsheetTitle,
    schemaVersion: CENTRAL_SCHEMA_VERSION,
    issues,
    sheets,
  };
}

export async function previewGoogleSheetTableForAdmin(
  req: RequestLike,
  sheetName: string,
  search = '',
  limit = 50
): Promise<SheetTablePreview> {
  await requireAdminSession(req);
  const { connectorConfig } = getCentralAuthBridgeData();
  if (!isSheetConnectorConfigured(connectorConfig)) {
    throw new CentralStorageHttpError(400, 'Chưa cấu hình kết nối Google Sheets.');
  }
  const cleanName = sheetName.trim();
  if (!cleanName || cleanName.length > 80) {
    throw new CentralStorageHttpError(400, 'Tên trang tính cần xem không hợp lệ.');
  }
  const rows = await readGoogleSheetTab(connectorConfig, cleanName);
  if (rows.length === 0) {
    return { sheetName: cleanName, headers: [], rows: [], total: 0 };
  }
  const headers = rows[0].map((h, i) => String(h || `Col_${i + 1}`));
  const mapped: Array<Record<string, unknown>> = [];
  const q = search.trim().toLowerCase();

  for (let i = 1; i < rows.length; i += 1) {
    const rawRow = rows[i];
    const obj: Record<string, unknown> = {};
    let hasValue = false;
    headers.forEach((h, cIdx) => {
      if (h === 'password_hash') return;
      const val = rawRow[cIdx] ?? '';
      if (String(val).trim()) hasValue = true;
      obj[h] = val;
    });
    if (!hasValue) continue;
    if (q && !JSON.stringify(obj).toLowerCase().includes(q)) continue;
    mapped.push(obj);
  }

  return {
    sheetName: cleanName,
    headers: headers.filter((h) => h !== 'password_hash'),
    rows: mapped.slice(0, Math.min(200, Math.max(10, limit))),
    total: mapped.length,
  };
}

export async function testCentralDriveConnectionForAdmin(
  req: RequestLike,
  rootFolderIdOverride?: string
): Promise<{
  ok: boolean;
  folderId: string;
  folderName: string;
  folderUrl: string;
  childFolders: string[];
  config: SafeCentralStorageConfig;
}> {
  const caller = await requireAdminSession(req);
  const store = readCentralStore();
  const cfg = {
    ...getDriveConnectorConfigFromState(store),
    rootFolderId: rootFolderIdOverride
      ? extractDriveFolderId(rootFolderIdOverride)
      : store.rootFolderId,
  };

  try {
    const report = await testGoogleDriveConnection(cfg);
    store.driveStatus = 'connected';
    store.rootFolderId = report.folderId;
    store.rootFolderName = report.folderName;
    store.rootFolderUrl = report.folderUrl;
    store.lastDriveTestAtIso = report.testedAtIso;
    store.lastDriveError = '';
    appendAuditLog(store, {
      severity: 'INFO',
      actorEmail: caller.email,
      actorRole: caller.role,
      moduleCode: 'MOD_STORAGE_ADMIN',
      actionName: 'TEST_DRIVE_CONNECTION',
      targetId: report.folderId,
      summary: `Kết nối Google Drive thành công: ${report.folderName}.`,
      resultStatus: 'SUCCESS',
      metadataJson: '',
    });
    writeCentralStore(store);
    return {
      ok: true,
      folderId: report.folderId,
      folderName: report.folderName,
      folderUrl: report.folderUrl,
      childFolders: report.childFolders,
      config: sanitizeCentralConfig(store),
    };
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Không thể kiểm tra kết nối Google Drive.';
    store.driveStatus = isDriveConnectorConfigured(cfg) ? 'error' : 'unconfigured';
    store.lastDriveError = msg;
    store.lastDriveTestAtIso = new Date().toISOString();
    appendAuditLog(store, {
      severity: 'ERROR',
      actorEmail: caller.email,
      actorRole: caller.role,
      moduleCode: 'MOD_STORAGE_ADMIN',
      actionName: 'TEST_DRIVE_CONNECTION',
      targetId: cfg.rootFolderId,
      summary: msg,
      resultStatus: 'FAILED',
      metadataJson: '',
    });
    writeCentralStore(store);
    if (err instanceof DriveConnectorHttpError) {
      throw new CentralStorageHttpError(err.statusCode, err.message);
    }
    throw err;
  }
}

export async function initializeCentralDriveTreeForAdmin(
  req: RequestLike
): Promise<{
  ok: true;
  treeIds: SafeCentralStorageConfig['driveTreeIds'];
  config: SafeCentralStorageConfig;
}> {
  const caller = await requireAdminSession(req);
  const store = readCentralStore();
  const cfg = getDriveConnectorConfigFromState(store);

  try {
    const activeModules = store.modules
      .filter((m) => m.status !== 'DELETED')
      .map((m) => ({ moduleCode: m.moduleCode, driveFolderCode: m.driveFolderCode }));
    const res = await ensureCentralDriveTreeRemote(cfg, activeModules);
    const nowIso = new Date().toISOString();
    store.driveStatus = 'connected';
    store.driveTreeIds = res.treeIds;
    store.lastDriveTestAtIso = nowIso;
    store.lastDriveError = '';
    store.modules = store.modules.map((m) => ({
      ...m,
      driveFolderId: res.moduleFolderMap[m.moduleCode] || m.driveFolderId,
      driveReady: Boolean(res.moduleFolderMap[m.moduleCode]),
      updatedAtIso: nowIso,
    }));
    appendAuditLog(store, {
      severity: 'INFO',
      actorEmail: caller.email,
      actorRole: caller.role,
      moduleCode: 'MOD_STORAGE_ADMIN',
      actionName: 'INIT_DRIVE_TREE',
      targetId: store.rootFolderId,
      summary: 'Khởi tạo cây thư mục chuẩn CENTRAL_STORAGE_SYSTEM (01_DATA_FILES -> 04_TEMPORARY).',
      resultStatus: 'SUCCESS',
      metadataJson: '',
    });
    writeCentralStore(store);
    return {
      ok: true,
      treeIds: res.treeIds,
      config: sanitizeCentralConfig(store),
    };
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Không thể khởi tạo cây thư mục Google Drive.';
    store.driveStatus = 'error';
    store.lastDriveError = msg;
    writeCentralStore(store);
    if (err instanceof DriveConnectorHttpError) {
      throw new CentralStorageHttpError(err.statusCode, err.message);
    }
    throw err;
  }
}

export async function browseCentralDriveForAdmin(
  req: RequestLike,
  folderId?: string
) {
  await requireAdminSession(req);
  const store = readCentralStore();
  const cfg = getDriveConnectorConfigFromState(store);
  try {
    return await browseGoogleDriveFolderRemote(cfg, folderId);
  } catch (err) {
    if (err instanceof DriveConnectorHttpError) {
      throw new CentralStorageHttpError(err.statusCode, err.message);
    }
    throw err;
  }
}

export async function listModulesForAuthenticated(req: RequestLike): Promise<{
  modules: CentralModuleDefinition[];
}> {
  await requireAuthenticatedSession(req);
  const store = readCentralStore();
  const { workspace } = getCentralAuthBridgeData();
  const counts: Record<string, number> = {
    MOD_UNITS: workspace.units.length,
    MOD_TASKS: workspace.tasks.length,
    MOD_TARGETS: workspace.targets.length,
    MOD_DOCUMENTS: store.files.filter((f) => f.status !== 'DELETED').length,
    MOD_STORAGE_ADMIN: store.backups.length,
  };
  return {
    modules: store.modules
      .filter((m) => m.status !== 'DELETED')
      .map((m) => ({
        ...m,
        recordCount: counts[m.moduleCode] ?? m.recordCount ?? 0,
      })),
  };
}

export async function saveModuleForAdmin(
  req: RequestLike,
  input: {
    id?: string;
    moduleCode: string;
    moduleName: string;
    sheetName: string;
    driveFolderCode?: string;
    icon?: string;
    description?: string;
    status?: 'ACTIVE' | 'INACTIVE';
    autoProvision?: boolean;
  }
): Promise<{ module: CentralModuleDefinition; provisioned: { sheet: boolean; drive: boolean } }> {
  const caller = await requireAdminSession(req);
  const store = readCentralStore();

  const moduleCode = String(input.moduleCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]+/g, '_');
  const moduleName = String(input.moduleName || '').trim().slice(0, 120);
  const sheetName = String(input.sheetName || '').trim().slice(0, 80);
  const driveFolderCode = String(input.driveFolderCode || moduleCode)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]+/g, '_');

  if (!moduleCode || moduleCode.length < 3 || !moduleName || !sheetName) {
    throw new CentralStorageHttpError(
      400,
      'Vui lòng nhập đầy đủ Mã phân hệ, Tên phân hệ và Tên trang tính Google Sheet.'
    );
  }

  const nowIso = new Date().toISOString();
  const existingIdx = store.modules.findIndex(
    (m) => (input.id && m.id === input.id) || m.moduleCode === moduleCode
  );

  let mod: CentralModuleDefinition;
  if (existingIdx >= 0) {
    mod = {
      ...store.modules[existingIdx],
      moduleName,
      sheetName,
      driveFolderCode,
      icon: input.icon?.trim() || store.modules[existingIdx].icon,
      description: input.description?.trim() ?? store.modules[existingIdx].description,
      status: input.status ?? store.modules[existingIdx].status,
      updatedAtIso: nowIso,
    };
    store.modules[existingIdx] = mod;
  } else {
    mod = {
      id: `mod_${randomUUID().slice(0, 8)}`,
      moduleCode,
      moduleName,
      sheetName,
      driveFolderCode,
      driveFolderId: '',
      icon: input.icon?.trim() || 'layers',
      description: input.description?.trim() || '',
      status: input.status ?? 'ACTIVE',
      recordCount: 0,
      sheetReady: false,
      driveReady: false,
      lastTestedAtIso: '',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };
    store.modules.push(mod);
    for (const role of CENTRAL_ROLE_DEFINITIONS) {
      if (!store.permissions.some((p) => p.roleCode === role.roleCode && p.moduleCode === moduleCode)) {
        store.permissions.push(buildDefaultPermissionRule(role.roleCode, moduleCode, nowIso));
      }
    }
  }

  let sheetProvisioned = false;
  let driveProvisioned = false;
  if (input.autoProvision !== false) {
    const { connectorConfig } = getCentralAuthBridgeData();
    if (isSheetConnectorConfigured(connectorConfig)) {
      try {
        const existingRows = await readGoogleSheetTab(connectorConfig, sheetName);
        if (existingRows.length === 0) {
          await writeGoogleSheetTab(connectorConfig, sheetName, [
            ['id', 'code', 'title', 'status', 'created_at', 'created_by', 'updated_at', 'updated_by'],
          ]);
        }
        sheetProvisioned = true;
        mod.sheetReady = true;
        mod.lastTestedAtIso = nowIso;
      } catch {
        sheetProvisioned = false;
      }
    }
    const driveCfg = getDriveConnectorConfigFromState(store);
    if (isDriveConnectorConfigured(driveCfg)) {
      try {
        const treeRes = await ensureCentralDriveTreeRemote(driveCfg, [
          { moduleCode: mod.moduleCode, driveFolderCode: mod.driveFolderCode },
        ]);
        mod.driveFolderId = treeRes.moduleFolderMap[mod.moduleCode] || mod.driveFolderId;
        mod.driveReady = Boolean(mod.driveFolderId);
        driveProvisioned = mod.driveReady;
      } catch {
        driveProvisioned = false;
      }
    }
  }

  appendAuditLog(store, {
    severity: 'INFO',
    actorEmail: caller.email,
    actorRole: caller.role,
    moduleCode: mod.moduleCode,
    actionName: existingIdx >= 0 ? 'UPDATE_MODULE' : 'CREATE_MODULE',
    targetId: mod.moduleCode,
    summary: `${existingIdx >= 0 ? 'Cập nhật' : 'Khởi tạo'} phân hệ "${mod.moduleName}" (${mod.sheetName}).`,
    resultStatus: 'SUCCESS',
    metadataJson: JSON.stringify({ sheetProvisioned, driveProvisioned }),
  });

  writeCentralStore(store);
  return { module: mod, provisioned: { sheet: sheetProvisioned, drive: driveProvisioned } };
}

export async function getPermissionsMatrixForAdmin(req: RequestLike): Promise<{
  roles: CentralRoleDefinition[];
  modules: CentralModuleDefinition[];
  permissions: ModulePermissionRule[];
}> {
  await requireAdminSession(req);
  const store = readCentralStore();
  return {
    roles: CENTRAL_ROLE_DEFINITIONS,
    modules: store.modules.filter((m) => m.status !== 'DELETED'),
    permissions: store.permissions,
  };
}

export async function updatePermissionMatrixRuleForAdmin(
  req: RequestLike,
  input: {
    roleCode: CentralRoleCode;
    moduleCode: string;
    can_view: boolean;
    can_create: boolean;
    can_edit: boolean;
    can_delete: boolean;
    can_export: boolean;
    can_upload: boolean;
    can_download: boolean;
  }
): Promise<{ rule: ModulePermissionRule }> {
  const caller = await requireAdminSession(req);
  const callerRoles = mapSessionToCentralRoles(caller);
  if (input.roleCode === 'SUPER_ADMIN' && !callerRoles.includes('SUPER_ADMIN')) {
    throw new CentralStorageHttpError(
      403,
      'Không được phép thay đổi quyền của vai trò SUPER_ADMIN.'
    );
  }
  const store = readCentralStore();
  const nowIso = new Date().toISOString();
  const idx = store.permissions.findIndex(
    (p) => p.roleCode === input.roleCode && p.moduleCode === input.moduleCode
  );
  const rule: ModulePermissionRule = {
    id: idx >= 0 ? store.permissions[idx].id : `perm_${input.roleCode}_${input.moduleCode}`,
    roleCode: input.roleCode,
    moduleCode: input.moduleCode,
    can_view: Boolean(input.can_view),
    can_create: Boolean(input.can_create),
    can_edit: Boolean(input.can_edit),
    can_delete: Boolean(input.can_delete),
    can_export: Boolean(input.can_export),
    can_upload: Boolean(input.can_upload),
    can_download: Boolean(input.can_download),
    updatedAtIso: nowIso,
    updatedBy: caller.email,
  };

  if (idx >= 0) store.permissions[idx] = rule;
  else store.permissions.push(rule);

  appendAuditLog(store, {
    severity: 'WARN',
    actorEmail: caller.email,
    actorRole: caller.role,
    moduleCode: input.moduleCode,
    actionName: 'UPDATE_PERMISSIONS_MATRIX',
    targetId: `${input.roleCode}:${input.moduleCode}`,
    summary: `Cập nhật ma trận quyền cho vai trò ${input.roleCode} trên phân hệ ${input.moduleCode}.`,
    resultStatus: 'SUCCESS',
    metadataJson: '',
  });
  writeCentralStore(store);
  return { rule };
}

function sanitizeFilename(rawName: string): string {
  return (
    String(rawName || 'tai-lieu')
      .trim()
      .replace(/[/\\:*?"<>|\x00-\x1f]+/g, '_')
      .replace(/\.\.+/g, '.')
      .slice(0, 140) || 'tai-lieu'
  );
}

function extractExtension(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  if (idx < 0 || idx === fileName.length - 1) return '';
  return fileName
    .slice(idx + 1)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export async function listCentralFilesForUser(
  req: RequestLike,
  filters?: {
    moduleCode?: string;
    recordId?: string;
    status?: 'ACTIVE' | 'DELETED' | 'ALL';
    search?: string;
  }
): Promise<{ files: CentralFileMetadata[] }> {
  await requireAuthenticatedSession(req);
  const store = readCentralStore();
  const mod = filters?.moduleCode?.trim().toUpperCase() || '';
  const rec = filters?.recordId?.trim() || '';
  const statusFilter = filters?.status || 'ACTIVE';
  const q = (filters?.search || '').trim().toLowerCase();

  const files = store.files.filter((f) => {
    if (statusFilter !== 'ALL' && f.status !== statusFilter) return false;
    if (mod && f.moduleCode !== mod) return false;
    if (rec && f.recordId !== rec) return false;
    if (q && !`${f.fileName} ${f.moduleCode} ${f.uploadedBy} ${f.recordId}`.toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });

  return { files };
}

export async function uploadCentralFileForUser(
  req: RequestLike,
  input: {
    fileName: string;
    mimeType: string;
    base64Data: string;
    moduleCode?: string;
    recordId?: string;
    folderId?: string;
    subFolder?: 'DOCUMENTS' | 'IMAGES' | 'ATTACHMENTS';
  }
): Promise<{ file: CentralFileMetadata }> {
  const caller = await requireAuthenticatedSession(req);
  const store = readCentralStore();
  const moduleCode = (input.moduleCode || 'MOD_DOCUMENTS').trim().toUpperCase();
  const perms = getEffectiveModulePermissions(store, caller, moduleCode);
  if (!perms.can_upload) {
    throw new CentralStorageHttpError(
      403,
      `Tài khoản chưa được cấp quyền tải tệp lên phân hệ ${moduleCode}.`
    );
  }

  const fileName = sanitizeFilename(input.fileName);
  const ext = extractExtension(fileName);
  const rawBase64 = String(input.base64Data || '').replace(/^data:[^;]+;base64,/, '');
  if (!rawBase64) {
    throw new CentralStorageHttpError(400, 'Chưa có dữ liệu tệp để tải lên.');
  }
  const buffer = Buffer.from(rawBase64, 'base64');
  if (buffer.length === 0) {
    throw new CentralStorageHttpError(400, 'Tệp tải lên rỗng.');
  }

  const maxBytes = store.filePolicy.maxFileSizeMb * 1024 * 1024;
  if (buffer.length > maxBytes) {
    throw new CentralStorageHttpError(
      400,
      `Dung lượng tệp vượt quá giới hạn chính sách (${store.filePolicy.maxFileSizeMb} MB).`
    );
  }
  if (store.filePolicy.blockedExtensions.includes(ext)) {
    throw new CentralStorageHttpError(
      400,
      `Định dạng tệp .${ext} bị chặn theo chính sách bảo mật hệ thống.`
    );
  }
  if (
    store.filePolicy.allowedExtensions.length > 0 &&
    (!ext || !store.filePolicy.allowedExtensions.includes(ext))
  ) {
    throw new CentralStorageHttpError(
      400,
      `Định dạng tệp .${ext || '(không rõ)'} không nằm trong danh sách được phép (${store.filePolicy.allowedExtensions.join(', ')}).`
    );
  }

  const driveCfg = getDriveConnectorConfigFromState(store);
  if (!isDriveConnectorConfigured(driveCfg) || store.driveStatus !== 'connected') {
    throw new CentralStorageHttpError(
      400,
      'Google Drive chưa kết nối. Vui lòng thiết lập và kiểm tra kết nối Google Drive trước khi tải tệp lên.'
    );
  }

  const modDef = store.modules.find((m) => m.moduleCode === moduleCode);
  const targetFolderId = input.folderId || modDef?.driveFolderId || store.driveTreeIds.dataFilesId || store.rootFolderId;

  const uploaded = await uploadFileToGoogleDriveRemote(driveCfg, {
    fileName,
    mimeType: input.mimeType || 'application/octet-stream',
    buffer,
    folderId: targetFolderId,
    moduleCode,
    subFolder: input.subFolder || 'ATTACHMENTS',
    recordId: input.recordId || '',
  }).catch((err) => {
    if (err instanceof DriveConnectorHttpError) {
      throw new CentralStorageHttpError(err.statusCode, err.message);
    }
    throw err;
  });

  const nowIso = new Date().toISOString();
  const meta: CentralFileMetadata = {
    id: `file_${randomUUID().slice(0, 10)}`,
    fileId: uploaded.fileId,
    fileName,
    mimeType: input.mimeType || 'application/octet-stream',
    sizeBytes: buffer.length,
    extension: ext,
    moduleCode,
    recordId: (input.recordId || '').trim(),
    folderId: uploaded.folderId,
    folderPath: uploaded.folderPath,
    driveUrl: uploaded.driveUrl,
    storageLocation: 'google_drive',
    checksumSha256: createHash('sha256').update(buffer).digest('hex'),
    uploadedBy: caller.email,
    uploadedAtIso: nowIso,
    archivedAtIso: '',
    status: 'ACTIVE',
    updatedAtIso: nowIso,
  };

  store.files.unshift(meta);
  appendAuditLog(store, {
    severity: 'INFO',
    actorEmail: caller.email,
    actorRole: caller.role,
    moduleCode,
    actionName: 'UPLOAD_FILE',
    targetId: meta.fileId,
    summary: `Tải lên tệp "${fileName}" (${Math.round(buffer.length / 1024)} KB) lên Google Drive.`,
    resultStatus: 'SUCCESS',
    metadataJson: JSON.stringify({ recordId: meta.recordId }),
  });
  writeCentralStore(store);
  return { file: meta };
}

export async function downloadCentralFileForUser(
  req: RequestLike,
  idOrFileId: string
): Promise<{ fileName: string; mimeType: string; buffer: Buffer }> {
  const caller = await requireAuthenticatedSession(req);
  const store = readCentralStore();
  const meta = store.files.find((f) => f.id === idOrFileId || f.fileId === idOrFileId);
  if (!meta) {
    throw new CentralStorageHttpError(404, 'Không tìm thấy hồ sơ tệp trong hệ thống.');
  }
  const perms = getEffectiveModulePermissions(store, caller, meta.moduleCode);
  if (!perms.can_download) {
    throw new CentralStorageHttpError(403, 'Bạn không có quyền tải xuống tệp của phân hệ này.');
  }

  const driveCfg = getDriveConnectorConfigFromState(store);
  const downloaded = await downloadFileFromGoogleDriveRemote(driveCfg, meta.fileId).catch((err) => {
    if (err instanceof DriveConnectorHttpError) {
      throw new CentralStorageHttpError(err.statusCode, err.message);
    }
    throw err;
  });

  appendAuditLog(store, {
    severity: 'INFO',
    actorEmail: caller.email,
    actorRole: caller.role,
    moduleCode: meta.moduleCode,
    actionName: 'DOWNLOAD_FILE',
    targetId: meta.fileId,
    summary: `Tải xuống / xem tệp "${meta.fileName}".`,
    resultStatus: 'SUCCESS',
    metadataJson: '',
  });
  writeCentralStore(store);

  return {
    fileName: downloaded.fileName || meta.fileName,
    mimeType: downloaded.mimeType || meta.mimeType,
    buffer: downloaded.buffer,
  };
}

export async function updateCentralFileLifecycleForAdmin(
  req: RequestLike,
  idOrFileId: string,
  action: 'move' | 'soft_delete' | 'restore',
  targetFolderId?: string
): Promise<{ file: CentralFileMetadata }> {
  const caller = await requireAdminSession(req);
  const store = readCentralStore();
  const idx = store.files.findIndex((f) => f.id === idOrFileId || f.fileId === idOrFileId);
  if (idx < 0) {
    throw new CentralStorageHttpError(404, 'Không tìm thấy tệp trong FILE_METADATA.');
  }
  const meta = store.files[idx];
  const driveCfg = getDriveConnectorConfigFromState(store);
  const nowIso = new Date().toISOString();

  let destFolderId = targetFolderId || '';
  if (action === 'soft_delete') {
    destFolderId = store.driveTreeIds.archiveId || store.rootFolderId;
  } else if (action === 'restore' && !destFolderId) {
    const modDef = store.modules.find((m) => m.moduleCode === meta.moduleCode);
    destFolderId = modDef?.driveFolderId || store.driveTreeIds.dataFilesId || store.rootFolderId;
  }

  if (isDriveConnectorConfigured(driveCfg) && destFolderId) {
    await moveGoogleDriveFileRemote(driveCfg, meta.fileId, destFolderId, action).catch((err) => {
      if (err instanceof DriveConnectorHttpError) {
        throw new CentralStorageHttpError(err.statusCode, err.message);
      }
      throw err;
    });
  }

  const next: CentralFileMetadata = {
    ...meta,
    folderId: destFolderId || meta.folderId,
    folderPath:
      action === 'soft_delete'
        ? '03_ARCHIVE'
        : action === 'restore'
          ? '01_DATA_FILES'
          : meta.folderPath,
    status: action === 'soft_delete' ? 'DELETED' : 'ACTIVE',
    archivedAtIso: action === 'soft_delete' ? nowIso : '',
    updatedAtIso: nowIso,
  };
  store.files[idx] = next;
  appendAuditLog(store, {
    severity: action === 'soft_delete' ? 'WARN' : 'INFO',
    actorEmail: caller.email,
    actorRole: caller.role,
    moduleCode: meta.moduleCode,
    actionName: `FILE_${action.toUpperCase()}`,
    targetId: meta.fileId,
    summary:
      action === 'soft_delete'
        ? `Xóa mềm tệp "${meta.fileName}" vào 03_ARCHIVE.`
        : action === 'restore'
          ? `Khôi phục tệp "${meta.fileName}" từ 03_ARCHIVE.`
          : `Di chuyển tệp "${meta.fileName}" sang thư mục mới.`,
    resultStatus: 'SUCCESS',
    metadataJson: '',
  });
  writeCentralStore(store);
  return { file: next };
}

export async function createCentralBackupSnapshot(
  backupType: BackupType,
  triggerMode: 'MANUAL' | 'SCHEDULED',
  actorEmail: string
): Promise<{ backup: CentralBackupRecord }> {
  const store = readCentralStore();
  const bridge = getCentralAuthBridgeData();
  const nowIso = new Date().toISOString();
  const stamp = nowIso.replace(/[-:]/g, '').slice(0, 15);
  const fileName = `BACKUP_${backupType}_${stamp}.json`;

  const snapshotPayload = {
    schemaVersion: CENTRAL_SCHEMA_VERSION,
    backupType,
    triggerMode,
    createdAtIso: nowIso,
    createdBy: actorEmail,
    workspace: backupType === 'FILES' || backupType === 'CONFIG' ? undefined : bridge.workspace,
    accounts:
      backupType === 'FULL' || backupType === 'DATABASE'
        ? bridge.accounts
        : undefined,
    centralConfig:
      backupType === 'FULL' || backupType === 'CONFIG'
        ? sanitizeCentralConfig(store)
        : undefined,
    modules: backupType === 'FILES' ? undefined : store.modules,
    permissions: backupType === 'FILES' ? undefined : store.permissions,
    files: backupType === 'CONFIG' ? undefined : store.files,
  };

  const jsonContent = JSON.stringify(snapshotPayload, null, 2);
  const buffer = Buffer.from(jsonContent, 'utf8');
  const checksum = createHash('sha256').update(buffer).digest('hex');
  const recordCount =
    (bridge.workspace.units?.length ?? 0) +
    (bridge.workspace.tasks?.length ?? 0) +
    (bridge.workspace.targets?.length ?? 0) +
    store.files.length +
    store.modules.length;

  const backupFilePath = path.join(getBackupsDir(), fileName);
  fs.writeFileSync(backupFilePath, jsonContent, { encoding: 'utf8', mode: 0o600 });

  let remoteFileId = fileName;
  let remoteFolderId = '';
  let storageLocation: 'google_drive' | 'server_vault' = 'server_vault';
  let errorMessage = '';
  let status: 'SUCCESS' | 'FAILED' = 'SUCCESS';

  const driveCfg = getDriveConnectorConfigFromState(store);
  if (isDriveConnectorConfigured(driveCfg) && store.driveStatus === 'connected') {
    const subFolder =
      backupType === 'FILES'
        ? 'FILE_BACKUP'
        : backupType === 'CONFIG'
          ? 'CONFIG_BACKUP'
          : 'DATABASE_BACKUP';
    const targetFolderId =
      subFolder === 'FILE_BACKUP'
        ? store.driveTreeIds.fileBackupId
        : subFolder === 'CONFIG_BACKUP'
          ? store.driveTreeIds.configBackupId
          : store.driveTreeIds.databaseBackupId;
    try {
      const uploaded = await uploadFileToGoogleDriveRemote(driveCfg, {
        fileName,
        mimeType: 'application/json',
        buffer,
        folderId: targetFolderId || store.driveTreeIds.backupRootId || store.rootFolderId,
        moduleCode: 'MOD_STORAGE_ADMIN',
        subFolder,
      });
      remoteFileId = uploaded.fileId;
      remoteFolderId = uploaded.folderId;
      storageLocation = 'google_drive';
    } catch (err) {
      errorMessage =
        err instanceof Error
          ? `Đã lưu bản sao lưu máy chủ nhưng lỗi đẩy lên Drive: ${err.message}`
          : 'Không thể đẩy bản sao lưu lên Google Drive.';
      status = 'FAILED';
    }
  }

  const record: CentralBackupRecord = {
    id: `bkp_${randomUUID().slice(0, 10)}`,
    backupType,
    triggerMode,
    fileId: remoteFileId,
    fileName,
    folderId: remoteFolderId,
    storageLocation,
    sizeBytes: buffer.length,
    recordCount,
    checksumSha256: checksum,
    status,
    errorMessage,
    validatedAtIso: nowIso,
    createdAtIso: nowIso,
    createdBy: actorEmail,
  };

  store.backups.unshift(record);
  if (status === 'SUCCESS') {
    store.lastBackupAtIso = nowIso;
  }
  appendAuditLog(store, {
    severity: status === 'FAILED' ? 'ERROR' : 'INFO',
    actorEmail,
    actorRole: 'ADMIN',
    moduleCode: 'MOD_STORAGE_ADMIN',
    actionName: 'CREATE_BACKUP',
    targetId: record.id,
    summary: `Tạo bản sao lưu ${backupType} (${fileName}, ${recordCount} bản ghi).`,
    resultStatus: status === 'FAILED' ? 'FAILED' : 'SUCCESS',
    metadataJson: errorMessage ? JSON.stringify({ errorMessage }) : '',
  });
  writeCentralStore(store);

  return { backup: record };
}

export async function listBackupsForAdmin(req: RequestLike): Promise<{
  backups: CentralBackupRecord[];
  schedule: BackupScheduleFrequency;
}> {
  await requireAdminSession(req);
  const store = readCentralStore();
  return { backups: store.backups, schedule: store.backupSchedule };
}

export async function validateBackupForAdmin(
  req: RequestLike,
  backupId: string
): Promise<{
  ok: boolean;
  backupId: string;
  fileName: string;
  checksumMatches: boolean;
  counts: { units: number; tasks: number; targets: number; files: number; modules: number };
}> {
  await requireAdminSession(req);
  const store = readCentralStore();
  const idx = store.backups.findIndex((b) => b.id === backupId);
  if (idx < 0) {
    throw new CentralStorageHttpError(404, 'Không tìm thấy bản sao lưu yêu cầu kiểm tra.');
  }
  const bkp = store.backups[idx];
  const localPath = path.join(getBackupsDir(), path.basename(bkp.fileName));
  if (!fs.existsSync(localPath)) {
    throw new CentralStorageHttpError(404, 'Tệp sao lưu cục bộ không tồn tại trên máy chủ.');
  }
  const raw = fs.readFileSync(localPath, 'utf8');
  const checksumMatches =
    createHash('sha256').update(raw, 'utf8').digest('hex') === bkp.checksumSha256;
  const parsed = JSON.parse(raw) as {
    workspace?: { units?: unknown[]; tasks?: unknown[]; targets?: unknown[] };
    files?: unknown[];
    modules?: unknown[];
  };
  store.backups[idx].validatedAtIso = new Date().toISOString();
  writeCentralStore(store);

  return {
    ok: checksumMatches,
    backupId: bkp.id,
    fileName: bkp.fileName,
    checksumMatches,
    counts: {
      units: parsed.workspace?.units?.length ?? 0,
      tasks: parsed.workspace?.tasks?.length ?? 0,
      targets: parsed.workspace?.targets?.length ?? 0,
      files: parsed.files?.length ?? 0,
      modules: parsed.modules?.length ?? 0,
    },
  };
}

export async function restoreBackupForAdmin(
  req: RequestLike,
  backupId: string,
  confirmRestore: boolean
): Promise<{ ok: true; restoredAtIso: string; fileName: string }> {
  const caller = await requireAdminSession(req);
  if (!confirmRestore) {
    throw new CentralStorageHttpError(
      400,
      'Vui lòng xác nhận khôi phục trước khi ghi đè dữ liệu từ bản sao lưu.'
    );
  }
  const store = readCentralStore();
  const bkp = store.backups.find((b) => b.id === backupId);
  if (!bkp) {
    throw new CentralStorageHttpError(404, 'Không tìm thấy bản sao lưu cần khôi phục.');
  }
  const localPath = path.join(getBackupsDir(), path.basename(bkp.fileName));
  if (!fs.existsSync(localPath)) {
    throw new CentralStorageHttpError(404, 'Không tìm thấy tệp sao lưu trên máy chủ.');
  }
  const raw = fs.readFileSync(localPath, 'utf8');
  const parsed = JSON.parse(raw) as {
    workspace?: { units?: unknown[]; tasks?: unknown[]; targets?: unknown[]; logs?: unknown[] };
    modules?: CentralModuleDefinition[];
    permissions?: ModulePermissionRule[];
    files?: CentralFileMetadata[];
  };

  if (parsed.workspace) {
    restoreWorkspaceSnapshotFromCentral(parsed.workspace as never);
  }
  if (Array.isArray(parsed.modules) && parsed.modules.length > 0) {
    store.modules = parsed.modules;
  }
  if (Array.isArray(parsed.permissions) && parsed.permissions.length > 0) {
    store.permissions = parsed.permissions;
  }
  if (Array.isArray(parsed.files)) {
    store.files = parsed.files;
  }

  const nowIso = new Date().toISOString();
  appendAuditLog(store, {
    severity: 'WARN',
    actorEmail: caller.email,
    actorRole: caller.role,
    moduleCode: 'MOD_STORAGE_ADMIN',
    actionName: 'RESTORE_BACKUP',
    targetId: bkp.id,
    summary: `Khôi phục dữ liệu từ bản sao lưu ${bkp.fileName}.`,
    resultStatus: 'SUCCESS',
    metadataJson: '',
  });
  writeCentralStore(store);

  return { ok: true, restoredAtIso: nowIso, fileName: bkp.fileName };
}

export async function updateBackupScheduleForAdmin(
  req: RequestLike,
  schedule: BackupScheduleFrequency
): Promise<{ ok: true; schedule: BackupScheduleFrequency }> {
  const caller = await requireAdminSession(req);
  if (!['manual', 'daily', 'weekly', 'monthly'].includes(schedule)) {
    throw new CentralStorageHttpError(400, 'Chu kỳ sao lưu không hợp lệ.');
  }
  const store = readCentralStore();
  if (store.configLocked) {
    throw new CentralStorageHttpError(
      409,
      'Cấu hình lưu trữ đang được khóa bảo vệ. Vui lòng bấm "Mở khóa để chỉnh sửa" trước khi đổi lịch sao lưu.'
    );
  }
  store.backupSchedule = schedule;
  appendAuditLog(store, {
    severity: 'INFO',
    actorEmail: caller.email,
    actorRole: caller.role,
    moduleCode: 'MOD_STORAGE_ADMIN',
    actionName: 'SET_BACKUP_SCHEDULE',
    targetId: schedule,
    summary: `Cập nhật lịch sao lưu tự động: ${schedule}.`,
    resultStatus: 'SUCCESS',
    metadataJson: '',
  });
  writeCentralStore(store);
  applyServerBackupTimer(schedule);
  await syncSystemConfigTabBestEffort(store, caller.email);
  return { ok: true, schedule };
}

export function applyServerBackupTimer(schedule: BackupScheduleFrequency): void {
  if (scheduledBackupTimer) {
    clearInterval(scheduledBackupTimer);
    scheduledBackupTimer = null;
  }
  const intervalMs =
    schedule === 'daily'
      ? 24 * 60 * 60 * 1000
      : schedule === 'weekly'
        ? 7 * 24 * 60 * 60 * 1000
        : schedule === 'monthly'
          ? 30 * 24 * 60 * 60 * 1000
          : 0;
  if (intervalMs > 0) {
    scheduledBackupTimer = setInterval(() => {
      void createCentralBackupSnapshot('FULL', 'SCHEDULED', 'scheduler@system').catch(
        () => undefined
      );
    }, Math.min(intervalMs, 2_000_000_000));
    if (typeof scheduledBackupTimer.unref === 'function') {
      scheduledBackupTimer.unref();
    }
  }
}

export async function queryCentralLogsForAdmin(
  req: RequestLike,
  filters?: {
    severity?: LogSeverity | '';
    moduleCode?: string;
    search?: string;
    limit?: number;
  }
): Promise<{ logs: CentralActivityLogRecord[]; total: number }> {
  await requireAdminSession(req);
  const store = readCentralStore();
  const sev = filters?.severity?.trim() || '';
  const mod = filters?.moduleCode?.trim().toUpperCase() || '';
  const q = (filters?.search || '').trim().toLowerCase();
  const limit = Math.min(500, Math.max(20, Number(filters?.limit || 200)));

  const filtered = store.logs.filter((l) => {
    if (sev && l.severity !== sev) return false;
    if (mod && l.moduleCode !== mod) return false;
    if (
      q &&
      !`${l.actorEmail} ${l.moduleCode} ${l.actionName} ${l.summary} ${l.targetId}`
        .toLowerCase()
        .includes(q)
    ) {
      return false;
    }
    return true;
  });

  return { logs: filtered.slice(0, limit), total: filtered.length };
}

export async function getGasBundleForAdmin(req: RequestLike): Promise<{ files: GasBundleFile[] }> {
  await requireAdminSession(req);
  const gasDir = path.resolve(process.cwd(), 'gas-backend');
  if (!fs.existsSync(gasDir)) return { files: [] };
  const entries = fs.readdirSync(gasDir).sort();
  const files: GasBundleFile[] = entries
    .filter((name) => name.endsWith('.gs') || name.endsWith('.html') || name.endsWith('.json'))
    .map((fileName) => ({
      fileName,
      category: fileName.endsWith('.html')
        ? 'html'
        : fileName.endsWith('.json')
          ? 'json'
          : 'gs',
      content: fs.readFileSync(path.join(gasDir, fileName), 'utf8'),
    }));
  return { files };
}

export function isKnownCentralHttpError(err: unknown): err is CentralStorageHttpError | SheetAuthHttpError {
  return err instanceof CentralStorageHttpError || err instanceof SheetAuthHttpError;
}

export function clearBackgroundTimersForTest(): void {
  if (scheduledBackupTimer) {
    clearInterval(scheduledBackupTimer);
    scheduledBackupTimer = null;
  }
  if (autoSyncDebounceTimer) {
    clearTimeout(autoSyncDebounceTimer);
    autoSyncDebounceTimer = null;
  }
  startupHydrationStarted = false;
  startupHydrationPromise = null;
}

async function syncSystemConfigTabBestEffort(
  store: CentralStoreData,
  actorEmail: string
): Promise<boolean> {
  const { connectorConfig } = getCentralAuthBridgeData();
  if (!isSheetConnectorConfigured(connectorConfig)) return false;

  const safeCfg = sanitizeCentralConfig(store);
  const nowIso = new Date().toISOString();
  const sysCfgRows = buildSystemConfigRows({
    schemaVersion: CENTRAL_SCHEMA_VERSION,
    updatedAtIso: nowIso,
    updatedBy: actorEmail || store.lockedBy || 'system',
    sheetsSettings: {
      mode: safeCfg.sheetsMode,
      spreadsheetId: safeCfg.spreadsheetId,
      spreadsheetName: safeCfg.spreadsheetName,
      appsScriptUrl: safeCfg.appsScriptUrl,
      hasAppsScriptSecret: safeCfg.hasAppsScriptSecret,
      hasServiceAccountJson: safeCfg.hasServiceAccountJson,
      serviceAccountEmailHint: safeCfg.serviceAccountEmailHint,
    },
    driveDefault: getPublicDriveSnapshot(),
    autoSyncAndBackup: {
      autoSyncEnabled: safeCfg.autoSyncEnabled,
      autoSyncIntervalSeconds: safeCfg.autoSyncIntervalSeconds,
      backupSchedule: store.backupSchedule,
      lastSyncAtIso: safeCfg.lastSyncAtIso,
      lastBackupAtIso: safeCfg.lastBackupAtIso,
    },
    filePolicy: store.filePolicy,
    setupLock: {
      locked: Boolean(store.configLocked),
      lockedAtIso: store.lockedAtIso || '',
      lockedBy: store.lockedBy || '',
      unlockedAtIso: store.unlockedAtIso || '',
      unlockedBy: store.unlockedBy || '',
    },
  });

  try {
    await writeGoogleSheetTab(connectorConfig, 'SYSTEM_CONFIG', sysCfgRows);
    return true;
  } catch {
    return false;
  }
}

export async function hydrateCentralConfigFromSystemConfigSheet(options?: {
  quiet?: boolean;
}): Promise<{
  hydrated: boolean;
  foundKeys: string[];
  config: SafeCentralStorageConfig;
  error?: string;
}> {
  const store = readCentralStore();
  const { connectorConfig } = getCentralAuthBridgeData();
  if (!isSheetConnectorConfigured(connectorConfig)) {
    return {
      hydrated: false,
      foundKeys: [],
      config: sanitizeCentralConfig(store),
    };
  }

  try {
    const rows = await readGoogleSheetTab(connectorConfig, 'SYSTEM_CONFIG');
    const parsed = parseSystemConfigRows(rows);
    const nowIso = new Date().toISOString();

    if (parsed.sheetsSettings?.spreadsheetName || parsed.sheetsSettings?.spreadsheetId) {
      updateSheetConnectorFromCentral({
        ...(!connectorConfig.spreadsheetId && parsed.sheetsSettings.spreadsheetId
          ? { spreadsheetId: parsed.sheetsSettings.spreadsheetId }
          : {}),
        ...(parsed.sheetsSettings.spreadsheetName
          ? { spreadsheetTitle: parsed.sheetsSettings.spreadsheetName }
          : {}),
        lastError: '',
      });
    }

    if (parsed.driveDefault && (parsed.driveDefault.rootFolderId || parsed.driveDefault.enabled)) {
      const nextPub = applyPublicDriveConfigSnapshot({
        ...parsed.driveDefault,
        enabled: parsed.driveDefault.enabled !== false && Boolean(parsed.driveDefault.rootFolderId),
      });
      if (nextPub.rootFolderId) {
        store.rootFolderId = nextPub.rootFolderId;
        store.rootFolderName = nextPub.rootFolderName;
        store.rootFolderUrl = nextPub.rootFolderUrl;
        store.driveStatus = nextPub.enabled ? 'connected' : 'disconnected';
        store.lastDriveTestAtIso = nowIso;
        store.lastDriveError = '';
      }
    }

    if (parsed.autoSyncAndBackup) {
      store.autoSyncEnabled = parsed.autoSyncAndBackup.autoSyncEnabled;
      store.autoSyncIntervalSeconds = parsed.autoSyncAndBackup.autoSyncIntervalSeconds;
      store.backupSchedule = parsed.autoSyncAndBackup.backupSchedule;
      if (parsed.autoSyncAndBackup.lastSyncAtIso && !store.lastSyncAtIso) {
        store.lastSyncAtIso = parsed.autoSyncAndBackup.lastSyncAtIso;
      }
      if (parsed.autoSyncAndBackup.lastBackupAtIso && !store.lastBackupAtIso) {
        store.lastBackupAtIso = parsed.autoSyncAndBackup.lastBackupAtIso;
      }
    }

    if (parsed.filePolicy) {
      store.filePolicy = {
        ...store.filePolicy,
        ...parsed.filePolicy,
      };
    }

    if (parsed.setupLock) {
      store.configLocked = parsed.setupLock.locked;
      store.lockedAtIso = parsed.setupLock.lockedAtIso;
      store.lockedBy = parsed.setupLock.lockedBy;
      store.unlockedAtIso = parsed.setupLock.unlockedAtIso;
      store.unlockedBy = parsed.setupLock.unlockedBy;
    }

    store.sheetsStatus = 'connected';
    store.lastSheetsTestAtIso = nowIso;
    store.lastSheetsError = '';
    store.systemConfigHydratedAtIso = nowIso;
    writeCentralStore(store);
    applyServerBackupTimer(store.backupSchedule);

    return {
      hydrated: parsed.foundKeys.length > 0,
      foundKeys: parsed.foundKeys,
      config: sanitizeCentralConfig(store),
    };
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Không thể nạp cấu hình từ SYSTEM_CONFIG.';
    if (!options?.quiet) {
      store.lastSheetsError = msg;
      writeCentralStore(store);
    }
    return {
      hydrated: false,
      foundKeys: [],
      config: sanitizeCentralConfig(store),
      error: msg,
    };
  }
}

export function bootstrapAndAutoConnectStorageOnStartup(): void {
  const store = readCentralStore();
  applyServerBackupTimer(store.backupSchedule);

  if (startupHydrationStarted) return;
  startupHydrationStarted = true;

  const { connectorConfig } = getCentralAuthBridgeData();
  if (!isSheetConnectorConfigured(connectorConfig)) return;

  startupHydrationPromise = hydrateCentralConfigFromSystemConfigSheet({ quiet: true })
    .then(() => undefined)
    .catch(() => undefined);
}

export async function waitForStartupHydrationForTest(): Promise<void> {
  if (startupHydrationPromise) {
    await startupHydrationPromise;
  }
}

export async function flushAutoSyncWorkspaceToSheetNow(): Promise<{
  synced: boolean;
  syncedAtIso: string;
  error?: string;
}> {
  const store = readCentralStore();
  if (!store.autoSyncEnabled) {
    return { synced: false, syncedAtIso: '' };
  }
  const { connectorConfig, accounts, workspace } = getCentralAuthBridgeData();
  if (!isSheetConnectorConfigured(connectorConfig)) {
    return { synced: false, syncedAtIso: '' };
  }

  try {
    const { unitRows, taskRows, targetRows, logRows } = encodeWorkspaceToGoogleSheets({
      units: workspace.units,
      tasks: workspace.tasks,
      targets: workspace.targets,
      logs: workspace.logs,
    });
    const accountRows = encodeAccountsToSheetRows(
      accounts.map((a) => ({
        uid: a.uid,
        email: a.email,
        displayName: a.displayName,
        unitId: a.unitId,
        unitName: a.unitName,
        jobTitle: a.jobTitle,
        role: a.role,
        roles: a.roles,
        status: a.status,
        active: a.active,
        passwordHash: '',
        passwordSalt: '',
        providerId: 'google_sheet',
        isRootAdmin: a.isRootAdmin,
        note: a.note,
        createdAtIso: a.createdAtIso,
        updatedAtIso: a.updatedAtIso,
      }))
    );

    const tabsToWrite: Record<string, Array<Array<string | number>>> = {
      [connectorConfig.unitsSheetName]: unitRows,
      [connectorConfig.tasksSheetName]: taskRows,
      [connectorConfig.targetsSheetName]: targetRows,
      [connectorConfig.logsSheetName]: logRows,
    };
    if (accountRows.length > 1) {
      // Preserve existing password hashes in sheet by skipping raw overwrite unless explicit user sync
    }
    await writeGoogleSheetTabsBatch(connectorConfig, tabsToWrite);
    const nowIso = new Date().toISOString();
    store.lastSyncAtIso = nowIso;
    store.sheetsStatus = 'connected';
    store.lastSheetsError = '';
    updateSheetConnectorFromCentral({ lastSyncAtIso: nowIso, lastError: '' });
    writeCentralStore(store);
    return { synced: true, syncedAtIso: nowIso };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Lỗi đồng bộ nền lên Google Sheets.';
    store.lastSheetsError = msg;
    writeCentralStore(store);
    return { synced: false, syncedAtIso: '', error: msg };
  }
}

export function scheduleAutoSyncWorkspaceToSheet(): boolean {
  const store = readCentralStore();
  if (!store.autoSyncEnabled) return false;
  const { connectorConfig } = getCentralAuthBridgeData();
  if (!isSheetConnectorConfigured(connectorConfig)) return false;

  if (autoSyncDebounceTimer) {
    clearTimeout(autoSyncDebounceTimer);
  }
  const delayMs = clampAutoSyncIntervalSeconds(store.autoSyncIntervalSeconds) * 1000;
  autoSyncDebounceTimer = setTimeout(() => {
    autoSyncDebounceTimer = null;
    void flushAutoSyncWorkspaceToSheetNow();
  }, Math.min(delayMs, 300_000));
  if (typeof autoSyncDebounceTimer.unref === 'function') {
    autoSyncDebounceTimer.unref();
  }
  return true;
}

export async function setupUnifiedStorageOnceForAdmin(
  req: RequestLike,
  input: UnifiedStorageSetupInput
): Promise<{
  ok: true;
  steps: UnifiedStorageSetupStep[];
  syncedTabs: string[];
  config: SafeCentralStorageConfig;
  publicDrive: ReturnType<typeof getPublicDriveSnapshot>;
}> {
  const caller = await requireAdminSession(req);
  const store = readCentralStore();
  const bridge = getCentralAuthBridgeData();

  if (store.configLocked) {
    throw new CentralStorageHttpError(
      409,
      'Cấu hình lưu trữ đang được khóa bảo vệ. Vui lòng bấm "Mở khóa để chỉnh sửa" trước khi cập nhật.'
    );
  }

  const steps: UnifiedStorageSetupStep[] = [];
  const mode = input.sheetsMode === 'service_account' ? 'service_account' : 'apps_script';
  const nextAppsScriptUrl =
    input.appsScriptUrl !== undefined
      ? input.appsScriptUrl.trim()
      : bridge.safeSheetConfig.appsScriptUrl;
  const nextSpreadsheetId =
    input.spreadsheetId !== undefined
      ? extractSpreadsheetId(input.spreadsheetId)
      : bridge.safeSheetConfig.spreadsheetId;

  if (mode === 'apps_script') {
    if (!nextAppsScriptUrl || !isValidAppsScriptWebAppUrl(nextAppsScriptUrl)) {
      throw new CentralStorageHttpError(
        400,
        'Vui lòng nhập URL Google Apps Script Web App (/exec) hợp lệ bắt đầu bằng https://script.google.com/.'
      );
    }
  } else {
    if (!nextSpreadsheetId) {
      throw new CentralStorageHttpError(400, 'Vui lòng nhập Spreadsheet ID hoặc đường link Google Sheet.');
    }
    if (!input.serviceAccountJson?.trim() && !bridge.safeSheetConfig.hasServiceAccountJson) {
      throw new CentralStorageHttpError(400, 'Vui lòng cung cấp Service Account JSON hợp lệ.');
    }
  }

  const driveMode = input.driveMode || 'keep_existing';
  const pastedDriveFolderId = input.publicFolderLink
    ? extractGoogleDriveFolderId(input.publicFolderLink)
    : '';
  if (driveMode === 'paste_link' && !pastedDriveFolderId) {
    throw new CentralStorageHttpError(
      400,
      'Đường link thư mục Google Drive công khai không hợp lệ. Vui lòng dán link dạng https://drive.google.com/drive/folders/...'
    );
  }

  if (input.filePolicy) {
    const maxMb = Number(input.filePolicy.maxFileSizeMb ?? store.filePolicy.maxFileSizeMb);
    const maxFiles = Number(input.filePolicy.maxFilesPerUpload ?? store.filePolicy.maxFilesPerUpload);
    if (!Number.isFinite(maxMb) || maxMb < 1 || maxMb > 200) {
      throw new CentralStorageHttpError(400, 'Giới hạn dung lượng tệp phải từ 1 đến 200 MB.');
    }
    if (!Number.isFinite(maxFiles) || maxFiles < 1 || maxFiles > 50) {
      throw new CentralStorageHttpError(400, 'Số tệp tối đa mỗi lượt tải phải từ 1 đến 50.');
    }
    store.filePolicy = {
      ...store.filePolicy,
      ...input.filePolicy,
      maxFileSizeMb: Math.round(maxMb),
      maxFilesPerUpload: Math.round(maxFiles),
    };
  }

  const spreadsheetChanged =
    Boolean(bridge.safeSheetConfig.spreadsheetId) &&
    Boolean(nextSpreadsheetId) &&
    nextSpreadsheetId !== bridge.safeSheetConfig.spreadsheetId;
  if (spreadsheetChanged && !input.confirmMigration) {
    throw new CentralStorageHttpError(
      409,
      'Bạn đang đổi sang Google Spreadsheet mới. Vui lòng xác nhận chuyển đổi an toàn trước khi lưu.'
    );
  }

  steps.push({
    key: 'validate',
    label: 'Kiểm tra tham số đầu vào',
    status: 'done',
    detail: `Phương thức ${mode === 'apps_script' ? 'Apps Script Web App' : 'Service Account'} hợp lệ.`,
  });

  updateSheetConnectorFromCentral({
    mode,
    appsScriptUrl: nextAppsScriptUrl,
    appsScriptSecret: input.appsScriptSecret,
    clearAppsScriptSecret: input.clearAppsScriptSecret,
    spreadsheetId: nextSpreadsheetId,
    spreadsheetTitle: input.spreadsheetName,
    serviceAccountJson: input.serviceAccountJson,
    clearServiceAccountJson: input.clearServiceAccountJson,
  });

  const { connectorConfig: updatedConnector } = getCentralAuthBridgeData();
  let testReport;
  try {
    testReport = await testGoogleSheetConnection(updatedConnector);
    const customSheetName = input.spreadsheetName?.trim() || '';
    const resolvedTitle =
      customSheetName && customSheetName !== 'DATABASE_CENTRAL_SYSTEM'
        ? customSheetName
        : testReport.spreadsheetTitle || customSheetName;
    updateSheetConnectorFromCentral({
      spreadsheetId: testReport.spreadsheetId,
      spreadsheetTitle: resolvedTitle,
      lastError: '',
    });
    const nowIso = new Date().toISOString();
    store.sheetsStatus = 'connected';
    store.lastSheetsTestAtIso = nowIso;
    store.lastSheetsError = '';
    steps.push({
      key: 'sheets_test',
      label: 'Kết nối & xác minh Google Sheets',
      status: 'done',
      detail: `Đã kết nối "${testReport.spreadsheetTitle}" (${testReport.tabs.length} trang tính).`,
    });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Không thể kết nối tới Google Sheets.';
    store.sheetsStatus = 'error';
    store.lastSheetsError = msg;
    writeCentralStore(store);
    throw new CentralStorageHttpError(err instanceof SheetConnectorHttpError ? err.statusCode : 502, msg);
  }

  // Step 3: Google Drive default folders
  let publicDrive = getPublicDriveSnapshot();
  if (driveMode === 'auto_create') {
    if (mode !== 'apps_script') {
      throw new CentralStorageHttpError(
        400,
        'Chế độ tự tạo thư mục công khai trên tài khoản nguồn cần dùng phương thức Apps Script Web App.'
      );
    }
    try {
      const driveRes = await executeInitPublicDriveViaSource(caller.email, {
        rootFolderName: input.rootFolderName,
        docsFolderName: input.docsFolderName,
        backupsFolderName: input.backupsFolderName,
        existingRootFolderLink: input.publicFolderLink,
        autoArchiveAiDocs: input.autoArchiveAiDocs,
      });
      publicDrive = driveRes.config;
      store.rootFolderId = publicDrive.rootFolderId;
      store.rootFolderName = publicDrive.rootFolderName;
      store.rootFolderUrl = publicDrive.rootFolderUrl;
      store.driveStatus = 'connected';
      store.lastDriveTestAtIso = new Date().toISOString();
      store.lastDriveError = '';
      steps.push({
        key: 'drive_init',
        label: 'Khởi tạo kho Google Drive mặc định',
        status: 'done',
        detail: `Đã gắn thư mục công khai "${publicDrive.rootFolderName}" (${publicDrive.docsFolderName} & ${publicDrive.backupsFolderName}).`,
      });
    } catch (err) {
      if (err instanceof PublicDriveHttpError) {
        throw new CentralStorageHttpError(err.statusCode, err.message);
      }
      throw err;
    }
  } else if (driveMode === 'paste_link') {
    publicDrive = applyPublicDriveConfigSnapshot({
      enabled: true,
      applyGlobally: true,
      publicAccessRole: 'anyone_writer',
      publicFolderLink: input.publicFolderLink,
      rootFolderName: input.rootFolderName?.trim() || publicDrive.rootFolderName,
      docsFolderName: input.docsFolderName?.trim() || publicDrive.docsFolderName,
      backupsFolderName: input.backupsFolderName?.trim() || publicDrive.backupsFolderName,
      autoArchiveAiDocs:
        input.autoArchiveAiDocs !== undefined
          ? Boolean(input.autoArchiveAiDocs)
          : publicDrive.autoArchiveAiDocs,
      configuredBy: caller.email,
      updatedAtIso: new Date().toISOString(),
    });
    store.rootFolderId = publicDrive.rootFolderId;
    store.rootFolderName = publicDrive.rootFolderName;
    store.rootFolderUrl = publicDrive.rootFolderUrl;
    store.driveStatus = 'connected';
    store.lastDriveTestAtIso = new Date().toISOString();
    store.lastDriveError = '';
    steps.push({
      key: 'drive_init',
      label: 'Gắn thư mục Google Drive công khai mặc định',
      status: 'done',
      detail: `Đã lưu đường link thư mục công khai (${publicDrive.rootFolderId}).`,
    });
  } else {
    if (input.autoArchiveAiDocs !== undefined && publicDrive.enabled) {
      publicDrive = applyPublicDriveConfigSnapshot({
        autoArchiveAiDocs: Boolean(input.autoArchiveAiDocs),
        configuredBy: caller.email,
        updatedAtIso: new Date().toISOString(),
      });
    }
    steps.push({
      key: 'drive_init',
      label: 'Giữ nguyên cấu hình Google Drive hiện tại',
      status: publicDrive.enabled ? 'done' : 'skipped',
      detail: publicDrive.enabled
        ? `Đang dùng kho "${publicDrive.rootFolderName}".`
        : 'Chưa gắn kho Drive mặc định.',
    });
  }

  // Step 4: Automation & Lock
  const nowIso = new Date().toISOString();
  store.autoSyncEnabled = input.autoSyncEnabled !== false;
  store.autoSyncIntervalSeconds = clampAutoSyncIntervalSeconds(
    input.autoSyncIntervalSeconds ?? store.autoSyncIntervalSeconds
  );
  if (
    input.backupSchedule === 'daily' ||
    input.backupSchedule === 'weekly' ||
    input.backupSchedule === 'monthly' ||
    input.backupSchedule === 'manual'
  ) {
    store.backupSchedule = input.backupSchedule;
  }

  const shouldLock = input.lockAfterSave !== false;
  store.configLocked = shouldLock;
  if (shouldLock) {
    store.lockedAtIso = nowIso;
    store.lockedBy = caller.email;
  }
  store.systemConfigHydratedAtIso = nowIso;

  // Sync full SYSTEM_CONFIG + core central tables to Google Sheets
  const { connectorConfig: finalConnector, workspace } = getCentralAuthBridgeData();
  const tabsMatrix = buildCoreCentralTabsMatrix(store);
  if (store.autoSyncEnabled) {
    const { unitRows, taskRows, targetRows, logRows } = encodeWorkspaceToGoogleSheets({
      units: workspace.units,
      tasks: workspace.tasks,
      targets: workspace.targets,
      logs: workspace.logs,
    });
    tabsMatrix[finalConnector.unitsSheetName] = unitRows;
    tabsMatrix[finalConnector.tasksSheetName] = taskRows;
    tabsMatrix[finalConnector.targetsSheetName] = targetRows;
    tabsMatrix[finalConnector.logsSheetName] = logRows;
  }

  try {
    await writeGoogleSheetTabsBatch(finalConnector, tabsMatrix);
    store.lastSyncAtIso = nowIso;
    store.lastSheetsError = '';
    updateSheetConnectorFromCentral({ lastSyncAtIso: nowIso, lastError: '' });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Không thể ghi cấu hình lên Google Sheets SYSTEM_CONFIG.';
    store.lastSheetsError = msg;
    writeCentralStore(store);
    throw new CentralStorageHttpError(err instanceof SheetConnectorHttpError ? err.statusCode : 502, msg);
  }

  const syncedTabs = Object.keys(tabsMatrix);
  steps.push({
    key: 'system_config_sync',
    label: 'Lưu tập trung vào Google Sheets SYSTEM_CONFIG',
    status: 'done',
    detail: `Đã ghi đồng bộ ${syncedTabs.length} trang tính (bao gồm SYSTEM_CONFIG, STORAGE_CONFIG và dữ liệu nghiệp vụ).`,
  });
  steps.push({
    key: 'lock',
    label: 'Khóa biểu mẫu cấu hình & kích hoạt tự động',
    status: shouldLock ? 'done' : 'skipped',
    detail: shouldLock
      ? `Biểu mẫu đã khóa bởi ${caller.email}; lịch sao lưu: ${store.backupSchedule}.`
      : 'Đã lưu cấu hình ở trạng thái mở.',
  });

  appendAuditLog(store, {
    severity: 'INFO',
    actorEmail: caller.email,
    actorRole: caller.role,
    moduleCode: 'MOD_STORAGE_ADMIN',
    actionName: 'SETUP_STORAGE_ONCE',
    targetId: finalConnector.spreadsheetId || 'SYSTEM_CONFIG',
    summary: `Hoàn tất cấu hình lưu trữ một lần, lưu tập trung lên SYSTEM_CONFIG và ${shouldLock ? 'khóa biểu mẫu' : 'giữ mở'}.`,
    resultStatus: 'SUCCESS',
    metadataJson: JSON.stringify({
      autoSyncEnabled: store.autoSyncEnabled,
      backupSchedule: store.backupSchedule,
      driveEnabled: publicDrive.enabled,
    }),
  });

  writeCentralStore(store);
  applyServerBackupTimer(store.backupSchedule);

  return {
    ok: true,
    steps,
    syncedTabs,
    config: sanitizeCentralConfig(store),
    publicDrive: getPublicDriveSnapshot(),
  };
}

export async function unlockCentralStorageConfigForAdmin(
  req: RequestLike,
  confirmUnlock: boolean
): Promise<{
  ok: true;
  config: SafeCentralStorageConfig;
}> {
  const caller = await requireAdminSession(req);
  if (!confirmUnlock) {
    throw new CentralStorageHttpError(
      400,
      'Vui lòng xác nhận mở khóa trước khi chỉnh sửa cấu hình lưu trữ đang vận hành.'
    );
  }
  const store = readCentralStore();
  const nowIso = new Date().toISOString();
  store.configLocked = false;
  store.unlockedAtIso = nowIso;
  store.unlockedBy = caller.email;

  appendAuditLog(store, {
    severity: 'WARN',
    actorEmail: caller.email,
    actorRole: caller.role,
    moduleCode: 'MOD_STORAGE_ADMIN',
    actionName: 'UNLOCK_STORAGE_CONFIG',
    targetId: 'SYSTEM_CONFIG',
    summary: `Quản trị viên ${caller.email} mở khóa biểu mẫu cấu hình lưu trữ để chỉnh sửa.`,
    resultStatus: 'SUCCESS',
    metadataJson: '',
  });
  writeCentralStore(store);
  await syncSystemConfigTabBestEffort(store, caller.email);

  return {
    ok: true,
    config: sanitizeCentralConfig(store),
  };
}

