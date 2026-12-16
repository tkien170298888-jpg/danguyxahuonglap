import { handleAiApiRequest } from '../../server/aiHttpHandler.ts';

interface VercelLikeRequest {
  method?: string;
  url?: string;
  query?: Record<string, string | string[] | undefined>;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface VercelLikeResponse {
  status: (code: number) => VercelLikeResponse;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
  end: () => void;
}

function readHeader(
  headers: Record<string, string | string[] | undefined> | undefined,
  name: string
): string | undefined {
  if (!headers) return undefined;
  const direct = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(direct)) return direct[0];
  return direct;
}

export default async function handler(
  req: VercelLikeRequest,
  res: VercelLikeResponse
): Promise<void> {
  const rawAction = req.query?.action;
  const action = Array.isArray(rawAction)
    ? rawAction.join('/')
    : typeof rawAction === 'string'
      ? rawAction
      : req.url || '';

  let parsedBody: unknown = req.body;
  if (typeof parsedBody === 'string' && parsedBody.trim()) {
    try {
      parsedBody = JSON.parse(parsedBody);
    } catch {
      res.status(400).json({ error: 'Dữ liệu JSON gửi lên máy chủ không hợp lệ.' });
      return;
    }
  }

  const result = await handleAiApiRequest({
    method: req.method || 'GET',
    action,
    body: parsedBody,
    origin: readHeader(req.headers, 'origin'),
    authorization: readHeader(req.headers, 'authorization'),
    cookie: readHeader(req.headers, 'cookie'),
    runtime: 'vercel-function',
  });

  for (const [k, v] of Object.entries(result.headers)) {
    res.setHeader(k, v);
  }
  if (result.status === 204 || result.body === null) {
    res.status(result.status).end();
    return;
  }
  res.status(result.status).json(result.body);
}
