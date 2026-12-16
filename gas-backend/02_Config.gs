/**
 * 02_Config.gs - Central System Configuration, Schemas, Policies & ScriptProperties
 * Never stores secrets, passwords, or private keys inside Google Sheets.
 */

var APP_CONFIG = {
  SYSTEM_NAME: 'Hệ thống Lưu trữ Tập trung & Quản trị Đảng ủy xã Hướng Lập',
  SCHEMA_VERSION: '2.0.0',
  DATABASE_NAME: 'DATABASE_CENTRAL_SYSTEM',
  DRIVE_ROOT_NAME: 'CENTRAL_STORAGE_SYSTEM',
  CACHE_TTL_SECONDS: 180,
  LOCK_WAIT_MS: 20000
};

var CORE_SHEETS = {
  USERS: 'USERS',
  ROLES: 'ROLES',
  PERMISSIONS: 'PERMISSIONS',
  MODULES: 'MODULES',
  SYSTEM_CONFIG: 'SYSTEM_CONFIG',
  STORAGE_CONFIG: 'STORAGE_CONFIG',
  FILE_METADATA: 'FILE_METADATA',
  ACTIVITY_LOGS: 'ACTIVITY_LOGS',
  BACKUP_LOGS: 'BACKUP_LOGS',
  BUSINESS_UNITS: 'Don_vi',
  BUSINESS_TASKS: 'Nhiem_vu',
  BUSINESS_TARGETS: 'Chi_tieu',
  BUSINESS_LOGS: 'Nhat_ky'
};

var SYSTEM_ROLES = [
  { code: 'SUPER_ADMIN', name: 'Quản trị tối cao', priority: 100, description: 'Toàn quyền hạ tầng lưu trữ, sao lưu, khôi phục và phân quyền gốc' },
  { code: 'ADMIN', name: 'Quản trị viên', priority: 90, description: 'Quản trị người dùng, phân hệ, tệp và cấu hình kết nối' },
  { code: 'MANAGER', name: 'Lãnh đạo / Quản lý', priority: 70, description: 'Xem báo cáo tổng hợp, duyệt tiến độ và xuất dữ liệu' },
  { code: 'STAFF', name: 'Cán bộ / Chuyên viên', priority: 40, description: 'Nhập liệu nghiệp vụ, đính kèm và tải tệp trong phạm vi phân công' },
  { code: 'VIEWER', name: 'Người xem', priority: 10, description: 'Chỉ xem dữ liệu được cấp phép, không được chỉnh sửa hay xóa' }
];

var DEFAULT_MODULES = [
  {
    module_code: 'MOD_UNITS',
    module_name: 'Danh mục Đơn vị & Chi bộ',
    sheet_name: 'Don_vi',
    drive_folder_code: 'MODULE_01',
    icon: 'building',
    description: 'Quản lý 27 đơn vị cấp xã và tổ chức cơ sở Đảng'
  },
  {
    module_code: 'MOD_TASKS',
    module_name: 'Nhiệm vụ & Chỉ đạo',
    sheet_name: 'Nhiem_vu',
    drive_folder_code: 'MODULE_02',
    icon: 'clipboard',
    description: 'Theo dõi tiến độ thực hiện nhiệm vụ và hồ sơ đính kèm'
  },
  {
    module_code: 'MOD_TARGETS',
    module_name: 'Chỉ tiêu Phát triển',
    sheet_name: 'Chi_tieu',
    drive_folder_code: 'MODULE_03',
    icon: 'target',
    description: 'Quản lý chỉ tiêu KT-XH, NQ 57, Kết nạp Đảng, Đầu tư công'
  },
  {
    module_code: 'MOD_DOCUMENTS',
    module_name: 'Văn bản & Tài liệu AI',
    sheet_name: 'Tai_lieu',
    drive_folder_code: 'MODULE_04',
    icon: 'file-text',
    description: 'Lưu trữ văn bản gốc bóc tách AI và hồ sơ lưu hành'
  },
  {
    module_code: 'MOD_STORAGE_ADMIN',
    module_name: 'Quản trị Lưu trữ Tập trung',
    sheet_name: 'STORAGE_CONFIG',
    drive_folder_code: 'MODULE_05',
    icon: 'database',
    description: 'Cấu hình Google Sheets, Drive, Sao lưu và Nhật ký'
  }
];

var DRIVE_TREE_SPEC = {
  DATA_FILES: '01_DATA_FILES',
  SYSTEM_BACKUP: '02_SYSTEM_BACKUP',
  BACKUP_SUBS: ['DATABASE_BACKUP', 'FILE_BACKUP', 'CONFIG_BACKUP'],
  ARCHIVE: '03_ARCHIVE',
  TEMPORARY: '04_TEMPORARY',
  MODULE_SUBS: ['DOCUMENTS', 'IMAGES', 'ATTACHMENTS']
};

var DEFAULT_FILE_POLICY = {
  max_file_size_mb: 25,
  max_files_per_upload: 10,
  allowed_extensions: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt', 'md', 'png', 'jpg', 'jpeg', 'webp', 'zip'],
  blocked_extensions: ['exe', 'bat', 'cmd', 'sh', 'ps1', 'vbs', 'js', 'msi', 'dll'],
  auto_archive_deleted_days: 30,
  public_sharing_default: false
};

var TABLE_SCHEMAS = {
  USERS: ['id', 'uid', 'email', 'display_name', 'password_hash', 'unit_id', 'unit_name', 'job_title', 'roles_json', 'primary_role', 'status', 'active', 'is_root_admin', 'last_login_at', 'note', 'created_at', 'created_by', 'updated_at', 'updated_by'],
  ROLES: ['id', 'role_code', 'role_name', 'priority', 'description', 'status', 'created_at', 'created_by', 'updated_at', 'updated_by'],
  PERMISSIONS: ['id', 'role_code', 'module_code', 'can_view', 'can_create', 'can_edit', 'can_delete', 'can_export', 'can_upload', 'can_download', 'status', 'created_at', 'created_by', 'updated_at', 'updated_by'],
  MODULES: ['id', 'module_code', 'module_name', 'sheet_name', 'drive_folder_code', 'drive_folder_id', 'icon', 'description', 'status', 'created_at', 'created_by', 'updated_at', 'updated_by'],
  SYSTEM_CONFIG: ['id', 'config_key', 'config_value', 'category', 'description', 'schema_version', 'status', 'created_at', 'created_by', 'updated_at', 'updated_by'],
  STORAGE_CONFIG: ['id', 'config_key', 'spreadsheet_id', 'spreadsheet_name', 'root_folder_id', 'root_folder_name', 'backup_schedule', 'retention_days', 'max_file_size_mb', 'allowed_extensions', 'last_test_at', 'last_sync_at', 'status', 'created_at', 'created_by', 'updated_at', 'updated_by'],
  FILE_METADATA: ['id', 'file_id', 'file_name', 'mime_type', 'size_bytes', 'extension', 'module_code', 'record_id', 'folder_id', 'folder_path', 'drive_url', 'checksum_sha256', 'uploaded_by', 'uploaded_at', 'archived_at', 'status', 'created_at', 'created_by', 'updated_at', 'updated_by'],
  ACTIVITY_LOGS: ['id', 'severity', 'actor_email', 'actor_role', 'module_code', 'action_name', 'target_id', 'summary', 'result_status', 'metadata_json', 'created_at'],
  BACKUP_LOGS: ['id', 'backup_type', 'trigger_mode', 'file_id', 'file_name', 'folder_id', 'size_bytes', 'record_count', 'checksum', 'status', 'error_message', 'created_at', 'created_by', 'validated_at']
};

function getScriptProp(key, fallbackVal) {
  var val = PropertiesService.getScriptProperties().getProperty(key);
  return val !== null && val !== undefined && String(val).trim() ? String(val).trim() : (fallbackVal || '');
}

function setScriptProp(key, value) {
  PropertiesService.getScriptProperties().setProperty(key, String(value || ''));
}

function getConfiguredSpreadsheetId() {
  return getScriptProp('CENTRAL_SPREADSHEET_ID', '');
}

function getConfiguredRootFolderId() {
  return getScriptProp('CENTRAL_ROOT_FOLDER_ID', '');
}
