import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollableSegmentedTrack } from './ScrollableSegmentedTrack';
import type { AuthAccountSession } from '../services/sheetAuthClient';
import {
  AlertCircle,
  CheckCircle2,
  HardDrive,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { StorageConfigRecord } from '../types/domain';
import {
  clearServerAiCacheApi,
  fetchServerApiUsage,
  resetServerApiUsageApi,
  type ServerApiUsageReport,
} from '../services/apiUsageService';
import {
  diagnoseAiConnection,
  getSavedAiModelPreference,
  type AiDiagnosticResult,
} from '../services/aiClient';
import {
  getClientApiUsageSnapshot,
  resetClientApiUsage,
  subscribeClientApiUsage,
  type ClientApiUsageSnapshot,
  type QuotaHealthLevel,
} from '../utils/apiUsageTracker';
import { formatUserFacingError } from '../utils/errorFormat';

type ApiServiceFilter = 'all' | 'gemini' | 'google' | 'supabase';

interface UnifiedActivityRow {
  id: string;
  atIso: string;
  service: Exclude<ApiServiceFilter, 'all'>;
  serviceLabel: string;
  action: string;
  detail: string;
  metric: string;
  status: 'ok' | 'error';
}

interface ApiUsageMonitorPanelProps {
  isAdmin: boolean;
  isCloudActive: boolean;
  authUser: AuthAccountSession | null;
  storageConfig: StorageConfigRecord | null;
  onNotify?: (message: string) => void;
}

function formatNumber(value: number): string {
  return Math.max(0, Math.round(value)).toLocaleString('vi-VN');
}

function formatMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0,00 MB';
  const mb = bytes / (1024 * 1024);
  return `${mb.toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MB`;
}

function formatTimeShort(iso: string | null | undefined): string {
  if (!iso) return 'Chưa có';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Chưa có';
  return d.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function formatUptime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0 phút';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h} giờ ${m} phút`;
  if (m > 0) return `${m} phút`;
  return `${Math.max(1, Math.floor(seconds))} giây`;
}

function getBarColor(level: QuotaHealthLevel): string {
  if (level === 'critical') return 'bg-[#DC2626]';
  if (level === 'watch') return 'bg-[#D97706]';
  return 'bg-[#16A34A]';
}

function getStatusTextColor(level: QuotaHealthLevel): string {
  if (level === 'critical') return 'text-[#B91C1C]';
  if (level === 'watch') return 'text-[#B45309]';
  return 'text-[#15803D]';
}

export function ApiUsageMonitorPanel({
  isAdmin,
  isCloudActive,
  authUser,
  storageConfig,
  onNotify,
}: ApiUsageMonitorPanelProps) {
  const [clientSnapshot, setClientSnapshot] = useState<ClientApiUsageSnapshot>(() =>
    getClientApiUsageSnapshot()
  );
  const [serverReport, setServerReport] = useState<ServerApiUsageReport | null>(null);
  const [loadingServer, setLoadingServer] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [serviceFilter, setServiceFilter] = useState<ApiServiceFilter>('all');
  const [confirmAction, setConfirmAction] = useState<'clear_cache' | 'reset_counters' | null>(null);
  const [busyAction, setBusyAction] = useState<'clear_cache' | 'reset_counters' | null>(null);
  const [diagnosingAi, setDiagnosingAi] = useState(false);
  const [aiDiagnostic, setAiDiagnostic] = useState<AiDiagnosticResult | null>(null);
  const [aiDiagnosticError, setAiDiagnosticError] = useState<string | null>(null);

  useEffect(() => {
    setClientSnapshot(getClientApiUsageSnapshot());
    return subscribeClientApiUsage(() => {
      setClientSnapshot(getClientApiUsageSnapshot());
    });
  }, []);

  const loadServerUsage = useCallback(async () => {
    if (!isAdmin || !isCloudActive || !authUser) {
      setServerReport(null);
      setServerError(null);
      return;
    }
    setLoadingServer(true);
    setServerError(null);
    try {
      const report = await fetchServerApiUsage(authUser);
      setServerReport(report);
    } catch (error) {
      setServerError(formatUserFacingError(error, 'Không tải được số liệu API từ máy chủ.'));
    } finally {
      setLoadingServer(false);
    }
  }, [authUser, isAdmin, isCloudActive]);

  useEffect(() => {
    void loadServerUsage();
  }, [loadServerUsage]);

  const handleClearAiCache = async () => {
    if (!authUser || !isCloudActive) return;
    setBusyAction('clear_cache');
    setServerError(null);
    try {
      const res = await clearServerAiCacheApi(authUser);
      setServerReport(res.snapshot);
      setConfirmAction(null);
      onNotify?.(`Đã xóa ${res.clearedEntries} mục trong bộ nhớ đệm phân tích AI.`);
    } catch (error) {
      setServerError(formatUserFacingError(error, 'Không thể xóa bộ nhớ đệm AI.'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleResetCounters = async () => {
    setBusyAction('reset_counters');
    setServerError(null);
    try {
      resetClientApiUsage();
      if (authUser && isCloudActive) {
        const res = await resetServerApiUsageApi(authUser);
        setServerReport(res.snapshot);
      }
      setConfirmAction(null);
      onNotify?.('Đã đặt lại bộ đếm theo dõi mức sử dụng API.');
    } catch (error) {
      setServerError(formatUserFacingError(error, 'Không thể đặt lại bộ đếm trên máy chủ.'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDiagnoseAi = async () => {
    if (!authUser || !isCloudActive || diagnosingAi) return;
    setDiagnosingAi(true);
    setAiDiagnosticError(null);
    try {
      const result = await diagnoseAiConnection(
        authUser,
        getSavedAiModelPreference()
      );
      setAiDiagnostic(result);
      onNotify?.(
        result.ok
          ? `Kết nối Gemini AI thành công (${result.model}, ${result.latencyMs ?? 0} ms).`
          : result.message
      );
    } catch (error) {
      setAiDiagnostic(null);
      setAiDiagnosticError(
        formatUserFacingError(error, 'Không thể chạy kiểm tra kết nối Gemini AI.')
      );
    } finally {
      setDiagnosingAi(false);
    }
  };

  const unifiedActivity = useMemo<UnifiedActivityRow[]>(() => {
    const rows: UnifiedActivityRow[] = [];

    for (const item of clientSnapshot.recentEvents) {
      if (item.service === 'firestore') continue;
      rows.push({
        id: item.id,
        atIso: item.atIso,
        service: 'google',
        serviceLabel: item.service === 'drive' ? 'Google Drive' : 'Google Sheets',
        action: item.action,
        detail: item.detail,
        metric: item.unitsLabel,
        status: item.status,
      });
    }

    if (serverReport) {
      for (const call of serverReport.gemini.recentCalls) {
        const modeLabel =
          call.mode === 'targets_only' ? 'Bóc tách chỉ tiêu' : 'Bóc tách nhiệm vụ';
        const routeNote = call.cacheHit
          ? 'Trúng cache (0 token)'
          : call.usedFilesApi
            ? 'Files API'
            : 'Inline';
        rows.push({
          id: call.id,
          atIso: call.atIso,
          service: 'gemini',
          serviceLabel: 'Gemini AI',
          action: modeLabel,
          detail: `${call.fileCount} tệp · ${formatMb(call.totalBytes)} · ${routeNote}`,
          metric:
            call.status === 'error'
              ? `Lỗi ${call.errorCode ?? ''}`.trim()
              : call.cacheHit
                ? `${call.latencyMs} ms`
                : `${formatNumber(call.totalTokens)} tok · ${call.latencyMs} ms`,
          status: call.status,
        });
      }

      for (const call of serverReport.supabase.recentCalls) {
        rows.push({
          id: call.id,
          atIso: call.atIso,
          service: 'supabase',
          serviceLabel: 'Supabase',
          action: call.action === 'sync' ? 'Đồng bộ dữ liệu Supabase' : 'Kiểm tra kết nối Supabase',
          detail: call.errorMessage
            ? call.errorMessage
            : call.action === 'sync'
              ? `Ghi ${formatNumber(call.rowsAffected)} bản ghi`
              : 'Xác thực bảng và khóa truy cập',
          metric:
            call.status === 'error'
              ? 'Lỗi'
              : call.rowsAffected > 0
                ? `${formatNumber(call.rowsAffected)} dòng · ${call.latencyMs} ms`
                : `${call.latencyMs} ms`,
          status: call.status,
        });
      }
    }

    rows.sort((a, b) => new Date(b.atIso).getTime() - new Date(a.atIso).getTime());
    if (serviceFilter === 'all') return rows.slice(0, 30);
    return rows.filter((r) => r.service === serviceFilter).slice(0, 30);
  }, [clientSnapshot.recentEvents, serverReport, serviceFilter]);

  if (!isAdmin) {
    return null;
  }

  const totalDriveUploads =
    clientSnapshot.drive.documentUploads + clientSnapshot.drive.backupUploads;
  const totalSheetsCalls =
    clientSnapshot.sheets.inspectCalls +
    clientSnapshot.sheets.createCalls +
    clientSnapshot.sheets.syncCalls;

  const showGemini = serviceFilter === 'all' || serviceFilter === 'gemini';
  const showGoogle = serviceFilter === 'all' || serviceFilter === 'google';
  const showSupabase = serviceFilter === 'all' || serviceFilter === 'supabase';

  return (
    <div className="space-y-6">
      {/* Action Header & Scope Note */}
      <section className="glass-mirror-card p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-[#0F172A] tracking-tight">
              Theo dõi mức sử dụng API &amp; tối ưu định mức
            </h2>
            <p className="mt-1 text-sm text-[#475569] leading-relaxed">
              Ngày thống kê:{' '}
              <span className="font-mono tabular-nums font-semibold text-[#0F172A]">
                {clientSnapshot.quotaDateKey}
              </span>
              {' · '}
              Xác thực &amp; lưu trữ qua Google Sheet (không sử dụng Firebase)
              {serverReport && (
                <>
                  {' · '}
                  Phiên máy chủ:{' '}
                  <span className="font-mono tabular-nums font-semibold text-[#0F172A]">
                    {formatUptime(serverReport.uptimeSeconds)}
                  </span>
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setClientSnapshot(getClientApiUsageSnapshot());
                void loadServerUsage();
              }}
              disabled={loadingServer || busyAction !== null}
              className="btn-3d-secondary btn-3d-sm gap-1.5 px-3 py-1.5 text-sm whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loadingServer ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Làm mới số liệu</span>
            </button>

            {isCloudActive && authUser && (
              <button
                type="button"
                onClick={() =>
                  setConfirmAction(confirmAction === 'clear_cache' ? null : 'clear_cache')
                }
                disabled={busyAction !== null}
                className="btn-3d-secondary btn-3d-sm gap-1.5 px-3 py-1.5 text-sm whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Xóa bộ nhớ đệm AI</span>
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                setConfirmAction(confirmAction === 'reset_counters' ? null : 'reset_counters')
              }
              disabled={busyAction !== null}
              className="btn-3d-outline-crimson btn-3d-sm gap-1.5 px-3 py-1.5 text-sm whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Đặt lại bộ đếm</span>
            </button>
          </div>
        </div>

        {confirmAction && (
          <div className="mt-4 pt-4 border-t border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <p className="text-sm text-[#334155]">
              {confirmAction === 'clear_cache'
                ? 'Xóa toàn bộ kết quả phân tích văn bản đang lưu tạm trong RAM máy chủ? Lần phân tích tiếp theo với cùng văn bản sẽ gọi lại Gemini API.'
                : 'Đặt lại các bộ đếm theo dõi phiên làm việc hiện tại trên trình duyệt và máy chủ về 0? (Không làm thay đổi hạn mức thực tế tại Google Cloud).'}
            </p>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                disabled={busyAction !== null}
                className="btn-3d-secondary btn-3d-sm px-3 py-1.5 text-sm whitespace-nowrap shrink-0"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() =>
                  confirmAction === 'clear_cache'
                    ? void handleClearAiCache()
                    : void handleResetCounters()
                }
                disabled={busyAction !== null}
                className="btn-3d-outline-crimson btn-3d-sm px-3 py-1.5 text-sm whitespace-nowrap shrink-0"
              >
                {busyAction ? 'Đang xử lý...' : 'Xác nhận'}
              </button>
            </div>
          </div>
        )}

        {!isCloudActive && (
          <div className="mt-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 text-sm text-[#475569]">
            Đang ở chế độ xem cục bộ. Đăng nhập tài khoản Quản trị viên để xem thống kê Gemini AI và Supabase từ máy chủ.
          </div>
        )}

        {serverError && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#991B1B] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{serverError}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadServerUsage()}
              className="btn-3d-secondary btn-3d-sm px-3 py-1 text-xs whitespace-nowrap shrink-0"
            >
              Thử lại
            </button>
          </div>
        )}
      </section>

      {/* Top 3-Column Summary Strip */}
      <section
        aria-label="Tổng quan 3 nhóm API"
        className="grid grid-cols-1 sm:grid-cols-3 gap-4"
      >
        {/* Gemini Summary */}
        <div className="glass-mirror-card p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
              Gemini AI
            </span>
            <Sparkles className="w-4 h-4 text-[#B91C1C]" aria-hidden="true" />
          </div>
          {loadingServer && !serverReport ? (
            <div className="space-y-2 py-1">
              <div className="h-7 w-28 rounded bg-[#EEF2F6]" />
              <div className="h-4 w-40 rounded bg-[#F1F5F9]" />
            </div>
          ) : serverReport ? (
            <>
              <div>
                <div className="text-2xl font-bold text-[#0F172A] font-mono tabular-nums">
                  {formatNumber(serverReport.gemini.session.liveGeminiCalls)}
                  <span className="text-sm font-medium text-[#64748B] ml-1.5">
                    / {formatNumber(serverReport.gemini.session.totalRequests)} lượt
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#475569] font-mono tabular-nums">
                  {formatNumber(serverReport.gemini.session.totalTokens)} token · Cache{' '}
                  {serverReport.gemini.breakdown.cacheHitRatePercent}%
                </p>
              </div>
              <div className="text-xs text-[#64748B] pt-2 border-t border-[#F1F5F9] flex items-center justify-between gap-2">
                <span>Tiết kiệm ~{formatNumber(serverReport.gemini.breakdown.savedTokensEstimated)} tok</span>
                <span
                  className={`font-semibold ${
                    serverReport.gemini.configured ? 'text-[#15803D]' : 'text-[#B45309]'
                  }`}
                >
                  {serverReport.gemini.configured ? 'Sẵn sàng' : 'Thiếu khóa'}
                </span>
              </div>
            </>
          ) : (
            <div className="text-sm text-[#64748B]">Cần phiên Quản trị viên</div>
          )}
        </div>

        {/* Google Sheets Summary */}
        <div className="glass-mirror-card p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
              Google Sheets &amp; Drive
            </span>
            <HardDrive className="w-4 h-4 text-[#0F766E]" aria-hidden="true" />
          </div>
          <div>
            <div className="text-2xl font-bold text-[#0F172A] font-mono tabular-nums">
              {formatNumber(totalDriveUploads + totalSheetsCalls)}
              <span className="text-sm font-medium text-[#64748B] ml-1.5">tác vụ</span>
            </div>
            <p className="mt-1 text-xs text-[#475569] font-mono tabular-nums">
              Drive: {formatMb(clientSnapshot.drive.totalBytesUploaded)} · Sheets:{' '}
              {formatNumber(clientSnapshot.sheets.totalRowsSynced)} dòng
            </p>
          </div>
          <div className="text-xs text-[#64748B] pt-2 border-t border-[#F1F5F9] flex items-center justify-between gap-2">
            <span className="font-mono tabular-nums">
              Đồng bộ tài khoản &amp; nhiệm vụ qua Sheet
            </span>
            <span
              className={`font-semibold ${
                storageConfig?.googleSheets?.enabled ? 'text-[#15803D]' : 'text-[#64748B]'
              }`}
            >
              {storageConfig?.googleSheets?.enabled ? 'Đang bật' : 'Chưa bật'}
            </span>
          </div>
        </div>

        {/* Supabase Summary */}
        <div className="glass-mirror-card p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
              Supabase
            </span>
            <Server className="w-4 h-4 text-[#4338CA]" aria-hidden="true" />
          </div>
          {loadingServer && !serverReport ? (
            <div className="space-y-2 py-1">
              <div className="h-7 w-24 rounded bg-[#EEF2F6]" />
              <div className="h-4 w-36 rounded bg-[#F1F5F9]" />
            </div>
          ) : serverReport ? (
            <>
              <div>
                <div className="text-2xl font-bold text-[#0F172A] font-mono tabular-nums">
                  {formatNumber(serverReport.supabase.testCalls + serverReport.supabase.syncCalls)}
                  <span className="text-sm font-medium text-[#64748B] ml-1.5">lượt gọi</span>
                </div>
                <p className="mt-1 text-xs text-[#475569] font-mono tabular-nums">
                  {formatNumber(serverReport.supabase.totalRowsUpserted)} dòng đồng bộ · Auth cache{' '}
                  {formatNumber(serverReport.supabase.adminAuthCacheHits)}
                </p>
              </div>
              <div className="text-xs text-[#64748B] pt-2 border-t border-[#F1F5F9] flex items-center justify-between gap-2">
                <span className="truncate">{serverReport.supabase.host || 'Chưa cấu hình máy chủ'}</span>
                <span
                  className={`font-semibold shrink-0 ${
                    serverReport.supabase.configured ? 'text-[#15803D]' : 'text-[#64748B]'
                  }`}
                >
                  {serverReport.supabase.configured ? 'Đã kết nối' : 'Chưa cấu hình'}
                </span>
              </div>
            </>
          ) : (
            <div className="text-sm text-[#64748B]">Cần phiên Quản trị viên</div>
          )}
        </div>
      </section>

      {/* Service Filter Bar */}
      <ScrollableSegmentedTrack
        activeKey={serviceFilter}
        role="tablist"
        aria-label="Lọc chi tiết nhóm API"
        className="segmented-3d-track p-1 w-full sm:w-fit"
      >
        {(
          [
            { id: 'all', label: 'Tất cả' },
            { id: 'gemini', label: 'Gemini AI' },
            { id: 'google', label: 'Google Sheets' },
            { id: 'supabase', label: 'Supabase' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={serviceFilter === tab.id}
            onClick={() => setServiceFilter(tab.id)}
            className={`segmented-3d-btn px-3.5 py-1.5 text-sm whitespace-nowrap shrink-0 ${
              serviceFilter === tab.id ? 'segmented-3d-btn-active' : 'segmented-3d-btn-idle'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </ScrollableSegmentedTrack>

      {/* Detailed Service Cards Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Gemini AI Detail Card */}
        {showGemini && (
          <section className="glass-mirror-card p-5 sm:p-6 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#0F172A]">Gemini AI (Bóc tách văn bản)</h3>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Mô hình{' '}
                  <span className="font-mono font-semibold text-[#334155]">
                    {aiDiagnostic?.model || serverReport?.gemini.activeModel || 'gemini-4-hydrogen'}
                  </span>
                  {' · '}
                  1 lượt gọi duy nhất · Giới hạn 25 MB/tệp, 50 MB/lượt
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {isCloudActive && authUser && (
                  <button
                    type="button"
                    onClick={() => void handleDiagnoseAi()}
                    disabled={diagnosingAi}
                    className="btn-3d-secondary btn-3d-sm gap-1.5 px-2.5 py-1 text-xs whitespace-nowrap"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${diagnosingAi ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{diagnosingAi ? 'Đang kiểm tra...' : 'Kiểm tra kết nối AI'}</span>
                  </button>
                )}
                <Sparkles className="w-4 h-4 text-[#B91C1C] shrink-0" aria-hidden="true" />
              </div>
            </div>

            {aiDiagnosticError && (
              <div
                role="alert"
                className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B] flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{aiDiagnosticError}</span>
              </div>
            )}

            {aiDiagnostic && (
              <div
                role="status"
                className={`rounded-xl border px-3.5 py-3 text-xs space-y-1.5 ${
                  aiDiagnostic.ok
                    ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#14532D]'
                    : 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                  <span className="inline-flex items-center gap-1.5">
                    {aiDiagnostic.ok ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    )}
                    <span>
                      {aiDiagnostic.ok
                        ? 'Kết nối Gemini API hoạt động ổn định'
                        : `Kiểm tra thất bại (${aiDiagnostic.code})`}
                    </span>
                  </span>
                  <span className="font-mono tabular-nums opacity-85">
                    {aiDiagnostic.runtime}
                    {aiDiagnostic.latencyMs !== null ? ` · ${aiDiagnostic.latencyMs} ms` : ''}
                  </span>
                </div>
                <p className="leading-relaxed">{aiDiagnostic.message}</p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] opacity-85">
                  <span>
                    Model: {aiDiagnostic.model} (
                    {aiDiagnostic.modelSource === 'env'
                      ? 'biến GEMINI_MODEL'
                      : aiDiagnostic.modelSource === 'override'
                        ? 'chỉ định'
                        : 'mặc định'}
                    )
                  </span>
                  <span>
                    API Key máy chủ: {aiDiagnostic.keyConfigured ? 'Đã cấu hình' : 'Chưa cấu hình'}
                  </span>
                  <span>Lúc: {formatTimeShort(aiDiagnostic.checkedAtIso)}</span>
                </div>
              </div>
            )}

            {serverReport ? (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-4 pt-3 border-t border-[#F1F5F9]">
                  <div>
                    <div className="text-xs text-[#64748B]">Gọi trực tiếp / Tổng</div>
                    <div className="mt-1 text-base font-bold text-[#0F172A] font-mono tabular-nums">
                      {formatNumber(serverReport.gemini.session.liveGeminiCalls)} /{' '}
                      {formatNumber(serverReport.gemini.session.totalRequests)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#64748B]">Trúng cache / Gộp trùng</div>
                    <div className="mt-1 text-base font-bold text-[#15803D] font-mono tabular-nums">
                      {formatNumber(serverReport.gemini.cache.hits)} /{' '}
                      {formatNumber(serverReport.gemini.session.coalescedHits)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#64748B]">Bộ nhớ đệm RAM</div>
                    <div className="mt-1 text-base font-bold text-[#0F172A] font-mono tabular-nums">
                      {serverReport.gemini.cache.entries} / {serverReport.gemini.cache.maxEntries}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#64748B]">Token đầu vào / đầu ra</div>
                    <div className="mt-1 text-sm font-semibold text-[#0F172A] font-mono tabular-nums">
                      {formatNumber(serverReport.gemini.session.promptTokens)} /{' '}
                      {formatNumber(serverReport.gemini.session.outputTokens)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#64748B]">Nhiệm vụ / Chỉ tiêu</div>
                    <div className="mt-1 text-sm font-semibold text-[#0F172A] font-mono tabular-nums">
                      {formatNumber(serverReport.gemini.breakdown.tasksRequests)} /{' '}
                      {formatNumber(serverReport.gemini.breakdown.targetsRequests)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#64748B]">Files API (Tải lên / Đã xóa)</div>
                    <div className="mt-1 text-sm font-semibold text-[#0F172A] font-mono tabular-nums">
                      {formatNumber(serverReport.gemini.breakdown.filesApiUploads)} /{' '}
                      {formatNumber(serverReport.gemini.breakdown.filesApiDeletes)}
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-[#F1F5F9] flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B]">
                  <span className="font-mono tabular-nums">
                    Độ trễ TB:{' '}
                    {serverReport.gemini.breakdown.avgLatencyMs !== null
                      ? `${formatNumber(serverReport.gemini.breakdown.avgLatencyMs)} ms`
                      : '—'}
                    {' · '}
                    Gần nhất:{' '}
                    {serverReport.gemini.session.lastLatencyMs !== null
                      ? `${formatNumber(serverReport.gemini.session.lastLatencyMs)} ms`
                      : '—'}
                  </span>
                  <span className="font-mono tabular-nums">
                    Lỗi phiên: {formatNumber(serverReport.gemini.session.failedRequests)} · Cập nhật{' '}
                    {formatTimeShort(serverReport.gemini.session.lastRequestAtIso)}
                  </span>
                </div>
              </>
            ) : (
              <p className="text-sm text-[#64748B]">
                Đăng nhập bằng tài khoản Quản trị viên trên môi trường Cloud để đọc chỉ số Gemini AI trực tiếp từ máy chủ.
              </p>
            )}
          </section>
        )}

        {/* Supabase Detail Card */}
        {showSupabase && (
          <section className="glass-mirror-card p-5 sm:p-6 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#0F172A]">
                  Supabase (Đồng bộ máy chủ &amp; xác thực Quản trị)
                </h3>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Biến môi trường phía máy chủ · Xác thực phiên Google Sheet nội bộ
                </p>
              </div>
              <Server className="w-4 h-4 text-[#4338CA] shrink-0 mt-1" aria-hidden="true" />
            </div>

            {serverReport ? (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-4 pt-3 border-t border-[#F1F5F9]">
                  <div>
                    <div className="text-xs text-[#64748B]">Trạng thái cấu hình</div>
                    <div
                      className={`mt-1 text-sm font-bold ${
                        serverReport.supabase.configured ? 'text-[#15803D]' : 'text-[#64748B]'
                      }`}
                    >
                      {serverReport.supabase.configured
                        ? 'Sẵn sàng'
                        : `Thiếu ${serverReport.supabase.missingKeys.join(', ')}`}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#64748B]">Kiểm tra / Đồng bộ</div>
                    <div className="mt-1 text-base font-bold text-[#0F172A] font-mono tabular-nums">
                      {formatNumber(serverReport.supabase.testCalls)} /{' '}
                      {formatNumber(serverReport.supabase.syncCalls)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#64748B]">Tổng bản ghi đã ghi</div>
                    <div className="mt-1 text-base font-bold text-[#0F172A] font-mono tabular-nums">
                      {formatNumber(serverReport.supabase.totalRowsUpserted)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#64748B]">Phiên xác thực Admin</div>
                    <div className="mt-1 text-sm font-semibold text-[#15803D] font-mono tabular-nums">
                      {formatNumber(serverReport.supabase.adminAuthCacheHits)} lượt
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#64748B]">Độ trễ gần nhất</div>
                    <div className="mt-1 text-sm font-semibold text-[#0F172A] font-mono tabular-nums">
                      {serverReport.supabase.lastLatencyMs !== null
                        ? `${formatNumber(serverReport.supabase.lastLatencyMs)} ms`
                        : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#64748B]">Số lượt lỗi</div>
                    <div className="mt-1 text-sm font-semibold text-[#0F172A] font-mono tabular-nums">
                      {formatNumber(serverReport.supabase.failedCalls)}
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-[#F1F5F9] flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B] font-mono tabular-nums">
                  <span className="truncate">
                    Máy chủ: {serverReport.supabase.host || 'Chưa thiết lập'}
                  </span>
                  <span>Đồng bộ cuối: {formatTimeShort(serverReport.supabase.lastSyncAtIso)}</span>
                </div>
              </>
            ) : (
              <p className="text-sm text-[#64748B]">
                Đăng nhập Quản trị viên để xem số liệu đồng bộ Supabase.
              </p>
            )}
          </section>
        )}
      </div>

      {/* Active Quota Optimizations */}
      <section className="glass-mirror-card p-5 sm:p-6">
        <div className="flex items-center gap-2 mb-4">
          <ShieldCheck className="w-4 h-4 text-[#15803D]" aria-hidden="true" />
          <h3 className="text-base font-bold text-[#0F172A]">
            Các cơ chế tối ưu đang kích hoạt
          </h3>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-3 text-sm text-[#334155]">
          {[
            'Xác thực phiên bằng cookie HttpOnly kết hợp bảng tài khoản Google Sheet Tai_khoan, không phụ thuộc Firebase Auth.',
            'Bộ nhớ đệm phân tích văn bản Gemini AI (SHA-256, 30 phút, tối đa 80 mục) kết hợp gộp yêu cầu trùng lặp đang chạy.',
            'Tự động dọn tệp tạm trên Gemini Files API ngay trong khối finally sau mỗi lượt bóc tách tệp lớn (> 14 MB).',
            'Tối ưu gọi Google Sheet chỉ khi cần thiết và lưu bản đệm tức thì trên máy chủ, hạn chế quota API.',
          ].map((item) => (
            <div key={item} className="flex items-start gap-2.5">
              <CheckCircle2
                className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span className="leading-relaxed">{item}</span>
            </div>
          ))}
        </div>
      </section>

      {/* Unified Recent API Activity Log */}
      <section className="glass-mirror-card overflow-hidden">
        <div className="px-5 sm:px-6 py-4 border-b border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-[#0F172A]">
              Lịch sử gọi API gần đây ({unifiedActivity.length})
            </h3>
            <p className="text-xs text-[#64748B] mt-0.5">
              Chỉ ghi nhận thông số kỹ thuật (thời gian, số lượng, dung lượng, độ trễ), không lưu nội dung văn bản hay thông tin cá nhân.
            </p>
          </div>
        </div>

        {unifiedActivity.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-[#64748B]">
            Chưa có lượt gọi API nào được ghi nhận trong nhóm đang chọn.
          </div>
        ) : (
          <>
            <div className="md:hidden divide-y divide-[#E2E8F0]">
              {unifiedActivity.map((row) => (
                <div key={`m-${row.id}`} className="p-4 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-xs text-[#0F172A]">{row.serviceLabel}</span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono tabular-nums text-[11px] text-[#64748B]">
                        {formatTimeShort(row.atIso)}
                      </span>
                      <span
                        className={`text-[11px] font-bold ${
                          row.status === 'ok' ? 'text-[#15803D]' : 'text-[#B91C1C]'
                        }`}
                      >
                        {row.status === 'ok' ? 'Thành công' : 'Lỗi'}
                      </span>
                    </div>
                  </div>
                  <div className="text-sm font-semibold text-[#0F172A] leading-snug">{row.action}</div>
                  {row.detail && <div className="text-xs text-[#475569] leading-relaxed">{row.detail}</div>}
                  <div className="text-xs font-mono tabular-nums text-[#334155] pt-0.5">{row.metric}</div>
                </div>
              ))}
            </div>

            <div className="hidden md:block overflow-x-auto modern-scroll">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                    <th className="py-2.5 px-5">Thời điểm</th>
                    <th className="py-2.5 px-4">Dịch vụ</th>
                    <th className="py-2.5 px-4">Tác vụ &amp; Chi tiết</th>
                    <th className="py-2.5 px-4 text-right">Định mức / Độ trễ</th>
                    <th className="py-2.5 px-5 text-right">Trạng thái</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9] text-sm">
                  {unifiedActivity.map((row) => (
                    <tr key={row.id} className="hover:bg-[#F8FAFC]">
                      <td className="py-2.5 px-5 font-mono tabular-nums text-xs text-[#64748B] whitespace-nowrap">
                        {formatTimeShort(row.atIso)}
                      </td>
                      <td className="py-2.5 px-4 font-semibold text-[#0F172A] whitespace-nowrap">
                        {row.serviceLabel}
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-[#0F172A]">{row.action}</div>
                        <div className="text-xs text-[#64748B]">{row.detail}</div>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs text-[#334155] whitespace-nowrap">
                        {row.metric}
                      </td>
                      <td className="py-2.5 px-5 text-right whitespace-nowrap">
                        <span
                          className={`text-xs font-semibold ${
                            row.status === 'ok' ? 'text-[#15803D]' : 'text-[#B91C1C]'
                          }`}
                        >
                          {row.status === 'ok' ? 'Thành công' : 'Lỗi'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
