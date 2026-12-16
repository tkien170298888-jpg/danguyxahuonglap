import React, { useEffect, useMemo, useState } from 'react';
import { ScrollableSegmentedTrack } from './ScrollableSegmentedTrack';
import type {
  AccountStatus,
  AuthAccountSession,
  SheetAccountPublicRecord,
} from '../services/sheetAuthClient';
import type { WorkspaceDataset } from '../utils/sheetsCodec';
import {
  Activity,
  AlertCircle,
  BookOpen,
  Briefcase,
  Building2,
  Check,
  CheckCircle2,
  Database,
  Eye,
  EyeOff,
  FileSpreadsheet,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  Shield,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  ActivityLogItem,
  ADMIN_EMAIL,
  StorageConfigRecord,
  TargetItem,
  TaskItem,
  UnitCategory,
  UnitConfig,
  USER_ROLE_META,
  USER_ROLES,
  UserInviteRecord,
  UserProfileRecord,
  UserRole,
} from '../types/domain';
import { validateUnitInput, validateUserDirectoryInput } from '../utils/taskLogic';
import {
  computeUnitLinkageMap,
  formatRoleDisplayLabel,
  getPrimaryUserRole,
  getUserRoles,
  hasUserRole,
  isPartyOfficeUnit,
  isPartyOfficeUnitLeader,
  normalizeUserRoles,
  PERMISSION_MATRIX_ROWS,
  SECURITY_GUARDRAILS,
} from '../utils/permissions';
import type { EditableStorageConfig } from '../utils/storageConfig';
import type { PublicDriveDefaultConfig } from '../utils/publicDriveLogic';
import type { WorkspaceStorageMode } from '../utils/workspaceLocalStore';
import { formatUserFacingError } from '../utils/errorFormat';
import { MetricCard, SectionCard } from './InteractiveCard';
import { CentralStorageAdminDashboard } from './storage-admin/CentralStorageAdminDashboard';
import { ApiUsageMonitorPanel } from './ApiUsageMonitorPanel';
import { SystemSetupGuidePanel } from './SystemSetupGuidePanel';

export type DirectoryUserRecord = UserProfileRecord & {
  status?: AccountStatus;
  hasPassword?: boolean;
  isRootAdmin?: boolean;
  note?: string;
};

interface SystemConfigViewProps {
  units: UnitConfig[];
  users: DirectoryUserRecord[];
  invites?: UserInviteRecord[];
  tasks: TaskItem[];
  targets: TargetItem[];
  logs: ActivityLogItem[];
  isAdmin: boolean;
  isCloudActive: boolean;
  sheetConnected?: boolean;
  authUser: AuthAccountSession | null;
  currentProfile: UserProfileRecord | null;
  currentUserUid: string;
  storageConfig: StorageConfigRecord | null;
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
  initialTab?: ConfigTab;
  initialTabKey?: number;
  onActiveTabChange?: (tab: ConfigTab) => void;
  onSaveUnit: (
    payload: Omit<UnitConfig, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>,
    existingUnit: UnitConfig | null
  ) => Promise<void> | void;
  onDeleteUnit: (unit: UnitConfig) => Promise<void> | void;
  onCreateSheetUser: (payload: {
    email: string;
    displayName: string;
    password: string;
    unitId: string;
    unitName: string;
    jobTitle: string;
    role: UserRole;
    roles: UserRole[];
    status: AccountStatus;
    note?: string;
  }) => Promise<void> | void;
  onSaveUserAssignment: (
    targetUser: DirectoryUserRecord,
    updates: {
      displayName: string;
      unitId: string;
      unitName: string;
      jobTitle: string;
      role: UserRole;
      roles: UserRole[];
      status: AccountStatus;
      active: boolean;
      newPassword?: string;
    }
  ) => Promise<void> | void;
  onDeleteSheetUser?: (targetUser: DirectoryUserRecord) => Promise<void> | void;
  onSyncUsersWithSheet?: (mode: 'push' | 'pull' | 'merge') => Promise<void> | void;
  onRefreshUsersFromServer?: () => Promise<void> | void;
  onWorkspaceSyncedFromSheet?: (
    dataset: WorkspaceDataset & { sourceLabel: string; syncedAtIso: string }
  ) => void;
  onSyncUnitsAndLinks: () => Promise<void> | void;
  onQuickAssignToUnit: (unit: UnitConfig, defaultAssignee?: UserProfileRecord) => void;
  onSaveStorageConfig: (
    nextConfig: EditableStorageConfig,
    logSummary?: string
  ) => Promise<void> | void;
  onChangeStorageMode?: (mode: WorkspaceStorageMode) => void;
  onNotify?: (message: string) => void;
}

export type ConfigTab =
  | 'units'
  | 'users'
  | 'permissions'
  | 'sync'
  | 'storage'
  | 'api_usage'
  | 'guide';
type UnitFilterTab = 'all' | 'commune' | 'party_cell' | 'focal';
type UserFilterTab = 'all' | 'admin' | 'leader' | 'unit_leader' | 'member' | 'pending';

function resolveUserStatus(u: DirectoryUserRecord): AccountStatus {
  if (u.status === 'pending' || u.status === 'active' || u.status === 'locked') {
    return u.status;
  }
  return u.active ? 'active' : 'locked';
}

export function SystemConfigView({
  units,
  users,
  invites = [],
  tasks,
  targets,
  logs,
  isAdmin,
  isCloudActive,
  sheetConnected = false,
  authUser,
  currentProfile,
  currentUserUid,
  storageConfig,
  storageMode = 'sheets_drive_primary',
  sheetsDriveDirtyCount = 0,
  sheetsDriveLastSourceLabel = '',
  sheetsDriveLastSyncedAtIso = '',
  driveTokenReady = false,
  driveConnectedEmail = '',
  driveConnecting = false,
  publicDriveConfig = null,
  onPublicDriveConfigUpdated,
  onConnectGoogleDrive,
  onDisconnectGoogleDrive,
  initialTab = 'units',
  initialTabKey = 0,
  onActiveTabChange,
  onSaveUnit,
  onDeleteUnit,
  onCreateSheetUser,
  onSaveUserAssignment,
  onDeleteSheetUser,
  onSyncUsersWithSheet,
  onRefreshUsersFromServer,
  onWorkspaceSyncedFromSheet,
  onSyncUnitsAndLinks,
  onQuickAssignToUnit,
  onSaveStorageConfig,
  onChangeStorageMode,
  onNotify,
}: SystemConfigViewProps) {
  const isAdminOnlyTab = (tab: ConfigTab) => tab === 'storage' || tab === 'api_usage';

  const [activeTab, setActiveTab] = useState<ConfigTab>(
    isAdminOnlyTab(initialTab) && !isAdmin ? 'units' : initialTab
  );

  useEffect(() => {
    if (initialTabKey > 0) {
      setActiveTab(isAdminOnlyTab(initialTab) && !isAdmin ? 'units' : initialTab);
    }
  }, [initialTab, initialTabKey, isAdmin]);

  useEffect(() => {
    onActiveTabChange?.(activeTab);
  }, [activeTab, onActiveTabChange]);

  // Units tab filters & modals
  const [unitSearch, setUnitSearch] = useState('');
  const [unitFilter, setUnitFilter] = useState<UnitFilterTab>('all');
  const [editingUnit, setEditingUnit] = useState<UnitConfig | null>(null);
  const [creatingUnit, setCreatingUnit] = useState(false);
  const [confirmDeleteUnitId, setConfirmDeleteUnitId] = useState<string | null>(null);

  // Users tab filters & modals
  const [userSearch, setUserSearch] = useState('');
  const [userUnitFilter, setUserUnitFilter] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<UserFilterTab>('all');
  const [editingUser, setEditingUser] = useState<DirectoryUserRecord | null>(null);
  const [creatingUser, setCreatingUser] = useState(false);
  const [confirmDeleteUserUid, setConfirmDeleteUserUid] = useState<string | null>(null);
  const [approvingUid, setApprovingUid] = useState<string | null>(null);
  const [sheetSyncBusy, setSheetSyncBusy] = useState<'push' | 'pull' | 'merge' | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const unitLinkageMap = useMemo(
    () => computeUnitLinkageMap(units, tasks, targets, users, invites),
    [units, tasks, targets, users, invites]
  );

  const unitTaskCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of tasks) {
      const key = t.unitId || t.leadUnit;
      map.set(key, (map.get(key) ?? 0) + 1);
      if (t.unitId && t.leadUnit && t.unitId !== t.leadUnit) {
        map.set(t.leadUnit, (map.get(t.leadUnit) ?? 0) + 1);
      }
    }
    return map;
  }, [tasks]);

  const unitStaffCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const u of users) {
      if (u.unitId) map.set(u.unitId, (map.get(u.unitId) ?? 0) + 1);
    }
    return map;
  }, [users]);

  const unitSummary = useMemo(() => {
    const total = units.length;
    const commune = units.filter((u) => u.category === 'commune').length;
    const partyCell = units.filter((u) => u.category === 'party_cell').length;
    const focal = units.filter((u) => u.isFocalAgency).length;
    const active = units.filter((u) => u.active).length;
    return { total, commune, partyCell, focal, active };
  }, [units]);

  const userSummary = useMemo(() => {
    const totalUsers = users.length;
    const adminCount = users.filter((u) => hasUserRole(u, 'admin')).length;
    const leaderCount = users.filter((u) => hasUserRole(u, 'leader')).length;
    const unitLeaderCount = users.filter((u) => hasUserRole(u, 'unit_leader')).length;
    const partyOfficeLeaderCount = users.filter(
      (u) => !hasUserRole(u, 'admin') && isPartyOfficeUnitLeader(u)
    ).length;
    const specialistCount = users.filter((u) => hasUserRole(u, 'member')).length;
    const pendingCount = users.filter((u) => resolveUserStatus(u) === 'pending').length;
    const lockedCount = users.filter((u) => resolveUserStatus(u) === 'locked').length;
    return {
      totalUsers,
      adminCount,
      leaderCount,
      unitLeaderCount,
      partyOfficeLeaderCount,
      specialistCount,
      pendingCount,
      lockedCount,
    };
  }, [users]);

  const filteredUnits = useMemo<UnitConfig[]>(() => {
    const q = unitSearch.trim().toLowerCase();
    return [...units]
      .filter((u) => {
        if (unitFilter === 'commune' && u.category !== 'commune') return false;
        if (unitFilter === 'party_cell' && u.category !== 'party_cell') return false;
        if (unitFilter === 'focal' && !u.isFocalAgency) return false;
        if (q) {
          const hay = `${u.code} ${u.name} ${u.headName ?? ''} ${u.headTitle ?? ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'vi'));
  }, [units, unitFilter, unitSearch]);

  const filteredUsers = useMemo<DirectoryUserRecord[]>(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      const status = resolveUserStatus(u);
      if (userRoleFilter === 'pending') {
        if (status !== 'pending') return false;
      } else if (userRoleFilter !== 'all' && !hasUserRole(u, userRoleFilter)) {
        return false;
      }
      if (userUnitFilter && u.unitId !== userUnitFilter) return false;
      if (q) {
        const hay = `${u.displayName} ${u.email} ${u.unitName} ${u.jobTitle}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [users, userSearch, userUnitFilter, userRoleFilter]);

  const syncMetrics = useMemo(() => {
    const unitIds = new Set(units.map((u) => u.id));
    const unitNames = new Set(units.map((u) => u.name));
    const linkedTasks = tasks.filter((t) => t.unitId && unitIds.has(t.unitId)).length;
    const unlinkedTasks = tasks.length - linkedTasks;
    const linkedTargets = targets.filter((tg) => tg.unitId && unitIds.has(tg.unitId)).length;
    const unlinkedTargets = targets.length - linkedTargets;
    const assignedUsers = users.filter((u) => u.unitId && unitIds.has(u.unitId)).length;
    const orphanTasks = tasks.filter((t) => !t.unitId && !unitNames.has(t.leadUnit)).length;
    return {
      linkedTasks,
      unlinkedTasks,
      linkedTargets,
      unlinkedTargets,
      assignedUsers,
      orphanTasks,
    };
  }, [units, tasks, targets, users]);

  const handleRunSync = async () => {
    setActionError(null);
    setSyncing(true);
    try {
      await onSyncUnitsAndLinks();
    } catch (err) {
      setActionError(
        formatUserFacingError(err, 'Không thể đồng bộ dữ liệu cấu hình. Vui lòng thử lại.')
      );
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header + Segmented Navigation */}
      <header className="relative overflow-hidden executive-hero-panel p-6 space-y-5">
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-[3.5px] bg-gradient-to-r from-[#991B1B] via-[#DC2626] to-[#F59E0B]"
        />
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-[#09090B]">
              Cấu hình Đơn vị &amp; Quản lý Người dùng
            </h1>
            <p className="text-[13.5px] font-medium text-[#334155] mt-1">
              Quản trị danh mục đơn vị cấp xã, tổ chức cơ sở Đảng, phân công cán bộ và đồng bộ trực tiếp vào quy trình giao việc, cập nhật tiến độ.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
            <span
              className={`px-2.5 py-1 rounded-md border ${
                sheetConnected
                  ? 'bg-[#F0FDF4] border-[#B8E9C8] text-[#166534]'
                  : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#09090B]'
              }`}
            >
              {sheetConnected
                ? 'Đồng bộ Google Sheet (Tai_khoan)'
                : isCloudActive
                ? 'Lưu trữ máy chủ (Chưa nối Sheet)'
                : 'Chế độ khách'}
            </span>
            <span
              className={`px-2.5 py-1 rounded-md border ${
                isAdmin
                  ? 'bg-[#FFF5F5] border-[#F3C6C6] text-[#991B1B]'
                  : 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1E40AF]'
              }`}
            >
              {isAdmin
                ? !hasUserRole(currentProfile, 'admin') &&
                  hasUserRole(currentProfile, 'unit_leader') &&
                  isPartyOfficeUnit(currentProfile?.unitId, currentProfile?.unitName)
                  ? 'Lãnh đạo VP Đảng ủy (Quyền tương đương Quản trị)'
                  : 'Quyền Quản trị viên (Giao việc & Cấu hình)'
                : 'Chế độ chỉ đọc phạm vi đơn vị'}
            </span>
          </div>
        </div>

        {/* Role & Unit Context Banner (Cloud non-admin view) */}
        {isCloudActive && !isAdmin && (
          <div className="p-4 bg-[#F8FAFC] border border-[#DCE4EE] rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-sm font-bold text-[#09090B]">
                {currentProfile?.unitName
                  ? `Tài khoản của bạn thuộc đơn vị: ${currentProfile.unitName}`
                  : 'Tài khoản của bạn chưa được Quản trị viên gán vào đơn vị'}
              </div>
              <p className="text-[13px] text-[#334155] mt-0.5">
                {currentProfile?.unitName
                  ? 'Bạn có thể xem toàn bộ nhiệm vụ được giao cho đơn vị mình và cập nhật trạng thái, tỷ lệ hoàn thành, kết quả thực hiện trên các nhiệm vụ chưa đóng.'
                  : 'Vui lòng liên hệ Quản trị viên Văn phòng Đảng ủy để được phân công vào đơn vị trước khi tiếp nhận nhiệm vụ.'}
              </p>
            </div>
            {currentProfile?.jobTitle && (
              <div className="text-[13px] font-semibold text-[#1E293B] whitespace-nowrap">
                {currentProfile.jobTitle}
              </div>
            )}
          </div>
        )}

        {/* 6-Tab Switcher — wrapped so every tab stays visible without horizontal clipping */}
        <div
          role="tablist"
          aria-label="Phân mục cấu hình hệ thống"
          className="segmented-3d flex flex-wrap items-center gap-1 w-full"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'units'}
            onClick={() => setActiveTab('units')}
            className={`segmented-3d-btn inline-flex items-center gap-2 px-4 py-1.5 text-sm whitespace-nowrap ${
              activeTab === 'units'
                ? 'segmented-3d-btn-active'
                : 'segmented-3d-btn-idle'
            }`}
          >
            <Building2 className="w-4 h-4" aria-hidden="true" />
            <span>Đơn vị &amp; Chi bộ</span>
            <span className="font-mono tabular-nums">{units.length}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'users'}
            onClick={() => setActiveTab('users')}
            className={`segmented-3d-btn inline-flex items-center gap-2 px-4 py-1.5 text-sm whitespace-nowrap ${
              activeTab === 'users'
                ? 'segmented-3d-btn-active'
                : 'segmented-3d-btn-idle'
            }`}
          >
            <Users className="w-4 h-4" aria-hidden="true" />
            <span>Người dùng &amp; Phân quyền</span>
            <span className="font-mono tabular-nums">{users.length}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'permissions'}
            onClick={() => setActiveTab('permissions')}
            className={`segmented-3d-btn inline-flex items-center gap-2 px-4 py-1.5 text-sm whitespace-nowrap ${
              activeTab === 'permissions'
                ? 'segmented-3d-btn-active'
                : 'segmented-3d-btn-idle'
            }`}
          >
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            <span>Ma trận phân quyền</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'sync'}
            onClick={() => setActiveTab('sync')}
            className={`segmented-3d-btn inline-flex items-center gap-2 px-4 py-1.5 text-sm whitespace-nowrap ${
              activeTab === 'sync'
                ? 'segmented-3d-btn-active'
                : 'segmented-3d-btn-idle'
            }`}
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            <span>Đồng bộ &amp; Giao việc</span>
          </button>

          {isAdmin && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'storage'}
              onClick={() => setActiveTab('storage')}
              className={`segmented-3d-btn inline-flex items-center gap-2 px-4 py-1.5 text-sm whitespace-nowrap ${
                activeTab === 'storage'
                  ? 'segmented-3d-btn-active'
                  : 'segmented-3d-btn-idle'
              }`}
            >
              <Database className="w-4 h-4" aria-hidden="true" />
              <span>Quản lý lưu trữ</span>
            </button>
          )}

          {isAdmin && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'api_usage'}
              onClick={() => setActiveTab('api_usage')}
              className={`segmented-3d-btn inline-flex items-center gap-2 px-4 py-1.5 text-sm whitespace-nowrap ${
                activeTab === 'api_usage'
                  ? 'segmented-3d-btn-active'
                  : 'segmented-3d-btn-idle'
              }`}
            >
              <Activity className="w-4 h-4" aria-hidden="true" />
              <span>Mức sử dụng API</span>
            </button>
          )}

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'guide'}
            onClick={() => setActiveTab('guide')}
            className={`segmented-3d-btn inline-flex items-center gap-2 px-4 py-1.5 text-sm whitespace-nowrap ${
              activeTab === 'guide'
                ? 'segmented-3d-btn-active'
                : 'segmented-3d-btn-idle'
            }`}
          >
            <BookOpen className="w-4 h-4" aria-hidden="true" />
            <span>Hướng dẫn cấu hình</span>
          </button>
        </div>
      </header>

      {actionError && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-sm font-semibold text-[#991B1B] flex items-start justify-between gap-3"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label="Đóng thông báo lỗi"
            className="p-1 text-[#991B1B] hover:bg-[#FEE2E2] rounded-lg cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* TAB 1: UNITS */}
      {activeTab === 'units' && (
        <div className="space-y-6">
          {/* 4 Interactive Elevated Unit Summary Cards */}
          <section
            aria-label="Tóm tắt danh mục đơn vị"
            className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4"
          >
            <MetricCard
              label="Tổng số đơn vị"
              value={`${unitSummary.active}/${unitSummary.total}`}
              accent="slate"
              sublabel="Đang kích hoạt đồng bộ"
              active={unitFilter === 'all'}
              onClick={() => setUnitFilter('all')}
            />
            <MetricCard
              label="Đơn vị cấp xã"
              value={unitSummary.commune}
              accent="blue"
              sharePercent={unitSummary.total > 0 ? Math.round((unitSummary.commune / unitSummary.total) * 100) : 0}
              sublabel="Phòng ban, đoàn thể, lực lượng"
              active={unitFilter === 'commune'}
              onClick={() => setUnitFilter((prev) => (prev === 'commune' ? 'all' : 'commune'))}
            />
            <MetricCard
              label="Tổ chức cơ sở Đảng"
              value={unitSummary.partyCell}
              accent="green"
              sharePercent={unitSummary.total > 0 ? Math.round((unitSummary.partyCell / unitSummary.total) * 100) : 0}
              sublabel="Chi bộ thôn bản, trường học, cơ quan"
              active={unitFilter === 'party_cell'}
              onClick={() => setUnitFilter((prev) => (prev === 'party_cell' ? 'all' : 'party_cell'))}
            />
            <MetricCard
              label="Cơ quan đầu mối"
              value={unitSummary.focal}
              accent="crimson"
              valueTone="accent"
              sharePercent={unitSummary.total > 0 ? Math.round((unitSummary.focal / unitSummary.total) * 100) : 0}
              sublabel="Đầu mối theo dõi, tổng hợp"
              active={unitFilter === 'focal'}
              onClick={() => setUnitFilter((prev) => (prev === 'focal' ? 'all' : 'focal'))}
            />
          </section>

          <SectionCard accent="slate">
            {/* Toolbar */}
            <div className="px-4 sm:px-6 py-3.5 sm:py-4 glass-section-header flex flex-col xl:flex-row xl:items-center justify-between gap-3">
              <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
                <div className="relative flex-1 max-w-sm">
                  <Search
                    className="w-4 h-4 text-[#334155] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={unitSearch}
                    onChange={(e) => setUnitSearch(e.target.value)}
                    placeholder="Tìm theo mã, tên đơn vị, trưởng đơn vị…"
                    aria-label="Tìm kiếm đơn vị"
                    className="w-full pl-10 pr-4 py-2 text-sm input-modern placeholder:text-[#64748B]"
                  />
                </div>

                <ScrollableSegmentedTrack
                  activeKey={unitFilter}
                  role="group"
                  aria-label="Lọc loại đơn vị"
                  className="segmented-3d w-full sm:w-fit"
                >
                  {(
                    [
                      ['all', 'Tất cả'],
                      ['commune', 'Cấp xã'],
                      ['party_cell', 'Tổ chức Đảng'],
                      ['focal', 'Đầu mối'],
                    ] as [UnitFilterTab, string][]
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={unitFilter === id}
                      onClick={() => setUnitFilter(id)}
                      className={`segmented-3d-btn px-3 py-1.5 text-sm whitespace-nowrap ${
                        unitFilter === id
                          ? 'segmented-3d-btn-active'
                          : 'segmented-3d-btn-idle'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </ScrollableSegmentedTrack>
              </div>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingUnit(null);
                    setCreatingUnit(true);
                  }}
                  className="btn-3d-primary gap-2 px-4 py-2 text-sm whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>Thêm đơn vị</span>
                </button>
              )}
            </div>

            {/* Mobile Units Cards */}
            <div className="md:hidden divide-y divide-[#E2E8F0]">
              {filteredUnits.map((unit) => {
                const staffCount = unitStaffCountMap.get(unit.id) ?? 0;
                const taskCount = unitTaskCountMap.get(unit.id) ?? unitTaskCountMap.get(unit.name) ?? 0;
                const linkage = unitLinkageMap.get(unit.id);
                const hasLinkedRecords = Boolean(linkage && linkage.total > 0);
                const lockReason = linkage
                  ? `Không thể xóa vì còn ${[
                      linkage.tasks > 0 ? `${linkage.tasks} nhiệm vụ` : '',
                      linkage.targets > 0 ? `${linkage.targets} chỉ tiêu` : '',
                      linkage.users > 0 ? `${linkage.users} cán bộ` : '',
                      linkage.invites > 0 ? `${linkage.invites} khai báo chờ` : '',
                    ]
                      .filter(Boolean)
                      .join(', ')}. Hãy chọn Sửa → Tạm ngưng.`
                  : '';

                return (
                  <div key={`m-${unit.id}`} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono text-xs font-bold text-[#64748B]">#{unit.sortOrder}</span>
                        <span className="code-chip">{unit.code}</span>
                        <span className="text-[11px] font-semibold text-[#475569]">
                          {unit.category === 'commune' ? 'Cấp xã' : 'Tổ chức Đảng'}
                        </span>
                      </div>
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-md border font-bold text-[11px] shrink-0 ${
                          unit.active
                            ? 'bg-[#F0FDF4] border-[#B8E9C8] text-[#166534]'
                            : 'bg-[#F1F5F9] border-[#CBD5E1] text-[#64748B]'
                        }`}
                      >
                        {unit.active ? 'Hoạt động' : 'Tạm ngưng'}
                      </span>
                    </div>

                    <div>
                      <div className="font-bold text-sm text-[#09090B] leading-snug">{unit.name}</div>
                      {unit.isFocalAgency && (
                        <div className="text-xs font-bold text-[#991B1B] mt-0.5">
                          Cơ quan đầu mối theo dõi
                        </div>
                      )}
                      {unit.headName && (
                        <div className="text-xs font-medium text-[#334155] mt-1">
                          Phụ trách: <strong className="text-[#09090B]">{unit.headName}</strong>
                          {unit.headTitle ? ` · ${unit.headTitle}` : ''}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <div className="flex items-center gap-3 text-xs font-semibold text-[#334155]">
                        <span>
                          Nhân sự:{' '}
                          <strong className="font-mono tabular-nums text-[#09090B]">{staffCount}</strong>
                        </span>
                        <span>
                          Nhiệm vụ:{' '}
                          <strong className="font-mono tabular-nums text-[#09090B]">{taskCount}</strong>
                        </span>
                      </div>

                      {isAdmin && (
                        <div className="flex items-center gap-2">
                          {confirmDeleteUnitId === unit.id && !hasLinkedRecords ? (
                            <>
                              <button
                                type="button"
                                onClick={async () => {
                                  setActionError(null);
                                  try {
                                    await onDeleteUnit(unit);
                                    setConfirmDeleteUnitId(null);
                                  } catch (err) {
                                    setActionError(
                                      formatUserFacingError(
                                        err,
                                        `Không thể xóa đơn vị "${unit.name}". Vui lòng thử lại.`
                                      )
                                    );
                                  }
                                }}
                                className="min-h-[36px] px-2.5 py-1 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs font-bold text-[#B91C1C]"
                              >
                                Xác nhận xóa
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteUnitId(null)}
                                className="min-h-[36px] px-2.5 py-1 rounded-lg bg-[#F1F5F9] text-xs font-semibold text-[#334155]"
                              >
                                Hủy
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setCreatingUnit(false);
                                  setEditingUnit(unit);
                                }}
                                className="btn-3d-outline-crimson btn-3d-sm min-h-[36px] gap-1 px-3 py-1.5 text-xs"
                              >
                                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                                Sửa
                              </button>
                              {hasLinkedRecords ? (
                                <button
                                  type="button"
                                  onClick={() => onDeleteUnit(unit)}
                                  title={lockReason}
                                  aria-label={`Đơn vị ${unit.name} đang được bảo vệ, không thể xóa`}
                                  className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-[#94A3B8] bg-[#F8FAFC] border border-[#E2E8F0] cursor-not-allowed"
                                >
                                  <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteUnitId(unit.id)}
                                  aria-label={`Xóa đơn vị ${unit.name}`}
                                  className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-[#475569] border border-[#E2E8F0] bg-white/80 hover:text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {filteredUnits.length === 0 && (
                <div className="py-10 px-4 text-center text-sm font-medium text-[#334155]">
                  Chưa có đơn vị nào phù hợp với từ khóa hoặc bộ lọc đang chọn.
                </div>
              )}
            </div>

            {/* Desktop Units Table */}
            <div className="hidden md:block overflow-x-auto modern-scroll">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="table-head-modern">
                    <th className="py-3.5 px-4 w-14 text-center">STT</th>
                    <th className="py-3.5 px-3 w-28">Mã ĐV</th>
                    <th className="py-3.5 px-4 min-w-[230px]">Tên đơn vị / Tổ chức Đảng</th>
                    <th className="py-3.5 px-3 w-36">Phân loại</th>
                    <th className="py-3.5 px-3 w-44">Người phụ trách</th>
                    <th className="py-3.5 px-3 w-24 text-right">Nhân sự</th>
                    <th className="py-3.5 px-3 w-24 text-right">Nhiệm vụ</th>
                    <th className="py-3.5 px-3 w-28">Trạng thái</th>
                    {isAdmin && <th className="py-3.5 px-4 w-36 text-right">Thao tác</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {filteredUnits.map((unit) => {
                    const staffCount = unitStaffCountMap.get(unit.id) ?? 0;
                    const taskCount = unitTaskCountMap.get(unit.id) ?? unitTaskCountMap.get(unit.name) ?? 0;
                    const linkage = unitLinkageMap.get(unit.id);
                    const hasLinkedRecords = Boolean(linkage && linkage.total > 0);
                    const lockReason = linkage
                      ? `Không thể xóa vì còn ${[
                          linkage.tasks > 0 ? `${linkage.tasks} nhiệm vụ` : '',
                          linkage.targets > 0 ? `${linkage.targets} chỉ tiêu` : '',
                          linkage.users > 0 ? `${linkage.users} cán bộ` : '',
                          linkage.invites > 0 ? `${linkage.invites} khai báo chờ` : '',
                        ]
                          .filter(Boolean)
                          .join(', ')}. Hãy chọn Sửa → Tạm ngưng.`
                      : '';
                    return (
                      <tr key={unit.id} className="table-row-modern">
                        <td className="py-3.5 px-4 text-center font-mono text-sm font-semibold tabular-nums text-[#334155]">
                          {unit.sortOrder}
                        </td>
                        <td className="py-3.5 px-3 whitespace-nowrap">
                          <span className="code-chip">{unit.code}</span>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-bold text-[#09090B]">{unit.name}</div>
                          {unit.isFocalAgency && (
                            <div className="text-[12.5px] font-bold text-[#991B1B] mt-0.5">
                              Cơ quan đầu mối theo dõi
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-3 text-sm font-medium text-[#1E293B] whitespace-nowrap">
                          {unit.category === 'commune' ? 'Đơn vị cấp xã' : 'Tổ chức Đảng'}
                        </td>
                        <td className="py-3.5 px-3">
                          <div className="font-semibold text-[#09090B]">{unit.headName || '—'}</div>
                          {unit.headTitle && (
                            <div className="text-[12.5px] font-medium text-[#334155]">{unit.headTitle}</div>
                          )}
                        </td>
                        <td className="py-3.5 px-3 text-right font-mono tabular-nums font-semibold text-[#09090B]">
                          {staffCount}
                        </td>
                        <td className="py-3.5 px-3 text-right font-mono tabular-nums font-bold text-[#09090B]">
                          {taskCount}
                        </td>
                        <td className="py-3.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md border font-bold text-xs ${
                              unit.active
                                ? 'bg-[#F0FDF4] border-[#B8E9C8] text-[#166534]'
                                : 'bg-[#F1F5F9] border-[#CBD5E1] text-[#64748B]'
                            }`}
                          >
                            {unit.active ? 'Hoạt động' : 'Tạm ngưng'}
                          </span>
                        </td>
                      {isAdmin && (
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          {confirmDeleteUnitId === unit.id && !hasLinkedRecords ? (
                            <span className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={async () => {
                                  setActionError(null);
                                  try {
                                    await onDeleteUnit(unit);
                                    setConfirmDeleteUnitId(null);
                                  } catch (err) {
                                    setActionError(
                                      formatUserFacingError(
                                        err,
                                        `Không thể xóa đơn vị "${unit.name}". Vui lòng thử lại.`
                                      )
                                    );
                                  }
                                }}
                                className="text-xs font-bold text-[#B91C1C] hover:underline cursor-pointer"
                              >
                                Xác nhận xóa
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteUnitId(null)}
                                className="text-xs font-semibold text-[#334155] hover:underline"
                              >
                                Hủy
                              </button>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setCreatingUnit(false);
                                  setEditingUnit(unit);
                                }}
                                className="btn-3d-outline-crimson btn-3d-sm gap-1 px-2.5 py-1 text-xs whitespace-nowrap"
                              >
                                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                                Sửa
                              </button>
                              {hasLinkedRecords ? (
                                <button
                                  type="button"
                                  onClick={() => onDeleteUnit(unit)}
                                  title={lockReason}
                                  aria-label={`Đơn vị ${unit.name} đang được bảo vệ, không thể xóa`}
                                  className="inline-flex items-center gap-1 p-1.5 rounded-lg text-xs font-semibold text-[#94A3B8] bg-[#F8FAFC] border border-[#E2E8F0] hover:text-[#64748B] transition-colors cursor-not-allowed"
                                >
                                  <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteUnitId(unit.id)}
                                  aria-label={`Xóa đơn vị ${unit.name}`}
                                  className="inline-flex items-center gap-1 p-1.5 rounded-lg text-sm font-semibold text-[#475569] hover:text-[#B91C1C] hover:bg-[#FEF2F2] transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              )}
                            </span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}

                {filteredUnits.length === 0 && (
                  <tr>
                    <td colSpan={isAdmin ? 9 : 8} className="py-12 text-center text-sm font-medium text-[#334155]">
                      Chưa có đơn vị nào phù hợp với từ khóa hoặc bộ lọc đang chọn.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          </SectionCard>
        </div>
      )}

      {/* TAB 2: USERS */}
      {activeTab === 'users' && (
        <div className="space-y-6">
          {/* 4 Interactive Elevated User Directory Cards */}
          <section
            aria-label="Tóm tắt người dùng và phân quyền"
            className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4"
          >
            <MetricCard
              label="Tài khoản hệ thống"
              value={userSummary.totalUsers}
              accent="slate"
              sublabel={`${userSummary.specialistCount} chuyên viên · ${userSummary.pendingCount} chờ duyệt · ${userSummary.lockedCount} khóa`}
              active={userRoleFilter === 'all'}
              onClick={() => setUserRoleFilter('all')}
            />
            <MetricCard
              label="Quản trị viên"
              value={userSummary.adminCount}
              accent="crimson"
              valueTone="accent"
              sublabel={
                userSummary.partyOfficeLeaderCount > 0
                  ? `+ ${userSummary.partyOfficeLeaderCount} LĐ VP Đảng ủy tương đương`
                  : 'Toàn quyền hệ thống & cấu hình'
              }
              active={userRoleFilter === 'admin'}
              onClick={() => setUserRoleFilter((prev) => (prev === 'admin' ? 'all' : 'admin'))}
            />
            <MetricCard
              label="Lãnh đạo Đảng ủy"
              value={userSummary.leaderCount}
              accent="amber"
              valueTone="accent"
              sublabel="Điều hành toàn xã & đôn đốc"
              active={userRoleFilter === 'leader'}
              onClick={() => setUserRoleFilter((prev) => (prev === 'leader' ? 'all' : 'leader'))}
            />
            <MetricCard
              label="Lãnh đạo đơn vị"
              value={userSummary.unitLeaderCount}
              accent="blue"
              valueTone="accent"
              sublabel="Quản lý nhiệm vụ & chỉ tiêu đơn vị"
              active={userRoleFilter === 'unit_leader'}
              onClick={() =>
                setUserRoleFilter((prev) => (prev === 'unit_leader' ? 'all' : 'unit_leader'))
              }
            />
          </section>

          <SectionCard accent="slate">
            <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-[#CBD5E1] flex flex-col gap-3">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1 min-w-0">
                  <div className="relative flex-1 min-w-[220px] sm:max-w-sm">
                    <Search
                      className="w-4 h-4 text-[#334155] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                      placeholder="Tìm theo họ tên, tài khoản/email, chức danh…"
                      aria-label="Tìm kiếm người dùng"
                      className="w-full pl-10 pr-4 py-2 text-sm input-modern placeholder:text-[#64748B]"
                    />
                  </div>

                  <select
                    value={userUnitFilter}
                    onChange={(e) => setUserUnitFilter(e.target.value)}
                    aria-label="Lọc người dùng theo đơn vị"
                    className="w-full sm:w-64 max-w-full min-w-0 px-3 py-2 text-sm input-modern"
                  >
                    <option value="">Tất cả đơn vị</option>
                    {units.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </div>

                {isAdmin && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {onSyncUsersWithSheet && (
                      <>
                        <button
                          type="button"
                          disabled={sheetSyncBusy !== null}
                          onClick={async () => {
                            setActionError(null);
                            setSheetSyncBusy('pull');
                            try {
                              await onSyncUsersWithSheet('pull');
                            } catch (err) {
                              setActionError(
                                formatUserFacingError(
                                  err,
                                  'Không thể đọc danh sách tài khoản từ Google Sheet.'
                                )
                              );
                            } finally {
                              setSheetSyncBusy(null);
                            }
                          }}
                          title="Đọc tài khoản mới/cập nhật từ tab Tai_khoan trên Google Sheet"
                          className="btn-3d-secondary btn-3d-sm gap-1.5 px-3 py-2 text-xs whitespace-nowrap disabled:opacity-50"
                        >
                          <FileSpreadsheet className="w-3.5 h-3.5 text-[#166534]" aria-hidden="true" />
                          <span>{sheetSyncBusy === 'pull' ? 'Đang đọc Sheet…' : 'Đọc từ Sheet'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={sheetSyncBusy !== null}
                          onClick={async () => {
                            setActionError(null);
                            setSheetSyncBusy('push');
                            try {
                              await onSyncUsersWithSheet('push');
                            } catch (err) {
                              setActionError(
                                formatUserFacingError(
                                  err,
                                  'Không thể đẩy danh sách tài khoản lên Google Sheet.'
                                )
                              );
                            } finally {
                              setSheetSyncBusy(null);
                            }
                          }}
                          title="Ghi toàn bộ tài khoản & mật khẩu băm lên tab Tai_khoan trên Google Sheet"
                          className="btn-3d-secondary btn-3d-sm gap-1.5 px-3 py-2 text-xs whitespace-nowrap disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${sheetSyncBusy === 'push' ? 'animate-spin' : ''}`}
                            aria-hidden="true"
                          />
                          <span>{sheetSyncBusy === 'push' ? 'Đang đẩy Sheet…' : 'Đẩy lên Sheet'}</span>
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setEditingUser(null);
                        setCreatingUser(true);
                      }}
                      className="btn-3d-primary gap-2 px-4 py-2 text-sm whitespace-nowrap shrink-0"
                    >
                      <UserPlus className="w-4 h-4" aria-hidden="true" />
                      <span>Tạo tài khoản mới</span>
                    </button>
                  </div>
                )}
              </div>

              <div
                role="group"
                aria-label="Lọc theo vai trò"
                className="segmented-3d flex flex-wrap items-center gap-1 w-full sm:w-fit"
              >
                {(
                  [
                    ['all', 'Tất cả'],
                    ['admin', 'Quản trị'],
                    ['leader', 'LĐ Đảng ủy'],
                    ['unit_leader', 'LĐ Đơn vị'],
                    ['member', 'Chuyên viên'],
                    [
                      'pending',
                      userSummary.pendingCount > 0
                        ? `Chờ cấp quyền (${userSummary.pendingCount})`
                        : 'Chờ cấp quyền',
                    ],
                  ] as [UserFilterTab, string][]
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={userRoleFilter === id}
                    onClick={() => setUserRoleFilter(id)}
                    className={`segmented-3d-btn px-3 py-1.5 text-sm whitespace-nowrap ${
                      userRoleFilter === id
                        ? 'segmented-3d-btn-active'
                        : 'segmented-3d-btn-idle'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {isAdmin && !sheetConnected && (
                <div className="px-3.5 py-2.5 rounded-xl bg-[#FFFBEB] border border-[#F6D28B] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#78350F]">
                  <span>
                    Tài khoản tạo tại đây được lưu ngay trên máy chủ; hãy gắn kết nối{' '}
                    <strong>Google Sheet</strong> để tự động ghi sang tab <code className="font-mono font-bold">Tai_khoan</code> khi tạo hoặc phân quyền.
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('storage')}
                    className="font-bold text-[#991B1B] hover:underline whitespace-nowrap text-left sm:text-right cursor-pointer"
                  >
                    Cấu hình Google Sheet →
                  </button>
                </div>
              )}
            </div>

            {!isAdmin ? (
              <div className="p-8 text-center space-y-2">
                <p className="text-sm font-bold text-[#09090B]">
                  Danh sách nhân sự toàn cơ quan chỉ hiển thị cho Quản trị viên để bảo vệ thông tin tài khoản.
                </p>
                <p className="text-[13px] text-[#334155]">
                  Hồ sơ hiện tại của bạn: <strong className="text-[#09090B]">{currentProfile?.displayName || 'Cán bộ'}</strong> ·{' '}
                  <span className="font-mono">{currentProfile?.email || '—'}</span> · Đơn vị:{' '}
                  <strong className="text-[#991B1B]">{currentProfile?.unitName || 'Chưa phân công'}</strong>.
                </p>
              </div>
            ) : (
              <>
                {/* Mobile Users Cards */}
                <div className="md:hidden divide-y divide-[#E2E8F0]">
                  {filteredUsers.map((u) => {
                    const status = resolveUserStatus(u);
                    const isSelfRow = u.uid === currentUserUid;
                    const isRootRow = Boolean(u.isRootAdmin);
                    const isPartyOfficeEquiv = isPartyOfficeUnitLeader(u);
                    const canDeleteRow = Boolean(onDeleteSheetUser) && !isSelfRow && !isRootRow;
                    return (
                      <div key={`m-u-${u.uid}`} className="p-4 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-bold text-sm text-[#09090B]">{u.displayName}</span>
                              {isSelfRow && (
                                <span className="px-1.5 py-0.5 rounded bg-[#FFF5F5] border border-[#F3C6C6] text-[11px] font-bold text-[#991B1B]">
                                  Bạn
                                </span>
                              )}
                              {isRootRow && (
                                <span className="px-1.5 py-0.5 rounded bg-[#FEF2F2] border border-[#FECACA] text-[10px] font-bold text-[#991B1B]">
                                  Gốc
                                </span>
                              )}
                            </div>
                            <div className="text-xs font-medium text-[#334155]">
                              {u.jobTitle || 'Chưa nhập chức danh'}
                            </div>
                          </div>
                          <span
                            className={`text-[11px] font-bold px-2 py-0.5 rounded-md border shrink-0 ${
                              status === 'active'
                                ? 'bg-[#F0FDF4] border-[#B8E9C8] text-[#166534]'
                                : status === 'pending'
                                ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
                                : 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
                            }`}
                          >
                            {status === 'active'
                              ? 'Hoạt động'
                              : status === 'pending'
                              ? 'Chờ cấp quyền'
                              : 'Tạm khóa'}
                          </span>
                        </div>

                        <div className="text-xs font-mono text-[#334155] break-all">{u.email}</div>

                        <div className="rounded-xl bg-white/70 border border-[#E2E8F0] px-3 py-2 space-y-1.5 text-xs">
                          <div className="font-semibold text-[#09090B]">
                            Đơn vị:{' '}
                            <span className={u.unitName ? 'text-[#09090B]' : 'text-[#92400E]'}>
                              {u.unitName || 'Chưa phân công đơn vị'}
                            </span>
                          </div>
                          <UserRoleStack
                            roles={getUserRoles(u)}
                            isPartyOfficeEquiv={!hasUserRole(u, 'admin') && isPartyOfficeEquiv}
                          />
                        </div>

                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {status === 'pending' && (
                            <button
                              type="button"
                              disabled={approvingUid === u.uid}
                              onClick={async () => {
                                setActionError(null);
                                setApprovingUid(u.uid);
                                try {
                                  const roles = getUserRoles(u);
                                  await onSaveUserAssignment(u, {
                                    displayName: u.displayName,
                                    unitId: u.unitId,
                                    unitName: u.unitName,
                                    jobTitle: u.jobTitle,
                                    role: getPrimaryUserRole(roles),
                                    roles,
                                    status: 'active',
                                    active: true,
                                  });
                                } catch (err) {
                                  setActionError(
                                    formatUserFacingError(
                                      err,
                                      `Không thể kích hoạt tài khoản ${u.email}.`
                                    )
                                  );
                                } finally {
                                  setApprovingUid(null);
                                }
                              }}
                              className="inline-flex items-center gap-1 min-h-[38px] px-3 py-1.5 rounded-lg bg-[#166534] text-white text-xs font-bold cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              {approvingUid === u.uid ? 'Đang duyệt…' : 'Duyệt nhanh'}
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              setCreatingUser(false);
                              setEditingUser(u);
                            }}
                            className="btn-3d-outline-crimson btn-3d-sm min-h-[38px] gap-1.5 px-3.5 py-1.5 text-xs"
                          >
                            <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                            Phân quyền
                          </button>

                          {canDeleteRow && (
                            <button
                              type="button"
                              onClick={async () => {
                                if (confirmDeleteUserUid !== u.uid) {
                                  setConfirmDeleteUserUid(u.uid);
                                  return;
                                }
                                setActionError(null);
                                try {
                                  await onDeleteSheetUser!(u);
                                  setConfirmDeleteUserUid(null);
                                } catch (err) {
                                  setActionError(
                                    formatUserFacingError(
                                      err,
                                      `Không thể xóa tài khoản ${u.email}.`
                                    )
                                  );
                                }
                              }}
                              className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${
                                confirmDeleteUserUid === u.uid
                                  ? 'bg-[#B91C1C] border-[#991B1B] text-white'
                                  : 'bg-white border-[#E2E8F0] text-[#475569] hover:text-[#B91C1C]'
                              }`}
                            >
                              {confirmDeleteUserUid === u.uid ? 'Xác nhận xóa' : 'Xóa'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {filteredUsers.length === 0 && (
                    <div className="py-10 px-4 text-center text-sm font-medium text-[#334155]">
                      Chưa có tài khoản phù hợp với điều kiện lọc.
                    </div>
                  )}
                </div>

                {/* Desktop Users Table */}
                <div className="hidden md:block overflow-x-auto modern-scroll">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-[#CBD5E1] bg-[#F8FAFC] text-xs font-bold uppercase tracking-wide text-[#1E293B]">
                        <th className="py-3.5 px-4 min-w-[190px]">Cán bộ &amp; Chức danh</th>
                        <th className="py-3.5 px-4 min-w-[180px]">Tài khoản / Email</th>
                        <th className="py-3.5 px-4 min-w-[190px]">Đơn vị trực thuộc</th>
                        <th className="py-3.5 px-3 min-w-[180px]">Vai trò</th>
                        <th className="py-3.5 px-3 w-36">Trạng thái</th>
                        <th className="py-3.5 px-4 w-48 text-right">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#CBD5E1]">
                      {filteredUsers.map((u) => {
                        const status = resolveUserStatus(u);
                        const isSelfRow = u.uid === currentUserUid;
                        const isRootRow = Boolean(u.isRootAdmin);
                        const canDeleteRow = Boolean(onDeleteSheetUser) && !isSelfRow && !isRootRow;
                        return (
                          <tr key={`u-${u.uid}`} className="hover:bg-[#F8FAFC] transition-colors">
                            <td className="py-3.5 px-4">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-semibold text-[#09090B]">{u.displayName}</span>
                                {isSelfRow && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#FFF5F5] border border-[#F3C6C6] text-[11px] font-bold text-[#991B1B]">
                                    Bạn
                                  </span>
                                )}
                                {isRootRow && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#FEF2F2] border border-[#FECACA] text-[10px] font-bold text-[#991B1B]">
                                    Gốc
                                  </span>
                                )}
                              </div>
                              <div className="text-[13px] font-medium text-[#334155]">
                                {u.jobTitle || 'Chưa nhập chức danh'}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 font-mono text-[13px] text-[#1E293B] break-all">
                              {u.email}
                            </td>
                            <td className="py-3.5 px-4">
                              <span
                                className={`font-semibold ${
                                  u.unitName ? 'text-[#09090B]' : 'text-[#92400E]'
                                }`}
                              >
                                {u.unitName || 'Chưa phân công đơn vị'}
                              </span>
                            </td>
                            <td className="py-3.5 px-3">
                              <UserRoleStack
                                roles={getUserRoles(u)}
                                isPartyOfficeEquiv={!hasUserRole(u, 'admin') && isPartyOfficeUnitLeader(u)}
                              />
                            </td>
                            <td className="py-3.5 px-3 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[12px] font-bold ${
                                  status === 'active'
                                    ? 'bg-[#F0FDF4] border-[#B8E9C8] text-[#166534]'
                                    : status === 'pending'
                                    ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
                                    : 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
                                }`}
                              >
                                {status === 'active'
                                  ? 'Đang hoạt động'
                                  : status === 'pending'
                                  ? 'Chờ cấp quyền'
                                  : 'Đang tạm khóa'}
                              </span>
                            </td>
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-2">
                                {status === 'pending' && (
                                  <button
                                    type="button"
                                    disabled={approvingUid === u.uid}
                                    onClick={async () => {
                                      setActionError(null);
                                      setApprovingUid(u.uid);
                                      try {
                                        const roles = getUserRoles(u);
                                        await onSaveUserAssignment(u, {
                                          displayName: u.displayName,
                                          unitId: u.unitId,
                                          unitName: u.unitName,
                                          jobTitle: u.jobTitle,
                                          role: getPrimaryUserRole(roles),
                                          roles,
                                          status: 'active',
                                          active: true,
                                        });
                                      } catch (err) {
                                        setActionError(
                                          formatUserFacingError(
                                            err,
                                            `Không thể kích hoạt tài khoản ${u.email}.`
                                          )
                                        );
                                      } finally {
                                        setApprovingUid(null);
                                      }
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#166534] hover:bg-[#14532D] text-white text-xs font-bold cursor-pointer"
                                  >
                                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                    {approvingUid === u.uid ? 'Đang duyệt…' : 'Duyệt'}
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() => {
                                    setCreatingUser(false);
                                    setEditingUser(u);
                                  }}
                                  className="btn-3d-outline-crimson btn-3d-sm gap-1 px-2.5 py-1 text-xs whitespace-nowrap"
                                >
                                  <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                                  Phân quyền
                                </button>

                                {canDeleteRow &&
                                  (confirmDeleteUserUid === u.uid ? (
                                    <span className="inline-flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          setActionError(null);
                                          try {
                                            await onDeleteSheetUser!(u);
                                            setConfirmDeleteUserUid(null);
                                          } catch (err) {
                                            setActionError(
                                              formatUserFacingError(
                                                err,
                                                `Không thể xóa tài khoản ${u.email}.`
                                              )
                                            );
                                          }
                                        }}
                                        className="text-xs font-bold text-[#B91C1C] hover:underline cursor-pointer"
                                      >
                                        Xóa
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteUserUid(null)}
                                        className="text-xs font-semibold text-[#475569] hover:underline cursor-pointer"
                                      >
                                        Hủy
                                      </button>
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteUserUid(u.uid)}
                                      aria-label={`Xóa tài khoản ${u.email}`}
                                      className="p-1.5 rounded-lg text-[#475569] hover:text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                    </button>
                                  ))}
                              </div>
                            </td>
                          </tr>
                        );
                      })}

                      {filteredUsers.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-12 text-center text-sm font-medium text-[#334155]">
                            Chưa có tài khoản phù hợp với điều kiện lọc.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </SectionCard>
        </div>
      )}

      {/* TAB 3: PERMISSION MATRIX & GUARDRAILS */}
      {activeTab === 'permissions' && (
        <div className="space-y-6">
          {/* 4-Role Overview Cards */}
          <section
            aria-label="Tổng quan 4 loại tài khoản phân quyền"
            className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4"
          >
            {(
              [
                {
                  index: '01',
                  role: 'admin' as UserRole,
                  accentText: 'text-[#991B1B]',
                  icon: Shield,
                },
                {
                  index: '02',
                  role: 'leader' as UserRole,
                  accentText: 'text-[#B45309]',
                  icon: ShieldCheck,
                },
                {
                  index: '03',
                  role: 'unit_leader' as UserRole,
                  accentText: 'text-[#1E40AF]',
                  icon: Briefcase,
                },
                {
                  index: '04',
                  role: 'member' as UserRole,
                  accentText: 'text-[#334155]',
                  icon: UserCheck,
                },
              ]
            ).map(({ index, role, accentText, icon: RoleIcon }) => {
              const roleCount = users.filter((u) => hasUserRole(u, role)).length;
              return (
                <div
                  key={role}
                  className="card-panel p-5 space-y-2.5 flex flex-col justify-between"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className={`inline-flex items-center gap-1.5 text-[13px] font-extrabold ${accentText}`}>
                        <RoleIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>
                          {index}. {USER_ROLE_META[role].label}
                        </span>
                      </span>
                      <span className="font-mono tabular-nums text-xs font-bold text-[#475569] shrink-0">
                        {roleCount} TK
                      </span>
                    </div>
                    <p className="text-[13px] font-medium text-[#334155] leading-relaxed">
                      {USER_ROLE_META[role].summary}
                    </p>
                  </div>
                  {role === 'unit_leader' && (
                    <div className="pt-2.5 border-t border-[#E2E8F0] text-xs font-semibold text-[#991B1B]">
                      Văn phòng Đảng ủy: {userSummary.partyOfficeLeaderCount} tài khoản đang hưởng quyền Quản trị viên
                    </div>
                  )}
                </div>
              );
            })}
          </section>

          {/* Multi-role & Party Office Special Equivalence Callout */}
          <div className="rounded-2xl border border-[#F3C6C6] bg-[#FFF8F8] px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <span className="w-9 h-9 rounded-xl bg-white border border-[#F3C6C6] text-[#991B1B] flex items-center justify-center shrink-0 mt-0.5">
                <Shield className="w-4 h-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-extrabold text-[#7F1D1D]">
                  Hỗ trợ gán nhiều vai trò kiêm nhiệm &amp; Đặc quyền Lãnh đạo Văn phòng Đảng ủy
                </div>
                <p className="text-[13px] font-medium text-[#334155] mt-0.5 leading-relaxed">
                  Mỗi tài khoản có thể được gán đồng thời <strong className="text-[#09090B]">nhiều vai trò</strong> (ví dụ: vừa là Lãnh đạo Đảng ủy, vừa là Lãnh đạo đơn vị chuyên môn) và hệ thống tự động cộng gộp toàn bộ quyền hạn hợp lệ. Riêng tài khoản có vai trò <strong className="text-[#09090B]">Lãnh đạo đơn vị chuyên môn</strong> thuộc <strong className="text-[#991B1B]">Văn phòng Đảng ủy</strong> được tự động cấp quyền tương đương Quản trị viên.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('users')}
              className="btn-3d-outline-crimson btn-3d-sm px-3.5 py-2 text-xs whitespace-nowrap shrink-0"
            >
              Gán vai trò tại Nhân sự
            </button>
          </div>

          {/* Permission Matrix Comparison Table (4 Roles) */}
          <SectionCard accent="crimson">
            <div className="px-6 py-4 glass-section-header">
              <h2 className="text-base font-extrabold tracking-tight text-[#09090B]">
                Ma trận phân quyền theo 4 loại tài khoản
              </h2>
              <p className="text-[13px] font-medium text-[#334155] mt-0.5">
                Phân định rõ phạm vi dữ liệu, quyền điều hành và giới hạn bảo mật được thực thi đồng bộ trên giao diện, máy chủ và Google Sheet.
              </p>
            </div>

            {/* Mobile Permission Matrix Cards */}
            <div className="md:hidden divide-y divide-[#E2E8F0]">
              {PERMISSION_MATRIX_ROWS.map((row) => (
                <div key={`m-${row.capability}`} className="p-4 space-y-3">
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                      {row.group}
                    </div>
                    <div className="font-bold text-sm text-[#09090B] mt-0.5">{row.capability}</div>
                  </div>
                  <div className="space-y-2">
                    {(
                      [
                        { label: '1. Quản trị viên', cell: row.admin },
                        { label: '2. Lãnh đạo Đảng ủy', cell: row.leader },
                        { label: '3. LĐ đơn vị chuyên môn', cell: row.unit_leader },
                        { label: '4. Chuyên viên', cell: row.member },
                      ] as const
                    ).map(({ label, cell }) => (
                      <div
                        key={label}
                        className="rounded-xl bg-white/75 border border-[#E2E8F0] p-2.5 flex items-start gap-2.5"
                      >
                        {cell.allowed ? (
                          <span className="mt-0.5 w-5 h-5 rounded-md bg-[#F0FDF4] border border-[#B8E9C8] text-[#166534] inline-flex items-center justify-center shrink-0">
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          </span>
                        ) : (
                          <span className="mt-0.5 w-5 h-5 rounded-md bg-[#F1F5F9] border border-[#CBD5E1] text-[#64748B] inline-flex items-center justify-center shrink-0">
                            <Lock className="w-3 h-3" aria-hidden="true" />
                          </span>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#09090B]">{label}</span>
                            <span
                              className={`text-[11px] font-bold shrink-0 ${
                                cell.allowed ? 'text-[#166534]' : 'text-[#64748B]'
                              }`}
                            >
                              {cell.allowed ? 'Được phép' : 'Hạn chế'}
                            </span>
                          </div>
                          <div className="text-xs text-[#334155] mt-0.5 leading-snug">{cell.note}</div>
                          {cell.partyOfficeNote && (
                            <div className="mt-1 pt-1 border-t border-[#F3C6C6] text-[11.5px] font-semibold text-[#991B1B] leading-snug">
                              {cell.partyOfficeNote}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Permission Matrix Table */}
            <div className="hidden md:block overflow-x-auto modern-scroll">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="table-head-modern">
                    <th className="py-3.5 px-4 min-w-[240px]">Nhóm chức năng &amp; Quyền hạn</th>
                    <th className="py-3.5 px-4 min-w-[190px]">1. Quản trị viên</th>
                    <th className="py-3.5 px-4 min-w-[190px]">2. Lãnh đạo Đảng ủy</th>
                    <th className="py-3.5 px-4 min-w-[235px]">3. Lãnh đạo đơn vị chuyên môn</th>
                    <th className="py-3.5 px-4 min-w-[195px]">4. Chuyên viên</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {PERMISSION_MATRIX_ROWS.map((row) => (
                    <tr key={row.capability} className="table-row-modern align-top">
                      <td className="py-3.5 px-4">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                          {row.group}
                        </div>
                        <div className="font-bold text-[#09090B] mt-0.5">{row.capability}</div>
                      </td>
                      {([row.admin, row.leader, row.unit_leader, row.member] as const).map(
                        (cell, idx) => (
                          <td key={idx} className="py-3.5 px-4">
                            <div className="flex items-start gap-2">
                              {cell.allowed ? (
                                <span className="mt-0.5 w-5 h-5 rounded-md bg-[#F0FDF4] border border-[#B8E9C8] text-[#166534] inline-flex items-center justify-center shrink-0">
                                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                </span>
                              ) : (
                                <span className="mt-0.5 w-5 h-5 rounded-md bg-[#F1F5F9] border border-[#CBD5E1] text-[#64748B] inline-flex items-center justify-center shrink-0">
                                  <Lock className="w-3 h-3" aria-hidden="true" />
                                </span>
                              )}
                              <div className="min-w-0">
                                <div
                                  className={`text-xs font-bold ${
                                    cell.allowed ? 'text-[#166534]' : 'text-[#64748B]'
                                  }`}
                                >
                                  {cell.allowed ? 'Được phép' : 'Hạn chế'}
                                </div>
                                <div className="text-[12.5px] font-medium text-[#334155] mt-0.5 leading-snug">
                                  {cell.note}
                                </div>
                                {cell.partyOfficeNote && (
                                  <div className="mt-1.5 pt-1.5 border-t border-[#F3C6C6] text-[12px] font-semibold text-[#991B1B] leading-snug">
                                    {cell.partyOfficeNote}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                        )
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>

          {/* Active Security Guardrails */}
          <SectionCard accent="slate">
            <div className="px-6 py-4 glass-section-header">
              <h3 className="text-base font-extrabold tracking-tight text-[#09090B]">
                Cơ chế ràng buộc an toàn đang kích hoạt
              </h3>
              <p className="text-[13px] font-medium text-[#334155] mt-0.5">
                Các nguyên tắc bảo vệ cấu hình giúp ngăn ngừa mất dữ liệu liên kết và khóa nhầm tài khoản quản trị.
              </p>
            </div>
            <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-4">
              {SECURITY_GUARDRAILS.map((item) => (
                <div
                  key={item.title}
                  className="rounded-xl glass-mirror-sub p-4 flex items-start gap-3"
                >
                  <span className="w-8 h-8 rounded-lg bg-[#FFF5F5] border border-[#F3C6C6] text-[#991B1B] flex items-center justify-center shrink-0 mt-0.5">
                    <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-[#09090B]">{item.title}</div>
                    <p className="text-[13px] text-[#334155] mt-1 leading-relaxed">
                      {item.detail}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>
      )}

      {/* TAB 3: SYNC & QUICK ASSIGNMENT */}
      {activeTab === 'sync' && (
        <div className="space-y-6">
          <SectionCard accent="blue" className="p-6">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold tracking-tight text-[#09090B]">
                  Trạng thái đồng bộ dữ liệu Đơn vị – Nhiệm vụ – Chỉ tiêu
                </h2>
                <p className="text-[13px] font-medium text-[#334155] mt-1">
                  Đảm bảo mọi nhiệm vụ và chỉ tiêu đều gắn đúng mã đơn vị chuẩn để cán bộ từng đơn vị nhận việc và cập nhật tiến độ chính xác.
                </p>
              </div>

              {isAdmin && (
                <button
                  type="button"
                  disabled={syncing}
                  onClick={handleRunSync}
                  className="btn-3d-primary gap-2 px-4 py-2 text-sm whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} aria-hidden="true" />
                  <span>{syncing ? 'Đang đồng bộ…' : 'Đồng bộ danh mục & ánh xạ đơn vị'}</span>
                </button>
              )}
            </div>
          </SectionCard>

          <section
            aria-label="Chỉ số trạng thái đồng bộ hệ thống"
            className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4"
          >
            <MetricCard
              label="Danh mục Đơn vị chuẩn"
              value={units.length}
              accent="slate"
              sublabel="Mở danh mục cơ quan & chi bộ"
              onClick={() => setActiveTab('units')}
            />
            <MetricCard
              label="Nhiệm vụ đã gắn mã ĐV"
              value={`${syncMetrics.linkedTasks}/${tasks.length}`}
              accent="green"
              valueTone="accent"
              sharePercent={tasks.length > 0 ? Math.round((syncMetrics.linkedTasks / tasks.length) * 100) : 100}
              sublabel={
                syncMetrics.unlinkedTasks > 0
                  ? `${syncMetrics.unlinkedTasks} nhiệm vụ cần ánh xạ`
                  : 'Đồng bộ 100%'
              }
            />
            <MetricCard
              label="Chỉ tiêu đã gắn mã ĐV"
              value={`${syncMetrics.linkedTargets}/${targets.length}`}
              accent="blue"
              valueTone="accent"
              sharePercent={targets.length > 0 ? Math.round((syncMetrics.linkedTargets / targets.length) * 100) : 100}
              sublabel={
                syncMetrics.unlinkedTargets > 0
                  ? `${syncMetrics.unlinkedTargets} chỉ tiêu cần ánh xạ`
                  : 'Đồng bộ 100%'
              }
            />
            <MetricCard
              label="Nhân sự đã gán đơn vị"
              value={`${syncMetrics.assignedUsers}/${users.length}`}
              accent="amber"
              sharePercent={users.length > 0 ? Math.round((syncMetrics.assignedUsers / users.length) * 100) : 0}
              sublabel={
                userSummary.pendingCount > 0
                  ? `${userSummary.pendingCount} tài khoản chờ cấp quyền`
                  : 'Mở danh sách tài khoản'
              }
              onClick={() => setActiveTab('users')}
            />
          </section>

          {/* Unit-Staff-Task Operational Matrix */}
          <SectionCard accent="slate">
            <div className="px-6 py-4 border-b border-[#CBD5E1] flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-[#09090B]">
                  Ma trận Đơn vị – Nhân sự phụ trách – Giao việc nhanh
                </h3>
                <p className="text-[13px] font-medium text-[#334155] mt-0.5">
                  Theo dõi nhanh các đơn vị đang hoạt động cùng cán bộ tiếp nhận để giao việc trực tiếp.
                </p>
              </div>
            </div>

            {/* Mobile Sync Matrix Cards */}
            <div className="md:hidden divide-y divide-[#E2E8F0]">
              {units
                .filter((u) => u.active)
                .map((unit) => {
                  const unitUsers = users.filter((u) => u.unitId === unit.id && u.active);
                  const taskCount =
                    unitTaskCountMap.get(unit.id) ?? unitTaskCountMap.get(unit.name) ?? 0;

                  return (
                    <div key={`m-sync-${unit.id}`} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-sm text-[#09090B] leading-snug">
                            {unit.name}
                          </div>
                          <div className="text-xs font-mono text-[#475569] mt-0.5">
                            {unit.code} · {unit.category === 'commune' ? 'Cấp xã' : 'Tổ chức Đảng'}
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded-md bg-[#F1F5F9] border border-[#CBD5E1] font-mono text-xs font-extrabold tabular-nums text-[#09090B] shrink-0">
                          {taskCount} việc
                        </span>
                      </div>

                      <div className="text-xs">
                        {unitUsers.length === 0 ? (
                          <span className="font-medium text-[#64748B]">
                            Chưa phân công cán bộ tài khoản
                          </span>
                        ) : (
                          <div className="space-y-1">
                            {unitUsers.map((uu) => (
                              <div
                                key={uu.uid}
                                className="font-semibold text-[#09090B] flex items-center gap-1.5"
                              >
                                <CheckCircle2
                                  className="w-3.5 h-3.5 text-[#166534] shrink-0"
                                  aria-hidden="true"
                                />
                                <span>
                                  {uu.displayName}
                                  {uu.jobTitle ? ` · ${uu.jobTitle}` : ''}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {isAdmin && (
                        <div className="pt-1 flex justify-end">
                          <button
                            type="button"
                            onClick={() => onQuickAssignToUnit(unit, unitUsers[0])}
                            className="btn-3d-outline-crimson btn-3d-sm min-h-[38px] gap-1.5 px-3.5 py-1.5 text-xs"
                          >
                            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                            Giao việc nhanh
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>

            {/* Desktop Sync Matrix Table */}
            <div className="hidden md:block overflow-x-auto modern-scroll">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#CBD5E1] bg-[#F8FAFC] text-xs font-bold uppercase tracking-wide text-[#1E293B]">
                    <th className="py-3.5 px-4 min-w-[220px]">Đơn vị đang hoạt động</th>
                    <th className="py-3.5 px-4 min-w-[240px]">Cán bộ đã phân công</th>
                    <th className="py-3.5 px-3 w-28 text-right">Nhiệm vụ giao</th>
                    {isAdmin && <th className="py-3.5 px-4 w-40 text-right">Giao việc nhanh</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#CBD5E1]">
                  {units
                    .filter((u) => u.active)
                    .map((unit) => {
                      const unitUsers = users.filter((u) => u.unitId === unit.id && u.active);
                      const taskCount =
                        unitTaskCountMap.get(unit.id) ?? unitTaskCountMap.get(unit.name) ?? 0;

                      return (
                        <tr key={unit.id} className="hover:bg-[#F8FAFC] transition-colors">
                          <td className="py-3.5 px-4">
                            <div className="font-semibold text-[#09090B]">{unit.name}</div>
                            <div className="text-xs font-mono text-[#334155] mt-0.5">
                              {unit.code} · {unit.category === 'commune' ? 'Cấp xã' : 'Tổ chức Đảng'}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-[13px]">
                            {unitUsers.length === 0 ? (
                              <span className="font-medium text-[#64748B]">Chưa phân công cán bộ tài khoản</span>
                            ) : (
                              <div className="space-y-0.5">
                                {unitUsers.map((uu) => (
                                  <div key={uu.uid} className="font-semibold text-[#09090B] flex items-center gap-1.5">
                                    <CheckCircle2 className="w-3.5 h-3.5 text-[#166534] shrink-0" aria-hidden="true" />
                                    <span>{uu.displayName}</span>
                                    {uu.jobTitle && (
                                      <span className="text-[#334155] font-normal">· {uu.jobTitle}</span>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-3 text-right font-mono font-bold tabular-nums text-[#09090B]">
                            {taskCount}
                          </td>
                          {isAdmin && (
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => onQuickAssignToUnit(unit, unitUsers[0])}
                                className="btn-3d-outline-crimson btn-3d-sm gap-1.5 px-3 py-1.5 text-sm whitespace-nowrap"
                              >
                                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                                Giao việc
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>
      )}

      {/* TAB 5: ADMIN CENTRAL STORAGE & GOVERNANCE DASHBOARD */}
      {activeTab === 'storage' && isAdmin && (
        <CentralStorageAdminDashboard
          config={storageConfig}
          units={units}
          users={users}
          tasks={tasks}
          targets={targets}
          logs={logs}
          isAdmin={isAdmin}
          isCloudActive={isCloudActive}
          authUser={authUser}
          actorEmail={currentProfile?.email || authUser?.email || ''}
          storageMode={storageMode}
          sheetsDriveDirtyCount={sheetsDriveDirtyCount}
          sheetsDriveLastSourceLabel={sheetsDriveLastSourceLabel}
          sheetsDriveLastSyncedAtIso={sheetsDriveLastSyncedAtIso}
          driveTokenReady={driveTokenReady}
          driveConnectedEmail={driveConnectedEmail}
          driveConnecting={driveConnecting}
          publicDriveConfig={publicDriveConfig}
          onPublicDriveConfigUpdated={onPublicDriveConfigUpdated}
          onConnectGoogleDrive={onConnectGoogleDrive}
          onDisconnectGoogleDrive={onDisconnectGoogleDrive}
          onSaveConfig={onSaveStorageConfig}
          onChangeStorageMode={onChangeStorageMode}
          onRefreshUsersFromServer={onRefreshUsersFromServer}
          onWorkspaceSyncedFromSheet={onWorkspaceSyncedFromSheet}
          onOpenUserDirectory={() => setActiveTab('users')}
          onNotify={onNotify}
        />
      )}

      {/* TAB 6: ADMIN API USAGE & QUOTA MONITOR */}
      {activeTab === 'api_usage' && isAdmin && (
        <ApiUsageMonitorPanel
          isAdmin={isAdmin}
          isCloudActive={isCloudActive}
          authUser={authUser}
          storageConfig={storageConfig}
          onNotify={onNotify}
        />
      )}

      {/* TAB 7: AI & SYSTEM CONFIGURATION GUIDE */}
      {activeTab === 'guide' && (
        <SystemSetupGuidePanel
          isAdmin={isAdmin}
          authUser={authUser}
          sheetConnected={sheetConnected}
          storageConfig={storageConfig}
          driveTokenReady={driveTokenReady}
          driveConnectedEmail={driveConnectedEmail}
          driveConnecting={driveConnecting}
          onConnectGoogleDrive={onConnectGoogleDrive}
          activeUnitsCount={unitSummary.active}
          totalUnitsCount={unitSummary.total}
          pendingUsersCount={userSummary.pendingCount}
          unlinkedRecordsCount={
            syncMetrics.unlinkedTasks + syncMetrics.unlinkedTargets
          }
          onNavigateTab={(targetTab) => setActiveTab(targetTab)}
          onNotify={onNotify}
        />
      )}

      {/* UNIT CREATE / EDIT MODAL */}
      {(creatingUnit || editingUnit) && (
        <UnitEditModal
          unit={editingUnit}
          nextOrder={units.length + 1}
          onClose={() => {
            setCreatingUnit(false);
            setEditingUnit(null);
          }}
          onSave={onSaveUnit}
        />
      )}

      {/* USER CREATE / ASSIGNMENT MODAL */}
      {(creatingUser || editingUser) && (
        <UserAssignmentModal
          units={units.filter((u) => u.active)}
          editingUser={editingUser}
          currentUserUid={currentUserUid}
          onClose={() => {
            setCreatingUser(false);
            setEditingUser(null);
          }}
          onCreateUser={onCreateSheetUser}
          onSaveUser={onSaveUserAssignment}
        />
      )}
    </div>
  );
}

interface UnitEditModalProps {
  unit: UnitConfig | null;
  nextOrder: number;
  onClose: () => void;
  onSave: (
    payload: Omit<UnitConfig, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>,
    existingUnit: UnitConfig | null
  ) => Promise<void> | void;
}

function UnitEditModal({ unit, nextOrder, onClose, onSave }: UnitEditModalProps) {
  const [code, setCode] = useState(unit?.code ?? '');
  const [name, setName] = useState(unit?.name ?? '');
  const [category, setCategory] = useState<UnitCategory>(unit?.category ?? 'commune');
  const [isFocalAgency, setIsFocalAgency] = useState<boolean>(unit?.isFocalAgency ?? false);
  const [headName, setHeadName] = useState(unit?.headName ?? '');
  const [headTitle, setHeadTitle] = useState(unit?.headTitle ?? '');
  const [sortOrder, setSortOrder] = useState<number>(unit?.sortOrder ?? nextOrder);
  const [active, setActive] = useState<boolean>(unit?.active ?? true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = validateUnitInput({ code, name, headName, headTitle, sortOrder });
    if (!res.valid) {
      setErrors(res.errors);
      return;
    }
    setErrors({});
    setSubmitError(null);
    setSaving(true);
    try {
      await onSave(
        {
          code: code.trim(),
          name: name.trim(),
          category,
          isFocalAgency,
          headName: headName.trim(),
          headTitle: headTitle.trim(),
          sortOrder,
          active,
        },
        unit
      );
      onClose();
    } catch (err) {
      setSubmitError(
        formatUserFacingError(err, 'Không thể lưu cấu hình đơn vị. Vui lòng thử lại.')
      );
    } finally {
      setSaving(false);
    }
  };

  const fieldClass =
    'w-full px-3 py-2 text-sm input-modern placeholder:text-[#64748B]';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-[#09090B]/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="unit-modal-title"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-lg max-h-[92dvh] flex flex-col modal-panel rounded-t-3xl sm:rounded-[1.125rem] mobile-sheet-enter sm:animate-none overflow-hidden">
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0" aria-hidden="true">
          <span className="w-10 h-1 rounded-full bg-[#CBD5E1]" />
        </div>
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-[#D8E0EA] bg-white/75 flex items-center justify-between gap-3 shrink-0">
          <h2 id="unit-modal-title" className="text-base font-bold tracking-tight text-[#09090B] truncate">
            {unit ? `Cấu hình đơn vị · ${unit.code}` : 'Thêm đơn vị / tổ chức Đảng mới'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ đơn vị"
            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center text-[#1E293B] hover:text-[#09090B] hover:bg-[#E2E8F0] rounded-xl cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="flex flex-col flex-1 min-h-0">
          <div className="p-4 sm:p-6 space-y-4 text-sm overflow-y-auto modern-scroll flex-1">
          {submitError && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[13px] font-semibold text-[#991B1B] flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{submitError}</span>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="unit-code" className="block text-[13px] font-bold text-[#09090B] mb-1">
                Mã đơn vị *
              </label>
              <input
                id="unit-code"
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="VD: DV-16"
                className={`${fieldClass} font-mono`}
              />
              {errors.code && <p className="mt-1 text-xs font-semibold text-[#991B1B]">{errors.code}</p>}
            </div>

            <div>
              <label htmlFor="unit-category" className="block text-[13px] font-bold text-[#09090B] mb-1">
                Phân loại *
              </label>
              <select
                id="unit-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as UnitCategory)}
                className={fieldClass}
              >
                <option value="commune">Đơn vị cấp xã</option>
                <option value="party_cell">Tổ chức cơ sở Đảng</option>
              </select>
            </div>

            <div>
              <label htmlFor="unit-order" className="block text-[13px] font-bold text-[#09090B] mb-1">
                Thứ tự
              </label>
              <input
                id="unit-order"
                type="number"
                min={1}
                max={500}
                value={sortOrder}
                onChange={(e) => setSortOrder(Number(e.target.value))}
                className={`${fieldClass} font-mono`}
              />
              {errors.sortOrder && <p className="mt-1 text-xs font-semibold text-[#991B1B]">{errors.sortOrder}</p>}
            </div>
          </div>

          <div>
            <label htmlFor="unit-name" className="block text-[13px] font-bold text-[#09090B] mb-1">
              Tên đơn vị / Tổ chức cơ sở Đảng *
            </label>
            <input
              id="unit-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="VD: Ban Chỉ huy Phòng thủ dân sự xã"
              className={fieldClass}
            />
            {errors.name && <p className="mt-1 text-xs font-semibold text-[#991B1B]">{errors.name}</p>}
            {unit && unit.name !== name.trim() && (
              <p className="mt-1 text-xs font-medium text-[#1E40AF]">
                Tên đơn vị mới sẽ tự động đồng bộ sang các nhiệm vụ, chỉ tiêu và nhân sự thuộc đơn vị này.
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="unit-head" className="block text-[13px] font-bold text-[#09090B] mb-1">
                Thủ trưởng / Bí thư phụ trách
              </label>
              <input
                id="unit-head"
                type="text"
                value={headName}
                onChange={(e) => setHeadName(e.target.value)}
                placeholder="VD: Nguyễn Văn A"
                className={fieldClass}
              />
            </div>

            <div>
              <label htmlFor="unit-head-title" className="block text-[13px] font-bold text-[#09090B] mb-1">
                Chức vụ
              </label>
              <input
                id="unit-head-title"
                type="text"
                value={headTitle}
                onChange={(e) => setHeadTitle(e.target.value)}
                placeholder="VD: Trưởng đơn vị / Bí thư Chi bộ"
                className={fieldClass}
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-4 pt-1">
            <label className="inline-flex items-center gap-2 text-sm font-medium text-[#09090B] cursor-pointer">
              <input
                type="checkbox"
                checked={isFocalAgency}
                onChange={(e) => setIsFocalAgency(e.target.checked)}
                className="w-4 h-4 accent-[#991B1B] rounded"
              />
              <span>Là cơ quan đầu mối theo dõi</span>
            </label>

            <label className="inline-flex items-center gap-2 text-sm font-medium text-[#09090B] cursor-pointer">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
                className="w-4 h-4 accent-[#991B1B] rounded"
              />
              <span>Đang hoạt động (hiển thị khi giao việc)</span>
            </label>
          </div>

          </div>

          <div className="px-4 sm:px-6 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:py-4 border-t border-[#D8E0EA] bg-white/85 backdrop-blur-md grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2.5 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="btn-3d-secondary min-h-[44px] sm:min-h-0 px-4 py-2 text-sm"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={saving}
              className="btn-3d-primary min-h-[44px] sm:min-h-0 gap-2 px-4 py-2 text-sm"
            >
              <Save className="w-4 h-4" aria-hidden="true" />
              {saving ? 'Đang lưu…' : 'Lưu cấu hình'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function UserRoleStack({
  roles,
  isPartyOfficeEquiv = false,
  pendingAdminNote = false,
}: {
  roles: UserRole[];
  isPartyOfficeEquiv?: boolean;
  pendingAdminNote?: boolean;
}) {
  const normalized = normalizeUserRoles(roles);

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-1.5">
        {normalized.map((role) => {
          const isAdminVisual =
            role === 'admin' || (role === 'unit_leader' && isPartyOfficeEquiv);
          const colorClass = isAdminVisual
            ? 'text-[#991B1B] bg-[#FFF5F5] border-[#F3C6C6]'
            : role === 'leader'
            ? 'text-[#B45309] bg-[#FFFBEB] border-[#F6D28B]'
            : role === 'unit_leader'
            ? 'text-[#1E40AF] bg-[#EFF6FF] border-[#BFDBFE]'
            : 'text-[#334155] bg-[#F8FAFC] border-[#CBD5E1]';

          return (
            <span
              key={role}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[12px] font-bold leading-snug ${colorClass}`}
            >
              {isAdminVisual ? (
                <Shield className="w-3 h-3 shrink-0" aria-hidden="true" />
              ) : role === 'leader' ? (
                <ShieldCheck className="w-3 h-3 shrink-0" aria-hidden="true" />
              ) : role === 'unit_leader' ? (
                <Briefcase className="w-3 h-3 shrink-0" aria-hidden="true" />
              ) : (
                <UserCheck className="w-3 h-3 shrink-0" aria-hidden="true" />
              )}
              <span>{USER_ROLE_META[role].label}</span>
            </span>
          );
        })}
      </div>
      {isPartyOfficeEquiv && (
        <div className="text-[11.5px] font-semibold text-[#991B1B]">
          Quyền tương đương Quản trị viên
        </div>
      )}
      {pendingAdminNote && (
        <div className="text-[11.5px] font-semibold text-[#991B1B]">
          Chờ duyệt quyền quản trị sau đăng nhập
        </div>
      )}
    </div>
  );
}

interface UserAssignmentModalProps {
  units: UnitConfig[];
  editingUser: DirectoryUserRecord | null;
  currentUserUid: string;
  onClose: () => void;
  onCreateUser: (payload: {
    email: string;
    displayName: string;
    password: string;
    unitId: string;
    unitName: string;
    jobTitle: string;
    role: UserRole;
    roles: UserRole[];
    status: AccountStatus;
    note?: string;
  }) => Promise<void> | void;
  onSaveUser: (
    targetUser: DirectoryUserRecord,
    updates: {
      displayName: string;
      unitId: string;
      unitName: string;
      jobTitle: string;
      role: UserRole;
      roles: UserRole[];
      status: AccountStatus;
      active: boolean;
      newPassword?: string;
    }
  ) => Promise<void> | void;
}

const ROLE_PICKER_OPTIONS: {
  role: UserRole;
  index: string;
  hint: string;
  icon: typeof Shield;
  selectedBorder: string;
  selectedBg: string;
  accentText: string;
}[] = [
  {
    role: 'admin',
    index: '1',
    hint: 'Toàn quyền hệ thống, danh mục đơn vị, nhân sự & cấu hình lưu trữ/API',
    icon: Shield,
    selectedBorder: 'border-[#DC2626] ring-1 ring-[#DC2626]/20',
    selectedBg: 'bg-[#FFF5F5]',
    accentText: 'text-[#991B1B]',
  },
  {
    role: 'leader',
    index: '2',
    hint: 'Xem toàn Đảng bộ xã, bảng xếp hạng, giao việc mới & đôn đốc nhiệm vụ',
    icon: ShieldCheck,
    selectedBorder: 'border-[#D97706] ring-1 ring-[#D97706]/20',
    selectedBg: 'bg-[#FFFBEB]',
    accentText: 'text-[#B45309]',
  },
  {
    role: 'unit_leader',
    index: '3',
    hint: 'Phân công chuyên viên, quản lý nhiệm vụ & nhập kết quả chỉ tiêu đơn vị mình',
    icon: Briefcase,
    selectedBorder: 'border-[#2563EB] ring-1 ring-[#2563EB]/20',
    selectedBg: 'bg-[#EFF6FF]',
    accentText: 'text-[#1E40AF]',
  },
  {
    role: 'member',
    index: '4',
    hint: 'Xem danh sách đơn vị & cập nhật tiến độ nhiệm vụ được giao đích danh',
    icon: UserCheck,
    selectedBorder: 'border-[#475569] ring-1 ring-[#475569]/20',
    selectedBg: 'bg-[#F8FAFC]',
    accentText: 'text-[#1E293B]',
  },
];

function UserAssignmentModal({
  units,
  editingUser,
  currentUserUid,
  onClose,
  onCreateUser,
  onSaveUser,
}: UserAssignmentModalProps) {
  const isEditMode = Boolean(editingUser);
  const initialUnitId = editingUser?.unitId ?? (units[0]?.id ?? '');

  const [displayName, setDisplayName] = useState(editingUser?.displayName ?? '');
  const [email, setEmail] = useState(editingUser?.email ?? '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [unitId, setUnitId] = useState(initialUnitId);
  const [jobTitle, setJobTitle] = useState(editingUser?.jobTitle ?? '');
  const [selectedRoles, setSelectedRoles] = useState<UserRole[]>(() =>
    editingUser ? getUserRoles(editingUser) : ['member']
  );
  const [roleValidationHint, setRoleValidationHint] = useState<string | null>(null);
  const [status, setStatus] = useState<AccountStatus>(() =>
    editingUser ? resolveUserStatus(editingUser) : 'active'
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const isProtectedRootAdmin =
    Boolean(editingUser) &&
    (Boolean(editingUser!.isRootAdmin) ||
      editingUser!.email.toLowerCase() === ADMIN_EMAIL.toLowerCase());
  const isSelfAccount = Boolean(editingUser && editingUser.uid === currentUserUid);
  const isRoleAndStatusLocked = isProtectedRootAdmin || isSelfAccount;

  const canOmitUnit =
    selectedRoles.includes('admin') || selectedRoles.includes('leader');

  const toggleRole = (roleToToggle: UserRole) => {
    if (isRoleAndStatusLocked) return;
    setRoleValidationHint(null);
    setSelectedRoles((prev) => {
      if (prev.includes(roleToToggle)) {
        if (prev.length <= 1) {
          setRoleValidationHint('Tài khoản cần giữ ít nhất 1 vai trò phân quyền.');
          return prev;
        }
        return USER_ROLES.filter((r) => prev.includes(r) && r !== roleToToggle);
      }
      return USER_ROLES.filter((r) => prev.includes(r) || r === roleToToggle);
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = validateUserDirectoryInput({
      displayName,
      email,
      unitId,
      jobTitle,
      requireEmail: !isEditMode,
      allowUsername: true,
      allowEmptyUnit: canOmitUnit,
    });
    const nextErrors = { ...res.errors };

    if (!isEditMode) {
      if (!password) {
        nextErrors.password = 'Vui lòng nhập mật khẩu khởi tạo (tối thiểu 6 ký tự).';
      } else if (password.length < 6) {
        nextErrors.password = 'Mật khẩu phải có ít nhất 6 ký tự.';
      }
    } else if (password && password.length < 6) {
      nextErrors.password = 'Mật khẩu mới phải có ít nhất 6 ký tự (hoặc để trống nếu giữ nguyên).';
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    const matchedUnit = units.find((u) => u.id === unitId);
    const unitName = matchedUnit?.name ?? (unitId ? editingUser?.unitName ?? '' : '');
    const normalizedRoles = normalizeUserRoles(selectedRoles);
    const primaryRole = getPrimaryUserRole(normalizedRoles);

    setErrors({});
    setSubmitError(null);
    setSaving(true);
    try {
      if (editingUser) {
        const existingRoles = getUserRoles(editingUser);
        const finalRoles = isProtectedRootAdmin
          ? normalizeUserRoles(['admin', ...existingRoles], 'admin')
          : isSelfAccount
          ? existingRoles
          : normalizedRoles;
        const finalStatus: AccountStatus = isRoleAndStatusLocked ? 'active' : status;
        await onSaveUser(editingUser, {
          displayName: displayName.trim(),
          unitId: unitId.trim(),
          unitName,
          jobTitle: jobTitle.trim(),
          role: getPrimaryUserRole(finalRoles),
          roles: finalRoles,
          status: finalStatus,
          active: finalStatus === 'active',
          newPassword: password || undefined,
        });
      } else {
        await onCreateUser({
          email: email.trim().toLowerCase(),
          displayName: displayName.trim(),
          password,
          unitId: unitId.trim(),
          unitName,
          jobTitle: jobTitle.trim(),
          role: primaryRole,
          roles: normalizedRoles,
          status,
        });
      }
      onClose();
    } catch (err) {
      setSubmitError(
        formatUserFacingError(
          err,
          isEditMode
            ? 'Không thể lưu phân quyền tài khoản. Vui lòng thử lại.'
            : 'Không thể tạo tài khoản mới. Vui lòng thử lại.'
        )
      );
    } finally {
      setSaving(false);
    }
  };

  const fieldClass =
    'w-full px-3 py-2 text-sm input-modern placeholder:text-[#64748B]';

  const selectedUnitName = units.find((u) => u.id === unitId)?.name ?? '';
  const hasPartyOfficeEquiv =
    selectedRoles.includes('unit_leader') &&
    !selectedRoles.includes('admin') &&
    isPartyOfficeUnit(unitId, selectedUnitName);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-[#09090B]/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="user-modal-title"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-xl max-h-[92dvh] flex flex-col modal-panel rounded-t-3xl sm:rounded-[1.125rem] mobile-sheet-enter sm:animate-none overflow-hidden">
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0" aria-hidden="true">
          <span className="w-10 h-1 rounded-full bg-[#CBD5E1]" />
        </div>
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-[#D8E0EA] bg-white/75 flex items-center justify-between gap-3 shrink-0">
          <h2 id="user-modal-title" className="text-base font-bold tracking-tight text-[#09090B] truncate">
            {isEditMode
              ? 'Phân quyền & cập nhật tài khoản'
              : 'Tạo tài khoản mới & lưu Google Sheet'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ người dùng"
            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center text-[#1E293B] hover:text-[#09090B] hover:bg-[#E2E8F0] rounded-xl cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="flex flex-col flex-1 min-h-0">
          <div className="p-4 sm:p-6 space-y-4 text-sm overflow-y-auto modern-scroll flex-1">
            {submitError && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[13px] font-semibold text-[#991B1B] flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{submitError}</span>
              </div>
            )}

            <div>
              <label htmlFor="user-name" className="block text-[13px] font-bold text-[#09090B] mb-1">
                Họ và tên cán bộ *
              </label>
              <input
                id="user-name"
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="VD: Nguyễn Văn Bình"
                className={fieldClass}
              />
              {errors.displayName && (
                <p className="mt-1 text-xs font-semibold text-[#991B1B]">{errors.displayName}</p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="user-email" className="block text-[13px] font-bold text-[#09090B] mb-1">
                  Tên đăng nhập hoặc Email *
                </label>
                <input
                  id="user-email"
                  type="text"
                  disabled={isEditMode}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="VD: canbo.vanphong hoặc ten@huonglap.vn"
                  className={`${fieldClass} font-mono`}
                />
                {errors.email && (
                  <p className="mt-1 text-xs font-semibold text-[#991B1B]">{errors.email}</p>
                )}
              </div>

              <div>
                <label htmlFor="user-password" className="block text-[13px] font-bold text-[#09090B] mb-1">
                  <span className="inline-flex items-center gap-1">
                    <KeyRound className="w-3.5 h-3.5 text-[#475569]" aria-hidden="true" />
                    {isEditMode ? 'Đặt lại mật khẩu mới (tùy chọn)' : 'Mật khẩu đăng nhập *'}
                  </span>
                </label>
                <div className="relative">
                  <input
                    id="user-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={isEditMode ? 'Để trống nếu giữ mật khẩu cũ' : 'Ít nhất 6 ký tự'}
                    className={`${fieldClass} pr-10`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#475569] hover:text-[#09090B] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {errors.password && (
                  <p className="mt-1 text-xs font-semibold text-[#991B1B]">{errors.password}</p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="user-unit" className="block text-[13px] font-bold text-[#09090B] mb-1">
                  Đơn vị trực thuộc {canOmitUnit ? '(tùy chọn)' : '*'}
                </label>
                <select
                  id="user-unit"
                  value={unitId}
                  onChange={(e) => setUnitId(e.target.value)}
                  className={fieldClass}
                >
                  <option value="">
                    {canOmitUnit ? '-- Không giới hạn đơn vị --' : '-- Chọn đơn vị --'}
                  </option>
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
                {errors.unitId && (
                  <p className="mt-1 text-xs font-semibold text-[#991B1B]">{errors.unitId}</p>
                )}
              </div>

              <div>
                <label htmlFor="user-job" className="block text-[13px] font-bold text-[#09090B] mb-1">
                  Chức danh / Vị trí
                </label>
                <input
                  id="user-job"
                  type="text"
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  placeholder="VD: Chuyên viên / Bí thư Chi bộ"
                  className={fieldClass}
                />
              </div>
            </div>

            {/* Multi-role Selector */}
            <fieldset className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <legend className="text-[13px] font-bold text-[#09090B]">
                  Vai trò phân quyền (có thể gán nhiều vai trò kiêm nhiệm) *
                </legend>
                <span className="font-mono text-[11.5px] font-bold text-[#475569]">
                  Đã chọn {selectedRoles.length}/4
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {ROLE_PICKER_OPTIONS.map((opt) => {
                  const checked = selectedRoles.includes(opt.role);
                  const RoleIcon = opt.icon;
                  return (
                    <label
                      key={opt.role}
                      className={`flex items-start gap-2.5 p-3 rounded-xl border transition-all select-none ${
                        isRoleAndStatusLocked
                          ? 'opacity-70 cursor-not-allowed'
                          : 'cursor-pointer hover:border-[#94A3B8]'
                      } ${
                        checked
                          ? `${opt.selectedBg} ${opt.selectedBorder}`
                          : 'bg-white/75 border-[#CBD5E1]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={isRoleAndStatusLocked}
                        checked={checked}
                        onChange={() => toggleRole(opt.role)}
                        className="mt-0.5 w-4 h-4 accent-[#991B1B] rounded shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div
                          className={`inline-flex items-center gap-1.5 text-[13px] font-extrabold leading-snug ${
                            checked ? opt.accentText : 'text-[#09090B]'
                          }`}
                        >
                          <RoleIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            {opt.index}. {USER_ROLE_META[opt.role].label}
                          </span>
                        </div>
                        <p className="text-[11.5px] font-medium text-[#475569] mt-0.5 leading-snug">
                          {opt.hint}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>

              {roleValidationHint && (
                <p className="text-xs font-semibold text-[#991B1B]">{roleValidationHint}</p>
              )}

              {selectedRoles.length > 1 && (
                <div className="px-3 py-2 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] text-xs font-semibold text-[#166534] leading-relaxed">
                  Đang gán <strong>{selectedRoles.length} vai trò kiêm nhiệm</strong>:{' '}
                  {formatRoleDisplayLabel({
                    role: getPrimaryUserRole(selectedRoles),
                    roles: selectedRoles,
                    unitId,
                    unitName: selectedUnitName,
                  })}
                  . Tài khoản sẽ được cộng gộp đầy đủ quyền hạn của tất cả các vai trò đã chọn.
                </div>
              )}

              {hasPartyOfficeEquiv && (
                <div className="px-3 py-2 rounded-xl bg-[#FFF5F5] border border-[#F3C6C6] text-xs font-semibold text-[#991B1B] leading-relaxed">
                  Lãnh đạo Văn phòng Đảng ủy sẽ tự động được cấp toàn quyền tương đương Quản trị viên ngay khi lưu.
                </div>
              )}
            </fieldset>

            <div>
              <label htmlFor="user-status" className="block text-[13px] font-bold text-[#09090B] mb-1">
                Trạng thái truy cập tài khoản
              </label>
              <select
                id="user-status"
                disabled={isRoleAndStatusLocked}
                value={status}
                onChange={(e) => setStatus(e.target.value as AccountStatus)}
                className={fieldClass}
              >
                <option value="active">Đang hoạt động (cho phép đăng nhập ngay)</option>
                <option value="pending">Chờ cấp quyền (chưa cho phép đăng nhập)</option>
                {isEditMode && (
                  <option value="locked">Tạm khóa tài khoản</option>
                )}
              </select>
            </div>

            {isRoleAndStatusLocked && (
              <div className="px-3.5 py-2.5 rounded-xl bg-[#FFFBEB] border border-[#F6D28B] text-xs font-medium text-[#78350F] flex items-start gap-2">
                <Lock className="w-3.5 h-3.5 text-[#B45309] shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  {isProtectedRootAdmin
                    ? 'Tài khoản Quản trị gốc được bảo vệ cố định vai trò Quản trị viên và trạng thái hoạt động.'
                    : 'Bảo vệ an toàn: Bạn không thể tự hạ quyền hoặc tự khóa tài khoản đang đăng nhập.'}
                </span>
              </div>
            )}
          </div>

          <div className="px-4 sm:px-6 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:py-4 border-t border-[#D8E0EA] bg-white/85 backdrop-blur-md grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2.5 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="btn-3d-secondary min-h-[44px] sm:min-h-0 px-4 py-2 text-sm"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={saving}
              className="btn-3d-primary min-h-[44px] sm:min-h-0 gap-2 px-4 py-2 text-sm"
            >
              <Save className="w-4 h-4" aria-hidden="true" />
              {saving
                ? 'Đang lưu…'
                : isEditMode
                ? 'Lưu phân quyền'
                : 'Tạo tài khoản'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
