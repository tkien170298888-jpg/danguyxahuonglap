import React, { useEffect, useMemo, useState } from 'react';
import { ScrollableSegmentedTrack } from './ScrollableSegmentedTrack';
import {
  AlertCircle,
  BarChart3,
  CalendarRange,
  Check,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  LayoutGrid,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Table2,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  COMMUNE_UNITS,
  DEFAULT_ANNUAL_LABELS,
  DEFAULT_TERM_LABEL,
  PARTY_CELLS,
  TARGET_CATEGORY_META,
  TARGET_PERIOD_META,
  TargetCategory,
  TargetItem,
  TargetPeriodType,
  UnitConfig,
  UserProfileRecord,
} from '../types/domain';
import { computeTargetRate } from '../utils/taskLogic';
import {
  buildTargetChartData,
  classifyTargetAttainment,
  collectAvailablePeriodLabels,
  computeTargetCategorySummaries,
  computeTargetPeriodCounts,
  CustomPeriodMilestonesMap,
  filterAndSortTargets,
  filterTargetsByPeriod,
  getTargetTierLabel,
  loadCustomPeriodMilestones,
  normalizeCustomPeriodMilestone,
  normalizeTargetPeriodLabel,
  saveCustomPeriodMilestones,
  TargetAttainmentTier,
  TargetChartDatum,
  TargetPeriodFilter,
  TargetSortOption,
  TargetStatusFilter,
} from '../utils/targetLogic';
import { canEditSpecificTarget, RoleCapabilities } from '../utils/permissions';
import { exportTargetsToWord } from '../utils/exportReport';
import { formatUserFacingError } from '../utils/errorFormat';
import type { TargetReconciliationOperation } from '../types/domain';
import { SectionCard } from './InteractiveCard';
import { AiTargetExtractorModal } from './AiTargetExtractorModal';

interface TargetsViewProps {
  activeCategory: TargetCategory;
  targets: TargetItem[];
  units: UnitConfig[];
  capabilities: RoleCapabilities;
  currentProfile: UserProfileRecord | null;
  referenceDateIso: string;
  onSelectCategory: (cat: TargetCategory) => void;
  onSaveTarget: (
    payload: Omit<TargetItem, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>,
    existingId?: string
  ) => Promise<void> | void;
  onReconcileTargets: (
    operations: TargetReconciliationOperation[]
  ) => Promise<{ createdCount: number; updatedCount: number }>;
}

type ExplorerViewMode = 'cards' | 'table';

const TIER_VISUAL: Record<
  TargetAttainmentTier,
  {
    color: string;
    textClass: string;
    barClass: string;
    icon: typeof CheckCircle2;
  }
> = {
  achieved: {
    color: '#15803D',
    textClass: 'text-[#166534]',
    barClass: 'bg-[#16A34A]',
    icon: CheckCircle2,
  },
  on_track: {
    color: '#2563EB',
    textClass: 'text-[#1E40AF]',
    barClass: 'bg-[#2563EB]',
    icon: TrendingUp,
  },
  behind: {
    color: '#D97706',
    textClass: 'text-[#92400E]',
    barClass: 'bg-[#D97706]',
    icon: AlertCircle,
  },
  missing: {
    color: '#94A3B8',
    textClass: 'text-[#475569]',
    barClass: 'bg-[#94A3B8]',
    icon: Clock,
  },
  qualitative: {
    color: '#475569',
    textClass: 'text-[#334155]',
    barClass: 'bg-[#64748B]',
    icon: FileText,
  },
};

function formatRateText(rate: number): string {
  return `${rate.toFixed(1).replace('.', ',')}%`;
}

interface TargetChartTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: TargetChartDatum }>;
}

function TargetChartTooltip({ active, payload }: TargetChartTooltipProps) {
  const datum = payload?.[0]?.payload;
  if (!active || !datum) return null;

  const visual = TIER_VISUAL[datum.tier];
  return (
    <div className="glass-tooltip rounded-xl px-4 py-3 text-[13px] max-w-[320px]">
      <div className="text-xs font-semibold text-[#475569]">
        Chỉ tiêu #{datum.orderIndex} · {datum.periodLabel} · {datum.leadUnit || 'Chưa gắn đơn vị'}
      </div>
      <div className="font-bold text-sm text-[#09090B] mt-0.5 leading-snug">
        {datum.fullName}
      </div>

      <div className="mt-2.5 pt-2 border-t border-[#E2E8F0] grid grid-cols-2 gap-3 text-xs">
        <div>
          <div className="text-[#475569]">Kế hoạch</div>
          <div className="font-mono font-bold tabular-nums text-[#09090B] mt-0.5">
            {datum.planValue || '—'} {datum.unit}
          </div>
        </div>
        <div>
          <div className="text-[#475569]">Thực hiện</div>
          <div className="font-mono font-bold tabular-nums text-[#09090B] mt-0.5">
            {datum.actualValue || 'Chưa nhập'} {datum.actualValue ? datum.unit : ''}
          </div>
        </div>
      </div>

      <div className="mt-2 pt-2 border-t border-[#E2E8F0] flex items-center justify-between gap-3 text-xs">
        <span className={`font-bold ${visual.textClass}`}>
          {getTargetTierLabel(datum.tier)}
        </span>
        <span className="font-mono font-extrabold tabular-nums text-[#09090B]">
          {formatRateText(datum.rate)} ({datum.deltaLabel})
        </span>
      </div>
    </div>
  );
}

export function TargetsView({
  activeCategory,
  targets,
  units,
  capabilities,
  currentProfile,
  referenceDateIso,
  onSelectCategory,
  onSaveTarget,
  onReconcileTargets,
}: TargetsViewProps) {
  const [periodFilter, setPeriodFilter] = useState<TargetPeriodFilter>('all');
  const [periodLabelFilter, setPeriodLabelFilter] = useState<string>('');
  const [customMilestones, setCustomMilestones] = useState<CustomPeriodMilestonesMap>(
    () => loadCustomPeriodMilestones()
  );
  const [addingMilestone, setAddingMilestone] = useState(false);
  const [newMilestoneInput, setNewMilestoneInput] = useState('');
  const [aiExtractorOpen, setAiExtractorOpen] = useState(false);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<TargetStatusFilter>('all');
  const [unitFilter, setUnitFilter] = useState<string>('');
  const [sortBy, setSortBy] = useState<TargetSortOption>('order_asc');
  const [viewMode, setViewMode] = useState<ExplorerViewMode>('cards');
  const [editingTarget, setEditingTarget] = useState<TargetItem | null>(null);
  const [creatingNew, setCreatingNew] = useState(false);

  useEffect(() => {
    setUnitFilter('');
  }, [activeCategory, periodFilter, periodLabelFilter]);

  const periodFilteredAllTargets = useMemo(
    () => filterTargetsByPeriod(targets, periodFilter, periodLabelFilter),
    [targets, periodFilter, periodLabelFilter]
  );

  const categorySummaries = useMemo(
    () => computeTargetCategorySummaries(periodFilteredAllTargets),
    [periodFilteredAllTargets]
  );

  const activeSummary = useMemo(
    () =>
      categorySummaries.find((s) => s.category === activeCategory) ??
      categorySummaries[0],
    [categorySummaries, activeCategory]
  );

  const activeCategoryAllPeriods = useMemo(
    () => targets.filter((t) => t.category === activeCategory),
    [targets, activeCategory]
  );

  const periodCounts = useMemo(
    () => computeTargetPeriodCounts(activeCategoryAllPeriods),
    [activeCategoryAllPeriods]
  );

  const availablePeriodLabels = useMemo(
    () => collectAvailablePeriodLabels(targets, periodFilter, customMilestones),
    [targets, periodFilter, customMilestones]
  );

  const allMilestoneLabels = useMemo(
    () => collectAvailablePeriodLabels(targets, 'all', customMilestones),
    [targets, customMilestones]
  );

  const categoryTargets = useMemo(
    () =>
      filterTargetsByPeriod(
        activeCategoryAllPeriods,
        periodFilter,
        periodLabelFilter
      ).sort((a, b) => a.orderIndex - b.orderIndex),
    [activeCategoryAllPeriods, periodFilter, periodLabelFilter]
  );

  const availableUnits = useMemo(() => {
    const set = new Set<string>();
    for (const item of categoryTargets) {
      if (item.leadUnit.trim()) set.add(item.leadUnit.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [categoryTargets]);

  const chartData = useMemo(
    () => buildTargetChartData(categoryTargets, 26),
    [categoryTargets]
  );

  const filteredTargets = useMemo(
    () =>
      filterAndSortTargets(categoryTargets, {
        search,
        status: statusFilter,
        leadUnit: unitFilter,
        sortBy,
      }),
    [categoryTargets, search, statusFilter, unitFilter, sortBy]
  );

  const meta = TARGET_CATEGORY_META[activeCategory];

  const showEditColumn = useMemo(
    () =>
      capabilities.canManageTargets ||
      filteredTargets.some((item) =>
        canEditSpecificTarget(item, capabilities, currentProfile)
      ),
    [capabilities, currentProfile, filteredTargets]
  );

  const canUseAiExtractor = useMemo(
    () =>
      capabilities.canManageTargets ||
      (capabilities.isAccountActive &&
        targets.some((item) =>
          canEditSpecificTarget(item, capabilities, currentProfile)
        )),
    [capabilities, currentProfile, targets]
  );

  const hasActiveFilters =
    search.trim() !== '' || statusFilter !== 'all' || unitFilter !== '';

  const resetFilters = () => {
    setSearch('');
    setStatusFilter('all');
    setUnitFilter('');
    setSortBy('order_asc');
  };

  const handleSelectPeriodFilter = (nextPeriod: TargetPeriodFilter) => {
    setPeriodFilter(nextPeriod);
    setPeriodLabelFilter('');
    setAddingMilestone(false);
    setNewMilestoneInput('');
  };

  const handleAddCustomMilestone = () => {
    const targetPeriod: TargetPeriodType =
      periodFilter === 'all' ? 'annual' : periodFilter;
    const normalized = normalizeCustomPeriodMilestone(
      targetPeriod,
      newMilestoneInput
    );
    if (!normalized) return;

    const existingList = customMilestones[targetPeriod] ?? [];
    if (!existingList.includes(normalized)) {
      const nextMap: CustomPeriodMilestonesMap = {
        ...customMilestones,
        [targetPeriod]: [...existingList, normalized],
      };
      setCustomMilestones(nextMap);
      saveCustomPeriodMilestones(nextMap);
    }

    if (periodFilter === 'all') {
      setPeriodFilter(targetPeriod);
    }
    setPeriodLabelFilter(normalized);
    setNewMilestoneInput('');
    setAddingMilestone(false);
  };

  const activePeriodScopeLabel = useMemo(() => {
    if (periodLabelFilter) return periodLabelFilter;
    if (periodFilter === 'all') return 'Tất cả kỳ';
    return TARGET_PERIOD_META[periodFilter].label;
  }, [periodFilter, periodLabelFilter]);

  // Ring math for attainment donut
  const ringRadius = 46;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringPct = activeSummary?.achievementPct ?? 0;
  const ringOffset = ringCircumference - (ringPct / 100) * ringCircumference;

  const breakdownRows: {
    tier: TargetStatusFilter;
    label: string;
    count: number;
    visual: (typeof TIER_VISUAL)[TargetAttainmentTier];
  }[] = [
    {
      tier: 'achieved',
      label: 'Đạt ≥ 100% kế hoạch',
      count: activeSummary?.achievedCount ?? 0,
      visual: TIER_VISUAL.achieved,
    },
    {
      tier: 'on_track',
      label: 'Khá (75% – 99%)',
      count: activeSummary?.onTrackCount ?? 0,
      visual: TIER_VISUAL.on_track,
    },
    {
      tier: 'behind',
      label: 'Cần đôn đốc (< 75%)',
      count: activeSummary?.behindCount ?? 0,
      visual: TIER_VISUAL.behind,
    },
    {
      tier: 'missing',
      label: 'Chưa nhập số liệu',
      count: activeSummary?.missingCount ?? 0,
      visual: TIER_VISUAL.missing,
    },
  ];

  if ((activeSummary?.qualitativeCount ?? 0) > 0) {
    breakdownRows.push({
      tier: 'qualitative',
      label: 'Chỉ tiêu định tính',
      count: activeSummary.qualitativeCount,
      visual: TIER_VISUAL.qualitative,
    });
  }

  const chartHeight = Math.max(240, chartData.length * 42 + 36);

  return (
    <div className="space-y-6">
      {/* Executive Hero Header + 4-Pillar Cross-Category Strip */}
      <header className="relative overflow-hidden executive-hero-panel p-5 sm:p-6 space-y-5">
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-[3.5px] bg-gradient-to-r from-[#991B1B] via-[#DC2626] to-[#F59E0B]"
        />

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-[#09090B]">
              Chỉ tiêu phát triển · {meta.label}
            </h1>
            <p className="text-[13.5px] font-medium text-[#334155] mt-1">
              {meta.description}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] font-medium text-[#475569]">
              <span>
                Tổng{' '}
                <strong className="font-mono tabular-nums text-[#09090B]">
                  {activeSummary?.total ?? 0}
                </strong>{' '}
                chỉ tiêu
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Đã báo cáo{' '}
                <strong className="font-mono tabular-nums text-[#09090B]">
                  {activeSummary?.reportedCount ?? 0}/{activeSummary?.total ?? 0}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Hoàn thành{' '}
                <strong className="font-mono tabular-nums text-[#166534]">
                  {activeSummary?.achievedCount ?? 0}
                </strong>{' '}
                ({activeSummary?.achievementPct ?? 0}%)
              </span>
              {activeSummary?.averageRate !== null && activeSummary?.averageRate !== undefined && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    Bình quân thực hiện{' '}
                    <strong className="font-mono tabular-nums text-[#991B1B]">
                      {formatRateText(activeSummary.averageRate)}
                    </strong>
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {canUseAiExtractor && (
              <button
                type="button"
                onClick={() => setAiExtractorOpen(true)}
                className="btn-3d-outline-crimson gap-1.5 px-3.5 py-2 text-sm whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-4 h-4" aria-hidden="true" />
                <span>Bóc tách AI (Excel/Word/PDF)</span>
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                exportTargetsToWord(
                  `${meta.description} · ${activePeriodScopeLabel}`,
                  filteredTargets,
                  referenceDateIso
                )
              }
              className="btn-3d-secondary gap-1.5 px-3.5 py-2 text-sm whitespace-nowrap shrink-0"
            >
              <Download className="w-4 h-4 text-[#991B1B]" aria-hidden="true" />
              <span>Xuất báo cáo Word</span>
            </button>
            {capabilities.canManageTargets && (
              <button
                type="button"
                onClick={() => {
                  setEditingTarget(null);
                  setCreatingNew(true);
                }}
                className="btn-3d-primary gap-1.5 px-3.5 py-2 text-sm whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>Thêm chỉ tiêu</span>
              </button>
            )}
          </div>
        </div>

        {/* 4 Interactive Category Pillar Cards */}
        <div
          role="tablist"
          aria-label="Nhóm chỉ tiêu phát triển"
          className="grid grid-cols-2 xl:grid-cols-4 gap-2.5 sm:gap-3"
        >
          {categorySummaries.map((cat) => {
            const selected = activeCategory === cat.category;
            return (
              <button
                key={cat.category}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => {
                  onSelectCategory(cat.category);
                  resetFilters();
                }}
                className={`group text-left rounded-xl border px-3 py-3 sm:px-4 sm:py-3.5 transition-all duration-150 cursor-pointer ${
                  selected
                    ? 'border-[#991B1B]/80 bg-[#FFF8F8]/85 backdrop-blur-md ring-2 ring-[#991B1B]/12 shadow-[0_2px_10px_-2px_rgba(153,27,27,0.16)]'
                    : 'glass-mirror-sub hover:border-white hover:bg-white/75'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5 sm:gap-2">
                  <span
                    className={`text-[12.5px] sm:text-[13px] font-extrabold leading-snug line-clamp-2 ${
                      selected ? 'text-[#991B1B]' : 'text-[#09090B]'
                    }`}
                  >
                    {cat.label}
                  </span>
                </div>

                <div className="mt-2 sm:mt-2.5 flex items-baseline justify-between gap-1.5 flex-wrap">
                  <span
                    className={`font-mono text-xl sm:text-2xl font-extrabold tabular-nums leading-none ${
                      selected
                        ? 'text-[#991B1B]'
                        : cat.achievementPct >= 75
                          ? 'text-[#166534]'
                          : 'text-[#09090B]'
                    }`}
                  >
                    {cat.achievementPct}%
                  </span>
                  <span className="text-[11px] sm:text-xs font-semibold text-[#475569] font-mono tabular-nums whitespace-nowrap">
                    {cat.achievedCount}/{cat.quantitativeCount || cat.total} đạt
                  </span>
                </div>

                <div className="mt-2.5 h-1.5 w-full rounded-full bg-[#E2E8F0] overflow-hidden">
                  <div
                    style={{ width: `${Math.min(100, cat.achievementPct)}%` }}
                    className={`h-full rounded-full transition-all duration-300 ${
                      selected
                        ? 'bg-[#991B1B]'
                        : cat.achievementPct >= 75
                          ? 'bg-[#16A34A]'
                          : 'bg-[#2563EB]'
                    }`}
                  />
                </div>
              </button>
            );
          })}
        </div>

        {/* Period-Scope Tier + Flexible Milestone Bar */}
        <div className="pt-4 border-t border-[#E2E8F0] flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-2.5 min-w-0">
            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#475569] uppercase tracking-wider whitespace-nowrap shrink-0">
              <CalendarRange className="w-3.5 h-3.5 text-[#991B1B]" aria-hidden="true" />
              Kỳ chỉ tiêu
            </span>
            <ScrollableSegmentedTrack
              activeKey={periodFilter}
              role="group"
              aria-label="Lọc theo kỳ chỉ tiêu phát triển"
              className="segmented-3d w-full sm:w-fit"
            >
              {(
                [
                  ['all', `Tất cả kỳ (${periodCounts.all})`],
                  ['term', `Nhiệm kỳ (${periodCounts.term})`],
                  ['annual', `Chỉ tiêu năm (${periodCounts.annual})`],
                  ['adhoc', `Đột xuất, phát sinh (${periodCounts.adhoc})`],
                ] as [TargetPeriodFilter, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={periodFilter === key}
                  onClick={() => handleSelectPeriodFilter(key)}
                  className={`segmented-3d-btn px-3 py-1.5 text-xs sm:text-[13px] whitespace-nowrap ${
                    periodFilter === key
                      ? 'segmented-3d-btn-active'
                      : 'segmented-3d-btn-idle'
                  }`}
                >
                  {label}
                </button>
              ))}
            </ScrollableSegmentedTrack>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <label
              htmlFor="target-milestone-select"
              className="text-xs font-bold text-[#475569] whitespace-nowrap"
            >
              Mốc thời gian:
            </label>
            <select
              id="target-milestone-select"
              value={periodLabelFilter}
              onChange={(e) => setPeriodLabelFilter(e.target.value)}
              className="px-3 py-1.5 text-xs sm:text-[13px] input-modern font-semibold min-w-[185px]"
            >
              <option value="">
                Tất cả mốc ({availablePeriodLabels.length})
              </option>
              {availablePeriodLabels.map((label) => (
                <option key={label} value={label}>
                  {label}
                </option>
              ))}
            </select>

            {addingMilestone ? (
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newMilestoneInput}
                  onChange={(e) => setNewMilestoneInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddCustomMilestone();
                    } else if (e.key === 'Escape') {
                      setAddingMilestone(false);
                      setNewMilestoneInput('');
                    }
                  }}
                  placeholder={
                    periodFilter === 'term'
                      ? 'VD: 2030-2035'
                      : periodFilter === 'adhoc'
                        ? 'VD: Đợt Q1/2027'
                        : 'VD: 2031'
                  }
                  aria-label="Nhập mốc năm hoặc nhiệm kỳ mới"
                  autoFocus
                  className="w-36 px-2.5 py-1.5 text-xs input-modern"
                />
                <button
                  type="button"
                  onClick={handleAddCustomMilestone}
                  className="btn-3d-primary px-2.5 py-1.5 text-xs whitespace-nowrap"
                >
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Lưu mốc</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddingMilestone(false);
                    setNewMilestoneInput('');
                  }}
                  aria-label="Hủy thêm mốc"
                  className="p-1.5 text-[#475569] hover:text-[#09090B] rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAddingMilestone(true)}
                className="btn-3d-secondary gap-1 px-2.5 py-1.5 text-xs whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 text-[#991B1B]" aria-hidden="true" />
                <span>Thêm mốc</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Visual Analytics Row: Attainment Comparison Chart + Interactive Status Ring */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left 7 cols: Horizontal Attainment Bar Chart */}
        <SectionCard accent="slate" className="lg:col-span-7 flex flex-col">
          <div className="px-5 sm:px-6 py-4 border-b border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <BarChart3 className="w-4 h-4 text-[#991B1B] shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <h2 className="text-[15px] font-extrabold text-[#09090B] truncate">
                  Biểu đồ tỷ lệ hoàn thành chỉ tiêu (%)
                </h2>
                <p className="text-xs font-medium text-[#475569]">
                  So sánh kết quả thực hiện với mốc kế hoạch 100% · Bấm cột để xem hoặc cập nhật
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11.5px] font-semibold text-[#475569] shrink-0">
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="w-2.5 h-2.5 rounded-[2px] bg-[#15803D]" aria-hidden="true" />
                ≥ 100%
              </span>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="w-2.5 h-2.5 rounded-[2px] bg-[#2563EB]" aria-hidden="true" />
                75–99%
              </span>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="w-2.5 h-2.5 rounded-[2px] bg-[#D97706]" aria-hidden="true" />
                &lt; 75%
              </span>
            </div>
          </div>

          <div className="p-4 sm:p-5 flex-1 flex flex-col justify-center">
            {chartData.length > 0 ? (
              <div style={{ height: chartHeight }} className="w-full min-h-[240px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={chartData}
                    layout="vertical"
                    margin={{ top: 18, right: 24, left: 4, bottom: 8 }}
                    barCategoryGap={10}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      horizontal={false}
                      stroke="#E2E8F0"
                    />
                    <XAxis
                      type="number"
                      domain={[0, 130]}
                      ticks={[0, 25, 50, 75, 100, 125]}
                      tickFormatter={(v) => `${v}%`}
                      tick={{ fontSize: 11, fill: '#475569', fontFamily: 'var(--font-mono)' }}
                      axisLine={{ stroke: '#CBD5E1' }}
                      tickLine={false}
                    />
                    <YAxis
                      type="category"
                      dataKey="shortName"
                      width={196}
                      axisLine={false}
                      tickLine={false}
                      tick={(props: { x?: number | string; y?: number | string; payload?: { value?: string } }) => (
                        <text
                          x={Number(props.x ?? 0) - 4}
                          y={Number(props.y ?? 0)}
                          dy={4}
                          textAnchor="end"
                          fill="#0F172A"
                          fontSize={12}
                          fontWeight={600}
                        >
                          {props.payload?.value ?? ''}
                        </text>
                      )}
                    />
                    <Tooltip
                      cursor={{ fill: 'rgba(15, 23, 42, 0.04)' }}
                      content={<TargetChartTooltip />}
                    />
                    <Bar
                      dataKey="barValue"
                      radius={[0, 6, 6, 0]}
                      barSize={20}
                      onClick={(entry) => {
                        const found = categoryTargets.find((t) => t.id === entry?.id);
                        if (found && canEditSpecificTarget(found, capabilities, currentProfile)) {
                          setCreatingNew(false);
                          setEditingTarget(found);
                        }
                      }}
                      className="cursor-pointer"
                    >
                      {chartData.map((entry) => (
                        <Cell key={entry.id} fill={TIER_VISUAL[entry.tier].color} />
                      ))}
                      <LabelList
                        dataKey="rate"
                        content={(props: {
                          x?: number | string;
                          y?: number | string;
                          width?: number | string;
                          height?: number | string;
                          value?: unknown;
                        }) => {
                          const x = Number(props.x ?? 0);
                          const y = Number(props.y ?? 0);
                          const width = Number(props.width ?? 0);
                          const height = Number(props.height ?? 0);
                          const val = Number(props.value ?? 0);
                          const text = `${val.toFixed(1).replace('.', ',')}%`;
                          const inside = width >= 54;
                          return (
                            <text
                              x={inside ? x + width - 7 : x + width + 6}
                              y={y + height / 2 + 4}
                              textAnchor={inside ? 'end' : 'start'}
                              fill={inside ? '#FFFFFF' : '#0F172A'}
                              fontSize={11}
                              fontWeight={700}
                              fontFamily="var(--font-mono)"
                            >
                              {text}
                            </text>
                          );
                        }}
                      />
                    </Bar>
                    <ReferenceLine
                      x={100}
                      stroke="#991B1B"
                      strokeDasharray="4 4"
                      strokeWidth={1.5}
                      label={{
                        value: '100%',
                        position: 'top',
                        fill: '#991B1B',
                        fontSize: 11,
                        fontWeight: 700,
                      }}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="py-12 text-center text-sm font-medium text-[#475569]">
                Nhóm chỉ tiêu hiện tại chưa có số liệu định lượng để vẽ biểu đồ.
              </div>
            )}
          </div>
        </SectionCard>

        {/* Right 5 cols: Attainment Donut + Clickable Status Breakdown */}
        <SectionCard accent="crimson" className="lg:col-span-5 flex flex-col">
          <div className="px-5 sm:px-6 py-4 border-b border-[#E2E8F0]">
            <h2 className="text-[15px] font-extrabold text-[#09090B]">
              Cơ cấu mức độ đạt kế hoạch
            </h2>
            <p className="text-xs font-medium text-[#475569] mt-0.5">
              Bấm vào từng nhóm trạng thái để lọc nhanh danh sách chỉ tiêu bên dưới
            </p>
          </div>

          <div className="p-5 sm:p-6 flex-1 flex flex-col justify-between gap-5">
            {/* Radial Progress Ring + Summary */}
            <div className="flex items-center gap-5">
              <div className="relative w-[112px] h-[112px] shrink-0">
                <svg viewBox="0 0 112 112" className="w-full h-full -rotate-90" aria-hidden="true">
                  <circle
                    cx="56"
                    cy="56"
                    r={ringRadius}
                    fill="none"
                    stroke="#E2E8F0"
                    strokeWidth="10"
                  />
                  <circle
                    cx="56"
                    cy="56"
                    r={ringRadius}
                    fill="none"
                    stroke={ringPct >= 75 ? '#15803D' : '#991B1B'}
                    strokeWidth="10"
                    strokeLinecap="round"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringOffset}
                    className="transition-all duration-300"
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="font-mono text-2xl font-extrabold tabular-nums text-[#09090B] leading-none">
                    {ringPct}%
                  </span>
                  <span className="text-[11px] font-semibold text-[#475569] mt-1">
                    Đạt ≥ 100%
                  </span>
                </div>
              </div>

              <div className="min-w-0 space-y-1.5">
                <div className="text-sm font-bold text-[#09090B]">
                  {activeSummary?.achievedCount ?? 0} /{' '}
                  {activeSummary?.quantitativeCount || activeSummary?.total || 0} chỉ tiêu đạt kế hoạch
                </div>
                <p className="text-[12.5px] text-[#475569] leading-relaxed">
                  {activeSummary?.missingCount
                    ? `Còn ${activeSummary.missingCount} chỉ tiêu chưa nhập kết quả và ${activeSummary.behindCount} chỉ tiêu dưới 75% cần đôn đốc.`
                    : activeSummary?.behindCount
                      ? `Tất cả chỉ tiêu đã có số liệu; có ${activeSummary.behindCount} chỉ tiêu dưới 75% cần tập trung đẩy nhanh.`
                      : 'Toàn bộ chỉ tiêu trong nhóm đang bám sát hoặc vượt kế hoạch đề ra.'}
                </p>
              </div>
            </div>

            {/* Interactive Filter Breakdown List */}
            <div className="divide-y divide-[#E2E8F0] border-t border-[#E2E8F0] pt-1">
              {breakdownRows.map((row) => {
                const Icon = row.visual.icon;
                const isSelected = statusFilter === row.tier;
                const share =
                  (activeSummary?.total ?? 0) > 0
                    ? Math.round((row.count / activeSummary.total) * 100)
                    : 0;
                return (
                  <button
                    key={row.tier}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() =>
                      setStatusFilter((prev) => (prev === row.tier ? 'all' : row.tier))
                    }
                    className={`w-full flex items-center justify-between gap-3 py-2.5 px-2.5 -mx-2.5 rounded-lg text-left transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#FFF5F5] text-[#991B1B]'
                        : 'hover:bg-[#F8FAFC] text-[#09090B]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          isSelected ? 'text-[#991B1B]' : row.visual.textClass
                        }`}
                        aria-hidden="true"
                      />
                      <span className="text-[13.5px] font-semibold truncate">
                        {row.label}
                      </span>
                    </span>
                    <span className="flex items-center gap-2.5 shrink-0 font-mono tabular-nums">
                      <span className="text-xs font-medium text-[#64748B]">
                        {share}%
                      </span>
                      <span className="text-sm font-extrabold min-w-[1.5rem] text-right">
                        {row.count}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </SectionCard>
      </div>

      {/* Explorer Section: Toolbar + Card Grid / Detailed Table */}
      <SectionCard accent="slate">
        {/* Filter & View Mode Toolbar */}
        <div className="px-5 sm:px-6 py-4 glass-section-header space-y-3">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1 min-w-0">
              <div className="relative flex-1 max-w-md">
                <Search
                  className="w-4 h-4 text-[#475569] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Tìm theo tên chỉ tiêu, đơn vị phụ trách, ghi chú…"
                  aria-label="Tìm kiếm chỉ tiêu"
                  className="w-full pl-10 pr-4 py-2 text-sm input-modern placeholder:text-[#64748B]"
                />
              </div>

              <select
                value={unitFilter}
                onChange={(e) => setUnitFilter(e.target.value)}
                aria-label="Lọc theo đơn vị phụ trách"
                className="px-3 py-2 text-sm input-modern font-semibold sm:max-w-[220px]"
              >
                <option value="">Tất cả đơn vị ({availableUnits.length})</option>
                {availableUnits.map((unitName) => (
                  <option key={unitName} value={unitName}>
                    {unitName}
                  </option>
                ))}
              </select>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as TargetSortOption)}
                aria-label="Sắp xếp danh sách chỉ tiêu"
                className="px-3 py-2 text-sm input-modern font-semibold sm:max-w-[210px]"
              >
                <option value="order_asc">Thứ tự quy định</option>
                <option value="rate_desc">Tỷ lệ đạt: Cao → Thấp</option>
                <option value="rate_asc">Tỷ lệ đạt: Thấp → Cao</option>
                <option value="missing_first">Chưa nhập số liệu lên đầu</option>
              </select>
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="btn-3d-secondary gap-1.5 px-3 py-2 text-xs whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Đặt lại ({filteredTargets.length}/{categoryTargets.length})</span>
                </button>
              )}

              <ScrollableSegmentedTrack
                activeKey={viewMode}
                role="group"
                aria-label="Chế độ hiển thị chỉ tiêu"
                className="segmented-3d shrink-0 w-fit"
              >
                <button
                  type="button"
                  aria-pressed={viewMode === 'cards'}
                  onClick={() => setViewMode('cards')}
                  className={`segmented-3d-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm whitespace-nowrap ${
                    viewMode === 'cards'
                      ? 'segmented-3d-btn-active'
                      : 'segmented-3d-btn-idle'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Thẻ trực quan</span>
                </button>
                <button
                  type="button"
                  aria-pressed={viewMode === 'table'}
                  onClick={() => setViewMode('table')}
                  className={`segmented-3d-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm whitespace-nowrap ${
                    viewMode === 'table'
                      ? 'segmented-3d-btn-active'
                      : 'segmented-3d-btn-idle'
                  }`}
                >
                  <Table2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Bảng chi tiết</span>
                </button>
              </ScrollableSegmentedTrack>
            </div>
          </div>

          {/* Segmented Status Filter Bar */}
          <ScrollableSegmentedTrack
            activeKey={statusFilter}
            role="group"
            aria-label="Lọc nhanh theo mức độ hoàn thành"
            className="segmented-3d w-full sm:w-fit"
          >
            {(
              [
                ['all', `Tất cả (${categoryTargets.length})`],
                ['achieved', `Đạt ≥ 100% (${activeSummary?.achievedCount ?? 0})`],
                ['on_track', `Khá 75–99% (${activeSummary?.onTrackCount ?? 0})`],
                ['behind', `Cần đôn đốc (${activeSummary?.behindCount ?? 0})`],
                ['missing', `Chưa nhập (${activeSummary?.missingCount ?? 0})`],
              ] as [TargetStatusFilter, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={statusFilter === id}
                onClick={() => setStatusFilter(id)}
                className={`segmented-3d-btn px-3 py-1.5 text-xs sm:text-[13px] whitespace-nowrap ${
                  statusFilter === id
                    ? 'segmented-3d-btn-active'
                    : 'segmented-3d-btn-idle'
                }`}
              >
                {label}
              </button>
            ))}
          </ScrollableSegmentedTrack>
        </div>

        {/* View 1: Modern Visual Card Grid */}
        {viewMode === 'cards' ? (
          <div className="p-5 sm:p-6">
            {filteredTargets.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {filteredTargets.map((item) => {
                  const rate = computeTargetRate(item);
                  const clampedPct =
                    rate !== null ? Math.min(100, Math.max(0, rate)) : 0;
                  const tier = classifyTargetAttainment(item);
                  const visual = TIER_VISUAL[tier];
                  const TierIcon = visual.icon;
                  const canEditRow = canEditSpecificTarget(
                    item,
                    capabilities,
                    currentProfile
                  );

                  return (
                    <article
                      key={item.id}
                      className="glass-mirror-sub rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-4 hover:border-white hover:bg-white/75 transition-all duration-150"
                    >
                      <div className="space-y-3">
                        {/* Unboxed Clean Metadata Header */}
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="font-medium text-[#475569] truncate">
                            <span className="font-mono font-bold tabular-nums text-[#09090B]">
                              #{String(item.orderIndex).padStart(2, '0')}
                            </span>
                            <span aria-hidden="true" className="mx-1.5">·</span>
                            <span className="font-bold text-[#991B1B]">
                              {item.periodLabel || TARGET_PERIOD_META[item.periodType].shortLabel}
                            </span>
                            {item.leadUnit && (
                              <>
                                <span aria-hidden="true" className="mx-1.5">·</span>
                                <span className="font-semibold text-[#334155]">
                                  {item.leadUnit}
                                </span>
                              </>
                            )}
                          </div>
                          <span
                            className={`inline-flex items-center gap-1 font-bold whitespace-nowrap shrink-0 ${visual.textClass}`}
                          >
                            <TierIcon className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{getTargetTierLabel(tier)}</span>
                          </span>
                        </div>

                        <h3 className="text-[15px] font-extrabold text-[#09090B] leading-snug">
                          {item.name}
                        </h3>

                        {/* Actual vs Plan Metric Readout */}
                        <div className="pt-1 flex items-end justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-[11.5px] font-semibold text-[#475569]">
                              Thực hiện / Kế hoạch {item.unit ? `(${item.unit})` : ''}
                            </div>
                            <div className="mt-0.5 flex items-baseline gap-1.5 font-mono tabular-nums">
                              <span className="text-xl font-extrabold text-[#09090B]">
                                {item.actualValue || '—'}
                              </span>
                              <span className="text-xs font-semibold text-[#64748B]">
                                / {item.planValue || '—'}
                              </span>
                            </div>
                          </div>

                          {rate !== null ? (
                            <div
                              className={`font-mono text-lg font-extrabold tabular-nums shrink-0 ${visual.textClass}`}
                            >
                              {formatRateText(rate)}
                            </div>
                          ) : (
                            <div className="text-xs font-semibold text-[#475569] shrink-0">
                              Định tính
                            </div>
                          )}
                        </div>

                        {/* Progress Bar */}
                        {rate !== null && (
                          <div className="progress-track-modern">
                            <div
                              style={{ width: `${clampedPct}%` }}
                              className={`h-full rounded-[4px] ${visual.barClass} transition-all duration-300`}
                            />
                          </div>
                        )}

                        {item.note && (
                          <p className="text-[12.5px] text-[#475569] leading-relaxed line-clamp-2">
                            {item.note}
                          </p>
                        )}
                      </div>

                      {/* Clean Hairline Footer */}
                      {showEditColumn && (
                        <div className="pt-3 border-t border-[#E2E8F0] flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-[#64748B] truncate">
                            {item.sourceDocument
                              ? `Căn cứ: ${item.sourceDocument}`
                              : item.unit
                                ? `ĐVT: ${item.unit}`
                                : 'Theo dõi tiến độ'}
                          </span>
                          {canEditRow ? (
                            <button
                              type="button"
                              onClick={() => {
                                setCreatingNew(false);
                                setEditingTarget(item);
                              }}
                              aria-label={`Cập nhật chỉ tiêu ${item.name}`}
                              className="btn-3d-outline-crimson btn-3d-sm gap-1.5 px-3 py-1.5 text-xs whitespace-nowrap shrink-0"
                            >
                              <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>
                                {capabilities.canManageTargets ? 'Cập nhật' : 'Nhập kết quả'}
                              </span>
                            </button>
                          ) : (
                            <span className="text-xs font-medium text-[#64748B]">
                              Chỉ xem
                            </span>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="py-12 text-center space-y-3">
                <p className="text-sm font-medium text-[#334155]">
                  {categoryTargets.length === 0
                    ? 'Chưa có chỉ tiêu nào trong nhóm này.'
                    : 'Không tìm thấy chỉ tiêu nào phù hợp với bộ lọc hiện tại.'}
                </p>
                <div className="flex items-center justify-center gap-2.5">
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="btn-3d-secondary gap-1.5 px-3.5 py-2 text-sm"
                    >
                      <RotateCcw className="w-4 h-4" aria-hidden="true" />
                      Đặt lại bộ lọc
                    </button>
                  )}
                  {categoryTargets.length === 0 && capabilities.canManageTargets && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingTarget(null);
                        setCreatingNew(true);
                      }}
                      className="btn-3d-primary gap-1.5 px-3.5 py-2 text-sm"
                    >
                      <Plus className="w-4 h-4" aria-hidden="true" />
                      Thêm chỉ tiêu đầu tiên
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : (
          /* View 2: Detailed Executive Spreadsheet Table (Desktop) + Compact Cards (Mobile) */
          <>
            <div className="md:hidden divide-y divide-[#E2E8F0]">
              {filteredTargets.map((item) => {
                const rate = computeTargetRate(item);
                const clampedPct = rate !== null ? Math.min(100, Math.max(0, rate)) : 0;
                const tier = classifyTargetAttainment(item);
                const visual = TIER_VISUAL[tier];
                const canEditRow = canEditSpecificTarget(
                  item,
                  capabilities,
                  currentProfile
                );

                return (
                  <div key={`m-${item.id}`} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                          <span className="font-mono text-[#64748B]">#{item.orderIndex}</span>
                          <span className="text-[#991B1B]">
                            {item.periodLabel || TARGET_PERIOD_META[item.periodType].shortLabel}
                          </span>
                        </div>
                        <div className="font-bold text-sm text-[#09090B] leading-snug mt-0.5">
                          {item.name}
                        </div>
                        {item.leadUnit && (
                          <div className="text-xs font-medium text-[#475569] mt-0.5">
                            Phụ trách: <strong className="text-[#1E293B]">{item.leadUnit}</strong>
                          </div>
                        )}
                      </div>
                      {rate !== null ? (
                        <span
                          className={`font-mono text-sm font-extrabold tabular-nums shrink-0 ${visual.textClass}`}
                        >
                          {formatRateText(rate)}
                        </span>
                      ) : (
                        <span className="text-xs font-semibold text-[#475569] shrink-0">
                          Định tính
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2 rounded-xl bg-white/70 border border-[#E2E8F0] p-2.5 text-xs">
                      <div>
                        <div className="text-[11px] font-semibold text-[#64748B]">
                          Kế hoạch {item.unit ? `(${item.unit})` : ''}
                        </div>
                        <div className="font-mono font-bold tabular-nums text-[#09090B] mt-0.5">
                          {item.planValue || '—'}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] font-semibold text-[#64748B]">Thực hiện</div>
                        <div className="font-mono font-extrabold tabular-nums text-[#09090B] mt-0.5">
                          {item.actualValue || '—'}
                        </div>
                      </div>
                    </div>

                    {rate !== null && (
                      <div className="progress-track-modern">
                        <div
                          style={{ width: `${clampedPct}%` }}
                          className={`h-full rounded-[4px] ${visual.barClass}`}
                        />
                      </div>
                    )}

                    {item.note && (
                      <p className="text-xs text-[#334155] leading-relaxed">{item.note}</p>
                    )}

                    {showEditColumn && canEditRow && (
                      <div className="pt-1 flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            setCreatingNew(false);
                            setEditingTarget(item);
                          }}
                          className="btn-3d-outline-crimson btn-3d-sm min-h-[38px] gap-1.5 px-3.5 py-1.5 text-xs"
                        >
                          <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{capabilities.canManageTargets ? 'Sửa chỉ tiêu' : 'Nhập kết quả'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
              {filteredTargets.length === 0 && (
                <div className="py-12 px-4 text-center text-sm font-medium text-[#334155]">
                  Chưa có chỉ tiêu nào khớp với điều kiện lọc hiện tại.
                </div>
              )}
            </div>

            <div className="hidden md:block overflow-x-auto modern-scroll">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="table-head-modern">
                    <th className="py-3.5 px-4 w-14 text-center">STT</th>
                    <th className="py-3.5 px-4 min-w-[240px]">Chỉ tiêu &amp; Đơn vị phụ trách</th>
                    <th className="py-3.5 px-3 w-32">Đơn vị tính</th>
                    <th className="py-3.5 px-3 w-28 text-right">Kế hoạch</th>
                    <th className="py-3.5 px-3 w-28 text-right">Thực hiện</th>
                    <th className="py-3.5 px-3 w-40">Tỷ lệ đạt</th>
                    <th className="py-3.5 px-4 min-w-[200px]">Ghi chú</th>
                    {showEditColumn && (
                      <th className="py-3.5 px-4 w-28 text-right">Cập nhật</th>
                    )}
                  </tr>
                </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filteredTargets.map((item) => {
                  const rate = computeTargetRate(item);
                  const clampedPct =
                    rate !== null ? Math.min(100, Math.max(0, rate)) : 0;
                  const tier = classifyTargetAttainment(item);
                  const visual = TIER_VISUAL[tier];
                  const canEditRow = canEditSpecificTarget(
                    item,
                    capabilities,
                    currentProfile
                  );

                  return (
                    <tr key={item.id} className="table-row-modern align-top">
                      <td className="py-3.5 px-4 text-center font-mono text-xs font-bold tabular-nums text-[#334155]">
                        {item.orderIndex}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-bold text-[#09090B]">{item.name}</div>
                        <div className="text-[12px] font-medium text-[#475569] mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                          <span className="font-bold text-[#991B1B]">
                            {item.periodLabel || TARGET_PERIOD_META[item.periodType].shortLabel}
                          </span>
                          {item.leadUnit && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                Phụ trách: <strong className="text-[#1E293B] font-semibold">{item.leadUnit}</strong>
                              </span>
                            </>
                          )}
                          {item.sourceDocument && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#64748B]">{item.sourceDocument}</span>
                            </>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-sm font-semibold text-[#1E293B]">
                        {item.unit || '—'}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono text-sm tabular-nums font-semibold text-[#09090B]">
                        {item.planValue || '—'}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono text-sm tabular-nums font-extrabold text-[#09090B]">
                        {item.actualValue || '—'}
                      </td>
                      <td className="py-3.5 px-3">
                        {rate !== null ? (
                          <div className="space-y-1.5">
                            <div
                              className={`font-mono text-sm font-extrabold tabular-nums ${visual.textClass}`}
                            >
                              {formatRateText(rate)}
                            </div>
                            <div className="progress-track-modern">
                              <div
                                style={{ width: `${clampedPct}%` }}
                                className={`h-full rounded-[4px] ${visual.barClass}`}
                              />
                            </div>
                          </div>
                        ) : (
                          <span className="text-xs font-semibold text-[#475569]">
                            Định tính
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-[13px] text-[#1E293B] leading-relaxed">
                        {item.note || '—'}
                      </td>
                      {showEditColumn && (
                        <td className="py-3.5 px-4 text-right">
                          {canEditRow ? (
                            <button
                              type="button"
                              onClick={() => {
                                setCreatingNew(false);
                                setEditingTarget(item);
                              }}
                              aria-label={`Cập nhật chỉ tiêu ${item.name}`}
                              className="btn-3d-outline-crimson btn-3d-sm gap-1 px-2.5 py-1 text-xs whitespace-nowrap"
                            >
                              <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{capabilities.canManageTargets ? 'Sửa' : 'Nhập KQ'}</span>
                            </button>
                          ) : (
                            <span className="text-xs font-medium text-[#64748B]">Chỉ xem</span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}

                {filteredTargets.length === 0 && (
                  <tr>
                    <td
                      colSpan={showEditColumn ? 8 : 7}
                      className="py-12 text-center text-sm font-medium text-[#334155]"
                    >
                      Chưa có chỉ tiêu nào khớp với điều kiện lọc hiện tại.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            </div>
          </>
        )}
      </SectionCard>

      {/* Edit / Create Target Modal */}
      {(editingTarget || creatingNew) && (
        <TargetEditModal
          category={activeCategory}
          defaultPeriodType={periodFilter === 'all' ? 'annual' : periodFilter}
          defaultPeriodLabel={periodLabelFilter}
          milestoneSuggestions={allMilestoneLabels}
          nextOrderIndex={activeCategoryAllPeriods.length + 1}
          target={editingTarget}
          units={units}
          canManageTargets={capabilities.canManageTargets}
          onClose={() => {
            setEditingTarget(null);
            setCreatingNew(false);
          }}
          onSave={onSaveTarget}
        />
      )}

      {/* AI Target Extraction & Reconciliation Modal */}
      {aiExtractorOpen && (
        <AiTargetExtractorModal
          existingTargets={targets}
          units={units}
          capabilities={capabilities}
          currentProfile={currentProfile}
          referenceDateIso={referenceDateIso}
          initialPeriodType={periodFilter}
          initialPeriodLabel={periodLabelFilter}
          availablePeriodLabels={allMilestoneLabels}
          onClose={() => setAiExtractorOpen(false)}
          onApplyReconciliation={onReconcileTargets}
        />
      )}
    </div>
  );
}

interface TargetEditModalProps {
  category: TargetCategory;
  defaultPeriodType: TargetPeriodType;
  defaultPeriodLabel: string;
  milestoneSuggestions: string[];
  nextOrderIndex: number;
  target: TargetItem | null;
  units: UnitConfig[];
  canManageTargets: boolean;
  onClose: () => void;
  onSave: (
    payload: Omit<TargetItem, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>,
    existingId?: string
  ) => Promise<void> | void;
}

function TargetEditModal({
  category,
  defaultPeriodType,
  defaultPeriodLabel,
  milestoneSuggestions,
  nextOrderIndex,
  target,
  units,
  canManageTargets,
  onClose,
  onSave,
}: TargetEditModalProps) {
  const unitOptions = useMemo(() => {
    const active = units.filter((u) => u.active).map((u) => ({ id: u.id, name: u.name }));
    if (active.length > 0) return active;
    return [...COMMUNE_UNITS, ...PARTY_CELLS].map((n, i) => ({ id: `def_${i}`, name: n }));
  }, [units]);

  const initialMatched = target
    ? unitOptions.find((u) => u.id === target.unitId || u.name === target.leadUnit)
    : unitOptions[0];

  const initialPeriodType: TargetPeriodType = target?.periodType ?? defaultPeriodType;
  const initialPeriodLabel =
    target?.periodLabel ||
    normalizeTargetPeriodLabel(initialPeriodType, defaultPeriodLabel);

  const [periodType, setPeriodType] = useState<TargetPeriodType>(initialPeriodType);
  const [periodLabel, setPeriodLabel] = useState(initialPeriodLabel);
  const [sourceDocument, setSourceDocument] = useState(target?.sourceDocument ?? '');
  const [name, setName] = useState(target?.name ?? '');
  const [unit, setUnit] = useState(target?.unit ?? '');
  const [planValue, setPlanValue] = useState(target?.planValue ?? '');
  const [actualValue, setActualValue] = useState(target?.actualValue ?? '');
  const [planNumeric, setPlanNumeric] = useState<string>(
    target ? String(target.planNumeric) : ''
  );
  const [actualNumeric, setActualNumeric] = useState<string>(
    target ? String(target.actualNumeric) : ''
  );
  const [unitId, setUnitId] = useState(
    target?.unitId ?? (units.some((u) => u.id === initialMatched?.id) ? initialMatched?.id ?? '' : '')
  );
  const [leadUnit, setLeadUnit] = useState(target?.leadUnit ?? initialMatched?.name ?? COMMUNE_UNITS[0]);
  const [note, setNote] = useState(target?.note ?? '');
  const [error, setError] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const isDefinitionLocked = Boolean(target) && !canManageTargets;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const previewRate = useMemo(() => {
    const p = Math.max(0, Number(planNumeric.replace(',', '.')) || 0);
    const a = Math.max(0, Number(actualNumeric.replace(',', '.')) || 0);
    return computeTargetRate({ planNumeric: p, actualNumeric: a });
  }, [planNumeric, actualNumeric]);

  const modalMilestoneOptions = useMemo(() => {
    const set = new Set<string>([
      DEFAULT_TERM_LABEL,
      ...DEFAULT_ANNUAL_LABELS,
      ...milestoneSuggestions,
    ]);
    return Array.from(set).filter(Boolean);
  }, [milestoneSuggestions]);

  const handleSelectUnit = (selectedVal: string) => {
    const matched = unitOptions.find((u) => u.id === selectedVal || u.name === selectedVal);
    if (matched) {
      setUnitId(units.some((u) => u.id === matched.id) ? matched.id : '');
      setLeadUnit(matched.name);
    } else {
      setUnitId('');
      setLeadUnit(selectedVal);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setError('Vui lòng nhập tên chỉ tiêu tối thiểu 2 ký tự.');
      return;
    }
    setError('');
    setSubmitError(null);
    setSaving(true);
    try {
      await onSave(
        {
          category,
          periodType,
          periodLabel: normalizeTargetPeriodLabel(periodType, periodLabel),
          sourceDocument: sourceDocument.trim().slice(0, 200),
          orderIndex: target?.orderIndex ?? nextOrderIndex,
          name: name.trim(),
          unit: unit.trim(),
          planValue: planValue.trim(),
          actualValue: actualValue.trim(),
          planNumeric: Math.max(0, Number(planNumeric.replace(',', '.')) || 0),
          actualNumeric: Math.max(0, Number(actualNumeric.replace(',', '.')) || 0),
          unitId: unitId.trim(),
          leadUnit: leadUnit.trim(),
          note: note.trim(),
        },
        target?.id
      );
      onClose();
    } catch (err) {
      setSubmitError(
        formatUserFacingError(err, 'Không thể lưu chỉ tiêu. Vui lòng thử lại.')
      );
    } finally {
      setSaving(false);
    }
  };

  const fieldClass =
    'w-full px-3 py-2 text-sm input-modern placeholder:text-[#64748B]';

  const selectedUnitValue = useMemo(() => {
    const byId = unitOptions.find((u) => u.id === unitId);
    if (byId) return byId.id;
    const byName = unitOptions.find((u) => u.name === leadUnit);
    return byName?.id ?? leadUnit;
  }, [unitOptions, unitId, leadUnit]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-[#09090B]/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="target-modal-title"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-lg max-h-[92dvh] flex flex-col modal-panel rounded-t-3xl sm:rounded-[1.125rem] mobile-sheet-enter sm:animate-none overflow-hidden">
        <div className="h-1.5 bg-gradient-to-r from-[#991B1B] via-[#B91C1C] to-[#D97706] shrink-0" />
        <div className="sm:hidden flex justify-center pt-2 pb-0.5 shrink-0" aria-hidden="true">
          <span className="w-10 h-1 rounded-full bg-[#CBD5E1]" />
        </div>
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-[#D8E0EA] bg-white/75 flex items-center justify-between gap-3 shrink-0">
          <h2 id="target-modal-title" className="text-base font-bold tracking-tight text-[#09090B] truncate">
            {target ? 'Cập nhật kết quả chỉ tiêu' : `Thêm ${TARGET_CATEGORY_META[category].label}`}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ chỉ tiêu"
            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center text-[#1E293B] hover:text-[#09090B] hover:bg-[#E2E8F0] rounded-xl cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="flex flex-col flex-1 min-h-0">
          <div className="p-4 sm:p-6 space-y-4 text-sm overflow-y-auto modern-scroll flex-1">
          {submitError && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[13px] font-semibold text-[#991B1B] flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{submitError}</span>
            </div>
          )}

          {isDefinitionLocked && (
            <p className="text-[13px] font-medium text-[#334155] bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg px-3 py-2">
              Lãnh đạo đơn vị chuyên môn chỉ cập nhật <strong className="text-[#09090B]">kết quả thực hiện</strong> và <strong className="text-[#09090B]">ghi chú tiến độ</strong> cho chỉ tiêu của đơn vị mình.
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="target-period-type" className="block text-[13px] font-bold text-[#09090B] mb-1">
                Kỳ chỉ tiêu *
              </label>
              <select
                id="target-period-type"
                disabled={isDefinitionLocked}
                value={periodType}
                onChange={(e) => {
                  const nextType = e.target.value as TargetPeriodType;
                  setPeriodType(nextType);
                  setPeriodLabel(normalizeTargetPeriodLabel(nextType, ''));
                }}
                className={fieldClass}
              >
                {(Object.keys(TARGET_PERIOD_META) as TargetPeriodType[]).map((pt) => (
                  <option key={pt} value={pt}>
                    {TARGET_PERIOD_META[pt].label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="target-period-label" className="block text-[13px] font-bold text-[#09090B] mb-1">
                Mốc nhiệm kỳ / Năm / Đợt *
              </label>
              <input
                id="target-period-label"
                type="text"
                disabled={isDefinitionLocked}
                list="edit-target-milestone-list"
                value={periodLabel}
                onChange={(e) => setPeriodLabel(e.target.value)}
                placeholder="VD: Nhiệm kỳ 2025-2030, Năm 2026"
                className={fieldClass}
              />
              <datalist id="edit-target-milestone-list">
                {modalMilestoneOptions.map((lbl) => (
                  <option key={lbl} value={lbl} />
                ))}
              </datalist>
            </div>
          </div>

          <div>
            <label htmlFor="target-name" className="block text-[13px] font-bold text-[#09090B] mb-1">
              Tên chỉ tiêu / Dự án *
            </label>
            <input
              id="target-name"
              type="text"
              disabled={isDefinitionLocked}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={fieldClass}
            />
            {error && <p className="mt-1 text-xs font-semibold text-[#991B1B]">{error}</p>}
          </div>

          <div>
            <label htmlFor="target-source-doc" className="block text-[13px] font-bold text-[#09090B] mb-1">
              Căn cứ văn bản / Nghị quyết giao
            </label>
            <input
              id="target-source-doc"
              type="text"
              disabled={isDefinitionLocked}
              value={sourceDocument}
              onChange={(e) => setSourceDocument(e.target.value)}
              placeholder="VD: NQ Đại hội Đảng bộ xã 2025-2030, NQ 08-NQ/ĐU..."
              className={fieldClass}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
            <div>
              <label htmlFor="target-unit" className="block text-[13px] font-bold text-[#09090B] mb-1">
                Đơn vị tính
              </label>
              <input
                id="target-unit"
                type="text"
                disabled={isDefinitionLocked}
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                placeholder="VD: Tỷ đồng, Ha, %, Đảng viên"
                className={fieldClass}
              />
            </div>
            <div>
              <label htmlFor="target-leadunit" className="block text-[13px] font-bold text-[#09090B] mb-1">
                Đơn vị / Chi bộ phụ trách
              </label>
              <select
                id="target-leadunit"
                disabled={isDefinitionLocked}
                value={selectedUnitValue}
                onChange={(e) => handleSelectUnit(e.target.value)}
                className={fieldClass}
              >
                {!unitOptions.some((u) => u.name === leadUnit) && leadUnit && (
                  <option value={leadUnit}>{leadUnit}</option>
                )}
                {unitOptions.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
            <div>
              <label htmlFor="target-plan-text" className="block text-[13px] font-bold text-[#09090B] mb-1">
                Chỉ tiêu kế hoạch (hiển thị)
              </label>
              <input
                id="target-plan-text"
                type="text"
                disabled={isDefinitionLocked}
                value={planValue}
                onChange={(e) => setPlanValue(e.target.value)}
                placeholder="VD: 240,887"
                className={`${fieldClass} font-mono`}
              />
            </div>
            <div>
              <label htmlFor="target-actual-text" className="block text-[13px] font-bold text-[#09090B] mb-1">
                Kết quả thực hiện (hiển thị)
              </label>
              <input
                id="target-actual-text"
                type="text"
                value={actualValue}
                onChange={(e) => setActualValue(e.target.value)}
                placeholder="VD: 215,500"
                className={`${fieldClass} font-mono`}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
            <div>
              <label htmlFor="target-plan-num" className="block text-[13px] font-bold text-[#09090B] mb-1">
                Giá trị số kế hoạch (tính %)
              </label>
              <input
                id="target-plan-num"
                type="number"
                step="any"
                min={0}
                disabled={isDefinitionLocked}
                value={planNumeric}
                onChange={(e) => setPlanNumeric(e.target.value)}
                className={`${fieldClass} font-mono`}
              />
            </div>
            <div>
              <label htmlFor="target-actual-num" className="block text-[13px] font-bold text-[#09090B] mb-1">
                Giá trị số đạt được (tính %)
              </label>
              <input
                id="target-actual-num"
                type="number"
                step="any"
                min={0}
                value={actualNumeric}
                onChange={(e) => setActualNumeric(e.target.value)}
                className={`${fieldClass} font-mono`}
              />
            </div>
          </div>

          {/* Live Attainment Preview */}
          {previewRate !== null && (
            <div className="rounded-xl bg-[#F8FAFC] border border-[#DCE4EE] px-3.5 py-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-bold">
                <span className="text-[#475569]">Tỷ lệ hoàn thành dự kiến</span>
                <span
                  className={`font-mono tabular-nums ${
                    previewRate >= 100
                      ? 'text-[#166534]'
                      : previewRate >= 75
                        ? 'text-[#1E40AF]'
                        : 'text-[#92400E]'
                  }`}
                >
                  {formatRateText(previewRate)}
                </span>
              </div>
              <div className="progress-track-modern">
                <div
                  style={{ width: `${Math.min(100, Math.max(0, previewRate))}%` }}
                  className={`h-full rounded-[4px] transition-all duration-200 ${
                    previewRate >= 100
                      ? 'bg-[#16A34A]'
                      : previewRate >= 75
                        ? 'bg-[#2563EB]'
                        : 'bg-[#D97706]'
                  }`}
                />
              </div>
            </div>
          )}

          <div>
            <label htmlFor="target-note" className="block text-[13px] font-bold text-[#09090B] mb-1">
              Ghi chú / Nhận xét tiến độ
            </label>
            <textarea
              id="target-note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className={fieldClass}
            />
          </div>

          </div>

          <div className="px-4 sm:px-6 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:py-4 border-t border-[#E2E8F0] bg-white/85 backdrop-blur-md grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2.5 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="btn-3d-secondary min-h-[44px] sm:min-h-0 px-4 py-2 text-sm"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={saving}
              className="btn-3d-primary min-h-[44px] sm:min-h-0 gap-2 px-4 py-2 text-sm"
            >
              <Save className="w-4 h-4" aria-hidden="true" />
              {saving ? 'Đang lưu…' : 'Lưu chỉ tiêu'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
