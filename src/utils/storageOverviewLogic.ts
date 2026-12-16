import type {
  CentralConnectionStatus,
  CentralStorageOverview,
  SafeCentralStorageConfig,
} from '../types/centralStorage';
import type { GoogleDriveStorageConfig } from '../types/domain';
import { buildDriveFolderUrl } from './driveConnectionLogic';
import type { PublicDriveDefaultConfig } from './publicDriveLogic';

export interface QuickSheetBarVisibilityInput {
  isCloudActive: boolean;
  isAdmin: boolean;
  isAccountActive: boolean;
  activeSection: string;
  activeConfigTab: string;
}

/**
 * Hides the top quick Google Sheet sync strip when the admin is already inside
 * the dedicated "Quản lý lưu trữ" tab of System Configuration to avoid duplicate
 * connection banners and actions.
 */
export function shouldShowQuickSheetBar(input: QuickSheetBarVisibilityInput): boolean {
  if (!input.isCloudActive || !input.isAdmin || !input.isAccountActive) {
    return false;
  }
  if (input.activeSection === 'cau-hinh' && input.activeConfigTab === 'storage') {
    return false;
  }
  return true;
}

export type BrowserDriveConnectionState = 'connected' | 'linked_idle' | 'disconnected';

export interface StorageOverviewMetric {
  id: 'sheets' | 'work' | 'directory' | 'drive_tree';
  label: string;
  value: string;
  hint: string;
}

export interface StorageDatasetBreakdownRow {
  id: 'tasks' | 'targets' | 'units' | 'users';
  label: string;
  count: number;
  sharePercent: number;
}

export interface StorageOverviewSummary {
  sheets: {
    status: CentralConnectionStatus;
    spreadsheetName: string;
    spreadsheetId: string;
    spreadsheetUrl: string;
    modeLabel: string;
    lastSyncAtIso: string;
    totalSheets: number;
    totalRecords: number;
  };
  drive: {
    status: BrowserDriveConnectionState;
    statusLabel: string;
    email: string;
    rootFolderName: string;
    docsFolderName: string;
    backupsFolderName: string;
    rootFolderUrl: string;
    readyFoldersCount: number;
    totalFoldersCount: number;
    lastBackupFileName: string;
    lastSyncAtIso: string;
  };
  metrics: StorageOverviewMetric[];
  datasetRows: StorageDatasetBreakdownRow[];
  totalWorkspaceItems: number;
}

export interface BuildStorageOverviewInput {
  config: SafeCentralStorageConfig | null;
  overview: CentralStorageOverview | null;
  storageConfig: { googleDrive?: Partial<GoogleDriveStorageConfig> } | null;
  publicDriveConfig?: PublicDriveDefaultConfig | null;
  driveTokenReady: boolean;
  driveConnectedEmail?: string;
  tasksCount: number;
  targetsCount: number;
  unitsCount: number;
  usersCount: number;
  sheetsDriveLastSyncedAtIso?: string;
}

function formatSheetsModeLabel(mode?: string): string {
  if (mode === 'service_account') return 'Service Account';
  if (mode === 'apps_script') return 'Apps Script Web App';
  return 'Chưa cấu hình';
}

export function buildStorageOverviewSummary(
  input: BuildStorageOverviewInput
): StorageOverviewSummary {
  const sheetsStatus: CentralConnectionStatus =
    input.overview?.sheetsStatus ?? input.config?.sheetsStatus ?? 'disconnected';
  const spreadsheetName =
    input.overview?.spreadsheetName || input.config?.spreadsheetName || '';
  const spreadsheetId = input.overview?.spreadsheetId || input.config?.spreadsheetId || '';
  const spreadsheetUrl =
    input.overview?.spreadsheetUrl ||
    (spreadsheetId ? `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit` : '');
  const totalSheets = input.overview?.totalSheets ?? 0;
  const totalRecords = input.overview?.totalRecords ?? 0;
  const lastSyncAtIso =
    input.sheetsDriveLastSyncedAtIso ||
    input.overview?.lastSyncAtIso ||
    input.config?.lastSheetsTestAtIso ||
    '';

  const gd = input.storageConfig?.googleDrive;
  const pub = input.publicDriveConfig;
  const rootFolderId = pub?.rootFolderId?.trim() || gd?.rootFolderId?.trim() || '';
  const docsFolderId = pub?.docsFolderId?.trim() || gd?.docsFolderId?.trim() || '';
  const backupsFolderId = pub?.backupsFolderId?.trim() || gd?.backupsFolderId?.trim() || '';
  const readyFoldersCount = [rootFolderId, docsFolderId, backupsFolderId].filter(Boolean).length;

  const rootFolderName =
    pub?.rootFolderName?.trim() || gd?.rootFolderName?.trim() || 'HuongLap_LuuTru';
  const docsFolderName =
    pub?.docsFolderName?.trim() || gd?.docsFolderName?.trim() || 'Van_ban_nguon';
  const backupsFolderName =
    pub?.backupsFolderName?.trim() || gd?.backupsFolderName?.trim() || 'Sao_luu_JSON';
  const linkedEmail = (
    pub?.sourceAccountEmail ||
    input.driveConnectedEmail ||
    gd?.linkedAccountEmail ||
    ''
  ).trim();

  let driveStatus: BrowserDriveConnectionState = 'disconnected';
  let driveStatusLabel = 'Chưa thiết lập';
  if (pub?.enabled && rootFolderId) {
    driveStatus = 'connected';
    driveStatusLabel = pub.bridgeReady
      ? 'Công khai · Mặc định toàn hệ thống'
      : 'Công khai theo link · Mặc định';
  } else if (input.driveTokenReady) {
    driveStatus = 'connected';
    driveStatusLabel = 'Đang kết nối';
  } else if (linkedEmail || readyFoldersCount > 0) {
    driveStatus = 'linked_idle';
    driveStatusLabel = 'Cần kết nối lại phiên';
  }

  const lastBackupFileName = gd?.lastBackupFileName?.trim() || '';
  const driveLastSyncAtIso = pub?.lastUploadAtIso || pub?.updatedAtIso || gd?.lastSyncAtIso?.trim() || '';

  const tasksCount = Math.max(0, Math.floor(input.tasksCount));
  const targetsCount = Math.max(0, Math.floor(input.targetsCount));
  const unitsCount = Math.max(0, Math.floor(input.unitsCount));
  const usersCount = Math.max(0, Math.floor(input.usersCount));
  const totalWorkspaceItems = tasksCount + targetsCount + unitsCount + usersCount;

  const toPercent = (count: number) =>
    totalWorkspaceItems > 0 ? Math.round((count / totalWorkspaceItems) * 100) : 0;

  const datasetRows: StorageDatasetBreakdownRow[] = [
    { id: 'tasks', label: 'Nhiệm vụ theo dõi', count: tasksCount, sharePercent: toPercent(tasksCount) },
    { id: 'targets', label: 'Chỉ tiêu kế hoạch', count: targetsCount, sharePercent: toPercent(targetsCount) },
    { id: 'units', label: 'Đơn vị & Chi bộ', count: unitsCount, sharePercent: toPercent(unitsCount) },
    { id: 'users', label: 'Tài khoản hệ thống', count: usersCount, sharePercent: toPercent(usersCount) },
  ];

  const metrics: StorageOverviewMetric[] = [
    {
      id: 'sheets',
      label: 'Trang tính đồng bộ',
      value: String(totalSheets),
      hint: totalRecords > 0 ? `${totalRecords} bản ghi trên Sheet` : 'Sẵn sàng đồng bộ',
    },
    {
      id: 'work',
      label: 'Nhiệm vụ & Chỉ tiêu',
      value: String(tasksCount + targetsCount),
      hint: `${tasksCount} nhiệm vụ · ${targetsCount} chỉ tiêu`,
    },
    {
      id: 'directory',
      label: 'Đơn vị & Tài khoản',
      value: String(unitsCount + usersCount),
      hint: `${unitsCount} đơn vị · ${usersCount} tài khoản`,
    },
    {
      id: 'drive_tree',
      label: 'Cây thư mục Drive',
      value: `${readyFoldersCount}/3`,
      hint: lastBackupFileName
        ? `Sao lưu: ${lastBackupFileName}`
        : readyFoldersCount === 3
          ? 'Tài liệu & Sao lưu sẵn sàng'
          : 'Chưa khởi tạo đủ 3 thư mục',
    },
  ];

  return {
    sheets: {
      status: sheetsStatus,
      spreadsheetName,
      spreadsheetId,
      spreadsheetUrl,
      modeLabel: formatSheetsModeLabel(input.config?.sheetsMode),
      lastSyncAtIso,
      totalSheets,
      totalRecords,
    },
    drive: {
      status: driveStatus,
      statusLabel: driveStatusLabel,
      email: linkedEmail,
      rootFolderName,
      docsFolderName,
      backupsFolderName,
      rootFolderUrl: pub?.docsFolderUrl || pub?.rootFolderUrl || buildDriveFolderUrl(rootFolderId),
      readyFoldersCount,
      totalFoldersCount: 3,
      lastBackupFileName,
      lastSyncAtIso: driveLastSyncAtIso,
    },
    metrics,
    datasetRows,
    totalWorkspaceItems,
  };
}
