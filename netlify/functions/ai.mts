import { handleAiApiRequest } from '../../server/aiHttpHandler.ts';

export default async function handler(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();

  let body: unknown = undefined;
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    const rawText = await request.text();
    if (rawText.trim()) {
      try {
        body = JSON.parse(rawText);
      } catch {
        return new Response(
          JSON.stringify({ error: 'Dữ liệu JSON gửi lên máy chủ không hợp lệ.' }),
          {
            status: 400,
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
          }
        );
      }
    }
  }

  const result = await handleAiApiRequest({
    method,
    action: url.pathname,
    body,
    origin: request.headers.get('origin') ?? undefined,
    authorization: request.headers.get('authorization') ?? undefined,
    cookie: request.headers.get('cookie') ?? undefined,
    runtime: 'netlify-function',
  });

  if (result.status === 204 || result.body === null) {
    return new Response(null, {
      status: result.status,
      headers: result.headers,
    });
  }

  return new Response(JSON.stringify(result.body), {
    status: result.status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...result.headers,
    },
  });
}
