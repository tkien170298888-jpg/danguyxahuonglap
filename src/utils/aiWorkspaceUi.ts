import type { AiStatusSnapshot } from './aiTaskParser';
import {
  formatGeminiModelHumanName,
  type AiModelPreference,
} from './aiModelPolicy';

export type AiExtractionFocus = 'all' | 'targets';

export type AiReadinessTone = 'loading' | 'ready' | 'warning' | 'error';

export interface AiReadinessSummary {
  tone: AiReadinessTone;
  statusLabel: string;
  modelLabel: string;
  isReady: boolean;
}

export interface AiWorkspaceFocusMeta {
  focus: AiExtractionFocus;
  shortLabel: string;
  headline: string;
  description: string;
  dropzoneTitle: string;
  dropzoneSubtext: string;
  modalTitle: string;
  modalSubtitle: string;
  pastePlaceholder: string;
}

export function resolveEffectiveAiExtractionFocus(
  requested: AiExtractionFocus,
  canManageTargets: boolean
): AiExtractionFocus {
  if (!canManageTargets && requested === 'targets') {
    return 'all';
  }
  return requested === 'targets' ? 'targets' : 'all';
}

export function getAiWorkspaceFocusMeta(
  requested: AiExtractionFocus,
  canManageTargets: boolean
): AiWorkspaceFocusMeta {
  const focus = resolveEffectiveAiExtractionFocus(requested, canManageTargets);

  if (focus === 'targets') {
    return {
      focus: 'targets',
      shortLabel: 'Chỉ tách Chỉ tiêu',
      headline: 'Bóc tách chỉ tiêu từ văn bản',
      description:
        'Tập trung trích xuất chỉ tiêu định lượng (KT-XH, NQ 57, kết nạp Đảng, đầu tư công) và phân loại theo kỳ.',
      dropzoneTitle: 'Kéo thả văn bản hoặc bảng số liệu chỉ tiêu vào đây',
      dropzoneSubtext:
        'Bấm để chọn tệp · PDF, Word (.docx), Excel (.xlsx, .xls, .csv), TXT/MD hoặc ảnh · Tối đa 8 tệp (50 MB)',
      modalTitle: 'Tải văn bản lên & Bóc tách Chỉ tiêu AI',
      modalSubtitle:
        'Hợp nhất tối đa 8 tệp hoặc ảnh trang tài liệu để trích xuất các chỉ tiêu phát triển định lượng vào một lượt gọi Gemini hoặc qua Gemini Web.',
      pastePlaceholder:
        'Dán toàn văn Nghị quyết, Báo cáo kinh tế - xã hội hoặc bảng chỉ tiêu cần bóc tách…',
    };
  }

  return {
    focus: 'all',
    shortLabel: canManageTargets ? 'Nhiệm vụ & Chỉ tiêu' : 'Nhiệm vụ hành chính',
    headline: 'Bóc tách nhiệm vụ & chỉ tiêu bằng AI',
    description: canManageTargets
      ? 'Tải tệp văn bản, bảng tính, ảnh chụp hoặc dán nội dung chỉ đạo để tự động tách đầu việc và chỉ tiêu.'
      : 'Tải tệp văn bản, bảng tính, ảnh chụp hoặc dán nội dung chỉ đạo để tự động tách đầu việc giao thực hiện.',
    dropzoneTitle: 'Kéo thả tài liệu hoặc ảnh trang văn bản vào đây',
    dropzoneSubtext:
      'Bấm để chọn tệp · PDF, Word (.docx), Excel (.xlsx, .xls, .csv), TXT/MD hoặc ảnh · Tối đa 8 tệp (50 MB)',
    modalTitle: 'Tải văn bản lên & Bóc tách nhiệm vụ AI',
    modalSubtitle:
      'Hợp nhất tối đa 8 tệp/ảnh trang văn bản vào một lượt phân tích Gemini API hoặc dùng Cầu nối Gemini Web không cần API Key.',
    pastePlaceholder:
      'Dán toàn văn Công văn, Thông báo kết luận cuộc họp hoặc văn bản chỉ đạo cần bóc tách…',
  };
}

export function formatAiReadinessSummary(params: {
  aiStatus: AiStatusSnapshot | null;
  aiStatusError: string | null;
  aiModelPref: AiModelPreference;
}): AiReadinessSummary {
  const { aiStatus, aiStatusError, aiModelPref } = params;
  const fallbackModel =
    aiModelPref === 'auto'
      ? aiStatus?.activeModel || 'gemini-4-hydrogen'
      : aiModelPref;
  const modelLabel = formatGeminiModelHumanName(fallbackModel);

  if (aiStatus) {
    if (aiStatus.configured) {
      return {
        tone: 'ready',
        statusLabel: 'Gemini sẵn sàng',
        modelLabel,
        isReady: true,
      };
    }
    return {
      tone: 'warning',
      statusLabel: 'Dùng được Gemini Web (chưa bật API máy chủ)',
      modelLabel,
      isReady: false,
    };
  }

  if (aiStatusError) {
    return {
      tone: 'error',
      statusLabel: 'Chưa kết nối API máy chủ (có thể dùng Gemini Web)',
      modelLabel,
      isReady: false,
    };
  }

  return {
    tone: 'loading',
    statusLabel: 'Đang kiểm tra kết nối AI…',
    modelLabel,
    isReady: false,
  };
}
