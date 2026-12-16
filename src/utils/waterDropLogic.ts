export interface WaterDropRipple {
  id: number;
  x: number;
  y: number;
  startedAt: number;
}

export interface PointerLikeEvent {
  button?: number;
  pointerType?: string;
  clientX: number;
  clientY: number;
}

export interface OpticalWaveState {
  visible: boolean;
  progress: number;
  radius: number;
  alpha: number;
  lineWidth: number;
}

export interface OpticalCoreState {
  visible: boolean;
  radius: number;
  alpha: number;
}

export interface OpticalRippleFrame {
  finished: boolean;
  core: OpticalCoreState;
  primary: OpticalWaveState;
  echo: OpticalWaveState;
}

export const WATER_DROP_MAX_CONCURRENT = 10;
export const WATER_DROP_CORE_DURATION_MS = 230;
export const WATER_DROP_PRIMARY_DURATION_MS = 660;
export const WATER_DROP_ECHO_DELAY_MS = 85;
export const WATER_DROP_ECHO_DURATION_MS = 700;
export const WATER_DROP_TOTAL_MS = WATER_DROP_ECHO_DELAY_MS + WATER_DROP_ECHO_DURATION_MS;

export function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/**
 * Smooth fluid deceleration curve matching physical water-wave expansion.
 */
export function easeOutFluid(t: number): number {
  const c = clamp01(t);
  return 1 - Math.pow(1 - c, 3.4);
}

/**
 * Computes a smooth bloom-in and decay opacity envelope (0 -> peak -> 0)
 * so waves never pop abruptly on appearance or disappearance.
 */
export function computeWaveEnvelope(t: number, riseEnd = 0.14, decayPower = 1.85): number {
  const c = clamp01(t);
  if (c <= 0 || c >= 1) return 0;
  if (c < riseEnd) {
    const r = c / riseEnd;
    return r * r * (3 - 2 * r); // smoothstep bloom-in
  }
  const decay = (c - riseEnd) / (1 - riseEnd);
  return Math.pow(1 - decay, decayPower);
}

/**
 * Accepts primary mouse button clicks (button === 0) and touch/pen taps
 * with valid finite viewport coordinates. Ignores right-click / middle-click.
 */
export function shouldSpawnWaterDrop(
  event: PointerLikeEvent,
  prefersReducedMotion: boolean
): boolean {
  if (prefersReducedMotion) return false;
  if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) {
    return false;
  }
  const pointerType = event.pointerType ?? 'mouse';
  if (pointerType === 'mouse' && typeof event.button === 'number' && event.button !== 0) {
    return false;
  }
  return true;
}

/**
 * Appends a new ripple while capping total concurrent active waves to prevent
 * overload during rapid repeated clicking.
 */
export function appendBoundedWaterDrop(
  current: readonly WaterDropRipple[],
  next: WaterDropRipple,
  maxConcurrent = WATER_DROP_MAX_CONCURRENT
): WaterDropRipple[] {
  const limit = Math.max(1, maxConcurrent);
  if (current.length < limit) {
    return [...current, next];
  }
  return [...current.slice(current.length - limit + 1), next];
}

/**
 * Evaluates exact optical geometry & energy damping for a ripple at elapsedMs.
 */
export function computeOpticalRippleFrame(elapsedMs: number): OpticalRippleFrame {
  if (elapsedMs < 0) {
    return {
      finished: false,
      core: { visible: false, radius: 0, alpha: 0 },
      primary: { visible: false, progress: 0, radius: 0, alpha: 0, lineWidth: 0 },
      echo: { visible: false, progress: 0, radius: 0, alpha: 0, lineWidth: 0 },
    };
  }

  if (elapsedMs >= WATER_DROP_TOTAL_MS) {
    return {
      finished: true,
      core: { visible: false, radius: 0, alpha: 0 },
      primary: { visible: false, progress: 1, radius: 38, alpha: 0, lineWidth: 0 },
      echo: { visible: false, progress: 1, radius: 52, alpha: 0, lineWidth: 0 },
    };
  }

  // Stage 1: Pinpoint cursor-tip optical bead (1.4px -> 5.6px)
  const coreT = elapsedMs / WATER_DROP_CORE_DURATION_MS;
  const coreVisible = coreT > 0 && coreT < 1;
  const coreRadius = coreVisible ? 1.4 + easeOutFluid(coreT) * 4.2 : 0;
  const coreAlpha = coreVisible ? computeWaveEnvelope(coreT, 0.22, 1.7) : 0;

  // Stage 2: Primary fine optical wave (2px -> 38px)
  const primaryT = elapsedMs / WATER_DROP_PRIMARY_DURATION_MS;
  const primaryVisible = primaryT > 0 && primaryT < 1;
  const primaryEase = easeOutFluid(primaryT);
  const primaryRadius = primaryVisible ? 2 + primaryEase * 36 : 0;
  const primaryAlpha = primaryVisible ? computeWaveEnvelope(primaryT, 0.12, 1.85) : 0;
  const primaryLineWidth = primaryVisible ? 1.4 - primaryEase * 0.92 : 0;

  // Stage 3: Secondary staggered fine echo wave (2px -> 52px)
  const echoElapsed = elapsedMs - WATER_DROP_ECHO_DELAY_MS;
  const echoT = echoElapsed / WATER_DROP_ECHO_DURATION_MS;
  const echoVisible = echoT > 0 && echoT < 1;
  const echoEase = easeOutFluid(echoT);
  const echoRadius = echoVisible ? 2 + echoEase * 50 : 0;
  const echoAlpha = echoVisible ? computeWaveEnvelope(echoT, 0.16, 1.95) : 0;
  const echoLineWidth = echoVisible ? 0.95 - echoEase * 0.60 : 0;

  return {
    finished: false,
    core: {
      visible: coreVisible && coreAlpha > 0.004,
      radius: coreRadius,
      alpha: coreAlpha,
    },
    primary: {
      visible: primaryVisible && primaryAlpha > 0.004,
      progress: clamp01(primaryT),
      radius: primaryRadius,
      alpha: primaryAlpha,
      lineWidth: Math.max(0.35, primaryLineWidth),
    },
    echo: {
      visible: echoVisible && echoAlpha > 0.004,
      progress: clamp01(echoT),
      radius: echoRadius,
      alpha: echoAlpha,
      lineWidth: Math.max(0.28, echoLineWidth),
    },
  };
}
