import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  DatabaseBackup,
  ExternalLink,
  FileSpreadsheet,
  FolderOpen,
  KeyRound,
  Loader2,
  Lock,
  LockOpen,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type {
  BackupScheduleFrequency,
  SafeCentralStorageConfig,
  UnifiedStorageSetupStep,
} from '../../types/centralStorage';
import type { PublicDriveDefaultConfig } from '../../utils/publicDriveLogic';
import { buildBootstrapEnvSnippet } from '../../utils/systemConfigCodec';
import {
  flushAutoSyncNowApi,
  hydrateCentralFromSystemConfigApi,
  setupUnifiedStorageOnceApi,
  unlockCentralStorageApi,
  createCentralBackupApi,
} from '../../services/centralStorageClient';
import { fetchPublicDriveConfigApi } from '../../services/publicDriveClient';
import { formatUserFacingError } from '../../utils/errorFormat';
import { formatTimestampVi, getConnectionStatusMeta } from './StorageUtils';

interface UnifiedStorageSetupCardProps {
  config: SafeCentralStorageConfig | null;
  publicDriveConfig: PublicDriveDefaultConfig | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onPublicDriveConfigUpdated?: (next: PublicDriveDefaultConfig) => void;
  onNotify?: (message: string) => void;
}

const BACKUP_SCHEDULE_LABELS: Record<BackupScheduleFrequency, string> = {
  manual: 'Thủ công',
  daily: 'Hằng ngày (tự động)',
  weekly: 'Hằng tuần (tự động)',
  monthly: 'Hằng tháng (tự động)',
};

export function UnifiedStorageSetupCard({
  config,
  publicDriveConfig,
  loading,
  onRefresh,
  onPublicDriveConfigUpdated,
  onNotify,
}: UnifiedStorageSetupCardProps) {
  const isLocked = Boolean(config?.configLocked);

  const [sheetsMode, setSheetsMode] = useState<'apps_script' | 'service_account'>(
    config?.sheetsMode === 'service_account' ? 'service_account' : 'apps_script'
  );
  const [spreadsheetId, setSpreadsheetId] = useState(config?.spreadsheetId || '');
  const [spreadsheetName, setSpreadsheetName] = useState(
    config?.spreadsheetName || 'DATABASE_CENTRAL_SYSTEM'
  );
  const [appsScriptUrl, setAppsScriptUrl] = useState(config?.appsScriptUrl || '');
  const [appsScriptSecret, setAppsScriptSecret] = useState('');
  const [serviceAccountJson, setServiceAccountJson] = useState('');

  const [driveMode, setDriveMode] = useState<'auto_create' | 'paste_link' | 'keep_existing'>(
    publicDriveConfig?.enabled ? 'keep_existing' : 'auto_create'
  );
  const [publicFolderLink, setPublicFolderLink] = useState(
    publicDriveConfig?.rootFolderUrl || config?.rootFolderUrl || ''
  );
  const [rootFolderName, setRootFolderName] = useState(
    publicDriveConfig?.rootFolderName || config?.rootFolderName || 'HuongLap_LuuTru'
  );
  const [docsFolderName, setDocsFolderName] = useState(
    publicDriveConfig?.docsFolderName || 'Van_ban_nguon'
  );
  const [backupsFolderName, setBackupsFolderName] = useState(
    publicDriveConfig?.backupsFolderName || 'Sao_luu_JSON'
  );
  const [autoArchiveAiDocs, setAutoArchiveAiDocs] = useState(
    publicDriveConfig?.autoArchiveAiDocs !== false
  );

  const [autoSyncEnabled, setAutoSyncEnabled] = useState(config?.autoSyncEnabled !== false);
  const [autoSyncIntervalSeconds, setAutoSyncIntervalSeconds] = useState(
    config?.autoSyncIntervalSeconds || 30
  );
  const [backupSchedule, setBackupSchedule] = useState<BackupScheduleFrequency>(
    config?.backupSchedule || 'daily'
  );
  const [maxFileSizeMb, setMaxFileSizeMb] = useState(config?.filePolicy?.maxFileSizeMb || 20);
  const [confirmMigration, setConfirmMigration] = useState(false);

  const [showGasGuide, setShowGasGuide] = useState(false);
  const [appsScriptTemplate, setAppsScriptTemplate] = useState('');
  const [copiedKey, setCopiedKey] = useState<null | 'gas' | 'env'>(null);

  const [busyAction, setBusyAction] = useState<
    null | 'save_lock' | 'unlock' | 'hydrate' | 'sync_now' | 'backup_now'
  >(null);
  const [unlockModalOpen, setUnlockModalOpen] = useState(false);
  const [setupSteps, setSetupSteps] = useState<UnifiedStorageSetupStep[]>([]);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    if (!config) return;
    setSheetsMode(config.sheetsMode === 'service_account' ? 'service_account' : 'apps_script');
    setSpreadsheetId(config.spreadsheetId || '');
    setSpreadsheetName(config.spreadsheetName || 'DATABASE_CENTRAL_SYSTEM');
    setAppsScriptUrl(config.appsScriptUrl || '');
    setAutoSyncEnabled(config.autoSyncEnabled !== false);
    setAutoSyncIntervalSeconds(config.autoSyncIntervalSeconds || 30);
    setBackupSchedule(config.backupSchedule || 'daily');
    setMaxFileSizeMb(config.filePolicy?.maxFileSizeMb || 20);
  }, [config]);

  useEffect(() => {
    if (!publicDriveConfig) return;
    if (publicDriveConfig.rootFolderUrl) {
      setPublicFolderLink(publicDriveConfig.rootFolderUrl);
    }
    if (publicDriveConfig.rootFolderName) {
      setRootFolderName(publicDriveConfig.rootFolderName);
    }
    if (publicDriveConfig.docsFolderName) {
      setDocsFolderName(publicDriveConfig.docsFolderName);
    }
    if (publicDriveConfig.backupsFolderName) {
      setBackupsFolderName(publicDriveConfig.backupsFolderName);
    }
    setAutoArchiveAiDocs(publicDriveConfig.autoArchiveAiDocs !== false);
    if (publicDriveConfig.enabled) {
      setDriveMode((curr) => (curr === 'auto_create' && !config?.configLocked ? 'keep_existing' : curr));
    }
  }, [publicDriveConfig, config?.configLocked]);

  useEffect(() => {
    if (showGasGuide && !appsScriptTemplate) {
      fetchPublicDriveConfigApi()
        .then((res) => {
          if (res.appsScriptTemplate) setAppsScriptTemplate(res.appsScriptTemplate);
        })
        .catch(() => undefined);
    }
  }, [showGasGuide, appsScriptTemplate]);

  const handleCopy = async (kind: 'gas' | 'env', text: string, label: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(kind);
      onNotify?.(`Đã sao chép ${label}.`);
      window.setTimeout(() => {
        setCopiedKey((curr) => (curr === kind ? null : curr));
      }, 2200);
    } catch {
      setFeedback({ ok: false, message: 'Trình duyệt không cho phép sao chép tự động.' });
    }
  };

  const handleSaveAndLockOnce = async () => {
    setBusyAction('save_lock');
    setFeedback(null);
    setSetupSteps([]);
    try {
      const effectiveDriveMode =
        sheetsMode === 'service_account' && driveMode === 'auto_create'
          ? publicFolderLink.trim()
            ? 'paste_link'
            : 'keep_existing'
          : driveMode;

      const res = await setupUnifiedStorageOnceApi({
        sheetsMode,
        appsScriptUrl: appsScriptUrl.trim(),
        ...(appsScriptSecret.trim() ? { appsScriptSecret: appsScriptSecret.trim() } : {}),
        spreadsheetId: spreadsheetId.trim(),
        spreadsheetName: spreadsheetName.trim(),
        ...(serviceAccountJson.trim() ? { serviceAccountJson: serviceAccountJson.trim() } : {}),
        driveMode: effectiveDriveMode,
        publicFolderLink: publicFolderLink.trim(),
        rootFolderName: rootFolderName.trim(),
        docsFolderName: docsFolderName.trim(),
        backupsFolderName: backupsFolderName.trim(),
        autoArchiveAiDocs,
        autoSyncEnabled,
        autoSyncIntervalSeconds,
        backupSchedule,
        filePolicy: { maxFileSizeMb },
        lockAfterSave: true,
        confirmMigration,
      });

      setSetupSteps(res.steps);
      setAppsScriptSecret('');
      setServiceAccountJson('');
      setConfirmMigration(false);
      onPublicDriveConfigUpdated?.(res.publicDrive);
      await onRefresh();
      setFeedback({
        ok: true,
        message:
          'Đã cấu hình, lưu tập trung lên Google Sheets SYSTEM_CONFIG và khóa bảo vệ biểu mẫu thành công.',
      });
      onNotify?.('Đã lưu cấu hình lưu trữ một lần lên SYSTEM_CONFIG và khóa biểu mẫu.');
    } catch (err) {
      setFeedback({
        ok: false,
        message: formatUserFacingError(
          err,
          'Không thể hoàn tất lưu & kết nối cấu hình lưu trữ.'
        ),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmUnlock = async () => {
    setUnlockModalOpen(false);
    setBusyAction('unlock');
    setFeedback(null);
    try {
      await unlockCentralStorageApi(true);
      await onRefresh();
      setFeedback({
        ok: true,
        message:
          'Đã mở khóa biểu mẫu tạm thời. Sau khi chỉnh sửa, hãy bấm "Lưu, Kết nối & Khóa cấu hình" để khóa lại.',
      });
      onNotify?.('Đã mở khóa biểu mẫu cấu hình lưu trữ.');
    } catch (err) {
      setFeedback({
        ok: false,
        message: formatUserFacingError(err, 'Không thể mở khóa biểu mẫu cấu hình.'),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleHydrateFromSheet = async () => {
    setBusyAction('hydrate');
    setFeedback(null);
    try {
      const res = await hydrateCentralFromSystemConfigApi();
      await onRefresh();
      const driveSnap = await fetchPublicDriveConfigApi().catch(() => null);
      if (driveSnap?.config) {
        onPublicDriveConfigUpdated?.(driveSnap.config);
      }
      setFeedback({
        ok: res.hydrated || !res.error,
        message: res.error
          ? res.error
          : res.foundKeys.length > 0
            ? `Đã tự động kết nối và nạp ${res.foundKeys.length} khóa cấu hình từ SYSTEM_CONFIG.`
            : 'Đã xác minh kết nối Google Sheets (chưa có khóa mở rộng trên SYSTEM_CONFIG).',
      });
    } catch (err) {
      setFeedback({
        ok: false,
        message: formatUserFacingError(err, 'Không thể kiểm tra & nạp từ SYSTEM_CONFIG.'),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSyncNow = async () => {
    setBusyAction('sync_now');
    setFeedback(null);
    try {
      const res = await flushAutoSyncNowApi();
      await onRefresh();
      setFeedback({
        ok: res.synced,
        message: res.synced
          ? `Đã đồng bộ dữ liệu nghiệp vụ lên Google Sheets lúc ${formatTimestampVi(res.syncedAtIso)}.`
          : res.error || 'Tự động đồng bộ đang tắt hoặc chưa có cấu hình Sheets.',
      });
    } catch (err) {
      setFeedback({
        ok: false,
        message: formatUserFacingError(err, 'Không thể đồng bộ dữ liệu ngay.'),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleBackupNow = async () => {
    setBusyAction('backup_now');
    setFeedback(null);
    try {
      const res = await createCentralBackupApi('FULL');
      await onRefresh();
      setFeedback({
        ok: res.backup.status === 'SUCCESS',
        message:
          res.backup.status === 'SUCCESS'
            ? `Đã sao lưu toàn hệ thống (${res.backup.fileName}) thành công.`
            : res.backup.errorMessage || 'Sao lưu gặp lỗi.',
      });
    } catch (err) {
      setFeedback({
        ok: false,
        message: formatUserFacingError(err, 'Không thể tạo bản sao lưu ngay.'),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const sheetsStatusMeta = getConnectionStatusMeta(config?.sheetsStatus || 'unconfigured');
  const idChanged =
    Boolean(config?.spreadsheetId) &&
    Boolean(spreadsheetId.trim()) &&
    spreadsheetId.trim() !== config?.spreadsheetId;

  const envSnippet = config
    ? buildBootstrapEnvSnippet({
        sheetsMode: config.sheetsMode,
        appsScriptUrl: config.appsScriptUrl,
        hasAppsScriptSecret: config.hasAppsScriptSecret,
        spreadsheetId: config.spreadsheetId,
        rootFolderId: config.rootFolderId,
      })
    : '';

  const inputClass =
    'w-full px-3 py-2 text-sm rounded-lg border border-[#CBD5E1] bg-white text-[#09090B] focus:outline-none focus:ring-2 focus:ring-[#991B1B]/20 focus:border-[#991B1B]';

  if (loading && !config) {
    return (
      <div className="p-5 rounded-xl border border-[#DCE4EE] bg-white flex items-center gap-2.5 text-xs text-[#64748B]">
        <Loader2 className="w-4 h-4 animate-spin text-[#991B1B]" aria-hidden="true" />
        <span>Đang tự động kiểm tra kết nối &amp; nạp cấu hình từ SYSTEM_CONFIG…</span>
      </div>
    );
  }

  // ===== LOCKED ACTIVE OPERATIONS VIEW =====
  if (isLocked && config) {
    return (
      <div className="p-5 sm:p-6 rounded-xl border border-[#BBF7D0] bg-white space-y-5">
        {/* Top Status Header */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-[#E2E8F0]">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#166534]">
                <span className="w-2.5 h-2.5 rounded-full bg-[#16A34A]" aria-hidden="true" />
                Đã cấu hình &amp; Khóa bảo vệ · Tự động vận hành
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[#475569] tabular-nums">
                <Lock className="w-3 h-3 text-[#166534]" aria-hidden="true" />
                SYSTEM_CONFIG
              </span>
            </div>
            <h3 className="text-base sm:text-lg font-extrabold text-[#09090B]">
              Hệ thống Lưu trữ Một Lần Đang Hoạt Động Thông Suốt
            </h3>
            <p className="text-xs text-[#475569] font-mono tabular-nums">
              Khóa lúc: {formatTimestampVi(config.lockedAtIso)} · Quản trị: {config.lockedBy || 'admin'} · Nạp từ Sheet: {formatTimestampVi(config.systemConfigHydratedAtIso || config.lastSheetsTestAtIso)}
            </p>
          </div>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => setUnlockModalOpen(true)}
            className="btn-3d-secondary btn-3d-sm gap-1.5 px-3.5 py-2 text-xs shrink-0 self-start lg:self-auto"
          >
            <LockOpen className="w-3.5 h-3.5 text-[#B45309]" aria-hidden="true" />
            <span>Mở khóa để chỉnh sửa</span>
          </button>
        </div>

        {/* 3 Single-Elevation Summary Panels */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* 1. Google Sheets */}
          <div className="p-4 rounded-xl border border-[#DCE4EE] bg-[#F8FAFC] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wide text-[#09090B] inline-flex items-center gap-1.5">
                <FileSpreadsheet className="w-4 h-4 text-[#166534]" aria-hidden="true" />
                1. Google Sheets
              </span>
              <span className={`inline-flex items-center gap-1 text-[11px] font-bold ${sheetsStatusMeta.textClass}`}>
                <span className={`w-2 h-2 rounded-full ${sheetsStatusMeta.dotClass}`} aria-hidden="true" />
                {sheetsStatusMeta.label}
              </span>
            </div>
            <div className="space-y-1 text-xs text-[#334155]">
              <div className="font-semibold text-[#09090B] truncate" title={config.spreadsheetName}>
                {config.spreadsheetName || 'DATABASE_CENTRAL_SYSTEM'}
              </div>
              <div className="font-mono text-[11px] text-[#64748B] truncate tabular-nums">
                ID: {config.spreadsheetId || 'Chưa gắn'}
              </div>
              <div className="font-mono text-[11px] text-[#64748B]">
                Khóa bí mật:{' '}
                {config.hasAppsScriptSecret || config.hasServiceAccountJson
                  ? '•••••••• (Đã lưu & Khóa)'
                  : 'Không yêu cầu / Đã khóa'}
              </div>
            </div>
            {config.spreadsheetUrl && (
              <a
                href={config.spreadsheetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-bold text-[#1E40AF] hover:underline"
              >
                <span>Mở Google Sheet</span>
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            )}
          </div>

          {/* 2. Google Drive */}
          <div className="p-4 rounded-xl border border-[#DCE4EE] bg-[#F8FAFC] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wide text-[#09090B] inline-flex items-center gap-1.5">
                <FolderOpen className="w-4 h-4 text-[#1E40AF]" aria-hidden="true" />
                2. Google Drive mặc định
              </span>
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                  publicDriveConfig?.enabled || config.rootFolderId
                    ? 'text-[#166534]'
                    : 'text-[#64748B]'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    publicDriveConfig?.enabled || config.rootFolderId
                      ? 'bg-[#16A34A]'
                      : 'bg-[#94A3B8]'
                  }`}
                  aria-hidden="true"
                />
                {publicDriveConfig?.enabled || config.rootFolderId ? 'Công khai · Mặc định' : 'Chưa gắn'}
              </span>
            </div>
            <div className="space-y-1 text-xs text-[#334155]">
              <div className="font-semibold text-[#09090B] truncate">
                {publicDriveConfig?.rootFolderName || config.rootFolderName || 'HuongLap_LuuTru'}
              </div>
              <div className="font-mono text-[11px] text-[#64748B] truncate">
                Nhánh: {publicDriveConfig?.docsFolderName || 'Van_ban_nguon'} /{' '}
                {publicDriveConfig?.backupsFolderName || 'Sao_luu_JSON'}
              </div>
              <div className="text-[11px] text-[#64748B] truncate">
                Lưu văn bản AI tự động:{' '}
                <strong className="text-[#09090B]">
                  {publicDriveConfig?.autoArchiveAiDocs !== false ? 'Đang bật' : 'Tạm tắt'}
                </strong>
              </div>
            </div>
            {(publicDriveConfig?.docsFolderUrl || config.rootFolderUrl) && (
              <a
                href={publicDriveConfig?.docsFolderUrl || config.rootFolderUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-bold text-[#1E40AF] hover:underline"
              >
                <span>Mở thư mục Drive</span>
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            )}
          </div>

          {/* 3. Auto-Sync & Backup */}
          <div className="p-4 rounded-xl border border-[#DCE4EE] bg-[#F8FAFC] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wide text-[#09090B] inline-flex items-center gap-1.5">
                <DatabaseBackup className="w-4 h-4 text-[#991B1B]" aria-hidden="true" />
                3. Đồng bộ &amp; Sao lưu
              </span>
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                  config.autoSyncEnabled ? 'text-[#166534]' : 'text-[#B45309]'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    config.autoSyncEnabled ? 'bg-[#16A34A]' : 'bg-[#D97706]'
                  }`}
                  aria-hidden="true"
                />
                {config.autoSyncEnabled ? 'Tự động đồng bộ' : 'Thủ công'}
              </span>
            </div>
            <div className="space-y-1 text-xs text-[#334155]">
              <div className="font-semibold text-[#09090B]">
                Lịch sao lưu: {BACKUP_SCHEDULE_LABELS[config.backupSchedule]}
              </div>
              <div className="font-mono text-[11px] text-[#64748B] tabular-nums">
                Đồng bộ cuối: {formatTimestampVi(config.lastSyncAtIso)}
              </div>
              <div className="font-mono text-[11px] text-[#64748B] tabular-nums">
                Sao lưu cuối: {formatTimestampVi(config.lastBackupAtIso)} · Max {config.filePolicy.maxFileSizeMb} MB
              </div>
            </div>
          </div>
        </div>

        {/* Operational Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleHydrateFromSheet()}
              className="btn-3d-secondary btn-3d-sm gap-1.5 px-3 py-1.5 text-xs"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${busyAction === 'hydrate' ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Kiểm tra &amp; Nạp SYSTEM_CONFIG</span>
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleSyncNow()}
              className="btn-3d-secondary btn-3d-sm gap-1.5 px-3 py-1.5 text-xs"
            >
              {busyAction === 'sync_now' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>Đồng bộ dữ liệu ngay</span>
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleBackupNow()}
              className="btn-3d-secondary btn-3d-sm gap-1.5 px-3 py-1.5 text-xs"
            >
              {busyAction === 'backup_now' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <DatabaseBackup className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>Sao lưu ngay</span>
            </button>
          </div>

          <button
            type="button"
            disabled={!envSnippet}
            onClick={() => void handleCopy('env', envSnippet, 'biến môi trường neo .env')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-xs font-semibold text-[#334155] cursor-pointer"
          >
            {copiedKey === 'env' ? (
              <Check className="w-3.5 h-3.5 text-[#166534]" aria-hidden="true" />
            ) : (
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{copiedKey === 'env' ? 'Đã chép điểm neo .env' : 'Chép cấu hình .env dự phòng'}</span>
          </button>
        </div>

        {feedback && (
          <div
            role="status"
            className={`p-3 rounded-lg border text-xs font-medium flex items-start gap-2 ${
              feedback.ok
                ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'
                : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
            }`}
          >
            {feedback.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <span>{feedback.message}</span>
          </div>
        )}

        {/* Unlock Confirmation Modal */}
        {unlockModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
          >
            <div className="bg-white rounded-2xl border border-[#CBD5E1] max-w-md w-full p-5 space-y-4">
              <h4 className="text-base font-extrabold text-[#991B1B] inline-flex items-center gap-2">
                <LockOpen className="w-4 h-4" aria-hidden="true" />
                Xác nhận mở khóa cấu hình lưu trữ
              </h4>
              <p className="text-xs text-[#334155] leading-relaxed">
                Biểu mẫu hiện đang khóa để bảo vệ kết nối Google Sheets, Google Drive và lịch đồng bộ đang chạy cho toàn bộ tài khoản. Chỉ mở khóa khi bạn cần thay đổi đường dẫn, khóa bí mật hoặc lịch sao lưu.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setUnlockModalOpen(false)}
                  className="btn-3d-secondary btn-3d-sm px-3.5 py-2 text-xs"
                >
                  Giữ nguyên khóa
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmUnlock()}
                  className="btn-3d-primary btn-3d-sm px-3.5 py-2 text-xs"
                >
                  Xác nhận mở khóa
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ===== UNLOCKED / FIRST-TIME 1-STEP UNIFIED SETUP FORM =====
  return (
    <div className="p-5 sm:p-6 rounded-xl border border-[#DCE4EE] bg-white space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#E2E8F0]">
        <div>
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#991B1B]">
            Cấu hình Lưu trữ Một Lần · Lưu tập trung vào SYSTEM_CONFIG
          </div>
          <h3 className="text-base sm:text-lg font-extrabold text-[#09090B] mt-0.5">
            {config?.unlockedAtIso
              ? 'Cập nhật Cấu hình Lưu trữ (Đang mở khóa chỉnh sửa)'
              : 'Thiết lập Kết nối Lưu trữ Trọn Gói (Chỉ cần làm 1 lần)'}
          </h3>
          <p className="text-xs text-[#475569] mt-1">
            Điền đầy đủ 3 hạng mục bên dưới và bấm <strong>Lưu, Kết nối &amp; Khóa cấu hình</strong>. Toàn bộ cài đặt sẽ tự động lưu vào trang tính <code>SYSTEM_CONFIG</code>, tự kết nối mỗi khi tải lại và khóa form để vận hành ổn định.
          </p>
        </div>
      </div>

      {/* Block 1: Google Sheets & Apps Script */}
      <div className="space-y-4">
        <div className="flex items-center gap-2 text-sm font-extrabold text-[#09090B]">
          <span className="w-6 h-6 rounded-lg bg-[#991B1B] text-white text-xs font-mono flex items-center justify-center shrink-0">
            1
          </span>
          <span>Google Sheets &amp; Google Apps Script Web App URL</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => setSheetsMode('apps_script')}
            className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
              sheetsMode === 'apps_script'
                ? 'border-[#166534] bg-[#F0FDF4]'
                : 'border-[#DCE4EE] bg-white hover:bg-[#F8FAFC]'
            }`}
          >
            <div className="text-xs font-bold text-[#09090B]">
              Google Apps Script Web App (/exec) — Khuyên dùng
            </div>
            <div className="text-[11px] text-[#475569] mt-0.5">
              Kết nối đồng thời Google Sheets &amp; tự tạo thư mục Google Drive công khai từ 1 đường dẫn.
            </div>
          </button>
          <button
            type="button"
            onClick={() => setSheetsMode('service_account')}
            className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
              sheetsMode === 'service_account'
                ? 'border-[#1E40AF] bg-[#EFF6FF]'
                : 'border-[#DCE4EE] bg-white hover:bg-[#F8FAFC]'
            }`}
          >
            <div className="text-xs font-bold text-[#09090B]">
              Google Service Account JSON
            </div>
            <div className="text-[11px] text-[#475569] mt-0.5">
              Xác thực trực tiếp qua khóa JSON lưu bảo mật trên máy chủ Express.
            </div>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label htmlFor="u-sheet-id" className="block text-xs font-bold text-[#09090B] mb-1">
              Spreadsheet ID hoặc liên kết Google Sheet
            </label>
            <input
              id="u-sheet-id"
              type="text"
              value={spreadsheetId}
              onChange={(e) => setSpreadsheetId(e.target.value)}
              placeholder="https://docs.google.com/spreadsheets/d/... (để trống nếu dùng Apps Script gắn sẵn)"
              className={`${inputClass} font-mono text-xs`}
            />
          </div>
          <div>
            <label htmlFor="u-sheet-name" className="block text-xs font-bold text-[#09090B] mb-1">
              Tên hiển thị Database
            </label>
            <input
              id="u-sheet-name"
              type="text"
              value={spreadsheetName}
              onChange={(e) => setSpreadsheetName(e.target.value)}
              placeholder="DATABASE_CENTRAL_SYSTEM"
              className={inputClass}
            />
          </div>
        </div>

        {sheetsMode === 'apps_script' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label htmlFor="u-gas-url" className="block text-xs font-bold text-[#09090B] mb-1">
                URL Google Apps Script Web App (/exec) *
              </label>
              <input
                id="u-gas-url"
                type="url"
                value={appsScriptUrl}
                onChange={(e) => setAppsScriptUrl(e.target.value)}
                placeholder="https://script.google.com/macros/s/.../exec"
                className={`${inputClass} font-mono text-xs`}
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="u-gas-secret" className="text-xs font-bold text-[#09090B]">
                  Mã bảo mật APP_SECRET (tùy chọn)
                </label>
                {config?.hasAppsScriptSecret && (
                  <span className="text-[11px] font-bold text-[#166534]">Đã lưu bí mật</span>
                )}
              </div>
              <input
                id="u-gas-secret"
                type="password"
                value={appsScriptSecret}
                onChange={(e) => setAppsScriptSecret(e.target.value)}
                placeholder={
                  config?.hasAppsScriptSecret
                    ? '•••••••• (để trống nếu giữ nguyên)'
                    : 'Nhập APP_SECRET nếu có cài trong Code.gs'
                }
                className={`${inputClass} font-mono text-xs`}
              />
            </div>
          </div>
        ) : (
          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="u-sa-json" className="text-xs font-bold text-[#09090B]">
                Service Account JSON Key *
              </label>
              {config?.hasServiceAccountJson && (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#166534]">
                  <KeyRound className="w-3 h-3" aria-hidden="true" />
                  Đã lưu: {config.serviceAccountEmailHint || 'Service Account'}
                </span>
              )}
            </div>
            <textarea
              id="u-sa-json"
              rows={3}
              value={serviceAccountJson}
              onChange={(e) => setServiceAccountJson(e.target.value)}
              placeholder={
                config?.hasServiceAccountJson
                  ? 'Khóa JSON đang lưu an toàn trên máy chủ. Chỉ dán khóa mới khi cần đổi.'
                  : '{"type":"service_account","client_email":"...","private_key":"..."}'
              }
              className={`${inputClass} font-mono text-xs`}
            />
          </div>
        )}

        {sheetsMode === 'apps_script' && (
          <div className="border border-[#E2E8F0] rounded-lg overflow-hidden">
            <button
              type="button"
              aria-expanded={showGasGuide}
              onClick={() => setShowGasGuide((v) => !v)}
              className="w-full px-3.5 py-2 bg-[#F8FAFC] hover:bg-[#F1F5F9] flex items-center justify-between text-xs font-bold text-[#1E293B] cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <Code2 className="w-4 h-4 text-[#991B1B]" aria-hidden="true" />
                <span>Hướng dẫn &amp; Sao chép mã Apps Script hợp nhất (Sheets + Drive)</span>
              </span>
              {showGasGuide ? (
                <ChevronUp className="w-4 h-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
            {showGasGuide && (
              <div className="p-3.5 bg-white border-t border-[#E2E8F0] space-y-2.5 text-xs text-[#334155]">
                <ol className="list-decimal pl-5 space-y-1">
                  <li>Mở Google Sheet nguồn → Tiện ích mở rộng → Apps Script → dán mã vào <code>Code.gs</code>.</li>
                  <li>Triển khai → Ứng dụng web (Thực thi: <strong>Tôi</strong> · Quyền truy cập: <strong>Bất kỳ ai</strong>).</li>
                  <li>Sao chép URL <code>/exec</code> dán vào ô trên.</li>
                </ol>
                <button
                  type="button"
                  disabled={!appsScriptTemplate}
                  onClick={() => void handleCopy('gas', appsScriptTemplate, 'mã Apps Script hợp nhất')}
                  className="btn-3d-secondary btn-3d-sm gap-1.5 px-3 py-1.5 text-xs disabled:opacity-50"
                >
                  {copiedKey === 'gas' ? (
                    <Check className="w-3.5 h-3.5 text-[#166534]" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{copiedKey === 'gas' ? 'Đã sao chép mã Code.gs' : 'Sao chép mã Apps Script hợp nhất'}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Block 2: Google Drive & Default Folders */}
      <div className="pt-4 border-t border-[#E2E8F0] space-y-4">
        <div className="flex items-center gap-2 text-sm font-extrabold text-[#09090B]">
          <span className="w-6 h-6 rounded-lg bg-[#1E40AF] text-white text-xs font-mono flex items-center justify-center shrink-0">
            2
          </span>
          <span>Google Drive &amp; Thư mục lưu mặc định</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          {sheetsMode === 'apps_script' && (
            <button
              type="button"
              onClick={() => setDriveMode('auto_create')}
              className={`p-3 rounded-xl border text-left cursor-pointer text-xs ${
                driveMode === 'auto_create'
                  ? 'border-[#1E40AF] bg-[#EFF6FF]'
                  : 'border-[#DCE4EE] bg-white hover:bg-[#F8FAFC]'
              }`}
            >
              <div className="font-bold text-[#09090B]">Tự tạo thư mục công khai</div>
              <div className="text-[11px] text-[#475569] mt-0.5">
                Tạo tự động trên tài khoản nguồn qua Apps Script
              </div>
            </button>
          )}
          <button
            type="button"
            onClick={() => setDriveMode('paste_link')}
            className={`p-3 rounded-xl border text-left cursor-pointer text-xs ${
              driveMode === 'paste_link'
                ? 'border-[#1E40AF] bg-[#EFF6FF]'
                : 'border-[#DCE4EE] bg-white hover:bg-[#F8FAFC]'
            }`}
          >
            <div className="font-bold text-[#09090B]">Dán link thư mục Drive có sẵn</div>
            <div className="text-[11px] text-[#475569] mt-0.5">
              Dán URL thư mục Drive đã bật quyền chỉnh sửa công khai
            </div>
          </button>
          <button
            type="button"
            onClick={() => setDriveMode('keep_existing')}
            className={`p-3 rounded-xl border text-left cursor-pointer text-xs ${
              driveMode === 'keep_existing'
                ? 'border-[#1E40AF] bg-[#EFF6FF]'
                : 'border-[#DCE4EE] bg-white hover:bg-[#F8FAFC]'
            }`}
          >
            <div className="font-bold text-[#09090B]">Giữ nguyên / Thiết lập sau</div>
            <div className="text-[11px] text-[#475569] mt-0.5">
              {publicDriveConfig?.enabled
                ? `Đang dùng "${publicDriveConfig.rootFolderName}"`
                : 'Chưa gắn thư mục Drive mặc định'}
            </div>
          </button>
        </div>

        {driveMode === 'auto_create' && sheetsMode === 'apps_script' && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label htmlFor="u-drive-root" className="block text-xs font-bold text-[#09090B] mb-1">
                Thư mục gốc
              </label>
              <input
                id="u-drive-root"
                type="text"
                value={rootFolderName}
                onChange={(e) => setRootFolderName(e.target.value)}
                className={`${inputClass} font-mono text-xs`}
              />
            </div>
            <div>
              <label htmlFor="u-drive-docs" className="block text-xs font-bold text-[#09090B] mb-1">
                Thư mục Văn bản dùng chung
              </label>
              <input
                id="u-drive-docs"
                type="text"
                value={docsFolderName}
                onChange={(e) => setDocsFolderName(e.target.value)}
                className={`${inputClass} font-mono text-xs`}
              />
            </div>
            <div>
              <label htmlFor="u-drive-bkp" className="block text-xs font-bold text-[#09090B] mb-1">
                Thư mục Sao lưu JSON
              </label>
              <input
                id="u-drive-bkp"
                type="text"
                value={backupsFolderName}
                onChange={(e) => setBackupsFolderName(e.target.value)}
                className={`${inputClass} font-mono text-xs`}
              />
            </div>
          </div>
        )}

        {driveMode === 'paste_link' && (
          <div>
            <label htmlFor="u-drive-link" className="block text-xs font-bold text-[#09090B] mb-1">
              Liên kết hoặc Folder ID Google Drive công khai *
            </label>
            <input
              id="u-drive-link"
              type="url"
              value={publicFolderLink}
              onChange={(e) => setPublicFolderLink(e.target.value)}
              placeholder="https://drive.google.com/drive/folders/..."
              className={`${inputClass} font-mono text-xs`}
            />
          </div>
        )}

        <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#09090B] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={autoArchiveAiDocs}
            onChange={(e) => setAutoArchiveAiDocs(e.target.checked)}
            className="w-4 h-4 accent-[#991B1B] rounded"
          />
          <span>Tự động lưu văn bản AI bóc tách vào thư mục Google Drive dùng chung</span>
        </label>
      </div>

      {/* Block 3: Auto-Sync & Backup Schedule */}
      <div className="pt-4 border-t border-[#E2E8F0] space-y-4">
        <div className="flex items-center gap-2 text-sm font-extrabold text-[#09090B]">
          <span className="w-6 h-6 rounded-lg bg-[#166534] text-white text-xs font-mono flex items-center justify-center shrink-0">
            3
          </span>
          <span>Thiết lập Đồng bộ tự động &amp; Lịch sao lưu định kỳ</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="p-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-[#09090B]">Tự động đồng bộ Google Sheets</div>
              <div className="text-[11px] text-[#64748B]">Tự đẩy dữ liệu mới lên Sheet ở nền</div>
            </div>
            <input
              type="checkbox"
              aria-label="Bật tự động đồng bộ Google Sheets"
              checked={autoSyncEnabled}
              onChange={(e) => setAutoSyncEnabled(e.target.checked)}
              className="w-4 h-4 accent-[#166534] cursor-pointer"
            />
          </div>

          <div>
            <label htmlFor="u-sync-interval" className="block text-xs font-bold text-[#09090B] mb-1">
              Nhịp gom đồng bộ nền
            </label>
            <select
              id="u-sync-interval"
              value={autoSyncIntervalSeconds}
              onChange={(e) => setAutoSyncIntervalSeconds(Number(e.target.value))}
              className={inputClass}
            >
              <option value={10}>Nhanh (10 giây sau khi sửa)</option>
              <option value={30}>Tiêu chuẩn (30 giây sau khi sửa)</option>
              <option value={60}>Tiết kiệm quota (60 giây)</option>
              <option value={120}>Gom theo đợt (120 giây)</option>
            </select>
          </div>

          <div>
            <label htmlFor="u-backup-sched" className="block text-xs font-bold text-[#09090B] mb-1">
              Lịch sao lưu tự động lên Drive
            </label>
            <select
              id="u-backup-sched"
              value={backupSchedule}
              onChange={(e) => setBackupSchedule(e.target.value as BackupScheduleFrequency)}
              className={inputClass}
            >
              <option value="daily">Hằng ngày (khuyên dùng)</option>
              <option value="weekly">Hằng tuần</option>
              <option value="monthly">Hằng tháng</option>
              <option value="manual">Chỉ sao lưu thủ công</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-center">
          <div>
            <label htmlFor="u-max-mb" className="block text-xs font-bold text-[#09090B] mb-1">
              Giới hạn dung lượng tệp tải lên (MB)
            </label>
            <input
              id="u-max-mb"
              type="number"
              min={1}
              max={200}
              value={maxFileSizeMb}
              onChange={(e) => setMaxFileSizeMb(Math.max(1, Math.min(200, Number(e.target.value) || 20)))}
              className={`${inputClass} font-mono tabular-nums`}
            />
          </div>

          {idChanged && (
            <label className="inline-flex items-start gap-2 p-3 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] text-xs font-semibold text-[#92400E] cursor-pointer">
              <input
                type="checkbox"
                checked={confirmMigration}
                onChange={(e) => setConfirmMigration(e.target.checked)}
                className="w-4 h-4 accent-[#991B1B] mt-0.5"
              />
              <span>
                Xác nhận chuyển đổi sang Spreadsheet ID mới (dữ liệu trên tệp Google Sheet cũ vẫn giữ nguyên).
              </span>
            </label>
          )}
        </div>
      </div>

      {/* Primary CTA */}
      <div className="pt-4 border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void handleSaveAndLockOnce()}
          className="btn-3d-primary gap-2 px-5 py-2.5 text-sm"
        >
          {busyAction === 'save_lock' ? (
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          ) : (
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          )}
          <span>
            {busyAction === 'save_lock'
              ? 'Đang xác minh, lưu lên SYSTEM_CONFIG & khóa…'
              : 'Lưu, Kết nối & Khóa cấu hình'}
          </span>
        </button>

        {config?.unlockedAtIso && (
          <span className="text-[11px] font-mono text-[#B45309]">
            Mở khóa tạm thời lúc {formatTimestampVi(config.unlockedAtIso)} — hãy bấm Lưu &amp; Khóa sau khi xong
          </span>
        )}
      </div>

      {setupSteps.length > 0 && (
        <div className="p-3.5 rounded-lg border border-[#DCE4EE] bg-[#F8FAFC] space-y-1.5">
          {setupSteps.map((st) => (
            <div key={st.key} className="flex items-start gap-2 text-xs">
              <CheckCircle2
                className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                  st.status === 'done' ? 'text-[#16A34A]' : 'text-[#64748B]'
                }`}
                aria-hidden="true"
              />
              <div>
                <span className="font-bold text-[#09090B]">{st.label}:</span>{' '}
                <span className="text-[#475569]">{st.detail}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className={`p-3.5 rounded-lg border text-xs font-medium flex items-start gap-2 ${
            feedback.ok
              ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'
              : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
          }`}
        >
          {feedback.ok ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}
    </div>
  );
}
