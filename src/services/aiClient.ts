import type {
  AiDocumentExtractionResponse,
  AiStatusSnapshot,
} from '../utils/aiTaskParser';
import {
  normalizeAiModelPreference,
  type AiModelPreference,
} from '../utils/aiModelPolicy';
import { BROWSER_LOCAL_STORAGE_KEYS } from '../constants/storageKeys';

export type AiDiagnosticCode =
  | 'ok'
  | 'missing_key'
  | 'invalid_key'
  | 'permission_denied'
  | 'model_not_found'
  | 'quota_exceeded'
  | 'service_unavailable'
  | 'network_error'
  | 'invalid_argument'
  | 'payload_too_large'
  | 'invalid_response'
  | 'unknown_error';

export interface AiDiagnosticResult {
  ok: boolean;
  checkedAtIso: string;
  runtime: string;
  keyConfigured: boolean;
  model: string;
  modelSource: 'override' | 'env' | 'default';
  latencyMs: number | null;
  statusCode: number;
  code: AiDiagnosticCode;
  message: string;
  responsePreview?: string;
}

export interface AiAutoConfigureResult {
  ok: boolean;
  configured: boolean;
  mode: 'auto_free';
  activeModel: string;
  fallbackModel: string | null;
  freeModels: string[];
  attemptedModels: string[];
  latencyMs: number | null;
  checkedAtIso: string;
  statusCode: number;
  code: AiDiagnosticCode;
  message: string;
  statusSnapshot?: AiStatusSnapshot;
}

export interface UploadedClientFilePayload {
  name: string;
  mimeType: string;
  base64Data: string;
}

export interface ExtractTasksClientPayload {
  files?: UploadedClientFilePayload[];
  file?: UploadedClientFilePayload;
  text: string;
  includeTargets?: boolean;
  extractionMode?: string;
  referenceDateIso?: string;
  unitNames?: string[];
  sources?: string[];
  fields?: string[];
  leaders?: string[];
  focalAgencies?: string[];
  preferredModel?: AiModelPreference;
}

export interface ExtractTargetsClientPayload {
  files?: UploadedClientFilePayload[];
  text?: string;
  defaultPeriodType?: 'auto' | 'term' | 'annual' | 'adhoc';
  defaultPeriodLabel?: string;
  existingTargetHints?: Array<{
    name: string;
    category: string;
    periodType: string;
    periodLabel: string;
    leadUnit: string;
  }>;
  referenceDateIso?: string;
  unitNames?: string[];
  preferredModel?: AiModelPreference;
}

export function getSavedAiModelPreference(): AiModelPreference {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 'auto';
    return normalizeAiModelPreference(
      window.localStorage.getItem(BROWSER_LOCAL_STORAGE_KEYS.aiModelPreference)
    );
  } catch {
    return 'auto';
  }
}

const AI_MODEL_PREF_EVENT = 'nv-ai-model-preference-changed';
const AI_STATUS_SYNC_EVENT = 'nv-ai-status-snapshot-updated';

export function saveAiModelPreference(preference: AiModelPreference): AiModelPreference {
  const normalized = normalizeAiModelPreference(preference);
  cachedStatus = null;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(BROWSER_LOCAL_STORAGE_KEYS.aiModelPreference, normalized);
    }
  } catch {
    // Ignore storage quota errors
  }
  try {
    if (
      typeof window !== 'undefined' &&
      typeof CustomEvent !== 'undefined' &&
      typeof window.dispatchEvent === 'function'
    ) {
      window.dispatchEvent(
        new CustomEvent<AiModelPreference>(AI_MODEL_PREF_EVENT, { detail: normalized })
      );
    }
  } catch {
    // Ignore dispatch errors in restricted environments
  }
  return normalized;
}

export function subscribeAiModelPreference(
  listener: (preference: AiModelPreference) => void
): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {};
  }
  const onCustom = (evt: Event) => {
    const custom = evt as CustomEvent<AiModelPreference>;
    listener(normalizeAiModelPreference(custom.detail));
  };
  const onStorage = (evt: StorageEvent) => {
    if (evt.key === BROWSER_LOCAL_STORAGE_KEYS.aiModelPreference) {
      listener(normalizeAiModelPreference(evt.newValue));
    }
  };
  window.addEventListener(AI_MODEL_PREF_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(AI_MODEL_PREF_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
  };
}

export function subscribeAiStatusSnapshot(
  listener: (snapshot: AiStatusSnapshot) => void
): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {};
  }
  const onSync = (evt: Event) => {
    const custom = evt as CustomEvent<AiStatusSnapshot>;
    if (custom.detail) {
      listener(custom.detail);
    }
  };
  window.addEventListener(AI_STATUS_SYNC_EVENT, onSync);
  return () => {
    window.removeEventListener(AI_STATUS_SYNC_EVENT, onSync);
  };
}

const CLIENT_STATUS_TTL_MS = 10_000;
const STATUS_TIMEOUT_MS = 12_000;
const DIAGNOSE_TIMEOUT_MS = 25_000;
const EXTRACT_TIMEOUT_MS = 150_000;

let inFlightStatusPromise: Promise<AiStatusSnapshot> | null = null;
let inFlightStatusPref: AiModelPreference | null = null;
let cachedStatus: {
  value: AiStatusSnapshot;
  fetchedAtMs: number;
  modelPref: AiModelPreference;
} | null = null;

function readViteApiBaseUrl(): string {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> })
      ?.env;
    return typeof env?.VITE_API_BASE_URL === 'string' ? env.VITE_API_BASE_URL : '';
  } catch {
    return '';
  }
}

export function resolveApiUrl(path: string, envBaseUrl?: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const rawBase = (envBaseUrl !== undefined ? envBaseUrl : readViteApiBaseUrl()).trim();
  if (!rawBase) {
    return normalizedPath;
  }
  const cleanBase = rawBase.replace(/\/+$/, '');
  return `${cleanBase}${normalizedPath}`;
}

function isLikelyHtmlPayload(contentType: string, rawText: string): boolean {
  if (contentType.toLowerCase().includes('text/html')) {
    return true;
  }
  const trimmed = rawText.trimStart().toLowerCase();
  return (
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<head') ||
    trimmed.startsWith('<body')
  );
}

const HTML_FALLBACK_ERROR_MESSAGE =
  'Máy chủ lưu trữ hiện chưa định tuyến được API trung gian cho AI (nhận về trang HTML thay vì JSON). Khi triển khai ngoài Google AI Studio, vui lòng bật Functions (Vercel, Netlify hoặc Cloudflare Pages) hoặc cấu hình biến VITE_API_BASE_URL trỏ về máy chủ Backend.';

export async function parseApiJsonResponse<T>(
  res: Response,
  fallbackError: string
): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  const rawText = await res.text();

  if (isLikelyHtmlPayload(contentType, rawText)) {
    throw new Error(HTML_FALLBACK_ERROR_MESSAGE);
  }

  let parsed: unknown = null;
  if (rawText.trim()) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      if (!res.ok) {
        throw new Error(`${fallbackError} (HTTP ${res.status}).`);
      }
      throw new Error('Phản hồi từ máy chủ AI không đúng định dạng JSON hợp lệ.');
    }
  }

  if (!res.ok) {
    const serverErr =
      parsed &&
      typeof parsed === 'object' &&
      'error' in parsed &&
      typeof (parsed as { error?: unknown }).error === 'string'
        ? (parsed as { error: string }).error
        : parsed &&
            typeof parsed === 'object' &&
            'message' in parsed &&
            typeof (parsed as { message?: unknown }).message === 'string'
          ? (parsed as { message: string }).message
          : '';
    throw new Error(serverErr || `${fallbackError} (HTTP ${res.status}).`);
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Phản hồi từ máy chủ AI trống hoặc không hợp lệ.');
  }

  return parsed as T;
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(
        `Hết thời gian chờ phản hồi từ máy chủ AI (${Math.round(timeoutMs / 1000)} giây). Hãy thử chọn mô hình "Gemini Flash Lite", chia nhỏ tệp hoặc dùng ngay tab "Gemini Web (0 Key)".`
      );
    }
    throw new Error(
      'Không thể kết nối tới máy chủ API AI. Vui lòng kiểm tra đường truyền mạng, cấu hình CORS (ALLOWED_ORIGINS) hoặc địa chỉ Backend (VITE_API_BASE_URL).'
    );
  } finally {
    clearTimeout(timeoutId);
  }
}

export function updateCachedAiStatus(
  snapshot: AiStatusSnapshot | undefined,
  modelPref?: AiModelPreference
): void {
  if (!snapshot) return;
  cachedStatus = {
    value: snapshot,
    fetchedAtMs: Date.now(),
    modelPref: modelPref ?? getSavedAiModelPreference(),
  };
  try {
    if (
      typeof window !== 'undefined' &&
      typeof CustomEvent !== 'undefined' &&
      typeof window.dispatchEvent === 'function'
    ) {
      window.dispatchEvent(
        new CustomEvent<AiStatusSnapshot>(AI_STATUS_SYNC_EVENT, { detail: snapshot })
      );
    }
  } catch {
    // Ignore dispatch errors
  }
}

export function clearCachedAiStatus(): void {
  cachedStatus = null;
}

import { getSessionAuthHeaders, getInMemoryAuthToken } from './authTokenStore';

export async function fetchAiStatus(
  force = false,
  preferredModel?: AiModelPreference
): Promise<AiStatusSnapshot> {
  const resolvedPref = normalizeAiModelPreference(
    preferredModel ?? getSavedAiModelPreference()
  );
  const now = Date.now();
  if (
    !force &&
    cachedStatus &&
    cachedStatus.modelPref === resolvedPref &&
    now - cachedStatus.fetchedAtMs < CLIENT_STATUS_TTL_MS
  ) {
    return cachedStatus.value;
  }
  if (inFlightStatusPromise && inFlightStatusPref === resolvedPref) {
    return inFlightStatusPromise;
  }

  const statusPath = `/api/ai/status?model=${encodeURIComponent(resolvedPref)}`;
  const promise = (async () => {
    const res = await fetchWithTimeout(
      resolveApiUrl(statusPath),
      {
        method: 'GET',
        headers: getSessionAuthHeaders(false),
        credentials: 'include',
      },
      STATUS_TIMEOUT_MS
    );
    const data = await parseApiJsonResponse<AiStatusSnapshot>(
      res,
      'Không thể kiểm tra trạng thái kết nối Gemini trên máy chủ.'
    );
    updateCachedAiStatus(data, resolvedPref);
    return data;
  })();

  inFlightStatusPref = resolvedPref;
  inFlightStatusPromise = promise;

  try {
    return await promise;
  } finally {
    if (inFlightStatusPromise === promise) {
      inFlightStatusPromise = null;
      inFlightStatusPref = null;
    }
  }
}

export async function diagnoseAiConnection(
  accessToken?: string | null | { getIdToken?: () => Promise<string> } | object,
  preferredModel?: AiModelPreference
): Promise<AiDiagnosticResult> {
  const token =
    typeof accessToken === 'string'
      ? accessToken
      : accessToken &&
          'getIdToken' in accessToken &&
          typeof accessToken.getIdToken === 'function'
        ? await accessToken.getIdToken()
        : getInMemoryAuthToken() ?? '';
  const modelPref = normalizeAiModelPreference(
    preferredModel ?? getSavedAiModelPreference()
  );
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetchWithTimeout(
    resolveApiUrl('/api/ai/diagnose'),
    {
      method: 'POST',
      headers,
      credentials: 'include',
      body: JSON.stringify({ preferredModel: modelPref }),
    },
    DIAGNOSE_TIMEOUT_MS
  );

  const contentType = res.headers.get('content-type') || '';
  const rawText = await res.text();

  if (isLikelyHtmlPayload(contentType, rawText)) {
    throw new Error(HTML_FALLBACK_ERROR_MESSAGE);
  }

  let parsed: unknown = null;
  try {
    parsed = rawText.trim() ? JSON.parse(rawText) : null;
  } catch {
    throw new Error(`Không thể đọc kết quả chẩn đoán AI (HTTP ${res.status}).`);
  }

  if (
    parsed &&
    typeof parsed === 'object' &&
    typeof (parsed as { ok?: unknown }).ok === 'boolean' &&
    typeof (parsed as { code?: unknown }).code === 'string' &&
    typeof (parsed as { message?: unknown }).message === 'string'
  ) {
    return parsed as AiDiagnosticResult;
  }

  if (!res.ok) {
    const errMsg =
      parsed &&
      typeof parsed === 'object' &&
      'error' in parsed &&
      typeof (parsed as { error?: unknown }).error === 'string'
        ? (parsed as { error: string }).error
        : `Không thể kiểm tra kết nối Gemini API (HTTP ${res.status}).`;
    throw new Error(errMsg);
  }

  throw new Error('Phản hồi kiểm tra kết nối AI không đúng cấu trúc.');
}

export async function autoConfigureFreeAi(): Promise<AiAutoConfigureResult> {
  const res = await fetchWithTimeout(
    resolveApiUrl('/api/ai/auto-configure'),
    {
      method: 'POST',
      headers: getSessionAuthHeaders(true),
      credentials: 'include',
      body: JSON.stringify({}),
    },
    DIAGNOSE_TIMEOUT_MS
  );

  const data = await parseApiJsonResponse<AiAutoConfigureResult>(
    res,
    'Không thể tự động cấu hình Gemini AI miễn phí lúc này.'
  );

  if (data.statusSnapshot) {
    updateCachedAiStatus(data.statusSnapshot);
  }
  if (data.ok) {
    saveAiModelPreference('auto');
  }
  return data;
}

export async function extractTasksWithAi(
  payload: ExtractTasksClientPayload
): Promise<AiDocumentExtractionResponse> {
  const bodyPayload: ExtractTasksClientPayload = {
    ...payload,
    preferredModel: payload.preferredModel ?? getSavedAiModelPreference(),
  };
  const res = await fetchWithTimeout(
    resolveApiUrl('/api/ai/extract-tasks'),
    {
      method: 'POST',
      headers: getSessionAuthHeaders(true),
      credentials: 'include',
      body: JSON.stringify(bodyPayload),
    },
    EXTRACT_TIMEOUT_MS
  );

  const data = await parseApiJsonResponse<AiDocumentExtractionResponse>(
    res,
    'Không thể bóc tách nhiệm vụ từ văn bản. Vui lòng thử lại.'
  );
  if (data.statusSnapshot) {
    updateCachedAiStatus(data.statusSnapshot);
  }
  return data;
}

export async function extractTargetsWithAi(
  payload: ExtractTargetsClientPayload
): Promise<AiDocumentExtractionResponse> {
  const bodyPayload: ExtractTargetsClientPayload = {
    ...payload,
    preferredModel: payload.preferredModel ?? getSavedAiModelPreference(),
  };
  const res = await fetchWithTimeout(
    resolveApiUrl('/api/ai/extract-targets'),
    {
      method: 'POST',
      headers: getSessionAuthHeaders(true),
      credentials: 'include',
      body: JSON.stringify(bodyPayload),
    },
    EXTRACT_TIMEOUT_MS
  );

  const data = await parseApiJsonResponse<AiDocumentExtractionResponse>(
    res,
    'Không thể bóc tách chỉ tiêu từ tài liệu lúc này. Vui lòng thử lại.'
  );
  if (data.statusSnapshot) {
    updateCachedAiStatus(data.statusSnapshot);
  }
  return data;
}

export async function extractCompletionWithAi(
  payload: ExtractTasksClientPayload
): Promise<AiDocumentExtractionResponse> {
  const bodyPayload: ExtractTasksClientPayload = {
    ...payload,
    extractionMode: 'completion',
    preferredModel: payload.preferredModel ?? getSavedAiModelPreference(),
  };
  const res = await fetchWithTimeout(
    resolveApiUrl('/api/ai/extract-completion'),
    {
      method: 'POST',
      headers: getSessionAuthHeaders(true),
      credentials: 'include',
      body: JSON.stringify(bodyPayload),
    },
    EXTRACT_TIMEOUT_MS
  );

  const data = await parseApiJsonResponse<AiDocumentExtractionResponse>(
    res,
    'Không thể phân tích văn bản hoàn thành từ AI. Vui lòng thử lại.'
  );
  if (data.statusSnapshot) {
    updateCachedAiStatus(data.statusSnapshot);
  }
  return data;
}

