export type SetupGuideSectionId =
  | 'ai'
  | 'storage'
  | 'auth'
  | 'supabase'
  | 'workspace';

export type SetupGuideCategory = 'all' | SetupGuideSectionId;

export type SetupReadinessStatus = 'ready' | 'attention' | 'optional';

export type SetupGuideTargetTab =
  | 'units'
  | 'users'
  | 'permissions'
  | 'sync'
  | 'storage'
  | 'api_usage';

export interface SetupEnvVarDoc {
  key: string;
  required: 'Bắt buộc cho tính năng' | 'Tùy chọn' | 'Khuyên dùng khi triển khai';
  defaultValue: string;
  sampleValue: string;
  description: string;
}

export interface SetupGuideStep {
  title: string;
  detail: string;
}

export interface SetupGuideSection {
  id: SetupGuideSectionId;
  title: string;
  shortTitle: string;
  subtitle: string;
  scopeBadge: string;
  adminOnlyAction?: boolean;
  primaryTargetTab?: SetupGuideTargetTab;
  primaryTargetLabel?: string;
  secondaryTargetTab?: SetupGuideTargetTab;
  secondaryTargetLabel?: string;
  steps: SetupGuideStep[];
  envVars: SetupEnvVarDoc[];
  notes: string[];
  keywords: string[];
}

export interface SetupGuideSignals {
  aiConfigured: boolean | null;
  aiActiveModel: string;
  sheetConnected: boolean;
  driveTokenReady?: boolean;
  driveConnectedEmail?: string;
  driveFoldersReady?: boolean;
  driveAutoArchiveAiDocs?: boolean;
  firebaseProjectId: string;
  firebaseAuthDomain: string;
  supabaseConfigured: boolean | null;
  supabaseHost: string;
  activeUnitsCount: number;
  totalUnitsCount: number;
  pendingUsersCount: number;
  unlinkedRecordsCount: number;
}

export interface SetupReadinessItem {
  id: SetupGuideSectionId;
  title: string;
  status: SetupReadinessStatus;
  statusLabel: string;
  summary: string;
  requiredForCore: boolean;
  targetTab?: SetupGuideTargetTab;
}

export interface SetupReadinessReport {
  items: SetupReadinessItem[];
  readyCount: number;
  attentionCount: number;
  optionalCount: number;
  coreTotalCount: number;
  coreReadyCount: number;
}

export const SETUP_GUIDE_CATEGORY_OPTIONS: ReadonlyArray<{
  id: SetupGuideCategory;
  label: string;
}> = [
  { id: 'all', label: 'Tất cả' },
  { id: 'ai', label: 'Trợ lý AI' },
  { id: 'storage', label: 'Google Sheet & Drive' },
  { id: 'auth', label: 'Đăng nhập & Firebase' },
  { id: 'supabase', label: 'Supabase & Triển khai' },
  { id: 'workspace', label: 'Đơn vị & Vận hành' },
] as const;

export const SETUP_GUIDE_SECTIONS: readonly SetupGuideSection[] = [
  {
    id: 'ai',
    title: 'Trợ lý AI Gemini miễn phí (Tự động cấu hình & Dùng ngay)',
    shortTitle: 'Trợ lý AI Gemini',
    subtitle:
      'Đã tích hợp sẵn chế độ tự động chọn mô hình miễn phí (Gemini 4 Hydrogen & dự phòng Gemini Flash Lite) — sử dụng ngay mà không cần thiết lập thủ công.',
    scopeBadge: 'Tự động cấu hình miễn phí',
    adminOnlyAction: true,
    primaryTargetTab: 'api_usage',
    primaryTargetLabel: 'Mở Mức sử dụng API',
    steps: [
      {
        title: 'Bước 1: Kích hoạt nhanh trong 1 chạm (Không cần cấu hình phức tạp)',
        detail:
          'Bấm nút "Tự động cấu hình AI miễn phí" ngay phía trên (hoặc nút "Tự tối ưu AI miễn phí" trên trang Tổng quan). Hệ thống sẽ tự kiểm tra khóa gắn sẵn trên máy chủ và chọn mô hình miễn phí nhanh nhất đang hoạt động.',
      },
      {
        title: 'Bước 2: Tự động tối ưu và chuyển dự phòng miễn phí',
        detail:
          'Chế độ Tự động ưu tiên Gemini 4 Hydrogen cho PDF, Word, Excel và ảnh nhiều trang; tự động chuyển sang Gemini Flash Lite cho văn bản ngắn hoặc khi mô hình chính bận/hết hạn mức tạm thời (429/503), kết hợp bộ đệm 30 phút.',
      },
      {
        title: 'Bước 3 (Chỉ khi tự triển khai ngoài nền tảng): Kiểm tra khóa trong Settings > Secrets',
        detail:
          'Khi chạy trên AI Studio, khóa Gemini đã được gắn tự động. Nếu bạn tự triển khai trên máy chủ riêng hoặc Cloud Run độc lập, kiểm tra biến GEMINI_API_KEY trong phần Settings > Secrets hoặc Environment Variables của máy chủ.',
      },
    ],
    envVars: [
      {
        key: 'GEMINI_API_KEY',
        required: 'Bắt buộc cho tính năng',
        defaultValue: 'Tự động gắn sẵn trên nền tảng',
        sampleValue: 'your_gemini_api_key_here',
        description:
          'Khóa Gemini API chạy phía máy chủ (được gắn tự động trong Settings > Secrets; cũng hỗ trợ biến dự phòng GOOGLE_API_KEY).',
      },
      {
        key: 'GEMINI_MODEL',
        required: 'Tùy chọn',
        defaultValue: 'gemini-4-hydrogen (Tự động)',
        sampleValue: 'gemini-4-hydrogen',
        description:
          'Không cần đặt nếu dùng chế độ tự động miễn phí. Có thể đặt gemini-4-hydrogen hoặc gemini-3.5-flash-lite khi muốn cố định mô hình.',
      },
    ],
    notes: [
      'Giới hạn mỗi lần tải tài liệu lên AI: tối đa 8 tệp, mỗi tệp không quá 25 MB, tổng dung lượng không quá 50 MB (hỗ trợ PDF, DOCX, XLSX, TXT/MD, PNG/JPG/WEBP).',
      'Khi gặp giới hạn tạm thời (404/429/503) ở một mô hình miễn phí, máy chủ tự động chuyển ngay sang mô hình miễn phí dự phòng mà không gián đoạn thao tác.',
    ],
    keywords: [
      'ai',
      'gemini',
      'api key',
      'gemini_api_key',
      'gemini_model',
      'hydrogen',
      'flash lite',
      'boc tach',
      'van ban',
      'pdf',
    ],
  },
  {
    id: 'storage',
    title: 'Kết nối Google Drive lưu tệp & Đồng bộ Google Sheet',
    shortTitle: 'Google Drive & Sheet',
    subtitle:
      'Kết nối trực tiếp tài khoản Google Drive trên trình duyệt để tự tạo cây thư mục chuẩn (Tài liệu & Sao lưu), lưu văn bản AI, tệp đính kèm nhiệm vụ và sao lưu JSON 1 chạm.',
    scopeBadge: 'Google Drive trực tiếp & Sheets',
    adminOnlyAction: true,
    primaryTargetTab: 'storage',
    primaryTargetLabel: 'Mở Quản lý lưu trữ',
    steps: [
      {
        title: 'Bước 1 (Google Drive trực tiếp): Bấm "Đăng nhập với Google" ngay trên trình duyệt',
        detail:
          'Tại nút bên trên hoặc trong Quản lý lưu trữ → 3. Kết nối Google Drive, bấm "Đăng nhập với Google". Ứng dụng chỉ xin quyền tối thiểu drive.file (chỉ thấy thư mục và tệp do ứng dụng tạo) và chỉ lưu mã phiên tạm trong RAM.',
      },
      {
        title: 'Bước 2: Tự động khởi tạo cây thư mục chuẩn Tài liệu & Sao lưu',
        detail:
          'Bấm "Khởi tạo / Kiểm tra cây thư mục chuẩn" để tự tạo thư mục gốc cơ quan gồm 2 nhánh tách biệt: nhánh Tài liệu (lưu văn bản đầu vào AI và tệp đính kèm nhiệm vụ) và nhánh Sao lưu (lưu tệp JSON toàn hệ thống).',
      },
      {
        title: 'Bước 3: Lưu văn bản AI, đính kèm tệp nhiệm vụ và sao lưu JSON 1 chạm',
        detail:
          'Bật "Tự động lưu văn bản AI lên Drive" để bản gốc PDF/DOCX/ảnh tự lưu khi trích xuất AI; mở chi tiết bất kỳ nhiệm vụ nào để tải lên/xem/xóa tệp đính kèm (hỗ trợ đến 25 MB, luôn hỏi xác nhận trước khi xóa); hoặc bấm "Sao lưu JSON hệ thống lên Drive".',
      },
      {
        title: 'Bước 4 (Tùy chọn đồng bộ bảng tính): Kết nối Google Sheet qua Apps Script hoặc Service Account',
        detail:
          'Nếu đơn vị muốn đồng bộ đồng thời 5 trang tính (Tai_khoan, Don_vi, Nhiem_vu, Chi_tieu, Nhat_ky) lên Google Sheet, mở tab Quản lý lưu trữ → 2. Kết nối Google Sheets để dán URL Apps Script Web App hoặc khai báo GOOGLE_APPS_SCRIPT_URL.',
      },
    ],
    envVars: [
      {
        key: 'GOOGLE_APPS_SCRIPT_URL',
        required: 'Tùy chọn',
        defaultValue: 'Chưa thiết lập',
        sampleValue: 'https://script.google.com/macros/s/YOUR_DEPLOY_ID/exec',
        description:
          'Địa chỉ Web App của Google Apps Script dùng để đọc/ghi 5 tab dữ liệu mà không cần cấp khóa IAM.',
      },
      {
        key: 'GOOGLE_APPS_SCRIPT_SECRET',
        required: 'Tùy chọn',
        defaultValue: 'Trống',
        sampleValue: 'ma_bi_mat_tu_dat_16_ky_tu',
        description:
          'Mã bí mật tùy chọn đối chiếu giữa máy chủ ứng dụng và Apps Script để chặn yêu cầu trái phép.',
      },
      {
        key: 'GOOGLE_ACCOUNTS_SPREADSHEET_ID',
        required: 'Tùy chọn',
        defaultValue: 'Trống',
        sampleValue: '1AbCdEfGhIjKlMnOpQrStUvWxYz',
        description:
          'ID bảng tính Google Sheet (phần nằm giữa /d/ và /edit trong URL) khi dùng chế độ Service Account.',
      },
      {
        key: 'GOOGLE_ACCOUNTS_SHEET_NAME',
        required: 'Tùy chọn',
        defaultValue: 'Tai_khoan',
        sampleValue: 'Tai_khoan',
        description: 'Tên tab lưu danh mục tài khoản đăng nhập trên bảng tính.',
      },
      {
        key: 'GOOGLE_SERVICE_ACCOUNT_JSON',
        required: 'Tùy chọn',
        defaultValue: 'Trống',
        sampleValue: '{"type":"service_account","client_email":"...","private_key":"..."}',
        description:
          'Chuỗi JSON một dòng của Google Service Account khi không dùng Apps Script Web App.',
      },
    ],
    notes: [
      'Kết nối Google Drive trực tiếp trên trình duyệt KHÔNG yêu cầu cài đặt biến môi trường hay tạo Apps Script — chỉ cần đăng nhập Google và cho phép popup trình duyệt.',
      'Sau khi tải lại trang (F5), chỉ cần bấm kết nối lại 1 chạm; ID 3 thư mục chuẩn đã khởi tạo vẫn được ghi nhớ tự động, không tạo trùng thư mục.',
      'Nếu chưa kết nối Google Sheet, ứng dụng vẫn hoạt động ổn định bằng bộ nhớ cục bộ của máy chủ (.runtime-data) và trình duyệt.',
    ],
    keywords: [
      'google sheet',
      'google drive',
      'drive',
      'drive.file',
      'luu file',
      'tep dinh kem',
      'thu muc',
      'sao luu',
      'backup',
      'apps script',
      'service account',
      'spreadsheet',
      'tai_khoan',
      'nhiem_vu',
      'chi_tieu',
      'luu tru',
      'dong bo',
    ],
  },
  {
    id: 'auth',
    title: 'Cấu hình Đăng nhập, Bảo mật & Google qua Firebase',
    shortTitle: 'Đăng nhập & Firebase',
    subtitle:
      'Quản lý tài khoản quản trị mặc định, chữ ký phiên đăng nhập và danh sách tên miền cho phép đăng nhập Google.',
    scopeBadge: 'Xác thực & Phân quyền',
    primaryTargetTab: 'users',
    primaryTargetLabel: 'Mở Người dùng & Phân quyền',
    secondaryTargetTab: 'permissions',
    secondaryTargetLabel: 'Xem Ma trận phân quyền',
    steps: [
      {
        title: 'Bước 1: Đổi mật khẩu tài khoản quản trị mặc định',
        detail:
          'Hệ thống khởi tạo sẵn tài khoản admin (mật khẩu mặc định 123456) với toàn quyền Quản trị hệ thống. Sau lần đăng nhập đầu tiên, đổi mật khẩu trong mục Nhật ký & Tài khoản hoặc đặt biến DEFAULT_ADMIN_PASSWORD trước khi triển khai.',
      },
      {
        title: 'Bước 2: Cố định khóa ký phiên đăng nhập khi chạy thực tế',
        detail:
          'Đặt biến AUTH_SESSION_SECRET (chuỗi ngẫu nhiên dài ít nhất 16 ký tự) để phiên đăng nhập không bị đăng xuất mỗi khi máy chủ Cloud Run khởi động lại hoặc mở thêm phiên bản.',
      },
      {
        title: 'Bước 3: Thêm tên miền triển khai vào Firebase Authorized Domains',
        detail:
          'Để nút "Đăng nhập bằng Google" hoạt động trên tên miền thật (Cloud Run hoặc tên miền cơ quan), mở Firebase Console → Authentication → Settings → Authorized domains và thêm tên miền đang chạy ứng dụng.',
      },
      {
        title: 'Bước 4: Duyệt tài khoản cán bộ đăng ký mới hoặc đăng nhập Google',
        detail:
          'Tài khoản Google của quản trị gốc tự kích hoạt ngay. Các tài khoản Google hoặc tài khoản đăng ký mới khác sẽ vào trạng thái "Chờ cấp quyền" để Quản trị viên gán Đơn vị và Vai trò tại tab Người dùng & Phân quyền.',
      },
    ],
    envVars: [
      {
        key: 'AUTH_SESSION_SECRET',
        required: 'Khuyên dùng khi triển khai',
        defaultValue: 'Tự sinh trong .runtime-data',
        sampleValue: 'chuoi_bi_mat_phien_dang_nhap_toi_thieu_32_ky_tu',
        description:
          'Khóa ký HMAC cho token đăng nhập. Cần cố định trên Cloud Run để duy trì phiên người dùng ổn định.',
      },
      {
        key: 'DEFAULT_ADMIN_PASSWORD',
        required: 'Tùy chọn',
        defaultValue: '123456',
        sampleValue: 'MatKhauManh@2026',
        description:
          'Mật khẩu khởi tạo cho tài khoản admin mặc định khi chưa có mật khẩu tùy chỉnh trong kho lưu trữ.',
      },
      {
        key: 'SHEET_AUTH_DATA_DIR',
        required: 'Tùy chọn',
        defaultValue: '.runtime-data',
        sampleValue: '.runtime-data',
        description:
          'Thư mục lưu dữ liệu phiên, khóa tạm và trạng thái tài khoản cục bộ trên máy chủ Node.js.',
      },
    ],
    notes: [
      'Cấu hình ứng dụng khách Firebase đang gắn sẵn trong tệp firebase-applet-config.json và xác thực chữ ký ID token Google an toàn phía máy chủ (không yêu cầu Service Account IAM).',
      'Mỗi cán bộ có thể kiêm nhiệm nhiều vai trò (Quản trị viên, Lãnh đạo, Trưởng đơn vị, Chuyên viên) và luôn có cơ chế bảo vệ chống tự khóa tài khoản quản trị cuối cùng.',
    ],
    keywords: [
      'dang nhap',
      'admin',
      '123456',
      'firebase',
      'google',
      'auth',
      'authorized domains',
      'mat khau',
      'phan quyen',
      'session',
    ],
  },
  {
    id: 'supabase',
    title: 'Cấu hình Supabase PostgreSQL & Biến Triển khai (Tùy chọn)',
    shortTitle: 'Supabase & Triển khai',
    subtitle:
      'Sao lưu dữ liệu sang cơ sở dữ liệu quan hệ PostgreSQL và thiết lập tên miền, CORS khi triển khai máy chủ độc lập.',
    scopeBadge: 'Tùy chọn nâng cao',
    adminOnlyAction: true,
    primaryTargetTab: 'storage',
    primaryTargetLabel: 'Mở Quản lý lưu trữ',
    steps: [
      {
        title: 'Bước 1: Tạo dự án Supabase và lấy khóa kết nối phía máy chủ',
        detail:
          'Nếu đơn vị cần bản sao lưu dạng bảng quan hệ PostgreSQL song song với Google Sheet, tạo dự án trên Supabase và lấy Project URL cùng Service Role Key.',
      },
      {
        title: 'Bước 2: Chạy SQL khởi tạo bảng và kiểm tra kết nối',
        detail:
          'Khai báo SUPABASE_URL và SUPABASE_SERVICE_ROLE_KEY trong biến môi trường máy chủ (tuyệt đối không đưa Service Role Key xuống mã trình duyệt), sau đó dùng mã SQL tạo bảng và nút Kiểm tra kết nối trong tab Quản lý lưu trữ.',
      },
      {
        title: 'Bước 3: Cấu hình CORS & tên miền nếu tách riêng giao diện và máy chủ API',
        detail:
          'Khi chạy toàn bộ ứng dụng chung trên Cloud Run / Express (mặc định), không cần đặt VITE_API_BASE_URL. Chỉ đặt ALLOWED_ORIGINS và VITE_API_BASE_URL nếu lưu trữ giao diện tĩnh ở một tên miền khác máy chủ Backend.',
      },
    ],
    envVars: [
      {
        key: 'SUPABASE_URL',
        required: 'Tùy chọn',
        defaultValue: 'Chưa thiết lập',
        sampleValue: 'https://your-project-ref.supabase.co',
        description: 'URL dự án Supabase PostgreSQL dùng cho sao lưu quan hệ.',
      },
      {
        key: 'SUPABASE_SERVICE_ROLE_KEY',
        required: 'Tùy chọn',
        defaultValue: 'Chưa thiết lập',
        sampleValue: 'your_supabase_service_role_key',
        description:
          'Khóa Service Role bí mật chỉ chạy ở máy chủ để đồng bộ bảng đơn vị, nhiệm vụ, chỉ tiêu và nhật ký.',
      },
      {
        key: 'APP_URL',
        required: 'Tùy chọn',
        defaultValue: 'Tự nhận theo tên miền',
        sampleValue: 'https://ten-mien-co-quan.vn',
        description: 'Địa chỉ URL công khai của ứng dụng sau khi triển khai.',
      },
      {
        key: 'ALLOWED_ORIGINS',
        required: 'Tùy chọn',
        defaultValue: 'Cùng tên miền (Same-Origin)',
        sampleValue: 'https://app.ten-mien-co-quan.vn',
        description:
          'Danh sách các origin giao diện được phép gọi API (ngăn cách bằng dấu phẩy) khi tách tên miền.',
      },
      {
        key: 'VITE_API_BASE_URL',
        required: 'Tùy chọn',
        defaultValue: 'Trống (dùng /api cùng máy chủ)',
        sampleValue: 'https://api.ten-mien-co-quan.vn',
        description:
          'Chỉ khai báo lúc build giao diện nếu lưu trữ tĩnh riêng biệt và trỏ API sang máy chủ khác.',
      },
    ],
    notes: [
      'Lệnh khởi chạy sản phẩm chuẩn trên Cloud Run là npm run build rồi node server.ts (lắng nghe cổng PORT hoặc mặc định 3000).',
    ],
    keywords: [
      'supabase',
      'postgresql',
      'postgres',
      'cors',
      'allowed_origins',
      'vite_api_base_url',
      'app_url',
      'cloud run',
      'trien khai',
      'deploy',
    ],
  },
  {
    id: 'workspace',
    title: 'Cấu hình Danh mục Đơn vị, Ánh xạ Dữ liệu & Hiển thị Tổng quan',
    shortTitle: 'Đơn vị & Vận hành',
    subtitle:
      'Chuẩn hóa danh mục cơ quan/chi bộ, tự động gắn mã đơn vị cho nhiệm vụ – chỉ tiêu và tùy chỉnh ảnh nền trang chủ.',
    scopeBadge: 'Thiết lập trực tiếp trên giao diện',
    primaryTargetTab: 'units',
    primaryTargetLabel: 'Mở Đơn vị & Chi bộ',
    secondaryTargetTab: 'sync',
    secondaryTargetLabel: 'Mở Đồng bộ & Giao việc',
    steps: [
      {
        title: 'Bước 1: Chuẩn hóa danh mục Đơn vị & Tổ chức cơ sở Đảng',
        detail:
          'Kiểm tra mã đơn vị, phân loại (Cấp xã / Tổ chức Đảng), cơ quan đầu mối và thông tin Trưởng đơn vị tại tab Đơn vị & Chi bộ để AI và biểu mẫu giao việc ánh xạ chính xác.',
      },
      {
        title: 'Bước 2: Chạy đồng bộ ánh xạ Đơn vị – Nhiệm vụ – Chỉ tiêu',
        detail:
          'Sau khi nhập dữ liệu mới hoặc đổi tên đơn vị, vào tab Đồng bộ & Giao việc và bấm "Đồng bộ danh mục & ánh xạ đơn vị" để liên kết lại các bản ghi chưa gắn mã đơn vị chuẩn.',
      },
      {
        title: 'Bước 3: Tùy biến ảnh nền và hiệu ứng kính trên trang Tổng quan',
        detail:
          'Quản trị viên có thể mở nút "Tùy chỉnh" ở góc phải khu vực tiêu đề trang Tổng quan để tải ảnh nền cơ quan, điều chỉnh độ phủ nền và độ mờ kính áp dụng chung cho toàn hệ thống.',
      },
    ],
    envVars: [],
    notes: [
      'Các thiết lập danh mục đơn vị, tài khoản và giao diện Tổng quan được lưu ngay qua giao diện quản trị và tự đồng bộ với Google Sheet khi đã kết nối.',
    ],
    keywords: [
      'don vi',
      'chi bo',
      'anh xa',
      'giao viec',
      'tong quan',
      'anh nen',
      'tuy chinh',
      'giao dien',
    ],
  },
] as const;

export function computeSetupReadiness(
  signals: SetupGuideSignals
): SetupReadinessReport {
  const aiItem: SetupReadinessItem =
    signals.aiConfigured === true
      ? {
          id: 'ai',
          title: 'Trợ lý AI Gemini',
          status: 'ready',
          statusLabel: 'Đã sẵn sàng',
          summary: `Đang dùng mô hình ${signals.aiActiveModel || 'gemini-4-hydrogen'} phía máy chủ.`,
          requiredForCore: true,
          targetTab: 'api_usage',
        }
      : signals.aiConfigured === false
        ? {
            id: 'ai',
            title: 'Trợ lý AI Gemini',
            status: 'attention',
            statusLabel: 'Cần cấu hình khóa API',
            summary: 'Chưa phát hiện biến GEMINI_API_KEY trên máy chủ.',
            requiredForCore: true,
            targetTab: 'api_usage',
          }
        : {
            id: 'ai',
            title: 'Trợ lý AI Gemini',
            status: 'optional',
            statusLabel: 'Đang kiểm tra…',
            summary: 'Đang đọc trạng thái kết nối Gemini từ máy chủ.',
            requiredForCore: true,
            targetTab: 'api_usage',
          };

  const driveActive = Boolean(signals.driveTokenReady);
  const storageItem: SetupReadinessItem =
    signals.sheetConnected || driveActive
      ? {
          id: 'storage',
          title: 'Google Drive & Sheet',
          status: 'ready',
          statusLabel:
            driveActive && signals.sheetConnected
              ? 'Drive & Sheet sẵn sàng'
              : driveActive
                ? 'Drive đang kết nối'
                : 'Sheet đã kết nối',
          summary: driveActive
            ? `Google Drive đang kết nối (${signals.driveConnectedEmail || 'phiên trình duyệt'})${signals.driveFoldersReady ? ' · Đã có cây thư mục chuẩn.' : '.'}`
            : 'Kho lưu trữ Google Sheet đang hoạt động đồng bộ; có thể bật thêm Google Drive trực tiếp.',
          requiredForCore: true,
          targetTab: 'storage',
        }
      : {
          id: 'storage',
          title: 'Google Drive & Sheet',
          status: 'attention',
          statusLabel: signals.driveFoldersReady ? 'Cần kết nối phiên Drive' : 'Chưa kết nối Drive/Sheet',
          summary: signals.driveFoldersReady
            ? 'Đã có cấu hình thư mục Drive; bấm "Đăng nhập với Google" để lưu tệp và sao lưu.'
            : 'Kết nối Google Drive 1 chạm để lưu văn bản AI, tệp nhiệm vụ và sao lưu JSON.',
          requiredForCore: true,
          targetTab: 'storage',
        };

  const authItem: SetupReadinessItem =
    signals.pendingUsersCount > 0
      ? {
          id: 'auth',
          title: 'Đăng nhập & Firebase',
          status: 'attention',
          statusLabel: `${signals.pendingUsersCount} chờ cấp quyền`,
          summary: `Firebase (${signals.firebaseProjectId || 'đã gắn'}) sẵn sàng; có tài khoản chờ Admin duyệt.`,
          requiredForCore: true,
          targetTab: 'users',
        }
      : {
          id: 'auth',
          title: 'Đăng nhập & Firebase',
          status: 'ready',
          statusLabel: 'Đã sẵn sàng',
          summary: `Tài khoản admin và Google Firebase (${signals.firebaseProjectId || 'đã gắn'}) đang hoạt động.`,
          requiredForCore: true,
          targetTab: 'users',
        };

  const supabaseItem: SetupReadinessItem =
    signals.supabaseConfigured === true
      ? {
          id: 'supabase',
          title: 'Supabase PostgreSQL',
          status: 'ready',
          statusLabel: 'Đã cấu hình',
          summary: signals.supabaseHost
            ? `Đã khai báo máy chủ ${signals.supabaseHost}.`
            : 'Đã khai báo biến môi trường Supabase trên máy chủ.',
          requiredForCore: false,
          targetTab: 'storage',
        }
      : {
          id: 'supabase',
          title: 'Supabase PostgreSQL',
          status: 'optional',
          statusLabel: 'Tùy chọn',
          summary: 'Chưa bật sao lưu PostgreSQL (không bắt buộc nếu dùng Google Sheet).',
          requiredForCore: false,
          targetTab: 'storage',
        };

  const workspaceItem: SetupReadinessItem =
    signals.activeUnitsCount === 0
      ? {
          id: 'workspace',
          title: 'Đơn vị & Vận hành',
          status: 'attention',
          statusLabel: 'Cần thêm đơn vị',
          summary: 'Chưa có đơn vị nào đang hoạt động trong danh mục.',
          requiredForCore: true,
          targetTab: 'units',
        }
      : signals.unlinkedRecordsCount > 0
        ? {
            id: 'workspace',
            title: 'Đơn vị & Vận hành',
            status: 'attention',
            statusLabel: `${signals.unlinkedRecordsCount} mục chưa gắn ĐV`,
            summary: `${signals.activeUnitsCount}/${signals.totalUnitsCount} đơn vị hoạt động; nên chạy đồng bộ ánh xạ.`,
            requiredForCore: true,
            targetTab: 'sync',
          }
        : {
            id: 'workspace',
            title: 'Đơn vị & Vận hành',
            status: 'ready',
            statusLabel: 'Đồng bộ 100%',
            summary: `${signals.activeUnitsCount}/${signals.totalUnitsCount} đơn vị đang hoạt động và liên kết đầy đủ.`,
            requiredForCore: true,
            targetTab: 'units',
          };

  const items: SetupReadinessItem[] = [
    aiItem,
    storageItem,
    authItem,
    supabaseItem,
    workspaceItem,
  ];

  const readyCount = items.filter((item) => item.status === 'ready').length;
  const attentionCount = items.filter((item) => item.status === 'attention').length;
  const optionalCount = items.filter((item) => item.status === 'optional').length;
  const coreItems = items.filter((item) => item.requiredForCore);
  const coreReadyCount = coreItems.filter((item) => item.status === 'ready').length;

  return {
    items,
    readyCount,
    attentionCount,
    optionalCount,
    coreTotalCount: coreItems.length,
    coreReadyCount,
  };
}

function normalizeVietnameseSearch(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim();
}

export function filterSetupGuideSections(
  sections: readonly SetupGuideSection[],
  category: SetupGuideCategory,
  searchQuery: string
): SetupGuideSection[] {
  const byCategory =
    category === 'all'
      ? [...sections]
      : sections.filter((section) => section.id === category);

  const normalizedQuery = normalizeVietnameseSearch(searchQuery);
  if (!normalizedQuery) {
    return byCategory;
  }

  return byCategory.filter((section) => {
    const searchable = [
      section.title,
      section.shortTitle,
      section.subtitle,
      section.scopeBadge,
      ...section.keywords,
      ...section.steps.flatMap((s) => [s.title, s.detail]),
      ...section.envVars.flatMap((v) => [v.key, v.description, v.defaultValue]),
      ...section.notes,
    ].join(' ');
    return normalizeVietnameseSearch(searchable).includes(normalizedQuery);
  });
}

export function buildEnvSnippetForSection(sectionId: SetupGuideSectionId): string {
  const section = SETUP_GUIDE_SECTIONS.find((item) => item.id === sectionId);
  if (!section || section.envVars.length === 0) {
    return '';
  }
  const lines = [
    `# ${section.shortTitle}`,
    ...section.envVars.map((envVar) => `${envVar.key}=${envVar.sampleValue}`),
  ];
  return lines.join('\n');
}

export function buildFullEnvTemplate(): string {
  const blocks = SETUP_GUIDE_SECTIONS.filter((section) => section.envVars.length > 0).map(
    (section) => buildEnvSnippetForSection(section.id)
  );
  return blocks.join('\n\n');
}
