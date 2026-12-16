import type { AuthAccountSession } from '../services/sheetAuthClient';
import { Calendar, LogIn, LogOut, MapPin, PanelLeftOpen, Plus } from 'lucide-react';
import { NavSection, TARGET_CATEGORY_META, TargetCategory } from '../types/domain';
import { formatVnDate } from '../utils/taskLogic';
import { RoleCapabilities } from '../utils/permissions';

interface TopBarProps {
  activeSection: NavSection;
  activeTargetCategory: TargetCategory;
  referenceDateIso: string;
  capabilities: RoleCapabilities;
  unitName?: string;
  user: AuthAccountSession | null;
  authLoading: boolean;
  desktopSidebarCollapsed: boolean;
  onExpandDesktopSidebar: () => void;
  onOpenMobileMenu: () => void;
  onOpenCreateTask: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
}

const SECTION_TITLES: Record<NavSection, { full: string; short: string; group: string }> = {
  'tong-quan': { full: 'Tổng quan tình hình nhiệm vụ', short: 'Tổng quan', group: 'Điều hành' },
  'danh-sach': { full: 'Danh sách nhiệm vụ', short: 'Nhiệm vụ', group: 'Điều hành' },
  'chi-so-xa': { full: 'Chỉ số hoàn thành cấp xã', short: 'Chỉ số cấp xã', group: 'Đánh giá' },
  'to-chuc-dang': {
    full: 'Chỉ số tổ chức cơ sở Đảng',
    short: 'Tổ chức Đảng',
    group: 'Đánh giá',
  },
  'chi-tieu': { full: 'Chỉ tiêu phát triển', short: 'Chỉ tiêu', group: 'Đánh giá' },
  'cau-hinh': { full: 'Cấu hình Đơn vị & Người dùng', short: 'Cấu hình', group: 'Hệ thống' },
  'nhat-ky': { full: 'Nhật ký cập nhật & Tài khoản', short: 'Nhật ký', group: 'Hệ thống' },
};

export function TopBar({
  activeSection,
  activeTargetCategory,
  referenceDateIso,
  capabilities,
  unitName,
  user,
  authLoading,
  desktopSidebarCollapsed,
  onExpandDesktopSidebar,
  onOpenMobileMenu,
  onOpenCreateTask,
  onSignIn,
  onSignOut,
}: TopBarProps) {
  const fullTitle =
    activeSection === 'chi-tieu'
      ? `Chỉ tiêu / ${TARGET_CATEGORY_META[activeTargetCategory].shortLabel}`
      : SECTION_TITLES[activeSection].full;
  const shortTitle =
    activeSection === 'chi-tieu'
      ? TARGET_CATEGORY_META[activeTargetCategory].shortLabel
      : SECTION_TITLES[activeSection].short;
  const groupTag = SECTION_TITLES[activeSection].group;

  return (
    <header className="sticky top-0 z-30 glass-topbar-panel pt-[env(safe-area-inset-top)]">
      <div className="w-full min-h-[3.5rem] lg:min-h-[4rem] flex items-center">
        {/* Desktop flush-left reopen button when sidebar is collapsed */}
        {desktopSidebarCollapsed && (
          <div className="hidden lg:flex items-center pl-4 shrink-0">
            <button
              type="button"
              id="sidebar-toggle-button"
              onClick={onExpandDesktopSidebar}
              aria-label="Mở thanh điều hướng"
              aria-controls="desktop-sidebar"
              aria-expanded={false}
              title="Mở thanh điều hướng"
              className="btn-3d-secondary p-2 text-[#09090B] shrink-0"
            >
              <PanelLeftOpen className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        )}

        <div className="flex-1 min-w-0 max-w-[1280px] mx-auto px-3 sm:px-5 lg:px-6 py-2 flex items-center justify-between gap-2 sm:gap-3">
          {/* Zone 1: Mobile brand/menu trigger (<1024px) + Full Contextual Title */}
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              id="mobile-menu-button"
              onClick={onOpenMobileMenu}
              aria-label="Mở trình đơn điều hướng"
              className="lg:hidden inline-flex items-center justify-center h-9 px-1.5 rounded-xl bg-white/85 border border-white/95 shadow-[0_2px_8px_-2px_rgba(15,23,42,0.16)] active:scale-95 transition-transform shrink-0 cursor-pointer"
            >
              <img
                src="/assets/logo-co-dang-co-to-quoc.png"
                alt=""
                aria-hidden="true"
                draggable={false}
                className="h-6 w-auto object-contain drop-shadow-[0_1px_3px_rgba(153,27,27,0.22)] select-none"
              />
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-md bg-[#FFF5F5] border border-[#F3C6C6] text-[11px] font-bold text-[#991B1B] shrink-0 whitespace-nowrap">
                  {groupTag}
                </span>
                <span className="text-[15px] sm:text-[16px] font-extrabold tracking-tight text-[#09090B] leading-snug">
                  <span className="sm:hidden">{shortTitle}</span>
                  <span className="hidden sm:inline">{fullTitle}</span>
                </span>
              </div>

              {/* Compact Location & Date subline on mobile & medium web (<1280px) so nothing is hidden */}
              <div className="flex xl:hidden items-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] sm:text-[11.5px] font-semibold text-[#475569] leading-tight mt-0.5">
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3 h-3 text-[#991B1B] shrink-0 hidden sm:inline" aria-hidden="true" />
                  <span className="sm:hidden">Đảng ủy xã Hướng Lập</span>
                  <span className="hidden sm:inline">Xã Hướng Lập, Quảng Trị</span>
                </span>
                <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                <time
                  className="font-mono tabular-nums text-[#334155] font-bold"
                  dateTime={referenceDateIso}
                >
                  {formatVnDate(referenceDateIso)}
                </time>
              </div>
            </div>
          </div>

          {/* Zone 2: Framed Date & Location Executive Strip (Full Desktop >=1280px) */}
          <div className="hidden xl:flex items-center gap-2 px-2.5 py-1.5 rounded-xl glass-mirror-sub text-[12px] font-semibold text-[#1E293B] whitespace-nowrap shrink-0">
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-[#991B1B]" aria-hidden="true" />
              <span>Xã Hướng Lập, Quảng Trị</span>
            </span>
            <span aria-hidden="true" className="text-[#CBD5E1]">|</span>
            <span className="inline-flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-[#B45309]" aria-hidden="true" />
              <time
                className="font-mono tabular-nums text-[#09090B] font-bold"
                dateTime={referenceDateIso}
              >
                Ngày {formatVnDate(referenceDateIso)}
              </time>
            </span>
          </div>

          {/* Zone 3: Primary Action + Account Session Control */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {capabilities.canCreateTask ? (
              <button
                type="button"
                onClick={onOpenCreateTask}
                className="btn-3d-primary gap-1.5 px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-[12.5px] sm:text-[13px] whitespace-nowrap shrink-0 min-h-[36px] sm:min-h-[38px]"
              >
                <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="sm:hidden">Giao việc</span>
                <span className="hidden sm:inline">Giao nhiệm vụ</span>
              </button>
            ) : capabilities.isGuest ? (
              <div className="hidden sm:inline-flex items-center px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#DCE4EE] text-[12.5px] font-semibold text-[#334155] whitespace-nowrap">
                Chế độ khách · Chỉ xem
              </div>
            ) : !capabilities.isAccountActive ? (
              <div className="hidden sm:inline-flex items-center px-2.5 py-1.5 rounded-lg bg-[#FEF2F2] border border-[#F5C2C2] text-[12.5px] font-bold text-[#991B1B] whitespace-nowrap">
                Tài khoản tạm khóa
              </div>
            ) : (
              <div
                title={
                  unitName
                    ? `${capabilities.isUnitLeader && capabilities.isMember ? 'LĐ đơn vị & Chuyên viên' : capabilities.isUnitLeader ? 'LĐ đơn vị' : 'Chuyên viên'}: ${unitName}`
                    : 'Chưa gán đơn vị'
                }
                className="hidden sm:inline-flex items-center px-2.5 py-1.5 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-[12.5px] font-bold text-[#1E40AF] max-w-[280px] truncate whitespace-nowrap"
              >
                {unitName
                  ? `${capabilities.isUnitLeader && capabilities.isMember ? 'LĐ đơn vị & Chuyên viên' : capabilities.isUnitLeader ? 'LĐ đơn vị' : 'Chuyên viên'}: ${unitName}`
                  : 'Chưa gán đơn vị'}
              </div>
            )}

            {user ? (
              <button
                type="button"
                id="topbar-signout-button"
                onClick={onSignOut}
                aria-label="Đăng xuất tài khoản"
                title="Đăng xuất tài khoản"
                className="btn-3d-secondary gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 text-[12.5px] sm:text-[13px] text-[#1E293B] hover:!bg-[#FEF2F2] hover:!border-[#F3C6C6] hover:!text-[#991B1B] whitespace-nowrap shrink-0 min-h-[36px] sm:min-h-[38px] min-w-[36px] sm:min-w-[38px]"
              >
                <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Đăng xuất</span>
              </button>
            ) : (
              <button
                type="button"
                id="topbar-signin-button"
                disabled={authLoading}
                onClick={onSignIn}
                aria-label="Đăng nhập tài khoản"
                title="Đăng nhập tài khoản"
                className="btn-3d-secondary gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 text-[12.5px] sm:text-[13px] text-[#1E293B] whitespace-nowrap shrink-0 min-h-[36px] sm:min-h-[38px]"
              >
                <LogIn className="w-4 h-4 text-[#991B1B] shrink-0" aria-hidden="true" />
                <span>{authLoading ? 'Kết nối…' : 'Đăng nhập'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
