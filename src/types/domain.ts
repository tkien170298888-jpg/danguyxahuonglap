export type NavSection =
  | 'tong-quan'
  | 'danh-sach'
  | 'chi-so-xa'
  | 'to-chuc-dang'
  | 'chi-tieu'
  | 'cau-hinh'
  | 'nhat-ky';

export type TargetCategory = 'kt_xh' | 'nq_57' | 'ket_nap' | 'dau_tu_cong';

export type TargetPeriodType = 'term' | 'annual' | 'adhoc';

export const DEFAULT_TERM_LABEL = 'Nhiệm kỳ 2025-2030';

export const DEFAULT_ANNUAL_LABELS = [
  'Năm 2025',
  'Năm 2026',
  'Năm 2027',
  'Năm 2028',
  'Năm 2029',
  'Năm 2030',
] as const;

export const DEFAULT_ADHOC_LABEL = 'Phát sinh năm 2026';

export const TARGET_PERIOD_META: Record<
  TargetPeriodType,
  {
    label: string;
    shortLabel: string;
    description: string;
    defaultLabel: string;
    placeholder: string;
  }
> = {
  term: {
    label: 'Chỉ tiêu nhiệm kỳ',
    shortLabel: 'Nhiệm kỳ',
    description: 'Chỉ tiêu dài hạn theo Nghị quyết Đại hội Đảng bộ xã cả nhiệm kỳ',
    defaultLabel: DEFAULT_TERM_LABEL,
    placeholder: 'VD: Nhiệm kỳ 2025-2030',
  },
  annual: {
    label: 'Chỉ tiêu năm',
    shortLabel: 'Theo năm',
    description: 'Chỉ tiêu phát triển giao thực hiện theo từng năm công tác',
    defaultLabel: 'Năm 2026',
    placeholder: 'VD: Năm 2026, Năm 2027',
  },
  adhoc: {
    label: 'Đột xuất, phát sinh',
    shortLabel: 'Đột xuất',
    description: 'Chỉ tiêu giao bổ sung, điều chỉnh đột xuất theo văn bản chỉ đạo',
    defaultLabel: DEFAULT_ADHOC_LABEL,
    placeholder: 'VD: Đợt cao điểm Q4/2026, Bổ sung theo CV 265',
  },
};

export type StoredTaskStatus = 'in_progress' | 'completed' | 'paused';

export type DerivedTaskStatus =
  | 'overdue'
  | 'due_soon'
  | 'on_track'
  | 'completed'
  | 'paused';

export type UnitCategory = 'commune' | 'party_cell';

export const PARTY_OFFICE_UNIT_ID = 'unit_xa_03';
export const PARTY_OFFICE_UNIT_NAME = 'Văn phòng Đảng ủy';

export type UserRole = 'admin' | 'leader' | 'unit_leader' | 'member';

export const USER_ROLES: readonly UserRole[] = [
  'admin',
  'leader',
  'unit_leader',
  'member',
] as const;

export const USER_ROLE_META: Record<
  UserRole,
  { label: string; shortLabel: string; summary: string }
> = {
  admin: {
    label: 'Quản trị viên',
    shortLabel: 'Quản trị',
    summary:
      'Toàn quyền điều hành hệ thống, danh mục đơn vị, nhân sự, phân quyền, chỉ tiêu và cấu hình lưu trữ/API',
  },
  leader: {
    label: 'Lãnh đạo Đảng ủy',
    shortLabel: 'LĐ Đảng ủy',
    summary:
      'Xem toàn Đảng bộ xã, bảng xếp hạng, xuất báo cáo, giao nhiệm vụ mới và đôn đốc tiến độ nhiệm vụ chưa đóng',
  },
  unit_leader: {
    label: 'Lãnh đạo đơn vị chuyên môn',
    shortLabel: 'LĐ Đơn vị',
    summary:
      'Quản lý toàn bộ nhiệm vụ, phân công chuyên viên và cập nhật kết quả chỉ tiêu đơn vị mình (riêng Lãnh đạo Văn phòng Đảng ủy có quyền tương đương Quản trị viên)',
  },
  member: {
    label: 'Chuyên viên',
    shortLabel: 'Chuyên viên',
    summary:
      'Xem danh sách nhiệm vụ, chỉ tiêu của đơn vị và cập nhật tiến độ các nhiệm vụ chưa hoàn thành được giao đích danh',
  },
};

export type ActionType =
  | 'create'
  | 'update'
  | 'complete'
  | 'delete'
  | 'target_update'
  | 'config_update';

export interface UnitConfig {
  id: string;
  code: string;
  name: string;
  category: UnitCategory;
  isFocalAgency: boolean;
  headName: string;
  headTitle: string;
  sortOrder: number;
  active: boolean;
  ownerId: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface UserProfileRecord {
  uid: string;
  displayName: string;
  email: string;
  department: string;
  unitId: string;
  unitName: string;
  jobTitle: string;
  /** Primary (highest-priority) role for backward compatibility */
  role: UserRole;
  /** Full list of roles assigned to this account (1..4 roles) */
  roles?: UserRole[];
  active: boolean;
  createdAtIso: string;
  updatedAtIso: string;
}

/** Non-PII internal colleague directory record (excludes email) for safe task assignment dropdowns */
export interface UnitDirectoryRecord {
  uid: string;
  displayName: string;
  unitId: string;
  unitName: string;
  jobTitle: string;
  /** Primary (highest-priority) role for backward compatibility */
  role: UserRole;
  /** Full list of roles assigned to this account (1..4 roles) */
  roles?: UserRole[];
  active: boolean;
  updatedAtIso: string;
}

export interface UserInviteRecord {
  id: string;
  email: string;
  displayName: string;
  unitId: string;
  unitName: string;
  jobTitle: string;
  /** Primary (highest-priority) role for backward compatibility */
  role: UserRole;
  /** Full list of roles pre-assigned to this invite (1..4 roles) */
  roles?: UserRole[];
  status: 'pending' | 'claimed';
  createdBy: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface TaskItem {
  id: string;
  code: string;
  title: string;
  source: string;
  documentRef: string;
  attachmentName: string;
  field: string;
  unitId: string;
  leadUnit: string;
  unitCategory: UnitCategory;
  assigneeUid: string;
  assigneeName: string;
  coordinatingUnits: string;
  focalAgency: string;
  primaryLeader: string;
  leaderRole: string;
  secondaryLeaders: string;
  weight: number; // 1 = Thường xuyên, 2 = Trọng tâm, 3 = Đột xuất
  deadline: string; // YYYY-MM-DD or ''
  completedDate: string; // YYYY-MM-DD or ''
  status: StoredTaskStatus;
  progress: number; // 0..100
  resultSummary: string;
  ownerId: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface TargetItem {
  id: string;
  category: TargetCategory;
  periodType: TargetPeriodType;
  periodLabel: string;
  sourceDocument: string;
  orderIndex: number;
  name: string;
  unit: string;
  planValue: string;
  actualValue: string;
  planNumeric: number;
  actualNumeric: number;
  unitId: string;
  leadUnit: string;
  note: string;
  ownerId: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface ActivityLogItem {
  id: string;
  taskId: string;
  taskCode: string;
  actionType: ActionType;
  summary: string;
  statusLabel: string;
  actorName: string;
  unitId: string;
  unitName: string;
  ownerId: string;
  createdAtIso: string;
}

export interface TaskFilterState {
  search: string;
  status: 'all' | 'overdue' | 'due_soon' | 'on_track' | 'completed' | 'urgent';
  leader: string;
  source: string;
  leadUnit: string;
  field: string;
  focalAgency: string;
  documentRef: string;
  month: string; // YYYY-MM or ''
  dateFrom: string;
  dateTo: string;
  onlyNoDeadline: boolean;
  onlyHasResult: boolean;
  sortBy: 'deadline_asc' | 'updated_desc' | 'progress_desc' | 'code_asc';
}

export const INITIAL_TASK_FILTERS: TaskFilterState = {
  search: '',
  status: 'all',
  leader: '',
  source: '',
  leadUnit: '',
  field: '',
  focalAgency: '',
  documentRef: '',
  month: '',
  dateFrom: '',
  dateTo: '',
  onlyNoDeadline: false,
  onlyHasResult: false,
  sortBy: 'deadline_asc',
};

export const STANDING_LEADERS = [
  'Bí thư Đảng ủy',
  'Phó Bí thư Thường trực',
  'Phó Bí thư, Chủ tịch UBND xã',
] as const;

export const LEADER_ROLES = [
  'Chỉ đạo trực tiếp',
  'Phối hợp theo dõi',
  'Kiểm tra, đôn đốc',
] as const;

export const TASK_SOURCES = [
  'Ban Thường vụ Tỉnh ủy',
  'Ban Thường vụ Đảng ủy',
  'Thường trực Đảng ủy',
  'Bí thư Đảng ủy',
  'Phó Bí thư Đảng ủy',
  'Thường trực Tỉnh ủy',
  'Bí thư Tỉnh ủy',
  'Ban Chấp hành Đảng bộ tỉnh',
  'Ban Tổ chức Tỉnh ủy',
  'Văn phòng Tỉnh ủy',
  'Ban Nội chính Tỉnh ủy',
] as const;

export const TASK_FIELDS = [
  'Xây dựng Đảng, kiểm tra, giám sát',
  'Kinh tế - xã hội',
  'An sinh xã hội',
  'Chuyển đổi số - CCHC',
  'Quốc phòng - An ninh',
  'Nông nghiệp - NTM',
  'Hạ tầng - Giao thông',
  'Đất đai - Môi trường',
  'Tài chính - Ngân sách',
  'Tổ chức - Cán bộ',
  'Mặt trận - đoàn thể',
  'Giáo dục',
  'Y tế',
  'Du lịch - Văn hóa',
  'Nước sạch',
  'Thanh tra - Tiếp dân',
  'Đối ngoại',
] as const;

export const COMMUNE_UNITS = [
  'Ủy ban nhân dân xã',
  'Công an xã',
  'Văn phòng Đảng ủy',
  'Văn phòng HĐND và UBND',
  'Phòng Kinh tế',
  'Phòng Văn hóa – Xã hội',
  'Trung tâm PVHCC',
  'Ủy ban MTTQ Việt Nam xã',
  'Đoàn TNCS Hồ Chí Minh xã',
  'Hội Phụ nữ',
  'Hội Cựu chiến binh',
  'Hội Nông dân',
  'Ban Xây dựng Đảng',
  'Ủy ban Kiểm tra Đảng ủy',
  'Ban Chỉ huy Quân sự xã',
] as const;

export const PARTY_CELLS = [
  'Chi bộ Thôn A Xóc – Cha Lỳ',
  'Chi bộ Thôn Cuôi – Tri',
  'Chi bộ Thôn Tà Rùng',
  'Chi bộ Thôn Cù Bai',
  'Chi bộ Trường Mầm non Hướng Lập',
  'Chi bộ Trường Tiểu học và THCS Hướng Việt',
  'Chi bộ Trường PTDT bán trú, Tiểu học và THCS Hướng Lập',
  'Chi bộ Văn phòng Đảng ủy',
  'Chi bộ Ban Xây dựng Đảng',
  'Chi bộ Ủy ban Kiểm tra Đảng ủy',
  'Chi bộ Công an xã',
  'Chi bộ Quân sự xã',
] as const;

export const FOCAL_AGENCIES = [
  'Văn phòng Đảng ủy',
  'Văn phòng HĐND và UBND',
  'Ban Xây dựng Đảng',
  'Ủy ban Kiểm tra Đảng ủy',
  'Công an xã',
  'Ủy ban MTTQ Việt Nam xã',
] as const;

export const TARGET_CATEGORY_META: Record<
  TargetCategory,
  { label: string; shortLabel: string; description: string }
> = {
  kt_xh: {
    label: 'Chỉ tiêu KT-XH',
    shortLabel: 'KT-XH',
    description: 'Tổng hợp các chỉ tiêu phát triển Kinh tế - Xã hội theo nhiệm kỳ, năm và đợt giao bổ sung xã Hướng Lập',
  },
  nq_57: {
    label: 'Chỉ tiêu NQ 57',
    shortLabel: 'NQ 57',
    description: 'Chỉ tiêu triển khai Nghị quyết 57-NQ/TW về chuyển đổi số, khoa học công nghệ và Đề án 06',
  },
  ket_nap: {
    label: 'Kết nạp Đảng viên mới',
    shortLabel: 'Kết nạp Đảng',
    description: 'Theo dõi chỉ tiêu phát triển Đảng viên mới theo năm và từng chi bộ trực thuộc',
  },
  dau_tu_cong: {
    label: 'Theo dõi đầu tư công',
    shortLabel: 'Đầu tư công',
    description: 'Tiến độ thực hiện dự án hạ tầng và giải ngân vốn đầu tư công trên địa bàn xã',
  },
};

export const ADMIN_EMAIL = 'tkien170298888@gmail.com';

export interface GoogleSheetsStorageConfig {
  enabled: boolean;
  spreadsheetId: string;
  spreadsheetTitle: string;
  tasksSheetName: string;
  targetsSheetName: string;
  logsSheetName: string;
  linkedAccountEmail?: string;
  lastSyncAtIso: string;
  lastSyncCount: number;
}

export interface GoogleDriveStorageConfig {
  enabled: boolean;
  rootFolderName: string;
  rootFolderId: string;
  docsFolderName: string;
  docsFolderId: string;
  backupsFolderName: string;
  backupsFolderId: string;
  autoArchiveAiDocs: boolean;
  linkedAccountEmail?: string;
  lastTestAtIso: string;
  lastSyncAtIso: string;
  lastBackupFileName: string;
  lastBackupFileUrl: string;
}

export interface SupabaseStorageConfig {
  enabled: boolean;
  projectUrl: string;
  schemaName: string;
  tasksTable: string;
  targetsTable: string;
  unitsTable: string;
  logsTable: string;
  accountLabel?: string;
  lastTestAtIso: string;
  lastSyncAtIso: string;
  lastSyncCount: number;
}

export interface StorageConfigRecord {
  id: string;
  googleSheets: GoogleSheetsStorageConfig;
  googleDrive: GoogleDriveStorageConfig;
  supabase: SupabaseStorageConfig;
  ownerId: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface StorageEnvStatus {
  supabaseConfigured: boolean;
  supabaseMissingKeys: string[];
  supabaseHost: string;
}

export const DEFAULT_STORAGE_CONFIG: Omit<
  StorageConfigRecord,
  'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'
> = {
  googleSheets: {
    enabled: false,
    spreadsheetId: '',
    spreadsheetTitle: '',
    tasksSheetName: 'Nhiem_vu',
    targetsSheetName: 'Chi_tieu',
    logsSheetName: 'Nhat_ky',
    linkedAccountEmail: '',
    lastSyncAtIso: '',
    lastSyncCount: 0,
  },
  googleDrive: {
    enabled: false,
    rootFolderName: 'HuongLap_LuuTru',
    rootFolderId: '',
    docsFolderName: 'Van_ban_nguon',
    docsFolderId: '',
    backupsFolderName: 'Sao_luu_JSON',
    backupsFolderId: '',
    autoArchiveAiDocs: false,
    linkedAccountEmail: '',
    lastTestAtIso: '',
    lastSyncAtIso: '',
    lastBackupFileName: '',
    lastBackupFileUrl: '',
  },
  supabase: {
    enabled: false,
    projectUrl: '',
    schemaName: 'public',
    tasksTable: 'tasks',
    targetsTable: 'targets',
    unitsTable: 'units',
    logsTable: 'activity_logs',
    accountLabel: '',
    lastTestAtIso: '',
    lastSyncAtIso: '',
    lastSyncCount: 0,
  },
};

export interface TargetReconciliationOperation {
  action: 'create' | 'update';
  existingId?: string;
  existingTarget?: TargetItem;
  payload: Omit<TargetItem, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>;
}

