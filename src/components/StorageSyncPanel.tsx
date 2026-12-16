import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  FileSpreadsheet,
  KeyRound,
  Lock,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Table2,
  X,
} from 'lucide-react';
import {
  ActivityLogItem,
  DEFAULT_STORAGE_CONFIG,
  StorageConfigRecord,
  StorageEnvStatus,
  TargetItem,
  TaskItem,
  UnitConfig,
} from '../types/domain';
import {
  type AuthAccountSession,
  fetchSheetBackendConfigApi,
  readWorkspaceFromSheetApi,
  type SafeSheetBackendConfig,
  saveSheetBackendConfigApi,
  syncWorkspaceToSheetApi,
  testSheetBackendConnectionApi,
} from '../services/sheetAuthClient';
import {
  fetchStorageEnvStatus,
  SupabaseTestResult,
  syncSupabaseDataApi,
  testSupabaseConnectionApi,
} from '../services/storageApiClient';
import {
  buildEnvTemplateSnippet,
  buildSupabaseSchemaSql,
  EditableStorageConfig,
  extractSpreadsheetIdFromInput,
  resetSupabaseProjectLink,
  validateStorageConfigInput,
} from '../utils/storageConfig';
import type { WorkspaceDataset } from '../utils/sheetsCodec';
import type { WorkspaceStorageMode } from '../utils/workspaceLocalStore';
import { formatUserFacingError } from '../utils/errorFormat';
import { SectionCard } from './InteractiveCard';

interface StorageSyncPanelProps {
  config: StorageConfigRecord | null;
  units: UnitConfig[];
  tasks: TaskItem[];
  targets: TargetItem[];
  logs: ActivityLogItem[];
  isAdmin: boolean;
  isCloudActive: boolean;
  authUser: AuthAccountSession | null;
  actorEmail: string;
  storageMode?: WorkspaceStorageMode;
  sheetsDriveDirtyCount?: number;
  sheetsDriveLastSourceLabel?: string;
  sheetsDriveLastSyncedAtIso?: string;
  onSaveConfig: (
    nextConfig: EditableStorageConfig,
    logSummary?: string
  ) => Promise<void> | void;
  onChangeStorageMode?: (mode: WorkspaceStorageMode) => void;
  onRefreshUsersFromServer?: () => Promise<void> | void;
  onWorkspaceSyncedFromSheet?: (
    dataset: WorkspaceDataset & { sourceLabel: string; syncedAtIso: string }
  ) => void;
  onNotify?: (message: string) => void;
}

type ConfirmActionSpec =
  | { kind: 'sheet_push' }
  | { kind: 'sheet_pull' }
  | { kind: 'supabase_sync' };

function toEditableConfig(record: StorageConfigRecord | null): EditableStorageConfig {
  if (!record) {
    return {
      googleSheets: { ...DEFAULT_STORAGE_CONFIG.googleSheets },
      googleDrive: { ...DEFAULT_STORAGE_CONFIG.googleDrive },
      supabase: { ...DEFAULT_STORAGE_CONFIG.supabase },
    };
  }
  return {
    googleSheets: { ...record.googleSheets },
    googleDrive: record.googleDrive
      ? { ...record.googleDrive }
      : { ...DEFAULT_STORAGE_CONFIG.googleDrive },
    supabase: { ...record.supabase },
  };
}

function formatDateTimeVi(iso: string): string {
  if (!iso) return 'Chưa thực hiện';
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

function extractUrlHost(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    return new URL(trimmed).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function StorageSyncPanel({
  config,
  units,
  tasks,
  targets,
  logs,
  isAdmin,
  isCloudActive,
  authUser,
  actorEmail,
  sheetsDriveDirtyCount = 0,
  sheetsDriveLastSourceLabel = '',
  sheetsDriveLastSyncedAtIso = '',
  onSaveConfig,
  onRefreshUsersFromServer,
  onWorkspaceSyncedFromSheet,
  onNotify,
}: StorageSyncPanelProps) {
  const [draft, setDraft] = useState<EditableStorageConfig>(() => toEditableConfig(config));
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  // Server Google Sheet connector config
  const [sheetServerCfg, setSheetServerCfg] = useState<SafeSheetBackendConfig | null>(null);
  const [appsScriptTemplate, setAppsScriptTemplate] = useState('');
  const [sheetMode, setSheetMode] = useState<'apps_script' | 'service_account' | 'none'>(
    'apps_script'
  );
  const [appsScriptUrl, setAppsScriptUrl] = useState('');
  const [appsScriptSecret, setAppsScriptSecret] = useState('');
  const [clearAppsScriptSecret, setClearAppsScriptSecret] = useState(false);
  const [spreadsheetIdInput, setSpreadsheetIdInput] = useState('');
  const [spreadsheetTitleInput, setSpreadsheetTitleInput] = useState('');
  const [serviceAccountJsonInput, setServiceAccountJsonInput] = useState('');
  const [clearServiceAccountJson, setClearServiceAccountJson] = useState(false);
  const [accountsSheetName, setAccountsSheetName] = useState('Tai_khoan');
  const [unitsSheetName, setUnitsSheetName] = useState('Don_vi');
  const [tasksSheetName, setTasksSheetName] = useState('Nhiem_vu');
  const [targetsSheetName, setTargetsSheetName] = useState('Chi_tieu');
  const [logsSheetName, setLogsSheetName] = useState('Nhat_ky');
  const [sheetLoading, setSheetLoading] = useState(false);
  const [sheetBusy, setSheetBusy] = useState(false);
  const [sheetDiagnostic, setSheetDiagnostic] = useState<{
    ok: boolean;
    message: string;
    tabs?: string[];
  } | null>(null);

  // Server env status for Supabase
  const [envStatus, setEnvStatus] = useState<StorageEnvStatus | null>(null);
  const [envLoading, setEnvLoading] = useState(false);
  const [supaBusy, setSupaBusy] = useState(false);
  const [supaDiagnostic, setSupaDiagnostic] = useState<{
    ok: boolean;
    message: string;
    tableResults?: SupabaseTestResult['tableResults'];
  } | null>(null);

  // Guides & copy states
  const [openGuides, setOpenGuides] = useState<{
    sheet: boolean;
    supabase: boolean;
  }>({
    sheet: false,
    supabase: false,
  });
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<ConfirmActionSpec | null>(null);
  const [panelError, setPanelError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(toEditableConfig(config));
  }, [config]);

  const applySafeSheetConfigToForm = (cfg: SafeSheetBackendConfig) => {
    setSheetServerCfg(cfg);
    setSheetMode(cfg.mode === 'none' ? 'apps_script' : cfg.mode);
    setAppsScriptUrl(cfg.appsScriptUrl || '');
    setAppsScriptSecret('');
    setClearAppsScriptSecret(false);
    setSpreadsheetIdInput(cfg.spreadsheetId || '');
    setSpreadsheetTitleInput(cfg.spreadsheetTitle || '');
    setServiceAccountJsonInput('');
    setClearServiceAccountJson(false);
    setAccountsSheetName(cfg.accountsSheetName || 'Tai_khoan');
    setUnitsSheetName(cfg.unitsSheetName || 'Don_vi');
    setTasksSheetName(cfg.tasksSheetName || 'Nhiem_vu');
    setTargetsSheetName(cfg.targetsSheetName || 'Chi_tieu');
    setLogsSheetName(cfg.logsSheetName || 'Nhat_ky');
  };

  const loadServerConnectors = async () => {
    if (!isCloudActive || !isAdmin || !authUser) {
      setEnvStatus(null);
      return;
    }
    setSheetLoading(true);
    setEnvLoading(true);
    try {
      const [sheetRes, envRes] = await Promise.all([
        fetchSheetBackendConfigApi().catch(() => null),
        fetchStorageEnvStatus(authUser).catch(() => null),
      ]);
      if (sheetRes) {
        applySafeSheetConfigToForm(sheetRes.config);
        setAppsScriptTemplate(sheetRes.appsScriptTemplate);
      }
      if (envRes) {
        setEnvStatus(envRes);
      }
    } finally {
      setSheetLoading(false);
      setEnvLoading(false);
    }
  };

  useEffect(() => {
    void loadServerConnectors();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCloudActive, isAdmin, authUser?.uid]);

  const supabaseSql = useMemo(() => buildSupabaseSchemaSql(draft.supabase), [draft.supabase]);
  const envSnippet = useMemo(() => buildEnvTemplateSnippet(draft), [draft]);

  const copyText = async (id: string, text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(id);
      onNotify?.(`Đã sao chép ${label}.`);
      window.setTimeout(() => {
        setCopiedKey((curr) => (curr === id ? null : curr));
      }, 2200);
    } catch {
      setPanelError('Trình duyệt không cho phép sao chép tự động. Vui lòng chọn thủ công.');
    }
  };

  const handleSaveSheetConfig = async () => {
    setPanelError(null);
    setSheetDiagnostic(null);
    const cleanedSpreadsheetId = extractSpreadsheetIdFromInput(spreadsheetIdInput);

    if (sheetMode === 'apps_script' && !appsScriptUrl.trim()) {
      setPanelError('Vui lòng nhập URL Google Apps Script Web App trước khi lưu.');
      return;
    }
    if (sheetMode === 'service_account') {
      if (!cleanedSpreadsheetId) {
        setPanelError('Vui lòng nhập Spreadsheet ID hoặc dán liên kết Google Sheet.');
        return;
      }
      if (
        !serviceAccountJsonInput.trim() &&
        (!sheetServerCfg?.hasServiceAccountJson || clearServiceAccountJson)
      ) {
        setPanelError('Vui lòng dán JSON tài khoản dịch vụ (Service Account) từ Google Cloud.');
        return;
      }
    }

    setSheetBusy(true);
    try {
      const res = await saveSheetBackendConfigApi({
        mode: sheetMode,
        appsScriptUrl: appsScriptUrl.trim(),
        ...(appsScriptSecret.trim() ? { appsScriptSecret: appsScriptSecret.trim() } : {}),
        clearAppsScriptSecret,
        spreadsheetId: cleanedSpreadsheetId,
        spreadsheetTitle: spreadsheetTitleInput.trim(),
        ...(serviceAccountJsonInput.trim()
          ? { serviceAccountJson: serviceAccountJsonInput.trim() }
          : {}),
        clearServiceAccountJson,
        accountsSheetName: accountsSheetName.trim() || 'Tai_khoan',
        unitsSheetName: unitsSheetName.trim() || 'Don_vi',
        tasksSheetName: tasksSheetName.trim() || 'Nhiem_vu',
        targetsSheetName: targetsSheetName.trim() || 'Chi_tieu',
        logsSheetName: logsSheetName.trim() || 'Nhat_ky',
      });
      applySafeSheetConfigToForm(res.config);
      setSheetDiagnostic({
        ok: true,
        message: res.config.configured
          ? 'Đã lưu cấu hình kết nối Google Sheet trên máy chủ. Bạn có thể bấm "Kiểm tra kết nối" để xác minh.'
          : 'Đã lưu thông số cấu hình Google Sheet.',
      });
      onNotify?.('Đã lưu cấu hình kết nối Google Sheet.');
    } catch (err) {
      setSheetDiagnostic({
        ok: false,
        message: formatUserFacingError(
          err,
          'Không thể lưu cấu hình Google Sheet lên máy chủ.'
        ),
      });
    } finally {
      setSheetBusy(false);
    }
  };

  const handleTestSheetConnection = async () => {
    setPanelError(null);
    setSheetBusy(true);
    setSheetDiagnostic(null);
    try {
      const cleanedSpreadsheetId = extractSpreadsheetIdFromInput(spreadsheetIdInput);
      const report = await testSheetBackendConnectionApi({
        mode: sheetMode,
        appsScriptUrl: appsScriptUrl.trim(),
        ...(appsScriptSecret.trim() ? { appsScriptSecret: appsScriptSecret.trim() } : {}),
        spreadsheetId: cleanedSpreadsheetId,
        ...(serviceAccountJsonInput.trim()
          ? { serviceAccountJson: serviceAccountJsonInput.trim() }
          : {}),
        accountsSheetName: accountsSheetName.trim() || 'Tai_khoan',
        unitsSheetName: unitsSheetName.trim() || 'Don_vi',
        tasksSheetName: tasksSheetName.trim() || 'Nhiem_vu',
        targetsSheetName: targetsSheetName.trim() || 'Chi_tieu',
        logsSheetName: logsSheetName.trim() || 'Nhat_ky',
      });
      applySafeSheetConfigToForm(report.config);
      setSheetDiagnostic({
        ok: report.ok,
        message: report.detail,
        tabs: report.tabs,
      });
      if (report.ok) {
        onNotify?.('Kết nối Google Sheet thành công!');
      }
    } catch (err) {
      setSheetDiagnostic({
        ok: false,
        message: formatUserFacingError(err, 'Không thể kết nối tới Google Sheet.'),
      });
    } finally {
      setSheetBusy(false);
    }
  };

  const prepareValidatedSupabaseDraft = (): EditableStorageConfig | null => {
    const normalized: EditableStorageConfig = {
      googleSheets: { ...draft.googleSheets },
      googleDrive: { ...draft.googleDrive },
      supabase: {
        ...draft.supabase,
        projectUrl: draft.supabase.projectUrl.trim().replace(/\/+$/, ''),
        accountLabel: (draft.supabase.accountLabel ?? '').trim(),
        schemaName: draft.supabase.schemaName.trim() || 'public',
        unitsTable: draft.supabase.unitsTable.trim() || 'units',
        tasksTable: draft.supabase.tasksTable.trim() || 'tasks',
        targetsTable: draft.supabase.targetsTable.trim() || 'targets',
        logsTable: draft.supabase.logsTable.trim() || 'activity_logs',
      },
    };

    const res = validateStorageConfigInput(normalized);
    if (!res.valid) {
      setFieldErrors(res.errors);
      setPanelError('Vui lòng kiểm tra lại các trường cấu hình Supabase đang báo lỗi bên dưới.');
      return null;
    }

    setFieldErrors({});
    setPanelError(null);
    setDraft(normalized);
    return normalized;
  };

  const handleSaveSupabaseSettings = async (
    override?: EditableStorageConfig,
    logSummary?: string
  ) => {
    const clean = override ?? prepareValidatedSupabaseDraft();
    if (!clean) return;
    setSaving(true);
    try {
      await onSaveConfig(clean, logSummary);
      if (!override) {
        onNotify?.('Đã lưu cấu hình Supabase PostgreSQL.');
      }
    } catch (err) {
      setPanelError(
        formatUserFacingError(err, 'Không thể lưu cấu hình lưu trữ. Vui lòng thử lại.')
      );
    } finally {
      setSaving(false);
    }
  };

  const handleResetSupabaseLink = () => {
    setDraft((prev) => ({
      ...prev,
      supabase: resetSupabaseProjectLink(prev.supabase),
    }));
    setSupaDiagnostic(null);
    onNotify?.(
      'Đã làm mới liên kết dự án Supabase. Nhập Project URL và nhãn tài khoản/dự án mới rồi lưu cấu hình.'
    );
  };

  const handleTestSupabase = async () => {
    const clean = prepareValidatedSupabaseDraft();
    if (!clean) return;
    setSupaBusy(true);
    setSupaDiagnostic(null);
    try {
      const res = await testSupabaseConnectionApi(authUser, clean.supabase);
      const next: EditableStorageConfig = {
        ...clean,
        supabase: {
          ...clean.supabase,
          lastTestAtIso: res.testedAtIso,
        },
      };
      setDraft(next);
      if (res.ok) {
        await handleSaveSupabaseSettings(
          next,
          `Kiểm tra kết nối Supabase schema "${res.schemaName}" thành công.`
        );
      }
      setSupaDiagnostic({
        ok: res.ok,
        message: res.ok
          ? `Kết nối Supabase thành công! Đã tìm thấy đầy đủ 4 bảng trong schema "${res.schemaName}".`
          : `Đã kết nối dự án Supabase nhưng thiếu bảng: ${res.missingTables.join(', ')}. Hãy sao chép đoạn SQL hướng dẫn bên dưới và chạy trong SQL Editor.`,
        tableResults: res.tableResults,
      });
      if (res.ok) {
        onNotify?.('Kết nối Supabase và kiểm tra 4 bảng thành công.');
      }
    } catch (err) {
      setSupaDiagnostic({
        ok: false,
        message: formatUserFacingError(
          err,
          'Không thể kiểm tra kết nối Supabase PostgreSQL.'
        ),
      });
    } finally {
      setSupaBusy(false);
    }
  };

  const executeConfirmedAction = async (spec: ConfirmActionSpec) => {
    setPendingConfirm(null);
    setPanelError(null);

    if (spec.kind === 'sheet_push') {
      setSheetBusy(true);
      setSheetDiagnostic(null);
      try {
        const res = await syncWorkspaceToSheetApi({ units, tasks, targets, logs });
        setSheetDiagnostic({
          ok: true,
          message: `Đã ghi đồng bộ lên Google Sheet: ${res.counts.accounts} tài khoản, ${res.counts.units} đơn vị, ${res.counts.tasks} nhiệm vụ, ${res.counts.targets} chỉ tiêu, ${res.counts.logs} nhật ký.`,
        });
        await loadServerConnectors();
        onNotify?.(
          `Đã đồng bộ ${res.counts.accounts} tài khoản và dữ liệu công việc lên Google Sheet.`
        );
      } catch (err) {
        setSheetDiagnostic({
          ok: false,
          message: formatUserFacingError(
            err,
            'Không thể ghi đồng bộ dữ liệu lên Google Sheet.'
          ),
        });
      } finally {
        setSheetBusy(false);
      }
      return;
    }

    if (spec.kind === 'sheet_pull') {
      setSheetBusy(true);
      setSheetDiagnostic(null);
      try {
        const res = await readWorkspaceFromSheetApi();
        onWorkspaceSyncedFromSheet?.({
          units: res.units,
          tasks: res.tasks,
          targets: res.targets,
          logs: res.logs,
          sourceLabel: `Google Sheet (${sheetServerCfg?.spreadsheetTitle || 'Máy chủ'})`,
          syncedAtIso: res.pulledAtIso,
        });
        await onRefreshUsersFromServer?.();
        await loadServerConnectors();
        setSheetDiagnostic({
          ok: true,
          message: `Đã đọc từ Google Sheet: ${res.accountsCount} tài khoản, ${res.units.length} đơn vị, ${res.tasks.length} nhiệm vụ, ${res.targets.length} chỉ tiêu.`,
        });
        onNotify?.(
          `Đã nạp ${res.accountsCount} tài khoản và ${res.tasks.length} nhiệm vụ từ Google Sheet.`
        );
      } catch (err) {
        setSheetDiagnostic({
          ok: false,
          message: formatUserFacingError(
            err,
            'Không thể đọc dữ liệu từ Google Sheet.'
          ),
        });
      } finally {
        setSheetBusy(false);
      }
      return;
    }

    if (spec.kind === 'supabase_sync') {
      const clean = prepareValidatedSupabaseDraft();
      if (!clean) return;
      setSupaBusy(true);
      setSupaDiagnostic(null);
      try {
        const res = await syncSupabaseDataApi(authUser, clean.supabase, {
          units,
          tasks,
          targets,
          logs,
        });
        const next: EditableStorageConfig = {
          ...clean,
          supabase: {
            ...clean.supabase,
            lastSyncAtIso: res.syncedAtIso,
            lastSyncCount: res.totalSynced,
          },
        };
        setDraft(next);
        await handleSaveSupabaseSettings(
          next,
          `Đồng bộ ${res.totalSynced} bản ghi sang Supabase (${res.counts.units} đơn vị, ${res.counts.tasks} nhiệm vụ, ${res.counts.targets} chỉ tiêu, ${res.counts.logs} nhật ký).`
        );
        setSupaDiagnostic({
          ok: true,
          message: `Đồng bộ thành công ${res.totalSynced} bản ghi sang schema "${res.schemaName}" (${res.counts.units} đơn vị, ${res.counts.tasks} nhiệm vụ, ${res.counts.targets} chỉ tiêu, ${res.counts.logs} nhật ký).`,
        });
        onNotify?.(`Đã đồng bộ ${res.totalSynced} bản ghi sang Supabase.`);
      } catch (err) {
        setSupaDiagnostic({
          ok: false,
          message: formatUserFacingError(
            err,
            'Không thể đồng bộ dữ liệu sang Supabase.'
          ),
        });
      } finally {
        setSupaBusy(false);
      }
    }
  };

  if (!isAdmin) {
    return (
      <SectionCard accent="crimson" className="p-8 text-center space-y-2">
        <Lock className="w-8 h-8 text-[#991B1B] mx-auto" aria-hidden="true" />
        <h2 className="text-base font-extrabold text-[#09090B]">
          Phân mục dành riêng cho Quản trị viên hệ thống
        </h2>
        <p className="text-sm text-[#334155] max-w-xl mx-auto">
          Cấu hình kết nối Google Sheet máy chủ và Supabase PostgreSQL được bảo vệ ở tầng Quản trị viên nhằm đảm bảo an toàn tài khoản và khóa truy cập.
        </p>
      </SectionCard>
    );
  }

  const fieldClass = 'w-full px-3 py-2 text-sm input-modern placeholder:text-[#64748B]';
  const draftSupabaseHost = extractUrlHost(draft.supabase.projectUrl);
  const serverSupabaseHost = (envStatus?.supabaseHost ?? '').trim().toLowerCase();
  const supabaseHostMismatch = Boolean(
    draftSupabaseHost && serverSupabaseHost && draftSupabaseHost !== serverSupabaseHost
  );

  return (
    <div className="space-y-6">
      {/* Architecture Summary Card */}
      <SectionCard accent="crimson" className="p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold tracking-tight text-[#09090B]">
              Kiến trúc lưu trữ &amp; Xác thực tài khoản qua Google Sheet
            </h2>
            <p className="text-[13px] text-[#334155] mt-1 leading-relaxed">
              Hệ thống xác thực độc lập hoàn toàn bằng tài khoản – mật khẩu lưu trên trang tính{' '}
              <span className="font-mono font-semibold">{accountsSheetName}</span> của Google Sheet (không sử dụng đăng nhập Google hay Firebase), đồng thời giữ nguyên kho lưu trữ máy chủ an toàn.
            </p>
          </div>
          {actorEmail && (
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#F8FAFC] border border-[#DCE4EE] text-xs font-semibold text-[#334155] shrink-0">
              <ShieldCheck className="w-4 h-4 text-[#166534]" aria-hidden="true" />
              <span>Quản trị đang mở: {actorEmail}</span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {/* Card 1: Google Sheet Server Connector */}
          <div
            className={`p-4 rounded-xl border ${
              sheetServerCfg?.configured
                ? 'bg-[#F0FDF4]/85 border-[#BBF7D0]'
                : 'bg-[#FFFBEB]/85 border-[#FDE68A]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-extrabold text-[#09090B] inline-flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-[#166534]" aria-hidden="true" />
                Google Sheet máy chủ (Tài khoản &amp; Dữ liệu)
              </span>
              <span
                className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                  sheetServerCfg?.configured
                    ? 'bg-white border-[#86EFAC] text-[#166534]'
                    : 'bg-white border-[#F59E0B] text-[#92400E]'
                }`}
              >
                {sheetServerCfg?.configured
                  ? sheetServerCfg.mode === 'apps_script'
                    ? 'Apps Script Web App'
                    : 'Service Account v4'
                  : 'Đang lưu cục bộ máy chủ'}
              </span>
            </div>
            <p className="mt-1.5 text-xs text-[#334155] leading-relaxed">
              Mọi thao tác tạo tài khoản, phê duyệt, gán nhiều vai trò, khóa/mở khóa và dữ liệu công việc đều có thể đồng bộ 2 chiều về Google Sheet mà không cần popup OAuth.
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold text-[#475569]">
              <span>
                Đồng bộ gần nhất:{' '}
                {formatDateTimeVi(
                  sheetServerCfg?.lastSyncAtIso || sheetsDriveLastSyncedAtIso
                )}
              </span>
              {sheetsDriveDirtyCount > 0 && (
                <span className="text-[#92400E]">
                  · {sheetsDriveDirtyCount} thay đổi cục bộ chưa đẩy Sheet
                </span>
              )}
              {sheetsDriveLastSourceLabel && <span>· {sheetsDriveLastSourceLabel}</span>}
            </div>
          </div>

          {/* Card 2: Supabase PostgreSQL */}
          <div
            className={`p-4 rounded-xl border ${
              envStatus?.supabaseConfigured
                ? 'bg-[#EFF6FF]/85 border-[#BFDBFE]'
                : 'bg-[#F8FAFC] border-[#CBD5E1]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-extrabold text-[#09090B] inline-flex items-center gap-2">
                <Database className="w-4 h-4 text-[#1E40AF]" aria-hidden="true" />
                Supabase PostgreSQL
              </span>
              <span
                className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                  envStatus?.supabaseConfigured
                    ? 'bg-white border-[#93C5FD] text-[#1E40AF]'
                    : 'bg-white border-[#CBD5E1] text-[#475569]'
                }`}
              >
                {envStatus?.supabaseConfigured ? 'Sẵn sàng trên máy chủ' : 'Tùy chọn dự phòng'}
              </span>
            </div>
            <p className="mt-1.5 text-xs text-[#334155] leading-relaxed">
              Sao lưu &amp; đối chiếu 4 bảng chuẩn hóa (<code>units</code>, <code>tasks</code>,{' '}
              <code>targets</code>, <code>activity_logs</code>) qua khóa bí mật máy chủ.
            </p>
            <div className="mt-2.5 text-[11px] font-semibold text-[#475569]">
              Lần đồng bộ gần nhất: {formatDateTimeVi(draft.supabase.lastSyncAtIso)} (
              {draft.supabase.lastSyncCount || 0} bản ghi)
            </div>
          </div>
        </div>
      </SectionCard>

      {panelError && (
        <div
          role="alert"
          className="px-4 py-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[13px] font-semibold text-[#991B1B] flex items-start gap-2.5"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{panelError}</span>
        </div>
      )}

      {/* SECTION 1: GOOGLE SHEET SERVER CONNECTOR */}
      <SectionCard accent="green">
        <div className="px-6 py-4 glass-section-header flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-base font-extrabold tracking-tight text-[#09090B]">
                1. Kết nối Google Sheet máy chủ (Tài khoản &amp; Dữ liệu — 0 OAuth)
              </h2>
              <span
                className={`px-2.5 py-0.5 rounded-lg border text-xs font-bold ${
                  sheetServerCfg?.configured
                    ? 'bg-[#F0FDF4] border-[#B8E9C8] text-[#166534]'
                    : 'bg-[#FFFBEB] border-[#F6D28B] text-[#B45309]'
                }`}
              >
                {sheetServerCfg?.configured ? 'Đã kết nối Google Sheet' : 'Chưa gắn Google Sheet'}
              </span>
            </div>
            <p className="text-[13px] font-medium text-[#334155]">
              Máy chủ đọc/ghi trực tiếp trang tính <code className="font-mono font-semibold">{accountsSheetName}</code> và 4 trang dữ liệu bằng Apps Script Web App hoặc Service Account JSON.
            </p>
          </div>

          <button
            type="button"
            disabled={sheetLoading || sheetBusy}
            onClick={() => void loadServerConnectors()}
            className="btn-3d-secondary btn-3d-sm gap-1.5 px-3 py-1.5 text-xs shrink-0 self-start lg:self-auto"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${sheetLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Tải lại trạng thái</span>
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Connector Mode Tabs */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setSheetMode('apps_script')}
              className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                sheetMode === 'apps_script'
                  ? 'border-[#166534] bg-[#F0FDF4] shadow-sm'
                  : 'border-[#DCE4EE] bg-white hover:bg-[#F8FAFC]'
              }`}
            >
              <div className="text-sm font-extrabold text-[#09090B]">
                Phương án A: Google Apps Script Web App (Khuyên dùng)
              </div>
              <p className="text-xs text-[#334155] mt-1 leading-relaxed">
                Gắn script trực tiếp vào bảng tính Google Sheet đang có (không cần Google Cloud Project hay file JSON).
              </p>
            </button>

            <button
              type="button"
              onClick={() => setSheetMode('service_account')}
              className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                sheetMode === 'service_account'
                  ? 'border-[#1E40AF] bg-[#EFF6FF] shadow-sm'
                  : 'border-[#DCE4EE] bg-white hover:bg-[#F8FAFC]'
              }`}
            >
              <div className="text-sm font-extrabold text-[#09090B]">
                Phương án B: Google Service Account JSON (Sheets API v4)
              </div>
              <p className="text-xs text-[#334155] mt-1 leading-relaxed">
                Sử dụng khóa JSON của tài khoản dịch vụ Google Cloud đã chia sẻ quyền Biên tập cho Google Sheet.
              </p>
            </button>
          </div>

          {sheetMode === 'apps_script' ? (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
              <div className="md:col-span-7">
                <label
                  htmlFor="sheet-apps-script-url"
                  className="block text-[13px] font-bold text-[#09090B] mb-1"
                >
                  URL triển khai Google Apps Script Web App (/exec) *
                </label>
                <input
                  id="sheet-apps-script-url"
                  type="url"
                  value={appsScriptUrl}
                  onChange={(e) => setAppsScriptUrl(e.target.value)}
                  placeholder="https://script.google.com/macros/s/.../exec"
                  className={`${fieldClass} font-mono`}
                />
              </div>

              <div className="md:col-span-5">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label
                    htmlFor="sheet-apps-script-secret"
                    className="block text-[13px] font-bold text-[#09090B]"
                  >
                    Mã bảo mật Apps Script (nếu có)
                  </label>
                  {sheetServerCfg?.hasAppsScriptSecret && (
                    <span className="text-[11px] font-bold text-[#166534]">Đã lưu trên máy chủ</span>
                  )}
                </div>
                <input
                  id="sheet-apps-script-secret"
                  type="password"
                  value={appsScriptSecret}
                  onChange={(e) => {
                    setAppsScriptSecret(e.target.value);
                    if (e.target.value) setClearAppsScriptSecret(false);
                  }}
                  placeholder={
                    sheetServerCfg?.hasAppsScriptSecret
                      ? '•••••••• (để trống nếu giữ nguyên)'
                      : 'Nhập APP_SECRET khớp Code.gs (tùy chọn)'
                  }
                  className={`${fieldClass} font-mono`}
                />
                {sheetServerCfg?.hasAppsScriptSecret && (
                  <label className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-[#475569] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={clearAppsScriptSecret}
                      onChange={(e) => setClearAppsScriptSecret(e.target.checked)}
                      className="w-3.5 h-3.5 accent-[#991B1B]"
                    />
                    <span>Xóa mã bảo mật đã lưu</span>
                  </label>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="sheet-sa-spreadsheet-id"
                    className="block text-[13px] font-bold text-[#09090B] mb-1"
                  >
                    Spreadsheet ID hoặc liên kết Google Sheet *
                  </label>
                  <input
                    id="sheet-sa-spreadsheet-id"
                    type="text"
                    value={spreadsheetIdInput}
                    onChange={(e) => setSpreadsheetIdInput(e.target.value)}
                    placeholder="Dán link https://docs.google.com/spreadsheets/d/... hoặc ID"
                    className={`${fieldClass} font-mono`}
                  />
                </div>
                <div>
                  <label
                    htmlFor="sheet-sa-title"
                    className="block text-[13px] font-bold text-[#09090B] mb-1"
                  >
                    Tên gợi nhớ bảng tính (tùy chọn)
                  </label>
                  <input
                    id="sheet-sa-title"
                    type="text"
                    value={spreadsheetTitleInput}
                    onChange={(e) => setSpreadsheetTitleInput(e.target.value)}
                    placeholder="VD: Theo dõi nhiệm vụ & Tài khoản Hướng Lập"
                    className={fieldClass}
                  />
                </div>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                  <label
                    htmlFor="sheet-sa-json"
                    className="block text-[13px] font-bold text-[#09090B]"
                  >
                    Google Service Account JSON Key *
                  </label>
                  {sheetServerCfg?.hasServiceAccountJson && (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-[#166534]">
                      <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                      Đã lưu: {sheetServerCfg.serviceAccountEmailHint || 'Service Account'}
                    </span>
                  )}
                </div>
                <textarea
                  id="sheet-sa-json"
                  rows={4}
                  value={serviceAccountJsonInput}
                  onChange={(e) => {
                    setServiceAccountJsonInput(e.target.value);
                    if (e.target.value) setClearServiceAccountJson(false);
                  }}
                  placeholder={
                    sheetServerCfg?.hasServiceAccountJson
                      ? 'Đã lưu khóa JSON an toàn trên máy chủ. Dán JSON mới vào đây chỉ khi bạn muốn thay đổi.'
                      : '{"type":"service_account","client_email":"...","private_key":"-----BEGIN PRIVATE KEY-----..."}'
                  }
                  className={`${fieldClass} font-mono text-xs`}
                />
                {sheetServerCfg?.hasServiceAccountJson && (
                  <label className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-[#475569] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={clearServiceAccountJson}
                      onChange={(e) => setClearServiceAccountJson(e.target.checked)}
                      className="w-3.5 h-3.5 accent-[#991B1B]"
                    />
                    <span>Xóa JSON tài khoản dịch vụ đang lưu</span>
                  </label>
                )}
              </div>
            </div>
          )}

          {/* 5 Sheet Tab Names */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <div>
              <label
                htmlFor="sheet-tab-accounts"
                className="block text-xs font-bold text-[#09090B] mb-1"
              >
                Trang Tài khoản *
              </label>
              <input
                id="sheet-tab-accounts"
                type="text"
                value={accountsSheetName}
                onChange={(e) => setAccountsSheetName(e.target.value)}
                className={`${fieldClass} font-mono text-xs`}
              />
            </div>
            <div>
              <label
                htmlFor="sheet-tab-units"
                className="block text-xs font-bold text-[#09090B] mb-1"
              >
                Trang Đơn vị *
              </label>
              <input
                id="sheet-tab-units"
                type="text"
                value={unitsSheetName}
                onChange={(e) => setUnitsSheetName(e.target.value)}
                className={`${fieldClass} font-mono text-xs`}
              />
            </div>
            <div>
              <label
                htmlFor="sheet-tab-tasks"
                className="block text-xs font-bold text-[#09090B] mb-1"
              >
                Trang Nhiệm vụ *
              </label>
              <input
                id="sheet-tab-tasks"
                type="text"
                value={tasksSheetName}
                onChange={(e) => setTasksSheetName(e.target.value)}
                className={`${fieldClass} font-mono text-xs`}
              />
            </div>
            <div>
              <label
                htmlFor="sheet-tab-targets"
                className="block text-xs font-bold text-[#09090B] mb-1"
              >
                Trang Chỉ tiêu *
              </label>
              <input
                id="sheet-tab-targets"
                type="text"
                value={targetsSheetName}
                onChange={(e) => setTargetsSheetName(e.target.value)}
                className={`${fieldClass} font-mono text-xs`}
              />
            </div>
            <div>
              <label
                htmlFor="sheet-tab-logs"
                className="block text-xs font-bold text-[#09090B] mb-1"
              >
                Trang Nhật ký *
              </label>
              <input
                id="sheet-tab-logs"
                type="text"
                value={logsSheetName}
                onChange={(e) => setLogsSheetName(e.target.value)}
                className={`${fieldClass} font-mono text-xs`}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={sheetBusy}
              onClick={() => void handleSaveSheetConfig()}
              className="btn-3d-secondary gap-2 px-4 py-2 text-sm"
            >
              <Save className="w-4 h-4" aria-hidden="true" />
              <span>{sheetBusy ? 'Đang lưu…' : 'Lưu cấu hình Sheet'}</span>
            </button>

            <button
              type="button"
              disabled={sheetBusy}
              onClick={() => void handleTestSheetConnection()}
              className="btn-3d-secondary gap-2 px-4 py-2 text-sm"
            >
              <Table2 className="w-4 h-4" aria-hidden="true" />
              <span>Kiểm tra kết nối</span>
            </button>

            <button
              type="button"
              disabled={sheetBusy || !sheetServerCfg?.configured}
              onClick={() => setPendingConfirm({ kind: 'sheet_pull' })}
              className="btn-3d-secondary gap-2 px-4 py-2 text-sm disabled:opacity-50"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              <span>Đọc toàn bộ từ Sheet</span>
            </button>

            <button
              type="button"
              disabled={sheetBusy || !sheetServerCfg?.configured}
              onClick={() => setPendingConfirm({ kind: 'sheet_push' })}
              className="btn-3d-primary gap-2 px-4 py-2 text-sm disabled:opacity-50"
            >
              <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
              <span>Đẩy toàn bộ lên Sheet</span>
            </button>
          </div>

          {sheetDiagnostic && (
            <div
              role="status"
              className={`p-3.5 rounded-xl border text-[13px] font-medium space-y-2 ${
                sheetDiagnostic.ok
                  ? 'bg-[#F0FDF4] border-[#B8E9C8] text-[#166534]'
                  : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
              }`}
            >
              <div className="flex items-start gap-2">
                {sheetDiagnostic.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <span>{sheetDiagnostic.message}</span>
              </div>
              {sheetDiagnostic.tabs && sheetDiagnostic.tabs.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {sheetDiagnostic.tabs.map((tab) => (
                    <span
                      key={tab}
                      className="px-2 py-0.5 rounded-md bg-white/90 border border-[#CBD5E1] text-xs font-mono text-[#09090B]"
                    >
                      {tab}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Apps Script Guide + Copyable Code.gs */}
          <div className="border border-[#DCE4EE] rounded-xl bg-[#F8FAFC] overflow-hidden">
            <button
              type="button"
              aria-expanded={openGuides.sheet}
              onClick={() => setOpenGuides((prev) => ({ ...prev, sheet: !prev.sheet }))}
              className="w-full px-4 py-3 flex items-center justify-between text-left text-sm font-bold text-[#09090B] hover:bg-[#F1F5F9] transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#166534]" aria-hidden="true" />
                Hướng dẫn cài đặt Google Apps Script cho bảng tính Google Sheet (4 bước)
              </span>
              {openGuides.sheet ? (
                <ChevronUp className="w-4 h-4 text-[#475569]" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-4 h-4 text-[#475569]" aria-hidden="true" />
              )}
            </button>

            {openGuides.sheet && (
              <div className="px-4 pb-4 pt-2 border-t border-[#DCE4EE] text-[13px] text-[#1E293B] space-y-3">
                <ol className="list-decimal list-inside space-y-1.5 leading-relaxed">
                  <li>
                    Mở tệp Google Sheet quản lý của Đảng ủy → vào menu{' '}
                    <strong>Tiện ích mở rộng (Extensions) → Apps Script</strong>.
                  </li>
                  <li>
                    Xóa mã mặc định, sao chép toàn bộ đoạn mã <code>Code.gs</code> bên dưới dán vào (có thể đặt thêm <code>APP_SECRET</code> tùy chọn).
                  </li>
                  <li>
                    Chọn <strong>Triển khai (Deploy) → Triển khai mới (New deployment) → Ứng dụng web (Web app)</strong>, thiết lập: Thực thi dưới quyền <em>Tôi (Me)</em> và Quyền truy cập <em>Bất kỳ ai (Anyone)</em>.
                  </li>
                  <li>
                    Dán URL <code>https://script.google.com/macros/s/.../exec</code> vào ô bên trên → bấm <strong>Lưu cấu hình Sheet</strong> → bấm <strong>Kiểm tra kết nối</strong> → bấm <strong>Đẩy toàn bộ lên Sheet</strong> để khởi tạo 5 trang tính.
                  </li>
                </ol>

                {appsScriptTemplate && (
                  <div className="rounded-lg border border-[#CBD5E1] bg-white overflow-hidden">
                    <div className="px-3 py-2 bg-[#F1F5F9] border-b border-[#CBD5E1] flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#09090B]">
                        Mã Google Apps Script mẫu (Code.gs)
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void copyText('code-gs', appsScriptTemplate, 'mã Apps Script (Code.gs)')
                        }
                        className="inline-flex items-center gap-1 text-xs font-bold text-[#166534] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {copiedKey === 'code-gs' ? (
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        {copiedKey === 'code-gs' ? 'Đã sao chép Code.gs' : 'Sao chép Code.gs'}
                      </button>
                    </div>
                    <pre className="p-3 text-xs font-mono text-[#0F172A] overflow-x-auto max-h-72 leading-relaxed">
                      {appsScriptTemplate}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </SectionCard>

      {/* SECTION 2: SUPABASE POSTGRESQL */}
      <SectionCard accent="blue">
        <div className="px-6 py-4 glass-section-header flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-base font-extrabold tracking-tight text-[#09090B]">
                2. Supabase PostgreSQL — Cơ sở dữ liệu quan hệ &amp; đối chiếu
              </h2>
              <label className="inline-flex items-center gap-2 text-xs font-bold text-[#09090B] cursor-pointer px-2.5 py-1 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1]">
                <input
                  type="checkbox"
                  checked={draft.supabase.enabled}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      supabase: { ...prev.supabase, enabled: e.target.checked },
                    }))
                  }
                  className="w-4 h-4 accent-[#991B1B] rounded"
                />
                <span>Kích hoạt đồng bộ Supabase</span>
              </label>
            </div>
            <p className="text-[13px] font-medium text-[#334155]">
              Đồng bộ chuẩn hóa sang 4 bảng PostgreSQL qua <code>SUPABASE_SERVICE_ROLE_KEY</code> trên máy chủ (bảo vệ bằng RLS).
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`px-2.5 py-1 rounded-lg border text-xs font-bold ${
                envStatus?.supabaseConfigured
                  ? 'bg-[#F0FDF4] border-[#B8E9C8] text-[#166534]'
                  : 'bg-[#FFFBEB] border-[#F6D28B] text-[#B45309]'
              }`}
            >
              {envStatus?.supabaseConfigured
                ? `Máy chủ sẵn sàng (${envStatus.supabaseHost})`
                : envStatus
                  ? `Thiếu biến: ${envStatus.supabaseMissingKeys.join(', ')}`
                  : 'Chưa kiểm tra biến máy chủ'}
            </span>
            {isCloudActive && (
              <button
                type="button"
                disabled={envLoading}
                onClick={() => void loadServerConnectors()}
                aria-label="Kiểm tra lại biến môi trường máy chủ Supabase"
                className="p-2 rounded-lg border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-[#334155] cursor-pointer"
              >
                <RefreshCw
                  className={`w-4 h-4 ${envLoading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              </button>
            )}
          </div>
        </div>

        <div className="p-6 space-y-5">
          {/* Supabase Account / Project Switcher Bar */}
          <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#DCE4EE] flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="text-xs space-y-0.5 min-w-0">
              <div className="font-bold text-[#09090B]">
                Dự án / Tài khoản Supabase:{' '}
                <span className="font-mono text-[#1E40AF]">
                  {draft.supabase.accountLabel ||
                    draftSupabaseHost ||
                    serverSupabaseHost ||
                    'Chưa gắn dự án Supabase'}
                </span>
              </div>
              <p className="text-[#475569]">
                Bạn có thể sửa Project URL, tên schema/bảng hoặc chuyển sang một tài khoản/dự án Supabase khác bất kỳ lúc nào (khóa bí mật <code>service_role</code> luôn quản lý tại Secrets máy chủ).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {serverSupabaseHost && draftSupabaseHost !== serverSupabaseHost && (
                <button
                  type="button"
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      supabase: {
                        ...prev.supabase,
                        projectUrl: `https://${serverSupabaseHost}`,
                      },
                    }))
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-xs font-bold text-[#1E40AF] cursor-pointer whitespace-nowrap"
                >
                  Dùng URL máy chủ
                </button>
              )}
              {(draft.supabase.projectUrl || draft.supabase.accountLabel) && (
                <button
                  type="button"
                  disabled={supaBusy}
                  onClick={handleResetSupabaseLink}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#CBD5E1] bg-white hover:bg-[#F1F5F9] text-xs font-bold text-[#334155] cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  Đổi tài khoản / dự án khác
                </button>
              )}
            </div>
          </div>

          {supabaseHostMismatch && (
            <div className="p-3.5 rounded-xl bg-[#FFFBEB] border border-[#F6D28B] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[#78350F]">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-[#B45309] shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  Project URL mới (<code className="font-mono font-bold">{draftSupabaseHost}</code>) đang khác với máy chủ (<code className="font-mono font-bold">{serverSupabaseHost}</code>). Sau khi lưu cấu hình, hãy cập nhật <code>SUPABASE_URL</code> và <code>SUPABASE_SERVICE_ROLE_KEY</code> trong Secrets máy chủ cho khớp tài khoản Supabase mới.
                </span>
              </div>
              <button
                type="button"
                onClick={() =>
                  void copyText(
                    'env-supa-mismatch',
                    envSnippet,
                    'mẫu biến môi trường Supabase mới'
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#F6D28B] bg-white hover:bg-[#FEF3C7] font-bold text-[#92400E] cursor-pointer whitespace-nowrap shrink-0"
              >
                {copiedKey === 'env-supa-mismatch' ? (
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {copiedKey === 'env-supa-mismatch' ? 'Đã chép .env' : 'Chép mẫu .env'}
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div className="md:col-span-5">
              <label htmlFor="supa-url" className="block text-[13px] font-bold text-[#09090B] mb-1">
                Project URL Supabase (phải khớp SUPABASE_URL trên máy chủ)
              </label>
              <input
                id="supa-url"
                type="url"
                value={draft.supabase.projectUrl}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    supabase: { ...prev.supabase, projectUrl: e.target.value },
                  }))
                }
                placeholder={
                  envStatus?.supabaseHost
                    ? `https://${envStatus.supabaseHost}`
                    : 'VD: https://xyzcompany.supabase.co'
                }
                className={`${fieldClass} font-mono`}
              />
              {fieldErrors.supabaseProjectUrl && (
                <p className="mt-1 text-xs font-semibold text-[#991B1B]">
                  {fieldErrors.supabaseProjectUrl}
                </p>
              )}
            </div>

            <div className="md:col-span-4">
              <label
                htmlFor="supa-account-label"
                className="block text-[13px] font-bold text-[#09090B] mb-1"
              >
                Nhãn tài khoản / dự án (tùy chọn)
              </label>
              <input
                id="supa-account-label"
                type="text"
                value={draft.supabase.accountLabel ?? ''}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    supabase: { ...prev.supabase, accountLabel: e.target.value },
                  }))
                }
                placeholder="VD: Tài khoản Văn phòng Đảng ủy - Dự án chính"
                className={fieldClass}
              />
              {fieldErrors.supabaseAccountLabel && (
                <p className="mt-1 text-xs font-semibold text-[#991B1B]">
                  {fieldErrors.supabaseAccountLabel}
                </p>
              )}
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="supa-schema"
                className="block text-[13px] font-bold text-[#09090B] mb-1"
              >
                Schema SQL *
              </label>
              <input
                id="supa-schema"
                type="text"
                value={draft.supabase.schemaName}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    supabase: { ...prev.supabase, schemaName: e.target.value },
                  }))
                }
                className={`${fieldClass} font-mono`}
              />
              {fieldErrors.supabaseSchemaName && (
                <p className="mt-1 text-xs font-semibold text-[#991B1B]">
                  {fieldErrors.supabaseSchemaName}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label
                htmlFor="supa-units-table"
                className="block text-[13px] font-bold text-[#09090B] mb-1"
              >
                Bảng Đơn vị *
              </label>
              <input
                id="supa-units-table"
                type="text"
                value={draft.supabase.unitsTable}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    supabase: { ...prev.supabase, unitsTable: e.target.value },
                  }))
                }
                className={`${fieldClass} font-mono`}
              />
              {fieldErrors.supabaseUnitsTable && (
                <p className="mt-1 text-xs font-semibold text-[#991B1B]">
                  {fieldErrors.supabaseUnitsTable}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="supa-tasks-table"
                className="block text-[13px] font-bold text-[#09090B] mb-1"
              >
                Bảng Nhiệm vụ *
              </label>
              <input
                id="supa-tasks-table"
                type="text"
                value={draft.supabase.tasksTable}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    supabase: { ...prev.supabase, tasksTable: e.target.value },
                  }))
                }
                className={`${fieldClass} font-mono`}
              />
              {fieldErrors.supabaseTasksTable && (
                <p className="mt-1 text-xs font-semibold text-[#991B1B]">
                  {fieldErrors.supabaseTasksTable}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="supa-targets-table"
                className="block text-[13px] font-bold text-[#09090B] mb-1"
              >
                Bảng Chỉ tiêu *
              </label>
              <input
                id="supa-targets-table"
                type="text"
                value={draft.supabase.targetsTable}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    supabase: { ...prev.supabase, targetsTable: e.target.value },
                  }))
                }
                className={`${fieldClass} font-mono`}
              />
              {fieldErrors.supabaseTargetsTable && (
                <p className="mt-1 text-xs font-semibold text-[#991B1B]">
                  {fieldErrors.supabaseTargetsTable}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="supa-logs-table"
                className="block text-[13px] font-bold text-[#09090B] mb-1"
              >
                Bảng Nhật ký *
              </label>
              <input
                id="supa-logs-table"
                type="text"
                value={draft.supabase.logsTable}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    supabase: { ...prev.supabase, logsTable: e.target.value },
                  }))
                }
                className={`${fieldClass} font-mono`}
              />
              {fieldErrors.supabaseLogsTable && (
                <p className="mt-1 text-xs font-semibold text-[#991B1B]">
                  {fieldErrors.supabaseLogsTable}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={saving || supaBusy}
              onClick={() => void handleSaveSupabaseSettings()}
              className="btn-3d-secondary gap-2 px-4 py-2 text-sm"
            >
              <Save className="w-4 h-4" aria-hidden="true" />
              <span>{saving ? 'Đang lưu…' : 'Lưu cấu hình'}</span>
            </button>

            <button
              type="button"
              disabled={supaBusy || !isCloudActive}
              onClick={() => void handleTestSupabase()}
              className="btn-3d-secondary gap-2 px-4 py-2 text-sm disabled:opacity-50"
            >
              <Table2 className="w-4 h-4" aria-hidden="true" />
              <span>{supaBusy ? 'Đang kiểm tra…' : 'Kiểm tra bảng & kết nối'}</span>
            </button>

            <button
              type="button"
              disabled={supaBusy || !isCloudActive}
              onClick={() => setPendingConfirm({ kind: 'supabase_sync' })}
              className="btn-3d-primary gap-2 px-4 py-2 text-sm disabled:opacity-50"
            >
              <Database className="w-4 h-4" aria-hidden="true" />
              <span>Đồng bộ sang Supabase</span>
            </button>
          </div>

          {supaDiagnostic && (
            <div
              role="status"
              className={`p-3.5 rounded-xl border text-[13px] font-medium space-y-2 ${
                supaDiagnostic.ok
                  ? 'bg-[#F0FDF4] border-[#B8E9C8] text-[#166534]'
                  : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
              }`}
            >
              <div className="flex items-start gap-2">
                {supaDiagnostic.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <span>{supaDiagnostic.message}</span>
              </div>
              {supaDiagnostic.tableResults && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 pt-1">
                  {supaDiagnostic.tableResults.map((tbl) => (
                    <div
                      key={tbl.tableName}
                      className="px-2.5 py-1.5 rounded-lg bg-white/90 border border-[#CBD5E1] text-xs font-mono text-[#09090B] flex items-center justify-between gap-2"
                    >
                      <span>{tbl.tableName}</span>
                      <span
                        className={
                          tbl.exists ? 'font-bold text-[#166534]' : 'font-bold text-[#B91C1C]'
                        }
                      >
                        {tbl.exists ? `${tbl.count ?? 0} dòng` : 'Chưa tạo'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Supabase Step-by-step Guide + SQL DDL */}
          <div className="border border-[#DCE4EE] rounded-xl bg-[#F8FAFC] overflow-hidden">
            <button
              type="button"
              aria-expanded={openGuides.supabase}
              onClick={() => setOpenGuides((prev) => ({ ...prev, supabase: !prev.supabase }))}
              className="w-full px-4 py-3 flex items-center justify-between text-left text-sm font-bold text-[#09090B] hover:bg-[#F1F5F9] transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#991B1B]" aria-hidden="true" />
                Hướng dẫn cài đặt Supabase &amp; Mã SQL khởi tạo 4 bảng (4 bước)
              </span>
              {openGuides.supabase ? (
                <ChevronUp className="w-4 h-4 text-[#475569]" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-4 h-4 text-[#475569]" aria-hidden="true" />
              )}
            </button>

            {openGuides.supabase && (
              <div className="px-4 pb-4 pt-2 border-t border-[#DCE4EE] text-[13px] text-[#1E293B] space-y-3">
                <ol className="list-decimal list-inside space-y-1.5 leading-relaxed">
                  <li>
                    Mở dự án trên Supabase Dashboard → vào{' '}
                    <strong>Project Settings → Data API &amp; API Keys</strong> để lấy{' '}
                    <code>Project URL</code> và khóa <code>service_role</code> (secret).
                  </li>
                  <li>
                    Vào <strong>SQL Editor</strong> trên Supabase, sao chép toàn bộ đoạn lệnh SQL khởi tạo 4 bảng bên dưới và bấm <strong>Run</strong>.
                  </li>
                  <li>
                    Khai báo <code>SUPABASE_URL</code> và <code>SUPABASE_SERVICE_ROLE_KEY</code> trong phần <strong>Secrets / .env</strong> máy chủ.
                  </li>
                  <li>
                    Bấm <strong>Kiểm tra bảng &amp; kết nối</strong> để xác nhận 4 bảng đã sẵn sàng, sau đó bấm <strong>Đồng bộ sang Supabase</strong>.
                  </li>
                </ol>

                <div className="rounded-lg border border-[#CBD5E1] bg-white overflow-hidden">
                  <div className="px-3 py-2 bg-[#F1F5F9] border-b border-[#CBD5E1] flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#09090B]">
                      SQL khởi tạo bảng PostgreSQL (Supabase SQL Editor)
                    </span>
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() =>
                          void copyText('env-supa', envSnippet, 'mẫu biến môi trường')
                        }
                        className="inline-flex items-center gap-1 text-xs font-bold text-[#1E40AF] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {copiedKey === 'env-supa' ? (
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        {copiedKey === 'env-supa' ? 'Đã chép .env' : 'Chép mẫu .env'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void copyText('sql', supabaseSql, 'mã SQL Supabase')}
                        className="inline-flex items-center gap-1 text-xs font-bold text-[#991B1B] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {copiedKey === 'sql' ? (
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        {copiedKey === 'sql' ? 'Đã sao chép SQL' : 'Sao chép SQL'}
                      </button>
                    </div>
                  </div>
                  <pre className="p-3 text-xs font-mono text-[#0F172A] overflow-x-auto max-h-72 leading-relaxed">
                    {supabaseSql}
                  </pre>
                </div>
              </div>
            )}
          </div>
        </div>
      </SectionCard>

      {pendingConfirm && (
        <StorageConfirmModal
          spec={pendingConfirm}
          draft={draft}
          sheetServerCfg={sheetServerCfg}
          counts={{
            units: units.length,
            tasks: tasks.length,
            targets: targets.length,
            logs: logs.length,
          }}
          onCancel={() => setPendingConfirm(null)}
          onConfirm={() => void executeConfirmedAction(pendingConfirm)}
        />
      )}
    </div>
  );
}

function StorageConfirmModal({
  spec,
  draft,
  sheetServerCfg,
  counts,
  onCancel,
  onConfirm,
}: {
  spec: ConfirmActionSpec;
  draft: EditableStorageConfig;
  sheetServerCfg: SafeSheetBackendConfig | null;
  counts: { units: number; tasks: number; targets: number; logs: number };
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const details = (() => {
    switch (spec.kind) {
      case 'sheet_push':
        return {
          title: 'Xác nhận đẩy toàn bộ dữ liệu lên Google Sheet',
          body: `Hệ thống sẽ ghi danh sách tài khoản phân quyền cùng ${counts.units} đơn vị, ${counts.tasks} nhiệm vụ, ${counts.targets} chỉ tiêu và ${Math.min(
            counts.logs,
            500
          )} nhật ký lên Google Sheet (${
            sheetServerCfg?.spreadsheetTitle || 'kết nối máy chủ hiện tại'
          }).`,
          confirmLabel: 'Xác nhận đẩy lên Sheet',
        };
      case 'sheet_pull':
        return {
          title: 'Xác nhận đọc toàn bộ dữ liệu từ Google Sheet',
          body: 'Hệ thống sẽ đọc danh sách tài khoản, đơn vị, nhiệm vụ, chỉ tiêu và nhật ký mới nhất từ Google Sheet vào máy chủ và phiên làm việc hiện tại.',
          confirmLabel: 'Xác nhận đọc từ Sheet',
        };
      case 'supabase_sync':
        return {
          title: 'Xác nhận đồng bộ dữ liệu sang Supabase PostgreSQL',
          body: `Thao tác này sẽ ghi/cập nhật (upsert) ${counts.units} đơn vị, ${counts.tasks} nhiệm vụ, ${counts.targets} chỉ tiêu và ${counts.logs} nhật ký vào dự án ${
            draft.supabase.accountLabel || draft.supabase.projectUrl || 'Supabase đã cấu hình'
          }, schema "${draft.supabase.schemaName}".`,
          confirmLabel: 'Xác nhận đồng bộ Supabase',
        };
    }
  })();

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-[#09090B]/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="storage-confirm-title"
    >
      <div className="fixed inset-0" onClick={onCancel} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-md max-h-[90dvh] flex flex-col modal-panel rounded-t-3xl sm:rounded-[1.125rem] mobile-sheet-enter sm:animate-none overflow-hidden">
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0" aria-hidden="true">
          <span className="w-10 h-1 rounded-full bg-[#CBD5E1]" />
        </div>
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-[#D8E0EA] bg-white/75 flex items-center justify-between gap-3 shrink-0">
          <h3
            id="storage-confirm-title"
            className="text-base font-extrabold tracking-tight text-[#09090B] leading-snug"
          >
            {details.title}
          </h3>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Đóng hộp thoại xác nhận"
            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center text-[#334155] hover:text-[#09090B] hover:bg-[#E2E8F0] rounded-xl cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-6 overflow-y-auto modern-scroll">
          <p className="text-sm text-[#1E293B] leading-relaxed break-words">{details.body}</p>
        </div>

        <div className="px-4 sm:px-6 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:py-4 border-t border-[#E2E8F0] bg-white/85 backdrop-blur-md grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2.5 sm:gap-3 shrink-0">
          <button
            type="button"
            onClick={onCancel}
            className="btn-3d-secondary min-h-[44px] sm:min-h-0 px-4 py-2 text-sm"
          >
            Hủy bỏ
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="btn-3d-primary min-h-[44px] sm:min-h-0 px-4 py-2 text-sm"
          >
            {details.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
