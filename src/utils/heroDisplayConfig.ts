import { HeroSlideItem, OVERVIEW_HERO_SLIDES } from '../data/heroSlides';
import { BROWSER_LOCAL_STORAGE_KEYS } from '../constants/storageKeys';

export interface HeroSlideCropConfig {
  posX: number; // 0..100 (%)
  posY: number; // 0..100 (%)
  zoom: number; // 1.0..1.6 (scale multiplier)
}

export interface HeroCustomSlideRecord {
  id: string;
  alt: string;
  imageDataUrl: string;
  objectPosition: string;
  ownerId?: string;
  createdAtIso?: string;
}

export interface ManagedHeroSlide extends HeroSlideItem {
  isCustom: boolean;
}

export interface HeroDisplayConfig {
  glassBlurPx: number; // 0..28 (px)
  glassOpacity: number; // 35..96 (%)
  scrimOpacity: number; // 0..70 (%)
  slideCrops: Record<string, HeroSlideCropConfig>;
  hiddenSlideIds: string[]; // Built-in slide IDs hidden by Admin (restorable)
  updatedAtIso?: string;
}

export const HERO_DISPLAY_LIMITS = {
  glassBlurPx: { min: 0, max: 28, default: 14 },
  glassOpacity: { min: 35, max: 96, default: 80 },
  scrimOpacity: { min: 0, max: 70, default: 24 },
  posX: { min: 0, max: 100, default: 50 },
  posY: { min: 0, max: 100, default: 50 },
  zoom: { min: 1, max: 1.6, default: 1 },
  maxSlideCropsJsonLength: 6000,
  maxHiddenSlideIds: 24,
  maxCustomSlides: 12,
  maxImageDataUrlLength: 380_000,
  maxImageAltLength: 160,
  maxUploadFileBytes: 25 * 1024 * 1024,
} as const;

export const DEFAULT_HERO_DISPLAY_CONFIG: HeroDisplayConfig = {
  glassBlurPx: HERO_DISPLAY_LIMITS.glassBlurPx.default,
  glassOpacity: HERO_DISPLAY_LIMITS.glassOpacity.default,
  scrimOpacity: HERO_DISPLAY_LIMITS.scrimOpacity.default,
  slideCrops: {},
  hiddenSlideIds: [],
};

const BUILT_IN_SLIDE_ID_SET = new Set(OVERVIEW_HERO_SLIDES.map((s) => s.id));
const BUILT_IN_SLIDE_BY_ID = new Map(OVERVIEW_HERO_SLIDES.map((s) => [s.id, s]));
const CUSTOM_SLIDE_ID_REGEX = /^(?:custom|hslide)_[a-zA-Z0-9_-]{3,80}$/;
const IMAGE_DATA_URL_PREFIX_REGEX = /^data:image\/(?:jpeg|jpg|png|webp);base64,/i;
const LOCAL_STORAGE_KEY = BROWSER_LOCAL_STORAGE_KEYS.heroDisplayConfig;
const LOCAL_CUSTOM_SLIDES_KEY = BROWSER_LOCAL_STORAGE_KEYS.heroCustomSlides;

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function clampZoom(val: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return HERO_DISPLAY_LIMITS.zoom.default;
  const clamped = Math.min(
    HERO_DISPLAY_LIMITS.zoom.max,
    Math.max(HERO_DISPLAY_LIMITS.zoom.min, num)
  );
  return Math.round(clamped * 100) / 100;
}

export function isBuiltInHeroSlideId(slideId: string): boolean {
  return BUILT_IN_SLIDE_ID_SET.has(slideId);
}

export function isValidCustomSlideId(slideId: string): boolean {
  return CUSTOM_SLIDE_ID_REGEX.test(slideId);
}

export function isValidHeroSlideId(slideId: string): boolean {
  return isBuiltInHeroSlideId(slideId) || isValidCustomSlideId(slideId);
}

export function isValidHeroImageDataUrl(val: unknown): val is string {
  return (
    typeof val === 'string' &&
    val.length >= 30 &&
    val.length <= HERO_DISPLAY_LIMITS.maxImageDataUrlLength &&
    IMAGE_DATA_URL_PREFIX_REGEX.test(val)
  );
}

export function parseObjectPositionToXY(objectPosition: string): {
  posX: number;
  posY: number;
} {
  const matches = objectPosition.match(/(\d+(?:\.\d+)?)%/g);
  if (!matches || matches.length < 2) {
    return {
      posX: HERO_DISPLAY_LIMITS.posX.default,
      posY: HERO_DISPLAY_LIMITS.posY.default,
    };
  }
  return {
    posX: clampInt(parseFloat(matches[0]), 0, 100, 50),
    posY: clampInt(parseFloat(matches[1]), 0, 100, 50),
  };
}

export function getDefaultSlideCrop(slide: HeroSlideItem): HeroSlideCropConfig {
  const { posX, posY } = parseObjectPositionToXY(slide.objectPosition);
  return {
    posX,
    posY,
    zoom: HERO_DISPLAY_LIMITS.zoom.default,
  };
}

export function sanitizeSlideCrop(
  raw: unknown,
  fallbackSlide?: HeroSlideItem
): HeroSlideCropConfig {
  const defaults = fallbackSlide
    ? getDefaultSlideCrop(fallbackSlide)
    : { posX: 50, posY: 50, zoom: 1 };

  if (!raw || typeof raw !== 'object') {
    return defaults;
  }
  const obj = raw as Record<string, unknown>;
  return {
    posX: clampInt(obj.posX, 0, 100, defaults.posX),
    posY: clampInt(obj.posY, 0, 100, defaults.posY),
    zoom: clampZoom(obj.zoom),
  };
}

export function isCropEqualToDefault(
  slide: HeroSlideItem,
  crop: HeroSlideCropConfig
): boolean {
  const def = getDefaultSlideCrop(slide);
  return (
    crop.posX === def.posX &&
    crop.posY === def.posY &&
    Math.abs(crop.zoom - def.zoom) < 0.005
  );
}

export function resolveSlideCrop(
  slide: HeroSlideItem,
  config: HeroDisplayConfig
): HeroSlideCropConfig {
  const override = config.slideCrops[slide.id];
  if (!override) return getDefaultSlideCrop(slide);
  return sanitizeSlideCrop(override, slide);
}

export function isSlideCropCustomized(
  slide: HeroSlideItem,
  config: HeroDisplayConfig
): boolean {
  const override = config.slideCrops[slide.id];
  if (!override) return false;
  return !isCropEqualToDefault(slide, sanitizeSlideCrop(override, slide));
}

export function sanitizeHiddenSlideIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const unique = new Set<string>();
  for (const item of raw) {
    if (typeof item === 'string' && BUILT_IN_SLIDE_ID_SET.has(item)) {
      unique.add(item);
      if (unique.size >= HERO_DISPLAY_LIMITS.maxHiddenSlideIds) break;
    }
  }
  return Array.from(unique).sort();
}

export function parseSlideCropsJson(
  rawJson: unknown
): Record<string, HeroSlideCropConfig> {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    return {};
  }
  if (rawJson.length > HERO_DISPLAY_LIMITS.maxSlideCropsJsonLength) {
    return {};
  }
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    return sanitizeSlideCropsMap(parsed);
  } catch {
    return {};
  }
}

export function sanitizeSlideCropsMap(
  rawMap: unknown
): Record<string, HeroSlideCropConfig> {
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) {
    return {};
  }
  const clean: Record<string, HeroSlideCropConfig> = {};
  for (const [slideId, value] of Object.entries(rawMap as Record<string, unknown>)) {
    if (!isValidHeroSlideId(slideId)) continue;
    const builtIn = BUILT_IN_SLIDE_BY_ID.get(slideId);
    if (builtIn) {
      const crop = sanitizeSlideCrop(value, builtIn);
      if (!isCropEqualToDefault(builtIn, crop)) {
        clean[slideId] = crop;
      }
    } else {
      const customFallback: HeroSlideItem = {
        id: slideId,
        src: '',
        alt: '',
        objectPosition: '50% 50%',
      };
      const crop = sanitizeSlideCrop(value, customFallback);
      if (!isCropEqualToDefault(customFallback, crop)) {
        clean[slideId] = crop;
      }
    }
  }
  return clean;
}

export function serializeSlideCrops(
  slideCrops: Record<string, HeroSlideCropConfig>
): string {
  const sanitized = sanitizeSlideCropsMap(slideCrops);
  const serialized = JSON.stringify(sanitized);
  if (serialized.length <= HERO_DISPLAY_LIMITS.maxSlideCropsJsonLength) {
    return serialized;
  }
  const trimmed: Record<string, HeroSlideCropConfig> = {};
  for (const [k, v] of Object.entries(sanitized)) {
    const candidate = JSON.stringify({ ...trimmed, [k]: v });
    if (candidate.length > HERO_DISPLAY_LIMITS.maxSlideCropsJsonLength) break;
    trimmed[k] = v;
  }
  return JSON.stringify(trimmed);
}

export function sanitizeHeroDisplayConfig(raw: unknown): HeroDisplayConfig {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_HERO_DISPLAY_CONFIG,
      slideCrops: {},
      hiddenSlideIds: [],
    };
  }
  const obj = raw as Record<string, unknown>;
  const slideCrops =
    typeof obj.slideCropsJson === 'string'
      ? parseSlideCropsJson(obj.slideCropsJson)
      : sanitizeSlideCropsMap(obj.slideCrops);

  return {
    glassBlurPx: clampInt(
      obj.glassBlurPx,
      HERO_DISPLAY_LIMITS.glassBlurPx.min,
      HERO_DISPLAY_LIMITS.glassBlurPx.max,
      HERO_DISPLAY_LIMITS.glassBlurPx.default
    ),
    glassOpacity: clampInt(
      obj.glassOpacity,
      HERO_DISPLAY_LIMITS.glassOpacity.min,
      HERO_DISPLAY_LIMITS.glassOpacity.max,
      HERO_DISPLAY_LIMITS.glassOpacity.default
    ),
    scrimOpacity: clampInt(
      obj.scrimOpacity,
      HERO_DISPLAY_LIMITS.scrimOpacity.min,
      HERO_DISPLAY_LIMITS.scrimOpacity.max,
      HERO_DISPLAY_LIMITS.scrimOpacity.default
    ),
    slideCrops,
    hiddenSlideIds: sanitizeHiddenSlideIds(obj.hiddenSlideIds),
    updatedAtIso: typeof obj.updatedAtIso === 'string' ? obj.updatedAtIso : undefined,
  };
}

export function areHeroDisplayConfigsEqual(
  a: HeroDisplayConfig,
  b: HeroDisplayConfig
): boolean {
  const cleanA = sanitizeHeroDisplayConfig(a);
  const cleanB = sanitizeHeroDisplayConfig(b);
  if (
    cleanA.glassBlurPx !== cleanB.glassBlurPx ||
    cleanA.glassOpacity !== cleanB.glassOpacity ||
    cleanA.scrimOpacity !== cleanB.scrimOpacity
  ) {
    return false;
  }
  if (cleanA.hiddenSlideIds.length !== cleanB.hiddenSlideIds.length) {
    return false;
  }
  for (let i = 0; i < cleanA.hiddenSlideIds.length; i += 1) {
    if (cleanA.hiddenSlideIds[i] !== cleanB.hiddenSlideIds[i]) {
      return false;
    }
  }
  const keysA = Object.keys(cleanA.slideCrops).sort();
  const keysB = Object.keys(cleanB.slideCrops).sort();
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i += 1) {
    const key = keysA[i];
    if (key !== keysB[i]) return false;
    const ca = cleanA.slideCrops[key];
    const cb = cleanB.slideCrops[key];
    if (ca.posX !== cb.posX || ca.posY !== cb.posY || ca.zoom !== cb.zoom) {
      return false;
    }
  }
  return true;
}

export function sanitizeHeroCustomSlide(raw: unknown): HeroCustomSlideRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id.trim() : '';
  if (!isValidCustomSlideId(id)) return null;
  if (!isValidHeroImageDataUrl(obj.imageDataUrl)) return null;
  const rawAlt = typeof obj.alt === 'string' ? obj.alt.trim() : '';
  const alt = (rawAlt || 'Ảnh hoạt động Đảng bộ xã Hướng Lập').slice(
    0,
    HERO_DISPLAY_LIMITS.maxImageAltLength
  );
  const pos =
    typeof obj.objectPosition === 'string' && obj.objectPosition.trim().length <= 24
      ? obj.objectPosition.trim()
      : '50% 50%';
  return {
    id,
    alt,
    imageDataUrl: obj.imageDataUrl,
    objectPosition: pos || '50% 50%',
    ownerId: typeof obj.ownerId === 'string' ? obj.ownerId : undefined,
    createdAtIso: typeof obj.createdAtIso === 'string' ? obj.createdAtIso : undefined,
  };
}

/**
 * Combines built-in slides (excluding soft-deleted hiddenSlideIds) with Admin-uploaded
 * custom slides. Always guarantees at least 1 active slide so the hero never renders empty.
 */
export function resolveActiveHeroSlides(
  customSlides: readonly HeroCustomSlideRecord[],
  hiddenSlideIds: readonly string[]
): ManagedHeroSlide[] {
  const hiddenSet = new Set(hiddenSlideIds);
  const visibleBuiltIn: ManagedHeroSlide[] = OVERVIEW_HERO_SLIDES.filter(
    (s) => !hiddenSet.has(s.id)
  ).map((s) => ({
    ...s,
    isCustom: false,
  }));

  const visibleCustom: ManagedHeroSlide[] = [];
  for (const raw of customSlides) {
    const clean = sanitizeHeroCustomSlide(raw);
    if (!clean) continue;
    visibleCustom.push({
      id: clean.id,
      src: clean.imageDataUrl,
      alt: clean.alt,
      objectPosition: clean.objectPosition,
      isCustom: true,
    });
  }

  const combined = [...visibleCustom, ...visibleBuiltIn];
  if (combined.length === 0) {
    return [{ ...OVERVIEW_HERO_SLIDES[0], isCustom: false }];
  }
  return combined;
}

export function deriveSlideTitleFromFileName(fileName: string): string {
  const base = fileName
    .replace(/\.[^.]+$/, '')
    .replace(/[_\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!base) return 'Ảnh hoạt động xã Hướng Lập';
  return base.slice(0, HERO_DISPLAY_LIMITS.maxImageAltLength);
}

/**
 * Browser-only helper: resizes and compresses an uploaded image file onto an offscreen
 * canvas so it fits comfortably within Firestore document size budgets while staying crisp
 * on a 1440px-wide x ~416px-tall hero banner.
 */
export async function compressImageFileForHero(
  file: File
): Promise<{ alt: string; imageDataUrl: string; objectPosition: string }> {
  const allowedTypes = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
  if (!allowedTypes.has(file.type.toLowerCase())) {
    throw new Error('Chỉ hỗ trợ tệp ảnh định dạng JPG, PNG hoặc WebP.');
  }
  if (file.size > HERO_DISPLAY_LIMITS.maxUploadFileBytes) {
    throw new Error('Dung lượng tệp ảnh vượt quá 25 MB. Vui lòng chọn ảnh nhẹ hơn.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error('Không thể đọc dữ liệu ảnh. Vui lòng thử lại với ảnh khác.'));
      el.src = objectUrl;
    });

    const naturalW = img.naturalWidth || img.width;
    const naturalH = img.naturalHeight || img.height;
    if (!naturalW || !naturalH) {
      throw new Error('Kích thước ảnh không hợp lệ.');
    }

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Trình duyệt không hỗ trợ xử lý ảnh cục bộ.');
    }

    const renderCandidate = (maxW: number, maxH: number, mime: string, quality: number) => {
      const scale = Math.min(1, maxW / naturalW, maxH / naturalH);
      const targetW = Math.max(1, Math.round(naturalW * scale));
      const targetH = Math.max(1, Math.round(naturalH * scale));
      canvas.width = targetW;
      canvas.height = targetH;
      ctx.clearRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);
      return canvas.toDataURL(mime, quality);
    };

    const dimensionPasses: Array<[number, number]> = [
      [1440, 860],
      [1200, 720],
      [960, 600],
    ];
    const qualitySteps = [0.82, 0.72, 0.62, 0.52, 0.44];

    let bestDataUrl = '';
    for (const [maxW, maxH] of dimensionPasses) {
      for (const quality of qualitySteps) {
        let candidate = renderCandidate(maxW, maxH, 'image/webp', quality);
        if (!candidate.startsWith('data:image/webp;base64,')) {
          candidate = renderCandidate(maxW, maxH, 'image/jpeg', quality);
        }
        bestDataUrl = candidate;
        if (candidate.length <= HERO_DISPLAY_LIMITS.maxImageDataUrlLength) {
          return {
            alt: deriveSlideTitleFromFileName(file.name),
            imageDataUrl: candidate,
            objectPosition: '50% 50%',
          };
        }
      }
    }

    if (isValidHeroImageDataUrl(bestDataUrl)) {
      return {
        alt: deriveSlideTitleFromFileName(file.name),
        imageDataUrl: bestDataUrl,
        objectPosition: '50% 50%',
      };
    }

    throw new Error('Ảnh quá lớn không thể nén xuống dưới giới hạn lưu trữ. Vui lòng chọn ảnh khác.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function loadLocalHeroDisplayConfig(): HeroDisplayConfig {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) {
      return {
        ...DEFAULT_HERO_DISPLAY_CONFIG,
        slideCrops: {},
        hiddenSlideIds: [],
      };
    }
    return sanitizeHeroDisplayConfig(JSON.parse(raw));
  } catch {
    return {
      ...DEFAULT_HERO_DISPLAY_CONFIG,
      slideCrops: {},
      hiddenSlideIds: [],
    };
  }
}

export function saveLocalHeroDisplayConfig(config: HeroDisplayConfig): void {
  try {
    const clean = sanitizeHeroDisplayConfig(config);
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota / privacy restrictions
  }
}

export function loadLocalHeroCustomSlides(): HeroCustomSlideRecord[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_CUSTOM_SLIDES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const clean: HeroCustomSlideRecord[] = [];
    for (const item of parsed) {
      const sanitized = sanitizeHeroCustomSlide(item);
      if (sanitized) clean.push(sanitized);
      if (clean.length >= HERO_DISPLAY_LIMITS.maxCustomSlides) break;
    }
    return clean;
  } catch {
    return [];
  }
}

export function saveLocalHeroCustomSlides(slides: readonly HeroCustomSlideRecord[]): void {
  try {
    const clean = slides
      .map((s) => sanitizeHeroCustomSlide(s))
      .filter((s): s is HeroCustomSlideRecord => s !== null)
      .slice(0, HERO_DISPLAY_LIMITS.maxCustomSlides);
    window.localStorage.setItem(LOCAL_CUSTOM_SLIDES_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota / privacy restrictions
  }
}
