import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { TaskItem } from '../types/domain';
import { AnalyticsChartDatum, buildAnalyticsChartData } from '../utils/taskLogic';
import { SectionCard } from './InteractiveCard';
import { ScrollableSegmentedTrack } from './ScrollableSegmentedTrack';

type ChartMetricMode = 'rate' | 'status';

interface ChartRow extends AnalyticsChartDatum {
  remainingRate: number;
}

interface OverviewAnalyticsChartsProps {
  tasks: TaskItem[];
  referenceDateIso: string;
  selectedLeader: string;
  onSelectUnit: (unit: string) => void;
  onSelectField: (field: string) => void;
}

const STATUS_COLORS = {
  overdue: '#B91C1C',
  dueSoon: '#D97706',
  onTrack: '#2563EB',
  completed: '#15803D',
} as const;

const RATE_COLORS = {
  complete: '#15803D',
  inProgress: '#991B1B',
  track: '#E2E8F0',
} as const;

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: ChartRow }>;
  dimensionLabel: string;
}

function AnalyticsTooltip({ active, payload, dimensionLabel }: CustomTooltipProps) {
  const datum = payload?.[0]?.payload;
  if (!active || !datum) return null;

  return (
    <div className="glass-tooltip rounded-xl px-4 py-3 text-[13px] max-w-[300px]">
      <p className="text-xs font-bold uppercase tracking-wider text-[#334155]">
        {dimensionLabel}
      </p>
      <p className="font-bold text-sm text-[#09090B] mt-0.5 leading-snug">{datum.fullLabel}</p>

      <div className="mt-2.5 pt-2 border-t border-[#CBD5E1] flex items-center justify-between gap-4">
        <span className="text-[#1E293B] font-medium">Tỷ lệ hoàn thành</span>
        <span
          className={`font-mono font-bold tabular-nums ${
            datum.completionRate === 100
              ? 'text-[#166534]'
              : datum.completionRate > 0
                ? 'text-[#991B1B]'
                : 'text-[#334155]'
          }`}
        >
          {datum.completionRate}% ({datum.summaryText})
        </span>
      </div>

      <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[#1E293B] font-medium">
            <span className="w-2.5 h-2.5 rounded-[2px] bg-[#B91C1C]" aria-hidden="true" />
            Quá hạn
          </span>
          <span className="font-mono font-bold tabular-nums text-[#09090B]">
            {datum.overdue}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[#1E293B] font-medium">
            <span className="w-2.5 h-2.5 rounded-[2px] bg-[#D97706]" aria-hidden="true" />
            Đến hạn 7 ngày
          </span>
          <span className="font-mono font-bold tabular-nums text-[#09090B]">
            {datum.dueSoon}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[#1E293B] font-medium">
            <span className="w-2.5 h-2.5 rounded-[2px] bg-[#2563EB]" aria-hidden="true" />
            Trong hạn
          </span>
          <span className="font-mono font-bold tabular-nums text-[#09090B]">
            {datum.onTrack}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[#1E293B] font-medium">
            <span className="w-2.5 h-2.5 rounded-[2px] bg-[#15803D]" aria-hidden="true" />
            Hoàn thành
          </span>
          <span className="font-mono font-bold tabular-nums text-[#09090B]">
            {datum.completed}
          </span>
        </div>
      </div>

      <p className="mt-2.5 pt-2 border-t border-[#CBD5E1] text-xs font-semibold text-[#991B1B]">
        Bấm vào cột để mở danh sách nhiệm vụ
      </p>
    </div>
  );
}

interface HorizontalRateLabelProps {
  x?: number | string;
  y?: number | string;
  width?: number | string;
  height?: number | string;
  index?: number;
  data: ChartRow[];
  mode: 'full' | 'partial';
}

function HorizontalRateEndLabel({
  x = 0,
  y = 0,
  width = 0,
  height = 0,
  index,
  data,
  mode,
}: HorizontalRateLabelProps) {
  if (typeof index !== 'number') return null;
  const item = data[index];
  if (!item) return null;
  if (mode === 'full' && item.completionRate !== 100) return null;
  if (mode === 'partial' && item.completionRate === 100) return null;

  const numX = Number(x);
  const numY = Number(y);
  const numW = Number(width);
  const numH = Number(height);

  return (
    <text
      x={numX + numW + 8}
      y={numY + numH / 2 + 4}
      fill={
        item.completionRate === 100
          ? '#166534'
          : item.completionRate > 0
            ? '#991B1B'
            : '#334155'
      }
      fontSize={12}
      fontWeight={700}
      fontFamily="IBM Plex Mono, ui-monospace, monospace"
      style={{ pointerEvents: 'none' }}
    >
      {item.completionRate}% ({item.summaryText})
    </text>
  );
}

interface VerticalRateTopLabelProps {
  x?: number | string;
  y?: number | string;
  width?: number | string;
  index?: number;
  data: ChartRow[];
  mode: 'full' | 'partial';
}

function VerticalRateTopLabel({
  x = 0,
  y = 0,
  width = 0,
  index,
  data,
  mode,
}: VerticalRateTopLabelProps) {
  if (typeof index !== 'number') return null;
  const item = data[index];
  if (!item) return null;
  if (mode === 'full' && item.completionRate !== 100) return null;
  if (mode === 'partial' && item.completionRate === 100) return null;

  const numX = Number(x);
  const numY = Number(y);
  const numW = Number(width);

  return (
    <text
      x={numX + numW / 2}
      y={numY - 8}
      textAnchor="middle"
      fill={
        item.completionRate === 100
          ? '#166534'
          : item.completionRate > 0
            ? '#991B1B'
            : '#334155'
      }
      fontSize={12}
      fontWeight={700}
      fontFamily="IBM Plex Mono, ui-monospace, monospace"
      style={{ pointerEvents: 'none' }}
    >
      {item.completionRate}%
    </text>
  );
}

interface SingleLineYAxisTickProps {
  x?: number;
  y?: number;
  payload?: { value?: string };
}

function SingleLineYAxisTick({ x = 0, y = 0, payload }: SingleLineYAxisTickProps) {
  const label = String(payload?.value ?? '');
  if (!label) return null;

  return (
    <text
      x={x - 6}
      y={y}
      dy={4}
      textAnchor="end"
      fill="#09090B"
      fontSize={12}
      fontWeight={600}
      fontFamily="Plus Jakarta Sans, ui-sans-serif, system-ui, sans-serif"
    >
      {label}
    </text>
  );
}

interface WrappedXAxisTickProps {
  x?: number;
  y?: number;
  payload?: { value?: string };
  angled?: boolean;
}

function WrappedXAxisTick({ x = 0, y = 0, payload, angled = false }: WrappedXAxisTickProps) {
  const raw = String(payload?.value ?? '');
  if (!raw) return null;

  if (angled) {
    return (
      <g transform={`translate(${x},${y})`}>
        <text
          x={0}
          y={0}
          dy={10}
          textAnchor="end"
          fill="#09090B"
          fontSize={12}
          fontWeight={600}
          fontFamily="Plus Jakarta Sans, ui-sans-serif, system-ui, sans-serif"
          transform="rotate(-28)"
        >
          {raw}
        </text>
      </g>
    );
  }

  const words = raw.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= 14 || !current) {
      current = candidate;
    } else if (lines.length === 0) {
      lines.push(current);
      current = word;
    } else {
      current = `${current} ${word}`;
    }
  }
  if (current) lines.push(current);

  return (
    <g transform={`translate(${x},${y})`}>
      {lines.slice(0, 2).map((line, idx) => (
        <text
          key={idx}
          x={0}
          y={idx * 15 + 14}
          textAnchor="middle"
          fill="#09090B"
          fontSize={12}
          fontWeight={600}
          fontFamily="Plus Jakarta Sans, ui-sans-serif, system-ui, sans-serif"
        >
          {line}
        </text>
      ))}
    </g>
  );
}

export function OverviewAnalyticsCharts({
  tasks,
  referenceDateIso,
  selectedLeader,
  onSelectUnit,
  onSelectField,
}: OverviewAnalyticsChartsProps) {
  const [metricMode, setMetricMode] = useState<ChartMetricMode>('rate');

  const sortBy = metricMode === 'rate' ? 'rate_desc' : 'total_desc';
  const isAllLeaders = !selectedLeader || selectedLeader === 'ALL';

  const unitData = useMemo<ChartRow[]>(
    () =>
      buildAnalyticsChartData(tasks, 'leadUnit', referenceDateIso, 25, sortBy).map((d) => ({
        ...d,
        remainingRate: Math.max(0, 100 - d.completionRate),
      })),
    [tasks, referenceDateIso, sortBy]
  );

  const fieldData = useMemo<ChartRow[]>(
    () =>
      buildAnalyticsChartData(tasks, 'field', referenceDateIso, 18, sortBy).map((d) => ({
        ...d,
        remainingRate: Math.max(0, 100 - d.completionRate),
      })),
    [tasks, referenceDateIso, sortBy]
  );

  const chartHeight = useMemo(() => {
    const unitNeed = Math.max(296, unitData.length * 40 + 32);
    return Math.min(460, unitNeed);
  }, [unitData.length]);

  const useAngledFieldTicks = fieldData.length > 6;

  const extractFullLabel = (arg: unknown): string | null => {
    if (!arg || typeof arg !== 'object') return null;
    const obj = arg as {
      fullLabel?: unknown;
      payload?: { fullLabel?: unknown };
      activePayload?: Array<{ payload?: { fullLabel?: unknown } }>;
    };
    if (typeof obj.fullLabel === 'string') return obj.fullLabel;
    if (typeof obj.payload?.fullLabel === 'string') return obj.payload.fullLabel;
    const activeLabel = obj.activePayload?.[0]?.payload?.fullLabel;
    if (typeof activeLabel === 'string') return activeLabel;
    return null;
  };

  const handleUnitClick = (arg: unknown) => {
    const label = extractFullLabel(arg);
    if (label) onSelectUnit(label);
  };

  const handleFieldClick = (arg: unknown) => {
    const label = extractFullLabel(arg);
    if (label) onSelectField(label);
  };

  return (
    <SectionCard
      ariaLabel="Biểu đồ phân tích tỷ lệ hoàn thành theo ban ngành và lĩnh vực"
      accent="crimson"
    >
      {/* Unified Header & Metric Mode Switcher */}
      <div className="px-6 py-5 glass-section-header flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className="w-9 h-9 rounded-xl bg-[#FFF5F5] border border-[#F3C1C1] shadow-[0_1px_2px_rgba(153,27,27,0.06)] text-[#991B1B] flex items-center justify-center shrink-0 mt-0.5"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="w-4 h-4">
              <path d="M3 3v18h18" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M7 16v-5M12 16V7M17 16v-3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          <div>
            <h2 className="text-lg font-extrabold tracking-tight text-[#09090B]">
              Phân tích hoàn thành theo ban ngành &amp; lĩnh vực
            </h2>
            <p className="text-[13px] font-medium text-[#334155] mt-0.5">
              {isAllLeaders
                ? 'Toàn Đảng bộ xã — bấm trực tiếp vào cột biểu đồ để lọc danh sách nhiệm vụ tương ứng'
                : `Phạm vi phụ trách: ${selectedLeader} — bấm trực tiếp vào cột để mở danh sách nhiệm vụ`}
            </p>
          </div>
        </div>

        <ScrollableSegmentedTrack
          activeKey={metricMode}
          className="segmented-3d self-start lg:self-auto w-fit"
          role="group"
          aria-label="Chế độ hiển thị biểu đồ"
        >
          <button
            type="button"
            onClick={() => setMetricMode('rate')}
            aria-pressed={metricMode === 'rate'}
            className={`segmented-3d-btn px-3.5 py-1.5 text-sm whitespace-nowrap ${
              metricMode === 'rate'
                ? 'segmented-3d-btn-active'
                : 'segmented-3d-btn-idle'
            }`}
          >
            Tỷ lệ hoàn thành (%)
          </button>
          <button
            type="button"
            onClick={() => setMetricMode('status')}
            aria-pressed={metricMode === 'status'}
            className={`segmented-3d-btn px-3.5 py-1.5 text-sm whitespace-nowrap ${
              metricMode === 'status'
                ? 'segmented-3d-btn-active'
                : 'segmented-3d-btn-idle'
            }`}
          >
            Cơ cấu trạng thái
          </button>
        </ScrollableSegmentedTrack>
      </div>

      {/* Shared Legend Strip */}
      <div className="px-6 py-3 bg-white/35 border-b border-[#CBD5E1]/65 flex flex-wrap items-center justify-between gap-3 text-[13px] font-bold text-[#1E293B]">
        {metricMode === 'rate' ? (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <span className="inline-flex items-center gap-2">
              <span className="w-3 h-3 rounded-[2px] bg-[#15803D]" aria-hidden="true" />
              Hoàn thành 100%
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="w-3 h-3 rounded-[2px] bg-[#991B1B]" aria-hidden="true" />
              Đang triển khai (&lt;100%)
            </span>
            <span className="inline-flex items-center gap-2">
              <span
                className="w-3 h-3 rounded-[2px] bg-[#E2E8F0] border border-[#94A3B8]"
                aria-hidden="true"
              />
              Phần chưa hoàn thành
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <span className="inline-flex items-center gap-2">
              <span className="w-3 h-3 rounded-[2px] bg-[#B91C1C]" aria-hidden="true" />
              Quá hạn
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="w-3 h-3 rounded-[2px] bg-[#D97706]" aria-hidden="true" />
              Đến hạn 7 ngày
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="w-3 h-3 rounded-[2px] bg-[#2563EB]" aria-hidden="true" />
              Trong hạn
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="w-3 h-3 rounded-[2px] bg-[#15803D]" aria-hidden="true" />
              Đã hoàn thành
            </span>
          </div>
        )}
        <span className="px-2.5 py-0.5 rounded-md bg-white border border-[#CBD5E1] text-xs font-bold text-[#334155] font-mono tabular-nums">
          {tasks.length} nhiệm vụ · {unitData.length} đơn vị · {fieldData.length} lĩnh vực
        </span>
      </div>

      {tasks.length === 0 ? (
        <div className="px-6 py-14 text-center text-sm font-medium text-[#334155]">
          Chưa có nhiệm vụ nào thuộc phạm vi lọc hiện tại để hiển thị biểu đồ phân tích.
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x divide-[#CBD5E1]">
          {/* Left Chart: Horizontal Bar Chart by Department / Lead Unit */}
          <div className="p-6" data-testid="chart-by-unit">
            <div className="flex items-baseline justify-between gap-2 mb-4">
              <div>
                <h3 className="text-[15px] font-bold text-[#09090B]">
                  Theo ban ngành / đơn vị chủ trì
                </h3>
                <p className="text-[13px] font-medium text-[#334155] mt-0.5">
                  {metricMode === 'rate'
                    ? 'Sắp xếp theo tỷ lệ hoàn thành giảm dần'
                    : 'Sắp xếp theo tổng số nhiệm vụ được giao'}
                </p>
              </div>
              <span className="text-xs font-mono font-semibold tabular-nums text-[#334155]">
                {unitData.length} đơn vị
              </span>
            </div>

            <div style={{ width: '100%', height: chartHeight }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={unitData}
                  layout="vertical"
                  margin={{
                    top: 6,
                    right: metricMode === 'rate' ? 92 : 18,
                    left: 4,
                    bottom: 8,
                  }}
                  onClick={handleUnitClick}
                >
                  <CartesianGrid stroke="#CBD5E1" strokeDasharray="3 3" horizontal={false} />
                  {metricMode === 'rate' ? (
                    <XAxis
                      type="number"
                      domain={[0, 100]}
                      ticks={[0, 25, 50, 75, 100]}
                      tickFormatter={(v) => `${v}%`}
                      tick={{ fill: '#1E293B', fontSize: 12, fontWeight: 600 }}
                      axisLine={{ stroke: '#94A3B8' }}
                      tickLine={false}
                    />
                  ) : (
                    <XAxis
                      type="number"
                      allowDecimals={false}
                      tick={{ fill: '#1E293B', fontSize: 12, fontWeight: 600 }}
                      axisLine={{ stroke: '#94A3B8' }}
                      tickLine={false}
                    />
                  )}
                  <YAxis
                    type="category"
                    dataKey="shortLabel"
                    width={184}
                    tick={<SingleLineYAxisTick />}
                    axisLine={{ stroke: '#94A3B8' }}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: '#F1F5F9' }}
                    content={<AnalyticsTooltip dimensionLabel="Đơn vị chủ trì" />}
                  />
                  {metricMode === 'rate' ? (
                    <>
                      <Bar
                        dataKey="completionRate"
                        stackId="rate"
                        barSize={20}
                        radius={[0, 0, 0, 0]}
                        isAnimationActive={false}
                        cursor="pointer"
                        onClick={handleUnitClick}
                      >
                        {unitData.map((entry) => (
                          <Cell
                            key={entry.fullLabel}
                            fill={
                              entry.completionRate === 100
                                ? RATE_COLORS.complete
                                : RATE_COLORS.inProgress
                            }
                          />
                        ))}
                        <LabelList
                          dataKey="completionRate"
                          content={(props) => (
                            <HorizontalRateEndLabel {...props} data={unitData} mode="full" />
                          )}
                        />
                      </Bar>
                      <Bar
                        dataKey="remainingRate"
                        stackId="rate"
                        fill={RATE_COLORS.track}
                        barSize={20}
                        radius={[0, 4, 4, 0]}
                        isAnimationActive={false}
                        cursor="pointer"
                        onClick={handleUnitClick}
                      >
                        <LabelList
                          dataKey="remainingRate"
                          content={(props) => (
                            <HorizontalRateEndLabel {...props} data={unitData} mode="partial" />
                          )}
                        />
                      </Bar>
                    </>
                  ) : (
                    <>
                      <Bar
                        dataKey="overdue"
                        stackId="status"
                        fill={STATUS_COLORS.overdue}
                        barSize={20}
                        isAnimationActive={false}
                        cursor="pointer"
                        onClick={handleUnitClick}
                      />
                      <Bar
                        dataKey="dueSoon"
                        stackId="status"
                        fill={STATUS_COLORS.dueSoon}
                        barSize={20}
                        isAnimationActive={false}
                        cursor="pointer"
                        onClick={handleUnitClick}
                      />
                      <Bar
                        dataKey="onTrack"
                        stackId="status"
                        fill={STATUS_COLORS.onTrack}
                        barSize={20}
                        isAnimationActive={false}
                        cursor="pointer"
                        onClick={handleUnitClick}
                      />
                      <Bar
                        dataKey="completed"
                        stackId="status"
                        fill={STATUS_COLORS.completed}
                        barSize={20}
                        radius={[0, 3, 3, 0]}
                        isAnimationActive={false}
                        cursor="pointer"
                        onClick={handleUnitClick}
                      />
                    </>
                  )}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Right Chart: Vertical Column Chart by Field */}
          <div className="p-6" data-testid="chart-by-field">
            <div className="flex items-baseline justify-between gap-2 mb-4">
              <div>
                <h3 className="text-[15px] font-bold text-[#09090B]">Theo lĩnh vực công tác</h3>
                <p className="text-[13px] font-medium text-[#334155] mt-0.5">
                  {metricMode === 'rate'
                    ? 'Tỷ lệ hoàn thành (%) trên từng lĩnh vực'
                    : 'Phân bố số lượng nhiệm vụ theo 4 trạng thái'}
                </p>
              </div>
              <span className="text-xs font-mono font-semibold tabular-nums text-[#334155]">
                {fieldData.length} lĩnh vực
              </span>
            </div>

            <div style={{ width: '100%', height: chartHeight }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={fieldData}
                  margin={{
                    top: 26,
                    right: 16,
                    left: useAngledFieldTicks ? 24 : 2,
                    bottom: useAngledFieldTicks ? 48 : 20,
                  }}
                  onClick={handleFieldClick}
                >
                  <CartesianGrid stroke="#CBD5E1" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    type="category"
                    dataKey="shortLabel"
                    interval={0}
                    height={useAngledFieldTicks ? 74 : 50}
                    axisLine={{ stroke: '#94A3B8' }}
                    tickLine={false}
                    tick={<WrappedXAxisTick angled={useAngledFieldTicks} />}
                  />
                  {metricMode === 'rate' ? (
                    <YAxis
                      type="number"
                      domain={[0, 100]}
                      ticks={[0, 25, 50, 75, 100]}
                      tickFormatter={(v) => `${v}%`}
                      tick={{ fill: '#1E293B', fontSize: 12, fontWeight: 600 }}
                      axisLine={{ stroke: '#94A3B8' }}
                      tickLine={false}
                    />
                  ) : (
                    <YAxis
                      type="number"
                      allowDecimals={false}
                      tick={{ fill: '#1E293B', fontSize: 12, fontWeight: 600 }}
                      axisLine={{ stroke: '#94A3B8' }}
                      tickLine={false}
                    />
                  )}
                  <Tooltip
                    cursor={{ fill: '#F1F5F9' }}
                    content={<AnalyticsTooltip dimensionLabel="Lĩnh vực công tác" />}
                  />
                  {metricMode === 'rate' ? (
                    <>
                      <Bar
                        dataKey="completionRate"
                        stackId="rate"
                        maxBarSize={38}
                        isAnimationActive={false}
                        cursor="pointer"
                        onClick={handleFieldClick}
                      >
                        {fieldData.map((entry) => (
                          <Cell
                            key={entry.fullLabel}
                            fill={
                              entry.completionRate === 100
                                ? RATE_COLORS.complete
                                : RATE_COLORS.inProgress
                            }
                          />
                        ))}
                        <LabelList
                          dataKey="completionRate"
                          content={(props) => (
                            <VerticalRateTopLabel {...props} data={fieldData} mode="full" />
                          )}
                        />
                      </Bar>
                      <Bar
                        dataKey="remainingRate"
                        stackId="rate"
                        fill={RATE_COLORS.track}
                        maxBarSize={38}
                        radius={[4, 4, 0, 0]}
                        isAnimationActive={false}
                        cursor="pointer"
                        onClick={handleFieldClick}
                      >
                        <LabelList
                          dataKey="remainingRate"
                          content={(props) => (
                            <VerticalRateTopLabel {...props} data={fieldData} mode="partial" />
                          )}
                        />
                      </Bar>
                    </>
                  ) : (
                    <>
                      <Bar
                        dataKey="overdue"
                        stackId="status"
                        fill={STATUS_COLORS.overdue}
                        maxBarSize={38}
                        isAnimationActive={false}
                        cursor="pointer"
                        onClick={handleFieldClick}
                      />
                      <Bar
                        dataKey="dueSoon"
                        stackId="status"
                        fill={STATUS_COLORS.dueSoon}
                        maxBarSize={38}
                        isAnimationActive={false}
                        cursor="pointer"
                        onClick={handleFieldClick}
                      />
                      <Bar
                        dataKey="onTrack"
                        stackId="status"
                        fill={STATUS_COLORS.onTrack}
                        maxBarSize={38}
                        isAnimationActive={false}
                        cursor="pointer"
                        onClick={handleFieldClick}
                      />
                      <Bar
                        dataKey="completed"
                        stackId="status"
                        fill={STATUS_COLORS.completed}
                        maxBarSize={38}
                        radius={[3, 3, 0, 0]}
                        isAnimationActive={false}
                        cursor="pointer"
                        onClick={handleFieldClick}
                      />
                    </>
                  )}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}
    </SectionCard>
  );
}
