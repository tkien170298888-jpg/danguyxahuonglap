import {
  COMMUNE_UNITS,
  DerivedTaskStatus,
  FOCAL_AGENCIES,
  PARTY_CELLS,
  STANDING_LEADERS,
  TASK_FIELDS,
  TASK_SOURCES,
  TaskFilterState,
  TaskItem,
  TargetItem,
  UnitCategory,
  UnitConfig,
} from '../types/domain';

export const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Parse YYYY-MM-DD as UTC midnight to prevent timezone drift across browsers/tests.
 */
export function parseIsoDate(dateStr: string): Date | null {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function toIsoDateString(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatVnDate(dateStr: string): string {
  if (!dateStr) return 'Chưa xác định';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return dateStr;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function formatVnDateTime(isoStr: string): string {
  if (!isoStr) return '—';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return isoStr;
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${hh}:${mm} ${dd}/${mo}/${yyyy}`;
}

/**
 * Number of calendar days from referenceDate to deadlineDate.
 * Positive = days remaining; 0 = due today; Negative = overdue days.
 */
export function getDaysRemaining(deadline: string, referenceDateIso: string): number | null {
  const dl = parseIsoDate(deadline);
  const ref = parseIsoDate(referenceDateIso);
  if (!dl || !ref) return null;
  return Math.round((dl.getTime() - ref.getTime()) / DAY_MS);
}

/**
 * Compute dynamic operational status for a task relative to referenceDateIso.
 */
export function getDerivedTaskStatus(
  task: Pick<TaskItem, 'status' | 'deadline'>,
  referenceDateIso: string
): DerivedTaskStatus {
  if (task.status === 'completed') return 'completed';
  if (task.status === 'paused') return 'paused';
  const diff = getDaysRemaining(task.deadline, referenceDateIso);
  if (diff === null) return 'on_track';
  if (diff < 0) return 'overdue';
  if (diff <= 7) return 'due_soon';
  return 'on_track';
}

export function isCompletedLate(task: Pick<TaskItem, 'status' | 'deadline' | 'completedDate'>): boolean {
  if (task.status !== 'completed') return false;
  const dl = parseIsoDate(task.deadline);
  const done = parseIsoDate(task.completedDate);
  if (!dl || !done) return false;
  return done.getTime() > dl.getTime();
}

export function getStatusLabel(status: DerivedTaskStatus): string {
  switch (status) {
    case 'overdue':
      return 'Quá hạn';
    case 'due_soon':
      return 'Đến hạn 7 ngày';
    case 'on_track':
      return 'Đang thực hiện';
    case 'completed':
      return 'Đã hoàn thành';
    case 'paused':
      return 'Tạm dừng';
  }
}

export function getWeightLabel(weight: number): string {
  if (weight >= 3) return 'Mức 3 · Đột xuất (×3)';
  if (weight === 2) return 'Mức 2 · Trọng tâm (×2)';
  return 'Mức 1 · Thường xuyên (×1)';
}

export interface KpiSummary {
  total: number;
  overdue: number;
  dueSoon: number;
  onTrack: number;
  completed: number;
  urgent: number;
  completionRate: number;
  assignedCount: number;
  withResultCount: number;
  noDeadlineCount: number;
  nearestDeadline: string | null;
  nearestDeadlineCount: number;
  nearestDaysRemaining: number | null;
}

export function computeKpiSummary(tasks: TaskItem[], referenceDateIso: string): KpiSummary {
  let overdue = 0;
  let dueSoon = 0;
  let onTrack = 0;
  let completed = 0;
  let assignedCount = 0;
  let withResultCount = 0;
  let noDeadlineCount = 0;

  let nearestDeadline: string | null = null;
  let nearestDaysRemaining: number | null = null;

  for (const task of tasks) {
    const derived = getDerivedTaskStatus(task, referenceDateIso);
    if (derived === 'overdue') overdue += 1;
    else if (derived === 'due_soon') dueSoon += 1;
    else if (derived === 'completed') completed += 1;
    else onTrack += 1;

    if (task.leadUnit.trim() || task.focalAgency.trim()) assignedCount += 1;
    if (task.resultSummary.trim().length > 0) withResultCount += 1;
    if (!task.deadline) noDeadlineCount += 1;

    if (derived !== 'completed' && derived !== 'paused' && task.deadline) {
      const days = getDaysRemaining(task.deadline, referenceDateIso);
      if (days !== null && days >= 0) {
        if (nearestDaysRemaining === null || days < nearestDaysRemaining) {
          nearestDaysRemaining = days;
          nearestDeadline = task.deadline;
        }
      }
    }
  }

  const nearestDeadlineCount = nearestDeadline
    ? tasks.filter(
        (t) =>
          t.status !== 'completed' &&
          t.status !== 'paused' &&
          t.deadline === nearestDeadline
      ).length
    : 0;

  const total = tasks.length;
  return {
    total,
    overdue,
    dueSoon,
    onTrack,
    completed,
    urgent: overdue + dueSoon,
    completionRate: total > 0 ? Math.round((completed / total) * 100) : 0,
    assignedCount,
    withResultCount,
    noDeadlineCount,
    nearestDeadline,
    nearestDeadlineCount,
    nearestDaysRemaining,
  };
}

export interface MonthlyBucket {
  monthKey: string; // YYYY-MM
  monthLabel: string; // T12
  yearLabel: string; // 2026
  total: number;
  overdue: number;
  dueSoon: number;
  onTrack: number;
  completed: number;
}

export function computeMonthlyBuckets(tasks: TaskItem[], referenceDateIso: string): MonthlyBucket[] {
  const map = new Map<string, MonthlyBucket>();

  for (const task of tasks) {
    if (!task.deadline || task.deadline.length < 7) continue;
    const monthKey = task.deadline.slice(0, 7);
    const [year, month] = monthKey.split('-');
    let bucket = map.get(monthKey);
    if (!bucket) {
      bucket = {
        monthKey,
        monthLabel: `T${Number(month)}`,
        yearLabel: year,
        total: 0,
        overdue: 0,
        dueSoon: 0,
        onTrack: 0,
        completed: 0,
      };
      map.set(monthKey, bucket);
    }
    const derived = getDerivedTaskStatus(task, referenceDateIso);
    bucket.total += 1;
    if (derived === 'overdue') bucket.overdue += 1;
    else if (derived === 'due_soon') bucket.dueSoon += 1;
    else if (derived === 'completed') bucket.completed += 1;
    else bucket.onTrack += 1;
  }

  return Array.from(map.values()).sort((a, b) => a.monthKey.localeCompare(b.monthKey));
}

export type BreakdownDimension =
  | 'source'
  | 'leader'
  | 'documentRef'
  | 'leadUnit'
  | 'field'
  | 'focalAgency';

export interface BreakdownRow {
  label: string;
  total: number;
  overdue: number;
  dueSoon: number;
  onTrack: number;
  completed: number;
  completionRate: number;
}

function getCatalogForDimension(
  dimension: BreakdownDimension,
  units?: UnitConfig[]
): readonly string[] {
  switch (dimension) {
    case 'source':
      return TASK_SOURCES;
    case 'leader':
      return STANDING_LEADERS;
    case 'leadUnit':
      if (units && units.length > 0) {
        return units.filter((u) => u.active).map((u) => u.name);
      }
      return [...COMMUNE_UNITS, ...PARTY_CELLS];
    case 'field':
      return TASK_FIELDS;
    case 'focalAgency':
      if (units && units.length > 0) {
        const focal = units.filter((u) => u.active && u.isFocalAgency).map((u) => u.name);
        if (focal.length > 0) return focal;
      }
      return FOCAL_AGENCIES;
    case 'documentRef':
      return [];
  }
}

export function computeBreakdown(
  tasks: TaskItem[],
  dimension: BreakdownDimension,
  referenceDateIso: string,
  includeEmptyCatalog: boolean,
  units?: UnitConfig[]
): BreakdownRow[] {
  const map = new Map<string, BreakdownRow>();

  const ensureRow = (label: string) => {
    const key = label.trim() || 'Chưa phân loại';
    let row = map.get(key);
    if (!row) {
      row = {
        label: key,
        total: 0,
        overdue: 0,
        dueSoon: 0,
        onTrack: 0,
        completed: 0,
        completionRate: 0,
      };
      map.set(key, row);
    }
    return row;
  };

  if (includeEmptyCatalog) {
    for (const item of getCatalogForDimension(dimension, units)) {
      ensureRow(item);
    }
  }

  for (const task of tasks) {
    let rawValue = '';
    if (dimension === 'source') rawValue = task.source;
    else if (dimension === 'leader') rawValue = task.primaryLeader;
    else if (dimension === 'documentRef') rawValue = task.documentRef;
    else if (dimension === 'leadUnit') rawValue = task.leadUnit;
    else if (dimension === 'field') rawValue = task.field;
    else if (dimension === 'focalAgency') rawValue = task.focalAgency;

    const row = ensureRow(rawValue);
    const derived = getDerivedTaskStatus(task, referenceDateIso);
    row.total += 1;
    if (derived === 'overdue') row.overdue += 1;
    else if (derived === 'due_soon') row.dueSoon += 1;
    else if (derived === 'completed') row.completed += 1;
    else row.onTrack += 1;
  }

  const rows = Array.from(map.values()).map((r) => ({
    ...r,
    completionRate: r.total > 0 ? Math.round((r.completed / r.total) * 100) : 0,
  }));

  return rows.sort((a, b) => {
    if (b.total !== a.total) return b.total - a.total;
    if (b.overdue !== a.overdue) return b.overdue - a.overdue;
    return a.label.localeCompare(b.label, 'vi');
  });
}

export interface UnitRankingRow {
  rank: number;
  unitName: string;
  assigned: number;
  completed: number;
  completedLate: number;
  inProgress: number;
  overdue: number;
  completionRate: number; // 0..100 (1 decimal)
  score: number; // 0..100 (1 decimal)
}

/**
 * Deterministic scoring formula for Commune Units & Grassroots Party Cells:
 * - On-time completion earns full weight (100 pts * weight).
 * - Late completion earns 75% weight (75 pts * weight).
 * - In-progress within deadline earns partial progress credit (progress * 0.4 * weight).
 * - Overdue uncompleted tasks earn 0 and apply a 15-pt weighted penalty floor at 0.
 * Units with 0 assigned tasks have 0% rate and 0.0 score and rank below active units.
 */
export function computeUnitRankings(
  tasks: TaskItem[],
  category: UnitCategory,
  referenceDateIso: string,
  units?: UnitConfig[]
): UnitRankingRow[] {
  const catalog =
    units && units.length > 0
      ? units.filter((u) => u.active && u.category === category).map((u) => u.name)
      : category === 'commune'
      ? COMMUNE_UNITS
      : PARTY_CELLS;
  const unitNames = new Set<string>(catalog);
  for (const t of tasks) {
    if (t.unitCategory === category && t.leadUnit.trim()) {
      unitNames.add(t.leadUnit.trim());
    }
  }

  const rawRows = Array.from(unitNames).map((unitName) => {
    const unitTasks = tasks.filter((t) => t.leadUnit === unitName);
    let completed = 0;
    let completedLate = 0;
    let inProgress = 0;
    let overdue = 0;
    let weightedEarned = 0;
    let totalWeight = 0;

    for (const t of unitTasks) {
      const w = Math.max(1, Math.min(3, t.weight || 1));
      totalWeight += w;
      const derived = getDerivedTaskStatus(t, referenceDateIso);
      if (derived === 'completed') {
        completed += 1;
        if (isCompletedLate(t)) {
          completedLate += 1;
          weightedEarned += 75 * w;
        } else {
          weightedEarned += 100 * w;
        }
      } else if (derived === 'overdue') {
        overdue += 1;
        weightedEarned = Math.max(0, weightedEarned - 15 * w);
      } else {
        inProgress += 1;
        weightedEarned += t.progress * 0.4 * w;
      }
    }

    const assigned = unitTasks.length;
    const completionRate = assigned > 0 ? Math.round((completed / assigned) * 1000) / 10 : 0;
    const score =
      totalWeight > 0
        ? Math.max(0, Math.min(100, Math.round((weightedEarned / totalWeight) * 10) / 10))
        : 0;

    return {
      rank: 1,
      unitName,
      assigned,
      completed,
      completedLate,
      inProgress,
      overdue,
      completionRate,
      score,
    };
  });

  rawRows.sort((a, b) => {
    // Active units (assigned > 0) rank ahead of 0-task units
    if ((b.assigned > 0 ? 1 : 0) !== (a.assigned > 0 ? 1 : 0)) {
      return (b.assigned > 0 ? 1 : 0) - (a.assigned > 0 ? 1 : 0);
    }
    if (b.score !== a.score) return b.score - a.score;
    if (b.completionRate !== a.completionRate) return b.completionRate - a.completionRate;
    if (a.overdue !== b.overdue) return a.overdue - b.overdue;
    if (b.assigned !== a.assigned) return b.assigned - a.assigned;
    return a.unitName.localeCompare(b.unitName, 'vi');
  });

  // Standard competition ranking (1, 1, 1, 4...)
  for (let i = 0; i < rawRows.length; i++) {
    if (i === 0) {
      rawRows[i].rank = 1;
    } else {
      const prev = rawRows[i - 1];
      const curr = rawRows[i];
      const sameTier =
        (curr.assigned > 0) === (prev.assigned > 0) &&
        curr.score === prev.score &&
        curr.completionRate === prev.completionRate &&
        curr.overdue === prev.overdue;
      curr.rank = sameTier ? prev.rank : i + 1;
    }
  }

  return rawRows;
}

export function filterAndSortTasks(
  tasks: TaskItem[],
  filters: TaskFilterState,
  referenceDateIso: string
): TaskItem[] {
  const q = filters.search.trim().toLowerCase();

  const filtered = tasks.filter((task) => {
    const derived = getDerivedTaskStatus(task, referenceDateIso);

    if (filters.status === 'urgent') {
      if (derived !== 'overdue' && derived !== 'due_soon') return false;
    } else if (filters.status !== 'all') {
      if (derived !== filters.status) return false;
    }

    if (filters.leader && task.primaryLeader !== filters.leader) return false;
    if (filters.source && task.source !== filters.source) return false;
    if (filters.leadUnit && task.leadUnit !== filters.leadUnit) return false;
    if (filters.field && task.field !== filters.field) return false;
    if (filters.focalAgency && task.focalAgency !== filters.focalAgency) return false;
    if (filters.documentRef && task.documentRef !== filters.documentRef) return false;
    if (filters.month && (!task.deadline || !task.deadline.startsWith(filters.month))) return false;
    if (filters.onlyNoDeadline && task.deadline !== '') return false;
    if (filters.onlyHasResult && task.resultSummary.trim() === '') return false;

    if (filters.dateFrom && (!task.deadline || task.deadline < filters.dateFrom)) return false;
    if (filters.dateTo && (!task.deadline || task.deadline > filters.dateTo)) return false;

    if (q) {
      const hay = [
        task.code,
        task.title,
        task.documentRef,
        task.leadUnit,
        task.coordinatingUnits,
        task.focalAgency,
        task.primaryLeader,
        task.secondaryLeaders,
        task.field,
        task.source,
        task.resultSummary,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });

  return [...filtered].sort((a, b) => {
    if (filters.sortBy === 'updated_desc') {
      return b.updatedAtIso.localeCompare(a.updatedAtIso);
    }
    if (filters.sortBy === 'progress_desc') {
      return b.progress - a.progress;
    }
    if (filters.sortBy === 'code_asc') {
      return a.code.localeCompare(b.code, 'vi');
    }
    // deadline_asc: overdue/soonest first, completed last, no deadline at end
    const aDone = a.status === 'completed' ? 1 : 0;
    const bDone = b.status === 'completed' ? 1 : 0;
    if (aDone !== bDone) return aDone - bDone;
    if (!a.deadline && !b.deadline) return a.code.localeCompare(b.code);
    if (!a.deadline) return 1;
    if (!b.deadline) return -1;
    return a.deadline.localeCompare(b.deadline);
  });
}

export function computeTargetRate(target: Pick<TargetItem, 'planNumeric' | 'actualNumeric'>): number | null {
  if (target.planNumeric <= 0) return null;
  return Math.round((target.actualNumeric / target.planNumeric) * 1000) / 10;
}

export interface TaskValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

/**
 * Synchronized verbatim with firebase-blueprint.json & firestore.rules constraints.
 */
export function validateTaskInput(input: {
  code: string;
  title: string;
  source: string;
  field: string;
  leadUnit: string;
  primaryLeader: string;
  deadline: string;
  completedDate: string;
  progress: number;
  weight: number;
}): TaskValidationResult {
  const errors: Record<string, string> = {};
  const code = input.code.trim();
  const title = input.title.trim();

  if (!code) {
    errors.code = 'Vui lòng nhập mã nhiệm vụ (ví dụ: NV-BTV-04).';
  } else if (code.length < 2 || code.length > 40) {
    errors.code = 'Mã nhiệm vụ phải từ 2 đến 40 ký tự.';
  } else if (!/^[A-Za-z0-9_\-.]+$/.test(code)) {
    errors.code = 'Mã nhiệm vụ chỉ gồm chữ không dấu, số và ký tự -, _, .';
  }

  if (!title) {
    errors.title = 'Vui lòng nhập nội dung nhiệm vụ.';
  } else if (title.length < 3 || title.length > 1000) {
    errors.title = 'Nội dung nhiệm vụ phải từ 3 đến 1.000 ký tự.';
  }

  if (!input.source.trim()) {
    errors.source = 'Vui lòng chọn nguồn giao nhiệm vụ.';
  }

  if (!input.field.trim()) {
    errors.field = 'Vui lòng chọn lĩnh vực.';
  }

  if (!input.leadUnit.trim()) {
    errors.leadUnit = 'Vui lòng chọn đơn vị chủ trì thực hiện.';
  }

  if (!input.primaryLeader.trim()) {
    errors.primaryLeader = 'Vui lòng chọn đồng chí Thường trực phụ trách.';
  }

  if (input.deadline && !/^\d{4}-\d{2}-\d{2}$/.test(input.deadline)) {
    errors.deadline = 'Định dạng hạn hoàn thành không hợp lệ.';
  }

  if (input.completedDate && !/^\d{4}-\d{2}-\d{2}$/.test(input.completedDate)) {
    errors.completedDate = 'Định dạng ngày hoàn thành không hợp lệ.';
  }

  if (Number.isNaN(input.progress) || input.progress < 0 || input.progress > 100) {
    errors.progress = 'Tiến độ phải nằm trong khoảng 0% đến 100%.';
  }

  if (Number.isNaN(input.weight) || input.weight < 1 || input.weight > 3) {
    errors.weight = 'Trọng số phải từ 1 đến 3.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export interface AnalyticsChartDatum {
  fullLabel: string;
  shortLabel: string;
  total: number;
  overdue: number;
  dueSoon: number;
  onTrack: number;
  completed: number;
  completionRate: number;
  summaryText: string;
}

export function truncateChartLabel(label: string, maxLen: number): string {
  const cleaned = label.trim().replace(/\s+/g, ' ');
  if (maxLen < 4 || cleaned.length <= maxLen) {
    return cleaned;
  }
  const slice = cleaned.slice(0, maxLen - 1).trimEnd();
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace >= Math.floor(maxLen * 0.55) ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[,;:\-–]+$/, '').trimEnd()}…`;
}

export function buildAnalyticsChartData(
  tasks: TaskItem[],
  dimension: 'leadUnit' | 'field',
  referenceDateIso: string,
  maxLabelLength = 24,
  sortBy: 'rate_desc' | 'total_desc' = 'rate_desc'
): AnalyticsChartDatum[] {
  const rows = computeBreakdown(tasks, dimension, referenceDateIso, false);
  const mapped: AnalyticsChartDatum[] = rows.map((row) => ({
    fullLabel: row.label,
    shortLabel: truncateChartLabel(row.label, maxLabelLength),
    total: row.total,
    overdue: row.overdue,
    dueSoon: row.dueSoon,
    onTrack: row.onTrack,
    completed: row.completed,
    completionRate: row.completionRate,
    summaryText: `${row.completed}/${row.total}`,
  }));

  mapped.sort((a, b) => {
    if (sortBy === 'total_desc') {
      return (
        b.total - a.total ||
        b.completionRate - a.completionRate ||
        a.fullLabel.localeCompare(b.fullLabel, 'vi')
      );
    }
    return (
      b.completionRate - a.completionRate ||
      b.total - a.total ||
      a.fullLabel.localeCompare(b.fullLabel, 'vi')
    );
  });

  return mapped;
}

export function normalizeEmailToInviteId(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 128);
}

export function validateUnitInput(input: {
  code: string;
  name: string;
  headName: string;
  headTitle: string;
  sortOrder: number;
}): TaskValidationResult {
  const errors: Record<string, string> = {};
  const code = input.code.trim();
  const name = input.name.trim();

  if (!code) {
    errors.code = 'Vui lòng nhập mã đơn vị (ví dụ: DV-01 hoặc CB-05).';
  } else if (code.length < 2 || code.length > 40) {
    errors.code = 'Mã đơn vị phải từ 2 đến 40 ký tự.';
  } else if (!/^[A-Za-z0-9_\-]+$/.test(code)) {
    errors.code = 'Mã đơn vị chỉ gồm chữ không dấu, số và ký tự -, _.';
  }

  if (!name) {
    errors.name = 'Vui lòng nhập tên đơn vị hoặc tổ chức Đảng.';
  } else if (name.length < 2 || name.length > 160) {
    errors.name = 'Tên đơn vị phải từ 2 đến 160 ký tự.';
  }

  if (input.headName.trim().length > 120) {
    errors.headName = 'Tên người phụ trách tối đa 120 ký tự.';
  }

  if (input.headTitle.trim().length > 120) {
    errors.headTitle = 'Chức vụ tối đa 120 ký tự.';
  }

  if (Number.isNaN(input.sortOrder) || input.sortOrder < 1 || input.sortOrder > 500) {
    errors.sortOrder = 'Thứ tự hiển thị phải từ 1 đến 500.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export function validateUserDirectoryInput(input: {
  displayName: string;
  email: string;
  unitId: string;
  jobTitle: string;
  requireEmail?: boolean;
  allowUsername?: boolean;
  allowEmptyUnit?: boolean;
}): TaskValidationResult {
  const errors: Record<string, string> = {};
  const displayName = input.displayName.trim();
  const email = input.email.trim().toLowerCase();

  if (!displayName) {
    errors.displayName = 'Vui lòng nhập họ và tên cán bộ.';
  } else if (displayName.length > 120) {
    errors.displayName = 'Họ tên tối đa 120 ký tự.';
  }

  if (input.requireEmail) {
    if (!email) {
      errors.email = input.allowUsername
        ? 'Vui lòng nhập tài khoản hoặc email của cán bộ.'
        : 'Vui lòng nhập email của cán bộ.';
    } else if (input.allowUsername) {
      if (!/^[a-z0-9._@-]{3,120}$/i.test(email)) {
        errors.email =
          'Tài khoản/Email phải từ 3–120 ký tự (chữ không dấu, số, ".", "_", "-", "@").';
      }
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.email = 'Địa chỉ email không đúng định dạng.';
    }
  }

  if (!input.allowEmptyUnit && !input.unitId.trim()) {
    errors.unitId = 'Vui lòng chọn đơn vị trực thuộc cho cán bộ.';
  }

  if (input.jobTitle.trim().length > 120) {
    errors.jobTitle = 'Chức danh tối đa 120 ký tự.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export type TrendGranularity = 'week' | 'month';

export interface CompletionTrendPoint {
  key: string;
  shortLabel: string;
  fullLabel: string;
  startDateIso: string;
  endDateIso: string;
  monthKey?: string;
  isCurrentPeriod: boolean;
  dueCount: number;
  completedCount: number;
  completedOnTimeCount: number;
  completedLateCount: number;
  cumulativeDue: number;
  cumulativeCompleted: number;
  cumulativeRate: number;
}

function toUtcIsoDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addUtcDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

function getMondayUtc(date: Date): Date {
  const offset = (date.getUTCDay() + 6) % 7; // Mon=0 ... Sun=6
  return addUtcDays(date, -offset);
}

function getIsoWeekInfo(mondayUtc: Date): { isoYear: number; weekNo: number } {
  const thursday = addUtcDays(mondayUtc, 3);
  const isoYear = thursday.getUTCFullYear();
  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const week1Monday = getMondayUtc(jan4);
  const weekNo = Math.round((mondayUtc.getTime() - week1Monday.getTime()) / (7 * DAY_MS)) + 1;
  return { isoYear, weekNo };
}

function getEffectiveCompletedIso(task: TaskItem): string | null {
  if (task.status !== 'completed') return null;
  if (parseIsoDate(task.completedDate)) return task.completedDate;
  if (parseIsoDate(task.deadline)) return task.deadline;
  const updatedDay = task.updatedAtIso ? task.updatedAtIso.slice(0, 10) : '';
  if (parseIsoDate(updatedDay)) return updatedDay;
  return null;
}

function formatDayMonth(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}`;
}

function monthIndexFromDate(date: Date): number {
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
}

function dateFromMonthIndex(index: number): { year: number; month0: number } {
  const year = Math.floor(index / 12);
  const month0 = index % 12;
  return { year, month0 };
}

/**
 * Builds a continuous weekly (Mon–Sun) or monthly completion trend series for Recharts LineChart.
 * Tracks tasks due per period, actual completions per period, and cumulative completion rate (%).
 */
export function buildCompletionTrendSeries(
  tasks: TaskItem[],
  granularity: TrendGranularity,
  referenceDateIso: string
): CompletionTrendPoint[] {
  if (tasks.length === 0) return [];

  interface DatedTaskEvent {
    dueIso: string | null;
    completedIso: string | null;
    completedLate: boolean;
  }

  const events: DatedTaskEvent[] = [];
  let minDateMs = Number.POSITIVE_INFINITY;
  let maxDateMs = Number.NEGATIVE_INFINITY;

  const trackDate = (iso: string | null) => {
    if (!iso) return;
    const parsed = parseIsoDate(iso);
    if (!parsed) return;
    const ms = parsed.getTime();
    if (ms < minDateMs) minDateMs = ms;
    if (ms > maxDateMs) maxDateMs = ms;
  };

  for (const task of tasks) {
    const dueIso = parseIsoDate(task.deadline) ? task.deadline : null;
    const completedIso = getEffectiveCompletedIso(task);
    if (!dueIso && !completedIso) continue;
    trackDate(dueIso);
    trackDate(completedIso);
    events.push({
      dueIso,
      completedIso,
      completedLate: isCompletedLate(task),
    });
  }

  if (events.length === 0 || !Number.isFinite(minDateMs) || !Number.isFinite(maxDateMs)) {
    return [];
  }

  const refDate = parseIsoDate(referenceDateIso) ?? new Date(maxDateMs);
  const refIso = toUtcIsoDate(refDate);

  interface BucketDef {
    key: string;
    shortLabel: string;
    fullLabel: string;
    startDateIso: string;
    endDateIso: string;
    monthKey?: string;
    isCurrentPeriod: boolean;
  }

  const bucketDefs: BucketDef[] = [];

  if (granularity === 'week') {
    const minMonday = getMondayUtc(new Date(minDateMs));
    const maxMonday = getMondayUtc(new Date(maxDateMs));
    const refMonday = getMondayUtc(refDate);

    let startMonday = new Date(Math.min(minMonday.getTime(), addUtcDays(refMonday, -3 * 7).getTime()));
    const endMonday = new Date(Math.max(maxMonday.getTime(), addUtcDays(refMonday, 1 * 7).getTime()));

    // Keep at most 16 weeks ending at endMonday, and at least 6 weeks total
    const maxWindowStart = addUtcDays(endMonday, -15 * 7);
    if (startMonday.getTime() < maxWindowStart.getTime()) {
      startMonday = maxWindowStart;
    }
    const minWindowStart = addUtcDays(endMonday, -5 * 7);
    if (startMonday.getTime() > minWindowStart.getTime()) {
      startMonday = minWindowStart;
    }

    for (let cursor = startMonday; cursor.getTime() <= endMonday.getTime(); cursor = addUtcDays(cursor, 7)) {
      const endSun = addUtcDays(cursor, 6);
      const startDateIso = toUtcIsoDate(cursor);
      const endDateIso = toUtcIsoDate(endSun);
      const { isoYear, weekNo } = getIsoWeekInfo(cursor);
      const endYear = endSun.getUTCFullYear();
      bucketDefs.push({
        key: `${isoYear}-W${String(weekNo).padStart(2, '0')}`,
        shortLabel: `T${weekNo} · ${formatDayMonth(startDateIso)}`,
        fullLabel: `Tuần ${weekNo} (${formatDayMonth(startDateIso)} – ${formatDayMonth(endDateIso)}/${endYear})`,
        startDateIso,
        endDateIso,
        isCurrentPeriod: refIso >= startDateIso && refIso <= endDateIso,
      });
    }
  } else {
    const minMonthIdx = monthIndexFromDate(new Date(minDateMs));
    const maxMonthIdx = monthIndexFromDate(new Date(maxDateMs));
    const refMonthIdx = monthIndexFromDate(refDate);

    let startIdx = Math.min(minMonthIdx, refMonthIdx - 3);
    const endIdx = Math.max(maxMonthIdx, refMonthIdx + 1);

    // Keep at most 12 continuous months and at least 5 continuous months
    if (endIdx - startIdx + 1 > 12) {
      startIdx = endIdx - 11;
    }
    if (endIdx - startIdx + 1 < 5) {
      startIdx = endIdx - 4;
    }

    for (let idx = startIdx; idx <= endIdx; idx += 1) {
      const { year, month0 } = dateFromMonthIndex(idx);
      const monthNum = month0 + 1;
      const monthKey = `${year}-${String(monthNum).padStart(2, '0')}`;
      const startDateIso = `${monthKey}-01`;
      const lastDay = new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
      const endDateIso = `${monthKey}-${String(lastDay).padStart(2, '0')}`;

      bucketDefs.push({
        key: monthKey,
        shortLabel: `T${monthNum}/${year}`,
        fullLabel: `Tháng ${monthNum}/${year}`,
        startDateIso,
        endDateIso,
        monthKey,
        isCurrentPeriod: refIso >= startDateIso && refIso <= endDateIso,
      });
    }
  }

  if (bucketDefs.length === 0) return [];

  const firstStartIso = bucketDefs[0].startDateIso;
  let cumulativeDue = 0;
  let cumulativeCompleted = 0;

  for (const ev of events) {
    if (ev.dueIso && ev.dueIso < firstStartIso) {
      cumulativeDue += 1;
    }
    if (ev.completedIso && ev.completedIso < firstStartIso) {
      cumulativeCompleted += 1;
    }
  }

  return bucketDefs.map((def) => {
    let dueCount = 0;
    let completedCount = 0;
    let completedOnTimeCount = 0;
    let completedLateCount = 0;

    for (const ev of events) {
      if (ev.dueIso && ev.dueIso >= def.startDateIso && ev.dueIso <= def.endDateIso) {
        dueCount += 1;
      }
      if (ev.completedIso && ev.completedIso >= def.startDateIso && ev.completedIso <= def.endDateIso) {
        completedCount += 1;
        if (ev.completedLate) completedLateCount += 1;
        else completedOnTimeCount += 1;
      }
    }

    cumulativeDue += dueCount;
    cumulativeCompleted += completedCount;

    const cumulativeRate =
      cumulativeDue > 0
        ? Math.min(100, Math.round((cumulativeCompleted / cumulativeDue) * 100))
        : cumulativeCompleted > 0
        ? 100
        : 0;

    return {
      ...def,
      dueCount,
      completedCount,
      completedOnTimeCount,
      completedLateCount,
      cumulativeDue,
      cumulativeCompleted,
      cumulativeRate,
    };
  });
}



