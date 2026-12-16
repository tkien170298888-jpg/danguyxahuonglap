import type { AuthAccountSession } from '../utils/sheetAccountCodec';
import { parseApiJsonResponse, resolveApiUrl } from './aiClient';
import { getSessionAuthHeaders } from './authTokenStore';

export interface ServerAiRecentCall {
  id: string;
  atIso: string;
  mode: 'full' | 'targets_only';
  model: string;
  fileCount: number;
  totalBytes: number;
  usedFilesApi: boolean;
  cacheHit: boolean;
  status: 'ok' | 'error';
  errorCode?: number;
  latencyMs: number;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface ServerSupabaseRecentCall {
  id: string;
  atIso: string;
  action: 'test' | 'sync';
  status: 'ok' | 'error';
  rowsAffected: number;
  latencyMs: number;
  errorMessage?: string;
}

export interface ServerApiUsageReport {
  serverStartedAtIso: string;
  uptimeSeconds: number;
  uploadLimits: {
    maxPerFileBytes: number;
    maxBatchBytes: number;
    filesApiThresholdBytes: number;
  };
  gemini: {
    configured: boolean;
    activeModel: string;
    singlePassOnly: boolean;
    cache: {
      entries: number;
      maxEntries: number;
      ttlMs: number;
      hits: number;
      savedCalls: number;
    };
    session: {
      totalRequests: number;
      liveGeminiCalls: number;
      coalescedHits: number;
      failedRequests: number;
      promptTokens: number;
      outputTokens: number;
      totalTokens: number;
      lastModelUsed: string;
      lastLatencyMs: number | null;
      lastRequestAtIso: string | null;
    };
    breakdown: {
      tasksRequests: number;
      targetsRequests: number;
      filesApiUploads: number;
      filesApiDeletes: number;
      savedTokensEstimated: number;
      avgLatencyMs: number | null;
      cacheHitRatePercent: number;
    };
    recentCalls: ServerAiRecentCall[];
  };
  supabase: {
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
    recentCalls: ServerSupabaseRecentCall[];
  };
}

async function callAdminUsageApi<T>(
  _authUser: AuthAccountSession | null,
  path: string,
  method: 'GET' | 'POST' = 'GET'
): Promise<T> {
  const res = await fetch(resolveApiUrl(path), {
    method,
    headers: getSessionAuthHeaders(method === 'POST'),
    credentials: 'include',
  });

  return parseApiJsonResponse<T>(res, `Máy chủ trả về lỗi HTTP ${res.status}.`);
}

export async function fetchServerApiUsage(
  authUser: AuthAccountSession | null
): Promise<ServerApiUsageReport> {
  return callAdminUsageApi<ServerApiUsageReport>(authUser, '/api/admin/api-usage', 'GET');
}

export async function clearServerAiCacheApi(authUser: AuthAccountSession | null): Promise<{
  ok: boolean;
  clearedEntries: number;
  snapshot: ServerApiUsageReport;
}> {
  return callAdminUsageApi(authUser, '/api/admin/api-usage/clear-cache', 'POST');
}

export async function resetServerApiUsageApi(authUser: AuthAccountSession | null): Promise<{
  ok: boolean;
  snapshot: ServerApiUsageReport;
}> {
  return callAdminUsageApi(authUser, '/api/admin/api-usage/reset', 'POST');
}

