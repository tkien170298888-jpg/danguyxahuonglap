interface CloudflareEnv {
  GEMINI_API_KEY?: string;
  GOOGLE_API_KEY?: string;
  GEMINI_MODEL?: string;
  ALLOWED_ORIGINS?: string;
}

interface CloudflarePagesContext {
  request: Request;
  env: CloudflareEnv;
}

const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
const VALID_MODEL_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{2,79}$/;

function resolveKey(env: CloudflareEnv): string {
  const raw = (env.GEMINI_API_KEY || env.GOOGLE_API_KEY || '').trim();
  if (!raw || raw === 'MY_GEMINI_API_KEY' || raw.startsWith('MY_')) return '';
  return raw;
}

function resolveModel(env: CloudflareEnv): string {
  const raw = (env.GEMINI_MODEL || '').trim();
  return raw && VALID_MODEL_REGEX.test(raw) ? raw : DEFAULT_GEMINI_MODEL;
}

export async function onRequest(context: CloudflarePagesContext): Promise<Response> {
  const { request, env } = context;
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
  }

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers });
  }

  return new Response(
    JSON.stringify({
      ok: true,
      runtime: 'cloudflare-pages-function',
      aiConfigured: Boolean(resolveKey(env)),
      activeModel: resolveModel(env),
    }),
    { status: 200, headers }
  );
}
