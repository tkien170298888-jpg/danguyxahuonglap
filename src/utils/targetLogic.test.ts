import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTargetChartData,
  classifyTargetAttainment,
  collectAvailablePeriodLabels,
  computeTargetCategorySummaries,
  computeTargetPeriodCounts,
  filterAndSortTargets,
  filterTargetsByPeriod,
  normalizeCustomPeriodMilestone,
} from './targetLogic';
import { TargetItem } from '../types/domain';

function makeTarget(overrides: Partial<TargetItem>): TargetItem {
  return {
    id: 'tg-1',
    category: 'kt_xh',
    periodType: 'annual',
    periodLabel: 'Năm 2026',
    sourceDocument: '',
    orderIndex: 1,
    name: 'Chỉ tiêu mẫu',
    unit: '%',
    planValue: '100%',
    actualValue: '100%',
    planNumeric: 100,
    actualNumeric: 100,
    unitId: 'u-1',
    leadUnit: 'Phòng Kinh tế',
    note: '',
    ownerId: 'preview',
    createdAtIso: '2026-11-01T08:00:00.000Z',
    updatedAtIso: '2026-12-09T08:00:00.000Z',
    ...overrides,
  };
}

test('classifyTargetAttainment classifies achieved, on_track, behind, missing, and qualitative targets', () => {
  assert.equal(
    classifyTargetAttainment({ actualValue: '105', planNumeric: 100, actualNumeric: 105 }),
    'achieved'
  );
  assert.equal(
    classifyTargetAttainment({ actualValue: '80', planNumeric: 100, actualNumeric: 80 }),
    'on_track'
  );
  assert.equal(
    classifyTargetAttainment({ actualValue: '50', planNumeric: 100, actualNumeric: 50 }),
    'behind'
  );
  assert.equal(
    classifyTargetAttainment({ actualValue: '', planNumeric: 100, actualNumeric: 0 }),
    'missing'
  );
  assert.equal(
    classifyTargetAttainment({ actualValue: 'Đạt chuẩn', planNumeric: 0, actualNumeric: 0 }),
    'qualitative'
  );
});

test('computeTargetCategorySummaries rolls up all 4 categories accurately', () => {
  const targets: TargetItem[] = [
    makeTarget({ id: '1', category: 'kt_xh', planNumeric: 100, actualNumeric: 110, actualValue: '110' }),
    makeTarget({ id: '2', category: 'kt_xh', planNumeric: 100, actualNumeric: 80, actualValue: '80' }),
    makeTarget({ id: '3', category: 'kt_xh', planNumeric: 100, actualNumeric: 0, actualValue: '' }),
    makeTarget({ id: '4', category: 'nq_57', planNumeric: 80, actualNumeric: 80, actualValue: '80%' }),
  ];

  const summaries = computeTargetCategorySummaries(targets);
  assert.equal(summaries.length, 4);

  const ktxh = summaries.find((s) => s.category === 'kt_xh');
  assert.ok(ktxh);
  assert.equal(ktxh.total, 3);
  assert.equal(ktxh.reportedCount, 2);
  assert.equal(ktxh.missingCount, 1);
  assert.equal(ktxh.achievedCount, 1);
  assert.equal(ktxh.onTrackCount, 1);
  assert.equal(ktxh.achievementPct, 33);
  assert.equal(ktxh.averageRate, 63.3);

  const nq57 = summaries.find((s) => s.category === 'nq_57');
  assert.ok(nq57);
  assert.equal(nq57.achievedCount, 1);
  assert.equal(nq57.achievementPct, 100);
});

test('buildTargetChartData excludes qualitative targets and caps barValue at 130 while preserving actual rate', () => {
  const targets: TargetItem[] = [
    makeTarget({ id: '1', orderIndex: 2, name: 'Chỉ tiêu định lượng', planNumeric: 10, actualNumeric: 16, actualValue: '16' }),
    makeTarget({ id: '2', orderIndex: 1, name: 'Chỉ tiêu định tính', planNumeric: 0, actualNumeric: 0, actualValue: 'Đạt' }),
  ];

  const chart = buildTargetChartData(targets, 25);
  assert.equal(chart.length, 1);
  assert.equal(chart[0].rate, 160);
  assert.equal(chart[0].barValue, 130);
  assert.equal(chart[0].tier, 'achieved');
  assert.equal(chart[0].deltaLabel, 'Vượt +60,0%');
});

test('filterAndSortTargets filters by status/unit/search and sorts by rate or missing_first', () => {
  const targets: TargetItem[] = [
    makeTarget({ id: '1', orderIndex: 1, name: 'Đàn bò', leadUnit: 'Phòng Kinh tế', planNumeric: 100, actualNumeric: 105, actualValue: '105' }),
    makeTarget({ id: '2', orderIndex: 2, name: 'Gia cầm', leadUnit: 'Phòng Kinh tế', planNumeric: 100, actualNumeric: 60, actualValue: '60' }),
    makeTarget({ id: '3', orderIndex: 3, name: 'BHYT', leadUnit: 'Phòng Văn hóa – Xã hội', planNumeric: 100, actualNumeric: 0, actualValue: '' }),
  ];

  const onlyMissing = filterAndSortTargets(targets, {
    search: '',
    status: 'missing',
    leadUnit: '',
    sortBy: 'order_asc',
  });
  assert.equal(onlyMissing.length, 1);
  assert.equal(onlyMissing[0].id, '3');

  const missingFirst = filterAndSortTargets(targets, {
    search: '',
    status: 'all',
    leadUnit: '',
    sortBy: 'missing_first',
  });
  assert.deepEqual(missingFirst.map((t) => t.id), ['3', '2', '1']);

  const byUnit = filterAndSortTargets(targets, {
    search: 'bò',
    status: 'all',
    leadUnit: 'Phòng Kinh tế',
    sortBy: 'rate_desc',
  });
  assert.equal(byUnit.length, 1);
  assert.equal(byUnit[0].id, '1');
});

test('normalizeCustomPeriodMilestone formats flexible year and term milestone inputs cleanly', () => {
  assert.equal(normalizeCustomPeriodMilestone('annual', '2031'), 'Năm 2031');
  assert.equal(normalizeCustomPeriodMilestone('annual', 'Năm 2032'), 'Năm 2032');
  assert.equal(normalizeCustomPeriodMilestone('term', '2030-2035'), 'Nhiệm kỳ 2030-2035');
  assert.equal(normalizeCustomPeriodMilestone('term', '2030 – 2035'), 'Nhiệm kỳ 2030-2035');
  assert.equal(normalizeCustomPeriodMilestone('adhoc', '  Cao điểm Q1/2027  '), 'Cao điểm Q1/2027');
});

test('computeTargetPeriodCounts, filterTargetsByPeriod, and collectAvailablePeriodLabels handle term/annual/adhoc tiers', () => {
  const targets: TargetItem[] = [
    makeTarget({ id: 't1', category: 'kt_xh', periodType: 'term', periodLabel: 'Nhiệm kỳ 2025-2030' }),
    makeTarget({ id: 't2', category: 'kt_xh', periodType: 'annual', periodLabel: 'Năm 2026' }),
    makeTarget({ id: 't3', category: 'kt_xh', periodType: 'annual', periodLabel: 'Năm 2027' }),
    makeTarget({ id: 't4', category: 'nq_57', periodType: 'adhoc', periodLabel: 'Đợt cao điểm Q4/2026' }),
  ];

  const countsAll = computeTargetPeriodCounts(targets);
  assert.deepEqual(countsAll, { all: 4, term: 1, annual: 2, adhoc: 1 });

  const countsKtXh = computeTargetPeriodCounts(targets, 'kt_xh');
  assert.deepEqual(countsKtXh, { all: 3, term: 1, annual: 2, adhoc: 0 });

  assert.deepEqual(
    filterTargetsByPeriod(targets, 'annual', 'Năm 2027').map((t) => t.id),
    ['t3']
  );
  assert.deepEqual(
    filterTargetsByPeriod(targets, 'term').map((t) => t.id),
    ['t1']
  );

  const annualLabels = collectAvailablePeriodLabels(targets, 'annual', {
    term: ['Nhiệm kỳ 2030-2035'],
    annual: ['Năm 2031'],
    adhoc: [],
  });
  assert.ok(annualLabels.includes('Năm 2026'));
  assert.ok(annualLabels.includes('Năm 2031'));
  assert.ok(!annualLabels.includes('Nhiệm kỳ 2025-2030'));
});
