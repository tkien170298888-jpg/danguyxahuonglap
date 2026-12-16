import type {
  ActivityLogItem,
  StorageEnvStatus,
  TargetItem,
  TaskItem,
  UnitConfig,
} from '../src/types/domain.ts';
import {
  isSafeExternalHttpsUrl,
  isValidSqlIdentifier,
} from '../src/utils/storageConfig.ts';
import { createClient } from '@supabase/supabase-js';
import {
  requireAdminSession,
  SheetAuthHttpError,
  verifyBearerOrCookieSession,
  type RequestLike,
} from './sheetAuthService.ts';

export class StorageHttpError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'StorageHttpError';
    this.statusCode = statusCode;
  }
}

export interface SupabaseRecentCallEntry {
  id: string;
  atIso: string;
  action: 'test' | 'sync';
  status: 'ok' | 'error';
  rowsAffected: number;
  latencyMs: number;
  errorMessage?: string;
}

export interface SupabaseUsageSnapshot {
  configured: boolean;
  host: string;
  missingKeys: string[];
  testCalls: number;
  syncCalls: number;
  failedCalls: number;
  totalRowsUpserted: number;
  lastLatencyMs: number | null;
  lastCallAtIso: string | null;
  lastSyncAtIso: string | null;
  adminAuthCacheHits: number;
  recentCalls: SupabaseRecentCallEntry[];
}

const MAX_SUPABASE_RECENT_CALLS = 15;
const supabaseUsageStats = {
  testCalls: 0,
  syncCalls: 0,
  failedCalls: 0,
  totalRowsUpserted: 0,
  lastLatencyMs: null as number | null,
  lastCallAtIso: null as string | null,
  lastSyncAtIso: null as string | null,
  adminAuthCacheHits: 0,
  recentCalls: [] as SupabaseRecentCallEntry[],
};

function recordSupabaseRecentCall(entry: Omit<SupabaseRecentCallEntry, 'id'>): void {
  const id = `supa_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  supabaseUsageStats.recentCalls.unshift({ id, ...entry });
  if (supabaseUsageStats.recentCalls.length > MAX_SUPABASE_RECENT_CALLS) {
    supabaseUsageStats.recentCalls.length = MAX_SUPABASE_RECENT_CALLS;
  }
}

export function getSupabaseUsageSnapshot(): SupabaseUsageSnapshot {
  const env = getStorageEnvStatus();
  return {
    configured: env.supabaseConfigured,
    host: env.supabaseHost,
    missingKeys: env.supabaseMissingKeys,
    testCalls: supabaseUsageStats.testCalls,
    syncCalls: supabaseUsageStats.syncCalls,
    failedCalls: supabaseUsageStats.failedCalls,
    totalRowsUpserted: supabaseUsageStats.totalRowsUpserted,
    lastLatencyMs: supabaseUsageStats.lastLatencyMs,
    lastCallAtIso: supabaseUsageStats.lastCallAtIso,
    lastSyncAtIso: supabaseUsageStats.lastSyncAtIso,
    adminAuthCacheHits: supabaseUsageStats.adminAuthCacheHits,
    recentCalls: [...supabaseUsageStats.recentCalls],
  };
}

export function resetSupabaseUsageStats(): void {
  supabaseUsageStats.testCalls = 0;
  supabaseUsageStats.syncCalls = 0;
  supabaseUsageStats.failedCalls = 0;
  supabaseUsageStats.totalRowsUpserted = 0;
  supabaseUsageStats.lastLatencyMs = null;
  supabaseUsageStats.lastCallAtIso = null;
  supabaseUsageStats.lastSyncAtIso = null;
  supabaseUsageStats.adminAuthCacheHits = 0;
  supabaseUsageStats.recentCalls = [];
}

export async function requireVerifiedAdmin(
  authorizationHeader: string | undefined,
  req?: RequestLike
): Promise<{ uid: string; email: string }> {
  try {
    const session = await requireAdminSession(req, authorizationHeader);
    return { uid: session.uid, email: session.email };
  } catch (err) {
    if (err instanceof SheetAuthHttpError) {
      throw new StorageHttpError(err.statusCode, err.message);
    }
    throw err;
  }
}

export interface CallerAuthContext {
  authenticated: boolean;
  uid: string;
  email: string;
  providerId: string;
}

export async function inspectOptionalCallerAuth(
  authorizationHeader: string | undefined,
  req?: RequestLike
): Promise<CallerAuthContext> {
  const session = await verifyBearerOrCookieSession(req, authorizationHeader);
  if (!session) {
    return {
      authenticated: false,
      uid: '',
      email: '',
      providerId: 'anonymous',
    };
  }
  return {
    authenticated: true,
    uid: session.uid,
    email: session.email,
    providerId: session.providerId || 'google_sheet',
  };
}

function readCleanEnv(name: string): string {
  const val = process.env[name]?.trim() ?? '';
  if (!val || val.startsWith('MY_')) return '';
  return val;
}

export function getStorageEnvStatus(): StorageEnvStatus {
  const supabaseKeys = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] as const;
  const supabaseMissingKeys = supabaseKeys.filter((k) => !readCleanEnv(k));
  const supaRawUrl = readCleanEnv('SUPABASE_URL');
  let supabaseHost = '';
  if (supaRawUrl) {
    try {
      supabaseHost = new URL(supaRawUrl).hostname;
    } catch {
      supabaseHost = '';
    }
  }

  return {
    supabaseConfigured: supabaseMissingKeys.length === 0,
    supabaseMissingKeys,
    supabaseHost,
  };
}

interface SupabaseSyncConfigInput {
  projectUrl?: string;
  schemaName?: string;
  unitsTable?: string;
  tasksTable?: string;
  targetsTable?: string;
  logsTable?: string;
}

function buildSupabaseAdminClient(cfg: SupabaseSyncConfigInput) {
  const envUrl = readCleanEnv('SUPABASE_URL');
  const serviceKey = readCleanEnv('SUPABASE_SERVICE_ROLE_KEY');

  const missing: string[] = [];
  if (!envUrl) missing.push('SUPABASE_URL');
  if (!serviceKey) missing.push('SUPABASE_SERVICE_ROLE_KEY');

  if (missing.length > 0) {
    throw new StorageHttpError(
      400,
      `Chưa cấu hình đủ biến môi trường Supabase trên máy chủ: thiếu ${missing.join(', ')}.`
    );
  }

  if (!isSafeExternalHttpsUrl(envUrl)) {
    throw new StorageHttpError(
      400,
      'Biến môi trường SUPABASE_URL phải là URL https:// công cộng hợp lệ.'
    );
  }

  const uiUrl = (cfg?.projectUrl ?? '').trim();
  if (uiUrl) {
    if (!isSafeExternalHttpsUrl(uiUrl)) {
      throw new StorageHttpError(400, 'Project URL Supabase trong cấu hình không hợp lệ.');
    }
    try {
      if (new URL(uiUrl).origin !== new URL(envUrl).origin) {
        throw new StorageHttpError(
          400,
          `Project URL trong cấu hình (${new URL(uiUrl).hostname}) không khớp với SUPABASE_URL trên máy chủ (${new URL(envUrl).hostname}).`
        );
      }
    } catch (err) {
      if (err instanceof StorageHttpError) throw err;
      throw new StorageHttpError(400, 'Project URL Supabase không hợp lệ.');
    }
  }

  const schemaName = (cfg?.schemaName ?? 'public').trim() || 'public';
  const unitsTable = (cfg?.unitsTable ?? 'units').trim() || 'units';
  const tasksTable = (cfg?.tasksTable ?? 'tasks').trim() || 'tasks';
  const targetsTable = (cfg?.targetsTable ?? 'targets').trim() || 'targets';
  const logsTable = (cfg?.logsTable ?? 'activity_logs').trim() || 'activity_logs';

  for (const [label, ident] of [
    ['Schema', schemaName],
    ['Bảng Đơn vị', unitsTable],
    ['Bảng Nhiệm vụ', tasksTable],
    ['Bảng Chỉ tiêu', targetsTable],
    ['Bảng Nhật ký', logsTable],
  ] as const) {
    if (!isValidSqlIdentifier(ident)) {
      throw new StorageHttpError(400, `${label} "${ident}" không phải định danh SQL hợp lệ.`);
    }
  }

  const client = createClient(envUrl, serviceKey, {
    db: { schema: schemaName as 'public' },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  return {
    client,
    schemaName,
    unitsTable,
    tasksTable,
    targetsTable,
    logsTable,
  };
}

export async function testSupabaseConnection(body: SupabaseSyncConfigInput) {
  const startedMs = Date.now();
  supabaseUsageStats.testCalls += 1;
  try {
    const { client, schemaName, unitsTable, tasksTable, targetsTable, logsTable } =
      buildSupabaseAdminClient(body);

    const tables = [
      { key: 'units', name: unitsTable },
      { key: 'tasks', name: tasksTable },
      { key: 'targets', name: targetsTable },
      { key: 'logs', name: logsTable },
    ] as const;

    const tableResults: Array<{
      key: string;
      tableName: string;
      exists: boolean;
      count: number | null;
      error?: string;
    }> = [];

    for (const tbl of tables) {
      const { count, error } = await client
        .from(tbl.name)
        .select('id', { count: 'exact', head: true });

      if (error) {
        const msg = error.message || '';
        if (
          msg.toLowerCase().includes('jwt') ||
          msg.toLowerCase().includes('invalid api key') ||
          error.code === 'PGRST301'
        ) {
          throw new StorageHttpError(
            403,
            'SUPABASE_SERVICE_ROLE_KEY không hợp lệ hoặc không thuộc dự án Supabase này.'
          );
        }
        tableResults.push({
          key: tbl.key,
          tableName: tbl.name,
          exists: false,
          count: null,
          error: msg,
        });
      } else {
        tableResults.push({
          key: tbl.key,
          tableName: tbl.name,
          exists: true,
          count: count ?? 0,
        });
      }
    }

    const missingTables = tableResults.filter((r) => !r.exists).map((r) => r.tableName);
    const nowIso = new Date().toISOString();
    const latencyMs = Math.max(0, Date.now() - startedMs);
    supabaseUsageStats.lastLatencyMs = latencyMs;
    supabaseUsageStats.lastCallAtIso = nowIso;
    recordSupabaseRecentCall({
      atIso: nowIso,
      action: 'test',
      status: 'ok',
      rowsAffected: tableResults.reduce((acc, r) => acc + (r.count ?? 0), 0),
      latencyMs,
    });

    return {
      ok: missingTables.length === 0,
      schemaName,
      missingTables,
      tableResults,
      testedAtIso: nowIso,
    };
  } catch (err) {
    const nowIso = new Date().toISOString();
    const latencyMs = Math.max(0, Date.now() - startedMs);
    supabaseUsageStats.failedCalls += 1;
    supabaseUsageStats.lastLatencyMs = latencyMs;
    supabaseUsageStats.lastCallAtIso = nowIso;
    recordSupabaseRecentCall({
      atIso: nowIso,
      action: 'test',
      status: 'error',
      rowsAffected: 0,
      latencyMs,
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

export async function syncDataToSupabase(
  body: SupabaseSyncConfigInput & {
    units?: UnitConfig[];
    tasks?: TaskItem[];
    targets?: TargetItem[];
    logs?: ActivityLogItem[];
  }
) {
  const startedMs = Date.now();
  supabaseUsageStats.syncCalls += 1;
  try {
    const { client, schemaName, unitsTable, tasksTable, targetsTable, logsTable } =
      buildSupabaseAdminClient(body);

    const units = Array.isArray(body?.units) ? body.units.slice(0, 500) : [];
    const tasks = Array.isArray(body?.tasks) ? body.tasks.slice(0, 2000) : [];
    const targets = Array.isArray(body?.targets) ? body.targets.slice(0, 1000) : [];
    const logs = Array.isArray(body?.logs) ? body.logs.slice(0, 500) : [];

    const upsertInChunks = async (
      tableName: string,
      rows: Array<Record<string, unknown>>
    ) => {
      for (let i = 0; i < rows.length; i += 200) {
        const chunk = rows.slice(i, i + 200);
        const { error } = await client
          .from(tableName)
          .upsert(chunk as never, { onConflict: 'id' });
        if (error) {
          throw new StorageHttpError(
            502,
            `Lỗi ghi bảng "${schemaName}"."${tableName}" trên Supabase: ${error.message}. Hãy chắc chắn bạn đã chạy lệnh SQL khởi tạo bảng.`
          );
        }
      }
    };

    await upsertInChunks(
      unitsTable,
      units.map((u) => ({
        id: String(u.id),
        code: String(u.code ?? ''),
        name: String(u.name ?? ''),
        category: u.category === 'party_cell' ? 'party_cell' : 'commune',
        is_focal_agency: Boolean(u.isFocalAgency),
        head_name: String(u.headName ?? ''),
        head_title: String(u.headTitle ?? ''),
        sort_order: Number(u.sortOrder ?? 1),
        active: u.active !== false,
        updated_at: u.updatedAtIso || new Date().toISOString(),
      }))
    );

    await upsertInChunks(
      tasksTable,
      tasks.map((t) => ({
        id: String(t.id),
        code: String(t.code ?? ''),
        title: String(t.title ?? ''),
        source: String(t.source ?? ''),
        document_ref: String(t.documentRef ?? ''),
        attachment_name: String(t.attachmentName ?? ''),
        field: String(t.field ?? ''),
        unit_id: String(t.unitId ?? ''),
        lead_unit: String(t.leadUnit ?? ''),
        unit_category: t.unitCategory === 'party_cell' ? 'party_cell' : 'commune',
        assignee_name: String(t.assigneeName ?? ''),
        coordinating_units: String(t.coordinatingUnits ?? ''),
        focal_agency: String(t.focalAgency ?? ''),
        primary_leader: String(t.primaryLeader ?? ''),
        leader_role: String(t.leaderRole ?? ''),
        weight: Number(t.weight ?? 1),
        deadline: String(t.deadline ?? ''),
        completed_date: String(t.completedDate ?? ''),
        status:
          t.status === 'completed' || t.status === 'paused' ? t.status : 'in_progress',
        progress: Number(t.progress ?? 0),
        result_summary: String(t.resultSummary ?? ''),
        updated_at: t.updatedAtIso || new Date().toISOString(),
      }))
    );

    await upsertInChunks(
      targetsTable,
      targets.map((tg) => ({
        id: String(tg.id),
        category: tg.category,
        period_type:
          tg.periodType === 'term' || tg.periodType === 'adhoc' ? tg.periodType : 'annual',
        period_label: String(tg.periodLabel ?? 'Năm 2026'),
        source_document: String(tg.sourceDocument ?? ''),
        order_index: Number(tg.orderIndex ?? 1),
        name: String(tg.name ?? ''),
        unit: String(tg.unit ?? ''),
        plan_value: String(tg.planValue ?? ''),
        actual_value: String(tg.actualValue ?? ''),
        plan_numeric: Number(tg.planNumeric ?? 0),
        actual_numeric: Number(tg.actualNumeric ?? 0),
        unit_id: String(tg.unitId ?? ''),
        lead_unit: String(tg.leadUnit ?? ''),
        note: String(tg.note ?? ''),
        updated_at: tg.updatedAtIso || new Date().toISOString(),
      }))
    );

    await upsertInChunks(
      logsTable,
      logs.map((l) => ({
        id: String(l.id),
        task_id: String(l.taskId ?? ''),
        task_code: String(l.taskCode ?? ''),
        action_type: String(l.actionType ?? ''),
        summary: String(l.summary ?? ''),
        status_label: String(l.statusLabel ?? ''),
        actor_name: String(l.actorName ?? ''),
        unit_id: String(l.unitId ?? ''),
        unit_name: String(l.unitName ?? ''),
        created_at: l.createdAtIso || new Date().toISOString(),
      }))
    );

    const totalSynced = units.length + tasks.length + targets.length + logs.length;
    const nowIso = new Date().toISOString();
    const latencyMs = Math.max(0, Date.now() - startedMs);
    supabaseUsageStats.totalRowsUpserted += totalSynced;
    supabaseUsageStats.lastLatencyMs = latencyMs;
    supabaseUsageStats.lastCallAtIso = nowIso;
    supabaseUsageStats.lastSyncAtIso = nowIso;
    recordSupabaseRecentCall({
      atIso: nowIso,
      action: 'sync',
      status: 'ok',
      rowsAffected: totalSynced,
      latencyMs,
    });

    return {
      ok: true,
      schemaName,
      counts: {
        units: units.length,
        tasks: tasks.length,
        targets: targets.length,
        logs: logs.length,
      },
      totalSynced,
      syncedAtIso: nowIso,
    };
  } catch (err) {
    const nowIso = new Date().toISOString();
    const latencyMs = Math.max(0, Date.now() - startedMs);
    supabaseUsageStats.failedCalls += 1;
    supabaseUsageStats.lastLatencyMs = latencyMs;
    supabaseUsageStats.lastCallAtIso = nowIso;
    recordSupabaseRecentCall({
      atIso: nowIso,
      action: 'sync',
      status: 'error',
      rowsAffected: 0,
      latencyMs,
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}
