import { NavSection } from '../types/domain';
import { canAccessSection, RoleCapabilities } from './permissions';

export type MobileTabId = 'tong-quan' | 'danh-sach' | 'chi-tieu' | 'xep-hang' | 'nhat-ky' | 'them';

export interface MobileTabDescriptor {
  id: MobileTabId;
  label: string;
  targetSection?: NavSection;
  badgeCount?: number;
}

/**
 * Computes the primary bottom navigation bar items (4–5 tabs) tailored to the
 * current user's role capabilities, following standard mobile app thumb-zone conventions.
 */
export function buildMobileBottomTabs(
  capabilities: RoleCapabilities,
  urgentCount: number
): MobileTabDescriptor[] {
  const tabs: MobileTabDescriptor[] = [];

  if (canAccessSection('tong-quan', capabilities)) {
    tabs.push({
      id: 'tong-quan',
      label: 'Tổng quan',
      targetSection: 'tong-quan',
    });
  }

  if (canAccessSection('danh-sach', capabilities)) {
    tabs.push({
      id: 'danh-sach',
      label: 'Nhiệm vụ',
      targetSection: 'danh-sach',
      badgeCount: urgentCount > 0 ? urgentCount : undefined,
    });
  }

  if (canAccessSection('chi-tieu', capabilities)) {
    tabs.push({
      id: 'chi-tieu',
      label: 'Chỉ tiêu',
      targetSection: 'chi-tieu',
    });
  }

  if (canAccessSection('chi-so-xa', capabilities)) {
    tabs.push({
      id: 'xep-hang',
      label: 'Xếp hạng',
      targetSection: 'chi-so-xa',
    });
  } else if (canAccessSection('nhat-ky', capabilities)) {
    tabs.push({
      id: 'nhat-ky',
      label: 'Tài khoản',
      targetSection: 'nhat-ky',
    });
  }

  tabs.push({
    id: 'them',
    label: 'Thêm',
  });

  return tabs;
}

/**
 * Determines which bottom bar tab should display the active state for a given
 * active NavSection and sheet-open status.
 */
export function resolveActiveMobileTab(
  activeSection: NavSection,
  moreSheetOpen: boolean,
  hasRankingTab: boolean
): MobileTabId {
  if (moreSheetOpen) return 'them';
  if (activeSection === 'tong-quan') return 'tong-quan';
  if (activeSection === 'danh-sach') return 'danh-sach';
  if (activeSection === 'chi-tieu') return 'chi-tieu';
  if (activeSection === 'chi-so-xa' || activeSection === 'to-chuc-dang') {
    return hasRankingTab ? 'xep-hang' : 'them';
  }
  if (activeSection === 'nhat-ky' && !hasRankingTab) {
    return 'nhat-ky';
  }
  return 'them';
}

/**
 * Formats a compact numeric badge for mobile bottom tab icons (e.g. 99+).
 */
export function formatMobileBadge(count: number | undefined): string | null {
  if (!count || count <= 0 || !Number.isFinite(count)) return null;
  if (count > 99) return '99+';
  return String(Math.floor(count));
}
