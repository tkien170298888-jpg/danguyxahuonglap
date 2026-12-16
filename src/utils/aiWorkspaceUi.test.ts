import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatAiReadinessSummary,
  getAiWorkspaceFocusMeta,
  resolveEffectiveAiExtractionFocus,
} from './aiWorkspaceUi';
import type { AiStatusSnapshot } from './aiTaskParser';

const MOCK_READY_STATUS: AiStatusSnapshot = {
  configured: true,
  activeModel: 'gemini-4-hydrogen',
  assignmentSource: 'free_default',
  singlePassOnly: true,
  session: {
    totalRequests: 5,
    liveGeminiCalls: 3,
    coalescedHits: 0,
    failedRequests: 0,
    promptTokens: 1200,
    outputTokens: 300,
    totalTokens: 1500,
    lastModelUsed: 'gemini-4-hydrogen',
    lastLatencyMs: 650,
    lastRequestAtIso: '2026-12-14T01:00:00.000Z',
  },
  cache: {
    entries: 2,
    maxEntries: 64,
    ttlMs: 7_200_000,
    hits: 2,
    savedCalls: 2,
  },
};

test('resolveEffectiveAiExtractionFocus falls back to all when user lacks target management permission', () => {
  assert.equal(resolveEffectiveAiExtractionFocus('targets', false), 'all');
  assert.equal(resolveEffectiveAiExtractionFocus('targets', true), 'targets');
  assert.equal(resolveEffectiveAiExtractionFocus('all', false), 'all');
  assert.equal(resolveEffectiveAiExtractionFocus('all', true), 'all');
});

test('getAiWorkspaceFocusMeta adapts labels and copy for target-only and combined extraction', () => {
  const combined = getAiWorkspaceFocusMeta('all', true);
  assert.equal(combined.focus, 'all');
  assert.equal(combined.shortLabel, 'Nhiệm vụ & Chỉ tiêu');

  const taskOnlyPerm = getAiWorkspaceFocusMeta('targets', false);
  assert.equal(taskOnlyPerm.focus, 'all');
  assert.equal(taskOnlyPerm.shortLabel, 'Nhiệm vụ hành chính');

  const targetsOnly = getAiWorkspaceFocusMeta('targets', true);
  assert.equal(targetsOnly.focus, 'targets');
  assert.equal(targetsOnly.shortLabel, 'Chỉ tách Chỉ tiêu');
  assert.match(targetsOnly.modalTitle, /Chỉ tiêu/i);
});

test('formatAiReadinessSummary shows clean ready status without technical token telemetry', () => {
  const ready = formatAiReadinessSummary({
    aiStatus: MOCK_READY_STATUS,
    aiStatusError: null,
    aiModelPref: 'auto',
  });
  assert.equal(ready.tone, 'ready');
  assert.equal(ready.statusLabel, 'Gemini sẵn sàng');
  assert.equal(ready.modelLabel, 'Gemini 4 Hydrogen');
  assert.equal(ready.isReady, true);

  const liteChoice = formatAiReadinessSummary({
    aiStatus: MOCK_READY_STATUS,
    aiStatusError: null,
    aiModelPref: 'gemini-3.5-flash-lite',
  });
  assert.equal(liteChoice.modelLabel, 'Gemini Flash Lite');

  const unconfigured = formatAiReadinessSummary({
    aiStatus: { ...MOCK_READY_STATUS, configured: false },
    aiStatusError: null,
    aiModelPref: 'auto',
  });
  assert.equal(unconfigured.tone, 'warning');
  assert.equal(unconfigured.isReady, false);

  const errorState = formatAiReadinessSummary({
    aiStatus: null,
    aiStatusError: 'Network down',
    aiModelPref: 'auto',
  });
  assert.equal(errorState.tone, 'error');

  const loadingState = formatAiReadinessSummary({
    aiStatus: null,
    aiStatusError: null,
    aiModelPref: 'auto',
  });
  assert.equal(loadingState.tone, 'loading');
});
