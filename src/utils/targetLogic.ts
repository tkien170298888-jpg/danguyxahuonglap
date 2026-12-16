import { BROWSER_LOCAL_STORAGE_KEYS } from '../constants/storageKeys.ts';
import {
  DEFAULT_ADHOC_LABEL,
  DEFAULT_ANNUAL_LABELS,
  DEFAULT_TERM_LABEL,
  TARGET_CATEGORY_META,
  TARGET_PERIOD_META,
  TargetCategory,
  TargetItem,
  TargetPeriodType,
} from '../types/domain';
import { computeTargetRate, truncateChartLabel } from './taskLogic';

export type TargetPeriodFilter = 'all' | TargetPeriodType;

export type TargetAttainmentTier =
  | 'achieved'
  | 'on_track'
  | 'behind'
  | 'missing'
  | 'qualitative';

export type TargetStatusFilter =
  | 'all'
  | 'achieved'
  | 'on_track'
  | 'behind'
  | 'missing'
  | 'qualitative';

export type TargetSortOption =
  | 'order_asc'
  | 'rate_desc'
  | 'rate_asc'
  | 'missing_first';

export interface TargetCategorySummary {
  category: TargetCategory;
  label: string;
  shortLabel: string;
  total: number;
  reportedCount: number;
  missingCount: number;
  quantitativeCount: number;
  qualitativeCount: number;
  achievedCount: number;
  onTrackCount: number;
  behindCount: number;
  averageRate: number | null;
  achievementPct: number;
}

export interface TargetPeriodCountSummary {
  all: number;
  term: number;
  annual: number;
  adhoc: number;
}

export interface TargetChartDatum {
  id: string;
  orderIndex: number;
  shortName: string;
  fullName: string;
  leadUnit: string;
  unit: string;
  periodType: TargetPeriodType;
  periodLabel: string;
  planValue: string;
  actualValue: string;
  rate: number;
  barValue: number;
  tier: TargetAttainmentTier;
  deltaLabel: string;
}

export type CustomPeriodMilestonesMap = Record<TargetPeriodType, string[]>;

const CUSTOM_MILESTONES_STORAGE_KEY =
  BROWSER_LOCAL_STORAGE_KEYS.targetCustomMilestones;

export function normalizeTargetPeriodType(raw: unknown): TargetPeriodType {
  if (raw === 'term' || raw === 'annual' || raw === 'adhoc') {
    return raw;
  }
  const str = String(raw ?? '').trim().toLowerCase();
  if (str.includes('nhiem') || str.includes('nhiệm') || str === 'term') {
    return 'term';
  }
  if (
    str.includes('dot') ||
    str.includes('đột') ||
    str.includes('phat sinh') ||
    str.includes('phát sinh') ||
    str === 'adhoc'
  ) {
    return 'adhoc';
  }
  return 'annual';
}

export function normalizeTargetPeriodLabel(
  periodType: TargetPeriodType,
  raw: unknown
): string {
  const cleaned = String(raw ?? '').trim().slice(0, 80);
  if (cleaned) return cleaned;
  return TARGET_PERIOD_META[periodType].defaultLabel;
}

export function normalizeCustomPeriodMilestone(
  periodType: TargetPeriodType,
  rawInput: string
): string {
  const cleaned = rawInput.trim().replace(/\s+/g, ' ').slice(0, 80);
  if (!cleaned) return '';

  if (periodType === 'annual' && /^\d{4}$/.test(cleaned)) {
    return `Năm ${cleaned}`;
  }
  if (periodType === 'term' && /^\d{4}\s*[-–]\s*\d{4}$/.test(cleaned)) {
    const normalizedRange = cleaned.replace(/\s*[-–]\s*/, '-');
    return `Nhiệm kỳ ${normalizedRange}`;
  }
  return cleaned;
}

export function loadCustomPeriodMilestones(): CustomPeriodMilestonesMap {
  const empty: CustomPeriodMilestonesMap = { term: [], annual: [], adhoc: [] };
  try {
    const raw = window.localStorage.getItem(CUSTOM_MILESTONES_STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<CustomPeriodMilestonesMap>;
    const cleanList = (arr: unknown): string[] =>
      Array.isArray(arr)
        ? Array.from(
            new Set(
              arr
                .filter((x): x is string => typeof x === 'string')
                .map((x) => x.trim().slice(0, 80))
                .filter(Boolean)
            )
          ).slice(0, 30)
        : [];
    return {
      term: cleanList(parsed.term),
      annual: cleanList(parsed.annual),
      adhoc: cleanList(parsed.adhoc),
    };
  } catch {
    return empty;
  }
}

export function saveCustomPeriodMilestones(
  milestones: CustomPeriodMilestonesMap
): void {
  try {
    window.localStorage.setItem(
      CUSTOM_MILESTONES_STORAGE_KEY,
      JSON.stringify(milestones)
    );
  } catch {
    // Ignore storage restrictions
  }
}

export function collectAvailablePeriodLabels(
  targets: TargetItem[],
  periodType: TargetPeriodFilter,
  customMilestones?: CustomPeriodMilestonesMap
): string[] {
  const result: string[] = [];
  const pushUnique = (label: string) => {
    const trimmed = label.trim();
    if (trimmed && !result.includes(trimmed)) {
      result.push(trimmed);
    }
  };

  if (periodType === 'all' || periodType === 'term') {
    pushUnique(DEFAULT_TERM_LABEL);
    for (const m of customMilestones?.term ?? []) pushUnique(m);
  }
  if (periodType === 'all' || periodType === 'annual') {
    for (const y of DEFAULT_ANNUAL_LABELS) pushUnique(y);
    for (const m of customMilestones?.annual ?? []) pushUnique(m);
  }
  if (periodType === 'all' || periodType === 'adhoc') {
    pushUnique(DEFAULT_ADHOC_LABEL);
    for (const m of customMilestones?.adhoc ?? []) pushUnique(m);
  }

  for (const tg of targets) {
    const tgPeriod = normalizeTargetPeriodType(tg.periodType);
    if (periodType !== 'all' && tgPeriod !== periodType) continue;
    pushUnique(normalizeTargetPeriodLabel(tgPeriod, tg.periodLabel));
  }

  return result;
}

export function computeTargetPeriodCounts(
  targets: TargetItem[],
  category?: TargetCategory
): TargetPeriodCountSummary {
  const pool = category ? targets.filter((t) => t.category === category) : targets;
  const counts: TargetPeriodCountSummary = {
    all: pool.length,
    term: 0,
    annual: 0,
    adhoc: 0,
  };
  for (const item of pool) {
    const p = normalizeTargetPeriodType(item.periodType);
    counts[p] += 1;
  }
  return counts;
}

export function filterTargetsByPeriod(
  targets: TargetItem[],
  periodType: TargetPeriodFilter,
  periodLabel = ''
): TargetItem[] {
  const cleanLabel = periodLabel.trim();
  return targets.filter((t) => {
    const pType = normalizeTargetPeriodType(t.periodType);
    if (periodType !== 'all' && pType !== periodType) return false;
    if (cleanLabel) {
      const pLabel = normalizeTargetPeriodLabel(pType, t.periodLabel);
      if (pLabel !== cleanLabel) return false;
    }
    return true;
  });
}

export function classifyTargetAttainment(
  target: Pick<TargetItem, 'actualValue' | 'planNumeric' | 'actualNumeric'>
): TargetAttainmentTier {
  if (target.planNumeric <= 0) {
    return 'qualitative';
  }
  const hasActualText = target.actualValue.trim().length > 0;
  if (!hasActualText && target.actualNumeric <= 0) {
    return 'missing';
  }
  const rate = computeTargetRate(target);
  if (rate === null) return 'qualitative';
  if (rate >= 100) return 'achieved';
  if (rate >= 75) return 'on_track';
  return 'behind';
}

export function getTargetTierLabel(tier: TargetAttainmentTier): string {
  switch (tier) {
    case 'achieved':
      return 'Đạt kế hoạch';
    case 'on_track':
      return 'Khá (75–99%)';
    case 'behind':
      return 'Cần đôn đốc';
    case 'missing':
      return 'Chưa có số liệu';
    case 'qualitative':
      return 'Định tính';
  }
}

export function computeTargetCategorySummaries(
  targets: TargetItem[]
): TargetCategorySummary[] {
  const categories = Object.keys(TARGET_CATEGORY_META) as TargetCategory[];

  return categories.map((category) => {
    const items = targets.filter((t) => t.category === category);
    const total = items.length;
    let reportedCount = 0;
    let missingCount = 0;
    let quantitativeCount = 0;
    let qualitativeCount = 0;
    let achievedCount = 0;
    let onTrackCount = 0;
    let behindCount = 0;
    let rateSum = 0;
    let rateCount = 0;

    for (const item of items) {
      if (item.actualValue.trim() !== '') {
        reportedCount += 1;
      }

      const tier = classifyTargetAttainment(item);
      if (tier === 'qualitative') {
        qualitativeCount += 1;
      } else {
        quantitativeCount += 1;
        const rate = computeTargetRate(item);
        if (rate !== null) {
          rateSum += Math.min(rate, 150);
          rateCount += 1;
        }
      }

      if (tier === 'achieved') achievedCount += 1;
      else if (tier === 'on_track') onTrackCount += 1;
      else if (tier === 'behind') behindCount += 1;
      else if (tier === 'missing') missingCount += 1;
    }

    const averageRate =
      rateCount > 0 ? Math.round((rateSum / rateCount) * 10) / 10 : null;
    const denominator = quantitativeCount > 0 ? quantitativeCount : total;
    const achievementPct =
      denominator > 0 ? Math.round((achievedCount / denominator) * 100) : 0;

    return {
      category,
      label: TARGET_CATEGORY_META[category].label,
      shortLabel: TARGET_CATEGORY_META[category].shortLabel,
      total,
      reportedCount,
      missingCount,
      quantitativeCount,
      qualitativeCount,
      achievedCount,
      onTrackCount,
      behindCount,
      averageRate,
      achievementPct,
    };
  });
}

export function buildTargetChartData(
  targets: TargetItem[],
  maxLabelLength = 30
): TargetChartDatum[] {
  return [...targets]
    .sort((a, b) => a.orderIndex - b.orderIndex)
    .filter((t) => t.planNumeric > 0)
    .map((t) => {
      const rate = computeTargetRate(t) ?? 0;
      const tier = classifyTargetAttainment(t);
      const diff = Math.round((rate - 100) * 10) / 10;
      const deltaLabel =
        diff >= 0
          ? `Vượt +${diff.toFixed(1).replace('.', ',')}%`
          : `Còn ${Math.abs(diff).toFixed(1).replace('.', ',')}%`;
      const pType = normalizeTargetPeriodType(t.periodType);

      return {
        id: t.id,
        orderIndex: t.orderIndex,
        shortName: `${t.orderIndex}. ${truncateChartLabel(t.name, maxLabelLength)}`,
        fullName: t.name,
        leadUnit: t.leadUnit,
        unit: t.unit,
        periodType: pType,
        periodLabel: normalizeTargetPeriodLabel(pType, t.periodLabel),
        planValue: t.planValue,
        actualValue: t.actualValue,
        rate,
        barValue: Math.min(130, Math.max(0, rate)),
        tier,
        deltaLabel,
      };
    });
}

export function filterAndSortTargets(
  targets: TargetItem[],
  options: {
    search: string;
    status: TargetStatusFilter;
    leadUnit: string;
    sortBy: TargetSortOption;
    periodType?: TargetPeriodFilter;
    periodLabel?: string;
  }
): TargetItem[] {
  const q = options.search.trim().toLowerCase();
  const periodType = options.periodType ?? 'all';
  const periodLabel = (options.periodLabel ?? '').trim();

  const filtered = targets.filter((t) => {
    const pType = normalizeTargetPeriodType(t.periodType);
    const pLabel = normalizeTargetPeriodLabel(pType, t.periodLabel);
    if (periodType !== 'all' && pType !== periodType) return false;
    if (periodLabel && pLabel !== periodLabel) return false;

    const tier = classifyTargetAttainment(t);
    if (options.status !== 'all' && tier !== options.status) return false;
    if (options.leadUnit && t.leadUnit !== options.leadUnit) return false;

    if (q) {
      const hay =
        `${t.name} ${t.unit} ${t.planValue} ${t.actualValue} ${t.leadUnit} ${t.note} ${pLabel} ${t.sourceDocument ?? ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });

  return [...filtered].sort((a, b) => {
    if (options.sortBy === 'rate_desc') {
      const ra = computeTargetRate(a) ?? -1;
      const rb = computeTargetRate(b) ?? -1;
      if (rb !== ra) return rb - ra;
      return a.orderIndex - b.orderIndex;
    }
    if (options.sortBy === 'rate_asc') {
      const ra = computeTargetRate(a) ?? Number.POSITIVE_INFINITY;
      const rb = computeTargetRate(b) ?? Number.POSITIVE_INFINITY;
      if (ra !== rb) return ra - rb;
      return a.orderIndex - b.orderIndex;
    }
    if (options.sortBy === 'missing_first') {
      const am = classifyTargetAttainment(a) === 'missing' ? 0 : 1;
      const bm = classifyTargetAttainment(b) === 'missing' ? 0 : 1;
      if (am !== bm) return am - bm;
      const ra = computeTargetRate(a) ?? Number.POSITIVE_INFINITY;
      const rb = computeTargetRate(b) ?? Number.POSITIVE_INFINITY;
      if (ra !== rb) return ra - rb;
      return a.orderIndex - b.orderIndex;
    }
    return a.orderIndex - b.orderIndex;
  });
}
