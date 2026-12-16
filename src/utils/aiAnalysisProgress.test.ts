import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceAiProgressStage,
  createInitialAiProgressState,
  formatElapsedDuration,
  formatStepDurationCompact,
  markAiProgressCompleted,
  markAiProgressFailed,
  tickAiProgressElapsed,
} from './aiAnalysisProgress.ts';

test('createInitialAiProgressState initializes 4 ordered steps starting at prepare', () => {
  const state = createInitialAiProgressState({
    nowMs: 1000,
    fileCount: 2,
    totalBytes: 1_572_864,
    textLength: 0,
    focus: 'all',
  });

  assert.equal(state.active, true);
  assert.equal(state.currentStepId, 'prepare');
  assert.equal(state.steps.length, 4);
  assert.equal(state.steps[0].status, 'active');
  assert.equal(state.steps[1].status, 'pending');
  assert.match(state.contextSummary, /2 tệp \(1\.5 MB\)/);
  assert.match(state.contextSummary, /Nhiệm vụ & Chỉ tiêu/);
});

test('advanceAiProgressStage and tickAiProgressElapsed transition smoothly without exceeding 91% before server returns', () => {
  let state = createInitialAiProgressState({
    nowMs: 1000,
    fileCount: 1,
    totalBytes: 256_000,
    textLength: 0,
    focus: 'all',
  });

  state = advanceAiProgressStage(state, 'read', 1600);
  assert.equal(state.steps[0].status, 'done');
  assert.equal(state.steps[0].durationMs, 600);
  assert.equal(state.steps[1].status, 'active');
  assert.equal(state.currentStepId, 'read');

  // After 2 seconds in 'read', tick automatically promotes to 'analyze'
  state = tickAiProgressElapsed(state, 3600);
  assert.equal(state.currentStepId, 'analyze');
  assert.equal(state.steps[1].status, 'done');
  assert.equal(state.steps[2].status, 'active');

  // Even after 60 seconds waiting for a huge PDF, progress caps cleanly at 91%
  state = tickAiProgressElapsed(state, 63600);
  assert.ok(state.progressPercent <= 91);
  assert.ok(state.progressPercent >= 85);

  // When server returns -> normalize -> completed 100%
  state = advanceAiProgressStage(state, 'normalize', 64000);
  assert.equal(state.steps[2].status, 'done');
  assert.equal(state.steps[3].status, 'active');

  state = markAiProgressCompleted(state, 64300, { taskCount: 4, targetCount: 2 });
  assert.equal(state.progressPercent, 100);
  assert.equal(state.active, false);
  assert.ok(state.steps.every((s) => s.status === 'done'));
  assert.match(state.completedSummary || '', /4 nhiệm vụ và 2 chỉ tiêu/);
});

test('markAiProgressFailed marks only the currently active step as error and stops timer', () => {
  let state = createInitialAiProgressState({
    nowMs: 500,
    fileCount: 0,
    totalBytes: 0,
    textLength: 420,
    focus: 'targets',
  });
  state = advanceAiProgressStage(state, 'read', 900);
  state = markAiProgressFailed(state, 2400, 'Quá tải hạn mức gọi AI.');

  assert.equal(state.active, false);
  assert.equal(state.steps[0].status, 'done');
  assert.equal(state.steps[1].status, 'error');
  assert.equal(state.steps[2].status, 'pending');
  assert.equal(state.errorMessage, 'Quá tải hạn mức gọi AI.');
});

test('formatElapsedDuration and formatStepDurationCompact format tabular timestamps cleanly', () => {
  assert.equal(formatElapsedDuration(0), '00:00.0s');
  assert.equal(formatElapsedDuration(4260), '00:04.2s');
  assert.equal(formatElapsedDuration(65400), '01:05.4s');
  assert.equal(formatStepDurationCompact(40), '<0.1s');
  assert.equal(formatStepDurationCompact(1850), '1.9s');
  assert.equal(formatStepDurationCompact(null), '');
});
