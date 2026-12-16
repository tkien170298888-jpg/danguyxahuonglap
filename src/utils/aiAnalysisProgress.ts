import type { AiExtractionFocus } from './aiWorkspaceUi';

export type AiAnalysisStepId = 'prepare' | 'read' | 'analyze' | 'normalize';

export type AiAnalysisStepStatus = 'pending' | 'active' | 'done' | 'error';

export interface AiAnalysisStepItem {
  id: AiAnalysisStepId;
  numberLabel: string;
  title: string;
  activeDetail: string;
  doneDetail: string;
  status: AiAnalysisStepStatus;
  durationMs: number | null;
}

export interface AiAnalysisProgressState {
  active: boolean;
  startedAtMs: number;
  stageStartedAtMs: number;
  elapsedMs: number;
  currentStepId: AiAnalysisStepId;
  progressPercent: number;
  contextSummary: string;
  detailMessage: string;
  completedSummary: string | null;
  errorMessage: string | null;
  steps: AiAnalysisStepItem[];
}

const STEP_ORDER: readonly AiAnalysisStepId[] = ['prepare', 'read', 'analyze', 'normalize'];

export function buildAiInputContextLabel(params: {
  fileCount: number;
  totalBytes: number;
  textLength: number;
  focus: AiExtractionFocus;
}): string {
  const parts: string[] = [];
  if (params.fileCount > 0) {
    const sizeText =
      params.totalBytes >= 1024 * 1024
        ? `${(params.totalBytes / (1024 * 1024)).toFixed(1)} MB`
        : `${Math.max(1, Math.round(params.totalBytes / 1024))} KB`;
    parts.push(`${params.fileCount} tệp (${sizeText})`);
  }
  if (params.textLength > 0) {
    parts.push(`${params.textLength.toLocaleString('vi-VN')} ký tự văn bản`);
  }
  const modeLabel =
    params.focus === 'targets' ? 'Chỉ tách Chỉ tiêu' : 'Nhiệm vụ & Chỉ tiêu';
  if (parts.length === 0) return modeLabel;
  return `${parts.join(' + ')} · ${modeLabel}`;
}

export function createInitialAiProgressState(params: {
  nowMs: number;
  fileCount: number;
  totalBytes: number;
  textLength: number;
  focus: AiExtractionFocus;
}): AiAnalysisProgressState {
  const isTargetsOnly = params.focus === 'targets';
  const prepareDetail =
    params.fileCount > 0
      ? `Đang kiểm tra và chuẩn hóa ${params.fileCount} tệp tải lên…`
      : 'Đang kiểm tra và làm sạch nội dung văn bản đầu vào…';

  const steps: AiAnalysisStepItem[] = [
    {
      id: 'prepare',
      numberLabel: '01',
      title: 'Tiếp nhận & chuẩn hóa dữ liệu',
      activeDetail: prepareDetail,
      doneDetail:
        params.fileCount > 0
          ? `Đã chuẩn hóa xong ${params.fileCount} tệp sẵn sàng gửi AI`
          : 'Đã chuẩn hóa xong nội dung văn bản đầu vào',
      status: 'active',
      durationMs: null,
    },
    {
      id: 'read',
      numberLabel: '02',
      title: 'Đọc văn bản & nhận diện nội dung',
      activeDetail: 'Đang kết nối máy chủ AI, đọc bố cục, số hiệu công văn và nội dung chỉ đạo…',
      doneDetail: 'Đã nhận diện cấu trúc và nội dung văn bản',
      status: 'pending',
      durationMs: null,
    },
    {
      id: 'analyze',
      numberLabel: '03',
      title: isTargetsOnly
        ? 'Phân tích chỉ tiêu phát triển bằng AI'
        : 'Phân tích nhiệm vụ & chỉ tiêu bằng AI',
      activeDetail: isTargetsOnly
        ? 'AI đang bóc tách tên chỉ tiêu, đơn vị tính, kế hoạch và thực hiện…'
        : 'AI đang bóc tách từng đầu việc, hạn hoàn thành, lãnh đạo phụ trách và chỉ tiêu…',
      doneDetail: isTargetsOnly
        ? 'Đã hoàn tất bóc tách danh sách chỉ tiêu'
        : 'Đã hoàn tất bóc tách nhiệm vụ & chỉ tiêu',
      status: 'pending',
      durationMs: null,
    },
    {
      id: 'normalize',
      numberLabel: '04',
      title: 'Đối chiếu đơn vị & hoàn thiện danh sách',
      activeDetail: 'Đang khớp đơn vị chủ trì, cán bộ phụ trách, sinh mã và kiểm tra trùng lặp…',
      doneDetail: 'Sẵn sàng mở bảng rà soát',
      status: 'pending',
      durationMs: null,
    },
  ];

  return {
    active: true,
    startedAtMs: params.nowMs,
    stageStartedAtMs: params.nowMs,
    elapsedMs: 0,
    currentStepId: 'prepare',
    progressPercent: 8,
    contextSummary: buildAiInputContextLabel(params),
    detailMessage: prepareDetail,
    completedSummary: null,
    errorMessage: null,
    steps,
  };
}

export function advanceAiProgressStage(
  state: AiAnalysisProgressState,
  nextStepId: AiAnalysisStepId,
  nowMs: number,
  customDetail?: string
): AiAnalysisProgressState {
  const nextIndex = STEP_ORDER.indexOf(nextStepId);
  if (nextIndex < 0) return state;

  const currentStageElapsed = Math.max(0, nowMs - state.stageStartedAtMs);
  const baseFloorPercent: Record<AiAnalysisStepId, number> = {
    prepare: 12,
    read: 32,
    analyze: 56,
    normalize: 93,
  };

  const steps: AiAnalysisStepItem[] = state.steps.map((step, idx) => {
    if (idx < nextIndex) {
      const wasActive = step.status === 'active';
      return {
        ...step,
        status: 'done',
        durationMs: step.durationMs ?? (wasActive ? currentStageElapsed : 0),
      };
    }
    if (idx === nextIndex) {
      return {
        ...step,
        status: 'active',
        activeDetail: customDetail || step.activeDetail,
      };
    }
    return {
      ...step,
      status: 'pending',
    };
  });

  const activeStep = steps[nextIndex];
  return {
    ...state,
    active: true,
    stageStartedAtMs: nextStepId === state.currentStepId ? state.stageStartedAtMs : nowMs,
    elapsedMs: Math.max(state.elapsedMs, nowMs - state.startedAtMs),
    currentStepId: nextStepId,
    progressPercent: Math.max(state.progressPercent, baseFloorPercent[nextStepId]),
    detailMessage: customDetail || activeStep.activeDetail,
    steps,
  };
}

export function tickAiProgressElapsed(
  state: AiAnalysisProgressState,
  nowMs: number
): AiAnalysisProgressState {
  if (!state.active || state.errorMessage || state.completedSummary) {
    return state;
  }

  const elapsedMs = Math.max(0, nowMs - state.startedAtMs);
  const stageElapsedMs = Math.max(0, nowMs - state.stageStartedAtMs);

  // Auto-transition from 'read' -> 'analyze' after ~1.8s of waiting for Gemini so users see real progression
  if (state.currentStepId === 'read' && stageElapsedMs >= 1800) {
    return advanceAiProgressStage(state, 'analyze', nowMs);
  }

  let targetPercent = state.progressPercent;
  if (state.currentStepId === 'prepare') {
    targetPercent = Math.min(26, 8 + Math.round((stageElapsedMs / 1500) * 18));
  } else if (state.currentStepId === 'read') {
    targetPercent = Math.min(52, 32 + Math.round((stageElapsedMs / 1800) * 20));
  } else if (state.currentStepId === 'analyze') {
    // Asymptotic smooth curve from 56% -> 91% so it never freezes or falsely hits 100% before server responds
    const ratio = 1 - Math.exp(-stageElapsedMs / 9500);
    targetPercent = Math.min(91, Math.round(56 + ratio * 35));
  } else if (state.currentStepId === 'normalize') {
    targetPercent = Math.min(98, 93 + Math.round((stageElapsedMs / 600) * 5));
  }

  return {
    ...state,
    elapsedMs,
    progressPercent: Math.max(state.progressPercent, targetPercent),
  };
}

export function markAiProgressCompleted(
  state: AiAnalysisProgressState,
  nowMs: number,
  counts: { taskCount: number; targetCount: number }
): AiAnalysisProgressState {
  const totalElapsedMs = Math.max(state.elapsedMs, nowMs - state.startedAtMs);
  const stageElapsedMs = Math.max(0, nowMs - state.stageStartedAtMs);
  const parts: string[] = [];
  if (counts.taskCount > 0) parts.push(`${counts.taskCount} nhiệm vụ`);
  if (counts.targetCount > 0) parts.push(`${counts.targetCount} chỉ tiêu`);
  const summary =
    parts.length > 0
      ? `Hoàn tất phân tích · Tìm thấy ${parts.join(' và ')}`
      : 'Hoàn tất phân tích văn bản';

  return {
    ...state,
    active: false,
    elapsedMs: totalElapsedMs,
    currentStepId: 'normalize',
    progressPercent: 100,
    detailMessage: summary,
    completedSummary: summary,
    errorMessage: null,
    steps: state.steps.map((step) => ({
      ...step,
      status: 'done',
      durationMs: step.durationMs ?? (step.status === 'active' ? stageElapsedMs : 0),
    })),
  };
}

export function markAiProgressFailed(
  state: AiAnalysisProgressState,
  nowMs: number,
  errorMessage: string
): AiAnalysisProgressState {
  const totalElapsedMs = Math.max(state.elapsedMs, nowMs - state.startedAtMs);
  const stageElapsedMs = Math.max(0, nowMs - state.stageStartedAtMs);

  return {
    ...state,
    active: false,
    elapsedMs: totalElapsedMs,
    detailMessage: errorMessage,
    errorMessage,
    steps: state.steps.map((step) => {
      if (step.id === state.currentStepId) {
        return {
          ...step,
          status: 'error',
          durationMs: stageElapsedMs,
        };
      }
      return step;
    }),
  };
}

export function formatElapsedDuration(ms: number): string {
  const safeMs = Math.max(0, Number.isFinite(ms) ? ms : 0);
  const totalTenths = Math.floor(safeMs / 100);
  const tenths = totalTenths % 10;
  const totalSeconds = Math.floor(totalTenths / 10);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${tenths}s`;
}

export function formatStepDurationCompact(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '';
  if (ms < 100) return '<0.1s';
  return `${(ms / 1000).toFixed(1)}s`;
}
