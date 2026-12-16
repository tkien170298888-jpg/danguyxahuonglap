import { AlertCircle, CheckCircle2, Clock, Loader2 } from 'lucide-react';
import {
  AiAnalysisProgressState,
  formatElapsedDuration,
  formatStepDurationCompact,
} from '../utils/aiAnalysisProgress';

interface AiAnalysisProgressPanelProps {
  progress: AiAnalysisProgressState;
}

export function AiAnalysisProgressPanel({
  progress,
}: AiAnalysisProgressPanelProps) {
  const isError = Boolean(progress.errorMessage);
  const isCompleted = Boolean(progress.completedSummary) && !isError;

  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-xl border border-[#DCE4EE] bg-white p-4 sm:p-5 space-y-4"
    >
      {/* Header: Active Headline + Progress % + Live Elapsed Timer */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {isError ? (
              <AlertCircle className="w-4 h-4 text-[#991B1B] shrink-0" aria-hidden="true" />
            ) : isCompleted ? (
              <CheckCircle2 className="w-4 h-4 text-[#166534] shrink-0" aria-hidden="true" />
            ) : (
              <Loader2
                className="w-4 h-4 text-[#991B1B] animate-spin shrink-0"
                aria-hidden="true"
              />
            )}
            <h4 className="text-sm font-extrabold text-[#09090B] truncate">
              {isError
                ? 'Quá trình phân tích AI gặp gián đoạn'
                : isCompleted
                ? progress.completedSummary
                : 'AI đang phân tích và bóc tách văn bản'}
            </h4>
          </div>
          <p className="text-xs text-[#475569] mt-1 truncate">
            {progress.contextSummary}
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0 font-mono text-xs tabular-nums">
          <span
            className={`font-extrabold ${
              isError
                ? 'text-[#991B1B]'
                : isCompleted
                ? 'text-[#166534]'
                : 'text-[#991B1B]'
            }`}
          >
            {progress.progressPercent}%
          </span>
          <span aria-hidden="true" className="text-[#CBD5E1]">
            ·
          </span>
          <span className="inline-flex items-center gap-1 font-semibold text-[#334155]">
            <Clock className="w-3.5 h-3.5 text-[#64748B]" aria-hidden="true" />
            <span>{formatElapsedDuration(progress.elapsedMs)}</span>
          </span>
        </div>
      </div>

      {/* Smooth Progress Bar */}
      <div
        className="w-full h-2 rounded-full bg-[#F1F5F9] overflow-hidden"
        role="progressbar"
        aria-valuenow={progress.progressPercent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Tiến độ phân tích văn bản AI"
      >
        <div
          className={`h-full rounded-full transition-[width] duration-300 ease-out ${
            isError
              ? 'bg-[#DC2626]'
              : isCompleted
              ? 'bg-[#16A34A]'
              : 'bg-[#991B1B]'
          }`}
          style={{ width: `${Math.max(4, Math.min(100, progress.progressPercent))}%` }}
        />
      </div>

      {/* 4 Editorial Numbered Analysis Steps */}
      <ol className="divide-y divide-[#E2E8F0] border-t border-[#E2E8F0]">
        {progress.steps.map((item) => {
          const isStepDone = item.status === 'done';
          const isStepActive = item.status === 'active';
          const isStepError = item.status === 'error';
          const durationText = formatStepDurationCompact(item.durationMs);

          return (
            <li
              key={item.id}
              className={`py-2.5 flex items-start justify-between gap-3 transition-colors ${
                isStepActive ? 'text-[#09090B]' : ''
              }`}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <span className="mt-0.5 shrink-0" aria-hidden="true">
                  {isStepDone ? (
                    <CheckCircle2 className="w-4 h-4 text-[#16A34A]" />
                  ) : isStepActive ? (
                    <Loader2 className="w-4 h-4 text-[#991B1B] animate-spin" />
                  ) : isStepError ? (
                    <AlertCircle className="w-4 h-4 text-[#DC2626]" />
                  ) : (
                    <span className="w-4 h-4 rounded-full border border-[#CBD5E1] inline-block" />
                  )}
                </span>

                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-x-1.5 text-[13px]">
                    <span
                      className={`font-mono text-xs font-bold tabular-nums ${
                        isStepActive || isStepError
                          ? 'text-[#991B1B]'
                          : isStepDone
                          ? 'text-[#166534]'
                          : 'text-[#94A3B8]'
                      }`}
                    >
                      {item.numberLabel}.
                    </span>
                    <span
                      className={`font-bold ${
                        isStepActive
                          ? 'text-[#09090B]'
                          : isStepDone
                          ? 'text-[#1E293B]'
                          : isStepError
                          ? 'text-[#991B1B]'
                          : 'text-[#64748B]'
                      }`}
                    >
                      {item.title}
                    </span>
                  </div>

                  {(isStepActive || isStepDone || isStepError) && (
                    <p
                      className={`text-xs mt-0.5 leading-relaxed ${
                        isStepError
                          ? 'text-[#991B1B] font-medium'
                          : isStepActive
                          ? 'text-[#475569]'
                          : 'text-[#64748B]'
                      }`}
                    >
                      {isStepError
                        ? progress.errorMessage
                        : isStepDone
                        ? item.doneDetail
                        : item.activeDetail}
                    </p>
                  )}
                </div>
              </div>

              <div className="shrink-0 text-right font-mono text-[11px] tabular-nums pt-0.5">
                {isStepDone ? (
                  <span className="font-semibold text-[#166534]">
                    Xong{durationText ? ` · ${durationText}` : ''}
                  </span>
                ) : isStepActive ? (
                  <span className="font-bold text-[#991B1B]">Đang chạy</span>
                ) : isStepError ? (
                  <span className="font-bold text-[#DC2626]">Dừng tại đây</span>
                ) : (
                  <span className="text-[#94A3B8]">Chờ</span>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
