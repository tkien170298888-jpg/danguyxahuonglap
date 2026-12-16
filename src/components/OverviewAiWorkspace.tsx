import { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  FileUp,
  FolderCheck,
  Globe,
  History,
  Link2,
  Loader2,
  RotateCcw,
  Settings2,
  Sparkles,
  Target,
  Trash2,
} from 'lucide-react';
import {
  StorageConfigRecord,
  TARGET_CATEGORY_META,
  TaskFilterState,
} from '../types/domain';
import { formatVnDateTime } from '../utils/taskLogic';
import {
  AiExtractionDraftSnapshot,
  AiExtractionHistoryEntry,
  AiStatusSnapshot,
} from '../utils/aiTaskParser';
import {
  AI_MODEL_PREFERENCE_OPTIONS,
  AiModelPreference,
} from '../utils/aiModelPolicy';
import {
  AiExtractionFocus,
  formatAiReadinessSummary,
  getAiWorkspaceFocusMeta,
  resolveEffectiveAiExtractionFocus,
} from '../utils/aiWorkspaceUi';
import { deriveAiDriveArchiveStatus } from '../utils/storageConfig';
import { exportExtractedReviewToWord } from '../utils/exportReport';

interface OverviewAiWorkspaceProps {
  canManageTargets: boolean;
  isAdmin: boolean;
  isCloudActive: boolean;
  storageConfig: StorageConfigRecord | null;
  driveTokenReady: boolean;
  referenceDateIso: string;
  aiStatus: AiStatusSnapshot | null;
  aiStatusError: string | null;
  aiModelPref: AiModelPreference;
  autoConfiguring?: boolean;
  autoConfigNotice?: { ok: boolean; message: string } | null;
  extractionFocus: AiExtractionFocus;
  savedDraft: AiExtractionDraftSnapshot | null;
  extractionHistory: AiExtractionHistoryEntry[];
  onChangeModelPref: (nextPref: AiModelPreference) => void;
  onAutoConfigureFreeAi?: () => Promise<void> | void;
  onChangeExtractionFocus: (nextFocus: AiExtractionFocus) => void;
  onPickFiles: (files: File[], focus: AiExtractionFocus) => void;
  onOpenPaste: (focus: AiExtractionFocus) => void;
  onOpenGeminiWeb?: (focus: AiExtractionFocus) => void;
  onResumeDraft: () => void;
  onClearDraft: () => void;
  onDrillDownTasks: (partialFilter: Partial<TaskFilterState>) => void;
  onConnectGoogleDrive?: () => Promise<boolean> | void;
  onEnableAiDriveSync?: () => Promise<void> | void;
  onOpenStorageSettings?: () => void;
}

export function OverviewAiWorkspace({
  canManageTargets,
  isAdmin,
  isCloudActive,
  storageConfig,
  driveTokenReady,
  referenceDateIso,
  aiStatus,
  aiStatusError,
  aiModelPref,
  autoConfiguring = false,
  autoConfigNotice = null,
  extractionFocus,
  savedDraft,
  extractionHistory,
  onChangeModelPref,
  onAutoConfigureFreeAi,
  onChangeExtractionFocus,
  onPickFiles,
  onOpenPaste,
  onOpenGeminiWeb,
  onResumeDraft,
  onClearDraft,
  onDrillDownTasks,
  onConnectGoogleDrive,
  onEnableAiDriveSync,
  onOpenStorageSettings,
}: OverviewAiWorkspaceProps) {
  const quickFileInputRef = useRef<HTMLInputElement | null>(null);
  const [isQuickDragOver, setIsQuickDragOver] = useState(false);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [driveActionBusy, setDriveActionBusy] = useState<'connect' | 'enable' | null>(null);

  const effectiveFocus = resolveEffectiveAiExtractionFocus(
    extractionFocus,
    canManageTargets
  );
  const focusMeta = getAiWorkspaceFocusMeta(effectiveFocus, canManageTargets);
  const readiness = formatAiReadinessSummary({
    aiStatus,
    aiStatusError,
    aiModelPref,
  });

  const aiDriveStatus = deriveAiDriveArchiveStatus({
    isAdmin,
    isCloudActive,
    googleDrive: storageConfig?.googleDrive,
    hasDriveToken: driveTokenReady,
  });

  const showDriveInline =
    aiDriveStatus.state !== 'hidden' &&
    Boolean(onConnectGoogleDrive || aiDriveStatus.state === 'ready');

  const hasFooterContent =
    Boolean(savedDraft) || extractionHistory.length > 0 || showDriveInline;

  return (
    <section
      aria-label="Tải văn bản và bóc tách nhiệm vụ AI"
      onDragOver={(e) => {
        e.preventDefault();
        setIsQuickDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsQuickDragOver(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsQuickDragOver(false);
        const droppedFiles = Array.from(e.dataTransfer.files || []);
        if (droppedFiles.length > 0) {
          onPickFiles(droppedFiles, effectiveFocus);
        }
      }}
      className={`card-panel overflow-hidden transition-colors ${
        isQuickDragOver
          ? 'border-[#991B1B] bg-[#FFF5F5]/90'
          : 'bg-gradient-to-br from-[#FFFFFF] via-[#FFFDFB] to-[#FAFBFD]'
      }`}
    >
      <input
        ref={quickFileInputRef}
        type="file"
        multiple
        accept=".pdf,.docx,.xlsx,.xls,.csv,.txt,.md,.png,.jpg,.jpeg,.webp"
        className="hidden"
        onChange={(e) => {
          const picked = Array.from(e.target.files || []);
          e.target.value = '';
          if (picked.length > 0) {
            onPickFiles(picked, effectiveFocus);
          }
        }}
      />

      {/* Compact Top Header Row: Title + Clean Ready Status + Free Model Selector */}
      <div className="px-4 py-3.5 sm:px-6 border-b border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span
            aria-hidden="true"
            className="w-9 h-9 rounded-xl bg-[#FFF5F5] border border-[#F3C1C1] text-[#991B1B] flex items-center justify-center shrink-0"
          >
            <Sparkles className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-[15.5px] font-extrabold tracking-tight text-[#09090B] truncate">
              Trợ lý xử lý văn bản AI
            </h2>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
              <span
                className={`inline-flex items-center gap-1 font-bold ${
                  readiness.tone === 'ready'
                    ? 'text-[#15803D]'
                    : readiness.tone === 'warning' || readiness.tone === 'error'
                      ? 'text-[#B91C1C]'
                      : 'text-[#475569]'
                }`}
              >
                {readiness.tone === 'ready' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                ) : readiness.tone === 'loading' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>{readiness.statusLabel}</span>
              </span>
              <span aria-hidden="true" className="text-[#94A3B8]">
                ·
              </span>
              <span className="font-semibold text-[#334155]">
                {readiness.modelLabel}
              </span>
              {readiness.tone === 'ready' && (
                <>
                  <span aria-hidden="true" className="text-[#94A3B8]">
                    ·
                  </span>
                  <span className="font-semibold text-[#15803D]">
                    Miễn phí · Dùng ngay
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
          {onAutoConfigureFreeAi && (
            <button
              type="button"
              disabled={autoConfiguring}
              onClick={() => void onAutoConfigureFreeAi()}
              className={`${
                readiness.isReady ? 'btn-3d-secondary' : 'btn-3d-primary'
              } gap-1.5 min-h-[38px] px-3 py-1.5 text-xs whitespace-nowrap shrink-0`}
            >
              {autoConfiguring ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>
                {autoConfiguring
                  ? 'Đang tự cấu hình…'
                  : readiness.isReady
                    ? 'Tự tối ưu AI miễn phí'
                    : 'Tự động bật AI miễn phí'}
              </span>
            </button>
          )}

          <label htmlFor="overview-ai-model-select" className="sr-only">
            Chọn mô hình Gemini miễn phí
          </label>
          <select
            id="overview-ai-model-select"
            value={aiModelPref}
            onChange={(e) => onChangeModelPref(e.target.value as AiModelPreference)}
            aria-label="Mô hình AI miễn phí"
            className="input-modern min-h-[38px] px-3 py-1.5 text-xs font-bold text-[#09090B] bg-white w-full sm:w-auto sm:max-w-[235px]"
          >
            {AI_MODEL_PREFERENCE_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {autoConfigNotice && (
        <div
          role={autoConfigNotice.ok ? 'status' : 'alert'}
          className={`px-4 sm:px-6 py-2.5 border-b text-xs font-semibold flex items-center gap-2 ${
            autoConfigNotice.ok
              ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'
              : 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
          }`}
        >
          {autoConfigNotice.ok ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
          <span>{autoConfigNotice.message}</span>
        </div>
      )}

      {/* Streamlined Main AI Workspace Body */}
      <div className="px-4 py-4 sm:px-6 sm:py-5 space-y-4">
        {/* Top Mode & Quick Context Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          {canManageTargets ? (
            <div
              role="group"
              aria-label="Chế độ bóc tách AI"
              className="segmented-3d inline-grid grid-cols-2 w-full sm:w-auto sm:min-w-[300px]"
            >
              <button
                type="button"
                aria-pressed={effectiveFocus === 'all'}
                onClick={() => onChangeExtractionFocus('all')}
                className={`segmented-3d-btn inline-flex items-center justify-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs whitespace-nowrap ${
                  effectiveFocus === 'all'
                    ? 'segmented-3d-btn-active'
                    : 'segmented-3d-btn-idle'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Nhiệm vụ &amp; Chỉ tiêu</span>
              </button>
              <button
                type="button"
                aria-pressed={effectiveFocus === 'targets'}
                onClick={() => onChangeExtractionFocus('targets')}
                className={`segmented-3d-btn inline-flex items-center justify-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs whitespace-nowrap ${
                  effectiveFocus === 'targets'
                    ? 'segmented-3d-btn-active'
                    : 'segmented-3d-btn-idle'
                }`}
              >
                <Target className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Chỉ tách Chỉ tiêu</span>
              </button>
            </div>
          ) : (
            <div className="text-sm font-extrabold text-[#09090B]">
              {focusMeta.headline}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#64748B]">
            <span className="font-semibold text-[#334155]">PDF · DOCX · Excel/CSV · Ảnh · TXT/MD</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">Tối đa 25 MB/tệp</span>
          </div>
        </div>

        {/* Focused Single-Elevation Dropzone + Integrated Quick Actions */}
        <div
          className={`rounded-xl border border-dashed px-4 py-5 sm:px-6 sm:py-5 transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
            isQuickDragOver
              ? 'border-[#991B1B] bg-[#FFF5F5]'
              : 'border-[#CBD5E1] bg-[#F8FAFC]/80 hover:border-[#991B1B]/60 hover:bg-[#FFFDFB]'
          }`}
        >
          <div className="flex items-start sm:items-center gap-3.5 min-w-0">
            <span
              aria-hidden="true"
              className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 transition-colors ${
                isQuickDragOver
                  ? 'bg-[#991B1B] border-[#991B1B] text-white'
                  : 'bg-white border-[#DCE4EE] text-[#991B1B]'
              }`}
            >
              <FileUp className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h3 className="text-[14.5px] font-extrabold text-[#09090B] leading-snug">
                {isQuickDragOver
                  ? 'Thả tệp vào đây để mở bóc tách AI ngay'
                  : focusMeta.headline}
              </h3>
              <p className="text-xs sm:text-[13px] text-[#475569] mt-0.5 leading-relaxed">
                {focusMeta.description}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => quickFileInputRef.current?.click()}
              className="btn-3d-primary flex-1 sm:flex-initial justify-center gap-2 px-4 py-2.5 min-h-[42px] text-[13px] whitespace-nowrap"
            >
              <FileUp className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Tải tệp / nhiều ảnh</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenPaste(effectiveFocus)}
              className="btn-3d-outline-crimson flex-1 sm:flex-initial justify-center gap-2 px-3.5 py-2.5 min-h-[42px] text-[13px] whitespace-nowrap"
            >
              <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Dán văn bản</span>
            </button>
            {onOpenGeminiWeb && (
              <button
                type="button"
                onClick={() => onOpenGeminiWeb(effectiveFocus)}
                className="btn-3d-secondary flex-1 sm:flex-initial justify-center gap-1.5 px-3.5 py-2.5 min-h-[42px] text-[13px] whitespace-nowrap"
              >
                <Globe className="w-4 h-4 text-[#991B1B] shrink-0" aria-hidden="true" />
                <span>Gemini Web (0 Key)</span>
              </button>
            )}
          </div>
        </div>

        {/* Compact 4-Step AI Pipeline Overview Strip */}
        <ol
          aria-label="Quy trình 4 bước bóc tách AI"
          className="grid grid-cols-2 lg:grid-cols-4 gap-2 pt-0.5"
        >
          {[
            { num: '01', title: 'Nạp văn bản', sub: 'Tải tệp, ảnh hoặc dán chữ' },
            { num: '02', title: 'AI đọc & tách', sub: 'Theo dõi 4 bước trực tiếp' },
            { num: '03', title: 'Rà soát & chỉnh', sub: 'Tự khớp đơn vị, hạn, mã' },
            { num: '04', title: 'Giao việc nhanh', sub: 'Lưu đồng loạt & xuất Word' },
          ].map((stage) => (
            <li
              key={stage.num}
              className="px-3 py-2 rounded-lg border border-[#E2E8F0] bg-white/80 flex items-baseline gap-2 min-w-0"
            >
              <span className="font-mono text-xs font-extrabold text-[#991B1B] tabular-nums shrink-0">
                {stage.num}.
              </span>
              <div className="min-w-0">
                <div className="text-xs font-bold text-[#09090B] truncate">
                  {stage.title}
                </div>
                <div className="text-[11px] text-[#64748B] truncate">
                  {stage.sub}
                </div>
              </div>
            </li>
          ))}
        </ol>

        {/* Hairline Footer Strip: Saved Draft + Collapsible Recent History + Optional Drive Link */}
        {hasFooterContent && (
          <div className="pt-3 border-t border-[#E2E8F0] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 min-w-0">
                {extractionHistory.length > 0 && (
                  <button
                    type="button"
                    aria-expanded={historyExpanded}
                    aria-controls="overview-ai-history-list"
                    onClick={() => setHistoryExpanded((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1E293B] hover:text-[#991B1B] transition-colors py-1 cursor-pointer whitespace-nowrap"
                  >
                    <History className="w-3.5 h-3.5 text-[#991B1B]" aria-hidden="true" />
                    <span>Văn bản đã tách gần đây</span>
                    <span className="font-mono tabular-nums text-[#475569]">
                      ({extractionHistory.length})
                    </span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 text-[#64748B] transition-transform duration-200 ${
                        historyExpanded ? 'rotate-180' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                )}

                {savedDraft && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-bold text-[#92400E]">
                      Bản nháp chưa giao
                    </span>
                    <span className="text-[#94A3B8]" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono font-semibold tabular-nums text-[#09090B]">
                      {savedDraft.drafts.length} nhiệm vụ
                      {savedDraft.targetDrafts.length > 0
                        ? ` · ${savedDraft.targetDrafts.length} chỉ tiêu`
                        : ''}
                    </span>
                    <button
                      type="button"
                      onClick={onResumeDraft}
                      className="inline-flex items-center gap-1 font-bold text-[#991B1B] hover:underline cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw className="w-3 h-3" aria-hidden="true" />
                      <span>Tiếp tục rà soát</span>
                    </button>
                    <button
                      type="button"
                      onClick={onClearDraft}
                      className="inline-flex items-center gap-1 font-semibold text-[#64748B] hover:text-[#991B1B] cursor-pointer whitespace-nowrap"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                      <span>Xóa nháp</span>
                    </button>
                  </div>
                )}
              </div>

              {showDriveInline && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#475569]">
                  <span className="inline-flex items-center gap-1 font-semibold">
                    <FolderCheck
                      className={`w-3.5 h-3.5 ${
                        aiDriveStatus.state === 'ready'
                          ? 'text-[#15803D]'
                          : 'text-[#64748B]'
                      }`}
                      aria-hidden="true"
                    />
                    <span>Lưu Drive: {aiDriveStatus.label}</span>
                  </span>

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
                          } finally {
                            setDriveActionBusy(null);
                          }
                        }}
                        className="font-bold text-[#991B1B] hover:underline cursor-pointer whitespace-nowrap"
                      >
                        {driveActionBusy === 'enable' ? 'Đang bật…' : 'Bật tự động lưu'}
                      </button>
                    )}

                  {aiDriveStatus.state === 'needs_token' && onConnectGoogleDrive && (
                    <button
                      type="button"
                      disabled={driveActionBusy !== null}
                      onClick={async () => {
                        setDriveActionBusy('connect');
                        try {
                          await onConnectGoogleDrive();
                        } finally {
                          setDriveActionBusy(null);
                        }
                      }}
                      className="inline-flex items-center gap-1 font-bold text-[#991B1B] hover:underline cursor-pointer whitespace-nowrap"
                    >
                      <Link2 className="w-3 h-3" aria-hidden="true" />
                      <span>
                        {driveActionBusy === 'connect' ? 'Đang mở…' : 'Kết nối Drive'}
                      </span>
                    </button>
                  )}

                  {aiDriveStatus.folderUrl && (
                    <a
                      href={aiDriveStatus.folderUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-[#1E293B] hover:text-[#991B1B] whitespace-nowrap"
                    >
                      <span>Mở thư mục</span>
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                  )}

                  {onOpenStorageSettings && (
                    <button
                      type="button"
                      onClick={onOpenStorageSettings}
                      className="inline-flex items-center gap-1 font-semibold text-[#475569] hover:text-[#09090B] cursor-pointer whitespace-nowrap"
                    >
                      <Settings2 className="w-3 h-3" aria-hidden="true" />
                      <span>Cấu hình</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {historyExpanded && extractionHistory.length > 0 && (
              <div
                id="overview-ai-history-list"
                className="divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-white/85"
              >
                {extractionHistory.map((entry) => (
                  <div
                    key={entry.id}
                    className="px-3.5 py-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <div className="text-[13px] font-bold text-[#09090B] truncate">
                        {entry.documentRef || 'Văn bản chưa ghi số hiệu'}
                        {entry.fileNames.length > 0 && (
                          <span className="font-normal text-[#475569] ml-1.5">
                            ({entry.fileNames.join(', ')})
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[#475569] mt-0.5 flex flex-wrap items-center gap-x-1.5">
                        {entry.taskCount > 0 && (
                          <span className="font-mono font-semibold tabular-nums text-[#15803D]">
                            {entry.taskCount} nhiệm vụ
                          </span>
                        )}
                        {entry.taskCount > 0 && entry.targetCount > 0 && (
                          <span aria-hidden="true">·</span>
                        )}
                        {entry.targetCount > 0 && (
                          <span className="font-mono font-semibold tabular-nums text-[#1D4ED8]">
                            {entry.targetCount} chỉ tiêu
                          </span>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {formatVnDateTime(entry.createdAtIso)}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {entry.taskCount > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            onDrillDownTasks({
                              search: entry.documentRef || entry.taskCodes[0] || '',
                            })
                          }
                          className="btn-3d-secondary btn-3d-sm gap-1 px-2.5 py-1 text-xs whitespace-nowrap shrink-0"
                        >
                          <span>Xem nhiệm vụ</span>
                          <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          exportExtractedReviewToWord({
                            documentRef: entry.documentRef,
                            documentSummary: entry.documentSummary,
                            source: entry.source,
                            referenceDateIso,
                            tasks: entry.tasksPreview,
                            targets: entry.targetsPreview.map((tg) => ({
                              categoryLabel:
                                TARGET_CATEGORY_META[tg.category]?.label ||
                                tg.category,
                              name: tg.name,
                              unit: tg.unit,
                              planValue: tg.planValue,
                              actualValue: tg.actualValue,
                              leadUnit: tg.leadUnit,
                            })),
                          })
                        }
                        className="btn-3d-outline-crimson btn-3d-sm gap-1 px-2.5 py-1 text-xs whitespace-nowrap shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Xuất Word</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
