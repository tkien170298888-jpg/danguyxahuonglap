/**
 * Translates raw technical errors (API/JSON responses, session errors, network failures)
 * into concise, actionable Vietnamese messages for end users.
 */
export function formatUserFacingError(
  error: unknown,
  fallback = 'Đã xảy ra lỗi khi lưu dữ liệu. Vui lòng thử lại.'
): string {
  if (!error) return fallback;

  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : String(error);

  if (!rawMessage.trim()) return fallback;

  try {
    const parsed = JSON.parse(rawMessage) as {
      error?: unknown;
    };
    if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
      const lower = parsed.error.toLowerCase();
      if (lower.includes('permission') || lower.includes('insufficient permissions')) {
        return 'Tài khoản hiện tại không đủ quyền thực hiện thao tác này.';
      }
      if (lower.includes('unauthenticated') || lower.includes('unauthorized')) {
        return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại để tiếp tục.';
      }
      if (lower.includes('unavailable') || lower.includes('offline') || lower.includes('network')) {
        return 'Kết nối tới máy chủ đang bị gián đoạn. Vui lòng kiểm tra mạng và thử lại.';
      }
      return parsed.error;
    }
  } catch {
    // Plain text error; inspect below.
  }

  const lower = rawMessage.toLowerCase();
  if (lower.includes('permission') || lower.includes('insufficient permissions')) {
    return 'Tài khoản hiện tại không đủ quyền thực hiện thao tác này.';
  }
  if (lower.includes('network') || lower.includes('failed to fetch') || lower.includes('offline')) {
    return 'Không thể kết nối máy chủ. Vui lòng kiểm tra kết nối mạng và thử lại.';
  }

  return rawMessage;
}
