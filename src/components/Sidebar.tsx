import type { AuthAccountSession } from '../services/sheetAuthClient';
import {
  Award,
  ClipboardList,
  Eye,
  Flag,
  History,
  LayoutDashboard,
  LogOut,
  PanelLeftClose,
  Settings,
  ShieldCheck,
  TrendingUp,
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

interface SidebarProps {
  activeSection: NavSection;
  activeTargetCategory: TargetCategory;
  taskCount: number;
  urgentCount: number;
  targetCount: number;
  unitCount: number;
  user: AuthAccountSession | null;
  currentProfile: UserProfileRecord | null;
  capabilities: RoleCapabilities;
  desktopCollapsed: boolean;
  mobileOpen: boolean;
  onToggleDesktopCollapse: () => void;
  onCloseMobile: () => void;
  onSelectSection: (section: NavSection) => void;
  onSelectTargetCategory: (cat: TargetCategory) => void;
  onExitGuestMode?: () => void;
}

function PartyCommitteeCrest() {
  return (
    <img
      src="/assets/logo-co-dang-co-to-quoc.png"
      alt="Biểu trưng Cờ Đảng và Cờ Tổ quốc - Đảng ủy xã Hướng Lập"
      draggable={false}
      className="h-7 w-auto object-contain shrink-0 drop-shadow-[0_2px_5px_rgba(153,27,27,0.26)] select-none"
    />
  );
}

interface NavGroup {
  groupTitle: string;
  items: {
    id: NavSection;
    label: string;
    icon: typeof LayoutDashboard;
    count?: number;
    urgentHint?: number;
  }[];
}

export function Sidebar({
  activeSection,
  activeTargetCategory,
  taskCount,
  urgentCount,
  targetCount,
  unitCount,
  user,
  currentProfile,
  capabilities,
  desktopCollapsed,
  mobileOpen,
  onToggleDesktopCollapse,
  onCloseMobile,
  onSelectSection,
  onSelectTargetCategory,
  onExitGuestMode,
}: SidebarProps) {
  const allNavGroups: NavGroup[] = [
    {
      groupTitle: 'Điều hành & Nhiệm vụ',
      items: [
        { id: 'tong-quan', label: 'Tổng quan', icon: LayoutDashboard },
        {
          id: 'danh-sach',
          label: 'Danh sách nhiệm vụ',
          icon: ClipboardList,
          count: taskCount,
          urgentHint: urgentCount,
        },
      ],
    },
    {
      groupTitle: 'Đánh giá & Chỉ tiêu',
      items: [
        { id: 'chi-tieu', label: 'Chỉ tiêu phát triển', icon: TrendingUp, count: targetCount },
        { id: 'chi-so-xa', label: 'Chỉ số hoàn thành cấp xã', icon: Award },
        { id: 'to-chuc-dang', label: 'Chỉ số tổ chức cơ sở Đảng', icon: Flag },
      ],
    },
    {
      groupTitle: 'Hệ thống & Quản trị',
      items: [
        { id: 'cau-hinh', label: 'Cấu hình hệ thống', icon: Settings, count: unitCount },
        {
          id: 'nhat-ky',
          label: capabilities.isGuest ? 'Phiên khách & Đăng nhập' : 'Nhật ký & Tài khoản',
          icon: History,
        },
      ],
    },
  ];

  const navGroups = allNavGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => canAccessSection(item.id, capabilities)),
    }))
    .filter((group) => group.items.length > 0);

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

  const handleNav = (id: NavSection) => {
    onSelectSection(id);
    onCloseMobile();
  };

  const sidebarContent = (
    <div className="relative flex flex-col h-full glass-sidebar-panel">
      {/* Top Rainbow-Crimson Institutional Crown */}
      <span
        aria-hidden="true"
        className="h-[3.5px] w-full bg-gradient-to-r from-[#991B1B] via-[#F59E0B] via-50% to-[#6366F1] shrink-0"
      />

      {/* Brand identity header */}
      <div className="px-3.5 py-4 border-b border-white/70 bg-white/30 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <PartyCommitteeCrest />
          <div className="min-w-0">
            <div className="text-[14px] font-extrabold tracking-tight leading-tight text-[#991B1B] truncate">
              Đảng ủy xã Hướng Lập
            </div>
            <div className="text-[11.5px] font-medium text-[#334155] truncate mt-0.5">
              Theo dõi &amp; đôn đốc nhiệm vụ
            </div>
          </div>
        </div>
        <button
          type="button"
          id="sidebar-collapse-button"
          onClick={onToggleDesktopCollapse}
          aria-label="Thu gọn thanh điều hướng"
          aria-controls="desktop-sidebar"
          aria-expanded={!desktopCollapsed}
          title="Thu gọn thanh điều hướng"
          className="hidden lg:inline-flex btn-3d-secondary btn-3d-sm p-1.5 text-[#334155] hover:text-[#09090B] shrink-0"
        >
          <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Đóng thanh điều hướng"
          className="lg:hidden p-2 text-[#1E293B] hover:text-[#09090B] hover:bg-[#F1F5F9] rounded-xl transition-colors shrink-0"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Main Grouped Navigation */}
      <nav aria-label="Điều hướng chính" className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {navGroups.map((group) => (
          <div key={group.groupTitle} className="space-y-1.5">
            <div className="px-2.5 text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
              {group.groupTitle}
            </div>
            {group.items.map((item) => {
              const Icon = item.icon;
              const isActive = activeSection === item.id;
              return (
                <div key={item.id}>
                  <button
                    type="button"
                    onClick={() => handleNav(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`group w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-[13.5px] transition-all duration-150 text-left cursor-pointer ${
                      isActive
                        ? 'nav-3d-active'
                        : 'text-[#1E293B] hover:bg-white/55 hover:text-[#09090B] font-semibold border border-transparent hover:border-white/70'
                    }`}
                  >
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-2 bottom-2 w-1 rounded-r bg-gradient-to-b from-[#991B1B] to-[#D97706]"
                      />
                    )}
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          isActive ? 'text-[#991B1B]' : 'text-[#475569] group-hover:text-[#09090B]'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {typeof item.count === 'number' && (
                      <span
                        className={`px-1.5 py-0.5 rounded-md font-mono text-xs font-bold tabular-nums shrink-0 border ${
                          isActive
                            ? 'bg-white text-[#991B1B] border-[#F0B6B6]'
                            : 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]'
                        }`}
                      >
                        {item.count}
                      </span>
                    )}
                  </button>

                  {/* Sub-links when Chi tieu is active */}
                  {item.id === 'chi-tieu' && isActive && (
                    <div className="mt-1.5 ml-6 pl-2.5 border-l-2 border-[#E2E8F0] space-y-1">
                      {(Object.keys(TARGET_CATEGORY_META) as TargetCategory[]).map((cat) => {
                        const catActive = activeTargetCategory === cat;
                        return (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => {
                              onSelectTargetCategory(cat);
                              onCloseMobile();
                            }}
                            className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[13px] transition-colors truncate cursor-pointer ${
                              catActive
                                ? 'text-[#991B1B] font-bold bg-[#FEF2F2] border border-[#F5C2C2]'
                                : 'text-[#334155] hover:text-[#09090B] hover:bg-[#F3F6FA] font-medium border border-transparent'
                            }`}
                          >
                            {TARGET_CATEGORY_META[cat].label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Executive Account Summary Footer */}
      {(user || currentProfile || capabilities.isGuest) && (
        <div className="p-3.5 border-t border-white/70 bg-white/25 space-y-2">
          <div className="rounded-xl glass-mirror-sub p-3 flex items-start gap-2.5">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 border ${
                capabilities.isGuest
                  ? 'bg-[#F8FAFC] border-[#CBD5E1] text-[#334155]'
                  : 'bg-[#FEF2F2] border-[#F5C2C2] text-[#991B1B]'
              }`}
            >
              {capabilities.isGuest ? (
                <Eye className="w-4 h-4" aria-hidden="true" />
              ) : (
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-bold text-[#09090B] truncate">
                {capabilities.isGuest
                  ? 'Chế độ khách'
                  : currentProfile?.displayName || user?.displayName || 'Cán bộ Đảng ủy'}
              </div>
              <div className="text-[11.5px] font-medium text-[#334155] truncate mt-0.5">
                {!capabilities.isGuest && currentProfile?.unitName
                  ? `${currentProfile.unitName} · ${roleBadgeLabel}`
                  : roleBadgeLabel}
              </div>
            </div>
          </div>
          {capabilities.isGuest && onExitGuestMode && (
            <button
              type="button"
              onClick={() => {
                onCloseMobile();
                onExitGuestMode();
              }}
              className="w-full btn-3d-secondary btn-3d-sm py-1.5 px-3 text-xs gap-1.5 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Về màn hình đăng nhập</span>
            </button>
          )}
        </div>
      )}
    </div>
  );

  return (
    <>
      {/* Desktop collapsible sidebar */}
      <aside
        id="desktop-sidebar"
        aria-hidden={desktopCollapsed}
        inert={desktopCollapsed}
        className={`hidden lg:block shrink-0 h-screen sticky top-0 overflow-hidden transition-[width,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          desktopCollapsed ? 'w-0 opacity-0 pointer-events-none' : 'w-[268px] opacity-100'
        }`}
      >
        <div className="w-[268px] h-full">{sidebarContent}</div>
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#09090B]/55 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[284px] max-w-[85vw] h-full shadow-xl">
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
}
