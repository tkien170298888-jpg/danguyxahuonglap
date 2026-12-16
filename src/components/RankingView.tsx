import { useMemo, useState } from 'react';
import { Award, ChevronRight, Flag, Search } from 'lucide-react';
import { TaskItem, UnitCategory, UnitConfig } from '../types/domain';
import { computeUnitRankings, formatVnDate } from '../utils/taskLogic';
import { MetricCard, SectionCard } from './InteractiveCard';
import { ScrollableSegmentedTrack } from './ScrollableSegmentedTrack';

interface RankingViewProps {
  category: UnitCategory;
  tasks: TaskItem[];
  units: UnitConfig[];
  referenceDateIso: string;
  onInspectUnitTasks: (unitName: string) => void;
  onSwitchCategory?: (nextCategory: UnitCategory) => void;
}

export function RankingView({
  category,
  tasks,
  units,
  referenceDateIso,
  onInspectUnitTasks,
  onSwitchCategory,
}: RankingViewProps) {
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'active' | 'completed' | 'overdue'>('all');

  const rankings = useMemo(
    () => computeUnitRankings(tasks, category, referenceDateIso, units),
    [tasks, category, referenceDateIso, units]
  );

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rankings.filter((r) => {
      if (filterMode === 'active' && r.assigned === 0) return false;
      if (filterMode === 'completed' && r.completed === 0) return false;
      if (filterMode === 'overdue' && r.overdue === 0) return false;
      if (q && !r.unitName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rankings, search, filterMode]);

  const activeUnitsCount = rankings.filter((r) => r.assigned > 0).length;
  const completedUnitsCount = rankings.filter((r) => r.completed > 0).length;
  const totalAssigned = rankings.reduce((acc, r) => acc + r.assigned, 0);
  const totalCompleted = rankings.reduce((acc, r) => acc + r.completed, 0);
  const totalOverdue = rankings.reduce((acc, r) => acc + r.overdue, 0);

  const isCommune = category === 'commune';
  const heading = isCommune
    ? 'Chỉ số hoàn thành nhiệm vụ của các đơn vị cấp xã'
    : 'Chỉ số hoàn thành nhiệm vụ của các tổ chức cơ sở Đảng';
  const placeholder = isCommune ? 'Tìm tên đơn vị cấp xã…' : 'Tìm tên chi bộ trực thuộc…';
  const colLabel = isCommune ? 'Đơn vị cấp xã' : 'Tổ chức cơ sở Đảng';

  const pctUnits = rankings.length > 0 ? Math.round((activeUnitsCount / rankings.length) * 100) : 0;
  const pctCompleted = totalAssigned > 0 ? Math.round((totalCompleted / totalAssigned) * 100) : 0;
  const pctOverdue = totalAssigned > 0 ? Math.round((totalOverdue / totalAssigned) * 100) : 0;

  const HeaderIcon = isCommune ? Award : Flag;

  const getRankBadgeClass = (rank: number) => {
    if (rank === 1) {
      return 'bg-[#FEF3C7] border-[#D97706] text-[#92400E]';
    }
    if (rank === 2) {
      return 'bg-[#FEE2E2] border-[#DC2626] text-[#991B1B]';
    }
    if (rank === 3) {
      return 'bg-[#DBEAFE] border-[#3B82F6] text-[#1E40AF]';
    }
    return 'bg-[#F8FAFC] border-[#CBD5E1] text-[#334155]';
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Executive Header Panel */}
      <header className="relative overflow-hidden executive-hero-panel px-4 py-4 sm:px-6 sm:py-5 space-y-3.5">
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-[3.5px] bg-gradient-to-r from-[#991B1B] via-[#DC2626] to-[#F59E0B]"
        />

        {/* Quick Category Switcher on Mobile/Tablet (<1024px) */}
        {onSwitchCategory && (
          <div
            role="tablist"
            aria-label="Chuyển bảng xếp hạng"
            className="lg:hidden segmented-3d grid grid-cols-2 gap-1 w-full"
          >
            <button
              type="button"
              role="tab"
              aria-selected={isCommune}
              onClick={() => onSwitchCategory('commune')}
              className={`segmented-3d-btn py-2 px-3 text-[13px] whitespace-nowrap ${
                isCommune ? 'segmented-3d-btn-active' : 'segmented-3d-btn-idle'
              }`}
            >
              Đơn vị cấp xã
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={!isCommune}
              onClick={() => onSwitchCategory('party_cell')}
              className={`segmented-3d-btn py-2 px-3 text-[13px] whitespace-nowrap ${
                !isCommune ? 'segmented-3d-btn-active' : 'segmented-3d-btn-idle'
              }`}
            >
              Tổ chức Đảng
            </button>
          </div>
        )}

        <div className="flex items-start gap-3 sm:gap-3.5">
          <span
            aria-hidden="true"
            className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#FFF5F5] border border-[#F3C1C1] shadow-[0_1px_2px_rgba(153,27,27,0.06)] text-[#991B1B] flex items-center justify-center shrink-0 mt-0.5"
          >
            <HeaderIcon className="w-4 h-4 sm:w-5 sm:h-5" />
          </span>
          <div>
            <h1 className="text-lg sm:text-2xl font-extrabold tracking-tight text-[#09090B]">
              {heading}
            </h1>
            <p className="text-[12.5px] sm:text-[13.5px] font-medium text-[#334155] mt-1">
              Số liệu tính đến ngày{' '}
              <span className="font-mono font-bold text-[#09090B]">
                {formatVnDate(referenceDateIso)}
              </span>{' '}
              · Điểm đánh giá tính theo tỷ lệ hoàn thành đúng hạn (100%), hoàn thành trễ hạn (75%), tiến độ đang thực hiện và trọng số nhiệm vụ.
            </p>
          </div>
        </div>
      </header>

      {/* 4 Interactive Elevated Summary Metric Cards */}
      <section
        aria-label="Tóm tắt chỉ số hoàn thành"
        className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4"
      >
        <MetricCard
          label="Đơn vị được giao nhiệm vụ"
          value={`${activeUnitsCount}/${rankings.length}`}
          accent="blue"
          shareText={`${pctUnits}% tổng đơn vị`}
          sharePercent={pctUnits}
          sublabel="Bấm để lọc đơn vị có nhiệm vụ"
          active={filterMode === 'active'}
          onClick={() => setFilterMode((prev) => (prev === 'active' ? 'all' : 'active'))}
        />

        <MetricCard
          label="Tổng nhiệm vụ giao"
          value={totalAssigned}
          accent="slate"
          sublabel="Toàn bộ bảng xếp hạng"
          active={filterMode === 'all'}
          onClick={() => setFilterMode('all')}
        />

        <MetricCard
          label="Đã hoàn thành"
          value={totalCompleted}
          accent="green"
          valueTone="accent"
          shareText={`${pctCompleted}% nhiệm vụ`}
          sharePercent={pctCompleted}
          sublabel={`${completedUnitsCount} đơn vị có NV hoàn thành`}
          active={filterMode === 'completed'}
          onClick={() => setFilterMode((prev) => (prev === 'completed' ? 'all' : 'completed'))}
        />

        <MetricCard
          label="Đang quá hạn"
          value={totalOverdue}
          accent="crimson"
          valueTone="accent"
          shareText={`${pctOverdue}% nhiệm vụ`}
          sharePercent={pctOverdue}
          sublabel={totalOverdue > 0 ? 'Bấm để lọc đơn vị quá hạn' : 'Không có đơn vị quá hạn'}
          active={filterMode === 'overdue'}
          onClick={() => setFilterMode((prev) => (prev === 'overdue' ? 'all' : 'overdue'))}
        />
      </section>

      {/* Search & Filter Toolbar + Ranking Cards (Mobile) / Table (Desktop) */}
      <SectionCard accent="slate">
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 glass-section-header flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search
              className="w-4 h-4 text-[#334155] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={placeholder}
              aria-label={placeholder}
              className="w-full pl-10 pr-4 py-2 text-sm input-modern placeholder:text-[#64748B]"
            />
          </div>

          <ScrollableSegmentedTrack
            activeKey={filterMode}
            role="group"
            aria-label="Lọc danh sách đơn vị"
            className="segmented-3d w-full sm:w-fit"
          >
            <button
              type="button"
              aria-pressed={filterMode === 'all'}
              onClick={() => setFilterMode('all')}
              className={`segmented-3d-btn px-3 py-1.5 text-[13px] sm:text-sm whitespace-nowrap shrink-0 ${
                filterMode === 'all'
                  ? 'segmented-3d-btn-active'
                  : 'segmented-3d-btn-idle'
              }`}
            >
              Tất cả ({rankings.length})
            </button>
            <button
              type="button"
              aria-pressed={filterMode === 'active'}
              onClick={() => setFilterMode('active')}
              className={`segmented-3d-btn px-3 py-1.5 text-[13px] sm:text-sm whitespace-nowrap shrink-0 ${
                filterMode === 'active'
                  ? 'segmented-3d-btn-active'
                  : 'segmented-3d-btn-idle'
              }`}
            >
              Có nhiệm vụ ({activeUnitsCount})
            </button>
            <button
              type="button"
              aria-pressed={filterMode === 'completed'}
              onClick={() => setFilterMode('completed')}
              className={`segmented-3d-btn px-3 py-1.5 text-[13px] sm:text-sm whitespace-nowrap shrink-0 ${
                filterMode === 'completed'
                  ? 'segmented-3d-btn-active'
                  : 'segmented-3d-btn-idle'
              }`}
            >
              Có hoàn thành ({completedUnitsCount})
            </button>
            <button
              type="button"
              aria-pressed={filterMode === 'overdue'}
              onClick={() => setFilterMode('overdue')}
              className={`segmented-3d-btn px-3 py-1.5 text-[13px] sm:text-sm whitespace-nowrap shrink-0 ${
                filterMode === 'overdue'
                  ? 'segmented-3d-btn-active'
                  : 'segmented-3d-btn-idle'
              }`}
            >
              Có quá hạn
            </button>
          </ScrollableSegmentedTrack>
        </div>

        {/* Native Mobile Leaderboard Cards (<768px) */}
        <div className="md:hidden divide-y divide-[#CBD5E1]/65">
          {filteredRows.map((row) => (
            <button
              key={row.unitName}
              type="button"
              onClick={() => onInspectUnitTasks(row.unitName)}
              className="w-full text-left px-4 py-3.5 space-y-2.5 hover:bg-white/50 active:bg-white/75 transition-colors cursor-pointer block"
            >
              <div className="flex items-start justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`inline-flex items-center justify-center w-7 h-7 rounded-lg border font-mono text-xs font-extrabold tabular-nums shrink-0 ${getRankBadgeClass(
                      row.rank
                    )}`}
                  >
                    {row.rank}
                  </span>
                  <div className="min-w-0">
                    <div className="text-[14px] font-bold text-[#09090B] leading-snug truncate">
                      {row.unitName}
                    </div>
                    <div className="text-[11.5px] font-medium text-[#475569] mt-0.5 font-mono tabular-nums">
                      Tỷ lệ HT: {row.completionRate.toFixed(1).replace('.', ',')}%
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <div className="text-right">
                    <div className="font-mono text-[15px] font-extrabold tabular-nums text-[#09090B] leading-none">
                      {row.score.toFixed(1).replace('.', ',')}
                    </div>
                    <div className="text-[10.5px] font-semibold text-[#64748B] mt-0.5">điểm</div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[#64748B]" aria-hidden="true" />
                </div>
              </div>

              <div className="w-full h-1.5 rounded-full bg-[#CBD5E1]/70 overflow-hidden">
                <div
                  style={{ width: `${Math.min(100, Math.max(0, row.score))}%` }}
                  className={`h-full ${
                    row.score >= 80
                      ? 'bg-[#15803D]'
                      : row.score >= 50
                        ? 'bg-[#2563EB]'
                        : 'bg-[#D97706]'
                  }`}
                />
              </div>

              <div className="grid grid-cols-4 gap-1.5 text-center pt-0.5">
                <div className="rounded-lg bg-white/60 border border-white/80 py-1 px-1">
                  <div className="text-[10.5px] font-semibold text-[#475569]">Giao</div>
                  <div className="font-mono text-[13px] font-extrabold tabular-nums text-[#09090B]">
                    {row.assigned}
                  </div>
                </div>
                <div className="rounded-lg bg-[#F0FDF4]/85 border border-[#BBF7D0]/80 py-1 px-1">
                  <div className="text-[10.5px] font-semibold text-[#166534]">Xong</div>
                  <div className="font-mono text-[13px] font-extrabold tabular-nums text-[#166534]">
                    {row.completed}
                  </div>
                </div>
                <div className="rounded-lg bg-[#EFF6FF]/85 border border-[#BFDBFE]/80 py-1 px-1">
                  <div className="text-[10.5px] font-semibold text-[#1E40AF]">Đang làm</div>
                  <div className="font-mono text-[13px] font-extrabold tabular-nums text-[#1E40AF]">
                    {row.inProgress}
                  </div>
                </div>
                <div className="rounded-lg bg-[#FEF2F2]/85 border border-[#F5C2C2]/80 py-1 px-1">
                  <div className="text-[10.5px] font-semibold text-[#991B1B]">Quá hạn</div>
                  <div className="font-mono text-[13px] font-extrabold tabular-nums text-[#991B1B]">
                    {row.overdue}
                  </div>
                </div>
              </div>
            </button>
          ))}

          {filteredRows.length === 0 && (
            <div className="py-10 px-4 text-center text-sm font-medium text-[#334155]">
              Không tìm thấy đơn vị phù hợp với từ khóa hoặc bộ lọc đang chọn.
            </div>
          )}
        </div>

        {/* Desktop Executive Ranking Table (md+) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="table-head-modern">
                <th className="py-3.5 px-4 w-16 text-center">Hạng</th>
                <th className="py-3.5 px-4 min-w-[220px]">{colLabel}</th>
                <th className="py-3.5 px-3 text-right w-24">Được giao</th>
                <th className="py-3.5 px-3 text-right w-28">Đã hoàn thành</th>
                <th className="py-3.5 px-3 text-right w-24">Trễ hạn</th>
                <th className="py-3.5 px-3 text-right w-28">Đang thực hiện</th>
                <th className="py-3.5 px-3 text-right w-24">Quá hạn</th>
                <th className="py-3.5 px-3 text-right w-24">Tỷ lệ</th>
                <th className="py-3.5 px-4 text-right w-36">Điểm đánh giá</th>
                <th className="py-3.5 px-4 text-right w-28">Chi tiết</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {filteredRows.map((row) => (
                <tr key={row.unitName} className="table-row-modern group">
                  <td className="py-3.5 px-4 text-center">
                    <span
                      className={`inline-flex items-center justify-center w-7 h-7 rounded-md border font-mono text-xs font-extrabold tabular-nums ${getRankBadgeClass(
                        row.rank
                      )}`}
                    >
                      {row.rank}
                    </span>
                  </td>
                  <td className="py-3.5 px-4">
                    <button
                      type="button"
                      onClick={() => onInspectUnitTasks(row.unitName)}
                      className="font-bold text-[#09090B] group-hover:text-[#991B1B] hover:underline text-left cursor-pointer"
                    >
                      {row.unitName}
                    </button>
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono text-sm tabular-nums font-bold text-[#09090B]">
                    {row.assigned}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono text-sm tabular-nums text-[#166534] font-bold">
                    {row.completed}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono text-sm tabular-nums font-semibold text-[#92400E]">
                    {row.completedLate}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono text-sm tabular-nums font-semibold text-[#1E40AF]">
                    {row.inProgress}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono text-sm tabular-nums text-[#991B1B] font-bold">
                    {row.overdue}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono text-sm tabular-nums font-bold text-[#1E293B]">
                    {row.completionRate.toFixed(1).replace('.', ',')}%
                  </td>
                  <td className="py-3.5 px-4 text-right">
                    <div className="flex flex-col items-end gap-1">
                      <span className="font-mono text-sm font-extrabold tabular-nums text-[#09090B]">
                        {row.score.toFixed(1).replace('.', ',')}
                      </span>
                      <div className="w-20 h-1.5 rounded-sm bg-[#E2E8F0] overflow-hidden">
                        <div
                          style={{ width: `${Math.min(100, Math.max(0, row.score))}%` }}
                          className={`h-full ${
                            row.score >= 80
                              ? 'bg-[#15803D]'
                              : row.score >= 50
                                ? 'bg-[#2563EB]'
                                : 'bg-[#D97706]'
                          }`}
                        />
                      </div>
                    </div>
                  </td>
                  <td className="py-3.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => onInspectUnitTasks(row.unitName)}
                      aria-label={`Xem nhiệm vụ của ${row.unitName}`}
                      className="btn-3d-outline-crimson btn-3d-sm gap-1 px-2.5 py-1 text-xs whitespace-nowrap"
                    >
                      <span>Xem</span>
                      <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </td>
                </tr>
              ))}
              {filteredRows.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-sm font-medium text-[#334155]">
                    Không tìm thấy đơn vị phù hợp với từ khóa hoặc bộ lọc đang chọn.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </SectionCard>
    </div>
  );
}
