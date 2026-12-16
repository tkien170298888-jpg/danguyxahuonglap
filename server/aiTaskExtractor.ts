import { createHash } from 'node:crypto';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';

import {
  ALLOWED_FREE_GEMINI_MODELS,
  compactPromptText,
  FREE_GEMINI_DEFAULT_MODEL,
  getFreeFallbackModel,
  resolveAssignedGeminiModel,
  type AiModelAssignmentSource,
} from '../src/utils/aiModelPolicy.ts';
import { parseAiExtractionJsonText } from '../src/utils/aiJsonParser.ts';

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB per file
export const MAX_TOTAL_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB combined multi-file request
export const MAX_INLINE_MEDIA_TOTAL_BYTES = 14 * 1024 * 1024; // 14 MB raw binary (~18.7 MB base64, safely under Gemini 20 MB inline limit)
export const MAX_MULTI_FILES = 8;
export const MAX_RAW_TEXT_CHARS = 120_000;
export const GEMINI_MODEL_NAME = FREE_GEMINI_DEFAULT_MODEL;
export const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
export const MAX_CACHE_ENTRIES = 80;

const VALID_MODEL_NAME_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{2,79}$/;

export function resolveGeminiApiKey(
  overrideApiKey?: string,
  env: Record<string, string | undefined> = process.env
): string {
  const raw =
    overrideApiKey !== undefined
      ? overrideApiKey
      : env.GEMINI_API_KEY || env.GOOGLE_API_KEY || '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'MY_GEMINI_API_KEY' || trimmed.startsWith('MY_')) {
    return '';
  }
  return trimmed;
}

export function resolveGeminiModelInfo(
  overrideModel?: string,
  env: Record<string, string | undefined> = process.env
): { model: string; source: 'override' | 'env' | 'default' } {
  const rawOverride = (overrideModel ?? '').trim();
  if (
    rawOverride &&
    rawOverride.toLowerCase() !== 'auto' &&
    VALID_MODEL_NAME_REGEX.test(rawOverride)
  ) {
    return { model: rawOverride, source: 'override' };
  }
  const rawEnv = (env.GEMINI_MODEL ?? '').trim();
  if (rawEnv && VALID_MODEL_NAME_REGEX.test(rawEnv)) {
    return { model: rawEnv, source: 'env' };
  }
  return { model: GEMINI_MODEL_NAME, source: 'default' };
}

export function resolveGeminiModelName(
  overrideModel?: string,
  env: Record<string, string | undefined> = process.env
): string {
  return resolveGeminiModelInfo(overrideModel, env).model;
}

export function supportsThinkingLevel(modelName: string): boolean {
  const clean = modelName.trim().toLowerCase();
  if (!clean || clean.includes('flash-lite')) return false;
  return /^gemini-[34]/i.test(clean);
}

const DOCX_MIME =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const XLS_MIME = 'application/vnd.ms-excel';
const CSV_MIME = 'text/csv';

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  DOCX_MIME,
  XLSX_MIME,
  XLS_MIME,
  CSV_MIME,
  'text/plain',
  'text/markdown',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const VALID_TARGET_CATEGORIES = new Set([
  'kt_xh',
  'nq_57',
  'ket_nap',
  'dau_tu_cong',
]);

const VALID_TARGET_PERIOD_TYPES = new Set(['term', 'annual', 'adhoc']);

export interface UploadedDocPayload {
  name: string;
  mimeType: string;
  base64Data: string;
}

export interface PreparedUploadedFile {
  fileBuffer: Buffer;
  fileMimeType: string;
  fileName: string;
  base64Clean: string;
}

export type TargetPeriodTypeValue = 'term' | 'annual' | 'adhoc';
export type AiExtractionMode = 'full' | 'targets_only' | 'completion';

export interface CompletionExtractionResult {
  resultSummary: string;
  progress: number;
  status: 'completed' | 'in_progress' | 'paused';
  completedDate: string;
}

export interface ExistingTargetHint {
  name: string;
  category: string;
  periodType: string;
  periodLabel: string;
  leadUnit: string;
}

export interface ExtractTasksRequestBody {
  file?: UploadedDocPayload;
  files?: UploadedDocPayload[];
  text?: string;
  includeTargets?: boolean;
  extractionMode?: AiExtractionMode;
  defaultPeriodType?: 'auto' | TargetPeriodTypeValue;
  defaultPeriodLabel?: string;
  existingTargetHints?: ExistingTargetHint[];
  referenceDateIso?: string;
  unitNames?: string[];
  sources?: string[];
  fields?: string[];
  leaders?: string[];
  focalAgencies?: string[];
  preferredModel?: string;
}

export interface RawAiExtractedTask {
  title: string;
  leadUnit: string;
  coordinatingUnits: string;
  focalAgency: string;
  primaryLeader: string;
  field: string;
  deadline: string;
  weight: number;
  resultSummary: string;
}

export interface RawAiExtractedTarget {
  category: 'kt_xh' | 'nq_57' | 'ket_nap' | 'dau_tu_cong';
  periodType: TargetPeriodTypeValue;
  periodLabel: string;
  sourceDocument: string;
  name: string;
  unit: string;
  planValue: string;
  actualValue: string;
  planNumeric: number;
  actualNumeric: number;
  leadUnit: string;
  note: string;
}

export interface AiUsageStats {
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
  cachedContentTokens: number;
}

export interface AiExtractionMeta {
  modelUsed: string;
  cacheHit: boolean;
  latencyMs: number;
  requestFingerprint: string;
  usage: AiUsageStats;
  assignmentSource?: AiModelAssignmentSource;
  assignmentReason?: string;
  fallbackFrom?: string;
}

export interface AiStatusSnapshot {
  configured: boolean;
  activeModel: string;
  assignmentSource?: AiModelAssignmentSource;
  assignmentReason?: string;
  authProvider?: string;
  freeModels?: string[];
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
}

export interface AiExtractionPayload {
  documentRef: string;
  documentSummary: string;
  source: string;
  tasks: RawAiExtractedTask[];
  targets: RawAiExtractedTarget[];
  completion?: CompletionExtractionResult;
}

export interface AiExtractionSuccessResponse extends AiExtractionPayload {
  meta: AiExtractionMeta;
  statusSnapshot: AiStatusSnapshot;
}

export type GeminiContentPart =
  | { text: string }
  | { inlineData: { data: string; mimeType: string } }
  | { fileData: { fileUri: string; mimeType: string } };

export interface GeminiGenerateInput {
  model: string;
  contents: Array<{ role: string; parts: GeminiContentPart[] }>;
  config: Record<string, unknown>;
}

export interface GeminiUploadedFileHandle {
  uri: string;
  name: string;
  mimeType: string;
}

export interface GeminiGenerateResult {
  text?: string;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
    cachedContentTokenCount?: number;
  };
}

export interface ExtractTasksDependencies {
  apiKey?: string;
  model?: string;
  preferredModel?: string;
  modelTimeoutMs?: number;
  authContext?: {
    authenticated?: boolean;
    providerId?: string;
    email?: string;
  };
  env?: Record<string, string | undefined>;
  now?: () => number;
  generateContent?: (input: GeminiGenerateInput) => Promise<GeminiGenerateResult>;
  uploadFile?: (file: {
    buffer: Buffer;
    mimeType: string;
    displayName: string;
  }) => Promise<GeminiUploadedFileHandle>;
  deleteFile?: (name: string) => Promise<void>;
}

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

export class AiExtractionHttpError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

interface CachedExtractionEntry {
  payload: AiExtractionPayload;
  originalUsage: AiUsageStats;
  modelUsed: string;
  createdAtMs: number;
  expiresAtMs: number;
}

const extractionCache = new Map<string, CachedExtractionEntry>();
const inFlightExtractions = new Map<
  string,
  Promise<{
    payload: AiExtractionPayload;
    usage: AiUsageStats;
    modelUsed: string;
  }>
>();

export interface AiRecentCallEntry {
  id: string;
  atIso: string;
  mode: AiExtractionMode;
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

export interface AiDetailedUsageReport extends AiStatusSnapshot {
  breakdown: {
    tasksRequests: number;
    targetsRequests: number;
    filesApiUploads: number;
    filesApiDeletes: number;
    savedTokensEstimated: number;
    avgLatencyMs: number | null;
    cacheHitRatePercent: number;
  };
  recentCalls: AiRecentCallEntry[];
}

const MAX_RECENT_AI_CALLS = 25;

const sessionStats = {
  totalRequests: 0,
  tasksRequests: 0,
  targetsRequests: 0,
  liveGeminiCalls: 0,
  cacheHits: 0,
  coalescedHits: 0,
  failedRequests: 0,
  filesApiUploads: 0,
  filesApiDeletes: 0,
  promptTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  savedTokensEstimated: 0,
  totalLatencyMs: 0,
  completedLatencyCount: 0,
  lastModelUsed: GEMINI_MODEL_NAME as string,
  lastLatencyMs: null as number | null,
  lastRequestAtIso: null as string | null,
  recentCalls: [] as AiRecentCallEntry[],
};

function recordAiRecentCall(entry: Omit<AiRecentCallEntry, 'id'>): void {
  const id = `ai_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  sessionStats.recentCalls.unshift({ id, ...entry });
  if (sessionStats.recentCalls.length > MAX_RECENT_AI_CALLS) {
    sessionStats.recentCalls.length = MAX_RECENT_AI_CALLS;
  }
}

export function clearAiExtractionCache(): { clearedEntries: number } {
  const clearedEntries = extractionCache.size;
  extractionCache.clear();
  return { clearedEntries };
}

export function resetAiUsageStats(): void {
  sessionStats.totalRequests = 0;
  sessionStats.tasksRequests = 0;
  sessionStats.targetsRequests = 0;
  sessionStats.liveGeminiCalls = 0;
  sessionStats.cacheHits = 0;
  sessionStats.coalescedHits = 0;
  sessionStats.failedRequests = 0;
  sessionStats.filesApiUploads = 0;
  sessionStats.filesApiDeletes = 0;
  sessionStats.promptTokens = 0;
  sessionStats.outputTokens = 0;
  sessionStats.totalTokens = 0;
  sessionStats.savedTokensEstimated = 0;
  sessionStats.totalLatencyMs = 0;
  sessionStats.completedLatencyCount = 0;
  sessionStats.lastModelUsed = GEMINI_MODEL_NAME;
  sessionStats.lastLatencyMs = null;
  sessionStats.lastRequestAtIso = null;
  sessionStats.recentCalls = [];
}

let verifiedFreeModel: string | null = null;
const unavailableFreeModels = new Set<string>();
const rateLimitedFreeModels = new Map<string, number>();
const RATE_LIMIT_COOLDOWN_MS = 5 * 60 * 1000;
const BUSY_COOLDOWN_MS = 2 * 60 * 1000;

function isFreeModelRateLimited(model: string, nowMs: number): boolean {
  const expiresAt = rateLimitedFreeModels.get(model);
  if (!expiresAt) return false;
  if (expiresAt <= nowMs) {
    rateLimitedFreeModels.delete(model);
    return false;
  }
  return true;
}

function markFreeModelCooldown(
  model: string,
  code: AiDiagnosticCode,
  nowMs: number
): void {
  const duration =
    code === 'quota_exceeded' ? RATE_LIMIT_COOLDOWN_MS : BUSY_COOLDOWN_MS;
  rateLimitedFreeModels.set(model, nowMs + duration);
}

export function resetAiExtractorRuntimeStateForTest(): void {
  extractionCache.clear();
  inFlightExtractions.clear();
  verifiedFreeModel = null;
  unavailableFreeModels.clear();
  rateLimitedFreeModels.clear();
  resetAiUsageStats();
}

function pruneExpiredCacheEntries(nowMs: number): void {
  for (const [key, entry] of extractionCache.entries()) {
    if (entry.expiresAtMs <= nowMs) {
      extractionCache.delete(key);
    }
  }
}

export function isGeminiConfigured(
  overrideApiKey?: string,
  env: Record<string, string | undefined> = process.env
): boolean {
  return Boolean(resolveGeminiApiKey(overrideApiKey, env));
}

export function getAiStatusSnapshot(
  overrideApiKey?: string,
  nowMs = Date.now(),
  env: Record<string, string | undefined> = process.env,
  options?: {
    preferredModel?: string;
    authProvider?: string;
    authEmail?: string;
  }
): AiStatusSnapshot {
  pruneExpiredCacheEntries(nowMs);
  const assignment = resolveAssignedGeminiModel({
    preferredModel: options?.preferredModel,
    authProvider: options?.authProvider,
    authEmail: options?.authEmail,
    env,
  });
  const hasExplicitPref =
    Boolean(options?.preferredModel && options.preferredModel !== 'auto') ||
    Boolean((env.GEMINI_MODEL ?? '').trim());
  const effectiveActiveModel =
    !hasExplicitPref && verifiedFreeModel ? verifiedFreeModel : assignment.model;
  return {
    configured: isGeminiConfigured(overrideApiKey, env),
    activeModel: effectiveActiveModel,
    assignmentSource: assignment.assignmentSource,
    assignmentReason:
      !hasExplicitPref && verifiedFreeModel
        ? `Đã tự động tối ưu mô hình miễn phí (${verifiedFreeModel})`
        : assignment.assignmentReason,
    authProvider: options?.authProvider || 'anonymous',
    freeModels: [...ALLOWED_FREE_GEMINI_MODELS],
    singlePassOnly: true,
    cache: {
      entries: extractionCache.size,
      maxEntries: MAX_CACHE_ENTRIES,
      ttlMs: CACHE_TTL_MS,
      hits: sessionStats.cacheHits,
      savedCalls: sessionStats.cacheHits + sessionStats.coalescedHits,
    },
    session: {
      totalRequests: sessionStats.totalRequests,
      liveGeminiCalls: sessionStats.liveGeminiCalls,
      coalescedHits: sessionStats.coalescedHits,
      failedRequests: sessionStats.failedRequests,
      promptTokens: sessionStats.promptTokens,
      outputTokens: sessionStats.outputTokens,
      totalTokens: sessionStats.totalTokens,
      lastModelUsed: sessionStats.lastModelUsed,
      lastLatencyMs: sessionStats.lastLatencyMs,
      lastRequestAtIso: sessionStats.lastRequestAtIso,
    },
  };
}

export function getDetailedAiUsageReport(
  overrideApiKey?: string,
  nowMs = Date.now()
): AiDetailedUsageReport {
  const base = getAiStatusSnapshot(overrideApiKey, nowMs);
  const savedCalls = sessionStats.cacheHits + sessionStats.coalescedHits;
  const cacheHitRatePercent =
    sessionStats.totalRequests > 0
      ? Math.round((savedCalls / sessionStats.totalRequests) * 1000) / 10
      : 0;
  const avgLatencyMs =
    sessionStats.completedLatencyCount > 0
      ? Math.round(sessionStats.totalLatencyMs / sessionStats.completedLatencyCount)
      : null;

  return {
    ...base,
    breakdown: {
      tasksRequests: sessionStats.tasksRequests,
      targetsRequests: sessionStats.targetsRequests,
      filesApiUploads: sessionStats.filesApiUploads,
      filesApiDeletes: sessionStats.filesApiDeletes,
      savedTokensEstimated: sessionStats.savedTokensEstimated,
      avgLatencyMs,
      cacheHitRatePercent,
    },
    recentCalls: [...sessionStats.recentCalls],
  };
}

export function inferAllowedMimeType(
  rawMimeType: string,
  fileName: string
): string | null {
  const mime = (rawMimeType || '').split(';')[0].trim().toLowerCase();
  const ext = (fileName || '').trim().toLowerCase().split('.').pop() || '';

  if (ext === 'doc' || mime === 'application/msword') {
    throw new AiExtractionHttpError(
      400,
      'Định dạng .doc cũ chưa được hỗ trợ trực tiếp. Vui lòng lưu văn bản sang .docx hoặc .pdf rồi tải lên.'
    );
  }

  if (mime === 'image/jpg') return 'image/jpeg';
  if (mime === 'application/csv' || mime === 'text/comma-separated-values') {
    return CSV_MIME;
  }
  if (ext === 'csv' && (mime === XLS_MIME || mime === 'text/plain' || !mime)) {
    return CSV_MIME;
  }
  if (ALLOWED_MIME_TYPES.has(mime)) return mime;

  switch (ext) {
    case 'pdf':
      return 'application/pdf';
    case 'docx':
      return DOCX_MIME;
    case 'xlsx':
      return XLSX_MIME;
    case 'xls':
      return XLS_MIME;
    case 'csv':
      return CSV_MIME;
    case 'txt':
      return 'text/plain';
    case 'md':
      return 'text/markdown';
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    default:
      return null;
  }
}

function isSpreadsheetMimeType(mimeType: string): boolean {
  return mimeType === XLSX_MIME || mimeType === XLS_MIME || mimeType === CSV_MIME;
}

export function parseSpreadsheetToStructuredText(
  buffer: Buffer,
  fileName: string,
  mimeType: string
): string {
  const isCsv =
    mimeType === CSV_MIME ||
    fileName === CSV_MIME ||
    fileName.trim().toLowerCase().endsWith('.csv');
  const workbook = isCsv
    ? XLSX.read(buffer.toString('utf8').replace(/^\uFEFF/, ''), {
        type: 'string',
        raw: false,
      })
    : XLSX.read(buffer, {
        type: 'buffer',
        cellDates: true,
        raw: false,
      });

  const sheetNames = Array.isArray(workbook.SheetNames)
    ? workbook.SheetNames.slice(0, 12)
    : [];
  if (sheetNames.length === 0) return '';

  const sections: string[] = [];
  let totalChars = 0;
  const maxWorkbookChars = 60_000;

  for (const sheetName of sheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      blankrows: false,
      raw: false,
    });
    const formattedLines: string[] = [];
    for (let r = 0; r < rows.length && formattedLines.length < 400; r++) {
      const row = rows[r];
      if (!Array.isArray(row)) continue;
      const cells = row.map((cell) => {
        if (cell === null || cell === undefined) return '';
        if (cell instanceof Date) {
          return Number.isNaN(cell.getTime()) ? '' : cell.toISOString().slice(0, 10);
        }
        return String(cell).replace(/\s+/g, ' ').trim();
      });
      while (cells.length > 0 && cells[cells.length - 1] === '') {
        cells.pop();
      }
      if (cells.length === 0 || cells.every((c) => c === '')) continue;
      formattedLines.push(cells.join(' | '));
    }

    if (formattedLines.length === 0) continue;
    const block = `[Sheet: ${sheetName} (${fileName})]\n${formattedLines.join('\n')}`;
    if (totalChars + block.length > maxWorkbookChars) {
      const remaining = Math.max(0, maxWorkbookChars - totalChars);
      if (remaining > 200) {
        sections.push(block.slice(0, remaining));
      }
      break;
    }
    sections.push(block);
    totalChars += block.length;
  }

  return sections.join('\n\n').trim();
}

function cleanBase64Input(raw: string): string {
  const trimmed = raw.trim();
  const commaIdx = trimmed.indexOf(',');
  if (trimmed.startsWith('data:') && commaIdx !== -1) {
    return trimmed.slice(commaIdx + 1).replace(/\s+/g, '');
  }
  return trimmed.replace(/\s+/g, '');
}

function sanitizeCatalogList(list: unknown, maxItems = 60): string[] {
  if (!Array.isArray(list)) return [];
  const cleaned: string[] = [];
  for (const item of list) {
    if (typeof item === 'string') {
      const s = item.trim().slice(0, 180);
      if (s && !cleaned.includes(s)) cleaned.push(s);
    }
    if (cleaned.length >= maxItems) break;
  }
  return cleaned;
}

function prepareSingleFile(
  rawFile: UploadedDocPayload,
  indexLabel?: number
): PreparedUploadedFile {
  const fileName =
    typeof rawFile.name === 'string'
      ? rawFile.name.trim().slice(0, 200)
      : indexLabel !== undefined
        ? `trang-${indexLabel + 1}`
        : 'van-ban';
  const rawMime = typeof rawFile.mimeType === 'string' ? rawFile.mimeType : '';
  const rawBase64 =
    typeof rawFile.base64Data === 'string' ? rawFile.base64Data : '';

  const resolvedMime = inferAllowedMimeType(rawMime, fileName);
  if (!resolvedMime) {
    throw new AiExtractionHttpError(
      400,
      `Định dạng tệp "${fileName}" chưa được hỗ trợ. Hệ thống chấp nhận Excel (.xlsx, .xls, .csv), Word (.docx), PDF, văn bản (.txt, .md) hoặc ảnh chụp (.png, .jpg, .webp).`
    );
  }

  const cleanedB64 = cleanBase64Input(rawBase64);
  if (!cleanedB64 || !/^[A-Za-z0-9+/=]+$/.test(cleanedB64)) {
    throw new AiExtractionHttpError(
      400,
      `Dữ liệu tệp "${fileName}" không hợp lệ.`
    );
  }

  const decoded = Buffer.from(cleanedB64, 'base64');
  if (decoded.byteLength === 0) {
    throw new AiExtractionHttpError(
      400,
      `Tệp "${fileName}" đang bị trống.`
    );
  }
  if (decoded.byteLength > MAX_UPLOAD_BYTES) {
    throw new AiExtractionHttpError(
      400,
      `Tệp "${fileName}" vượt quá giới hạn tối đa 25 MB.`
    );
  }

  return {
    fileBuffer: decoded,
    fileMimeType: resolvedMime,
    fileName,
    base64Clean: cleanedB64,
  };
}

function sanitizeExistingTargetHints(
  raw: unknown,
  maxItems = 40
): ExistingTargetHint[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: ExistingTargetHint[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 180) : '';
    if (!name) continue;
    cleaned.push({
      name,
      category:
        typeof obj.category === 'string' ? obj.category.trim().slice(0, 32) : 'kt_xh',
      periodType:
        typeof obj.periodType === 'string' ? obj.periodType.trim().slice(0, 16) : 'annual',
      periodLabel:
        typeof obj.periodLabel === 'string' ? obj.periodLabel.trim().slice(0, 60) : '',
      leadUnit:
        typeof obj.leadUnit === 'string' ? obj.leadUnit.trim().slice(0, 120) : '',
    });
    if (cleaned.length >= maxItems) break;
  }
  return cleaned;
}

export function validateAndPrepareRequest(body: unknown): {
  files: PreparedUploadedFile[];
  fileBuffer: Buffer | null;
  fileMimeType: string | null;
  fileName: string;
  base64Clean: string | null;
  rawText: string;
  includeTargets: boolean;
  extractionMode: AiExtractionMode;
  defaultPeriodType: 'auto' | TargetPeriodTypeValue;
  defaultPeriodLabel: string;
  existingTargetHints: ExistingTargetHint[];
  referenceDateIso: string;
  unitNames: string[];
  sources: string[];
  fields: string[];
  leaders: string[];
  focalAgencies: string[];
  preferredModel: string;
} {
  if (!body || typeof body !== 'object') {
    throw new AiExtractionHttpError(400, 'Dữ liệu gửi lên không hợp lệ.');
  }

  const input = body as ExtractTasksRequestBody;
  const rawText = compactPromptText(typeof input.text === 'string' ? input.text : '');
  const preferredModel =
    typeof input.preferredModel === 'string' ? input.preferredModel.trim().slice(0, 80) : '';
  const extractionMode: AiExtractionMode =
    input.extractionMode === 'targets_only'
      ? 'targets_only'
      : input.extractionMode === 'completion'
      ? 'completion'
      : 'full';
  const includeTargets =
    extractionMode === 'targets_only' ? true : input.includeTargets !== false;
  const defaultPeriodType: 'auto' | TargetPeriodTypeValue =
    input.defaultPeriodType === 'term' ||
    input.defaultPeriodType === 'annual' ||
    input.defaultPeriodType === 'adhoc'
      ? input.defaultPeriodType
      : 'auto';
  const defaultPeriodLabel =
    typeof input.defaultPeriodLabel === 'string'
      ? input.defaultPeriodLabel.trim().slice(0, 80)
      : '';
  const existingTargetHints = sanitizeExistingTargetHints(input.existingTargetHints, 40);

  if (rawText.length > MAX_RAW_TEXT_CHARS) {
    throw new AiExtractionHttpError(
      400,
      `Nội dung văn bản dán vào vượt quá giới hạn ${MAX_RAW_TEXT_CHARS.toLocaleString('vi-VN')} ký tự.`
    );
  }

  const rawFilesList: UploadedDocPayload[] = [];
  if (Array.isArray(input.files) && input.files.length > 0) {
    if (input.files.length > MAX_MULTI_FILES) {
      throw new AiExtractionHttpError(
        400,
        `Mỗi lượt phân tích gộp hỗ trợ tối đa ${MAX_MULTI_FILES} trang/tệp.`
      );
    }
    for (const item of input.files) {
      if (item && typeof item === 'object') {
        rawFilesList.push(item);
      }
    }
  } else if (input.file && typeof input.file === 'object') {
    rawFilesList.push(input.file);
  }

  const files: PreparedUploadedFile[] = [];
  let totalBytes = 0;
  for (let idx = 0; idx < rawFilesList.length; idx++) {
    const preparedFile = prepareSingleFile(
      rawFilesList[idx],
      rawFilesList.length > 1 ? idx : undefined
    );
    totalBytes += preparedFile.fileBuffer.byteLength;
    if (totalBytes > MAX_TOTAL_UPLOAD_BYTES) {
      throw new AiExtractionHttpError(
        400,
        'Tổng dung lượng các tệp/ảnh gộp cùng lúc vượt quá giới hạn tối đa 50 MB.'
      );
    }
    files.push(preparedFile);
  }

  if (files.length === 0 && !rawText) {
    throw new AiExtractionHttpError(
      400,
      'Vui lòng tải lên tệp văn bản hoặc dán nội dung để AI phân tích.'
    );
  }

  const refDateRaw =
    typeof input.referenceDateIso === 'string'
      ? input.referenceDateIso.trim()
      : '';
  const referenceDateIso = /^\d{4}-\d{2}-\d{2}$/.test(refDateRaw)
    ? refDateRaw
    : new Date().toISOString().slice(0, 10);

  const primaryFile = files[0] ?? null;

  return {
    files,
    fileBuffer: primaryFile?.fileBuffer ?? null,
    fileMimeType: primaryFile?.fileMimeType ?? null,
    fileName: primaryFile?.fileName ?? '',
    base64Clean: primaryFile?.base64Clean ?? null,
    rawText,
    includeTargets,
    extractionMode,
    defaultPeriodType,
    defaultPeriodLabel,
    existingTargetHints,
    referenceDateIso,
    unitNames: sanitizeCatalogList(input.unitNames, 80),
    sources: sanitizeCatalogList(input.sources, 30),
    fields: sanitizeCatalogList(input.fields, 40),
    leaders: sanitizeCatalogList(input.leaders, 20),
    focalAgencies: sanitizeCatalogList(input.focalAgencies, 30),
    preferredModel,
  };
}

export function computeExtractionFingerprint(
  prepared: ReturnType<typeof validateAndPrepareRequest>,
  modelName = resolveGeminiModelName()
): string {
  const hash = createHash('sha256');
  hash.update(modelName);
  hash.update('|mode:');
  hash.update(prepared.extractionMode);
  hash.update('|targets:');
  hash.update(prepared.includeTargets ? '1' : '0');
  hash.update('|period:');
  hash.update(`${prepared.defaultPeriodType}:${prepared.defaultPeriodLabel}`);
  hash.update('|hints:');
  hash.update(
    prepared.existingTargetHints
      .map((h) => `${h.category}|${h.periodType}|${h.periodLabel}|${h.name}`)
      .join(';')
  );
  hash.update('|refDate:');
  hash.update(prepared.referenceDateIso);
  hash.update('|units:');
  hash.update(prepared.unitNames.join(','));
  hash.update('|sources:');
  hash.update(prepared.sources.join(','));
  hash.update('|fields:');
  hash.update(prepared.fields.join(','));
  hash.update('|leaders:');
  hash.update(prepared.leaders.join(','));
  hash.update('|focal:');
  hash.update(prepared.focalAgencies.join(','));
  hash.update('|text:');
  hash.update(prepared.rawText);

  for (let i = 0; i < prepared.files.length; i++) {
    const f = prepared.files[i];
    const fileSha = createHash('sha256').update(f.fileBuffer).digest('hex');
    hash.update(`|file[${i}]:${f.fileMimeType}:${f.fileName}:${fileSha}`);
  }

  return hash.digest('hex');
}

function defaultLabelForPeriodType(periodType: TargetPeriodTypeValue): string {
  if (periodType === 'term') return 'Nhiệm kỳ 2025-2030';
  if (periodType === 'adhoc') return 'Đột xuất, phát sinh';
  return 'Năm 2026';
}

function sanitizeExtractedPayload(
  raw: unknown,
  options?: {
    extractionMode?: AiExtractionMode;
    defaultPeriodType?: 'auto' | TargetPeriodTypeValue;
    defaultPeriodLabel?: string;
  }
): AiExtractionPayload {
  if (!raw || typeof raw !== 'object') {
    throw new AiExtractionHttpError(
      502,
      'AI trả về dữ liệu không đúng cấu trúc mong đợi.'
    );
  }

  const extractionMode = options?.extractionMode ?? 'full';
  const fallbackPeriodType: TargetPeriodTypeValue =
    options?.defaultPeriodType && options.defaultPeriodType !== 'auto'
      ? options.defaultPeriodType
      : 'annual';
  const fallbackPeriodLabel = (options?.defaultPeriodLabel || '').trim().slice(0, 80);

  const obj = raw as Record<string, unknown>;
  const documentRef =
    typeof obj.documentRef === 'string'
      ? obj.documentRef.trim().slice(0, 200)
      : '';
  const documentSummary =
    typeof obj.documentSummary === 'string'
      ? obj.documentSummary.trim().slice(0, 1200)
      : '';
  const source =
    typeof obj.source === 'string' ? obj.source.trim().slice(0, 160) : '';

  const rawTasks = Array.isArray(obj.tasks) ? obj.tasks : [];
  const tasks: RawAiExtractedTask[] = [];

  for (const item of rawTasks) {
    if (!item || typeof item !== 'object') continue;
    const t = item as Record<string, unknown>;
    const title =
      typeof t.title === 'string' ? t.title.trim().slice(0, 1000) : '';
    if (title.length < 3) continue;

    const rawDeadline =
      typeof t.deadline === 'string' ? t.deadline.trim() : '';
    const deadline = /^\d{4}-\d{2}-\d{2}$/.test(rawDeadline) ? rawDeadline : '';

    const rawWeight = Number(t.weight);
    const weight =
      Number.isFinite(rawWeight) && rawWeight >= 1 && rawWeight <= 3
        ? Math.round(rawWeight)
        : 1;

    tasks.push({
      title,
      leadUnit:
        typeof t.leadUnit === 'string' ? t.leadUnit.trim().slice(0, 160) : '',
      coordinatingUnits:
        typeof t.coordinatingUnits === 'string'
          ? t.coordinatingUnits.trim().slice(0, 300)
          : '',
      focalAgency:
        typeof t.focalAgency === 'string'
          ? t.focalAgency.trim().slice(0, 160)
          : '',
      primaryLeader:
        typeof t.primaryLeader === 'string'
          ? t.primaryLeader.trim().slice(0, 160)
          : '',
      field: typeof t.field === 'string' ? t.field.trim().slice(0, 160) : '',
      deadline,
      weight,
      resultSummary:
        typeof t.resultSummary === 'string'
          ? t.resultSummary.trim().slice(0, 500)
          : '',
    });

    if (tasks.length >= 40) break;
  }

  const rawTargets = Array.isArray(obj.targets) ? obj.targets : [];
  const targets: RawAiExtractedTarget[] = [];
  const maxTargets = extractionMode === 'targets_only' ? 60 : 30;

  for (const item of rawTargets) {
    if (!item || typeof item !== 'object') continue;
    const tg = item as Record<string, unknown>;
    const name = typeof tg.name === 'string' ? tg.name.trim().slice(0, 300) : '';
    if (name.length < 2) continue;

    const rawCat = typeof tg.category === 'string' ? tg.category.trim() : 'kt_xh';
    const category = (
      VALID_TARGET_CATEGORIES.has(rawCat) ? rawCat : 'kt_xh'
    ) as RawAiExtractedTarget['category'];

    const rawPeriodType =
      typeof tg.periodType === 'string' ? tg.periodType.trim().toLowerCase() : '';
    const periodType = (
      VALID_TARGET_PERIOD_TYPES.has(rawPeriodType)
        ? rawPeriodType
        : fallbackPeriodType
    ) as TargetPeriodTypeValue;

    const rawPeriodLabel =
      typeof tg.periodLabel === 'string' ? tg.periodLabel.trim().slice(0, 80) : '';
    const periodLabel =
      rawPeriodLabel ||
      (periodType === fallbackPeriodType && fallbackPeriodLabel
        ? fallbackPeriodLabel
        : defaultLabelForPeriodType(periodType));

    const sourceDocument =
      (typeof tg.sourceDocument === 'string'
        ? tg.sourceDocument.trim().slice(0, 200)
        : '') || documentRef;

    const planNumeric = Math.max(0, Number(tg.planNumeric) || 0);
    const actualNumeric = Math.max(0, Number(tg.actualNumeric) || 0);

    targets.push({
      category,
      periodType,
      periodLabel,
      sourceDocument,
      name,
      unit: typeof tg.unit === 'string' ? tg.unit.trim().slice(0, 100) : '',
      planValue:
        typeof tg.planValue === 'string' ? tg.planValue.trim().slice(0, 200) : '',
      actualValue:
        typeof tg.actualValue === 'string'
          ? tg.actualValue.trim().slice(0, 200)
          : '',
      planNumeric,
      actualNumeric,
      leadUnit:
        typeof tg.leadUnit === 'string' ? tg.leadUnit.trim().slice(0, 160) : '',
      note: typeof tg.note === 'string' ? tg.note.trim().slice(0, 500) : '',
    });

    if (targets.length >= maxTargets) break;
  }

  let completion: CompletionExtractionResult | undefined;
  const rawComp = obj.completion && typeof obj.completion === 'object' ? (obj.completion as Record<string, unknown>) : null;
  if (extractionMode === 'completion' && rawComp) {
    const rawStatus = typeof rawComp.status === 'string' ? rawComp.status.trim().toLowerCase() : 'completed';
    const status = rawStatus === 'in_progress' ? 'in_progress' : rawStatus === 'paused' ? 'paused' : 'completed';
    const rawProgress = Number(rawComp.progress);
    const progress = Number.isFinite(rawProgress) && rawProgress >= 0 && rawProgress <= 100 ? Math.round(rawProgress) : (status === 'completed' ? 100 : 80);
    const rawDate = typeof rawComp.completedDate === 'string' ? rawComp.completedDate.trim() : '';
    const completedDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : '';
    const resultSummary = typeof rawComp.resultSummary === 'string' ? rawComp.resultSummary.trim().slice(0, 1500) : '';
    completion = { resultSummary, progress, status, completedDate };
  }

  return {
    documentRef,
    documentSummary,
    source,
    tasks: extractionMode === 'targets_only' || extractionMode === 'completion' ? [] : tasks,
    targets: extractionMode === 'completion' ? [] : targets,
    ...(completion ? { completion } : {}),
  };
}

export function extractUsageStats(
  usageMetadata: GeminiGenerateResult['usageMetadata']
): AiUsageStats {
  const promptTokens = Math.max(0, Math.round(Number(usageMetadata?.promptTokenCount) || 0));
  const outputTokens = Math.max(
    0,
    Math.round(Number(usageMetadata?.candidatesTokenCount) || 0)
  );
  const totalTokens = Math.max(
    promptTokens + outputTokens,
    Math.round(Number(usageMetadata?.totalTokenCount) || 0)
  );
  const cachedContentTokens = Math.max(
    0,
    Math.round(Number(usageMetadata?.cachedContentTokenCount) || 0)
  );
  return {
    promptTokens,
    outputTokens,
    totalTokens,
    cachedContentTokens,
  };
}

function storeInExtractionCache(
  fingerprint: string,
  entry: CachedExtractionEntry
): void {
  if (extractionCache.has(fingerprint)) {
    extractionCache.delete(fingerprint);
  }
  while (extractionCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = extractionCache.keys().next().value;
    if (!oldestKey) break;
    extractionCache.delete(oldestKey);
  }
  extractionCache.set(fingerprint, entry);
}

export async function extractTasksFromDocumentRequest(
  body: unknown,
  deps: ExtractTasksDependencies = {}
): Promise<AiExtractionSuccessResponse> {
  const nowFn = deps.now ?? (() => Date.now());
  const env = deps.env ?? process.env;
  const startedMs = nowFn();
  const prepared = validateAndPrepareRequest(body);

  const apiKey = resolveGeminiApiKey(deps.apiKey, env);
  if (!apiKey) {
    throw new AiExtractionHttpError(
      503,
      'Máy chủ chưa sẵn sàng khóa Gemini API. Bạn có thể chuyển sang tab "Dùng Gemini Web (Không cần Key)" ngay trong hộp thoại này để phân tích miễn phí, hoặc cấu hình GEMINI_API_KEY trong Settings > Secrets của máy chủ.'
    );
  }

  const binaryFiles: Array<{ index: number; file: PreparedUploadedFile }> = [];
  const extractedTexts: string[] = [];

  for (let i = 0; i < prepared.files.length; i++) {
    const f = prepared.files[i];
    if (f.fileMimeType === DOCX_MIME) {
      let docxText = '';
      try {
        const result = await mammoth.extractRawText({
          buffer: f.fileBuffer,
        });
        docxText = compactPromptText(result.value || '');
      } catch {
        sessionStats.failedRequests += 1;
        throw new AiExtractionHttpError(
          400,
          `Không thể đọc nội dung tệp Word "${f.fileName}". Vui lòng kiểm tra tệp có bị hỏng hoặc đặt mật khẩu không.`
        );
      }

      if (!docxText && prepared.files.length === 1 && !prepared.rawText) {
        sessionStats.failedRequests += 1;
        throw new AiExtractionHttpError(
          400,
          `Tệp Word "${f.fileName}" không có nội dung văn bản để bóc tách.`
        );
      }
      if (docxText) {
        extractedTexts.push(
          `--- NỘI DUNG TỆP ${i + 1} (${f.fileName}) ---\n${docxText}`
        );
      }
    } else if (isSpreadsheetMimeType(f.fileMimeType)) {
      let sheetText = '';
      try {
        sheetText = parseSpreadsheetToStructuredText(
          f.fileBuffer,
          f.fileName,
          f.fileMimeType
        );
      } catch {
        sessionStats.failedRequests += 1;
        throw new AiExtractionHttpError(
          400,
          `Không thể đọc bảng tính "${f.fileName}". Vui lòng kiểm tra tệp Excel/CSV có bị hỏng hoặc đặt mật khẩu không.`
        );
      }
      if (!sheetText && prepared.files.length === 1 && !prepared.rawText) {
        sessionStats.failedRequests += 1;
        throw new AiExtractionHttpError(
          400,
          `Bảng tính "${f.fileName}" không có dữ liệu bảng để bóc tách.`
        );
      }
      if (sheetText) {
        extractedTexts.push(
          `--- BẢNG TÍNH TỆP ${i + 1} (${f.fileName}) ---\n${sheetText}`
        );
      }
    } else if (
      f.fileMimeType === 'text/plain' ||
      f.fileMimeType === 'text/markdown'
    ) {
      const txt = compactPromptText(f.fileBuffer.toString('utf8'));
      if (!txt && prepared.files.length === 1 && !prepared.rawText) {
        sessionStats.failedRequests += 1;
        throw new AiExtractionHttpError(
          400,
          `Tệp "${f.fileName}" không có nội dung để phân tích.`
        );
      }
      if (txt) {
        extractedTexts.push(`--- NỘI DUNG TỆP ${i + 1} (${f.fileName}) ---\n${txt}`);
      }
    } else {
      binaryFiles.push({ index: i, file: f });
    }
  }

  const promptSections: string[] = [
    `Ngày tham chiếu hiện tại: ${prepared.referenceDateIso}.`,
  ];

  if (prepared.files.length === 1) {
    promptSections.push(`Tên tệp văn bản tải lên: ${prepared.files[0].fileName}`);
  } else if (prepared.files.length > 1) {
    promptSections.push(
      `Bộ tài liệu gồm ${prepared.files.length} tệp/trang tải lên theo đúng thứ tự: ${prepared.files
        .map((f, idx) => `Mục ${idx + 1}: ${f.fileName}`)
        .join(', ')}. Hãy đọc tổng hợp trong một lượt duy nhất, ghép nối mạch lạc nội dung xuyên suốt giữa các trang/sheet, tránh bỏ sót hoặc trùng lặp.`
    );
  }

  if (prepared.defaultPeriodType !== 'auto') {
    promptSections.push(
      `Kỳ chỉ tiêu gợi ý ưu tiên: periodType="${prepared.defaultPeriodType}"${prepared.defaultPeriodLabel ? `, periodLabel="${prepared.defaultPeriodLabel}"` : ''}. Áp dụng mốc này cho các chỉ tiêu không nêu mốc thời gian riêng biệt trong tài liệu.`
    );
  } else if (prepared.defaultPeriodLabel) {
    promptSections.push(
      `Mốc thời gian gợi ý mặc định nếu tài liệu không nêu rõ: "${prepared.defaultPeriodLabel}".`
    );
  }

  if (prepared.sources.length > 0 && prepared.extractionMode === 'full') {
    promptSections.push(
      `Danh sách Nguồn giao hợp lệ: ${prepared.sources.join(' | ')}`
    );
  }
  if (prepared.unitNames.length > 0) {
    promptSections.push(
      `Danh sách Đơn vị chủ trì / Chi bộ trực thuộc: ${prepared.unitNames.join(' | ')}`
    );
  }
  if (prepared.leaders.length > 0 && prepared.extractionMode === 'full') {
    promptSections.push(
      `Danh sách Thường trực phụ trách: ${prepared.leaders.join(' | ')}`
    );
  }
  if (prepared.fields.length > 0 && prepared.extractionMode === 'full') {
    promptSections.push(
      `Danh sách Lĩnh vực: ${prepared.fields.join(' | ')}`
    );
  }
  if (prepared.focalAgencies.length > 0 && prepared.extractionMode === 'full') {
    promptSections.push(
      `Danh sách Cơ quan đầu mối theo dõi: ${prepared.focalAgencies.join(' | ')}`
    );
  }
  if (prepared.existingTargetHints.length > 0) {
    promptSections.push(
      `Danh sách chỉ tiêu hiện đang theo dõi trong hệ thống (dùng để giữ thống nhất tên gọi khi tài liệu là báo cáo cập nhật kết quả thực hiện):\n${prepared.existingTargetHints
        .map(
          (h, idx) =>
            `${idx + 1}. [${h.category} | ${h.periodType} | ${h.periodLabel}] ${h.name}${h.leadUnit ? ` (${h.leadUnit})` : ''}`
        )
        .join('\n')}`
    );
  }

  if (extractedTexts.length > 0) {
    promptSections.push(
      extractedTexts.join('\n\n').slice(0, MAX_RAW_TEXT_CHARS)
    );
  }

  if (prepared.rawText) {
    promptSections.push(
      `--- GHI CHÚ / NỘI DUNG VĂN BẢN BỔ SUNG ---\n${prepared.rawText}`
    );
  }

  if (prepared.extractionMode === 'targets_only') {
    promptSections.push(
      'Hãy đọc kỹ toàn bộ Nghị quyết, báo cáo, bảng biểu Excel/Word/PDF trên trong một lượt duy nhất. Trích xuất ĐẦY ĐỦ tất cả chỉ tiêu phát triển và kết quả thực hiện tương ứng vào mảng `targets` (để trống mảng `tasks`: []). Xác định rõ từng chỉ tiêu thuộc nhóm nào (`kt_xh`, `nq_57`, `ket_nap`, `dau_tu_cong`), kỳ chỉ tiêu nào (`term` = nhiệm kỳ, `annual` = năm, `adhoc` = đột xuất/phát sinh), mốc thời gian cụ thể (`periodLabel`), số kế hoạch, kết quả thực hiện và đơn vị phụ trách.'
    );
  } else {
    promptSections.push(
      prepared.includeTargets
        ? 'Hãy phân tích toàn bộ tài liệu trên trong một lượt, trích xuất số ký hiệu văn bản, tóm tắt ngắn gọn, toàn bộ nhiệm vụ cụ thể giao cho các đơn vị VÀ danh sách chỉ tiêu phát triển định lượng (nếu có).'
        : 'Hãy phân tích toàn bộ tài liệu trên trong một lượt, trích xuất số ký hiệu văn bản, tóm tắt ngắn gọn và toàn bộ nhiệm vụ cụ thể giao cho các đơn vị (để trống mảng targets).'
    );
  }

  const promptText = promptSections.join('\n\n');
  const totalBinaryBytes = binaryFiles.reduce(
    (sum, item) => sum + item.file.fileBuffer.byteLength,
    0
  );
  const useFilesApi = totalBinaryBytes > MAX_INLINE_MEDIA_TOTAL_BYTES;

  const explicitPref = deps.preferredModel ?? prepared.preferredModel;
  const shouldOptimizeTextLength = Boolean(explicitPref) || Boolean(deps.authContext?.providerId);
  const assigned = resolveAssignedGeminiModel({
    preferredModel: explicitPref,
    overrideModel: deps.model,
    authProvider: deps.authContext?.providerId,
    authEmail: deps.authContext?.email,
    hasBinaryMedia: binaryFiles.length > 0,
    textLength: shouldOptimizeTextLength ? promptText.length : 0,
    env,
  });
  const isAutoPreferred =
    (!explicitPref || explicitPref === 'auto') &&
    !deps.model &&
    !(env.GEMINI_MODEL ?? '').trim();
  const shouldUseVerifiedFallback =
    isAutoPreferred &&
    Boolean(verifiedFreeModel) &&
    (unavailableFreeModels.has(assigned.model) ||
      isFreeModelRateLimited(assigned.model, startedMs) ||
      (assigned.assignmentSource !== 'free_lite_auto' &&
        verifiedFreeModel !== FREE_GEMINI_DEFAULT_MODEL));
  const activeModel = shouldUseVerifiedFallback
    ? (verifiedFreeModel as string)
    : assigned.model;

  sessionStats.totalRequests += 1;
  if (prepared.extractionMode === 'targets_only') {
    sessionStats.targetsRequests += 1;
  } else {
    sessionStats.tasksRequests += 1;
  }
  const requestTotalFileBytes = prepared.files.reduce(
    (sum, f) => sum + f.fileBuffer.byteLength,
    0
  );
  const fingerprint = computeExtractionFingerprint(prepared, activeModel);
  const shortFingerprint = fingerprint.slice(0, 12);

  const statusOpts = {
    preferredModel: explicitPref,
    authProvider: deps.authContext?.providerId,
    authEmail: deps.authContext?.email,
  };

  pruneExpiredCacheEntries(startedMs);
  const cached = extractionCache.get(fingerprint);
  if (cached && cached.expiresAtMs > startedMs) {
    // Refresh LRU position
    extractionCache.delete(fingerprint);
    extractionCache.set(fingerprint, cached);

    sessionStats.cacheHits += 1;
    sessionStats.savedTokensEstimated += cached.originalUsage.totalTokens;
    const latencyMs = Math.max(0, nowFn() - startedMs);
    const completedIso = new Date(nowFn()).toISOString();
    sessionStats.lastModelUsed = cached.modelUsed;
    sessionStats.lastLatencyMs = latencyMs;
    sessionStats.lastRequestAtIso = completedIso;
    recordAiRecentCall({
      atIso: completedIso,
      mode: prepared.extractionMode,
      model: cached.modelUsed,
      fileCount: prepared.files.length,
      totalBytes: requestTotalFileBytes,
      usedFilesApi: false,
      cacheHit: true,
      status: 'ok',
      latencyMs,
      promptTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
    });

    return {
      ...cached.payload,
      meta: {
        modelUsed: cached.modelUsed,
        cacheHit: true,
        latencyMs,
        requestFingerprint: shortFingerprint,
        assignmentSource: assigned.assignmentSource,
        assignmentReason: assigned.assignmentReason,
        usage: {
          promptTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          cachedContentTokens: cached.originalUsage.totalTokens,
        },
      },
      statusSnapshot: getAiStatusSnapshot(apiKey, nowFn(), env, statusOpts),
    };
  }

  const existingInFlight = inFlightExtractions.get(fingerprint);
  if (existingInFlight) {
    sessionStats.coalescedHits += 1;
    const shared = await existingInFlight;
    sessionStats.savedTokensEstimated += shared.usage.totalTokens;
    const latencyMs = Math.max(0, nowFn() - startedMs);
    recordAiRecentCall({
      atIso: new Date(nowFn()).toISOString(),
      mode: prepared.extractionMode,
      model: shared.modelUsed,
      fileCount: prepared.files.length,
      totalBytes: requestTotalFileBytes,
      usedFilesApi: false,
      cacheHit: true,
      status: 'ok',
      latencyMs,
      promptTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
    });
    return {
      ...shared.payload,
      meta: {
        modelUsed: shared.modelUsed,
        cacheHit: true,
        latencyMs,
        requestFingerprint: shortFingerprint,
        assignmentSource: assigned.assignmentSource,
        assignmentReason: assigned.assignmentReason,
        usage: {
          promptTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          cachedContentTokens: shared.usage.totalTokens,
        },
      },
      statusSnapshot: getAiStatusSnapshot(apiKey, nowFn(), env, statusOpts),
    };
  }

  const systemInstruction =
    prepared.extractionMode === 'targets_only'
      ? [
          'Bạn là chuyên viên tổng hợp kinh tế - xã hội và xây dựng Đảng của Văn phòng Đảng ủy xã Hướng Lập, tỉnh Quảng Trị.',
          'Nhiệm vụ của bạn là đọc kỹ Nghị quyết Đại hội, Nghị quyết năm, Báo cáo tình hình thực hiện, bảng biểu Excel, Word, PDF hoặc ảnh chụp bảng chỉ tiêu để bóc tách chính xác danh mục chỉ tiêu phát triển và kết quả thực hiện.',
          'Quy tắc bắt buộc:',
          '1. Chỉ bóc tách các chỉ tiêu và số liệu thực sự xuất hiện trong tài liệu, tuyệt đối không bịa thêm số liệu.',
          '2. Trả về mảng `tasks` rỗng []. Tập trung trích xuất đầy đủ tối đa các chỉ tiêu định lượng và định tính quan trọng vào mảng `targets`.',
          '3. Phân loại `category`: "kt_xh" (Kinh tế - xã hội, thu ngân sách, giảm nghèo, văn hóa, y tế, giáo dục, nông nghiệp, môi trường), "nq_57" (Nghị quyết 57, chuyển đổi số, khoa học công nghệ, dịch vụ công trực tuyến, chữ ký số), "ket_nap" (phát triển đảng viên, kết nạp Đảng, xây dựng chi bộ), "dau_tu_cong" (giải ngân vốn đầu tư công, công trình/dự án hạ tầng).',
          '4. Phân loại `periodType`: "term" nếu là chỉ tiêu Nghị quyết Đại hội/cả nhiệm kỳ 5 năm (VD: Nhiệm kỳ 2025-2030); "annual" nếu là chỉ tiêu kế hoạch hằng năm (VD: Năm 2026, Năm 2027); "adhoc" nếu là chỉ tiêu giao bổ sung, đột xuất, phát sinh, đợt cao điểm theo quý/tháng.',
          '5. Ghi `periodLabel` ngắn gọn, chuẩn hóa: VD "Nhiệm kỳ 2025-2030", "Năm 2026", "Năm 2027", "Đợt cao điểm Q4/2026", "Bổ sung Q2/2026".',
          '6. Trích xuất cả chuỗi hiển thị (`planValue`, `actualValue`) và giá trị số thuần (`planNumeric`, `actualNumeric` >= 0; dùng dấu chấm thập phân, ví dụ 85.5 cho 85,5%). Nếu báo cáo chỉ nêu kết quả thực hiện mà không nhắc lại chỉ tiêu kế hoạch, để `planValue: ""` và `planNumeric: 0`.',
          '7. Nếu tài liệu là báo cáo cập nhật tiến độ của một chỉ tiêu đã có trong danh sách tham chiếu hệ thống, ưu tiên giữ tên gọi gần sát để dễ đối chiếu tự động.',
          '8. Khớp `leadUnit` vào danh sách Đơn vị / Chi bộ hệ thống nếu xác định được; ghi số ký hiệu văn bản vào `sourceDocument` (hoặc lấy theo `documentRef`).',
        ].join('\n')
      : prepared.extractionMode === 'completion'
      ? [
          'Bạn là chuyên viên tổng hợp và đôn đốc thực hiện nhiệm vụ của Văn phòng Đảng ủy xã Hướng Lập, tỉnh Quảng Trị.',
          'Nhiệm vụ của bạn là đọc kỹ tài liệu, báo cáo, biên bản hoặc văn bản hoàn thành do đơn vị chuyên môn gửi lên để phân tích và trích xuất thông tin kết quả hoàn thành nhiệm vụ.',
          'Trả về đối tượng JSON thuần túy có trường `completion` bao gồm: `resultSummary` (tóm tắt kết quả, số liệu đạt được, sản phẩm bàn giao), `progress` (số nguyên từ 0 đến 100, thường là 100 nếu hoàn thành), `status` ("completed" nếu hoàn thành, "in_progress" nếu đang thực hiện dở dang), `completedDate` (định dạng YYYY-MM-DD hoặc "").',
          'Đồng thời để mảng `tasks` và `targets` rỗng [].',
        ].join('\n')
      : [
          'Bạn là chuyên viên tổng hợp Văn phòng Đảng ủy xã Hướng Lập, tỉnh Quảng Trị.',
          'Nhiệm vụ của bạn là đọc kỹ văn bản hành chính/Đảng (Công văn, Nghị quyết, Kết luận, Kế hoạch, Thông báo, Chỉ thị hoặc bộ nhiều trang/tệp văn bản) và bóc tách chính xác từng đầu việc / nhiệm vụ giao thực hiện cũng như các chỉ tiêu phát triển định lượng nếu có.',
          'Quy tắc bắt buộc:',
          '1. Chỉ bóc tách các nhiệm vụ và chỉ tiêu thực sự có trong văn bản, không tự bịa thêm ngoài nội dung tài liệu.',
          '2. Khi nhận nhiều trang hoặc nhiều tệp trong một lượt, ghép nối liền mạch nội dung bị ngắt giữa cuối trang trước và đầu trang sau, tránh bỏ sót hoặc trùng lặp.',
          '3. Giữ văn phong hành chính tiếng Việt rõ ràng, súc tích; mỗi nhiệm vụ nêu rõ yêu cầu và kết quả cần đạt.',
          '4. Khớp `leadUnit`, `source`, `field`, `primaryLeader`, `focalAgency` vào đúng tên trong các danh mục hệ thống đã cung cấp nếu xác định được; nếu không nêu rõ trong văn bản thì chọn phương án phù hợp nhất hoặc để chuỗi rỗng.',
          '5. Định dạng `deadline` bắt buộc là YYYY-MM-DD; nếu văn bản chỉ ghi ngày/tháng mà thiếu năm thì suy luận theo năm của văn bản hoặc ngày tham chiếu; nếu hoàn toàn không có thời hạn thì để "".',
          '6. `weight`: 1 = Thường xuyên, 2 = Trọng tâm / quan trọng, 3 = Đột xuất / khẩn / hỏa tốc.',
          prepared.includeTargets
            ? '7. Với `targets`: chỉ trích xuất các chỉ tiêu có định mức/kết quả cụ thể (kinh tế-xã hội -> "kt_xh", Nghị quyết 57/chuyển đổi số -> "nq_57", kết nạp đảng viên -> "ket_nap", đầu tư công -> "dau_tu_cong"), kèm `periodType` ("term" | "annual" | "adhoc"), `periodLabel` (VD "Nhiệm kỳ 2025-2030", "Năm 2026") và `sourceDocument`. Nếu văn bản không nêu chỉ tiêu phát triển, trả về mảng `targets` rỗng.'
            : '7. Trả về mảng `targets` rỗng [].',
        ].join('\n');

  let sharedAiClient: GoogleGenAI | null = null;
  const getGeminiClient = () => {
    if (!sharedAiClient) {
      sharedAiClient = new GoogleGenAI({
        apiKey,
        httpOptions: {
          timeout: 100_000,
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
    }
    return sharedAiClient;
  };

  const invokeGemini =
    deps.generateContent ??
    (async (input: GeminiGenerateInput): Promise<GeminiGenerateResult> => {
      const ai = getGeminiClient();
      return (await ai.models.generateContent(input as never)) as GeminiGenerateResult;
    });

  const uploadMediaFile =
    deps.uploadFile ??
    (async (file: {
      buffer: Buffer;
      mimeType: string;
      displayName: string;
    }): Promise<GeminiUploadedFileHandle> => {
      const ai = getGeminiClient();
      const blob = new Blob([new Uint8Array(file.buffer)], {
        type: file.mimeType,
      });
      let uploaded = await ai.files.upload({
        file: blob,
        config: {
          mimeType: file.mimeType,
          displayName: file.displayName,
        },
      });

      let attempts = 0;
      while (uploaded.state === 'PROCESSING' && uploaded.name && attempts < 30) {
        await new Promise((resolve) => setTimeout(resolve, 800));
        uploaded = await ai.files.get({ name: uploaded.name });
        attempts += 1;
      }

      if (uploaded.state === 'PROCESSING') {
        throw new AiExtractionHttpError(
          504,
          `Tệp "${file.displayName}" có dung lượng lớn đang xử lý quá lâu trên máy chủ Google. Vui lòng thử lại hoặc nén nhẹ tệp hơn.`
        );
      }

      if (uploaded.state === 'FAILED' || !uploaded.uri) {
        throw new AiExtractionHttpError(
          502,
          `Không thể tải tệp "${file.displayName}" lên Gemini để xử lý. Vui lòng thử lại.`
        );
      }

      return {
        uri: uploaded.uri,
        name: uploaded.name || '',
        mimeType: uploaded.mimeType || file.mimeType,
      };
    });

  const deleteMediaFile =
    deps.deleteFile ??
    (async (name: string): Promise<void> => {
      if (!name) return;
      const ai = getGeminiClient();
      await ai.files.delete({ name });
    });

  const realDeadlineMs = Date.now() + 112_000;

  const executeSingleCall = async () => {
    const uploadedFileNames: string[] = [];
    try {
      const requestParts: GeminiContentPart[] = [];

      if (useFilesApi && binaryFiles.length > 0) {
        const uploadedHandles = await Promise.all(
          binaryFiles.map(async ({ index, file: f }) => {
            const uploaded = await uploadMediaFile({
              buffer: f.fileBuffer,
              mimeType: f.fileMimeType,
              displayName: f.fileName,
            });
            sessionStats.filesApiUploads += 1;
            if (uploaded.name) {
              uploadedFileNames.push(uploaded.name);
            }
            return { index, file: f, uploaded };
          })
        );
        for (const { index, file: f, uploaded } of uploadedHandles) {
          if (prepared.files.length > 1) {
            requestParts.push({
              text: `[Trang/Tệp ${index + 1}/${prepared.files.length}: ${f.fileName}]`,
            });
          }
          requestParts.push({
            fileData: {
              fileUri: uploaded.uri,
              mimeType: uploaded.mimeType || f.fileMimeType,
            },
          });
        }
      } else {
        for (const { index, file: f } of binaryFiles) {
          if (prepared.files.length > 1) {
            requestParts.push({
              text: `[Trang/Tệp ${index + 1}/${prepared.files.length}: ${f.fileName}]`,
            });
          }
          requestParts.push({
            inlineData: {
              data: f.base64Clean,
              mimeType: f.fileMimeType,
            },
          });
        }
      }

      requestParts.push({ text: promptText });

      const callModelWithOptionalFallback = async (
        modelToUse: string
      ): Promise<{ response: GeminiGenerateResult; usedModel: string; fallbackFrom?: string }> => {
        const isAutoMode =
          (!explicitPref || explicitPref === 'auto') &&
          !deps.model &&
          !(env.GEMINI_MODEL ?? '').trim();
        const rawFallbackModel = getFreeFallbackModel(modelToUse);
        const fallbackModel =
          rawFallbackModel && !unavailableFreeModels.has(rawFallbackModel)
            ? rawFallbackModel
            : null;
        const remainingBudgetMs = Math.max(15_000, realDeadlineMs - Date.now());
        const primaryTimeoutMs =
          deps.modelTimeoutMs ??
          (isAutoMode && fallbackModel && fallbackModel !== modelToUse
            ? Math.min(24_000, Math.max(12_000, Math.floor(remainingBudgetMs * 0.35)))
            : Math.min(90_000, remainingBudgetMs));
        const fallbackTimeoutMs =
          deps.modelTimeoutMs ??
          Math.min(68_000, Math.max(15_000, realDeadlineMs - Date.now()));

        const buildGenerateInput = (
          m: string,
          includeThinking = true,
          abortSignal?: AbortSignal
        ): GeminiGenerateInput => ({
          model: m,
          contents: [{ role: 'user', parts: requestParts }],
          config: {
            systemInstruction,
            ...(abortSignal ? { abortSignal } : {}),
            ...(includeThinking && supportsThinkingLevel(m)
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                documentRef: {
                  type: Type.STRING,
                  description:
                    'Số ký hiệu và ngày ban hành văn bản, ví dụ: 248-CV/ĐU ngày 29/10/2026',
                },
                documentSummary: {
                  type: Type.STRING,
                  description:
                    'Tóm tắt nội dung cốt lõi của văn bản chỉ đạo trong 1-2 câu tiếng Việt',
                },
                source: {
                  type: Type.STRING,
                  description: 'Cơ quan hoặc cấp ban hành / nguồn giao nhiệm vụ',
                },
                tasks: {
                  type: Type.ARRAY,
                  description:
                    'Danh sách các nhiệm vụ hành chính được bóc tách từ văn bản',
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      title: {
                        type: Type.STRING,
                        description: 'Nội dung nhiệm vụ cụ thể cần thực hiện',
                      },
                      leadUnit: {
                        type: Type.STRING,
                        description: 'Đơn vị chủ trì thực hiện',
                      },
                      coordinatingUnits: {
                        type: Type.STRING,
                        description: 'Các đơn vị phối hợp thực hiện (nếu có)',
                      },
                      focalAgency: {
                        type: Type.STRING,
                        description: 'Cơ quan đầu mối theo dõi, tổng hợp',
                      },
                      primaryLeader: {
                        type: Type.STRING,
                        description: 'Đồng chí Thường trực phụ trách chỉ đạo',
                      },
                      field: {
                        type: Type.STRING,
                        description: 'Lĩnh vực công tác',
                      },
                      deadline: {
                        type: Type.STRING,
                        description: 'Hạn hoàn thành định dạng YYYY-MM-DD hoặc chuỗi rỗng',
                      },
                      weight: {
                        type: Type.INTEGER,
                        description:
                          'Mức độ ưu tiên: 1 (Thường xuyên), 2 (Trọng tâm), 3 (Đột xuất)',
                      },
                      resultSummary: {
                        type: Type.STRING,
                        description:
                          'Yêu cầu sản phẩm đầu ra hoặc ghi chú trích xuất (nếu có)',
                      },
                    },
                    required: ['title'],
                  },
                },
                targets: {
                  type: Type.ARRAY,
                  description:
                    'Danh sách chỉ tiêu phát triển định lượng được đề cập trong văn bản (nếu có)',
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      category: {
                        type: Type.STRING,
                        description:
                          'Nhóm chỉ tiêu: kt_xh, nq_57, ket_nap, hoặc dau_tu_cong',
                      },
                      periodType: {
                        type: Type.STRING,
                        description:
                          'Loại kỳ chỉ tiêu: term (nhiệm kỳ), annual (năm), hoặc adhoc (đột xuất, phát sinh)',
                      },
                      periodLabel: {
                        type: Type.STRING,
                        description:
                          'Mốc thời gian cụ thể, VD: Nhiệm kỳ 2025-2030, Năm 2026, Năm 2027, Đợt cao điểm Q4/2026',
                      },
                      sourceDocument: {
                        type: Type.STRING,
                        description:
                          'Số ký hiệu Nghị quyết, Kế hoạch hoặc Báo cáo giao/cập nhật chỉ tiêu',
                      },
                      name: {
                        type: Type.STRING,
                        description: 'Tên chỉ tiêu hoặc dự án định lượng',
                      },
                      unit: {
                        type: Type.STRING,
                        description: 'Đơn vị tính (VD: %, Tỷ đồng, Ha, Đảng viên)',
                      },
                      planValue: {
                        type: Type.STRING,
                        description: 'Giá trị kế hoạch hiển thị (VD: 100%, 240,8 tỷ)',
                      },
                      actualValue: {
                        type: Type.STRING,
                        description: 'Giá trị thực hiện đã nêu (nếu có, hoặc chuỗi rỗng)',
                      },
                      planNumeric: {
                        type: Type.NUMBER,
                        description: 'Giá trị số kế hoạch (>= 0)',
                      },
                      actualNumeric: {
                        type: Type.NUMBER,
                        description: 'Giá trị số đã đạt (>= 0, mặc định 0)',
                      },
                      leadUnit: {
                        type: Type.STRING,
                        description: 'Đơn vị / Chi bộ phụ trách thực hiện chỉ tiêu',
                      },
                      note: {
                        type: Type.STRING,
                        description: 'Ghi chú mốc thời gian hoặc giải thích chỉ tiêu',
                      },
                    },
                    required: ['name'],
                  },
                },
              },
              required: ['documentRef', 'documentSummary', 'tasks'],
            },
          },
        });

        const invokeWithTimeout = async (
          m: string,
          includeThinking: boolean,
          timeoutMs: number
        ): Promise<GeminiGenerateResult> => {
          const controller = new AbortController();
          let timerId: ReturnType<typeof setTimeout> | null = null;
          const timeoutPromise = new Promise<never>((_, reject) => {
            timerId = setTimeout(() => {
              controller.abort();
              reject(
                new Error(
                  `Gemini model "${m}" timed out after ${Math.round(timeoutMs / 1000)}s.`
                )
              );
            }, timeoutMs);
          });

          try {
            return await Promise.race([
              invokeGemini(
                buildGenerateInput(
                  m,
                  includeThinking,
                  deps.generateContent ? undefined : controller.signal
                )
              ),
              timeoutPromise,
            ]);
          } finally {
            if (timerId !== null) {
              clearTimeout(timerId);
            }
          }
        };

        const invokeSingleModel = async (
          m: string,
          timeoutMs: number
        ): Promise<GeminiGenerateResult> => {
          const attemptStartMs = Date.now();
          sessionStats.liveGeminiCalls += 1;
          try {
            return await invokeWithTimeout(m, true, timeoutMs);
          } catch (err) {
            const msg = err instanceof Error ? err.message.toLowerCase() : String(err ?? '').toLowerCase();
            const isThinkingReject =
              supportsThinkingLevel(m) &&
              (msg.includes('thinking') || msg.includes('thinkinglevel'));
            if (isThinkingReject) {
              const elapsedMs = Math.max(0, Date.now() - attemptStartMs);
              const retryTimeoutMs = deps.modelTimeoutMs
                ? timeoutMs
                : Math.max(8_000, timeoutMs - elapsedMs);
              sessionStats.liveGeminiCalls += 1;
              return await invokeWithTimeout(m, false, retryTimeoutMs);
            }
            throw err;
          }
        };

        try {
          const primaryRes = await invokeSingleModel(modelToUse, primaryTimeoutMs);
          rateLimitedFreeModels.delete(modelToUse);
          return { response: primaryRes, usedModel: modelToUse };
        } catch (primaryErr) {
          const classified = classifyGeminiUpstreamError(primaryErr, modelToUse);
          const canFallbackOnTimeout = isAutoMode && classified.code === 'network_error';
          const canFallbackOnNotFound = classified.code === 'model_not_found';
          const canFallbackOnRateOrBusy =
            isAutoMode &&
            (classified.code === 'quota_exceeded' ||
              classified.code === 'service_unavailable');

          if (
            (canFallbackOnNotFound ||
              canFallbackOnTimeout ||
              canFallbackOnRateOrBusy) &&
            fallbackModel &&
            fallbackModel !== modelToUse
          ) {
            if (canFallbackOnNotFound || canFallbackOnTimeout) {
              unavailableFreeModels.add(modelToUse);
            } else if (canFallbackOnRateOrBusy) {
              markFreeModelCooldown(modelToUse, classified.code, nowFn());
            }
            try {
              const effectiveFallbackTimeoutMs = deps.modelTimeoutMs
                ? fallbackTimeoutMs
                : Math.max(15_000, Math.min(fallbackTimeoutMs, realDeadlineMs - Date.now()));
              const fbRes = await invokeSingleModel(fallbackModel, effectiveFallbackTimeoutMs);
              if (canFallbackOnNotFound || canFallbackOnTimeout) {
                verifiedFreeModel = fallbackModel;
                unavailableFreeModels.delete(fallbackModel);
              } else if (canFallbackOnRateOrBusy) {
                verifiedFreeModel = fallbackModel;
                rateLimitedFreeModels.delete(fallbackModel);
              }
              return {
                response: fbRes,
                usedModel: fallbackModel,
                fallbackFrom: modelToUse,
              };
            } catch (fallbackErr) {
              (fallbackErr as { __failedModel?: string }).__failedModel = fallbackModel;
              throw fallbackErr;
            }
          }
          throw primaryErr;
        }
      };

      const {
        response,
        usedModel,
        fallbackFrom,
      } = await callModelWithOptionalFallback(activeModel);

      const rawOutputText = (response.text || '').trim();
      if (!rawOutputText) {
        throw new AiExtractionHttpError(
          502,
          'AI không trả về kết quả phân tích. Vui lòng kiểm tra lại độ rõ của văn bản và thử lại.'
        );
      }

      let parsedJson: unknown;
      try {
        parsedJson = parseAiExtractionJsonText(rawOutputText);
      } catch (parseErr) {
        throw new AiExtractionHttpError(
          502,
          parseErr instanceof Error
            ? parseErr.message
            : 'Kết quả từ AI không phải JSON hợp lệ. Vui lòng thử lại.'
        );
      }

      const payload = sanitizeExtractedPayload(parsedJson, {
        extractionMode: prepared.extractionMode,
        defaultPeriodType: prepared.defaultPeriodType,
        defaultPeriodLabel: prepared.defaultPeriodLabel,
      });
      const usage = extractUsageStats(response.usageMetadata);
      const completedAtMs = nowFn();
      const callLatencyMs = Math.max(0, completedAtMs - startedMs);
      const completedIso = new Date(completedAtMs).toISOString();

      sessionStats.promptTokens += usage.promptTokens;
      sessionStats.outputTokens += usage.outputTokens;
      sessionStats.totalTokens += usage.totalTokens;
      sessionStats.totalLatencyMs += callLatencyMs;
      sessionStats.completedLatencyCount += 1;
      sessionStats.lastModelUsed = usedModel;
      sessionStats.lastLatencyMs = callLatencyMs;
      sessionStats.lastRequestAtIso = completedIso;

      recordAiRecentCall({
        atIso: completedIso,
        mode: prepared.extractionMode,
        model: usedModel,
        fileCount: prepared.files.length,
        totalBytes: requestTotalFileBytes,
        usedFilesApi: useFilesApi,
        cacheHit: false,
        status: 'ok',
        latencyMs: callLatencyMs,
        promptTokens: usage.promptTokens,
        outputTokens: usage.outputTokens,
        totalTokens: usage.totalTokens,
      });

      storeInExtractionCache(fingerprint, {
        payload,
        originalUsage: usage,
        modelUsed: usedModel,
        createdAtMs: completedAtMs,
        expiresAtMs: completedAtMs + CACHE_TTL_MS,
      });

      return {
        payload,
        usage,
        modelUsed: usedModel,
        ...(fallbackFrom ? { fallbackFrom } : {}),
      } as {
        payload: AiExtractionPayload;
        usage: AiUsageStats;
        modelUsed: string;
        fallbackFrom?: string;
      };
    } finally {
      if (uploadedFileNames.length > 0) {
        const results = await Promise.allSettled(
          uploadedFileNames.map((name) => deleteMediaFile(name))
        );
        for (const r of results) {
          if (r.status === 'fulfilled') {
            sessionStats.filesApiDeletes += 1;
          }
        }
      }
    }
  };

  const inFlightPromise = executeSingleCall();
  inFlightExtractions.set(fingerprint, inFlightPromise);

  try {
    const result = (await inFlightPromise) as {
      payload: AiExtractionPayload;
      usage: AiUsageStats;
      modelUsed: string;
      fallbackFrom?: string;
    };
    const latencyMs = Math.max(0, nowFn() - startedMs);
    const effectiveAssignmentReason = result.fallbackFrom
      ? `Tự động chuyển dự phòng từ ${result.fallbackFrom} sang ${result.modelUsed}`
      : activeModel !== assigned.model
        ? `Đã tự động chọn mô hình miễn phí khả dụng (${activeModel})`
        : assigned.assignmentReason;
    return {
      ...result.payload,
      meta: {
        modelUsed: result.modelUsed,
        cacheHit: false,
        latencyMs,
        requestFingerprint: shortFingerprint,
        assignmentSource: assigned.assignmentSource,
        assignmentReason: effectiveAssignmentReason,
        ...(result.fallbackFrom ? { fallbackFrom: result.fallbackFrom } : {}),
        usage: result.usage,
      },
      statusSnapshot: getAiStatusSnapshot(apiKey, nowFn(), env, statusOpts),
    };
  } catch (error) {
    sessionStats.failedRequests += 1;
    const failLatencyMs = Math.max(0, nowFn() - startedMs);
    const failedModelName =
      typeof (error as { __failedModel?: unknown })?.__failedModel === 'string'
        ? (error as { __failedModel: string }).__failedModel
        : activeModel;
    const errStatus =
      error instanceof AiExtractionHttpError
        ? error.statusCode
        : typeof (error as { status?: unknown })?.status === 'number'
          ? Number((error as { status?: number }).status)
          : 500;
    recordAiRecentCall({
      atIso: new Date(nowFn()).toISOString(),
      mode: prepared.extractionMode,
      model: failedModelName,
      fileCount: prepared.files.length,
      totalBytes: requestTotalFileBytes,
      usedFilesApi: useFilesApi,
      cacheHit: false,
      status: 'error',
      errorCode: errStatus,
      latencyMs: failLatencyMs,
      promptTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
    });

    if (error instanceof AiExtractionHttpError) {
      throw error;
    }

    const classified = classifyGeminiUpstreamError(error, failedModelName);
    throw new AiExtractionHttpError(classified.statusCode, classified.message);
  } finally {
    inFlightExtractions.delete(fingerprint);
  }
}

export function classifyGeminiUpstreamError(
  error: unknown,
  modelName: string
): { statusCode: number; code: AiDiagnosticCode; message: string } {
  const message = error instanceof Error ? error.message : String(error ?? '');
  const lower = message.toLowerCase();
  const status =
    typeof (error as { status?: unknown })?.status === 'number'
      ? Number((error as { status?: number }).status)
      : typeof (error as { statusCode?: unknown })?.statusCode === 'number'
        ? Number((error as { statusCode?: number }).statusCode)
        : 0;

  if (
    status === 429 ||
    message.includes('429') ||
    message.includes('RESOURCE_EXHAUSTED') ||
    lower.includes('quota') ||
    lower.includes('rate limit')
  ) {
    return {
      statusCode: 429,
      code: 'quota_exceeded',
      message:
        'Gemini API đã vượt hạn mức truy vấn hoặc hết quota của khóa hiện tại (429 RESOURCE_EXHAUSTED). Vui lòng kiểm tra hạn mức/thanh toán trên Google AI Studio hoặc thử lại sau ít phút.',
    };
  }

  if (
    status === 404 ||
    message.includes('404') ||
    message.includes('NOT_FOUND') ||
    lower.includes('is not found for api version') ||
    lower.includes('not supported for generatecontent')
  ) {
    return {
      statusCode: 502,
      code: 'model_not_found',
      message: `Mô hình AI "${modelName}" không khả dụng hoặc chưa được hỗ trợ cho API Key hiện tại (404 NOT_FOUND). Vui lòng đặt biến môi trường GEMINI_MODEL sang mô hình được hỗ trợ (ví dụ: gemini-4-hydrogen hoặc gemini-3.5-flash-lite).`,
    };
  }

  if (
    message.includes('API_KEY_INVALID') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    status === 401
  ) {
    return {
      statusCode: 503,
      code: 'invalid_key',
      message:
        'Khóa GEMINI_API_KEY trên máy chủ không hợp lệ hoặc đã bị thu hồi. Vui lòng cập nhật lại GEMINI_API_KEY trong phần biến môi trường của nền tảng triển khai.',
    };
  }

  if (
    status === 403 ||
    message.includes('PERMISSION_DENIED') ||
    lower.includes('permission denied') ||
    lower.includes('api_key_service_blocked') ||
    lower.includes('forbidden')
  ) {
    return {
      statusCode: 503,
      code: 'permission_denied',
      message:
        'API Key hiện tại không có quyền gọi Generative Language API / Gemini (403 PERMISSION_DENIED). Vui lòng kiểm tra quyền API và giới hạn domain/IP của khóa trên Google Cloud / AI Studio.',
    };
  }

  const errorName = error instanceof Error ? error.name : '';

  if (
    status === 503 ||
    status === 500 ||
    status === 502 ||
    message.includes('503') ||
    message.includes('UNAVAILABLE') ||
    message.includes('INTERNAL') ||
    lower.includes('internal error')
  ) {
    return {
      statusCode: 503,
      code: 'service_unavailable',
      message:
        'Dịch vụ AI Gemini hiện đang bận tạm thời (503 UNAVAILABLE). Vui lòng thử lại sau ít giây.',
    };
  }

  if (
    errorName === 'AbortError' ||
    status === 504 ||
    message.includes('504') ||
    message.includes('DEADLINE_EXCEEDED') ||
    lower.includes('abort') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('etimedout') ||
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('fetch failed') ||
    lower.includes('network')
  ) {
    return {
      statusCode: 504,
      code: 'network_error',
      message:
        'Máy chủ AI Gemini phản hồi quá chậm hoặc tạm nghẽn kết nối (504). Hãy thử chọn "Gemini Flash Lite", chia nhỏ tệp hoặc dùng ngay tab "Gemini Web (0 Key)".',
    };
  }

  if (status === 400 && lower.includes('api key')) {
    return {
      statusCode: 503,
      code: 'invalid_key',
      message:
        'Khóa GEMINI_API_KEY trên máy chủ không hợp lệ (400). Vui lòng kiểm tra lại giá trị biến môi trường GEMINI_API_KEY.',
    };
  }

  if (
    status === 400 &&
    (lower.includes('token') ||
      lower.includes('too large') ||
      lower.includes('exceeds') ||
      lower.includes('context length'))
  ) {
    return {
      statusCode: 400,
      code: 'payload_too_large',
      message:
        'Tài liệu gửi lên vượt quá giới hạn dung lượng ngữ cảnh xử lý trong một lượt (400). Vui lòng tách bớt tệp/trang hoặc trích dán phần nội dung chính.',
    };
  }

  if (
    status === 400 ||
    message.includes('INVALID_ARGUMENT') ||
    lower.includes('unable to process') ||
    lower.includes('document has no pages') ||
    lower.includes('unsupported mime')
  ) {
    return {
      statusCode: 400,
      code: 'invalid_argument',
      message:
        'Tệp tài liệu hoặc tham số gửi tới AI chưa hợp lệ (400). Nếu tệp PDF bị khóa/lỗi, hãy thử chụp ảnh trang văn bản, dán văn bản hoặc dùng tab Gemini Web (Không cần Key).',
    };
  }

  return {
    statusCode: 502,
    code: 'unknown_error',
    message:
      'Không thể hoàn tất yêu cầu tới dịch vụ AI Gemini lúc này. Bạn có thể thử lại, chuyển sang mô hình Flash Lite hoặc dùng tab Gemini Web (Không cần Key).',
  };
}

export async function diagnoseGeminiConnection(
  deps: {
    apiKey?: string;
    model?: string;
    env?: Record<string, string | undefined>;
    runtime?: string;
    now?: () => number;
    timeoutMs?: number;
    abortSignal?: AbortSignal;
    generateContent?: (input: GeminiGenerateInput) => Promise<GeminiGenerateResult>;
  } = {}
): Promise<AiDiagnosticResult> {
  const nowFn = deps.now ?? (() => Date.now());
  const env = deps.env ?? process.env;
  const runtime = deps.runtime ?? 'express-node';
  const timeoutMs = Math.max(250, deps.timeoutMs ?? 15_000);
  const startedMs = nowFn();
  const checkedAtIso = new Date(startedMs).toISOString();
  const rawRequestedModel = (deps.model ?? '').trim();
  const hasEnvModel = Boolean((env.GEMINI_MODEL ?? '').trim());
  const modelInfo =
    rawRequestedModel.toLowerCase() === 'auto'
      ? !hasEnvModel && verifiedFreeModel
        ? { model: verifiedFreeModel, source: 'default' as const }
        : resolveGeminiModelInfo(undefined, env)
      : resolveGeminiModelInfo(deps.model, env);
  const apiKey = resolveGeminiApiKey(deps.apiKey, env);

  if (!apiKey) {
    return {
      ok: false,
      checkedAtIso,
      runtime,
      keyConfigured: false,
      model: modelInfo.model,
      modelSource: modelInfo.source,
      latencyMs: null,
      statusCode: 503,
      code: 'missing_key',
      message:
        'Chưa cấu hình biến môi trường GEMINI_API_KEY trên máy chủ backend. Hãy thêm GEMINI_API_KEY trong cài đặt Environment Variables của nền tảng triển khai rồi khởi động lại/redeploy.',
    };
  }

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (deps.abortSignal) {
    if (deps.abortSignal.aborted) {
      controller.abort();
    } else {
      deps.abortSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const invokeGemini =
    deps.generateContent ??
    (async (input: GeminiGenerateInput): Promise<GeminiGenerateResult> => {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          timeout: timeoutMs,
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
      return (await ai.models.generateContent(input as never)) as GeminiGenerateResult;
    });

  let timerId: ReturnType<typeof setTimeout> | null = null;
  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timerId = setTimeout(() => {
        controller.abort();
        reject(
          new Error(
            `Gemini model "${modelInfo.model}" timed out after ${Math.round(timeoutMs / 1000)}s.`
          )
        );
      }, timeoutMs);
    });

    const response = await Promise.race([
      invokeGemini({
        model: modelInfo.model,
        contents: [
          {
            role: 'user',
            parts: [{ text: 'Trả về đúng chuỗi JSON {"ok": true, "service": "gemini"} để kiểm tra kết nối.' }],
          },
        ],
        config: {
          ...(deps.generateContent ? {} : { abortSignal: controller.signal }),
          ...(supportsThinkingLevel(modelInfo.model)
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
          responseMimeType: 'application/json',
        },
      }),
      timeoutPromise,
    ]);

    const latencyMs = Math.max(0, nowFn() - startedMs);
    const rawText = (response.text || '').trim();
    if (!rawText) {
      return {
        ok: false,
        checkedAtIso: new Date(nowFn()).toISOString(),
        runtime,
        keyConfigured: true,
        model: modelInfo.model,
        modelSource: modelInfo.source,
        latencyMs,
        statusCode: 502,
        code: 'invalid_response',
        message: 'Gemini API đã kết nối nhưng không trả về nội dung phản hồi.',
      };
    }

    unavailableFreeModels.delete(modelInfo.model);
    rateLimitedFreeModels.delete(modelInfo.model);
    return {
      ok: true,
      checkedAtIso: new Date(nowFn()).toISOString(),
      runtime,
      keyConfigured: true,
      model: modelInfo.model,
      modelSource: modelInfo.source,
      latencyMs,
      statusCode: 200,
      code: 'ok',
      message: `Kết nối Gemini API thành công với mô hình ${modelInfo.model} (${latencyMs} ms).`,
      responsePreview: rawText.slice(0, 120),
    };
  } catch (error) {
    const latencyMs = Math.max(0, nowFn() - startedMs);
    const classified = classifyGeminiUpstreamError(error, modelInfo.model);
    return {
      ok: false,
      checkedAtIso: new Date(nowFn()).toISOString(),
      runtime,
      keyConfigured: true,
      model: modelInfo.model,
      modelSource: modelInfo.source,
      latencyMs,
      statusCode: classified.statusCode,
      code: classified.code,
      message: classified.message,
    };
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
    if (deps.abortSignal) {
      deps.abortSignal.removeEventListener('abort', onExternalAbort);
    }
  }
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
  statusSnapshot: AiStatusSnapshot;
}

export async function autoConfigureFreeGemini(
  deps: {
    apiKey?: string;
    env?: Record<string, string | undefined>;
    runtime?: string;
    now?: () => number;
    probeTimeoutMs?: number;
    generateContent?: (input: GeminiGenerateInput) => Promise<GeminiGenerateResult>;
  } = {}
): Promise<AiAutoConfigureResult> {
  const nowFn = deps.now ?? (() => Date.now());
  const env = deps.env ?? process.env;
  const runtime = deps.runtime ?? 'express-node';
  const probeTimeoutMs = Math.max(250, deps.probeTimeoutMs ?? 8_000);
  const startedMs = nowFn();
  const baseCandidates: string[] = verifiedFreeModel
    ? [
        verifiedFreeModel,
        ...ALLOWED_FREE_GEMINI_MODELS.filter((m) => m !== verifiedFreeModel),
      ]
    : [...ALLOWED_FREE_GEMINI_MODELS];
  const healthyCandidates = baseCandidates.filter(
    (m) => !unavailableFreeModels.has(m) && !isFreeModelRateLimited(m, startedMs)
  );
  const deprioritizedCandidates = baseCandidates.filter(
    (m) => unavailableFreeModels.has(m) || isFreeModelRateLimited(m, startedMs)
  );
  const freeCandidates = [...healthyCandidates, ...deprioritizedCandidates];
  const apiKey = resolveGeminiApiKey(deps.apiKey, env);

  if (!apiKey) {
    const checkedAtIso = new Date(nowFn()).toISOString();
    return {
      ok: false,
      configured: false,
      mode: 'auto_free',
      activeModel: freeCandidates[0],
      fallbackModel: getFreeFallbackModel(freeCandidates[0]),
      freeModels: freeCandidates,
      attemptedModels: [],
      latencyMs: null,
      checkedAtIso,
      statusCode: 503,
      code: 'missing_key',
      message:
        'Chưa phát hiện khóa Gemini trên máy chủ. Hãy kiểm tra khóa đã gắn trong mục Settings > Secrets của ứng dụng.',
      statusSnapshot: getAiStatusSnapshot(deps.apiKey, nowFn(), env, {
        preferredModel: 'auto',
      }),
    };
  }

  const attemptedModels: string[] = [];
  let lastFailure: AiDiagnosticResult | null = null;

  for (const candidate of freeCandidates) {
    attemptedModels.push(candidate);
    const diag: AiDiagnosticResult = await diagnoseGeminiConnection({
      apiKey,
      model: candidate,
      env,
      runtime,
      now: nowFn,
      timeoutMs: probeTimeoutMs,
      generateContent: deps.generateContent,
    });

    if (diag.ok) {
      verifiedFreeModel = candidate;
      unavailableFreeModels.delete(candidate);
      rateLimitedFreeModels.delete(candidate);
      sessionStats.lastModelUsed = candidate;
      const totalLatency = Math.max(0, nowFn() - startedMs);
      const fallback = getFreeFallbackModel(candidate);
      return {
        ok: true,
        configured: true,
        mode: 'auto_free',
        activeModel: candidate,
        fallbackModel: fallback,
        freeModels: freeCandidates,
        attemptedModels,
        latencyMs: diag.latencyMs ?? totalLatency,
        checkedAtIso: diag.checkedAtIso,
        statusCode: 200,
        code: 'ok',
        message:
          attemptedModels.length > 1
            ? `Đã tự động cấu hình và chuyển dự phòng sang mô hình miễn phí ${candidate} (${diag.latencyMs ?? totalLatency} ms) — sẵn sàng sử dụng ngay.`
            : `Đã tự động cấu hình Gemini AI miễn phí (${candidate}, ${diag.latencyMs ?? totalLatency} ms) — sẵn sàng sử dụng ngay mà không cần thiết lập thêm.`,
        statusSnapshot: getAiStatusSnapshot(apiKey, nowFn(), env, {
          preferredModel: 'auto',
        }),
      };
    }

    if (diag.code === 'model_not_found' || diag.code === 'network_error') {
      unavailableFreeModels.add(candidate);
    } else if (diag.code === 'quota_exceeded' || diag.code === 'service_unavailable') {
      markFreeModelCooldown(candidate, diag.code, nowFn());
    }
    lastFailure = diag;
    // Stop immediately on key/permission errors rather than trying another model
    if (diag.code === 'invalid_key' || diag.code === 'permission_denied') {
      break;
    }
  }

  const checkedAtIso = new Date(nowFn()).toISOString();
  const fallback = getFreeFallbackModel(freeCandidates[0]);
  return {
    ok: false,
    configured: true,
    mode: 'auto_free',
    activeModel: lastFailure?.model || freeCandidates[0],
    fallbackModel: fallback,
    freeModels: freeCandidates,
    attemptedModels,
    latencyMs: lastFailure?.latencyMs ?? Math.max(0, nowFn() - startedMs),
    checkedAtIso: lastFailure?.checkedAtIso || checkedAtIso,
    statusCode: lastFailure?.statusCode ?? 502,
    code: lastFailure?.code ?? 'unknown_error',
    message:
      lastFailure?.message ||
      'Không thể tự động kích hoạt mô hình Gemini miễn phí lúc này. Vui lòng thử lại sau ít giây.',
    statusSnapshot: getAiStatusSnapshot(apiKey, nowFn(), env, {
      preferredModel: 'auto',
    }),
  };
}

