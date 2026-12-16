import { useEffect, useState, type MouseEvent } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  FileWarning,
  Globe,
  Loader2,
  Sparkles,
} from 'lucide-react';
import {
  buildGeminiWebExtractionPrompt,
  copyTextSyncWithExecCommand,
  copyTextToClipboardSafe,
  extractClientFilesForGeminiWeb,
  GEMINI_WEB_APP_URL,
  type GeminiWebExtractionMode,
  type GeminiWebTargetHint,
} from '../utils/geminiWebBridge';
import type { TargetPeriodType } from '../types/domain';

interface GeminiWebBridgePanelProps {
  mode: GeminiWebExtractionMode;
  includeTargets?: boolean;
  files: File[];
  pastedText: string;
  referenceDateIso: string;
  defaultPeriodType?: 'auto' | TargetPeriodType;
  defaultPeriodLabel?: string;
  unitNames?: string[];
  sources?: string[];
  fields?: string[];
  leaders?: string[];
  focalAgencies?: string[];
  existingTargetHints?: GeminiWebTargetHint[];
  onApplyRawResponse: (rawJsonOutput: string) => void;
  disabled?: boolean;
}

export function GeminiWebBridgePanel({
  mode,
  includeTargets = true,
  files,
  pastedText,
  referenceDateIso,
  defaultPeriodType,
  defaultPeriodLabel,
  unitNames,
  sources,
  fields,
  leaders,
  focalAgencies,
  existingTargetHints,
  onApplyRawResponse,
  disabled = false,
}: GeminiWebBridgePanelProps) {
  const [preparingPrompt, setPreparingPrompt] = useState(false);
  const [generatedPrompt, setGeneratedPrompt] = useState('');
  const [extractedFileNames, setExtractedFileNames] = useState<string[]>([]);
  const [binaryFileNames, setBinaryFileNames] = useState<string[]>([]);
  const [fileWarnings, setFileWarnings] = useState<string[]>([]);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copySuccessNote, setCopySuccessNote] = useState<string | null>(null);
  const [showPromptPreview, setShowPromptPreview] = useState(false);
  const [rawWebOutput, setRawWebOutput] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const runBuild = async () => {
      setPreparingPrompt(true);
      try {
        const fileExtract =
          files.length > 0
            ? await extractClientFilesForGeminiWeb(files)
            : {
                extractedText: '',
                extractedFileNames: [],
                binaryFileNames: [],
                warnings: [],
              };

        if (cancelled) return;
        const prompt = buildGeminiWebExtractionPrompt({
          mode,
          includeTargets,
          referenceDateIso,
          pastedText,
          extractedFilesText: fileExtract.extractedText,
          extractedFileNames: fileExtract.extractedFileNames,
          binaryFileNames: fileExtract.binaryFileNames,
          defaultPeriodType,
          defaultPeriodLabel,
          unitNames,
          sources,
          fields,
          leaders,
          focalAgencies,
          existingTargetHints,
        });
        setGeneratedPrompt(prompt);
        setExtractedFileNames(fileExtract.extractedFileNames);
        setBinaryFileNames(fileExtract.binaryFileNames);
        setFileWarnings(fileExtract.warnings);
      } finally {
        if (!cancelled) {
          setPreparingPrompt(false);
        }
      }
    };

    void runBuild();
    return () => {
      cancelled = true;
    };
  }, [
    mode,
    includeTargets,
    files,
    pastedText,
    referenceDateIso,
    defaultPeriodType,
    defaultPeriodLabel,
    unitNames,
    sources,
    fields,
    leaders,
    focalAgencies,
    existingTargetHints,
  ]);

  const markCopySuccess = (note?: string) => {
    setCopiedPrompt(true);
    setCopySuccessNote(note ?? null);
    window.setTimeout(() => {
      setCopiedPrompt(false);
      setCopySuccessNote(null);
    }, 3200);
  };

  const handleCopyPrompt = async (): Promise<boolean> => {
    setLocalError(null);
    setCopySuccessNote(null);
    if (!generatedPrompt.trim()) {
      setLocalError('Câu lệnh chưa sẵn sàng để sao chép.');
      return false;
    }
    const ok = await copyTextToClipboardSafe(generatedPrompt);
    if (ok) {
      markCopySuccess();
      return true;
    }
    setShowPromptPreview(true);
    setLocalError(
      'Trình duyệt đang chặn tự động sao chép. Hãy bấm vào khung xem câu lệnh bên dưới, chọn tất cả (Ctrl+A) và sao chép (Ctrl+C).'
    );
    return false;
  };

  const handleOpenAndCopyClick = (e: MouseEvent<HTMLAnchorElement>) => {
    setLocalError(null);
    setCopySuccessNote(null);
    if (disabled || preparingPrompt || !generatedPrompt.trim()) {
      e.preventDefault();
      if (!preparingPrompt && !generatedPrompt.trim()) {
        setLocalError('Câu lệnh chưa sẵn sàng để sao chép.');
      }
      return;
    }

    // Copy synchronously while user gesture & iframe focus are active before opening a new tab.
    if (copyTextSyncWithExecCommand(generatedPrompt)) {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(generatedPrompt).catch(() => {});
      }
      markCopySuccess('Đã chép câu lệnh! Hãy dán (Ctrl+V) vào khung chat Gemini Web.');
      return;
    }

    e.preventDefault();
    void handleCopyPrompt().then((asyncOk) => {
      if (asyncOk) {
        markCopySuccess(
          'Đã chép câu lệnh vào bộ nhớ tạm! Bấm lại nút "Chép lệnh & Mở Gemini Web" để chuyển sang gemini.google.com.'
        );
      }
    });
  };

  const handleApplyClick = () => {
    setLocalError(null);
    if (!rawWebOutput.trim()) {
      setLocalError('Vui lòng dán kết quả JSON trả về từ Gemini Web trước khi nạp.');
      return;
    }
    onApplyRawResponse(rawWebOutput);
  };

  return (
    <div className="space-y-4">
      {/* Intro & Zero-Key explanation */}
      <div className="rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-[#991B1B] shrink-0" aria-hidden="true" />
            <h3 className="text-sm font-extrabold text-[#09090B]">
              Cầu nối Gemini Web (Không cần API Key · Miễn phí 100%)
            </h3>
          </div>
          <span className="text-xs font-mono font-semibold text-[#475569] tabular-nums">
            {preparingPrompt
              ? 'Đang đóng gói câu lệnh…'
              : `${generatedPrompt.length.toLocaleString('vi-VN')} ký tự lệnh`}
          </span>
        </div>
        <p className="text-xs sm:text-[13px] text-[#334155] leading-relaxed">
          Chép câu lệnh đã gắn sẵn danh mục đơn vị &amp; mẫu JSON, mở trực tiếp{' '}
          <strong className="text-[#09090B]">gemini.google.com</strong> bằng tài khoản Google của bạn để AI xử lý, sau đó dán kết quả vào Bước 2 để đưa thẳng vào bảng rà soát giao việc.
        </p>

        {extractedFileNames.length > 0 && (
          <p className="text-xs font-semibold text-[#15803D]">
            Đã tự trích nội dung chữ từ: {extractedFileNames.join(', ')}
          </p>
        )}

        {binaryFileNames.length > 0 && (
          <div className="rounded-lg border border-[#F6D28B] bg-[#FFFBEB] px-3 py-2 text-xs font-semibold text-[#92400E] flex items-start gap-2">
            <FileWarning className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Tệp PDF/ảnh không đọc trực tiếp bằng chữ ({binaryFileNames.join(', ')}): sau khi mở Gemini Web, bạn hãy bấm dấu <strong>+</strong> trên khung chat để đính kèm các tệp này cùng với câu lệnh vừa sao chép.
            </span>
          </div>
        )}

        {fileWarnings.length > 0 && (
          <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#991B1B] space-y-1">
            {fileWarnings.map((w, idx) => (
              <div key={idx}>{w}</div>
            ))}
          </div>
        )}

        {!preparingPrompt &&
          files.length === 0 &&
          !pastedText.trim() && (
            <p className="text-xs font-medium text-[#475569]">
              Mẹo: Bạn có thể chọn trước tệp Word/Excel/PDF/ảnh hoặc dán nội dung ở các tab bên cạnh để câu lệnh đóng gói luôn toàn bộ văn bản; hoặc chép câu lệnh này rồi dán/đính kèm văn bản trực tiếp trên Gemini Web.
            </p>
          )}
      </div>

      {localError && (
        <div
          role="alert"
          className="px-3.5 py-2.5 rounded-xl bg-[#FEF2F2] border border-[#F5C2C2] flex items-start gap-2 text-xs sm:text-[13px] font-semibold text-[#991B1B]"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{localError}</span>
        </div>
      )}

      {/* Step 1: Copy prompt & open Gemini Web */}
      <div className="rounded-xl border border-[#DCE4EE] bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[13px] font-extrabold text-[#09090B]">
            Bước 1. Sao chép câu lệnh &amp; mở Gemini Web
          </div>
          <button
            type="button"
            onClick={() => setShowPromptPreview((prev) => !prev)}
            className="inline-flex items-center gap-1 text-xs font-bold text-[#475569] hover:text-[#991B1B] cursor-pointer"
          >
            <span>{showPromptPreview ? 'Ẩn câu lệnh' : 'Xem nội dung câu lệnh'}</span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform ${showPromptPreview ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <a
            href={GEMINI_WEB_APP_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-disabled={disabled || preparingPrompt || !generatedPrompt}
            onClick={handleOpenAndCopyClick}
            className={`btn-3d-primary min-h-[40px] gap-2 px-4 py-2 text-xs sm:text-[13px] whitespace-nowrap inline-flex items-center ${
              disabled || preparingPrompt || !generatedPrompt
                ? 'opacity-60 pointer-events-auto cursor-not-allowed'
                : ''
            }`}
          >
            {preparingPrompt ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
            ) : (
              <ExternalLink className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
            <span>Chép lệnh &amp; Mở Gemini Web</span>
          </a>

          <button
            type="button"
            disabled={disabled || preparingPrompt || !generatedPrompt}
            onClick={() => void handleCopyPrompt()}
            className="btn-3d-secondary min-h-[40px] gap-1.5 px-3.5 py-2 text-xs sm:text-[13px] whitespace-nowrap"
          >
            {copiedPrompt ? (
              <>
                <Check className="w-4 h-4 text-[#15803D] shrink-0" aria-hidden="true" />
                <span className="text-[#15803D]">Đã chép câu lệnh</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Chỉ chép câu lệnh</span>
              </>
            )}
          </button>
        </div>

        {copySuccessNote && (
          <p role="status" className="text-xs font-semibold text-[#15803D] flex items-center gap-1.5">
            <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{copySuccessNote}</span>
          </p>
        )}

        {showPromptPreview && (
          <div className="pt-1">
            <label htmlFor="gemini-web-prompt-preview" className="sr-only">
              Nội dung câu lệnh gửi Gemini Web
            </label>
            <textarea
              id="gemini-web-prompt-preview"
              readOnly
              rows={7}
              value={generatedPrompt}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full px-3 py-2 text-xs font-mono input-modern bg-[#F8FAFC] text-[#1E293B]"
            />
          </div>
        )}
      </div>

      {/* Step 2: Paste JSON result back */}
      <div className="rounded-xl border border-[#DCE4EE] bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="gemini-web-json-output"
            className="text-[13px] font-extrabold text-[#09090B]"
          >
            Bước 2. Dán kết quả JSON trả về từ Gemini Web *
          </label>
          <span className="text-xs text-[#64748B]">
            Chấp nhận cả đoạn có khung ```json hoặc văn bản kèm theo
          </span>
        </div>

        <textarea
          id="gemini-web-json-output"
          rows={7}
          disabled={disabled}
          value={rawWebOutput}
          onChange={(e) => {
            setRawWebOutput(e.target.value);
            if (localError) setLocalError(null);
          }}
          placeholder={`Dán toàn bộ kết quả Gemini Web vừa trả về vào đây...\nVí dụ:\n{\n  "documentRef": "286-TB/ĐU",\n  "documentSummary": "...",\n  "tasks": [ ... ],\n  "targets": [ ... ]\n}`}
          className="w-full px-3 py-2 text-xs sm:text-[13px] font-mono input-modern placeholder:text-[#64748B]"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-[#475569]">
            Kết quả sau khi nạp sẽ chuyển sang màn hình rà soát, tự khớp đơn vị và kiểm tra trùng lặp.
          </span>
          <button
            type="button"
            disabled={disabled || !rawWebOutput.trim()}
            onClick={handleApplyClick}
            className="btn-3d-outline-crimson min-h-[40px] gap-1.5 px-4 py-2 text-xs sm:text-[13px] whitespace-nowrap"
          >
            <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Nạp kết quả từ Gemini Web</span>
          </button>
        </div>
      </div>
    </div>
  );
}
