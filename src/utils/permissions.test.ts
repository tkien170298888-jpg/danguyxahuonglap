import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAccessSection,
  canEditSpecificTarget,
  canEditSpecificTask,
  formatRoleDisplayLabel,
  getGuestReadOnlyCapabilities,
  getPrimaryUserRole,
  getRoleCapabilities,
  getUserRoles,
  hasUserRole,
  isPartyOfficeUnit,
  isPartyOfficeUnitLeader,
  normalizeUserRoles,
  PERMISSION_MATRIX_ROWS,
  resolveEffectiveRole,
  resolveEffectiveRoles,
} from './permissions';
import {
  ADMIN_EMAIL,
  PARTY_OFFICE_UNIT_ID,
  PARTY_OFFICE_UNIT_NAME,
  TargetItem,
  TaskItem,
  UserProfileRecord,
} from '../types/domain';

const sampleUnitTask: TaskItem = {
  id: 'task_1',
  code: 'NV-2026-01',
  title: 'Kiểm tra tiến độ công trình nông thôn mới',
  source: 'Nghị quyết Đảng ủy',
  documentRef: 'CV-01',
  attachmentName: '',
  field: 'Kinh tế - Ngân sách',
  unitId: 'unit_xa_01',
  leadUnit: 'UBND xã',
  unitCategory: 'commune',
  assigneeUid: 'uid_member_1',
  assigneeName: 'Nguyễn Văn A',
  coordinatingUnits: '',
  focalAgency: 'Văn phòng Đảng ủy',
  primaryLeader: 'Bí thư Đảng ủy',
  leaderRole: 'Bí thư Đảng ủy',
  secondaryLeaders: '',
  weight: 2,
  deadline: '2026-03-01',
  completedDate: '',
  status: 'in_progress',
  progress: 40,
  resultSummary: '',
  ownerId: 'uid_admin',
  createdAtIso: '2026-02-01T00:00:00.000Z',
  updatedAtIso: '2026-02-01T00:00:00.000Z',
};

const colleagueUnitTask: TaskItem = {
  ...sampleUnitTask,
  id: 'task_2',
  code: 'NV-2026-02',
  assigneeUid: 'uid_member_2',
  assigneeName: 'Trần Thị B',
};

const completedUnitTask: TaskItem = {
  ...sampleUnitTask,
  id: 'task_3',
  code: 'NV-2026-03',
  status: 'completed',
  progress: 100,
  completedDate: '2026-02-20',
};

const sampleUnitTarget: TargetItem = {
  id: 'target_1',
  category: 'kt_xh',
  periodType: 'annual',
  periodLabel: 'Năm 2026',
  sourceDocument: 'NQ-01',
  orderIndex: 1,
  name: 'Tổng thu ngân sách trên địa bàn',
  unit: 'tỷ đồng',
  planValue: '15',
  actualValue: '8',
  planNumeric: 15,
  actualNumeric: 8,
  unitId: 'unit_xa_01',
  leadUnit: 'UBND xã',
  note: '',
  ownerId: 'uid_admin',
  createdAtIso: '2026-02-01T00:00:00.000Z',
  updatedAtIso: '2026-02-01T00:00:00.000Z',
};

const otherUnitTarget: TargetItem = {
  ...sampleUnitTarget,
  id: 'target_2',
  unitId: 'unit_xa_02',
  leadUnit: 'HĐND xã',
};

const activeAdminProfile: UserProfileRecord = {
  uid: 'uid_admin',
  email: ADMIN_EMAIL,
  displayName: 'Quản trị gốc',
  role: 'admin',
  active: true,
  unitId: PARTY_OFFICE_UNIT_ID,
  unitName: PARTY_OFFICE_UNIT_NAME,
  department: PARTY_OFFICE_UNIT_NAME,
  jobTitle: 'Quản trị hệ thống',
  createdAtIso: '2026-01-01T00:00:00.000Z',
  updatedAtIso: '2026-01-01T00:00:00.000Z',
};

const activePartyLeaderProfile: UserProfileRecord = {
  uid: 'uid_leader_1',
  email: 'leader@example.com',
  displayName: 'Đồng chí Bí thư',
  role: 'leader',
  active: true,
  unitId: PARTY_OFFICE_UNIT_ID,
  unitName: PARTY_OFFICE_UNIT_NAME,
  department: 'Thường trực Đảng ủy',
  jobTitle: 'Bí thư Đảng ủy',
  createdAtIso: '2026-01-01T00:00:00.000Z',
  updatedAtIso: '2026-01-01T00:00:00.000Z',
};

const activeVpduUnitLeaderProfile: UserProfileRecord = {
  uid: 'uid_vpdu_leader',
  email: 'chanhvp@example.com',
  displayName: 'Chánh Văn phòng Đảng ủy',
  role: 'unit_leader',
  active: true,
  unitId: PARTY_OFFICE_UNIT_ID,
  unitName: PARTY_OFFICE_UNIT_NAME,
  department: PARTY_OFFICE_UNIT_NAME,
  jobTitle: 'Chánh Văn phòng Đảng ủy',
  createdAtIso: '2026-01-01T00:00:00.000Z',
  updatedAtIso: '2026-01-01T00:00:00.000Z',
};

const activeNormalUnitLeaderProfile: UserProfileRecord = {
  uid: 'uid_ubnd_leader',
  email: 'ubnd.leader@example.com',
  displayName: 'Chủ tịch UBND xã',
  role: 'unit_leader',
  active: true,
  unitId: 'unit_xa_01',
  unitName: 'UBND xã',
  department: 'UBND xã',
  jobTitle: 'Chủ tịch UBND xã',
  createdAtIso: '2026-01-01T00:00:00.000Z',
  updatedAtIso: '2026-01-01T00:00:00.000Z',
};

const activeMemberProfile: UserProfileRecord = {
  uid: 'uid_member_1',
  email: 'member@example.com',
  displayName: 'Nguyễn Văn A',
  role: 'member',
  active: true,
  unitId: 'unit_xa_01',
  unitName: 'UBND xã',
  department: 'UBND xã',
  jobTitle: 'Chuyên viên',
  createdAtIso: '2026-01-01T00:00:00.000Z',
  updatedAtIso: '2026-01-01T00:00:00.000Z',
};

test('isPartyOfficeUnit and isPartyOfficeUnitLeader accurately detect Văn phòng Đảng ủy', () => {
  assert.equal(isPartyOfficeUnit(PARTY_OFFICE_UNIT_ID, ''), true);
  assert.equal(isPartyOfficeUnit('custom_id', '  Văn phòng   Đảng ủy '), true);
  assert.equal(isPartyOfficeUnit('unit_xa_01', 'UBND xã'), false);

  assert.equal(isPartyOfficeUnitLeader(activeVpduUnitLeaderProfile), true);
  assert.equal(
    isPartyOfficeUnitLeader({ ...activeVpduUnitLeaderProfile, active: false }),
    false
  );
  assert.equal(isPartyOfficeUnitLeader(activeNormalUnitLeaderProfile), false);
  assert.equal(
    isPartyOfficeUnitLeader({
      ...activeMemberProfile,
      unitId: PARTY_OFFICE_UNIT_ID,
      unitName: PARTY_OFFICE_UNIT_NAME,
    }),
    false
  );
});

test('resolveEffectiveRole preserves unit_leader for Văn phòng Đảng ủy even when hasAdminGrant is true', () => {
  assert.equal(
    resolveEffectiveRole({
      isCloudActive: true,
      email: activeVpduUnitLeaderProfile.email,
      profile: activeVpduUnitLeaderProfile,
      hasAdminGrant: true,
    }),
    'unit_leader'
  );
  assert.equal(
    resolveEffectiveRole({
      isCloudActive: true,
      email: ADMIN_EMAIL,
      profile: activeVpduUnitLeaderProfile,
      hasAdminGrant: false,
    }),
    'admin'
  );
  assert.equal(
    resolveEffectiveRole({
      isCloudActive: true,
      email: activePartyLeaderProfile.email,
      profile: activePartyLeaderProfile,
      hasAdminGrant: false,
    }),
    'leader'
  );
  assert.equal(
    resolveEffectiveRole({
      isCloudActive: true,
      email: activeNormalUnitLeaderProfile.email,
      profile: { ...activeNormalUnitLeaderProfile, active: false },
      hasAdminGrant: true,
    }),
    'member'
  );
});

test('Role 3b (Lãnh đạo Văn phòng Đảng ủy) receives full Admin-equivalent capabilities', () => {
  const vpduCaps = getRoleCapabilities(
    'unit_leader',
    true,
    true,
    isPartyOfficeUnit(activeVpduUnitLeaderProfile.unitId, activeVpduUnitLeaderProfile.unitName)
  );

  assert.equal(vpduCaps.isAdmin, true);
  assert.equal(vpduCaps.isPartyOfficeAdminEquivalent, true);
  assert.equal(vpduCaps.isUnitLeader, false);
  assert.equal(vpduCaps.canAccessConfig, true);
  assert.equal(vpduCaps.canViewAllScope, true);
  assert.equal(vpduCaps.canViewRankings, true);
  assert.equal(vpduCaps.canCreateTask, true);
  assert.equal(vpduCaps.canEditTaskAssignment, true);
  assert.equal(vpduCaps.canAssignUnitSpecialist, true);
  assert.equal(vpduCaps.canEditCompletedTask, true);
  assert.equal(vpduCaps.canDeleteTask, true);
  assert.equal(vpduCaps.canManageTargets, true);
  assert.equal(vpduCaps.canUpdateTargetResult, true);

  assert.equal(canAccessSection('cau-hinh', vpduCaps), true);
  assert.equal(canAccessSection('chi-so-xa', vpduCaps), true);
  assert.deepEqual(canEditSpecificTask(completedUnitTask, vpduCaps, activeVpduUnitLeaderProfile), {
    canEditAssignment: true,
    canAssignUnitSpecialist: true,
    canEditProgress: true,
    canDelete: true,
  });
  assert.equal(
    canEditSpecificTarget(otherUnitTarget, vpduCaps, activeVpduUnitLeaderProfile),
    true
  );
  assert.equal(
    formatRoleDisplayLabel({
      role: 'unit_leader',
      isPartyOfficeAdminEquivalent: true,
      unitId: PARTY_OFFICE_UNIT_ID,
      unitName: PARTY_OFFICE_UNIT_NAME,
    }),
    'Lãnh đạo VP Đảng ủy (Quyền Quản trị)'
  );
});

test('Role 3a (Lãnh đạo đơn vị chuyên môn thường) manages unit tasks & targets but not config or rankings', () => {
  const unitLeaderCaps = getRoleCapabilities('unit_leader', true, true, false);

  assert.equal(unitLeaderCaps.isAdmin, false);
  assert.equal(unitLeaderCaps.isPartyOfficeAdminEquivalent, false);
  assert.equal(unitLeaderCaps.isUnitLeader, true);
  assert.equal(unitLeaderCaps.canAccessConfig, false);
  assert.equal(unitLeaderCaps.canViewAllScope, false);
  assert.equal(unitLeaderCaps.canViewRankings, false);
  assert.equal(unitLeaderCaps.canCreateTask, false);
  assert.equal(unitLeaderCaps.canEditTaskAssignment, false);
  assert.equal(unitLeaderCaps.canAssignUnitSpecialist, true);
  assert.equal(unitLeaderCaps.canUpdateTaskProgress, true);
  assert.equal(unitLeaderCaps.canEditCompletedTask, false);
  assert.equal(unitLeaderCaps.canDeleteTask, false);
  assert.equal(unitLeaderCaps.canManageTargets, false);
  assert.equal(unitLeaderCaps.canUpdateTargetResult, true);

  assert.equal(canAccessSection('cau-hinh', unitLeaderCaps), false);
  assert.equal(canAccessSection('chi-so-xa', unitLeaderCaps), false);
  assert.equal(canAccessSection('to-chuc-dang', unitLeaderCaps), false);
  assert.equal(canAccessSection('danh-sach', unitLeaderCaps), true);

  // Can reassign specialists and update progress on open unit tasks (even if assigned to a member)
  assert.deepEqual(
    canEditSpecificTask(sampleUnitTask, unitLeaderCaps, activeNormalUnitLeaderProfile),
    {
      canEditAssignment: false,
      canAssignUnitSpecialist: true,
      canEditProgress: true,
      canDelete: false,
    }
  );
  // Cannot modify completed unit task
  assert.deepEqual(
    canEditSpecificTask(completedUnitTask, unitLeaderCaps, activeNormalUnitLeaderProfile),
    {
      canEditAssignment: false,
      canAssignUnitSpecialist: false,
      canEditProgress: false,
      canDelete: false,
    }
  );
  // Can update own unit target, cannot update another unit's target
  assert.equal(
    canEditSpecificTarget(sampleUnitTarget, unitLeaderCaps, activeNormalUnitLeaderProfile),
    true
  );
  assert.equal(
    canEditSpecificTarget(otherUnitTarget, unitLeaderCaps, activeNormalUnitLeaderProfile),
    false
  );
});

test('Role 4 (Chuyên viên) only updates progress on open tasks explicitly assigned to them and cannot edit targets', () => {
  const memberCaps = getRoleCapabilities('member', true, true, false);

  assert.equal(memberCaps.isMember, true);
  assert.equal(memberCaps.isUnitLeader, false);
  assert.equal(memberCaps.canAssignUnitSpecialist, false);
  assert.equal(memberCaps.canUpdateTaskProgress, true);
  assert.equal(memberCaps.canUpdateTargetResult, false);
  assert.equal(memberCaps.canAccessConfig, false);
  assert.equal(memberCaps.canViewRankings, false);

  // Own assigned open task -> progress update only (no reassignment)
  assert.deepEqual(canEditSpecificTask(sampleUnitTask, memberCaps, activeMemberProfile), {
    canEditAssignment: false,
    canAssignUnitSpecialist: false,
    canEditProgress: true,
    canDelete: false,
  });

  // Colleague's task in the same unit -> strictly read-only
  assert.deepEqual(canEditSpecificTask(colleagueUnitTask, memberCaps, activeMemberProfile), {
    canEditAssignment: false,
    canAssignUnitSpecialist: false,
    canEditProgress: false,
    canDelete: false,
  });

  // Completed task even if assigned to self -> strictly read-only
  assert.deepEqual(canEditSpecificTask(completedUnitTask, memberCaps, activeMemberProfile), {
    canEditAssignment: false,
    canAssignUnitSpecialist: false,
    canEditProgress: false,
    canDelete: false,
  });

  // Targets -> Chuyên viên cannot edit unit targets (only Lãnh đạo đơn vị / Admin)
  assert.equal(canEditSpecificTarget(sampleUnitTarget, memberCaps, activeMemberProfile), false);
});

test('Role 2 (Lãnh đạo Đảng ủy) manages commune-wide open tasks and views rankings, without config/delete/target-edit', () => {
  const leaderCaps = getRoleCapabilities('leader', true, true, true);

  assert.equal(leaderCaps.isAdmin, false);
  assert.equal(leaderCaps.isLeader, true);
  assert.equal(leaderCaps.canViewAllScope, true);
  assert.equal(leaderCaps.canViewRankings, true);
  assert.equal(leaderCaps.canCreateTask, true);
  assert.equal(leaderCaps.canEditTaskAssignment, true);
  assert.equal(leaderCaps.canAssignUnitSpecialist, true);
  assert.equal(leaderCaps.canEditCompletedTask, false);
  assert.equal(leaderCaps.canDeleteTask, false);
  assert.equal(leaderCaps.canAccessConfig, false);
  assert.equal(leaderCaps.canManageTargets, false);
  assert.equal(leaderCaps.canUpdateTargetResult, false);

  assert.deepEqual(canEditSpecificTask(sampleUnitTask, leaderCaps, activePartyLeaderProfile), {
    canEditAssignment: true,
    canAssignUnitSpecialist: true,
    canEditProgress: true,
    canDelete: false,
  });
  assert.deepEqual(canEditSpecificTask(completedUnitTask, leaderCaps, activePartyLeaderProfile), {
    canEditAssignment: false,
    canAssignUnitSpecialist: false,
    canEditProgress: false,
    canDelete: false,
  });
  assert.equal(
    canEditSpecificTarget(sampleUnitTarget, leaderCaps, activePartyLeaderProfile),
    false
  );
});

test('Role 1 (Quản trị viên) has full permissions across tasks, targets, rankings, and config', () => {
  const adminCaps = getRoleCapabilities('admin', true, true, true);

  assert.equal(adminCaps.isAdmin, true);
  assert.equal(adminCaps.isPartyOfficeAdminEquivalent, false);
  assert.equal(adminCaps.canAccessConfig, true);
  assert.equal(adminCaps.canDeleteTask, true);
  assert.equal(adminCaps.canEditCompletedTask, true);
  assert.equal(adminCaps.canManageTargets, true);
  assert.deepEqual(canEditSpecificTask(completedUnitTask, adminCaps, activeAdminProfile), {
    canEditAssignment: true,
    canAssignUnitSpecialist: true,
    canEditProgress: true,
    canDelete: true,
  });
  assert.equal(canEditSpecificTarget(otherUnitTarget, adminCaps, activeAdminProfile), true);
});

test('Locked account loses all write/navigation capabilities except account view', () => {
  const lockedVpduCaps = getRoleCapabilities('unit_leader', false, true, true);
  assert.equal(lockedVpduCaps.isAccountActive, false);
  assert.equal(lockedVpduCaps.isAdmin, false);
  assert.equal(lockedVpduCaps.canAccessConfig, false);
  assert.equal(lockedVpduCaps.canUpdateTaskProgress, false);
  assert.equal(canAccessSection('tong-quan', lockedVpduCaps), false);
  assert.equal(canAccessSection('nhat-ky', lockedVpduCaps), true);
});

test('getGuestReadOnlyCapabilities grants full read-only scope and blocks all writes/config', () => {
  const caps = getGuestReadOnlyCapabilities();

  assert.equal(caps.isGuest, true);
  assert.equal(caps.isAccountActive, true);
  assert.equal(caps.isAdmin, false);
  assert.equal(caps.isPartyOfficeAdminEquivalent, false);
  assert.equal(caps.isLeader, false);
  assert.equal(caps.isUnitLeader, false);
  assert.equal(caps.isMember, false);

  assert.equal(caps.canViewAllScope, true);
  assert.equal(caps.canViewRankings, true);
  assert.equal(caps.canExportReports, true);

  assert.equal(caps.canAccessConfig, false);
  assert.equal(caps.canCreateTask, false);
  assert.equal(caps.canEditTaskAssignment, false);
  assert.equal(caps.canAssignUnitSpecialist, false);
  assert.equal(caps.canUpdateTaskProgress, false);
  assert.equal(caps.canEditCompletedTask, false);
  assert.equal(caps.canDeleteTask, false);
  assert.equal(caps.canManageTargets, false);
  assert.equal(caps.canUpdateTargetResult, false);
});

test('canAccessSection allows main public views and blocks System Config in Guest Mode', () => {
  const guestCaps = getGuestReadOnlyCapabilities();

  assert.equal(canAccessSection('tong-quan', guestCaps), true);
  assert.equal(canAccessSection('danh-sach', guestCaps), true);
  assert.equal(canAccessSection('chi-so-xa', guestCaps), true);
  assert.equal(canAccessSection('to-chuc-dang', guestCaps), true);
  assert.equal(canAccessSection('chi-tieu', guestCaps), true);
  assert.equal(canAccessSection('nhat-ky', guestCaps), true);
  assert.equal(canAccessSection('cau-hinh', guestCaps), false);
});

test('canEditSpecificTask strictly denies assignment, specialist delegation, progress, and deletion in Guest Mode', () => {
  const guestCaps = getGuestReadOnlyCapabilities();

  assert.deepEqual(canEditSpecificTask(sampleUnitTask, guestCaps, null), {
    canEditAssignment: false,
    canAssignUnitSpecialist: false,
    canEditProgress: false,
    canDelete: false,
  });

  assert.deepEqual(canEditSpecificTask(sampleUnitTask, guestCaps, activeNormalUnitLeaderProfile), {
    canEditAssignment: false,
    canAssignUnitSpecialist: false,
    canEditProgress: false,
    canDelete: false,
  });

  assert.deepEqual(canEditSpecificTask(null, guestCaps, null), {
    canEditAssignment: false,
    canAssignUnitSpecialist: false,
    canEditProgress: false,
    canDelete: false,
  });
});

test('canEditSpecificTarget strictly denies edits in Guest Mode', () => {
  const guestCaps = getGuestReadOnlyCapabilities();

  assert.equal(canEditSpecificTarget(sampleUnitTarget, guestCaps, null), false);
  assert.equal(
    canEditSpecificTarget(sampleUnitTarget, guestCaps, activeNormalUnitLeaderProfile),
    false
  );
});

test('PERMISSION_MATRIX_ROWS covers all 4 roles and documents Văn phòng Đảng ủy exception', () => {
  assert.ok(PERMISSION_MATRIX_ROWS.length >= 8);
  const configRow = PERMISSION_MATRIX_ROWS.find((row) =>
    row.capability.includes('Cấu hình hệ thống')
  );
  assert.ok(configRow);
  assert.equal(configRow.admin.allowed, true);
  assert.equal(configRow.leader.allowed, false);
  assert.equal(configRow.unit_leader.allowed, false);
  assert.ok(configRow.unit_leader.partyOfficeNote?.includes('VP Đảng ủy'));
  assert.equal(configRow.member.allowed, false);
});

test('normalizeUserRoles, getPrimaryUserRole, getUserRoles, and hasUserRole handle deduplication, ordering, and legacy records', () => {
  assert.deepEqual(
    normalizeUserRoles(['member', 'leader', 'member', 'invalid_role', 'unit_leader']),
    ['leader', 'unit_leader', 'member']
  );
  assert.deepEqual(normalizeUserRoles([], 'unit_leader'), ['unit_leader']);
  assert.deepEqual(normalizeUserRoles(undefined, undefined), ['member']);
  assert.equal(getPrimaryUserRole(['member', 'unit_leader', 'leader']), 'leader');

  // Legacy doc with only `role`
  assert.deepEqual(getUserRoles(activePartyLeaderProfile), ['leader']);
  assert.equal(hasUserRole(activePartyLeaderProfile, 'leader'), true);
  assert.equal(hasUserRole(activePartyLeaderProfile, 'unit_leader'), false);

  // Multi-role doc with `roles`
  const dualRoleRecord: UserProfileRecord = {
    ...activeNormalUnitLeaderProfile,
    role: 'leader',
    roles: ['leader', 'unit_leader'],
  };
  assert.deepEqual(getUserRoles(dualRoleRecord), ['leader', 'unit_leader']);
  assert.equal(hasUserRole(dualRoleRecord, 'leader'), true);
  assert.equal(hasUserRole(dualRoleRecord, 'unit_leader'), true);
  assert.equal(hasUserRole(dualRoleRecord, 'admin'), false);
});

test('resolveEffectiveRoles enforces cloud admin grant, preserves VP Đảng ủy unit_leader, and protects root admin', () => {
  const ungrantedMultiAdmin: UserProfileRecord = {
    ...activeNormalUnitLeaderProfile,
    role: 'admin',
    roles: ['admin', 'leader', 'unit_leader'],
  };

  // Without cloud adminGrant, 'admin' is stripped while legitimate non-admin roles remain
  assert.deepEqual(
    resolveEffectiveRoles({
      isCloudActive: true,
      email: ungrantedMultiAdmin.email,
      profile: ungrantedMultiAdmin,
      hasAdminGrant: false,
    }),
    ['leader', 'unit_leader']
  );

  // With cloud adminGrant, 'admin' is preserved alongside other roles
  assert.deepEqual(
    resolveEffectiveRoles({
      isCloudActive: true,
      email: ungrantedMultiAdmin.email,
      profile: ungrantedMultiAdmin,
      hasAdminGrant: true,
    }),
    ['admin', 'leader', 'unit_leader']
  );

  // VP Đảng ủy leader + unit_leader with adminGrant stays ['leader', 'unit_leader'] (equiv admin via VPĐU)
  const vpduDualLeader: UserProfileRecord = {
    ...activeVpduUnitLeaderProfile,
    role: 'leader',
    roles: ['leader', 'unit_leader'],
  };
  assert.deepEqual(
    resolveEffectiveRoles({
      isCloudActive: true,
      email: vpduDualLeader.email,
      profile: vpduDualLeader,
      hasAdminGrant: true,
    }),
    ['leader', 'unit_leader']
  );

  // Root admin always keeps 'admin' plus any additional assigned roles
  assert.deepEqual(
    resolveEffectiveRoles({
      isCloudActive: true,
      email: ADMIN_EMAIL,
      profile: { ...activeAdminProfile, role: 'leader', roles: ['leader', 'unit_leader'] },
      hasAdminGrant: false,
    }),
    ['admin', 'leader', 'unit_leader']
  );

  // Locked account always falls back to ['member']
  assert.deepEqual(
    resolveEffectiveRoles({
      isCloudActive: true,
      email: ungrantedMultiAdmin.email,
      profile: { ...ungrantedMultiAdmin, active: false },
      hasAdminGrant: true,
    }),
    ['member']
  );
});

test('Multi-role account (leader + unit_leader) combines commune-wide task leadership with own-unit target editing', () => {
  const dualProfile: UserProfileRecord = {
    ...activeNormalUnitLeaderProfile,
    role: 'leader',
    roles: ['leader', 'unit_leader'],
  };
  const caps = getRoleCapabilities(dualProfile.roles!, true, true, false);

  assert.equal(caps.role, 'leader');
  assert.deepEqual(caps.roles, ['leader', 'unit_leader']);
  assert.equal(caps.isAdmin, false);
  assert.equal(caps.isLeader, true);
  assert.equal(caps.isUnitLeader, true);
  assert.equal(caps.canViewAllScope, true);
  assert.equal(caps.canViewRankings, true);
  assert.equal(caps.canCreateTask, true);
  assert.equal(caps.canEditTaskAssignment, true);
  assert.equal(caps.canUpdateTargetResult, true);
  assert.equal(caps.canAccessConfig, false);
  assert.equal(caps.canDeleteTask, false);

  // Can assign/edit open tasks across commune, cannot edit completed tasks
  assert.deepEqual(canEditSpecificTask(sampleUnitTask, caps, dualProfile), {
    canEditAssignment: true,
    canAssignUnitSpecialist: true,
    canEditProgress: true,
    canDelete: false,
  });
  assert.deepEqual(canEditSpecificTask(completedUnitTask, caps, dualProfile), {
    canEditAssignment: false,
    canAssignUnitSpecialist: false,
    canEditProgress: false,
    canDelete: false,
  });

  // Can update own unit's target (via unit_leader), cannot update another unit's target
  assert.equal(canEditSpecificTarget(sampleUnitTarget, caps, dualProfile), true);
  assert.equal(canEditSpecificTarget(otherUnitTarget, caps, dualProfile), false);
});

test('Multi-role account (unit_leader + member) retains unit_leader powers while also holding member role', () => {
  const dualUnitMember: UserProfileRecord = {
    ...activeNormalUnitLeaderProfile,
    uid: 'uid_member_1',
    role: 'unit_leader',
    roles: ['unit_leader', 'member'],
  };
  const caps = getRoleCapabilities(dualUnitMember.roles!, true, true, false);

  assert.equal(caps.role, 'unit_leader');
  assert.deepEqual(caps.roles, ['unit_leader', 'member']);
  assert.equal(caps.isUnitLeader, true);
  assert.equal(caps.isMember, true);
  assert.equal(caps.canAssignUnitSpecialist, true);
  assert.equal(caps.canUpdateTargetResult, true);
  assert.equal(caps.canViewAllScope, false);

  // Can edit colleague's unit task via unit_leader role
  assert.deepEqual(canEditSpecificTask(colleagueUnitTask, caps, dualUnitMember), {
    canEditAssignment: false,
    canAssignUnitSpecialist: true,
    canEditProgress: true,
    canDelete: false,
  });
  assert.equal(canEditSpecificTarget(sampleUnitTarget, caps, dualUnitMember), true);
});

test('Multi-role account at Văn phòng Đảng ủy (leader + unit_leader) receives Admin-equivalent powers', () => {
  const vpduDual: UserProfileRecord = {
    ...activeVpduUnitLeaderProfile,
    role: 'leader',
    roles: ['leader', 'unit_leader'],
  };
  assert.equal(isPartyOfficeUnitLeader(vpduDual), true);

  const caps = getRoleCapabilities(vpduDual.roles!, true, true, true);
  assert.equal(caps.isAdmin, true);
  assert.equal(caps.isPartyOfficeAdminEquivalent, true);
  assert.equal(caps.isLeader, true);
  assert.equal(caps.canAccessConfig, true);
  assert.equal(caps.canDeleteTask, true);
  assert.equal(caps.canManageTargets, true);
  assert.equal(canEditSpecificTarget(otherUnitTarget, caps, vpduDual), true);
});

test('formatRoleDisplayLabel formats single and multi-role labels in full and compact modes', () => {
  assert.equal(
    formatRoleDisplayLabel({
      role: 'leader',
      roles: ['leader', 'unit_leader'],
      unitId: 'unit_xa_01',
      unitName: 'UBND xã',
    }),
    'Lãnh đạo Đảng ủy · Lãnh đạo đơn vị chuyên môn'
  );
  assert.equal(
    formatRoleDisplayLabel({
      role: 'leader',
      roles: ['leader', 'unit_leader'],
      unitId: 'unit_xa_01',
      unitName: 'UBND xã',
      compact: true,
    }),
    'LĐ Đảng ủy · LĐ Đơn vị'
  );
  assert.equal(
    formatRoleDisplayLabel({
      role: 'leader',
      roles: ['leader', 'unit_leader'],
      unitId: PARTY_OFFICE_UNIT_ID,
      unitName: PARTY_OFFICE_UNIT_NAME,
    }),
    'Lãnh đạo Đảng ủy · Lãnh đạo VP Đảng ủy (Quyền Quản trị)'
  );
});

