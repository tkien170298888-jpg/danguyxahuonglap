import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeQuickDeadlineIso,
  describeDeadlineDelta,
  resolveTaskCodePrefix,
  suggestNextTaskCode,
} from './taskFormHelpers.ts';

test('resolveTaskCodePrefix and suggestNextTaskCode compute clean sequential codes per source', () => {
  assert.equal(resolveTaskCodePrefix('Ban Thường vụ Đảng ủy'), 'NV-BTV');
  assert.equal(resolveTaskCodePrefix('Thường trực Đảng ủy'), 'NV-TT');
  assert.equal(resolveTaskCodePrefix('Ban Thường vụ Tỉnh ủy'), 'NV-BTVTU');
  assert.equal(resolveTaskCodePrefix('Nguồn khác'), 'NV-DU');

  assert.equal(suggestNextTaskCode('Ban Thường vụ Đảng ủy', []), 'NV-BTV-01');
  assert.equal(
    suggestNextTaskCode('Ban Thường vụ Đảng ủy', [
      'NV-BTV-01',
      'NV-BTV-09',
      'NV-BTV-12',
      'NV-TT-25',
    ]),
    'NV-BTV-13'
  );
  assert.equal(
    suggestNextTaskCode('Thường trực Đảng ủy', ['nv-tt-03', 'NV-TT-07']),
    'NV-TT-08'
  );
});

test('computeQuickDeadlineIso computes +3d, +7d, +15d, and end-of-month dates accurately', () => {
  assert.equal(computeQuickDeadlineIso('2026-12-14', '3d'), '2026-12-17');
  assert.equal(computeQuickDeadlineIso('2026-12-14', '7d'), '2026-12-21');
  assert.equal(computeQuickDeadlineIso('2026-12-14', '15d'), '2026-12-29');
  assert.equal(computeQuickDeadlineIso('2026-12-14', 'eom'), '2026-12-31');
  // When already on last day of month, jumps to end of next month
  assert.equal(computeQuickDeadlineIso('2026-01-31', 'eom'), '2026-02-28');
  assert.equal(computeQuickDeadlineIso('2026-12-31', 'eom'), '2027-01-31');
});

test('describeDeadlineDelta categorizes overdue, due soon, normal, and empty deadlines', () => {
  assert.deepEqual(describeDeadlineDelta('', '2026-12-14'), {
    label: 'Chưa thiết lập hạn hoàn thành',
    tone: 'none',
    daysRemaining: null,
  });
  assert.deepEqual(describeDeadlineDelta('2026-12-12', '2026-12-14'), {
    label: 'Đã quá hạn 2 ngày',
    tone: 'overdue',
    daysRemaining: -2,
  });
  assert.deepEqual(describeDeadlineDelta('2026-12-14', '2026-12-14'), {
    label: 'Hạn cuối là hôm nay',
    tone: 'soon',
    daysRemaining: 0,
  });
  assert.deepEqual(describeDeadlineDelta('2026-12-17', '2026-12-14'), {
    label: 'Còn 3 ngày (Sắp đến hạn)',
    tone: 'soon',
    daysRemaining: 3,
  });
  assert.deepEqual(describeDeadlineDelta('2026-12-24', '2026-12-14'), {
    label: 'Còn 10 ngày để thực hiện',
    tone: 'normal',
    daysRemaining: 10,
  });
});
