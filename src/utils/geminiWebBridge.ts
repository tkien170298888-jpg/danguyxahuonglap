import type { TargetCategory, TargetPeriodType } from '../types/domain';
import { compactPromptText } from './aiModelPolicy';
import { parseAiExtractionJsonText } from './aiJsonParser';
import type {
  AiDocumentExtractionResponse,
  AiExtractedTargetRaw,
  AiExtractedTaskRaw,
} from './aiTaskParser';

export const GEMINI_WEB_APP_URL = 'https://gemini.google.com/app';
const MAX_GEMINI_WEB_TEXT_CHARS = 45_000;

export type GeminiWebExtractionMode = 'full' | 'targets_only';

export interface ClientFileTextExtractionResult {
  extractedText: string;
  extractedFileNames: string[];
  binaryFileNames: string[];
  warnings: string[];
}

export interface GeminiWebTargetHint {
  name: string;
  category: string;
  periodType: string;
  periodLabel: string;
  leadUnit: string;
}

export interface GeminiWebPromptInput {
  mode: GeminiWebExtractionMode;
  includeTargets?: boolean;
  referenceDateIso: string;
  pastedText?: string;
  extractedFilesText?: string;
  extractedFileNames?: string[];
  binaryFileNames?: string[];
  defaultPeriodType?: 'auto' | TargetPeriodType;
  defaultPeriodLabel?: string;
  unitNames?: string[];
  sources?: string[];
  fields?: string[];
  leaders?: string[];
  focalAgencies?: string[];
  existingTargetHints?: GeminiWebTargetHint[];
}

function getFileExtension(name: string): string {
  const parts = (name || '').trim().toLowerCase().split('.');
  return parts.length > 1 ? parts.pop() || '' : '';
}

function formatExcelWorkbookToText(
  XLSX: typeof import('xlsx'),
  workbook: import('xlsx').WorkBook,
  fileName: string
): string {
  const sheetNames = Array.isArray(workbook.SheetNames)
    ? workbook.SheetNames.slice(0, 12)
    : [];
  const sections: string[] = [];
  let totalChars = 0;

  for (const sheetName of sheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      blankrows: false,
      raw: false,
    });
    const lines: string[] = [];
    for (let r = 0; r < rows.length && lines.length < 350; r += 1) {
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
      lines.push(cells.join(' | '));
    }
    if (lines.length === 0) continue;
    const block = `[Sheet: ${sheetName} (${fileName})]\n${lines.join('\n')}`;
    if (totalChars + block.length > 28_000) {
      const remaining = Math.max(0, 28_000 - totalChars);
      if (remaining > 200) sections.push(block.slice(0, remaining));
      break;
    }
    sections.push(block);
    totalChars += block.length;
  }

  return sections.join('\n\n').trim();
}

export async function extractSingleOfficeOrPlainText(
  file: File
): Promise<{
  kind: 'text' | 'binary' | 'legacy_doc';
  text?: string;
  sectionHeader?: string;
  warning?: string;
}> {
  const ext = getFileExtension(file.name);
  const mime = (file.type || '').toLowerCase();

  if (ext === 'doc' || mime === 'application/msword') {
    return {
      kind: 'legacy_doc',
      warning: `Tệp "${file.name}" định dạng .doc cũ chưa thể tự tách chữ; hãy đính kèm trực tiếp lên Gemini Web hoặc lưu sang .docx/.pdf.`,
    };
  }

  if (ext === 'txt' || ext === 'md' || mime === 'text/plain' || mime === 'text/markdown') {
    const txt = compactPromptText((await file.text()).replace(/^\uFEFF/, ''));
    if (txt) {
      return {
        kind: 'text',
        text: txt,
        sectionHeader: `NỘI DUNG TỆP`,
      };
    }
    return {
      kind: 'text',
      text: '',
      warning: `Tệp "${file.name}" không có nội dung chữ.`,
    };
  }

  if (ext === 'csv' || mime === 'text/csv') {
    const csvText = compactPromptText((await file.text()).replace(/^\uFEFF/, ''));
    if (csvText) {
      return {
        kind: 'text',
        text: csvText,
        sectionHeader: `BẢNG CSV TỆP`,
      };
    }
    return {
      kind: 'text',
      text: '',
      warning: `Tệp CSV "${file.name}" đang trống.`,
    };
  }

  if (
    ext === 'xlsx' ||
    ext === 'xls' ||
    mime.includes('spreadsheetml') ||
    mime === 'application/vnd.ms-excel'
  ) {
    try {
      const XLSX = await import('xlsx');
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array', cellDates: true, raw: false });
      const text = formatExcelWorkbookToText(XLSX, wb, file.name);
      if (text) {
        return {
          kind: 'text',
          text,
          sectionHeader: `BẢNG TÍNH TỆP`,
        };
      }
      return {
        kind: 'text',
        text: '',
        warning: `Bảng tính "${file.name}" không có dữ liệu đọc được.`,
      };
    } catch {
      return {
        kind: 'binary',
        warning: `Không thể đọc bảng tính "${file.name}" trên trình duyệt; hãy đính kèm tệp trực tiếp vào Gemini Web.`,
      };
    }
  }

  if (
    ext === 'docx' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    try {
      const mammothModule = await import('mammoth');
      const mammothApi =
        (mammothModule as unknown as {
          default?: { extractRawText: (input: { arrayBuffer: ArrayBuffer }) => Promise<{ value: string }> };
          extractRawText?: (input: { arrayBuffer: ArrayBuffer }) => Promise<{ value: string }>;
        }).default ?? mammothModule;
      const buf = await file.arrayBuffer();
      const result = await mammothApi.extractRawText({ arrayBuffer: buf });
      const docText = compactPromptText(result?.value || '');
      if (docText) {
        return {
          kind: 'text',
          text: docText,
          sectionHeader: `NỘI DUNG WORD TỆP`,
        };
      }
      return {
        kind: 'binary',
        warning: `Tệp Word "${file.name}" không có nội dung chữ (hoặc chỉ chứa ảnh scan) — hãy đính kèm trực tiếp lên Gemini Web.`,
      };
    } catch {
      return {
        kind: 'binary',
        warning: `Không thể tự đọc tệp Word "${file.name}"; hãy đính kèm trực tiếp lên Gemini Web.`,
      };
    }
  }

  return { kind: 'binary' };
}

/**
 * Extracts text from Word (.docx), Excel/CSV, and plain text files directly in the browser
 * so users can paste the generated prompt straight into Gemini Web without an API key.
 * PDF and image files are flagged in `binaryFileNames` so the user knows to attach them in chat.
 */
export async function extractClientFilesForGeminiWeb(
  files: File[]
): Promise<ClientFileTextExtractionResult> {
  const sections: string[] = [];
  const extractedFileNames: string[] = [];
  const binaryFileNames: string[] = [];
  const warnings: string[] = [];

  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    const outcome = await extractSingleOfficeOrPlainText(file);
    if (outcome.warning) {
      warnings.push(outcome.warning);
    }
    if (outcome.kind === 'text') {
      if (outcome.text) {
        sections.push(
          `--- ${outcome.sectionHeader || 'NỘI DUNG TỆP'} ${i + 1}: ${file.name} ---\n${outcome.text}`
        );
        extractedFileNames.push(file.name);
      }
      continue;
    }
    binaryFileNames.push(file.name);
  }

  return {
    extractedText: sections.join('\n\n').slice(0, MAX_GEMINI_WEB_TEXT_CHARS),
    extractedFileNames,
    binaryFileNames,
    warnings,
  };
}

export function buildGeminiWebExtractionPrompt(input: GeminiWebPromptInput): string {
  const isTargetsOnly = input.mode === 'targets_only';
  const includeTargets = isTargetsOnly ? true : input.includeTargets !== false;
  const cleanPasted = compactPromptText(input.pastedText || '');
  const cleanFileText = compactPromptText(input.extractedFilesText || '');
  const binaryFiles = (input.binaryFileNames || []).filter(Boolean);
  const extractedFiles = (input.extractedFileNames || []).filter(Boolean);

  const lines: string[] = [
    isTargetsOnly
      ? 'Bạn là chuyên viên tổng hợp kinh tế - xã hội và xây dựng Đảng của Văn phòng Đảng ủy xã Hướng Lập, tỉnh Quảng Trị. Hãy đọc tài liệu và bóc tách ĐẦY ĐỦ các chỉ tiêu phát triển định lượng & kết quả thực hiện.'
      : 'Bạn là chuyên viên tổng hợp Văn phòng Đảng ủy xã Hướng Lập, tỉnh Quảng Trị. Hãy đọc kỹ văn bản hành chính/Đảng và bóc tách chính xác từng đầu việc nhiệm vụ giao thực hiện.',
    `Ngày tham chiếu hiện tại: ${input.referenceDateIso}.`,
  ];

  if (binaryFiles.length > 0) {
    lines.push(
      `[TỆP ĐÍNH KÈM TRÊN GEMINI WEB]: Hãy đọc kỹ ${binaryFiles.length} tệp PDF/ảnh tôi đính kèm trong tin nhắn này (${binaryFiles.join(', ')}) và hợp nhất toàn bộ nội dung xuyên suốt giữa các trang.`
    );
  }
  if (extractedFiles.length > 0) {
    lines.push(`Tài liệu đã trích xuất nội dung văn bản: ${extractedFiles.join(', ')}.`);
  }

  if (input.defaultPeriodType && input.defaultPeriodType !== 'auto') {
    lines.push(
      `Kỳ chỉ tiêu gợi ý ưu tiên: periodType="${input.defaultPeriodType}"${input.defaultPeriodLabel ? `, periodLabel="${input.defaultPeriodLabel}"` : ''}.`
    );
  } else if (input.defaultPeriodLabel) {
    lines.push(`Mốc thời gian gợi ý mặc định: "${input.defaultPeriodLabel}".`);
  }

  if (!isTargetsOnly && input.sources?.length) {
    lines.push(`Danh sách Nguồn giao hợp lệ: ${input.sources.slice(0, 25).join(' | ')}`);
  }
  if (input.unitNames?.length) {
    lines.push(
      `Danh sách Đơn vị chủ trì / Chi bộ trực thuộc: ${input.unitNames.slice(0, 60).join(' | ')}`
    );
  }
  if (!isTargetsOnly && input.leaders?.length) {
    lines.push(`Danh sách Thường trực phụ trách: ${input.leaders.slice(0, 20).join(' | ')}`);
  }
  if (!isTargetsOnly && input.fields?.length) {
    lines.push(`Danh sách Lĩnh vực: ${input.fields.slice(0, 30).join(' | ')}`);
  }
  if (!isTargetsOnly && input.focalAgencies?.length) {
    lines.push(
      `Danh sách Cơ quan đầu mối theo dõi: ${input.focalAgencies.slice(0, 25).join(' | ')}`
    );
  }
  if (input.existingTargetHints?.length) {
    lines.push(
      `Danh sách chỉ tiêu hiện có trong hệ thống (ưu tiên giữ sát tên nếu là báo cáo cập nhật):\n${input.existingTargetHints
        .slice(0, 35)
        .map(
          (h, idx) =>
            `${idx + 1}. [${h.category} | ${h.periodType} | ${h.periodLabel}] ${h.name}${h.leadUnit ? ` (${h.leadUnit})` : ''}`
        )
        .join('\n')}`
    );
  }

  if (cleanFileText) {
    lines.push(cleanFileText.slice(0, MAX_GEMINI_WEB_TEXT_CHARS));
  }
  if (cleanPasted) {
    lines.push(`--- NỘI DUNG VĂN BẢN CẦN BÓC TÁCH ---\n${cleanPasted.slice(0, MAX_GEMINI_WEB_TEXT_CHARS)}`);
  }

  lines.push(
    [
      'YÊU CẦU ĐẦU RA BẮT BUỘC:',
      '- Chỉ trả về DUY NHẤT 01 khối mã JSON hợp lệ theo cấu trúc dưới đây (không bịa số liệu/nhiệm vụ ngoài tài liệu, không thêm giải thích thừa bên ngoài khối JSON).',
      '- Trường `deadline` định dạng bắt buộc `YYYY-MM-DD` (nếu không có hạn thì để `""`).',
      '- Trường `weight`: `1` (Thường xuyên), `2` (Trọng tâm), `3` (Đột xuất/Khẩn).',
      isTargetsOnly
        ? '- Để mảng `tasks` rỗng `[]`, tập trung trích xuất tối đa chỉ tiêu vào `targets`.'
        : includeTargets
          ? '- Trích xuất đầy đủ nhiệm vụ vào `tasks` và chỉ tiêu định lượng (nếu có) vào `targets`.'
          : '- Trích xuất đầy đủ nhiệm vụ vào `tasks`, để mảng `targets` rỗng `[]`.',
      '- `category` của target gồm: `"kt_xh"` | `"nq_57"` | `"ket_nap"` | `"dau_tu_cong"`. `periodType` gồm: `"term"` | `"annual"` | `"adhoc"`.',
      '```json',
      JSON.stringify(
        {
          documentRef: 'Số ký hiệu và ngày văn bản (VD: 286-TB/ĐU ngày 14/12/2026)',
          documentSummary: 'Tóm tắt ngắn gọn nội dung văn bản trong 1-2 câu',
          source: 'Cơ quan ban hành / Nguồn giao',
          tasks: isTargetsOnly
            ? []
            : [
                {
                  title: 'Nội dung nhiệm vụ cụ thể',
                  leadUnit: 'Tên đơn vị chủ trì khớp danh mục',
                  coordinatingUnits: 'Đơn vị phối hợp (nếu có)',
                  focalAgency: 'Cơ quan đầu mối',
                  primaryLeader: 'Thường trực phụ trách',
                  field: 'Lĩnh vực',
                  deadline: 'YYYY-MM-DD',
                  weight: 1,
                  resultSummary: 'Sản phẩm đầu ra / ghi chú',
                },
              ],
          targets: includeTargets
            ? [
                {
                  category: 'kt_xh',
                  periodType: 'annual',
                  periodLabel: 'Năm 2026',
                  sourceDocument: 'Số ký hiệu văn bản',
                  name: 'Tên chỉ tiêu',
                  unit: '%',
                  planValue: '100%',
                  actualValue: '',
                  planNumeric: 100,
                  actualNumeric: 0,
                  leadUnit: 'Đơn vị phụ trách',
                  note: '',
                },
              ]
            : [],
        },
        null,
        2
      ),
      '```',
    ].join('\n')
  );

  return lines.join('\n\n');
}

function normalizeFlexibleDate(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const clean = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  const vnMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(clean);
  if (vnMatch) {
    const day = Number(vnMatch[1]);
    const month = Number(vnMatch[2]);
    const year = Number(vnMatch[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 2000 && year <= 2100) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  return '';
}

function parseNumericFlexible(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? raw : 0;
  }
  if (typeof raw === 'string') {
    const cleaned = raw.trim().replace(/\s+/g, '').replace(',', '.');
    const match = /-?\d+(\.\d+)?/.exec(cleaned);
    if (!match) return 0;
    const n = Number(match[0]);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  }
  return 0;
}

const VALID_CATEGORIES = new Set<TargetCategory>([
  'kt_xh',
  'nq_57',
  'ket_nap',
  'dau_tu_cong',
]);
const VALID_PERIOD_TYPES = new Set<TargetPeriodType>(['term', 'annual', 'adhoc']);

export function parseGeminiWebOutputToResponse(
  rawOutput: string,
  options?: {
    mode?: GeminiWebExtractionMode;
    defaultPeriodType?: 'auto' | TargetPeriodType;
    defaultPeriodLabel?: string;
  }
): AiDocumentExtractionResponse {
  const parsed = parseAiExtractionJsonText(rawOutput);
  const mode = options?.mode ?? 'full';

  const documentRef =
    typeof parsed.documentRef === 'string' ? parsed.documentRef.trim().slice(0, 200) : '';
  const documentSummary =
    typeof parsed.documentSummary === 'string'
      ? parsed.documentSummary.trim().slice(0, 1200)
      : '';
  const source = typeof parsed.source === 'string' ? parsed.source.trim().slice(0, 160) : '';

  const rawTasks = Array.isArray(parsed.tasks) ? parsed.tasks : [];
  const tasks: AiExtractedTaskRaw[] = [];
  if (mode !== 'targets_only') {
    for (const item of rawTasks) {
      if (!item || typeof item !== 'object') continue;
      const t = item as Record<string, unknown>;
      const title = typeof t.title === 'string' ? t.title.trim().slice(0, 1000) : '';
      if (title.length < 3) continue;
      const rawWeight = Number(t.weight);
      tasks.push({
        title,
        leadUnit: typeof t.leadUnit === 'string' ? t.leadUnit.trim().slice(0, 160) : '',
        coordinatingUnits:
          typeof t.coordinatingUnits === 'string'
            ? t.coordinatingUnits.trim().slice(0, 300)
            : '',
        focalAgency:
          typeof t.focalAgency === 'string' ? t.focalAgency.trim().slice(0, 160) : '',
        primaryLeader:
          typeof t.primaryLeader === 'string' ? t.primaryLeader.trim().slice(0, 160) : '',
        field: typeof t.field === 'string' ? t.field.trim().slice(0, 160) : '',
        deadline: normalizeFlexibleDate(t.deadline),
        weight:
          Number.isFinite(rawWeight) && rawWeight >= 1 && rawWeight <= 3
            ? Math.round(rawWeight)
            : 1,
        resultSummary:
          typeof t.resultSummary === 'string' ? t.resultSummary.trim().slice(0, 500) : '',
      });
      if (tasks.length >= 40) break;
    }
  }

  const fallbackPeriodType: TargetPeriodType =
    options?.defaultPeriodType && options.defaultPeriodType !== 'auto'
      ? options.defaultPeriodType
      : 'annual';
  const fallbackPeriodLabel = (options?.defaultPeriodLabel || '').trim().slice(0, 80);

  const rawTargets = Array.isArray(parsed.targets) ? parsed.targets : [];
  const targets: AiExtractedTargetRaw[] = [];
  for (const item of rawTargets) {
    if (!item || typeof item !== 'object') continue;
    const tg = item as Record<string, unknown>;
    const name = typeof tg.name === 'string' ? tg.name.trim().slice(0, 300) : '';
    if (name.length < 2) continue;

    const rawCat = typeof tg.category === 'string' ? tg.category.trim() : 'kt_xh';
    const category: TargetCategory = VALID_CATEGORIES.has(rawCat as TargetCategory)
      ? (rawCat as TargetCategory)
      : 'kt_xh';

    const rawPt =
      typeof tg.periodType === 'string' ? tg.periodType.trim().toLowerCase() : '';
    const periodType: TargetPeriodType = VALID_PERIOD_TYPES.has(rawPt as TargetPeriodType)
      ? (rawPt as TargetPeriodType)
      : fallbackPeriodType;

    const rawLabel =
      typeof tg.periodLabel === 'string' ? tg.periodLabel.trim().slice(0, 80) : '';
    const periodLabel =
      rawLabel ||
      (periodType === fallbackPeriodType && fallbackPeriodLabel
        ? fallbackPeriodLabel
        : periodType === 'term'
          ? 'Nhiệm kỳ 2025-2030'
          : periodType === 'adhoc'
            ? 'Đột xuất, phát sinh'
            : 'Năm 2026');

    const planValue =
      typeof tg.planValue === 'string' ? tg.planValue.trim().slice(0, 200) : '';
    const actualValue =
      typeof tg.actualValue === 'string' ? tg.actualValue.trim().slice(0, 200) : '';

    targets.push({
      category,
      periodType,
      periodLabel,
      sourceDocument:
        (typeof tg.sourceDocument === 'string'
          ? tg.sourceDocument.trim().slice(0, 200)
          : '') || documentRef,
      name,
      unit: typeof tg.unit === 'string' ? tg.unit.trim().slice(0, 100) : '',
      planValue,
      actualValue,
      planNumeric:
        tg.planNumeric !== undefined
          ? parseNumericFlexible(tg.planNumeric)
          : parseNumericFlexible(planValue),
      actualNumeric:
        tg.actualNumeric !== undefined
          ? parseNumericFlexible(tg.actualNumeric)
          : parseNumericFlexible(actualValue),
      leadUnit: typeof tg.leadUnit === 'string' ? tg.leadUnit.trim().slice(0, 160) : '',
      note: typeof tg.note === 'string' ? tg.note.trim().slice(0, 500) : '',
    });
    if (targets.length >= 60) break;
  }

  return {
    documentRef,
    documentSummary,
    source,
    tasks,
    targets,
    meta: {
      modelUsed: 'gemini-web-manual',
      cacheHit: false,
      latencyMs: 0,
      requestFingerprint: 'gemini-web',
      assignmentReason: 'Kết quả nhập từ Gemini Web (Không cần API Key)',
      usage: {
        promptTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        cachedContentTokens: 0,
      },
    },
  };
}

export function copyTextSyncWithExecCommand(text: string): boolean {
  if (!text || typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export async function copyTextToClipboardSafe(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below (useful inside restricted iframes)
  }

  return copyTextSyncWithExecCommand(text);
}
