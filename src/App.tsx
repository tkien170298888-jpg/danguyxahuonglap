import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Eye,
  FileSpreadsheet,
  LogIn,
  LogOut,
  RefreshCw,
  Settings2,
  X,
} from 'lucide-react';
import {
  ActivityLogItem,
  COMMUNE_UNITS,
  DEFAULT_STORAGE_CONFIG,
  FOCAL_AGENCIES,
  INITIAL_TASK_FILTERS,
  NavSection,
  PARTY_CELLS,
  StorageConfigRecord,
  TargetCategory,
  TargetItem,
  TargetReconciliationOperation,
  TaskFilterState,
  TaskItem,
  UnitConfig,
  UnitDirectoryRecord,
  UserProfileRecord,
  UserRole,
} from './types/domain';
import {
  BROWSER_LOCAL_STORAGE_KEYS,
  BROWSER_SESSION_STORAGE_KEYS,
} from './constants/storageKeys';
import {
  type AuthAccountSession,
  type AuthBootstrapStatus,
  bootstrapFirstAdminApi,
  changeOwnPasswordApi,
  createSheetAccountByAdminApi,
  deleteSheetAccountByAdminApi,
  fetchAuthenticatedWorkspaceStateApi,
  fetchDirectoryForAssignApi,
  fetchPublicWorkspaceSummaryApi,
  getBootstrapStatusApi,
  hydrateAuthSessionApi,
  listSheetUsersApi,
  loginSheetAccountApi,
  loginWithFirebaseGoogleApi,
  logoutSheetAccountApi,
  readWorkspaceFromSheetApi,
  registerSheetAccountApi,
  saveAuthenticatedWorkspaceStateApi,
  type SheetAccountPublicRecord,
  syncAccountsWithGoogleSheetApi,
  syncWorkspaceToSheetApi,
  updateSheetAccountByAdminApi,
} from './services/sheetAuthClient';
import { signOut as firebaseSignOut } from 'firebase/auth';
import {
  auth as firebaseAuth,
  connectGoogleDrive,
  disconnectGoogleWorkspace,
  FIREBASE_PROJECT_ID,
  getDriveAccessToken,
  getWorkspaceConnectedAccount,
  isEmbeddedInIframe,
  resolveGoogleRedirectResult,
  signInWithGooglePopup,
  signInWithGoogleRedirect,
  subscribeWorkspaceAuthChange,
} from './firebase';
import {
  uploadDocumentToGoogleDrive,
  verifyOrCreateAppFolders,
} from './services/googleDriveService';
import { classifyGoogleAuthError } from './utils/authError';
import {
  computeKpiSummary,
  formatVnDateTime,
  toIsoDateString,
} from './utils/taskLogic';
import {
  buildEnableAiDriveSyncConfig,
  type EditableStorageConfig,
} from './utils/storageConfig';
import {
  DEFAULT_HERO_DISPLAY_CONFIG,
  HERO_DISPLAY_LIMITS,
  HeroCustomSlideRecord,
  HeroDisplayConfig,
  loadLocalHeroCustomSlides,
  loadLocalHeroDisplayConfig,
  sanitizeHeroDisplayConfig,
  saveLocalHeroCustomSlides,
  saveLocalHeroDisplayConfig,
} from './utils/heroDisplayConfig';
import { formatUserFacingError } from './utils/errorFormat';
import {
  loadCachedStorageConfig,
  loadSheetsDriveWorkspaceCache,
  loadWorkspaceStorageMode,
  saveCachedStorageConfig,
  saveSheetsDriveWorkspaceCache,
  saveWorkspaceStorageMode,
  SheetsDriveWorkspaceCache,
  WorkspaceStorageMode,
} from './utils/workspaceLocalStore';
import {
  canAccessSection,
  canEditSpecificTarget,
  canEditSpecificTask,
  computeUnitLinkageMap,
  formatRoleDisplayLabel,
  getGuestReadOnlyCapabilities,
  getPrimaryUserRole,
  getRoleCapabilities,
  isPartyOfficeUnit,
  normalizeUserRoles,
} from './utils/permissions';
import type { WorkspaceDataset } from './utils/sheetsCodec';
import { shouldShowQuickSheetBar } from './utils/storageOverviewLogic';
import type { PublicDriveDefaultConfig } from './utils/publicDriveLogic';
import {
  fetchPublicDriveConfigApi,
  uploadFileToPublicDriveApi,
} from './services/publicDriveClient';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { OverviewView } from './components/OverviewView';
import { TaskListView } from './components/TaskListView';
import { TaskDrawer } from './components/TaskDrawer';
import { RankingView } from './components/RankingView';
import { TargetsView } from './components/TargetsView';
import { LogsAccountView } from './components/LogsAccountView';
import {
  type ConfigTab,
  type DirectoryUserRecord,
  SystemConfigView,
} from './components/SystemConfigView';
import { SignOutConfirmModal } from './components/SignOutConfirmModal';
import { LoginGateView } from './components/LoginGateView';
import { WaterDropClickOverlay } from './components/WaterDropClickOverlay';
import { MobileBottomNav } from './components/MobileBottomNav';

const VALID_SECTIONS: NavSection[] = [
  'tong-quan',
  'danh-sach',
  'chi-so-xa',
  'to-chuc-dang',
  'chi-tieu',
  'cau-hinh',
  'nhat-ky',
];

function getInitialSectionFromHash(): NavSection {
  const hash = window.location.hash.replace(/^#/, '') as NavSection;
  return VALID_SECTIONS.includes(hash) ? hash : 'tong-quan';
}

const DESKTOP_SIDEBAR_STORAGE_KEY =
  BROWSER_LOCAL_STORAGE_KEYS.desktopSidebarCollapsed;
const GUEST_SESSION_STORAGE_KEY = BROWSER_SESSION_STORAGE_KEYS.guestSession;

function readGuestSessionFlag(): boolean {
  try {
    return window.sessionStorage.getItem(GUEST_SESSION_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeGuestSessionFlag(active: boolean): void {
  try {
    if (active) {
      window.sessionStorage.setItem(GUEST_SESSION_STORAGE_KEY, '1');
    } else {
      window.sessionStorage.removeItem(GUEST_SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore sessionStorage restrictions
  }
}

function buildDefaultUnitsCatalog(ownerId = 'system'): UnitConfig[] {
  const nowIso = new Date().toISOString();
  const focalSet = new Set<string>(FOCAL_AGENCIES);
  const commune: UnitConfig[] = COMMUNE_UNITS.map((name, idx) => ({
    id: `unit_xa_${String(idx + 1).padStart(2, '0')}`,
    code: `XA-${String(idx + 1).padStart(2, '0')}`,
    name,
    category: 'commune',
    isFocalAgency: focalSet.has(name),
    headName: '',
    headTitle: '',
    sortOrder: idx + 1,
    active: true,
    ownerId,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
  }));
  const partyCells: UnitConfig[] = PARTY_CELLS.map((name, idx) => ({
    id: `unit_cb_${String(idx + 1).padStart(2, '0')}`,
    code: `CB-${String(idx + 1).padStart(2, '0')}`,
    name,
    category: 'party_cell',
    isFocalAgency: false,
    headName: '',
    headTitle: '',
    sortOrder: commune.length + idx + 1,
    active: true,
    ownerId,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
  }));
  return [...commune, ...partyCells];
}

function toDirectoryUserRecord(acc: SheetAccountPublicRecord): DirectoryUserRecord {
  return {
    uid: acc.uid,
    email: acc.email,
    displayName: acc.displayName,
    department: acc.unitName || 'Chưa phân công đơn vị',
    unitId: acc.unitId,
    unitName: acc.unitName,
    jobTitle: acc.jobTitle,
    role: acc.role,
    roles: acc.roles,
    active: acc.active,
    status: acc.status,
    hasPassword: acc.hasPassword,
    isRootAdmin: acc.isRootAdmin,
    note: acc.note,
    createdAtIso: acc.createdAtIso,
    updatedAtIso: acc.updatedAtIso,
  };
}

function toProfileFromSession(session: AuthAccountSession): UserProfileRecord {
  return {
    uid: session.uid,
    email: session.email,
    displayName: session.displayName,
    department: session.unitName || 'Chưa phân công đơn vị',
    unitId: session.unitId,
    unitName: session.unitName,
    jobTitle: session.jobTitle,
    role: session.role,
    roles: session.roles,
    active: session.active,
    createdAtIso: session.createdAtIso,
    updatedAtIso: session.updatedAtIso,
  };
}

function DashboardShell() {
  const referenceDateIso = useMemo(() => toIsoDateString(new Date()), []);

  const [activeSection, setActiveSection] = useState<NavSection>(getInitialSectionFromHash);
  const [activeTargetCategory, setActiveTargetCategory] = useState<TargetCategory>('kt_xh');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(DESKTOP_SIDEBAR_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  // Google Sheet Account Auth state
  const [authUser, setAuthUser] = useState<AuthAccountSession | null>(null);
  const [bootstrapStatus, setBootstrapStatus] = useState<AuthBootstrapStatus | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const signInInFlightRef = useRef(false);

  // Guest mode state
  const [guestMode, setGuestMode] = useState<boolean>(readGuestSessionFlag);
  const [guestUnits, setGuestUnits] = useState<UnitConfig[]>([]);
  const [guestTasks, setGuestTasks] = useState<TaskItem[]>([]);
  const [guestTargets, setGuestTargets] = useState<TargetItem[]>([]);
  const [guestHeroDisplayConfig, setGuestHeroDisplayConfig] = useState<HeroDisplayConfig>({
    ...DEFAULT_HERO_DISPLAY_CONFIG,
    slideCrops: {},
    hiddenSlideIds: [],
  });
  const [guestHeroCustomSlides, setGuestHeroCustomSlides] = useState<HeroCustomSlideRecord[]>([]);
  const [guestLoading, setGuestLoading] = useState(false);
  const [guestLoadedAtIso, setGuestLoadedAtIso] = useState<string | null>(null);
  const [guestLoadError, setGuestLoadError] = useState<string | null>(null);

  // Workspace working cache + server snapshot sync
  const [storageMode, setStorageMode] = useState<WorkspaceStorageMode>(() =>
    loadWorkspaceStorageMode()
  );
  const [sheetsDriveCache, setSheetsDriveCache] = useState<SheetsDriveWorkspaceCache>(() =>
    loadSheetsDriveWorkspaceCache()
  );
  const [quickSyncBusy, setQuickSyncBusy] = useState(false);
  const [quickSyncConfirm, setQuickSyncConfirm] = useState<{
    kind: 'sheet_write' | 'sheet_read';
  } | null>(null);
  const workspaceHydratedForUidRef = useRef<string | null>(null);
  const workspaceSyncTimerRef = useRef<number | null>(null);
  const lastServerWorkspaceSigRef = useRef<string>('');

  const [serverUsers, setServerUsers] = useState<DirectoryUserRecord[]>([]);
  const [assignableDirectoryState, setAssignableDirectoryState] = useState<UnitDirectoryRecord[]>([]);
  const [localHeroDisplayConfig, setLocalHeroDisplayConfig] =
    useState<HeroDisplayConfig>(() => loadLocalHeroDisplayConfig());
  const [localHeroCustomSlides, setLocalHeroCustomSlides] =
    useState<HeroCustomSlideRecord[]>(() => loadLocalHeroCustomSlides());
  const [storageConfig, setStorageConfig] =
    useState<StorageConfigRecord | null>(() => loadCachedStorageConfig());
  const [driveTokenReady, setDriveTokenReady] = useState<boolean>(() =>
    Boolean(getDriveAccessToken())
  );
  const [driveConnectedEmail, setDriveConnectedEmail] = useState<string>(
    () => getWorkspaceConnectedAccount()?.email || ''
  );
  const [driveConnecting, setDriveConnecting] = useState(false);

  // Subscribe to in-memory Google Drive & Workspace OAuth token state
  useEffect(() => {
    return subscribeWorkspaceAuthChange(({ ready, account }) => {
      setDriveTokenReady(ready);
      setDriveConnectedEmail(account?.email || '');
    });
  }, []);

  // Persist local workspace cache safely
  useEffect(() => {
    saveSheetsDriveWorkspaceCache(sheetsDriveCache);
  }, [sheetsDriveCache]);

  const setLocalUnits = useCallback(
    (updater: UnitConfig[] | ((prev: UnitConfig[]) => UnitConfig[])) => {
      setSheetsDriveCache((prev) => ({
        ...prev,
        units: typeof updater === 'function' ? updater(prev.units) : updater,
        dirtyCount: prev.dirtyCount + 1,
      }));
    },
    []
  );

  const setLocalTasks = useCallback(
    (updater: TaskItem[] | ((prev: TaskItem[]) => TaskItem[])) => {
      setSheetsDriveCache((prev) => ({
        ...prev,
        tasks: typeof updater === 'function' ? updater(prev.tasks) : updater,
        dirtyCount: prev.dirtyCount + 1,
      }));
    },
    []
  );

  const setLocalTargets = useCallback(
    (updater: TargetItem[] | ((prev: TargetItem[]) => TargetItem[])) => {
      setSheetsDriveCache((prev) => ({
        ...prev,
        targets: typeof updater === 'function' ? updater(prev.targets) : updater,
        dirtyCount: prev.dirtyCount + 1,
      }));
    },
    []
  );

  const setLocalLogs = useCallback(
    (updater: ActivityLogItem[] | ((prev: ActivityLogItem[]) => ActivityLogItem[])) => {
      setSheetsDriveCache((prev) => ({
        ...prev,
        logs: typeof updater === 'function' ? updater(prev.logs) : updater,
      }));
    },
    []
  );

  const localUnits = sheetsDriveCache.units;
  const localTasks = sheetsDriveCache.tasks;
  const localTargets = sheetsDriveCache.targets;
  const localLogs = sheetsDriveCache.logs;

  // Filters & Modals
  const [taskFilters, setTaskFilters] = useState<TaskFilterState>(INITIAL_TASK_FILTERS);
  const [drawerMode, setDrawerMode] = useState<'create' | 'edit' | null>(null);
  const [selectedTask, setSelectedTask] = useState<TaskItem | null>(null);
  const [prefillUnit, setPrefillUnit] = useState<UnitConfig | null>(null);
  const [prefillAssignee, setPrefillAssignee] = useState<UserProfileRecord | null>(null);
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [configInitialTab, setConfigInitialTab] = useState<ConfigTab>('units');
  const [activeConfigTab, setActiveConfigTab] = useState<ConfigTab>('units');
  const [configTabTrigger, setConfigTabTrigger] = useState(0);
  const [publicDriveConfig, setPublicDriveConfig] =
    useState<PublicDriveDefaultConfig | null>(null);

  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToastMessage(msg);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? null : curr));
      toastTimerRef.current = null;
    }, 3400);
  }, []);

  useEffect(() => {
    let active = true;
    if (!authUser?.uid || guestMode) {
      setPublicDriveConfig(null);
      return;
    }
    fetchPublicDriveConfigApi()
      .then((res) => {
        if (active) setPublicDriveConfig(res.config);
      })
      .catch(() => {
        // Ignore if server public drive config is unavailable
      });
    return () => {
      active = false;
    };
  }, [authUser?.uid, guestMode]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (workspaceSyncTimerRef.current !== null) {
        window.clearTimeout(workspaceSyncTimerRef.current);
      }
    };
  }, []);

  // Sync URL hash
  useEffect(() => {
    const onHashChange = () => {
      setActiveSection(getInitialSectionFromHash());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        DESKTOP_SIDEBAR_STORAGE_KEY,
        desktopSidebarCollapsed ? '1' : '0'
      );
    } catch {
      // Ignore storage write errors
    }
  }, [desktopSidebarCollapsed]);

  // Initial auth hydration & bootstrap status check
  const refreshBootstrapStatus = useCallback(async () => {
    try {
      const status = await getBootstrapStatusApi();
      setBootstrapStatus(status);
    } catch {
      // Ignore transient network errors
    }
  }, []);

  const [googleOfferRedirect, setGoogleOfferRedirect] = useState(false);

  const exchangeFirebaseGoogleToken = useCallback(
    async (idToken: string, rememberMe = true) => {
      const res = await loginWithFirebaseGoogleApi({ idToken, rememberMe });
      await refreshBootstrapStatus();
      if (res.active && res.token) {
        setAuthUser(res.user);
        writeGuestSessionFlag(false);
        setGuestMode(false);
        setAuthError(null);
        setAuthNotice(null);
        setGoogleOfferRedirect(false);
        showToast(res.message || `Chào mừng ${res.user.displayName} đã đăng nhập bằng Google.`);
        return;
      }
      setAuthError(null);
      setAuthNotice(res.message);
      showToast('Tài khoản Google đã được ghi nhận và đang chờ Quản trị viên cấp quyền.');
    },
    [refreshBootstrapStatus, showToast]
  );

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      getBootstrapStatusApi().catch(() => null),
      hydrateAuthSessionApi().catch(() => null),
      resolveGoogleRedirectResult().catch(() => null),
    ]).then(async ([status, session, redirectCred]) => {
      if (cancelled) return;
      if (status) setBootstrapStatus(status);
      if (session) {
        setAuthUser(session);
        writeGuestSessionFlag(false);
        setGuestMode(false);
        setAuthReady(true);
        return;
      }
      if (redirectCred?.user) {
        try {
          const idToken = await redirectCred.user.getIdToken();
          if (!cancelled) {
            await exchangeFirebaseGoogleToken(idToken, true);
          }
        } catch (err) {
          if (!cancelled) {
            setAuthError(
              formatUserFacingError(
                err,
                'Không thể hoàn tất đăng nhập bằng Google qua Firebase.'
              )
            );
          }
        }
      }
      if (!cancelled) {
        setAuthReady(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [exchangeFirebaseGoogleToken]);

  const isCloudActive = Boolean(
    authUser && authUser.status === 'active' && authUser.active
  );
  const isGuestActive = !isCloudActive && guestMode;

  const activeProfile = useMemo<UserProfileRecord | null>(() => {
    if (!authUser) return null;
    return toProfileFromSession(authUser);
  }, [authUser]);

  const isAccountActive = isCloudActive
    ? authUser?.active !== false && authUser?.status === 'active'
    : true;

  const effectiveRoles: UserRole[] = useMemo(() => {
    if (!isCloudActive || !authUser) return ['member'];
    return normalizeUserRoles(authUser.roles, authUser.role);
  }, [isCloudActive, authUser]);

  const capabilities = useMemo(
    () =>
      isGuestActive
        ? getGuestReadOnlyCapabilities()
        : getRoleCapabilities(
            effectiveRoles,
            isAccountActive,
            Boolean(activeProfile?.unitId),
            isPartyOfficeUnit(activeProfile?.unitId, activeProfile?.unitName)
          ),
    [
      isGuestActive,
      effectiveRoles,
      isAccountActive,
      activeProfile?.unitId,
      activeProfile?.unitName,
    ]
  );

  const isAdmin = capabilities.isAdmin;
  const currentUserUid = isCloudActive ? authUser?.uid ?? '' : '';

  const navigateSection = (sec: NavSection) => {
    if (!canAccessSection(sec, capabilities)) {
      const fallback: NavSection = capabilities.isAccountActive ? 'tong-quan' : 'nhat-ky';
      setActiveSection(fallback);
      if (window.location.hash !== `#${fallback}`) {
        window.history.replaceState(null, '', `#${fallback}`);
      }
      showToast(
        capabilities.isAccountActive
          ? 'Vai trò hiện tại không có quyền truy cập phân mục này.'
          : 'Tài khoản đang bị tạm khóa hoặc chờ cấp quyền.'
      );
      return;
    }
    setActiveSection(sec);
    if (window.location.hash !== `#${sec}`) {
      window.history.replaceState(null, '', `#${sec}`);
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  // Route guard on role changes
  useEffect(() => {
    if (!canAccessSection(activeSection, capabilities)) {
      const fallback: NavSection = capabilities.isAccountActive ? 'tong-quan' : 'nhat-ky';
      setActiveSection(fallback);
      if (window.location.hash !== `#${fallback}`) {
        window.history.replaceState(null, '', `#${fallback}`);
      }
    }
  }, [activeSection, capabilities]);

  // Refresh Admin users list & assignable colleague directory from server
  const refreshUsersAndDirectory = useCallback(async () => {
    if (!isCloudActive || !capabilities.isAccountActive || !authUser) {
      setServerUsers([]);
      setAssignableDirectoryState([]);
      return;
    }
    try {
      if (capabilities.isAdmin) {
        const res = await listSheetUsersApi();
        const mapped = res.users.map(toDirectoryUserRecord);
        setServerUsers(mapped);
        setAssignableDirectoryState(
          mapped.filter((u) => u.active).map((u) => ({
            uid: u.uid,
            displayName: u.displayName,
            unitId: u.unitId,
            unitName: u.unitName,
            jobTitle: u.jobTitle,
            role: u.role,
            roles: u.roles,
            active: u.active,
            updatedAtIso: u.updatedAtIso,
          }))
        );
        setBootstrapStatus((prev) =>
          prev ? { ...prev, sheetConnected: res.sheetConnected } : prev
        );
      } else if (capabilities.isLeader || capabilities.isUnitLeader) {
        const dir = await fetchDirectoryForAssignApi();
        setAssignableDirectoryState(dir);
        setServerUsers(activeProfile ? [activeProfile] : []);
      } else {
        setAssignableDirectoryState([]);
        setServerUsers(activeProfile ? [activeProfile] : []);
      }
    } catch {
      // Non-fatal fallback
    }
  }, [
    isCloudActive,
    capabilities.isAccountActive,
    capabilities.isAdmin,
    capabilities.isLeader,
    capabilities.isUnitLeader,
    authUser,
    activeProfile,
  ]);

  useEffect(() => {
    if (!authReady || !isCloudActive) {
      setServerUsers([]);
      setAssignableDirectoryState([]);
      workspaceHydratedForUidRef.current = null;
      lastServerWorkspaceSigRef.current = '';
      return;
    }
    void refreshUsersAndDirectory();
  }, [authReady, isCloudActive, refreshUsersAndDirectory]);

  // Hydrate authenticated workspace snapshot from server on sign-in
  useEffect(() => {
    if (!authReady || !isCloudActive || !authUser) return;
    if (workspaceHydratedForUidRef.current === authUser.uid) return;

    let cancelled = false;
    void fetchAuthenticatedWorkspaceStateApi()
      .then((snap) => {
        if (cancelled) return;
        const hasServerData =
          snap.units.length > 0 ||
          snap.tasks.length > 0 ||
          snap.targets.length > 0 ||
          snap.logs.length > 0;

        if (hasServerData) {
          setSheetsDriveCache({
            units: snap.units,
            tasks: snap.tasks,
            targets: snap.targets,
            logs: snap.logs,
            dirtyCount: 0,
            lastSyncedSource: 'sheets',
            lastSyncedAtIso: snap.updatedAtIso || new Date().toISOString(),
            lastSourceLabel: 'Đồng bộ từ máy chủ',
          });
          lastServerWorkspaceSigRef.current = JSON.stringify({
            units: snap.units,
            tasks: snap.tasks,
            targets: snap.targets,
          });
        } else {
          // Ensure default commune/party-cell catalog exists so dropdowns work immediately
          const currentCache = loadSheetsDriveWorkspaceCache();
          const initialUnits =
            currentCache.units.length > 0
              ? currentCache.units
              : buildDefaultUnitsCatalog(authUser.uid);
          if (currentCache.units.length === 0) {
            setSheetsDriveCache((prev) => ({
              ...prev,
              units: initialUnits,
            }));
          }
          const seedPayload = {
            units: initialUnits,
            tasks: currentCache.tasks,
            targets: currentCache.targets,
            logs: currentCache.logs,
          };
          lastServerWorkspaceSigRef.current = JSON.stringify({
            units: seedPayload.units,
            tasks: seedPayload.tasks,
            targets: seedPayload.targets,
          });
          void saveAuthenticatedWorkspaceStateApi(seedPayload).catch(() => {
            // Non-blocking seed
          });
        }

        if (snap.heroDisplayConfig) {
          const clean = sanitizeHeroDisplayConfig(snap.heroDisplayConfig);
          setLocalHeroDisplayConfig(clean);
          saveLocalHeroDisplayConfig(clean);
        }
        if (Array.isArray(snap.heroCustomSlides)) {
          setLocalHeroCustomSlides(snap.heroCustomSlides);
          saveLocalHeroCustomSlides(snap.heroCustomSlides);
        }

        workspaceHydratedForUidRef.current = authUser.uid;
      })
      .catch(() => {
        if (!cancelled) {
          // Allow local fallback if server state endpoint temporarily unreachable
          const fallbackUnits = buildDefaultUnitsCatalog(authUser.uid);
          setSheetsDriveCache((prev) =>
            prev.units.length > 0
              ? prev
              : { ...prev, units: fallbackUnits }
          );
          lastServerWorkspaceSigRef.current = JSON.stringify({
            units: fallbackUnits,
            tasks: sheetsDriveCache.tasks,
            targets: sheetsDriveCache.targets,
          });
          workspaceHydratedForUidRef.current = authUser.uid;
        }
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, isCloudActive, authUser]);

  // Debounced auto-save of workspace changes to server snapshot
  useEffect(() => {
    if (!authReady || !isCloudActive || !authUser) return;
    if (workspaceHydratedForUidRef.current !== authUser.uid) return;

    const currentSig = JSON.stringify({
      units: localUnits,
      tasks: localTasks,
      targets: localTargets,
    });
    if (currentSig === lastServerWorkspaceSigRef.current) {
      return;
    }

    if (workspaceSyncTimerRef.current !== null) {
      window.clearTimeout(workspaceSyncTimerRef.current);
    }
    workspaceSyncTimerRef.current = window.setTimeout(() => {
      const payloadSig = JSON.stringify({
        units: localUnits,
        tasks: localTasks,
        targets: localTargets,
      });
      void saveAuthenticatedWorkspaceStateApi({
        units: localUnits,
        tasks: localTasks,
        targets: localTargets,
        logs: localLogs,
      })
        .then(() => {
          lastServerWorkspaceSigRef.current = payloadSig;
        })
        .catch(() => {
          // Keep local cache intact on transient network failure
        });
    }, 350);

    return () => {
      if (workspaceSyncTimerRef.current !== null) {
        window.clearTimeout(workspaceSyncTimerRef.current);
      }
    };
  }, [authReady, isCloudActive, authUser, localUnits, localTasks, localTargets, localLogs]);

  // Refresh Admin users list whenever opening System Config
  useEffect(() => {
    if (authReady && isCloudActive && capabilities.isAdmin && activeSection === 'cau-hinh') {
      void refreshUsersAndDirectory();
    }
  }, [authReady, isCloudActive, capabilities.isAdmin, activeSection, refreshUsersAndDirectory]);

  // Guest Mode data loading
  const loadGuestWorkspaceData = useCallback(
    async (notifyOnSuccess = false) => {
      setGuestLoading(true);
      setGuestLoadError(null);
      try {
        const snap = await fetchPublicWorkspaceSummaryApi();
        setGuestUnits(
          snap.units.length > 0 ? snap.units : buildDefaultUnitsCatalog('guest')
        );
        setGuestTasks(snap.tasks);
        setGuestTargets(snap.targets);
        if (snap.heroDisplayConfig) {
          setGuestHeroDisplayConfig(sanitizeHeroDisplayConfig(snap.heroDisplayConfig));
        }
        if (Array.isArray(snap.heroCustomSlides)) {
          setGuestHeroCustomSlides(snap.heroCustomSlides);
        }
        setGuestLoadedAtIso(snap.updatedAtIso || new Date().toISOString());
        if (notifyOnSuccess) {
          showToast('Đã làm mới dữ liệu công khai mới nhất từ hệ thống.');
        }
      } catch (err) {
        setGuestLoadError(
          formatUserFacingError(
            err,
            'Không thể tải dữ liệu cho Chế độ khách lúc này. Vui lòng thử lại.'
          )
        );
      } finally {
        setGuestLoading(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    if (!authReady || !isGuestActive) return;
    void loadGuestWorkspaceData(false);
  }, [authReady, isGuestActive, loadGuestWorkspaceData]);

  // Derived active workspace collections
  const units = isGuestActive ? guestUnits : localUnits;
  const users = isCloudActive ? serverUsers : [];
  const assignableDirectory = isCloudActive ? assignableDirectoryState : [];
  const activeStorageConfig = isCloudActive ? storageConfig : null;
  const activeHeroDisplayConfig = isGuestActive
    ? guestHeroDisplayConfig
    : localHeroDisplayConfig;
  const activeHeroCustomSlides = isGuestActive
    ? guestHeroCustomSlides
    : localHeroCustomSlides;

  const tasks = useMemo(() => {
    if (!capabilities.isAccountActive) return [];
    const base = isGuestActive ? guestTasks : localTasks;
    if (capabilities.canViewAllScope || isGuestActive) return base;
    const myUnitId = activeProfile?.unitId ?? '';
    const myUnitName = (activeProfile?.unitName ?? '').trim().toLowerCase();
    return base.filter(
      (t) =>
        (myUnitId && t.unitId === myUnitId) ||
        (myUnitName && t.leadUnit.trim().toLowerCase() === myUnitName)
    );
  }, [
    capabilities.isAccountActive,
    capabilities.canViewAllScope,
    isGuestActive,
    guestTasks,
    localTasks,
    activeProfile?.unitId,
    activeProfile?.unitName,
  ]);

  const targets = useMemo(() => {
    if (!capabilities.isAccountActive) return [];
    const base = isGuestActive ? guestTargets : localTargets;
    if (capabilities.canViewAllScope || isGuestActive) return base;
    const myUnitId = activeProfile?.unitId ?? '';
    const myUnitName = (activeProfile?.unitName ?? '').trim().toLowerCase();
    return base.filter(
      (tg) =>
        (myUnitId && tg.unitId === myUnitId) ||
        (myUnitName && tg.leadUnit.trim().toLowerCase() === myUnitName)
    );
  }, [
    capabilities.isAccountActive,
    capabilities.canViewAllScope,
    isGuestActive,
    guestTargets,
    localTargets,
    activeProfile?.unitId,
    activeProfile?.unitName,
  ]);

  const logs = useMemo(() => {
    if (!capabilities.isAccountActive || isGuestActive) return [];
    if (capabilities.canViewAllScope) return localLogs;
    const myUnitId = activeProfile?.unitId ?? '';
    return localLogs.filter((l) => !l.unitId || (myUnitId && l.unitId === myUnitId));
  }, [
    capabilities.isAccountActive,
    isGuestActive,
    capabilities.canViewAllScope,
    localLogs,
    activeProfile?.unitId,
  ]);

  const kpi = useMemo(
    () => computeKpiSummary(tasks, referenceDateIso),
    [tasks, referenceDateIso]
  );

  // --- Auth Handlers ---

  const handleEnterGuestMode = () => {
    setAuthError(null);
    setAuthNotice(null);
    writeGuestSessionFlag(true);
    setGuestMode(true);
    const guestCaps = getGuestReadOnlyCapabilities();
    if (!canAccessSection(activeSection, guestCaps)) {
      setActiveSection('tong-quan');
      if (window.location.hash !== '#tong-quan') {
        window.history.replaceState(null, '', '#tong-quan');
      }
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const handleExitGuestMode = () => {
    writeGuestSessionFlag(false);
    setGuestMode(false);
    setDrawerMode(null);
    setSelectedTask(null);
    setPrefillUnit(null);
    setPrefillAssignee(null);
    setTaskFilters(INITIAL_TASK_FILTERS);
    setMobileMenuOpen(false);
    setAuthError(null);
    setAuthNotice(null);
    void refreshBootstrapStatus();
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const handleBootstrapFirstAdmin = async (params: {
    displayName: string;
    email: string;
    password: string;
    jobTitle?: string;
  }) => {
    if (signInInFlightRef.current) return;
    signInInFlightRef.current = true;
    setAuthLoading(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      const res = await bootstrapFirstAdminApi(params);
      setAuthUser(res.user);
      writeGuestSessionFlag(false);
      setGuestMode(false);
      setBootstrapStatus((prev) => ({
        needsFirstAdminSetup: false,
        activeAdminCount: 1,
        totalAccounts: Math.max(1, prev?.totalAccounts ?? 1),
        sheetConnected: res.sheetSynced || Boolean(prev?.sheetConnected),
        sheetMode: prev?.sheetMode ?? 'none',
      }));
      showToast(
        res.sheetSynced
          ? 'Đã tạo tài khoản Quản trị viên đầu tiên và đồng bộ lên Google Sheet.'
          : 'Đã tạo tài khoản Quản trị viên đầu tiên. Bạn có thể gắn Google Sheet trong Cấu hình → Lưu trữ.'
      );
    } catch (err) {
      const msg = formatUserFacingError(
        err,
        'Không thể tạo tài khoản Quản trị viên đầu tiên.'
      );
      setAuthError(msg);
      showToast(msg);
    } finally {
      signInInFlightRef.current = false;
      setAuthLoading(false);
    }
  };

  const handleSignInWithPassword = async (
    email: string,
    password: string,
    rememberMe = true
  ) => {
    if (signInInFlightRef.current) return;
    signInInFlightRef.current = true;
    setAuthLoading(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      const res = await loginSheetAccountApi({ email, password, rememberMe });
      setAuthUser(res.user);
      writeGuestSessionFlag(false);
      setGuestMode(false);
      await refreshBootstrapStatus();
      showToast(`Chào mừng ${res.user.displayName} đã đăng nhập hệ thống.`);
    } catch (err) {
      const msg = formatUserFacingError(
        err,
        'Đăng nhập thất bại. Vui lòng kiểm tra lại tên đăng nhập và mật khẩu.'
      );
      setAuthError(msg);
      showToast(msg);
    } finally {
      signInInFlightRef.current = false;
      setAuthLoading(false);
    }
  };

  const handleSignInWithGoogle = async (rememberMe = true) => {
    if (signInInFlightRef.current) return;
    signInInFlightRef.current = true;
    setAuthLoading(true);
    setAuthError(null);
    setAuthNotice(null);
    setGoogleOfferRedirect(false);
    try {
      // Invoke popup synchronously before any await so browsers never block it
      const credential = await signInWithGooglePopup();
      const idToken = await credential.user.getIdToken();
      await exchangeFirebaseGoogleToken(idToken, rememberMe);
    } catch (err) {
      const classified = classifyGoogleAuthError(err, {
        hostname: typeof window !== 'undefined' ? window.location.hostname : '',
        projectId: FIREBASE_PROJECT_ID,
        isEmbedded: isEmbeddedInIframe(),
      });
      if (classified.code) {
        setGoogleOfferRedirect(classified.shouldOfferRedirect);
        if (classified.shouldAutoFallbackRedirect) {
          try {
            await signInWithGoogleRedirect();
            return;
          } catch {
            // Fall through to showing error message
          }
        }
        setAuthError(classified.message);
        if (!classified.isUserCancelled) {
          showToast(classified.message);
        }
      } else {
        const msg = formatUserFacingError(
          err,
          'Không thể đăng nhập bằng Google qua Firebase. Vui lòng thử lại.'
        );
        setAuthError(msg);
        showToast(msg);
      }
    } finally {
      signInInFlightRef.current = false;
      setAuthLoading(false);
    }
  };

  const handleSignInWithGoogleRedirect = async () => {
    if (signInInFlightRef.current) return;
    signInInFlightRef.current = true;
    setAuthLoading(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      await signInWithGoogleRedirect();
    } catch (err) {
      const classified = classifyGoogleAuthError(err, {
        hostname: typeof window !== 'undefined' ? window.location.hostname : '',
        projectId: FIREBASE_PROJECT_ID,
        isEmbedded: isEmbeddedInIframe(),
      });
      const msg = classified.code
        ? classified.message
        : formatUserFacingError(err, 'Không thể chuyển hướng đăng nhập Google.');
      setAuthError(msg);
      showToast(msg);
      signInInFlightRef.current = false;
      setAuthLoading(false);
    }
  };

  const handleRegisterAccount = async (params: {
    displayName: string;
    email: string;
    password: string;
    unitName?: string;
    jobTitle?: string;
  }): Promise<boolean> => {
    if (signInInFlightRef.current) return false;
    signInInFlightRef.current = true;
    setAuthLoading(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      const res = await registerSheetAccountApi(params);
      await refreshBootstrapStatus();
      setAuthNotice(res.message);
      showToast('Đã gửi đăng ký tài khoản. Vui lòng chờ Quản trị viên cấp quyền.');
      return true;
    } catch (err) {
      const msg = formatUserFacingError(err, 'Không thể đăng ký tài khoản mới.');
      setAuthError(msg);
      showToast(msg);
      return false;
    } finally {
      signInInFlightRef.current = false;
      setAuthLoading(false);
    }
  };

  const handleChangePassword = async (
    currentPassword: string,
    newPassword: string
  ): Promise<{ ok: boolean; message: string }> => {
    try {
      const res = await changeOwnPasswordApi({ currentPassword, newPassword });
      const msg = res.sheetSynced
        ? 'Đã đổi mật khẩu và đồng bộ lên Google Sheet thành công.'
        : 'Đã đổi mật khẩu đăng nhập thành công.';
      showToast(msg);
      return { ok: true, message: msg };
    } catch (err) {
      return {
        ok: false,
        message: formatUserFacingError(err, 'Không thể đổi mật khẩu tài khoản.'),
      };
    }
  };

  const requestSignOut = () => {
    if (!authUser || signingOut) return;
    setSignOutConfirmOpen(true);
  };

  const handleConfirmSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await logoutSheetAccountApi();
      void firebaseSignOut(firebaseAuth).catch(() => {
        // Ignore Firebase Auth sign-out errors if user signed in via password
      });
      setAuthUser(null);
      setServerUsers([]);
      setAssignableDirectoryState([]);
      workspaceHydratedForUidRef.current = null;
      writeGuestSessionFlag(false);
      setGuestMode(false);
      setSignOutConfirmOpen(false);
      setAuthError(null);
      setAuthNotice(null);
      setDrawerMode(null);
      setSelectedTask(null);
      setPrefillUnit(null);
      setPrefillAssignee(null);
      setTaskFilters(INITIAL_TASK_FILTERS);
      setMobileMenuOpen(false);
      await refreshBootstrapStatus();
    } catch {
      showToast('Không thể đăng xuất lúc này. Vui lòng thử lại.');
    } finally {
      setSigningOut(false);
    }
  };

  // --- Google Sheet Workspace Quick Sync Handlers ---

  const handleWorkspaceSyncedFromSheet = useCallback(
    (
      dataset: WorkspaceDataset & { sourceLabel: string; syncedAtIso: string }
    ) => {
      setSheetsDriveCache((prev) => ({
        units: dataset.units.length > 0 ? dataset.units : prev.units,
        tasks: dataset.tasks,
        targets: dataset.targets,
        logs: dataset.logs,
        dirtyCount: 0,
        lastSyncedSource: 'sheets',
        lastSyncedAtIso: dataset.syncedAtIso,
        lastSourceLabel: dataset.sourceLabel,
      }));
    },
    []
  );

  const executeQuickSheetSync = async (kind: 'sheet_write' | 'sheet_read') => {
    setQuickSyncConfirm(null);
    setQuickSyncBusy(true);
    try {
      if (kind === 'sheet_write') {
        const res = await syncWorkspaceToSheetApi({
          units: localUnits,
          tasks: localTasks,
          targets: localTargets,
          logs: localLogs,
        });
        setSheetsDriveCache((prev) => ({
          ...prev,
          dirtyCount: 0,
          lastSyncedSource: 'sheets',
          lastSyncedAtIso: res.syncedAtIso,
          lastSourceLabel: 'Google Sheet máy chủ',
        }));
        showToast(
          `Đã đẩy lên Google Sheet: ${res.counts.accounts} tài khoản, ${res.counts.units} đơn vị, ${res.counts.tasks} nhiệm vụ, ${res.counts.targets} chỉ tiêu.`
        );
      } else {
        const res = await readWorkspaceFromSheetApi();
        handleWorkspaceSyncedFromSheet({
          units: res.units,
          tasks: res.tasks,
          targets: res.targets,
          logs: res.logs,
          sourceLabel: 'Đọc từ Google Sheet máy chủ',
          syncedAtIso: res.pulledAtIso,
        });
        await refreshUsersAndDirectory();
        showToast(
          `Đã đọc từ Google Sheet: ${res.accountsCount} tài khoản, ${res.tasks.length} nhiệm vụ, ${res.targets.length} chỉ tiêu.`
        );
      }
    } catch (err) {
      showToast(
        formatUserFacingError(err, 'Không thể đồng bộ dữ liệu với Google Sheet.')
      );
    } finally {
      setQuickSyncBusy(false);
    }
  };

  // --- Admin Sheet User & Role CRUD Handlers ---

  const handleCreateSheetUser = async (payload: {
    email: string;
    displayName: string;
    password: string;
    unitId: string;
    unitName: string;
    jobTitle: string;
    role: UserRole;
    roles: UserRole[];
    status: 'active' | 'pending' | 'locked';
    note?: string;
  }) => {
    if (!isAdmin) return;
    const res = await createSheetAccountByAdminApi({
      email: payload.email,
      displayName: payload.displayName,
      password: payload.password,
      unitId: payload.unitId,
      unitName: payload.unitName,
      jobTitle: payload.jobTitle,
      role: payload.role,
      roles: payload.roles,
      status: payload.status,
      active: payload.status === 'active',
      note: payload.note,
    });
    await refreshUsersAndDirectory();
    await refreshBootstrapStatus();
    const roleLabel = formatRoleDisplayLabel({
      role: res.user.role,
      roles: res.user.roles,
      unitId: res.user.unitId,
      unitName: res.user.unitName,
    });
    setLocalLogs((prev) => [
      {
        id: `log_${Date.now()}`,
        taskId: res.user.uid,
        taskCode: 'TAI-KHOAN',
        actionType: 'config_update',
        summary: `Tạo tài khoản ${res.user.displayName} (${res.user.email}) · Vai trò: ${roleLabel}.`,
        statusLabel: res.user.status === 'active' ? 'Đang hoạt động' : 'Chờ cấp quyền',
        actorName: activeProfile?.displayName || 'Quản trị viên',
        unitId: res.user.unitId,
        unitName: res.user.unitName || 'Hệ thống',
        ownerId: currentUserUid || 'admin',
        createdAtIso: new Date().toISOString(),
      },
      ...prev,
    ]);
    showToast(
      res.sheetSynced
        ? `Đã tạo tài khoản ${res.user.displayName} và ghi vào Google Sheet.`
        : `Đã tạo tài khoản ${res.user.displayName} trên máy chủ.`
    );
  };

  const handleSaveUserAssignment = async (
    targetUser: DirectoryUserRecord,
    updates: {
      displayName: string;
      unitId: string;
      unitName: string;
      jobTitle: string;
      role: UserRole;
      roles: UserRole[];
      status: 'active' | 'pending' | 'locked';
      active: boolean;
      newPassword?: string;
    }
  ) => {
    if (!capabilities.canAccessConfig) return;
    const res = await updateSheetAccountByAdminApi(targetUser.uid, {
      displayName: updates.displayName,
      unitId: updates.unitId,
      unitName: updates.unitName,
      jobTitle: updates.jobTitle,
      role: updates.role,
      roles: updates.roles,
      status: updates.status,
      active: updates.active,
      ...(updates.newPassword ? { newPassword: updates.newPassword } : {}),
    });
    await refreshUsersAndDirectory();
    const roleLabel = formatRoleDisplayLabel({
      role: res.user.role,
      roles: res.user.roles,
      unitId: res.user.unitId,
      unitName: res.user.unitName,
    });
    setLocalLogs((prev) => [
      {
        id: `log_${Date.now()}`,
        taskId: targetUser.uid,
        taskCode: 'PHAN-QUYEN',
        actionType: 'config_update',
        summary: `Cập nhật tài khoản ${res.user.displayName} (${res.user.email}) · Vai trò: ${roleLabel}.`,
        statusLabel:
          res.user.status === 'active'
            ? 'Đang hoạt động'
            : res.user.status === 'pending'
              ? 'Chờ cấp quyền'
              : 'Tạm khóa',
        actorName: activeProfile?.displayName || 'Quản trị viên',
        unitId: res.user.unitId,
        unitName: res.user.unitName || 'Hệ thống',
        ownerId: currentUserUid || 'admin',
        createdAtIso: new Date().toISOString(),
      },
      ...prev,
    ]);
    showToast(
      res.sheetSynced
        ? `Đã cập nhật phân quyền cho ${res.user.displayName} và đồng bộ lên Google Sheet.`
        : `Đã cập nhật phân quyền cho ${res.user.displayName}.`
    );
  };

  const handleDeleteSheetUser = async (targetUser: DirectoryUserRecord) => {
    if (!isAdmin) return;
    await deleteSheetAccountByAdminApi(targetUser.uid);
    await refreshUsersAndDirectory();
    await refreshBootstrapStatus();
    setLocalLogs((prev) => [
      {
        id: `log_${Date.now()}`,
        taskId: targetUser.uid,
        taskCode: 'TAI-KHOAN',
        actionType: 'delete',
        summary: `Xóa tài khoản ${targetUser.displayName} (${targetUser.email}) khỏi hệ thống.`,
        statusLabel: 'Đã xóa',
        actorName: activeProfile?.displayName || 'Quản trị viên',
        unitId: targetUser.unitId,
        unitName: targetUser.unitName || 'Hệ thống',
        ownerId: currentUserUid || 'admin',
        createdAtIso: new Date().toISOString(),
      },
      ...prev,
    ]);
    showToast(`Đã xóa tài khoản ${targetUser.displayName}.`);
  };

  const handleSyncUsersWithSheet = async (mode: 'push' | 'pull' | 'merge') => {
    if (!isAdmin) return;
    const res = await syncAccountsWithGoogleSheetApi(mode);
    setServerUsers(res.users.map(toDirectoryUserRecord));
    await refreshUsersAndDirectory();
    await refreshBootstrapStatus();
    showToast(
      mode === 'pull'
        ? `Đã đọc ${res.totalAccounts} tài khoản từ Google Sheet (thêm ${res.added}, cập nhật ${res.updated}).`
        : `Đã đồng bộ ${res.totalAccounts} tài khoản lên Google Sheet.`
    );
  };

  // --- Workspace Task / Target / Unit CRUD Handlers ---

  const handleSaveTask = async (
    payload: Omit<TaskItem, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>,
    existingId?: string,
    presetNewId?: string
  ) => {
    if (capabilities.isGuest) {
      showToast('Chế độ khách chỉ hỗ trợ xem dữ liệu. Vui lòng đăng nhập để chỉnh sửa.');
      return;
    }
    if (!capabilities.isAccountActive) {
      showToast('Tài khoản đang bị tạm khóa, không thể thao tác dữ liệu.');
      return;
    }

    const editPerms = existingId
      ? canEditSpecificTask(selectedTask, capabilities, activeProfile)
      : {
          canEditAssignment: capabilities.canCreateTask,
          canAssignUnitSpecialist: capabilities.canCreateTask,
          canEditProgress: capabilities.canCreateTask,
          canDelete: false,
        };

    const nowIso = new Date().toISOString();
    const actorName = activeProfile?.displayName || 'Cán bộ Văn phòng';
    const ownerId = activeProfile?.uid || 'local';

    if (existingId) {
      if (!editPerms.canEditProgress) {
        showToast('Bạn không có quyền chỉnh sửa nhiệm vụ này.');
        return;
      }
      setLocalTasks((prev) =>
        prev.map((item) => {
          if (item.id !== existingId) return item;
          if (!editPerms.canEditAssignment) {
            return {
              ...item,
              ...(editPerms.canAssignUnitSpecialist
                ? {
                    assigneeUid: payload.assigneeUid,
                    assigneeName: payload.assigneeName,
                  }
                : {}),
              status: payload.status,
              progress: payload.status === 'completed' ? 100 : payload.progress,
              completedDate: payload.status === 'completed' ? payload.completedDate : '',
              resultSummary: payload.resultSummary,
              updatedAtIso: nowIso,
            };
          }
          return { ...item, ...payload, updatedAtIso: nowIso };
        })
      );
      setLocalLogs((prev) => [
        {
          id: `log_${Date.now()}`,
          taskId: existingId,
          taskCode: payload.code,
          actionType: payload.status === 'completed' ? 'complete' : 'update',
          summary:
            payload.resultSummary ||
            `Cập nhật tiến độ nhiệm vụ ${payload.code} (${payload.progress}%).`,
          statusLabel: `${payload.status === 'completed' ? 'Đã hoàn thành' : 'Đang thực hiện'} · ${payload.progress}%`,
          actorName,
          unitId: payload.unitId,
          unitName: payload.leadUnit,
          ownerId,
          createdAtIso: nowIso,
        },
        ...prev,
      ]);
      showToast(`Đã cập nhật nhiệm vụ ${payload.code}.`);
    } else {
      if (!capabilities.canCreateTask) {
        showToast('Chỉ Quản trị viên hoặc Lãnh đạo Đảng ủy mới có quyền giao nhiệm vụ.');
        return;
      }
      const newId = presetNewId?.trim() || `task_${Date.now()}`;
      setLocalTasks((prev) => [
        {
          ...payload,
          id: newId,
          ownerId,
          createdAtIso: nowIso,
          updatedAtIso: nowIso,
        },
        ...prev,
      ]);
      setLocalLogs((prev) => [
        {
          id: `log_${Date.now()}`,
          taskId: newId,
          taskCode: payload.code,
          actionType: 'create',
          summary: `Giao nhiệm vụ ${payload.code} cho ${payload.leadUnit}${payload.assigneeName ? ` (đ/c ${payload.assigneeName})` : ''} · ${payload.primaryLeader} phụ trách.`,
          statusLabel: `${payload.status === 'completed' ? 'Đã hoàn thành' : 'Đang thực hiện'} · ${payload.progress}%`,
          actorName,
          unitId: payload.unitId,
          unitName: payload.leadUnit,
          ownerId,
          createdAtIso: nowIso,
        },
        ...prev,
      ]);
      showToast(`Đã giao nhiệm vụ mới ${payload.code}.`);
    }
  };

  const handleCreateTasksBatch = async (
    payloads: Array<
      Omit<TaskItem, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>
    >
  ): Promise<number> => {
    if (capabilities.isGuest || !capabilities.isAccountActive || !capabilities.canCreateTask) {
      showToast('Bạn không có quyền giao nhiệm vụ hàng loạt.');
      return 0;
    }
    if (payloads.length === 0) return 0;

    const baseTime = Date.now();
    const nowIso = new Date(baseTime).toISOString();
    const actorName = activeProfile?.displayName || 'Cán bộ Văn phòng';
    const ownerId = activeProfile?.uid || 'local';

    const newTasks: TaskItem[] = payloads.map((payload, idx) => ({
      ...payload,
      id: `task_${baseTime}_${idx}`,
      ownerId,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    }));

    const newLogs: ActivityLogItem[] = newTasks.map((task, idx) => ({
      id: `log_${baseTime}_${idx}`,
      taskId: task.id,
      taskCode: task.code,
      actionType: 'create',
      summary: `Giao nhiệm vụ ${task.code} (bóc tách AI từ văn bản ${task.documentRef || task.attachmentName || 'đính kèm'}) cho ${task.leadUnit}${task.assigneeName ? ` (đ/c ${task.assigneeName})` : ''}.`,
      statusLabel: 'Đang thực hiện · 0%',
      actorName,
      unitId: task.unitId,
      unitName: task.leadUnit,
      ownerId,
      createdAtIso: nowIso,
    }));

    setLocalTasks((prev) => [...newTasks, ...prev]);
    setLocalLogs((prev) => [...newLogs, ...prev]);
    showToast(`Đã lưu ${newTasks.length} nhiệm vụ mới vào hệ thống.`);
    return newTasks.length;
  };

  const handleCreateTargetsBatch = async (
    payloads: Array<
      Omit<TargetItem, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>
    >
  ): Promise<number> => {
    if (capabilities.isGuest || !capabilities.isAccountActive || !capabilities.canManageTargets) {
      showToast('Chỉ Quản trị viên mới có quyền thêm chỉ tiêu phát triển mới.');
      return 0;
    }
    if (payloads.length === 0) return 0;

    const baseTime = Date.now();
    const nowIso = new Date(baseTime).toISOString();
    const actorName = activeProfile?.displayName || 'Cán bộ Văn phòng';
    const ownerId = activeProfile?.uid || 'local';

    const newTargets: TargetItem[] = payloads.map((payload, idx) => ({
      ...payload,
      id: `tg_${baseTime}_${idx}`,
      ownerId,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    }));

    const newLogs: ActivityLogItem[] = newTargets.map((tg, idx) => ({
      id: `tlog_${baseTime}_${idx}`,
      taskId: tg.id,
      taskCode: `CT-${tg.category.toUpperCase()}`,
      actionType: 'target_update',
      summary: `Bổ sung chỉ tiêu "${tg.name}" (bóc tách AI): kế hoạch ${tg.planValue || 'chưa rõ'}, thực hiện ${tg.actualValue || 'chưa nhập'}.`,
      statusLabel:
        tg.planNumeric > 0
          ? `${Math.round((tg.actualNumeric / tg.planNumeric) * 100)}% kế hoạch`
          : 'Đã ghi nhận',
      actorName,
      unitId: tg.unitId,
      unitName: tg.leadUnit,
      ownerId,
      createdAtIso: nowIso,
    }));

    setLocalTargets((prev) => [...prev, ...newTargets]);
    setLocalLogs((prev) => [...newLogs, ...prev]);
    showToast(`Đã lưu ${newTargets.length} chỉ tiêu phát triển vào hệ thống.`);
    return newTargets.length;
  };

  const handleDeleteTask = async (task: TaskItem) => {
    if (capabilities.isGuest || !capabilities.canDeleteTask) {
      showToast('Chỉ Quản trị viên mới được phép xóa nhiệm vụ.');
      return;
    }
    const nowIso = new Date().toISOString();
    setLocalTasks((prev) => prev.filter((item) => item.id !== task.id));
    setLocalLogs((prev) => [
      {
        id: `log_${Date.now()}`,
        taskId: task.id,
        taskCode: task.code,
        actionType: 'delete',
        summary: `Xóa nhiệm vụ ${task.code} khỏi danh sách theo dõi.`,
        statusLabel: 'Đã xóa',
        actorName: activeProfile?.displayName || 'Quản trị viên',
        unitId: task.unitId,
        unitName: task.leadUnit,
        ownerId: currentUserUid || 'local',
        createdAtIso: nowIso,
      },
      ...prev,
    ]);
    showToast(`Đã xóa nhiệm vụ ${task.code}.`);
  };

  const handleSaveTarget = async (
    payload: Omit<TargetItem, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>,
    existingId?: string
  ) => {
    if (capabilities.isGuest || !capabilities.isAccountActive) return;

    if (!existingId && !capabilities.canManageTargets) {
      showToast('Chỉ Quản trị viên mới có quyền thêm chỉ tiêu mới.');
      return;
    }

    if (existingId) {
      const targetRef = targets.find((tg) => tg.id === existingId);
      if (!targetRef || !canEditSpecificTarget(targetRef, capabilities, activeProfile)) {
        showToast('Vai trò hiện tại không có quyền cập nhật chỉ tiêu này.');
        return;
      }
    }

    const nowIso = new Date().toISOString();
    const actorName = activeProfile?.displayName || 'Cán bộ Văn phòng';
    const ownerId = activeProfile?.uid || 'local';

    if (existingId) {
      setLocalTargets((prev) =>
        prev.map((item) => {
          if (item.id !== existingId) return item;
          if (!capabilities.canManageTargets) {
            return {
              ...item,
              actualValue: payload.actualValue,
              actualNumeric: payload.actualNumeric,
              note: payload.note,
              updatedAtIso: nowIso,
            };
          }
          return { ...item, ...payload, updatedAtIso: nowIso };
        })
      );
    } else {
      setLocalTargets((prev) => [
        ...prev,
        {
          ...payload,
          id: `tg_${Date.now()}`,
          ownerId,
          createdAtIso: nowIso,
          updatedAtIso: nowIso,
        },
      ]);
    }
    setLocalLogs((prev) => [
      {
        id: `log_${Date.now()}`,
        taskId: existingId ?? 'new_target',
        taskCode: `CT-${payload.category.toUpperCase()}`,
        actionType: 'target_update',
        summary: `${existingId ? 'Cập nhật' : 'Thêm mới'} chỉ tiêu "${payload.name}": kết quả ${payload.actualValue || 'chưa nhập'}.`,
        statusLabel:
          payload.planNumeric > 0
            ? `${Math.round((payload.actualNumeric / payload.planNumeric) * 100)}% kế hoạch`
            : 'Đã cập nhật',
        actorName,
        unitId: payload.unitId,
        unitName: payload.leadUnit,
        ownerId,
        createdAtIso: nowIso,
      },
      ...prev,
    ]);
    showToast(`Đã lưu chỉ tiêu "${payload.name}".`);
  };

  const handleReconcileTargets = async (
    operations: TargetReconciliationOperation[]
  ): Promise<{ createdCount: number; updatedCount: number }> => {
    if (capabilities.isGuest || !capabilities.isAccountActive || operations.length === 0) {
      return { createdCount: 0, updatedCount: 0 };
    }

    const memberOnly = !capabilities.canManageTargets;
    const validOps = operations.filter((op) => {
      if (op.action === 'create') {
        return capabilities.canManageTargets;
      }
      const existing = op.existingId
        ? targets.find((t) => t.id === op.existingId)
        : undefined;
      return Boolean(
        existing && canEditSpecificTarget(existing, capabilities, activeProfile)
      );
    });

    if (validOps.length === 0) {
      showToast('Không có chỉ tiêu nào thuộc phạm vi quyền cập nhật của bạn.');
      return { createdCount: 0, updatedCount: 0 };
    }

    const baseTime = Date.now();
    const nowIso = new Date(baseTime).toISOString();
    const actorName = activeProfile?.displayName || 'Cán bộ Văn phòng';
    const ownerId = activeProfile?.uid || 'local';

    const updateMap = new Map<string, TargetReconciliationOperation>();
    const toCreate: TargetItem[] = [];
    const newLogs: ActivityLogItem[] = [];
    let updatedCount = 0;

    validOps.forEach((op, idx) => {
      if (op.action === 'update' && op.existingId) {
        updateMap.set(op.existingId, op);
        updatedCount += 1;
        newLogs.push({
          id: `tupd_${baseTime}_${idx}`,
          taskId: op.existingId,
          taskCode: `CT-${op.payload.category.toUpperCase()}`,
          actionType: 'target_update',
          summary: `Cập nhật kết quả chỉ tiêu "${op.payload.name}" (${op.payload.periodLabel}, đối chiếu AI): thực hiện ${op.payload.actualValue || 'chưa nhập'}.`,
          statusLabel:
            op.payload.planNumeric > 0
              ? `${Math.round((op.payload.actualNumeric / op.payload.planNumeric) * 100)}% kế hoạch`
              : 'Đã cập nhật',
          actorName,
          unitId: op.payload.unitId,
          unitName: op.payload.leadUnit,
          ownerId,
          createdAtIso: nowIso,
        });
      } else if (!memberOnly) {
        const newId = `tg_${baseTime}_${idx}`;
        toCreate.push({
          ...op.payload,
          id: newId,
          ownerId,
          createdAtIso: nowIso,
          updatedAtIso: nowIso,
        });
        newLogs.push({
          id: `tnew_${baseTime}_${idx}`,
          taskId: newId,
          taskCode: `CT-${op.payload.category.toUpperCase()}`,
          actionType: 'target_update',
          summary: `Bổ sung chỉ tiêu "${op.payload.name}" (${op.payload.periodLabel}, bóc tách AI): kế hoạch ${op.payload.planValue || 'chưa rõ'}, thực hiện ${op.payload.actualValue || 'chưa nhập'}.`,
          statusLabel:
            op.payload.planNumeric > 0
              ? `${Math.round((op.payload.actualNumeric / op.payload.planNumeric) * 100)}% kế hoạch`
              : 'Đã ghi nhận',
          actorName,
          unitId: op.payload.unitId,
          unitName: op.payload.leadUnit,
          ownerId,
          createdAtIso: nowIso,
        });
      }
    });

    setLocalTargets((prev) => {
      const updated = prev.map((item) => {
        const op = updateMap.get(item.id);
        if (!op) return item;
        if (memberOnly) {
          return {
            ...item,
            actualValue: op.payload.actualValue,
            actualNumeric: op.payload.actualNumeric,
            note: op.payload.note,
            updatedAtIso: nowIso,
          };
        }
        return {
          ...item,
          ...op.payload,
          updatedAtIso: nowIso,
        };
      });
      return [...updated, ...toCreate];
    });
    setLocalLogs((prev) => [...newLogs, ...prev]);

    showToast(
      `Đã áp dụng đối chiếu AI: cập nhật ${updatedCount} chỉ tiêu và thêm mới ${toCreate.length} chỉ tiêu.`
    );
    return { createdCount: toCreate.length, updatedCount };
  };

  const handleSaveUnit = async (
    payload: Omit<UnitConfig, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>,
    existingUnit: UnitConfig | null
  ) => {
    if (!isAdmin) return;
    const nowIso = new Date().toISOString();
    const id = existingUnit?.id || `unit_${Date.now()}`;
    if (existingUnit) {
      setLocalUnits((prev) =>
        prev
          .map((u) => (u.id === id ? { ...u, ...payload, updatedAtIso: nowIso } : u))
          .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'vi'))
      );
      if (existingUnit.name !== payload.name || existingUnit.category !== payload.category) {
        setLocalTasks((prev) =>
          prev.map((t) =>
            t.unitId === id || t.leadUnit === existingUnit.name
              ? {
                  ...t,
                  unitId: id,
                  leadUnit: payload.name,
                  unitCategory: payload.category,
                  updatedAtIso: nowIso,
                }
              : t
          )
        );
        setLocalTargets((prev) =>
          prev.map((tg) =>
            tg.unitId === id || tg.leadUnit === existingUnit.name
              ? { ...tg, unitId: id, leadUnit: payload.name, updatedAtIso: nowIso }
              : tg
          )
        );
      }
    } else {
      setLocalUnits((prev) =>
        [
          ...prev,
          {
            ...payload,
            id,
            ownerId: currentUserUid || 'local',
            createdAtIso: nowIso,
            updatedAtIso: nowIso,
          },
        ].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'vi'))
      );
    }

    setLocalLogs((prev) => [
      {
        id: `log_${Date.now()}`,
        taskId: id,
        taskCode: payload.code,
        actionType: 'config_update',
        summary: `${existingUnit ? 'Cập nhật cấu hình' : 'Thêm mới'} đơn vị "${payload.name}" (${payload.code}).`,
        statusLabel: payload.active ? 'Đang hoạt động' : 'Tạm ngưng',
        actorName: activeProfile?.displayName || 'Quản trị viên',
        unitId: id,
        unitName: payload.name,
        ownerId: currentUserUid || 'local',
        createdAtIso: nowIso,
      },
      ...prev,
    ]);
    showToast(
      existingUnit
        ? `Đã cập nhật và đồng bộ đơn vị "${payload.name}".`
        : `Đã thêm đơn vị "${payload.name}" vào danh mục.`
    );
  };

  const handleDeleteUnit = async (unit: UnitConfig) => {
    if (!capabilities.canAccessConfig) return;

    const linkage = computeUnitLinkageMap(
      localUnits,
      localTasks,
      localTargets,
      users,
      []
    ).get(unit.id);
    if (linkage && linkage.total > 0) {
      const parts: string[] = [];
      if (linkage.tasks > 0) parts.push(`${linkage.tasks} nhiệm vụ`);
      if (linkage.targets > 0) parts.push(`${linkage.targets} chỉ tiêu`);
      if (linkage.users > 0) parts.push(`${linkage.users} cán bộ`);
      showToast(
        `Không thể xóa "${unit.name}" vì đang liên kết ${parts.join(', ')}. Hãy chuyển sang "Tạm ngưng" để bảo toàn lịch sử.`
      );
      return;
    }

    const nowIso = new Date().toISOString();
    setLocalUnits((prev) => prev.filter((u) => u.id !== unit.id));
    setLocalLogs((prev) => [
      {
        id: `log_${Date.now()}`,
        taskId: unit.id,
        taskCode: unit.code,
        actionType: 'config_update',
        summary: `Xóa đơn vị "${unit.name}" (${unit.code}) khỏi danh mục cấu hình.`,
        statusLabel: 'Đã xóa đơn vị',
        actorName: activeProfile?.displayName || 'Quản trị viên',
        unitId: '',
        unitName: unit.name,
        ownerId: currentUserUid || 'local',
        createdAtIso: nowIso,
      },
      ...prev,
    ]);
    showToast(`Đã xóa đơn vị "${unit.name}".`);
  };

  const handleSyncUnitsAndLinks = async () => {
    if (!isAdmin) return;
    const nowIso = new Date().toISOString();
    const byName = new Map(localUnits.map((u) => [u.name.trim(), u]));
    setLocalTasks((prev) =>
      prev.map((t) => {
        const m = byName.get(t.leadUnit.trim());
        return m && t.unitId !== m.id
          ? { ...t, unitId: m.id, unitCategory: m.category, updatedAtIso: nowIso }
          : t;
      })
    );
    setLocalTargets((prev) =>
      prev.map((tg) => {
        const m = byName.get(tg.leadUnit.trim());
        return m && tg.unitId !== m.id
          ? { ...tg, unitId: m.id, updatedAtIso: nowIso }
          : tg;
      })
    );
    showToast('Đã đồng bộ ánh xạ đơn vị cho nhiệm vụ và chỉ tiêu.');
  };

  const handleSaveStorageConfig = async (
    nextConfig: EditableStorageConfig,
    logSummary?: string
  ) => {
    if (!isAdmin) return;
    const nowIso = new Date().toISOString();
    const record: StorageConfigRecord = {
      id: 'default',
      ownerId: storageConfig?.ownerId || currentUserUid || 'local',
      createdAtIso: storageConfig?.createdAtIso || nowIso,
      updatedAtIso: nowIso,
      ...nextConfig,
    };
    setStorageConfig(record);
    saveCachedStorageConfig(record);
    setLocalLogs((prev) => [
      {
        id: `log_${Date.now()}`,
        taskId: 'storage_default',
        taskCode: 'LUU-TRU',
        actionType: 'config_update',
        summary: logSummary || 'Cập nhật cấu hình lưu trữ Google Sheet & Supabase.',
        statusLabel: 'Đã lưu cấu hình',
        actorName: activeProfile?.displayName || 'Quản trị viên',
        unitId: '',
        unitName: 'Quản trị hệ thống',
        ownerId: currentUserUid || 'local',
        createdAtIso: nowIso,
      },
      ...prev,
    ]);
  };

  const handleChangeStorageMode = useCallback((nextMode: WorkspaceStorageMode) => {
    setStorageMode(nextMode);
    saveWorkspaceStorageMode(nextMode);
  }, []);

  const persistDriveConfigPatch = useCallback(
    (patch: Partial<StorageConfigRecord['googleDrive']>, logSummary?: string) => {
      const nowIso = new Date().toISOString();
      setStorageConfig((prev) => {
        const base: StorageConfigRecord = prev ?? {
          id: 'default',
          ownerId: currentUserUid || 'local',
          createdAtIso: nowIso,
          updatedAtIso: nowIso,
          ...DEFAULT_STORAGE_CONFIG,
        };
        const updated: StorageConfigRecord = {
          ...base,
          updatedAtIso: nowIso,
          googleDrive: {
            ...DEFAULT_STORAGE_CONFIG.googleDrive,
            ...base.googleDrive,
            ...patch,
          },
        };
        saveCachedStorageConfig(updated);
        return updated;
      });
      if (logSummary) {
        setLocalLogs((prev) => [
          {
            id: `log_${Date.now()}`,
            taskId: 'storage_drive',
            taskCode: 'GOOGLE-DRIVE',
            actionType: 'config_update',
            summary: logSummary,
            statusLabel: 'Đã cập nhật Drive',
            actorName: activeProfile?.displayName || 'Cán bộ',
            unitId: activeProfile?.unitId || '',
            unitName: activeProfile?.unitName || 'Quản trị hệ thống',
            ownerId: currentUserUid || 'local',
            createdAtIso: nowIso,
          },
          ...prev,
        ]);
      }
    },
    [activeProfile?.displayName, activeProfile?.unitId, activeProfile?.unitName, currentUserUid, setLocalLogs]
  );

  const handleConnectGoogleDrive = useCallback(
    async (options?: { forceAccountPicker?: boolean }): Promise<boolean> => {
      setDriveConnecting(true);
      try {
        const res = await connectGoogleDrive({
          forceAccountPicker: options?.forceAccountPicker,
          loginHint: storageConfig?.googleDrive?.linkedAccountEmail,
        });

        const currentDrive = {
          ...DEFAULT_STORAGE_CONFIG.googleDrive,
          ...(storageConfig?.googleDrive ?? {}),
        };

        // Auto-initialize standard folder tree (Root -> Tài liệu & Sao lưu) on first connection
        if (
          !currentDrive.rootFolderId ||
          !currentDrive.docsFolderId ||
          !currentDrive.backupsFolderId
        ) {
          try {
            const folders = await verifyOrCreateAppFolders(res.accessToken, currentDrive);
            persistDriveConfigPatch(
              {
                enabled: true,
                autoArchiveAiDocs: true,
                linkedAccountEmail: res.account.email,
                rootFolderId: folders.rootFolderId,
                rootFolderName: folders.rootFolderName,
                docsFolderId: folders.docsFolderId,
                docsFolderName: folders.docsFolderName,
                backupsFolderId: folders.backupsFolderId,
                backupsFolderName: folders.backupsFolderName,
                lastTestAtIso: folders.checkedAtIso,
              },
              `Kết nối Google Drive (${res.account.email}) và tự động tạo cây thư mục chuẩn ${folders.rootFolderName}.`
            );
            showToast(
              `Đã kết nối Google Drive (${res.account.email}) và sẵn sàng thư mục ${folders.rootFolderName}.`
            );
            return true;
          } catch {
            // Keep token active even if folder creation needs retry
            persistDriveConfigPatch({
              enabled: true,
              linkedAccountEmail: res.account.email,
            });
          }
        } else {
          persistDriveConfigPatch({
            enabled: true,
            linkedAccountEmail: res.account.email,
          });
        }

        showToast(`Đã kết nối Google Drive thành công (${res.account.email}).`);
        return true;
      } catch (err) {
        const classified = classifyGoogleAuthError(err, {
          projectId: FIREBASE_PROJECT_ID,
          hostname: typeof window !== 'undefined' ? window.location.hostname : '',
          isEmbedded: isEmbeddedInIframe(),
        });
        showToast(classified.message);
        return false;
      } finally {
        setDriveConnecting(false);
      }
    },
    [persistDriveConfigPatch, showToast, storageConfig?.googleDrive]
  );

  const handleDisconnectGoogleDrive = useCallback(async () => {
    await disconnectGoogleWorkspace();
    showToast('Đã ngắt kết nối phiên Google Drive (xóa mã truy cập khỏi bộ nhớ).');
  }, [showToast]);

  const handleEnableAiDriveSync = useCallback(async () => {
    const nextEditable = buildEnableAiDriveSyncConfig(storageConfig);
    await handleSaveStorageConfig(
      nextEditable,
      'Bật tự động lưu văn bản đầu vào AI lên Google Drive.'
    );
    if (!getDriveAccessToken()) {
      await handleConnectGoogleDrive();
    } else {
      showToast('Đã bật tự động lưu văn bản AI lên Google Drive.');
    }
  }, [handleConnectGoogleDrive, handleSaveStorageConfig, showToast, storageConfig]);

  const handleArchiveSourceFiles = useCallback(
    async (files: File[]) => {
      if (!files.length) return;

      // 1) Try global default public Google Drive via source-account bridge (works for all accounts)
      if (publicDriveConfig?.enabled && publicDriveConfig.autoArchiveAiDocs) {
        let publicUploadedCount = 0;
        for (const file of files) {
          try {
            const res = await uploadFileToPublicDriveApi({
              file,
              fileName: file.name,
              mimeType: file.type,
              folderKind: 'docs',
            });
            setPublicDriveConfig(res.config);
            publicUploadedCount += 1;
          } catch {
            // Fall back to browser Drive token below if bridge isn't ready
          }
        }
        if (publicUploadedCount > 0) {
          showToast(
            `Đã tự động lưu ${publicUploadedCount} văn bản AI vào kho Google Drive mặc định (${publicDriveConfig.docsFolderName}).`
          );
          return;
        }
      }

      // 2) Fallback: active browser Google Drive session token
      const token = getDriveAccessToken();
      if (!token) return;
      const driveCfg = {
        ...DEFAULT_STORAGE_CONFIG.googleDrive,
        ...(storageConfig?.googleDrive ?? {}),
      };
      if (!driveCfg.enabled || !driveCfg.autoArchiveAiDocs) return;

      let uploadedCount = 0;
      let latestFolders: {
        rootFolderId: string;
        docsFolderId: string;
        backupsFolderId: string;
      } | null = null;
      let lastFileName = '';
      let lastFileUrl = '';

      for (const file of files) {
        try {
          const uploaded = await uploadDocumentToGoogleDrive(token, driveCfg, file);
          uploadedCount += 1;
          latestFolders = {
            rootFolderId: uploaded.folders.rootFolderId,
            docsFolderId: uploaded.folders.docsFolderId,
            backupsFolderId: uploaded.folders.backupsFolderId,
          };
          lastFileName = uploaded.fileName;
          lastFileUrl = uploaded.webViewLink;
        } catch {
          // Continue archiving remaining files
        }
      }

      if (uploadedCount > 0 && latestFolders) {
        persistDriveConfigPatch({
          rootFolderId: latestFolders.rootFolderId,
          docsFolderId: latestFolders.docsFolderId,
          backupsFolderId: latestFolders.backupsFolderId,
          lastSyncAtIso: new Date().toISOString(),
          lastBackupFileName: lastFileName || driveCfg.lastBackupFileName,
          lastBackupFileUrl: lastFileUrl || driveCfg.lastBackupFileUrl,
        });
        showToast(
          `Đã tự động lưu ${uploadedCount} tệp văn bản AI lên Google Drive (${driveCfg.docsFolderName}).`
        );
      }
    },
    [persistDriveConfigPatch, publicDriveConfig, showToast, storageConfig?.googleDrive]
  );

  const handleDriveFoldersSynced = useCallback(
    (folders: {
      rootFolderId: string;
      docsFolderId: string;
      backupsFolderId: string;
    }) => {
      persistDriveConfigPatch({
        enabled: true,
        rootFolderId: folders.rootFolderId,
        docsFolderId: folders.docsFolderId,
        backupsFolderId: folders.backupsFolderId,
        lastSyncAtIso: new Date().toISOString(),
      });
    },
    [persistDriveConfigPatch]
  );

  const handleOpenStorageSettings = () => {
    setConfigInitialTab('storage');
    setActiveConfigTab('storage');
    setConfigTabTrigger((prev) => prev + 1);
    navigateSection('cau-hinh');
  };

  const handleSaveHeroDisplayConfig = async (nextConfig: HeroDisplayConfig) => {
    if (!capabilities.isAdmin) {
      showToast('Chỉ Quản trị viên mới có quyền lưu cấu hình hiển thị chung.');
      return;
    }

    const clean = sanitizeHeroDisplayConfig(nextConfig);
    setLocalHeroDisplayConfig(clean);
    saveLocalHeroDisplayConfig(clean);

    if (isCloudActive) {
      try {
        await saveAuthenticatedWorkspaceStateApi({
          heroDisplayConfig: clean,
          heroCustomSlides: localHeroCustomSlides,
        });
      } catch {
        // Non-blocking: local copy is saved
      }
    }
    showToast('Đã lưu cấu hình kính mờ và căn chỉnh ảnh nền chung cho toàn hệ thống.');
  };

  const handleUploadHeroCustomSlide = async (payload: {
    alt: string;
    imageDataUrl: string;
    objectPosition: string;
  }): Promise<HeroCustomSlideRecord> => {
    if (!capabilities.isAdmin) {
      throw new Error('Chỉ Quản trị viên mới có quyền tải thêm ảnh nền.');
    }
    if (activeHeroCustomSlides.length >= HERO_DISPLAY_LIMITS.maxCustomSlides) {
      throw new Error(
        `Đã đạt giới hạn tối đa ${HERO_DISPLAY_LIMITS.maxCustomSlides} ảnh tải lên.`
      );
    }

    const created: HeroCustomSlideRecord = {
      id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      alt: payload.alt,
      imageDataUrl: payload.imageDataUrl,
      objectPosition: payload.objectPosition,
      ownerId: currentUserUid || 'admin',
      createdAtIso: new Date().toISOString(),
    };
    const nextSlides = [created, ...localHeroCustomSlides].slice(
      0,
      HERO_DISPLAY_LIMITS.maxCustomSlides
    );
    setLocalHeroCustomSlides(nextSlides);
    saveLocalHeroCustomSlides(nextSlides);

    if (isCloudActive) {
      try {
        await saveAuthenticatedWorkspaceStateApi({ heroCustomSlides: nextSlides });
      } catch {
        // Non-blocking
      }
    }
    showToast('Đã tải thêm ảnh nền cho khung tổng quan.');
    return created;
  };

  const handleDeleteHeroCustomSlide = async (slideId: string) => {
    if (!capabilities.isAdmin) {
      throw new Error('Chỉ Quản trị viên mới có quyền xóa ảnh nền.');
    }

    const nextSlides = localHeroCustomSlides.filter((s) => s.id !== slideId);
    setLocalHeroCustomSlides(nextSlides);
    saveLocalHeroCustomSlides(nextSlides);

    if (isCloudActive) {
      try {
        await saveAuthenticatedWorkspaceStateApi({ heroCustomSlides: nextSlides });
      } catch {
        // Non-blocking
      }
    }
    showToast('Đã xóa ảnh nền đã tải lên.');
  };

  const handleDrillDownTasks = (partial: Partial<TaskFilterState>) => {
    setTaskFilters({ ...INITIAL_TASK_FILTERS, ...partial });
    navigateSection('danh-sach');
  };

  const openTaskDetail = (task: TaskItem) => {
    setPrefillUnit(null);
    setPrefillAssignee(null);
    setSelectedTask(task);
    setDrawerMode('edit');
  };

  const openCreateTask = (unitOverride?: UnitConfig, assigneeOverride?: UserProfileRecord) => {
    if (!capabilities.canCreateTask) return;
    setSelectedTask(null);
    setPrefillUnit(unitOverride ?? null);
    setPrefillAssignee(assigneeOverride ?? null);
    setDrawerMode('create');
  };

  // Render Login Gate while checking session or when unauthenticated (not in Guest Mode)
  if (!authReady) {
    return (
      <LoginGateView
        authChecking={true}
        authLoading={false}
        authError={null}
        needsFirstAdminSetup={Boolean(bootstrapStatus?.needsFirstAdminSetup)}
        sheetConnected={Boolean(bootstrapStatus?.sheetConnected)}
        firebaseGoogleEnabled={bootstrapStatus?.firebaseGoogleEnabled !== false}
        googleOfferRedirect={googleOfferRedirect}
        onBootstrapFirstAdmin={handleBootstrapFirstAdmin}
        onSignInWithPassword={handleSignInWithPassword}
        onSignInWithGoogle={handleSignInWithGoogle}
        onSignInWithGoogleRedirect={handleSignInWithGoogleRedirect}
        onRegisterAccount={handleRegisterAccount}
        onEnterGuestMode={handleEnterGuestMode}
      />
    );
  }

  if (!isCloudActive && !isGuestActive) {
    return (
      <LoginGateView
        authChecking={false}
        authLoading={authLoading}
        authError={authError}
        authNotice={authNotice}
        needsFirstAdminSetup={Boolean(bootstrapStatus?.needsFirstAdminSetup)}
        sheetConnected={Boolean(bootstrapStatus?.sheetConnected)}
        firebaseGoogleEnabled={bootstrapStatus?.firebaseGoogleEnabled !== false}
        googleOfferRedirect={googleOfferRedirect}
        onBootstrapFirstAdmin={handleBootstrapFirstAdmin}
        onSignInWithPassword={handleSignInWithPassword}
        onSignInWithGoogle={handleSignInWithGoogle}
        onSignInWithGoogleRedirect={handleSignInWithGoogleRedirect}
        onRegisterAccount={handleRegisterAccount}
        onClearAuthFeedback={() => {
          setAuthError(null);
          setAuthNotice(null);
          setGoogleOfferRedirect(false);
        }}
        onEnterGuestMode={handleEnterGuestMode}
      />
    );
  }

  return (
    <div className="min-h-screen bg-transparent text-[#09090B] text-[14px] flex">
      <Sidebar
        activeSection={activeSection}
        activeTargetCategory={activeTargetCategory}
        taskCount={tasks.length}
        urgentCount={kpi.urgent}
        targetCount={targets.length}
        unitCount={units.length}
        user={authUser}
        currentProfile={activeProfile}
        capabilities={capabilities}
        desktopCollapsed={desktopSidebarCollapsed}
        mobileOpen={false}
        onToggleDesktopCollapse={() => setDesktopSidebarCollapsed((prev) => !prev)}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onSelectSection={navigateSection}
        onSelectTargetCategory={(cat) => {
          setActiveTargetCategory(cat);
          navigateSection('chi-tieu');
        }}
        onExitGuestMode={isGuestActive ? handleExitGuestMode : undefined}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar
          activeSection={activeSection}
          activeTargetCategory={activeTargetCategory}
          referenceDateIso={referenceDateIso}
          capabilities={capabilities}
          unitName={activeProfile?.unitName}
          user={authUser}
          authLoading={authLoading}
          desktopSidebarCollapsed={desktopSidebarCollapsed}
          onExpandDesktopSidebar={() => setDesktopSidebarCollapsed(false)}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onOpenCreateTask={() => openCreateTask()}
          onSignIn={handleExitGuestMode}
          onSignOut={requestSignOut}
        />

        <main className="flex-1 max-w-[1280px] w-full mx-auto px-3.5 sm:px-6 lg:px-8 py-4 sm:py-7 lg:py-8">
          {/* Admin Quick Google Sheet Sync Strip (Hidden inside Storage tab to avoid duplicate bar) */}
          {shouldShowQuickSheetBar({
            isCloudActive,
            isAdmin,
            isAccountActive: capabilities.isAccountActive,
            activeSection,
            activeConfigTab,
          }) && (
            <div className="mb-5 px-4 py-3 glass-mirror-card flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-start sm:items-center gap-2.5 text-[13px] text-[#334155] min-w-0">
                <FileSpreadsheet
                  className="w-4 h-4 text-[#166534] shrink-0 mt-0.5 sm:mt-0"
                  aria-hidden="true"
                />
                <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-bold text-[#0F172A]">
                    Kho tài khoản &amp; dữ liệu Google Sheet
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md border text-[11px] font-bold ${
                      bootstrapStatus?.sheetConnected
                        ? 'bg-[#F0FDF4] border-[#86EFAC] text-[#166534]'
                        : 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
                    }`}
                  >
                    {bootstrapStatus?.sheetConnected
                      ? 'Đã kết nối Google Sheet'
                      : 'Chưa gắn Google Sheet'}
                  </span>
                  {sheetsDriveCache.dirtyCount > 0 && (
                    <span className="px-2 py-0.5 rounded-md bg-[#FEF3C7] border border-[#F59E0B]/40 text-[11px] font-bold text-[#92400E]">
                      {sheetsDriveCache.dirtyCount} thay đổi mới
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {bootstrapStatus?.sheetConnected && (
                  <>
                    <button
                      type="button"
                      disabled={quickSyncBusy}
                      onClick={() => setQuickSyncConfirm({ kind: 'sheet_read' })}
                      className="btn-3d-secondary btn-3d-sm gap-1.5 px-2.5 py-1.5 text-xs whitespace-nowrap"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-[#166534]" aria-hidden="true" />
                      <span>Đọc Sheet</span>
                    </button>
                    <button
                      type="button"
                      disabled={quickSyncBusy}
                      onClick={() => setQuickSyncConfirm({ kind: 'sheet_write' })}
                      className="btn-3d-primary btn-3d-sm gap-1.5 px-2.5 py-1.5 text-xs whitespace-nowrap"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${quickSyncBusy ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      <span>Đẩy lên Sheet</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={handleOpenStorageSettings}
                  className="btn-3d-secondary btn-3d-sm gap-1.5 px-2.5 py-1.5 text-xs whitespace-nowrap"
                >
                  <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Cấu hình Sheet</span>
                </button>
              </div>
            </div>
          )}

          {/* Read-Only Guest Mode Toolbar */}
          {isGuestActive && (
            <div className="mb-6 px-4 py-3 glass-mirror-card flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-start sm:items-center gap-2.5 text-[13px] text-[#334155] min-w-0">
                <Eye className="w-4 h-4 text-[#991B1B] shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
                <div className="min-w-0">
                  <span className="font-bold text-[#0F172A]">
                    Chế độ khách · Chỉ xem dữ liệu công khai
                  </span>
                  <span className="text-[#475569]">
                    {' · '}
                    {guestLoading
                      ? 'Đang tải dữ liệu mới nhất…'
                      : guestLoadedAtIso
                        ? `Cập nhật lúc ${formatVnDateTime(guestLoadedAtIso)}`
                        : 'Chỉ đọc, không chỉnh sửa'}
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={guestLoading}
                  onClick={() => void loadGuestWorkspaceData(true)}
                  className="btn-3d-secondary btn-3d-sm gap-1.5 px-3 py-1.5 text-xs whitespace-nowrap shrink-0"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${guestLoading ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Làm mới dữ liệu</span>
                </button>
                <button
                  type="button"
                  onClick={handleExitGuestMode}
                  className="btn-3d-secondary btn-3d-sm gap-1.5 px-3 py-1.5 text-xs whitespace-nowrap shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Màn hình đăng nhập</span>
                </button>
                <button
                  type="button"
                  onClick={handleExitGuestMode}
                  className="btn-3d-primary btn-3d-sm gap-1.5 px-3 py-1.5 text-xs whitespace-nowrap shrink-0"
                >
                  <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Đăng nhập / Tạo tài khoản</span>
                </button>
              </div>
            </div>
          )}

          {isGuestActive && guestLoadError && (
            <div
              role="alert"
              className="mb-6 px-4 py-3.5 rounded-2xl border border-[#FECACA]/90 bg-[#FEF2F2]/80 backdrop-blur-md flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[13px] text-[#991B1B]"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{guestLoadError}</span>
              </div>
              <button
                type="button"
                disabled={guestLoading}
                onClick={() => void loadGuestWorkspaceData(false)}
                className="btn-3d-secondary btn-3d-sm px-3 py-1.5 text-xs whitespace-nowrap shrink-0"
              >
                Thử tải lại
              </button>
            </div>
          )}

          {/* Locked Account Banner */}
          {!capabilities.isAccountActive && (
            <div className="mb-6 px-5 py-4 rounded-2xl bg-[#FEF2F2]/82 backdrop-blur-md border border-[#F5C2C2]/90 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="text-sm font-extrabold text-[#991B1B]">
                  Tài khoản của bạn hiện đang bị tạm khóa hoặc chưa được cấp quyền
                </div>
                <p className="text-[13px] text-[#7F1D1D] mt-0.5">
                  Vui lòng liên hệ Quản trị viên Văn phòng Đảng ủy để được mở khóa và gán quyền truy cập trên Google Sheet.
                </p>
              </div>
              {authUser && (
                <button
                  type="button"
                  onClick={requestSignOut}
                  className="btn-3d-secondary px-4 py-2 text-sm whitespace-nowrap shrink-0"
                >
                  Đăng xuất
                </button>
              )}
            </div>
          )}

          {/* Unassigned Unit Leader / Specialist Banner */}
          {isCloudActive &&
            capabilities.isAccountActive &&
            !capabilities.canViewAllScope &&
            (capabilities.isMember || capabilities.isUnitLeader) &&
            !activeProfile?.unitId && (
              <div className="mb-6 px-5 py-4 rounded-2xl bg-[#FFFBEB]/82 backdrop-blur-md border border-[#F6D28B]/90 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-extrabold text-[#92400E]">
                    Tài khoản chưa được phân công đơn vị trực thuộc
                  </div>
                  <p className="text-[13px] text-[#78350F] mt-0.5">
                    Vui lòng báo Quản trị viên Văn phòng Đảng ủy gắn đơn vị trực thuộc cho tài khoản{' '}
                    <span className="font-mono font-bold">{authUser?.email}</span> để hiển thị nhiệm vụ và chỉ tiêu của đơn vị.
                  </p>
                </div>
              </div>
            )}

          {activeSection === 'tong-quan' && capabilities.isAccountActive && (
            <OverviewView
              tasks={tasks}
              targets={targets}
              logs={logs}
              units={units}
              users={users}
              canCreateTask={capabilities.canCreateTask}
              canManageTargets={capabilities.canManageTargets}
              isAdmin={isAdmin}
              isCloudActive={isCloudActive}
              storageConfig={activeStorageConfig}
              driveTokenReady={driveTokenReady}
              historyScopeKey={isGuestActive ? 'guest' : activeProfile?.uid || 'local'}
              referenceDateIso={referenceDateIso}
              onDrillDownTasks={handleDrillDownTasks}
              onSelectTask={openTaskDetail}
              onOpenLogs={() => navigateSection('nhat-ky')}
              onCreateExtractedTasks={handleCreateTasksBatch}
              onCreateExtractedTargets={handleCreateTargetsBatch}
              onArchiveSourceFiles={handleArchiveSourceFiles}
              onConnectGoogleDrive={handleConnectGoogleDrive}
              onEnableAiDriveSync={isAdmin ? handleEnableAiDriveSync : undefined}
              onOpenStorageSettings={isAdmin ? handleOpenStorageSettings : undefined}
              heroDisplayConfig={activeHeroDisplayConfig}
              heroCustomSlides={activeHeroCustomSlides}
              onSaveHeroDisplayConfig={handleSaveHeroDisplayConfig}
              onUploadHeroCustomSlide={handleUploadHeroCustomSlide}
              onDeleteHeroCustomSlide={handleDeleteHeroCustomSlide}
            />
          )}

          {activeSection === 'danh-sach' && capabilities.isAccountActive && (
            <TaskListView
              tasks={tasks}
              units={units}
              canCreateTask={capabilities.canCreateTask}
              filters={taskFilters}
              referenceDateIso={referenceDateIso}
              onChangeFilters={setTaskFilters}
              onSelectTask={openTaskDetail}
              onOpenCreateTask={() => openCreateTask()}
            />
          )}

          {activeSection === 'chi-so-xa' && capabilities.canViewRankings && (
            <RankingView
              category="commune"
              tasks={tasks}
              units={units}
              referenceDateIso={referenceDateIso}
              onInspectUnitTasks={(unitName) => handleDrillDownTasks({ leadUnit: unitName })}
              onSwitchCategory={(nextCat) =>
                navigateSection(nextCat === 'commune' ? 'chi-so-xa' : 'to-chuc-dang')
              }
            />
          )}

          {activeSection === 'to-chuc-dang' && capabilities.canViewRankings && (
            <RankingView
              category="party_cell"
              tasks={tasks}
              units={units}
              referenceDateIso={referenceDateIso}
              onInspectUnitTasks={(unitName) => handleDrillDownTasks({ leadUnit: unitName })}
              onSwitchCategory={(nextCat) =>
                navigateSection(nextCat === 'commune' ? 'chi-so-xa' : 'to-chuc-dang')
              }
            />
          )}

          {activeSection === 'chi-tieu' && capabilities.isAccountActive && (
            <TargetsView
              activeCategory={activeTargetCategory}
              targets={targets}
              units={units}
              capabilities={capabilities}
              currentProfile={activeProfile}
              referenceDateIso={referenceDateIso}
              onSelectCategory={setActiveTargetCategory}
              onSaveTarget={handleSaveTarget}
              onReconcileTargets={handleReconcileTargets}
            />
          )}

          {activeSection === 'cau-hinh' && capabilities.canAccessConfig && (
            <SystemConfigView
              units={units}
              users={users}
              tasks={tasks}
              targets={targets}
              logs={logs}
              isAdmin={isAdmin}
              isCloudActive={isCloudActive}
              sheetConnected={Boolean(bootstrapStatus?.sheetConnected)}
              authUser={authUser}
              currentProfile={activeProfile}
              currentUserUid={currentUserUid}
              storageConfig={activeStorageConfig}
              storageMode={storageMode}
              sheetsDriveDirtyCount={sheetsDriveCache.dirtyCount}
              sheetsDriveLastSourceLabel={sheetsDriveCache.lastSourceLabel}
              sheetsDriveLastSyncedAtIso={sheetsDriveCache.lastSyncedAtIso}
              driveTokenReady={driveTokenReady}
              driveConnectedEmail={driveConnectedEmail}
              driveConnecting={driveConnecting}
              publicDriveConfig={publicDriveConfig}
              onPublicDriveConfigUpdated={setPublicDriveConfig}
              onConnectGoogleDrive={handleConnectGoogleDrive}
              onDisconnectGoogleDrive={handleDisconnectGoogleDrive}
              initialTab={configInitialTab}
              initialTabKey={configTabTrigger}
              onActiveTabChange={setActiveConfigTab}
              onSaveUnit={handleSaveUnit}
              onDeleteUnit={handleDeleteUnit}
              onCreateSheetUser={handleCreateSheetUser}
              onSaveUserAssignment={handleSaveUserAssignment}
              onDeleteSheetUser={handleDeleteSheetUser}
              onSyncUsersWithSheet={handleSyncUsersWithSheet}
              onRefreshUsersFromServer={refreshUsersAndDirectory}
              onWorkspaceSyncedFromSheet={handleWorkspaceSyncedFromSheet}
              onSyncUnitsAndLinks={handleSyncUnitsAndLinks}
              onQuickAssignToUnit={(unit, assignee) => openCreateTask(unit, assignee)}
              onSaveStorageConfig={handleSaveStorageConfig}
              onChangeStorageMode={handleChangeStorageMode}
              onNotify={showToast}
            />
          )}

          {activeSection === 'nhat-ky' && (
            <LogsAccountView
              logs={logs}
              tasks={tasks}
              user={authUser}
              currentProfile={activeProfile}
              capabilities={capabilities}
              authLoading={authLoading}
              sheetConnected={Boolean(bootstrapStatus?.sheetConnected)}
              onSignOut={requestSignOut}
              onExitGuestMode={isGuestActive ? handleExitGuestMode : undefined}
              onChangePassword={handleChangePassword}
              onSelectTask={openTaskDetail}
            />
          )}
        </main>

        <footer className="glass-footer-bar pb-[calc(4.5rem+env(safe-area-inset-bottom))] lg:pb-0">
          <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col sm:flex-row items-center justify-between gap-1.5 sm:gap-2 text-[12px] sm:text-[13px] font-medium text-[#1E293B] text-center sm:text-left">
            <span>© 2026 Văn phòng Đảng ủy xã Hướng Lập, tỉnh Quảng Trị</span>
            <span className="hidden sm:inline">Hệ thống theo dõi, đôn đốc thực hiện nhiệm vụ &amp; chỉ tiêu</span>
          </div>
        </footer>
      </div>

      {/* Native Mobile Bottom Tab Bar & More Sheet (<1024px) */}
      <MobileBottomNav
        activeSection={activeSection}
        activeTargetCategory={activeTargetCategory}
        taskCount={tasks.length}
        urgentCount={kpi.urgent}
        targetCount={targets.length}
        unitCount={units.length}
        user={authUser}
        authLoading={authLoading}
        currentProfile={activeProfile}
        capabilities={capabilities}
        moreOpen={mobileMenuOpen}
        onSetMoreOpen={setMobileMenuOpen}
        onSelectSection={navigateSection}
        onSelectTargetCategory={(cat) => {
          setActiveTargetCategory(cat);
          navigateSection('chi-tieu');
        }}
        onOpenCreateTask={() => openCreateTask()}
        onSignIn={handleExitGuestMode}
        onSignOut={requestSignOut}
        onExitGuestMode={isGuestActive ? handleExitGuestMode : undefined}
      />

      {/* Task Create / Detail Drawer */}
      {drawerMode && (
        <TaskDrawer
          mode={drawerMode}
          task={drawerMode === 'edit' ? selectedTask : null}
          existingTaskCodes={tasks.map((t) => t.code)}
          units={units}
          users={assignableDirectory}
          capabilities={capabilities}
          currentProfile={activeProfile}
          prefillUnit={prefillUnit}
          prefillAssignee={prefillAssignee}
          referenceDateIso={referenceDateIso}
          storageConfig={activeStorageConfig}
          publicDriveConfig={publicDriveConfig}
          driveTokenReady={driveTokenReady}
          driveConnectedEmail={driveConnectedEmail}
          driveConnecting={driveConnecting}
          onConnectGoogleDrive={handleConnectGoogleDrive}
          onDriveFoldersSynced={handleDriveFoldersSynced}
          onClose={() => {
            setDrawerMode(null);
            setSelectedTask(null);
            setPrefillUnit(null);
            setPrefillAssignee(null);
          }}
          onSave={handleSaveTask}
          onDelete={capabilities.canDeleteTask ? handleDeleteTask : undefined}
        />
      )}

      {/* Sign-Out Quick Confirmation Dialog */}
      <SignOutConfirmModal
        open={signOutConfirmOpen && Boolean(authUser)}
        signingOut={signingOut}
        displayName={activeProfile?.displayName || authUser?.displayName || 'Cán bộ Đảng ủy'}
        email={authUser?.email || ''}
        roleLabel={formatRoleDisplayLabel({
          role: capabilities.role,
          roles: capabilities.roles,
          isPartyOfficeAdminEquivalent: capabilities.isPartyOfficeAdminEquivalent,
          unitId: activeProfile?.unitId,
          unitName: activeProfile?.unitName,
        })}
        unitName={activeProfile?.unitName || undefined}
        onCancel={() => {
          if (!signingOut) setSignOutConfirmOpen(false);
        }}
        onConfirm={handleConfirmSignOut}
      />

      {/* Quick Google Sheet Sync Confirmation Modal */}
      {quickSyncConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-[#09090B]/55 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="quick-sync-confirm-title"
        >
          <div
            className="fixed inset-0"
            onClick={() => setQuickSyncConfirm(null)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-md modal-panel rounded-t-3xl sm:rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#D8E0EA] bg-white/80 flex items-center justify-between gap-3">
              <h3
                id="quick-sync-confirm-title"
                className="text-base font-extrabold text-[#09090B]"
              >
                {quickSyncConfirm.kind === 'sheet_write'
                  ? 'Xác nhận đẩy dữ liệu lên Google Sheet'
                  : 'Xác nhận đọc dữ liệu từ Google Sheet'}
              </h3>
              <button
                type="button"
                onClick={() => setQuickSyncConfirm(null)}
                aria-label="Đóng hộp thoại"
                className="p-1.5 text-[#475569] hover:text-[#09090B] rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 text-sm text-[#1E293B] leading-relaxed">
              {quickSyncConfirm.kind === 'sheet_write'
                ? `Thao tác này sẽ đồng bộ danh sách tài khoản phân quyền cùng ${localUnits.length} đơn vị, ${localTasks.length} nhiệm vụ, ${localTargets.length} chỉ tiêu và ${Math.min(localLogs.length, 500)} nhật ký lên Google Sheet.`
                : 'Thao tác này sẽ đọc dữ liệu tài khoản và công việc mới nhất từ Google Sheet vào máy chủ và phiên làm việc hiện tại.'}
            </div>
            <div className="px-5 py-3.5 border-t border-[#E2E8F0] bg-white/85 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setQuickSyncConfirm(null)}
                className="btn-3d-secondary px-4 py-2 text-sm"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                onClick={() => void executeQuickSheetSync(quickSyncConfirm.kind)}
                className="btn-3d-primary px-4 py-2 text-sm"
              >
                Xác nhận thực hiện
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Feedback */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-[76px] lg:bottom-5 left-3.5 right-3.5 sm:left-auto sm:right-5 z-50 sm:max-w-sm bg-[#0F172A] text-white text-[13.5px] sm:text-sm font-semibold px-4 py-3 rounded-2xl shadow-2xl border border-[#334155]"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <DashboardShell />
      <WaterDropClickOverlay />
    </ErrorBoundary>
  );
}
