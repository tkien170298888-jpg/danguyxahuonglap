/**
 * CỐ ĐỊNH KHÓA DỮ LIỆU TOÀN HỆ THỐNG (DATA KEY REGISTRY)
 *
 * MỌI KHÓA COLLECTION FIRESTORE, DOCUMENT ID ĐƠN LẺ VÀ KHÓA LƯU TRỮ TRÌNH DUYỆT
 * ĐƯỢC KHÓA CỨNG TẠI ĐÂY ĐỂ ĐẢM BẢO CÁC BẢN BUILD / CẬP NHẬT SAU NÀY
 * LUÔN ĐỌC VÀ GHI ĐÚNG KHO DỮ LIỆU CŨ, KHÔNG BAO GIỜ BỊ MẤT HOẶC LẠC DỮ LIỆU.
 *
 * QUY TẮC BẮT BUỘC:
 * - KHÔNG ĐƯỢC đổi tên các chuỗi khóa bên dưới.
 * - Nếu tương lai cần thêm khóa mới, chỉ bổ sung thuộc tính mới, giữ nguyên khóa cũ.
 */

export const PINNED_DATA_SCHEMA_VERSION = '1.0.0' as const;

export const PINNED_FIRESTORE_DATABASE_ID =
  'ai-studio-59af54b3-2758-4aee-8586-317d0f06b727' as const;

export const FIRESTORE_COLLECTIONS = Object.freeze({
  units: 'units',
  tasks: 'tasks',
  targets: 'targets',
  activityLogs: 'activityLogs',
  users: 'users',
  userInvites: 'userInvites',
  admins: 'admins',
  unitDirectory: 'unitDirectory',
  storageConfigs: 'storageConfigs',
  heroDisplayConfigs: 'heroDisplayConfigs',
  heroSlides: 'heroSlides',
} as const);

export const FIRESTORE_SINGLETON_DOCS = Object.freeze({
  storageConfig: 'default',
  heroDisplayConfig: 'default',
} as const);

export const BROWSER_LOCAL_STORAGE_KEYS = Object.freeze({
  desktopSidebarCollapsed: 'hl_desktop_sidebar_collapsed',
  heroDisplayConfig: 'hl_hero_display_config_v1',
  heroCustomSlides: 'hl_hero_custom_slides_v1',
  clientApiUsage: 'hl_client_api_usage_v1',
  targetCustomMilestones: 'hl_target_custom_milestones_v1',
  aiDocDraftPrefix: 'hl_ai_doc_draft_v1:',
  aiDocHistoryPrefix: 'hl_ai_doc_history_v1:',
  workspaceStorageMode: 'hl_workspace_storage_mode_v1',
  workspaceSheetsDriveCache: 'hl_workspace_sheets_drive_cache_v1',
  workspaceStorageConfigCache: 'hl_workspace_storage_config_cache_v1',
  aiModelPreference: 'hl_ai_model_preference_v1',
  authRememberToken: 'hl_auth_remember_token_v1',
} as const);

export const BROWSER_SESSION_STORAGE_KEYS = Object.freeze({
  guestSession: 'hl_guest_session_v1',
  authSessionToken: 'hl_auth_session_token_v1',
} as const);

export type FirestoreCollectionName =
  (typeof FIRESTORE_COLLECTIONS)[keyof typeof FIRESTORE_COLLECTIONS];
