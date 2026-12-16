import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAnalyticsChartData,
  buildCompletionTrendSeries,
  computeBreakdown,
  computeKpiSummary,
  computeMonthlyBuckets,
  computeTargetRate,
  computeUnitRankings,
  filterAndSortTasks,
  getDerivedTaskStatus,
  isCompletedLate,
  normalizeEmailToInviteId,
  truncateChartLabel,
  validateTaskInput,
  validateUnitInput,
  validateUserDirectoryInput,
} from './taskLogic';
import { INITIAL_TASK_FILTERS, TaskItem, UnitConfig } from '../types/domain';

const REF_DATE = '2026-12-09';

function makeTask(overrides: Partial<TaskItem>): TaskItem {
  return {
    id: 't-1',
    code: 'NV-BTV-01',
    title: 'Nhiệm vụ mẫu',
    source: 'Ban Thường vụ Đảng ủy',
    documentRef: '248-CV/ĐU 29/10/2026',
    attachmentName: '',
    field: 'Kinh tế - xã hội',
    unitId: '',
    leadUnit: 'Ủy ban nhân dân xã',
    unitCategory: 'commune',
    assigneeUid: '',
    assigneeName: '',
    coordinatingUnits: '',
    focalAgency: 'Văn phòng Đảng ủy',
    primaryLeader: 'Bí thư Đảng ủy',
    leaderRole: 'Chỉ đạo trực tiếp',
    secondaryLeaders: '',
    weight: 1,
    deadline: '2026-12-20',
    completedDate: '',
    status: 'in_progress',
    progress: 30,
    resultSummary: '',
    ownerId: 'u-1',
    createdAtIso: '2026-12-01T08:00:00.000Z',
    updatedAtIso: '2026-12-08T08:00:00.000Z',
    ...overrides,
  };
}

test('getDerivedTaskStatus accurately classifies overdue, due_soon, on_track, and completed', () => {
  assert.equal(getDerivedTaskStatus({ status: 'in_progress', deadline: '2026-12-05' }, REF_DATE), 'overdue');
  assert.equal(getDerivedTaskStatus({ status: 'in_progress', deadline: '2026-12-09' }, REF_DATE), 'due_soon');
  assert.equal(getDerivedTaskStatus({ status: 'in_progress', deadline: '2026-12-16' }, REF_DATE), 'due_soon');
  assert.equal(getDerivedTaskStatus({ status: 'in_progress', deadline: '2026-12-17' }, REF_DATE), 'on_track');
  assert.equal(getDerivedTaskStatus({ status: 'in_progress', deadline: '' }, REF_DATE), 'on_track');
  assert.equal(getDerivedTaskStatus({ status: 'completed', deadline: '2026-12-01' }, REF_DATE), 'completed');
});

test('isCompletedLate detects late completion vs on-time completion', () => {
  assert.equal(isCompletedLate({ status: 'completed', deadline: '2026-12-05', completedDate: '2026-12-08' }), true);
  assert.equal(isCompletedLate({ status: 'completed', deadline: '2026-12-05', completedDate: '2026-12-05' }), false);
  assert.equal(isCompletedLate({ status: 'in_progress', deadline: '2026-12-05', completedDate: '' }), false);
});

test('computeKpiSummary aggregates urgent, completionRate, and nearestDeadline accurately', () => {
  const tasks: TaskItem[] = [
    makeTask({ id: '1', deadline: '2026-12-04', status: 'in_progress' }), // overdue
    makeTask({ id: '2', deadline: '2026-12-12', status: 'in_progress', resultSummary: 'Đang tổng hợp' }), // due_soon
    makeTask({ id: '3', deadline: '2026-12-12', status: 'in_progress' }), // due_soon (same nearest)
    makeTask({ id: '4', deadline: '2026-12-28', status: 'completed', completedDate: '2026-12-07', progress: 100 }), // completed
    makeTask({ id: '5', deadline: '', status: 'in_progress' }), // no deadline -> on_track
  ];

  const kpi = computeKpiSummary(tasks, REF_DATE);
  assert.equal(kpi.total, 5);
  assert.equal(kpi.overdue, 1);
  assert.equal(kpi.dueSoon, 2);
  assert.equal(kpi.urgent, 3);
  assert.equal(kpi.onTrack, 1);
  assert.equal(kpi.completed, 1);
  assert.equal(kpi.completionRate, 20);
  assert.equal(kpi.withResultCount, 1);
  assert.equal(kpi.noDeadlineCount, 1);
  assert.equal(kpi.nearestDeadline, '2026-12-12');
  assert.equal(kpi.nearestDeadlineCount, 2);
  assert.equal(kpi.nearestDaysRemaining, 3);
});

test('computeUnitRankings scores on-time units higher than late or overdue units', () => {
  const tasks: TaskItem[] = [
    makeTask({
      id: '1',
      leadUnit: 'Văn phòng Đảng ủy',
      status: 'completed',
      deadline: '2026-12-08',
      completedDate: '2026-12-07',
      progress: 100,
    }),
    makeTask({
      id: '2',
      leadUnit: 'Công an xã',
      status: 'completed',
      deadline: '2026-12-05',
      completedDate: '2026-12-08', // late
      progress: 100,
    }),
    makeTask({
      id: '3',
      leadUnit: 'Phòng Kinh tế',
      status: 'in_progress',
      deadline: '2026-12-01', // overdue
      progress: 20,
    }),
  ];

  const rankings = computeUnitRankings(tasks, 'commune', REF_DATE);
  assert.equal(rankings[0].unitName, 'Văn phòng Đảng ủy');
  assert.equal(rankings[0].score, 100);
  assert.equal(rankings[0].rank, 1);

  assert.equal(rankings[1].unitName, 'Công an xã');
  assert.equal(rankings[1].score, 75);
  assert.equal(rankings[1].completedLate, 1);
  assert.equal(rankings[1].rank, 2);

  assert.equal(rankings[2].unitName, 'Phòng Kinh tế');
  assert.equal(rankings[2].overdue, 1);
  assert.equal(rankings[2].score, 0);
});

test('computeMonthlyBuckets and computeBreakdown produce sorted accurate metrics', () => {
  const tasks: TaskItem[] = [
    makeTask({ id: '1', deadline: '2027-01-15', source: 'Ban Thường vụ Tỉnh ủy' }),
    makeTask({ id: '2', deadline: '2026-12-17', source: 'Ban Thường vụ Đảng ủy' }),
    makeTask({ id: '3', deadline: '2026-12-20', source: 'Ban Thường vụ Đảng ủy', status: 'completed', progress: 100 }),
  ];

  const buckets = computeMonthlyBuckets(tasks, REF_DATE);
  assert.equal(buckets.length, 2);
  assert.equal(buckets[0].monthKey, '2026-12');
  assert.equal(buckets[0].total, 2);
  assert.equal(buckets[0].completed, 1);
  assert.equal(buckets[1].monthKey, '2027-01');
  assert.equal(buckets[1].total, 1);

  const breakdown = computeBreakdown(tasks, 'source', REF_DATE, false);
  assert.equal(breakdown[0].label, 'Ban Thường vụ Đảng ủy');
  assert.equal(breakdown[0].total, 2);
  assert.equal(breakdown[0].completionRate, 50);
});

test('filterAndSortTasks filters by urgent status and search text', () => {
  const tasks: TaskItem[] = [
    makeTask({ id: '1', code: 'NV-01', title: 'Giải ngân vốn đầu tư công', deadline: '2026-12-03' }),
    makeTask({ id: '2', code: 'NV-02', title: 'Báo cáo định kỳ tháng 12', deadline: '2026-12-25' }),
  ];
  const urgentOnly = filterAndSortTasks(tasks, { ...INITIAL_TASK_FILTERS, status: 'urgent' }, REF_DATE);
  assert.equal(urgentOnly.length, 1);
  assert.equal(urgentOnly[0].code, 'NV-01');

  const byQuery = filterAndSortTasks(tasks, { ...INITIAL_TASK_FILTERS, search: 'định kỳ' }, REF_DATE);
  assert.equal(byQuery.length, 1);
  assert.equal(byQuery[0].code, 'NV-02');
});

test('validateTaskInput catches empty fields, invalid code characters, and out-of-range progress', () => {
  const invalid = validateTaskInput({
    code: 'NV lỗi dấu',
    title: 'ab',
    source: '',
    field: '',
    leadUnit: '',
    primaryLeader: '',
    deadline: 'not-a-date',
    completedDate: '',
    progress: 120,
    weight: 5,
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.code);
  assert.ok(invalid.errors.title);
  assert.ok(invalid.errors.source);
  assert.ok(invalid.errors.deadline);
  assert.ok(invalid.errors.progress);
  assert.ok(invalid.errors.weight);

  const valid = validateTaskInput({
    code: 'NV-BTV-09',
    title: 'Kiểm tra tiến độ công trình nước sạch thôn Tà Rùng',
    source: 'Ban Thường vụ Đảng ủy',
    field: 'Nước sạch',
    leadUnit: 'Ủy ban nhân dân xã',
    primaryLeader: 'Bí thư Đảng ủy',
    deadline: '2026-12-25',
    completedDate: '',
    progress: 40,
    weight: 2,
  });
  assert.equal(valid.valid, true);
  assert.equal(Object.keys(valid.errors).length, 0);
});

test('computeTargetRate handles qualitative and numeric indicators', () => {
  assert.equal(computeTargetRate({ planNumeric: 0, actualNumeric: 0 }), null);
  assert.equal(computeTargetRate({ planNumeric: 200, actualNumeric: 150 }), 75);
  assert.equal(computeTargetRate({ planNumeric: 10, actualNumeric: 12 }), 120);
});

test('truncateChartLabel preserves short labels and truncates long Vietnamese labels cleanly', () => {
  assert.equal(truncateChartLabel('UBND xã', 20), 'UBND xã');
  assert.equal(truncateChartLabel('  Văn phòng   Đảng ủy  ', 20), 'Văn phòng Đảng ủy');
  const longName = 'Chi bộ Trường PTDT bán trú, Tiểu học và THCS Hướng Lập';
  const truncated = truncateChartLabel(longName, 24);
  assert.ok(truncated.endsWith('…'));
  assert.ok(truncated.length <= 24);
});

test('buildAnalyticsChartData aggregates completion rate, status counts, and sorting for units and fields', () => {
  const tasks: TaskItem[] = [
    makeTask({
      id: 'u1',
      leadUnit: 'Ủy ban nhân dân xã',
      field: 'Đầu tư công',
      status: 'completed',
      completedDate: '2026-12-08',
    }),
    makeTask({
      id: 'u2',
      leadUnit: 'Ủy ban nhân dân xã',
      field: 'Đầu tư công',
      deadline: '2026-12-01', // overdue
    }),
    makeTask({
      id: 'u3',
      leadUnit: 'Ủy ban nhân dân xã',
      field: 'Chuyển đổi số',
      deadline: '2026-12-12', // due_soon
    }),
    makeTask({
      id: 'u4',
      leadUnit: 'Ban Xây dựng Đảng',
      field: 'Xây dựng Đảng',
      status: 'completed',
      completedDate: '2026-12-05',
    }),
    makeTask({
      id: 'u5',
      leadUnit: 'Chi bộ Trường PTDT bán trú, Tiểu học và THCS Hướng Lập',
      field: 'Văn hóa - Xã hội',
      deadline: '2026-12-28', // on_track
    }),
  ];

  const byRate = buildAnalyticsChartData(tasks, 'leadUnit', REF_DATE, 24, 'rate_desc');
  assert.equal(byRate.length, 3);
  assert.equal(byRate[0].fullLabel, 'Ban Xây dựng Đảng');
  assert.equal(byRate[0].completionRate, 100);
  assert.equal(byRate[0].summaryText, '1/1');

  assert.equal(byRate[1].fullLabel, 'Ủy ban nhân dân xã');
  assert.equal(byRate[1].completionRate, 33);
  assert.equal(byRate[1].overdue, 1);
  assert.equal(byRate[1].dueSoon, 1);
  assert.equal(byRate[1].completed, 1);
  assert.equal(byRate[1].summaryText, '1/3');

  assert.equal(byRate[2].completionRate, 0);
  assert.equal(byRate[2].onTrack, 1);
  assert.ok(byRate[2].shortLabel.endsWith('…'));

  const byTotal = buildAnalyticsChartData(tasks, 'leadUnit', REF_DATE, 24, 'total_desc');
  assert.equal(byTotal[0].fullLabel, 'Ủy ban nhân dân xã');
  assert.equal(byTotal[0].total, 3);

  const byField = buildAnalyticsChartData(tasks, 'field', REF_DATE, 18, 'rate_desc');
  assert.equal(byField.length, 4);
  assert.equal(byField[0].fullLabel, 'Xây dựng Đảng');
  assert.equal(byField[0].completionRate, 100);

  const empty = buildAnalyticsChartData([], 'field', REF_DATE);
  assert.deepEqual(empty, []);
});

test('normalizeEmailToInviteId creates deterministic lowercase document IDs', () => {
  assert.equal(normalizeEmailToInviteId('  CanBo.Xa@Gmail.com '), 'canbo_xa_gmail_com');
  assert.equal(normalizeEmailToInviteId('tkien170298888@gmail.com'), 'tkien170298888_gmail_com');
});

test('validateUnitInput and validateUserDirectoryInput enforce schema rules', () => {
  const badUnit = validateUnitInput({
    code: 'DV lỗi',
    name: 'A',
    headName: '',
    headTitle: '',
    sortOrder: 0,
  });
  assert.equal(badUnit.valid, false);
  assert.ok(badUnit.errors.code);
  assert.ok(badUnit.errors.name);
  assert.ok(badUnit.errors.sortOrder);

  const okUnit = validateUnitInput({
    code: 'DV-16',
    name: 'Trung tâm Văn hóa xã',
    headName: 'Nguyễn Văn B',
    headTitle: 'Giám đốc',
    sortOrder: 16,
  });
  assert.equal(okUnit.valid, true);

  const badUser = validateUserDirectoryInput({
    displayName: '',
    email: 'invalid-email',
    unitId: '',
    jobTitle: '',
    requireEmail: true,
  });
  assert.equal(badUser.valid, false);
  assert.ok(badUser.errors.displayName);
  assert.ok(badUser.errors.email);
  assert.ok(badUser.errors.unitId);
});

test('computeUnitRankings incorporates newly configured active UnitConfig entries', () => {
  const customUnits: UnitConfig[] = [
    {
      id: 'u_custom_1',
      code: 'DV-16',
      name: 'Trung tâm Dịch vụ Công ích xã',
      category: 'commune',
      isFocalAgency: false,
      headName: 'Trần Văn C',
      headTitle: 'Giám đốc',
      sortOrder: 1,
      active: true,
      ownerId: 'admin',
      createdAtIso: '2026-12-01T08:00:00.000Z',
      updatedAtIso: '2026-12-01T08:00:00.000Z',
    },
  ];
  const tasks: TaskItem[] = [
    makeTask({
      id: 't_custom',
      unitId: 'u_custom_1',
      leadUnit: 'Trung tâm Dịch vụ Công ích xã',
      status: 'completed',
      completedDate: '2026-12-05',
      deadline: '2026-12-10',
      progress: 100,
    }),
  ];
  const rankings = computeUnitRankings(tasks, 'commune', REF_DATE, customUnits);
  assert.equal(rankings.length, 1);
  assert.equal(rankings[0].unitName, 'Trung tâm Dịch vụ Công ích xã');
  assert.equal(rankings[0].score, 100);
});

test('buildCompletionTrendSeries computes continuous weekly buckets, cumulative rate, and late completions', () => {
  const tasks: TaskItem[] = [
    makeTask({
      id: 'w1',
      deadline: '2026-12-05', // W49 (30/11 - 06/12)
      status: 'in_progress',
    }),
    makeTask({
      id: 'w2',
      deadline: '2026-12-06', // W49
      status: 'completed',
      completedDate: '2026-12-04', // W49 on-time
      progress: 100,
    }),
    makeTask({
      id: 'w3',
      deadline: '2026-12-07', // W50 (07/12 - 13/12)
      status: 'completed',
      completedDate: '2026-12-08', // W50 late
      progress: 100,
    }),
    makeTask({
      id: 'w4',
      deadline: '2026-12-17', // W51 (14/12 - 20/12)
      status: 'in_progress',
    }),
  ];

  const weekly = buildCompletionTrendSeries(tasks, 'week', REF_DATE);
  assert.ok(weekly.length >= 6);

  const w49 = weekly.find((p) => p.startDateIso === '2026-11-30');
  const w50 = weekly.find((p) => p.startDateIso === '2026-12-07');
  const w51 = weekly.find((p) => p.startDateIso === '2026-12-14');

  assert.ok(w49);
  assert.equal(w49.dueCount, 2);
  assert.equal(w49.completedCount, 1);
  assert.equal(w49.completedOnTimeCount, 1);
  assert.equal(w49.completedLateCount, 0);
  assert.equal(w49.cumulativeRate, 50);

  assert.ok(w50);
  assert.equal(w50.isCurrentPeriod, true);
  assert.equal(w50.dueCount, 1);
  assert.equal(w50.completedCount, 1);
  assert.equal(w50.completedLateCount, 1);
  assert.equal(w50.cumulativeDue, 3);
  assert.equal(w50.cumulativeCompleted, 2);
  assert.equal(w50.cumulativeRate, 67);

  assert.ok(w51);
  assert.equal(w51.dueCount, 1);
  assert.equal(w51.completedCount, 0);
  assert.equal(w51.cumulativeRate, 50);
});

test('buildCompletionTrendSeries computes continuous monthly buckets across year boundary and empty state', () => {
  const tasks: TaskItem[] = [
    makeTask({
      id: 'm1',
      deadline: '2026-12-06',
      status: 'completed',
      completedDate: '2026-12-05',
      progress: 100,
    }),
    makeTask({
      id: 'm2',
      deadline: '2026-12-17',
      status: 'in_progress',
    }),
    makeTask({
      id: 'm3',
      deadline: '2027-01-15',
      status: 'in_progress',
    }),
  ];

  const monthly = buildCompletionTrendSeries(tasks, 'month', REF_DATE);
  assert.ok(monthly.length >= 5);

  const dec = monthly.find((p) => p.monthKey === '2026-12');
  const jan = monthly.find((p) => p.monthKey === '2027-01');

  assert.ok(dec);
  assert.equal(dec.isCurrentPeriod, true);
  assert.equal(dec.dueCount, 2);
  assert.equal(dec.completedCount, 1);
  assert.equal(dec.cumulativeRate, 50);
  assert.equal(dec.startDateIso, '2026-12-01');
  assert.equal(dec.endDateIso, '2026-12-31');

  assert.ok(jan);
  assert.equal(jan.dueCount, 1);
  assert.equal(jan.completedCount, 0);
  assert.equal(jan.cumulativeDue, 3);
  assert.equal(jan.cumulativeCompleted, 1);
  assert.equal(jan.cumulativeRate, 33);

  assert.deepEqual(buildCompletionTrendSeries([], 'week', REF_DATE), []);
  assert.deepEqual(buildCompletionTrendSeries([makeTask({ deadline: '', completedDate: '' })], 'month', REF_DATE), []);
});

