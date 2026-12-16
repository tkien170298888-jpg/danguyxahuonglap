import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  WriteBatch,
  writeBatch,
} from 'firebase/firestore';
import {
  estimatePayloadBytes,
  registerFirestoreListener,
  trackFirestoreRead,
  trackFirestoreWrite,
} from '../utils/apiUsageTracker';
import { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  FIRESTORE_COLLECTIONS,
  FIRESTORE_SINGLETON_DOCS,
} from '../constants/storageKeys';
import {
  ActionType,
  ActivityLogItem,
  ADMIN_EMAIL,
  DEFAULT_STORAGE_CONFIG,
  StorageConfigRecord,
  StoredTaskStatus,
  TargetItem,
  TaskItem,
  UnitConfig,
  UnitDirectoryRecord,
  USER_ROLE_META,
  UserInviteRecord,
  UserProfileRecord,
  UserRole,
} from '../types/domain';
import { normalizeEmailToInviteId } from '../utils/taskLogic';
import {
  formatRoleDisplayLabel,
  getPrimaryUserRole,
  getUserRoles,
  isPartyOfficeUnit,
  isPartyOfficeUnitLeader,
  normalizeUserRoles,
} from '../utils/permissions';
import {
  normalizeTargetPeriodLabel,
  normalizeTargetPeriodType,
} from '../utils/targetLogic';
import {
  DEFAULT_HERO_DISPLAY_CONFIG,
  HERO_DISPLAY_LIMITS,
  HeroCustomSlideRecord,
  HeroDisplayConfig,
  isValidHeroImageDataUrl,
  sanitizeHeroCustomSlide,
  sanitizeHeroDisplayConfig,
  serializeSlideCrops,
} from '../utils/heroDisplayConfig';

function parseUserRole(value: unknown): UserRole {
  if (value === 'admin' || value === 'leader' || value === 'unit_leader') return value;
  return 'member';
}

function parseUserRoles(rolesValue: unknown, roleValue: unknown): UserRole[] {
  return normalizeUserRoles(Array.isArray(rolesValue) ? rolesValue : undefined, parseUserRole(roleValue));
}

function resolveSelfClaimableInviteRoles(
  invite: UserInviteRecord,
  unitId: string,
  unitName: string
): UserRole[] {
  const inviteRoles = getUserRoles(invite);
  const claimable: UserRole[] = [];
  for (const r of inviteRoles) {
    if (r === 'admin') {
      // Admin privilege is never self-claimed; wait for Admin confirmation after first sign-in
      continue;
    }
    if (r === 'unit_leader' && isPartyOfficeUnit(unitId, unitName)) {
      // Văn phòng Đảng ủy leader is Admin-equivalent; wait for Admin confirmation
      continue;
    }
    claimable.push(r);
  }
  return claimable.length > 0 ? normalizeUserRoles(claimable) : ['member'];
}

function clampStr(value: string | undefined | null, maxLen: number): string {
  return (value ?? '').trim().slice(0, maxLen);
}

function clampOptionalId(value: string | undefined | null): string {
  return clampStr(value, 128).replace(/[^a-zA-Z0-9_-]/g, '');
}

function makeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function timestampToIso(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

export function isRootAdminEmail(user: User | null): boolean {
  return Boolean(
    user &&
      user.emailVerified &&
      user.email &&
      user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase()
  );
}

export function isEffectiveAdmin(
  user: User | null,
  profile: UserProfileRecord | null,
  hasAdminGrant = false
): boolean {
  if (!user || !user.emailVerified) return false;
  if (user.email && user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase()) return true;
  if (profile && !profile.active) return false;
  if (hasAdminGrant) return true;
  if (profile && isPartyOfficeUnitLeader(profile)) return true;
  return Boolean(profile && getUserRoles(profile).includes('admin') && profile.active);
}

async function tryGetPendingInvite(email: string): Promise<UserInviteRecord | null> {
  const inviteId = normalizeEmailToInviteId(email);
  if (!inviteId) return null;
  try {
    const snap = await getDoc(doc(db, 'userInvites', inviteId));
    if (!snap.exists()) return null;
    const data = snap.data();
    if (data.status !== 'pending') return null;
    if (String(data.email ?? '').toLowerCase() !== email.trim().toLowerCase()) return null;
    const roles = parseUserRoles(data.roles, data.role);
    return {
      id: snap.id,
      email: String(data.email ?? ''),
      displayName: String(data.displayName ?? ''),
      unitId: String(data.unitId ?? ''),
      unitName: String(data.unitName ?? ''),
      jobTitle: String(data.jobTitle ?? ''),
      role: getPrimaryUserRole(roles),
      roles,
      status: 'pending',
      createdBy: String(data.createdBy ?? ''),
      createdAtIso: timestampToIso(data.createdAt),
      updatedAtIso: timestampToIso(data.updatedAt),
    };
  } catch {
    // Non-admins receive permission-denied when checking a non-existent invite doc
    return null;
  }
}

export async function checkIsAdminInFirestore(user: User): Promise<boolean> {
  if (!user.emailVerified) return false;
  if (user.email && user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase()) return true;
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function syncUserProfile(user: User): Promise<void> {
  if (!user.email || !user.emailVerified) return;
  const path = `users/${user.uid}`;
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    const isAdminAccount = await checkIsAdminInFirestore(user);

    if (!snap.exists()) {
      const invite = await tryGetPendingInvite(user.email);
      const unitId = invite ? clampOptionalId(invite.unitId) : '';
      const unitName = invite
        ? clampStr(invite.unitName, 160)
        : isAdminAccount
        ? 'Văn phòng Đảng ủy'
        : '';
      const jobTitle = invite
        ? clampStr(invite.jobTitle, 120)
        : isAdminAccount
        ? 'Quản trị viên hệ thống'
        : '';
      const displayName =
        clampStr(invite?.displayName || user.displayName || user.email.split('@')[0], 120) ||
        'Cán bộ';
      const assignedRoles: UserRole[] = isAdminAccount
        ? ['admin']
        : invite
        ? resolveSelfClaimableInviteRoles(invite, unitId, unitName)
        : ['member'];
      const assignedRole: UserRole = getPrimaryUserRole(assignedRoles);

      const batch = writeBatch(db);
      batch.set(ref, {
        displayName,
        email: clampStr(user.email, 160),
        department: unitName || 'Chưa phân công đơn vị',
        unitId,
        unitName,
        jobTitle,
        role: assignedRole,
        roles: assignedRoles,
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'unitDirectory', user.uid), {
        displayName,
        unitId,
        unitName,
        jobTitle,
        role: assignedRole,
        roles: assignedRoles,
        active: true,
        updatedAt: serverTimestamp(),
      });

      if (invite) {
        batch.update(doc(db, 'userInvites', invite.id), {
          status: 'claimed',
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
      return;
    }

    const existing = snap.data();
    // Never auto-claim or reactivate a locked account
    if (existing.active === false) {
      return;
    }

    const existingUnitId = typeof existing.unitId === 'string' ? existing.unitId : '';
    const existingRoles = parseUserRoles(existing.roles, existing.role);
    const existingRole = getPrimaryUserRole(existingRoles);
    const needsMigration =
      typeof existing.unitId !== 'string' ||
      typeof existing.unitName !== 'string' ||
      typeof existing.jobTitle !== 'string' ||
      typeof existing.active !== 'boolean';

    if (needsMigration || existingUnitId === '') {
      const invite = await tryGetPendingInvite(user.email);
      if (invite) {
        const unitId = clampOptionalId(invite.unitId);
        const unitName = clampStr(invite.unitName, 160);
        const jobTitle = clampStr(invite.jobTitle, 120);
        const displayName =
          clampStr(
            invite.displayName || String(existing.displayName ?? '') || user.displayName || 'Cán bộ',
            120
          ) || 'Cán bộ';
        const nextRoles: UserRole[] = isAdminAccount
          ? existingRoles
          : resolveSelfClaimableInviteRoles(invite, unitId, unitName);
        const nextRole: UserRole = getPrimaryUserRole(nextRoles);

        const batch = writeBatch(db);
        batch.update(ref, {
          displayName,
          department: unitName || 'Chưa phân công đơn vị',
          unitId,
          unitName,
          jobTitle,
          role: nextRole,
          roles: nextRoles,
          active: true,
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'unitDirectory', user.uid), {
          displayName,
          unitId,
          unitName,
          jobTitle,
          role: nextRole,
          roles: nextRoles,
          active: true,
          updatedAt: serverTimestamp(),
        });
        batch.update(doc(db, 'userInvites', invite.id), {
          status: 'claimed',
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
        return;
      }

      if (needsMigration) {
        const displayName =
          clampStr(String(existing.displayName ?? '') || user.displayName || 'Cán bộ', 120) ||
          'Cán bộ';
        const hasExistingRolesArray = Array.isArray(existing.roles);
        const batch = writeBatch(db);
        batch.update(ref, {
          department:
            clampStr(String(existing.department ?? ''), 160) || 'Chưa phân công đơn vị',
          unitId: '',
          unitName: '',
          jobTitle: '',
          active: true,
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'unitDirectory', user.uid), {
          displayName,
          unitId: '',
          unitName: '',
          jobTitle: '',
          role: existingRole,
          ...(hasExistingRolesArray ? { roles: existingRoles } : {}),
          active: true,
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function subscribeCurrentUserProfile(
  user: User,
  onData: (profile: UserProfileRecord | null) => void,
  onError: (err: Error) => void
): () => void {
  const path = `users/${user.uid}`;
  const tracker = registerFirestoreListener({
    collection: 'users (hồ sơ hiện tại)',
    scope: '1 tài liệu cá nhân',
    queryLimit: 1,
  });
  const unsub = onSnapshot(
    doc(db, 'users', user.uid),
    (snap) => {
      tracker.onSnapshotData(snap.exists() ? 1 : 0, snap.exists() ? estimatePayloadBytes(snap.data()) : 0);
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const d = snap.data();
      const roles = parseUserRoles(d.roles, d.role);
      onData({
        uid: snap.id,
        displayName: String(d.displayName ?? user.displayName ?? 'Cán bộ'),
        email: String(d.email ?? user.email ?? ''),
        department: String(d.department ?? ''),
        unitId: String(d.unitId ?? ''),
        unitName: String(d.unitName ?? ''),
        jobTitle: String(d.jobTitle ?? ''),
        role: getPrimaryUserRole(roles),
        roles,
        active: d.active !== false,
        createdAtIso: timestampToIso(d.createdAt),
        updatedAtIso: timestampToIso(d.updatedAt),
      });
    },
    (err) => {
      tracker.onSnapshotError(err?.message);
      try {
        handleFirestoreError(err, OperationType.GET, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
  return () => {
    tracker.unregister();
    unsub();
  };
}

export function subscribeUnits(
  isAdmin: boolean,
  isAccountActive: boolean,
  onData: (units: UnitConfig[]) => void,
  onError: (err: Error) => void
): () => void {
  if (!isAccountActive) {
    onData([]);
    return () => {};
  }
  const colPath = 'units';
  const q = isAdmin
    ? query(collection(db, colPath), limit(120))
    : query(collection(db, colPath), where('active', '==', true), limit(120));

  const tracker = registerFirestoreListener({
    collection: 'units',
    scope: isAdmin ? 'Toàn bộ đơn vị' : 'Đơn vị hoạt động',
    queryLimit: 120,
  });

  const unsub = onSnapshot(
    q,
    (snapshot) => {
      const items: UnitConfig[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            code: String(data.code ?? ''),
            name: String(data.name ?? ''),
            category: (data.category === 'party_cell' ? 'party_cell' : 'commune') as UnitConfig['category'],
            isFocalAgency: Boolean(data.isFocalAgency),
            headName: String(data.headName ?? ''),
            headTitle: String(data.headTitle ?? ''),
            sortOrder: Number(data.sortOrder ?? 1),
            active: data.active !== false,
            ownerId: String(data.ownerId ?? ''),
            createdAtIso: timestampToIso(data.createdAt),
            updatedAtIso: timestampToIso(data.updatedAt),
          };
        })
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'vi'));
      tracker.onSnapshotData(items.length, items.length * 512);
      onData(items);
    },
    (err) => {
      tracker.onSnapshotError(err?.message);
      try {
        handleFirestoreError(err, OperationType.LIST, colPath);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
  return () => {
    tracker.unregister();
    unsub();
  };
}

export function subscribeAllUsers(
  onData: (users: UserProfileRecord[]) => void,
  onError: (err: Error) => void
): () => void {
  const colPath = 'users';
  const q = query(collection(db, colPath), limit(150));
  const tracker = registerFirestoreListener({
    collection: 'users',
    scope: 'Danh bạ cán bộ (Admin)',
    queryLimit: 150,
  });
  const unsub = onSnapshot(
    q,
    (snapshot) => {
      const items: UserProfileRecord[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          const roles = parseUserRoles(data.roles, data.role);
          return {
            uid: d.id,
            displayName: String(data.displayName ?? ''),
            email: String(data.email ?? ''),
            department: String(data.department ?? ''),
            unitId: String(data.unitId ?? ''),
            unitName: String(data.unitName ?? ''),
            jobTitle: String(data.jobTitle ?? ''),
            role: getPrimaryUserRole(roles),
            roles,
            active: data.active !== false,
            createdAtIso: timestampToIso(data.createdAt),
            updatedAtIso: timestampToIso(data.updatedAt),
          };
        })
        .sort((a, b) => a.displayName.localeCompare(b.displayName, 'vi'));
      tracker.onSnapshotData(items.length, items.length * 512);
      onData(items);
    },
    (err) => {
      tracker.onSnapshotError(err?.message);
      try {
        handleFirestoreError(err, OperationType.LIST, colPath);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
  return () => {
    tracker.unregister();
    unsub();
  };
}

/**
 * Quota-optimized one-time fetch of non-PII colleague directory (/unitDirectory)
 * for Party Leaders (commune-wide) and Unit Leaders (scoped to their own unit).
 */
export async function fetchUnitDirectoryOnce(params: {
  canViewAllScope: boolean;
  isUnitLeader: boolean;
  unitId: string;
}): Promise<UnitDirectoryRecord[]> {
  const colPath = 'unitDirectory';
  if (!params.canViewAllScope && (!params.isUnitLeader || !params.unitId)) {
    return [];
  }

  const q = params.canViewAllScope
    ? query(collection(db, colPath), limit(150))
    : query(collection(db, colPath), where('unitId', '==', params.unitId), limit(80));

  try {
    const snapshot = await getDocs(q);
    const items: UnitDirectoryRecord[] = snapshot.docs
      .map((d) => {
        const data = d.data();
        const roles = parseUserRoles(data.roles, data.role);
        return {
          uid: d.id,
          displayName: String(data.displayName ?? ''),
          unitId: String(data.unitId ?? ''),
          unitName: String(data.unitName ?? ''),
          jobTitle: String(data.jobTitle ?? ''),
          role: getPrimaryUserRole(roles),
          roles,
          active: data.active !== false,
          updatedAtIso: timestampToIso(data.updatedAt),
        };
      })
      .sort((a, b) => a.displayName.localeCompare(b.displayName, 'vi'));

    trackFirestoreRead({
      collection: colPath,
      action: params.canViewAllScope
        ? 'Tải danh bạ chuyên viên toàn xã (không PII)'
        : 'Tải danh bạ chuyên viên trong đơn vị (không PII)',
      docCount: items.length,
      estimatedBytes: items.length * 256,
    });
    return items;
  } catch (err) {
    trackFirestoreRead({
      collection: colPath,
      action: 'Tải danh bạ chuyên viên',
      docCount: 0,
      status: 'error',
    });
    return [];
  }
}

function mapUserInviteDoc(id: string, data: Record<string, unknown>): UserInviteRecord {
  const roles = parseUserRoles(data.roles, data.role);
  return {
    id,
    email: String(data.email ?? ''),
    displayName: String(data.displayName ?? ''),
    unitId: String(data.unitId ?? ''),
    unitName: String(data.unitName ?? ''),
    jobTitle: String(data.jobTitle ?? ''),
    role: getPrimaryUserRole(roles),
    roles,
    status: (data.status === 'claimed' ? 'claimed' : 'pending') as UserInviteRecord['status'],
    createdBy: String(data.createdBy ?? ''),
    createdAtIso: timestampToIso(data.createdAt),
    updatedAtIso: timestampToIso(data.updatedAt),
  };
}

export async function fetchUserInvitesOnce(): Promise<UserInviteRecord[]> {
  const colPath = 'userInvites';
  const q = query(collection(db, colPath), limit(150));
  try {
    const snapshot = await getDocs(q);
    const items = snapshot.docs
      .map((d) => mapUserInviteDoc(d.id, d.data()))
      .sort((a, b) => a.displayName.localeCompare(b.displayName, 'vi'));
    trackFirestoreRead({
      collection: colPath,
      action: 'Tải danh sách khai báo cán bộ (1 lần)',
      docCount: items.length,
      estimatedBytes: items.length * 512,
    });
    return items;
  } catch (err) {
    trackFirestoreRead({
      collection: colPath,
      action: 'Tải danh sách khai báo cán bộ (1 lần)',
      docCount: 0,
      status: 'error',
    });
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

export function subscribeUserInvites(
  onData: (invites: UserInviteRecord[]) => void,
  onError: (err: Error) => void
): () => void {
  const colPath = 'userInvites';
  const q = query(collection(db, colPath), limit(150));
  const tracker = registerFirestoreListener({
    collection: colPath,
    scope: 'Khai báo chờ đăng nhập (Admin)',
    queryLimit: 150,
  });
  const unsub = onSnapshot(
    q,
    (snapshot) => {
      const items: UserInviteRecord[] = snapshot.docs
        .map((d) => mapUserInviteDoc(d.id, d.data()))
        .sort((a, b) => a.displayName.localeCompare(b.displayName, 'vi'));
      tracker.onSnapshotData(items.length, items.length * 512);
      onData(items);
    },
    (err) => {
      tracker.onSnapshotError(err?.message);
      try {
        handleFirestoreError(err, OperationType.LIST, colPath);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
  return () => {
    tracker.unregister();
    unsub();
  };
}

function mapTaskDoc(id: string, data: Record<string, unknown>): TaskItem {
  return {
    id,
    code: String(data.code ?? ''),
    title: String(data.title ?? ''),
    source: String(data.source ?? ''),
    documentRef: String(data.documentRef ?? ''),
    attachmentName: String(data.attachmentName ?? ''),
    field: String(data.field ?? ''),
    unitId: String(data.unitId ?? ''),
    leadUnit: String(data.leadUnit ?? ''),
    unitCategory: data.unitCategory === 'party_cell' ? 'party_cell' : 'commune',
    assigneeUid: String(data.assigneeUid ?? ''),
    assigneeName: String(data.assigneeName ?? ''),
    coordinatingUnits: String(data.coordinatingUnits ?? ''),
    focalAgency: String(data.focalAgency ?? ''),
    primaryLeader: String(data.primaryLeader ?? ''),
    leaderRole: String(data.leaderRole ?? ''),
    secondaryLeaders: String(data.secondaryLeaders ?? ''),
    weight: Number(data.weight ?? 1),
    deadline: String(data.deadline ?? ''),
    completedDate: String(data.completedDate ?? ''),
    status: data.status === 'completed' || data.status === 'paused' ? data.status : 'in_progress',
    progress: Number(data.progress ?? 0),
    resultSummary: String(data.resultSummary ?? ''),
    ownerId: String(data.ownerId ?? ''),
    createdAtIso: timestampToIso(data.createdAt),
    updatedAtIso: timestampToIso(data.updatedAt),
  };
}

export function subscribeWorkspaceTasks(
  user: User,
  canViewAllScope: boolean,
  isAccountActive: boolean,
  profile: UserProfileRecord | null,
  onData: (items: TaskItem[]) => void,
  onError: (err: Error) => void
): () => void {
  if (!isAccountActive) {
    onData([]);
    return () => {};
  }

  const colPath = 'tasks';

  if (canViewAllScope) {
    const q = query(collection(db, colPath), limit(150));
    const tracker = registerFirestoreListener({
      collection: 'tasks',
      scope: 'Toàn hệ thống',
      queryLimit: 150,
    });
    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const mapped = snapshot.docs.map((d) => mapTaskDoc(d.id, d.data()));
        tracker.onSnapshotData(mapped.length, mapped.length * 1024);
        onData(mapped);
      },
      (err) => {
        tracker.onSnapshotError(err?.message);
        try {
          handleFirestoreError(err, OperationType.LIST, colPath);
        } catch (wrapped) {
          onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    );
    return () => {
      tracker.unregister();
      unsub();
    };
  }

  // Unit member: merge unit-scoped tasks and direct assigneeUid tasks
  const unitTasksMap = new Map<string, TaskItem>();
  const directTasksMap = new Map<string, TaskItem>();
  const emitMerged = () => {
    const merged = new Map<string, TaskItem>();
    for (const [k, v] of unitTasksMap) merged.set(k, v);
    for (const [k, v] of directTasksMap) merged.set(k, v);
    onData(Array.from(merged.values()));
  };

  const unsubs: (() => void)[] = [];

  if (profile && profile.active && profile.unitId) {
    const unitQuery = query(collection(db, colPath), where('unitId', '==', profile.unitId), limit(120));
    const unitTracker = registerFirestoreListener({
      collection: 'tasks (đơn vị)',
      scope: profile.unitName || profile.unitId,
      queryLimit: 120,
    });
    const unsubUnit = onSnapshot(
      unitQuery,
      (snapshot) => {
        unitTasksMap.clear();
        for (const d of snapshot.docs) {
          unitTasksMap.set(d.id, mapTaskDoc(d.id, d.data()));
        }
        unitTracker.onSnapshotData(snapshot.docs.length, snapshot.docs.length * 1024);
        emitMerged();
      },
      (err) => {
        unitTracker.onSnapshotError(err?.message);
        try {
          handleFirestoreError(err, OperationType.LIST, colPath);
        } catch (wrapped) {
          onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    );
    unsubs.push(() => {
      unitTracker.unregister();
      unsubUnit();
    });
  }

  const directQuery = query(collection(db, colPath), where('assigneeUid', '==', user.uid), limit(80));
  const directTracker = registerFirestoreListener({
    collection: 'tasks (giao trực tiếp)',
    scope: 'Theo tài khoản',
    queryLimit: 80,
  });
  const unsubDirect = onSnapshot(
    directQuery,
    (snapshot) => {
      directTasksMap.clear();
      for (const d of snapshot.docs) {
        directTasksMap.set(d.id, mapTaskDoc(d.id, d.data()));
      }
      directTracker.onSnapshotData(snapshot.docs.length, snapshot.docs.length * 1024);
      emitMerged();
    },
    (err) => {
      directTracker.onSnapshotError(err?.message);
      try {
        handleFirestoreError(err, OperationType.LIST, colPath);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
  unsubs.push(() => {
    directTracker.unregister();
    unsubDirect();
  });

  return () => {
    for (const unsub of unsubs) unsub();
  };
}

export function subscribeWorkspaceTargets(
  _user: User,
  canViewAllScope: boolean,
  isAccountActive: boolean,
  profile: UserProfileRecord | null,
  onData: (items: TargetItem[]) => void,
  onError: (err: Error) => void
): () => void {
  const colPath = 'targets';
  if (!isAccountActive) {
    onData([]);
    return () => {};
  }
  if (!canViewAllScope && (!profile || !profile.active || !profile.unitId)) {
    onData([]);
    return () => {};
  }

  const q = canViewAllScope
    ? query(collection(db, colPath), limit(150))
    : query(collection(db, colPath), where('unitId', '==', profile!.unitId), limit(100));

  const tracker = registerFirestoreListener({
    collection: 'targets',
    scope: canViewAllScope ? 'Toàn hệ thống' : profile?.unitName || 'Đơn vị',
    queryLimit: canViewAllScope ? 150 : 100,
  });

  const unsub = onSnapshot(
    q,
    (snapshot) => {
      const items: TargetItem[] = snapshot.docs.map((d) => {
        const data = d.data();
        const periodType = normalizeTargetPeriodType(data.periodType);
        const periodLabel = normalizeTargetPeriodLabel(periodType, data.periodLabel);
        return {
          id: d.id,
          category:
            data.category === 'nq_57' ||
            data.category === 'ket_nap' ||
            data.category === 'dau_tu_cong'
              ? data.category
              : 'kt_xh',
          periodType,
          periodLabel,
          sourceDocument: String(data.sourceDocument ?? ''),
          orderIndex: Number(data.orderIndex ?? 1),
          name: String(data.name ?? ''),
          unit: String(data.unit ?? ''),
          planValue: String(data.planValue ?? ''),
          actualValue: String(data.actualValue ?? ''),
          planNumeric: Number(data.planNumeric ?? 0),
          actualNumeric: Number(data.actualNumeric ?? 0),
          unitId: String(data.unitId ?? ''),
          leadUnit: String(data.leadUnit ?? ''),
          note: String(data.note ?? ''),
          ownerId: String(data.ownerId ?? ''),
          createdAtIso: timestampToIso(data.createdAt),
          updatedAtIso: timestampToIso(data.updatedAt),
        };
      });
      tracker.onSnapshotData(items.length, items.length * 768);
      onData(items);
    },
    (err) => {
      tracker.onSnapshotError(err?.message);
      try {
        handleFirestoreError(err, OperationType.LIST, colPath);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
  return () => {
    tracker.unregister();
    unsub();
  };
}

export function subscribeWorkspaceLogs(
  user: User,
  canViewAllScope: boolean,
  isAccountActive: boolean,
  profile: UserProfileRecord | null,
  onData: (items: ActivityLogItem[]) => void,
  onError: (err: Error) => void
): () => void {
  if (!isAccountActive) {
    onData([]);
    return () => {};
  }
  const colPath = 'activityLogs';
  const queryLim = canViewAllScope ? 80 : profile && profile.active && profile.unitId ? 60 : 40;
  const q = canViewAllScope
    ? query(collection(db, colPath), limit(80))
    : profile && profile.active && profile.unitId
    ? query(collection(db, colPath), where('unitId', '==', profile.unitId), limit(60))
    : query(collection(db, colPath), where('ownerId', '==', user.uid), limit(40));

  const tracker = registerFirestoreListener({
    collection: 'activityLogs',
    scope: canViewAllScope ? 'Toàn hệ thống' : profile?.unitName || 'Cá nhân',
    queryLimit: queryLim,
  });

  const unsub = onSnapshot(
    q,
    (snapshot) => {
      const items: ActivityLogItem[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            taskId: String(data.taskId ?? ''),
            taskCode: String(data.taskCode ?? ''),
            actionType: (data.actionType as ActionType) || 'update',
            summary: String(data.summary ?? ''),
            statusLabel: String(data.statusLabel ?? ''),
            actorName: String(data.actorName ?? ''),
            unitId: String(data.unitId ?? ''),
            unitName: String(data.unitName ?? ''),
            ownerId: String(data.ownerId ?? ''),
            createdAtIso: timestampToIso(data.createdAt),
          };
        })
        .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
      tracker.onSnapshotData(items.length, items.length * 512);
      onData(items);
    },
    (err) => {
      tracker.onSnapshotError(err?.message);
      try {
        handleFirestoreError(err, OperationType.LIST, colPath);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
  return () => {
    tracker.unregister();
    unsub();
  };
}

function buildSanitizedTaskFields(
  task: Omit<TaskItem, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>
) {
  return {
    code: clampStr(task.code, 40),
    title: clampStr(task.title, 1000),
    source: clampStr(task.source, 120),
    documentRef: clampStr(task.documentRef, 200),
    attachmentName: clampStr(task.attachmentName, 240),
    field: clampStr(task.field, 120),
    unitId: clampOptionalId(task.unitId),
    leadUnit: clampStr(task.leadUnit, 160),
    unitCategory: task.unitCategory === 'party_cell' ? 'party_cell' : 'commune',
    assigneeUid: clampOptionalId(task.assigneeUid),
    assigneeName: clampStr(task.assigneeName, 120),
    coordinatingUnits: clampStr(task.coordinatingUnits, 300),
    focalAgency: clampStr(task.focalAgency, 160),
    primaryLeader: clampStr(task.primaryLeader, 120),
    leaderRole: clampStr(task.leaderRole, 80),
    secondaryLeaders: clampStr(task.secondaryLeaders, 300),
    weight: Math.max(1, Math.min(3, Math.round(task.weight || 1))),
    deadline: clampStr(task.deadline, 20),
    completedDate: clampStr(task.completedDate, 20),
    status: task.status,
    progress: Math.max(0, Math.min(100, Math.round(task.progress || 0))),
    resultSummary: clampStr(task.resultSummary, 1500),
  };
}

export async function createTaskInFirestore(
  user: User,
  task: Omit<TaskItem, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>
): Promise<string> {
  const id = makeDocId('task');
  const path = `tasks/${id}`;
  try {
    const clean = buildSanitizedTaskFields(task);
    await setDoc(doc(db, 'tasks', id), {
      ...clean,
      ownerId: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await createLogInFirestore(user, {
      taskId: id,
      taskCode: clean.code,
      actionType: 'create',
      summary: `Giao nhiệm vụ ${clean.code} cho ${clean.leadUnit}${clean.assigneeName ? ` (đ/c ${clean.assigneeName})` : ''} · ${clean.primaryLeader} chỉ đạo.`,
      statusLabel: `${clean.status === 'completed' ? 'Đã hoàn thành' : 'Đang thực hiện'} · ${clean.progress}%`,
      unitId: clean.unitId,
      unitName: clean.leadUnit,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

async function commitWriteBatchOps(
  ops: Array<(batch: WriteBatch) => void>,
  chunkSize = 400
): Promise<void> {
  for (let i = 0; i < ops.length; i += chunkSize) {
    const batch = writeBatch(db);
    const slice = ops.slice(i, i + chunkSize);
    for (const apply of slice) {
      apply(batch);
    }
    await batch.commit();
    trackFirestoreWrite({
      collection: 'batch',
      action: 'Ghi gộp hàng loạt (WriteBatch)',
      kind: 'batch',
      docCount: slice.length,
      estimatedBytes: slice.length * 1024,
    });
  }
}

export async function createTasksBatchInFirestore(
  user: User,
  payloads: Array<Omit<TaskItem, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>>
): Promise<number> {
  if (payloads.length === 0) return 0;
  const path = 'tasks (batch)';
  try {
    const ops: Array<(batch: WriteBatch) => void> = [];
    const actorName = clampStr(user.displayName || user.email || 'Cán bộ Văn phòng', 120);

    for (let i = 0; i < payloads.length; i++) {
      const clean = buildSanitizedTaskFields(payloads[i]);
      const taskId = makeDocId(`task_${i}`);
      const logId = makeDocId(`log_${i}`);

      ops.push((batch) => {
        batch.set(doc(db, 'tasks', taskId), {
          ...clean,
          ownerId: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });

      ops.push((batch) => {
        batch.set(doc(db, 'activityLogs', logId), {
          taskId,
          taskCode: clampStr(clean.code, 60) || 'NV-VB',
          actionType: 'create' as ActionType,
          summary: clampStr(
            `Giao nhiệm vụ ${clean.code} (bóc tách AI từ ${clean.documentRef || clean.attachmentName || 'văn bản'}) cho ${clean.leadUnit}${clean.assigneeName ? ` (đ/c ${clean.assigneeName})` : ''}.`,
            800
          ),
          statusLabel: clampStr(
            `${clean.status === 'completed' ? 'Đã hoàn thành' : 'Đang thực hiện'} · ${clean.progress}%`,
            80
          ),
          actorName,
          unitId: clampOptionalId(clean.unitId),
          unitName: clampStr(clean.leadUnit, 160),
          ownerId: user.uid,
          createdAt: serverTimestamp(),
        });
      });
    }

    await commitWriteBatchOps(ops, 400);
    return payloads.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateTaskInFirestore(
  user: User,
  taskId: string,
  task: Omit<TaskItem, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>
): Promise<void> {
  const path = `tasks/${taskId}`;
  try {
    const clean = buildSanitizedTaskFields(task);
    await updateDoc(doc(db, 'tasks', taskId), {
      ...clean,
      updatedAt: serverTimestamp(),
    });
    await createLogInFirestore(user, {
      taskId,
      taskCode: clean.code,
      actionType: clean.status === 'completed' ? 'complete' : 'update',
      summary:
        clean.resultSummary.length > 0
          ? `Cập nhật ${clean.code}: ${clampStr(clean.resultSummary, 240)}`
          : `Cập nhật thông tin và tiến độ nhiệm vụ ${clean.code} (${clean.progress}%).`,
      statusLabel: `${clean.status === 'completed' ? 'Đã hoàn thành' : 'Đang thực hiện'} · ${clean.progress}%`,
      unitId: clean.unitId,
      unitName: clean.leadUnit,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateTaskProgressByMemberInFirestore(
  user: User,
  profile: UserProfileRecord | null,
  task: TaskItem,
  progressUpdate: {
    status: StoredTaskStatus;
    progress: number;
    completedDate: string;
    resultSummary: string;
  }
): Promise<void> {
  const path = `tasks/${task.id}`;
  const cleanProgress =
    progressUpdate.status === 'completed'
      ? 100
      : Math.max(0, Math.min(100, Math.round(progressUpdate.progress || 0)));
  const cleanCompletedDate =
    progressUpdate.status === 'completed' ? clampStr(progressUpdate.completedDate, 20) : '';
  const cleanSummary = clampStr(progressUpdate.resultSummary, 1500);

  try {
    await updateDoc(doc(db, 'tasks', task.id), {
      status: progressUpdate.status,
      progress: cleanProgress,
      completedDate: cleanCompletedDate,
      resultSummary: cleanSummary,
      updatedAt: serverTimestamp(),
    });
    await createLogInFirestore(user, {
      taskId: task.id,
      taskCode: task.code,
      actionType: progressUpdate.status === 'completed' ? 'complete' : 'update',
      summary:
        cleanSummary.length > 0
          ? `${profile?.unitName || task.leadUnit} cập nhật ${task.code}: ${clampStr(cleanSummary, 240)}`
          : `${profile?.unitName || task.leadUnit} cập nhật tiến độ ${task.code} (${cleanProgress}%).`,
      statusLabel: `${progressUpdate.status === 'completed' ? 'Đã hoàn thành' : progressUpdate.status === 'paused' ? 'Tạm dừng' : 'Đang thực hiện'} · ${cleanProgress}%`,
      unitId: profile?.unitId || task.unitId,
      unitName: profile?.unitName || task.leadUnit,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateTaskByUnitLeaderInFirestore(
  user: User,
  profile: UserProfileRecord | null,
  task: TaskItem,
  updates: {
    assigneeUid: string;
    assigneeName: string;
    status: StoredTaskStatus;
    progress: number;
    completedDate: string;
    resultSummary: string;
  }
): Promise<void> {
  const path = `tasks/${task.id}`;
  const cleanAssigneeUid = clampOptionalId(updates.assigneeUid);
  const cleanAssigneeName = clampStr(updates.assigneeName, 120);
  const cleanProgress =
    updates.status === 'completed'
      ? 100
      : Math.max(0, Math.min(100, Math.round(updates.progress || 0)));
  const cleanCompletedDate =
    updates.status === 'completed' ? clampStr(updates.completedDate, 20) : '';
  const cleanSummary = clampStr(updates.resultSummary, 1500);

  try {
    await updateDoc(doc(db, 'tasks', task.id), {
      assigneeUid: cleanAssigneeUid,
      assigneeName: cleanAssigneeName,
      status: updates.status,
      progress: cleanProgress,
      completedDate: cleanCompletedDate,
      resultSummary: cleanSummary,
      updatedAt: serverTimestamp(),
    });
    const reassignedNote =
      cleanAssigneeName && cleanAssigneeName !== task.assigneeName
        ? ` · Phân công đ/c ${cleanAssigneeName}`
        : '';
    await createLogInFirestore(user, {
      taskId: task.id,
      taskCode: task.code,
      actionType: updates.status === 'completed' ? 'complete' : 'update',
      summary:
        cleanSummary.length > 0
          ? `${profile?.unitName || task.leadUnit} cập nhật ${task.code}${reassignedNote}: ${clampStr(cleanSummary, 220)}`
          : `${profile?.unitName || task.leadUnit} điều phối & cập nhật tiến độ ${task.code} (${cleanProgress}%)${reassignedNote}.`,
      statusLabel: `${updates.status === 'completed' ? 'Đã hoàn thành' : updates.status === 'paused' ? 'Tạm dừng' : 'Đang thực hiện'} · ${cleanProgress}%`,
      unitId: profile?.unitId || task.unitId,
      unitName: profile?.unitName || task.leadUnit,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteTaskInFirestore(
  user: User,
  task: TaskItem
): Promise<void> {
  const path = `tasks/${task.id}`;
  try {
    await deleteDoc(doc(db, 'tasks', task.id));
    await createLogInFirestore(user, {
      taskId: task.id,
      taskCode: task.code,
      actionType: 'delete',
      summary: `Xóa nhiệm vụ ${task.code} khỏi danh sách theo dõi.`,
      statusLabel: 'Đã xóa',
      unitId: task.unitId,
      unitName: task.leadUnit,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function upsertTargetInFirestore(
  user: User,
  target: Omit<TargetItem, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>,
  existingId?: string,
  memberOnlyUpdate = false,
  memberProfile?: UserProfileRecord | null
): Promise<void> {
  const id = existingId || makeDocId('target');
  const path = `targets/${id}`;
  const cleanPeriodType = normalizeTargetPeriodType(target.periodType);
  const cleanPeriodLabel = clampStr(
    normalizeTargetPeriodLabel(cleanPeriodType, target.periodLabel),
    80
  );
  const cleanSourceDocument = clampStr(target.sourceDocument, 200);
  const cleanUnitId = clampOptionalId(target.unitId);
  const cleanLeadUnit = clampStr(target.leadUnit, 160);
  const cleanActualValue = clampStr(target.actualValue, 200);
  const cleanActualNumeric = Math.max(0, Number(target.actualNumeric) || 0);
  const cleanNote = clampStr(target.note, 500);

  try {
    if (existingId && memberOnlyUpdate) {
      await updateDoc(doc(db, 'targets', id), {
        actualValue: cleanActualValue,
        actualNumeric: cleanActualNumeric,
        note: cleanNote,
        updatedAt: serverTimestamp(),
      });
    } else if (existingId) {
      await updateDoc(doc(db, 'targets', id), {
        category: target.category,
        periodType: cleanPeriodType,
        periodLabel: cleanPeriodLabel,
        sourceDocument: cleanSourceDocument,
        orderIndex: Math.max(1, Math.min(500, Math.round(target.orderIndex || 1))),
        name: clampStr(target.name, 300),
        unit: clampStr(target.unit, 100),
        planValue: clampStr(target.planValue, 200),
        actualValue: cleanActualValue,
        planNumeric: Math.max(0, Number(target.planNumeric) || 0),
        actualNumeric: cleanActualNumeric,
        unitId: cleanUnitId,
        leadUnit: cleanLeadUnit,
        note: cleanNote,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'targets', id), {
        category: target.category,
        periodType: cleanPeriodType,
        periodLabel: cleanPeriodLabel,
        sourceDocument: cleanSourceDocument,
        orderIndex: Math.max(1, Math.min(500, Math.round(target.orderIndex || 1))),
        name: clampStr(target.name, 300),
        unit: clampStr(target.unit, 100),
        planValue: clampStr(target.planValue, 200),
        actualValue: cleanActualValue,
        planNumeric: Math.max(0, Number(target.planNumeric) || 0),
        actualNumeric: cleanActualNumeric,
        unitId: cleanUnitId,
        leadUnit: cleanLeadUnit,
        note: cleanNote,
        ownerId: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await createLogInFirestore(user, {
      taskId: id,
      taskCode: `CT-${target.category.toUpperCase()}`,
      actionType: 'target_update',
      summary: `${existingId ? 'Cập nhật' : 'Bổ sung'} chỉ tiêu "${clampStr(target.name, 120)}" (${cleanPeriodLabel}): thực hiện ${cleanActualValue || 'chưa nhập'}.`,
      statusLabel:
        target.planNumeric > 0
          ? `${Math.round((cleanActualNumeric / target.planNumeric) * 100)}% kế hoạch`
          : 'Đã ghi nhận',
      unitId: memberProfile?.unitId || cleanUnitId,
      unitName: memberProfile?.unitName || cleanLeadUnit,
    });
  } catch (err) {
    handleFirestoreError(err, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function createTargetsBatchInFirestore(
  user: User,
  payloads: Array<
    Omit<TargetItem, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>
  >
): Promise<number> {
  if (payloads.length === 0) return 0;
  const path = 'targets (batch)';
  try {
    const ops: Array<(batch: WriteBatch) => void> = [];
    const actorName = clampStr(
      user.displayName || user.email || 'Cán bộ Văn phòng',
      120
    );
    const validCategories = new Set(['kt_xh', 'nq_57', 'ket_nap', 'dau_tu_cong']);

    for (let i = 0; i < payloads.length; i++) {
      const t = payloads[i];
      const cleanName = clampStr(t.name, 300);
      if (cleanName.length < 2) continue;

      const cleanCategory = validCategories.has(t.category)
        ? t.category
        : 'kt_xh';
      const cleanPeriodType = normalizeTargetPeriodType(t.periodType);
      const cleanPeriodLabel = clampStr(
        normalizeTargetPeriodLabel(cleanPeriodType, t.periodLabel),
        80
      );
      const cleanSourceDocument = clampStr(t.sourceDocument, 200);
      const cleanUnitId = clampOptionalId(t.unitId);
      const cleanLeadUnit = clampStr(t.leadUnit, 160);
      const cleanPlanValue = clampStr(t.planValue, 200);
      const cleanActualValue = clampStr(t.actualValue, 200);
      const cleanPlanNumeric = Math.max(0, Number(t.planNumeric) || 0);
      const cleanActualNumeric = Math.max(0, Number(t.actualNumeric) || 0);
      const cleanNote = clampStr(t.note, 500);
      const cleanOrder = Math.max(
        1,
        Math.min(500, Math.round(t.orderIndex || i + 1))
      );

      const targetId = makeDocId(`target_${i}`);
      const logId = makeDocId(`tlog_${i}`);

      ops.push((batch) => {
        batch.set(doc(db, 'targets', targetId), {
          category: cleanCategory,
          periodType: cleanPeriodType,
          periodLabel: cleanPeriodLabel,
          sourceDocument: cleanSourceDocument,
          orderIndex: cleanOrder,
          name: cleanName,
          unit: clampStr(t.unit, 100),
          planValue: cleanPlanValue,
          actualValue: cleanActualValue,
          planNumeric: cleanPlanNumeric,
          actualNumeric: cleanActualNumeric,
          unitId: cleanUnitId,
          leadUnit: cleanLeadUnit,
          note: cleanNote,
          ownerId: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });

      ops.push((batch) => {
        batch.set(doc(db, 'activityLogs', logId), {
          taskId: targetId,
          taskCode: clampStr(`CT-${cleanCategory.toUpperCase()}`, 60),
          actionType: 'target_update' as ActionType,
          summary: clampStr(
            `Bổ sung chỉ tiêu "${cleanName}" (${cleanPeriodLabel}, bóc tách AI): kế hoạch ${cleanPlanValue || 'chưa rõ'}, thực hiện ${cleanActualValue || 'chưa nhập'}.`,
            800
          ),
          statusLabel: clampStr(
            cleanPlanNumeric > 0
              ? `${Math.round((cleanActualNumeric / cleanPlanNumeric) * 100)}% kế hoạch`
              : 'Đã ghi nhận',
            80
          ),
          actorName,
          unitId: cleanUnitId,
          unitName: cleanLeadUnit,
          ownerId: user.uid,
          createdAt: serverTimestamp(),
        });
      });
    }

    if (ops.length === 0) return 0;
    await commitWriteBatchOps(ops, 400);
    return Math.round(ops.length / 2);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export interface TargetReconciliationOperation {
  action: 'create' | 'update';
  existingId?: string;
  existingTarget?: TargetItem;
  payload: Omit<TargetItem, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>;
}

export async function reconcileTargetsBatchInFirestore(
  user: User,
  operations: TargetReconciliationOperation[],
  memberOnlyUpdate = false,
  memberProfile?: UserProfileRecord | null
): Promise<{ createdCount: number; updatedCount: number }> {
  if (operations.length === 0) return { createdCount: 0, updatedCount: 0 };
  const path = 'targets (reconcile batch)';
  try {
    const ops: Array<(batch: WriteBatch) => void> = [];
    const actorName = clampStr(
      user.displayName || user.email || 'Cán bộ Văn phòng',
      120
    );
    const validCategories = new Set(['kt_xh', 'nq_57', 'ket_nap', 'dau_tu_cong']);
    let createdCount = 0;
    let updatedCount = 0;

    for (let i = 0; i < operations.length; i++) {
      const op = operations[i];
      const t = op.payload;
      const cleanName = clampStr(t.name, 300);
      if (cleanName.length < 2) continue;

      const cleanCategory = validCategories.has(t.category)
        ? t.category
        : 'kt_xh';
      const cleanPeriodType = normalizeTargetPeriodType(t.periodType);
      const cleanPeriodLabel = clampStr(
        normalizeTargetPeriodLabel(cleanPeriodType, t.periodLabel),
        80
      );
      const cleanSourceDocument = clampStr(t.sourceDocument, 200);
      const cleanUnitId = clampOptionalId(t.unitId);
      const cleanLeadUnit = clampStr(t.leadUnit, 160);
      const cleanPlanValue = clampStr(t.planValue, 200);
      const cleanActualValue = clampStr(t.actualValue, 200);
      const cleanPlanNumeric = Math.max(0, Number(t.planNumeric) || 0);
      const cleanActualNumeric = Math.max(0, Number(t.actualNumeric) || 0);
      const cleanNote = clampStr(t.note, 500);
      const cleanOrder = Math.max(
        1,
        Math.min(500, Math.round(t.orderIndex || i + 1))
      );

      if (op.action === 'update' && op.existingId) {
        const targetId = op.existingId;
        const logId = makeDocId(`tupd_${i}`);
        const planRefNum = memberOnlyUpdate
          ? Math.max(0, Number(op.existingTarget?.planNumeric ?? cleanPlanNumeric) || 0)
          : cleanPlanNumeric;
        const logUnitId = memberOnlyUpdate
          ? clampOptionalId(memberProfile?.unitId || op.existingTarget?.unitId || cleanUnitId)
          : cleanUnitId;
        const logUnitName = memberOnlyUpdate
          ? clampStr(memberProfile?.unitName || op.existingTarget?.leadUnit || cleanLeadUnit, 160)
          : cleanLeadUnit;

        if (memberOnlyUpdate) {
          ops.push((batch) => {
            batch.update(doc(db, 'targets', targetId), {
              actualValue: cleanActualValue,
              actualNumeric: cleanActualNumeric,
              note: cleanNote,
              updatedAt: serverTimestamp(),
            });
          });
        } else {
          ops.push((batch) => {
            batch.update(doc(db, 'targets', targetId), {
              category: cleanCategory,
              periodType: cleanPeriodType,
              periodLabel: cleanPeriodLabel,
              sourceDocument: cleanSourceDocument,
              orderIndex: cleanOrder,
              name: cleanName,
              unit: clampStr(t.unit, 100),
              planValue: cleanPlanValue,
              actualValue: cleanActualValue,
              planNumeric: cleanPlanNumeric,
              actualNumeric: cleanActualNumeric,
              unitId: cleanUnitId,
              leadUnit: cleanLeadUnit,
              note: cleanNote,
              updatedAt: serverTimestamp(),
            });
          });
        }

        ops.push((batch) => {
          batch.set(doc(db, 'activityLogs', logId), {
            taskId: targetId,
            taskCode: clampStr(`CT-${cleanCategory.toUpperCase()}`, 60),
            actionType: 'target_update' as ActionType,
            summary: clampStr(
              `Cập nhật kết quả chỉ tiêu "${cleanName}" (${cleanPeriodLabel}, đối chiếu AI${cleanSourceDocument ? ` từ ${cleanSourceDocument}` : ''}): thực hiện ${cleanActualValue || 'chưa nhập'}.`,
              800
            ),
            statusLabel: clampStr(
              planRefNum > 0
                ? `${Math.round((cleanActualNumeric / planRefNum) * 100)}% kế hoạch`
                : 'Đã cập nhật',
              80
            ),
            actorName,
            unitId: logUnitId,
            unitName: logUnitName,
            ownerId: user.uid,
            createdAt: serverTimestamp(),
          });
        });
        updatedCount += 1;
      } else if (!memberOnlyUpdate) {
        const targetId = makeDocId(`target_${i}`);
        const logId = makeDocId(`tnew_${i}`);
        ops.push((batch) => {
          batch.set(doc(db, 'targets', targetId), {
            category: cleanCategory,
            periodType: cleanPeriodType,
            periodLabel: cleanPeriodLabel,
            sourceDocument: cleanSourceDocument,
            orderIndex: cleanOrder,
            name: cleanName,
            unit: clampStr(t.unit, 100),
            planValue: cleanPlanValue,
            actualValue: cleanActualValue,
            planNumeric: cleanPlanNumeric,
            actualNumeric: cleanActualNumeric,
            unitId: cleanUnitId,
            leadUnit: cleanLeadUnit,
            note: cleanNote,
            ownerId: user.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        });

        ops.push((batch) => {
          batch.set(doc(db, 'activityLogs', logId), {
            taskId: targetId,
            taskCode: clampStr(`CT-${cleanCategory.toUpperCase()}`, 60),
            actionType: 'target_update' as ActionType,
            summary: clampStr(
              `Bổ sung chỉ tiêu "${cleanName}" (${cleanPeriodLabel}, bóc tách AI${cleanSourceDocument ? ` từ ${cleanSourceDocument}` : ''}): kế hoạch ${cleanPlanValue || 'chưa rõ'}, thực hiện ${cleanActualValue || 'chưa nhập'}.`,
              800
            ),
            statusLabel: clampStr(
              cleanPlanNumeric > 0
                ? `${Math.round((cleanActualNumeric / cleanPlanNumeric) * 100)}% kế hoạch`
                : 'Đã ghi nhận',
              80
            ),
            actorName,
            unitId: cleanUnitId,
            unitName: cleanLeadUnit,
            ownerId: user.uid,
            createdAt: serverTimestamp(),
          });
        });
        createdCount += 1;
      }
    }

    if (ops.length === 0) return { createdCount: 0, updatedCount: 0 };
    await commitWriteBatchOps(ops, 400);
    return { createdCount, updatedCount };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function createLogInFirestore(
  user: User,
  entry: {
    taskId: string;
    taskCode: string;
    actionType: ActionType;
    summary: string;
    statusLabel: string;
    unitId?: string;
    unitName?: string;
  }
): Promise<void> {
  const id = makeDocId('log');
  const path = `activityLogs/${id}`;
  try {
    await setDoc(doc(db, 'activityLogs', id), {
      taskId: clampOptionalId(entry.taskId),
      taskCode: clampStr(entry.taskCode, 60) || 'HE-THONG',
      actionType: entry.actionType,
      summary: clampStr(entry.summary, 800),
      statusLabel: clampStr(entry.statusLabel, 80),
      actorName: clampStr(user.displayName || user.email || 'Cán bộ Văn phòng', 120),
      unitId: clampOptionalId(entry.unitId),
      unitName: clampStr(entry.unitName, 160),
      ownerId: user.uid,
      createdAt: serverTimestamp(),
    });
    trackFirestoreWrite({
      collection: 'activityLogs',
      action: `Ghi nhật ký (${entry.taskCode || 'HE-THONG'})`,
      kind: 'write',
      docCount: 1,
      estimatedBytes: 768,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function upsertUnitInFirestore(
  user: User,
  payload: Omit<UnitConfig, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>,
  existingUnit: UnitConfig | null,
  syncTargets: {
    tasks: TaskItem[];
    targets: TargetItem[];
    users: UserProfileRecord[];
    invites: UserInviteRecord[];
  }
): Promise<string> {
  const id = existingUnit?.id || makeDocId('unit');
  const path = `units/${id}`;
  const cleanCode = clampStr(payload.code, 40).replace(/[^A-Za-z0-9_-]/g, '-');
  const cleanName = clampStr(payload.name, 160);
  const cleanHeadName = clampStr(payload.headName, 120);
  const cleanHeadTitle = clampStr(payload.headTitle, 120);
  const cleanOrder = Math.max(1, Math.min(500, Math.round(payload.sortOrder || 1)));

  try {
    if (existingUnit) {
      await updateDoc(doc(db, 'units', id), {
        code: cleanCode,
        name: cleanName,
        category: payload.category,
        isFocalAgency: Boolean(payload.isFocalAgency),
        headName: cleanHeadName,
        headTitle: cleanHeadTitle,
        sortOrder: cleanOrder,
        active: Boolean(payload.active),
        updatedAt: serverTimestamp(),
      });

      // Cascade name/category sync across tasks, targets, users, and invites linked to this unit
      if (existingUnit.name !== cleanName || existingUnit.category !== payload.category) {
        const cascadeOps: Array<(batch: WriteBatch) => void> = [];

        for (const t of syncTargets.tasks) {
          if (t.unitId === id || t.leadUnit === existingUnit.name) {
            cascadeOps.push((batch) => {
              batch.update(doc(db, 'tasks', t.id), {
                unitId: id,
                leadUnit: cleanName,
                unitCategory: payload.category,
                updatedAt: serverTimestamp(),
              });
            });
          }
        }
        for (const tg of syncTargets.targets) {
          if (tg.unitId === id || tg.leadUnit === existingUnit.name) {
            cascadeOps.push((batch) => {
              batch.update(doc(db, 'targets', tg.id), {
                unitId: id,
                leadUnit: cleanName,
                updatedAt: serverTimestamp(),
              });
            });
          }
        }
        for (const u of syncTargets.users) {
          if (u.unitId === id || u.unitName === existingUnit.name) {
            cascadeOps.push((batch) => {
              batch.update(doc(db, 'users', u.uid), {
                unitId: id,
                unitName: cleanName,
                department: cleanName,
                updatedAt: serverTimestamp(),
              });
            });
          }
        }
        for (const inv of syncTargets.invites) {
          if (inv.unitId === id || inv.unitName === existingUnit.name) {
            cascadeOps.push((batch) => {
              batch.update(doc(db, 'userInvites', inv.id), {
                unitId: id,
                unitName: cleanName,
                updatedAt: serverTimestamp(),
              });
            });
          }
        }
        if (cascadeOps.length > 0) {
          await commitWriteBatchOps(cascadeOps, 400);
        }
      }
    } else {
      await setDoc(doc(db, 'units', id), {
        code: cleanCode,
        name: cleanName,
        category: payload.category,
        isFocalAgency: Boolean(payload.isFocalAgency),
        headName: cleanHeadName,
        headTitle: cleanHeadTitle,
        sortOrder: cleanOrder,
        active: Boolean(payload.active),
        ownerId: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await createLogInFirestore(user, {
      taskId: id,
      taskCode: cleanCode,
      actionType: 'config_update',
      summary: `${existingUnit ? 'Cập nhật cấu hình' : 'Thêm mới'} đơn vị "${cleanName}" (${cleanCode}).`,
      statusLabel: payload.active ? 'Đang hoạt động' : 'Tạm ngưng',
      unitId: id,
      unitName: cleanName,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, existingUnit ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteUnitInFirestore(user: User, unit: UnitConfig): Promise<void> {
  const path = `units/${unit.id}`;
  try {
    await deleteDoc(doc(db, 'units', unit.id));
    await createLogInFirestore(user, {
      taskId: unit.id,
      taskCode: unit.code,
      actionType: 'config_update',
      summary: `Xóa đơn vị "${unit.name}" (${unit.code}) khỏi danh mục cấu hình.`,
      statusLabel: 'Đã xóa đơn vị',
      unitId: '',
      unitName: unit.name,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function updateUserAssignmentInFirestore(
  adminUser: User,
  targetUser: UserProfileRecord,
  updates: {
    displayName: string;
    unitId: string;
    unitName: string;
    jobTitle: string;
    role: UserRole;
    roles?: UserRole[];
    active: boolean;
  }
): Promise<void> {
  const path = `users/${targetUser.uid}`;
  const cleanName = clampStr(updates.displayName, 120);
  const cleanUnitId = clampOptionalId(updates.unitId);
  const cleanUnitName = clampStr(updates.unitName, 160);
  const cleanJobTitle = clampStr(updates.jobTitle, 120);
  const isProtectedRootAdmin =
    targetUser.email.toLowerCase() === ADMIN_EMAIL.toLowerCase();
  const isSelfAccount = targetUser.uid === adminUser.uid;
  const targetExistingRoles = getUserRoles(targetUser);
  const requestedRoles = normalizeUserRoles(updates.roles, updates.role);
  const effectiveRoles: UserRole[] = isProtectedRootAdmin
    ? normalizeUserRoles(['admin', ...targetExistingRoles], 'admin')
    : isSelfAccount
    ? targetExistingRoles
    : requestedRoles;
  const effectiveRole: UserRole = getPrimaryUserRole(effectiveRoles);
  const effectiveActive =
    isProtectedRootAdmin || isSelfAccount ? true : Boolean(updates.active);

  const shouldHoldAdminGrant =
    effectiveActive &&
    (effectiveRoles.includes('admin') ||
      isPartyOfficeUnitLeader({
        role: effectiveRole,
        roles: effectiveRoles,
        unitId: cleanUnitId,
        unitName: cleanUnitName,
        active: effectiveActive,
      }));
  const roleLabel = formatRoleDisplayLabel({
    role: effectiveRole,
    roles: effectiveRoles,
    unitId: cleanUnitId,
    unitName: cleanUnitName,
  });

  try {
    const batch = writeBatch(db);
    // Avoid touching `roles` when editing own profile so Firestore anti-self-role-change rule stays satisfied even on legacy docs without `roles`
    const userUpdatePayload: Record<string, unknown> = {
      displayName: cleanName,
      unitId: cleanUnitId,
      unitName: cleanUnitName,
      department: cleanUnitName || 'Chưa phân công đơn vị',
      jobTitle: cleanJobTitle,
      role: effectiveRole,
      active: effectiveActive,
      updatedAt: serverTimestamp(),
    };
    if (!isSelfAccount) {
      userUpdatePayload.roles = effectiveRoles;
    }
    batch.update(doc(db, 'users', targetUser.uid), userUpdatePayload);
    batch.set(doc(db, 'unitDirectory', targetUser.uid), {
      displayName: cleanName,
      unitId: cleanUnitId,
      unitName: cleanUnitName,
      jobTitle: cleanJobTitle,
      role: effectiveRole,
      roles: effectiveRoles,
      active: effectiveActive,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    trackFirestoreWrite({
      collection: 'users',
      action: 'Cập nhật phân công nhân sự & danh bạ đơn vị',
      kind: 'batch',
      docCount: 2,
    });

    if (!isProtectedRootAdmin && !isSelfAccount) {
      const adminRef = doc(db, 'admins', targetUser.uid);
      const adminSnap = await getDoc(adminRef);
      if (shouldHoldAdminGrant && !adminSnap.exists()) {
        await setDoc(adminRef, {
          grantedBy: adminUser.uid,
          createdAt: serverTimestamp(),
        });
      } else if (!shouldHoldAdminGrant && adminSnap.exists()) {
        await deleteDoc(adminRef);
      }
    }

    await createLogInFirestore(adminUser, {
      taskId: targetUser.uid,
      taskCode: 'NHAN-SU',
      actionType: 'config_update',
      summary: `Phân công cán bộ ${cleanName} (${targetUser.email}) thuộc ${cleanUnitName || 'Chưa gán đơn vị'} · Vai trò: ${roleLabel}.`,
      statusLabel: effectiveActive ? 'Đang hoạt động' : 'Tạm khóa',
      unitId: cleanUnitId,
      unitName: cleanUnitName,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function upsertUserInviteInFirestore(
  adminUser: User,
  payload: {
    email: string;
    displayName: string;
    unitId: string;
    unitName: string;
    jobTitle: string;
    role: UserRole;
    roles?: UserRole[];
  },
  existingInvite: UserInviteRecord | null
): Promise<void> {
  const cleanEmail = clampStr(payload.email, 160).toLowerCase();
  const id = existingInvite?.id || normalizeEmailToInviteId(cleanEmail);
  const path = `userInvites/${id}`;
  const normalizedRoles = normalizeUserRoles(payload.roles, payload.role);
  const primaryRole = getPrimaryUserRole(normalizedRoles);
  const roleLabel = formatRoleDisplayLabel({
    role: primaryRole,
    roles: normalizedRoles,
    unitId: payload.unitId,
    unitName: payload.unitName,
  });

  try {
    if (existingInvite) {
      await updateDoc(doc(db, 'userInvites', id), {
        displayName: clampStr(payload.displayName, 120),
        unitId: clampOptionalId(payload.unitId),
        unitName: clampStr(payload.unitName, 160),
        jobTitle: clampStr(payload.jobTitle, 120),
        role: primaryRole,
        roles: normalizedRoles,
        status: existingInvite.status,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'userInvites', id), {
        email: cleanEmail,
        displayName: clampStr(payload.displayName, 120),
        unitId: clampOptionalId(payload.unitId),
        unitName: clampStr(payload.unitName, 160),
        jobTitle: clampStr(payload.jobTitle, 120),
        role: primaryRole,
        roles: normalizedRoles,
        status: 'pending',
        createdBy: adminUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await createLogInFirestore(adminUser, {
      taskId: id,
      taskCode: 'MOI-CAN-BO',
      actionType: 'config_update',
      summary: `${existingInvite ? 'Cập nhật phân công' : 'Khai báo trước'} tài khoản ${payload.displayName} (${cleanEmail}) vào ${payload.unitName} · Vai trò: ${roleLabel}.`,
      statusLabel: 'Đã đồng bộ',
      unitId: payload.unitId,
      unitName: payload.unitName,
    });
  } catch (err) {
    handleFirestoreError(err, existingInvite ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteUserInviteInFirestore(
  adminUser: User,
  invite: UserInviteRecord
): Promise<void> {
  const path = `userInvites/${invite.id}`;
  try {
    await deleteDoc(doc(db, 'userInvites', invite.id));
    await createLogInFirestore(adminUser, {
      taskId: invite.id,
      taskCode: 'MOI-CAN-BO',
      actionType: 'config_update',
      summary: `Hủy khai báo chờ đăng nhập của ${invite.displayName} (${invite.email}).`,
      statusLabel: 'Đã hủy lời mời',
      unitId: invite.unitId,
      unitName: invite.unitName,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

/**
 * Seed default commune units / Party cells & backfill unitId on existing tasks and targets.
 */
export async function syncDefaultUnitsAndLinksInFirestore(
  adminUser: User,
  defaultUnits: UnitConfig[],
  existingUnits: UnitConfig[],
  tasks: TaskItem[],
  targets: TargetItem[],
  existingUsers: UserProfileRecord[] = []
): Promise<{ createdUnits: number; linkedTasks: number; linkedTargets: number; syncedDirectory: number }> {
  try {
    const ops: Array<(batch: WriteBatch) => void> = [];
    const unitByName = new Map<string, UnitConfig>();
    for (const u of existingUnits) {
      unitByName.set(u.name.trim(), u);
    }

    let createdUnits = 0;
    for (const def of defaultUnits) {
      if (!unitByName.has(def.name.trim())) {
        ops.push((batch) => {
          batch.set(doc(db, 'units', def.id), {
            code: def.code,
            name: def.name,
            category: def.category,
            isFocalAgency: def.isFocalAgency,
            headName: def.headName,
            headTitle: def.headTitle,
            sortOrder: def.sortOrder,
            active: true,
            ownerId: adminUser.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        });
        unitByName.set(def.name.trim(), def);
        createdUnits += 1;
      }
    }

    let linkedTasks = 0;
    for (const t of tasks) {
      const matched = unitByName.get(t.leadUnit.trim());
      if (matched && t.unitId !== matched.id) {
        ops.push((batch) => {
          batch.update(doc(db, 'tasks', t.id), {
            unitId: matched.id,
            unitCategory: matched.category,
            assigneeUid: t.assigneeUid ?? '',
            assigneeName: t.assigneeName ?? '',
            updatedAt: serverTimestamp(),
          });
        });
        linkedTasks += 1;
      }
    }

    let linkedTargets = 0;
    for (const tg of targets) {
      const matched = unitByName.get(tg.leadUnit.trim());
      if (matched && tg.unitId !== matched.id) {
        ops.push((batch) => {
          batch.update(doc(db, 'targets', tg.id), {
            unitId: matched.id,
            updatedAt: serverTimestamp(),
          });
        });
        linkedTargets += 1;
      }
    }

    let syncedDirectory = 0;
    for (const u of existingUsers) {
      if (!u.uid) continue;
      const uRoles = getUserRoles(u);
      ops.push((batch) => {
        batch.set(doc(db, 'unitDirectory', u.uid), {
          displayName: clampStr(u.displayName, 120) || 'Cán bộ',
          unitId: clampOptionalId(u.unitId),
          unitName: clampStr(u.unitName, 160),
          jobTitle: clampStr(u.jobTitle, 120),
          role: getPrimaryUserRole(uRoles),
          roles: uRoles,
          active: u.active !== false,
          updatedAt: serverTimestamp(),
        });
      });
      syncedDirectory += 1;
    }

    if (ops.length > 0) {
      await commitWriteBatchOps(ops, 400);
      await createLogInFirestore(adminUser, {
        taskId: 'sync_units',
        taskCode: 'DONG-BO',
        actionType: 'config_update',
        summary: `Đồng bộ danh mục: tạo mới ${createdUnits} đơn vị, ánh xạ ${linkedTasks} nhiệm vụ, ${linkedTargets} chỉ tiêu và cập nhật ${syncedDirectory} danh bạ chuyên viên.`,
        statusLabel: 'Đồng bộ thành công',
        unitId: '',
        unitName: 'Toàn hệ thống',
      });
    }

    return { createdUnits, linkedTasks, linkedTargets, syncedDirectory };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'units/tasks/targets (sync)');
  }
}

function mapStorageConfigDoc(id: string, d: Record<string, unknown>): StorageConfigRecord {
  const gs = (d.googleSheets ?? {}) as Record<string, unknown>;
  const gd = (d.googleDrive ?? {}) as Record<string, unknown>;
  const supa = (d.supabase ?? {}) as Record<string, unknown>;

  return {
    id,
    googleSheets: {
      enabled: Boolean(gs.enabled),
      spreadsheetId: clampStr(String(gs.spreadsheetId ?? ''), 160),
      spreadsheetTitle: clampStr(String(gs.spreadsheetTitle ?? ''), 200),
      tasksSheetName:
        clampStr(String(gs.tasksSheetName ?? ''), 80) ||
        DEFAULT_STORAGE_CONFIG.googleSheets.tasksSheetName,
      targetsSheetName:
        clampStr(String(gs.targetsSheetName ?? ''), 80) ||
        DEFAULT_STORAGE_CONFIG.googleSheets.targetsSheetName,
      logsSheetName:
        clampStr(String(gs.logsSheetName ?? ''), 80) ||
        DEFAULT_STORAGE_CONFIG.googleSheets.logsSheetName,
      linkedAccountEmail: clampStr(String(gs.linkedAccountEmail ?? ''), 160),
      lastSyncAtIso: clampStr(String(gs.lastSyncAtIso ?? ''), 40),
      lastSyncCount: Math.max(0, Number(gs.lastSyncCount ?? 0) || 0),
    },
    googleDrive: {
      enabled: Boolean(gd.enabled),
      rootFolderName:
        clampStr(String(gd.rootFolderName ?? ''), 80) ||
        DEFAULT_STORAGE_CONFIG.googleDrive.rootFolderName,
      rootFolderId: clampStr(String(gd.rootFolderId ?? ''), 160),
      docsFolderName:
        clampStr(String(gd.docsFolderName ?? ''), 80) ||
        DEFAULT_STORAGE_CONFIG.googleDrive.docsFolderName,
      docsFolderId: clampStr(String(gd.docsFolderId ?? ''), 160),
      backupsFolderName:
        clampStr(String(gd.backupsFolderName ?? ''), 80) ||
        DEFAULT_STORAGE_CONFIG.googleDrive.backupsFolderName,
      backupsFolderId: clampStr(String(gd.backupsFolderId ?? ''), 160),
      autoArchiveAiDocs: Boolean(gd.autoArchiveAiDocs),
      linkedAccountEmail: clampStr(String(gd.linkedAccountEmail ?? ''), 160),
      lastTestAtIso: clampStr(String(gd.lastTestAtIso ?? ''), 40),
      lastSyncAtIso: clampStr(String(gd.lastSyncAtIso ?? ''), 40),
      lastBackupFileName: clampStr(String(gd.lastBackupFileName ?? ''), 200),
      lastBackupFileUrl: clampStr(String(gd.lastBackupFileUrl ?? ''), 400),
    },
    supabase: {
      enabled: Boolean(supa.enabled),
      projectUrl: clampStr(String(supa.projectUrl ?? ''), 300),
      schemaName:
        clampStr(String(supa.schemaName ?? ''), 64) ||
        DEFAULT_STORAGE_CONFIG.supabase.schemaName,
      tasksTable:
        clampStr(String(supa.tasksTable ?? ''), 64) ||
        DEFAULT_STORAGE_CONFIG.supabase.tasksTable,
      targetsTable:
        clampStr(String(supa.targetsTable ?? ''), 64) ||
        DEFAULT_STORAGE_CONFIG.supabase.targetsTable,
      unitsTable:
        clampStr(String(supa.unitsTable ?? ''), 64) ||
        DEFAULT_STORAGE_CONFIG.supabase.unitsTable,
      logsTable:
        clampStr(String(supa.logsTable ?? ''), 64) ||
        DEFAULT_STORAGE_CONFIG.supabase.logsTable,
      accountLabel: clampStr(String(supa.accountLabel ?? ''), 120),
      lastTestAtIso: clampStr(String(supa.lastTestAtIso ?? ''), 40),
      lastSyncAtIso: clampStr(String(supa.lastSyncAtIso ?? ''), 40),
      lastSyncCount: Math.max(0, Number(supa.lastSyncCount ?? 0) || 0),
    },
    ownerId: String(d.ownerId ?? ''),
    createdAtIso: timestampToIso(d.createdAt),
    updatedAtIso: timestampToIso(d.updatedAt),
  };
}

export async function fetchStorageConfigOnce(
  isAdmin: boolean
): Promise<StorageConfigRecord | null> {
  if (!isAdmin) return null;
  const col = FIRESTORE_COLLECTIONS.storageConfigs;
  const docId = FIRESTORE_SINGLETON_DOCS.storageConfig;
  const path = `${col}/${docId}`;
  try {
    const snap = await getDoc(doc(db, col, docId));
    trackFirestoreRead({
      collection: col,
      action: 'Tải cấu hình lưu trữ ngoài (1 lần)',
      docCount: snap.exists() ? 1 : 0,
      estimatedBytes: snap.exists() ? estimatePayloadBytes(snap.data()) : 0,
    });
    if (!snap.exists()) return null;
    return mapStorageConfigDoc(snap.id, snap.data());
  } catch (err) {
    trackFirestoreRead({
      collection: col,
      action: 'Tải cấu hình lưu trữ ngoài (1 lần)',
      docCount: 0,
      status: 'error',
    });
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export function subscribeStorageConfig(
  isAdmin: boolean,
  onData: (config: StorageConfigRecord | null) => void,
  onError: (err: Error) => void
): () => void {
  if (!isAdmin) {
    onData(null);
    return () => {};
  }
  const col = FIRESTORE_COLLECTIONS.storageConfigs;
  const docId = FIRESTORE_SINGLETON_DOCS.storageConfig;
  const path = `${col}/${docId}`;
  const tracker = registerFirestoreListener({
    collection: col,
    scope: 'Cấu hình lưu trữ (Admin)',
    queryLimit: 1,
  });
  const unsub = onSnapshot(
    doc(db, col, docId),
    (snap) => {
      tracker.onSnapshotData(snap.exists() ? 1 : 0, snap.exists() ? estimatePayloadBytes(snap.data()) : 0);
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(mapStorageConfigDoc(snap.id, snap.data()));
    },
    (err) => {
      tracker.onSnapshotError(err?.message);
      try {
        handleFirestoreError(err, OperationType.GET, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
  return () => {
    tracker.unregister();
    unsub();
  };
}

export async function saveStorageConfigInFirestore(
  adminUser: User,
  payload: Omit<StorageConfigRecord, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>,
  logSummary?: string
): Promise<void> {
  const col = FIRESTORE_COLLECTIONS.storageConfigs;
  const docId = FIRESTORE_SINGLETON_DOCS.storageConfig;
  const path = `${col}/${docId}`;
  const ref = doc(db, col, docId);

  const sanitized = {
    googleSheets: {
      enabled: Boolean(payload.googleSheets.enabled),
      spreadsheetId: clampStr(payload.googleSheets.spreadsheetId, 160),
      spreadsheetTitle: clampStr(payload.googleSheets.spreadsheetTitle, 200),
      tasksSheetName:
        clampStr(payload.googleSheets.tasksSheetName, 80) || 'Nhiem_vu',
      targetsSheetName:
        clampStr(payload.googleSheets.targetsSheetName, 80) || 'Chi_tieu',
      logsSheetName:
        clampStr(payload.googleSheets.logsSheetName, 80) || 'Nhat_ky',
      linkedAccountEmail: clampStr(payload.googleSheets.linkedAccountEmail ?? '', 160),
      lastSyncAtIso: clampStr(payload.googleSheets.lastSyncAtIso, 40),
      lastSyncCount: Math.max(
        0,
        Math.min(100000, Math.round(Number(payload.googleSheets.lastSyncCount) || 0))
      ),
    },
    googleDrive: {
      enabled: Boolean(payload.googleDrive.enabled),
      rootFolderName:
        clampStr(payload.googleDrive.rootFolderName, 80) ||
        DEFAULT_STORAGE_CONFIG.googleDrive.rootFolderName,
      rootFolderId: clampStr(payload.googleDrive.rootFolderId, 160),
      docsFolderName:
        clampStr(payload.googleDrive.docsFolderName, 80) ||
        DEFAULT_STORAGE_CONFIG.googleDrive.docsFolderName,
      docsFolderId: clampStr(payload.googleDrive.docsFolderId, 160),
      backupsFolderName:
        clampStr(payload.googleDrive.backupsFolderName, 80) ||
        DEFAULT_STORAGE_CONFIG.googleDrive.backupsFolderName,
      backupsFolderId: clampStr(payload.googleDrive.backupsFolderId, 160),
      autoArchiveAiDocs: Boolean(payload.googleDrive.autoArchiveAiDocs),
      linkedAccountEmail: clampStr(payload.googleDrive.linkedAccountEmail ?? '', 160),
      lastTestAtIso: clampStr(payload.googleDrive.lastTestAtIso, 40),
      lastSyncAtIso: clampStr(payload.googleDrive.lastSyncAtIso, 40),
      lastBackupFileName: clampStr(payload.googleDrive.lastBackupFileName, 200),
      lastBackupFileUrl: clampStr(payload.googleDrive.lastBackupFileUrl, 400),
    },
    supabase: {
      enabled: Boolean(payload.supabase.enabled),
      projectUrl: clampStr(payload.supabase.projectUrl, 300),
      schemaName: clampStr(payload.supabase.schemaName, 64) || 'public',
      tasksTable: clampStr(payload.supabase.tasksTable, 64) || 'tasks',
      targetsTable: clampStr(payload.supabase.targetsTable, 64) || 'targets',
      unitsTable: clampStr(payload.supabase.unitsTable, 64) || 'units',
      logsTable: clampStr(payload.supabase.logsTable, 64) || 'activity_logs',
      accountLabel: clampStr(payload.supabase.accountLabel ?? '', 120),
      lastTestAtIso: clampStr(payload.supabase.lastTestAtIso, 40),
      lastSyncAtIso: clampStr(payload.supabase.lastSyncAtIso, 40),
      lastSyncCount: Math.max(
        0,
        Math.min(100000, Math.round(Number(payload.supabase.lastSyncCount) || 0))
      ),
    },
  };

  try {
    const existing = await getDoc(ref);
    trackFirestoreRead({
      collection: col,
      action: 'Kiểm tra tài liệu cấu hình lưu trữ',
      docCount: existing.exists() ? 1 : 0,
    });
    if (existing.exists()) {
      const existingData = existing.data();
      if ('r2' in existingData || !('googleDrive' in existingData)) {
        await deleteDoc(ref);
        await setDoc(ref, {
          ...sanitized,
          ownerId: adminUser.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(ref, {
          ...sanitized,
          updatedAt: serverTimestamp(),
        });
      }
    } else {
      await setDoc(ref, {
        ...sanitized,
        ownerId: adminUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    trackFirestoreWrite({
      collection: 'storageConfigs',
      action: 'Lưu cấu hình lưu trữ ngoài',
      kind: 'write',
      docCount: 1,
      estimatedBytes: estimatePayloadBytes(sanitized),
    });

    await createLogInFirestore(adminUser, {
      taskId: 'storage_default',
      taskCode: 'LUU-TRU',
      actionType: 'config_update',
      summary:
        clampStr(
          logSummary ||
            'Cập nhật cấu hình lưu trữ & đồng bộ ngoài (Google Sheets, Google Drive, Supabase).',
          800
        ),
      statusLabel: 'Đã lưu cấu hình',
      unitId: '',
      unitName: 'Quản trị hệ thống',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function fetchHeroDisplayConfigOnce(
  isAccountActive: boolean
): Promise<HeroDisplayConfig> {
  if (!isAccountActive) {
    return { ...DEFAULT_HERO_DISPLAY_CONFIG, slideCrops: {}, hiddenSlideIds: [] };
  }
  const col = FIRESTORE_COLLECTIONS.heroDisplayConfigs;
  const docId = FIRESTORE_SINGLETON_DOCS.heroDisplayConfig;
  const path = `${col}/${docId}`;
  try {
    const snap = await getDoc(doc(db, col, docId));
    trackFirestoreRead({
      collection: col,
      action: 'Tải cấu hình ảnh nền Tổng quan (1 lần)',
      docCount: snap.exists() ? 1 : 0,
      estimatedBytes: snap.exists() ? estimatePayloadBytes(snap.data()) : 0,
    });
    if (!snap.exists()) {
      return { ...DEFAULT_HERO_DISPLAY_CONFIG, slideCrops: {}, hiddenSlideIds: [] };
    }
    const d = snap.data();
    return sanitizeHeroDisplayConfig({
      glassBlurPx: d.glassBlurPx,
      glassOpacity: d.glassOpacity,
      scrimOpacity: d.scrimOpacity,
      slideCropsJson: d.slideCropsJson,
      hiddenSlideIds: d.hiddenSlideIds,
      updatedAtIso: timestampToIso(d.updatedAt),
    });
  } catch (err) {
    trackFirestoreRead({
      collection: col,
      action: 'Tải cấu hình ảnh nền Tổng quan (1 lần)',
      docCount: 0,
      status: 'error',
    });
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export function subscribeHeroDisplayConfig(
  isAccountActive: boolean,
  onData: (config: HeroDisplayConfig) => void,
  onError: (err: Error) => void
): () => void {
  if (!isAccountActive) {
    onData({ ...DEFAULT_HERO_DISPLAY_CONFIG, slideCrops: {}, hiddenSlideIds: [] });
    return () => {};
  }
  const col = FIRESTORE_COLLECTIONS.heroDisplayConfigs;
  const docId = FIRESTORE_SINGLETON_DOCS.heroDisplayConfig;
  const path = `${col}/${docId}`;
  const tracker = registerFirestoreListener({
    collection: col,
    scope: 'Cấu hình hiển thị Tổng quan',
    queryLimit: 1,
  });
  const unsub = onSnapshot(
    doc(db, col, docId),
    (snap) => {
      tracker.onSnapshotData(snap.exists() ? 1 : 0, snap.exists() ? estimatePayloadBytes(snap.data()) : 0);
      if (!snap.exists()) {
        onData({ ...DEFAULT_HERO_DISPLAY_CONFIG, slideCrops: {}, hiddenSlideIds: [] });
        return;
      }
      const d = snap.data();
      onData(
        sanitizeHeroDisplayConfig({
          glassBlurPx: d.glassBlurPx,
          glassOpacity: d.glassOpacity,
          scrimOpacity: d.scrimOpacity,
          slideCropsJson: d.slideCropsJson,
          hiddenSlideIds: d.hiddenSlideIds,
          updatedAtIso: timestampToIso(d.updatedAt),
        })
      );
    },
    (err) => {
      tracker.onSnapshotError(err?.message);
      try {
        handleFirestoreError(err, OperationType.GET, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
  return () => {
    tracker.unregister();
    unsub();
  };
}

export async function saveHeroDisplayConfigInFirestore(
  adminUser: User,
  config: HeroDisplayConfig
): Promise<void> {
  const col = FIRESTORE_COLLECTIONS.heroDisplayConfigs;
  const docId = FIRESTORE_SINGLETON_DOCS.heroDisplayConfig;
  const path = `${col}/${docId}`;
  const ref = doc(db, col, docId);
  const clean = sanitizeHeroDisplayConfig(config);
  const slideCropsJson = serializeSlideCrops(clean.slideCrops);
  const customCount = Object.keys(clean.slideCrops).length;
  const hiddenCount = clean.hiddenSlideIds.length;

  const payload = {
    glassBlurPx: clean.glassBlurPx,
    glassOpacity: clean.glassOpacity,
    scrimOpacity: clean.scrimOpacity,
    slideCropsJson,
    hiddenSlideIds: clean.hiddenSlideIds,
  };

  try {
    const existing = await getDoc(ref);
    trackFirestoreRead({
      collection: 'heroDisplayConfigs',
      action: 'Kiểm tra tài liệu cấu hình Tổng quan',
      docCount: existing.exists() ? 1 : 0,
    });
    if (existing.exists()) {
      await updateDoc(ref, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...payload,
        ownerId: adminUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    trackFirestoreWrite({
      collection: 'heroDisplayConfigs',
      action: 'Lưu cấu hình hiển thị Tổng quan',
      kind: 'write',
      docCount: 1,
      estimatedBytes: estimatePayloadBytes(payload),
    });

    await createLogInFirestore(adminUser, {
      taskId: 'hero_display_default',
      taskCode: 'HIEN-THI',
      actionType: 'config_update',
      summary: clampStr(
        `Cập nhật hiển thị khung Tổng quan (mờ kính ${clean.glassBlurPx}px, thẻ ${clean.glassOpacity}%, phủ nền ${clean.scrimOpacity}%, căn chỉnh ${customCount} ảnh${hiddenCount > 0 ? `, ẩn ${hiddenCount} ảnh mặc định` : ''}).`,
        800
      ),
      statusLabel: 'Đã áp dụng chung',
      unitId: '',
      unitName: 'Quản trị hệ thống',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function fetchHeroCustomSlidesOnce(
  isAccountActive: boolean
): Promise<HeroCustomSlideRecord[]> {
  if (!isAccountActive) return [];
  const colPath = 'heroSlides';
  const q = query(
    collection(db, colPath),
    where('active', '==', true),
    limit(20)
  );
  try {
    const snap = await getDocs(q);
    const items: HeroCustomSlideRecord[] = [];
    let totalBytes = 0;
    for (const docSnap of snap.docs) {
      const d = docSnap.data();
      totalBytes += typeof d.imageDataUrl === 'string' ? d.imageDataUrl.length + 256 : 512;
      const sanitized = sanitizeHeroCustomSlide({
        id: docSnap.id,
        alt: d.alt,
        imageDataUrl: d.imageDataUrl,
        objectPosition: d.objectPosition,
        ownerId: d.ownerId,
        createdAtIso: timestampToIso(d.createdAt),
      });
      if (sanitized) items.push(sanitized);
    }
    trackFirestoreRead({
      collection: colPath,
      action: 'Tải thư viện ảnh nền Tổng quan (1 lần)',
      docCount: snap.docs.length,
      estimatedBytes: totalBytes,
    });
    items.sort((a, b) => (b.createdAtIso ?? '').localeCompare(a.createdAtIso ?? ''));
    return items.slice(0, HERO_DISPLAY_LIMITS.maxCustomSlides);
  } catch (err) {
    trackFirestoreRead({
      collection: colPath,
      action: 'Tải thư viện ảnh nền Tổng quan (1 lần)',
      docCount: 0,
      status: 'error',
    });
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

export function subscribeHeroCustomSlides(
  isAccountActive: boolean,
  onData: (slides: HeroCustomSlideRecord[]) => void,
  onError: (err: Error) => void
): () => void {
  if (!isAccountActive) {
    onData([]);
    return () => {};
  }
  const colPath = 'heroSlides';
  const q = query(
    collection(db, colPath),
    where('active', '==', true),
    limit(20)
  );
  const tracker = registerFirestoreListener({
    collection: colPath,
    scope: 'Ảnh nền tải lên',
    queryLimit: 20,
  });
  const unsub = onSnapshot(
    q,
    (snap) => {
      const items: HeroCustomSlideRecord[] = [];
      let totalBytes = 0;
      for (const docSnap of snap.docs) {
        const d = docSnap.data();
        totalBytes += typeof d.imageDataUrl === 'string' ? d.imageDataUrl.length + 256 : 512;
        const sanitized = sanitizeHeroCustomSlide({
          id: docSnap.id,
          alt: d.alt,
          imageDataUrl: d.imageDataUrl,
          objectPosition: d.objectPosition,
          ownerId: d.ownerId,
          createdAtIso: timestampToIso(d.createdAt),
        });
        if (sanitized) items.push(sanitized);
      }
      tracker.onSnapshotData(snap.docs.length, totalBytes);
      items.sort((a, b) => (b.createdAtIso ?? '').localeCompare(a.createdAtIso ?? ''));
      onData(items.slice(0, HERO_DISPLAY_LIMITS.maxCustomSlides));
    },
    (err) => {
      tracker.onSnapshotError(err?.message);
      try {
        handleFirestoreError(err, OperationType.LIST, colPath);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
  return () => {
    tracker.unregister();
    unsub();
  };
}

export async function uploadHeroCustomSlideInFirestore(
  adminUser: User,
  payload: { alt: string; imageDataUrl: string; objectPosition?: string }
): Promise<HeroCustomSlideRecord> {
  if (!isValidHeroImageDataUrl(payload.imageDataUrl)) {
    throw new Error('Dữ liệu ảnh sau khi nén không hợp lệ hoặc vượt quá giới hạn cho phép.');
  }
  const id = makeDocId('hslide');
  const path = `heroSlides/${id}`;
  const cleanAlt =
    clampStr(payload.alt, HERO_DISPLAY_LIMITS.maxImageAltLength) ||
    'Ảnh hoạt động xã Hướng Lập';
  const cleanPos = clampStr(payload.objectPosition || '50% 50%', 24) || '50% 50%';

  try {
    await setDoc(doc(db, 'heroSlides', id), {
      alt: cleanAlt,
      imageDataUrl: payload.imageDataUrl,
      objectPosition: cleanPos,
      active: true,
      ownerId: adminUser.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    trackFirestoreWrite({
      collection: 'heroSlides',
      action: 'Tải thêm ảnh nền Tổng quan',
      kind: 'write',
      docCount: 1,
      estimatedBytes: payload.imageDataUrl.length + 256,
    });

    await createLogInFirestore(adminUser, {
      taskId: id,
      taskCode: 'ANH-NEN',
      actionType: 'config_update',
      summary: clampStr(`Tải thêm ảnh nền khung Tổng quan: "${cleanAlt}".`, 800),
      statusLabel: 'Đã thêm ảnh',
      unitId: '',
      unitName: 'Quản trị hệ thống',
    });

    return {
      id,
      alt: cleanAlt,
      imageDataUrl: payload.imageDataUrl,
      objectPosition: cleanPos,
      ownerId: adminUser.uid,
      createdAtIso: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteHeroCustomSlideInFirestore(
  adminUser: User,
  slideId: string,
  slideAlt: string
): Promise<void> {
  const path = `heroSlides/${slideId}`;
  try {
    await deleteDoc(doc(db, 'heroSlides', slideId));
    trackFirestoreWrite({
      collection: 'heroSlides',
      action: 'Xóa ảnh nền Tổng quan',
      kind: 'delete',
      docCount: 1,
      estimatedBytes: 1024,
    });
    await createLogInFirestore(adminUser, {
      taskId: slideId,
      taskCode: 'ANH-NEN',
      actionType: 'delete',
      summary: clampStr(`Xóa ảnh nền tải lên: "${slideAlt || slideId}".`, 800),
      statusLabel: 'Đã xóa ảnh',
      unitId: '',
      unitName: 'Quản trị hệ thống',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export interface GuestMainWorkspaceSnapshot {
  units: UnitConfig[];
  tasks: TaskItem[];
  targets: TargetItem[];
  heroDisplayConfig: HeroDisplayConfig;
  heroCustomSlides: HeroCustomSlideRecord[];
  loadedAtIso: string;
}

export async function fetchGuestMainWorkspaceOnce(): Promise<GuestMainWorkspaceSnapshot> {
  const unitsQuery = query(
    collection(db, FIRESTORE_COLLECTIONS.units),
    where('active', '==', true),
    limit(120)
  );
  const tasksQuery = query(
    collection(db, FIRESTORE_COLLECTIONS.tasks),
    where('status', 'in', ['in_progress', 'completed', 'paused']),
    limit(150)
  );
  const targetsQuery = query(
    collection(db, FIRESTORE_COLLECTIONS.targets),
    where('category', 'in', ['kt_xh', 'nq_57', 'ket_nap', 'dau_tu_cong']),
    limit(150)
  );

  const [unitsSnap, tasksSnap, targetsSnap, heroDisplayConfig, heroCustomSlides] =
    await Promise.all([
      getDocs(unitsQuery),
      getDocs(tasksQuery),
      getDocs(targetsQuery),
      fetchHeroDisplayConfigOnce(true).catch(() => ({
        ...DEFAULT_HERO_DISPLAY_CONFIG,
        slideCrops: {},
        hiddenSlideIds: [],
      })),
      fetchHeroCustomSlidesOnce(true).catch(() => []),
    ]);

  const units: UnitConfig[] = unitsSnap.docs
    .map((d) => {
      const data = d.data();
      return {
        id: d.id,
        code: String(data.code ?? ''),
        name: String(data.name ?? ''),
        category: (data.category === 'party_cell' ? 'party_cell' : 'commune') as UnitConfig['category'],
        isFocalAgency: Boolean(data.isFocalAgency),
        headName: String(data.headName ?? ''),
        headTitle: String(data.headTitle ?? ''),
        sortOrder: Number(data.sortOrder ?? 1),
        active: data.active !== false,
        ownerId: String(data.ownerId ?? ''),
        createdAtIso: timestampToIso(data.createdAt),
        updatedAtIso: timestampToIso(data.updatedAt),
      };
    })
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'vi'));

  const tasks: TaskItem[] = tasksSnap.docs.map((d) => mapTaskDoc(d.id, d.data()));

  const targets: TargetItem[] = targetsSnap.docs.map((d) => {
    const data = d.data();
    const periodType = normalizeTargetPeriodType(data.periodType);
    const periodLabel = normalizeTargetPeriodLabel(periodType, data.periodLabel);
    return {
      id: d.id,
      category:
        data.category === 'nq_57' ||
        data.category === 'ket_nap' ||
        data.category === 'dau_tu_cong'
          ? data.category
          : 'kt_xh',
      periodType,
      periodLabel,
      sourceDocument: String(data.sourceDocument ?? ''),
      orderIndex: Number(data.orderIndex ?? 1),
      name: String(data.name ?? ''),
      unit: String(data.unit ?? ''),
      planValue: String(data.planValue ?? ''),
      actualValue: String(data.actualValue ?? ''),
      planNumeric: Number(data.planNumeric ?? 0),
      actualNumeric: Number(data.actualNumeric ?? 0),
      unitId: String(data.unitId ?? ''),
      leadUnit: String(data.leadUnit ?? ''),
      note: String(data.note ?? ''),
      ownerId: String(data.ownerId ?? ''),
      createdAtIso: timestampToIso(data.createdAt),
      updatedAtIso: timestampToIso(data.updatedAt),
    };
  });

  trackFirestoreRead({
    collection: 'units',
    action: 'Nạp danh mục đơn vị (Chế độ khách)',
    docCount: units.length,
    estimatedBytes: units.length * 512,
  });
  trackFirestoreRead({
    collection: 'tasks',
    action: 'Nạp nhiệm vụ chính (Chế độ khách)',
    docCount: tasks.length,
    estimatedBytes: tasks.length * 1024,
  });
  trackFirestoreRead({
    collection: 'targets',
    action: 'Nạp chỉ tiêu phát triển (Chế độ khách)',
    docCount: targets.length,
    estimatedBytes: targets.length * 768,
  });

  return {
    units,
    tasks,
    targets,
    heroDisplayConfig,
    heroCustomSlides,
    loadedAtIso: new Date().toISOString(),
  };
}

/**
 * Fetches the authenticated user's profile once (1 Firestore read, zero listeners)
 * for Sheets & Drive primary mode.
 */
export async function fetchCurrentUserProfileOnce(
  user: User
): Promise<UserProfileRecord | null> {
  const snap = await getDoc(doc(db, FIRESTORE_COLLECTIONS.users, user.uid));
  trackFirestoreRead({
    collection: 'users',
    action: 'Đọc hồ sơ tài khoản 1 lần (chế độ tiết kiệm Firebase)',
    docCount: snap.exists() ? 1 : 0,
    estimatedBytes: snap.exists() ? estimatePayloadBytes(snap.data()) : 0,
  });
  if (!snap.exists()) return null;
  const d = snap.data();
  const roles = parseUserRoles(d.roles, d.role);
  return {
    uid: snap.id,
    displayName: String(d.displayName ?? user.displayName ?? 'Cán bộ'),
    email: String(d.email ?? user.email ?? ''),
    department: String(d.department ?? ''),
    unitId: String(d.unitId ?? ''),
    unitName: String(d.unitName ?? ''),
    jobTitle: String(d.jobTitle ?? ''),
    role: getPrimaryUserRole(roles),
    roles,
    active: d.active !== false,
    createdAtIso: timestampToIso(d.createdAt),
    updatedAtIso: timestampToIso(d.updatedAt),
  };
}

/**
 * Fetches all users once on-demand for Admin RBAC screens (zero permanent listener).
 */
export async function fetchAllUsersOnce(): Promise<UserProfileRecord[]> {
  const q = query(collection(db, FIRESTORE_COLLECTIONS.users), limit(150));
  const snapshot = await getDocs(q);
  const items: UserProfileRecord[] = snapshot.docs
    .map((d) => {
      const data = d.data();
      const roles = parseUserRoles(data.roles, data.role);
      return {
        uid: d.id,
        displayName: String(data.displayName ?? 'Cán bộ'),
        email: String(data.email ?? ''),
        department: String(data.department ?? ''),
        unitId: String(data.unitId ?? ''),
        unitName: String(data.unitName ?? ''),
        jobTitle: String(data.jobTitle ?? ''),
        role: getPrimaryUserRole(roles),
        roles,
        active: data.active !== false,
        createdAtIso: timestampToIso(data.createdAt),
        updatedAtIso: timestampToIso(data.updatedAt),
      };
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName, 'vi'));

  trackFirestoreRead({
    collection: 'users',
    action: 'Đọc danh sách tài khoản 1 lần (Quản trị viên)',
    docCount: items.length,
    estimatedBytes: items.length * 512,
  });
  return items;
}

export interface WorkspaceOneTimeSnapshot {
  units: UnitConfig[];
  tasks: TaskItem[];
  targets: TargetItem[];
  logs: ActivityLogItem[];
  loadedAtIso: string;
}

/**
 * Performs a single bounded one-time read of workspace data from Firestore
 * (zero permanent listeners) so users migrating to Google Sheets & Drive
 * preserve existing records cleanly.
 */
export async function fetchWorkspaceSnapshotOnce(params: {
  user: User;
  canViewAllScope: boolean;
  isAdmin: boolean;
  isAccountActive: boolean;
  profile: UserProfileRecord | null;
}): Promise<WorkspaceOneTimeSnapshot> {
  if (!params.isAccountActive) {
    return {
      units: [],
      tasks: [],
      targets: [],
      logs: [],
      loadedAtIso: new Date().toISOString(),
    };
  }

  const unitId = params.profile?.unitId?.trim() ?? '';
  const unitsQuery = params.isAdmin
    ? query(collection(db, FIRESTORE_COLLECTIONS.units), limit(120))
    : query(
        collection(db, FIRESTORE_COLLECTIONS.units),
        where('active', '==', true),
        limit(120)
      );

  const tasksQuery = params.canViewAllScope
    ? query(collection(db, FIRESTORE_COLLECTIONS.tasks), limit(250))
    : unitId
      ? query(
          collection(db, FIRESTORE_COLLECTIONS.tasks),
          where('unitId', '==', unitId),
          limit(200)
        )
      : query(
          collection(db, FIRESTORE_COLLECTIONS.tasks),
          where('assigneeUid', '==', params.user.uid),
          limit(100)
        );

  const targetsQuery = params.canViewAllScope
    ? query(collection(db, FIRESTORE_COLLECTIONS.targets), limit(200))
    : unitId
      ? query(
          collection(db, FIRESTORE_COLLECTIONS.targets),
          where('unitId', '==', unitId),
          limit(150)
        )
      : query(
          collection(db, FIRESTORE_COLLECTIONS.targets),
          where('ownerId', '==', params.user.uid),
          limit(80)
        );

  const logsQuery = params.canViewAllScope
    ? query(collection(db, FIRESTORE_COLLECTIONS.activityLogs), limit(120))
    : unitId
      ? query(
          collection(db, FIRESTORE_COLLECTIONS.activityLogs),
          where('unitId', '==', unitId),
          limit(80)
        )
      : query(
          collection(db, FIRESTORE_COLLECTIONS.activityLogs),
          where('ownerId', '==', params.user.uid),
          limit(50)
        );

  const [unitsSnap, tasksSnap, targetsSnap, logsSnap] = await Promise.all([
    getDocs(unitsQuery),
    getDocs(tasksQuery),
    getDocs(targetsQuery),
    getDocs(logsQuery),
  ]);

  const units: UnitConfig[] = unitsSnap.docs
    .map((d) => {
      const data = d.data();
      return {
        id: d.id,
        code: String(data.code ?? ''),
        name: String(data.name ?? ''),
        category: (data.category === 'party_cell'
          ? 'party_cell'
          : 'commune') as UnitConfig['category'],
        isFocalAgency: Boolean(data.isFocalAgency),
        headName: String(data.headName ?? ''),
        headTitle: String(data.headTitle ?? ''),
        sortOrder: Number(data.sortOrder ?? 1),
        active: data.active !== false,
        ownerId: String(data.ownerId ?? ''),
        createdAtIso: timestampToIso(data.createdAt),
        updatedAtIso: timestampToIso(data.updatedAt),
      };
    })
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'vi'));

  const tasks: TaskItem[] = tasksSnap.docs.map((d) => mapTaskDoc(d.id, d.data()));

  const targets: TargetItem[] = targetsSnap.docs.map((d) => {
    const data = d.data();
    const periodType = normalizeTargetPeriodType(data.periodType);
    const periodLabel = normalizeTargetPeriodLabel(periodType, data.periodLabel);
    return {
      id: d.id,
      category:
        data.category === 'nq_57' ||
        data.category === 'ket_nap' ||
        data.category === 'dau_tu_cong'
          ? data.category
          : 'kt_xh',
      periodType,
      periodLabel,
      sourceDocument: String(data.sourceDocument ?? ''),
      orderIndex: Number(data.orderIndex ?? 1),
      name: String(data.name ?? ''),
      unit: String(data.unit ?? ''),
      planValue: String(data.planValue ?? ''),
      actualValue: String(data.actualValue ?? ''),
      planNumeric: Number(data.planNumeric ?? 0),
      actualNumeric: Number(data.actualNumeric ?? 0),
      unitId: String(data.unitId ?? ''),
      leadUnit: String(data.leadUnit ?? ''),
      note: String(data.note ?? ''),
      ownerId: String(data.ownerId ?? ''),
      createdAtIso: timestampToIso(data.createdAt),
      updatedAtIso: timestampToIso(data.updatedAt),
    };
  });

  const logs: ActivityLogItem[] = logsSnap.docs
    .map((d) => {
      const data = d.data();
      return {
        id: d.id,
        taskId: String(data.taskId ?? ''),
        taskCode: String(data.taskCode ?? ''),
        actionType: (data.actionType as ActionType) || 'update',
        summary: String(data.summary ?? ''),
        statusLabel: String(data.statusLabel ?? ''),
        actorName: String(data.actorName ?? ''),
        unitId: String(data.unitId ?? ''),
        unitName: String(data.unitName ?? ''),
        ownerId: String(data.ownerId ?? ''),
        createdAtIso: timestampToIso(data.createdAt),
      };
    })
    .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));

  trackFirestoreRead({
    collection: 'units',
    action: 'Kéo danh mục đơn vị 1 lần sang bộ nhớ Sheets/Drive',
    docCount: units.length,
    estimatedBytes: units.length * 512,
  });
  trackFirestoreRead({
    collection: 'tasks',
    action: 'Kéo nhiệm vụ 1 lần sang bộ nhớ Sheets/Drive',
    docCount: tasks.length,
    estimatedBytes: tasks.length * 1024,
  });
  trackFirestoreRead({
    collection: 'targets',
    action: 'Kéo chỉ tiêu 1 lần sang bộ nhớ Sheets/Drive',
    docCount: targets.length,
    estimatedBytes: targets.length * 768,
  });
  trackFirestoreRead({
    collection: 'activityLogs',
    action: 'Kéo nhật ký 1 lần sang bộ nhớ Sheets/Drive',
    docCount: logs.length,
    estimatedBytes: logs.length * 512,
  });

  return {
    units,
    tasks,
    targets,
    logs,
    loadedAtIso: new Date().toISOString(),
  };
}


