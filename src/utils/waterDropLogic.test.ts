import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendBoundedWaterDrop,
  computeOpticalRippleFrame,
  computeWaveEnvelope,
  easeOutFluid,
  shouldSpawnWaterDrop,
  WATER_DROP_CORE_DURATION_MS,
  WATER_DROP_ECHO_DELAY_MS,
  WATER_DROP_MAX_CONCURRENT,
  WATER_DROP_PRIMARY_DURATION_MS,
  WATER_DROP_TOTAL_MS,
  WaterDropRipple,
} from './waterDropLogic';

test('shouldSpawnWaterDrop accepts primary mouse click and touch/pen taps', () => {
  assert.equal(
    shouldSpawnWaterDrop({ button: 0, pointerType: 'mouse', clientX: 240.5, clientY: 180.25 }, false),
    true
  );
  assert.equal(
    shouldSpawnWaterDrop({ button: 0, pointerType: 'touch', clientX: 120, clientY: 420 }, false),
    true
  );
  assert.equal(
    shouldSpawnWaterDrop({ pointerType: 'pen', clientX: 500, clientY: 300 }, false),
    true
  );
});

test('shouldSpawnWaterDrop ignores right-click, middle-click, reduced-motion, and invalid coordinates', () => {
  assert.equal(
    shouldSpawnWaterDrop({ button: 2, pointerType: 'mouse', clientX: 100, clientY: 100 }, false),
    false
  );
  assert.equal(
    shouldSpawnWaterDrop({ button: 1, pointerType: 'mouse', clientX: 100, clientY: 100 }, false),
    false
  );
  assert.equal(
    shouldSpawnWaterDrop({ button: 0, pointerType: 'mouse', clientX: 100, clientY: 100 }, true),
    false
  );
  assert.equal(
    shouldSpawnWaterDrop({ button: 0, pointerType: 'mouse', clientX: Number.NaN, clientY: 100 }, false),
    false
  );
});

test('appendBoundedWaterDrop caps active ripples to WATER_DROP_MAX_CONCURRENT by dropping oldest items', () => {
  let queue: WaterDropRipple[] = [];
  for (let i = 1; i <= WATER_DROP_MAX_CONCURRENT + 4; i++) {
    queue = appendBoundedWaterDrop(queue, { id: i, x: i * 10, y: i * 10, startedAt: i * 50 });
  }
  assert.equal(queue.length, WATER_DROP_MAX_CONCURRENT);
  assert.equal(queue[0].id, 5);
  assert.equal(queue[queue.length - 1].id, WATER_DROP_MAX_CONCURRENT + 4);
});

test('easeOutFluid and computeWaveEnvelope produce smooth bounded optical curves', () => {
  assert.equal(easeOutFluid(0), 0);
  assert.equal(easeOutFluid(1), 1);
  assert.ok(easeOutFluid(0.25) > 0.5, 'Fluid ease-out accelerates early then decelerates');
  assert.equal(computeWaveEnvelope(0), 0);
  assert.equal(computeWaveEnvelope(1), 0);
  assert.ok(computeWaveEnvelope(0.14) > 0.9);
  assert.ok(computeWaveEnvelope(0.5) > computeWaveEnvelope(0.85));
});

test('computeOpticalRippleFrame orchestrates pinpoint core, primary wave damping, staggered echo, and clean completion', () => {
  const early = computeOpticalRippleFrame(45);
  assert.equal(early.finished, false);
  assert.equal(early.core.visible, true);
  assert.ok(early.core.radius >= 1.4 && early.core.radius <= 5.6);
  assert.equal(early.primary.visible, true);
  assert.equal(early.echo.visible, false, 'Echo ring waits until WATER_DROP_ECHO_DELAY_MS');

  const mid = computeOpticalRippleFrame(WATER_DROP_ECHO_DELAY_MS + 180);
  assert.equal(mid.finished, false);
  assert.equal(mid.core.visible, false, 'Pinpoint core finishes before mid-wave');
  assert.equal(mid.primary.visible, true);
  assert.equal(mid.echo.visible, true);
  assert.ok(mid.primary.radius > early.primary.radius);
  assert.ok(
    mid.primary.lineWidth < early.primary.lineWidth,
    'Primary stroke naturally thins as wave radius expands'
  );

  const late = computeOpticalRippleFrame(WATER_DROP_PRIMARY_DURATION_MS + 20);
  assert.equal(late.finished, false);
  assert.equal(late.primary.visible, false);
  assert.equal(late.echo.visible, true);
  assert.ok(late.echo.radius <= 52);

  const done = computeOpticalRippleFrame(WATER_DROP_TOTAL_MS);
  assert.equal(done.finished, true);
  assert.equal(done.core.visible, false);
  assert.equal(done.primary.visible, false);
  assert.equal(done.echo.visible, false);
  assert.ok(WATER_DROP_CORE_DURATION_MS < WATER_DROP_PRIMARY_DURATION_MS);
});
