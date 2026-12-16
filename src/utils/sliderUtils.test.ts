import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSliderPercent, getSliderTrackStyle } from './sliderUtils.ts';

test('computeSliderPercent computes normalized percentage within bounds', () => {
  assert.equal(computeSliderPercent(0, 0, 100), 0);
  assert.equal(computeSliderPercent(50, 0, 100), 50);
  assert.equal(computeSliderPercent(100, 0, 100), 100);
  assert.equal(computeSliderPercent(14, 0, 28), 50);
  assert.equal(computeSliderPercent(1.25, 1, 1.5), 50);
});

test('computeSliderPercent clamps out-of-range values and guards invalid bounds', () => {
  assert.equal(computeSliderPercent(-10, 0, 100), 0);
  assert.equal(computeSliderPercent(180, 0, 100), 100);
  assert.equal(computeSliderPercent(50, 100, 100), 0);
  assert.equal(computeSliderPercent(Number.NaN, 0, 100), 0);
});

test('getSliderTrackStyle formats --slider-pct custom property', () => {
  assert.deepEqual(getSliderTrackStyle(75, 0, 100), { '--slider-pct': '75%' });
});
