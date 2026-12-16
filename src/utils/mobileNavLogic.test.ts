import assert from 'node:assert/strict';
import test from 'node:test';
import { getRoleCapabilities } from './permissions';
import {
  buildMobileBottomTabs,
  formatMobileBadge,
  resolveActiveMobileTab,
} from './mobileNavLogic';

test('buildMobileBottomTabs produces 5 standard tabs for admin/leader/guest roles with urgent badge', () => {
  const adminCaps = getRoleCapabilities('admin', true, true);
  const tabs = buildMobileBottomTabs(adminCaps, 7);

  assert.deepEqual(
    tabs.map((t) => t.id),
    ['tong-quan', 'danh-sach', 'chi-tieu', 'xep-hang', 'them']
  );
  assert.equal(tabs[1].badgeCount, 7);
});

test('buildMobileBottomTabs adapts gracefully for locked accounts without inaccessible sections', () => {
  const lockedCaps = getRoleCapabilities('member', false, true);
  const tabs = buildMobileBottomTabs(lockedCaps, 5);

  assert.deepEqual(
    tabs.map((t) => t.id),
    ['nhat-ky', 'them']
  );
});

test('resolveActiveMobileTab highlights ranking tab for both commune and party cell views and more tab for config/logs', () => {
  assert.equal(resolveActiveMobileTab('tong-quan', false, true), 'tong-quan');
  assert.equal(resolveActiveMobileTab('danh-sach', false, true), 'danh-sach');
  assert.equal(resolveActiveMobileTab('chi-tieu', false, true), 'chi-tieu');
  assert.equal(resolveActiveMobileTab('chi-so-xa', false, true), 'xep-hang');
  assert.equal(resolveActiveMobileTab('to-chuc-dang', false, true), 'xep-hang');
  assert.equal(resolveActiveMobileTab('cau-hinh', false, true), 'them');
  assert.equal(resolveActiveMobileTab('nhat-ky', false, true), 'them');
  assert.equal(resolveActiveMobileTab('tong-quan', true, true), 'them');
});

test('formatMobileBadge caps large counts cleanly and ignores zero/negative values', () => {
  assert.equal(formatMobileBadge(0), null);
  assert.equal(formatMobileBadge(-3), null);
  assert.equal(formatMobileBadge(undefined), null);
  assert.equal(formatMobileBadge(12), '12');
  assert.equal(formatMobileBadge(99), '99');
  assert.equal(formatMobileBadge(145), '99+');
});
