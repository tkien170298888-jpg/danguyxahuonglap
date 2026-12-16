import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decodeWorkspaceFromGoogleSheets,
  encodeWorkspaceToGoogleSheets,
  parseDriveWorkspaceSnapshot,
} from './sheetsCodec.ts';
import type { ActivityLogItem, TargetItem, TaskItem, UnitConfig } from '../types/domain.ts';

const SAMPLE_UNITS: UnitConfig[] = [
  {
    id: 'unit_vpdu',
    code: 'VPDU',
    name: 'Văn phòng Đảng ủy',
    category: 'commune',
    isFocalAgency: true,
    headName: 'Nguyễn Văn A',
    headTitle: 'Chánh Văn phòng',
    sortOrder: 1,
    active: true,
    ownerId: 'uid_admin',
    createdAtIso: '2026-01-01T00:00:00.000Z',
    updatedAtIso: '2026-02-01T00:00:00.000Z',
  },
  {
    id: 'unit_cb1',
    code: 'CB-TRANG',
    name: 'Chi bộ thôn Trăng - Tà Puồng',
    category: 'party_cell',
    isFocalAgency: false,
    headName: 'Hồ Văn B',
    headTitle: 'Bí thư Chi bộ',
    sortOrder: 2,
    active: true,
    ownerId: 'uid_admin',
    createdAtIso: '2026-01-02T00:00:00.000Z',
    updatedAtIso: '2026-02-02T00:00:00.000Z',
  },
];

const SAMPLE_TASKS: TaskItem[] = [
  {
    id: 'task_101',
    code: 'NV-2026-01',
    title: 'Xây dựng kế hoạch chuyển đổi số quý II',
    source: 'Công văn Ban Thường vụ Đảng ủy',
    documentRef: 'CV 42-CV/ĐU',
    attachmentName: 'cv-42.pdf',
    field: 'Chuyển đổi số',
    unitId: 'unit_vpdu',
    leadUnit: 'Văn phòng Đảng ủy',
    unitCategory: 'commune',
    assigneeUid: 'uid_cb1',
    assigneeName: 'Trần Thị C',
    coordinatingUnits: 'Ban Xây dựng Đảng',
    focalAgency: 'Văn phòng Đảng ủy',
    primaryLeader: 'Đ/c Bí thư Đảng ủy',
    leaderRole: 'Chỉ đạo trực tiếp',
    secondaryLeaders: 'Đ/c Phó Bí thư Thường trực',
    weight: 2,
    deadline: '2026-04-15',
    completedDate: '',
    status: 'in_progress',
    progress: 65,
    resultSummary: 'Đã hoàn thành dự thảo lần 1',
    ownerId: 'uid_admin',
    createdAtIso: '2026-03-01T08:00:00.000Z',
    updatedAtIso: '2026-03-20T09:30:00.000Z',
  },
];

const SAMPLE_TARGETS: TargetItem[] = [
  {
    id: 'tg_201',
    category: 'kt_xh',
    periodType: 'annual',
    periodLabel: 'Năm 2026',
    sourceDocument: 'NQ 01-NQ/ĐU',
    orderIndex: 1,
    name: 'Tỷ lệ hộ nghèo giảm cuối năm',
    unit: '%',
    planValue: '5%',
    actualValue: '3.5%',
    planNumeric: 5,
    actualNumeric: 3.5,
    unitId: 'unit_vpdu',
    leadUnit: 'Văn phòng Đảng ủy',
    note: 'Đang rà soát đợt 2',
    ownerId: 'uid_admin',
    createdAtIso: '2026-01-10T00:00:00.000Z',
    updatedAtIso: '2026-03-25T10:00:00.000Z',
  },
];

const SAMPLE_LOGS: ActivityLogItem[] = [
  {
    id: 'log_301',
    taskId: 'task_101',
    taskCode: 'NV-2026-01',
    actionType: 'update',
    summary: 'Cập nhật tiến độ đạt 65%.',
    statusLabel: 'Đang thực hiện · 65%',
    actorName: 'Trần Thị C',
    unitId: 'unit_vpdu',
    unitName: 'Văn phòng Đảng ủy',
    ownerId: 'uid_cb1',
    createdAtIso: '2026-03-20T09:30:00.000Z',
  },
];

test('encodeWorkspaceToGoogleSheets & decodeWorkspaceFromGoogleSheets round-trip losslessly', () => {
  const encoded = encodeWorkspaceToGoogleSheets({
    units: SAMPLE_UNITS,
    tasks: SAMPLE_TASKS,
    targets: SAMPLE_TARGETS,
    logs: SAMPLE_LOGS,
  });

  const decoded = decodeWorkspaceFromGoogleSheets({
    unitRows: encoded.unitRows,
    taskRows: encoded.taskRows,
    targetRows: encoded.targetRows,
    logRows: encoded.logRows,
  });

  assert.equal(decoded.units.length, 2);
  assert.equal(decoded.units[0].id, 'unit_vpdu');
  assert.equal(decoded.units[0].isFocalAgency, true);
  assert.equal(decoded.units[1].category, 'party_cell');

  assert.equal(decoded.tasks.length, 1);
  assert.equal(decoded.tasks[0].id, 'task_101');
  assert.equal(decoded.tasks[0].code, 'NV-2026-01');
  assert.equal(decoded.tasks[0].unitId, 'unit_vpdu');
  assert.equal(decoded.tasks[0].assigneeUid, 'uid_cb1');
  assert.equal(decoded.tasks[0].progress, 65);
  assert.equal(decoded.tasks[0].weight, 2);
  assert.equal(decoded.tasks[0].secondaryLeaders, 'Đ/c Phó Bí thư Thường trực');

  assert.equal(decoded.targets.length, 1);
  assert.equal(decoded.targets[0].id, 'tg_201');
  assert.equal(decoded.targets[0].category, 'kt_xh');
  assert.equal(decoded.targets[0].periodType, 'annual');
  assert.equal(decoded.targets[0].planNumeric, 5);
  assert.equal(decoded.targets[0].actualNumeric, 3.5);

  assert.equal(decoded.logs.length, 1);
  assert.equal(decoded.logs[0].id, 'log_301');
  assert.equal(decoded.logs[0].taskCode, 'NV-2026-01');
  assert.equal(decoded.logs[0].actionType, 'update');
});

test('decodeWorkspaceFromGoogleSheets handles legacy sheets missing trailing system IDs', () => {
  const encodedUnits = encodeWorkspaceToGoogleSheets({
    units: SAMPLE_UNITS,
    tasks: [],
    targets: [],
    logs: [],
  }).unitRows;

  const decoded = decodeWorkspaceFromGoogleSheets({
    unitRows: encodedUnits,
    taskRows: [
      ['Mã NV', 'Nội dung nhiệm vụ', 'Đơn vị chủ trì', 'Trạng thái', 'Tiến độ (%)', 'Hạn xử lý'],
      ['NV-LEGACY-1', 'Báo cáo tổng kết quý I', 'Văn phòng Đảng ủy', 'Đã hoàn thành', 100, '2026-03-30'],
    ],
    targetRows: [
      ['Nhóm chỉ tiêu', 'Tên chỉ tiêu / Dự án', 'Đơn vị tính', 'Số kế hoạch', 'Số thực hiện', 'Đơn vị phụ trách'],
      ['Kinh tế - Xã hội', 'Thu ngân sách xã', 'Tỷ đồng', 12, 9.5, 'Văn phòng Đảng ủy'],
    ],
  });

  assert.equal(decoded.tasks.length, 1);
  assert.equal(decoded.tasks[0].code, 'NV-LEGACY-1');
  assert.equal(decoded.tasks[0].unitId, 'unit_vpdu');
  assert.equal(decoded.tasks[0].status, 'completed');
  assert.equal(decoded.tasks[0].progress, 100);

  assert.equal(decoded.targets.length, 1);
  assert.equal(decoded.targets[0].unitId, 'unit_vpdu');
  assert.equal(decoded.targets[0].planNumeric, 12);
  assert.equal(decoded.targets[0].actualNumeric, 9.5);
});

test('parseDriveWorkspaceSnapshot validates Drive JSON payloads and rejects invalid data', () => {
  const parsed = parseDriveWorkspaceSnapshot({
    exportedAtIso: '2026-04-01T10:00:00.000Z',
    exportedBy: 'admin@example.com',
    units: SAMPLE_UNITS,
    tasks: SAMPLE_TASKS,
    targets: SAMPLE_TARGETS,
    logs: SAMPLE_LOGS,
  });

  assert.equal(parsed.units.length, 2);
  assert.equal(parsed.tasks.length, 1);
  assert.equal(parsed.targets.length, 1);
  assert.equal(parsed.logs.length, 1);
  assert.equal(parsed.exportedBy, 'admin@example.com');

  assert.throws(() => parseDriveWorkspaceSnapshot('not-an-object'));
  assert.throws(() => parseDriveWorkspaceSnapshot({ foo: 'bar' }));
});
