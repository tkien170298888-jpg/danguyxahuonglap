import type { CentralConnectionStatus } from '../../types/centralStorage';

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatTimestampVi(iso: string): string {
  if (!iso) return 'Chưa có';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('vi-VN', {
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getConnectionStatusMeta(status: CentralConnectionStatus): {
  label: string;
  dotClass: string;
  textClass: string;
} {
  switch (status) {
    case 'connected':
      return {
        label: 'Đã kết nối',
        dotClass: 'bg-[#16A34A]',
        textClass: 'text-[#166534]',
      };
    case 'connecting':
      return {
        label: 'Đang kiểm tra',
        dotClass: 'bg-[#2563EB] animate-pulse',
        textClass: 'text-[#1E40AF]',
      };
    case 'disconnected':
      return {
        label: 'Chưa xác minh kết nối',
        dotClass: 'bg-[#D97706]',
        textClass: 'text-[#92400E]',
      };
    case 'error':
      return {
        label: 'Lỗi kết nối',
        dotClass: 'bg-[#DC2626]',
        textClass: 'text-[#991B1B]',
      };
    default:
      return {
        label: 'Chưa cấu hình',
        dotClass: 'bg-[#94A3B8]',
        textClass: 'text-[#475569]',
      };
  }
}

export function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Không thể đọc tệp "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

export function downloadTextAsset(fileName: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
