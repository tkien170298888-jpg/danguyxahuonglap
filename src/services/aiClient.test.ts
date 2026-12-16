import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getSavedAiModelPreference,
  parseApiJsonResponse,
  resolveApiUrl,
  saveAiModelPreference,
  subscribeAiModelPreference,
  subscribeAiStatusSnapshot,
  updateCachedAiStatus,
} from './aiClient';
import type { AiStatusSnapshot } from '../utils/aiTaskParser';

test('resolveApiUrl supports same-origin relative paths and custom VITE_API_BASE_URL', () => {
  assert.equal(resolveApiUrl('/api/ai/status', ''), '/api/ai/status');
  assert.equal(resolveApiUrl('api/ai/extract-tasks', ''), '/api/ai/extract-tasks');
  assert.equal(
    resolveApiUrl('/api/ai/extract-tasks', 'https://backend.example.vn/'),
    'https://backend.example.vn/api/ai/extract-tasks'
  );
  assert.equal(
    resolveApiUrl('/api/ai/diagnose', '  https://api.danguy.vn/// '),
    'https://api.danguy.vn/api/ai/diagnose'
  );
});

test('parseApiJsonResponse parses valid JSON and surfaces clear errors on HTML SPA fallbacks', async () => {
  const okRes = new Response(JSON.stringify({ configured: true, activeModel: 'gemini-2.5-flash' }), {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
  const okData = await parseApiJsonResponse<{ configured: boolean; activeModel: string }>(
    okRes,
    'Fallback'
  );
  assert.equal(okData.configured, true);
  assert.equal(okData.activeModel, 'gemini-2.5-flash');

  const errRes = new Response(JSON.stringify({ error: 'Thiếu khóa GEMINI_API_KEY' }), {
    status: 503,
    headers: { 'content-type': 'application/json' },
  });
  await assert.rejects(
    () => parseApiJsonResponse(errRes, 'Fallback'),
    /Thiếu khóa GEMINI_API_KEY/
  );

  // Simulate static host returning index.html on /api/ai/extract-tasks
  const htmlFallbackRes = new Response('<!doctype html><html><body>SPA</body></html>', {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
  await assert.rejects(
    () => parseApiJsonResponse(htmlFallbackRes, 'Fallback'),
    /nhận về trang HTML thay vì JSON/
  );
});

test('AI model preference and status snapshot subscribers stay synchronized', () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const store = new Map<string, string>();
  const listeners = new Map<string, Set<(ev: { detail?: unknown }) => void>>();

  (globalThis as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    },
    addEventListener: (type: string, fn: (ev: { detail?: unknown }) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: (ev: { detail?: unknown }) => void) => {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent: (ev: { type: string; detail?: unknown }) => {
      listeners.get(ev.type)?.forEach((fn) => fn(ev));
      return true;
    },
  };

  try {
    const receivedPrefs: string[] = [];
    const receivedStatuses: AiStatusSnapshot[] = [];
    const unsubPref = subscribeAiModelPreference((pref) => receivedPrefs.push(pref));
    const unsubStatus = subscribeAiStatusSnapshot((snap) => receivedStatuses.push(snap));

    const saved = saveAiModelPreference('gemini-3.5-flash-lite');
    assert.equal(saved, 'gemini-3.5-flash-lite');
    assert.equal(getSavedAiModelPreference(), 'gemini-3.5-flash-lite');
    assert.deepEqual(receivedPrefs, ['gemini-3.5-flash-lite']);

    const mockSnapshot: AiStatusSnapshot = {
      configured: true,
      activeModel: 'gemini-3.5-flash-lite',
      singlePassOnly: true,
      cache: {
        entries: 1,
        maxEntries: 64,
        ttlMs: 1_800_000,
        hits: 0,
        savedCalls: 0,
      },
      session: {
        totalRequests: 1,
        liveGeminiCalls: 1,
        coalescedHits: 0,
        failedRequests: 0,
        promptTokens: 100,
        outputTokens: 50,
        totalTokens: 150,
        lastModelUsed: 'gemini-3.5-flash-lite',
        lastLatencyMs: 240,
        lastRequestAtIso: null,
      },
    };
    updateCachedAiStatus(mockSnapshot);
    assert.equal(receivedStatuses.length, 1);
    assert.equal(receivedStatuses[0].activeModel, 'gemini-3.5-flash-lite');

    unsubPref();
    unsubStatus();
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
  }
});

