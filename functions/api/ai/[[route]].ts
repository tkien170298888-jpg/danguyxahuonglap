interface CloudflareEnv {
  GEMINI_API_KEY?: string;
  GOOGLE_API_KEY?: string;
  GEMINI_MODEL?: string;
  ALLOWED_ORIGINS?: string;
}

interface CloudflarePagesContext {
  request: Request;
  env: CloudflareEnv;
  params?: { route?: string | string[] };
}

const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
const VALID_MODEL_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{2,79}$/;
const GEMINI_REST_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

function resolveKey(env: CloudflareEnv): string {
  const raw = (env.GEMINI_API_KEY || env.GOOGLE_API_KEY || '').trim();
  if (!raw || raw === 'MY_GEMINI_API_KEY' || raw.startsWith('MY_')) return '';
  return raw;
}

function resolveModelInfo(env: CloudflareEnv): { model: string; source: 'env' | 'default' } {
  const raw = (env.GEMINI_MODEL || '').trim();
  if (raw && VALID_MODEL_REGEX.test(raw)) {
    return { model: raw, source: 'env' };
  }
  return { model: DEFAULT_GEMINI_MODEL, source: 'default' };
}

function supportsThinkingLevel(model: string): boolean {
  const clean = model.trim().toLowerCase();
  if (!clean || clean.includes('flash-lite')) return false;
  return /^gemini-[34]/i.test(clean);
}

function buildHeaders(request: Request, env: CloudflareEnv): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  };
  const origin = request.headers.get('origin')?.trim() || '';
  const allowed = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  if (origin && allowed.includes(origin.replace(/\/+$/, ''))) {
    headers['Access-Control-Allow-Origin'] = origin.replace(/\/+$/, '');
    headers['Vary'] = 'Origin';
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, Accept';
  }
  return headers;
}

function jsonResponse(
  body: unknown,
  status: number,
  headers: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

function classifyRestError(status: number, rawMessage: string, model: string): {
  statusCode: number;
  code: string;
  message: string;
} {
  const lower = rawMessage.toLowerCase();
  if (status === 429 || rawMessage.includes('RESOURCE_EXHAUSTED') || lower.includes('quota')) {
    return {
      statusCode: 429,
      code: 'quota_exceeded',
      message:
        'Gemini API đã vượt hạn mức truy vấn hoặc hết quota của khóa hiện tại (429 RESOURCE_EXHAUSTED). Vui lòng kiểm tra hạn mức/thanh toán trên Google AI Studio hoặc thử lại sau.',
    };
  }
  if (status === 404 || rawMessage.includes('NOT_FOUND')) {
    return {
      statusCode: 502,
      code: 'model_not_found',
      message: `Mô hình AI "${model}" không khả dụng hoặc chưa được hỗ trợ cho API Key hiện tại (404 NOT_FOUND). Hãy đặt biến môi trường GEMINI_MODEL sang mô hình được hỗ trợ (ví dụ: gemini-4-hydrogen hoặc gemini-3.5-flash-lite).`,
    };
  }
  if (status === 401 || rawMessage.includes('API_KEY_INVALID') || lower.includes('api key not valid')) {
    return {
      statusCode: 503,
      code: 'invalid_key',
      message:
        'Khóa GEMINI_API_KEY trên Cloudflare Pages không hợp lệ hoặc đã bị thu hồi. Vui lòng cập nhật lại biến môi trường GEMINI_API_KEY rồi deploy lại.',
    };
  }
  if (status === 403 || rawMessage.includes('PERMISSION_DENIED')) {
    return {
      statusCode: 503,
      code: 'permission_denied',
      message:
        'API Key hiện tại không có quyền gọi Generative Language API / Gemini (403 PERMISSION_DENIED). Vui lòng kiểm tra quyền API của khóa.',
    };
  }
  if (status === 503 || rawMessage.includes('UNAVAILABLE')) {
    return {
      statusCode: 503,
      code: 'service_unavailable',
      message: 'Dịch vụ AI Gemini hiện đang bận tạm thời (503 UNAVAILABLE). Vui lòng thử lại sau ít giây.',
    };
  }
  return {
    statusCode: 502,
    code: 'unknown_error',
    message: 'Không thể kết nối dịch vụ AI Gemini lúc này. Vui lòng chạy kiểm tra kết nối AI hoặc thử lại sau.',
  };
}

/**
 * Checks presence of Bearer session token on edge; full Admin session enforcement
 * is handled by the Node.js Express server.
 */
async function verifyAdminOnEdge(authHeader: string | null): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const raw = (authHeader || '').trim();
  if (!raw.toLowerCase().startsWith('bearer ')) {
    return {
      ok: false,
      status: 401,
      error: 'Vui lòng đăng nhập tài khoản Quản trị để kiểm tra kết nối AI.',
    };
  }
  const token = raw.slice(7).trim();
  if (!token) {
    return { ok: false, status: 401, error: 'Phiên đăng nhập không hợp lệ.' };
  }
  return { ok: true };
}

async function callGeminiRest(params: {
  apiKey: string;
  model: string;
  body: Record<string, unknown>;
}): Promise<{ ok: true; text: string; usage: { promptTokens: number; outputTokens: number; totalTokens: number; cachedContentTokens: number } } | { ok: false; status: number; rawError: string }> {
  const endpoint = `${GEMINI_REST_BASE}/${encodeURIComponent(params.model)}:generateContent`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': params.apiKey,
      'User-Agent': 'aistudio-build',
    },
    body: JSON.stringify(params.body),
  });

  const payload = (await res.json().catch(() => null)) as {
    error?: { message?: string; status?: string };
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
      totalTokenCount?: number;
      cachedContentTokenCount?: number;
    };
  } | null;

  if (!res.ok) {
    const msg = payload?.error?.message || payload?.error?.status || `HTTP ${res.status}`;
    return { ok: false, status: res.status, rawError: msg };
  }

  const text =
    payload?.candidates?.[0]?.content?.parts
      ?.map((p) => p.text || '')
      .join('')
      .trim() || '';
  const usageMeta = payload?.usageMetadata;
  const promptTokens = Math.max(0, Math.round(Number(usageMeta?.promptTokenCount) || 0));
  const outputTokens = Math.max(0, Math.round(Number(usageMeta?.candidatesTokenCount) || 0));
  const totalTokens = Math.max(
    promptTokens + outputTokens,
    Math.round(Number(usageMeta?.totalTokenCount) || 0)
  );
  const cachedContentTokens = Math.max(
    0,
    Math.round(Number(usageMeta?.cachedContentTokenCount) || 0)
  );

  return {
    ok: true,
    text,
    usage: { promptTokens, outputTokens, totalTokens, cachedContentTokens },
  };
}

function decodeBase64ToUtf8(b64: string): string {
  const clean = b64.includes(',') ? b64.slice(b64.indexOf(',') + 1) : b64;
  const binary = atob(clean.replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

export async function onRequest(context: CloudflarePagesContext): Promise<Response> {
  const { request, env, params } = context;
  const headers = buildHeaders(request, env);
  const method = request.method.toUpperCase();

  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers });
  }

  const rawRoute = Array.isArray(params?.route)
    ? params.route.join('/')
    : params?.route || new URL(request.url).pathname.replace(/^\/api\/ai\/?/, '');
  const action = rawRoute.replace(/^\/+|\/+$/g, '').toLowerCase();
  const modelInfo = resolveModelInfo(env);
  const apiKey = resolveKey(env);

  if (action === 'status' && method === 'GET') {
    return jsonResponse(
      {
        configured: Boolean(apiKey),
        activeModel: modelInfo.model,
        singlePassOnly: true,
        cache: { entries: 0, maxEntries: 80, ttlMs: 1800000, hits: 0, savedCalls: 0 },
        session: {
          totalRequests: 0,
          liveGeminiCalls: 0,
          coalescedHits: 0,
          failedRequests: 0,
          promptTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          lastModelUsed: modelInfo.model,
          lastLatencyMs: null,
          lastRequestAtIso: null,
        },
      },
      200,
      headers
    );
  }

  if (action === 'diagnose' && method === 'POST') {
    const authCheck = await verifyAdminOnEdge(request.headers.get('authorization'));
    if (!authCheck.ok) {
      return jsonResponse({ error: authCheck.error }, authCheck.status, headers);
    }

    const startedMs = Date.now();
    if (!apiKey) {
      return jsonResponse(
        {
          ok: false,
          checkedAtIso: new Date(startedMs).toISOString(),
          runtime: 'cloudflare-pages-function',
          keyConfigured: false,
          model: modelInfo.model,
          modelSource: modelInfo.source,
          latencyMs: null,
          statusCode: 503,
          code: 'missing_key',
          message:
            'Chưa cấu hình biến môi trường GEMINI_API_KEY trong Cloudflare Pages → Settings → Environment variables.',
        },
        200,
        headers
      );
    }

    const ping = await callGeminiRest({
      apiKey,
      model: modelInfo.model,
      body: {
        contents: [
          {
            role: 'user',
            parts: [{ text: 'Trả về đúng chuỗi JSON {"ok": true, "service": "gemini"} để kiểm tra kết nối.' }],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          ...(supportsThinkingLevel(modelInfo.model)
            ? { thinkingConfig: { thinkingLevel: 'LOW' } }
            : {}),
        },
      },
    });
    const latencyMs = Math.max(0, Date.now() - startedMs);

    if (!ping.ok) {
      const classified = classifyRestError(ping.status, ping.rawError, modelInfo.model);
      return jsonResponse(
        {
          ok: false,
          checkedAtIso: new Date().toISOString(),
          runtime: 'cloudflare-pages-function',
          keyConfigured: true,
          model: modelInfo.model,
          modelSource: modelInfo.source,
          latencyMs,
          statusCode: classified.statusCode,
          code: classified.code,
          message: classified.message,
        },
        200,
        headers
      );
    }

    return jsonResponse(
      {
        ok: true,
        checkedAtIso: new Date().toISOString(),
        runtime: 'cloudflare-pages-function',
        keyConfigured: true,
        model: modelInfo.model,
        modelSource: modelInfo.source,
        latencyMs,
        statusCode: 200,
        code: 'ok',
        message: `Kết nối Gemini API thành công từ Cloudflare Pages với mô hình ${modelInfo.model} (${latencyMs} ms).`,
        responsePreview: ping.text.slice(0, 120),
      },
      200,
      headers
    );
  }

  if ((action === 'extract-tasks' || action === 'extract-targets') && method === 'POST') {
    if (!apiKey) {
      return jsonResponse(
        {
          error:
            'Hệ thống chưa được cấu hình GEMINI_API_KEY trên Cloudflare Pages. Vui lòng thêm GEMINI_API_KEY trong phần Environment variables rồi triển khai lại.',
        },
        503,
        headers
      );
    }

    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonResponse({ error: 'Dữ liệu JSON gửi lên máy chủ không hợp lệ.' }, 400, headers);
    }

    const targetsOnly = action === 'extract-targets' || body.extractionMode === 'targets_only';
    const rawFiles = Array.isArray(body.files)
      ? body.files
      : body.file && typeof body.file === 'object'
        ? [body.file]
        : [];
    const pastedText = typeof body.text === 'string' ? body.text.trim() : '';

    if (rawFiles.length === 0 && !pastedText) {
      return jsonResponse(
        { error: 'Vui lòng tải lên tệp văn bản hoặc dán nội dung để AI phân tích.' },
        400,
        headers
      );
    }

    const parts: Array<Record<string, unknown>> = [];
    const textBlocks: string[] = [];

    for (let i = 0; i < rawFiles.length && i < 8; i++) {
      const f = rawFiles[i] as { name?: string; mimeType?: string; base64Data?: string };
      const name = String(f?.name || `tep-${i + 1}`);
      const mime = String(f?.mimeType || '').toLowerCase();
      const b64 = String(f?.base64Data || '');
      const ext = name.toLowerCase().split('.').pop() || '';

      if (
        mime.includes('wordprocessingml') ||
        mime.includes('spreadsheetml') ||
        mime.includes('ms-excel') ||
        ext === 'docx' ||
        ext === 'xlsx' ||
        ext === 'xls'
      ) {
        return jsonResponse(
          {
            error: `Tệp "${name}" định dạng Office (.docx/.xlsx) cần môi trường Node.js (Cloud Run, Vercel, Netlify hoặc máy chủ riêng). Trên Cloudflare Pages Edge, vui lòng chuyển tệp sang PDF, CSV, văn bản hoặc ảnh chụp.`,
          },
          400,
          headers
        );
      }

      if (mime === 'text/plain' || mime === 'text/markdown' || mime === 'text/csv' || ext === 'txt' || ext === 'md' || ext === 'csv') {
        const decodedText = decodeBase64ToUtf8(b64).trim();
        if (decodedText) {
          textBlocks.push(`--- NỘI DUNG TỆP ${i + 1} (${name}) ---\n${decodedText.slice(0, 60000)}`);
        }
      } else if (b64) {
        const cleanData = b64.includes(',') ? b64.slice(b64.indexOf(',') + 1).replace(/\s+/g, '') : b64.replace(/\s+/g, '');
        parts.push({
          inlineData: {
            mimeType: mime || 'application/pdf',
            data: cleanData,
          },
        });
      }
    }

    const refDate =
      typeof body.referenceDateIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.referenceDateIso)
        ? body.referenceDateIso
        : new Date().toISOString().slice(0, 10);

    const promptSegments = [`Ngày tham chiếu hiện tại: ${refDate}.`];
    if (Array.isArray(body.unitNames) && body.unitNames.length > 0) {
      promptSegments.push(`Danh sách Đơn vị/Chi bộ: ${body.unitNames.slice(0, 60).join(' | ')}`);
    }
    if (textBlocks.length > 0) {
      promptSegments.push(textBlocks.join('\n\n'));
    }
    if (pastedText) {
      promptSegments.push(`--- NỘI DUNG VĂN BẢN ---\n${pastedText.slice(0, 100000)}`);
    }
    promptSegments.push(
      targetsOnly
        ? 'Hãy trích xuất ĐẦY ĐỦ chỉ tiêu phát triển vào mảng JSON `targets` (mảng `tasks` để rỗng []) theo cấu trúc {documentRef, documentSummary, source, tasks, targets}.'
        : 'Hãy trích xuất số ký hiệu văn bản (`documentRef`), tóm tắt (`documentSummary`), nguồn giao (`source`), danh sách nhiệm vụ (`tasks`) và chỉ tiêu định lượng (`targets`) theo đúng định dạng JSON.'
    );
    parts.push({ text: promptSegments.join('\n\n') });

    const startedMs = Date.now();
    const restResult = await callGeminiRest({
      apiKey,
      model: modelInfo.model,
      body: {
        systemInstruction: {
          parts: [
            {
              text: 'Bạn là chuyên viên tổng hợp Văn phòng Đảng ủy xã Hướng Lập, tỉnh Quảng Trị. Chỉ trích xuất dữ liệu thực sự có trong văn bản, không tự bịa thêm. Trả về JSON hợp lệ với các trường: documentRef, documentSummary, source, tasks (mảng gồm title, leadUnit, coordinatingUnits, focalAgency, primaryLeader, field, deadline YYYY-MM-DD, weight 1..3, resultSummary), targets (mảng gồm category kt_xh|nq_57|ket_nap|dau_tu_cong, periodType term|annual|adhoc, periodLabel, sourceDocument, name, unit, planValue, actualValue, planNumeric, actualNumeric, leadUnit, note).',
            },
          ],
        },
        contents: [{ role: 'user', parts }],
        generationConfig: {
          responseMimeType: 'application/json',
          ...(supportsThinkingLevel(modelInfo.model)
            ? { thinkingConfig: { thinkingLevel: 'LOW' } }
            : {}),
        },
      },
    });

    const latencyMs = Math.max(0, Date.now() - startedMs);
    if (!restResult.ok) {
      const classified = classifyRestError(restResult.status, restResult.rawError, modelInfo.model);
      return jsonResponse({ error: classified.message }, classified.statusCode, headers);
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(restResult.text) as Record<string, unknown>;
    } catch {
      return jsonResponse(
        { error: 'Kết quả từ AI không phải JSON hợp lệ. Vui lòng thử lại.' },
        502,
        headers
      );
    }

    return jsonResponse(
      {
        documentRef: typeof parsed.documentRef === 'string' ? parsed.documentRef : '',
        documentSummary: typeof parsed.documentSummary === 'string' ? parsed.documentSummary : '',
        source: typeof parsed.source === 'string' ? parsed.source : '',
        tasks: targetsOnly ? [] : Array.isArray(parsed.tasks) ? parsed.tasks : [],
        targets: Array.isArray(parsed.targets) ? parsed.targets : [],
        meta: {
          modelUsed: modelInfo.model,
          cacheHit: false,
          latencyMs,
          requestFingerprint: 'cf-edge',
          usage: restResult.usage,
        },
      },
      200,
      headers
    );
  }

  return jsonResponse({ error: 'Không tìm thấy đường dẫn API AI yêu cầu.' }, 404, headers);
}
