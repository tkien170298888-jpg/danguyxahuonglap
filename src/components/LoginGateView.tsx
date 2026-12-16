import { FormEvent, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  FileSpreadsheet,
  KeyRound,
  Loader2,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { OVERVIEW_HERO_SLIDES } from '../data/heroSlides';
import { COMMUNE_UNITS, PARTY_CELLS } from '../types/domain';
import { isValidAccountIdentifier } from '../utils/sheetAccountCodec';

const LOGIN_BACKDROP_IDS = ['hl-03', 'hl-01', 'hl-06', 'hl-09', 'hl-11', 'hl-15'];

const LOGIN_SLIDES = LOGIN_BACKDROP_IDS.map((id) =>
  OVERVIEW_HERO_SLIDES.find((slide) => slide.id === id)
).filter((slide): slide is (typeof OVERVIEW_HERO_SLIDES)[number] => Boolean(slide));

type AuthPanelMode = 'login' | 'register';

interface LoginGateViewProps {
  authChecking: boolean;
  authLoading: boolean;
  authError: string | null;
  authNotice?: string | null;
  needsFirstAdminSetup?: boolean;
  sheetConnected?: boolean;
  firebaseGoogleEnabled?: boolean;
  googleOfferRedirect?: boolean;
  onBootstrapFirstAdmin: (params: {
    displayName: string;
    email: string;
    password: string;
    jobTitle?: string;
  }) => Promise<void>;
  onSignInWithPassword: (
    email: string,
    password: string,
    rememberMe: boolean
  ) => Promise<void>;
  onSignInWithGoogle?: (rememberMe: boolean) => Promise<void>;
  onSignInWithGoogleRedirect?: () => Promise<void>;
  onRegisterAccount: (params: {
    displayName: string;
    email: string;
    password: string;
    unitName?: string;
    jobTitle?: string;
  }) => Promise<boolean>;
  onClearAuthFeedback?: () => void;
  onEnterGuestMode: () => void;
}

function PartyCommitteeCrestLarge() {
  return (
    <img
      src="/assets/logo-co-dang-co-to-quoc.png"
      alt="Biểu trưng Cờ Đảng và Cờ Tổ quốc - Đảng ủy xã Hướng Lập"
      draggable={false}
      className="h-12 sm:h-14 w-auto object-contain mb-3 drop-shadow-[0_4px_12px_rgba(153,27,27,0.26)] select-none"
    />
  );
}

function GoogleMarkIcon() {
  return (
    <svg
      className="w-4 h-4 shrink-0"
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.29A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.57.38-2.29V6.61H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.39l4-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.61l4 3.1c.95-2.84 3.6-4.95 6.72-4.95Z"
      />
    </svg>
  );
}

const SUGGESTED_UNIT_NAMES = [...COMMUNE_UNITS, ...PARTY_CELLS];

export function LoginGateView({
  authChecking,
  authLoading,
  authError,
  authNotice = null,
  needsFirstAdminSetup = false,
  sheetConnected = false,
  firebaseGoogleEnabled = true,
  googleOfferRedirect = false,
  onBootstrapFirstAdmin,
  onSignInWithPassword,
  onSignInWithGoogle,
  onSignInWithGoogleRedirect,
  onRegisterAccount,
  onClearAuthFeedback,
  onEnterGuestMode,
}: LoginGateViewProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [failedSlides, setFailedSlides] = useState<Record<string, boolean>>({});
  const [panelMode, setPanelMode] = useState<AuthPanelMode>('login');

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [unitName, setUnitName] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [showHelpPanel, setShowHelpPanel] = useState(false);
  const [localValidationError, setLocalValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (LOGIN_SLIDES.length <= 1) return;
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) return;

    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % LOGIN_SLIDES.length);
    }, 9000);
    return () => window.clearInterval(timer);
  }, []);

  const currentSlide = LOGIN_SLIDES[activeIndex] ?? LOGIN_SLIDES[0];

  function switchMode(next: AuthPanelMode) {
    setPanelMode(next);
    setPassword('');
    setConfirmPassword('');
    setShowHelpPanel(false);
    setLocalValidationError(null);
    onClearAuthFeedback?.();
  }

  async function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    setLocalValidationError(null);
    onClearAuthFeedback?.();

    const trimmedEmail = email.trim().toLowerCase();
    if (!isValidAccountIdentifier(trimmedEmail)) {
      setLocalValidationError(
        'Vui lòng nhập email hoặc tên đăng nhập hợp lệ (tối thiểu 3 ký tự, không có khoảng trắng).'
      );
      return;
    }

    if (password.length < 6) {
      setLocalValidationError('Mật khẩu cần có tối thiểu 6 ký tự.');
      return;
    }

    if (needsFirstAdminSetup) {
      if (displayName.trim().length < 2) {
        setLocalValidationError('Vui lòng nhập họ và tên Quản trị viên (tối thiểu 2 ký tự).');
        return;
      }
      if (password !== confirmPassword) {
        setLocalValidationError('Mật khẩu nhập lại không khớp.');
        return;
      }
      await onBootstrapFirstAdmin({
        displayName: displayName.trim(),
        email: trimmedEmail,
        password,
        jobTitle: jobTitle.trim() || 'Quản trị viên hệ thống',
      });
      return;
    }

    if (panelMode === 'register') {
      if (displayName.trim().length < 2) {
        setLocalValidationError('Vui lòng nhập họ và tên cán bộ (tối thiểu 2 ký tự).');
        return;
      }
      if (password !== confirmPassword) {
        setLocalValidationError('Mật khẩu nhập lại không khớp.');
        return;
      }
      const ok = await onRegisterAccount({
        displayName: displayName.trim(),
        email: trimmedEmail,
        password,
        unitName: unitName.trim(),
        jobTitle: jobTitle.trim() || 'Chuyên viên',
      });
      if (ok) {
        setPassword('');
        setConfirmPassword('');
        setPanelMode('login');
      }
      return;
    }

    await onSignInWithPassword(trimmedEmail, password, rememberMe);
  }

  const displayedError = localValidationError || authError;

  return (
    <div className="relative min-h-screen w-full overflow-hidden flex flex-col justify-between bg-[#0F172A] text-[#0F172A]">
      {/* Full-screen Hướng Lập photographic backdrop with graceful fallback */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-br from-[#1E293B] via-[#0F172A] to-[#450A0A]"
      >
        {LOGIN_SLIDES.map((slide, idx) => {
          const isCurrent = idx === activeIndex;
          const isFailed = Boolean(failedSlides[slide.id]);
          if (isFailed) return null;
          return (
            <img
              key={slide.id}
              src={slide.src}
              alt={slide.alt}
              referrerPolicy="no-referrer"
              onError={() =>
                setFailedSlides((prev) => ({ ...prev, [slide.id]: true }))
              }
              style={{ objectPosition: slide.objectPosition }}
              className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-1000 ease-out ${
                isCurrent ? 'opacity-100' : 'opacity-0'
              }`}
            />
          );
        })}
        <div
          className="absolute inset-0"
          style={{
            backgroundImage:
              'radial-gradient(ellipse 55% 45% at 15% 15%, rgba(244, 114, 182, 0.28) 0%, transparent 62%), radial-gradient(ellipse 50% 45% at 85% 20%, rgba(56, 189, 248, 0.26) 0%, transparent 62%), radial-gradient(ellipse 55% 45% at 50% 90%, rgba(167, 139, 250, 0.28) 0%, transparent 64%), linear-gradient(180deg, rgba(9, 9, 11, 0.62) 0%, rgba(15, 23, 42, 0.48) 50%, rgba(9, 9, 11, 0.78) 100%)',
          }}
        />
      </div>

      {/* Subtle top spatial balance bar */}
      <div className="relative z-10 max-w-[1280px] w-full mx-auto px-4 sm:px-6 lg:px-8 pt-5 sm:pt-6 flex items-center justify-between text-xs font-medium text-white/85">
        <span>Văn phòng Đảng ủy xã Hướng Lập</span>
        <span className="hidden sm:inline">Tỉnh Quảng Trị</span>
      </div>

      {/* Centered Mirror-Glass Login Card */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 py-6 sm:px-6">
        <section
          aria-label="Cổng đăng nhập hệ thống"
          className="w-full max-w-[476px] rounded-2xl overflow-hidden border border-white/80 shadow-[inset_0_1.5px_0_rgba(255,255,255,0.96),0_28px_68px_-14px_rgba(9,9,11,0.58)] backdrop-blur-2xl"
          style={{
            backgroundImage:
              'linear-gradient(132deg, rgba(255, 255, 255, 0.92) 0%, rgba(255, 255, 255, 0.82) 50%, rgba(255, 255, 255, 0.89) 100%)',
          }}
        >
          {/* Rainbow-Crimson Specular Crown */}
          <div
            aria-hidden="true"
            className="h-1 w-full bg-gradient-to-r from-[#991B1B] via-[#F59E0B] via-50% to-[#6366F1]"
          />

          <div className="p-6 sm:p-7">
            {/* Brand Header */}
            <div className="flex flex-col items-center text-center">
              <PartyCommitteeCrestLarge />
              <p className="text-xs font-semibold text-[#991B1B] tracking-wide">
                Đảng ủy xã Hướng Lập · Tỉnh Quảng Trị
              </p>
              <h1
                className="mt-1.5 text-[21px] sm:text-[23px] font-extrabold tracking-tight text-[#0F172A] leading-snug"
                style={{ textWrap: 'balance' }}
              >
                Hệ thống theo dõi nhiệm vụ &amp; chỉ tiêu
              </h1>
            </div>

            {authChecking ? (
              <div className="mt-7 py-6 flex flex-col items-center justify-center gap-3 text-center">
                <Loader2
                  className="w-6 h-6 text-[#991B1B] animate-spin"
                  aria-hidden="true"
                />
                <p className="text-sm font-medium text-[#475569]">
                  Đang kiểm tra phiên đăng nhập…
                </p>
              </div>
            ) : needsFirstAdminSetup ? (
              <div className="mt-5 space-y-3.5">
                <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-3.5 text-left space-y-1">
                  <div className="flex items-center gap-2 text-[#1E3A8A] font-bold text-[13.5px]">
                    <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Thiết lập tài khoản Quản trị viên đầu tiên</span>
                  </div>
                  <p className="text-[12.5px] text-[#1E40AF] leading-relaxed">
                    Hệ thống chưa có Quản trị viên kích hoạt. Vui lòng tạo tài khoản Quản trị đầu tiên để quản lý phân quyền và kết nối bảng Google Sheet (<strong className="font-mono">Tai_khoan</strong>).
                  </p>
                </div>

                {displayedError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] font-medium text-[#991B1B] flex items-start gap-2.5"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <p className="leading-snug break-words">{displayedError}</p>
                  </div>
                )}

                <form onSubmit={(e) => void handleFormSubmit(e)} className="space-y-3" noValidate>
                  <div>
                    <label
                      htmlFor="bootstrap-display-name"
                      className="block text-xs font-bold text-[#1E293B] mb-1"
                    >
                      Họ và tên Quản trị viên
                    </label>
                    <input
                      id="bootstrap-display-name"
                      type="text"
                      autoComplete="name"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Ví dụ: Nguyễn Văn Quản Trị"
                      disabled={authLoading}
                      className="w-full px-3.5 py-2.5 text-sm input-modern bg-white/95"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="bootstrap-email"
                        className="block text-xs font-bold text-[#1E293B] mb-1"
                      >
                        Email / Tên đăng nhập
                      </label>
                      <input
                        id="bootstrap-email"
                        name="username"
                        type="text"
                        autoComplete="username"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="quantri@huonglap.gov.vn"
                        disabled={authLoading}
                        className="w-full px-3.5 py-2.5 text-sm input-modern bg-white/95"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="bootstrap-job-title"
                        className="block text-xs font-bold text-[#1E293B] mb-1"
                      >
                        Chức danh
                      </label>
                      <input
                        id="bootstrap-job-title"
                        type="text"
                        value={jobTitle}
                        onChange={(e) => setJobTitle(e.target.value)}
                        placeholder="Quản trị viên hệ thống"
                        disabled={authLoading}
                        className="w-full px-3.5 py-2.5 text-sm input-modern bg-white/95"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="bootstrap-password"
                      className="block text-xs font-bold text-[#1E293B] mb-1"
                    >
                      Mật khẩu (tối thiểu 6 ký tự)
                    </label>
                    <div className="relative">
                      <input
                        id="bootstrap-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Nhập mật khẩu quản trị"
                        disabled={authLoading}
                        className="w-full pl-3.5 pr-10 py-2.5 text-sm input-modern bg-white/95"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <Eye className="w-4 h-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="bootstrap-confirm-password"
                      className="block text-xs font-bold text-[#1E293B] mb-1"
                    >
                      Nhập lại mật khẩu
                    </label>
                    <input
                      id="bootstrap-confirm-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Nhập lại giống mật khẩu trên"
                      disabled={authLoading}
                      className="w-full px-3.5 py-2.5 text-sm input-modern bg-white/95"
                    />
                  </div>

                  <button
                    type="submit"
                    id="bootstrap-admin-submit"
                    disabled={authLoading}
                    className="w-full btn-3d-primary min-h-[44px] px-4 py-2.5 text-sm font-bold gap-2 whitespace-nowrap"
                  >
                    {authLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                    ) : (
                      <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                    )}
                    <span>
                      {authLoading
                        ? 'Đang khởi tạo…'
                        : 'Tạo Quản trị viên & Vào hệ thống'}
                    </span>
                  </button>
                </form>

                <button
                  type="button"
                  id="login-guest-button"
                  disabled={authLoading}
                  onClick={onEnterGuestMode}
                  className="w-full rounded-xl border border-[#CBD5E1] bg-white/75 hover:bg-white min-h-[40px] px-4 py-2 text-[13px] font-bold text-[#334155] flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Eye className="w-4 h-4 text-[#475569] shrink-0" aria-hidden="true" />
                  <span>Xem ở chế độ khách (Chỉ xem)</span>
                </button>
              </div>
            ) : panelMode === 'login' ? (
              <div className="mt-5 pt-4 border-t border-[#E2E8F0]">
                {/* Dedicated Login Section Header */}
                <div>
                  <h2
                    id="auth-section-heading"
                    className="text-[17px] font-bold text-[#0F172A] leading-snug"
                  >
                    Đăng nhập tài khoản
                  </h2>
                  <p className="mt-0.5 text-[12.5px] text-[#475569]">
                    Sử dụng tài khoản cán bộ đã được cấp quyền truy cập hệ thống.
                  </p>
                </div>

                {authNotice && (
                  <div
                    role="status"
                    className="mt-4 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] px-3.5 py-2.5 text-[13px] font-medium text-[#166534] flex items-start gap-2"
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <p className="leading-snug break-words">{authNotice}</p>
                  </div>
                )}

                {displayedError && (
                  <div
                    role="alert"
                    className="mt-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] font-medium text-[#991B1B] flex items-start gap-2.5"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <p className="leading-snug break-words flex-1">{displayedError}</p>
                  </div>
                )}

                <form onSubmit={(e) => void handleFormSubmit(e)} className="mt-4 space-y-3" noValidate>
                  <div>
                    <label
                      htmlFor="auth-email"
                      className="block text-xs font-bold text-[#1E293B] mb-1"
                    >
                      Email hoặc Tên đăng nhập
                    </label>
                    <input
                      id="auth-email"
                      name="username"
                      type="text"
                      autoComplete="username"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Ví dụ: canbo@huonglap.gov.vn"
                      disabled={authLoading}
                      className="w-full px-3.5 py-2.5 text-sm input-modern bg-white/95"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="auth-password"
                      className="block text-xs font-bold text-[#1E293B] mb-1"
                    >
                      Mật khẩu
                    </label>
                    <div className="relative">
                      <input
                        id="auth-password"
                        name="password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Nhập mật khẩu tài khoản"
                        disabled={authLoading}
                        className="w-full pl-3.5 pr-10 py-2.5 text-sm input-modern bg-white/95"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <Eye className="w-4 h-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <label
                        htmlFor="auth-remember-me"
                        className="inline-flex items-center gap-2 font-medium text-[#334155] cursor-pointer select-none"
                      >
                        <input
                          id="auth-remember-me"
                          type="checkbox"
                          checked={rememberMe}
                          onChange={(e) => setRememberMe(e.target.checked)}
                          disabled={authLoading}
                          className="h-4 w-4 rounded border-[#CBD5E1] accent-[#991B1B] cursor-pointer"
                        />
                        <span>Ghi nhớ đăng nhập</span>
                      </label>

                      <button
                        type="button"
                        id="auth-support-toggle"
                        aria-expanded={showHelpPanel}
                        onClick={() => setShowHelpPanel((prev) => !prev)}
                        className="font-semibold text-[#991B1B] hover:underline cursor-pointer"
                      >
                        Quên mật khẩu?
                      </button>
                    </div>

                    {showHelpPanel && (
                      <div
                        role="region"
                        aria-label="Hướng dẫn hỗ trợ đăng nhập"
                        className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-[12px] text-[#334155] leading-relaxed space-y-1"
                      >
                        <p>
                          Vui lòng liên hệ <strong className="text-[#0F172A]">Quản trị viên Văn phòng Đảng ủy</strong> để được đặt lại mật khẩu hoặc kích hoạt tài khoản trong bảng <span className="font-mono font-semibold text-[#0F172A]">Tai_khoan</span>.
                        </p>
                        <p className="text-[#64748B]">
                          Nếu đang dùng máy tính công cộng, hãy bỏ chọn &ldquo;Ghi nhớ đăng nhập&rdquo; để phiên làm việc tự kết thúc khi đóng trình duyệt.
                        </p>
                      </div>
                    )}
                  </div>

                  <button
                    type="submit"
                    id="login-password-submit"
                    disabled={authLoading}
                    className="w-full btn-3d-primary min-h-[44px] px-4 py-2.5 text-sm font-bold gap-2 whitespace-nowrap"
                  >
                    {authLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                    ) : (
                      <KeyRound className="w-4 h-4 shrink-0" aria-hidden="true" />
                    )}
                    <span>{authLoading ? 'Đang xử lý…' : 'Đăng nhập hệ thống'}</span>
                  </button>
                </form>

                {/* Firebase Google Sign-In */}
                {firebaseGoogleEnabled && onSignInWithGoogle && (
                  <div className="mt-3.5 space-y-2.5">
                    <div className="relative py-0.5 flex items-center" aria-hidden="true">
                      <div className="flex-1 border-t border-[#CBD5E1]" />
                      <span className="px-3 text-xs font-medium text-[#64748B]">
                        hoặc đăng nhập nhanh
                      </span>
                      <div className="flex-1 border-t border-[#CBD5E1]" />
                    </div>

                    <button
                      type="button"
                      id="login-google-firebase-button"
                      disabled={authLoading}
                      onClick={() => {
                        setLocalValidationError(null);
                        void onSignInWithGoogle(rememberMe);
                      }}
                      className="w-full rounded-xl border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] active:bg-[#F1F5F9] min-h-[44px] px-4 py-2.5 text-[13.5px] font-bold text-[#0F172A] shadow-[0_1px_2px_rgba(15,23,42,0.06)] flex items-center justify-center gap-2.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
                    >
                      {authLoading ? (
                        <Loader2 className="w-4 h-4 animate-spin text-[#475569] shrink-0" aria-hidden="true" />
                      ) : (
                        <GoogleMarkIcon />
                      )}
                      <span>Đăng nhập bằng Google</span>
                    </button>

                    {googleOfferRedirect && onSignInWithGoogleRedirect && (
                      <button
                        type="button"
                        id="login-google-redirect-button"
                        disabled={authLoading}
                        onClick={() => {
                          setLocalValidationError(null);
                          void onSignInWithGoogleRedirect();
                        }}
                        className="w-full text-center text-xs font-semibold text-[#991B1B] hover:underline py-1 cursor-pointer"
                      >
                        Trình duyệt chặn cửa sổ bật lên? Thử đăng nhập Google bằng chuyển hướng →
                      </button>
                    )}
                  </div>
                )}

                {/* Switch to separate Register section */}
                <div className="mt-3.5 flex flex-wrap items-center justify-center gap-1.5 text-[13px] text-[#475569]">
                  <span>Chưa có tài khoản cán bộ?</span>
                  <button
                    type="button"
                    id="nav-to-register"
                    disabled={authLoading}
                    onClick={() => switchMode('register')}
                    className="inline-flex items-center gap-1 font-bold text-[#991B1B] hover:underline cursor-pointer min-h-[36px] px-1 whitespace-nowrap"
                  >
                    <span>Đăng ký tài khoản mới</span>
                    <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  </button>
                </div>

                {/* Guest Mode Option (Login view only) */}
                <div className="mt-3 space-y-2.5">
                  <div className="relative py-0.5 flex items-center" aria-hidden="true">
                    <div className="flex-1 border-t border-[#CBD5E1]" />
                    <span className="px-3 text-xs font-medium text-[#64748B]">
                      hoặc xem công khai
                    </span>
                    <div className="flex-1 border-t border-[#CBD5E1]" />
                  </div>

                  <button
                    type="button"
                    id="login-guest-button"
                    disabled={authLoading}
                    onClick={onEnterGuestMode}
                    className="w-full rounded-xl border border-[#CBD5E1] bg-white/75 hover:bg-white min-h-[42px] px-4 py-2 text-[13px] font-bold text-[#334155] flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Eye className="w-4 h-4 text-[#475569] shrink-0" aria-hidden="true" />
                    <span>Xem ở chế độ khách (Chỉ xem)</span>
                  </button>
                </div>

                {/* Sheet Account Notice */}
                <div className="mt-4 pt-3.5 border-t border-[#E2E8F0] text-[12px] text-[#475569] leading-relaxed flex items-start gap-2">
                  <FileSpreadsheet
                    className="w-4 h-4 text-[#047857] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <p>
                    Tài khoản và phân quyền được quản lý tập trung qua{' '}
                    <strong className="text-[#0F172A]">Google Sheet (Tai_khoan)</strong>
                    {sheetConnected ? ' (đã kết nối máy chủ)' : ''}.
                  </p>
                </div>
              </div>
            ) : (
              <div className="mt-5 pt-4 border-t border-[#E2E8F0]">
                {/* Dedicated Register Section Header + Back Link */}
                <div>
                  <button
                    type="button"
                    id="nav-back-to-login"
                    disabled={authLoading}
                    onClick={() => switchMode('login')}
                    className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-[#475569] hover:text-[#991B1B] transition-colors cursor-pointer min-h-[36px] -ml-1 px-1 whitespace-nowrap"
                  >
                    <ArrowLeft className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Quay lại Đăng nhập</span>
                  </button>
                  <h2
                    id="auth-section-heading"
                    className="mt-1 text-[17px] font-bold text-[#0F172A] leading-snug"
                  >
                    Đăng ký tài khoản mới
                  </h2>
                  <p className="mt-0.5 text-[12.5px] text-[#475569] leading-relaxed">
                    Hồ sơ đăng ký được lưu vào bảng{' '}
                    <strong className="font-mono text-[#0F172A]">Tai_khoan</strong>
                    {sheetConnected ? ' (đã kết nối máy chủ)' : ''} và chờ Quản trị viên cấp quyền.
                  </p>
                </div>

                {authNotice && (
                  <div
                    role="status"
                    className="mt-4 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] px-3.5 py-2.5 text-[13px] font-medium text-[#166534] flex items-start gap-2"
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <p className="leading-snug break-words">{authNotice}</p>
                  </div>
                )}

                {displayedError && (
                  <div
                    role="alert"
                    className="mt-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] font-medium text-[#991B1B] flex items-start gap-2.5"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <p className="leading-snug break-words flex-1">{displayedError}</p>
                  </div>
                )}

                <form onSubmit={(e) => void handleFormSubmit(e)} className="mt-4 space-y-3" noValidate>
                  <div>
                    <label
                      htmlFor="auth-display-name"
                      className="block text-xs font-bold text-[#1E293B] mb-1"
                    >
                      Họ và tên cán bộ
                    </label>
                    <input
                      id="auth-display-name"
                      type="text"
                      autoComplete="name"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Ví dụ: Nguyễn Văn A"
                      disabled={authLoading}
                      className="w-full px-3.5 py-2.5 text-sm input-modern bg-white/95"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="auth-unit-name"
                        className="block text-xs font-bold text-[#1E293B] mb-1"
                      >
                        Đơn vị công tác
                      </label>
                      <select
                        id="auth-unit-name"
                        value={unitName}
                        onChange={(e) => setUnitName(e.target.value)}
                        disabled={authLoading}
                        className="w-full px-3 py-2.5 text-sm input-modern bg-white/95"
                      >
                        <option value="">-- Chọn đơn vị (tùy chọn) --</option>
                        {SUGGESTED_UNIT_NAMES.map((u) => (
                          <option key={u} value={u}>
                            {u}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="auth-job-title"
                        className="block text-xs font-bold text-[#1E293B] mb-1"
                      >
                        Chức danh
                      </label>
                      <input
                        id="auth-job-title"
                        type="text"
                        value={jobTitle}
                        onChange={(e) => setJobTitle(e.target.value)}
                        placeholder="Chuyên viên / Phó ban…"
                        disabled={authLoading}
                        className="w-full px-3.5 py-2.5 text-sm input-modern bg-white/95"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="auth-email"
                      className="block text-xs font-bold text-[#1E293B] mb-1"
                    >
                      Email hoặc Tên đăng nhập
                    </label>
                    <input
                      id="auth-email"
                      name="username"
                      type="text"
                      autoComplete="username"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Ví dụ: canbo@huonglap.gov.vn"
                      disabled={authLoading}
                      className="w-full px-3.5 py-2.5 text-sm input-modern bg-white/95"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="auth-password"
                      className="block text-xs font-bold text-[#1E293B] mb-1"
                    >
                      Mật khẩu
                    </label>
                    <div className="relative">
                      <input
                        id="auth-password"
                        name="password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Tối thiểu 6 ký tự"
                        disabled={authLoading}
                        className="w-full pl-3.5 pr-10 py-2.5 text-sm input-modern bg-white/95"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <Eye className="w-4 h-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="auth-confirm-password"
                      className="block text-xs font-bold text-[#1E293B] mb-1"
                    >
                      Nhập lại mật khẩu
                    </label>
                    <input
                      id="auth-confirm-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Nhập lại giống mật khẩu trên"
                      disabled={authLoading}
                      className="w-full px-3.5 py-2.5 text-sm input-modern bg-white/95"
                    />
                  </div>

                  <button
                    type="submit"
                    id="register-password-submit"
                    disabled={authLoading}
                    className="w-full btn-3d-primary min-h-[44px] px-4 py-2.5 text-sm font-bold gap-2 whitespace-nowrap"
                  >
                    {authLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                    ) : (
                      <UserPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
                    )}
                    <span>
                      {authLoading ? 'Đang xử lý…' : 'Đăng ký & Lưu lên Google Sheet'}
                    </span>
                  </button>
                </form>

                {firebaseGoogleEnabled && onSignInWithGoogle && (
                  <div className="mt-3.5 space-y-2.5">
                    <div className="relative py-0.5 flex items-center" aria-hidden="true">
                      <div className="flex-1 border-t border-[#CBD5E1]" />
                      <span className="px-3 text-xs font-medium text-[#64748B]">
                        hoặc đăng ký nhanh
                      </span>
                      <div className="flex-1 border-t border-[#CBD5E1]" />
                    </div>
                    <button
                      type="button"
                      id="register-google-firebase-button"
                      disabled={authLoading}
                      onClick={() => {
                        setLocalValidationError(null);
                        void onSignInWithGoogle(true);
                      }}
                      className="w-full rounded-xl border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] active:bg-[#F1F5F9] min-h-[44px] px-4 py-2.5 text-[13.5px] font-bold text-[#0F172A] shadow-[0_1px_2px_rgba(15,23,42,0.06)] flex items-center justify-center gap-2.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
                    >
                      <GoogleMarkIcon />
                      <span>Đăng ký / Đăng nhập bằng Google</span>
                    </button>
                  </div>
                )}

                <div className="mt-4 pt-3.5 border-t border-[#E2E8F0] flex flex-wrap items-center justify-center gap-1.5 text-[13px] text-[#475569]">
                  <span>Đã có tài khoản?</span>
                  <button
                    type="button"
                    id="nav-to-login"
                    disabled={authLoading}
                    onClick={() => switchMode('login')}
                    className="font-bold text-[#991B1B] hover:underline cursor-pointer min-h-[36px] px-1 whitespace-nowrap"
                  >
                    Quay lại Đăng nhập
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      </main>

      {/* Subtle Bottom Backdrop Attribution, Dots & Copyright */}
      <footer className="relative z-10 max-w-[1280px] w-full mx-auto px-4 sm:px-6 lg:px-8 pb-5 pt-2 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-white/75">
        <span className="truncate max-w-full sm:max-w-[44%] text-center sm:text-left">
          {currentSlide?.alt || 'Xã Hướng Lập, tỉnh Quảng Trị'}
        </span>

        {LOGIN_SLIDES.length > 1 && (
          <div
            role="tablist"
            aria-label="Chọn ảnh nền xã Hướng Lập"
            className="flex items-center gap-1.5"
          >
            {LOGIN_SLIDES.map((slide, idx) => {
              const isCurrent = idx === activeIndex;
              return (
                <button
                  key={slide.id}
                  type="button"
                  role="tab"
                  aria-selected={isCurrent}
                  aria-label={`Ảnh nền ${idx + 1}: ${slide.alt}`}
                  onClick={() => setActiveIndex(idx)}
                  className={`h-2 rounded-full transition-all duration-200 cursor-pointer ${
                    isCurrent
                      ? 'w-6 bg-white'
                      : 'w-2 bg-white/45 hover:bg-white/75'
                  }`}
                />
              );
            })}
          </div>
        )}

        <span className="whitespace-nowrap">© 2026 Văn phòng Đảng ủy xã Hướng Lập</span>
      </footer>
    </div>
  );
}
