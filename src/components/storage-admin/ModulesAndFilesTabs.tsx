import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  Plus,
  RotateCcw,
  Save,
  Search,
  Settings2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  CentralFileMetadata,
  CentralModuleDefinition,
  FilePolicyConfig,
  SafeCentralStorageConfig,
} from '../../types/centralStorage';
import {
  downloadCentralFileBlobApi,
  fetchCentralModulesApi,
  listCentralFilesApi,
  saveCentralConfigApi,
  saveCentralModuleApi,
  updateCentralFileLifecycleApi,
  uploadCentralFileApi,
} from '../../services/centralStorageClient';
import { formatUserFacingError } from '../../utils/errorFormat';
import {
  formatBytesCompact,
  formatTimestampVi,
  readFileAsBase64,
} from './StorageUtils';

interface ModulesTabProps {
  onConfigUpdated: () => Promise<void>;
  onNotify?: (msg: string) => void;
}

export function ModulesTab({ onConfigUpdated, onNotify }: ModulesTabProps) {
  const [modules, setModules] = useState<CentralModuleDefinition[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CentralModuleDefinition | null>(null);

  const [moduleCode, setModuleCode] = useState('');
  const [moduleName, setModuleName] = useState('');
  const [sheetName, setSheetName] = useState('');
  const [driveFolderCode, setDriveFolderCode] = useState('');
  const [description, setDescription] = useState('');
  const [autoProvision, setAutoProvision] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadModules = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchCentralModulesApi();
      setModules(res.modules);
    } catch (err) {
      setError(formatUserFacingError(err, 'Không thể tải danh sách phân hệ.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadModules();
  }, []);

  const openModal = (mod: CentralModuleDefinition | null) => {
    setEditing(mod);
    setModuleCode(mod?.moduleCode ?? 'MOD_CUSTOM_');
    setModuleName(mod?.moduleName ?? '');
    setSheetName(mod?.sheetName ?? '');
    setDriveFolderCode(mod?.driveFolderCode ?? '');
    setDescription(mod?.description ?? '');
    setAutoProvision(true);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await saveCentralModuleApi({
        id: editing?.id,
        moduleCode: moduleCode.trim(),
        moduleName: moduleName.trim(),
        sheetName: sheetName.trim(),
        driveFolderCode: driveFolderCode.trim() || undefined,
        description: description.trim(),
        status: editing?.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
        autoProvision,
      });
      setModalOpen(false);
      await loadModules();
      await onConfigUpdated();
      onNotify?.(
        `Đã lưu phân hệ "${res.module.moduleName}".${
          res.provisioned.sheet || res.provisioned.drive ? ' Đã tự động đồng bộ Sheet/Drive.' : ''
        }`
      );
    } catch (err) {
      setError(formatUserFacingError(err, 'Không thể lưu phân hệ.'));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (mod: CentralModuleDefinition) => {
    try {
      const nextStatus = mod.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
      await saveCentralModuleApi({
        id: mod.id,
        moduleCode: mod.moduleCode,
        moduleName: mod.moduleName,
        sheetName: mod.sheetName,
        driveFolderCode: mod.driveFolderCode,
        description: mod.description,
        status: nextStatus,
        autoProvision: false,
      });
      await loadModules();
      await onConfigUpdated();
    } catch (err) {
      setError(formatUserFacingError(err, 'Không thể đổi trạng thái phân hệ.'));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-extrabold text-[#09090B]">
            Quản lý Phân hệ Nghiệp vụ (Dynamic Modules)
          </h3>
          <p className="text-xs text-[#475569] mt-0.5">
            Khi thêm phân hệ mới, hệ thống tự động tạo Sheet dữ liệu, thư mục Drive (DOCUMENTS, IMAGES, ATTACHMENTS) và phân quyền mặc định.
          </p>
        </div>
        <button
          type="button"
          onClick={() => openModal(null)}
          className="btn-3d-primary btn-3d-sm gap-1.5 px-3.5 py-2 text-xs shrink-0 self-start sm:self-auto"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Thêm phân hệ mới</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="p-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-xs font-semibold text-[#991B1B]">
          {error}
        </div>
      )}

      <div className="rounded-xl border border-[#DCE4EE] bg-white overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-[#CBD5E1] bg-[#F8FAFC] font-bold text-[#334155]">
              <th className="py-3 px-4">Mã / Tên phân hệ</th>
              <th className="py-3 px-4">Trang Sheet</th>
              <th className="py-3 px-4">Thư mục Drive</th>
              <th className="py-3 px-3 text-right">Bản ghi</th>
              <th className="py-3 px-3">Trạng thái</th>
              <th className="py-3 px-4 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {loading && modules.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-[#64748B]">
                  Đang tải danh sách phân hệ...
                </td>
              </tr>
            ) : (
              modules.map((m) => (
                <tr key={m.id} className="hover:bg-[#F8FAFC]">
                  <td className="py-3 px-4">
                    <div className="font-bold text-[#09090B]">{m.moduleName}</div>
                    <div className="font-mono text-[11px] text-[#64748B]">{m.moduleCode}</div>
                  </td>
                  <td className="py-3 px-4 font-mono text-[#1E293B]">{m.sheetName}</td>
                  <td className="py-3 px-4 font-mono text-[#1E293B]">
                    01_DATA_FILES/{m.driveFolderCode}
                    {m.driveFolderId && (
                      <div className="text-[10px] text-[#166534]">ID: {m.driveFolderId.slice(0, 10)}…</div>
                    )}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums font-bold">
                    {m.recordCount}
                  </td>
                  <td className="py-3 px-3">
                    <button
                      type="button"
                      onClick={() => void handleToggleStatus(m)}
                      className={`font-bold cursor-pointer ${
                        m.status === 'ACTIVE' ? 'text-[#166534]' : 'text-[#92400E]'
                      }`}
                    >
                      {m.status === 'ACTIVE' ? '● Hoạt động' : '○ Tạm ngưng'}
                    </button>
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => openModal(m)}
                      className="text-xs font-bold text-[#991B1B] hover:underline cursor-pointer"
                    >
                      Cấu hình &amp; Khởi tạo
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
        >
          <form
            onSubmit={(e) => void handleSave(e)}
            className="bg-white rounded-2xl border border-[#CBD5E1] max-w-lg w-full p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-base font-extrabold text-[#09090B]">
                {editing ? `Cập nhật phân hệ ${editing.moduleCode}` : 'Thêm phân hệ lưu trữ mới'}
              </h4>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-[#64748B] hover:text-[#09090B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold text-[#09090B] mb-1">Mã phân hệ *</label>
                <input
                  type="text"
                  required
                  disabled={Boolean(editing)}
                  value={moduleCode}
                  onChange={(e) => setModuleCode(e.target.value.toUpperCase())}
                  className="w-full px-3 py-2 font-mono rounded-lg border border-[#CBD5E1] disabled:bg-[#F8FAFC]"
                />
              </div>
              <div>
                <label className="block font-bold text-[#09090B] mb-1">Tên trang Sheet *</label>
                <input
                  type="text"
                  required
                  value={sheetName}
                  onChange={(e) => setSheetName(e.target.value)}
                  placeholder="VD: Ho_so_cong_viec"
                  className="w-full px-3 py-2 font-mono rounded-lg border border-[#CBD5E1]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-bold text-[#09090B] mb-1">Tên hiển thị phân hệ *</label>
                <input
                  type="text"
                  required
                  value={moduleName}
                  onChange={(e) => setModuleName(e.target.value)}
                  placeholder="VD: Hồ sơ Văn bản Đảng ủy"
                  className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-bold text-[#09090B] mb-1">Thư mục Drive con (trong 01_DATA_FILES)</label>
                <input
                  type="text"
                  value={driveFolderCode}
                  onChange={(e) => setDriveFolderCode(e.target.value.toUpperCase())}
                  placeholder="VD: MODULE_06"
                  className="w-full px-3 py-2 font-mono rounded-lg border border-[#CBD5E1]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-bold text-[#09090B] mb-1">Mô tả nghiệp vụ</label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1]"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-[#334155] cursor-pointer">
              <input
                type="checkbox"
                checked={autoProvision}
                onChange={(e) => setAutoProvision(e.target.checked)}
                className="accent-[#991B1B]"
              />
              <span>Tự động tạo Sheet và cây thư mục Google Drive (DOCUMENTS/IMAGES/ATTACHMENTS)</span>
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="btn-3d-secondary btn-3d-sm px-3.5 py-2 text-xs"
              >
                Đóng
              </button>
              <button
                type="submit"
                disabled={saving}
                className="btn-3d-primary btn-3d-sm px-3.5 py-2 text-xs"
              >
                {saving ? 'Đang lưu...' : 'Lưu phân hệ'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

interface FilesTabProps {
  config: SafeCentralStorageConfig;
  onConfigUpdated: () => Promise<void>;
  onNotify?: (msg: string) => void;
}

export function FilesTab({ config, onConfigUpdated, onNotify }: FilesTabProps) {
  const [files, setFiles] = useState<CentralFileMetadata[]>([]);
  const [modules, setModules] = useState<CentralModuleDefinition[]>([]);
  const [search, setSearch] = useState('');
  const [moduleFilter, setModuleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'DELETED' | 'ALL'>('ACTIVE');
  const [uploadModule, setUploadModule] = useState('MOD_DOCUMENTS');
  const [uploadSubFolder, setUploadSubFolder] = useState<'DOCUMENTS' | 'IMAGES' | 'ATTACHMENTS'>('ATTACHMENTS');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [policyOpen, setPolicyOpen] = useState(false);
  const [policyDraft, setPolicyDraft] = useState<FilePolicyConfig>(config.filePolicy);
  const [allowedExtText, setAllowedExtText] = useState(config.filePolicy.allowedExtensions.join(', '));

  const [previewFile, setPreviewFile] = useState<{
    fileName: string;
    mimeType: string;
    objectUrl: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadFilesAndModules = async () => {
    setBusy(true);
    setError(null);
    try {
      const [fRes, mRes] = await Promise.all([
        listCentralFilesApi({
          moduleCode: moduleFilter || undefined,
          status: statusFilter,
          search: search || undefined,
        }),
        fetchCentralModulesApi(),
      ]);
      setFiles(fRes.files);
      setModules(mRes.modules);
    } catch (err) {
      setError(formatUserFacingError(err, 'Không thể tải danh sách tệp.'));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void loadFilesAndModules();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moduleFilter, statusFilter]);

  const filteredFiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) =>
      `${f.fileName} ${f.moduleCode} ${f.uploadedBy} ${f.recordId}`.toLowerCase().includes(q)
    );
  }, [files, search]);

  const handleUploadSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (selected.length === 0) return;

    if (selected.length > config.filePolicy.maxFilesPerUpload) {
      setError(`Tối đa ${config.filePolicy.maxFilesPerUpload} tệp mỗi lượt tải lên.`);
      return;
    }

    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      for (const file of selected) {
        const base64Data = await readFileAsBase64(file);
        await uploadCentralFileApi({
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          base64Data,
          moduleCode: uploadModule,
          subFolder: uploadSubFolder,
        });
      }
      setNotice(`Đã tải lên thành công ${selected.length} tệp vào Google Drive.`);
      onNotify?.(`Đã tải ${selected.length} tệp lên Google Drive.`);
      await loadFilesAndModules();
      await onConfigUpdated();
    } catch (err) {
      setError(formatUserFacingError(err, 'Không thể tải tệp lên Google Drive.'));
    } finally {
      setBusy(false);
    }
  };

  const handleSavePolicy = async () => {
    setBusy(true);
    setError(null);
    try {
      const exts = allowedExtText
        .split(',')
        .map((x) => x.trim().toLowerCase().replace(/^\./, ''))
        .filter(Boolean);
      await saveCentralConfigApi({
        filePolicy: {
          ...policyDraft,
          allowedExtensions: exts,
        },
      });
      await onConfigUpdated();
      setPolicyOpen(false);
      setNotice('Đã cập nhật chính sách quản lý tệp.');
    } catch (err) {
      setError(formatUserFacingError(err, 'Không thể lưu chính sách tệp.'));
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewOrDownload = async (file: CentralFileMetadata, mode: 'preview' | 'download') => {
    setBusy(true);
    setError(null);
    try {
      const res = await downloadCentralFileBlobApi(file.fileId);
      const url = URL.createObjectURL(res.blob);
      if (mode === 'download') {
        const a = document.createElement('a');
        a.href = url;
        a.download = file.fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      } else {
        setPreviewFile({
          fileName: file.fileName,
          mimeType: res.mimeType || file.mimeType,
          objectUrl: url,
        });
      }
    } catch (err) {
      setError(formatUserFacingError(err, 'Không thể đọc tệp từ Google Drive.'));
    } finally {
      setBusy(false);
    }
  };

  const handleLifecycle = async (
    file: CentralFileMetadata,
    action: 'soft_delete' | 'restore'
  ) => {
    setBusy(true);
    setError(null);
    try {
      await updateCentralFileLifecycleApi(file.id, action);
      await loadFilesAndModules();
      await onConfigUpdated();
      setNotice(
        action === 'soft_delete'
          ? `Đã chuyển "${file.fileName}" vào 03_ARCHIVE.`
          : `Đã khôi phục "${file.fileName}".`
      );
    } catch (err) {
      setError(formatUserFacingError(err, 'Không thể cập nhật trạng thái tệp.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-extrabold text-[#09090B]">
            Quản lý Tệp Tập trung (Google Drive &amp; FILE_METADATA)
          </h3>
          <p className="text-xs text-[#475569] mt-0.5">
            Giới hạn hiện hành: tối đa {config.filePolicy.maxFileSizeMb} MB/tệp · {config.filePolicy.maxFilesPerUpload} tệp/lượt · Định dạng: {config.filePolicy.allowedExtensions.join(', ')}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPolicyOpen((v) => !v)}
            className="btn-3d-secondary btn-3d-sm gap-1.5 px-3 py-1.5 text-xs"
          >
            <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Chính sách tệp</span>
          </button>

          <select
            aria-label="Phân hệ nhận tệp"
            value={uploadModule}
            onChange={(e) => setUploadModule(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-[#CBD5E1] bg-white"
          >
            {modules.map((m) => (
              <option key={m.moduleCode} value={m.moduleCode}>
                {m.moduleName}
              </option>
            ))}
          </select>

          <select
            aria-label="Nhóm thư mục tệp"
            value={uploadSubFolder}
            onChange={(e) =>
              setUploadSubFolder(e.target.value as 'DOCUMENTS' | 'IMAGES' | 'ATTACHMENTS')
            }
            className="px-2.5 py-1.5 text-xs font-mono rounded-lg border border-[#CBD5E1] bg-white"
          >
            <option value="ATTACHMENTS">ATTACHMENTS</option>
            <option value="DOCUMENTS">DOCUMENTS</option>
            <option value="IMAGES">IMAGES</option>
          </select>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => void handleUploadSelected(e)}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            className="btn-3d-primary btn-3d-sm gap-1.5 px-3.5 py-1.5 text-xs"
          >
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Tải tệp lên Drive</span>
          </button>
        </div>
      </div>

      {config.driveStatus !== 'connected' && (
        <div className="p-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] text-xs font-semibold text-[#92400E]">
          Google Drive chưa kết nối. Hãy cấu hình và kiểm tra Root Folder tại Tab "Kết nối Google Drive" trước khi tải tệp lên.
        </div>
      )}

      {policyOpen && (
        <div className="p-4 rounded-xl border border-[#DCE4EE] bg-[#F8FAFC] space-y-3 text-xs">
          <div className="font-bold text-[#09090B]">Cấu hình Chính sách Lưu trữ Tệp</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-bold mb-1">Dung lượng tối đa (MB)</label>
              <input
                type="number"
                min={1}
                max={200}
                value={policyDraft.maxFileSizeMb}
                onChange={(e) =>
                  setPolicyDraft((p) => ({ ...p, maxFileSizeMb: Number(e.target.value) }))
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] bg-white font-mono"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">Số tệp tối đa / lần</label>
              <input
                type="number"
                min={1}
                max={50}
                value={policyDraft.maxFilesPerUpload}
                onChange={(e) =>
                  setPolicyDraft((p) => ({ ...p, maxFilesPerUpload: Number(e.target.value) }))
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] bg-white font-mono"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">Lưu trữ tạm 03_ARCHIVE (ngày)</label>
              <input
                type="number"
                min={1}
                max={365}
                value={policyDraft.autoArchiveDeletedDays}
                onChange={(e) =>
                  setPolicyDraft((p) => ({ ...p, autoArchiveDeletedDays: Number(e.target.value) }))
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] bg-white font-mono"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="block font-bold mb-1">Phần mở rộng cho phép (cách nhau dấu phẩy)</label>
              <input
                type="text"
                value={allowedExtText}
                onChange={(e) => setAllowedExtText(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] bg-white font-mono"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setPolicyOpen(false)}
              className="btn-3d-secondary btn-3d-sm px-3 py-1.5 text-xs"
            >
              Đóng
            </button>
            <button
              type="button"
              onClick={() => void handleSavePolicy()}
              className="btn-3d-primary btn-3d-sm gap-1 px-3 py-1.5 text-xs"
            >
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              Lưu chính sách
            </button>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="p-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-xs font-semibold text-[#991B1B] flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="p-3 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] text-xs font-semibold text-[#166534] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          {notice}
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-2.5" aria-hidden="true" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo tên tệp, mã hồ sơ, người tải..."
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[#CBD5E1] bg-white"
          />
        </div>
        <select
          aria-label="Lọc theo phân hệ"
          value={moduleFilter}
          onChange={(e) => setModuleFilter(e.target.value)}
          className="px-2.5 py-1.5 text-xs rounded-lg border border-[#CBD5E1] bg-white"
        >
          <option value="">Tất cả phân hệ</option>
          {modules.map((m) => (
            <option key={m.moduleCode} value={m.moduleCode}>
              {m.moduleName}
            </option>
          ))}
        </select>
        <select
          aria-label="Lọc theo trạng thái tệp"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'ACTIVE' | 'DELETED' | 'ALL')}
          className="px-2.5 py-1.5 text-xs rounded-lg border border-[#CBD5E1] bg-white"
        >
          <option value="ACTIVE">Đang lưu hành</option>
          <option value="DELETED">Trong lưu trữ (03_ARCHIVE)</option>
          <option value="ALL">Tất cả tệp</option>
        </select>
      </div>

      {/* File Table */}
      <div className="rounded-xl border border-[#DCE4EE] bg-white overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-[#CBD5E1] bg-[#F8FAFC] font-bold text-[#334155]">
              <th className="py-3 px-4">Tên tệp</th>
              <th className="py-3 px-3">Phân hệ / Hồ sơ</th>
              <th className="py-3 px-3 text-right">Dung lượng</th>
              <th className="py-3 px-3">Người tải / Thời gian</th>
              <th className="py-3 px-4 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {filteredFiles.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-10 text-center text-[#64748B]">
                  Chưa có tệp nào khớp bộ lọc hiện tại.
                </td>
              </tr>
            ) : (
              filteredFiles.map((f) => (
                <tr key={f.id} className="hover:bg-[#F8FAFC]">
                  <td className="py-3 px-4">
                    <div className="font-bold text-[#09090B]">{f.fileName}</div>
                    <div className="font-mono text-[10px] text-[#64748B]">
                      .{f.extension} · {f.folderPath} · {f.status === 'DELETED' ? 'Đã chuyển 03_ARCHIVE' : 'Hoạt động'}
                    </div>
                  </td>
                  <td className="py-3 px-3 font-mono text-[#1E293B]">
                    <div>{f.moduleCode}</div>
                    {f.recordId && <div className="text-[11px] text-[#64748B]">ID: {f.recordId}</div>}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums">
                    {formatBytesCompact(f.sizeBytes)}
                  </td>
                  <td className="py-3 px-3 text-[#475569]">
                    <div>{f.uploadedBy}</div>
                    <div className="font-mono text-[11px]">{formatTimestampVi(f.uploadedAtIso)}</div>
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handlePreviewOrDownload(f, 'preview')}
                        className="p-1.5 rounded text-[#1E40AF] hover:bg-[#EFF6FF] cursor-pointer"
                        title="Xem trước"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handlePreviewOrDownload(f, 'download')}
                        className="p-1.5 rounded text-[#166534] hover:bg-[#F0FDF4] cursor-pointer"
                        title="Tải xuống"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      {f.status === 'DELETED' ? (
                        <button
                          type="button"
                          onClick={() => void handleLifecycle(f, 'restore')}
                          className="p-1.5 rounded text-[#166534] hover:bg-[#F0FDF4] cursor-pointer"
                          title="Khôi phục từ lưu trữ"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleLifecycle(f, 'soft_delete')}
                          className="p-1.5 rounded text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer"
                          title="Xóa mềm vào 03_ARCHIVE"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Preview Modal */}
      {previewFile && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl border border-[#CBD5E1] max-w-3xl w-full p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="font-bold text-sm text-[#09090B] truncate">{previewFile.fileName}</div>
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(previewFile.objectUrl);
                  setPreviewFile(null);
                }}
                className="p-1 text-[#64748B] hover:text-[#09090B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="border border-[#E2E8F0] rounded-xl overflow-hidden bg-[#F8FAFC] max-h-[70vh] flex items-center justify-center">
              {previewFile.mimeType.startsWith('image/') ? (
                <img
                  src={previewFile.objectUrl}
                  alt={previewFile.fileName}
                  className="max-h-[68vh] object-contain"
                />
              ) : (
                <iframe
                  title={previewFile.fileName}
                  src={previewFile.objectUrl}
                  className="w-full h-[65vh] bg-white"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
