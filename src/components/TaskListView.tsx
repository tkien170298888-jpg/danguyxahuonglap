import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  RotateCcw,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import {
  COMMUNE_UNITS,
  INITIAL_TASK_FILTERS,
  PARTY_CELLS,
  STANDING_LEADERS,
  TASK_FIELDS,
  TASK_SOURCES,
  TaskFilterState,
  TaskItem,
  UnitConfig,
} from '../types/domain';
import {
  computeKpiSummary,
  filterAndSortTasks,
  formatVnDate,
  getDaysRemaining,
  getDerivedTaskStatus,
} from '../utils/taskLogic';
import { exportTasksToCsv, exportTasksToWord } from '../utils/exportReport';
import { StatusText } from './StatusText';
import { MetricCard, SectionCard } from './InteractiveCard';
import { ScrollableSegmentedTrack } from './ScrollableSegmentedTrack';

interface TaskListViewProps {
  tasks: TaskItem[];
  units: UnitConfig[];
  canCreateTask: boolean;
  filters: TaskFilterState;
  referenceDateIso: string;
  onChangeFilters: (next: TaskFilterState) => void;
  onSelectTask: (task: TaskItem) => void;
  onOpenCreateTask: () => void;
}

export function TaskListView({
  tasks,
  units,
  canCreateTask,
  filters,
  referenceDateIso,
  onChangeFilters,
  onSelectTask,
  onOpenCreateTask,
}: TaskListViewProps) {
  const [isFilterPanelOpen, setIsFilterPanelOpen] = useState(false);

  const kpi = useMemo(() => computeKpiSummary(tasks, referenceDateIso), [tasks, referenceDateIso]);

  const filteredTasks = useMemo(
    () => filterAndSortTasks(tasks, filters, referenceDateIso),
    [tasks, filters, referenceDateIso]
  );

  const allUnits = useMemo(() => {
    const base =
      units.length > 0
        ? units.filter((u) => u.active).map((u) => u.name)
        : [...COMMUNE_UNITS, ...PARTY_CELLS];
    const set = new Set<string>(base);
    for (const t of tasks) {
      if (t.leadUnit) set.add(t.leadUnit);
    }
    return Array.from(set);
  }, [tasks, units]);

  const hasActiveFilters =
    filters.search !== '' ||
    filters.status !== 'all' ||
    filters.leader !== '' ||
    filters.source !== '' ||
    filters.leadUnit !== '' ||
    filters.field !== '' ||
    filters.focalAgency !== '' ||
    filters.documentRef !== '' ||
    filters.month !== '' ||
    filters.dateFrom !== '' ||
    filters.dateTo !== '' ||
    filters.onlyNoDeadline ||
    filters.onlyHasResult;

  const activeFilterSummaries = useMemo(() => {
    const items: string[] = [];
    const statusLabelMap: Record<TaskFilterState['status'], string> = {
      all: '',
      overdue: 'Quá hạn',
      due_soon: 'Đến hạn 7 ngày',
      on_track: 'Trong hạn',
      completed: 'Đã hoàn thành',
      urgent: 'Cần đôn đốc',
    };
    if (filters.status !== 'all') items.push(statusLabelMap[filters.status]);
    if (filters.search.trim()) items.push(`Từ khóa "${filters.search.trim()}"`);
    if (filters.leader) items.push(filters.leader);
    if (filters.source) items.push(filters.source);
    if (filters.leadUnit) items.push(filters.leadUnit);
    if (filters.field) items.push(filters.field);
    if (filters.focalAgency) items.push(`Đầu mối: ${filters.focalAgency}`);
    if (filters.documentRef) items.push(`VB: ${filters.documentRef}`);
    if (filters.month) items.push(`Tháng ${filters.month}`);
    if (filters.dateFrom || filters.dateTo) {
      items.push(`Hạn ${filters.dateFrom || '…'} → ${filters.dateTo || '…'}`);
    }
    if (filters.onlyHasResult) items.push('Có kết quả cập nhật');
    if (filters.onlyNoDeadline) items.push('Chưa có hạn cụ thể');
    return items;
  }, [filters]);

  const updateFilter = <K extends keyof TaskFilterState>(key: K, value: TaskFilterState[K]) => {
    onChangeFilters({ ...filters, [key]: value });
  };

  const statusTabs: { id: TaskFilterState['status']; label: string; count: number }[] = [
    { id: 'all', label: 'Tất cả', count: kpi.total },
    { id: 'overdue', label: 'Quá hạn', count: kpi.overdue },
    { id: 'due_soon', label: 'Đến hạn 7 ngày', count: kpi.dueSoon },
    { id: 'on_track', label: 'Trong hạn', count: kpi.onTrack },
    { id: 'completed', label: 'Đã hoàn thành', count: kpi.completed },
  ];

  const pct = (n: number) => (kpi.total > 0 ? Math.round((n / kpi.total) * 100) : 0);

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* 4 Interactive Status Filter Cards */}
      <section
        aria-label="Lọc nhanh theo trạng thái nhiệm vụ"
        className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4"
      >
        <MetricCard
          label="Quá hạn"
          value={kpi.overdue}
          accent="crimson"
          valueTone="accent"
          shareText={`${pct(kpi.overdue)}%`}
          sharePercent={pct(kpi.overdue)}
          sublabel="Cần đôn đốc khẩn trương"
          active={filters.status === 'overdue'}
          onClick={() => updateFilter('status', filters.status === 'overdue' ? 'all' : 'overdue')}
        />
        <MetricCard
          label="Đến hạn 7 ngày"
          value={kpi.dueSoon}
          accent="amber"
          valueTone="accent"
          shareText={`${pct(kpi.dueSoon)}%`}
          sharePercent={pct(kpi.dueSoon)}
          sublabel="Sắp tới hạn báo cáo"
          active={filters.status === 'due_soon'}
          onClick={() => updateFilter('status', filters.status === 'due_soon' ? 'all' : 'due_soon')}
        />
        <MetricCard
          label="Trong hạn"
          value={kpi.onTrack}
          accent="blue"
          shareText={`${pct(kpi.onTrack)}%`}
          sharePercent={pct(kpi.onTrack)}
          sublabel="Đang thực hiện đúng hạn"
          active={filters.status === 'on_track'}
          onClick={() => updateFilter('status', filters.status === 'on_track' ? 'all' : 'on_track')}
        />
        <MetricCard
          label="Đã hoàn thành"
          value={kpi.completed}
          accent="green"
          valueTone="accent"
          shareText={`${pct(kpi.completed)}%`}
          sharePercent={pct(kpi.completed)}
          sublabel="Đã báo cáo kết quả"
          active={filters.status === 'completed'}
          onClick={() =>
            updateFilter('status', filters.status === 'completed' ? 'all' : 'completed')
          }
        />
      </section>

      {/* Filter & Export Panel */}
      <SectionCard accent="crimson">
        <div className="flex items-stretch justify-between gap-2 bg-white/35">
          <button
            type="button"
            id="task-filter-panel-toggle"
            aria-expanded={isFilterPanelOpen}
            aria-controls="task-filter-panel-content"
            onClick={() => setIsFilterPanelOpen((prev) => !prev)}
            className="flex-1 min-w-0 px-5 py-4 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4 hover:bg-[#F8FAFC] active:bg-[#F1F5F9] transition-colors cursor-pointer group"
          >
            <div className="min-w-0 flex items-start sm:items-center gap-3">
              <span
                aria-hidden="true"
                className="w-9 h-9 rounded-xl bg-[#FFF5F5] border border-[#F5C2C2] shadow-[0_1px_2px_rgba(153,27,27,0.06)] text-[#991B1B] flex items-center justify-center shrink-0 mt-0.5 sm:mt-0"
              >
                <SlidersHorizontal className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-extrabold text-[#09090B] group-hover:text-[#991B1B] transition-colors">
                  Bộ lọc chi tiết &amp; Xuất báo cáo
                </div>
                <div className="text-[13px] font-medium text-[#334155] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span>
                    Hiển thị{' '}
                    <strong className="font-mono tabular-nums text-[#09090B]">
                      {filteredTasks.length}/{tasks.length}
                    </strong>{' '}
                    nhiệm vụ
                  </span>
                  <span aria-hidden="true" className="text-[#64748B]">·</span>
                  {activeFilterSummaries.length > 0 ? (
                    <span className="text-[#991B1B] font-bold truncate max-w-full">
                      Đang lọc {activeFilterSummaries.length} tiêu chí:{' '}
                      {activeFilterSummaries.slice(0, 2).join(', ')}
                      {activeFilterSummaries.length > 2
                        ? ` (+${activeFilterSummaries.length - 2})`
                        : ''}
                    </span>
                  ) : (
                    <span>Chưa áp dụng bộ lọc</span>
                  )}
                </div>
              </div>
            </div>

            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#FFF5F5] border border-[#F3C6C6] text-xs font-bold text-[#991B1B] whitespace-nowrap shrink-0 self-end sm:self-center">
              <span>{isFilterPanelOpen ? 'Thu gọn' : 'Mở rộng bộ lọc'}</span>
              <ChevronDown
                className={`w-4 h-4 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  isFilterPanelOpen ? 'rotate-180' : 'rotate-0'
                }`}
                aria-hidden="true"
              />
            </span>
          </button>

          {hasActiveFilters && (
            <div className="flex items-center pr-4 pl-3 border-l border-[#E2E8F0]">
              <button
                type="button"
                onClick={() => onChangeFilters(INITIAL_TASK_FILTERS)}
                className="btn-3d-outline-crimson btn-3d-sm gap-1.5 px-3 py-1.5 text-sm whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
                <span>Xóa bộ lọc</span>
              </button>
            </div>
          )}
        </div>

        <div
          id="task-filter-panel-content"
          role="region"
          aria-labelledby="task-filter-panel-toggle"
          aria-hidden={!isFilterPanelOpen}
          inert={!isFilterPanelOpen}
          className={`grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            isFilterPanelOpen
              ? 'grid-rows-[1fr] opacity-100'
              : 'grid-rows-[0fr] opacity-0 pointer-events-none'
          }`}
        >
          <div className="overflow-hidden">
            <div className="px-5 pb-5 pt-4 border-t border-[#CBD5E1] space-y-4">
              {/* Row 1: Status Segmented Filter */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <ScrollableSegmentedTrack
                  activeKey={filters.status}
                  role="group"
                  aria-label="Lọc theo tình trạng nhiệm vụ"
                  className="segmented-3d w-full sm:w-fit"
                >
                  {statusTabs.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      aria-pressed={filters.status === tab.id}
                      onClick={() => updateFilter('status', tab.id)}
                      className={`segmented-3d-btn px-3 py-1.5 text-sm whitespace-nowrap ${
                        filters.status === tab.id
                          ? 'segmented-3d-btn-active'
                          : 'segmented-3d-btn-idle'
                      }`}
                    >
                      {tab.label}{' '}
                      <span className="font-mono tabular-nums ml-1">{tab.count}</span>
                    </button>
                  ))}
                </ScrollableSegmentedTrack>
              </div>

              {/* Row 2: Faceted Dropdowns */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6 gap-3">
                <div>
                  <label htmlFor="filter-leader" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Thường trực phụ trách
                  </label>
                  <select
                    id="filter-leader"
                    value={filters.leader}
                    onChange={(e) => updateFilter('leader', e.target.value)}
                    className="w-full px-3 py-2 text-sm input-modern"
                  >
                    <option value="">Tất cả lãnh đạo</option>
                    {STANDING_LEADERS.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="filter-source" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Nguồn giao
                  </label>
                  <select
                    id="filter-source"
                    value={filters.source}
                    onChange={(e) => updateFilter('source', e.target.value)}
                    className="w-full px-3 py-2 text-sm input-modern"
                  >
                    <option value="">Tất cả nguồn giao</option>
                    {TASK_SOURCES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="filter-unit" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Đơn vị chủ trì
                  </label>
                  <select
                    id="filter-unit"
                    value={filters.leadUnit}
                    onChange={(e) => updateFilter('leadUnit', e.target.value)}
                    className="w-full px-3 py-2 text-sm input-modern"
                  >
                    <option value="">Tất cả đơn vị</option>
                    {allUnits.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="filter-field" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Lĩnh vực
                  </label>
                  <select
                    id="filter-field"
                    value={filters.field}
                    onChange={(e) => updateFilter('field', e.target.value)}
                    className="w-full px-3 py-2 text-sm input-modern"
                  >
                    <option value="">Tất cả lĩnh vực</option>
                    {TASK_FIELDS.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="filter-date-from" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Hạn từ ngày
                  </label>
                  <input
                    id="filter-date-from"
                    type="date"
                    value={filters.dateFrom}
                    onChange={(e) => updateFilter('dateFrom', e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono input-modern"
                  />
                </div>

                <div>
                  <label htmlFor="filter-date-to" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Đến ngày
                  </label>
                  <input
                    id="filter-date-to"
                    type="date"
                    value={filters.dateTo}
                    onChange={(e) => updateFilter('dateTo', e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono input-modern"
                  />
                </div>
              </div>

              {/* Row 3: Active Context + Sort + Exports */}
              <div className="pt-3 border-t border-[#CBD5E1] flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3 text-sm font-medium text-[#1E293B]">
                  <span>
                    Hiển thị{' '}
                    <strong className="font-mono tabular-nums text-[#09090B]">
                      {filteredTasks.length}/{tasks.length}
                    </strong>{' '}
                    nhiệm vụ
                  </span>
                  {filters.month && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#991B1B] font-bold">Tháng hạn: {filters.month}</span>
                    </>
                  )}
                  {filters.onlyHasResult && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#991B1B] font-bold">Đã có kết quả cập nhật</span>
                    </>
                  )}
                  {filters.onlyNoDeadline && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#991B1B] font-bold">Chưa có hạn cụ thể</span>
                    </>
                  )}
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={() => onChangeFilters(INITIAL_TASK_FILTERS)}
                      className="inline-flex items-center gap-1.5 text-[#991B1B] hover:underline font-bold whitespace-nowrap cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4" aria-hidden="true" />
                      Xóa bộ lọc
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="sort-tasks" className="text-sm text-[#1E293B] sr-only">
                    Sắp xếp nhiệm vụ
                  </label>
                  <select
                    id="sort-tasks"
                    value={filters.sortBy}
                    onChange={(e) =>
                      updateFilter('sortBy', e.target.value as TaskFilterState['sortBy'])
                    }
                    className="px-3 py-2 text-sm input-modern font-medium"
                  >
                    <option value="deadline_asc">Sắp xếp: Hạn gần nhất</option>
                    <option value="updated_desc">Sắp xếp: Mới cập nhật</option>
                    <option value="progress_desc">Sắp xếp: Tiến độ cao nhất</option>
                    <option value="code_asc">Sắp xếp: Theo mã nhiệm vụ</option>
                  </select>
                </div>
              </div>
            </div>
          </div>
        </div>
      </SectionCard>

      {/* Spacious Executive Task Table (Desktop) + Native Mobile App Cards (<768px) */}
      <SectionCard accent="slate">
        {/* Quick Search & Export Toolbar right above the list */}
        <div className="px-4 sm:px-5 py-3.5 glass-section-header space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
            <div className="relative flex-1 max-w-md">
              <Search
                className="w-4 h-4 text-[#475569] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={filters.search}
                onChange={(e) => updateFilter('search', e.target.value)}
                placeholder="Tìm nhanh theo mã, nội dung, đơn vị…"
                aria-label="Tìm nhanh nhiệm vụ"
                className="w-full pl-10 pr-4 py-2 sm:py-1.5 text-sm input-modern placeholder:text-[#64748B]"
              />
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
              <span className="sm:hidden text-xs font-semibold text-[#475569] font-mono tabular-nums">
                {filteredTasks.length}/{tasks.length} nhiệm vụ
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => exportTasksToWord(filteredTasks, referenceDateIso)}
                  className="btn-3d-secondary btn-3d-sm gap-1.5 px-3 py-2 sm:py-1.5 text-xs font-bold whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-[#991B1B]" aria-hidden="true" />
                  Xuất Word
                </button>
                <button
                  type="button"
                  onClick={() => exportTasksToCsv(filteredTasks, referenceDateIso)}
                  className="btn-3d-secondary btn-3d-sm gap-1.5 px-3 py-2 sm:py-1.5 text-xs font-bold whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[#166534]" aria-hidden="true" />
                  Xuất CSV
                </button>
              </div>
            </div>
          </div>

          {/* Mobile Quick Swipeable Status Filter Bar */}
          <ScrollableSegmentedTrack
            activeKey={filters.status}
            role="group"
            aria-label="Lọc nhanh trạng thái trên điện thoại"
            className="md:hidden segmented-3d w-full"
          >
            {statusTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={filters.status === tab.id}
                onClick={() => updateFilter('status', tab.id)}
                className={`segmented-3d-btn px-2.5 py-1.5 text-xs whitespace-nowrap shrink-0 ${
                  filters.status === tab.id
                    ? 'segmented-3d-btn-active'
                    : 'segmented-3d-btn-idle'
                }`}
              >
                {tab.label}{' '}
                <span className="font-mono tabular-nums ml-0.5">{tab.count}</span>
              </button>
            ))}
          </ScrollableSegmentedTrack>
        </div>

        {/* Native Mobile App Task Card List (<768px) */}
        <div className="md:hidden divide-y divide-[#CBD5E1]/65">
          {filteredTasks.map((task) => {
            const derived = getDerivedTaskStatus(task, referenceDateIso);
            const diff = getDaysRemaining(task.deadline, referenceDateIso);
            const barClass =
              derived === 'completed'
                ? 'bg-gradient-to-r from-[#15803D] to-[#16A34A]'
                : derived === 'overdue'
                  ? 'bg-gradient-to-r from-[#B91C1C] to-[#DC2626]'
                  : derived === 'due_soon'
                    ? 'bg-gradient-to-r from-[#D97706] to-[#F59E0B]'
                    : 'bg-gradient-to-r from-[#1D4ED8] to-[#2563EB]';

            return (
              <button
                key={task.id}
                type="button"
                onClick={() => onSelectTask(task)}
                className="w-full text-left px-4 py-3.5 space-y-2.5 hover:bg-white/50 active:bg-white/75 transition-colors cursor-pointer block"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="code-chip shrink-0">{task.code}</span>
                    {task.weight >= 2 && (
                      <span className="text-[11px] font-bold text-[#92400E] whitespace-nowrap">
                        {task.weight === 3 ? 'Đột xuất ×3' : 'Trọng tâm ×2'}
                      </span>
                    )}
                  </div>
                  <StatusText status={derived} compact />
                </div>

                <div className="text-[14.5px] font-bold text-[#09090B] leading-snug line-clamp-2">
                  {task.title}
                </div>

                <div className="text-[12px] font-medium text-[#334155] flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span className="font-bold text-[#0F172A]">{task.leadUnit}</span>
                  <span aria-hidden="true">·</span>
                  <span>{task.primaryLeader}</span>
                  {task.assigneeName && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-[#1E40AF]">{task.assigneeName}</span>
                    </>
                  )}
                </div>

                <div className="flex items-center justify-between gap-3 pt-0.5">
                  <div className="text-[12px] font-mono tabular-nums font-bold">
                    <span className="text-[#334155]">Hạn {formatVnDate(task.deadline)}</span>
                    {derived === 'overdue' && diff !== null && (
                      <span className="text-[#991B1B] ml-1.5">· Trễ {Math.abs(diff)} ngày</span>
                    )}
                    {derived === 'due_soon' && diff !== null && (
                      <span className="text-[#92400E] ml-1.5">
                        · {diff === 0 ? 'Hôm nay' : `Còn ${diff} ngày`}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <div className="w-16 h-1.5 rounded-full bg-[#CBD5E1]/75 overflow-hidden">
                      <div style={{ width: `${task.progress}%` }} className={`h-full ${barClass}`} />
                    </div>
                    <span className="font-mono text-xs font-extrabold tabular-nums text-[#09090B] min-w-[32px] text-right">
                      {task.progress}%
                    </span>
                    <ChevronRight className="w-4 h-4 text-[#64748B]" aria-hidden="true" />
                  </div>
                </div>
              </button>
            );
          })}

          {filteredTasks.length === 0 && (
            <div className="py-12 px-5 text-center space-y-3">
              <p className="text-sm font-bold text-[#09090B]">
                Không tìm thấy nhiệm vụ nào phù hợp.
              </p>
              <p className="text-[13px] font-medium text-[#334155]">
                Thử xóa bớt bộ lọc hoặc giao nhiệm vụ mới vào hệ thống.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={() => onChangeFilters(INITIAL_TASK_FILTERS)}
                    className="btn-3d-secondary min-h-[42px] px-4 py-2 text-sm"
                  >
                    Xóa bộ lọc
                  </button>
                )}
                {canCreateTask && (
                  <button
                    type="button"
                    onClick={onOpenCreateTask}
                    className="btn-3d-primary min-h-[42px] px-4 py-2 text-sm"
                  >
                    Giao nhiệm vụ mới
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Desktop Executive Data Table (md+) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="table-head-modern">
                <th className="py-3.5 px-4 w-32">Mã NV</th>
                <th className="py-3.5 px-4 min-w-[300px]">Nội dung nhiệm vụ &amp; Văn bản giao</th>
                <th className="py-3.5 px-4 w-52">Đơn vị chủ trì &amp; Đầu mối</th>
                <th className="py-3.5 px-4 w-48">Lãnh đạo phụ trách</th>
                <th className="py-3.5 px-4 w-36 text-right">Hạn hoàn thành</th>
                <th className="py-3.5 px-4 w-44">Tình trạng</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] text-sm">
              {filteredTasks.map((task) => {
                const derived = getDerivedTaskStatus(task, referenceDateIso);
                const diff = getDaysRemaining(task.deadline, referenceDateIso);
                return (
                  <tr
                    key={task.id}
                    className="table-row-modern align-top group"
                  >
                    <td className="py-4 px-4">
                      <button
                        type="button"
                        onClick={() => onSelectTask(task)}
                        className="code-chip hover:border-[#991B1B] cursor-pointer whitespace-nowrap"
                      >
                        {task.code}
                      </button>
                      {task.weight >= 2 && (
                        <div className="mt-1.5">
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#FFFBEB] border border-[#F6D28B] text-[11px] text-[#92400E] font-bold whitespace-nowrap">
                            {task.weight === 3 ? 'Đột xuất (×3)' : 'Trọng tâm (×2)'}
                          </span>
                        </div>
                      )}
                    </td>

                    <td className="py-4 px-4">
                      <button
                        type="button"
                        onClick={() => onSelectTask(task)}
                        className="text-left text-sm font-bold text-[#09090B] group-hover:text-[#991B1B] transition-colors leading-snug cursor-pointer"
                      >
                        {task.title}
                      </button>

                      <div className="mt-1.5 text-[12.5px] font-medium text-[#334155] flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="px-1.5 py-0.5 rounded bg-[#F1F5F9] border border-[#CBD5E1] font-semibold text-[#1E293B]">
                          {task.documentRef || 'Chưa gắn văn bản'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-[#334155]">{task.field}</span>
                        <span aria-hidden="true">·</span>
                        <span>{task.source}</span>
                      </div>

                      {task.attachmentName && (
                        <div className="mt-1.5 inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#FFF5F5] border border-[#F3C6C6] text-xs font-semibold text-[#991B1B]">
                          <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span className="truncate max-w-xs">{task.attachmentName}</span>
                        </div>
                      )}

                      {task.resultSummary && (
                        <div className="mt-2 px-3 py-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[12.5px] text-[#1E293B] leading-relaxed">
                          <p className="line-clamp-2">
                            <span className="font-bold text-[#09090B]">Báo cáo kết quả: </span>
                            {task.resultSummary}
                          </p>
                        </div>
                      )}
                    </td>

                    <td className="py-4 px-4 text-sm space-y-1">
                      <div className="font-bold text-[#09090B]">{task.leadUnit}</div>
                      {task.assigneeName && (
                        <div className="text-[12.5px] font-bold text-[#1E40AF]">
                          Phụ trách: {task.assigneeName}
                        </div>
                      )}
                      {task.focalAgency && (
                        <div className="text-[12.5px] font-medium text-[#334155]">
                          Đầu mối: {task.focalAgency}
                        </div>
                      )}
                      {task.coordinatingUnits && (
                        <div className="text-[12.5px] font-medium text-[#475569] line-clamp-2">
                          Phối hợp: {task.coordinatingUnits}
                        </div>
                      )}
                    </td>

                    <td className="py-4 px-4 text-sm space-y-1">
                      <div className="font-bold text-[#09090B]">{task.primaryLeader}</div>
                      <div className="inline-flex items-center px-2 py-0.5 rounded bg-[#FFF5F5] border border-[#F3C6C6] text-xs text-[#991B1B] font-bold">
                        {task.leaderRole}
                      </div>
                      {task.secondaryLeaders && (
                        <div className="text-[12.5px] font-medium text-[#334155] line-clamp-2 pt-0.5">
                          Theo dõi: {task.secondaryLeaders}
                        </div>
                      )}
                    </td>

                    <td className="py-4 px-4 text-right whitespace-nowrap">
                      <div className="font-mono text-sm font-bold tabular-nums text-[#09090B]">
                        {formatVnDate(task.deadline)}
                      </div>
                      {derived === 'overdue' && diff !== null && (
                        <div className="mt-1 inline-flex items-center px-1.5 py-0.5 rounded bg-[#FEF2F2] border border-[#F5C2C2] font-mono text-xs tabular-nums text-[#991B1B] font-bold">
                          Trễ {Math.abs(diff)} ngày
                        </div>
                      )}
                      {derived === 'due_soon' && diff !== null && (
                        <div className="mt-1 inline-flex items-center px-1.5 py-0.5 rounded bg-[#FFFBEB] border border-[#F6D28B] font-mono text-xs tabular-nums text-[#92400E] font-bold">
                          {diff === 0 ? 'Hạn hôm nay' : `Còn ${diff} ngày`}
                        </div>
                      )}
                      {derived === 'completed' && task.completedDate && (
                        <div className="mt-1 inline-flex items-center px-1.5 py-0.5 rounded bg-[#F0FDF4] border border-[#B8E9C8] font-mono text-xs tabular-nums font-bold text-[#166534]">
                          Xong {formatVnDate(task.completedDate)}
                        </div>
                      )}
                    </td>

                    <td className="py-4 px-4 space-y-2.5">
                      <StatusText status={derived} compact />
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs font-semibold text-[#334155]">
                          <span>Tiến độ</span>
                          <span className="font-mono tabular-nums font-bold text-[#09090B]">
                            {task.progress}%
                          </span>
                        </div>
                        <div className="progress-track-modern">
                          <div
                            style={{ width: `${task.progress}%` }}
                            className={`h-full rounded-[4px] ${
                              derived === 'completed'
                                ? 'bg-gradient-to-r from-[#15803D] to-[#16A34A]'
                                : derived === 'overdue'
                                  ? 'bg-gradient-to-r from-[#B91C1C] to-[#DC2626]'
                                  : derived === 'due_soon'
                                    ? 'bg-gradient-to-r from-[#D97706] to-[#F59E0B]'
                                    : 'bg-gradient-to-r from-[#1D4ED8] to-[#2563EB]'
                            }`}
                          />
                        </div>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {filteredTasks.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-14 px-6 text-center space-y-3">
                    <p className="text-sm font-bold text-[#09090B]">
                      Không tìm thấy nhiệm vụ nào phù hợp với điều kiện lọc hiện tại.
                    </p>
                    <p className="text-[13px] font-medium text-[#334155]">
                      Thử xóa bớt bộ lọc hoặc giao nhiệm vụ mới vào hệ thống theo dõi.
                    </p>
                    <div className="flex items-center justify-center gap-3 pt-1">
                      {hasActiveFilters && (
                        <button
                          type="button"
                          onClick={() => onChangeFilters(INITIAL_TASK_FILTERS)}
                          className="btn-3d-secondary px-4 py-2 text-sm"
                        >
                          Xóa toàn bộ bộ lọc
                        </button>
                      )}
                      {canCreateTask && (
                        <button
                          type="button"
                          onClick={onOpenCreateTask}
                          className="btn-3d-primary px-4 py-2 text-sm"
                        >
                          Giao nhiệm vụ mới
                        </button>
                      )}
                    </div>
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
