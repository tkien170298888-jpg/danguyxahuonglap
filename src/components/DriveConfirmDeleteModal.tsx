import { AlertTriangle, Loader2, Trash2 } from 'lucide-react';

interface DriveConfirmDeleteModalProps {
  open: boolean;
  fileName: string;
  folderLabel?: string;
  deleting?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Explicit destructive-operation confirmation dialog required before deleting any file from Google Drive.
 */
export function DriveConfirmDeleteModal({
  open,
  fileName,
  folderLabel,
  deleting = false,
  onCancel,
  onConfirm,
}: DriveConfirmDeleteModalProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="drive-delete-confirm-title"
      className="fixed inset-0 z-[70] bg-black/50 flex items-center justify-center p-4"
    >
      <div className="bg-white rounded-2xl border border-[#CBD5E1] max-w-md w-full p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h4
              id="drive-delete-confirm-title"
              className="text-base font-extrabold text-[#991B1B]"
            >
              Xác nhận xóa tệp trên Google Drive
            </h4>
            <p className="text-xs text-[#334155] mt-1 leading-relaxed">
              Bạn có chắc chắn muốn xóa tệp{' '}
              <strong className="font-mono text-[#09090B] break-all">
                {fileName}
              </strong>
              {folderLabel ? ` trong thư mục "${folderLabel}"` : ''} khỏi Google Drive không? Thao tác này sẽ xóa trực tiếp tệp trên tài khoản Google Drive đã kết nối và không thể hoàn tác.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={deleting}
            onClick={onCancel}
            className="btn-3d-secondary btn-3d-sm px-3.5 py-2 text-xs"
          >
            Hủy bỏ
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={onConfirm}
            className="btn-3d-danger btn-3d-sm gap-1.5 px-3.5 py-2 text-xs"
          >
            {deleting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{deleting ? 'Đang xóa…' : 'Xác nhận xóa khỏi Drive'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
