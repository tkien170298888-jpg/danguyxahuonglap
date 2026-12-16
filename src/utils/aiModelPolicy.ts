export const FREE_GEMINI_DEFAULT_MODEL = 'gemini-4-hydrogen' as const;
export const FREE_GEMINI_LITE_MODEL = 'gemini-3.5-flash-lite' as const;

export const ALLOWED_FREE_GEMINI_MODELS = [
  FREE_GEMINI_DEFAULT_MODEL,
  FREE_GEMINI_LITE_MODEL,
] as const;

export type AllowedFreeGeminiModel = (typeof ALLOWED_FREE_GEMINI_MODELS)[number];
export type AiModelPreference = 'auto' | AllowedFreeGeminiModel;

export type AiModelAssignmentSource =
  | 'google_account_auto'
  | 'user_free_choice'
  | 'free_lite_auto'
  | 'free_default'
  | 'env'
  | 'override';

export interface AiModelOptionMeta {
  id: AiModelPreference;
  label: string;
  shortLabel: string;
  description: string;
  tierLabel: string;
}

export const AI_MODEL_PREFERENCE_OPTIONS: readonly AiModelOptionMeta[] = [
  {
    id: 'auto',
    label: 'Tự động tối ưu (Gemini miễn phí)',
    shortLabel: 'Tự động tối ưu',
    description:
      'Tự gán Gemini 4 Hydrogen khi xử lý PDF/ảnh hoặc tải nhiều tệp; tự chuyển Gemini Flash Lite cho văn bản ngắn và dự phòng miễn phí.',
    tierLabel: 'Miễn phí · Tự động',
  },
  {
    id: FREE_GEMINI_DEFAULT_MODEL,
    label: 'Gemini 4 Hydrogen (Mặc định miễn phí)',
    shortLabel: 'Gemini 4 Hydrogen',
    description:
      'Mô hình miễn phí tiêu chuẩn, bóc tách tốt tài liệu PDF, Word, Excel và ảnh chụp nhiều trang.',
    tierLabel: 'Miễn phí · Chuẩn',
  },
  {
    id: FREE_GEMINI_LITE_MODEL,
    label: 'Gemini Flash Lite (Miễn phí siêu tốc)',
    shortLabel: 'Gemini Flash Lite',
    description:
      'Mô hình miễn phí gọn nhẹ nhất, tốc độ phản hồi nhanh và tiết kiệm hạn mức API tối đa.',
    tierLabel: 'Miễn phí · Siêu tốc',
  },
] as const;

const VALID_MODEL_NAME_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{2,79}$/;

export function normalizeAiModelPreference(raw: unknown): AiModelPreference {
  if (typeof raw !== 'string') return 'auto';
  const cleaned = raw.trim();
  if (cleaned === FREE_GEMINI_DEFAULT_MODEL) return FREE_GEMINI_DEFAULT_MODEL;
  if (cleaned === FREE_GEMINI_LITE_MODEL) return FREE_GEMINI_LITE_MODEL;
  return 'auto';
}

export function isAllowedFreeGeminiModel(model: string): model is AllowedFreeGeminiModel {
  return (
    model === FREE_GEMINI_DEFAULT_MODEL || model === FREE_GEMINI_LITE_MODEL
  );
}

export interface ResolveAssignedGeminiModelInput {
  preferredModel?: string;
  overrideModel?: string;
  authProvider?: string;
  authEmail?: string;
  hasBinaryMedia?: boolean;
  textLength?: number;
  env?: Record<string, string | undefined>;
}

export interface ResolvedAssignedGeminiModel {
  model: string;
  assignmentSource: AiModelAssignmentSource;
  assignmentReason: string;
  isGoogleAccountAuto: boolean;
  isFreeTierModel: boolean;
}

export function resolveAssignedGeminiModel(
  input: ResolveAssignedGeminiModelInput = {}
): ResolvedAssignedGeminiModel {
  const env = input.env ?? {};
  const rawOverride = (input.overrideModel ?? '').trim();
  if (rawOverride && VALID_MODEL_NAME_REGEX.test(rawOverride)) {
    return {
      model: rawOverride,
      assignmentSource: 'override',
      assignmentReason: `Chỉ định trực tiếp mô hình ${rawOverride}`,
      isGoogleAccountAuto: false,
      isFreeTierModel: isAllowedFreeGeminiModel(rawOverride),
    };
  }

  const normalizedPref = normalizeAiModelPreference(input.preferredModel);
  const authProvider = (input.authProvider ?? '').trim().toLowerCase();
  const authEmail = (input.authEmail ?? '').trim();
  const isGoogleLogin = authProvider === 'google.com';

  // Explicit free model choice by signed-in or preview user (always stays inside free allowlist)
  if (normalizedPref !== 'auto') {
    const label =
      normalizedPref === FREE_GEMINI_LITE_MODEL
        ? 'Gemini Flash Lite (Miễn phí siêu tốc)'
        : 'Gemini 4 Hydrogen (Mặc định miễn phí)';
    return {
      model: normalizedPref,
      assignmentSource: 'user_free_choice',
      assignmentReason: `Người dùng chọn ${label}`,
      isGoogleAccountAuto: false,
      isFreeTierModel: true,
    };
  }

  // Google account login auto-assignment
  if (isGoogleLogin) {
    const googleEnvModel = (env.GOOGLE_AUTH_GEMINI_MODEL ?? '').trim();
    const serverEnvModel = (env.GEMINI_MODEL ?? '').trim();
    const chosen =
      googleEnvModel && VALID_MODEL_NAME_REGEX.test(googleEnvModel)
        ? googleEnvModel
        : serverEnvModel && VALID_MODEL_NAME_REGEX.test(serverEnvModel)
          ? serverEnvModel
          : FREE_GEMINI_DEFAULT_MODEL;
    const accountHint = authEmail ? ` (${authEmail})` : '';
    return {
      model: chosen,
      assignmentSource: 'google_account_auto',
      assignmentReason: `Tự động gán cho tài khoản đăng nhập Google${accountHint}`,
      isGoogleAccountAuto: true,
      isFreeTierModel: isAllowedFreeGeminiModel(chosen) || chosen === FREE_GEMINI_DEFAULT_MODEL,
    };
  }

  // Explicit server-wide environment override
  const rawEnv = (env.GEMINI_MODEL ?? '').trim();
  if (rawEnv && VALID_MODEL_NAME_REGEX.test(rawEnv)) {
    return {
      model: rawEnv,
      assignmentSource: 'env',
      assignmentReason: `Cấu hình máy chủ GEMINI_MODEL (${rawEnv})`,
      isGoogleAccountAuto: false,
      isFreeTierModel: isAllowedFreeGeminiModel(rawEnv),
    };
  }

  // Automatic free-tier optimization: use Gemini Flash Lite for standard plain-text/Office extracts
  // (up to ~18k chars including catalog prompt), and Gemini 4 Hydrogen for PDF, images, or very large batches.
  const hasBinaryMedia = Boolean(input.hasBinaryMedia);
  const textLength = Math.max(0, Number(input.textLength) || 0);
  if (!hasBinaryMedia && textLength > 0 && textLength <= 18_000) {
    return {
      model: FREE_GEMINI_LITE_MODEL,
      assignmentSource: 'free_lite_auto',
      assignmentReason: 'Tự động tối ưu văn bản bằng Gemini Flash Lite miễn phí',
      isGoogleAccountAuto: false,
      isFreeTierModel: true,
    };
  }

  return {
    model: FREE_GEMINI_DEFAULT_MODEL,
    assignmentSource: 'free_default',
    assignmentReason: 'Mặc định miễn phí Gemini (Gemini 4 Hydrogen)',
    isGoogleAccountAuto: false,
    isFreeTierModel: true,
  };
}

/**
 * Selects an alternate active free-tier Gemini model when the primary model
 * returns 404 (not available for current key) or 429/503 (free-tier rate limit).
 */
export function getFreeFallbackModel(failedModel: string): string | null {
  const clean = failedModel.trim();
  if (!clean) return null;
  if (clean === FREE_GEMINI_DEFAULT_MODEL) {
    return FREE_GEMINI_LITE_MODEL;
  }
  if (clean === FREE_GEMINI_LITE_MODEL) {
    return FREE_GEMINI_DEFAULT_MODEL;
  }
  // If a custom env model is unavailable on a free key, fall back to standard free Gemini 4 Hydrogen.
  return FREE_GEMINI_DEFAULT_MODEL;
}

/**
 * Strips invisible characters, normalizes line endings, trims trailing spaces per line,
 * and collapses excessive blank lines to cut prompt tokens without losing document meaning.
 */
export function compactPromptText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function formatGeminiModelHumanName(modelId: string): string {
  const clean = (modelId || '').trim();
  if (clean === FREE_GEMINI_DEFAULT_MODEL) return 'Gemini 4 Hydrogen';
  if (clean === FREE_GEMINI_LITE_MODEL) return 'Gemini Flash Lite';
  return clean || 'Gemini 4 Hydrogen';
}
