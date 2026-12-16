import type {
  ActionType,
  ActivityLogItem,
  StoredTaskStatus,
  TargetCategory,
  TargetItem,
  TargetPeriodType,
  TaskItem,
  UnitCategory,
  UnitConfig,
} from '../types/domain.ts';
import {
  TARGET_CATEGORY_META,
  TARGET_PERIOD_META,
} from '../types/domain.ts';

export interface WorkspaceDataset {
  units: UnitConfig[];
  tasks: TaskItem[];
  targets: TargetItem[];
  logs: ActivityLogItem[];
}

export const DEFAULT_UNITS_SHEET_NAME = 'Don_vi';

const STATUS_TO_LABEL: Record<StoredTaskStatus, string> = {
  in_progress: 'Đang thực hiện',
  completed: 'Đã hoàn thành',
  paused: 'Tạm dừng',
};

const WEIGHT_TO_LABEL: Record<number, string> = {
  1: 'Thường xuyên',
  2: 'Trọng tâm',
  3: 'Đột xuất',
};

const VALID_ACTION_TYPES = new Set<ActionType>([
  'create',
  'update',
  'complete',
  'delete',
  'target_update',
  'config_update',
]);

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function cellToNumber(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  const cleaned = cellToString(val).replace(/\s+/g, '').replace(',', '.');
  if (!cleaned) return fallback;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : fallback;
}

function cellToBoolean(val: unknown, fallback = false): boolean {
  if (typeof val === 'boolean') return val;
  const lower = cellToString(val).toLowerCase();
  if (!lower) return fallback;
  if (['true', '1', 'có', 'co', 'yes', 'đang hoạt động', 'hoạt động'].includes(lower)) {
    return true;
  }
  if (['false', '0', 'không', 'khong', 'no', 'tạm ngưng', 'ngưng'].includes(lower)) {
    return false;
  }
  return fallback;
}

function parseTaskStatus(raw: string): StoredTaskStatus {
  const lower = raw.toLowerCase();
  if (lower === 'completed' || lower.includes('hoàn thành')) return 'completed';
  if (lower === 'paused' || lower.includes('tạm dừng')) return 'paused';
  return 'in_progress';
}

function parseTaskWeight(raw: unknown): 1 | 2 | 3 {
  const num = cellToNumber(raw, 0);
  if (num === 3) return 3;
  if (num === 2) return 2;
  if (num === 1) return 1;
  const lower = cellToString(raw).toLowerCase();
  if (lower.includes('đột xuất')) return 3;
  if (lower.includes('trọng tâm')) return 2;
  return 1;
}

function parseUnitCategory(raw: string): UnitCategory {
  const lower = raw.toLowerCase();
  if (lower === 'party_cell' || lower.includes('tổ chức đảng') || lower.includes('chi bộ')) {
    return 'party_cell';
  }
  return 'commune';
}

function parseTargetCategory(raw: string): TargetCategory {
  const lower = raw.toLowerCase();
  if (lower === 'nq_57' || lower.includes('nq 57') || lower.includes('nghị quyết 57')) {
    return 'nq_57';
  }
  if (lower === 'ket_nap' || lower.includes('kết nạp')) {
    return 'ket_nap';
  }
  if (lower === 'dau_tu_cong' || lower.includes('đầu tư công')) {
    return 'dau_tu_cong';
  }
  return 'kt_xh';
}

function parseTargetPeriodType(raw: string): TargetPeriodType {
  const lower = raw.toLowerCase();
  if (lower === 'term' || lower.includes('nhiệm kỳ')) return 'term';
  if (lower === 'adhoc' || lower.includes('đột xuất') || lower.includes('phát sinh')) {
    return 'adhoc';
  }
  return 'annual';
}

function parseActionType(raw: string): ActionType {
  const cleaned = raw.trim() as ActionType;
  if (VALID_ACTION_TYPES.has(cleaned)) return cleaned;
  return 'update';
}

function normalizeHeaderKey(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function makeHeaderIndex(headerRow: unknown[]): Map<string, number> {
  const map = new Map<string, number>();
  headerRow.forEach((cell, idx) => {
    const key = normalizeHeaderKey(cellToString(cell));
    if (key && !map.has(key)) {
      map.set(key, idx);
    }
  });
  return map;
}

function getCol(
  row: unknown[],
  headerMap: Map<string, number>,
  aliases: string[],
  fallbackIndex?: number
): unknown {
  for (const alias of aliases) {
    const idx = headerMap.get(normalizeHeaderKey(alias));
    if (idx !== undefined && idx < row.length) {
      return row[idx];
    }
  }
  if (fallbackIndex !== undefined && fallbackIndex < row.length) {
    return row[fallbackIndex];
  }
  return '';
}

/**
 * Encodes the complete workspace into human-readable Vietnamese Google Sheets tables
 * with lossless trailing metadata columns so reading back preserves every system field.
 */
export function encodeWorkspaceToGoogleSheets(params: WorkspaceDataset): {
  taskRows: Array<Array<string | number>>;
  targetRows: Array<Array<string | number>>;
  logRows: Array<Array<string | number>>;
  unitRows: Array<Array<string | number>>;
} {
  const taskRows: Array<Array<string | number>> = [
    [
      'Mã NV',
      'Nội dung nhiệm vụ',
      'Nguồn giao',
      'Số văn bản',
      'Lĩnh vực',
      'Đơn vị chủ trì',
      'Phân loại ĐV',
      'Cán bộ phụ trách',
      'Đơn vị phối hợp',
      'Cơ quan đầu mối',
      'Lãnh đạo chỉ đạo',
      'Mức độ',
      'Hạn xử lý',
      'Ngày hoàn thành',
      'Trạng thái',
      'Tiến độ (%)',
      'Kết quả thực hiện',
      'Cập nhật lần cuối',
      'ID hệ thống',
      'Mã ĐV (unitId)',
      'UID phụ trách',
      'Tệp đính kèm',
      'Vai trò chỉ đạo',
      'Lãnh đạo phối hợp',
      'Ngày tạo',
      'Người tạo',
    ],
    ...params.tasks.map((t) => [
      t.code,
      t.title,
      t.source,
      t.documentRef,
      t.field,
      t.leadUnit,
      t.unitCategory === 'party_cell' ? 'Tổ chức Đảng' : 'Cấp xã',
      t.assigneeName,
      t.coordinatingUnits,
      t.focalAgency,
      t.primaryLeader,
      WEIGHT_TO_LABEL[t.weight] ?? 'Thường xuyên',
      t.deadline,
      t.completedDate,
      STATUS_TO_LABEL[t.status] ?? t.status,
      t.progress,
      t.resultSummary,
      t.updatedAtIso,
      t.id,
      t.unitId,
      t.assigneeUid,
      t.attachmentName,
      t.leaderRole,
      t.secondaryLeaders,
      t.createdAtIso,
      t.ownerId,
    ]),
  ];

  const targetRows: Array<Array<string | number>> = [
    [
      'STT',
      'Nhóm chỉ tiêu',
      'Kỳ chỉ tiêu',
      'Mốc kỳ / năm',
      'Tên chỉ tiêu / Dự án',
      'Đơn vị tính',
      'Kế hoạch',
      'Thực hiện',
      'Số kế hoạch',
      'Số thực hiện',
      'Đơn vị phụ trách',
      'Văn bản giao',
      'Ghi chú',
      'Cập nhật lần cuối',
      'ID hệ thống',
      'Mã ĐV (unitId)',
      'Ngày tạo',
      'Người tạo',
    ],
    ...params.targets.map((tg) => [
      tg.orderIndex,
      TARGET_CATEGORY_META[tg.category]?.label ?? tg.category,
      TARGET_PERIOD_META[tg.periodType]?.label ?? 'Chỉ tiêu năm',
      tg.periodLabel || 'Năm 2026',
      tg.name,
      tg.unit,
      tg.planValue,
      tg.actualValue,
      tg.planNumeric,
      tg.actualNumeric,
      tg.leadUnit,
      tg.sourceDocument || '',
      tg.note,
      tg.updatedAtIso,
      tg.id,
      tg.unitId,
      tg.createdAtIso,
      tg.ownerId,
    ]),
  ];

  const logRows: Array<Array<string | number>> = [
    [
      'Thời gian',
      'Mã liên quan',
      'Loại thao tác',
      'Nội dung nhật ký',
      'Trạng thái',
      'Người thực hiện',
      'Đơn vị',
      'ID hệ thống',
      'Mã nhiệm vụ ID',
      'Mã ĐV (unitId)',
      'Người tạo',
    ],
    ...params.logs.slice(0, 300).map((l) => [
      l.createdAtIso,
      l.taskCode,
      l.actionType,
      l.summary,
      l.statusLabel,
      l.actorName,
      l.unitName,
      l.id,
      l.taskId,
      l.unitId,
      l.ownerId,
    ]),
  ];

  const unitRows: Array<Array<string | number>> = [
    [
      'STT',
      'Mã đơn vị',
      'Tên đơn vị',
      'Phân loại',
      'Cơ quan đầu mối',
      'Người đứng đầu',
      'Chức vụ',
      'Trạng thái',
      'Cập nhật lần cuối',
      'ID hệ thống',
      'Ngày tạo',
      'Người tạo',
    ],
    ...params.units.map((u) => [
      u.sortOrder,
      u.code,
      u.name,
      u.category === 'party_cell' ? 'Tổ chức Đảng' : 'Cấp xã',
      u.isFocalAgency ? 'Có' : 'Không',
      u.headName,
      u.headTitle,
      u.active ? 'Đang hoạt động' : 'Tạm ngưng',
      u.updatedAtIso,
      u.id,
      u.createdAtIso,
      u.ownerId,
    ]),
  ];

  return { taskRows, targetRows, logRows, unitRows };
}

/**
 * Decodes Google Sheets 2D row arrays back into strongly typed workspace entities.
 * Works seamlessly with both newly enriched sheets and legacy sheets (missing trailing IDs).
 */
export function decodeWorkspaceFromGoogleSheets(params: {
  taskRows?: unknown[][];
  targetRows?: unknown[][];
  logRows?: unknown[][];
  unitRows?: unknown[][];
}): WorkspaceDataset {
  const nowIso = new Date().toISOString();

  // 1. Units
  const units: UnitConfig[] = [];
  if (Array.isArray(params.unitRows) && params.unitRows.length > 1) {
    const h = makeHeaderIndex(params.unitRows[0]);
    for (let i = 1; i < params.unitRows.length; i++) {
      const row = params.unitRows[i];
      if (!Array.isArray(row)) continue;
      const name = cellToString(getCol(row, h, ['Tên đơn vị', 'name'], 2));
      const code = cellToString(getCol(row, h, ['Mã đơn vị', 'code'], 1));
      if (!name) continue;
      const id =
        cellToString(getCol(row, h, ['ID hệ thống', 'id'], 9)) ||
        `unit_sheet_${i}_${code.replace(/[^a-zA-Z0-9_-]/g, '') || 'u'}`;
      units.push({
        id,
        code: code || `DV-${String(i).padStart(2, '0')}`,
        name,
        category: parseUnitCategory(cellToString(getCol(row, h, ['Phân loại', 'category'], 3))),
        isFocalAgency: cellToBoolean(getCol(row, h, ['Cơ quan đầu mối', 'isFocalAgency'], 4), false),
        headName: cellToString(getCol(row, h, ['Người đứng đầu', 'headName'], 5)),
        headTitle: cellToString(getCol(row, h, ['Chức vụ', 'headTitle'], 6)),
        sortOrder: Math.max(1, Math.round(cellToNumber(getCol(row, h, ['STT', 'sortOrder'], 0), i))),
        active: cellToBoolean(getCol(row, h, ['Trạng thái', 'active'], 7), true),
        ownerId: cellToString(getCol(row, h, ['Người tạo', 'ownerId'], 11)) || 'sheets',
        createdAtIso: cellToString(getCol(row, h, ['Ngày tạo', 'createdAtIso'], 10)) || nowIso,
        updatedAtIso: cellToString(getCol(row, h, ['Cập nhật lần cuối', 'updatedAtIso'], 8)) || nowIso,
      });
    }
    units.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'vi'));
  }

  const unitIdByName = new Map<string, UnitConfig>();
  for (const u of units) {
    unitIdByName.set(u.name.toLowerCase(), u);
  }

  // 2. Tasks
  const tasks: TaskItem[] = [];
  if (Array.isArray(params.taskRows) && params.taskRows.length > 1) {
    const h = makeHeaderIndex(params.taskRows[0]);
    for (let i = 1; i < params.taskRows.length; i++) {
      const row = params.taskRows[i];
      if (!Array.isArray(row)) continue;
      const code = cellToString(getCol(row, h, ['Mã NV', 'code'], 0));
      const title = cellToString(getCol(row, h, ['Nội dung nhiệm vụ', 'title'], 1));
      if (!code && !title) continue;
      const leadUnit = cellToString(getCol(row, h, ['Đơn vị chủ trì', 'leadUnit'], 5));
      const matchedUnit = leadUnit ? unitIdByName.get(leadUnit.toLowerCase()) : undefined;
      const rawUnitId = cellToString(getCol(row, h, ['Mã ĐV (unitId)', 'unitId'], 19));
      const id =
        cellToString(getCol(row, h, ['ID hệ thống', 'id'], 18)) ||
        `task_sheet_${i}_${code.replace(/[^a-zA-Z0-9_-]/g, '') || 't'}`;
      const status = parseTaskStatus(cellToString(getCol(row, h, ['Trạng thái', 'status'], 14)));
      const rawProgress = Math.round(cellToNumber(getCol(row, h, ['Tiến độ (%)', 'progress'], 15), 0));
      const progress = Math.max(0, Math.min(100, status === 'completed' ? 100 : rawProgress));
      const updatedAtIso =
        cellToString(getCol(row, h, ['Cập nhật lần cuối', 'updatedAtIso'], 17)) || nowIso;

      tasks.push({
        id,
        code: code || `NV-${String(i).padStart(3, '0')}`,
        title: title || '(Chưa nhập nội dung)',
        source: cellToString(getCol(row, h, ['Nguồn giao', 'source'], 2)),
        documentRef: cellToString(getCol(row, h, ['Số văn bản', 'documentRef'], 3)),
        attachmentName: cellToString(getCol(row, h, ['Tệp đính kèm', 'attachmentName'], 21)),
        field: cellToString(getCol(row, h, ['Lĩnh vực', 'field'], 4)),
        unitId: rawUnitId || matchedUnit?.id || '',
        leadUnit,
        unitCategory: parseUnitCategory(
          cellToString(getCol(row, h, ['Phân loại ĐV', 'unitCategory'], 6)) ||
            (matchedUnit?.category ?? 'commune')
        ),
        assigneeUid: cellToString(getCol(row, h, ['UID phụ trách', 'assigneeUid'], 20)),
        assigneeName: cellToString(getCol(row, h, ['Cán bộ phụ trách', 'assigneeName'], 7)),
        coordinatingUnits: cellToString(getCol(row, h, ['Đơn vị phối hợp', 'coordinatingUnits'], 8)),
        focalAgency: cellToString(getCol(row, h, ['Cơ quan đầu mối', 'focalAgency'], 9)),
        primaryLeader: cellToString(getCol(row, h, ['Lãnh đạo chỉ đạo', 'primaryLeader'], 10)),
        leaderRole:
          cellToString(getCol(row, h, ['Vai trò chỉ đạo', 'leaderRole'], 22)) ||
          'Chỉ đạo trực tiếp',
        secondaryLeaders: cellToString(getCol(row, h, ['Lãnh đạo phối hợp', 'secondaryLeaders'], 23)),
        weight: parseTaskWeight(getCol(row, h, ['Mức độ', 'weight'], 11)),
        deadline: cellToString(getCol(row, h, ['Hạn xử lý', 'deadline'], 12)),
        completedDate: cellToString(getCol(row, h, ['Ngày hoàn thành', 'completedDate'], 13)),
        status,
        progress,
        resultSummary: cellToString(getCol(row, h, ['Kết quả thực hiện', 'resultSummary'], 16)),
        ownerId: cellToString(getCol(row, h, ['Người tạo', 'ownerId'], 25)) || 'sheets',
        createdAtIso: cellToString(getCol(row, h, ['Ngày tạo', 'createdAtIso'], 24)) || updatedAtIso,
        updatedAtIso,
      });
    }
  }

  // 3. Targets
  const targets: TargetItem[] = [];
  if (Array.isArray(params.targetRows) && params.targetRows.length > 1) {
    const h = makeHeaderIndex(params.targetRows[0]);
    for (let i = 1; i < params.targetRows.length; i++) {
      const row = params.targetRows[i];
      if (!Array.isArray(row)) continue;
      const name = cellToString(getCol(row, h, ['Tên chỉ tiêu / Dự án', 'name'], 4));
      if (!name) continue;
      const leadUnit = cellToString(getCol(row, h, ['Đơn vị phụ trách', 'leadUnit'], 10));
      const matchedUnit = leadUnit ? unitIdByName.get(leadUnit.toLowerCase()) : undefined;
      const rawUnitId = cellToString(getCol(row, h, ['Mã ĐV (unitId)', 'unitId'], 15));
      const id =
        cellToString(getCol(row, h, ['ID hệ thống', 'id'], 14)) || `tg_sheet_${i}`;
      const updatedAtIso =
        cellToString(getCol(row, h, ['Cập nhật lần cuối', 'updatedAtIso'], 13)) || nowIso;

      targets.push({
        id,
        category: parseTargetCategory(
          cellToString(getCol(row, h, ['Nhóm chỉ tiêu', 'category'], 1))
        ),
        periodType: parseTargetPeriodType(
          cellToString(getCol(row, h, ['Kỳ chỉ tiêu', 'periodType'], 2))
        ),
        periodLabel:
          cellToString(getCol(row, h, ['Mốc kỳ / năm', 'periodLabel'], 3)) || 'Năm 2026',
        sourceDocument: cellToString(getCol(row, h, ['Văn bản giao', 'sourceDocument'], 11)),
        orderIndex: Math.max(
          1,
          Math.round(cellToNumber(getCol(row, h, ['STT', 'orderIndex'], 0), i))
        ),
        name,
        unit: cellToString(getCol(row, h, ['Đơn vị tính', 'unit'], 5)),
        planValue: cellToString(getCol(row, h, ['Kế hoạch', 'planValue'], 6)),
        actualValue: cellToString(getCol(row, h, ['Thực hiện', 'actualValue'], 7)),
        planNumeric: Math.max(0, cellToNumber(getCol(row, h, ['Số kế hoạch', 'planNumeric'], 8), 0)),
        actualNumeric: Math.max(
          0,
          cellToNumber(getCol(row, h, ['Số thực hiện', 'actualNumeric'], 9), 0)
        ),
        unitId: rawUnitId || matchedUnit?.id || '',
        leadUnit,
        note: cellToString(getCol(row, h, ['Ghi chú', 'note'], 12)),
        ownerId: cellToString(getCol(row, h, ['Người tạo', 'ownerId'], 17)) || 'sheets',
        createdAtIso: cellToString(getCol(row, h, ['Ngày tạo', 'createdAtIso'], 16)) || updatedAtIso,
        updatedAtIso,
      });
    }
  }

  // 4. Logs
  const logs: ActivityLogItem[] = [];
  if (Array.isArray(params.logRows) && params.logRows.length > 1) {
    const h = makeHeaderIndex(params.logRows[0]);
    for (let i = 1; i < params.logRows.length; i++) {
      const row = params.logRows[i];
      if (!Array.isArray(row)) continue;
      const summary = cellToString(getCol(row, h, ['Nội dung nhật ký', 'summary'], 3));
      if (!summary) continue;
      const id =
        cellToString(getCol(row, h, ['ID hệ thống', 'id'], 7)) || `log_sheet_${i}`;
      logs.push({
        id,
        taskId: cellToString(getCol(row, h, ['Mã nhiệm vụ ID', 'taskId'], 8)),
        taskCode: cellToString(getCol(row, h, ['Mã liên quan', 'taskCode'], 1)),
        actionType: parseActionType(cellToString(getCol(row, h, ['Loại thao tác', 'actionType'], 2))),
        summary,
        statusLabel: cellToString(getCol(row, h, ['Trạng thái', 'statusLabel'], 4)),
        actorName: cellToString(getCol(row, h, ['Người thực hiện', 'actorName'], 5)),
        unitId: cellToString(getCol(row, h, ['Mã ĐV (unitId)', 'unitId'], 9)),
        unitName: cellToString(getCol(row, h, ['Đơn vị', 'unitName'], 6)),
        ownerId: cellToString(getCol(row, h, ['Người tạo', 'ownerId'], 10)) || 'sheets',
        createdAtIso: cellToString(getCol(row, h, ['Thời gian', 'createdAtIso'], 0)) || nowIso,
      });
    }
  }

  return { units, tasks, targets, logs };
}

/**
 * Validates and parses a Google Drive workspace JSON snapshot back into typed entities.
 */
export function parseDriveWorkspaceSnapshot(raw: unknown): WorkspaceDataset & {
  exportedAtIso: string;
  exportedBy: string;
} {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Tệp JSON trên Google Drive không đúng cấu trúc dữ liệu hệ thống.');
  }
  const obj = raw as Record<string, unknown>;
  const hasAnyArray =
    Array.isArray(obj.units) ||
    Array.isArray(obj.tasks) ||
    Array.isArray(obj.targets) ||
    Array.isArray(obj.logs);

  if (!hasAnyArray) {
    throw new Error(
      'Tệp JSON trên Google Drive không chứa bảng dữ liệu hợp lệ (units, tasks, targets, logs).'
    );
  }

  const nowIso = new Date().toISOString();

  const units: UnitConfig[] = Array.isArray(obj.units)
    ? obj.units
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((u, idx) => ({
          id: cellToString(u.id) || `unit_drv_${idx + 1}`,
          code: cellToString(u.code) || `DV-${idx + 1}`,
          name: cellToString(u.name),
          category: parseUnitCategory(cellToString(u.category)),
          isFocalAgency: Boolean(u.isFocalAgency),
          headName: cellToString(u.headName),
          headTitle: cellToString(u.headTitle),
          sortOrder: Math.max(1, Math.round(cellToNumber(u.sortOrder, idx + 1))),
          active: u.active !== false,
          ownerId: cellToString(u.ownerId) || 'drive',
          createdAtIso: cellToString(u.createdAtIso) || nowIso,
          updatedAtIso: cellToString(u.updatedAtIso) || nowIso,
        }))
        .filter((u) => u.name.length > 0)
    : [];

  const tasks: TaskItem[] = Array.isArray(obj.tasks)
    ? obj.tasks
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((t, idx) => ({
          id: cellToString(t.id) || `task_drv_${idx + 1}`,
          code: cellToString(t.code) || `NV-${idx + 1}`,
          title: cellToString(t.title),
          source: cellToString(t.source),
          documentRef: cellToString(t.documentRef),
          attachmentName: cellToString(t.attachmentName),
          field: cellToString(t.field),
          unitId: cellToString(t.unitId),
          leadUnit: cellToString(t.leadUnit),
          unitCategory: parseUnitCategory(cellToString(t.unitCategory)),
          assigneeUid: cellToString(t.assigneeUid),
          assigneeName: cellToString(t.assigneeName),
          coordinatingUnits: cellToString(t.coordinatingUnits),
          focalAgency: cellToString(t.focalAgency),
          primaryLeader: cellToString(t.primaryLeader),
          leaderRole: cellToString(t.leaderRole) || 'Chỉ đạo trực tiếp',
          secondaryLeaders: cellToString(t.secondaryLeaders),
          weight: parseTaskWeight(t.weight),
          deadline: cellToString(t.deadline),
          completedDate: cellToString(t.completedDate),
          status: parseTaskStatus(cellToString(t.status)),
          progress: Math.max(0, Math.min(100, Math.round(cellToNumber(t.progress, 0)))),
          resultSummary: cellToString(t.resultSummary),
          ownerId: cellToString(t.ownerId) || 'drive',
          createdAtIso: cellToString(t.createdAtIso) || nowIso,
          updatedAtIso: cellToString(t.updatedAtIso) || nowIso,
        }))
        .filter((t) => t.title.length > 0 || t.code.length > 0)
    : [];

  const targets: TargetItem[] = Array.isArray(obj.targets)
    ? obj.targets
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((tg, idx) => ({
          id: cellToString(tg.id) || `tg_drv_${idx + 1}`,
          category: parseTargetCategory(cellToString(tg.category)),
          periodType: parseTargetPeriodType(cellToString(tg.periodType)),
          periodLabel: cellToString(tg.periodLabel) || 'Năm 2026',
          sourceDocument: cellToString(tg.sourceDocument),
          orderIndex: Math.max(1, Math.round(cellToNumber(tg.orderIndex, idx + 1))),
          name: cellToString(tg.name),
          unit: cellToString(tg.unit),
          planValue: cellToString(tg.planValue),
          actualValue: cellToString(tg.actualValue),
          planNumeric: Math.max(0, cellToNumber(tg.planNumeric, 0)),
          actualNumeric: Math.max(0, cellToNumber(tg.actualNumeric, 0)),
          unitId: cellToString(tg.unitId),
          leadUnit: cellToString(tg.leadUnit),
          note: cellToString(tg.note),
          ownerId: cellToString(tg.ownerId) || 'drive',
          createdAtIso: cellToString(tg.createdAtIso) || nowIso,
          updatedAtIso: cellToString(tg.updatedAtIso) || nowIso,
        }))
        .filter((tg) => tg.name.length > 0)
    : [];

  const logs: ActivityLogItem[] = Array.isArray(obj.logs)
    ? obj.logs
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((l, idx) => ({
          id: cellToString(l.id) || `log_drv_${idx + 1}`,
          taskId: cellToString(l.taskId),
          taskCode: cellToString(l.taskCode),
          actionType: parseActionType(cellToString(l.actionType)),
          summary: cellToString(l.summary),
          statusLabel: cellToString(l.statusLabel),
          actorName: cellToString(l.actorName),
          unitId: cellToString(l.unitId),
          unitName: cellToString(l.unitName),
          ownerId: cellToString(l.ownerId) || 'drive',
          createdAtIso: cellToString(l.createdAtIso) || nowIso,
        }))
        .filter((l) => l.summary.length > 0)
    : [];

  return {
    units,
    tasks,
    targets,
    logs,
    exportedAtIso: cellToString(obj.exportedAtIso) || nowIso,
    exportedBy: cellToString(obj.exportedBy) || '',
  };
}
