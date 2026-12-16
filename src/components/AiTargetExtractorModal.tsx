import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollableSegmentedTrack } from './ScrollableSegmentedTrack';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  GitCompareArrows,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  COMMUNE_UNITS,
  DEFAULT_ANNUAL_LABELS,
  DEFAULT_TERM_LABEL,
  PARTY_CELLS,
  TARGET_CATEGORY_META,
  TARGET_PERIOD_META,
  TargetCategory,
  TargetItem,
  TargetPeriodType,
  UnitConfig,
  UserProfileRecord,
} from '../types/domain';
import {
  AiDocumentExtractionResponse,
  AiExtractionMeta,
  buildTargetPayloadFromDraft,
  ExtractedTargetDraft,
  findPotentialDuplicateTargets,
  MAX_CLIENT_MULTI_FILES,
  MAX_CLIENT_TOTAL_BYTES,
  normalizeExtractedTargetsResponse,
  resolveUploadMimeType,
  validateTargetDraftList,
  validateUploadCandidate,
} from '../utils/aiTaskParser';
import {
  normalizeTargetPeriodLabel,
  TargetPeriodFilter,
} from '../utils/targetLogic';
import { computeTargetRate } from '../utils/taskLogic';
import { canEditSpecificTarget, RoleCapabilities } from '../utils/permissions';
import type { TargetReconciliationOperation } from '../types/domain';
import {
  extractTargetsWithAi,
  getSavedAiModelPreference,
  saveAiModelPreference,
  subscribeAiModelPreference,
  updateCachedAiStatus,
} from '../services/aiClient';
import {
  AI_MODEL_PREFERENCE_OPTIONS,
  type AiModelPreference,
} from '../utils/aiModelPolicy';
import { prepareFilePayloadForAi } from '../utils/imageOptimizeForAi';
import { formatUserFacingError } from '../utils/errorFormat';
import {
  advanceAiProgressStage,
  type AiAnalysisProgressState,
  createInitialAiProgressState,
  formatElapsedDuration,
  markAiProgressCompleted,
  markAiProgressFailed,
  tickAiProgressElapsed,
} from '../utils/aiAnalysisProgress';
import { AiAnalysisProgressPanel } from './AiAnalysisProgressPanel';
import { GeminiWebBridgePanel } from './GeminiWebBridgePanel';
import { parseGeminiWebOutputToResponse } from '../utils/geminiWebBridge';

interface AiTargetExtractorModalProps {
  existingTargets: TargetItem[];
  units: UnitConfig[];
  capabilities: RoleCapabilities;
  currentProfile: UserProfileRecord | null;
  referenceDateIso: string;
  initialPeriodType: TargetPeriodFilter;
  initialPeriodLabel: string;
  availablePeriodLabels: string[];
  onClose: () => void;
  onApplyReconciliation: (
    operations: TargetReconciliationOperation[]
  ) => Promise<{ createdCount: number; updatedCount: number }>;
}

interface QueuedTargetFile {
  id: string;
  file: File;
  name: string;
  size: number;
  mimeType: string;
}

type InputMode = 'file' | 'text' | 'gemini_web';
type ModalStep = 'input' | 'review';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function AiTargetExtractorModal({
  existingTargets,
  units,
  capabilities,
  currentProfile,
  referenceDateIso,
  initialPeriodType,
  initialPeriodLabel,
  availablePeriodLabels,
  onClose,
  onApplyReconciliation,
}: AiTargetExtractorModalProps) {
  const [step, setStep] = useState<ModalStep>('input');
  const [inputMode, setInputMode] = useState<InputMode>('file');
  const [queuedFiles, setQueuedFiles] = useState<QueuedTargetFile[]>([]);
  const [pastedText, setPastedText] = useState('');
  const [periodHintType, setPeriodHintType] = useState<'auto' | TargetPeriodType>(
    initialPeriodType === 'all' ? 'auto' : initialPeriodType
  );
  const [periodHintLabel, setPeriodHintLabel] = useState<string>(
    initialPeriodLabel || ''
  );
  const [extracting, setExtracting] = useState(false);
  const [analysisProgress, setAnalysisProgress] =
    useState<AiAnalysisProgressState | null>(null);
  const [applying, setApplying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedModelPref, setSelectedModelPref] = useState<AiModelPreference>(() =>
    getSavedAiModelPreference()
  );
  const [dragActive, setDragActive] = useState(false);

  const [documentRef, setDocumentRef] = useState('');
  const [documentSummary, setDocumentSummary] = useState('');
  const [extractionMeta, setExtractionMeta] = useState<AiExtractionMeta | null>(null);
  const [drafts, setDrafts] = useState<ExtractedTargetDraft[]>([]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inFlightRef = useRef(false);

  const canCreateNew = capabilities.canManageTargets;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !extracting && !applying) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, extracting, applying]);

  useEffect(() => {
    if (!extracting) return;
    const timerId = window.setInterval(() => {
      setAnalysisProgress((prev) => (prev ? tickAiProgressElapsed(prev, Date.now()) : prev));
    }, 100);
    return () => window.clearInterval(timerId);
  }, [extracting]);

  useEffect(() => {
    return subscribeAiModelPreference((nextPref) => {
      setSelectedModelPref(nextPref);
    });
  }, []);

  const unitOptions = useMemo(() => {
    const active = units.filter((u) => u.active).map((u) => ({ id: u.id, name: u.name }));
    if (active.length > 0) return active;
    return [...COMMUNE_UNITS, ...PARTY_CELLS].map((n, i) => ({ id: `def_${i}`, name: n }));
  }, [units]);

  const milestoneSuggestions = useMemo(() => {
    const set = new Set<string>([
      DEFAULT_TERM_LABEL,
      ...DEFAULT_ANNUAL_LABELS,
      ...availablePeriodLabels,
    ]);
    return Array.from(set).filter(Boolean);
  }, [availablePeriodLabels]);

  const editableExistingTargets = useMemo(
    () =>
      existingTargets.filter((item) =>
        canEditSpecificTarget(item, capabilities, currentProfile)
      ),
    [existingTargets, capabilities, currentProfile]
  );

  const existingTargetsById = useMemo(() => {
    const map = new Map<string, TargetItem>();
    for (const tg of existingTargets) {
      map.set(tg.id, tg);
    }
    return map;
  }, [existingTargets]);

  const totalQueuedBytes = useMemo(
    () => queuedFiles.reduce((acc, f) => acc + f.size, 0),
    [queuedFiles]
  );

  const handleAddFiles = (fileList: FileList | File[]) => {
    setErrorMsg(null);
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const next = [...queuedFiles];
    let runningBytes = next.reduce((acc, f) => acc + f.size, 0);

    for (const file of incoming) {
      if (next.length >= MAX_CLIENT_MULTI_FILES) {
        setErrorMsg(`Mỗi lượt bóc tách hỗ trợ tối đa ${MAX_CLIENT_MULTI_FILES} tệp.`);
        break;
      }
      const check = validateUploadCandidate({
        name: file.name,
        size: file.size,
        type: file.type,
      });
      if (!check.valid) {
        setErrorMsg(check.error || `Tệp "${file.name}" không hợp lệ.`);
        continue;
      }
      if (runningBytes + file.size > MAX_CLIENT_TOTAL_BYTES) {
        setErrorMsg('Tổng dung lượng các tệp gộp cùng lúc không vượt quá 50 MB.');
        break;
      }
      const duplicate = next.some(
        (existing) => existing.name === file.name && existing.size === file.size
      );
      if (duplicate) continue;

      runningBytes += file.size;
      next.push({
        id: `${file.name}_${file.size}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        file,
        name: file.name,
        size: file.size,
        mimeType: resolveUploadMimeType(file),
      });
    }

    setQueuedFiles(next);
  };

  const handleRemoveFile = (id: string) => {
    setQueuedFiles((prev) => prev.filter((item) => item.id !== id));
  };

  const handleExtract = async (overrideModelPref?: AiModelPreference) => {
    if (inFlightRef.current || extracting) return;
    setErrorMsg(null);

    if (inputMode === 'file' && queuedFiles.length === 0 && !pastedText.trim()) {
      setErrorMsg(
        'Vui lòng chọn ít nhất một tệp Excel, Word, PDF, ảnh bảng biểu hoặc chuyển sang dán nội dung.'
      );
      return;
    }
    if (inputMode === 'text' && pastedText.trim().length < 15) {
      setErrorMsg('Vui lòng dán nội dung Nghị quyết hoặc Báo cáo chỉ tiêu (tối thiểu 15 ký tự).');
      return;
    }

    inFlightRef.current = true;
    setExtracting(true);
    setAnalysisProgress(
      createInitialAiProgressState({
        nowMs: Date.now(),
        fileCount: inputMode === 'file' ? queuedFiles.length : 0,
        totalBytes: inputMode === 'file' ? totalQueuedBytes : 0,
        textLength: pastedText.trim().length,
        focus: 'targets',
      })
    );

    try {
      const encodedFiles: Array<{ name: string; mimeType: string; base64Data: string }> = [];
      if (inputMode === 'file' && queuedFiles.length > 0) {
        for (let i = 0; i < queuedFiles.length; i += 1) {
          const q = queuedFiles[i];
          setAnalysisProgress((prev) =>
            prev
              ? advanceAiProgressStage(
                  prev,
                  'prepare',
                  Date.now(),
                  queuedFiles.length > 1
                    ? `Đang chuẩn hóa tệp ${i + 1}/${queuedFiles.length}: ${q.name}`
                    : `Đang chuẩn hóa tệp "${q.name}"…`
                )
              : prev
          );
          const prepared = await prepareFilePayloadForAi(q.file, q.mimeType);
          encodedFiles.push({
            name: prepared.name,
            mimeType: prepared.mimeType,
            base64Data: prepared.base64Data,
          });
        }
      }

      setAnalysisProgress((prev) =>
        prev ? advanceAiProgressStage(prev, 'read', Date.now()) : prev
      );

      const existingTargetHints = existingTargets.slice(0, 40).map((tg) => ({
        name: tg.name,
        category: tg.category,
        periodType: tg.periodType,
        periodLabel: tg.periodLabel,
        leadUnit: tg.leadUnit,
      }));

      const body = await extractTargetsWithAi({
        files: encodedFiles.length > 0 ? encodedFiles : undefined,
        text: pastedText.trim() || undefined,
        preferredModel: overrideModelPref ?? selectedModelPref,
        defaultPeriodType: periodHintType,
        defaultPeriodLabel: periodHintLabel.trim() || undefined,
        existingTargetHints,
        referenceDateIso,
        unitNames: unitOptions.map((u) => u.name),
      });

      if (body.statusSnapshot) {
        updateCachedAiStatus(body.statusSnapshot);
      }

      setAnalysisProgress((prev) =>
        prev ? advanceAiProgressStage(prev, 'normalize', Date.now()) : prev
      );

      const responseData: AiDocumentExtractionResponse = {
        documentRef: body.documentRef || '',
        documentSummary: body.documentSummary || '',
        source: body.source || '',
        tasks: [],
        targets: Array.isArray(body.targets) ? body.targets : [],
        meta: body.meta,
        statusSnapshot: body.statusSnapshot,
      };

      const attachmentName =
        encodedFiles.length > 0
          ? encodedFiles.map((f) => f.name).join(', ').slice(0, 200)
          : '';

      const normalized = normalizeExtractedTargetsResponse(responseData, {
        units,
        attachmentName,
        existingTargets: canCreateNew ? existingTargets : editableExistingTargets,
        defaultPeriodType: periodHintType,
        defaultPeriodLabel: periodHintLabel.trim() || undefined,
        canCreateNew,
      });

      if (normalized.length === 0) {
        const emptyMsg =
          'AI không tìm thấy chỉ tiêu phát triển cụ thể nào trong tài liệu này. Hãy kiểm tra lại tệp hoặc thử dán bảng số liệu rõ hơn.';
        setErrorMsg(emptyMsg);
        setAnalysisProgress((prev) =>
          prev ? markAiProgressFailed(prev, Date.now(), emptyMsg) : prev
        );
        return;
      }

      setAnalysisProgress((prev) =>
        prev
          ? markAiProgressCompleted(prev, Date.now(), {
              taskCount: 0,
              targetCount: normalized.length,
            })
          : prev
      );
      await new Promise((resolve) => window.setTimeout(resolve, 360));

      setDocumentRef(responseData.documentRef || attachmentName);
      setDocumentSummary(responseData.documentSummary || '');
      setExtractionMeta(responseData.meta ?? null);
      setDrafts(normalized);
      setAnalysisProgress(null);
      setStep('review');
    } catch (err) {
      const msg = formatUserFacingError(
        err,
        'Không thể phân tích tài liệu chỉ tiêu bằng AI. Vui lòng thử lại.'
      );
      setErrorMsg(msg);
      setAnalysisProgress((prev) =>
        prev ? markAiProgressFailed(prev, Date.now(), msg) : prev
      );
    } finally {
      inFlightRef.current = false;
      setExtracting(false);
    }
  };

  const handleApplyGeminiWebOutput = (rawJsonOutput: string) => {
    setErrorMsg(null);
    try {
      const responseData = parseGeminiWebOutputToResponse(rawJsonOutput, {
        mode: 'targets_only',
        defaultPeriodType: periodHintType,
        defaultPeriodLabel: periodHintLabel.trim() || undefined,
      });
      const attachmentName =
        queuedFiles.length > 0
          ? queuedFiles.map((f) => f.name).join(', ').slice(0, 200)
          : '';
      const normalized = normalizeExtractedTargetsResponse(responseData, {
        units,
        attachmentName,
        existingTargets: canCreateNew ? existingTargets : editableExistingTargets,
        defaultPeriodType: periodHintType,
        defaultPeriodLabel: periodHintLabel.trim() || undefined,
        canCreateNew,
      });
      if (normalized.length === 0) {
        setErrorMsg(
          'Không tìm thấy chỉ tiêu hợp lệ trong kết quả JSON vừa dán. Hãy kiểm tra lại mảng "targets" từ Gemini Web.'
        );
        return;
      }
      setDocumentRef(responseData.documentRef || attachmentName);
      setDocumentSummary(responseData.documentSummary || '');
      setExtractionMeta(responseData.meta ?? null);
      setDrafts(normalized);
      setAnalysisProgress(null);
      setStep('review');
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Không thể đọc JSON chỉ tiêu từ Gemini Web. Vui lòng dán lại đúng khối JSON trả về.'
      );
    }
  };

  const updateDraft = (
    draftId: string,
    patch: Partial<ExtractedTargetDraft>
  ) => {
    setDrafts((prev) =>
      prev.map((item) => (item.draftId === draftId ? { ...item, ...patch } : item))
    );
  };

  const handleSwitchActionMode = (
    draft: ExtractedTargetDraft,
    mode: 'create' | 'update'
  ) => {
    if (mode === 'create') {
      if (!canCreateNew) return;
      updateDraft(draft.draftId, {
        actionMode: 'create',
        matchedTargetId: '',
      });
      return;
    }

    const pool = canCreateNew ? existingTargets : editableExistingTargets;
    const matches = findPotentialDuplicateTargets(
      {
        name: draft.name,
        leadUnit: draft.leadUnit,
        category: draft.category,
        periodType: draft.periodType,
        periodLabel: draft.periodLabel,
      },
      pool
    );
    const chosenId =
      draft.matchedTargetId || matches[0]?.targetId || pool[0]?.id || '';
    const existing = existingTargetsById.get(chosenId);

    updateDraft(draft.draftId, {
      actionMode: 'update',
      matchedTargetId: chosenId,
      matchSimilarity: matches[0]?.similarity ?? draft.matchSimilarity,
      ...(existing
        ? {
            category: existing.category,
            periodType: existing.periodType,
            periodLabel: existing.periodLabel,
            unitId: existing.unitId,
            leadUnit: existing.leadUnit,
            unit: draft.unit || existing.unit,
            planValue: draft.planValue || existing.planValue,
            planNumeric:
              Number(draft.planNumeric.replace(',', '.')) > 0
                ? draft.planNumeric
                : String(existing.planNumeric),
          }
        : {}),
    });
  };

  const handleSelectMatchedTarget = (draftId: string, targetId: string) => {
    const existing = existingTargetsById.get(targetId);
    setDrafts((prev) =>
      prev.map((item) => {
        if (item.draftId !== draftId) return item;
        if (!existing) {
          return { ...item, matchedTargetId: '' };
        }
        return {
          ...item,
          actionMode: 'update',
          matchedTargetId: existing.id,
          category: existing.category,
          periodType: existing.periodType,
          periodLabel: existing.periodLabel,
          unitId: existing.unitId,
          leadUnit: existing.leadUnit,
          unit: item.unit || existing.unit,
          planValue: item.planValue || existing.planValue,
          planNumeric:
            Number(item.planNumeric.replace(',', '.')) > 0
              ? item.planNumeric
              : String(existing.planNumeric),
        };
      })
    );
  };

  const handleApplySharedSourceDoc = () => {
    const clean = documentRef.trim().slice(0, 200);
    setDrafts((prev) => prev.map((d) => ({ ...d, sourceDocument: clean })));
  };

  const draftErrors = useMemo(() => validateTargetDraftList(drafts), [drafts]);

  const actionableSummary = useMemo(() => {
    let selectedTotal = 0;
    let updateCount = 0;
    let createCount = 0;
    let invalidCount = 0;

    for (const d of drafts) {
      if (!d.selected) continue;
      selectedTotal += 1;
      if (draftErrors[d.draftId]) {
        invalidCount += 1;
        continue;
      }
      if (d.actionMode === 'update') {
        const target = existingTargetsById.get(d.matchedTargetId);
        if (!target || !canEditSpecificTarget(target, capabilities, currentProfile)) {
          invalidCount += 1;
        } else {
          updateCount += 1;
        }
      } else {
        if (!canCreateNew) {
          invalidCount += 1;
        } else {
          createCount += 1;
        }
      }
    }

    return { selectedTotal, updateCount, createCount, invalidCount };
  }, [drafts, draftErrors, existingTargetsById, capabilities, currentProfile, canCreateNew]);

  const handleApply = async () => {
    if (applying || actionableSummary.selectedTotal === 0) return;
    if (actionableSummary.invalidCount > 0) {
      setErrorMsg(
        'Vui lòng kiểm tra lại các chỉ tiêu đang chọn (đảm bảo tên hợp lệ, giá trị số >= 0 và chọn đúng chỉ tiêu cần cập nhật).'
      );
      return;
    }

    setErrorMsg(null);
    setApplying(true);

    try {
      const categoryMaxOrder = new Map<TargetCategory, number>();
      for (const tg of existingTargets) {
        const cur = categoryMaxOrder.get(tg.category) ?? 0;
        if (tg.orderIndex > cur) categoryMaxOrder.set(tg.category, tg.orderIndex);
      }

      const operations: TargetReconciliationOperation[] = [];
      for (const d of drafts) {
        if (!d.selected) continue;
        if (d.actionMode === 'update' && d.matchedTargetId) {
          const existing = existingTargetsById.get(d.matchedTargetId);
          if (!existing) continue;
          const payload = buildTargetPayloadFromDraft(d, existing.orderIndex);
          operations.push({
            action: 'update',
            existingId: existing.id,
            existingTarget: existing,
            payload: {
              ...payload,
              // When updating, keep existing name/plan if user left them blank
              name: payload.name || existing.name,
              unit: payload.unit || existing.unit,
              planValue: payload.planValue || existing.planValue,
              planNumeric: payload.planNumeric > 0 ? payload.planNumeric : existing.planNumeric,
              sourceDocument: payload.sourceDocument || existing.sourceDocument,
            },
          });
        } else if (canCreateNew) {
          const nextOrder = (categoryMaxOrder.get(d.category) ?? 0) + 1;
          categoryMaxOrder.set(d.category, nextOrder);
          operations.push({
            action: 'create',
            payload: buildTargetPayloadFromDraft(d, nextOrder),
          });
        }
      }

      if (operations.length === 0) {
        setErrorMsg('Không có chỉ tiêu hợp lệ nào để áp dụng.');
        return;
      }

      await onApplyReconciliation(operations);
      onClose();
    } catch (err) {
      setErrorMsg(
        formatUserFacingError(
          err,
          'Không thể áp dụng danh sách chỉ tiêu đã bóc tách. Vui lòng thử lại.'
        )
      );
    } finally {
      setApplying(false);
    }
  };

  const targetPoolForSelect = canCreateNew ? existingTargets : editableExistingTargets;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-5 bg-[#09090B]/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-target-modal-title"
    >
      <div
        className="fixed inset-0"
        onClick={() => {
          if (!extracting && !applying) onClose();
        }}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-5xl h-[94dvh] sm:h-auto sm:max-h-[92vh] flex flex-col modal-panel rounded-t-3xl sm:rounded-[1.125rem] mobile-sheet-enter sm:animate-none overflow-hidden">
        {/* Institutional Crimson-Gold Accent Strip */}
        <div className="h-1.5 bg-gradient-to-r from-[#991B1B] via-[#DC2626] to-[#D97706] shrink-0" />
        <div className="sm:hidden flex justify-center pt-2 pb-0.5 shrink-0" aria-hidden="true">
          <span className="w-10 h-1 rounded-full bg-[#CBD5E1]" />
        </div>

        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-[#D8E0EA] bg-white/75 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#991B1B] shrink-0" aria-hidden="true" />
              <h2
                id="ai-target-modal-title"
                className="text-base sm:text-lg font-extrabold tracking-tight text-[#09090B] leading-snug"
              >
                Bóc tách &amp; đối chiếu chỉ tiêu phát triển bằng AI
              </h2>
            </div>
            <p className="hidden sm:block text-[13px] font-medium text-[#475569] mt-0.5">
              Đọc Nghị quyết, báo cáo, bảng tính Excel (.xlsx, .xls, .csv), Word (.docx), PDF hoặc ảnh chụp — tự động đối chiếu để cập nhật kết quả hoặc thêm chỉ tiêu mới.
            </p>
          </div>
          <button
            type="button"
            disabled={extracting || applying}
            onClick={onClose}
            aria-label="Đóng hộp thoại bóc tách chỉ tiêu AI"
            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center text-[#1E293B] hover:text-[#09090B] hover:bg-[#E2E8F0] rounded-xl cursor-pointer disabled:opacity-40 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-6 overflow-y-auto modern-scroll flex-1 space-y-4 sm:space-y-5 bg-transparent">
          {errorMsg && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[13px] font-semibold text-[#991B1B] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{errorMsg}</span>
              </div>
              {step === 'input' && inputMode !== 'gemini_web' && (
                <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-center">
                  {selectedModelPref !== 'gemini-3.5-flash-lite' &&
                    (queuedFiles.length > 0 || pastedText.trim().length >= 15) && (
                      <button
                        type="button"
                        disabled={extracting}
                        onClick={() => {
                          const saved = saveAiModelPreference('gemini-3.5-flash-lite');
                          setSelectedModelPref(saved);
                          void handleExtract('gemini-3.5-flash-lite');
                        }}
                        className="btn-3d-secondary btn-3d-sm gap-1.5 px-3 py-1.5 text-xs whitespace-nowrap"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-[#991B1B]" aria-hidden="true" />
                        <span>Thử lại bằng Flash Lite</span>
                      </button>
                    )}
                  <button
                    type="button"
                    onClick={() => {
                      setInputMode('gemini_web');
                      setErrorMsg(null);
                    }}
                    className="btn-3d-outline-crimson btn-3d-sm gap-1.5 px-3 py-1.5 text-xs whitespace-nowrap"
                  >
                    <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Dùng Gemini Web (0 Key)</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {!canCreateNew && (
            <div className="px-4 py-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-[13px] text-[#334155]">
              <strong className="text-[#09090B]">Chế độ cán bộ đơn vị:</strong> AI sẽ tự động đối chiếu số liệu từ báo cáo để{' '}
              <strong className="text-[#09090B]">cập nhật kết quả thực hiện</strong> cho các chỉ tiêu thuộc đơn vị bạn phụ trách. Việc thêm mới chỉ tiêu cần quyền Quản trị viên.
            </div>
          )}

          {step === 'input' ? (
            <div className="space-y-5">
              {analysisProgress && (
                <AiAnalysisProgressPanel progress={analysisProgress} />
              )}

              {/* Top Row: Input Mode + Quick Sample */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <ScrollableSegmentedTrack
                  activeKey={inputMode}
                  role="tablist"
                  aria-label="Chọn nguồn dữ liệu bóc tách"
                  className="segmented-3d w-fit"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={inputMode === 'file'}
                    onClick={() => setInputMode('file')}
                    className={`segmented-3d-btn inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs sm:text-[13px] whitespace-nowrap ${
                      inputMode === 'file'
                        ? 'segmented-3d-btn-active'
                        : 'segmented-3d-btn-idle'
                    }`}
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Tải tệp (Excel, Word, PDF, Ảnh)</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={inputMode === 'text'}
                    onClick={() => setInputMode('text')}
                    className={`segmented-3d-btn inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs sm:text-[13px] whitespace-nowrap ${
                      inputMode === 'text'
                        ? 'segmented-3d-btn-active'
                        : 'segmented-3d-btn-idle'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Dán nội dung Nghị quyết / Báo cáo</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={inputMode === 'gemini_web'}
                    onClick={() => setInputMode('gemini_web')}
                    className={`segmented-3d-btn inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs sm:text-[13px] whitespace-nowrap ${
                      inputMode === 'gemini_web'
                        ? 'segmented-3d-btn-active'
                        : 'segmented-3d-btn-idle'
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Gemini Web (0 Key)</span>
                  </button>
                </ScrollableSegmentedTrack>

                {inputMode !== 'gemini_web' && (
                  <select
                    aria-label="Chọn mô hình Gemini xử lý chỉ tiêu"
                    disabled={extracting}
                    value={selectedModelPref}
                    onChange={(e) => {
                      const saved = saveAiModelPreference(
                        e.target.value as AiModelPreference
                      );
                      setSelectedModelPref(saved);
                    }}
                    className="input-modern min-h-[36px] px-2.5 py-1 text-xs font-bold text-[#09090B] bg-white self-start sm:self-center"
                  >
                    {AI_MODEL_PREFERENCE_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.shortLabel}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* Period & Milestone Configuration Hint */}
              <div className="rounded-xl border border-[#DCE4EE] bg-[#FAFBFD] p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="ai-target-period-hint"
                    className="block text-[12.5px] font-bold text-[#09090B] mb-1.5"
                  >
                    Kỳ chỉ tiêu gợi ý khi bóc tách
                  </label>
                  <select
                    id="ai-target-period-hint"
                    value={periodHintType}
                    onChange={(e) => {
                      const val = e.target.value as 'auto' | TargetPeriodType;
                      setPeriodHintType(val);
                      if (val === 'term' && !periodHintLabel) {
                        setPeriodHintLabel(DEFAULT_TERM_LABEL);
                      } else if (val === 'annual' && !periodHintLabel) {
                        setPeriodHintLabel('Năm 2026');
                      } else if (val === 'auto') {
                        setPeriodHintLabel('');
                      }
                    }}
                    className="w-full px-3 py-2 text-sm input-modern font-semibold"
                  >
                    <option value="auto">Tự nhận diện theo nội dung tài liệu</option>
                    <option value="term">Chỉ tiêu nhiệm kỳ (Nghị quyết Đại hội)</option>
                    <option value="annual">Chỉ tiêu năm (Kế hoạch / Nghị quyết năm)</option>
                    <option value="adhoc">Chỉ tiêu đột xuất, phát sinh</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="ai-target-milestone-hint"
                    className="block text-[12.5px] font-bold text-[#09090B] mb-1.5"
                  >
                    Mốc nhiệm kỳ / Năm / Đợt mặc định (tuỳ chọn)
                  </label>
                  <input
                    id="ai-target-milestone-hint"
                    type="text"
                    list="ai-target-milestone-list"
                    value={periodHintLabel}
                    onChange={(e) => setPeriodHintLabel(e.target.value)}
                    placeholder="VD: Nhiệm kỳ 2025-2030, Năm 2026, Đợt cao điểm Q4/2026"
                    className="w-full px-3 py-2 text-sm input-modern placeholder:text-[#64748B]"
                  />
                  <datalist id="ai-target-milestone-list">
                    {milestoneSuggestions.map((label) => (
                      <option key={label} value={label} />
                    ))}
                  </datalist>
                </div>
              </div>

              {/* File Upload or Text Input */}
              {inputMode === 'file' ? (
                <div className="space-y-3">
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragActive(true);
                    }}
                    onDragLeave={() => setDragActive(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragActive(false);
                      if (e.dataTransfer.files) {
                        handleAddFiles(e.dataTransfer.files);
                      }
                    }}
                    onClick={() => fileInputRef.current?.click()}
                    className={`rounded-xl border-2 border-dashed p-7 text-center transition-colors cursor-pointer ${
                      dragActive
                        ? 'border-[#991B1B] bg-[#FFF8F8]'
                        : 'border-[#CBD5E1] bg-[#FAFBFD] hover:border-[#94A3B8]'
                    }`}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept=".xlsx,.xls,.csv,.docx,.pdf,.txt,.md,.png,.jpg,.jpeg,.webp"
                      onChange={(e) => {
                        if (e.target.files) {
                          handleAddFiles(e.target.files);
                          e.target.value = '';
                        }
                      }}
                      className="hidden"
                    />
                    <Upload
                      className="w-8 h-8 text-[#991B1B] mx-auto mb-2.5"
                      aria-hidden="true"
                    />
                    <div className="text-sm font-bold text-[#09090B]">
                      Kéo thả hoặc chọn tệp Nghị quyết, Báo cáo, Excel, Word
                    </div>
                    <p className="text-xs font-medium text-[#475569] mt-1">
                      Hỗ trợ .xlsx, .xls, .csv, .docx, .pdf, .txt, .png, .jpg · Tối đa {MAX_CLIENT_MULTI_FILES} tệp (25 MB/tệp, tổng ≤ 50 MB, gộp chung 1 lượt gọi Gemini tiết kiệm API)
                    </p>
                  </div>

                  {queuedFiles.length > 0 && (
                    <div className="rounded-xl border border-[#DCE4EE] divide-y divide-[#E2E8F0]">
                      <div className="px-4 py-2.5 bg-[#F8FAFC] flex items-center justify-between text-xs font-semibold text-[#475569]">
                        <span>
                          Đã chọn{' '}
                          <strong className="font-mono tabular-nums text-[#09090B]">
                            {queuedFiles.length}/{MAX_CLIENT_MULTI_FILES}
                          </strong>{' '}
                          tệp · Tổng dung lượng{' '}
                          <strong className="font-mono tabular-nums text-[#09090B]">
                            {formatBytes(totalQueuedBytes)}
                          </strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => setQueuedFiles([])}
                          className="text-[#991B1B] hover:underline font-bold cursor-pointer"
                        >
                          Xóa tất cả
                        </button>
                      </div>
                      {queuedFiles.map((item) => (
                        <div
                          key={item.id}
                          className="px-4 py-2.5 flex items-center justify-between gap-3 text-sm"
                        >
                          <div className="min-w-0 flex items-center gap-2.5">
                            <FileSpreadsheet
                              className="w-4 h-4 text-[#991B1B] shrink-0"
                              aria-hidden="true"
                            />
                            <span className="font-semibold text-[#09090B] truncate">
                              {item.name}
                            </span>
                            <span className="text-xs font-mono tabular-nums text-[#64748B] shrink-0">
                              {formatBytes(item.size)}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveFile(item.id)}
                            aria-label={`Bỏ tệp ${item.name}`}
                            className="p-1 text-[#475569] hover:text-[#991B1B] rounded-lg cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="ai-target-extra-note"
                      className="block text-[12.5px] font-bold text-[#09090B] mb-1"
                    >
                      Ghi chú hoặc đoạn văn bản bổ sung (tuỳ chọn)
                    </label>
                    <textarea
                      id="ai-target-extra-note"
                      rows={2}
                      value={pastedText}
                      onChange={(e) => setPastedText(e.target.value)}
                      placeholder="VD: Đây là báo cáo kết quả quý IV/2026 cập nhật tiến độ cho các chỉ tiêu năm 2026..."
                      className="w-full px-3 py-2 text-sm input-modern placeholder:text-[#64748B]"
                    />
                  </div>
                </div>
              ) : inputMode === 'gemini_web' ? (
                <GeminiWebBridgePanel
                  mode="targets_only"
                  includeTargets
                  files={queuedFiles.map((q) => q.file)}
                  pastedText={pastedText}
                  referenceDateIso={referenceDateIso}
                  defaultPeriodType={periodHintType}
                  defaultPeriodLabel={periodHintLabel.trim() || undefined}
                  unitNames={unitOptions.map((u) => u.name)}
                  existingTargetHints={existingTargets.slice(0, 40).map((tg) => ({
                    name: tg.name,
                    category: tg.category,
                    periodType: tg.periodType,
                    periodLabel: tg.periodLabel,
                    leadUnit: tg.leadUnit,
                  }))}
                  disabled={extracting}
                  onApplyRawResponse={handleApplyGeminiWebOutput}
                />
              ) : (
                <div>
                  <label
                    htmlFor="ai-target-paste-text"
                    className="block text-[12.5px] font-bold text-[#09090B] mb-1.5"
                  >
                    Nội dung Nghị quyết, Báo cáo chỉ tiêu hoặc bảng số liệu *
                  </label>
                  <textarea
                    id="ai-target-paste-text"
                    rows={10}
                    value={pastedText}
                    onChange={(e) => setPastedText(e.target.value)}
                    placeholder="Dán nội dung Nghị quyết Đại hội, Nghị quyết năm, báo cáo kết quả thực hiện hoặc sao chép trực tiếp bảng từ Excel / Word vào đây..."
                    className="w-full px-3.5 py-2.5 text-sm input-modern font-normal leading-relaxed placeholder:text-[#64748B]"
                  />
                  <div className="mt-1 text-xs font-medium text-[#64748B] flex justify-between">
                    <span>AI tự động phân loại 4 lĩnh vực, kỳ chỉ tiêu và đối chiếu dữ liệu sẵn có</span>
                    <span className="font-mono tabular-nums">
                      {pastedText.length.toLocaleString('vi-VN')} ký tự
                    </span>
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* STEP 2: Review & Smart Reconciliation */
            <div className="space-y-4">
              {/* Telemetry & Document Context */}
              <div className="rounded-xl border border-[#DCE4EE] bg-[#FAFBFD] p-4 space-y-3">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 text-xs font-medium text-[#475569]">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {extractionMeta?.modelUsed === 'gemini-web-manual' ? (
                      <>
                        <span className="font-bold text-[#15803D]">
                          Cầu nối Gemini Web (0 Key)
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>Đã chuẩn hóa từ kết quả JSON</span>
                      </>
                    ) : (
                      <>
                        <span className="font-bold text-[#09090B]">
                          {extractionMeta?.modelUsed || 'gemini-4-hydrogen'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className={extractionMeta?.cacheHit ? 'font-bold text-[#166534]' : 'font-semibold text-[#1E40AF]'}>
                          {extractionMeta?.cacheHit
                            ? 'Trúng bộ đệm (0 token)'
                            : `Gọi trực tiếp (${extractionMeta?.latencyMs ?? 0} ms)`}
                        </span>
                        {extractionMeta && !extractionMeta.cacheHit && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {extractionMeta.usage.totalTokens.toLocaleString('vi-VN')} tokens
                            </span>
                          </>
                        )}
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setStep('input')}
                    className="inline-flex items-center gap-1 font-bold text-[#991B1B] hover:underline cursor-pointer self-start md:self-auto"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Chọn tài liệu khác</span>
                  </button>
                </div>

                {documentSummary && (
                  <p className="text-[13px] text-[#1E293B] leading-relaxed">
                    <strong className="text-[#09090B]">Tóm tắt tài liệu:</strong> {documentSummary}
                  </p>
                )}

                <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1">
                  <label
                    htmlFor="ai-target-shared-doc"
                    className="text-xs font-bold text-[#09090B] whitespace-nowrap shrink-0"
                  >
                    Căn cứ văn bản chung:
                  </label>
                  <input
                    id="ai-target-shared-doc"
                    type="text"
                    value={documentRef}
                    onChange={(e) => setDocumentRef(e.target.value)}
                    placeholder="VD: Báo cáo số 88-BC/ĐU ngày 12/12/2026"
                    className="flex-1 px-3 py-1.5 text-xs input-modern"
                  />
                  <button
                    type="button"
                    onClick={handleApplySharedSourceDoc}
                    className="btn-3d-secondary px-3 py-1.5 text-xs whitespace-nowrap shrink-0"
                  >
                    Áp dụng tất cả
                  </button>
                </div>
              </div>

              {/* Reconciliation Counters & Selection Controls */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-1 border-b border-[#E2E8F0]">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] font-medium text-[#334155]">
                  <span>
                    Bóc tách được{' '}
                    <strong className="font-mono tabular-nums text-[#09090B]">
                      {drafts.length}
                    </strong>{' '}
                    chỉ tiêu
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#1E40AF] font-bold">
                    Cập nhật kết quả: {actionableSummary.updateCount}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#166534] font-bold">
                    Thêm mới: {actionableSummary.createCount}
                  </span>
                </div>
                <div className="flex items-center gap-3 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() =>
                      setDrafts((prev) =>
                        prev.map((d) => ({
                          ...d,
                          selected: d.actionMode === 'update' ? Boolean(d.matchedTargetId) : canCreateNew,
                        }))
                      )
                    }
                    className="text-[#991B1B] hover:underline cursor-pointer"
                  >
                    Chọn tất cả hợp lệ
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDrafts((prev) => prev.map((d) => ({ ...d, selected: false })))
                    }
                    className="text-[#475569] hover:underline cursor-pointer"
                  >
                    Bỏ chọn
                  </button>
                </div>
              </div>

              {/* Draft Cards */}
              <div className="space-y-3">
                {drafts.map((draft, idx) => {
                  const rowErr = draftErrors[draft.draftId];
                  const matchedTarget = draft.matchedTargetId
                    ? existingTargetsById.get(draft.matchedTargetId)
                    : undefined;
                  const canUpdateMatched = matchedTarget
                    ? canEditSpecificTarget(matchedTarget, capabilities, currentProfile)
                    : false;
                  const isUpdate = draft.actionMode === 'update';
                  const isDefLocked = !canCreateNew;
                  const newPlanNum = Math.max(
                    0,
                    Number(draft.planNumeric.replace(',', '.')) || 0
                  );
                  const newActualNum = Math.max(
                    0,
                    Number(draft.actualNumeric.replace(',', '.')) || 0
                  );
                  const oldRate = matchedTarget ? computeTargetRate(matchedTarget) : null;
                  const newRate = computeTargetRate({
                    planNumeric:
                      isUpdate && matchedTarget && isDefLocked
                        ? matchedTarget.planNumeric
                        : newPlanNum,
                    actualNumeric: newActualNum,
                  });

                  const selectedUnitVal = (() => {
                    const byId = unitOptions.find((u) => u.id === draft.unitId);
                    if (byId) return byId.id;
                    const byName = unitOptions.find((u) => u.name === draft.leadUnit);
                    return byName?.id ?? draft.leadUnit;
                  })();

                  return (
                    <div
                      key={draft.draftId}
                      className={`rounded-xl border p-4 space-y-3 transition-colors ${
                        draft.selected
                          ? isUpdate
                            ? 'border-[#93C5FD] bg-[#F8FBFF]'
                            : 'border-[#CBD5E1] bg-white'
                          : 'border-[#E2E8F0] bg-[#FAFBFD] opacity-70'
                      }`}
                    >
                      {/* Row Top Bar: Checkbox + Number + Reconciliation Switch */}
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={draft.selected}
                            onChange={(e) =>
                              updateDraft(draft.draftId, { selected: e.target.checked })
                            }
                            aria-label={`Chọn chỉ tiêu ${draft.name}`}
                            className="w-4 h-4 accent-[#991B1B] cursor-pointer shrink-0"
                          />
                          <span className="font-mono text-xs font-extrabold tabular-nums text-[#09090B]">
                            #{String(idx + 1).padStart(2, '0')}
                          </span>
                          <span aria-hidden="true" className="text-[#94A3B8]">·</span>
                          <span
                            className={`text-xs font-bold inline-flex items-center gap-1 ${
                              isUpdate ? 'text-[#1E40AF]' : 'text-[#166534]'
                            }`}
                          >
                            {isUpdate ? (
                              <>
                                <GitCompareArrows className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>
                                  Cập nhật chỉ tiêu có sẵn
                                  {draft.matchSimilarity > 0
                                    ? ` (khớp ${draft.matchSimilarity}%)`
                                    : ''}
                                </span>
                              </>
                            ) : (
                              <>
                                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Thêm chỉ tiêu mới</span>
                              </>
                            )}
                          </span>
                        </div>

                        {/* Action Mode Switch */}
                        <div className="flex items-center gap-2 shrink-0">
                          <div className="segmented-3d inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={targetPoolForSelect.length === 0}
                              onClick={() => handleSwitchActionMode(draft, 'update')}
                              className={`segmented-3d-btn px-2.5 py-1 text-xs whitespace-nowrap disabled:opacity-40 ${
                                isUpdate
                                  ? 'segmented-3d-btn-active'
                                  : 'segmented-3d-btn-idle'
                              }`}
                            >
                              Cập nhật có sẵn
                            </button>
                            <button
                              type="button"
                              disabled={!canCreateNew}
                              onClick={() => handleSwitchActionMode(draft, 'create')}
                              className={`segmented-3d-btn px-2.5 py-1 text-xs whitespace-nowrap disabled:opacity-40 ${
                                !isUpdate
                                  ? 'segmented-3d-btn-active'
                                  : 'segmented-3d-btn-idle'
                              }`}
                            >
                              Tạo mới
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Reconciliation Comparison Strip (when updating existing target) */}
                      {isUpdate && (
                        <div className="rounded-lg border border-[#BFDBFE] bg-white p-3 space-y-2">
                          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                            <label
                              htmlFor={`match-select-${draft.draftId}`}
                              className="text-xs font-bold text-[#1E3A8A] whitespace-nowrap shrink-0"
                            >
                              Chỉ tiêu đối chiếu:
                            </label>
                            <select
                              id={`match-select-${draft.draftId}`}
                              value={draft.matchedTargetId}
                              onChange={(e) =>
                                handleSelectMatchedTarget(draft.draftId, e.target.value)
                              }
                              className="flex-1 px-2.5 py-1.5 text-xs input-modern font-semibold"
                            >
                              <option value="">-- Chọn chỉ tiêu hiện có để cập nhật --</option>
                              {targetPoolForSelect.map((tg) => (
                                <option key={tg.id} value={tg.id}>
                                  [{tg.periodLabel} · {TARGET_CATEGORY_META[tg.category].label}] {tg.name} ({tg.leadUnit || 'Chưa gắn ĐV'})
                                </option>
                              ))}
                            </select>
                          </div>

                          {matchedTarget && (
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium text-[#334155]">
                              <span>
                                Hiện có:{' '}
                                <strong className="font-mono tabular-nums text-[#09090B]">
                                  {matchedTarget.actualValue || 'Chưa nhập'} / {matchedTarget.planValue || '—'}
                                </strong>
                                {oldRate !== null && (
                                  <span className="font-mono text-[#64748B] ml-1">
                                    ({oldRate}%)
                                  </span>
                                )}
                              </span>
                              <ArrowRight className="w-3.5 h-3.5 text-[#1E40AF] shrink-0" aria-hidden="true" />
                              <span>
                                Mới từ tài liệu:{' '}
                                <strong className="font-mono tabular-nums text-[#1E40AF]">
                                  {draft.actualValue || 'Chưa nhập'} / {draft.planValue || matchedTarget.planValue || '—'}
                                </strong>
                                {newRate !== null && (
                                  <span className="font-mono font-bold text-[#166534] ml-1">
                                    ({newRate}%)
                                  </span>
                                )}
                              </span>
                            </div>
                          )}

                          {matchedTarget && !canUpdateMatched && (
                            <p className="text-xs font-semibold text-[#991B1B]">
                              Tài khoản của bạn không có quyền cập nhật chỉ tiêu của đơn vị &ldquo;{matchedTarget.leadUnit}&rdquo;.
                            </p>
                          )}
                        </div>
                      )}

                      {!isUpdate && !canCreateNew && (
                        <p className="text-xs font-semibold text-[#92400E]">
                          Chỉ tiêu mới này cần Quản trị viên phê duyệt tạo mới. Bạn có thể chuyển sang &ldquo;Cập nhật có sẵn&rdquo; nếu trùng với chỉ tiêu đơn vị mình.
                        </p>
                      )}

                      {/* Editable Fields Grid */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                        <div className="sm:col-span-2">
                          <label className="block font-bold text-[#334155] mb-1">
                            Tên chỉ tiêu
                          </label>
                          <input
                            type="text"
                            disabled={isDefLocked}
                            value={draft.name}
                            onChange={(e) =>
                              updateDraft(draft.draftId, { name: e.target.value })
                            }
                            className="w-full px-2.5 py-1.5 text-xs input-modern font-semibold"
                          />
                          {rowErr?.name && (
                            <p className="mt-1 text-[11px] font-semibold text-[#991B1B]">
                              {rowErr.name}
                            </p>
                          )}
                        </div>

                        <div>
                          <label className="block font-bold text-[#334155] mb-1">
                            Lĩnh vực
                          </label>
                          <select
                            disabled={isDefLocked}
                            value={draft.category}
                            onChange={(e) =>
                              updateDraft(draft.draftId, {
                                category: e.target.value as TargetCategory,
                              })
                            }
                            className="w-full px-2.5 py-1.5 text-xs input-modern font-semibold"
                          >
                            {(
                              Object.keys(TARGET_CATEGORY_META) as TargetCategory[]
                            ).map((cat) => (
                              <option key={cat} value={cat}>
                                {TARGET_CATEGORY_META[cat].label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block font-bold text-[#334155] mb-1">
                            Đơn vị phụ trách
                          </label>
                          <select
                            disabled={isDefLocked}
                            value={selectedUnitVal}
                            onChange={(e) => {
                              const found = unitOptions.find(
                                (u) => u.id === e.target.value || u.name === e.target.value
                              );
                              if (found) {
                                updateDraft(draft.draftId, {
                                  unitId: units.some((u) => u.id === found.id) ? found.id : '',
                                  leadUnit: found.name,
                                });
                              }
                            }}
                            className="w-full px-2.5 py-1.5 text-xs input-modern font-semibold"
                          >
                            {!unitOptions.some((u) => u.name === draft.leadUnit) &&
                              draft.leadUnit && (
                                <option value={draft.leadUnit}>{draft.leadUnit}</option>
                              )}
                            {unitOptions.map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block font-bold text-[#334155] mb-1">
                            Kỳ chỉ tiêu
                          </label>
                          <select
                            disabled={isDefLocked}
                            value={draft.periodType}
                            onChange={(e) => {
                              const nextType = e.target.value as TargetPeriodType;
                              updateDraft(draft.draftId, {
                                periodType: nextType,
                                periodLabel: normalizeTargetPeriodLabel(nextType, ''),
                              });
                            }}
                            className="w-full px-2.5 py-1.5 text-xs input-modern font-semibold"
                          >
                            {(
                              Object.keys(TARGET_PERIOD_META) as TargetPeriodType[]
                            ).map((pt) => (
                              <option key={pt} value={pt}>
                                {TARGET_PERIOD_META[pt].label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block font-bold text-[#334155] mb-1">
                            Mốc nhiệm kỳ / Năm / Đợt
                          </label>
                          <input
                            type="text"
                            disabled={isDefLocked}
                            list="ai-target-milestone-list"
                            value={draft.periodLabel}
                            onChange={(e) =>
                              updateDraft(draft.draftId, { periodLabel: e.target.value })
                            }
                            className="w-full px-2.5 py-1.5 text-xs input-modern"
                          />
                        </div>

                        <div>
                          <label className="block font-bold text-[#334155] mb-1">
                            Đơn vị tính
                          </label>
                          <input
                            type="text"
                            disabled={isDefLocked}
                            value={draft.unit}
                            onChange={(e) =>
                              updateDraft(draft.draftId, { unit: e.target.value })
                            }
                            placeholder="%, Tỷ đồng, Ha..."
                            className="w-full px-2.5 py-1.5 text-xs input-modern"
                          />
                        </div>

                        <div>
                          <label className="block font-bold text-[#334155] mb-1">
                            Kế hoạch / Số KH
                          </label>
                          <div className="grid grid-cols-2 gap-1.5">
                            <input
                              type="text"
                              disabled={isDefLocked}
                              value={draft.planValue}
                              onChange={(e) =>
                                updateDraft(draft.draftId, { planValue: e.target.value })
                              }
                              placeholder="Hiển thị"
                              className="w-full px-2 py-1.5 text-xs input-modern font-mono"
                            />
                            <input
                              type="number"
                              step="any"
                              min={0}
                              disabled={isDefLocked}
                              value={draft.planNumeric}
                              onChange={(e) =>
                                updateDraft(draft.draftId, { planNumeric: e.target.value })
                              }
                              placeholder="Số"
                              className="w-full px-2 py-1.5 text-xs input-modern font-mono"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="block font-bold text-[#334155] mb-1">
                            Thực hiện / Số TH
                          </label>
                          <div className="grid grid-cols-2 gap-1.5">
                            <input
                              type="text"
                              value={draft.actualValue}
                              onChange={(e) =>
                                updateDraft(draft.draftId, { actualValue: e.target.value })
                              }
                              placeholder="Hiển thị"
                              className="w-full px-2 py-1.5 text-xs input-modern font-mono font-bold"
                            />
                            <input
                              type="number"
                              step="any"
                              min={0}
                              value={draft.actualNumeric}
                              onChange={(e) =>
                                updateDraft(draft.draftId, { actualNumeric: e.target.value })
                              }
                              placeholder="Số"
                              className="w-full px-2 py-1.5 text-xs input-modern font-mono font-bold"
                            />
                          </div>
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block font-bold text-[#334155] mb-1">
                            Ghi chú tiến độ
                          </label>
                          <input
                            type="text"
                            value={draft.note}
                            onChange={(e) =>
                              updateDraft(draft.draftId, { note: e.target.value })
                            }
                            placeholder="Ghi chú nguồn số liệu hoặc nhận xét tiến độ..."
                            className="w-full px-2.5 py-1.5 text-xs input-modern"
                          />
                        </div>

                        <div>
                          <label className="block font-bold text-[#334155] mb-1">
                            Căn cứ văn bản
                          </label>
                          <input
                            type="text"
                            disabled={isDefLocked}
                            value={draft.sourceDocument}
                            onChange={(e) =>
                              updateDraft(draft.draftId, { sourceDocument: e.target.value })
                            }
                            placeholder="VD: NQ 08-NQ/ĐU"
                            className="w-full px-2.5 py-1.5 text-xs input-modern"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:py-3.5 border-t border-[#D8E0EA] bg-white/85 backdrop-blur-md flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 shrink-0">
          {step === 'input' ? (
            <>
              <div className="text-xs font-medium text-[#475569]">
                {inputMode === 'gemini_web'
                  ? 'Chế độ Gemini Web: Chép lệnh → Mở Gemini Web → Dán kết quả JSON để đối chiếu chỉ tiêu.'
                  : 'Gộp nhiều tệp Excel/Word/PDF vào 1 lượt gọi Gemini duy nhất · Có bộ đệm chống trùng lặp'}
              </div>
              <div
                className={`${
                  inputMode === 'gemini_web'
                    ? 'flex items-center justify-end'
                    : 'grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2.5'
                } shrink-0 w-full sm:w-auto`}
              >
                <button
                  type="button"
                  disabled={extracting}
                  onClick={onClose}
                  className="btn-3d-secondary min-h-[44px] sm:min-h-0 px-4 py-2 text-sm whitespace-nowrap"
                >
                  Đóng
                </button>
                {inputMode !== 'gemini_web' && (
                  <button
                    type="button"
                    disabled={extracting}
                    onClick={() => void handleExtract()}
                    className="btn-3d-primary min-h-[44px] sm:min-h-0 gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 text-xs sm:text-sm whitespace-nowrap"
                  >
                    {extracting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                        <span className="truncate font-mono tabular-nums">
                          {analysisProgress
                            ? `${analysisProgress.progressPercent}% · ${formatElapsedDuration(analysisProgress.elapsedMs)}`
                            : 'Đang phân tích…'}
                        </span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span className="truncate">Phân tích chỉ tiêu</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="text-xs font-medium text-[#475569] flex items-center gap-1.5">
                {actionableSummary.invalidCount > 0 ? (
                  <>
                    <AlertCircle className="w-4 h-4 text-[#991B1B] shrink-0" aria-hidden="true" />
                    <span className="font-semibold text-[#991B1B]">
                      Có {actionableSummary.invalidCount} mục chọn chưa hợp lệ cần rà soát.
                    </span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-[#166534] shrink-0" aria-hidden="true" />
                    <span>
                      Sẵn sàng cập nhật{' '}
                      <strong className="font-mono text-[#09090B]">
                        {actionableSummary.updateCount}
                      </strong>{' '}
                      và thêm mới{' '}
                      <strong className="font-mono text-[#09090B]">
                        {actionableSummary.createCount}
                      </strong>{' '}
                      chỉ tiêu.
                    </span>
                  </>
                )}
              </div>
              <div className="grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2.5 shrink-0 w-full sm:w-auto">
                <button
                  type="button"
                  disabled={applying}
                  onClick={() => setStep('input')}
                  className="btn-3d-secondary min-h-[44px] sm:min-h-0 gap-1.5 px-3.5 py-2 text-xs sm:text-sm whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">Phân tích lại</span>
                </button>
                <button
                  type="button"
                  disabled={
                    applying ||
                    actionableSummary.selectedTotal === 0 ||
                    actionableSummary.invalidCount > 0
                  }
                  onClick={handleApply}
                  className="btn-3d-primary min-h-[44px] sm:min-h-0 gap-1.5 px-3.5 sm:px-4 py-2 text-xs sm:text-sm whitespace-nowrap"
                >
                  {applying ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                      <span className="truncate">Đang áp dụng…</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        Áp dụng {actionableSummary.selectedTotal} chỉ tiêu
                      </span>
                    </>
                  )}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
