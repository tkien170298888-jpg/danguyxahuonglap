import { useEffect, useRef } from 'react';
import { Loader2, LogOut, ShieldCheck, X } from 'lucide-react';

interface SignOutConfirmModalProps {
  open: boolean;
  signingOut: boolean;
  displayName: string;
  email: string;
  roleLabel: string;
  unitName?: string;
  onCancel: () => void;
  onConfirm: () => void;
}

export function SignOutConfirmModal({
  open,
  signingOut,
  displayName,
  email,
  roleLabel,
  unitName,
  onCancel,
  onConfirm,
}: SignOutConfirmModalProps) {
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    cancelButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !signingOut) {
        event.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, signingOut, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-[#0F172A]/45 backdrop-blur-[2px]"
      onClick={() => {
        if (!signingOut) onCancel();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="signout-dialog-title"
        aria-describedby="signout-dialog-desc"
        onClick={(e) => e.stopPropagation()}
        className="modal-panel w-full sm:max-w-md rounded-b-none rounded-t-3xl sm:rounded-[1.125rem] overflow-hidden mobile-sheet-enter sm:animate-none"
      >
        <div className="h-1.5 bg-gradient-to-r from-[#991B1B] via-[#B91C1C] to-[#D97706]" />
        <div className="sm:hidden pt-2.5 pb-0.5 flex justify-center">
          <span aria-hidden="true" className="w-10 h-1 rounded-full bg-[#94A3B8]/70" />
        </div>

        <div className="p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#FEF2F2] border border-[#F3C6C6] text-[#991B1B] flex items-center justify-center shrink-0">
                <LogOut className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h2
                  id="signout-dialog-title"
                  className="text-base font-extrabold text-[#09090B] leading-snug"
                >
                  Xác nhận đăng xuất tài khoản
                </h2>
                <p className="text-[13px] text-[#475569] mt-0.5">
                  Kết thúc phiên làm việc hiện tại trên thiết bị này.
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={signingOut}
              onClick={onCancel}
              aria-label="Đóng hộp thoại xác nhận"
              className="btn-3d-secondary min-w-[38px] min-h-[38px] p-1.5 text-[#475569] shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-4 rounded-xl bg-[#F8FAFC] border border-[#DCE4EE] p-3.5">
            <div className="text-[13.5px] font-bold text-[#09090B] truncate">
              {displayName}
            </div>
            <div className="text-xs font-mono text-[#475569] truncate mt-0.5">
              {email}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#FFF5F5] border border-[#F3C6C6] text-[11.5px] font-bold text-[#991B1B]">
                {roleLabel}
              </span>
              {unitName && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-white border border-[#CBD5E1] text-[11.5px] font-semibold text-[#334155]">
                  {unitName}
                </span>
              )}
            </div>
          </div>

          <div
            id="signout-dialog-desc"
            className="mt-3.5 flex items-start gap-2 text-[12.5px] text-[#334155] leading-relaxed"
          >
            <ShieldCheck
              className="w-4 h-4 text-[#047857] shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>
              Toàn bộ nhiệm vụ, chỉ tiêu và nhật ký đã đồng bộ trên hệ thống và Google Sheet vẫn được bảo toàn. Bạn có thể đăng nhập lại bất cứ lúc nào.
            </span>
          </div>

          <div className="mt-5 pt-4 border-t border-[#E2E8F0] grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2.5">
            <button
              ref={cancelButtonRef}
              type="button"
              disabled={signingOut}
              onClick={onCancel}
              className="btn-3d-secondary min-h-[44px] px-4 py-2 text-sm whitespace-nowrap"
            >
              Hủy
            </button>
            <button
              type="button"
              id="confirm-signout-button"
              disabled={signingOut}
              onClick={onConfirm}
              className="btn-3d-primary min-h-[44px] gap-2 px-4 py-2 text-sm whitespace-nowrap"
            >
              {signingOut ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                  <span>Đang xuất…</span>
                </>
              ) : (
                <>
                  <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Đăng xuất ngay</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
