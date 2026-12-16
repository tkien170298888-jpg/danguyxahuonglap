import { useEffect, useState } from 'react';
import {
  FileSpreadsheet,
  FolderOpen,
  LayoutDashboard,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import type {
  CentralStorageOverview,
  SafeCentralStorageConfig,
} from '../../types/centralStorage';
import type {
  ActivityLogItem,
  StorageConfigRecord,
  TargetItem,
  TaskItem,
  UnitConfig,
} from '../../types/domain';
import type { AuthAccountSession } from '../../services/sheetAuthClient';
import { fetchCentralOverviewApi } from '../../services/centralStorageClient';
import { fetchPublicDriveConfigApi } from '../../services/publicDriveClient';
import type { EditableStorageConfig } from '../../utils/storageConfig';
import type { PublicDriveDefaultConfig } from '../../utils/publicDriveLogic';
import type { WorkspaceDataset } from '../../utils/sheetsCodec';
import type { WorkspaceStorageMode } from '../../utils/workspaceLocalStore';
import { formatUserFacingError } from '../../utils/errorFormat';
import { SectionCard } from '../InteractiveCard';
import { OverviewTab } from './OverviewTab';
import { UnifiedStorageSetupCard } from './UnifiedStorageSetupCard';
import { SheetsConnectionTab } from './SheetsConnectionTab';
import { DriveConnectionTab } from './DriveConnectionTab';
import type { CentralDirectoryUserSummary } from './BackupUsersLogsTabs';

export type CentralAdminTab = 'overview' | 'sheets' | 'drive';

interface CentralStorageAdminDashboardProps {
  config: StorageConfigRecord | null;
  units: UnitConfig[];
  users?: CentralDirectoryUserSummary[];
  tasks: TaskItem[];
  targets: TargetItem[];
  logs: ActivityLogItem[];
  isAdmin: boolean;
  isCloudActive: boolean;
  authUser: AuthAccountSession | null;
  actorEmail: string;
  storageMode?: WorkspaceStorageMode;
  sheetsDriveDirtyCount?: number;
  sheetsDriveLastSourceLabel?: string;
  sheetsDriveLastSyncedAtIso?: string;
  driveTokenReady?: boolean;
  driveConnectedEmail?: string;
  driveConnecting?: boolean;
  publicDriveConfig?: PublicDriveDefaultConfig | null;
  onPublicDriveConfigUpdated?: (next: PublicDriveDefaultConfig) => void;
  onConnectGoogleDrive?: (options?: { forceAccountPicker?: boolean }) => Promise<boolean>;
  onDisconnectGoogleDrive?: () => Promise<void>;
  onSaveConfig: (
    nextConfig: EditableStorageConfig,
    logSummary?: string
  ) => Promise<void> | void;
  onChangeStorageMode?: (mode: WorkspaceStorageMode) => void;
  onRefreshUsersFromServer?: () => Promise<void> | void;
  onWorkspaceSyncedFromSheet?: (
    dataset: WorkspaceDataset & { sourceLabel: string; syncedAtIso: string }
  ) => void;
  onOpenUserDirectory?: () => void;
  onNotify?: (message: string) => void;
}

const ADMIN_TABS: Array<{
  id: CentralAdminTab;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'overview', label: '1. Cấu hình 1 lần & Tổng quan', icon: LayoutDashboard },
  { id: 'sheets', label: '2. Google Sheets', icon: FileSpreadsheet },
  { id: 'drive', label: '3. Google Drive', icon: FolderOpen },
];

export function CentralStorageAdminDashboard(props: CentralStorageAdminDashboardProps) {
  const {
    config,
    isAdmin,
    isCloudActive,
    authUser,
    actorEmail,
    units,
    users = [],
    tasks,
    targets,
    logs,
    sheetsDriveLastSyncedAtIso = '',
    driveTokenReady = false,
    driveConnectedEmail = '',
    driveConnecting = false,
    publicDriveConfig = null,
    onPublicDriveConfigUpdated,
    onConnectGoogleDrive,
    onDisconnectGoogleDrive,
    onSaveConfig,
    onRefreshUsersFromServer,
    onWorkspaceSyncedFromSheet,
    onNotify,
  } = props;

  const [activeTab, setActiveTab] = useState<CentralAdminTab>('overview');
  const [centralConfig, setCentralConfig] = useState<SafeCentralStorageConfig | null>(null);
  const [overview, setOverview] = useState<CentralStorageOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadCentralState = async () => {
    if (!isAdmin || !isCloudActive || !authUser) return;
    setLoading(true);
    setLoadError(null);
    try {
      const [res, driveRes] = await Promise.all([
        fetchCentralOverviewApi(),
        fetchPublicDriveConfigApi().catch(() => null),
      ]);
      setCentralConfig(res.config);
      setOverview(res.overview);
      if (driveRes?.config) {
        onPublicDriveConfigUpdated?.(driveRes.config);
      }
    } catch (err) {
      setLoadError(
        formatUserFacingError(err, 'Không thể tải trạng thái quản trị lưu trữ.')
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadCentralState();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, isCloudActive, authUser?.uid]);

  if (!isAdmin) {
    return (
      <SectionCard accent="crimson" className="p-8 text-center space-y-2">
        <Lock className="w-8 h-8 text-[#991B1B] mx-auto" aria-hidden="true" />
        <h2 className="text-base font-extrabold text-[#09090B]">
          Phân mục dành riêng cho Quản trị viên hệ thống
        </h2>
        <p className="text-sm text-[#334155] max-w-xl mx-auto">
          Trung tâm Lưu trữ Google Sheets &amp; Google Drive chỉ mở cho Quản trị viên đã xác thực trên máy chủ.
        </p>
      </SectionCard>
    );
  }

  return (
    <div className="space-y-5">
      <SectionCard accent="crimson" className="p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#991B1B]">
              Quản trị Hệ thống / Lưu trữ
            </div>
            <h2 className="text-lg font-extrabold tracking-tight text-[#09090B] mt-0.5">
              Trung tâm Lưu trữ Google Sheets &amp; Google Drive
            </h2>
          </div>
          {actorEmail && (
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#DCE4EE] text-xs font-semibold text-[#334155] shrink-0 self-start lg:self-auto">
              <ShieldCheck className="w-4 h-4 text-[#166534]" aria-hidden="true" />
              <span>Quản trị: {actorEmail}</span>
            </div>
          )}
        </div>

        {/* Clean 3-Tab Switcher */}
        <div
          role="tablist"
          aria-label="3 mục quản lý lưu trữ"
          className="flex flex-wrap items-center gap-2 pt-1"
        >
          {ADMIN_TABS.map((tab) => {
            const Icon = tab.icon;
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                  isSelected
                    ? 'bg-[#991B1B] text-white border-[#991B1B]'
                    : 'bg-white text-[#1E293B] border-[#CBD5E1] hover:bg-[#F8FAFC]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </SectionCard>

      {loadError && (
        <div
          role="alert"
          className="p-3.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-xs font-semibold text-[#991B1B]"
        >
          {loadError}
        </div>
      )}

      {activeTab === 'overview' && (
        <div className="space-y-5">
          <UnifiedStorageSetupCard
            config={centralConfig}
            publicDriveConfig={publicDriveConfig}
            loading={loading}
            onRefresh={loadCentralState}
            onPublicDriveConfigUpdated={onPublicDriveConfigUpdated}
            onNotify={onNotify}
          />
          <OverviewTab
            config={centralConfig}
            overview={overview}
            storageConfig={config}
            publicDriveConfig={publicDriveConfig}
            driveTokenReady={driveTokenReady}
            driveConnectedEmail={driveConnectedEmail}
            tasksCount={tasks.length}
            targetsCount={targets.length}
            unitsCount={units.length}
            usersCount={users.length}
            sheetsDriveLastSyncedAtIso={sheetsDriveLastSyncedAtIso}
            loading={loading}
            onRefresh={() => void loadCentralState()}
            onNavigateTab={(t) => setActiveTab(t)}
          />
        </div>
      )}

      {activeTab === 'sheets' && (
        centralConfig ? (
          <SheetsConnectionTab
            config={centralConfig}
            units={units}
            tasks={tasks}
            targets={targets}
            logs={logs}
            onConfigUpdated={loadCentralState}
            onRefreshUsersFromServer={onRefreshUsersFromServer}
            onWorkspaceSyncedFromSheet={onWorkspaceSyncedFromSheet}
            onNotify={onNotify}
          />
        ) : (
          <div className="p-6 rounded-xl border border-[#DCE4EE] bg-white text-xs text-[#64748B]">
            Đang tải cấu hình kết nối Google Sheets…
          </div>
        )
      )}

      {activeTab === 'drive' && (
        <DriveConnectionTab
          storageConfig={config}
          publicDriveConfig={publicDriveConfig}
          configLocked={Boolean(centralConfig?.configLocked)}
          driveTokenReady={driveTokenReady}
          driveConnectedEmail={driveConnectedEmail}
          driveConnecting={driveConnecting}
          units={units}
          tasks={tasks}
          targets={targets}
          logs={logs}
          actorEmail={actorEmail}
          onConnectGoogleDrive={
            onConnectGoogleDrive ?? (async () => false)
          }
          onDisconnectGoogleDrive={
            onDisconnectGoogleDrive ?? (async () => {})
          }
          onSaveStorageConfig={onSaveConfig}
          onPublicDriveConfigUpdated={onPublicDriveConfigUpdated}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
