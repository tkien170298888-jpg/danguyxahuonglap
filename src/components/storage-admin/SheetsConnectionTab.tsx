import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  ExternalLink,
  FileSpreadsheet,
  KeyRound,
  Lock,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Table2,
} from 'lucide-react';
import type {
  SafeCentralStorageConfig,
  SheetStructureReport,
  SheetTablePreview,
} from '../../types/centralStorage';
import {
  initCentralDatabaseApi,
  previewCentralSheetTableApi,
  saveCentralConfigApi,
  testCentralSheetsApi,
  validateCentralDatabaseApi,
} from '../../services/centralStorageClient';
import {
  readWorkspaceFromSheetApi,
  syncWorkspaceToSheetApi,
} from '../../services/sheetAuthClient';
import type { ActivityLogItem, TargetItem, TaskItem, UnitConfig } from '../../types/domain';
import type { WorkspaceDataset } from '../../utils/sheetsCodec';
import { formatUserFacingError } from '../../utils/errorFormat';
import { formatTimestampVi, getConnectionStatusMeta } from './StorageUtils';

interface SheetsConnectionTabProps {
  config: SafeCentralStorageConfig;
  units: UnitConfig[];
  tasks: TaskItem[];
  targets: TargetItem[];
  logs: ActivityLogItem[];
  onConfigUpdated: () => Promise<void>;
  onRefreshUsersFromServer?: () => Promise<void> | void;
  onWorkspaceSyncedFromSheet?: (
    dataset: WorkspaceDataset & { sourceLabel: string; syncedAtIso: string }
  ) => void;
  onNotify?: (msg: string) => void;
}

const PREVIEW_SHEETS = [
  'USERS',
  'ROLES',
  'PERMISSIONS',
  'MODULES',
  'SYSTEM_CONFIG',
  'STORAGE_CONFIG',
  'FILE_METADATA',
  'ACTIVITY_LOGS',
  'BACKUP_LOGS',
  'Tai_khoan',
  'Don_vi',
  'Nhiem_vu',
  'Chi_tieu',
  'Nhat_ky',
];

export function SheetsConnectionTab({
  config,
  units,
  tasks,
  targets,
  logs,
  onConfigUpdated,
  onRefreshUsersFromServer,
  onWorkspaceSyncedFromSheet,
  onNotify,
}: SheetsConnectionTabProps) {
  const [mode, setMode] = useState<'apps_script' | 'service_account'>(
    config.sheetsMode === 'service_account' ? 'service_account' : 'apps_script'
  );
  const [appsScriptUrl, setAppsScriptUrl] = useState(config.appsScriptUrl);
  const [appsScriptSecret, setAppsScriptSecret] = useState('');
  const [clearSecret, setClearSecret] = useState(false);
  const [spreadsheetId, setSpreadsheetId] = useState(config.spreadsheetId);
  const [spreadsheetName, setSpreadsheetName] = useState(config.spreadsheetName);
  const [serviceAccountJson, setServiceAccountJson] = useState('');
  const [clearSaJson, setClearSaJson] = useState(false);

  const [busy, setBusy] = useState(false);
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [diagnostic, setDiagnostic] = useState<{
    ok: boolean;
    message: string;
    tabs?: string[];
  } | null>(null);
  const [structureReport, setStructureReport] = useState<SheetStructureReport | null>(null);

  const [selectedPreviewSheet, setSelectedPreviewSheet] = useState('MODULES');
  const [previewSearch, setPreviewSearch] = useState('');
  const [previewData, setPreviewData] = useState<SheetTablePreview | null>(null);

  const statusMeta = getConnectionStatusMeta(config.sheetsStatus);
  const isConfigLocked = Boolean(config.configLocked);
  const idChanged =
    Boolean(config.spreadsheetId) &&
    Boolean(spreadsheetId.trim()) &&
    spreadsheetId.trim() !== config.spreadsheetId;

  useEffect(() => {
    setMode(config.sheetsMode === 'service_account' ? 'service_account' : 'apps_script');
    setAppsScriptUrl(config.appsScriptUrl);
    setSpreadsheetId(config.spreadsheetId);
    setSpreadsheetName(config.spreadsheetName);
  }, [
    config.sheetsMode,
    config.appsScriptUrl,
    config.spreadsheetId,
    config.spreadsheetName,
  ]);

  const commitSave = async (confirmMigration: boolean) => {
    setBusy(true);
    setDiagnostic(null);
    setConfirmSaveOpen(false);
    try {
      const res = await saveCentralConfigApi({
        sheetsMode: mode,
        appsScriptUrl: appsScriptUrl.trim(),
        ...(appsScriptSecret.trim() ? { appsScriptSecret: appsScriptSecret.trim() } : {}),
        clearAppsScriptSecret: clearSecret,
        spreadsheetId: spreadsheetId.trim(),
        spreadsheetName: spreadsheetName.trim(),
        ...(serviceAccountJson.trim()
          ? { serviceAccountJson: serviceAccountJson.trim() }
          : {}),
        clearServiceAccountJson: clearSaJson,
        confirmMigration,
      });
      setSpreadsheetId(res.config.spreadsheetId);
      setSpreadsheetName(res.config.spreadsheetName);
      setAppsScriptSecret('');
      setServiceAccountJson('');
      await onConfigUpdated();
      setDiagnostic({
        ok: true,
        message: 'Đã lưu cấu hình kết nối Google Sheets. Bấm "Kiểm tra kết nối" để xác minh trực tiếp.',
      });
      onNotify?.('Đã lưu cấu hình kết nối Google Sheets.');
    } catch (err) {
      setDiagnostic({
        ok: false,
        message: formatUserFacingError(err, 'Không thể lưu cấu hình Google Sheets.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveClick = () => {
    if (idChanged) {
      setConfirmSaveOpen(true);
      return;
    }
    void commitSave(false);
  };

  const handleTest = async () => {
    setBusy(true);
    setDiagnostic(null);
    try {
      const res = await testCentralSheetsApi();
      await onConfigUpdated();
      setDiagnostic({ ok: true, message: res.detail, tabs: res.tabs });
      onNotify?.('Kết nối Google Sheets thành công.');
    } catch (err) {
      setDiagnostic({
        ok: false,
        message: formatUserFacingError(err, 'Kiểm tra kết nối Google Sheets thất bại.'),
      });
      await onConfigUpdated();
    } finally {
      setBusy(false);
    }
  };

  const handleInitDb = async () => {
    setBusy(true);
    setDiagnostic(null);
    try {
      const res = await initCentralDatabaseApi();
      await onConfigUpdated();
      setDiagnostic({
        ok: true,
        message: `Đã khởi tạo và đồng bộ ${res.syncedTabs.length} trang tính chuẩn DATABASE_CENTRAL_SYSTEM.`,
        tabs: res.syncedTabs,
      });
      onNotify?.('Đã khởi tạo cấu trúc DATABASE_CENTRAL_SYSTEM trên Google Sheets.');
    } catch (err) {
      setDiagnostic({
        ok: false,
        message: formatUserFacingError(err, 'Không thể khởi tạo cấu trúc DATABASE_CENTRAL_SYSTEM.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleValidateStructure = async () => {
    setBusy(true);
    setDiagnostic(null);
    try {
      const report = await validateCentralDatabaseApi();
      setStructureReport(report);
      setDiagnostic({
        ok: report.ok,
        message: report.ok
          ? `Cấu trúc Google Sheets đạt chuẩn (${report.sheets.length} bảng hợp lệ).`
          : `Phát hiện ${report.issues.length} điểm cần đồng bộ lại cấu trúc.`,
      });
    } catch (err) {
      setDiagnostic({
        ok: false,
        message: formatUserFacingError(err, 'Không thể kiểm tra cấu trúc Google Sheets.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewSheet = async () => {
    setBusy(true);
    setDiagnostic(null);
    try {
      const res = await previewCentralSheetTableApi(selectedPreviewSheet, previewSearch, 50);
      setPreviewData(res);
    } catch (err) {
      setDiagnostic({
        ok: false,
        message: formatUserFacingError(err, 'Không thể tải dữ liệu trang tính.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleWorkspaceSync = async (dir: 'push' | 'pull') => {
    setBusy(true);
    setDiagnostic(null);
    try {
      if (dir === 'push') {
        const res = await syncWorkspaceToSheetApi({ units, tasks, targets, logs });
        setDiagnostic({
          ok: true,
          message: `Đã đồng bộ nghiệp vụ lên Google Sheets: ${res.counts.accounts} tài khoản, ${res.counts.units} đơn vị, ${res.counts.tasks} nhiệm vụ, ${res.counts.targets} chỉ tiêu.`,
        });
      } else {
        const res = await readWorkspaceFromSheetApi();
        onWorkspaceSyncedFromSheet?.({
          units: res.units,
          tasks: res.tasks,
          targets: res.targets,
          logs: res.logs,
          sourceLabel: `Google Sheet (${config.spreadsheetName || 'Trung tâm'})`,
          syncedAtIso: res.pulledAtIso,
        });
        await onRefreshUsersFromServer?.();
        setDiagnostic({
          ok: true,
          message: `Đã nạp từ Google Sheets: ${res.accountsCount} tài khoản, ${res.units.length} đơn vị, ${res.tasks.length} nhiệm vụ, ${res.targets.length} chỉ tiêu.`,
        });
      }
      await onConfigUpdated();
    } catch (err) {
      setDiagnostic({
        ok: false,
        message: formatUserFacingError(err, 'Thao tác đồng bộ dữ liệu nghiệp vụ thất bại.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const inputClass =
    'w-full px-3 py-2 text-sm rounded-lg border border-[#CBD5E1] bg-white text-[#09090B] focus:outline-none focus:ring-2 focus:ring-[#991B1B]/20 focus:border-[#991B1B]';

  return (
    <div className="space-y-5">
      {/* Connection Header */}
      <div className="p-4 rounded-xl border border-[#DCE4EE] bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-base font-extrabold text-[#09090B]">
              Kết nối Google Sheets Database (DATABASE_CENTRAL_SYSTEM)
            </h3>
            <span className={`inline-flex items-center gap-1.5 text-xs font-bold ${statusMeta.textClass}`}>
              <span className={`w-2 h-2 rounded-full ${statusMeta.dotClass}`} aria-hidden="true" />
              {statusMeta.label}
            </span>
          </div>
          <div className="text-xs text-[#475569] font-mono tabular-nums">
            Kiểm tra gần nhất: {formatTimestampVi(config.lastSheetsTestAtIso)} · Đồng bộ:{' '}
            {formatTimestampVi(config.lastSyncAtIso)}
          </div>
          {config.lastSheetsError && (
            <div className="text-xs font-semibold text-[#991B1B]">{config.lastSheetsError}</div>
          )}
        </div>
        {config.spreadsheetUrl && (
          <a
            href={config.spreadsheetUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-3d-secondary btn-3d-sm gap-1.5 px-3 py-1.5 text-xs shrink-0 self-start sm:self-auto"
          >
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Mở Spreadsheet</span>
          </a>
        )}
      </div>

      {/* Lock Protection Notice */}
      {isConfigLocked && (
        <div className="p-3.5 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] flex items-start gap-2.5 text-xs text-[#166534]">
          <Lock className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <span className="font-extrabold">Biểu mẫu cấu hình đang khóa bảo vệ.</span>{' '}
            <span>
              Vui lòng mở khóa tại mục <strong>&quot;1. Cấu hình 1 lần &amp; Tổng quan&quot;</strong> nếu cần đổi URL, Spreadsheet ID hoặc khóa bí mật. Các nút kiểm tra kết nối, đẩy/nạp dữ liệu và xem trực tiếp trang tính vẫn hoạt động bình thường.
            </span>
          </div>
        </div>
      )}

      {/* Mode Selection */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <button
          type="button"
          disabled={isConfigLocked}
          onClick={() => setMode('apps_script')}
          className={`p-3.5 rounded-xl border text-left transition-colors ${
            isConfigLocked ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer'
          } ${
            mode === 'apps_script'
              ? 'border-[#166534] bg-[#F0FDF4]'
              : 'border-[#DCE4EE] bg-white hover:bg-[#F8FAFC]'
          }`}
        >
          <div className="text-sm font-bold text-[#09090B]">
            Phương án 1: Google Apps Script Web App (/exec)
          </div>
          <div className="text-xs text-[#475569] mt-1">
            Triển khai bộ 20 tệp GAS backend trực tiếp trên Google Sheets &amp; Drive của đơn vị.
          </div>
        </button>

        <button
          type="button"
          disabled={isConfigLocked}
          onClick={() => setMode('service_account')}
          className={`p-3.5 rounded-xl border text-left transition-colors ${
            isConfigLocked ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer'
          } ${
            mode === 'service_account'
              ? 'border-[#1E40AF] bg-[#EFF6FF]'
              : 'border-[#DCE4EE] bg-white hover:bg-[#F8FAFC]'
          }`}
        >
          <div className="text-sm font-bold text-[#09090B]">
            Phương án 2: Google Service Account JSON (Sheets v4 &amp; Drive v3)
          </div>
          <div className="text-xs text-[#475569] mt-1">
            Kết nối trực tiếp qua khóa Service Account giữ bí mật tuyệt đối trên máy chủ Express.
          </div>
        </button>
      </div>

      {/* Config Form */}
      <div className="p-4 rounded-xl border border-[#DCE4EE] bg-white space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label htmlFor="cs-spreadsheet-id" className="block text-xs font-bold text-[#09090B] mb-1">
              Spreadsheet ID hoặc liên kết Google Sheet
            </label>
            <input
              id="cs-spreadsheet-id"
              type="text"
              disabled={isConfigLocked}
              value={spreadsheetId}
              onChange={(e) => setSpreadsheetId(e.target.value)}
              placeholder="https://docs.google.com/spreadsheets/d/... hoặc Spreadsheet ID"
              className={`${inputClass} font-mono text-xs disabled:bg-[#F8FAFC] disabled:text-[#64748B]`}
            />
          </div>
          <div>
            <label htmlFor="cs-spreadsheet-name" className="block text-xs font-bold text-[#09090B] mb-1">
              Tên hiển thị Database
            </label>
            <input
              id="cs-spreadsheet-name"
              type="text"
              disabled={isConfigLocked}
              value={spreadsheetName}
              onChange={(e) => setSpreadsheetName(e.target.value)}
              placeholder="DATABASE_CENTRAL_SYSTEM"
              className={`${inputClass} disabled:bg-[#F8FAFC] disabled:text-[#64748B]`}
            />
          </div>
        </div>

        {mode === 'apps_script' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="cs-gas-url" className="block text-xs font-bold text-[#09090B] mb-1">
                URL Google Apps Script Web App (/exec) *
              </label>
              <input
                id="cs-gas-url"
                type="url"
                disabled={isConfigLocked}
                value={appsScriptUrl}
                onChange={(e) => setAppsScriptUrl(e.target.value)}
                placeholder="https://script.google.com/macros/s/.../exec"
                className={`${inputClass} font-mono text-xs disabled:bg-[#F8FAFC] disabled:text-[#64748B]`}
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="cs-gas-secret" className="text-xs font-bold text-[#09090B]">
                  Mã bảo mật APP_SECRET (lưu trên máy chủ)
                </label>
                {config.hasAppsScriptSecret && (
                  <span className="text-[11px] font-bold text-[#166534]">Đã lưu bí mật</span>
                )}
              </div>
              <input
                id="cs-gas-secret"
                type="password"
                disabled={isConfigLocked}
                value={appsScriptSecret}
                onChange={(e) => {
                  setAppsScriptSecret(e.target.value);
                  if (e.target.value) setClearSecret(false);
                }}
                placeholder={config.hasAppsScriptSecret ? '•••••••• (để trống nếu giữ nguyên)' : 'Nhập APP_SECRET'}
                className={`${inputClass} font-mono text-xs disabled:bg-[#F8FAFC] disabled:text-[#64748B]`}
              />
              {config.hasAppsScriptSecret && !isConfigLocked && (
                <label className="mt-1 inline-flex items-center gap-1.5 text-xs text-[#475569] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={clearSecret}
                    onChange={(e) => setClearSecret(e.target.checked)}
                    className="accent-[#991B1B]"
                  />
                  Xóa mã bảo mật hiện tại
                </label>
              )}
            </div>
          </div>
        ) : (
          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="cs-sa-json" className="text-xs font-bold text-[#09090B]">
                Service Account JSON Key *
              </label>
              {config.hasServiceAccountJson && (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#166534]">
                  <KeyRound className="w-3 h-3" aria-hidden="true" />
                  Đã lưu: {config.serviceAccountEmailHint || 'Service Account'}
                </span>
              )}
            </div>
            <textarea
              id="cs-sa-json"
              rows={3}
              disabled={isConfigLocked}
              value={serviceAccountJson}
              onChange={(e) => {
                setServiceAccountJson(e.target.value);
                if (e.target.value) setClearSaJson(false);
              }}
              placeholder={
                config.hasServiceAccountJson
                  ? 'Khóa JSON đang lưu an toàn trên máy chủ. Chỉ dán khóa mới khi cần thay đổi.'
                  : '{"type":"service_account","client_email":"...","private_key":"-----BEGIN PRIVATE KEY-----..."}'
              }
              className={`${inputClass} font-mono text-xs disabled:bg-[#F8FAFC] disabled:text-[#64748B]`}
            />
            {config.hasServiceAccountJson && !isConfigLocked && (
              <label className="mt-1 inline-flex items-center gap-1.5 text-xs text-[#475569] cursor-pointer">
                <input
                  type="checkbox"
                  checked={clearSaJson}
                  onChange={(e) => setClearSaJson(e.target.checked)}
                  className="accent-[#991B1B]"
                />
                Xóa Service Account JSON đang lưu
              </label>
            )}
          </div>
        )}

        {/* Action Toolbar */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={busy || isConfigLocked}
            onClick={handleSaveClick}
            className="btn-3d-secondary gap-1.5 px-3.5 py-2 text-xs disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Lưu cấu hình</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => void handleTest()}
            className="btn-3d-secondary gap-1.5 px-3.5 py-2 text-xs"
          >
            <Table2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Kiểm tra kết nối</span>
          </button>

          <button
            type="button"
            disabled={busy || isConfigLocked}
            onClick={() => void handleInitDb()}
            className="btn-3d-primary gap-1.5 px-3.5 py-2 text-xs disabled:opacity-50"
          >
            <Database className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Khởi tạo &amp; Đồng bộ Database</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => void handleValidateStructure()}
            className="btn-3d-secondary gap-1.5 px-3.5 py-2 text-xs"
          >
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Kiểm tra cấu trúc</span>
          </button>

          <button
            type="button"
            disabled={busy || config.sheetsStatus !== 'connected'}
            onClick={() => void handleWorkspaceSync('push')}
            className="btn-3d-secondary gap-1.5 px-3.5 py-2 text-xs disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Đẩy dữ liệu nghiệp vụ</span>
          </button>

          <button
            type="button"
            disabled={busy || config.sheetsStatus !== 'connected'}
            onClick={() => void handleWorkspaceSync('pull')}
            className="btn-3d-secondary gap-1.5 px-3.5 py-2 text-xs disabled:opacity-50"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Nạp từ Google Sheet</span>
          </button>
        </div>

        {diagnostic && (
          <div
            role="status"
            className={`p-3 rounded-lg border text-xs font-medium space-y-2 ${
              diagnostic.ok
                ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'
                : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
            }`}
          >
            <div className="flex items-start gap-2">
              {diagnostic.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <span>{diagnostic.message}</span>
            </div>
            {diagnostic.tabs && diagnostic.tabs.length > 0 && (
              <div className="font-mono text-[11px] text-[#334155]">
                Trang tính hiện có: {diagnostic.tabs.join(' · ')}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Structure Report */}
      {structureReport && (
        <div className="p-4 rounded-xl border border-[#DCE4EE] bg-white space-y-3">
          <div className="text-xs font-extrabold uppercase tracking-wide text-[#09090B]">
            Kết quả kiểm tra cấu trúc {structureReport.spreadsheetName} (v{structureReport.schemaVersion})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#CBD5E1] bg-[#F8FAFC] font-bold text-[#334155]">
                  <th className="py-2 px-3">Trang tính</th>
                  <th className="py-2 px-3">Trạng thái</th>
                  <th className="py-2 px-3 text-right">Số dòng</th>
                  <th className="py-2 px-3">Cột thiếu</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {structureReport.sheets.map((s) => (
                  <tr key={s.name}>
                    <td className="py-2 px-3 font-mono font-bold text-[#09090B]">{s.name}</td>
                    <td className={`py-2 px-3 font-semibold ${s.exists ? 'text-[#166534]' : 'text-[#991B1B]'}`}>
                      {s.exists ? 'Hợp lệ' : 'Chưa tồn tại'}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{s.rowCount}</td>
                    <td className="py-2 px-3 font-mono text-[#991B1B]">
                      {s.missingColumns.length > 0 ? s.missingColumns.join(', ') : 'Đầy đủ'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Live Sheet Table Preview */}
      <div className="p-4 rounded-xl border border-[#DCE4EE] bg-white space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="text-sm font-bold text-[#09090B]">Xem trực tiếp dữ liệu từng Sheet</div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Chọn trang tính cần xem"
              value={selectedPreviewSheet}
              onChange={(e) => setSelectedPreviewSheet(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-mono rounded-lg border border-[#CBD5E1] bg-white"
            >
              {PREVIEW_SHEETS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-2" aria-hidden="true" />
              <input
                type="text"
                value={previewSearch}
                onChange={(e) => setPreviewSearch(e.target.value)}
                placeholder="Lọc dòng..."
                className="pl-7 pr-2.5 py-1.5 text-xs rounded-lg border border-[#CBD5E1] w-40"
              />
            </div>
            <button
              type="button"
              disabled={busy || config.sheetsStatus !== 'connected'}
              onClick={() => void handlePreviewSheet()}
              className="btn-3d-secondary btn-3d-sm px-3 py-1.5 text-xs disabled:opacity-50"
            >
              Tải bảng dữ liệu
            </button>
          </div>
        </div>

        {previewData && (
          <div className="overflow-x-auto max-h-80 border border-[#E2E8F0] rounded-lg">
            {previewData.headers.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#64748B]">
                Trang tính "{previewData.sheetName}" chưa có dữ liệu.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-[#F8FAFC] border-b border-[#CBD5E1]">
                  <tr>
                    {previewData.headers.map((h) => (
                      <th key={h} className="py-2 px-3 font-mono font-bold text-[#1E293B] whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {previewData.rows.map((row, idx) => (
                    <tr key={idx} className="hover:bg-[#F8FAFC]">
                      {previewData.headers.map((h) => (
                        <td key={h} className="py-2 px-3 text-[#334155] max-w-[220px] truncate">
                          {String(row[h] ?? '')}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {/* Confirmation Modal for Changing Spreadsheet ID */}
      {confirmSaveOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl border border-[#CBD5E1] max-w-md w-full p-5 space-y-4">
            <h4 className="text-base font-extrabold text-[#991B1B]">
              Xác nhận thay đổi Spreadsheet ID
            </h4>
            <p className="text-xs text-[#334155] leading-relaxed">
              Bạn đang chuyển đổi liên kết từ Spreadsheet cũ sang ID mới{' '}
              <code className="font-mono font-bold">{spreadsheetId}</code>. Hệ thống sẽ lưu lịch sử chuyển đổi và yêu cầu kiểm tra lại kết nối. Dữ liệu trên tệp Google Sheet cũ vẫn được giữ nguyên.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmSaveOpen(false)}
                className="btn-3d-secondary btn-3d-sm px-3.5 py-2 text-xs"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                onClick={() => void commitSave(true)}
                className="btn-3d-primary btn-3d-sm px-3.5 py-2 text-xs"
              >
                Xác nhận chuyển đổi
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
