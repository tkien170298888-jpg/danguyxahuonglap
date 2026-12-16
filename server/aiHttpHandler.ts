import {
  AiExtractionHttpError,
  autoConfigureFreeGemini,
  diagnoseGeminiConnection,
  extractTasksFromDocumentRequest,
  getAiStatusSnapshot,
  isGeminiConfigured,
  resolveGeminiModelName,
} from './aiTaskExtractor.ts';
import { requireVerifiedAdmin, StorageHttpError } from './storageService.ts';

export type AiBackendRuntime =
  | 'express-node'
  | 'vercel-function'
  | 'netlify-function'
  | 'cloudflare-pages-function';

export interface PlatformAiRequest {
  method: string;
  action: string;
  body?: unknown;
  query?: Record<string, string | undefined>;
  origin?: string;
  authorization?: string;
  cookie?: string;
  runtime: AiBackendRuntime;
  env?: Record<string, string | undefined>;
}

export interface PlatformAiResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

/**
 * Resolves exact-match CORS headers from ALLOWED_ORIGINS (comma-separated list).
 * Never emits wildcard "*" on authenticated/API endpoints.
 */
export function buildCorsHeaders(
  origin: string | undefined,
  env: Record<string, string | undefined> = process.env
): Record<string, string> {
  const baseHeaders: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  };
  const cleanOrigin = (origin ?? '').trim();
  const allowedRaw = (env.ALLOWED_ORIGINS ?? '').trim();
  if (!cleanOrigin || !allowedRaw) {
    return baseHeaders;
  }

  const allowedList = allowedRaw
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  const normalizedOrigin = cleanOrigin.replace(/\/+$/, '');
  if (allowedList.includes(normalizedOrigin)) {
    return {
      ...baseHeaders,
      'Access-Control-Allow-Origin': normalizedOrigin,
      Vary: 'Origin',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept',
    };
  }
  return baseHeaders;
}

export function normalizeAiAction(rawPathOrAction: string): string {
  const cleaned = rawPathOrAction
    .split('?')[0]
    .replace(/^\/+/, '')
    .replace(/^api\/ai\/?/, '')
    .replace(/^api\/?/, '')
    .replace(/^\.netlify\/functions\/ai\/?/, '')
    .replace(/\/+$/, '')
    .toLowerCase();
  return cleaned;
}

/**
 * Shared platform-independent AI API router used across Express, Vercel Functions,
 * Netlify Functions, and self-hosted Node servers.
 */
export async function handleAiApiRequest(
  req: PlatformAiRequest
): Promise<PlatformAiResponse> {
  const env = req.env ?? process.env;
  const method = (req.method || 'GET').toUpperCase();
  const action = normalizeAiAction(req.action);
  const headers = buildCorsHeaders(req.origin, env);

  if (method === 'OPTIONS') {
    return { status: 204, headers, body: null };
  }

  if (action === 'health' && method === 'GET') {
    return {
      status: 200,
      headers,
      body: {
        ok: true,
        runtime: req.runtime,
        aiConfigured: isGeminiConfigured(undefined, env),
        activeModel: resolveGeminiModelName(undefined, env),
      },
    };
  }

  if (action === 'status' && method === 'GET') {
    const bodyObj =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const rawQueryIdx = req.action.indexOf('?');
    const queryFromAction =
      rawQueryIdx >= 0 ? new URLSearchParams(req.action.slice(rawQueryIdx + 1)) : null;
    const preferredModel =
      req.query?.model ||
      req.query?.preferredModel ||
      queryFromAction?.get('model') ||
      queryFromAction?.get('preferredModel') ||
      (typeof bodyObj.preferredModel === 'string' ? bodyObj.preferredModel : undefined);
    return {
      status: 200,
      headers,
      body: getAiStatusSnapshot(undefined, Date.now(), env, {
        preferredModel,
      }),
    };
  }

  if (action === 'diagnose' && method === 'POST') {
    try {
      await requireVerifiedAdmin(
        req.authorization,
        req.cookie ? { headers: { cookie: req.cookie, authorization: req.authorization } } : undefined
      );
    } catch (err) {
      if (err instanceof StorageHttpError) {
        return { status: err.statusCode, headers, body: { error: err.message } };
      }
      return {
        status: 403,
        headers,
        body: { error: 'Chỉ Quản trị viên đã đăng nhập mới có quyền chạy kiểm tra kết nối AI.' },
      };
    }

    try {
      const bodyObj =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const model =
        typeof bodyObj.preferredModel === 'string' ? bodyObj.preferredModel : undefined;
      const result = await diagnoseGeminiConnection({
        env,
        runtime: req.runtime,
        model,
      });
      return {
        status: 200,
        headers,
        body: result,
      };
    } catch (err) {
      return {
        status: 500,
        headers,
        body: {
          error:
            err instanceof Error
              ? err.message
              : 'Không thể thực hiện kiểm tra kết nối AI trên máy chủ.',
        },
      };
    }
  }

  if (action === 'auto-configure' && method === 'POST') {
    try {
      const result = await autoConfigureFreeGemini({
        env,
        runtime: req.runtime,
      });
      return {
        status: 200,
        headers,
        body: result,
      };
    } catch (err) {
      return {
        status: 500,
        headers,
        body: {
          error:
            err instanceof Error
              ? err.message
              : 'Không thể tự động cấu hình Gemini AI miễn phí trên máy chủ.',
        },
      };
    }
  }

  if (action === 'extract-tasks' && method === 'POST') {
    try {
      const bodyObj =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const preferredModel =
        typeof bodyObj.preferredModel === 'string' ? bodyObj.preferredModel : undefined;
      const result = await extractTasksFromDocumentRequest(req.body, {
        env,
        preferredModel,
      });
      return { status: 200, headers, body: result };
    } catch (err) {
      if (err instanceof AiExtractionHttpError) {
        return { status: err.statusCode, headers, body: { error: err.message } };
      }
      return {
        status: 500,
        headers,
        body: {
          error: 'Đã xảy ra lỗi không mong muốn khi bóc tách nhiệm vụ từ văn bản.',
        },
      };
    }
  }

  if (action === 'extract-completion' && method === 'POST') {
    try {
      const bodyObj =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const preferredModel =
        typeof bodyObj.preferredModel === 'string' ? bodyObj.preferredModel : undefined;
      const payload =
        req.body && typeof req.body === 'object'
          ? {
              ...bodyObj,
              extractionMode: 'completion',
            }
          : req.body;
      const result = await extractTasksFromDocumentRequest(payload, {
        env,
        preferredModel,
      });
      return { status: 200, headers, body: result };
    } catch (err) {
      if (err instanceof AiExtractionHttpError) {
        return { status: err.statusCode, headers, body: { error: err.message } };
      }
      return {
        status: 500,
        headers,
        body: {
          error: 'Đã xảy ra lỗi không mong muốn khi phân tích văn bản hoàn thành.',
        },
      };
    }
  }

  if (action === 'extract-targets' && method === 'POST') {
    try {
      const bodyObj =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const preferredModel =
        typeof bodyObj.preferredModel === 'string' ? bodyObj.preferredModel : undefined;
      const payload =
        req.body && typeof req.body === 'object'
          ? {
              ...bodyObj,
              extractionMode: 'targets_only',
              includeTargets: true,
            }
          : req.body;
      const result = await extractTasksFromDocumentRequest(payload, {
        env,
        preferredModel,
      });
      return { status: 200, headers, body: result };
    } catch (err) {
      if (err instanceof AiExtractionHttpError) {
        return { status: err.statusCode, headers, body: { error: err.message } };
      }
      return {
        status: 500,
        headers,
        body: {
          error: 'Đã xảy ra lỗi không mong muốn khi bóc tách chỉ tiêu phát triển từ tài liệu.',
        },
      };
    }
  }

  return {
    status: 404,
    headers,
    body: { error: 'Không tìm thấy đường dẫn API AI yêu cầu.' },
  };
}
