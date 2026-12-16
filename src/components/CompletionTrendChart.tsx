import { useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { TaskFilterState, TaskItem } from '../types/domain';
import {
  buildCompletionTrendSeries,
  CompletionTrendPoint,
  TrendGranularity,
} from '../utils/taskLogic';
import { SectionCard } from './InteractiveCard';

interface CompletionTrendChartProps {
  tasks: TaskItem[];
  referenceDateIso: string;
  selectedLeader: string;
  onDrillDownPeriod: (partialFilter: Partial<TaskFilterState>) => void;
}

const TREND_COLORS = {
  completed: '#15803D',
  due: '#2563EB',
  rate: '#991B1B',
  reference: '#64748B',
} as const;

interface TrendTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: CompletionTrendPoint }>;
  granularity: TrendGranularity;
}

function TrendTooltip({ active, payload, granularity }: TrendTooltipProps) {
  const datum = payload?.[0]?.payload;
  if (!active || !datum) return null;

  const canFilter = datum.dueCount > 0 || datum.completedCount > 0;

  return (
    <div className="glass-tooltip rounded-lg px-4 py-3 text-[13px] max-w-[310px]">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-bold uppercase tracking-wider text-[#334155]">
          {granularity === 'week' ? 'Xu hướng theo tuần' : 'Xu hướng theo tháng'}
        </p>
        {datum.isCurrentPeriod && (
          <span className="text-xs font-bold text-[#991B1B]">Kỳ hiện tại</span>
        )}
      </div>
      <p className="font-bold text-sm text-[#09090B] mt-0.5 leading-snug">{datum.fullLabel}</p>

      <div className="mt-2.5 pt-2 border-t border-[#CBD5E1] space-y-1.5 text-xs">
        <div className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-2 text-[#1E293B] font-medium">
            <span className="w-3 h-[3px] rounded-full bg-[#15803D]" aria-hidden="true" />
            Hoàn thành thực tế
          </span>
          <span className="font-mono font-bold tabular-nums text-[#166534]">
            {datum.completedCount} NV
          </span>
        </div>

        {datum.completedCount > 0 && (
          <div className="pl-5 text-[11px] font-medium text-[#334155] font-mono tabular-nums">
            Đúng hạn: {datum.completedOnTimeCount} · Trễ hạn: {datum.completedLateCount}
          </div>
        )}

        <div className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-2 text-[#1E293B] font-medium">
            <span className="w-3 h-[3px] rounded-full bg-[#2563EB]" aria-hidden="true" />
            Nhiệm vụ đến hạn
          </span>
          <span className="font-mono font-bold tabular-nums text-[#1E40AF]">
            {datum.dueCount} NV
          </span>
        </div>

        <div className="flex items-center justify-between gap-4 pt-1 border-t border-[#E2E8F0]">
          <span className="inline-flex items-center gap-2 text-[#1E293B] font-medium">
            <span
              className="w-3 border-t-2 border-dashed border-[#991B1B]"
              aria-hidden="true"
            />
            Tỷ lệ hoàn thành lũy kế
          </span>
          <span className="font-mono font-bold tabular-nums text-[#991B1B]">
            {datum.cumulativeRate}% ({datum.cumulativeCompleted}/{datum.cumulativeDue})
          </span>
        </div>
      </div>

      <p
        className={`mt-2.5 pt-2 border-t border-[#CBD5E1] text-xs font-semibold ${
          canFilter ? 'text-[#991B1B]' : 'text-[#475569]'
        }`}
      >
        {datum.dueCount > 0
          ? granularity === 'month'
            ? 'Bấm vào điểm dữ liệu để lọc nhiệm vụ đến hạn tháng này'
            : 'Bấm vào điểm dữ liệu để lọc nhiệm vụ đến hạn tuần này'
          : datum.completedCount > 0
          ? 'Bấm vào điểm dữ liệu để mở danh sách nhiệm vụ đã hoàn thành'
          : 'Không có nhiệm vụ phát sinh trong kỳ này'}
      </p>
    </div>
  );
}

export function CompletionTrendChart({
  tasks,
  referenceDateIso,
  selectedLeader,
  onDrillDownPeriod,
}: CompletionTrendChartProps) {
  const [granularity, setGranularity] = useState<TrendGranularity>('week');

  const isAllLeaders = !selectedLeader || selectedLeader === 'ALL';

  const trendData = useMemo(
    () => buildCompletionTrendSeries(tasks, granularity, referenceDateIso),
    [tasks, granularity, referenceDateIso]
  );

  const currentPoint = useMemo(
    () => trendData.find((p) => p.isCurrentPeriod) ?? trendData[trendData.length - 1] ?? null,
    [trendData]
  );

  const maxCountAxis = useMemo(() => {
    const maxVal = trendData.reduce(
      (acc, p) => Math.max(acc, p.dueCount, p.completedCount),
      0
    );
    return Math.max(4, maxVal + 1);
  }, [trendData]);

  const triggerDrillDown = (point: CompletionTrendPoint | undefined) => {
    if (!point) return;
    if (point.dueCount > 0) {
      if (granularity === 'month' && point.monthKey) {
        onDrillDownPeriod({ month: point.monthKey, leader: selectedLeader });
      } else {
        onDrillDownPeriod({
          dateFrom: point.startDateIso,
          dateTo: point.endDateIso,
          leader: selectedLeader,
        });
      }
      return;
    }
    if (point.completedCount > 0) {
      onDrillDownPeriod({ status: 'completed', leader: selectedLeader });
    }
  };

  const handleChartClick = (state: unknown) => {
    if (!state || typeof state !== 'object') return;
    const s = state as {
      activeLabel?: string | number;
      activeTooltipIndex?: number | string | null;
      activePayload?: Array<{ payload?: CompletionTrendPoint }>;
    };

    const fromPayload = s.activePayload?.[0]?.payload;
    if (fromPayload) {
      triggerDrillDown(fromPayload);
      return;
    }

    if (typeof s.activeLabel === 'string') {
      const matched = trendData.find((p) => p.shortLabel === s.activeLabel);
      if (matched) {
        triggerDrillDown(matched);
        return;
      }
    }

    const idx =
      typeof s.activeTooltipIndex === 'number'
        ? s.activeTooltipIndex
        : typeof s.activeTooltipIndex === 'string'
        ? Number(s.activeTooltipIndex)
        : Number.NaN;
    if (Number.isInteger(idx) && idx >= 0 && idx < trendData.length) {
      triggerDrillDown(trendData[idx]);
    }
  };

  const handleDotClick = (_event: unknown, dotPayload: unknown) => {
    if (!dotPayload || typeof dotPayload !== 'object') return;
    const obj = dotPayload as { payload?: CompletionTrendPoint };
    if (obj.payload) {
      triggerDrillDown(obj.payload);
    }
  };

  return (
    <SectionCard
      ariaLabel="Biểu đồ đường xu hướng hoàn thành nhiệm vụ theo tuần và theo tháng"
      accent="green"
    >
      {/* Header & Granularity Switcher */}
      <div className="px-6 py-5 border-b border-[#CBD5E1] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-lg font-bold tracking-tight text-[#09090B]">
            Xu hướng hoàn thành nhiệm vụ theo thời gian
          </h2>
          <p className="text-[13px] font-medium text-[#334155] mt-0.5">
            {isAllLeaders
              ? 'Toàn Đảng bộ xã — bấm trực tiếp vào điểm dữ liệu để lọc danh sách nhiệm vụ theo kỳ'
              : `Phạm vi phụ trách: ${selectedLeader} — bấm trực tiếp vào điểm dữ liệu để lọc danh sách nhiệm vụ`}
          </p>
        </div>

        <div
          className="inline-flex items-center bg-[#E2E8F0] border border-[#94A3B8] rounded-lg p-1 self-start lg:self-auto shrink-0"
          role="group"
          aria-label="Chế độ xem xu hướng theo tuần hoặc tháng"
        >
          <button
            type="button"
            id="trend-mode-week"
            onClick={() => setGranularity('week')}
            aria-pressed={granularity === 'week'}
            className={`px-3.5 py-1.5 rounded-md text-sm transition-colors whitespace-nowrap shrink-0 ${
              granularity === 'week'
                ? 'bg-white text-[#991B1B] font-bold shadow-xs border border-[#CBD5E1]'
                : 'text-[#1E293B] hover:text-[#09090B] font-semibold border border-transparent'
            }`}
          >
            Theo tuần
          </button>
          <button
            type="button"
            id="trend-mode-month"
            onClick={() => setGranularity('month')}
            aria-pressed={granularity === 'month'}
            className={`px-3.5 py-1.5 rounded-md text-sm transition-colors whitespace-nowrap shrink-0 ${
              granularity === 'month'
                ? 'bg-white text-[#991B1B] font-bold shadow-xs border border-[#CBD5E1]'
                : 'text-[#1E293B] hover:text-[#09090B] font-semibold border border-transparent'
            }`}
          >
            Theo tháng
          </button>
        </div>
      </div>

      {/* Shared Legend & Live Period Summary Strip */}
      <div className="px-6 py-3 bg-white/35 border-b border-[#CBD5E1]/65 flex flex-wrap items-center justify-between gap-3 text-[13px] font-medium text-[#1E293B]">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
          <span className="inline-flex items-center gap-2">
            <span className="w-4 h-[3px] rounded-full bg-[#15803D]" aria-hidden="true" />
            Hoàn thành thực tế
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="w-4 h-[3px] rounded-full bg-[#2563EB]" aria-hidden="true" />
            Nhiệm vụ đến hạn
          </span>
          <span className="inline-flex items-center gap-2">
            <span
              className="w-4 border-t-2 border-dashed border-[#991B1B]"
              aria-hidden="true"
            />
            Tỷ lệ hoàn thành lũy kế (%)
          </span>
        </div>

        {currentPoint && (
          <span className="text-xs font-semibold text-[#334155] font-mono tabular-nums">
            {currentPoint.isCurrentPeriod ? 'Kỳ hiện tại' : currentPoint.shortLabel} ·{' '}
            {currentPoint.completedCount} hoàn thành / {currentPoint.dueCount} đến hạn · Lũy kế{' '}
            {currentPoint.cumulativeRate}%
          </span>
        )}
      </div>

      {/* Chart Area */}
      {trendData.length === 0 ? (
        <div className="px-6 py-14 text-center text-sm font-medium text-[#334155]">
          Chưa có nhiệm vụ gắn hạn hoàn thành hoặc ngày hoàn thành trong phạm vi lọc hiện tại để hiển thị biểu đồ xu hướng.
        </div>
      ) : (
        <div className="p-6" data-testid="completion-trend-chart">
          <div className="w-full h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={trendData}
                margin={{ top: 18, right: 8, left: -10, bottom: 8 }}
                onClick={handleChartClick}
                style={{ cursor: 'pointer' }}
              >
                <CartesianGrid stroke="#CBD5E1" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="shortLabel"
                  tick={{
                    fill: '#1E293B',
                    fontSize: 12,
                    fontWeight: 600,
                    fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
                  }}
                  axisLine={{ stroke: '#94A3B8' }}
                  tickLine={false}
                  interval="preserveStartEnd"
                  minTickGap={16}
                />
                <YAxis
                  yAxisId="count"
                  allowDecimals={false}
                  domain={[0, maxCountAxis]}
                  tick={{
                    fill: '#1E293B',
                    fontSize: 12,
                    fontWeight: 600,
                    fontFamily: 'IBM Plex Mono, ui-monospace, monospace',
                  }}
                  axisLine={{ stroke: '#94A3B8' }}
                  tickLine={false}
                  width={36}
                />
                <YAxis
                  yAxisId="rate"
                  orientation="right"
                  domain={[0, 100]}
                  ticks={[0, 25, 50, 75, 100]}
                  tickFormatter={(v) => `${v}%`}
                  tick={{
                    fill: '#991B1B',
                    fontSize: 12,
                    fontWeight: 600,
                    fontFamily: 'IBM Plex Mono, ui-monospace, monospace',
                  }}
                  axisLine={{ stroke: '#94A3B8' }}
                  tickLine={false}
                  width={44}
                />
                {currentPoint?.isCurrentPeriod && (
                  <ReferenceLine
                    x={currentPoint.shortLabel}
                    yAxisId="count"
                    stroke={TREND_COLORS.reference}
                    strokeDasharray="4 4"
                    strokeWidth={1.5}
                    label={{
                      value: 'Kỳ hiện tại',
                      position: 'insideTopRight',
                      fill: '#334155',
                      fontSize: 11,
                      fontWeight: 700,
                    }}
                  />
                )}
                <Tooltip
                  cursor={{ stroke: '#94A3B8', strokeWidth: 1.5, strokeDasharray: '3 3' }}
                  content={<TrendTooltip granularity={granularity} />}
                />
                <Line
                  yAxisId="count"
                  type="monotone"
                  dataKey="dueCount"
                  name="Nhiệm vụ đến hạn"
                  stroke={TREND_COLORS.due}
                  strokeWidth={2.25}
                  dot={{ r: 4, fill: '#FFFFFF', stroke: TREND_COLORS.due, strokeWidth: 2 }}
                  activeDot={{
                    r: 6,
                    fill: TREND_COLORS.due,
                    stroke: '#FFFFFF',
                    strokeWidth: 2,
                    cursor: 'pointer',
                    onClick: handleDotClick,
                  }}
                  isAnimationActive={false}
                />
                <Line
                  yAxisId="count"
                  type="monotone"
                  dataKey="completedCount"
                  name="Hoàn thành thực tế"
                  stroke={TREND_COLORS.completed}
                  strokeWidth={2.5}
                  dot={{ r: 4, fill: TREND_COLORS.completed, stroke: '#FFFFFF', strokeWidth: 1.5 }}
                  activeDot={{
                    r: 6,
                    fill: TREND_COLORS.completed,
                    stroke: '#FFFFFF',
                    strokeWidth: 2,
                    cursor: 'pointer',
                    onClick: handleDotClick,
                  }}
                  isAnimationActive={false}
                />
                <Line
                  yAxisId="rate"
                  type="monotone"
                  dataKey="cumulativeRate"
                  name="Tỷ lệ hoàn thành lũy kế (%)"
                  stroke={TREND_COLORS.rate}
                  strokeWidth={2}
                  strokeDasharray="5 4"
                  dot={{ r: 3.5, fill: TREND_COLORS.rate, stroke: '#FFFFFF', strokeWidth: 1.5 }}
                  activeDot={{
                    r: 5.5,
                    fill: TREND_COLORS.rate,
                    stroke: '#FFFFFF',
                    strokeWidth: 2,
                    cursor: 'pointer',
                    onClick: handleDotClick,
                  }}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </SectionCard>
  );
}
