import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollableSegmentedTrack } from './ScrollableSegmentedTrack';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  FileImage,
  FileText,
  FileUp,
  FolderCheck,
  Globe,
  Layers,
  Link2,
  Loader2,
  Plus,
  RotateCcw,
  Settings2,
  Sparkles,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import {
  COMMUNE_UNITS,
  FOCAL_AGENCIES,
  LEADER_ROLES,
  PARTY_CELLS,
  STANDING_LEADERS,
  StorageConfigRecord,
  TARGET_CATEGORY_META,
  TargetCategory,
  TargetItem,
  TASK_FIELDS,
  TASK_SOURCES,
  TaskItem,
  UnitConfig,
  UserProfileRecord,
} from '../types/domain';
import {
  AiDocumentExtractionResponse,
  AiExtractionDraftSnapshot,
  AiExtractionHistoryEntry,
  AiExtractionMeta,
  AiStatusSnapshot,
  applyBulkEditToSelectedDrafts,
  appendAiExtractionHistory,
  buildTargetPayloadFromDraft,
  buildTaskPayloadFromDraft,
  BulkTaskPatch,
  clearAiExtractionDraft,
  ExtractedTargetDraft,
  ExtractedTaskDraft,
  findPotentialDuplicateTargets,
  findPotentialDuplicateTasks,
  generateNextTaskCodes,
  isImageFileCandidate,
  loadAiExtractionDraft,
  MAX_CLIENT_MULTI_FILES,
  MAX_CLIENT_TOTAL_BYTES,
  normalizeExtractedTargetsResponse,
  normalizeExtractedTasksResponse,
  resolveDefaultAssigneeForUnit,
  resolveUploadMimeType,
  saveAiExtractionDraft,
  TargetDuplicateMatch,
  TaskDuplicateMatch,
  validateDraftList,
  validateTargetDraftList,
  validateUploadCandidate,
} from '../utils/aiTaskParser';
import { exportExtractedReviewToWord } from '../utils/exportReport';
import { formatUserFacingError } from '../utils/errorFormat';
import { deriveAiDriveArchiveStatus } from '../utils/storageConfig';
import { prepareFilePayloadForAi } from '../utils/imageOptimizeForAi';
import {
  extractTargetsWithAi,
  extractTasksWithAi,
  getSavedAiModelPreference,
  saveAiModelPreference,
  subscribeAiModelPreference,
} from '../services/aiClient';
import {
  AI_MODEL_PREFERENCE_OPTIONS,
  type AiModelPreference,
} from '../utils/aiModelPolicy';
import {
  type AiExtractionFocus,
  getAiWorkspaceFocusMeta,
  resolveEffectiveAiExtractionFocus,
} from '../utils/aiWorkspaceUi';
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

interface AiDocumentExtractorModalProps {
  open: boolean;
  initialFiles?: File[];
  initialMode?: 'upload' | 'paste' | 'gemini_web' | 'resume';
  initialFocus?: AiExtractionFocus;
  existingTasks: TaskItem[];
  existingTargets: TargetItem[];
  units: UnitConfig[];
  users: UserProfileRecord[];
  canSaveTargets: boolean;
  isAdmin?: boolean;
  isCloudActive?: boolean;
  storageConfig?: StorageConfigRecord | null;
  driveTokenReady?: boolean;
  historyScopeKey: string;
  referenceDateIso: string;
  onClose: () => void;
  onSaveTasksBatch: (
    payloads: Array<
      Omit<TaskItem, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>
    >
  ) => Promise<number>;
  onSaveTargetsBatch: (
    payloads: Array<
      Omit<TargetItem, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>
    >
  ) => Promise<number>;
  onExtractionCommitted?: (entry: AiExtractionHistoryEntry) => void;
  onGeminiStatusUpdated?: (snapshot: AiStatusSnapshot) => void;
  onArchiveSourceFiles?: (files: File[]) => Promise<void>;
  onConnectGoogleDrive?: () => Promise<boolean> | void;
  onEnableAiDriveSync?: () => Promise<void> | void;
  onOpenStorageSettings?: () => void;
}

const EMPTY_FILES: File[] = [];

const SAMPLE_OFFICIAL_DISPATCH_TEXT = `ĐẢNG ỦY XÃ HƯỚNG LẬP
Số: 286-TB/ĐU ngày 14/12/2026

THÔNG BÁO KẾT LUẬN HỘI NGHỊ BAN THƯỜNG VỤ ĐẢNG ỦY THÁNG 12/2026

1. Giao UBND xã chủ trì, phối hợp với các chi bộ thôn hoàn thành rà soát hộ nghèo, cận nghèo cuối năm 2026 và báo cáo Thường trực Đảng ủy trước ngày 25/12/2026. Mục tiêu giảm tỷ lệ hộ nghèo năm 2026 đạt 4,5%.
2. Giao Văn phòng Đảng ủy tổng hợp kế hoạch chuyển đổi số theo Nghị quyết 57, bảo đảm 100% văn bản chỉ đạo trong năm 2026 được xử lý qua hệ thống điện tử, hoàn thành trước ngày 28/12/2026.
3. Giao Ban Xây dựng Đảng hướng dẫn các chi bộ hoàn thiện hồ sơ kết nạp 12 đảng viên mới trong năm 2026, báo cáo kết quả trước ngày 30/12/2026.`;

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function AiDocumentExtractorModal({
  open,
  initialFiles = EMPTY_FILES,
  initialMode = 'upload',
  initialFocus = 'all',
  existingTasks,
  existingTargets,
  units,
  users,
  canSaveTargets,
  isAdmin = false,
  isCloudActive = false,
  storageConfig = null,
  driveTokenReady = false,
  historyScopeKey,
  referenceDateIso,
  onClose,
  onSaveTasksBatch,
  onSaveTargetsBatch,
  onExtractionCommitted,
  onGeminiStatusUpdated,
  onArchiveSourceFiles,
  onConnectGoogleDrive,
  onEnableAiDriveSync,
  onOpenStorageSettings,
}: AiDocumentExtractorModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const wasOpenRef = useRef(false);
  const inFlightExtractRef = useRef(false);

  const [step, setStep] = useState<'input' | 'review'>('input');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [extractionFocus, setExtractionFocus] = useState<AiExtractionFocus>('all');
  const [includeTargets, setIncludeTargets] = useState(true);
  const [pastedText, setPastedText] = useState('');
  const [inputMode, setInputMode] = useState<'upload' | 'paste' | 'gemini_web'>('upload');
  const [selectedModelPref, setSelectedModelPref] = useState<AiModelPreference>(() =>
    getSavedAiModelPreference()
  );
  const [isDragging, setIsDragging] = useState(false);

  const [extracting, setExtracting] = useState(false);
  const [analysisProgress, setAnalysisProgress] =
    useState<AiAnalysisProgressState | null>(null);
  const [extractionMeta, setExtractionMeta] = useState<AiExtractionMeta | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const [documentSummary, setDocumentSummary] = useState('');
  const [sharedDocumentRef, setSharedDocumentRef] = useState('');
  const [sharedSource, setSharedSource] = useState<string>(TASK_SOURCES[1]);
  const [drafts, setDrafts] = useState<ExtractedTaskDraft[]>([]);
  const [targetDrafts, setTargetDrafts] = useState<ExtractedTargetDraft[]>([]);
  const [reviewTab, setReviewTab] = useState<'tasks' | 'targets'>('tasks');

  const [validationErrors, setValidationErrors] = useState<
    Record<string, Record<string, string>>
  >({});
  const [targetValidationErrors, setTargetValidationErrors] = useState<
    Record<string, Record<string, string>>
  >({});

  const [bulkLeader, setBulkLeader] = useState('');
  const [bulkUnitId, setBulkUnitId] = useState('');
  const [bulkFocalAgency, setBulkFocalAgency] = useState('');
  const [bulkDeadline, setBulkDeadline] = useState('');
  const [bulkWeight, setBulkWeight] = useState<string>('');

  const [savingBatch, setSavingBatch] = useState(false);
  const [syncFilesToDrive, setSyncFilesToDrive] = useState(true);
  const [driveActionBusy, setDriveActionBusy] = useState<'connect' | 'enable' | null>(null);
  const [availableSavedDraft, setAvailableSavedDraft] =
    useState<AiExtractionDraftSnapshot | null>(null);

  const aiDriveStatus = useMemo(
    () =>
      deriveAiDriveArchiveStatus({
        isAdmin,
        isCloudActive,
        googleDrive: storageConfig?.googleDrive,
        hasDriveToken: driveTokenReady,
      }),
    [isAdmin, isCloudActive, storageConfig?.googleDrive, driveTokenReady]
  );

  const activeUnits = useMemo(() => units.filter((u) => u.active), [units]);

  const unitOptions = useMemo(() => {
    if (activeUnits.length > 0) return activeUnits;
    return [
      ...COMMUNE_UNITS.map((name, i) => ({
        id: `commune_${i}`,
        name,
        category: 'commune' as const,
      })),
      ...PARTY_CELLS.map((name, i) => ({
        id: `party_cell_${i}`,
        name,
        category: 'party_cell' as const,
      })),
    ];
  }, [activeUnits]);

  const focalAgencyOptions = useMemo(() => {
    const dynamic = activeUnits
      .filter((u) => u.isFocalAgency)
      .map((u) => u.name);
    return dynamic.length > 0 ? dynamic : [...FOCAL_AGENCIES];
  }, [activeUnits]);

  const existingCodes = useMemo(
    () => existingTasks.map((t) => t.code),
    [existingTasks]
  );

  const totalSelectedBytes = useMemo(
    () => selectedFiles.reduce((sum, f) => sum + f.size, 0),
    [selectedFiles]
  );

  const allFilesAreImages = useMemo(
    () => selectedFiles.length > 0 && selectedFiles.every(isImageFileCandidate),
    [selectedFiles]
  );

  const taskDuplicatesMap = useMemo(() => {
    const map: Record<string, TaskDuplicateMatch[]> = {};
    for (const d of drafts) {
      map[d.draftId] = findPotentialDuplicateTasks(d, existingTasks);
    }
    return map;
  }, [drafts, existingTasks]);

  const targetDuplicatesMap = useMemo(() => {
    const map: Record<string, TargetDuplicateMatch[]> = {};
    for (const tg of targetDrafts) {
      map[tg.draftId] = findPotentialDuplicateTargets(tg, existingTargets);
    }
    return map;
  }, [targetDrafts, existingTargets]);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    const existingDraft = loadAiExtractionDraft(historyScopeKey);
    setAvailableSavedDraft(existingDraft);
    setErrorMessage(null);
    setInfoMessage(null);
    setExtractionMeta(null);
    setValidationErrors({});
    setTargetValidationErrors({});
    setExtracting(false);
    setAnalysisProgress(null);
    setSavingBatch(false);
    setBulkLeader('');
    setBulkUnitId('');
    setBulkFocalAgency('');
    setBulkDeadline('');
    setBulkWeight('');
    const resolvedFocus = resolveEffectiveAiExtractionFocus(
      initialFocus,
      canSaveTargets
    );
    setExtractionFocus(resolvedFocus);
    setSelectedModelPref(getSavedAiModelPreference());
    setReviewTab(resolvedFocus === 'targets' ? 'targets' : 'tasks');
    setIncludeTargets(true);
    setSyncFilesToDrive(
      Boolean(
        storageConfig?.googleDrive?.enabled &&
          storageConfig?.googleDrive?.autoArchiveAiDocs
      )
    );

    if (initialMode === 'resume' && existingDraft) {
      const hasTasks = (existingDraft.drafts?.length ?? 0) > 0;
      const hasTargets = (existingDraft.targetDrafts?.length ?? 0) > 0;
      setStep('review');
      setSelectedFiles([]);
      setPastedText('');
      setDocumentSummary(existingDraft.documentSummary || '');
      setSharedDocumentRef(existingDraft.sharedDocumentRef || '');
      setSharedSource(existingDraft.sharedSource || TASK_SOURCES[1]);
      setDrafts(existingDraft.drafts || []);
      setTargetDrafts(existingDraft.targetDrafts || []);
      setReviewTab(!hasTasks && hasTargets ? 'targets' : 'tasks');
      return;
    }

    const validIncoming: File[] = [];
    const errors: string[] = [];
    for (const f of initialFiles) {
      if (validIncoming.length >= MAX_CLIENT_MULTI_FILES) {
        errors.push(`Chỉ nhận tối đa ${MAX_CLIENT_MULTI_FILES} tệp trong một lượt.`);
        break;
      }
      const check = validateUploadCandidate({
        name: f.name,
        size: f.size,
        type: f.type,
      });
      if (check.valid) {
        validIncoming.push(f);
      } else if (check.error) {
        errors.push(check.error);
      }
    }

    setStep('input');
    setSelectedFiles(validIncoming);
    setInputMode(
      initialMode === 'gemini_web'
        ? 'gemini_web'
        : validIncoming.length > 0
          ? 'upload'
          : initialMode === 'paste'
            ? 'paste'
            : 'upload'
    );
    setPastedText('');
    setDocumentSummary('');
    setSharedDocumentRef('');
    setSharedSource(TASK_SOURCES[1]);
    setDrafts([]);
    setTargetDrafts([]);
    if (errors.length > 0) {
      setErrorMessage(errors[0]);
    }
  }, [
    open,
    initialFiles,
    initialMode,
    initialFocus,
    canSaveTargets,
    historyScopeKey,
    storageConfig?.googleDrive?.enabled,
    storageConfig?.googleDrive?.autoArchiveAiDocs,
  ]);

  // Debounced auto-save review drafts into localStorage while reviewing
  useEffect(() => {
    if (!open || step !== 'review' || savingBatch) return;
    if (drafts.length === 0 && targetDrafts.length === 0) return;
    const timerId = window.setTimeout(() => {
      saveAiExtractionDraft(historyScopeKey, {
        version: 1,
        savedAtIso: new Date().toISOString(),
        documentSummary,
        sharedDocumentRef,
        sharedSource,
        drafts,
        targetDrafts,
      });
    }, 600);
    return () => window.clearTimeout(timerId);
  }, [
    open,
    step,
    savingBatch,
    historyScopeKey,
    documentSummary,
    sharedDocumentRef,
    sharedSource,
    drafts,
    targetDrafts,
  ]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !extracting && !savingBatch) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, extracting, savingBatch, onClose]);

  useEffect(() => {
    if (!open || !extracting) return;
    const timerId = window.setInterval(() => {
      setAnalysisProgress((prev) => (prev ? tickAiProgressElapsed(prev, Date.now()) : prev));
    }, 100);
    return () => window.clearInterval(timerId);
  }, [open, extracting]);

  useEffect(() => {
    return subscribeAiModelPreference((nextPref) => {
      setSelectedModelPref(nextPref);
    });
  }, []);

  if (!open) return null;

  const appendSelectedFiles = (incoming: File[]) => {
    if (incoming.length === 0) return;
    setErrorMessage(null);
    setInfoMessage(null);

    const next = [...selectedFiles];
    for (const file of incoming) {
      if (next.length >= MAX_CLIENT_MULTI_FILES) {
        setErrorMessage(
          `Mỗi lượt phân tích nhận tối đa ${MAX_CLIENT_MULTI_FILES} tệp/ảnh.`
        );
        break;
      }
      const check = validateUploadCandidate({
        name: file.name,
        size: file.size,
        type: file.type,
      });
      if (!check.valid) {
        setErrorMessage(check.error || 'Tệp không hợp lệ.');
        return;
      }
      const dup = next.some(
        (f) => f.name === file.name && f.size === file.size && f.lastModified === file.lastModified
      );
      if (!dup) {
        next.push(file);
      }
    }

    setSelectedFiles(next);
    setInputMode('upload');
  };

  const moveFileOrder = (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= selectedFiles.length) return;
    setSelectedFiles((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(targetIdx, 0, item);
      return copy;
    });
  };

  const removeFileAt = (index: number) => {
    setSelectedFiles((prev) => prev.filter((_, i) => i !== index));
    setErrorMessage(null);
  };

  const callExtractEndpoint = async (payload: {
    files?: Array<{ name: string; mimeType: string; base64Data: string }>;
    text: string;
    preferredModelOverride?: AiModelPreference;
  }): Promise<AiDocumentExtractionResponse> => {
    const modelToUse = payload.preferredModelOverride ?? selectedModelPref;
    if (extractionFocus === 'targets' && canSaveTargets) {
      return extractTargetsWithAi({
        files: payload.files,
        text: payload.text,
        preferredModel: modelToUse,
        referenceDateIso,
        unitNames: unitOptions.map((u) => u.name),
        existingTargetHints: existingTargets.slice(0, 60).map((tg) => ({
          name: tg.name,
          category: tg.category,
          periodType: tg.periodType,
          periodLabel: tg.periodLabel,
          leadUnit: tg.leadUnit,
        })),
      });
    }

    return extractTasksWithAi({
      files: payload.files,
      text: payload.text,
      preferredModel: modelToUse,
      includeTargets: canSaveTargets ? includeTargets : false,
      referenceDateIso,
      unitNames: unitOptions.map((u) => u.name),
      sources: [...TASK_SOURCES],
      fields: [...TASK_FIELDS],
      leaders: [...STANDING_LEADERS],
      focalAgencies: focalAgencyOptions,
    });
  };

  const handleRunExtraction = async (overrideModelPref?: AiModelPreference) => {
    if (inFlightExtractRef.current) return;
    setErrorMessage(null);
    setInfoMessage(null);

    if (selectedFiles.length === 0 && !pastedText.trim()) {
      setErrorMessage(
        'Vui lòng chọn tệp văn bản hoặc dán nội dung chỉ đạo trước khi phân tích.'
      );
      return;
    }

    if (selectedFiles.length > MAX_CLIENT_MULTI_FILES) {
      setErrorMessage(
        `Mỗi lượt phân tích nhận tối đa ${MAX_CLIENT_MULTI_FILES} tệp/ảnh.`
      );
      return;
    }

    if (selectedFiles.length > 0 && totalSelectedBytes > MAX_CLIENT_TOTAL_BYTES) {
      setErrorMessage(
        `Tổng dung lượng ${selectedFiles.length} tệp gộp chung vượt quá giới hạn 50 MB. Vui lòng giảm bớt tệp hoặc nén nhẹ hơn.`
      );
      return;
    }

    inFlightExtractRef.current = true;
    setExtracting(true);
    setAnalysisProgress(
      createInitialAiProgressState({
        nowMs: Date.now(),
        fileCount: selectedFiles.length,
        totalBytes: totalSelectedBytes,
        textLength: pastedText.trim().length,
        focus: extractionFocus,
      })
    );

    try {
      const filePayloads: Array<{ name: string; mimeType: string; base64Data: string }> = [];
      for (let i = 0; i < selectedFiles.length; i += 1) {
        const file = selectedFiles[i];
        setAnalysisProgress((prev) =>
          prev
            ? advanceAiProgressStage(
                prev,
                'prepare',
                Date.now(),
                selectedFiles.length > 1
                  ? `Đang chuẩn hóa tệp ${i + 1}/${selectedFiles.length}: ${file.name}`
                  : `Đang chuẩn hóa tệp "${file.name}"…`
              )
            : prev
        );
        const prepared = await prepareFilePayloadForAi(
          file,
          resolveUploadMimeType({ name: file.name, type: file.type })
        );
        filePayloads.push({
          name: prepared.name,
          mimeType: prepared.mimeType,
          base64Data: prepared.base64Data,
        });
      }

      setAnalysisProgress((prev) =>
        prev ? advanceAiProgressStage(prev, 'read', Date.now()) : prev
      );

      const json = await callExtractEndpoint({
        files: filePayloads.length > 0 ? filePayloads : undefined,
        text: pastedText.trim(),
        preferredModelOverride: overrideModelPref,
      });

      if (json.statusSnapshot) {
        onGeminiStatusUpdated?.(json.statusSnapshot);
      }

      setAnalysisProgress((prev) =>
        prev ? advanceAiProgressStage(prev, 'normalize', Date.now()) : prev
      );

      const joinedNames = selectedFiles.map((f) => f.name).join(', ');
      const normalizedTasks =
        extractionFocus === 'targets'
          ? []
          : normalizeExtractedTasksResponse(json, {
              existingCodes,
              units,
              users,
              attachmentName: joinedNames,
            });
      const normalizedTargets =
        canSaveTargets && (extractionFocus === 'targets' || includeTargets)
          ? normalizeExtractedTargetsResponse(json, {
              units,
              attachmentName: joinedNames,
            })
          : [];

      if (normalizedTasks.length === 0 && normalizedTargets.length === 0) {
        const emptyMsg =
          'AI đã đọc văn bản nhưng chưa tìm thấy nhiệm vụ hoặc chỉ tiêu cụ thể nào. Bạn có thể bổ sung thêm ngữ cảnh chỉ đạo rồi phân tích lại.';
        setErrorMessage(emptyMsg);
        setAnalysisProgress((prev) =>
          prev ? markAiProgressFailed(prev, Date.now(), emptyMsg) : prev
        );
        return;
      }

      setAnalysisProgress((prev) =>
        prev
          ? markAiProgressCompleted(prev, Date.now(), {
              taskCount: normalizedTasks.length,
              targetCount: normalizedTargets.length,
            })
          : prev
      );

      // Brief completion confirmation pause so users see 100% + item counts before entering review
      await new Promise((resolve) => window.setTimeout(resolve, 420));

      setExtractionMeta(json.meta ?? null);
      setDocumentSummary(json.documentSummary || '');
      setSharedDocumentRef(json.documentRef || '');
      setSharedSource(normalizedTasks[0]?.source || TASK_SOURCES[1]);
      setDrafts(normalizedTasks);
      setTargetDrafts(normalizedTargets);
      setValidationErrors({});
      setTargetValidationErrors({});
      setReviewTab(normalizedTasks.length > 0 ? 'tasks' : 'targets');
      setAnalysisProgress(null);
      setStep('review');
    } catch (err) {
      const msg = formatUserFacingError(
        err,
        'Không thể kết nối máy chủ phân tích AI. Vui lòng thử lại.'
      );
      setErrorMessage(msg);
      setAnalysisProgress((prev) =>
        prev ? markAiProgressFailed(prev, Date.now(), msg) : prev
      );
    } finally {
      inFlightExtractRef.current = false;
      setExtracting(false);
    }
  };

  const handleApplyGeminiWebOutput = (rawJsonOutput: string) => {
    setErrorMessage(null);
    setInfoMessage(null);
    try {
      const response = parseGeminiWebOutputToResponse(rawJsonOutput, {
        mode: extractionFocus === 'targets' && canSaveTargets ? 'targets_only' : 'full',
      });
      const joinedNames = selectedFiles.map((f) => f.name).join(', ');
      const normalizedTasks =
        extractionFocus === 'targets'
          ? []
          : normalizeExtractedTasksResponse(response, {
              existingCodes,
              units,
              users,
              attachmentName: joinedNames,
            });
      const shouldParseTargets =
        extractionFocus === 'targets' ||
        (canSaveTargets && includeTargets) ||
        (Array.isArray(response.targets) && response.targets.length > 0 && canSaveTargets);
      const normalizedTargets = shouldParseTargets
        ? normalizeExtractedTargetsResponse(response, {
            units,
            attachmentName: joinedNames,
          })
        : [];

      if (normalizedTasks.length === 0 && normalizedTargets.length === 0) {
        setErrorMessage(
          'Không tìm thấy nhiệm vụ hoặc chỉ tiêu hợp lệ trong kết quả JSON vừa dán. Hãy kiểm tra lại mảng "tasks" hoặc "targets" từ Gemini Web.'
        );
        return;
      }

      setExtractionMeta(response.meta ?? null);
      setDocumentSummary(response.documentSummary || '');
      setSharedDocumentRef(response.documentRef || '');
      setSharedSource(normalizedTasks[0]?.source || response.source || TASK_SOURCES[1]);
      setDrafts(normalizedTasks);
      setTargetDrafts(normalizedTargets);
      setValidationErrors({});
      setTargetValidationErrors({});
      setReviewTab(normalizedTasks.length > 0 ? 'tasks' : 'targets');
      setAnalysisProgress(null);
      setStep('review');
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Không thể đọc dữ liệu JSON từ Gemini Web. Vui lòng dán lại đúng khối JSON trả về.'
      );
    }
  };

  const updateDraft = (
    draftId: string,
    patch: Partial<ExtractedTaskDraft>
  ) => {
    setDrafts((prev) =>
      prev.map((item) => (item.draftId === draftId ? { ...item, ...patch } : item))
    );
    setValidationErrors((prev) => {
      if (!prev[draftId]) return prev;
      const next = { ...prev };
      delete next[draftId];
      return next;
    });
  };

  const updateTargetDraft = (
    draftId: string,
    patch: Partial<ExtractedTargetDraft>
  ) => {
    setTargetDrafts((prev) =>
      prev.map((item) => (item.draftId === draftId ? { ...item, ...patch } : item))
    );
    setTargetValidationErrors((prev) => {
      if (!prev[draftId]) return prev;
      const next = { ...prev };
      delete next[draftId];
      return next;
    });
  };

  const handleDraftUnitChange = (draftId: string, selectedNameOrId: string) => {
    const matched = unitOptions.find(
      (u) => u.id === selectedNameOrId || u.name === selectedNameOrId
    );
    if (!matched) return;
    const isRealCatalog = activeUnits.some((u) => u.id === matched.id);
    const resolvedUnitId = isRealCatalog ? matched.id : '';
    const assignee = resolveDefaultAssigneeForUnit(
      resolvedUnitId,
      matched.name,
      users
    );
    updateDraft(draftId, {
      unitId: resolvedUnitId,
      leadUnit: matched.name,
      unitCategory: matched.category,
      assigneeUid: assignee.assigneeUid,
      assigneeName: assignee.assigneeName,
    });
  };

  const handleTargetUnitChange = (draftId: string, selectedNameOrId: string) => {
    const matched = unitOptions.find(
      (u) => u.id === selectedNameOrId || u.name === selectedNameOrId
    );
    if (!matched) return;
    const isRealCatalog = activeUnits.some((u) => u.id === matched.id);
    updateTargetDraft(draftId, {
      unitId: isRealCatalog ? matched.id : '',
      leadUnit: matched.name,
    });
  };

  const handleDraftAssigneeChange = (draftId: string, nextUid: string) => {
    const found = users.find((u) => u.uid === nextUid);
    updateDraft(draftId, {
      assigneeUid: nextUid,
      assigneeName: found?.displayName ?? '',
    });
  };

  const handleSharedDocRefChange = (nextRef: string) => {
    setSharedDocumentRef(nextRef);
    setDrafts((prev) => prev.map((d) => ({ ...d, documentRef: nextRef })));
  };

  const handleSharedSourceChange = (nextSource: string) => {
    setSharedSource(nextSource);
    setDrafts((prev) => prev.map((d) => ({ ...d, source: nextSource })));
  };

  const handleAddBlankRow = () => {
    const used = [...existingCodes, ...drafts.map((d) => d.code)];
    const [nextCode] = generateNextTaskCodes(used, 1, 'NV-VB');
    const firstUnit = unitOptions[0];
    const isReal = activeUnits.some((u) => u.id === firstUnit?.id);
    const resolvedUnitId = isReal ? firstUnit.id : '';
    const assignee = resolveDefaultAssigneeForUnit(
      resolvedUnitId,
      firstUnit?.name || COMMUNE_UNITS[0],
      users
    );
    setDrafts((prev) => [
      ...prev,
      {
        draftId: `manual_${Date.now()}`,
        selected: true,
        code: nextCode,
        title: '',
        source: sharedSource,
        documentRef: sharedDocumentRef,
        attachmentName: selectedFiles.map((f) => f.name).join(', '),
        field: TASK_FIELDS[1],
        unitId: resolvedUnitId,
        leadUnit: firstUnit?.name || COMMUNE_UNITS[0],
        unitCategory: firstUnit?.category || 'commune',
        assigneeUid: assignee.assigneeUid,
        assigneeName: assignee.assigneeName,
        coordinatingUnits: '',
        focalAgency: focalAgencyOptions[0] || FOCAL_AGENCIES[0],
        primaryLeader: STANDING_LEADERS[0],
        leaderRole: LEADER_ROLES[0],
        secondaryLeaders: '',
        weight: 1,
        deadline: '',
        resultSummary: '',
      },
    ]);
  };

  const handleAddBlankTargetRow = () => {
    const firstUnit = unitOptions[0];
    const isReal = activeUnits.some((u) => u.id === firstUnit?.id);
    setTargetDrafts((prev) => [
      ...prev,
      {
        draftId: `manual_tg_${Date.now()}`,
        selected: true,
        category: 'kt_xh',
        periodType: 'annual',
        periodLabel: `Năm ${new Date().getFullYear()}`,
        sourceDocument: sharedDocumentRef || selectedFiles.map((f) => f.name).join(', '),
        name: '',
        unit: '',
        planValue: '',
        actualValue: '',
        planNumeric: '0',
        actualNumeric: '0',
        unitId: isReal ? firstUnit.id : '',
        leadUnit: firstUnit?.name || COMMUNE_UNITS[0],
        note: '',
        attachmentName: selectedFiles.map((f) => f.name).join(', '),
        actionMode: 'create',
        matchedTargetId: '',
        matchSimilarity: 0,
      },
    ]);
  };

  const handleApplyBulkEdit = () => {
    const patch: BulkTaskPatch = {};
    if (bulkLeader) patch.primaryLeader = bulkLeader;
    if (bulkUnitId) patch.unitId = bulkUnitId;
    if (bulkFocalAgency) patch.focalAgency = bulkFocalAgency;
    if (bulkDeadline) patch.deadline = bulkDeadline;
    if (bulkWeight) patch.weight = Number(bulkWeight);

    if (Object.keys(patch).length === 0) {
      setErrorMessage(
        'Vui lòng chọn ít nhất một trường (Lãnh đạo, Đơn vị, Đầu mối, Hạn xử lý hoặc Ưu tiên) để áp dụng hàng loạt.'
      );
      return;
    }

    setErrorMessage(null);
    setDrafts((prev) =>
      applyBulkEditToSelectedDrafts(prev, patch, units, users)
    );
    setInfoMessage(
      `Đã cập nhật hàng loạt cho ${selectedDrafts.length} nhiệm vụ đang chọn.`
    );
    setBulkLeader('');
    setBulkUnitId('');
    setBulkFocalAgency('');
    setBulkDeadline('');
    setBulkWeight('');
  };

  const selectedDrafts = drafts.filter((d) => d.selected);
  const selectedTargetDrafts = targetDrafts.filter((t) => t.selected);
  const duplicateTaskCount = drafts.filter(
    (d) => d.selected && (taskDuplicatesMap[d.draftId]?.length ?? 0) > 0
  ).length;

  const handleQuickExportWord = () => {
    exportExtractedReviewToWord({
      documentRef: sharedDocumentRef,
      documentSummary,
      source: sharedSource,
      referenceDateIso,
      tasks: selectedDrafts.map((d) => ({
        code: d.code,
        title: d.title,
        leadUnit: d.leadUnit,
        primaryLeader: d.primaryLeader,
        deadline: d.deadline,
        field: d.field,
        resultSummary: d.resultSummary,
      })),
      targets: selectedTargetDrafts.map((tg) => ({
        categoryLabel: TARGET_CATEGORY_META[tg.category]?.label || tg.category,
        name: tg.name,
        unit: tg.unit,
        planValue: tg.planValue,
        actualValue: tg.actualValue,
        leadUnit: tg.leadUnit,
      })),
    });
  };

  const handleSaveSelected = async () => {
    const committableTargets = canSaveTargets ? selectedTargetDrafts : [];

    if (selectedDrafts.length === 0 && committableTargets.length === 0) {
      setErrorMessage(
        canSaveTargets
          ? 'Vui lòng chọn ít nhất 1 nhiệm vụ hoặc chỉ tiêu để lưu chính thức.'
          : 'Vui lòng chọn ít nhất 1 nhiệm vụ để giao thực hiện.'
      );
      return;
    }

    const taskErrors = validateDraftList(drafts, existingCodes);
    const targetErrors = canSaveTargets
      ? validateTargetDraftList(targetDrafts)
      : {};

    if (
      Object.keys(taskErrors).length > 0 ||
      Object.keys(targetErrors).length > 0
    ) {
      setValidationErrors(taskErrors);
      setTargetValidationErrors(targetErrors);
      if (Object.keys(taskErrors).length > 0) {
        setReviewTab('tasks');
      } else {
        setReviewTab('targets');
      }
      setErrorMessage(
        'Một số dòng được chọn còn thiếu thông tin hoặc trùng mã. Vui lòng kiểm tra các ô đánh dấu đỏ bên dưới.'
      );
      return;
    }

    setErrorMessage(null);
    setSavingBatch(true);
    try {
      let savedTasksCount = 0;
      let savedTargetsCount = 0;

      if (selectedDrafts.length > 0) {
        const payloads = selectedDrafts.map(buildTaskPayloadFromDraft);
        savedTasksCount = await onSaveTasksBatch(payloads);
      }

      if (committableTargets.length > 0) {
        const baseOrder = existingTargets.length + 1;
        const targetPayloads = committableTargets.map((tg, idx) =>
          buildTargetPayloadFromDraft(tg, baseOrder + idx)
        );
        savedTargetsCount = await onSaveTargetsBatch(targetPayloads);
      }

      if (savedTasksCount > 0 || savedTargetsCount > 0) {
        clearAiExtractionDraft(historyScopeKey);
        const fileNames = Array.from(
          new Set(
            [
              ...selectedFiles.map((f) => f.name),
              ...selectedDrafts
                .map((d) => d.attachmentName)
                .filter(Boolean),
            ].filter(Boolean)
          )
        );
        const historyEntry: AiExtractionHistoryEntry = {
          id: `hist_${Date.now()}`,
          createdAtIso: new Date().toISOString(),
          documentRef: sharedDocumentRef,
          documentSummary,
          source: sharedSource,
          fileNames,
          taskCount: savedTasksCount,
          targetCount: savedTargetsCount,
          taskCodes: selectedDrafts.map((d) => d.code),
          tasksPreview: selectedDrafts.map((d) => ({
            code: d.code,
            title: d.title,
            leadUnit: d.leadUnit,
            primaryLeader: d.primaryLeader,
            deadline: d.deadline,
            field: d.field,
            resultSummary: d.resultSummary,
          })),
          meta: extractionMeta ?? undefined,
          targetsPreview: committableTargets.map((tg) => ({
            category: tg.category,
            name: tg.name,
            unit: tg.unit,
            planValue: tg.planValue,
            actualValue: tg.actualValue,
            leadUnit: tg.leadUnit,
          })),
        };
        appendAiExtractionHistory(historyScopeKey, historyEntry);
        onExtractionCommitted?.(historyEntry);
        if (
          selectedFiles.length > 0 &&
          onArchiveSourceFiles &&
          syncFilesToDrive &&
          aiDriveStatus.canSyncNow
        ) {
          await onArchiveSourceFiles(selectedFiles);
        }
        onClose();
      }
    } catch (err) {
      setErrorMessage(
        formatUserFacingError(
          err,
          'Không thể lưu các mục đã chọn. Vui lòng thử lại.'
        )
      );
    } finally {
      setSavingBatch(false);
    }
  };

  const inputClass =
    'w-full px-3 py-2 text-sm input-modern placeholder:text-[#64748B]';

  const activeFocusMeta = getAiWorkspaceFocusMeta(extractionFocus, canSaveTargets);

  const commitButtonLabel = (() => {
    const taskPart =
      selectedDrafts.length > 0 ? `${selectedDrafts.length} nhiệm vụ` : '';
    const targetPart =
      canSaveTargets && selectedTargetDrafts.length > 0
        ? `${selectedTargetDrafts.length} chỉ tiêu`
        : '';
    const joined = [taskPart, targetPart].filter(Boolean).join(' & ');
    return joined ? `Giao ${joined} đã chọn` : 'Chọn mục để lưu';
  })();

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-5 bg-[#09090B]/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-doc-extractor-title"
    >
      <div
        className="fixed inset-0"
        onClick={() => {
          if (!extracting && !savingBatch) onClose();
        }}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-5xl h-[94dvh] sm:h-auto sm:max-h-[92vh] modal-panel rounded-t-3xl sm:rounded-[1.125rem] mobile-sheet-enter sm:animate-none flex flex-col overflow-hidden">
        <span
          aria-hidden="true"
          className="h-[3.5px] w-full bg-gradient-to-r from-[#991B1B] via-[#DC2626] to-[#F59E0B] shrink-0"
        />
        <div className="sm:hidden flex justify-center pt-2 pb-0.5 shrink-0" aria-hidden="true">
          <span className="w-10 h-1 rounded-full bg-[#CBD5E1]" />
        </div>

        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-[#D8E0EA] bg-gradient-to-b from-[#FFFDFB] to-[#F8FAFC] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-start gap-2.5 sm:gap-3 min-w-0">
            <span
              aria-hidden="true"
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#FFF5F5] border border-[#F3C1C1] text-[#991B1B] flex items-center justify-center shrink-0 mt-0.5"
            >
              <Sparkles className="w-4 h-4 sm:w-5 sm:h-5" />
            </span>
            <div className="min-w-0">
              <h2
                id="ai-doc-extractor-title"
                className="text-base sm:text-lg font-extrabold tracking-tight text-[#09090B] leading-snug"
              >
                {step === 'input'
                  ? activeFocusMeta.modalTitle
                  : `Rà soát kết quả bóc tách (${selectedDrafts.length} nhiệm vụ · ${selectedTargetDrafts.length} chỉ tiêu)`}
              </h2>
              <p className="hidden sm:block text-[13px] font-medium text-[#334155] mt-0.5">
                {step === 'input'
                  ? activeFocusMeta.modalSubtitle
                  : 'Kiểm tra cảnh báo trùng lặp, chỉnh sửa hàng loạt và lưu nháp tự động trước khi giao chính thức.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={extracting || savingBatch}
            onClick={onClose}
            aria-label="Đóng cửa sổ bóc tách văn bản AI"
            className="btn-3d-secondary btn-3d-sm min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 p-2 text-[#1E293B] hover:text-[#09090B] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto modern-scroll px-4 sm:px-6 py-4 sm:py-5 space-y-4 sm:space-y-5">
          {errorMessage && (
            <div
              role="alert"
              className="px-4 py-3 rounded-xl bg-[#FEF2F2] border border-[#F5C2C2] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-[13px] font-semibold text-[#991B1B]"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{errorMessage}</span>
              </div>
              {step === 'input' && inputMode !== 'gemini_web' && (
                <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-center">
                  {selectedModelPref !== 'gemini-3.5-flash-lite' &&
                    (selectedFiles.length > 0 || pastedText.trim().length > 0) && (
                      <button
                        type="button"
                        disabled={extracting}
                        onClick={() => {
                          const saved = saveAiModelPreference('gemini-3.5-flash-lite');
                          setSelectedModelPref(saved);
                          void handleRunExtraction('gemini-3.5-flash-lite');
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
                      setErrorMessage(null);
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

          {infoMessage && (
            <div
              role="status"
              className="px-4 py-3 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] flex items-start gap-2.5 text-[13px] font-semibold text-[#166534]"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{infoMessage}</span>
            </div>
          )}

          {step === 'input' ? (
            <div className="space-y-4">
              {/* Live 4-Step AI Analysis Progress Panel */}
              {analysisProgress && (
                <AiAnalysisProgressPanel progress={analysisProgress} />
              )}

              {/* Saved Draft Quick Restore inside Input step */}
              {availableSavedDraft && (
                <div className="px-4 py-2.5 rounded-xl bg-[#FFFBEB] border border-[#F6D28B] flex flex-wrap items-center justify-between gap-2.5">
                  <div className="text-[13px] text-[#78350F]">
                    <span className="font-bold text-[#92400E]">
                      Phát hiện bản nháp tự lưu:
                    </span>{' '}
                    <span className="font-mono font-semibold tabular-nums">
                      {availableSavedDraft.drafts.length} nhiệm vụ
                    </span>
                    {availableSavedDraft.targetDrafts.length > 0 && (
                      <span className="font-mono font-semibold tabular-nums">
                        {' '}
                        · {availableSavedDraft.targetDrafts.length} chỉ tiêu
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setDocumentSummary(availableSavedDraft.documentSummary || '');
                        setSharedDocumentRef(availableSavedDraft.sharedDocumentRef || '');
                        setSharedSource(availableSavedDraft.sharedSource || TASK_SOURCES[1]);
                        setDrafts(availableSavedDraft.drafts || []);
                        setTargetDrafts(availableSavedDraft.targetDrafts || []);
                        setReviewTab(
                          (availableSavedDraft.drafts?.length ?? 0) > 0
                            ? 'tasks'
                            : 'targets'
                        );
                        setStep('review');
                      }}
                      className="btn-3d-outline-crimson btn-3d-sm gap-1.5 px-3 py-1 text-xs whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      Khôi phục bản nháp
                    </button>
                  </div>
                </div>
              )}

              {/* Mode Switcher & Focus Switcher */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <ScrollableSegmentedTrack
                    activeKey={inputMode}
                    role="group"
                    aria-label="Hình thức đưa văn bản vào"
                    className="segmented-3d w-fit"
                  >
                    <button
                      type="button"
                      aria-pressed={inputMode === 'upload'}
                      onClick={() => setInputMode('upload')}
                      className={`segmented-3d-btn px-3.5 py-1.5 text-sm whitespace-nowrap ${
                        inputMode === 'upload'
                          ? 'segmented-3d-btn-active'
                          : 'segmented-3d-btn-idle'
                      }`}
                    >
                      Tải tệp / nhiều ảnh
                    </button>
                    <button
                      type="button"
                      aria-pressed={inputMode === 'paste'}
                      onClick={() => setInputMode('paste')}
                      className={`segmented-3d-btn px-3.5 py-1.5 text-sm whitespace-nowrap ${
                        inputMode === 'paste'
                          ? 'segmented-3d-btn-active'
                          : 'segmented-3d-btn-idle'
                      }`}
                    >
                      Dán trực tiếp nội dung
                    </button>
                    <button
                      type="button"
                      aria-pressed={inputMode === 'gemini_web'}
                      onClick={() => setInputMode('gemini_web')}
                      className={`segmented-3d-btn inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm whitespace-nowrap ${
                        inputMode === 'gemini_web'
                          ? 'segmented-3d-btn-active'
                          : 'segmented-3d-btn-idle'
                      }`}
                    >
                      <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Gemini Web (0 Key)</span>
                    </button>
                  </ScrollableSegmentedTrack>

                  {canSaveTargets && (
                    <ScrollableSegmentedTrack
                      activeKey={extractionFocus}
                      role="group"
                      aria-label="Phạm vi bóc tách"
                      className="segmented-3d w-fit"
                    >
                      <button
                        type="button"
                        aria-pressed={extractionFocus === 'all'}
                        onClick={() => setExtractionFocus('all')}
                        className={`segmented-3d-btn px-3 py-1.5 text-xs whitespace-nowrap ${
                          extractionFocus === 'all'
                            ? 'segmented-3d-btn-active'
                            : 'segmented-3d-btn-idle'
                        }`}
                      >
                        Nhiệm vụ &amp; Chỉ tiêu
                      </button>
                      <button
                        type="button"
                        aria-pressed={extractionFocus === 'targets'}
                        onClick={() => setExtractionFocus('targets')}
                        className={`segmented-3d-btn px-3 py-1.5 text-xs whitespace-nowrap ${
                          extractionFocus === 'targets'
                            ? 'segmented-3d-btn-active'
                            : 'segmented-3d-btn-idle'
                        }`}
                      >
                        Chỉ tách Chỉ tiêu
                      </button>
                    </ScrollableSegmentedTrack>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {inputMode !== 'gemini_web' && (
                    <select
                      aria-label="Chọn mô hình Gemini xử lý"
                      disabled={extracting}
                      value={selectedModelPref}
                      onChange={(e) => {
                        const saved = saveAiModelPreference(
                          e.target.value as AiModelPreference
                        );
                        setSelectedModelPref(saved);
                      }}
                      className="input-modern min-h-[34px] px-2.5 py-1 text-xs font-bold text-[#09090B] bg-white"
                    >
                      {AI_MODEL_PREFERENCE_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.shortLabel}
                        </option>
                      ))}
                    </select>
                  )}
                  <span className="text-xs font-semibold text-[#475569]">
                    Tối đa {MAX_CLIENT_MULTI_FILES} tệp · 25 MB/tệp · 50 MB/lượt gộp
                  </span>
                </div>
              </div>

              {inputMode === 'upload' && (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    appendSelectedFiles(Array.from(e.dataTransfer.files || []));
                  }}
                  className={`rounded-2xl border-2 border-dashed p-5 sm:p-6 transition-colors ${
                    isDragging
                      ? 'border-[#991B1B] bg-[#FFF5F5]'
                      : selectedFiles.length > 0
                        ? 'border-[#15803D]/45 bg-[#F8FAFC]'
                        : 'border-[#CBD5E1] bg-[#F8FAFC] hover:border-[#94A3B8]'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept=".pdf,.docx,.xlsx,.xls,.csv,.txt,.md,.png,.jpg,.jpeg,.webp"
                    className="hidden"
                    onChange={(e) => {
                      appendSelectedFiles(Array.from(e.target.files || []));
                      e.target.value = '';
                    }}
                  />

                  {selectedFiles.length > 0 ? (
                    <div className="space-y-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-sm font-extrabold text-[#09090B]">
                          Danh sách tệp đã chọn ({selectedFiles.length}/{MAX_CLIENT_MULTI_FILES})
                          <span className="ml-2 font-mono text-xs font-semibold text-[#475569] tabular-nums">
                            · Tổng {formatFileSize(totalSelectedBytes)}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          {selectedFiles.length < MAX_CLIENT_MULTI_FILES && (
                            <button
                              type="button"
                              disabled={extracting}
                              onClick={() => fileInputRef.current?.click()}
                              className="btn-3d-outline-crimson btn-3d-sm gap-1 px-3 py-1.5 text-xs whitespace-nowrap"
                            >
                              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                              Thêm tệp / trang ảnh
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={extracting}
                            onClick={() => {
                              setSelectedFiles([]);
                            }}
                            className="btn-3d-secondary btn-3d-sm px-3 py-1.5 text-xs text-[#991B1B] whitespace-nowrap"
                          >
                            Xóa tất cả
                          </button>
                        </div>
                      </div>

                      {/* Multi-file list with page order controls */}
                      <div className="divide-y divide-[#E2E8F0] rounded-xl border border-[#CBD5E1] bg-white">
                        {selectedFiles.map((file, idx) => {
                          const isImg = isImageFileCandidate(file);
                          return (
                            <div
                              key={`${file.name}_${file.size}_${file.lastModified}_${idx}`}
                              className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3"
                            >
                              <div className="flex items-center gap-3 min-w-0 flex-1">
                                <span className="w-6 h-6 rounded-md bg-[#F1F5F9] border border-[#CBD5E1] font-mono text-xs font-bold text-[#09090B] flex items-center justify-center shrink-0">
                                  {idx + 1}
                                </span>
                                <span
                                  aria-hidden="true"
                                  className="w-8 h-8 rounded-lg bg-[#FFF5F5] border border-[#F3C1C1] text-[#991B1B] flex items-center justify-center shrink-0"
                                >
                                  {isImg ? (
                                    <FileImage className="w-4 h-4" />
                                  ) : (
                                    <FileText className="w-4 h-4" />
                                  )}
                                </span>
                                <div className="min-w-0">
                                  <div className="text-sm font-bold text-[#09090B] truncate">
                                    {file.name}
                                  </div>
                                  <div className="text-xs font-mono text-[#475569] tabular-nums">
                                    {formatFileSize(file.size)} ·{' '}
                                    {isImg ? 'Ảnh trang văn bản' : 'Tài liệu'}
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={extracting || idx === 0}
                                  onClick={() => moveFileOrder(idx, -1)}
                                  aria-label={`Đưa tệp ${file.name} lên trước`}
                                  className="p-1.5 rounded-lg border border-[#E2E8F0] text-[#475569] hover:text-[#09090B] disabled:opacity-40 cursor-pointer"
                                >
                                  <ArrowUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={
                                    extracting || idx === selectedFiles.length - 1
                                  }
                                  onClick={() => moveFileOrder(idx, 1)}
                                  aria-label={`Đưa tệp ${file.name} xuống sau`}
                                  className="p-1.5 rounded-lg border border-[#E2E8F0] text-[#475569] hover:text-[#09090B] disabled:opacity-40 cursor-pointer"
                                >
                                  <ArrowDown className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={extracting}
                                  onClick={() => removeFileAt(idx)}
                                  aria-label={`Bỏ tệp ${file.name}`}
                                  className="p-1.5 rounded-lg border border-[#E2E8F0] text-[#64748B] hover:text-[#991B1B] cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {selectedFiles.length >= 2 && (
                        <div className="px-3.5 py-2.5 rounded-xl bg-white border border-[#CBD5E1] flex items-start gap-2.5 text-xs text-[#334155]">
                          <Layers className="w-4 h-4 text-[#991B1B] shrink-0 mt-0.5" aria-hidden="true" />
                          <span>
                            <strong className="text-[#09090B]">
                              Gộp {selectedFiles.length} {allFilesAreImages ? 'trang ảnh' : 'tệp'} vào 1 lượt gọi Gemini duy nhất:
                            </strong>{' '}
                            Hệ thống gửi toàn bộ theo thứ tự 1 → {selectedFiles.length} trong một yêu cầu để không đứt đoạn nhiệm vụ và không lặp API.
                          </span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3 max-w-lg mx-auto text-center py-2">
                      <span className="w-12 h-12 rounded-2xl bg-white border border-[#D5DEE9] shadow-xs text-[#991B1B] inline-flex items-center justify-center">
                        <FileUp className="w-6 h-6" aria-hidden="true" />
                      </span>
                      <div>
                        <p className="text-sm font-extrabold text-[#09090B]">
                          Kéo thả 1 hoặc nhiều tệp / ảnh chụp trang văn bản vào đây
                        </p>
                        <p className="text-[13px] font-medium text-[#475569] mt-1">
                          Chấp nhận <strong className="text-[#09090B]">PDF</strong>,{' '}
                          <strong className="text-[#09090B]">Word (.docx)</strong>,{' '}
                          <strong className="text-[#09090B]">Excel (.xlsx, .xls, .csv)</strong>,{' '}
                          <strong className="text-[#09090B]">(.txt, .md)</strong> hoặc ảnh{' '}
                          <strong className="text-[#09090B]">(.png, .jpg, .webp)</strong>.
                        </p>
                      </div>
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="btn-3d-outline-crimson gap-2 px-4 py-2 text-sm whitespace-nowrap"
                        >
                          <FileUp className="w-4 h-4" aria-hidden="true" />
                          Chọn tệp hoặc nhiều ảnh
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {inputMode === 'gemini_web' ? (
                <GeminiWebBridgePanel
                  mode={extractionFocus === 'targets' && canSaveTargets ? 'targets_only' : 'full'}
                  includeTargets={canSaveTargets ? includeTargets : false}
                  files={selectedFiles}
                  pastedText={pastedText}
                  referenceDateIso={referenceDateIso}
                  unitNames={unitOptions.map((u) => u.name)}
                  sources={[...TASK_SOURCES]}
                  fields={[...TASK_FIELDS]}
                  leaders={[...STANDING_LEADERS]}
                  focalAgencies={focalAgencyOptions}
                  existingTargetHints={existingTargets.slice(0, 35).map((tg) => ({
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
                <>
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                      <label
                        htmlFor="ai-paste-content"
                        className="block text-[13px] font-bold text-[#09090B]"
                      >
                        {inputMode === 'paste'
                          ? 'Nội dung văn bản / Kết luận cuộc họp cần bóc tách *'
                          : 'Ghi chú ngữ cảnh hoặc đoạn trích chỉ đạo bổ sung (không bắt buộc)'}
                      </label>
                      {inputMode === 'paste' && (
                        <button
                          type="button"
                          disabled={extracting}
                          onClick={() => {
                            setPastedText(SAMPLE_OFFICIAL_DISPATCH_TEXT);
                            setErrorMessage(null);
                          }}
                          className="inline-flex items-center gap-1 text-xs font-bold text-[#991B1B] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Điền văn bản mẫu dùng thử</span>
                        </button>
                      )}
                    </div>
                    <textarea
                      id="ai-paste-content"
                      rows={inputMode === 'paste' ? 8 : 3}
                      disabled={extracting}
                      value={pastedText}
                      onChange={(e) => setPastedText(e.target.value)}
                      placeholder={
                        inputMode === 'paste'
                          ? activeFocusMeta.pastePlaceholder
                          : 'Ví dụ: Chỉ bóc tách các nội dung thuộc Mục II của công văn, ưu tiên hạn hoàn thành trong tháng 12/2026…'
                      }
                      className={inputClass}
                    />
                  </div>

                  {canSaveTargets && extractionFocus === 'all' && (
                    <label className="inline-flex items-center gap-2.5 text-[13px] font-semibold text-[#1E293B] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={includeTargets}
                        onChange={(e) => setIncludeTargets(e.target.checked)}
                        className="w-4 h-4 rounded border-[#64748B] text-[#991B1B] focus:ring-[#991B1B]"
                      />
                      <span>
                        Phát hiện thêm Chỉ tiêu phát triển định lượng trong văn bản (KT-XH, NQ 57, Kết nạp Đảng, Đầu tư công)
                      </span>
                    </label>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="space-y-5">
              {/* Document Summary & Batch Metadata */}
              <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#D4DDE8] space-y-4">
                {documentSummary && (
                  <div className="flex items-start gap-2.5 text-[13px] text-[#1E293B]">
                    <CheckCircle2
                      className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div>
                      <span className="font-bold text-[#09090B]">
                        Tóm tắt nội dung văn bản:{' '}
                      </span>
                      <span>{documentSummary}</span>
                    </div>
                  </div>
                )}

                {extractionMeta && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#475569] pt-1 border-t border-[#E2E8F0]">
                    {extractionMeta.modelUsed === 'gemini-web-manual' ? (
                      <>
                        <span className="font-bold text-[#09090B]">Nguồn kết quả:</span>
                        <span className="font-semibold text-[#15803D]">
                          Cầu nối Gemini Web (0 Key)
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>Đã đọc và chuẩn hóa từ phản hồi JSON</span>
                      </>
                    ) : (
                      <>
                        <span className="font-bold text-[#09090B]">Dữ liệu Gemini:</span>
                        <span className="font-mono font-semibold text-[#09090B]">
                          {extractionMeta.modelUsed}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`font-semibold ${
                            extractionMeta.cacheHit ? 'text-[#15803D]' : 'text-[#1D4ED8]'
                          }`}
                        >
                          {extractionMeta.cacheHit
                            ? 'Trúng bộ đệm (0 lượt gọi API mới)'
                            : `Gọi trực tiếp (${extractionMeta.latencyMs.toLocaleString('vi-VN')} ms)`}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          Prompt {extractionMeta.usage.promptTokens.toLocaleString('vi-VN')} / Output{' '}
                          {extractionMeta.usage.outputTokens.toLocaleString('vi-VN')} / Tổng{' '}
                          {extractionMeta.usage.totalTokens.toLocaleString('vi-VN')} tokens
                        </span>
                      </>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="ai-shared-docref"
                      className="block text-[12.5px] font-bold text-[#09090B] mb-1"
                    >
                      Số ký hiệu &amp; ngày văn bản giao (áp dụng cho cả đợt)
                    </label>
                    <input
                      id="ai-shared-docref"
                      type="text"
                      value={sharedDocumentRef}
                      onChange={(e) => handleSharedDocRefChange(e.target.value)}
                      placeholder="VD: 248-CV/ĐU ngày 29/10/2026"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="ai-shared-source"
                      className="block text-[12.5px] font-bold text-[#09090B] mb-1"
                    >
                      Nguồn giao chung
                    </label>
                    <select
                      id="ai-shared-source"
                      value={sharedSource}
                      onChange={(e) => handleSharedSourceChange(e.target.value)}
                      className={inputClass}
                    >
                      {TASK_SOURCES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {selectedFiles.length > 0 && aiDriveStatus.state !== 'hidden' && (
                <div
                  className={`rounded-xl border px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3 text-[13px] ${
                    aiDriveStatus.state === 'ready' && syncFilesToDrive
                      ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'
                      : aiDriveStatus.state === 'disabled'
                        ? 'bg-[#F8FAFC] border-[#D4DDE8] text-[#1E293B]'
                        : 'bg-[#FFFBEB] border-[#F6D28B] text-[#78350F]'
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <FolderCheck className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="min-w-0 space-y-1">
                      <div className="font-extrabold">
                        Lưu trữ tệp gốc lên Google Drive: {aiDriveStatus.label}
                        <span className="ml-1.5 font-mono text-xs font-semibold opacity-85">
                          ({aiDriveStatus.targetPath})
                        </span>
                      </div>
                      {aiDriveStatus.state === 'ready' ? (
                        <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={syncFilesToDrive}
                            onChange={(e) => setSyncFilesToDrive(e.target.checked)}
                            className="w-4 h-4 accent-[#166534] rounded"
                          />
                          <span>
                            Tự động tải {selectedFiles.length} tệp văn bản gốc lên Google Drive ngay sau khi bấm giao
                          </span>
                        </label>
                      ) : (
                        <p className="text-xs opacity-90 leading-relaxed">
                          {aiDriveStatus.detail}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {(aiDriveStatus.state === 'disabled' ||
                      aiDriveStatus.state === 'auto_archive_off' ||
                      (aiDriveStatus.state === 'preview_only' &&
                        (!storageConfig?.googleDrive.enabled ||
                          !storageConfig?.googleDrive.autoArchiveAiDocs))) &&
                      onEnableAiDriveSync && (
                        <button
                          type="button"
                          disabled={driveActionBusy !== null}
                          onClick={async () => {
                            setDriveActionBusy('enable');
                            try {
                              await onEnableAiDriveSync();
                              setSyncFilesToDrive(true);
                            } finally {
                              setDriveActionBusy(null);
                            }
                          }}
                          className="btn-3d-outline-crimson btn-3d-sm gap-1.5 px-3 py-1 text-xs whitespace-nowrap"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          {driveActionBusy === 'enable'
                            ? 'Đang bật…'
                            : 'Bật tự động lưu Drive'}
                        </button>
                      )}

                    {aiDriveStatus.state === 'needs_token' && onConnectGoogleDrive && (
                      <button
                        type="button"
                        disabled={driveActionBusy !== null}
                        onClick={async () => {
                          setDriveActionBusy('connect');
                          try {
                            const ok = await onConnectGoogleDrive();
                            if (ok) setSyncFilesToDrive(true);
                          } finally {
                            setDriveActionBusy(null);
                          }
                        }}
                        className="btn-3d-primary btn-3d-sm gap-1.5 px-3 py-1 text-xs whitespace-nowrap"
                      >
                        <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                        {driveActionBusy === 'connect'
                          ? 'Đang mở Google…'
                          : 'Kết nối Google Drive'}
                      </button>
                    )}

                    {onOpenStorageSettings && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenStorageSettings();
                        }}
                        className="btn-3d-secondary btn-3d-sm gap-1.5 px-2.5 py-1 text-xs whitespace-nowrap"
                      >
                        <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Mở cấu hình Drive
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Review Tabs + Export / Re-analyze Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <ScrollableSegmentedTrack
                  activeKey={reviewTab}
                  role="tablist"
                  aria-label="Phân loại kết quả bóc tách"
                  className="segmented-3d w-fit max-w-full"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={reviewTab === 'tasks'}
                    onClick={() => setReviewTab('tasks')}
                    className={`segmented-3d-btn px-3.5 py-1.5 text-sm whitespace-nowrap ${
                      reviewTab === 'tasks'
                        ? 'segmented-3d-btn-active'
                        : 'segmented-3d-btn-idle'
                    }`}
                  >
                    Nhiệm vụ hành chính{' '}
                    <span className="font-mono tabular-nums ml-1">
                      ({selectedDrafts.length}/{drafts.length})
                    </span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={reviewTab === 'targets'}
                    onClick={() => setReviewTab('targets')}
                    className={`segmented-3d-btn px-3.5 py-1.5 text-sm whitespace-nowrap ${
                      reviewTab === 'targets'
                        ? 'segmented-3d-btn-active'
                        : 'segmented-3d-btn-idle'
                    }`}
                  >
                    Chỉ tiêu phát triển{' '}
                    <span className="font-mono tabular-nums ml-1">
                      ({selectedTargetDrafts.length}/{targetDrafts.length})
                    </span>
                  </button>
                </ScrollableSegmentedTrack>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={savingBatch}
                    onClick={handleQuickExportWord}
                    className="btn-3d-outline-crimson btn-3d-sm gap-1.5 px-3 py-1.5 text-xs whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    Xuất danh sách ra Word
                  </button>
                  <button
                    type="button"
                    disabled={savingBatch}
                    onClick={() => {
                      setStep('input');
                      setErrorMessage(null);
                    }}
                    className="btn-3d-secondary btn-3d-sm gap-1.5 px-3 py-1.5 text-xs whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    Chọn / phân tích lại
                  </button>
                </div>
              </div>

              {reviewTab === 'tasks' ? (
                <div className="space-y-4">
                  {/* Duplicate summary alert if any selected draft overlaps */}
                  {duplicateTaskCount > 0 && (
                    <div
                      role="status"
                      className="px-4 py-2.5 rounded-xl bg-[#FFFBEB] border border-[#F6D28B] flex items-center gap-2.5 text-[13px] font-semibold text-[#92400E]"
                    >
                      <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>
                        Cảnh báo: Có <strong className="font-mono tabular-nums">{duplicateTaskCount}</strong> nhiệm vụ đang chọn có nội dung tương đồng với nhiệm vụ đã tồn tại trong hệ thống. Vui lòng rà soát trước khi giao.
                      </span>
                    </div>
                  )}

                  {/* Row Selection & Manual Add Toolbar */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setDrafts((prev) => prev.map((d) => ({ ...d, selected: true })))
                        }
                        className="btn-3d-secondary btn-3d-sm px-3 py-1.5 text-xs whitespace-nowrap"
                      >
                        Chọn tất cả
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setDrafts((prev) => prev.map((d) => ({ ...d, selected: false })))
                        }
                        className="btn-3d-secondary btn-3d-sm px-3 py-1.5 text-xs whitespace-nowrap"
                      >
                        Bỏ chọn
                      </button>
                      <button
                        type="button"
                        onClick={handleAddBlankRow}
                        className="btn-3d-outline-crimson btn-3d-sm gap-1 px-3 py-1.5 text-xs whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                        Thêm nhiệm vụ thủ công
                      </button>
                    </div>
                  </div>

                  {/* Bulk Edit Toolbar */}
                  {drafts.length > 0 && (
                    <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#D4DDE8] space-y-2.5">
                      <div className="text-xs font-extrabold uppercase tracking-wider text-[#334155]">
                        Chỉnh sửa hàng loạt cho {selectedDrafts.length} dòng đang chọn
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end">
                        <div>
                          <label className="block text-[11px] font-bold text-[#475569] mb-1">
                            Thường trực phụ trách
                          </label>
                          <select
                            aria-label="Áp dụng hàng loạt Thường trực phụ trách"
                            value={bulkLeader}
                            onChange={(e) => setBulkLeader(e.target.value)}
                            className="w-full h-[34px] px-2.5 text-xs input-modern"
                          >
                            <option value="">-- Giữ nguyên --</option>
                            {STANDING_LEADERS.map((l) => (
                              <option key={l} value={l}>
                                {l}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold text-[#475569] mb-1">
                            Đơn vị chủ trì
                          </label>
                          <select
                            aria-label="Áp dụng hàng loạt Đơn vị chủ trì"
                            value={bulkUnitId}
                            onChange={(e) => setBulkUnitId(e.target.value)}
                            className="w-full h-[34px] px-2.5 text-xs input-modern"
                          >
                            <option value="">-- Giữ nguyên --</option>
                            {unitOptions.map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold text-[#475569] mb-1">
                            Cơ quan đầu mối
                          </label>
                          <select
                            aria-label="Áp dụng hàng loạt Cơ quan đầu mối"
                            value={bulkFocalAgency}
                            onChange={(e) => setBulkFocalAgency(e.target.value)}
                            className="w-full h-[34px] px-2.5 text-xs input-modern"
                          >
                            <option value="">-- Giữ nguyên --</option>
                            {focalAgencyOptions.map((a) => (
                              <option key={a} value={a}>
                                {a}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold text-[#475569] mb-1">
                            Hạn hoàn thành
                          </label>
                          <input
                            aria-label="Áp dụng hàng loạt Hạn hoàn thành"
                            type="date"
                            value={bulkDeadline}
                            onChange={(e) => setBulkDeadline(e.target.value)}
                            className="w-full h-[34px] px-2.5 text-xs input-modern font-mono"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold text-[#475569] mb-1">
                            Ưu tiên
                          </label>
                          <select
                            aria-label="Áp dụng hàng loạt Ưu tiên"
                            value={bulkWeight}
                            onChange={(e) => setBulkWeight(e.target.value)}
                            className="w-full h-[34px] px-2.5 text-xs input-modern"
                          >
                            <option value="">-- Giữ nguyên --</option>
                            <option value="1">Mức 1 (×1)</option>
                            <option value="2">Mức 2 (×2)</option>
                            <option value="3">Mức 3 (×3)</option>
                          </select>
                        </div>

                        <button
                          type="button"
                          disabled={selectedDrafts.length === 0}
                          onClick={handleApplyBulkEdit}
                          className="btn-3d-outline-crimson btn-3d-sm h-[34px] px-3 text-xs whitespace-nowrap"
                        >
                          Áp dụng ({selectedDrafts.length})
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Editable Task List */}
                  {drafts.length === 0 ? (
                    <div className="py-10 text-center text-sm font-medium text-[#334155] border border-dashed border-[#CBD5E1] rounded-xl">
                      Danh sách nhiệm vụ hiện đang trống. Bạn có thể bấm “Thêm nhiệm vụ thủ công” hoặc chuyển sang thẻ “Chỉ tiêu phát triển”.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {drafts.map((draft, idx) => {
                        const rowErrors = validationErrors[draft.draftId] || {};
                        const dups = taskDuplicatesMap[draft.draftId] || [];
                        const topDup = dups[0];
                        const unitAssignees = users.filter(
                          (u) =>
                            u.active &&
                            ((draft.unitId && u.unitId === draft.unitId) ||
                              (draft.leadUnit && u.unitName === draft.leadUnit))
                        );
                        const selectedUnitVal =
                          unitOptions.find((u) => u.id === draft.unitId)?.id ||
                          unitOptions.find((u) => u.name === draft.leadUnit)?.id ||
                          draft.leadUnit;

                        return (
                          <div
                            key={draft.draftId}
                            className={`rounded-xl border p-4 space-y-3 transition-colors ${
                              draft.selected
                                ? Object.keys(rowErrors).length > 0
                                  ? 'bg-[#FFFDFD] border-[#F5C2C2]'
                                  : topDup
                                    ? 'bg-[#FFFDF8] border-[#F6D28B]'
                                    : 'bg-white border-[#CBD5E1]'
                                : 'bg-[#F8FAFC] border-[#E2E8F0] opacity-70'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#E2E8F0]">
                              <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={draft.selected}
                                  onChange={(e) =>
                                    updateDraft(draft.draftId, {
                                      selected: e.target.checked,
                                    })
                                  }
                                  className="w-4 h-4 rounded border-[#64748B] text-[#991B1B] focus:ring-[#991B1B]"
                                />
                                <span className="text-sm font-extrabold text-[#09090B]">
                                  Nhiệm vụ #{idx + 1}
                                </span>
                                <span className="code-chip">
                                  {draft.code || 'Chưa có mã'}
                                </span>
                                {draft.sourceBatchLabel && (
                                  <span className="text-xs font-medium text-[#475569]">
                                    · Tệp: {draft.sourceBatchLabel}
                                  </span>
                                )}
                              </label>

                              <button
                                type="button"
                                onClick={() =>
                                  setDrafts((prev) =>
                                    prev.filter((d) => d.draftId !== draft.draftId)
                                  )
                                }
                                aria-label={`Xóa nhiệm vụ nháp #${idx + 1}`}
                                className="text-xs font-semibold text-[#64748B] hover:text-[#991B1B] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                Xóa dòng
                              </button>
                            </div>

                            {/* Duplicate Task Warning */}
                            {topDup && (
                              <div
                                role="status"
                                className="px-3 py-2 rounded-lg bg-[#FFFBEB] border border-[#F6D28B] flex flex-wrap items-center justify-between gap-2 text-xs text-[#92400E]"
                              >
                                <div className="flex items-start gap-2 min-w-0">
                                  <AlertTriangle
                                    className="w-3.5 h-3.5 shrink-0 mt-0.5"
                                    aria-hidden="true"
                                  />
                                  <span>
                                    <strong>
                                      Khả năng trùng ({topDup.similarity}%):
                                    </strong>{' '}
                                    <span className="font-mono font-bold">
                                      {topDup.code}
                                    </span>{' '}
                                    — “{topDup.title}” ({topDup.leadUnit}
                                    {topDup.documentRef ? ` · ${topDup.documentRef}` : ''}
                                    ; {topDup.reason}).
                                  </span>
                                </div>
                                {draft.selected && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateDraft(draft.draftId, { selected: false })
                                    }
                                    className="font-bold underline hover:text-[#78350F] whitespace-nowrap cursor-pointer"
                                  >
                                    Bỏ chọn dòng này
                                  </button>
                                )}
                              </div>
                            )}

                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                              <div className="sm:col-span-3">
                                <label className="block text-xs font-bold text-[#334155] mb-1">
                                  Mã nhiệm vụ *
                                </label>
                                <input
                                  type="text"
                                  value={draft.code}
                                  onChange={(e) =>
                                    updateDraft(draft.draftId, { code: e.target.value })
                                  }
                                  className={`${inputClass} font-mono font-bold`}
                                />
                                {rowErrors.code && (
                                  <p className="mt-1 text-xs font-semibold text-[#991B1B]">
                                    {rowErrors.code}
                                  </p>
                                )}
                              </div>

                              <div className="sm:col-span-5">
                                <label className="block text-xs font-bold text-[#334155] mb-1">
                                  Đơn vị chủ trì *
                                </label>
                                <select
                                  value={selectedUnitVal}
                                  onChange={(e) =>
                                    handleDraftUnitChange(draft.draftId, e.target.value)
                                  }
                                  className={inputClass}
                                >
                                  {unitOptions.map((u) => (
                                    <option key={u.id} value={u.id}>
                                      {u.name}
                                    </option>
                                  ))}
                                </select>
                                {rowErrors.leadUnit && (
                                  <p className="mt-1 text-xs font-semibold text-[#991B1B]">
                                    {rowErrors.leadUnit}
                                  </p>
                                )}
                              </div>

                              <div className="sm:col-span-4">
                                <label className="block text-xs font-bold text-[#334155] mb-1">
                                  Cán bộ phụ trách tại đơn vị
                                </label>
                                <select
                                  value={draft.assigneeUid}
                                  onChange={(e) =>
                                    handleDraftAssigneeChange(
                                      draft.draftId,
                                      e.target.value
                                    )
                                  }
                                  className={inputClass}
                                >
                                  <option value="">-- Giao chung cho đơn vị --</option>
                                  {unitAssignees.map((u) => (
                                    <option key={u.uid} value={u.uid}>
                                      {u.displayName}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="sm:col-span-12">
                                <label className="block text-xs font-bold text-[#334155] mb-1">
                                  Nội dung nhiệm vụ *
                                </label>
                                <textarea
                                  rows={2}
                                  value={draft.title}
                                  onChange={(e) =>
                                    updateDraft(draft.draftId, { title: e.target.value })
                                  }
                                  className={inputClass}
                                />
                                {rowErrors.title && (
                                  <p className="mt-1 text-xs font-semibold text-[#991B1B]">
                                    {rowErrors.title}
                                  </p>
                                )}
                              </div>

                              <div className="sm:col-span-4">
                                <label className="block text-xs font-bold text-[#334155] mb-1">
                                  Thường trực phụ trách *
                                </label>
                                <select
                                  value={draft.primaryLeader}
                                  onChange={(e) =>
                                    updateDraft(draft.draftId, {
                                      primaryLeader: e.target.value,
                                    })
                                  }
                                  className={inputClass}
                                >
                                  {STANDING_LEADERS.map((l) => (
                                    <option key={l} value={l}>
                                      {l}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="sm:col-span-4">
                                <label className="block text-xs font-bold text-[#334155] mb-1">
                                  Lĩnh vực *
                                </label>
                                <select
                                  value={draft.field}
                                  onChange={(e) =>
                                    updateDraft(draft.draftId, { field: e.target.value })
                                  }
                                  className={inputClass}
                                >
                                  {TASK_FIELDS.map((f) => (
                                    <option key={f} value={f}>
                                      {f}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="sm:col-span-2">
                                <label className="block text-xs font-bold text-[#334155] mb-1">
                                  Hạn hoàn thành
                                </label>
                                <input
                                  type="date"
                                  value={draft.deadline}
                                  onChange={(e) =>
                                    updateDraft(draft.draftId, {
                                      deadline: e.target.value,
                                    })
                                  }
                                  className={`${inputClass} font-mono`}
                                />
                                {rowErrors.deadline && (
                                  <p className="mt-1 text-xs font-semibold text-[#991B1B]">
                                    {rowErrors.deadline}
                                  </p>
                                )}
                              </div>

                              <div className="sm:col-span-2">
                                <label className="block text-xs font-bold text-[#334155] mb-1">
                                  Ưu tiên
                                </label>
                                <select
                                  value={draft.weight}
                                  onChange={(e) =>
                                    updateDraft(draft.draftId, {
                                      weight: Number(e.target.value),
                                    })
                                  }
                                  className={inputClass}
                                >
                                  <option value={1}>Mức 1 (×1)</option>
                                  <option value={2}>Mức 2 (×2)</option>
                                  <option value={3}>Mức 3 (×3)</option>
                                </select>
                              </div>

                              <div className="sm:col-span-6">
                                <label className="block text-xs font-bold text-[#334155] mb-1">
                                  Cơ quan đầu mối theo dõi
                                </label>
                                <select
                                  value={draft.focalAgency}
                                  onChange={(e) =>
                                    updateDraft(draft.draftId, {
                                      focalAgency: e.target.value,
                                    })
                                  }
                                  className={inputClass}
                                >
                                  {focalAgencyOptions.map((a) => (
                                    <option key={a} value={a}>
                                      {a}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="sm:col-span-6">
                                <label className="block text-xs font-bold text-[#334155] mb-1">
                                  Đơn vị phối hợp
                                </label>
                                <input
                                  type="text"
                                  value={draft.coordinatingUnits}
                                  onChange={(e) =>
                                    updateDraft(draft.draftId, {
                                      coordinatingUnits: e.target.value,
                                    })
                                  }
                                  placeholder="VD: Phòng Kinh tế, Ủy ban MTTQ Việt Nam xã"
                                  className={inputClass}
                                />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  {!canSaveTargets && (
                    <div
                      role="status"
                      className="px-4 py-3 rounded-xl bg-[#FFFBEB] border border-[#F6D28B] flex items-start gap-2.5 text-[13px] font-semibold text-[#92400E]"
                    >
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>
                        Chỉ Quản trị viên Văn phòng mới có quyền lưu bổ sung Chỉ tiêu phát triển mới lên hệ thống. Bạn vẫn có thể kiểm tra, chỉnh sửa và xuất danh sách chỉ tiêu ra tệp Word.
                      </span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setTargetDrafts((prev) =>
                          prev.map((tg) => ({ ...tg, selected: true }))
                        )
                      }
                      className="btn-3d-secondary btn-3d-sm px-3 py-1.5 text-xs whitespace-nowrap"
                    >
                      Chọn tất cả chỉ tiêu
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setTargetDrafts((prev) =>
                          prev.map((tg) => ({ ...tg, selected: false }))
                        )
                      }
                      className="btn-3d-secondary btn-3d-sm px-3 py-1.5 text-xs whitespace-nowrap"
                    >
                      Bỏ chọn
                    </button>
                    <button
                      type="button"
                      onClick={handleAddBlankTargetRow}
                      className="btn-3d-outline-crimson btn-3d-sm gap-1 px-3 py-1.5 text-xs whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      Thêm chỉ tiêu thủ công
                    </button>
                  </div>

                  {targetDrafts.length === 0 ? (
                    <div className="py-10 text-center text-sm font-medium text-[#334155] border border-dashed border-[#CBD5E1] rounded-xl">
                      Không phát hiện chỉ tiêu phát triển định lượng nào trong văn bản này.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {targetDrafts.map((tg, idx) => {
                        const rowErrors = targetValidationErrors[tg.draftId] || {};
                        const dups = targetDuplicatesMap[tg.draftId] || [];
                        const topDup = dups[0];
                        const selectedUnitVal =
                          unitOptions.find((u) => u.id === tg.unitId)?.id ||
                          unitOptions.find((u) => u.name === tg.leadUnit)?.id ||
                          tg.leadUnit;

                        return (
                          <div
                            key={tg.draftId}
                            className={`rounded-xl border p-4 space-y-3 transition-colors ${
                              tg.selected
                                ? Object.keys(rowErrors).length > 0
                                  ? 'bg-[#FFFDFD] border-[#F5C2C2]'
                                  : topDup
                                    ? 'bg-[#FFFDF8] border-[#F6D28B]'
                                    : 'bg-white border-[#CBD5E1]'
                                : 'bg-[#F8FAFC] border-[#E2E8F0] opacity-70'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#E2E8F0]">
                              <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={tg.selected}
                                  onChange={(e) =>
                                    updateTargetDraft(tg.draftId, {
                                      selected: e.target.checked,
                                    })
                                  }
                                  className="w-4 h-4 rounded border-[#64748B] text-[#991B1B] focus:ring-[#991B1B]"
                                />
                                <Target className="w-4 h-4 text-[#991B1B]" aria-hidden="true" />
                                <span className="text-sm font-extrabold text-[#09090B]">
                                  Chỉ tiêu #{idx + 1}
                                </span>
                                <span className="code-chip">
                                  {TARGET_CATEGORY_META[tg.category]?.label || tg.category}
                                </span>
                              </label>

                              <button
                                type="button"
                                onClick={() =>
                                  setTargetDrafts((prev) =>
                                    prev.filter((item) => item.draftId !== tg.draftId)
                                  )
                                }
                                className="text-xs font-semibold text-[#64748B] hover:text-[#991B1B] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                Xóa dòng
                              </button>
                            </div>

                            {topDup && (
                              <div
                                role="status"
                                className="px-3 py-2 rounded-lg bg-[#FFFBEB] border border-[#F6D28B] flex flex-wrap items-center justify-between gap-2 text-xs text-[#92400E]"
                              >
                                <div className="flex items-start gap-2 min-w-0">
                                  <AlertTriangle
                                    className="w-3.5 h-3.5 shrink-0 mt-0.5"
                                    aria-hidden="true"
                                  />
                                  <span>
                                    <strong>
                                      Khả năng trùng chỉ tiêu sẵn có ({topDup.similarity}%):
                                    </strong>{' '}
                                    “{topDup.name}” (
                                    {TARGET_CATEGORY_META[topDup.category]?.label ||
                                      topDup.category}
                                    {topDup.leadUnit ? ` · ${topDup.leadUnit}` : ''}).
                                  </span>
                                </div>
                                {tg.selected && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateTargetDraft(tg.draftId, { selected: false })
                                    }
                                    className="font-bold underline hover:text-[#78350F] whitespace-nowrap cursor-pointer"
                                  >
                                    Bỏ chọn chỉ tiêu này
                                  </button>
                                )}
                              </div>
                            )}

                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                              <div className="sm:col-span-4">
                                <label className="block text-xs font-bold text-[#334155] mb-1">
                                  Nhóm chỉ tiêu *
                                </label>
                                <select
                                  value={tg.category}
                                  onChange={(e) =>
                                    updateTargetDraft(tg.draftId, {
                                      category: e.target.value as TargetCategory,
                                    })
                                  }
                                  className={inputClass}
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

                              <div className="sm:col-span-5">
                                <label className="block text-xs font-bold text-[#334155] mb-1">
                                  Đơn vị phụ trách
                                </label>
                                <select
                                  value={selectedUnitVal}
                                  onChange={(e) =>
                                    handleTargetUnitChange(tg.draftId, e.target.value)
                                  }
                                  className={inputClass}
                                >
                                  {unitOptions.map((u) => (
                                    <option key={u.id} value={u.id}>
                                      {u.name}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="sm:col-span-3">
                                <label className="block text-xs font-bold text-[#334155] mb-1">
                                  Đơn vị tính
                                </label>
                                <input
                                  type="text"
                                  value={tg.unit}
                                  onChange={(e) =>
                                    updateTargetDraft(tg.draftId, { unit: e.target.value })
                                  }
                                  placeholder="%, đảng viên, tỷ đồng..."
                                  className={inputClass}
                                />
                              </div>

                              <div className="sm:col-span-12">
                                <label className="block text-xs font-bold text-[#334155] mb-1">
                                  Tên chỉ tiêu *
                                </label>
                                <input
                                  type="text"
                                  value={tg.name}
                                  onChange={(e) =>
                                    updateTargetDraft(tg.draftId, { name: e.target.value })
                                  }
                                  className={inputClass}
                                />
                                {rowErrors.name && (
                                  <p className="mt-1 text-xs font-semibold text-[#991B1B]">
                                    {rowErrors.name}
                                  </p>
                                )}
                              </div>

                              <div className="sm:col-span-3">
                                <label className="block text-xs font-bold text-[#334155] mb-1">
                                  Kế hoạch (hiển thị)
                                </label>
                                <input
                                  type="text"
                                  value={tg.planValue}
                                  onChange={(e) =>
                                    updateTargetDraft(tg.draftId, {
                                      planValue: e.target.value,
                                    })
                                  }
                                  placeholder="100% / 12 đv"
                                  className={inputClass}
                                />
                              </div>

                              <div className="sm:col-span-3">
                                <label className="block text-xs font-bold text-[#334155] mb-1">
                                  Số kế hoạch
                                </label>
                                <input
                                  type="text"
                                  value={tg.planNumeric}
                                  onChange={(e) =>
                                    updateTargetDraft(tg.draftId, {
                                      planNumeric: e.target.value,
                                    })
                                  }
                                  className={`${inputClass} font-mono`}
                                />
                                {rowErrors.planNumeric && (
                                  <p className="mt-1 text-xs font-semibold text-[#991B1B]">
                                    {rowErrors.planNumeric}
                                  </p>
                                )}
                              </div>

                              <div className="sm:col-span-3">
                                <label className="block text-xs font-bold text-[#334155] mb-1">
                                  Hiện đạt (hiển thị)
                                </label>
                                <input
                                  type="text"
                                  value={tg.actualValue}
                                  onChange={(e) =>
                                    updateTargetDraft(tg.draftId, {
                                      actualValue: e.target.value,
                                    })
                                  }
                                  placeholder="88% / 10 đv"
                                  className={inputClass}
                                />
                              </div>

                              <div className="sm:col-span-3">
                                <label className="block text-xs font-bold text-[#334155] mb-1">
                                  Số hiện đạt
                                </label>
                                <input
                                  type="text"
                                  value={tg.actualNumeric}
                                  onChange={(e) =>
                                    updateTargetDraft(tg.draftId, {
                                      actualNumeric: e.target.value,
                                    })
                                  }
                                  className={`${inputClass} font-mono`}
                                />
                                {rowErrors.actualNumeric && (
                                  <p className="mt-1 text-xs font-semibold text-[#991B1B]">
                                    {rowErrors.actualNumeric}
                                  </p>
                                )}
                              </div>

                              <div className="sm:col-span-12">
                                <label className="block text-xs font-bold text-[#334155] mb-1">
                                  Ghi chú
                                </label>
                                <input
                                  type="text"
                                  value={tg.note}
                                  onChange={(e) =>
                                    updateTargetDraft(tg.draftId, { note: e.target.value })
                                  }
                                  className={inputClass}
                                />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:py-4 border-t border-[#D8E0EA] bg-white/85 backdrop-blur-md flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 shrink-0">
          <span className="text-xs font-semibold text-[#475569]">
            {step === 'input'
              ? inputMode === 'gemini_web'
                ? 'Chế độ Gemini Web: Chép lệnh → Mở Gemini Web → Dán kết quả JSON ở Bước 2 để nạp vào bảng rà soát.'
                : 'Kết quả AI sẽ được hiển thị để bạn rà soát và tự động lưu nháp.'
              : `Bản nháp tự động lưu · Đang chọn ${selectedDrafts.length} nhiệm vụ${
                  canSaveTargets ? ` và ${selectedTargetDrafts.length} chỉ tiêu` : ''
                }.`}
          </span>

          <div
            className={`${
              step === 'input' && inputMode === 'gemini_web'
                ? 'flex items-center justify-end'
                : 'grid grid-cols-2 sm:flex sm:items-center gap-2.5 sm:gap-3'
            } w-full sm:w-auto`}
          >
            <button
              type="button"
              disabled={extracting || savingBatch}
              onClick={onClose}
              className="btn-3d-secondary min-h-[44px] sm:min-h-0 px-4 py-2 text-sm whitespace-nowrap"
            >
              Đóng
            </button>

            {step === 'input' ? (
              inputMode !== 'gemini_web' && (
                <button
                  type="button"
                  disabled={extracting}
                  onClick={() => void handleRunExtraction()}
                  className="btn-3d-primary min-h-[44px] sm:min-h-0 gap-1.5 sm:gap-2 px-3 sm:px-5 py-2 text-xs sm:text-sm whitespace-nowrap"
                >
                  {extracting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                      <span className="truncate font-mono tabular-nums">
                        {analysisProgress
                          ? `Đang phân tích ${analysisProgress.progressPercent}% · ${formatElapsedDuration(analysisProgress.elapsedMs)}`
                          : 'Đang bóc tách…'}
                      </span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">Phân tích &amp; Bóc tách</span>
                    </>
                  )}
                </button>
              )
            ) : (
              <button
                type="button"
                disabled={
                  savingBatch ||
                  (selectedDrafts.length === 0 &&
                    (!canSaveTargets || selectedTargetDrafts.length === 0))
                }
                onClick={handleSaveSelected}
                className="btn-3d-primary min-h-[44px] sm:min-h-0 gap-1.5 sm:gap-2 px-3 sm:px-5 py-2 text-xs sm:text-sm whitespace-nowrap"
              >
                {savingBatch ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                    <span className="truncate">Đang lưu…</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{commitButtonLabel}</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
