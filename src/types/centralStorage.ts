export type CentralConnectionStatus =
  | 'unconfigured'
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'error';

export type CentralRoleCode =
  | 'SUPER_ADMIN'
  | 'ADMIN'
  | 'MANAGER'
  | 'STAFF'
  | 'VIEWER';

export type PermissionCapabilityKey =
  | 'can_view'
  | 'can_create'
  | 'can_edit'
  | 'can_delete'
  | 'can_export'
  | 'can_upload'
  | 'can_download';

export type RecordStatus = 'ACTIVE' | 'INACTIVE' | 'DELETED';

export interface CentralRoleDefinition {
  roleCode: CentralRoleCode;
  roleName: string;
  priority: number;
  description: string;
}

export interface ModulePermissionRule {
  id: string;
  roleCode: CentralRoleCode;
  moduleCode: string;
  can_view: boolean;
  can_create: boolean;
  can_edit: boolean;
  can_delete: boolean;
  can_export: boolean;
  can_upload: boolean;
  can_download: boolean;
  updatedAtIso: string;
  updatedBy: string;
}

export interface CentralModuleDefinition {
  id: string;
  moduleCode: string;
  moduleName: string;
  sheetName: string;
  driveFolderCode: string;
  driveFolderId: string;
  icon: string;
  description: string;
  status: RecordStatus;
  recordCount: number;
  sheetReady: boolean;
  driveReady: boolean;
  lastTestedAtIso: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface FilePolicyConfig {
  maxFileSizeMb: number;
  maxFilesPerUpload: number;
  allowedExtensions: string[];
  blockedExtensions: string[];
  autoArchiveDeletedDays: number;
  publicSharingDefault: boolean;
}

export interface CentralFileMetadata {
  id: string;
  fileId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  extension: string;
  moduleCode: string;
  recordId: string;
  folderId: string;
  folderPath: string;
  driveUrl: string;
  storageLocation: 'google_drive';
  checksumSha256: string;
  uploadedBy: string;
  uploadedAtIso: string;
  archivedAtIso: string;
  status: RecordStatus;
  updatedAtIso: string;
}

export type BackupType = 'DATABASE' | 'FILES' | 'FULL' | 'CONFIG';
export type BackupScheduleFrequency = 'manual' | 'daily' | 'weekly' | 'monthly';

export interface CentralBackupRecord {
  id: string;
  backupType: BackupType;
  triggerMode: 'MANUAL' | 'SCHEDULED';
  fileId: string;
  fileName: string;
  folderId: string;
  storageLocation: 'google_drive' | 'server_vault';
  sizeBytes: number;
  recordCount: number;
  checksumSha256: string;
  status: 'SUCCESS' | 'FAILED';
  errorMessage: string;
  validatedAtIso: string;
  createdAtIso: string;
  createdBy: string;
}

export type LogSeverity = 'INFO' | 'WARN' | 'ERROR';

export interface CentralActivityLogRecord {
  id: string;
  severity: LogSeverity;
  actorEmail: string;
  actorRole: string;
  moduleCode: string;
  actionName: string;
  targetId: string;
  summary: string;
  resultStatus: 'SUCCESS' | 'DENIED' | 'FAILED';
  metadataJson: string;
  createdAtIso: string;
}

export interface DriveTreeFolderItem {
  id: string;
  name: string;
  url: string;
  updatedAtIso: string;
}

export interface DriveTreeFileItem {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  updatedAtIso: string;
}

export interface SafeCentralStorageConfig {
  schemaVersion: string;
  sheetsStatus: CentralConnectionStatus;
  driveStatus: CentralConnectionStatus;
  sheetsMode: 'apps_script' | 'service_account' | 'none';
  spreadsheetId: string;
  spreadsheetName: string;
  spreadsheetUrl: string;
  appsScriptUrl: string;
  hasAppsScriptSecret: boolean;
  hasServiceAccountJson: boolean;
  serviceAccountEmailHint: string;
  rootFolderId: string;
  rootFolderName: string;
  rootFolderUrl: string;
  driveTreeIds: {
    dataFilesId: string;
    backupRootId: string;
    databaseBackupId: string;
    fileBackupId: string;
    configBackupId: string;
    archiveId: string;
    temporaryId: string;
  };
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
  configHistory: Array<{
    changedAtIso: string;
    changedBy: string;
    changeType: string;
    previousSpreadsheetId: string;
    nextSpreadsheetId: string;
    previousRootFolderId: string;
    nextRootFolderId: string;
  }>;
}

export interface UnifiedStorageSetupStep {
  key: 'validate' | 'sheets_test' | 'drive_init' | 'system_config_sync' | 'lock';
  label: string;
  status: 'done' | 'skipped' | 'failed';
  detail: string;
}

export interface UnifiedStorageSetupInput {
  sheetsMode: 'apps_script' | 'service_account';
  appsScriptUrl?: string;
  appsScriptSecret?: string;
  clearAppsScriptSecret?: boolean;
  spreadsheetId?: string;
  spreadsheetName?: string;
  serviceAccountJson?: string;
  clearServiceAccountJson?: boolean;
  driveMode?: 'auto_create' | 'paste_link' | 'keep_existing';
  publicFolderLink?: string;
  rootFolderName?: string;
  docsFolderName?: string;
  backupsFolderName?: string;
  autoArchiveAiDocs?: boolean;
  autoSyncEnabled?: boolean;
  autoSyncIntervalSeconds?: number;
  backupSchedule?: BackupScheduleFrequency;
  filePolicy?: Partial<FilePolicyConfig>;
  lockAfterSave?: boolean;
  confirmMigration?: boolean;
}

export interface CentralStorageOverview {
  schemaVersion: string;
  sheetsStatus: CentralConnectionStatus;
  driveStatus: CentralConnectionStatus;
  spreadsheetId: string;
  spreadsheetName: string;
  spreadsheetUrl: string;
  rootFolderId: string;
  rootFolderName: string;
  rootFolderUrl: string;
  totalSheets: number;
  totalRecords: number;
  totalFiles: number;
  archivedFiles: number;
  totalStorageBytes: number;
  activeModulesCount: number;
  totalUsersCount: number;
  lastBackupAtIso: string;
  lastSyncAtIso: string;
  backupSchedule: BackupScheduleFrequency;
  autoSyncEnabled: boolean;
  autoSyncIntervalSeconds: number;
  configLocked: boolean;
  lockedAtIso: string;
  lockedBy: string;
  systemConfigHydratedAtIso: string;
  failedBackupsCount: number;
  moduleBreakdown: Array<{
    moduleCode: string;
    moduleName: string;
    sheetName: string;
    recordCount: number;
    fileCount: number;
  }>;
  fileTypeBreakdown: Array<{
    category: string;
    count: number;
    sizeBytes: number;
  }>;
  activityTimeline: Array<{
    date: string;
    info: number;
    warn: number;
    error: number;
  }>;
}

export interface SheetStructureReport {
  ok: boolean;
  spreadsheetId: string;
  spreadsheetName: string;
  schemaVersion: string;
  issues: string[];
  sheets: Array<{
    name: string;
    exists: boolean;
    rowCount: number;
    missingColumns: string[];
  }>;
}

export interface SheetTablePreview {
  sheetName: string;
  headers: string[];
  rows: Array<Record<string, unknown>>;
  total: number;
}

export interface GasBundleFile {
  fileName: string;
  category: 'gs' | 'html' | 'json';
  content: string;
}
