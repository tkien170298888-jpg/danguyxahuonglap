import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface Props {
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let friendly = error.message || 'Đã xảy ra lỗi không mong muốn.';
    try {
      const parsed = JSON.parse(error.message);
      if (parsed && typeof parsed.error === 'string') {
        if (parsed.error.toLowerCase().includes('permission')) {
          friendly = `Tài khoản chưa đủ quyền thực hiện thao tác (${parsed.operationType}) trên ${parsed.path || 'dữ liệu'}.`;
        } else {
          friendly = parsed.error;
        }
      }
    } catch {
      // Keep raw error message
    }
    return { hasError: true, message: friendly };
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-transparent flex items-center justify-center p-6">
        <div className="max-w-lg w-full glass-mirror-card p-8">
          <div className="flex items-start gap-4">
            <div className="w-10 h-10 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="space-y-3">
              <h1 className="text-xl font-bold tracking-tight text-[#09090B]">
                Hệ thống gặp sự cố kết nối dữ liệu
              </h1>
              <p className="text-sm text-[#1E293B] leading-relaxed">{this.state.message}</p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#991B1B] hover:bg-[#7F1D1D] rounded-lg transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-4 h-4" />
                Tải lại trang
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }
}
