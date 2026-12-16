import { useEffect, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  HardDriveDownload,
  History,
  RotateCcw,
  Search,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import type {
  BackupScheduleFrequency,
  BackupType,
  CentralActivityLogRecord,
  CentralBackupRecord,
  CentralModuleDefinition,
  CentralRoleCode,
  CentralRoleDefinition,
  GasBundleFile,
  LogSeverity,
  ModulePermissionRule,
  PermissionCapabilityKey,
} from '../../types/centralStorage';
import {
  createCentralBackupApi,
  fetchGasBundleApi,
  fetchPermissionsMatrixApi,
  listCentralBackupsApi,
  queryCentralLogsApi,
  restoreCentralBackupApi,
  updateCentralBackupScheduleApi,
  updatePermissionRuleApi,
  validateCentralBackupApi,
} from '../../services/centralStorageClient';
import { formatUserFacingError } from '../../utils/errorFormat';
import {
  downloadTextAsset,
  formatBytesCompact,
  formatTimestampVi,
} from './StorageUtils';

interface BackupTabProps {
  onConfigUpdated: () => Promise<void>;
  onNotify?: (msg: string) => void;
}

export function BackupTab({ onConfigUpdated, onNotify }: BackupTabProps) {
  const [backups, setBackups] = useState<CentralBackupRecord[]>([]);
  const [schedule, setSchedule] = useState<BackupScheduleFrequency>('manual');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmRestoreTarget, setConfirmRestoreTarget] = useState<CentralBackupRecord | null>(null);

  const loadBackups = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await listCentralBackupsApi();
      setBackups(res.backups);
      setSchedule(res.schedule);
    } catch (err) {
      setError(formatUserFacingError(err, 'Không thể tải lịch sử sao lưu.'));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void loadBackups();
  }, []);

  const handleCreateBackup = async (type: BackupType) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await createCentralBackupApi(type);
      await loadBackups();
      await onConfigUpdated();
      setNotice(
        `Đã tạo bản sao lưu ${type}: ${res.backup.fileName} (${formatBytesCompact(
          res.backup.sizeBytes
        )}, lưu tại ${res.backup.storageLocation === 'google_drive' ? 'Google Drive 02_SYSTEM_BACKUP' : 'Kho sao lưu máy chủ'}).`
      );
      onNotify?.(`Đã tạo bản sao lưu ${res.backup.fileName}.`);
    } catch (err) {
      setError(formatUserFacingError(err, 'Không thể tạo bản sao lưu.'));
    } finally {
      setBusy(false);
    }
  };

  const handleScheduleChange = async (next: BackupScheduleFrequency) => {
    setBusy(true);
    setError(null);
    try {
      await updateCentralBackupScheduleApi(next);
      setSchedule(next);
      await onConfigUpdated();
      setNotice(`Đã cập nhật lịch sao lưu tự động: ${next}.`);
    } catch (err) {
      setError(formatUserFacingError(err, 'Không thể lưu lịch sao lưu.'));
    } finally {
      setBusy(false);
    }
  };

  const handleValidate = async (bkp: CentralBackupRecord) => {
    setBusy(true);
    setError(null);
    try {
      const res = await validateCentralBackupApi(bkp.id);
      await loadBackups();
      setNotice(
        res.ok
          ? `Bản sao lưu "${res.fileName}" toàn vẹn (SHA-256 khớp): ${res.counts.units} đơn vị, ${res.counts.tasks} nhiệm vụ, ${res.counts.targets} chỉ tiêu, ${res.counts.files} tệp.`
          : `Cảnh báo: Checksum bản sao lưu "${res.fileName}" không khớp!`
      );
    } catch (err) {
      setError(formatUserFacingError(err, 'Không thể kiểm tra bản sao lưu.'));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!confirmRestoreTarget) return;
    setBusy(true);
    setError(null);
    try {
      const res = await restoreCentralBackupApi(confirmRestoreTarget.id, true);
      setConfirmRestoreTarget(null);
      await loadBackups();
      await onConfigUpdated();
      setNotice(`Đã khôi phục dữ liệu thành công từ "${res.fileName}". Tải lại trang để đồng bộ toàn bộ phiên làm việc.`);
      onNotify?.('Khôi phục bản sao lưu thành công.');
    } catch (err) {
      setError(formatUserFacingError(err, 'Không thể khôi phục bản sao lưu.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-xl border border-[#DCE4EE] bg-white space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-extrabold text-[#09090B]">
              Sao lưu &amp; Phục hồi Hệ thống (02_SYSTEM_BACKUP)
            </h3>
            <p className="text-xs text-[#475569] mt-0.5">
              Hỗ trợ sao lưu CSDL, danh mục tệp, toàn hệ thống (Full) và kiểm tra tính toàn vẹn SHA-256 trước khi khôi phục.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs font-bold text-[#334155]">Lịch tự động:</label>
            <select
              aria-label="Lịch sao lưu tự động"
              value={schedule}
              disabled={busy}
              onChange={(e) => void handleScheduleChange(e.target.value as BackupScheduleFrequency)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-[#CBD5E1] bg-white"
            >
              <option value="manual">Thủ công</option>
              <option value="daily">Hàng ngày (02:00)</option>
              <option value="weekly">Hàng tuần (Chủ nhật)</option>
              <option value="monthly">Hàng tháng (Ngày 01)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleCreateBackup('DATABASE')}
            className="btn-3d-secondary btn-3d-sm gap-1.5 px-3.5 py-2 text-xs"
          >
            <HardDriveDownload className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Sao lưu Database</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleCreateBackup('FILES')}
            className="btn-3d-secondary btn-3d-sm gap-1.5 px-3.5 py-2 text-xs"
          >
            <HardDriveDownload className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Sao lưu Metadata Tệp</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleCreateBackup('FULL')}
            className="btn-3d-primary btn-3d-sm gap-1.5 px-3.5 py-2 text-xs"
          >
            <HardDriveDownload className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Sao lưu Toàn hệ thống (Full)</span>
          </button>
        </div>

        {error && (
          <div role="alert" className="p-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-xs font-semibold text-[#991B1B] flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="p-3 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] text-xs font-semibold text-[#166534] flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {notice}
          </div>
        )}
      </div>

      {/* Backup History */}
      <div className="rounded-xl border border-[#DCE4EE] bg-white overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-[#CBD5E1] bg-[#F8FAFC] font-bold text-[#334155]">
              <th className="py-3 px-4">Tên bản sao lưu / Loại</th>
              <th className="py-3 px-3">Vị trí lưu</th>
              <th className="py-3 px-3 text-right">Bản ghi / Dung lượng</th>
              <th className="py-3 px-3">Thời gian &amp; Trạng thái</th>
              <th className="py-3 px-4 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {backups.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-[#64748B]">
                  Chưa có bản sao lưu nào. Nhấn nút phía trên để tạo bản sao lưu đầu tiên.
                </td>
              </tr>
            ) : (
              backups.map((b) => (
                <tr key={b.id} className="hover:bg-[#F8FAFC]">
                  <td className="py-3 px-4">
                    <div className="font-mono font-bold text-[#09090B]">{b.fileName}</div>
                    <div className="text-[11px] text-[#64748B]">
                      {b.backupType} · {b.triggerMode} · SHA256: {b.checksumSha256.slice(0, 12)}…
                    </div>
                  </td>
                  <td className="py-3 px-3 font-semibold text-[#1E293B]">
                    {b.storageLocation === 'google_drive' ? 'Google Drive' : 'Kho máy chủ'}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums">
                    <div>{b.recordCount} bản ghi</div>
                    <div className="text-[11px] text-[#64748B]">{formatBytesCompact(b.sizeBytes)}</div>
                  </td>
                  <td className="py-3 px-3">
                    <div className="font-mono">{formatTimestampVi(b.createdAtIso)}</div>
                    <div className={`font-bold ${b.status === 'SUCCESS' ? 'text-[#166534]' : 'text-[#991B1B]'}`}>
                      {b.status === 'SUCCESS' ? 'Thành công' : `Lỗi: ${b.errorMessage}`}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleValidate(b)}
                        className="text-xs font-bold text-[#1E40AF] hover:underline cursor-pointer"
                      >
                        Kiểm tra
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRestoreTarget(b)}
                        className="inline-flex items-center gap-1 text-xs font-bold text-[#991B1B] hover:underline cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" aria-hidden="true" />
                        Phục hồi
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {confirmRestoreTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl border border-[#CBD5E1] max-w-md w-full p-5 space-y-4">
            <h4 className="text-base font-extrabold text-[#991B1B]">
              Xác nhận Phục hồi Dữ liệu
            </h4>
            <p className="text-xs text-[#334155] leading-relaxed">
              Thao tác này sẽ khôi phục cấu hình phân hệ, quyền hạn và dữ liệu từ bản sao lưu{' '}
              <code className="font-mono font-bold">{confirmRestoreTarget.fileName}</code>. Hãy chắc chắn bạn đã kiểm tra tính toàn vẹn trước khi tiếp tục.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmRestoreTarget(null)}
                className="btn-3d-secondary btn-3d-sm px-3.5 py-2 text-xs"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmRestore()}
                className="btn-3d-primary btn-3d-sm px-3.5 py-2 text-xs"
              >
                Xác nhận Phục hồi
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export interface CentralDirectoryUserSummary {
  uid: string;
  displayName: string;
  email: string;
  role: string;
  roles?: string[];
  unitName?: string;
  jobTitle?: string;
  active: boolean;
  status?: string;
}

interface UsersPermissionsTabProps {
  users?: CentralDirectoryUserSummary[];
  onOpenUserDirectory?: () => void;
  onNotify?: (msg: string) => void;
}

const CAPABILITY_COLUMNS: Array<{ key: PermissionCapabilityKey; label: string }> = [
  { key: 'can_view', label: 'Xem' },
  { key: 'can_create', label: 'Tạo' },
  { key: 'can_edit', label: 'Sửa' },
  { key: 'can_delete', label: 'Xóa' },
  { key: 'can_export', label: 'Xuất' },
  { key: 'can_upload', label: 'Tải lên' },
  { key: 'can_download', label: 'Tải xuống' },
];

export function UsersPermissionsTab({
  users = [],
  onOpenUserDirectory,
  onNotify,
}: UsersPermissionsTabProps) {
  const [roles, setRoles] = useState<CentralRoleDefinition[]>([]);
  const [modules, setModules] = useState<CentralModuleDefinition[]>([]);
  const [rules, setRules] = useState<ModulePermissionRule[]>([]);
  const [selectedRole, setSelectedRole] = useState<CentralRoleCode>('ADMIN');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadMatrix = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetchPermissionsMatrixApi();
      setRoles(res.roles);
      setModules(res.modules);
      setRules(res.permissions);
    } catch (err) {
      setError(formatUserFacingError(err, 'Không thể tải ma trận phân quyền PERMISSIONS.'));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void loadMatrix();
  }, []);

  const handleToggleCell = async (
    moduleCode: string,
    capKey: PermissionCapabilityKey
  ) => {
    const existing = rules.find(
      (r) => r.roleCode === selectedRole && r.moduleCode === moduleCode
    );
    if (!existing) return;
    const nextRule = {
      ...existing,
      [capKey]: !existing[capKey],
    };
    setError(null);
    try {
      const res = await updatePermissionRuleApi({
        roleCode: nextRule.roleCode,
        moduleCode: nextRule.moduleCode,
        can_view: nextRule.can_view,
        can_create: nextRule.can_create,
        can_edit: nextRule.can_edit,
        can_delete: nextRule.can_delete,
        can_export: nextRule.can_export,
        can_upload: nextRule.can_upload,
        can_download: nextRule.can_download,
      });
      setRules((prev) =>
        prev.map((r) =>
          r.roleCode === selectedRole && r.moduleCode === moduleCode ? res.rule : r
        )
      );
      onNotify?.(`Đã cập nhật quyền ${selectedRole} cho phân hệ ${moduleCode}.`);
    } catch (err) {
      setError(formatUserFacingError(err, 'Không thể cập nhật quyền phân hệ.'));
    }
  };

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-xl border border-[#DCE4EE] bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-extrabold text-[#09090B]">
            Quản lý Người dùng &amp; Ma trận Phân quyền (USERS · ROLES · PERMISSIONS)
          </h3>
          <p className="text-xs text-[#475569] mt-0.5">
            Theo dõi danh sách tài khoản hệ thống và kiểm soát quyền truy cập chi tiết từng phân hệ ở tầng máy chủ. Vai trò SUPER_ADMIN được bảo vệ chống hạ quyền trái phép.
          </p>
        </div>
        {onOpenUserDirectory && (
          <button
            type="button"
            onClick={onOpenUserDirectory}
            className="btn-3d-secondary btn-3d-sm gap-1.5 px-3 py-1.5 text-xs shrink-0"
          >
            <Users className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Mở Danh bạ Tài khoản ({users.length})</span>
          </button>
        )}
      </div>

      {users.length > 0 && (
        <div className="rounded-xl border border-[#DCE4EE] bg-white overflow-x-auto">
          <div className="px-4 py-2.5 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between">
            <span className="text-xs font-extrabold text-[#09090B]">
              Danh sách Tài khoản Đã cấp quyền ({users.length})
            </span>
            <span className="text-[11px] font-mono text-[#64748B]">
              USERS · ROLE ASSIGNMENT
            </span>
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#CBD5E1] bg-white font-bold text-[#334155]">
                <th className="py-2.5 px-4">Họ tên / Email</th>
                <th className="py-2.5 px-3">Đơn vị / Chức danh</th>
                <th className="py-2.5 px-3">Vai trò</th>
                <th className="py-2.5 px-4 text-right">Trạng thái</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {users.slice(0, 12).map((u) => {
                const roleList = u.roles && u.roles.length > 0 ? u.roles : [u.role];
                const isActive = u.active && u.status !== 'locked';
                return (
                  <tr key={u.uid} className="hover:bg-[#F8FAFC]">
                    <td className="py-2.5 px-4">
                      <div className="font-bold text-[#09090B]">{u.displayName}</div>
                      <div className="font-mono text-[11px] text-[#475569]">{u.email}</div>
                    </td>
                    <td className="py-2.5 px-3 text-[#1E293B]">
                      <div>{u.unitName || 'Chưa gán đơn vị'}</div>
                      {u.jobTitle && (
                        <div className="text-[11px] text-[#64748B]">{u.jobTitle}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="font-mono font-bold text-[#991B1B]">
                        {roleList.join(', ')}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <span
                        className={`font-bold ${
                          u.status === 'pending'
                            ? 'text-[#B45309]'
                            : isActive
                            ? 'text-[#166534]'
                            : 'text-[#991B1B]'
                        }`}
                      >
                        {u.status === 'pending'
                          ? 'Chờ duyệt'
                          : isActive
                          ? 'Đang hoạt động'
                          : 'Đã khóa'}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {error && (
        <div role="alert" className="p-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-xs font-semibold text-[#991B1B]">
          {error}
        </div>
      )}

      {/* Role Selector */}
      <div className="flex flex-wrap gap-2">
        {roles.map((r) => (
          <button
            key={r.roleCode}
            type="button"
            onClick={() => setSelectedRole(r.roleCode)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition-colors ${
              selectedRole === r.roleCode
                ? 'bg-[#991B1B] text-white border-[#991B1B]'
                : 'bg-white text-[#1E293B] border-[#CBD5E1] hover:bg-[#F8FAFC]'
            }`}
          >
            {r.roleCode} · {r.roleName}
          </button>
        ))}
      </div>

      <div className="rounded-xl border border-[#DCE4EE] bg-white overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-[#CBD5E1] bg-[#F8FAFC] font-bold text-[#334155]">
              <th className="py-3 px-4 min-w-[200px]">Phân hệ</th>
              {CAPABILITY_COLUMNS.map((c) => (
                <th key={c.key} className="py-3 px-3 text-center">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {busy && modules.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-8 text-center text-[#64748B]">
                  Đang tải ma trận phân quyền...
                </td>
              </tr>
            ) : (
              modules.map((m) => {
                const rule = rules.find(
                  (r) => r.roleCode === selectedRole && r.moduleCode === m.moduleCode
                );
                return (
                  <tr key={m.moduleCode} className="hover:bg-[#F8FAFC]">
                    <td className="py-3 px-4">
                      <div className="font-bold text-[#09090B]">{m.moduleName}</div>
                      <div className="font-mono text-[11px] text-[#64748B]">{m.moduleCode}</div>
                    </td>
                    {CAPABILITY_COLUMNS.map((c) => {
                      const checked = Boolean(rule?.[c.key]);
                      return (
                        <td key={c.key} className="py-3 px-3 text-center">
                          <input
                            type="checkbox"
                            aria-label={`${selectedRole} ${m.moduleCode} ${c.label}`}
                            checked={checked}
                            disabled={selectedRole === 'SUPER_ADMIN'}
                            onChange={() => void handleToggleCell(m.moduleCode, c.key)}
                            className="w-4 h-4 accent-[#991B1B] cursor-pointer disabled:opacity-60"
                          />
                        </td>
                      );
                    })}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface LogsAndGuideTabProps {
  onNotify?: (msg: string) => void;
}

export function LogsAndGuideTab({ onNotify }: LogsAndGuideTabProps) {
  const [logs, setLogs] = useState<CentralActivityLogRecord[]>([]);
  const [severity, setSeverity] = useState<LogSeverity | ''>('');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);

  const [guideOpen, setGuideOpen] = useState(false);
  const [gasFiles, setGasFiles] = useState<GasBundleFile[]>([]);
  const [selectedGasFile, setSelectedGasFile] = useState<GasBundleFile | null>(null);
  const [copiedName, setCopiedName] = useState<string | null>(null);

  const loadLogs = async () => {
    setBusy(true);
    try {
      const res = await queryCentralLogsApi({
        severity: severity || undefined,
        search: search || undefined,
        limit: 200,
      });
      setLogs(res.logs);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void loadLogs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [severity]);

  const handleOpenGasGuide = async () => {
    setGuideOpen(true);
    if (gasFiles.length === 0) {
      const res = await fetchGasBundleApi().catch(() => ({ files: [] }));
      setGasFiles(res.files);
      if (res.files.length > 0) setSelectedGasFile(res.files[0]);
    }
  };

  const exportCsv = () => {
    const header = 'created_at,severity,actor_email,module_code,action_name,target_id,result_status,summary\n';
    const rows = logs
      .map((l) =>
        [
          l.createdAtIso,
          l.severity,
          l.actorEmail,
          l.moduleCode,
          l.actionName,
          l.targetId,
          l.resultStatus,
          `"${String(l.summary || '').replace(/"/g, '""')}"`,
        ].join(',')
      )
      .join('\n');
    downloadTextAsset('central_activity_logs.csv', header + rows, 'text/csv;charset=utf-8');
    onNotify?.('Đã xuất nhật ký định dạng CSV.');
  };

  const exportJson = () => {
    downloadTextAsset(
      'central_activity_logs.json',
      JSON.stringify(logs, null, 2),
      'application/json'
    );
    onNotify?.('Đã xuất nhật ký định dạng JSON.');
  };

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-xl border border-[#DCE4EE] bg-white flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-extrabold text-[#09090B]">
            Nhật ký Hệ thống &amp; Tài liệu Triển khai (ACTIVITY_LOGS)
          </h3>
          <p className="text-xs text-[#475569] mt-0.5">
            Theo dõi lịch sử kết nối, sao lưu, phân quyền, tải tệp và xuất báo cáo kiểm toán CSV/JSON.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleOpenGasGuide()}
            className="btn-3d-primary btn-3d-sm gap-1.5 px-3 py-1.5 text-xs"
          >
            <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Hướng dẫn Triển khai &amp; Mã nguồn 20 tệp GAS</span>
          </button>
          <button
            type="button"
            onClick={exportCsv}
            className="btn-3d-secondary btn-3d-sm gap-1 px-3 py-1.5 text-xs"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Xuất CSV</span>
          </button>
          <button
            type="button"
            onClick={exportJson}
            className="btn-3d-secondary btn-3d-sm gap-1 px-3 py-1.5 text-xs"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Xuất JSON</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-2.5" aria-hidden="true" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void loadLogs();
            }}
            placeholder="Tìm theo tài khoản, thao tác, nội dung..."
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[#CBD5E1] bg-white"
          />
        </div>
        <select
          aria-label="Mức độ nhật ký"
          value={severity}
          onChange={(e) => setSeverity(e.target.value as LogSeverity | '')}
          className="px-2.5 py-1.5 text-xs rounded-lg border border-[#CBD5E1] bg-white"
        >
          <option value="">Tất cả mức độ</option>
          <option value="INFO">INFO</option>
          <option value="WARN">WARN</option>
          <option value="ERROR">ERROR</option>
        </select>
        <button
          type="button"
          disabled={busy}
          onClick={() => void loadLogs()}
          className="btn-3d-secondary btn-3d-sm gap-1 px-3 py-1.5 text-xs"
        >
          <History className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Lọc nhật ký</span>
        </button>
      </div>

      {/* Logs Table */}
      <div className="rounded-xl border border-[#DCE4EE] bg-white overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-[#CBD5E1] bg-[#F8FAFC] font-bold text-[#334155]">
              <th className="py-3 px-4">Thời gian / Mức</th>
              <th className="py-3 px-3">Người thực hiện</th>
              <th className="py-3 px-3">Phân hệ / Hành động</th>
              <th className="py-3 px-4">Nội dung</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {logs.length === 0 ? (
              <tr>
                <td colSpan={4} className="py-8 text-center text-[#64748B]">
                  Chưa có bản ghi nhật ký lưu trữ nào.
                </td>
              </tr>
            ) : (
              logs.map((l) => (
                <tr key={l.id} className="hover:bg-[#F8FAFC]">
                  <td className="py-2.5 px-4 whitespace-nowrap font-mono tabular-nums">
                    <div>{formatTimestampVi(l.createdAtIso)}</div>
                    <div
                      className={`text-[11px] font-bold ${
                        l.severity === 'ERROR'
                          ? 'text-[#991B1B]'
                          : l.severity === 'WARN'
                            ? 'text-[#92400E]'
                            : 'text-[#166534]'
                      }`}
                    >
                      {l.severity} · {l.resultStatus}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[#1E293B]">{l.actorEmail}</td>
                  <td className="py-2.5 px-3 font-mono">
                    <div className="font-bold text-[#09090B]">{l.actionName}</div>
                    <div className="text-[11px] text-[#64748B]">{l.moduleCode}</div>
                  </td>
                  <td className="py-2.5 px-4 text-[#334155]">{l.summary}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Phase 5 Deployment & GAS 20-File Code Explorer Modal */}
      {guideOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl border border-[#CBD5E1] max-w-5xl w-full max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
              <div>
                <h4 className="text-base font-extrabold text-[#09090B]">
                  Hướng dẫn Triển khai &amp; Bộ 20 tệp Google Apps Script (Phase 5)
                </h4>
                <p className="text-xs text-[#475569] mt-0.5">
                  Triển khai backend Google Sheets + Google Drive + Trigger sao lưu tự động an toàn.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="p-1.5 text-[#64748B] hover:text-[#09090B] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 text-xs text-[#1E293B]">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-3.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] space-y-2">
                  <div className="font-extrabold text-[#09090B] flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-[#166534]" />
                    Quy trình cài đặt chuẩn (5 bước)
                  </div>
                  <ol className="list-decimal list-inside space-y-1 leading-relaxed">
                    <li>Tạo Google Sheet mang tên <code>DATABASE_CENTRAL_SYSTEM</code> và Thư mục Drive <code>CENTRAL_STORAGE_SYSTEM</code>.</li>
                    <li>Mở Extensions → Apps Script, tạo đầy đủ 20 tệp bên dưới (hoặc dùng <code>clasp push</code>).</li>
                    <li>Vào <strong>Project Settings → Script Properties</strong>, thêm: <code>APP_SECRET</code>, <code>CENTRAL_SPREADSHEET_ID</code>, <code>CENTRAL_ROOT_FOLDER_ID</code>.</li>
                    <li>Chọn <strong>Deploy → New deployment → Web app</strong> (Execute as: <em>Me</em>, Access: <em>Anyone</em>).</li>
                    <li>Dán URL Web App + APP_SECRET vào Tab 2, kiểm tra kết nối và nhấn <strong>Khởi tạo &amp; Đồng bộ Database</strong> + <strong>Tạo cây thư mục chuẩn</strong>.</li>
                  </ol>
                </div>
                <div className="p-3.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] space-y-2">
                  <div className="font-extrabold text-[#09090B]">
                    Xử lý sự cố &amp; Khôi phục an toàn
                  </div>
                  <ul className="list-disc list-inside space-y-1 leading-relaxed">
                    <li><strong>Lỗi quyền Drive/Sheets:</strong> Đảm bảo tài khoản triển khai Apps Script (hoặc email Service Account) có quyền <strong>Editor</strong> trên Spreadsheet và Root Folder.</li>
                    <li><strong>Thay đổi Spreadsheet/Folder ID:</strong> Luôn xác nhận chuyển đổi ở hộp thoại hệ thống để tự động lưu lịch sử và bảo toàn dữ liệu cũ.</li>
                    <li><strong>Khôi phục khẩn cấp:</strong> Vào Tab <strong>Sao lưu &amp; Phục hồi</strong> → bấm <strong>Kiểm tra</strong> checksum SHA-256 trước khi bấm <strong>Phục hồi</strong>.</li>
                  </ul>
                </div>
              </div>

              {/* 20-File GAS Viewer */}
              <div className="border border-[#CBD5E1] rounded-xl overflow-hidden grid grid-cols-1 md:grid-cols-12 min-h-[340px]">
                <div className="md:col-span-4 border-b md:border-b-0 md:border-r border-[#CBD5E1] bg-[#F8FAFC] max-h-80 overflow-y-auto divide-y divide-[#E2E8F0]">
                  {gasFiles.map((gf) => (
                    <button
                      key={gf.fileName}
                      type="button"
                      onClick={() => setSelectedGasFile(gf)}
                      className={`w-full px-3 py-2 text-left flex items-center gap-2 font-mono text-xs cursor-pointer ${
                        selectedGasFile?.fileName === gf.fileName
                          ? 'bg-[#FFF5F5] text-[#991B1B] font-bold'
                          : 'hover:bg-white text-[#1E293B]'
                      }`}
                    >
                      <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{gf.fileName}</span>
                    </button>
                  ))}
                </div>

                <div className="md:col-span-8 flex flex-col bg-white">
                  {selectedGasFile && (
                    <>
                      <div className="px-3 py-2 bg-[#F1F5F9] border-b border-[#CBD5E1] flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-[#09090B]">
                          gas-backend/{selectedGasFile.fileName}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              await navigator.clipboard.writeText(selectedGasFile.content);
                              setCopiedName(selectedGasFile.fileName);
                              setTimeout(() => setCopiedName(null), 1800);
                            }}
                            className="inline-flex items-center gap-1 font-bold text-[#166534] hover:underline cursor-pointer"
                          >
                            {copiedName === selectedGasFile.fileName ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            {copiedName === selectedGasFile.fileName ? 'Đã chép' : 'Sao chép'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              downloadTextAsset(
                                selectedGasFile.fileName,
                                selectedGasFile.content,
                                'text/plain;charset=utf-8'
                              )
                            }
                            className="inline-flex items-center gap-1 font-bold text-[#1E40AF] hover:underline cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Tải tệp
                          </button>
                        </div>
                      </div>
                      <pre className="p-3 font-mono text-[11px] overflow-auto max-h-72 leading-relaxed text-[#0F172A]">
                        {selectedGasFile.content}
                      </pre>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
