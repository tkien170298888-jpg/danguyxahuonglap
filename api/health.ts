import { handleAiApiRequest } from '../server/aiHttpHandler.ts';

interface VercelLikeRequest {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
}

interface VercelLikeResponse {
  status: (code: number) => VercelLikeResponse;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
  end: () => void;
}

export default async function handler(
  req: VercelLikeRequest,
  res: VercelLikeResponse
): Promise<void> {
  const rawOrigin = req.headers?.origin;
  const origin = Array.isArray(rawOrigin) ? rawOrigin[0] : rawOrigin;
  const result = await handleAiApiRequest({
    method: req.method || 'GET',
    action: 'health',
    origin,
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
