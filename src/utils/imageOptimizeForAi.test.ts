import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AI_IMAGE_MAX_DIMENSION,
  computeScaledImageDimensions,
  estimateBytesFromBase64,
  prepareFilePayloadForAi,
  shouldOptimizeImageForAi,
} from './imageOptimizeForAi.ts';

test('shouldOptimizeImageForAi targets only sizable images and skips PDF/Word/small images', () => {
  assert.equal(
    shouldOptimizeImageForAi({ mimeType: 'image/jpeg', sizeBytes: 1_500_000 }),
    true
  );
  assert.equal(
    shouldOptimizeImageForAi({ mimeType: 'image/png', sizeBytes: 120_000 }),
    false
  );
  assert.equal(
    shouldOptimizeImageForAi({ mimeType: 'application/pdf', sizeBytes: 5_000_000 }),
    false
  );
});

test('computeScaledImageDimensions preserves aspect ratio within max dimension', () => {
  assert.deepEqual(computeScaledImageDimensions(1200, 900), {
    width: 1200,
    height: 900,
    resized: false,
  });

  const scaled = computeScaledImageDimensions(3600, 2400);
  assert.equal(scaled.resized, true);
  assert.equal(scaled.width, AI_IMAGE_MAX_DIMENSION);
  assert.equal(scaled.height, Math.round((2400 * AI_IMAGE_MAX_DIMENSION) / 3600));
});

test('estimateBytesFromBase64 calculates decoded byte length accurately', () => {
  const sample = Buffer.from('Dang uy xa Huong Lap', 'utf8').toString('base64');
  assert.equal(estimateBytesFromBase64(sample), 20);
});

test('prepareFilePayloadForAi pre-extracts text from CSV/text files while preserving filename', async () => {
  const csvFile = new File(
    ['Chi tieu,Ke hoach,Thuc hien\nHo ngheo,5%,4.2%\n'],
    'chi-tieu-2026.csv',
    { type: 'text/csv' }
  );
  const prepared = await prepareFilePayloadForAi(csvFile, 'text/csv');
  assert.equal(prepared.name, 'chi-tieu-2026.csv');
  assert.equal(prepared.mimeType, 'text/plain');
  const decoded = Buffer.from(prepared.base64Data, 'base64').toString('utf8');
  assert.match(decoded, /Ho ngheo/);
});
