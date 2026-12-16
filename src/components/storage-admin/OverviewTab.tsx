import {
  ArrowRight,
  ExternalLink,
  FileSpreadsheet,
  FolderOpen,
  RefreshCw,
} from 'lucide-react';
import type {
  CentralStorageOverview,
  SafeCentralStorageConfig,
} from '../../types/centralStorage';
import type { StorageConfigRecord } from '../../types/domain';
import type { PublicDriveDefaultConfig } from '../../utils/publicDriveLogic';
import { buildStorageOverviewSummary } from '../../utils/storageOverviewLogic';
import { formatTimestampVi, getConnectionStatusMeta } from './StorageUtils';

interface OverviewTabProps {
  config: SafeCentralStorageConfig | null;
  overview: CentralStorageOverview | null;
  storageConfig: StorageConfigRecord | null;
  publicDriveConfig?: PublicDriveDefaultConfig | null;
  driveTokenReady: boolean;
  driveConnectedEmail: string;
  tasksCount: number;
  targetsCount: number;
  unitsCount: number;
  usersCount: number;
  sheetsDriveLastSyncedAtIso?: string;
  loading: boolean;
  onRefresh: () => void;
  onNavigateTab: (tab: 'sheets' | 'drive') => void;
}

export function OverviewTab({
  config,
  overview,
  storageConfig,
  publicDriveConfig,
  driveTokenReady,
  driveConnectedEmail,
  tasksCount,
  targetsCount,
  unitsCount,
  usersCount,
  sheetsDriveLastSyncedAtIso,
  loading,
  onRefresh,
  onNavigateTab,
}: OverviewTabProps) {
  const summary = buildStorageOverviewSummary({
    config,
    overview,
    storageConfig,
    publicDriveConfig,
    driveTokenReady,
    driveConnectedEmail,
    tasksCount,
    targetsCount,
    unitsCount,
    usersCount,
    sheetsDriveLastSyncedAtIso,
  });

  const sheetsMeta = getConnectionStatusMeta(summary.sheets.status);
  const driveTone =
    summary.drive.status === 'connected'
      ? { dot: 'bg-[#16A34A]', text: 'text-[#166534]' }
      : summary.drive.status === 'linked_idle'
        ? { dot: 'bg-[#D97706]', text: 'text-[#B45309]' }
        : { dot: 'bg-[#94A3B8]', text: 'text-[#475569]' };

  return (
    <div className="space-y-5">
      {/* Header row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-extrabold text-[#09090B]">
            Tổng quan Kết nối Lưu trữ
          </h3>
          <p className="text-xs text-[#475569] mt-0.5">
            Theo dõi trực tiếp hai kênh lưu trữ chính: Google Sheets (dữ liệu &amp; tài khoản) và Google Drive (tệp đính kèm &amp; sao lưu).
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="btn-3d-secondary btn-3d-sm gap-1.5 px-3 py-1.5 text-xs shrink-0 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Làm mới</span>
        </button>
      </div>

      {/* 2 Live Infrastructure Connection Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-4 sm:p-5 rounded-xl border border-[#DCE4EE] bg-white flex flex-col justify-between gap-3">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-extrabold text-[#09090B] inline-flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-[#166534] shrink-0" aria-hidden="true" />
                Google Sheets
              </span>
              <span className={`inline-flex items-center gap-1.5 text-xs font-bold ${sheetsMeta.textClass}`}>
                <span className={`w-2 h-2 rounded-full ${sheetsMeta.dotClass}`} aria-hidden="true" />
                {sheetsMeta.label}
              </span>
            </div>

            <div className="text-xs text-[#334155] space-y-1">
              <div>
                Bảng tính:{' '}
                <span className="font-semibold text-[#09090B]">
                  {summary.sheets.spreadsheetName || 'Chưa liên kết Spreadsheet'}
                </span>
              </div>
              <div className="font-mono text-[11px] text-[#64748B] truncate tabular-nums">
                Phương thức: {summary.sheets.modeLabel}
                {summary.sheets.lastSyncAtIso
                  ? ` · Cập nhật: ${formatTimestampVi(summary.sheets.lastSyncAtIso)}`
                  : ''}
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-[#E2E8F0] flex items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={() => onNavigateTab('sheets')}
              className="inline-flex items-center gap-1 font-bold text-[#991B1B] hover:underline cursor-pointer"
            >
              <span>Quản lý Google Sheets</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            {summary.sheets.spreadsheetUrl && (
              <a
                href={summary.sheets.spreadsheetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-[#1E40AF] hover:underline"
              >
                <span>Mở Sheet</span>
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            )}
          </div>
        </div>

        <div className="p-4 sm:p-5 rounded-xl border border-[#DCE4EE] bg-white flex flex-col justify-between gap-3">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-extrabold text-[#09090B] inline-flex items-center gap-2">
                <FolderOpen className="w-4 h-4 text-[#1E40AF] shrink-0" aria-hidden="true" />
                Google Drive công khai mặc định
              </span>
              <span className={`inline-flex items-center gap-1.5 text-xs font-bold ${driveTone.text}`}>
                <span className={`w-2 h-2 rounded-full ${driveTone.dot}`} aria-hidden="true" />
                {summary.drive.statusLabel}
              </span>
            </div>

            <div className="text-xs text-[#334155] space-y-1">
              <div>
                Tài khoản nguồn:{' '}
                <span className="font-semibold text-[#09090B]">
                  {summary.drive.email || 'Chưa gắn tài khoản nguồn'}
                </span>
              </div>
              <div className="font-mono text-[11px] text-[#64748B] truncate tabular-nums">
                Thư mục: {summary.drive.rootFolderName} / {summary.drive.docsFolderName} &amp; {summary.drive.backupsFolderName}
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-[#E2E8F0] flex items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={() => onNavigateTab('drive')}
              className="inline-flex items-center gap-1 font-bold text-[#1E40AF] hover:underline cursor-pointer"
            >
              <span>Quản lý Google Drive</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            {summary.drive.rootFolderUrl && (
              <a
                href={summary.drive.rootFolderUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-[#1E40AF] hover:underline"
              >
                <span>Mở Drive</span>
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            )}
          </div>
        </div>
      </div>

      {/* 4 Crisp Operational Metric Cells */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {summary.metrics.map((item) => (
          <div
            key={item.id}
            className="p-4 rounded-xl border border-[#DCE4EE] bg-white flex flex-col justify-between gap-1.5"
          >
            <div className="text-[11px] font-bold uppercase tracking-wide text-[#64748B]">
              {item.label}
            </div>
            <div className="font-mono font-extrabold tabular-nums text-2xl text-[#09090B]">
              {item.value}
            </div>
            <div className="text-[11px] text-[#64748B] truncate" title={item.hint}>
              {item.hint}
            </div>
          </div>
        ))}
      </div>

      {/* Compact Real Workspace Data Breakdown */}
      <div className="p-4 sm:p-5 rounded-xl border border-[#DCE4EE] bg-white space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-extrabold uppercase tracking-wide text-[#334155]">
            Phân bổ dữ liệu đang quản lý
          </h4>
          <span className="font-mono text-xs font-bold tabular-nums text-[#64748B]">
            Tổng: {summary.totalWorkspaceItems} mục
          </span>
        </div>

        <div className="divide-y divide-[#F1F5F9]">
          {summary.datasetRows.map((row) => (
            <div
              key={row.id}
              className="py-2.5 first:pt-1 last:pb-0 flex items-center gap-3 text-xs"
            >
              <span className="w-36 sm:w-44 font-semibold text-[#1E293B] shrink-0">
                {row.label}
              </span>
              <div className="flex-1 h-2 rounded-full bg-[#F1F5F9] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#991B1B]"
                  style={{ width: `${row.count > 0 ? Math.max(4, row.sharePercent) : 0}%` }}
                />
              </div>
              <span className="w-20 text-right font-mono font-bold tabular-nums text-[#09090B] shrink-0">
                {row.count} <span className="font-normal text-[#64748B]">({row.sharePercent}%)</span>
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
