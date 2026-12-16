import test from 'node:test';
import assert from 'node:assert/strict';
import { OVERVIEW_HERO_SLIDES, shuffleHeroSlides } from '../data/heroSlides';
import {
  areHeroDisplayConfigsEqual,
  DEFAULT_HERO_DISPLAY_CONFIG,
  deriveSlideTitleFromFileName,
  getDefaultSlideCrop,
  HERO_DISPLAY_LIMITS,
  isSlideCropCustomized,
  parseObjectPositionToXY,
  resolveActiveHeroSlides,
  resolveSlideCrop,
  sanitizeHeroCustomSlide,
  sanitizeHeroDisplayConfig,
  serializeSlideCrops,
} from './heroDisplayConfig';

test('parseObjectPositionToXY extracts default X and Y percentages cleanly', () => {
  assert.deepEqual(parseObjectPositionToXY('50% 22%'), { posX: 50, posY: 22 });
  assert.deepEqual(parseObjectPositionToXY('invalid'), { posX: 50, posY: 50 });
});

test('sanitizeHeroDisplayConfig clamps blur, opacity, scrim, crops, and hiddenSlideIds', () => {
  const clean = sanitizeHeroDisplayConfig({
    glassBlurPx: 999,
    glassOpacity: 10,
    scrimOpacity: -5,
    slideCrops: {
      'hl-01': { posX: 120, posY: -10, zoom: 2.5 },
      'custom_abc123': { posX: 30, posY: 40, zoom: 1.2 },
      'unknown-slide': { posX: 20, posY: 20, zoom: 1.2 },
    },
    hiddenSlideIds: ['hl-03', 'hl-01', 'hl-03', 'not-real'],
  });

  assert.equal(clean.glassBlurPx, HERO_DISPLAY_LIMITS.glassBlurPx.max);
  assert.equal(clean.glassOpacity, HERO_DISPLAY_LIMITS.glassOpacity.min);
  assert.equal(clean.scrimOpacity, HERO_DISPLAY_LIMITS.scrimOpacity.min);
  assert.deepEqual(clean.slideCrops['hl-01'], { posX: 100, posY: 0, zoom: 1.6 });
  assert.deepEqual(clean.slideCrops['custom_abc123'], { posX: 30, posY: 40, zoom: 1.2 });
  assert.equal(clean.slideCrops['unknown-slide'], undefined);
  assert.deepEqual(clean.hiddenSlideIds, ['hl-01', 'hl-03']);
});

test('serializeSlideCrops omits default-identical slide crops and stays within 6000 chars', () => {
  const firstSlide = OVERVIEW_HERO_SLIDES[0];
  const defaultCrop = getDefaultSlideCrop(firstSlide);
  const json = serializeSlideCrops({
    [firstSlide.id]: defaultCrop,
    'hl-02': { posX: 40, posY: 18, zoom: 1.25 },
  });

  assert.ok(json.length <= HERO_DISPLAY_LIMITS.maxSlideCropsJsonLength);
  const parsed = sanitizeHeroDisplayConfig({ slideCropsJson: json });
  assert.equal(parsed.slideCrops[firstSlide.id], undefined);
  assert.deepEqual(parsed.slideCrops['hl-02'], { posX: 40, posY: 18, zoom: 1.25 });
  assert.equal(isSlideCropCustomized(firstSlide, parsed), false);
  assert.equal(isSlideCropCustomized(OVERVIEW_HERO_SLIDES[1], parsed), true);
  assert.deepEqual(resolveSlideCrop(OVERVIEW_HERO_SLIDES[1], parsed), {
    posX: 40,
    posY: 18,
    zoom: 1.25,
  });
});

test('areHeroDisplayConfigsEqual detects identical vs changed display configs including hiddenSlideIds', () => {
  const a = { ...DEFAULT_HERO_DISPLAY_CONFIG, slideCrops: {}, hiddenSlideIds: [] };
  const b = sanitizeHeroDisplayConfig({
    glassBlurPx: 14,
    glassOpacity: 80,
    scrimOpacity: 24,
    slideCrops: { 'hl-01': getDefaultSlideCrop(OVERVIEW_HERO_SLIDES[0]) },
    hiddenSlideIds: [],
  });
  assert.equal(areHeroDisplayConfigsEqual(a, b), true);

  const c = { ...a, glassBlurPx: 20 };
  assert.equal(areHeroDisplayConfigsEqual(a, c), false);

  const d = { ...a, hiddenSlideIds: ['hl-02'] };
  assert.equal(areHeroDisplayConfigsEqual(a, d), false);
});

test('resolveActiveHeroSlides merges custom uploads, filters hidden built-in slides, and never returns empty', () => {
  const validDataUrl = 'data:image/webp;base64,' + 'A'.repeat(40);
  const custom = sanitizeHeroCustomSlide({
    id: 'hslide_demo01',
    alt: 'Hội nghị Ban Chấp hành',
    imageDataUrl: validDataUrl,
    objectPosition: '50% 40%',
  });
  assert.ok(custom);

  const combined = resolveActiveHeroSlides([custom], ['hl-01', 'hl-02']);
  assert.equal(combined.length, 23);
  assert.equal(combined[0].id, 'hslide_demo01');
  assert.equal(combined[0].isCustom, true);
  assert.equal(combined.some((s) => s.id === 'hl-01'), false);

  // Safeguard: hiding all 24 built-in slides with 0 custom slides still keeps 1 fallback slide
  const allBuiltInIds = OVERVIEW_HERO_SLIDES.map((s) => s.id);
  const guarded = resolveActiveHeroSlides([], allBuiltInIds);
  assert.equal(guarded.length, 1);
  assert.equal(guarded[0].id, OVERVIEW_HERO_SLIDES[0].id);
});

test('deriveSlideTitleFromFileName cleans file extensions and punctuation', () => {
  assert.equal(
    deriveSlideTitleFromFileName('hoi-nghi_dang-bo_2026.webp'),
    'hoi nghi dang bo 2026'
  );
  assert.equal(deriveSlideTitleFromFileName('.jpg'), 'Ảnh hoạt động xã Hướng Lập');
});

test('shuffleHeroSlides preserves all 24 slides and avoids repeating avoidFirstId on rollover', () => {
  const shuffled = shuffleHeroSlides(OVERVIEW_HERO_SLIDES, 'hl-05');
  assert.equal(shuffled.length, 24);
  assert.equal(new Set(shuffled.map((s) => s.id)).size, 24);
  assert.notEqual(shuffled[0].id, 'hl-05');
});
