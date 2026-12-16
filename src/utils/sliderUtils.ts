export function computeSliderPercent(value: number, min: number, max: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(min) || !Number.isFinite(max)) {
    return 0;
  }
  if (max <= min) {
    return 0;
  }
  const ratio = ((value - min) / (max - min)) * 100;
  return Math.round(Math.min(100, Math.max(0, ratio)) * 100) / 100;
}

export function getSliderTrackStyle(
  value: number,
  min: number,
  max: number
): Record<'--slider-pct', string> {
  return {
    '--slider-pct': `${computeSliderPercent(value, min, max)}%`,
  };
}
