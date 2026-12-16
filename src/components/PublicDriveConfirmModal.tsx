import { Globe, Loader2, ShieldAlert, X } from 'lucide-react';

interface PublicDriveConfirmModalProps {
  open: boolean;
  mode: 'create_source' | 'save_link';
  folderName: string;
  folderLink?: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function PublicDriveConfirmModal({
  open,
  mode,
  folderName,
  folderLink,
  busy = false,
  onCancel,
  onConfirm,
}: PublicDriveConfirmModalProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="public-drive-confirm-title"
      className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
    >
      <div className="bg-white rounded-2xl border border-[#CBD5E1] max-w-md w-full p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-lg bg-[#FFF5F5] border border-[#FECACA] text-[#991B1B] flex items-center justify-center shrink-0">
              <Globe className="w-4 h-4" aria-hidden="true" />
            </span>
            <h4
              id="public-drive-confirm-title"
              className="text-base font-extrabold text-[#09090B] leading-snug"
            >
              {mode === 'create_source'
                ? 'Xác nhận mở công khai & Đặt làm mặc định'
                : 'Xác nhận lưu link công khai làm mặc định'}
            </h4>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Đóng hộp thoại xác nhận"
            className="p-1 rounded-lg text-[#64748B] hover:text-[#09090B] hover:bg-[#F1F5F9] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-2.5 text-xs text-[#334155] leading-relaxed">
          {mode === 'create_source' ? (
            <p>
              Hệ thống sẽ tạo (hoặc xác minh) cây thư mục{' '}
              <strong className="font-mono text-[#09090B]">{folderName}</strong> trên tài khoản Google nguồn và bật quyền chia sẻ công khai{' '}
              <strong className="text-[#991B1B]">
                Ai có đường link đều có quyền chỉnh sửa &amp; tải tệp (Editor)
              </strong>
              .
            </p>
          ) : (
            <p>
              Hệ thống sẽ lưu đường link thư mục Google Drive công khai sau làm{' '}
              <strong className="text-[#09090B]">cấu hình mặc định toàn hệ thống</strong>:
              {folderLink && (
                <span className="block mt-1.5 p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[11px] text-[#1E40AF] break-all">
                  {folderLink}
                </span>
              )}
            </p>
          )}

          <div className="p-3 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Tất cả tài khoản cán bộ đăng nhập trong ứng dụng sẽ tự động sử dụng thư mục mặc định này để tải tài liệu lên và xem theo đường link chung.
            </span>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="btn-3d-secondary btn-3d-sm px-3.5 py-2 text-xs"
          >
            Hủy bỏ
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="btn-3d-primary btn-3d-sm gap-1.5 px-3.5 py-2 text-xs"
          >
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
            <span>Xác nhận áp dụng mặc định</span>
          </button>
        </div>
      </div>
    </div>
  );
}
