import { useEffect } from 'react';
import type { AuthAccountSession } from '../services/sheetAuthClient';
import {
  Award,
  ChevronRight,
  ClipboardList,
  Eye,
  Flag,
  History,
  LayoutDashboard,
  LayoutGrid,
  LogIn,
  LogOut,
  Plus,
  Settings,
  ShieldCheck,
  TrendingUp,
  UserCircle2,
  X,
} from 'lucide-react';
import {
  NavSection,
  TARGET_CATEGORY_META,
  TargetCategory,
  UserProfileRecord,
} from '../types/domain';
import {
  canAccessSection,
  formatRoleDisplayLabel,
  RoleCapabilities,
} from '../utils/permissions';
import {
  buildMobileBottomTabs,
  formatMobileBadge,
  MobileTabId,
  resolveActiveMobileTab,
} from '../utils/mobileNavLogic';

interface MobileBottomNavProps {
  activeSection: NavSection;
  activeTargetCategory: TargetCategory;
  taskCount: number;
  urgentCount: number;
  targetCount: number;
  unitCount: number;
  user: AuthAccountSession | null;
  authLoading: boolean;
  currentProfile: UserProfileRecord | null;
  capabilities: RoleCapabilities;
  moreOpen: boolean;
  onSetMoreOpen: (open: boolean) => void;
  onSelectSection: (section: NavSection) => void;
  onSelectTargetCategory: (cat: TargetCategory) => void;
  onOpenCreateTask: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
  onExitGuestMode?: () => void;
}

const TAB_ICONS: Record<MobileTabId, typeof LayoutDashboard> = {
  'tong-quan': LayoutDashboard,
  'danh-sach': ClipboardList,
  'chi-tieu': TrendingUp,
  'xep-hang': Award,
  'nhat-ky': UserCircle2,
  them: LayoutGrid,
};

export function MobileBottomNav({
  activeSection,
  activeTargetCategory,
  taskCount,
  urgentCount,
  targetCount,
  unitCount,
  user,
  authLoading,
  currentProfile,
  capabilities,
  moreOpen,
  onSetMoreOpen,
  onSelectSection,
  onSelectTargetCategory,
  onOpenCreateTask,
  onSignIn,
  onSignOut,
  onExitGuestMode,
}: MobileBottomNavProps) {
  const tabs = buildMobileBottomTabs(capabilities, urgentCount);
  const hasRankingTab = tabs.some((tab) => tab.id === 'xep-hang');
  const activeTab = resolveActiveMobileTab(activeSection, moreOpen, hasRankingTab);

  useEffect(() => {
    if (!moreOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onSetMoreOpen(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [moreOpen, onSetMoreOpen]);

  const roleBadgeLabel = capabilities.isGuest
    ? 'Chỉ xem dữ liệu chính'
    : !capabilities.isAccountActive
      ? 'Tài khoản tạm khóa'
      : formatRoleDisplayLabel({
          role: capabilities.role,
          roles: capabilities.roles,
          isPartyOfficeAdminEquivalent: capabilities.isPartyOfficeAdminEquivalent,
          unitId: currentProfile?.unitId,
          unitName: currentProfile?.unitName,
          compact: capabilities.roles.length > 1,
        });

  const handleNavigate = (section: NavSection) => {
    onSelectSection(section);
    onSetMoreOpen(false);
  };

  const rawMenuItems: {
    id: NavSection;
    label: string;
    subtitle: string;
    icon: typeof LayoutDashboard;
    count?: number;
  }[] = [
    {
      id: 'chi-so-xa',
      label: 'Chỉ số hoàn thành cấp xã',
      subtitle: 'Xếp hạng các đơn vị trực thuộc',
      icon: Award,
    },
    {
      id: 'to-chuc-dang',
      label: 'Tổ chức cơ sở Đảng',
      subtitle: 'Xếp hạng các chi bộ trực thuộc',
      icon: Flag,
    },
    {
      id: 'cau-hinh',
      label: 'Cấu hình hệ thống',
      subtitle: 'Đơn vị, nhân sự & đồng bộ lưu trữ',
      icon: Settings,
      count: unitCount,
    },
    {
      id: 'nhat-ky',
      label: capabilities.isGuest ? 'Phiên khách & Đăng nhập' : 'Nhật ký & Tài khoản',
      subtitle: capabilities.isGuest
        ? 'Thông tin phiên xem hiện tại'
        : 'Lịch sử cập nhật và thông tin phân quyền',
      icon: History,
    },
  ];

  const menuItems = rawMenuItems.filter((item) => canAccessSection(item.id, capabilities));

  return (
    <>
      {/* Native Mobile Bottom Action Sheet ("Thêm") */}
      {moreOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex flex-col justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="Trình đơn mở rộng và tài khoản"
        >
          <div
            className="fixed inset-0 bg-[#09090B]/45 backdrop-blur-[2px]"
            onClick={() => onSetMoreOpen(false)}
            aria-hidden="true"
          />

          <div className="relative z-10 glass-bottom-sheet rounded-t-3xl max-h-[86dvh] flex flex-col overflow-hidden mobile-sheet-enter">
            {/* Grab Handle */}
            <div className="pt-2.5 pb-1 flex justify-center shrink-0">
              <span
                aria-hidden="true"
                className="w-10 h-1 rounded-full bg-[#94A3B8]/70"
              />
            </div>

            {/* Header */}
            <div className="px-4 pb-3 pt-1 flex items-center justify-between gap-3 border-b border-white/70 shrink-0">
              <div>
                <div className="text-[15.5px] font-extrabold text-[#09090B] tracking-tight">
                  Tiện ích &amp; Điều hướng
                </div>
                <div className="text-[12px] font-medium text-[#475569]">
                  Đảng ủy xã Hướng Lập · Quảng Trị
                </div>
              </div>
              <button
                type="button"
                onClick={() => onSetMoreOpen(false)}
                aria-label="Đóng trình đơn"
                className="btn-3d-secondary min-w-[40px] min-h-[40px] p-2 text-[#1E293B]"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {/* Scrollable Sheet Body */}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
              {/* Account Identity Card */}
              <div className="rounded-2xl glass-mirror-sub p-3.5 space-y-3">
                <div className="flex items-start gap-3">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                      capabilities.isGuest
                        ? 'bg-[#F8FAFC] border-[#CBD5E1] text-[#334155]'
                        : 'bg-[#FEF2F2] border-[#F5C2C2] text-[#991B1B]'
                    }`}
                  >
                    {capabilities.isGuest ? (
                      <Eye className="w-5 h-5" aria-hidden="true" />
                    ) : (
                      <ShieldCheck className="w-5 h-5" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px] font-extrabold text-[#09090B] truncate">
                      {capabilities.isGuest
                        ? 'Chế độ khách'
                        : currentProfile?.displayName || user?.displayName || 'Cán bộ Đảng ủy'}
                    </div>
                    <div className="text-[12px] font-semibold text-[#991B1B] truncate mt-0.5">
                      {roleBadgeLabel}
                    </div>
                    {!capabilities.isGuest && (currentProfile?.unitName || user?.email) && (
                      <div className="text-[11.5px] text-[#475569] truncate mt-0.5">
                        {currentProfile?.unitName || user?.email}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {user ? (
                    <button
                      type="button"
                      onClick={() => {
                        onSetMoreOpen(false);
                        onSignOut();
                      }}
                      className="flex-1 btn-3d-secondary min-h-[42px] px-3 py-2 text-[13px] font-bold text-[#991B1B] gap-1.5"
                    >
                      <LogOut className="w-4 h-4" aria-hidden="true" />
                      <span>Đăng xuất</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={authLoading}
                        onClick={() => {
                          onSetMoreOpen(false);
                          onSignIn();
                        }}
                        className="flex-1 btn-3d-primary min-h-[42px] px-3 py-2 text-[13px] font-bold gap-1.5"
                      >
                        <LogIn className="w-4 h-4" aria-hidden="true" />
                        <span>{authLoading ? 'Đang kết nối…' : 'Đăng nhập tài khoản'}</span>
                      </button>
                      {capabilities.isGuest && onExitGuestMode && (
                        <button
                          type="button"
                          onClick={() => {
                            onSetMoreOpen(false);
                            onExitGuestMode();
                          }}
                          className="btn-3d-secondary min-h-[42px] px-3 py-2 text-[13px] font-semibold text-[#1E293B]"
                        >
                          Màn hình chính
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* Quick Create Task CTA */}
              {capabilities.canCreateTask && (
                <button
                  type="button"
                  onClick={() => {
                    onSetMoreOpen(false);
                    onOpenCreateTask();
                  }}
                  className="w-full btn-3d-primary min-h-[46px] px-4 py-2.5 text-sm font-bold gap-2"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>Giao nhiệm vụ mới</span>
                </button>
              )}

              {/* Quick Access Grid for Core Sections */}
              {capabilities.isAccountActive && (
                <div className="space-y-2">
                  <div className="text-[11.5px] font-bold text-[#475569] px-1">
                    Chức năng chính
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => handleNavigate('tong-quan')}
                      className={`rounded-2xl p-3 text-left border transition-colors min-h-[72px] flex flex-col justify-between ${
                        activeSection === 'tong-quan'
                          ? 'nav-3d-active'
                          : 'glass-mirror-sub text-[#0F172A]'
                      }`}
                    >
                      <LayoutDashboard className="w-5 h-5 text-[#991B1B]" aria-hidden="true" />
                      <div className="text-[12.5px] font-bold leading-tight mt-2">Tổng quan</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleNavigate('danh-sach')}
                      className={`rounded-2xl p-3 text-left border transition-colors min-h-[72px] flex flex-col justify-between ${
                        activeSection === 'danh-sach'
                          ? 'nav-3d-active'
                          : 'glass-mirror-sub text-[#0F172A]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <ClipboardList className="w-5 h-5 text-[#991B1B]" aria-hidden="true" />
                        <span className="font-mono text-[11px] font-bold tabular-nums text-[#334155]">
                          {taskCount}
                        </span>
                      </div>
                      <div className="text-[12.5px] font-bold leading-tight mt-2">Nhiệm vụ</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleNavigate('chi-tieu')}
                      className={`rounded-2xl p-3 text-left border transition-colors min-h-[72px] flex flex-col justify-between ${
                        activeSection === 'chi-tieu'
                          ? 'nav-3d-active'
                          : 'glass-mirror-sub text-[#0F172A]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <TrendingUp className="w-5 h-5 text-[#991B1B]" aria-hidden="true" />
                        <span className="font-mono text-[11px] font-bold tabular-nums text-[#334155]">
                          {targetCount}
                        </span>
                      </div>
                      <div className="text-[12.5px] font-bold leading-tight mt-2">Chỉ tiêu</div>
                    </button>
                  </div>
                </div>
              )}

              {/* Extended App List Rows */}
              {menuItems.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11.5px] font-bold text-[#475569] px-1">
                    Đánh giá &amp; Quản trị
                  </div>
                  <div className="rounded-2xl glass-mirror-sub overflow-hidden divide-y divide-[#CBD5E1]/60">
                    {menuItems.map((item) => {
                      const Icon = item.icon;
                      const isActive = activeSection === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleNavigate(item.id)}
                          className={`w-full px-3.5 py-3 min-h-[56px] flex items-center justify-between gap-3 text-left transition-colors ${
                            isActive
                              ? 'bg-[#FEF2F2]/80 text-[#991B1B]'
                              : 'hover:bg-white/60 active:bg-white/80 text-[#09090B]'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span
                              className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
                                isActive
                                  ? 'bg-white border-[#F3C6C6] text-[#991B1B]'
                                  : 'bg-white/75 border-white/90 text-[#334155]'
                              }`}
                            >
                              <Icon className="w-4 h-4" aria-hidden="true" />
                            </span>
                            <div className="min-w-0">
                              <div className="text-[13.5px] font-bold truncate">{item.label}</div>
                              <div className="text-[12px] text-[#475569] truncate">
                                {item.subtitle}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {typeof item.count === 'number' && (
                              <span className="font-mono text-xs font-bold tabular-nums text-[#334155]">
                                {item.count}
                              </span>
                            )}
                            <ChevronRight className="w-4 h-4 text-[#64748B]" aria-hidden="true" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Target Category Shortcuts */}
              {capabilities.isAccountActive && (
                <div className="space-y-2 pb-1">
                  <div className="text-[11.5px] font-bold text-[#475569] px-1">
                    Nhóm chỉ tiêu phát triển
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {(Object.keys(TARGET_CATEGORY_META) as TargetCategory[]).map((cat) => {
                      const isSelected = activeSection === 'chi-tieu' && activeTargetCategory === cat;
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => {
                            onSelectTargetCategory(cat);
                            onSetMoreOpen(false);
                          }}
                          className={`px-3 py-2.5 min-h-[44px] rounded-xl text-left text-[12.5px] font-bold border transition-colors truncate ${
                            isSelected
                              ? 'bg-[#FEF2F2] border-[#F3C6C6] text-[#991B1B]'
                              : 'glass-mirror-sub text-[#1E293B]'
                          }`}
                        >
                          {TARGET_CATEGORY_META[cat].shortLabel}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Safe area spacer */}
            <div className="pb-[env(safe-area-inset-bottom)] shrink-0" />
          </div>
        </div>
      )}

      {/* Fixed Bottom Tab Navigation Bar (Mobile & Tablet < 1024px) */}
      <nav
        aria-label="Thanh điều hướng nhanh trên điện thoại"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 glass-bottom-nav pb-[env(safe-area-inset-bottom)]"
      >
        <div
          className="grid items-center h-[60px] max-w-lg mx-auto px-1"
          style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
        >
          {tabs.map((tab) => {
            const Icon = TAB_ICONS[tab.id];
            const isActive = activeTab === tab.id;
            const badgeText = formatMobileBadge(tab.badgeCount);
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={isActive && tab.id !== 'them' ? 'page' : undefined}
                aria-expanded={tab.id === 'them' ? moreOpen : undefined}
                onClick={() => {
                  if (tab.id === 'them') {
                    onSetMoreOpen(!moreOpen);
                  } else if (tab.targetSection) {
                    onSetMoreOpen(false);
                    onSelectSection(tab.targetSection);
                  }
                }}
                className={`relative flex flex-col items-center justify-center min-h-[48px] py-1 px-1 rounded-2xl transition-all duration-150 active:scale-[0.95] cursor-pointer ${
                  isActive ? 'text-[#991B1B]' : 'text-[#475569] hover:text-[#09090B]'
                }`}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0.5 w-7 h-[3px] rounded-full bg-gradient-to-r from-[#991B1B] via-[#DC2626] to-[#F59E0B]"
                  />
                )}
                <span
                  className={`relative inline-flex items-center justify-center w-9 h-7 rounded-xl transition-colors ${
                    isActive ? 'bg-[#FEF2F2]/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]' : ''
                  }`}
                >
                  <Icon
                    className={`w-[20px] h-[20px] ${
                      isActive ? 'stroke-[2.3]' : 'stroke-[1.85]'
                    }`}
                    aria-hidden="true"
                  />
                  {badgeText && (
                    <span
                      aria-label={`${tab.badgeCount} nhiệm vụ cần đôn đốc`}
                      className="absolute -top-1 -right-1.5 min-w-[16px] h-[16px] px-1 rounded-full bg-[#B91C1C] text-white font-mono text-[9.5px] font-extrabold leading-none flex items-center justify-center shadow-sm border border-white"
                    >
                      {badgeText}
                    </span>
                  )}
                </span>
                <span
                  className={`mt-0.5 text-[10.5px] leading-tight tracking-tight truncate max-w-full ${
                    isActive ? 'font-extrabold text-[#991B1B]' : 'font-semibold text-[#334155]'
                  }`}
                >
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
