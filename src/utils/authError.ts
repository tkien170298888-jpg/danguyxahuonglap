export type GoogleAuthErrorCategory =
  | 'popup_blocked'
  | 'popup_closed'
  | 'popup_cancelled'
  | 'unauthorized_domain'
  | 'network'
  | 'access_denied'
  | 'storage_blocked'
  | 'config_error'
  | 'unknown';

export interface ClassifiedAuthError {
  code: string;
  category: GoogleAuthErrorCategory;
  message: string;
  /** Whether the UI should offer a manual redirect fallback button */
  shouldOfferRedirect: boolean;
  /** Whether handleSignIn should automatically fall back to signInWithRedirect */
  shouldAutoFallbackRedirect: boolean;
  /** True when the user intentionally closed/cancelled the sign-in flow */
  isUserCancelled: boolean;
}

export interface ClassifyAuthErrorContext {
  hostname?: string;
  projectId?: string;
  isEmbedded?: boolean;
}

/**
 * Extracts a Firebase Auth error code (e.g. "auth/unauthorized-domain")
 * from an unknown error object or string.
 */
export function extractFirebaseAuthCode(error: unknown): string {
  if (!error) return '';
  if (typeof error === 'object' && error !== null) {
    const maybeCode = (error as { code?: unknown }).code;
    if (typeof maybeCode === 'string' && maybeCode.trim()) {
      return maybeCode.trim().toLowerCase();
    }
  }
  const text =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';
  const match = text.match(/auth\/[a-z0-9-]+/i);
  return match ? match[0].toLowerCase() : '';
}

/**
 * Classifies Firebase Google OAuth errors into accurate, actionable Vietnamese
 * messages without ever falsely claiming popup blocking when another root cause
 * (such as auth/unauthorized-domain or network failure) occurred.
 */
export function classifyGoogleAuthError(
  error: unknown,
  context: ClassifyAuthErrorContext = {}
): ClassifiedAuthError {
  const code = extractFirebaseAuthCode(error);
  const hostname = (context.hostname ?? '').trim();
  const projectId = (context.projectId ?? '').trim();
  const isEmbedded = Boolean(context.isEmbedded);

  switch (code) {
    case 'auth/popup-blocked':
      return {
        code,
        category: 'popup_blocked',
        message: isEmbedded
          ? 'Trình duyệt đang chặn cửa sổ đăng nhập bật lên. Vui lòng cho phép cửa sổ bật lên cho trang này hoặc thử đăng nhập bằng chuyển hướng.'
          : 'Trình duyệt đang chặn cửa sổ bật lên — hệ thống đang chuyển sang trang đăng nhập Google…',
        shouldOfferRedirect: true,
        shouldAutoFallbackRedirect: !isEmbedded,
        isUserCancelled: false,
      };

    case 'auth/operation-not-supported-in-this-environment':
      return {
        code,
        category: 'popup_blocked',
        message: isEmbedded
          ? 'Môi trường trình duyệt hiện tại không hỗ trợ cửa sổ đăng nhập bật lên. Vui lòng mở ứng dụng ở tab trình duyệt mới hoặc thử đăng nhập chuyển hướng.'
          : 'Trình duyệt không hỗ trợ cửa sổ bật lên — hệ thống đang chuyển sang trang đăng nhập Google…',
        shouldOfferRedirect: true,
        shouldAutoFallbackRedirect: !isEmbedded,
        isUserCancelled: false,
      };

    case 'auth/popup-closed-by-user':
    case 'auth/redirect-cancelled-by-user':
      return {
        code,
        category: 'popup_closed',
        message:
          'Bạn đã đóng cửa sổ đăng nhập Google trước khi hoàn tất. Nhấn nút đăng nhập để thử lại khi sẵn sàng.',
        shouldOfferRedirect: false,
        shouldAutoFallbackRedirect: false,
        isUserCancelled: true,
      };

    case 'auth/cancelled-popup-request':
    case 'auth/redirect-operation-pending':
      return {
        code,
        category: 'popup_cancelled',
        message:
          'Một yêu cầu đăng nhập Google khác đang được xử lý. Vui lòng hoàn tất hoặc đóng cửa sổ cũ rồi thử lại.',
        shouldOfferRedirect: false,
        shouldAutoFallbackRedirect: false,
        isUserCancelled: true,
      };

    case 'auth/unauthorized-domain': {
      const domainHint = hostname ? `"${hostname}"` : 'tên miền hiện tại';
      const projectHint = projectId ? ` (dự án ${projectId})` : '';
      return {
        code,
        category: 'unauthorized_domain',
        message: `Tên miền ${domainHint} chưa được cấp phép đăng nhập trong Firebase Authentication. Quản trị viên cần thêm ${domainHint} vào mục Authorized domains trong Firebase Console${projectHint}, sau đó tải lại trang.`,
        shouldOfferRedirect: false,
        shouldAutoFallbackRedirect: false,
        isUserCancelled: false,
      };
    }

    case 'auth/network-request-failed':
    case 'auth/timeout':
      return {
        code,
        category: 'network',
        message:
          'Không thể kết nối tới máy chủ xác thực Google. Vui lòng kiểm tra đường truyền mạng, tường lửa cơ quan hoặc thử lại sau vài giây.',
        shouldOfferRedirect: false,
        shouldAutoFallbackRedirect: false,
        isUserCancelled: false,
      };

    case 'auth/user-disabled':
      return {
        code,
        category: 'access_denied',
        message:
          'Tài khoản Google này đã bị vô hiệu hóa trên hệ thống xác thực. Vui lòng liên hệ Quản trị viên Văn phòng Đảng ủy.',
        shouldOfferRedirect: false,
        shouldAutoFallbackRedirect: false,
        isUserCancelled: false,
      };

    case 'auth/too-many-requests':
      return {
        code,
        category: 'access_denied',
        message:
          'Hệ thống ghi nhận quá nhiều lần thử đăng nhập liên tiếp. Vui lòng đợi vài phút rồi thử lại.',
        shouldOfferRedirect: false,
        shouldAutoFallbackRedirect: false,
        isUserCancelled: false,
      };

    case 'auth/web-storage-unsupported':
    case 'auth/missing-initial-state':
      return {
        code,
        category: 'storage_blocked',
        message:
          'Trình duyệt đang chặn Cookie hoặc bộ nhớ phiên (chế độ ẩn danh/chặn cookie bên thứ ba). Vui lòng cho phép cookie phiên cho trang này hoặc mở bằng cửa sổ Chrome/Edge thông thường.',
        shouldOfferRedirect: false,
        shouldAutoFallbackRedirect: false,
        isUserCancelled: false,
      };

    case 'auth/operation-not-allowed':
    case 'auth/invalid-api-key':
    case 'auth/app-not-authorized':
    case 'auth/configuration-not-found':
      return {
        code,
        category: 'config_error',
        message: `Cấu hình đăng nhập Google trên Firebase chưa hoàn tất (${code}). Quản trị viên vui lòng kiểm tra lại Google Sign-In provider và API key trong Firebase Console.`,
        shouldOfferRedirect: false,
        shouldAutoFallbackRedirect: false,
        isUserCancelled: false,
      };

    case 'auth/account-exists-with-different-credential':
    case 'auth/credential-already-in-use':
      return {
        code,
        category: 'access_denied',
        message:
          'Email này đã liên kết với phương thức đăng nhập khác trên hệ thống. Vui lòng liên hệ Quản trị viên để kiểm tra tài khoản.',
        shouldOfferRedirect: false,
        shouldAutoFallbackRedirect: false,
        isUserCancelled: false,
      };

    case 'auth/internal-error':
      return {
        code,
        category: 'unknown',
        message:
          'Máy chủ xác thực Google gặp lỗi tạm thời (auth/internal-error). Vui lòng tải lại trang hoặc thử đăng nhập bằng chuyển hướng.',
        shouldOfferRedirect: true,
        shouldAutoFallbackRedirect: false,
        isUserCancelled: false,
      };

    default: {
      const rawMessage =
        error instanceof Error
          ? error.message.trim()
          : typeof error === 'string'
            ? error.trim()
            : '';
      const lower = rawMessage.toLowerCase();

      if (lower.includes('network') || lower.includes('failed to fetch')) {
        return {
          code: code || 'network',
          category: 'network',
          message:
            'Không thể kết nối tới máy chủ xác thực Google. Vui lòng kiểm tra kết nối mạng và thử lại.',
          shouldOfferRedirect: false,
          shouldAutoFallbackRedirect: false,
          isUserCancelled: false,
        };
      }

      if (lower.includes('access_denied') || lower.includes('permission')) {
        return {
          code: code || 'access_denied',
          category: 'access_denied',
          message:
            'Yêu cầu cấp quyền đăng nhập Google bị từ chối. Vui lòng chấp thuận quyền truy cập khi đăng nhập lại.',
          shouldOfferRedirect: false,
          shouldAutoFallbackRedirect: false,
          isUserCancelled: false,
        };
      }

      const codeSuffix = code ? ` (${code})` : '';
      return {
        code: code || 'unknown',
        category: 'unknown',
        message: `Không thể hoàn tất đăng nhập Google${codeSuffix}. Vui lòng thử lại hoặc tải lại trang.`,
        shouldOfferRedirect: !isEmbedded,
        shouldAutoFallbackRedirect: false,
        isUserCancelled: false,
      };
    }
  }
}

export type EmailPasswordAuthMode =
  | 'login'
  | 'register'
  | 'reset'
  | 'link_password'
  | 'change_password';

export type EmailPasswordErrorCategory =
  | 'invalid_credentials'
  | 'email_in_use'
  | 'weak_password'
  | 'invalid_email'
  | 'provider_disabled'
  | 'requires_recent_login'
  | 'already_linked'
  | 'rate_limited'
  | 'network'
  | 'access_denied'
  | 'unknown';

export interface ClassifiedEmailPasswordError {
  code: string;
  category: EmailPasswordErrorCategory;
  message: string;
}

/**
 * Classifies Firebase Email & Password auth errors into safe, actionable
 * Vietnamese messages (without exposing account existence on login/reset).
 */
export function classifyEmailPasswordAuthError(
  error: unknown,
  context: { mode?: EmailPasswordAuthMode; projectId?: string } = {}
): ClassifiedEmailPasswordError {
  const code = extractFirebaseAuthCode(error);
  const mode = context.mode ?? 'login';
  const projectHint = context.projectId?.trim()
    ? ` (dự án ${context.projectId.trim()})`
    : '';

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
    case 'auth/invalid-login-credentials':
      if (mode === 'change_password') {
        return {
          code,
          category: 'invalid_credentials',
          message: 'Mật khẩu hiện tại không đúng. Vui lòng kiểm tra lại.',
        };
      }
      if (mode === 'reset') {
        return {
          code,
          category: 'invalid_credentials',
          message:
            'Nếu email này đã tồn tại trên hệ thống, liên kết đặt lại mật khẩu sẽ được gửi tới hộp thư của bạn.',
        };
      }
      return {
        code,
        category: 'invalid_credentials',
        message:
          'Email hoặc mật khẩu không chính xác. Nếu tài khoản trước đây chỉ đăng nhập bằng Google, hãy đăng nhập Google một lần rồi thiết lập mật khẩu tại mục Nhật ký & Tài khoản.',
      };

    case 'auth/email-already-in-use':
      return {
        code,
        category: 'email_in_use',
        message:
          'Email này đã tồn tại trên hệ thống. Vui lòng chuyển sang tab Đăng nhập hoặc chọn Quên mật khẩu nếu cần khôi phục.',
      };

    case 'auth/weak-password':
      return {
        code,
        category: 'weak_password',
        message:
          'Mật khẩu quá ngắn hoặc chưa đủ mạnh. Vui lòng dùng ít nhất 6 ký tự (khuyến nghị gồm chữ hoa, chữ thường và số).',
      };

    case 'auth/invalid-email':
      return {
        code,
        category: 'invalid_email',
        message: 'Địa chỉ email không hợp lệ. Vui lòng kiểm tra lại.',
      };

    case 'auth/operation-not-allowed':
    case 'auth/admin-restricted-operation':
      return {
        code,
        category: 'provider_disabled',
        message: `Phương thức đăng nhập bằng Email & Mật khẩu chưa được bật trên Firebase${projectHint}. Quản trị viên cần vào Firebase Console → Authentication → Sign-in method → Email/Password và bật Enable.`,
      };

    case 'auth/requires-recent-login':
      return {
        code,
        category: 'requires_recent_login',
        message:
          'Phiên đăng nhập đã quá thời hạn xác thực gần đây. Vui lòng đăng xuất và đăng nhập lại rồi thử lại thao tác này.',
      };

    case 'auth/provider-already-linked':
    case 'auth/credential-already-in-use':
      return {
        code,
        category: 'already_linked',
        message:
          'Tài khoản này đã được liên kết mật khẩu đăng nhập trực tiếp trước đó.',
      };

    case 'auth/too-many-requests':
      return {
        code,
        category: 'rate_limited',
        message:
          'Bạn đã thử thao tác quá nhiều lần liên tiếp. Vui lòng đợi vài phút rồi thử lại.',
      };

    case 'auth/network-request-failed':
    case 'auth/timeout':
      return {
        code,
        category: 'network',
        message:
          'Không thể kết nối máy chủ xác thực. Vui lòng kiểm tra mạng và thử lại.',
      };

    case 'auth/user-disabled':
      return {
        code,
        category: 'access_denied',
        message:
          'Tài khoản này đã bị vô hiệu hóa. Vui lòng liên hệ Quản trị viên Văn phòng Đảng ủy.',
      };

    default: {
      const codeSuffix = code ? ` (${code})` : '';
      return {
        code: code || 'unknown',
        category: 'unknown',
        message:
          mode === 'register'
            ? `Không thể hoàn tất đăng ký tài khoản${codeSuffix}. Vui lòng kiểm tra thông tin và thử lại.`
            : mode === 'reset'
              ? `Không thể gửi yêu cầu đặt lại mật khẩu${codeSuffix}. Vui lòng thử lại sau.`
              : mode === 'link_password'
                ? `Không thể thiết lập mật khẩu trực tiếp${codeSuffix}. Vui lòng thử lại.`
                : mode === 'change_password'
                  ? `Không thể đổi mật khẩu${codeSuffix}. Vui lòng thử lại.`
                  : `Không thể đăng nhập bằng Email & Mật khẩu${codeSuffix}. Vui lòng thử lại.`,
      };
    }
  }
}
