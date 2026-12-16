import type {
  NavSection,
  TargetItem,
  TaskItem,
  UnitConfig,
  UserInviteRecord,
  UserProfileRecord,
  UserRole,
} from '../types/domain.ts';
import {
  ADMIN_EMAIL,
  PARTY_OFFICE_UNIT_ID,
  PARTY_OFFICE_UNIT_NAME,
  USER_ROLE_META,
  USER_ROLES,
} from '../types/domain.ts';

export interface RoleCapabilities {
  /** Primary (highest-priority) role for display & backward compatibility */
  role: UserRole;
  /** All effective roles assigned to this account (ordered by privilege) */
  roles: UserRole[];
  isGuest: boolean;
  isAccountActive: boolean;
  /** True for Admin accounts AND active Unit Leaders of Văn phòng Đảng ủy */
  isAdmin: boolean;
  /** True specifically when a Unit Leader of Văn phòng Đảng ủy is elevated to Admin-equivalent */
  isPartyOfficeAdminEquivalent: boolean;
  /** Lãnh đạo Đảng ủy */
  isLeader: boolean;
  /** Lãnh đạo đơn vị chuyên môn (đơn vị thường, không phải VP Đảng ủy) */
  isUnitLeader: boolean;
  /** Chuyên viên */
  isMember: boolean;
  /** View all commune-wide tasks, targets, rankings, and logs */
  canViewAllScope: boolean;
  /** Access commune & Party cell ranking screens */
  canViewRankings: boolean;
  /** Access System Configuration screen */
  canAccessConfig: boolean;
  /** Create new tasks and assign to units */
  canCreateTask: boolean;
  /** Edit full task metadata / unit assignment fields on open tasks */
  canEditTaskAssignment: boolean;
  /** Assign/reassign specialist (assigneeUid/assigneeName) within accessible open tasks */
  canAssignUnitSpecialist: boolean;
  /** Update task status/progress/result on accessible open tasks */
  canUpdateTaskProgress: boolean;
  /** Unlock / modify tasks that are already marked completed */
  canEditCompletedTask: boolean;
  /** Delete tasks */
  canDeleteTask: boolean;
  /** Create targets or edit target plans/unit assignments */
  canManageTargets: boolean;
  /** Update actual achieved result on accessible targets */
  canUpdateTargetResult: boolean;
  /** Export Word / CSV reports */
  canExportReports: boolean;
}

export function isValidUserRole(value: unknown): value is UserRole {
  return (
    value === 'admin' ||
    value === 'leader' ||
    value === 'unit_leader' ||
    value === 'member'
  );
}

/**
 * Deduplicate and sort a list of roles in canonical priority order (admin > leader > unit_leader > member).
 * Falls back to `fallbackRole` (or `'member'`) so the result always contains at least 1 valid role.
 */
export function normalizeUserRoles(
  roles?: readonly unknown[] | null,
  fallbackRole?: unknown
): UserRole[] {
  const picked = new Set<UserRole>();
  if (Array.isArray(roles)) {
    for (const item of roles) {
      if (isValidUserRole(item)) {
        picked.add(item);
      }
    }
  }
  if (picked.size === 0) {
    picked.add(isValidUserRole(fallbackRole) ? fallbackRole : 'member');
  }
  return USER_ROLES.filter((role) => picked.has(role));
}

export function getPrimaryUserRole(
  roles?: readonly UserRole[] | null,
  fallbackRole?: UserRole
): UserRole {
  const normalized = normalizeUserRoles(roles, fallbackRole);
  return normalized[0] ?? 'member';
}

export function getUserRoles(
  record?: { role?: UserRole; roles?: readonly UserRole[] } | null
): UserRole[] {
  if (!record) return ['member'];
  return normalizeUserRoles(record.roles, record.role);
}

export function hasUserRole(
  record: { role?: UserRole; roles?: readonly UserRole[] } | null | undefined,
  targetRole: UserRole
): boolean {
  return getUserRoles(record).includes(targetRole);
}

export function isPartyOfficeUnit(
  unitId?: string | null,
  unitName?: string | null
): boolean {
  const cleanId = (unitId ?? '').trim();
  if (cleanId === PARTY_OFFICE_UNIT_ID) return true;
  const cleanName = (unitName ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
  return cleanName === PARTY_OFFICE_UNIT_NAME.toLowerCase();
}

export function isPartyOfficeUnitLeader(params: {
  role?: UserRole;
  roles?: readonly UserRole[];
  unitId?: string | null;
  unitName?: string | null;
  active?: boolean;
}): boolean {
  if (params.active === false) return false;
  const effectiveRoles = normalizeUserRoles(params.roles, params.role);
  return (
    effectiveRoles.includes('unit_leader') &&
    isPartyOfficeUnit(params.unitId, params.unitName)
  );
}

export function formatRoleDisplayLabel(params: {
  role: UserRole;
  roles?: readonly UserRole[];
  isGuest?: boolean;
  isPartyOfficeAdminEquivalent?: boolean;
  unitId?: string | null;
  unitName?: string | null;
  compact?: boolean;
}): string {
  if (params.isGuest) return 'Chế độ khách (Chỉ xem)';
  const normalized = normalizeUserRoles(params.roles, params.role);
  const isPartyOfficeEquiv =
    Boolean(params.isPartyOfficeAdminEquivalent) ||
    (normalized.includes('unit_leader') &&
      isPartyOfficeUnit(params.unitId, params.unitName));

  if (normalized.length === 1) {
    if (isPartyOfficeEquiv && normalized[0] === 'unit_leader') {
      return 'Lãnh đạo VP Đảng ủy (Quyền Quản trị)';
    }
    return params.compact
      ? USER_ROLE_META[normalized[0]].shortLabel
      : USER_ROLE_META[normalized[0]].label;
  }

  const labels = normalized.map((r) => {
    if (r === 'unit_leader' && isPartyOfficeEquiv && !normalized.includes('admin')) {
      return params.compact ? 'LĐ VP Đảng ủy (Quản trị)' : 'Lãnh đạo VP Đảng ủy (Quyền Quản trị)';
    }
    return params.compact ? USER_ROLE_META[r].shortLabel : USER_ROLE_META[r].label;
  });
  return labels.join(' · ');
}

export function resolveAccountActive(
  email: string | null | undefined,
  profile: UserProfileRecord | null
): boolean {
  if (email && email.toLowerCase() === ADMIN_EMAIL.toLowerCase()) {
    return true;
  }
  if (!profile) return true;
  return profile.active !== false;
}

export function resolveEffectiveRoles(params: {
  isCloudActive: boolean;
  email: string | null | undefined;
  profile: UserProfileRecord | null;
  hasAdminGrant: boolean;
}): UserRole[] {
  const { isCloudActive, email, profile, hasAdminGrant } = params;
  const profileRoles = profile ? getUserRoles(profile) : [];

  if (email && email.toLowerCase() === ADMIN_EMAIL.toLowerCase()) {
    return normalizeUserRoles(['admin', ...profileRoles], 'admin');
  }
  const active = resolveAccountActive(email, profile);
  if (!active) {
    return ['member'];
  }
  if (isCloudActive) {
    const trusted = new Set<UserRole>();
    for (const r of profileRoles) {
      if (r === 'admin') {
        if (hasAdminGrant) trusted.add('admin');
      } else {
        trusted.add(r);
      }
    }
    const isPartyOfficeEquiv =
      trusted.has('unit_leader') &&
      isPartyOfficeUnit(profile?.unitId, profile?.unitName);
    if (hasAdminGrant && !trusted.has('admin') && !isPartyOfficeEquiv) {
      trusted.add('admin');
    }
    if (trusted.size === 0) {
      trusted.add('member');
    }
    return USER_ROLES.filter((r) => trusted.has(r));
  }
  return profile ? getUserRoles(profile) : ['member'];
}

export function resolveEffectiveRole(params: {
  isCloudActive: boolean;
  email: string | null | undefined;
  profile: UserProfileRecord | null;
  hasAdminGrant: boolean;
}): UserRole {
  return getPrimaryUserRole(resolveEffectiveRoles(params));
}

export function getGuestReadOnlyCapabilities(): RoleCapabilities {
  return {
    role: 'member',
    roles: ['member'],
    isGuest: true,
    isAccountActive: true,
    isAdmin: false,
    isPartyOfficeAdminEquivalent: false,
    isLeader: false,
    isUnitLeader: false,
    isMember: false,
    canViewAllScope: true,
    canViewRankings: true,
    canAccessConfig: false,
    canCreateTask: false,
    canEditTaskAssignment: false,
    canAssignUnitSpecialist: false,
    canUpdateTaskProgress: false,
    canEditCompletedTask: false,
    canDeleteTask: false,
    canManageTargets: false,
    canUpdateTargetResult: false,
    canExportReports: true,
  };
}

export function getRoleCapabilities(
  roleOrRoles: UserRole | readonly UserRole[],
  isAccountActive: boolean,
  hasAssignedUnit: boolean,
  isPartyOfficeMember = false
): RoleCapabilities {
  const roles = Array.isArray(roleOrRoles)
    ? normalizeUserRoles(roleOrRoles)
    : normalizeUserRoles([roleOrRoles]);
  const primaryRole = getPrimaryUserRole(roles);

  if (!isAccountActive) {
    return {
      role: primaryRole,
      roles,
      isGuest: false,
      isAccountActive: false,
      isAdmin: false,
      isPartyOfficeAdminEquivalent: false,
      isLeader: false,
      isUnitLeader: false,
      isMember: false,
      canViewAllScope: false,
      canViewRankings: false,
      canAccessConfig: false,
      canCreateTask: false,
      canEditTaskAssignment: false,
      canAssignUnitSpecialist: false,
      canUpdateTaskProgress: false,
      canEditCompletedTask: false,
      canDeleteTask: false,
      canManageTargets: false,
      canUpdateTargetResult: false,
      canExportReports: false,
    };
  }

  const hasAdminRole = roles.includes('admin');
  const hasLeaderRole = roles.includes('leader');
  const hasUnitLeaderRole = roles.includes('unit_leader');
  const hasMemberRole = roles.includes('member');

  const isPartyOfficeAdminEquivalent =
    !hasAdminRole && hasUnitLeaderRole && isPartyOfficeMember;
  const isAdmin = hasAdminRole || (hasUnitLeaderRole && isPartyOfficeMember);
  const isLeader = hasLeaderRole;
  const isUnitLeader = hasUnitLeaderRole && !(hasUnitLeaderRole && isPartyOfficeMember);
  const isMember = hasMemberRole;

  return {
    role: primaryRole,
    roles,
    isGuest: false,
    isAccountActive: true,
    isAdmin,
    isPartyOfficeAdminEquivalent,
    isLeader,
    isUnitLeader,
    isMember,
    canViewAllScope: isAdmin || isLeader,
    canViewRankings: isAdmin || isLeader,
    canAccessConfig: isAdmin,
    canCreateTask: isAdmin || isLeader,
    canEditTaskAssignment: isAdmin || isLeader,
    canAssignUnitSpecialist: isAdmin || isLeader || (isUnitLeader && hasAssignedUnit),
    canUpdateTaskProgress:
      isAdmin || isLeader || ((isUnitLeader || isMember) && hasAssignedUnit),
    canEditCompletedTask: isAdmin,
    canDeleteTask: isAdmin,
    canManageTargets: isAdmin,
    canUpdateTargetResult: isAdmin || (isUnitLeader && hasAssignedUnit),
    canExportReports: true,
  };
}

export function canAccessSection(section: NavSection, caps: RoleCapabilities): boolean {
  if (!caps.isAccountActive) {
    return section === 'nhat-ky';
  }
  if (section === 'cau-hinh') return caps.canAccessConfig;
  if (section === 'chi-so-xa' || section === 'to-chuc-dang') return caps.canViewRankings;
  return true;
}

export function canEditSpecificTask(
  task: TaskItem | null,
  caps: RoleCapabilities,
  profile: UserProfileRecord | null
): {
  canEditAssignment: boolean;
  canAssignUnitSpecialist: boolean;
  canEditProgress: boolean;
  canDelete: boolean;
} {
  if (caps.isGuest || !caps.isAccountActive) {
    return {
      canEditAssignment: false,
      canAssignUnitSpecialist: false,
      canEditProgress: false,
      canDelete: false,
    };
  }
  if (!task) {
    return {
      canEditAssignment: caps.canCreateTask,
      canAssignUnitSpecialist: caps.canCreateTask,
      canEditProgress: caps.canCreateTask,
      canDelete: false,
    };
  }
  const isCompleted = task.status === 'completed';
  if (caps.isAdmin) {
    return {
      canEditAssignment: true,
      canAssignUnitSpecialist: true,
      canEditProgress: true,
      canDelete: true,
    };
  }

  const belongsToUnit =
    Boolean(profile?.active) &&
    ((Boolean(profile?.unitId) && task.unitId === profile?.unitId) ||
      (Boolean(profile?.unitName) && task.leadUnit === profile?.unitName));

  const assignedToSelf =
    Boolean(profile?.active) &&
    Boolean(profile?.uid) &&
    task.assigneeUid === profile?.uid;

  const canEditAssignment = !isCompleted && caps.isLeader;
  const canAssignUnitSpecialist =
    !isCompleted && (caps.isLeader || (caps.isUnitLeader && belongsToUnit));
  const canEditProgress =
    !isCompleted &&
    (caps.isLeader ||
      (caps.isUnitLeader && belongsToUnit) ||
      (caps.isMember && assignedToSelf));

  return {
    canEditAssignment,
    canAssignUnitSpecialist,
    canEditProgress,
    canDelete: false,
  };
}

export function canEditSpecificTarget(
  target: TargetItem,
  caps: RoleCapabilities,
  profile: UserProfileRecord | null
): boolean {
  if (caps.isGuest || !caps.isAccountActive) return false;
  if (caps.isAdmin) return true;
  if (!caps.isUnitLeader || !profile?.active || !profile.unitId) return false;
  return (
    target.unitId === profile.unitId ||
    (Boolean(profile.unitName) && target.leadUnit === profile.unitName)
  );
}

export interface UnitLinkageSummary {
  tasks: number;
  targets: number;
  users: number;
  invites: number;
  total: number;
}

export function computeUnitLinkageMap(
  units: UnitConfig[],
  tasks: TaskItem[],
  targets: TargetItem[],
  users: UserProfileRecord[],
  invites: UserInviteRecord[]
): Map<string, UnitLinkageSummary> {
  const result = new Map<string, UnitLinkageSummary>();

  for (const unit of units) {
    const taskCount = tasks.filter(
      (t) => t.unitId === unit.id || (!t.unitId && t.leadUnit === unit.name)
    ).length;
    const targetCount = targets.filter(
      (tg) => tg.unitId === unit.id || (!tg.unitId && tg.leadUnit === unit.name)
    ).length;
    const userCount = users.filter(
      (u) => u.unitId === unit.id || (!u.unitId && u.unitName === unit.name)
    ).length;
    const inviteCount = invites.filter(
      (inv) =>
        inv.status === 'pending' &&
        (inv.unitId === unit.id || (!inv.unitId && inv.unitName === unit.name))
    ).length;

    result.set(unit.id, {
      tasks: taskCount,
      targets: targetCount,
      users: userCount,
      invites: inviteCount,
      total: taskCount + targetCount + userCount + inviteCount,
    });
  }

  return result;
}

export interface PermissionMatrixCell {
  allowed: boolean;
  note: string;
  partyOfficeNote?: string;
}

export interface PermissionMatrixRow {
  group: string;
  capability: string;
  admin: PermissionMatrixCell;
  leader: PermissionMatrixCell;
  unit_leader: PermissionMatrixCell;
  member: PermissionMatrixCell;
}

export const PERMISSION_MATRIX_ROWS: PermissionMatrixRow[] = [
  {
    group: 'Điều hành & Phạm vi dữ liệu',
    capability: 'Xem Tổng quan, biểu đồ và Danh sách nhiệm vụ',
    admin: { allowed: true, note: 'Toàn Đảng bộ xã' },
    leader: { allowed: true, note: 'Toàn Đảng bộ xã' },
    unit_leader: {
      allowed: true,
      note: 'Toàn bộ nhiệm vụ của đơn vị mình',
      partyOfficeNote: 'LĐ VP Đảng ủy: Toàn Đảng bộ xã',
    },
    member: { allowed: true, note: 'Xem danh sách đơn vị để nắm bối cảnh' },
  },
  {
    group: 'Điều hành & Nhiệm vụ',
    capability: 'Giao nhiệm vụ mới & Bóc tách AI từ văn bản',
    admin: { allowed: true, note: 'Toàn quyền' },
    leader: { allowed: true, note: 'Giao nhiệm vụ trên toàn xã' },
    unit_leader: {
      allowed: false,
      note: 'Nhận nhiệm vụ cấp xã giao',
      partyOfficeNote: 'LĐ VP Đảng ủy: Toàn quyền như Quản trị',
    },
    member: { allowed: false, note: 'Không được phép' },
  },
  {
    group: 'Điều hành & Nhiệm vụ',
    capability: 'Phân công Chuyên viên & điều phối thực hiện trong đơn vị',
    admin: { allowed: true, note: 'Mọi nhiệm vụ' },
    leader: { allowed: true, note: 'Trên nhiệm vụ chưa hoàn thành' },
    unit_leader: {
      allowed: true,
      note: 'Chọn/đổi chuyên viên phụ trách nhiệm vụ đơn vị mình',
      partyOfficeNote: 'LĐ VP Đảng ủy: Mọi nhiệm vụ toàn xã',
    },
    member: { allowed: false, note: 'Không được phân công lại' },
  },
  {
    group: 'Điều hành & Nhiệm vụ',
    capability: 'Cập nhật trạng thái, tiến độ (%) và kết quả thực hiện',
    admin: { allowed: true, note: 'Mọi nhiệm vụ' },
    leader: { allowed: true, note: 'Nhiệm vụ chưa hoàn thành toàn xã' },
    unit_leader: {
      allowed: true,
      note: 'Mọi nhiệm vụ chưa đóng của đơn vị mình',
      partyOfficeNote: 'LĐ VP Đảng ủy: Mọi nhiệm vụ',
    },
    member: {
      allowed: true,
      note: 'Chỉ nhiệm vụ chưa đóng được giao đích danh cho mình',
    },
  },
  {
    group: 'Điều hành & Nhiệm vụ',
    capability: 'Mở khóa nhiệm vụ đã hoàn thành & Xóa nhiệm vụ',
    admin: { allowed: true, note: 'Toàn quyền kiểm soát' },
    leader: { allowed: false, note: 'Khóa bảo toàn kết quả' },
    unit_leader: {
      allowed: false,
      note: 'Khóa bảo toàn kết quả',
      partyOfficeNote: 'LĐ VP Đảng ủy: Toàn quyền kiểm soát',
    },
    member: { allowed: false, note: 'Khóa bảo toàn kết quả' },
  },
  {
    group: 'Đánh giá & Xếp hạng',
    capability: 'Xem Chỉ số hoàn thành cấp xã & Tổ chức cơ sở Đảng',
    admin: { allowed: true, note: 'Đầy đủ 27 đơn vị' },
    leader: { allowed: true, note: 'Đầy đủ 27 đơn vị' },
    unit_leader: {
      allowed: false,
      note: 'Ẩn menu & chặn truy cập',
      partyOfficeNote: 'LĐ VP Đảng ủy: Đầy đủ 27 đơn vị',
    },
    member: { allowed: false, note: 'Ẩn menu & chặn truy cập' },
  },
  {
    group: 'Chỉ tiêu phát triển',
    capability: 'Quản trị kế hoạch Chỉ tiêu & Cập nhật kết quả thực hiện',
    admin: { allowed: true, note: 'Toàn quyền thêm/sửa kế hoạch & kết quả' },
    leader: { allowed: false, note: 'Xem toàn xã & xuất báo cáo' },
    unit_leader: {
      allowed: true,
      note: 'Cập nhật kết quả thực hiện chỉ tiêu đơn vị mình',
      partyOfficeNote: 'LĐ VP Đảng ủy: Toàn quyền thêm/sửa kế hoạch',
    },
    member: { allowed: false, note: 'Chỉ xem chỉ tiêu của đơn vị' },
  },
  {
    group: 'Hệ thống & Bảo mật',
    capability: 'Truy cập Cấu hình hệ thống (Đơn vị, Nhân sự, Ma trận, Lưu trữ/API)',
    admin: { allowed: true, note: 'Toàn quyền quản trị' },
    leader: { allowed: false, note: 'Ẩn menu & chặn truy cập' },
    unit_leader: {
      allowed: false,
      note: 'Ẩn menu & chặn truy cập',
      partyOfficeNote: 'LĐ VP Đảng ủy: Toàn quyền (trừ Quản trị gốc)',
    },
    member: { allowed: false, note: 'Ẩn menu & chặn truy cập' },
  },
  {
    group: 'Giám sát & Báo cáo',
    capability: 'Xem Nhật ký cập nhật hoạt động & Xuất báo cáo Word/CSV',
    admin: { allowed: true, note: 'Nhật ký toàn hệ thống' },
    leader: { allowed: true, note: 'Nhật ký toàn hệ thống' },
    unit_leader: {
      allowed: true,
      note: 'Nhật ký đơn vị mình & xuất báo cáo',
      partyOfficeNote: 'LĐ VP Đảng ủy: Nhật ký toàn hệ thống',
    },
    member: { allowed: true, note: 'Nhật ký đơn vị mình & xuất báo cáo' },
  },
];

export const SECURITY_GUARDRAILS: { title: string; detail: string }[] = [
  {
    title: 'Phân quyền đa vai trò (kiêm nhiệm) cộng gộp đồng bộ hai lớp',
    detail:
      'Một tài khoản có thể đồng thời nắm giữ nhiều vai trò (ví dụ vừa là Lãnh đạo Đảng ủy vừa là Lãnh đạo đơn vị chuyên môn). Hệ thống tự động cộng gộp toàn bộ quyền hạn hợp lệ của các vai trò đã gán và kiểm soát chặt chẽ tương đương trên Cloud Firestore.',
  },
  {
    title: 'Đặc quyền Lãnh đạo Văn phòng Đảng ủy đồng bộ hai lớp',
    detail:
      'Tài khoản có vai trò Lãnh đạo đơn vị chuyên môn thuộc Văn phòng Đảng ủy được cấp toàn quyền tương đương Quản trị viên trên cả giao diện và Cloud Firestore. Khi chuyển sang đơn vị khác, gỡ vai trò hoặc bị tạm khóa, quyền quản trị tự động thu hồi tức thì.',
  },
  {
    title: 'Chuyên viên chỉ cập nhật nhiệm vụ được giao đích danh',
    detail:
      'Chuyên viên xem được danh sách đơn vị để phối hợp công việc nhưng chỉ được cập nhật tiến độ những nhiệm vụ chưa đóng gắn đúng định danh tài khoản phụ trách; Lãnh đạo đơn vị chuyên môn chịu trách nhiệm phân công chuyên viên và nhập kết quả chỉ tiêu đơn vị.',
  },
  {
    title: 'Ngăn tự khóa hoặc hạ quyền Quản trị gốc',
    detail:
      'Tài khoản Quản trị gốc được bảo vệ cố định không thể bị bất kỳ tài khoản nào (kể cả Quản trị viên phụ hay Lãnh đạo Văn phòng Đảng ủy) gỡ quyền Quản trị viên, tạm khóa hoặc xóa; mọi tài khoản quản trị cũng không thể tự hạ quyền hoặc tự khóa chính mình.',
  },
  {
    title: 'Chặn xóa đơn vị đang có dữ liệu liên kết & cách ly email cá nhân',
    detail:
      'Không cho phép xóa cứng đơn vị đang còn nhiệm vụ, chỉ tiêu, cán bộ hoặc lời mời; danh bạ phân công chuyên viên tách riêng khỏi hồ sơ email để bảo vệ tuyệt đối thông tin cá nhân trên Firestore.',
  },
];
