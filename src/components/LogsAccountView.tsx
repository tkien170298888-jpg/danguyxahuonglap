import { FormEvent, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Loader2,
  LogOut,
  Search,
  ShieldCheck,
} from 'lucide-react';
import {
  ActionType,
  ActivityLogItem,
  TaskItem,
  USER_ROLE_META,
  UserProfileRecord,
} from '../types/domain';
import type { AuthAccountSession } from '../services/sheetAuthClient';
import { formatVnDateTime } from '../utils/taskLogic';
import { formatRoleDisplayLabel, RoleCapabilities } from '../utils/permissions';
import { InteractiveSurface, SectionCard } from './InteractiveCard';
import { ScrollableSegmentedTrack } from './ScrollableSegmentedTrack';

interface LogsAccountViewProps {
  logs: ActivityLogItem[];
  tasks: TaskItem[];
  user: AuthAccountSession | null;
  currentProfile: UserProfileRecord | null;
  capabilities: RoleCapabilities;
  authLoading: boolean;
  sheetConnected?: boolean;
  onSignOut: () => void;
  onExitGuestMode?: () => void;
  onChangePassword?: (
    currentPassword: string,
    newPassword: string
  ) => Promise<{ ok: boolean; message: string }>;
  onSelectTask: (task: TaskItem) => void;
}

const ACTION_LABELS: Record<ActionType, string> = {
  create: 'Tạo mới',
  update: 'Cập nhật',
  complete: 'Hoàn thành',
  delete: 'Xóa',
  target_update: 'Chỉ tiêu',
  config_update: 'Cấu hình',
};

export function LogsAccountView({
  logs,
  tasks,
  user,
  currentProfile,
  capabilities,
  sheetConnected = false,
  onSignOut,
  onExitGuestMode,
  onChangePassword,
  onSelectTask,
}: LogsAccountViewProps) {
  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState<'all' | ActionType>('all');

  const [passwordFormOpen, setPasswordFormOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [passwordSubmitting, setPasswordSubmitting] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  async function handlePasswordSubmit(e: FormEvent) {
    e.preventDefault();
    setPasswordFeedback(null);

    if (!currentPassword) {
      setPasswordFeedback({
        ok: false,
        message: 'Vui lòng nhập mật khẩu hiện tại.',
      });
      return;
    }
    if (newPassword.length < 6) {
      setPasswordFeedback({
        ok: false,
        message: 'Mật khẩu mới cần có ít nhất 6 ký tự.',
      });
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordFeedback({
        ok: false,
        message: 'Mật khẩu nhập lại chưa khớp.',
      });
      return;
    }

    setPasswordSubmitting(true);
    try {
      const result = onChangePassword
        ? await onChangePassword(currentPassword, newPassword)
        : { ok: false, message: 'Chức năng đổi mật khẩu chưa sẵn sàng.' };
      setPasswordFeedback(result);
      if (result.ok) {
        setCurrentPassword('');
        setNewPassword('');
        setConfirmNewPassword('');
        setPasswordFormOpen(false);
      }
    } finally {
      setPasswordSubmitting(false);
    }
  }

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((log) => {
      if (actionFilter !== 'all' && log.actionType !== actionFilter) return false;
      if (q) {
        const hay = `${log.taskCode} ${log.summary} ${log.actorName} ${log.unitName} ${log.statusLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [logs, search, actionFilter]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left 8 cols: Audit Log */}
      <SectionCard accent="slate" className="lg:col-span-8">
        <div className="px-6 py-5 glass-section-header space-y-4">
          <div className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="w-9 h-9 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] shadow-[0_1px_2px_rgba(15,23,42,0.04)] text-[#1E293B] flex items-center justify-center shrink-0 mt-0.5"
            >
              <History className="w-4 h-4" />
            </span>
            <div>
              <h1 className="text-xl font-extrabold tracking-tight text-[#09090B]">
                Nhật ký cập nhật
              </h1>
              <p className="text-[13px] font-medium text-[#334155] mt-0.5">
                Lịch sử thay đổi trạng thái, tiến độ nhiệm vụ và kết quả thực hiện chỉ tiêu trên toàn hệ thống.
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search
                className="w-4 h-4 text-[#334155] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm theo mã NV, nội dung, cán bộ…"
                aria-label="Tìm trong nhật ký"
                className="w-full pl-10 pr-4 py-2 text-sm input-modern placeholder:text-[#64748B]"
              />
            </div>

            <ScrollableSegmentedTrack
              activeKey={actionFilter}
              role="group"
              aria-label="Lọc loại nhật ký hoạt động"
              className="segmented-3d w-full sm:w-fit"
            >
              <button
                type="button"
                aria-pressed={actionFilter === 'all'}
                onClick={() => setActionFilter('all')}
                className={`segmented-3d-btn px-3 py-1.5 text-sm whitespace-nowrap ${
                  actionFilter === 'all'
                    ? 'segmented-3d-btn-active'
                    : 'segmented-3d-btn-idle'
                }`}
              >
                Tất cả ({logs.length})
              </button>
              {(['create', 'update', 'complete', 'target_update'] as ActionType[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={actionFilter === t}
                  onClick={() => setActionFilter(t)}
                  className={`segmented-3d-btn px-3 py-1.5 text-sm whitespace-nowrap ${
                    actionFilter === t
                      ? 'segmented-3d-btn-active'
                      : 'segmented-3d-btn-idle'
                  }`}
                >
                  {ACTION_LABELS[t]}
                </button>
              ))}
            </ScrollableSegmentedTrack>
          </div>
        </div>

        {capabilities.isGuest ? (
          <div className="p-8 text-center space-y-3">
            <h2 className="text-base font-bold text-[#0F172A]">
              Nhật ký thao tác nội bộ chỉ dành cho cán bộ đã đăng nhập
            </h2>
            <p className="text-sm text-[#475569] max-w-lg mx-auto leading-relaxed">
              Để bảo vệ quyền riêng tư thông tin cán bộ và cấu hình hệ thống, lịch sử thao tác chi tiết được ẩn trong Chế độ khách. Bạn vẫn có thể theo dõi đầy đủ Tổng quan, Danh sách nhiệm vụ, Bảng xếp hạng đơn vị và Chỉ tiêu phát triển chính thức.
            </p>
          </div>
        ) : (
          <ul className="p-5 space-y-3">
            {filteredLogs.map((log) => {
              const matchedTask = tasks.find(
                (t) => t.id === log.taskId || t.code === log.taskCode
              );
              return (
                <li key={log.id}>
                  {matchedTask ? (
                    <InteractiveSurface
                      accent="crimson"
                      onClick={() => onSelectTask(matchedTask)}
                      className="space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                        <div className="flex items-center gap-2">
                          <span className="code-chip">{log.taskCode}</span>
                          <span className="px-2 py-0.5 rounded bg-[#F1F5F9] border border-[#CBD5E1] text-xs font-bold text-[#09090B]">
                            {ACTION_LABELS[log.actionType]}
                          </span>
                        </div>
                        <time className="font-mono text-xs font-semibold tabular-nums text-[#334155]">
                          {formatVnDateTime(log.createdAtIso)}
                        </time>
                      </div>
                      <p className="text-sm font-medium text-[#09090B] leading-relaxed group-hover:text-[#991B1B] transition-colors">
                        {log.summary}
                      </p>
                      <div className="text-[12.5px] font-medium text-[#334155] flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[#1E293B]">{log.statusLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span>Thực hiện: {log.actorName}</span>
                      </div>
                    </InteractiveSurface>
                  ) : (
                    <div className="rounded-xl border border-[#DCE4EE] bg-[#F8FAFC] px-4 py-3.5 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                        <div className="flex items-center gap-2">
                          <span className="code-chip">{log.taskCode}</span>
                          <span className="px-2 py-0.5 rounded bg-white border border-[#CBD5E1] text-xs font-bold text-[#09090B]">
                            {ACTION_LABELS[log.actionType]}
                          </span>
                        </div>
                        <time className="font-mono text-xs font-semibold tabular-nums text-[#334155]">
                          {formatVnDateTime(log.createdAtIso)}
                        </time>
                      </div>
                      <p className="text-sm font-medium text-[#09090B] leading-relaxed">{log.summary}</p>
                      <div className="text-[12.5px] font-medium text-[#334155] flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[#1E293B]">{log.statusLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span>Thực hiện: {log.actorName}</span>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}

            {filteredLogs.length === 0 && (
              <li className="px-6 py-12 text-center text-sm font-medium text-[#334155]">
                Không có bản ghi nhật ký phù hợp.
              </li>
            )}
          </ul>
        )}
      </SectionCard>

      {/* Right 4 cols: Account, Password & Storage Panel */}
      <aside className="lg:col-span-4 space-y-6">
        <SectionCard as="div" accent="crimson" className="p-6 space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#FFF5F5] border border-[#F5C2C2] shadow-[0_1px_2px_rgba(153,27,27,0.06)] text-[#991B1B] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-extrabold tracking-tight text-[#09090B]">
                Tài khoản &amp; Phân quyền
              </h2>
              <p className="text-[13px] font-medium text-[#334155]">
                Đăng nhập tài khoản &amp; mật khẩu (Google Sheet)
              </p>
            </div>
          </div>

          {user ? (
            <div className="space-y-4 pt-3 border-t border-[#CBD5E1]">
              <dl className="space-y-2.5 text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-[#334155] font-medium">Họ tên</dt>
                  <dd className="font-bold text-[#09090B] text-right">
                    {currentProfile?.displayName || user.displayName || 'Cán bộ Đảng ủy'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#334155] font-medium">Tài khoản</dt>
                  <dd className="font-mono text-[13px] font-medium text-[#09090B] text-right truncate">
                    {user.email}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#334155] font-medium">Đơn vị</dt>
                  <dd className="font-semibold text-[#09090B] text-right">
                    {currentProfile?.unitName || 'Chưa phân công đơn vị'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#334155] font-medium shrink-0">Vai trò</dt>
                  <dd className="font-bold text-[#991B1B] text-right">
                    {formatRoleDisplayLabel({
                      role: capabilities.role,
                      roles: capabilities.roles,
                      isPartyOfficeAdminEquivalent: capabilities.isPartyOfficeAdminEquivalent,
                      unitId: currentProfile?.unitId,
                      unitName: currentProfile?.unitName,
                    })}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#334155] font-medium">Phương thức</dt>
                  <dd className="font-semibold text-[#1E293B] text-right">
                    Tài khoản &amp; Mật khẩu
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#334155] font-medium">Trạng thái</dt>
                  <dd
                    className={`font-bold text-right ${
                      capabilities.isAccountActive ? 'text-[#166534]' : 'text-[#B91C1C]'
                    }`}
                  >
                    {capabilities.isAccountActive ? 'Đang hoạt động' : 'Đang tạm khóa'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#334155] font-medium">Lưu trữ tài khoản</dt>
                  <dd className="font-bold text-[#166534] text-right">
                    {sheetConnected ? 'Google Sheet (Tai_khoan)' : 'Máy chủ nội bộ (Sẵn sàng đồng bộ Sheet)'}
                  </dd>
                </div>
              </dl>

              <div className="text-xs font-medium text-[#475569] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-3 py-2 leading-relaxed space-y-1">
                {capabilities.roles.length > 1 ? (
                  <>
                    <div className="font-bold text-[#09090B]">
                      Tài khoản kiêm nhiệm {capabilities.roles.length} vai trò (cộng gộp quyền hạn):
                    </div>
                    {capabilities.roles.map((r) => (
                      <div key={r}>
                        • <strong className="text-[#1E293B]">{USER_ROLE_META[r].label}:</strong>{' '}
                        {USER_ROLE_META[r].summary}
                      </div>
                    ))}
                  </>
                ) : capabilities.isPartyOfficeAdminEquivalent ? (
                  'Lãnh đạo Văn phòng Đảng ủy được cấp toàn quyền điều hành, cấu hình hệ thống, quản trị đơn vị, nhân sự và chỉ tiêu tương đương Quản trị viên (vẫn bảo vệ tài khoản Quản trị gốc).'
                ) : (
                  USER_ROLE_META[capabilities.role].summary
                )}
              </div>

              {onChangePassword && (
                <div className="rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-3.5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[13px] font-bold text-[#0F172A] flex items-center gap-1.5">
                        <KeyRound className="w-3.5 h-3.5 text-[#991B1B]" aria-hidden="true" />
                        <span>Đổi mật khẩu đăng nhập</span>
                      </div>
                      <p className="text-xs text-[#475569] mt-0.5 leading-relaxed">
                        Mật khẩu mới được mã hóa an toàn và đồng bộ trực tiếp về bảng Google Sheet <code>Tai_khoan</code>.
                      </p>
                    </div>
                  </div>

                  {passwordFeedback && (
                    <div
                      role={passwordFeedback.ok ? 'status' : 'alert'}
                      className={`rounded-lg px-3 py-2 text-xs font-medium flex items-start gap-1.5 ${
                        passwordFeedback.ok
                          ? 'bg-[#F0FDF4] border border-[#BBF7D0] text-[#166534]'
                          : 'bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B]'
                      }`}
                    >
                      {passwordFeedback.ok && (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                      )}
                      <span>{passwordFeedback.message}</span>
                    </div>
                  )}

                  {!passwordFormOpen ? (
                    <button
                      type="button"
                      onClick={() => {
                        setPasswordFeedback(null);
                        setPasswordFormOpen(true);
                      }}
                      className="w-full rounded-lg border border-[#CBD5E1] bg-white hover:bg-[#F1F5F9] px-3 py-2 text-xs font-bold text-[#0F172A] transition-colors cursor-pointer"
                    >
                      Đổi mật khẩu đăng nhập
                    </button>
                  ) : (
                    <form onSubmit={(e) => void handlePasswordSubmit(e)} className="space-y-2.5">
                      <div>
                        <label
                          htmlFor="account-current-password"
                          className="block text-[11px] font-bold text-[#334155] mb-1"
                        >
                          Mật khẩu hiện tại
                        </label>
                        <input
                          id="account-current-password"
                          type={showPasswords ? 'text' : 'password'}
                          autoComplete="current-password"
                          value={currentPassword}
                          onChange={(e) => setCurrentPassword(e.target.value)}
                          disabled={passwordSubmitting}
                          className="w-full px-3 py-1.5 text-xs input-modern bg-white"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="account-new-password"
                          className="block text-[11px] font-bold text-[#334155] mb-1"
                        >
                          Mật khẩu mới (tối thiểu 6 ký tự)
                        </label>
                        <div className="relative">
                          <input
                            id="account-new-password"
                            type={showPasswords ? 'text' : 'password'}
                            autoComplete="new-password"
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                            disabled={passwordSubmitting}
                            className="w-full pl-3 pr-8 py-1.5 text-xs input-modern bg-white"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPasswords((prev) => !prev)}
                            aria-label={showPasswords ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                          >
                            {showPasswords ? (
                              <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </div>
                      <div>
                        <label
                          htmlFor="account-confirm-password"
                          className="block text-[11px] font-bold text-[#334155] mb-1"
                        >
                          Nhập lại mật khẩu mới
                        </label>
                        <input
                          id="account-confirm-password"
                          type={showPasswords ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={confirmNewPassword}
                          onChange={(e) => setConfirmNewPassword(e.target.value)}
                          disabled={passwordSubmitting}
                          className="w-full px-3 py-1.5 text-xs input-modern bg-white"
                        />
                      </div>
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="submit"
                          disabled={passwordSubmitting}
                          className="flex-1 btn-3d-primary px-3 py-1.5 text-xs font-bold gap-1.5"
                        >
                          {passwordSubmitting && (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          )}
                          <span>Lưu mật khẩu</span>
                        </button>
                        <button
                          type="button"
                          disabled={passwordSubmitting}
                          onClick={() => {
                            setPasswordFormOpen(false);
                            setPasswordFeedback(null);
                          }}
                          className="px-3 py-1.5 rounded-lg border border-[#CBD5E1] bg-white text-xs font-semibold text-[#475569] hover:text-[#0F172A] cursor-pointer"
                        >
                          Hủy
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={onSignOut}
                className="w-full btn-3d-secondary gap-2 px-4 py-2 text-sm"
              >
                <LogOut className="w-4 h-4" aria-hidden="true" />
                Đăng xuất tài khoản
              </button>
            </div>
          ) : (
            <div className="space-y-4 pt-3 border-t border-[#CBD5E1]">
              <dl className="space-y-2.5 text-sm pb-3 border-b border-[#E2E8F0]">
                <div className="flex justify-between gap-2">
                  <dt className="text-[#334155] font-medium">Chế độ truy cập</dt>
                  <dd className="font-bold text-[#09090B] text-right">
                    Chế độ khách (Chỉ xem)
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#334155] font-medium">Nguồn dữ liệu</dt>
                  <dd className="font-semibold text-[#166534] text-right">
                    {sheetConnected
                      ? 'Google Sheet (Chỉ đọc)'
                      : 'Dữ liệu tổng hợp (Chỉ đọc)'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#334155] font-medium">Phạm vi</dt>
                  <dd className="font-semibold text-[#1E293B] text-right">
                    Toàn Đảng bộ xã (không chỉnh sửa)
                  </dd>
                </div>
              </dl>
              <p className="text-sm text-[#334155] leading-relaxed">
                Đăng nhập hoặc đăng ký tài khoản cán bộ (được Quản trị viên cấp quyền trên bảng Google Sheet) để cập nhật tiến độ nhiệm vụ, báo cáo chỉ tiêu hoặc quản trị hệ thống.
              </p>
              {onExitGuestMode && (
                <button
                  type="button"
                  onClick={onExitGuestMode}
                  className="w-full btn-3d-primary gap-2 px-4 py-2.5 text-sm whitespace-nowrap"
                >
                  <KeyRound className="w-4 h-4" aria-hidden="true" />
                  <span>Đăng nhập / Tạo tài khoản</span>
                </button>
              )}
            </div>
          )}
        </SectionCard>
      </aside>
    </div>
  );
}
