import type {
  ActivityLogItem,
  TargetItem,
  TaskItem,
  UnitConfig,
  UnitDirectoryRecord,
  UserRole,
} from '../types/domain';
import type {
  HeroCustomSlideRecord,
  HeroDisplayConfig,
} from '../utils/heroDisplayConfig';
import type {
  AccountStatus,
  AuthAccountSession,
} from '../utils/sheetAccountCodec';
import type { WorkspaceDataset } from '../utils/sheetsCodec';
import { resolveApiUrl } from './aiClient';
import {
  clearInMemoryAuthSession,
  getInMemoryAuthToken,
  getInMemorySessionUser,
  getSessionAuthHeaders,
  setInMemoryAuthSession,
} from './authTokenStore';

export type { AccountStatus, AuthAccountSession } from '../utils/sheetAccountCodec';
export {
  clearInMemoryAuthSession,
  getInMemoryAuthToken,
  getInMemorySessionUser,
};

export interface SheetAccountPublicRecord {
  uid: string;
  email: string;
  displayName: string;
  unitId: string;
  unitName: string;
  jobTitle: string;
  role: UserRole;
  roles: UserRole[];
  status: AccountStatus;
  active: boolean;
  hasPassword: boolean;
  isRootAdmin: boolean;
  note: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface AuthBootstrapStatus {
  needsFirstAdminSetup: boolean;
  activeAdminCount: number;
  totalAccounts: number;
  sheetConnected: boolean;
  sheetMode: 'apps_script' | 'service_account' | 'none';
  firebaseGoogleEnabled?: boolean;
}

export interface SafeSheetBackendConfig {
  mode: 'apps_script' | 'service_account' | 'none';
  configured: boolean;
  appsScriptUrl: string;
  hasAppsScriptSecret: boolean;
  spreadsheetId: string;
  spreadsheetTitle: string;
  hasServiceAccountJson: boolean;
  serviceAccountEmailHint: string;
  accountsSheetName: string;
  unitsSheetName: string;
  tasksSheetName: string;
  targetsSheetName: string;
  logsSheetName: string;
  lastSyncAtIso: string;
  lastError: string;
}

export interface SheetConnectionTestReport {
  ok: boolean;
  mode: 'apps_script' | 'service_account' | 'none';
  spreadsheetTitle: string;
  spreadsheetId: string;
  tabs: string[];
  testedAtIso: string;
  detail: string;
  config: SafeSheetBackendConfig;
}

export function getAuthHeaders(includeJsonContentType = true): Record<string, string> {
  return getSessionAuthHeaders(includeJsonContentType);
}

async function apiJson<T>(
  path: string,
  options: RequestInit = {},
  fallbackError = 'Không thể kết nối tới máy chủ.'
): Promise<T> {
  const hasBody = options.body !== undefined;
  const mergedHeaders = {
    ...getSessionAuthHeaders(hasBody),
    ...(options.headers as Record<string, string> | undefined),
  };
  const res = await fetch(resolveApiUrl(path), {
    ...options,
    headers: mergedHeaders,
    credentials: 'include',
  });
  const data = (await res.json().catch(() => null)) as
    | (T & { error?: string })
    | null;
  if (!res.ok) {
    if (
      res.status === 401 &&
      path !== '/api/auth/login' &&
      path !== '/api/auth/register' &&
      path !== '/api/auth/firebase-google' &&
      path !== '/api/auth/change-password'
    ) {
      clearInMemoryAuthSession();
    }
    throw new Error(data?.error || fallbackError);
  }
  if (!data) {
    throw new Error('Phản hồi từ máy chủ không hợp lệ.');
  }
  return data;
}

export async function getBootstrapStatusApi(): Promise<AuthBootstrapStatus> {
  return apiJson<AuthBootstrapStatus>(
    '/api/auth/bootstrap-status',
    { method: 'GET' },
    'Không thể kiểm tra trạng thái khởi tạo tài khoản.'
  );
}

export async function hydrateAuthSessionApi(): Promise<AuthAccountSession | null> {
  const res = await apiJson<{
    authenticated: boolean;
    user: AuthAccountSession | null;
    token?: string;
  }>('/api/auth/me', { method: 'GET' }, 'Không thể kiểm tra phiên đăng nhập.');

  if (res.authenticated && res.user) {
    setInMemoryAuthSession(res.token ?? getInMemoryAuthToken(), res.user);
    return res.user;
  }
  clearInMemoryAuthSession();
  return null;
}

export async function bootstrapFirstAdminApi(input: {
  email: string;
  displayName: string;
  password: string;
  jobTitle?: string;
}): Promise<{
  user: AuthAccountSession;
  token: string;
  sheetSynced: boolean;
  sheetWarning?: string;
}> {
  const res = await apiJson<{
    user: AuthAccountSession;
    token: string;
    sheetSynced: boolean;
    sheetWarning?: string;
  }>(
    '/api/auth/bootstrap-admin',
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
    'Không thể tạo tài khoản Quản trị viên đầu tiên.'
  );
  setInMemoryAuthSession(res.token, res.user);
  return res;
}

export async function loginSheetAccountApi(input: {
  email: string;
  password: string;
  rememberMe?: boolean;
}): Promise<{
  user: AuthAccountSession;
  token: string;
  rememberMe: boolean;
  sheetSynced: boolean;
}> {
  const res = await apiJson<{
    user: AuthAccountSession;
    token: string;
    rememberMe?: boolean;
    sheetSynced: boolean;
  }>(
    '/api/auth/login',
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
    'Đăng nhập thất bại. Vui lòng kiểm tra lại tài khoản và mật khẩu.'
  );
  const remember =
    typeof res.rememberMe === 'boolean'
      ? res.rememberMe
      : input.rememberMe !== false;
  setInMemoryAuthSession(res.token, res.user, remember);
  return {
    user: res.user,
    token: res.token,
    rememberMe: remember,
    sheetSynced: res.sheetSynced,
  };
}

export async function loginWithFirebaseGoogleApi(input: {
  idToken: string;
  rememberMe?: boolean;
}): Promise<{
  ok: true;
  status: AccountStatus;
  active: boolean;
  message: string;
  user: AuthAccountSession;
  token?: string;
  rememberMe: boolean;
  sheetSynced: boolean;
  sheetWarning?: string;
}> {
  const res = await apiJson<{
    ok: true;
    status: AccountStatus;
    active: boolean;
    message: string;
    user: AuthAccountSession;
    token?: string;
    rememberMe?: boolean;
    sheetSynced: boolean;
    sheetWarning?: string;
  }>(
    '/api/auth/firebase-google',
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
    'Không thể xác thực tài khoản Google qua Firebase.'
  );
  const remember =
    typeof res.rememberMe === 'boolean'
      ? res.rememberMe
      : input.rememberMe !== false;
  if (res.token && res.active) {
    setInMemoryAuthSession(res.token, res.user, remember);
  }
  return {
    ...res,
    rememberMe: remember,
  };
}

export async function registerSheetAccountApi(input: {
  email: string;
  displayName: string;
  password: string;
  unitId?: string;
  unitName?: string;
  jobTitle?: string;
}): Promise<{
  ok: true;
  status: AccountStatus;
  active: boolean;
  message: string;
  user: AuthAccountSession;
  token?: string;
  sheetSynced: boolean;
  sheetWarning?: string;
}> {
  const res = await apiJson<{
    ok: true;
    status: AccountStatus;
    active: boolean;
    message: string;
    user: AuthAccountSession;
    token?: string;
    sheetSynced: boolean;
    sheetWarning?: string;
  }>(
    '/api/auth/register',
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
    'Không thể đăng ký tài khoản lên Google Sheet.'
  );
  if (res.token && res.active) {
    setInMemoryAuthSession(res.token, res.user);
  }
  return res;
}

export async function logoutSheetAccountApi(): Promise<void> {
  try {
    await apiJson<{ ok: boolean }>(
      '/api/auth/logout',
      { method: 'POST', body: JSON.stringify({}) },
      'Không thể đăng xuất.'
    );
  } finally {
    clearInMemoryAuthSession();
  }
}

export async function changeOwnPasswordApi(input: {
  currentPassword: string;
  newPassword: string;
}): Promise<{
  ok: true;
  token?: string;
  sheetSynced: boolean;
  sheetWarning?: string;
}> {
  const res = await apiJson<{
    ok: true;
    token?: string;
    sheetSynced: boolean;
    sheetWarning?: string;
  }>(
    '/api/auth/change-password',
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
    'Không thể đổi mật khẩu tài khoản.'
  );
  if (res.token) {
    setInMemoryAuthSession(res.token, getInMemorySessionUser());
  }
  return res;
}

// --- Admin Account & Role Management ---

export async function listSheetUsersApi(): Promise<{
  users: SheetAccountPublicRecord[];
  sheetConnected: boolean;
  lastSyncAtIso: string;
}> {
  return apiJson(
    '/api/admin/users',
    { method: 'GET' },
    'Không thể tải danh sách tài khoản từ máy chủ.'
  );
}

export async function createSheetAccountByAdminApi(input: {
  email: string;
  displayName: string;
  password: string;
  unitId?: string;
  unitName?: string;
  jobTitle?: string;
  roles?: UserRole[];
  role?: UserRole;
  status?: AccountStatus;
  active?: boolean;
  note?: string;
}): Promise<{
  user: SheetAccountPublicRecord;
  sheetSynced: boolean;
  sheetWarning?: string;
}> {
  return apiJson(
    '/api/admin/users',
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
    'Không thể tạo tài khoản mới.'
  );
}

export async function updateSheetAccountByAdminApi(
  uid: string,
  updates: {
    displayName?: string;
    unitId?: string;
    unitName?: string;
    jobTitle?: string;
    roles?: UserRole[];
    role?: UserRole;
    status?: AccountStatus;
    active?: boolean;
    note?: string;
    newPassword?: string;
  }
): Promise<{
  user: SheetAccountPublicRecord;
  sheetSynced: boolean;
  sheetWarning?: string;
}> {
  return apiJson(
    `/api/admin/users/${encodeURIComponent(uid)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(updates),
    },
    'Không thể cập nhật phân quyền tài khoản.'
  );
}

export async function deleteSheetAccountByAdminApi(uid: string): Promise<{
  ok: true;
  sheetSynced: boolean;
  sheetWarning?: string;
}> {
  return apiJson(
    `/api/admin/users/${encodeURIComponent(uid)}`,
    {
      method: 'DELETE',
    },
    'Không thể xóa tài khoản.'
  );
}

export async function syncAccountsWithGoogleSheetApi(
  mode: 'push' | 'pull' | 'merge' = 'merge'
): Promise<{
  ok: true;
  mode: 'push' | 'pull' | 'merge';
  totalAccounts: number;
  added: number;
  updated: number;
  users: SheetAccountPublicRecord[];
  syncedAtIso: string;
}> {
  return apiJson(
    '/api/admin/users/sync-sheet',
    {
      method: 'POST',
      body: JSON.stringify({ mode }),
    },
    'Không thể đồng bộ tài khoản với Google Sheet.'
  );
}

// --- Non-PII Directory & Workspace Snapshots ---

export async function fetchDirectoryForAssignApi(): Promise<UnitDirectoryRecord[]> {
  const res = await apiJson<{ users: UnitDirectoryRecord[] }>(
    '/api/workspace/directory',
    { method: 'GET' },
    'Không thể tải danh bạ cán bộ đơn vị.'
  );
  return Array.isArray(res.users) ? res.users : [];
}

export async function fetchPublicWorkspaceSummaryApi(): Promise<{
  units: UnitConfig[];
  tasks: TaskItem[];
  targets: TargetItem[];
  heroDisplayConfig?: HeroDisplayConfig;
  heroCustomSlides?: HeroCustomSlideRecord[];
  updatedAtIso: string;
}> {
  return apiJson(
    '/api/workspace/public-summary',
    { method: 'GET' },
    'Không thể tải bản tóm tắt công khai.'
  );
}

export async function fetchAuthenticatedWorkspaceStateApi(): Promise<
  WorkspaceDataset & {
    heroDisplayConfig?: HeroDisplayConfig;
    heroCustomSlides?: HeroCustomSlideRecord[];
    updatedAtIso: string;
  }
> {
  return apiJson(
    '/api/workspace/state',
    { method: 'GET' },
    'Không thể tải dữ liệu làm việc từ máy chủ.'
  );
}

export async function saveAuthenticatedWorkspaceStateApi(payload: {
  units?: UnitConfig[];
  tasks?: TaskItem[];
  targets?: TargetItem[];
  logs?: ActivityLogItem[];
  heroDisplayConfig?: HeroDisplayConfig;
  heroCustomSlides?: HeroCustomSlideRecord[];
}): Promise<{ ok: true; updatedAtIso: string }> {
  return apiJson(
    '/api/workspace/state',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    'Không thể lưu dữ liệu làm việc lên máy chủ.'
  );
}

// --- Server-side Google Sheet Connector Config & Workspace Sync ---

export async function fetchSheetBackendConfigApi(): Promise<{
  config: SafeSheetBackendConfig;
  appsScriptTemplate: string;
}> {
  return apiJson(
    '/api/storage/sheet-config',
    { method: 'GET' },
    'Không thể tải cấu hình kết nối Google Sheet.'
  );
}

export async function saveSheetBackendConfigApi(
  input: Partial<{
    mode: 'apps_script' | 'service_account' | 'none';
    appsScriptUrl: string;
    appsScriptSecret: string;
    clearAppsScriptSecret: boolean;
    spreadsheetId: string;
    spreadsheetTitle: string;
    serviceAccountJson: string;
    clearServiceAccountJson: boolean;
    accountsSheetName: string;
    unitsSheetName: string;
    tasksSheetName: string;
    targetsSheetName: string;
    logsSheetName: string;
  }>
): Promise<{ ok: true; config: SafeSheetBackendConfig }> {
  return apiJson(
    '/api/storage/sheet-config',
    {
      method: 'PUT',
      body: JSON.stringify(input),
    },
    'Không thể lưu cấu hình kết nối Google Sheet.'
  );
}

export async function testSheetBackendConnectionApi(
  draft?: Partial<{
    mode: 'apps_script' | 'service_account' | 'none';
    appsScriptUrl: string;
    appsScriptSecret: string;
    spreadsheetId: string;
    serviceAccountJson: string;
    accountsSheetName: string;
    unitsSheetName: string;
    tasksSheetName: string;
    targetsSheetName: string;
    logsSheetName: string;
  }>
): Promise<SheetConnectionTestReport> {
  return apiJson(
    '/api/storage/sheet/test',
    {
      method: 'POST',
      body: JSON.stringify(draft ?? {}),
    },
    'Không thể kiểm tra kết nối Google Sheet.'
  );
}

export async function syncWorkspaceToSheetApi(dataset: WorkspaceDataset): Promise<{
  ok: true;
  counts: {
    accounts: number;
    units: number;
    tasks: number;
    targets: number;
    logs: number;
  };
  syncedAtIso: string;
}> {
  return apiJson(
    '/api/storage/sheet/sync',
    {
      method: 'POST',
      body: JSON.stringify(dataset),
    },
    'Không thể ghi đồng bộ dữ liệu lên Google Sheet.'
  );
}

export async function readWorkspaceFromSheetApi(): Promise<
  WorkspaceDataset & { accountsCount: number; pulledAtIso: string }
> {
  return apiJson(
    '/api/storage/sheet/read',
    {
      method: 'POST',
      body: JSON.stringify({}),
    },
    'Không thể đọc dữ liệu từ Google Sheet.'
  );
}
