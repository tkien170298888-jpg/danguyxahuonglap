import {
  COMMUNE_UNITS,
  FOCAL_AGENCIES,
  LEADER_ROLES,
  PARTY_CELLS,
  STANDING_LEADERS,
  TARGET_CATEGORY_META,
  TargetCategory,
  TargetItem,
  TargetPeriodType,
  TASK_FIELDS,
  TASK_SOURCES,
  TaskItem,
  UnitCategory,
  UnitConfig,
  UserProfileRecord,
} from '../types/domain';
import { validateTaskInput } from './taskLogic';
import {
  normalizeTargetPeriodLabel,
  normalizeTargetPeriodType,
} from './targetLogic';
import { BROWSER_LOCAL_STORAGE_KEYS } from '../constants/storageKeys';
import type { AiModelAssignmentSource } from './aiModelPolicy';

export const MAX_CLIENT_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB per file
export const MAX_CLIENT_TOTAL_BYTES = 50 * 1024 * 1024; // 50 MB combined multi-page batch
export const MAX_CLIENT_MULTI_FILES = 8;

const ACCEPTED_EXTENSIONS = new Set([
  'pdf',
  'docx',
  'xlsx',
  'xls',
  'csv',
  'txt',
  'md',
  'png',
  'jpg',
  'jpeg',
  'webp',
]);

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp']);

const DOCX_MIME =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const XLS_MIME = 'application/vnd.ms-excel';
const CSV_MIME = 'text/csv';

export interface AiExtractedTaskRaw {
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

export interface AiExtractedTargetRaw {
  category: TargetCategory;
  periodType?: TargetPeriodType;
  periodLabel?: string;
  sourceDocument?: string;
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

export interface CompletionExtractionResult {
  resultSummary: string;
  progress: number;
  status: 'completed' | 'in_progress' | 'paused';
  completedDate: string;
}

export interface AiDocumentExtractionResponse {
  documentRef: string;
  documentSummary: string;
  source: string;
  tasks: AiExtractedTaskRaw[];
  targets?: AiExtractedTargetRaw[];
  completion?: CompletionExtractionResult;
  meta?: AiExtractionMeta;
  statusSnapshot?: AiStatusSnapshot;
}

export interface ExtractedTaskDraft {
  draftId: string;
  selected: boolean;
  code: string;
  title: string;
  source: string;
  documentRef: string;
  attachmentName: string;
  sourceBatchLabel?: string;
  field: string;
  unitId: string;
  leadUnit: string;
  unitCategory: UnitCategory;
  assigneeUid: string;
  assigneeName: string;
  coordinatingUnits: string;
  focalAgency: string;
  primaryLeader: string;
  leaderRole: string;
  secondaryLeaders: string;
  weight: number;
  deadline: string;
  resultSummary: string;
}

export interface ExtractedTargetDraft {
  draftId: string;
  selected: boolean;
  category: TargetCategory;
  periodType: TargetPeriodType;
  periodLabel: string;
  sourceDocument: string;
  name: string;
  unit: string;
  planValue: string;
  actualValue: string;
  planNumeric: string;
  actualNumeric: string;
  unitId: string;
  leadUnit: string;
  note: string;
  attachmentName: string;
  actionMode: 'create' | 'update';
  matchedTargetId: string;
  matchSimilarity: number;
}

export interface TaskDuplicateMatch {
  taskId: string;
  code: string;
  title: string;
  leadUnit: string;
  documentRef: string;
  similarity: number;
  reason: string;
}

export interface TargetDuplicateMatch {
  targetId: string;
  category: TargetCategory;
  periodType: TargetPeriodType;
  periodLabel: string;
  name: string;
  planValue: string;
  actualValue: string;
  unitId: string;
  leadUnit: string;
  similarity: number;
  reason: string;
}

export interface BulkTaskPatch {
  primaryLeader?: string;
  unitId?: string;
  focalAgency?: string;
  deadline?: string;
  weight?: number;
}

export interface NormalizationContext {
  existingCodes: string[];
  units: UnitConfig[];
  users: UserProfileRecord[];
  attachmentName?: string;
  sourceBatchLabel?: string;
}

export interface AiExtractionDraftSnapshot {
  version: 1;
  savedAtIso: string;
  documentSummary: string;
  sharedDocumentRef: string;
  sharedSource: string;
  drafts: ExtractedTaskDraft[];
  targetDrafts: ExtractedTargetDraft[];
}

export interface AiExtractionHistoryEntry {
  id: string;
  createdAtIso: string;
  documentRef: string;
  documentSummary: string;
  source: string;
  fileNames: string[];
  taskCount: number;
  targetCount: number;
  taskCodes: string[];
  tasksPreview: Array<{
    code: string;
    title: string;
    leadUnit: string;
    primaryLeader: string;
    deadline: string;
    field: string;
    resultSummary: string;
  }>;
  meta?: AiExtractionMeta;
  targetsPreview: Array<{
    category: TargetCategory;
    name: string;
    unit: string;
    planValue: string;
    actualValue: string;
    leadUnit: string;
  }>;
}

export function isImageFileCandidate(file: { name: string; type?: string }): boolean {
  const mime = (file.type || '').split(';')[0].trim().toLowerCase();
  if (mime.startsWith('image/')) {
    return mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/jpg' || mime === 'image/webp';
  }
  const ext = (file.name || '').trim().toLowerCase().split('.').pop() || '';
  return IMAGE_EXTENSIONS.has(ext);
}

export function validateUploadCandidate(file: {
  name: string;
  size: number;
  type?: string;
}): { valid: boolean; error?: string } {
  const name = (file.name || '').trim();
  const ext = name.toLowerCase().split('.').pop() || '';

  if (ext === 'doc' || file.type === 'application/msword') {
    return {
      valid: false,
      error:
        'Tệp .doc cũ chưa được hỗ trợ trực tiếp. Vui lòng lưu lại dưới dạng .docx hoặc .pdf rồi tải lên.',
    };
  }

  if (!ACCEPTED_EXTENSIONS.has(ext)) {
    return {
      valid: false,
      error:
        'Định dạng tệp chưa được hỗ trợ. Vui lòng chọn tệp Excel (.xlsx, .xls, .csv), Word (.docx), PDF, văn bản (.txt, .md) hoặc ảnh chụp (.png, .jpg, .webp).',
    };
  }

  if (file.size <= 0) {
    return {
      valid: false,
      error: 'Tệp tải lên đang bị trống.',
    };
  }

  if (file.size > MAX_CLIENT_UPLOAD_BYTES) {
    return {
      valid: false,
      error: `Tệp "${name}" vượt quá giới hạn tối đa 25 MB.`,
    };
  }

  return { valid: true };
}

export function resolveUploadMimeType(file: { name: string; type?: string }): string {
  const raw = (file.type || '').split(';')[0].trim().toLowerCase();
  const ext = (file.name || '').toLowerCase().split('.').pop() || '';
  if (raw === 'image/jpg') return 'image/jpeg';
  if (ext === 'csv') return CSV_MIME;
  if (ext === 'xlsx') return XLSX_MIME;
  if (ext === 'xls') return XLS_MIME;
  if (raw) return raw;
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
      return 'application/octet-stream';
  }
}

export function generateNextTaskCodes(
  existingCodes: string[],
  count: number,
  prefix = 'NV-VB'
): string[] {
  const used = new Set(
    existingCodes.map((c) => c.trim().toUpperCase()).filter(Boolean)
  );
  const safePrefix =
    prefix
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '') || 'NV-VB';

  let maxIndex = 0;
  const escaped = safePrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matcher = new RegExp(`^${escaped}-(\\d+)$`, 'i');
  for (const code of used) {
    const m = matcher.exec(code);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxIndex) maxIndex = n;
    }
  }

  const generated: string[] = [];
  let cursor = Math.max(1, maxIndex + 1);
  while (generated.length < count) {
    const candidate = `${safePrefix}-${String(cursor).padStart(2, '0')}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      generated.push(candidate);
    }
    cursor += 1;
  }
  return generated;
}

export function normalizeVietnameseKey(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function matchCatalogOption(
  candidate: string,
  options: readonly string[],
  fallback: string
): string {
  const cleaned = candidate.trim();
  if (!cleaned) return fallback;

  const exact = options.find((opt) => opt === cleaned);
  if (exact) return exact;

  const normCandidate = normalizeVietnameseKey(cleaned);
  if (!normCandidate) return fallback;

  const normalizedExact = options.find(
    (opt) => normalizeVietnameseKey(opt) === normCandidate
  );
  if (normalizedExact) return normalizedExact;

  const partial = options.find((opt) => {
    const normOpt = normalizeVietnameseKey(opt);
    return normOpt.includes(normCandidate) || normCandidate.includes(normOpt);
  });
  return partial ?? fallback;
}

export function resolveUnitMatch(
  candidateName: string,
  units: UnitConfig[]
): { unitId: string; leadUnit: string; unitCategory: UnitCategory } {
  const activeUnits = units.filter((u) => u.active);
  const pool = activeUnits.length > 0 ? activeUnits : units;
  const normCandidate = normalizeVietnameseKey(candidateName);

  if (normCandidate && pool.length > 0) {
    const exact = pool.find(
      (u) => normalizeVietnameseKey(u.name) === normCandidate
    );
    if (exact) {
      return {
        unitId: exact.id,
        leadUnit: exact.name,
        unitCategory: exact.category,
      };
    }

    const partial = pool.find((u) => {
      const normUnit = normalizeVietnameseKey(u.name);
      return (
        normUnit.includes(normCandidate) || normCandidate.includes(normUnit)
      );
    });
    if (partial) {
      return {
        unitId: partial.id,
        leadUnit: partial.name,
        unitCategory: partial.category,
      };
    }
  }

  const defaultUnit =
    pool.find((u) => u.name === 'Văn phòng Đảng ủy') ??
    pool.find((u) => u.category === 'commune') ??
    pool[0];

  if (defaultUnit) {
    return {
      unitId: defaultUnit.id,
      leadUnit: defaultUnit.name,
      unitCategory: defaultUnit.category,
    };
  }

  const partyMatch = PARTY_CELLS.find(
    (p) => normalizeVietnameseKey(p) === normCandidate
  );
  if (partyMatch) {
    return { unitId: '', leadUnit: partyMatch, unitCategory: 'party_cell' };
  }

  return {
    unitId: '',
    leadUnit: COMMUNE_UNITS[0],
    unitCategory: 'commune',
  };
}

export function resolveDefaultAssigneeForUnit(
  unitId: string,
  leadUnit: string,
  users: UserProfileRecord[]
): { assigneeUid: string; assigneeName: string } {
  const activeUsers = users.filter((u) => u.active);
  const matched = activeUsers.find(
    (u) =>
      (unitId && u.unitId === unitId) ||
      (leadUnit && normalizeVietnameseKey(u.unitName) === normalizeVietnameseKey(leadUnit))
  );
  if (!matched) {
    return { assigneeUid: '', assigneeName: '' };
  }
  return {
    assigneeUid: matched.uid,
    assigneeName: matched.displayName,
  };
}

export function normalizeExtractedTasksResponse(
  response: AiDocumentExtractionResponse,
  context: NormalizationContext
): ExtractedTaskDraft[] {
  const rawTasks = Array.isArray(response.tasks) ? response.tasks : [];
  const codes = generateNextTaskCodes(
    context.existingCodes,
    rawTasks.length,
    'NV-VB'
  );

  const defaultSource = matchCatalogOption(
    response.source || '',
    TASK_SOURCES,
    TASK_SOURCES[1]
  );

  const activeFocalUnits = context.units
    .filter((u) => u.active && u.isFocalAgency)
    .map((u) => u.name);
  const focalPool =
    activeFocalUnits.length > 0 ? activeFocalUnits : [...FOCAL_AGENCIES];

  return rawTasks.map((raw, index) => {
    const unitMatch = resolveUnitMatch(raw.leadUnit || '', context.units);
    const assignee = resolveDefaultAssigneeForUnit(
      unitMatch.unitId,
      unitMatch.leadUnit,
      context.users
    );
    const field = matchCatalogOption(
      raw.field || '',
      TASK_FIELDS,
      TASK_FIELDS[1]
    );
    const primaryLeader = matchCatalogOption(
      raw.primaryLeader || '',
      STANDING_LEADERS,
      STANDING_LEADERS[0]
    );
    const focalAgency = matchCatalogOption(
      raw.focalAgency || '',
      focalPool,
      focalPool[0]
    );
    const cleanDeadline = /^\d{4}-\d{2}-\d{2}$/.test((raw.deadline || '').trim())
      ? raw.deadline.trim()
      : '';
    const weight =
      Number.isFinite(raw.weight) && raw.weight >= 1 && raw.weight <= 3
        ? Math.round(raw.weight)
        : 1;

    return {
      draftId: `draft_${Date.now()}_${index}_${codes[index]}`,
      selected: true,
      code: codes[index],
      title: (raw.title || '').trim(),
      source: defaultSource,
      documentRef: (response.documentRef || '').trim(),
      attachmentName: (context.attachmentName || '').trim(),
      sourceBatchLabel: (context.sourceBatchLabel || '').trim(),
      field,
      unitId: unitMatch.unitId,
      leadUnit: unitMatch.leadUnit,
      unitCategory: unitMatch.unitCategory,
      assigneeUid: assignee.assigneeUid,
      assigneeName: assignee.assigneeName,
      coordinatingUnits: (raw.coordinatingUnits || '').trim(),
      focalAgency,
      primaryLeader,
      leaderRole: LEADER_ROLES[0],
      secondaryLeaders: '',
      weight,
      deadline: cleanDeadline,
      resultSummary: (raw.resultSummary || '').trim(),
    };
  });
}

export function normalizeExtractedTargetsResponse(
  response: AiDocumentExtractionResponse,
  context: Pick<NormalizationContext, 'units' | 'attachmentName'> & {
    existingTargets?: TargetItem[];
    defaultPeriodType?: 'auto' | TargetPeriodType;
    defaultPeriodLabel?: string;
    canCreateNew?: boolean;
  }
): ExtractedTargetDraft[] {
  const rawTargets = Array.isArray(response.targets) ? response.targets : [];
  const validCategories = new Set<TargetCategory>(
    Object.keys(TARGET_CATEGORY_META) as TargetCategory[]
  );
  const existingTargets = context.existingTargets ?? [];
  const canCreateNew = context.canCreateNew !== false;

  return rawTargets
    .filter((tg) => (tg.name || '').trim().length >= 2)
    .map((tg, index) => {
      const cat = validCategories.has(tg.category) ? tg.category : 'kt_xh';
      const fallbackType: TargetPeriodType =
        context.defaultPeriodType && context.defaultPeriodType !== 'auto'
          ? context.defaultPeriodType
          : 'annual';
      const periodType = tg.periodType
        ? normalizeTargetPeriodType(tg.periodType)
        : fallbackType;
      const periodLabel = normalizeTargetPeriodLabel(
        periodType,
        tg.periodLabel ||
          (periodType === fallbackType ? context.defaultPeriodLabel : '')
      );
      const sourceDocument = (
        tg.sourceDocument ||
        response.documentRef ||
        context.attachmentName ||
        ''
      )
        .trim()
        .slice(0, 200);
      const unitMatch = resolveUnitMatch(tg.leadUnit || '', context.units);
      const planNum = Math.max(0, Number(tg.planNumeric) || 0);
      const actualNum = Math.max(0, Number(tg.actualNumeric) || 0);
      const cleanName = (tg.name || '').trim().slice(0, 300);

      const matches =
        existingTargets.length > 0
          ? findPotentialDuplicateTargets(
              {
                name: cleanName,
                leadUnit: unitMatch.leadUnit,
                category: cat,
                periodType,
                periodLabel,
              },
              existingTargets
            )
          : [];
      const bestMatch = matches[0];
      const matchedExisting = bestMatch
        ? existingTargets.find((item) => item.id === bestMatch.targetId)
        : undefined;
      const shouldAutoUpdate = Boolean(
        bestMatch && matchedExisting && bestMatch.similarity >= 65
      );

      // If report updates an existing target without repeating the plan, preserve existing plan
      const resolvedPlanValue =
        (tg.planValue || (planNum > 0 ? String(planNum) : '')).trim() ||
        (shouldAutoUpdate && matchedExisting ? matchedExisting.planValue : '');
      const resolvedPlanNum =
        planNum > 0
          ? planNum
          : shouldAutoUpdate && matchedExisting
            ? matchedExisting.planNumeric
            : 0;
      const resolvedUnit =
        (tg.unit || '').trim() ||
        (shouldAutoUpdate && matchedExisting ? matchedExisting.unit : '');

      return {
        draftId: `target_draft_${Date.now()}_${index}`,
        selected: shouldAutoUpdate ? true : canCreateNew,
        category: shouldAutoUpdate && matchedExisting ? matchedExisting.category : cat,
        periodType:
          shouldAutoUpdate && matchedExisting ? matchedExisting.periodType : periodType,
        periodLabel:
          shouldAutoUpdate && matchedExisting ? matchedExisting.periodLabel : periodLabel,
        sourceDocument,
        name: cleanName,
        unit: resolvedUnit.slice(0, 100),
        planValue: resolvedPlanValue.slice(0, 200),
        actualValue: (tg.actualValue || (actualNum > 0 ? String(actualNum) : ''))
          .trim()
          .slice(0, 200),
        planNumeric: String(resolvedPlanNum),
        actualNumeric: String(actualNum),
        unitId:
          shouldAutoUpdate && matchedExisting && matchedExisting.unitId
            ? matchedExisting.unitId
            : unitMatch.unitId,
        leadUnit:
          shouldAutoUpdate && matchedExisting && matchedExisting.leadUnit
            ? matchedExisting.leadUnit
            : unitMatch.leadUnit,
        note: (tg.note || '').trim().slice(0, 500),
        attachmentName: (context.attachmentName || '').trim(),
        actionMode: shouldAutoUpdate ? 'update' : 'create',
        matchedTargetId: shouldAutoUpdate && matchedExisting ? matchedExisting.id : '',
        matchSimilarity: bestMatch?.similarity ?? 0,
      };
    });
}

export function validateDraftList(
  drafts: ExtractedTaskDraft[],
  existingCodes: string[]
): Record<string, Record<string, string>> {
  const existingSet = new Set(
    existingCodes.map((c) => c.trim().toUpperCase()).filter(Boolean)
  );
  const selectedCodeCounts = new Map<string, number>();

  for (const d of drafts) {
    if (!d.selected) continue;
    const norm = d.code.trim().toUpperCase();
    if (norm) {
      selectedCodeCounts.set(norm, (selectedCodeCounts.get(norm) ?? 0) + 1);
    }
  }

  const errorsByDraft: Record<string, Record<string, string>> = {};

  for (const d of drafts) {
    if (!d.selected) continue;
    const check = validateTaskInput({
      code: d.code,
      title: d.title,
      source: d.source,
      field: d.field,
      leadUnit: d.leadUnit,
      primaryLeader: d.primaryLeader,
      deadline: d.deadline,
      completedDate: '',
      progress: 0,
      weight: d.weight,
    });

    const rowErrors: Record<string, string> = { ...check.errors };
    const normCode = d.code.trim().toUpperCase();
    if (normCode && !rowErrors.code) {
      if (existingSet.has(normCode)) {
        rowErrors.code = 'Mã nhiệm vụ đã tồn tại trong danh sách.';
      } else if ((selectedCodeCounts.get(normCode) ?? 0) > 1) {
        rowErrors.code = 'Mã nhiệm vụ bị trùng trong danh sách bóc tách.';
      }
    }

    if (Object.keys(rowErrors).length > 0) {
      errorsByDraft[d.draftId] = rowErrors;
    }
  }

  return errorsByDraft;
}

export function validateTargetDraftList(
  targetDrafts: ExtractedTargetDraft[]
): Record<string, Record<string, string>> {
  const errors: Record<string, Record<string, string>> = {};
  for (const tg of targetDrafts) {
    if (!tg.selected) continue;
    const rowErr: Record<string, string> = {};
    if (tg.name.trim().length < 2) {
      rowErr.name = 'Tên chỉ tiêu tối thiểu 2 ký tự.';
    }
    const pNum = Number(tg.planNumeric.replace(',', '.'));
    const aNum = Number(tg.actualNumeric.replace(',', '.'));
    if (tg.planNumeric.trim() && (!Number.isFinite(pNum) || pNum < 0)) {
      rowErr.planNumeric = 'Giá trị kế hoạch phải là số >= 0.';
    }
    if (tg.actualNumeric.trim() && (!Number.isFinite(aNum) || aNum < 0)) {
      rowErr.actualNumeric = 'Giá trị đạt phải là số >= 0.';
    }
    if (Object.keys(rowErr).length > 0) {
      errors[tg.draftId] = rowErr;
    }
  }
  return errors;
}

export function buildTaskPayloadFromDraft(
  draft: ExtractedTaskDraft
): Omit<TaskItem, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'> {
  return {
    code: draft.code.trim(),
    title: draft.title.trim(),
    source: draft.source.trim(),
    documentRef: draft.documentRef.trim(),
    attachmentName: draft.attachmentName.trim(),
    field: draft.field.trim(),
    unitId: draft.unitId.trim(),
    leadUnit: draft.leadUnit.trim(),
    unitCategory: draft.unitCategory,
    assigneeUid: draft.assigneeUid.trim(),
    assigneeName: draft.assigneeName.trim(),
    coordinatingUnits: draft.coordinatingUnits.trim(),
    focalAgency: draft.focalAgency.trim(),
    primaryLeader: draft.primaryLeader.trim(),
    leaderRole: draft.leaderRole.trim() || LEADER_ROLES[0],
    secondaryLeaders: draft.secondaryLeaders.trim(),
    weight: Math.max(1, Math.min(3, Math.round(draft.weight || 1))),
    deadline: draft.deadline.trim(),
    completedDate: '',
    status: 'in_progress',
    progress: 0,
    resultSummary: draft.resultSummary.trim(),
  };
}

export function buildTargetPayloadFromDraft(
  draft: ExtractedTargetDraft,
  orderIndex: number
): Omit<TargetItem, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'> {
  const periodType = normalizeTargetPeriodType(draft.periodType);
  const periodLabel = normalizeTargetPeriodLabel(periodType, draft.periodLabel);
  return {
    category: draft.category,
    periodType,
    periodLabel: periodLabel.slice(0, 80),
    sourceDocument: (draft.sourceDocument || '').trim().slice(0, 200),
    orderIndex: Math.max(1, Math.min(500, Math.round(orderIndex || 1))),
    name: draft.name.trim().slice(0, 300),
    unit: draft.unit.trim().slice(0, 100),
    planValue: draft.planValue.trim().slice(0, 200),
    actualValue: draft.actualValue.trim().slice(0, 200),
    planNumeric: Math.max(0, Number(draft.planNumeric.replace(',', '.')) || 0),
    actualNumeric: Math.max(0, Number(draft.actualNumeric.replace(',', '.')) || 0),
    unitId: draft.unitId.trim(),
    leadUnit: draft.leadUnit.trim().slice(0, 160),
    note: draft.note.trim().slice(0, 500),
  };
}

const STOPWORDS = new Set([
  'va',
  'cac',
  'cho',
  'cua',
  'tai',
  'tren',
  'trong',
  'theo',
  've',
  'voi',
  'de',
  'giao',
  'chu',
  'tri',
  'phoi',
  'hop',
  'thuc',
  'hien',
  'cong',
  'tac',
  'nhiem',
  'vu',
  'bao',
  'cao',
  'xa',
  'don',
  'vi',
]);

function tokenizeMeaningful(text: string): Set<string> {
  const norm = normalizeVietnameseKey(text);
  const tokens = norm.split(' ').filter((w) => w.length >= 2 && !STOPWORDS.has(w));
  return new Set(tokens.length > 0 ? tokens : norm.split(' ').filter(Boolean));
}

function computeTokenSimilarity(a: string, b: string): number {
  const normA = normalizeVietnameseKey(a);
  const normB = normalizeVietnameseKey(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;
  if (normA.length >= 16 && normB.length >= 16 && (normA.includes(normB) || normB.includes(normA))) {
    return 0.9;
  }

  const setA = tokenizeMeaningful(a);
  const setB = tokenizeMeaningful(b);
  if (setA.size === 0 || setB.size === 0) return 0;

  let overlap = 0;
  for (const token of setA) {
    if (setB.has(token)) overlap += 1;
  }
  const union = setA.size + setB.size - overlap;
  const jaccard = union > 0 ? overlap / union : 0;
  const containment = overlap / Math.min(setA.size, setB.size);
  return Math.max(jaccard, containment * 0.85);
}

export function findPotentialDuplicateTasks(
  draft: Pick<ExtractedTaskDraft, 'title' | 'documentRef' | 'leadUnit'>,
  existingTasks: TaskItem[]
): TaskDuplicateMatch[] {
  const normDraftTitle = normalizeVietnameseKey(draft.title);
  if (normDraftTitle.length < 6) return [];

  const normDraftDoc = normalizeVietnameseKey(draft.documentRef);
  const normDraftUnit = normalizeVietnameseKey(draft.leadUnit);
  const matches: TaskDuplicateMatch[] = [];

  for (const task of existingTasks) {
    const titleScore = computeTokenSimilarity(draft.title, task.title);
    const docMatch =
      Boolean(normDraftDoc) &&
      normDraftDoc.length >= 3 &&
      normalizeVietnameseKey(task.documentRef) === normDraftDoc;
    const unitMatch =
      Boolean(normDraftUnit) &&
      normalizeVietnameseKey(task.leadUnit) === normDraftUnit;

    let combined = titleScore;
    if (docMatch && unitMatch && titleScore >= 0.3) {
      combined = Math.min(1, titleScore + 0.18);
    } else if ((docMatch || unitMatch) && titleScore >= 0.35) {
      combined = Math.min(1, titleScore + 0.08);
    }

    if (combined >= 0.5) {
      const reasons: string[] = [];
      if (docMatch) reasons.push('cùng số văn bản');
      if (unitMatch) reasons.push('cùng đơn vị chủ trì');
      if (reasons.length === 0) reasons.push('nội dung tương đồng');
      matches.push({
        taskId: task.id,
        code: task.code,
        title: task.title,
        leadUnit: task.leadUnit,
        documentRef: task.documentRef,
        similarity: Math.round(combined * 100),
        reason: reasons.join(', '),
      });
    }
  }

  return matches.sort((a, b) => b.similarity - a.similarity).slice(0, 2);
}

export function findPotentialDuplicateTargets(
  draft: Pick<ExtractedTargetDraft, 'name' | 'leadUnit'> & {
    category?: TargetCategory;
    periodType?: TargetPeriodType;
    periodLabel?: string;
  },
  existingTargets: TargetItem[]
): TargetDuplicateMatch[] {
  if (normalizeVietnameseKey(draft.name).length < 4) return [];
  const normDraftUnit = normalizeVietnameseKey(draft.leadUnit);
  const normDraftPeriodLabel = normalizeVietnameseKey(draft.periodLabel ?? '');
  const matches: TargetDuplicateMatch[] = [];

  for (const tg of existingTargets) {
    const nameScore = computeTokenSimilarity(draft.name, tg.name);
    if (nameScore < 0.35) continue;

    const unitMatch =
      Boolean(normDraftUnit) &&
      normalizeVietnameseKey(tg.leadUnit) === normDraftUnit;
    const categoryMatch = Boolean(draft.category && draft.category === tg.category);
    const samePeriodType = Boolean(draft.periodType && draft.periodType === tg.periodType);
    const diffPeriodType = Boolean(draft.periodType && draft.periodType !== tg.periodType);
    const normExistingPeriodLabel = normalizeVietnameseKey(tg.periodLabel ?? '');
    const samePeriodLabel =
      Boolean(normDraftPeriodLabel) &&
      normDraftPeriodLabel === normExistingPeriodLabel;
    const diffPeriodLabel =
      samePeriodType &&
      Boolean(normDraftPeriodLabel) &&
      Boolean(normExistingPeriodLabel) &&
      normDraftPeriodLabel !== normExistingPeriodLabel;

    if (diffPeriodType || diffPeriodLabel) {
      continue;
    }

    let combined = nameScore;
    if (samePeriodLabel) {
      combined = Math.min(1, combined + 0.1);
    } else if (samePeriodType) {
      combined = Math.min(1, combined + 0.04);
    }
    if (unitMatch && nameScore >= 0.42) {
      combined = Math.min(1, combined + 0.08);
    }
    if (categoryMatch && nameScore >= 0.45) {
      combined = Math.min(1, combined + 0.04);
    }

    if (combined >= 0.56) {
      const reasons: string[] = [];
      if (samePeriodLabel) reasons.push(`cùng mốc ${tg.periodLabel}`);
      else if (samePeriodType) reasons.push('cùng kỳ chỉ tiêu');
      if (unitMatch) reasons.push('cùng đơn vị');
      if (reasons.length === 0) reasons.push('tên chỉ tiêu tương đồng');

      matches.push({
        targetId: tg.id,
        category: tg.category,
        periodType: tg.periodType,
        periodLabel: tg.periodLabel,
        name: tg.name,
        planValue: tg.planValue,
        actualValue: tg.actualValue,
        unitId: tg.unitId,
        leadUnit: tg.leadUnit,
        similarity: Math.round(combined * 100),
        reason: reasons.join(', '),
      });
    }
  }

  return matches.sort((a, b) => b.similarity - a.similarity).slice(0, 3);
}

export function applyBulkEditToSelectedDrafts(
  drafts: ExtractedTaskDraft[],
  patch: BulkTaskPatch,
  units: UnitConfig[],
  users: UserProfileRecord[]
): ExtractedTaskDraft[] {
  const unitPool = units.filter((u) => u.active);
  const matchedUnit = patch.unitId
    ? (unitPool.find((u) => u.id === patch.unitId || u.name === patch.unitId) ??
      units.find((u) => u.id === patch.unitId || u.name === patch.unitId))
    : undefined;

  return drafts.map((d) => {
    if (!d.selected) return d;
    const next: ExtractedTaskDraft = { ...d };

    if (patch.primaryLeader) {
      next.primaryLeader = patch.primaryLeader;
    }
    if (patch.focalAgency) {
      next.focalAgency = patch.focalAgency;
    }
    if (patch.deadline) {
      next.deadline = patch.deadline;
    }
    if (
      typeof patch.weight === 'number' &&
      Number.isFinite(patch.weight) &&
      patch.weight >= 1 &&
      patch.weight <= 3
    ) {
      next.weight = Math.round(patch.weight);
    }
    if (patch.unitId && matchedUnit) {
      const isRealCatalog = units.some((u) => u.id === matchedUnit.id);
      const resolvedId = isRealCatalog ? matchedUnit.id : '';
      const assignee = resolveDefaultAssigneeForUnit(
        resolvedId,
        matchedUnit.name,
        users
      );
      next.unitId = resolvedId;
      next.leadUnit = matchedUnit.name;
      next.unitCategory = matchedUnit.category;
      next.assigneeUid = assignee.assigneeUid;
      next.assigneeName = assignee.assigneeName;
    }

    return next;
  });
}

const DRAFT_STORAGE_PREFIX = BROWSER_LOCAL_STORAGE_KEYS.aiDocDraftPrefix;
const HISTORY_STORAGE_PREFIX = BROWSER_LOCAL_STORAGE_KEYS.aiDocHistoryPrefix;

export function loadAiExtractionDraft(
  scopeKey: string
): AiExtractionDraftSnapshot | null {
  try {
    const raw = window.localStorage.getItem(`${DRAFT_STORAGE_PREFIX}${scopeKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AiExtractionDraftSnapshot;
    if (
      !parsed ||
      parsed.version !== 1 ||
      (!Array.isArray(parsed.drafts) && !Array.isArray(parsed.targetDrafts))
    ) {
      return null;
    }
    if ((parsed.drafts?.length ?? 0) === 0 && (parsed.targetDrafts?.length ?? 0) === 0) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveAiExtractionDraft(
  scopeKey: string,
  snapshot: AiExtractionDraftSnapshot
): void {
  try {
    const key = `${DRAFT_STORAGE_PREFIX}${scopeKey}`;
    if (snapshot.drafts.length === 0 && snapshot.targetDrafts.length === 0) {
      window.localStorage.removeItem(key);
      return;
    }
    const serialized = JSON.stringify(snapshot);
    const previous = window.localStorage.getItem(key);
    if (previous === serialized) {
      return;
    }
    window.localStorage.setItem(key, serialized);
  } catch {
    // Ignore storage quota or private mode restrictions
  }
}

export function clearAiExtractionDraft(scopeKey: string): void {
  try {
    window.localStorage.removeItem(`${DRAFT_STORAGE_PREFIX}${scopeKey}`);
  } catch {
    // Ignore
  }
}

export function loadAiExtractionHistory(
  scopeKey: string
): AiExtractionHistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(`${HISTORY_STORAGE_PREFIX}${scopeKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AiExtractionHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

export function appendAiExtractionHistory(
  scopeKey: string,
  entry: AiExtractionHistoryEntry,
  maxEntries = 5
): AiExtractionHistoryEntry[] {
  const existing = loadAiExtractionHistory(scopeKey).filter(
    (item) => item.id !== entry.id
  );
  const next = [entry, ...existing].slice(0, maxEntries);
  try {
    window.localStorage.setItem(
      `${HISTORY_STORAGE_PREFIX}${scopeKey}`,
      JSON.stringify(next)
    );
  } catch {
    // Ignore
  }
  return next;
}
