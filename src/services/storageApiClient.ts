import type { AuthAccountSession } from '../utils/sheetAccountCodec';
import type {
  ActivityLogItem,
  StorageEnvStatus,
  SupabaseStorageConfig,
  TargetItem,
  TaskItem,
  UnitConfig,
} from '../types/domain';
import { resolveApiUrl } from './aiClient';
import { getSessionAuthHeaders } from './authTokenStore';

function getAdminAuthHeaders(user: AuthAccountSession | null): Record<string, string> {
  if (!user) {
    throw new Error(
      'Vui lòng đăng nhập tài khoản Quản trị để kết nối và đồng bộ máy chủ.'
    );
  }
  return getSessionAuthHeaders(true);
}

async function requestJson<T>(
  path: string,
  options: RequestInit,
  fallbackError: string
): Promise<T> {
  const res = await fetch(resolveApiUrl(path), {
    ...options,
    credentials: 'include',
  });
  const data = (await res.json().catch(() => null)) as
    | (T & { error?: string })
    | null;
  if (!res.ok) {
    throw new Error(data?.error || fallbackError);
  }
  if (!data) {
    throw new Error('Phản hồi từ máy chủ lưu trữ không hợp lệ.');
  }
  return data;
}

export async function fetchStorageEnvStatus(
  user: AuthAccountSession | null
): Promise<StorageEnvStatus> {
  const headers = getAdminAuthHeaders(user);
  return requestJson<StorageEnvStatus>(
    '/api/storage/env-status',
    { method: 'GET', headers },
    'Không thể kiểm tra trạng thái cấu hình biến môi trường.'
  );
}

export interface SupabaseTestResult {
  ok: boolean;
  schemaName: string;
  missingTables: string[];
  tableResults: Array<{
    key: string;
    tableName: string;
    exists: boolean;
    count: number | null;
    error?: string;
  }>;
  testedAtIso: string;
}

export async function testSupabaseConnectionApi(
  user: AuthAccountSession | null,
  supabaseConfig: SupabaseStorageConfig
): Promise<SupabaseTestResult> {
  const headers = getAdminAuthHeaders(user);
  return requestJson<SupabaseTestResult>(
    '/api/storage/supabase/test',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        projectUrl: supabaseConfig.projectUrl,
        schemaName: supabaseConfig.schemaName,
        unitsTable: supabaseConfig.unitsTable,
        tasksTable: supabaseConfig.tasksTable,
        targetsTable: supabaseConfig.targetsTable,
        logsTable: supabaseConfig.logsTable,
      }),
    },
    'Không thể kiểm tra kết nối Supabase PostgreSQL.'
  );
}

export interface SupabaseSyncResult {
  ok: boolean;
  schemaName: string;
  counts: {
    units: number;
    tasks: number;
    targets: number;
    logs: number;
  };
  totalSynced: number;
  syncedAtIso: string;
}

export async function syncSupabaseDataApi(
  user: AuthAccountSession | null,
  supabaseConfig: SupabaseStorageConfig,
  data: {
    units: UnitConfig[];
    tasks: TaskItem[];
    targets: TargetItem[];
    logs: ActivityLogItem[];
  }
): Promise<SupabaseSyncResult> {
  const headers = getAdminAuthHeaders(user);
  return requestJson<SupabaseSyncResult>(
    '/api/storage/supabase/sync',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        projectUrl: supabaseConfig.projectUrl,
        schemaName: supabaseConfig.schemaName,
        unitsTable: supabaseConfig.unitsTable,
        tasksTable: supabaseConfig.tasksTable,
        targetsTable: supabaseConfig.targetsTable,
        logsTable: supabaseConfig.logsTable,
        units: data.units,
        tasks: data.tasks,
        targets: data.targets,
        logs: data.logs,
      }),
    },
    'Không thể đồng bộ dữ liệu sang Supabase PostgreSQL.'
  );
}

