import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Eye,
  FileText,
  HardDrive,
  Loader2,
  Lock,
  RefreshCw,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { extractCompletionWithAi } from '../services/aiClient';
import {
  COMMUNE_UNITS,
  DEFAULT_STORAGE_CONFIG,
  FOCAL_AGENCIES,
  LEADER_ROLES,
  PARTY_CELLS,
  STANDING_LEADERS,
  StorageConfigRecord,
  StoredTaskStatus,
  TASK_FIELDS,
  TASK_SOURCES,
  TaskItem,
  UnitCategory,
  UnitConfig,
  UserProfileRecord,
} from '../types/domain';
import type { CentralFileMetadata } from '../types/centralStorage';
import {
  downloadCentralFileBlobApi,
  listCentralFilesApi,
} from '../services/centralStorageClient';
import {
  deleteDriveFile,
  uploadDocumentToGoogleDrive,
} from '../services/googleDriveService';
import { getDriveAccessToken } from '../firebase';
import {
  DRIVE_FILE_INPUT_ACCEPT,
  loadTaskDriveAttachments,
  mergeAttachmentNameString,
  removeAttachmentNameString,
  saveTaskDriveAttachments,
  validateDriveAttachmentFile,
  type TaskDriveAttachment,
} from '../utils/driveConnectionLogic';
import {
  deletePublicDriveFileApi,
  listPublicDriveFilesApi,
  PublicDriveClientError,
  recordExternalPublicDriveFileApi,
  uploadFileToPublicDriveApi,
} from '../services/publicDriveClient';
import type { PublicDriveDefaultConfig, PublicDriveFileItem } from '../utils/publicDriveLogic';
import {
  computeQuickDeadlineIso,
  describeDeadlineDelta,
  QUICK_DEADLINE_PRESETS,
  suggestNextTaskCode,
  TASK_PRIORITY_OPTIONS,
} from '../utils/taskFormHelpers';
import { formatBytesCompact } from './storage-admin/StorageUtils';
import { getDerivedTaskStatus, validateTaskInput } from '../utils/taskLogic';
import { formatUserFacingError } from '../utils/errorFormat';
import { canEditSpecificTask, RoleCapabilities } from '../utils/permissions';
import { getSliderTrackStyle } from '../utils/sliderUtils';
import { StatusText } from './StatusText';
import { GoogleSignInButton } from './GoogleSignInButton';
import { DriveConfirmDeleteModal } from './DriveConfirmDeleteModal';

export type AssignableUserOption = Pick<
  UserProfileRecord,
  'uid' | 'displayName' | 'unitId' | 'unitName' | 'jobTitle' | 'active'
>;

interface TaskDrawerProps {
  mode: 'create' | 'edit';
  task: TaskItem | null;
  existingTaskCodes?: string[];
  units: UnitConfig[];
  users: AssignableUserOption[];
  capabilities: RoleCapabilities;
  currentProfile: UserProfileRecord | null;
  prefillUnit?: UnitConfig | null;
  prefillAssignee?: AssignableUserOption | null;
  referenceDateIso: string;
  storageConfig?: StorageConfigRecord | null;
  publicDriveConfig?: PublicDriveDefaultConfig | null;
  driveTokenReady?: boolean;
  driveConnectedEmail?: string;
  driveConnecting?: boolean;
  onConnectGoogleDrive?: () => Promise<boolean>;
  onDriveFoldersSynced?: (folders: {
    rootFolderId: string;
    docsFolderId: string;
    backupsFolderId: string;
  }) => void;
  onClose: () => void;
  onSave: (
    payload: Omit<TaskItem, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>,
    existingId?: string,
    presetNewId?: string
  ) => Promise<void> | void;
  onDelete?: (task: TaskItem) => Promise<void> | void;
}

export function TaskDrawer({
  mode,
  task,
  existingTaskCodes = [],
  units,
  users,
  capabilities,
  currentProfile,
  prefillUnit,
  prefillAssignee,
  referenceDateIso,
  storageConfig,
  publicDriveConfig = null,
  driveTokenReady = false,
  driveConnectedEmail = '',
  driveConnecting = false,
  onConnectGoogleDrive,
  onDriveFoldersSynced,
  onClose,
  onSave,
  onDelete,
}: TaskDrawerProps) {
  const activeUnits = useMemo(() => units.filter((u) => u.active), [units]);

  // Pre-generate a stable task ID in create mode so files uploaded right inside the form link 1-to-1 on save
  const [draftTaskId] = useState<string>(() => task?.id || `task_${Date.now()}`);
  const effectiveTaskId = mode === 'edit' && task?.id ? task.id : draftTaskId;

  const initialCategory: UnitCategory =
    task?.unitCategory ?? prefillUnit?.category ?? 'commune';

  const resolveInitialUnit = (): { id: string; name: string } => {
    if (task) {
      const byId = task.unitId ? units.find((u) => u.id === task.unitId) : undefined;
      const byName = units.find((u) => u.name === task.leadUnit);
      const matched = byId ?? byName;
      return {
        id: task.unitId || matched?.id || '',
        name: task.leadUnit || matched?.name || COMMUNE_UNITS[0],
      };
    }
    if (prefillUnit) {
      return { id: prefillUnit.id, name: prefillUnit.name };
    }
    const firstActive = activeUnits.find((u) => u.category === initialCategory);
    if (firstActive) {
      return { id: firstActive.id, name: firstActive.name };
    }
    return {
      id: '',
      name: initialCategory === 'commune' ? COMMUNE_UNITS[0] : PARTY_CELLS[0],
    };
  };

  const initialUnit = resolveInitialUnit();
  const initialSource = task?.source ?? TASK_SOURCES[1];

  const [code, setCode] = useState<string>(() =>
    mode === 'edit'
      ? task?.code ?? ''
      : suggestNextTaskCode(initialSource, existingTaskCodes)
  );
  const [codeManuallyEdited, setCodeManuallyEdited] = useState<boolean>(mode === 'edit');
  const [title, setTitle] = useState(task?.title ?? '');
  const [source, setSource] = useState(initialSource);
  const [documentRef, setDocumentRef] = useState(task?.documentRef ?? '');
  const [attachmentName, setAttachmentName] = useState(task?.attachmentName ?? '');
  const [field, setField] = useState(task?.field ?? TASK_FIELDS[1]);
  const [unitCategory, setUnitCategory] = useState<UnitCategory>(initialCategory);
  const [unitId, setUnitId] = useState<string>(initialUnit.id);
  const [leadUnit, setLeadUnit] = useState<string>(initialUnit.name);
  const [assigneeUid, setAssigneeUid] = useState<string>(
    task?.assigneeUid ?? prefillAssignee?.uid ?? ''
  );
  const [assigneeName, setAssigneeName] = useState<string>(
    task?.assigneeName ?? prefillAssignee?.displayName ?? ''
  );
  const [coordinatingUnits, setCoordinatingUnits] = useState(task?.coordinatingUnits ?? '');
  const [focalAgency, setFocalAgency] = useState(task?.focalAgency ?? FOCAL_AGENCIES[0]);
  const [primaryLeader, setPrimaryLeader] = useState(task?.primaryLeader ?? STANDING_LEADERS[0]);
  const [leaderRole, setLeaderRole] = useState(task?.leaderRole ?? LEADER_ROLES[0]);
  const [secondaryLeaders, setSecondaryLeaders] = useState(task?.secondaryLeaders ?? '');
  const [weight, setWeight] = useState<number>(task?.weight ?? 1);
  const [deadline, setDeadline] = useState(task?.deadline ?? '');
  const [completedDate, setCompletedDate] = useState(task?.completedDate ?? '');
  const [status, setStatus] = useState<StoredTaskStatus>(task?.status ?? 'in_progress');
  const [progress, setProgress] = useState<number>(task?.progress ?? 0);
  const [resultSummary, setResultSummary] = useState(task?.resultSummary ?? '');

  // Collapsible secondary fields — collapsed by default in create mode for a streamlined flow
  const hasSecondaryValues = Boolean(
    task?.coordinatingUnits?.trim() ||
      task?.secondaryLeaders?.trim() ||
      (task?.focalAgency && task.focalAgency !== FOCAL_AGENCIES[0]) ||
      (task?.leaderRole && task.leaderRole !== LEADER_ROLES[0])
  );
  const [showExtraOptions, setShowExtraOptions] = useState<boolean>(
    mode === 'edit' && hasSecondaryValues
  );

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [analyzingCompletion, setAnalyzingCompletion] = useState(false);
  const [aiNotice, setAiNotice] = useState<string | null>(null);

  const handleAnalyzeCompletion = async () => {
    if (analyzingCompletion) return;
    setAnalyzingCompletion(true);
    setAiNotice(null);
    setSubmitError(null);
    try {
      const allFiles = [...sharedPublicFiles, ...browserDriveFiles, ...driveFiles];
      if (allFiles.length === 0) {
        setSubmitError('Vui lòng tải lên hoặc đính kèm văn bản hoàn thành trước khi phân tích AI.');
        fileInputRef.current?.click();
        setAnalyzingCompletion(false);
        return;
      }
      const targetMeta = allFiles[0];
      const fileId = targetMeta.fileId || (targetMeta as any).id;
      const { blob, fileName, mimeType } = await downloadCentralFileBlobApi(fileId);
      const arrayBuf = await blob.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const base64Data = btoa(binary);

      const res = await extractCompletionWithAi({
        file: {
          name: fileName || targetMeta.fileName || 'tai-lieu-hoan-thanh.pdf',
          mimeType: mimeType || 'application/pdf',
          base64Data,
        },
        text: `Nhiệm vụ: ${title}. Đơn vị chủ trì: ${leadUnit}. Hãy phân tích văn bản hoàn thành của đơn vị để cập nhật kết quả thực hiện.`,
      });

      if (res.completion) {
        setResultSummary(res.completion.resultSummary);
        setProgress(res.completion.progress ?? 100);
        setStatus(res.completion.status ?? 'completed');
        if (res.completion.completedDate) {
          setCompletedDate(res.completion.completedDate);
        } else if (!completedDate) {
          setCompletedDate(referenceDateIso);
        }
        const assignedFileName = fileName || targetMeta.fileName;
        if (assignedFileName && !attachmentName.includes(assignedFileName)) {
          setAttachmentName((prev) => mergeAttachmentNameString(prev, assignedFileName));
        }
        setAiNotice('Đã phân tích văn bản hoàn thành bằng AI và tự động điền thông tin kết quả thành công!');
      } else {
        setSubmitError('AI không đọc được thông tin kết quả từ tệp này.');
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Lỗi phân tích văn bản hoàn thành bằng AI.');
    } finally {
      setAnalyzingCompletion(false);
    }
  };
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Direct Drive File Upload & Attachments (available in BOTH create & edit modes!)
  const [sharedPublicFiles, setSharedPublicFiles] = useState<PublicDriveFileItem[]>([]);
  const [browserDriveFiles, setBrowserDriveFiles] = useState<TaskDriveAttachment[]>([]);
  const [driveFiles, setDriveFiles] = useState<CentralFileMetadata[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [uploadingLabel, setUploadingLabel] = useState('');
  const [isDragActive, setIsDragActive] = useState(false);
  const [deletingDriveFile, setDeletingDriveFile] = useState(false);
  const [pendingDeleteDriveFile, setPendingDeleteDriveFile] =
    useState<TaskDriveAttachment | null>(null);
  const [pendingDeleteSharedFile, setPendingDeleteSharedFile] =
    useState<PublicDriveFileItem | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [fileErrorPublicUrl, setFileErrorPublicUrl] = useState<string>('');
  const [fileSuccess, setFileSuccess] = useState<string | null>(null);
  const [previewAsset, setPreviewAsset] = useState<{
    fileName: string;
    mimeType: string;
    url: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const taskPerms = useMemo(
    () => canEditSpecificTask(mode === 'edit' ? task : null, capabilities, currentProfile),
    [mode, task, capabilities, currentProfile]
  );

  const isCompletedLocked =
    mode === 'edit' && task?.status === 'completed' && !capabilities.canEditCompletedTask;
  const isAssignmentLocked = !taskPerms.canEditAssignment;
  const isSpecialistLocked = !taskPerms.canAssignUnitSpecialist;
  const isProgressLocked = !taskPerms.canEditProgress;
  const canDeleteCurrentTask =
    mode === 'edit' && Boolean(task) && Boolean(onDelete) && taskPerms.canDelete;
  const canUploadFiles =
    !capabilities.isGuest && (mode === 'create' ? !isAssignmentLocked : !isProgressLocked);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (mode === 'edit' && task?.id) {
      setBrowserDriveFiles(loadTaskDriveAttachments(task.id));
    } else {
      setBrowserDriveFiles([]);
    }
  }, [mode, task?.id]);

  useEffect(() => {
    let active = true;
    if (mode === 'edit' && task?.id && !capabilities.isGuest) {
      setLoadingFiles(true);
      Promise.allSettled([
        listPublicDriveFilesApi({ taskId: task.id, folderKind: 'docs' }),
        listCentralFilesApi({ moduleCode: 'MOD_TASKS', recordId: task.id, status: 'ACTIVE' }),
      ])
        .then(([pubRes, centralRes]) => {
          if (!active) return;
          if (pubRes.status === 'fulfilled') {
            setSharedPublicFiles(pubRes.value.files);
          }
          if (centralRes.status === 'fulfilled') {
            setDriveFiles(centralRes.value.files);
          }
        })
        .finally(() => {
          if (active) setLoadingFiles(false);
        });
    } else {
      setSharedPublicFiles([]);
      setDriveFiles([]);
    }
    return () => {
      active = false;
    };
  }, [mode, task?.id, capabilities.isGuest]);

  useEffect(() => {
    return () => {
      if (previewAsset?.url) {
        URL.revokeObjectURL(previewAsset.url);
      }
    };
  }, [previewAsset]);

  const handleSourceChange = (nextSource: string) => {
    setSource(nextSource);
    if (mode === 'create' && !codeManuallyEdited) {
      setCode(suggestNextTaskCode(nextSource, existingTaskCodes));
    }
  };

  const handleSuggestTaskCode = () => {
    const suggested = suggestNextTaskCode(source, existingTaskCodes);
    setCode(suggested);
    setCodeManuallyEdited(false);
  };

  const uploadSingleTaskFile = async (file: File): Promise<boolean> => {
    const validation = validateDriveAttachmentFile({
      name: file.name,
      size: file.size,
      type: file.type,
    });
    if (!validation.valid) {
      setFileError(validation.error || 'Định dạng hoặc kích thước tệp không hợp lệ.');
      return false;
    }

    const publicDocsUrl =
      publicDriveConfig?.docsFolderUrl || publicDriveConfig?.rootFolderUrl || '';
    const resolvedTaskCode = code.trim() || task?.code || '';

    // 1) Primary path: Upload directly via Global Default Public Drive (ZERO Google login required!)
    if (publicDriveConfig?.enabled) {
      try {
        const uploaded = await uploadFileToPublicDriveApi({
          file,
          fileName: file.name,
          mimeType: validation.inferredMimeType,
          folderKind: 'docs',
          taskId: effectiveTaskId,
          taskCode: resolvedTaskCode,
        });
        setSharedPublicFiles((prev) => [
          uploaded.file,
          ...prev.filter((item) => item.fileId !== uploaded.file.fileId),
        ]);
        setAttachmentName((prev) => mergeAttachmentNameString(prev, uploaded.file.fileName));
        setFileSuccess(
          `Đã tải "${uploaded.file.fileName}" lên kho Google Drive mặc định của cơ quan.`
        );
        return true;
      } catch (bridgeErr) {
        if (
          !(
            bridgeErr instanceof PublicDriveClientError &&
            bridgeErr.code === 'APPS_SCRIPT_DRIVE_UPGRADE_NEEDED'
          )
        ) {
          throw bridgeErr;
        }
        const activeToken = getDriveAccessToken();
        if (!activeToken) {
          setFileError(
            'Cầu nối tải tự động trên tài khoản nguồn chưa cập nhật mã Drive mới. Bạn có thể bấm "Mở thư mục công khai" để tải tệp trực tiếp hoặc kết nối Google Drive.'
          );
          setFileErrorPublicUrl(bridgeErr.publicFolderUrl || publicDocsUrl);
          return false;
        }
      }
    }

    // 2) Fallback: Browser Google OAuth token
    let token = getDriveAccessToken();
    if (!token && onConnectGoogleDrive) {
      const connected = await onConnectGoogleDrive();
      if (connected) {
        token = getDriveAccessToken();
      }
    }
    if (!token) {
      setFileError(
        publicDriveConfig?.enabled
          ? 'Vui lòng mở đường link thư mục công khai hoặc nhờ Quản trị viên cập nhật cầu nối tài khoản nguồn.'
          : 'Vui lòng bấm "Kết nối Google Drive" để tải trực tiếp tệp giao việc lên kho lưu trữ.'
      );
      if (publicDocsUrl) setFileErrorPublicUrl(publicDocsUrl);
      return false;
    }

    const driveConfig = {
      ...DEFAULT_STORAGE_CONFIG.googleDrive,
      ...(storageConfig?.googleDrive ?? {}),
      ...(publicDriveConfig?.enabled
        ? {
            rootFolderId: publicDriveConfig.rootFolderId,
            rootFolderName: publicDriveConfig.rootFolderName,
            docsFolderId: publicDriveConfig.docsFolderId,
            docsFolderName: publicDriveConfig.docsFolderName,
            backupsFolderId: publicDriveConfig.backupsFolderId,
            backupsFolderName: publicDriveConfig.backupsFolderName,
          }
        : {}),
    };
    const uploaded = await uploadDocumentToGoogleDrive(token, driveConfig, file, {
      taskCode: resolvedTaskCode,
    });

    onDriveFoldersSynced?.({
      rootFolderId: uploaded.folders.rootFolderId,
      docsFolderId: uploaded.folders.docsFolderId,
      backupsFolderId: uploaded.folders.backupsFolderId,
    });

    if (publicDriveConfig?.enabled) {
      const rec = await recordExternalPublicDriveFileApi({
        fileId: uploaded.fileId,
        fileName: uploaded.fileName,
        mimeType: validation.inferredMimeType,
        sizeBytes: uploaded.byteSize,
        webViewLink: uploaded.webViewLink,
        folderId: uploaded.folders.docsFolderId,
        folderKind: 'docs',
        taskId: effectiveTaskId,
        taskCode: resolvedTaskCode,
      }).catch(() => null);
      if (rec?.file) {
        setSharedPublicFiles((prev) => [
          rec.file,
          ...prev.filter((item) => item.fileId !== rec.file.fileId),
        ]);
      }
    } else {
      const entry: TaskDriveAttachment = {
        fileId: uploaded.fileId,
        fileName: uploaded.fileName,
        mimeType: validation.inferredMimeType,
        byteSize: uploaded.byteSize,
        webViewLink: uploaded.webViewLink,
        uploadedAtIso: uploaded.uploadedAtIso,
        uploadedBy: currentProfile?.displayName || driveConnectedEmail || 'Cán bộ',
        folderName: uploaded.folders.docsFolderName,
      };
      setBrowserDriveFiles((prev) => {
        const next = [entry, ...prev.filter((item) => item.fileId !== entry.fileId)];
        saveTaskDriveAttachments(effectiveTaskId, next);
        return next;
      });
    }

    setAttachmentName((prev) => mergeAttachmentNameString(prev, uploaded.fileName));
    setFileSuccess(
      `Đã tải "${uploaded.fileName}" lên Google Drive (${uploaded.folders.docsFolderName}).`
    );
    return true;
  };

  const processSelectedFiles = async (selected: File[]) => {
    if (!canUploadFiles || selected.length === 0) return;

    setUploadingFile(true);
    setFileError(null);
    setFileErrorPublicUrl('');
    setFileSuccess(null);
    let successCount = 0;

    try {
      for (let i = 0; i < selected.length; i += 1) {
        const file = selected[i];
        setUploadingLabel(
          selected.length > 1
            ? `Đang tải tệp ${i + 1}/${selected.length}: ${file.name}`
            : `Đang tải "${file.name}"…`
        );
        const ok = await uploadSingleTaskFile(file);
        if (ok) {
          successCount += 1;
        } else {
          break;
        }
      }
      if (selected.length > 1 && successCount === selected.length) {
        setFileSuccess(
          `Đã tải thành công ${successCount} tệp giao việc lên kho Google Drive.`
        );
      }
    } catch (err) {
      setFileError(
        formatUserFacingError(
          err,
          'Không thể tải tệp lên Google Drive. Vui lòng kiểm tra kết nối.'
        )
      );
    } finally {
      setUploadingFile(false);
      setUploadingLabel('');
    }
  };

  const handleDriveFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    void processSelectedFiles(files);
  };

  const handleDropZoneDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragActive(false);
    if (!canUploadFiles || uploadingFile) return;
    const files = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
    void processSelectedFiles(files);
  };

  const handleConfirmDeleteDriveAttachment = async () => {
    if (pendingDeleteSharedFile) {
      setDeletingDriveFile(true);
      setFileError(null);
      setFileSuccess(null);
      try {
        await deletePublicDriveFileApi(pendingDeleteSharedFile.fileId);
        setSharedPublicFiles((prev) =>
          prev.filter((item) => item.fileId !== pendingDeleteSharedFile.fileId)
        );
        setAttachmentName((prev) =>
          removeAttachmentNameString(prev, pendingDeleteSharedFile.fileName)
        );
        setFileSuccess(
          `Đã xóa tệp "${pendingDeleteSharedFile.fileName}" khỏi kho Google Drive mặc định.`
        );
      } catch (err) {
        setFileError(
          formatUserFacingError(err, 'Không thể xóa tệp khỏi kho Google Drive mặc định.')
        );
      } finally {
        setDeletingDriveFile(false);
        setPendingDeleteSharedFile(null);
      }
      return;
    }

    if (!pendingDeleteDriveFile) return;
    setDeletingDriveFile(true);
    setFileError(null);
    setFileSuccess(null);
    try {
      let token = getDriveAccessToken();
      if (!token && onConnectGoogleDrive) {
        const connected = await onConnectGoogleDrive();
        if (connected) {
          token = getDriveAccessToken();
        }
      }
      if (!token) {
        setFileError(
          'Phiên Google Drive đã hết hạn. Vui lòng kết nối lại trước khi xóa tệp trên Google Drive.'
        );
        setPendingDeleteDriveFile(null);
        return;
      }

      await deleteDriveFile(token, pendingDeleteDriveFile.fileId);
      setBrowserDriveFiles((prev) => {
        const next = prev.filter(
          (item) => item.fileId !== pendingDeleteDriveFile.fileId
        );
        saveTaskDriveAttachments(effectiveTaskId, next);
        return next;
      });
      setAttachmentName((prev) =>
        removeAttachmentNameString(prev, pendingDeleteDriveFile.fileName)
      );
      setFileSuccess(
        `Đã xóa tệp "${pendingDeleteDriveFile.fileName}" khỏi Google Drive.`
      );
    } catch (err) {
      setFileError(formatUserFacingError(err, 'Không thể xóa tệp khỏi Google Drive.'));
    } finally {
      setDeletingDriveFile(false);
      setPendingDeleteDriveFile(null);
    }
  };

  const handleDownloadDriveFile = async (meta: CentralFileMetadata) => {
    setFileError(null);
    try {
      const { blob, fileName } = await downloadCentralFileBlobApi(meta.fileId);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName || meta.fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setFileError(formatUserFacingError(err, 'Không thể tải tệp từ Google Drive.'));
    }
  };

  const handlePreviewDriveFile = async (meta: CentralFileMetadata) => {
    setFileError(null);
    try {
      const { blob, fileName, mimeType } = await downloadCentralFileBlobApi(meta.fileId);
      const url = URL.createObjectURL(blob);
      setPreviewAsset({
        fileName: fileName || meta.fileName,
        mimeType: mimeType || meta.mimeType,
        url,
      });
    } catch (err) {
      setFileError(formatUserFacingError(err, 'Không thể xem trước tệp này.'));
    }
  };

  const categoryUnits = useMemo(() => {
    const fromCatalog = activeUnits.filter((u) => u.category === unitCategory);
    if (fromCatalog.length > 0) return fromCatalog;
    const fallbackNames = unitCategory === 'commune' ? COMMUNE_UNITS : PARTY_CELLS;
    return fallbackNames.map((name, i) => ({
      id: `${unitCategory}_${i}`,
      name,
    }));
  }, [activeUnits, unitCategory]);

  const focalAgencyOptions = useMemo(() => {
    const dynamic = activeUnits.filter((u) => u.isFocalAgency).map((u) => u.name);
    const base = dynamic.length > 0 ? dynamic : [...FOCAL_AGENCIES];
    if (focalAgency && !base.includes(focalAgency)) {
      return [focalAgency, ...base];
    }
    return base;
  }, [activeUnits, focalAgency]);

  const unitAssignees = useMemo(() => {
    return users.filter(
      (u) =>
        u.active &&
        ((unitId && u.unitId === unitId) || (leadUnit && u.unitName === leadUnit))
    );
  }, [users, unitId, leadUnit]);

  const handleCategoryChange = (nextCat: UnitCategory) => {
    setUnitCategory(nextCat);
    const nextList = activeUnits.filter((u) => u.category === nextCat);
    if (nextList.length > 0) {
      const stillExists = nextList.find((u) => u.name === leadUnit || u.id === unitId);
      if (stillExists) {
        setUnitId(stillExists.id);
        setLeadUnit(stillExists.name);
      } else {
        setUnitId(nextList[0].id);
        setLeadUnit(nextList[0].name);
        setAssigneeUid('');
        setAssigneeName('');
      }
    } else {
      const fallback = nextCat === 'commune' ? COMMUNE_UNITS : PARTY_CELLS;
      if (!(fallback as readonly string[]).includes(leadUnit)) {
        setUnitId('');
        setLeadUnit(fallback[0]);
        setAssigneeUid('');
        setAssigneeName('');
      }
    }
  };

  const handleLeadUnitChange = (selectedValue: string) => {
    const matched = categoryUnits.find(
      (u) => u.id === selectedValue || u.name === selectedValue
    );
    if (matched) {
      const isCatalogId = activeUnits.some((u) => u.id === matched.id);
      setUnitId(isCatalogId ? matched.id : '');
      setLeadUnit(matched.name);
      if (
        assigneeUid &&
        !users.some(
          (u) =>
            u.uid === assigneeUid &&
            ((isCatalogId && u.unitId === matched.id) || u.unitName === matched.name)
        )
      ) {
        setAssigneeUid('');
        setAssigneeName('');
      }
    } else {
      setUnitId('');
      setLeadUnit(selectedValue);
      setAssigneeUid('');
      setAssigneeName('');
    }
  };

  const handleAssigneeChange = (nextUid: string) => {
    setAssigneeUid(nextUid);
    if (!nextUid) {
      setAssigneeName('');
      return;
    }
    const found = users.find((u) => u.uid === nextUid);
    setAssigneeName(found?.displayName ?? '');
  };

  const handleStatusChange = (nextStatus: StoredTaskStatus) => {
    setStatus(nextStatus);
    if (nextStatus === 'completed') {
      setProgress(100);
      if (!completedDate) setCompletedDate(referenceDateIso);
    } else if (progress === 100) {
      setProgress(80);
      setCompletedDate('');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isProgressLocked || uploadingFile) return;

    const validation = validateTaskInput({
      code,
      title,
      source,
      field,
      leadUnit,
      primaryLeader,
      deadline,
      completedDate,
      progress,
      weight,
    });

    if (!validation.valid) {
      setErrors(validation.errors);
      return;
    }

    setErrors({});
    setSubmitError(null);
    setSaving(true);
    try {
      await onSave(
        {
          code: code.trim(),
          title: title.trim(),
          source: source.trim(),
          documentRef: documentRef.trim(),
          attachmentName: attachmentName.trim(),
          field: field.trim(),
          unitId: unitId.trim(),
          leadUnit: leadUnit.trim(),
          unitCategory,
          assigneeUid: assigneeUid.trim(),
          assigneeName: assigneeName.trim(),
          coordinatingUnits: coordinatingUnits.trim(),
          focalAgency: focalAgency.trim(),
          primaryLeader: primaryLeader.trim(),
          leaderRole: leaderRole.trim(),
          secondaryLeaders: secondaryLeaders.trim(),
          weight,
          deadline,
          completedDate: status === 'completed' ? completedDate || referenceDateIso : '',
          status,
          progress: status === 'completed' ? 100 : progress,
          resultSummary: resultSummary.trim(),
        },
        task?.id,
        mode === 'create' ? draftTaskId : undefined
      );
      onClose();
    } catch (err) {
      setSubmitError(formatUserFacingError(err, 'Không thể lưu nhiệm vụ. Vui lòng thử lại.'));
    } finally {
      setSaving(false);
    }
  };

  const derivedPreview = getDerivedTaskStatus({ status, deadline }, referenceDateIso);
  const deadlineDelta = useMemo(
    () => describeDeadlineDelta(deadline, referenceDateIso),
    [deadline, referenceDateIso]
  );

  const selectedUnitValue = useMemo(() => {
    const byId = categoryUnits.find((u) => u.id === unitId);
    if (byId) return byId.id;
    const byName = categoryUnits.find((u) => u.name === leadUnit);
    return byName?.id ?? leadUnit;
  }, [categoryUnits, unitId, leadUnit]);

  const totalUploadedCount =
    sharedPublicFiles.length + browserDriveFiles.length + driveFiles.length;

  const inputClass =
    'w-full px-3 py-2 text-sm input-modern placeholder:text-[#64748B]';

  const publicDocsUrl =
    publicDriveConfig?.docsFolderUrl || publicDriveConfig?.rootFolderUrl || '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-end bg-[#09090B]/50 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="task-drawer-title"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 w-full sm:max-w-2xl glass-drawer-panel h-[92dvh] sm:h-full rounded-t-3xl sm:rounded-t-none sm:rounded-l-2xl flex flex-col overflow-hidden mobile-sheet-enter sm:animate-none">
        {/* Top Crimson Institutional Accent */}
        <span
          aria-hidden="true"
          className="h-[3.5px] w-full bg-gradient-to-r from-[#991B1B] via-[#F59E0B] via-50% to-[#6366F1] shrink-0"
        />

        {/* Mobile Bottom-Sheet Drag Handle */}
        <div className="sm:hidden pt-2 pb-0.5 flex justify-center shrink-0">
          <span aria-hidden="true" className="w-10 h-1 rounded-full bg-[#94A3B8]/70" />
        </div>

        {/* Drawer Header */}
        <div className="px-4 sm:px-6 py-3 sm:py-4 glass-section-header flex items-center justify-between gap-3 sm:gap-4">
          <div className="min-w-0">
            <h2
              id="task-drawer-title"
              className="text-base sm:text-lg font-extrabold tracking-tight text-[#09090B] truncate"
            >
              {mode === 'create'
                ? 'Giao nhiệm vụ mới'
                : `${task?.code} · ${task?.documentRef || 'Chi tiết nhiệm vụ'}`}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#475569]">
              <StatusText status={derivedPreview} />
              {mode === 'create' ? (
                <>
                  <span aria-hidden="true" className="hidden sm:inline">·</span>
                  <span>Điền 3 bước gọn, tải trực tiếp tệp không mật</span>
                </>
              ) : isCompletedLocked ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-[#334155]">
                    Nhiệm vụ đã hoàn thành (chỉ Quản trị viên được điều chỉnh)
                  </span>
                </>
              ) : null}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ chi tiết nhiệm vụ"
            className="btn-3d-secondary btn-3d-sm min-w-[40px] min-h-[40px] p-2 text-[#1E293B] hover:text-[#09090B] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Streamlined 3-Block Form Body */}
        <form
          onSubmit={handleSubmit}
          noValidate
          className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 sm:py-5 space-y-6 text-sm"
        >
          {aiNotice && (
            <div
              role="status"
              className="px-4 py-3 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] flex items-start gap-2.5 text-[13px] font-semibold text-[#166534]"
            >
              <Sparkles className="w-4 h-4 text-[#22C55E] shrink-0 mt-0.5" aria-hidden="true" />
              <span>{aiNotice}</span>
            </div>
          )}

          {submitError && (
            <div
              role="alert"
              className="px-4 py-3 rounded-xl bg-[#FEF2F2] border border-[#F5C2C2] flex items-start gap-2.5 text-[13px] font-semibold text-[#991B1B]"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{submitError}</span>
            </div>
          )}

          {/* Role Context Notices (Edit mode only) */}
          {mode === 'edit' && !isCompletedLocked && !capabilities.isAdmin && capabilities.isLeader && (
            <div className="px-4 py-3 bg-[#FFFBEB] border border-[#F6D28B] rounded-xl flex items-start gap-2.5 text-[13px] text-[#78350F]">
              <Lock className="w-4 h-4 text-[#B45309] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Quyền <strong className="text-[#09090B]">Lãnh đạo Đảng ủy</strong>: được điều chỉnh nội dung, phân công và đôn đốc tiến độ nhiệm vụ chưa hoàn thành.
              </span>
            </div>
          )}

          {mode === 'edit' && !isCompletedLocked && !capabilities.isAdmin && !capabilities.isLeader && capabilities.isUnitLeader && taskPerms.canEditProgress && (
            <div className="px-4 py-3 bg-[#EFF6FF] border border-[#BFDBFE] rounded-xl flex items-start gap-2.5 text-[13px] text-[#1E3A8A]">
              <Lock className="w-4 h-4 text-[#1E40AF] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Quyền <strong className="text-[#09090B]">Lãnh đạo đơn vị chuyên môn</strong>: phân công <strong className="text-[#09090B]">Chuyên viên phụ trách</strong> và cập nhật tiến độ, kết quả nhiệm vụ.
              </span>
            </div>
          )}

          {mode === 'edit' && !isCompletedLocked && !capabilities.isAdmin && !capabilities.isLeader && !capabilities.isUnitLeader && capabilities.isMember && taskPerms.canEditProgress && (
            <div className="px-4 py-3 bg-[#FFF8F6] border border-[#F3C6C6] rounded-xl flex items-start gap-2.5 text-[13px] text-[#1E293B]">
              <Lock className="w-4 h-4 text-[#991B1B] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Quyền <strong className="text-[#09090B]">Chuyên viên phụ trách</strong>: cập nhật trực tiếp trạng thái, tiến độ (%) và báo cáo kết quả bên dưới.
              </span>
            </div>
          )}

          {mode === 'edit' && capabilities.isGuest && (
            <div className="px-4 py-3 bg-[#F8FAFC] border border-[#CBD5E1] rounded-xl flex items-start gap-2.5 text-[13px] text-[#334155]">
              <Lock className="w-4 h-4 text-[#475569] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Bạn đang xem ở <strong className="text-[#09090B]">Chế độ khách (chỉ xem)</strong>. Đăng nhập tài khoản cán bộ để thao tác.
              </span>
            </div>
          )}

          {mode === 'edit' && !capabilities.isGuest && !isCompletedLocked && !taskPerms.canEditProgress && (
            <div className="px-4 py-3 bg-[#F8FAFC] border border-[#CBD5E1] rounded-xl flex items-start gap-2.5 text-[13px] text-[#334155]">
              <Lock className="w-4 h-4 text-[#475569] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                {capabilities.isMember && !capabilities.isUnitLeader
                  ? 'Chế độ chỉ đọc: Chuyên viên chỉ được cập nhật các nhiệm vụ được phân công đích danh.'
                  : 'Tài khoản hiện tại chỉ có quyền xem chi tiết nhiệm vụ này.'}
              </span>
            </div>
          )}

          {/* ============================================================== */}
          {/* BLOCK 01: Nội dung & Tệp giao việc                             */}
          {/* ============================================================== */}
          <section aria-labelledby="section-task-content" className="space-y-4">
            <div className="flex items-baseline justify-between gap-2">
              <h3
                id="section-task-content"
                className="text-sm font-extrabold tracking-tight text-[#09090B]"
              >
                01. Nội dung &amp; Tệp giao việc
              </h3>
              <span className="hidden sm:inline text-xs text-[#64748B]">
                Thông tin chính &amp; công văn đính kèm
              </span>
            </div>

            {/* Primary Task Description */}
            <div>
              <label htmlFor="task-title" className="block text-[13px] font-bold text-[#09090B] mb-1">
                Nội dung nhiệm vụ *
              </label>
              <textarea
                id="task-title"
                rows={3}
                disabled={isAssignmentLocked}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Nhập rõ yêu cầu công việc, phạm vi thực hiện và sản phẩm đầu ra cần hoàn thành…"
                className={inputClass}
              />
              {errors.title && (
                <p className="mt-1 text-xs font-semibold text-[#991B1B]">{errors.title}</p>
              )}
            </div>

            {/* Code + Source */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label htmlFor="task-code" className="text-[13px] font-bold text-[#09090B]">
                    Mã nhiệm vụ *
                  </label>
                  {mode === 'create' && !isAssignmentLocked && (
                    <button
                      type="button"
                      onClick={handleSuggestTaskCode}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#991B1B] hover:underline cursor-pointer whitespace-nowrap"
                    >
                      <RefreshCw className="w-3 h-3" aria-hidden="true" />
                      <span>Gợi ý mã</span>
                    </button>
                  )}
                </div>
                <input
                  id="task-code"
                  type="text"
                  disabled={isAssignmentLocked}
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value);
                    setCodeManuallyEdited(true);
                  }}
                  placeholder="VD: NV-BTV-01"
                  className={`${inputClass} font-mono font-bold tabular-nums`}
                />
                {errors.code && (
                  <p className="mt-1 text-xs font-semibold text-[#991B1B]">{errors.code}</p>
                )}
              </div>

              <div>
                <label htmlFor="task-source" className="block text-[13px] font-bold text-[#09090B] mb-1">
                  Nguồn giao *
                </label>
                <select
                  id="task-source"
                  disabled={isAssignmentLocked}
                  value={source}
                  onChange={(e) => handleSourceChange(e.target.value)}
                  className={inputClass}
                >
                  {TASK_SOURCES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                {errors.source && (
                  <p className="mt-1 text-xs font-semibold text-[#991B1B]">{errors.source}</p>
                )}
              </div>
            </div>

            {/* Document Ref + Field */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="task-docref" className="block text-[13px] font-bold text-[#09090B] mb-1">
                  Số / Ký hiệu văn bản giao
                </label>
                <input
                  id="task-docref"
                  type="text"
                  disabled={isAssignmentLocked}
                  value={documentRef}
                  onChange={(e) => setDocumentRef(e.target.value)}
                  placeholder="VD: 248-CV/ĐU ngày 29/10/2026"
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="task-field" className="block text-[13px] font-bold text-[#09090B] mb-1">
                  Lĩnh vực *
                </label>
                <select
                  id="task-field"
                  disabled={isAssignmentLocked}
                  value={field}
                  onChange={(e) => setField(e.target.value)}
                  className={inputClass}
                >
                  {TASK_FIELDS.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Direct Non-Classified File Upload Zone (Works in BOTH Create & Edit!) */}
            {!capabilities.isGuest && (
              <div className="space-y-2.5 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex flex-wrap items-center gap-1.5 text-[13px] font-bold text-[#09090B]">
                    <HardDrive className="w-3.5 h-3.5 text-[#166534]" aria-hidden="true" />
                    <span>Tệp văn bản giao việc</span>
                    <span className="font-normal text-xs text-[#64748B] tabular-nums">
                      ({totalUploadedCount})
                    </span>
                    <span aria-hidden="true" className="text-[#94A3B8]">·</span>
                    {publicDriveConfig?.enabled ? (
                      <span className="text-xs font-semibold text-[#166534]">
                        Kho Drive mặc định ({publicDriveConfig.docsFolderName})
                      </span>
                    ) : (
                      <span
                        className={`text-xs font-semibold ${
                          driveTokenReady ? 'text-[#166534]' : 'text-[#64748B]'
                        }`}
                      >
                        {driveTokenReady
                          ? driveConnectedEmail || 'Google Drive đã kết nối'
                          : 'Google Drive phiên làm việc'}
                      </span>
                    )}
                  </div>

                  {publicDriveConfig?.enabled && publicDocsUrl && (
                    <a
                      href={publicDocsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-bold text-[#1E40AF] hover:underline whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Mở thư mục công khai</span>
                    </a>
                  )}
                </div>

                {/* Non-classified Document Reminder */}
                <div className="px-3 py-2 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] flex items-start gap-2 text-xs text-[#92400E] leading-relaxed">
                  <ShieldAlert className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    <strong className="font-bold text-[#78350F]">Lưu ý bảo mật:</strong> Chỉ tải trực tiếp{' '}
                    <strong className="font-bold text-[#78350F]">văn bản không mật</strong>. Tuyệt đối không tải lên tài liệu có đóng dấu Mật, Tối mật, Tuyệt mật (chỉ ghi số/ký hiệu văn bản ở ô phía trên).
                  </span>
                </div>

                {/* Interactive Drag-and-Drop / Click Upload Area */}
                {canUploadFiles && (
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (!uploadingFile) setIsDragActive(true);
                    }}
                    onDragLeave={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setIsDragActive(false);
                    }}
                    onDrop={handleDropZoneDrop}
                    className={`rounded-xl border border-dashed p-3.5 transition-colors ${
                      isDragActive
                        ? 'border-[#991B1B] bg-[#FFF5F5]'
                        : 'border-[#CBD5E1] bg-[#F8FAFC] hover:border-[#94A3B8]'
                    }`}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept={DRIVE_FILE_INPUT_ACCEPT}
                      onChange={handleDriveFileInputChange}
                      className="hidden"
                    />
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <Upload
                          className={`w-4 h-4 shrink-0 mt-0.5 ${
                            isDragActive ? 'text-[#991B1B]' : 'text-[#475569]'
                          }`}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <p className="text-[13px] font-bold text-[#09090B]">
                            {uploadingFile
                              ? uploadingLabel || 'Đang tải tệp lên Google Drive…'
                              : isDragActive
                              ? 'Thả tệp giao việc vào đây để tải ngay'
                              : 'Kéo thả hoặc chọn tệp giao việc tải thẳng lên Drive'}
                          </p>
                          <p className="text-xs text-[#64748B] mt-0.5">
                            Hỗ trợ PDF, DOCX, XLSX, CSV, ảnh chụp, TXT/MD · Tối đa 25 MB/tệp
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {!publicDriveConfig?.enabled && !driveTokenReady && onConnectGoogleDrive && (
                          <GoogleSignInButton
                            size="sm"
                            loading={driveConnecting}
                            onClick={() => void onConnectGoogleDrive()}
                            label="Kết nối Drive"
                          />
                        )}
                        <button
                          type="button"
                          disabled={uploadingFile}
                          onClick={() => fileInputRef.current?.click()}
                          className="btn-3d-secondary btn-3d-sm min-h-[40px] sm:min-h-[38px] gap-1.5 px-3.5 py-2 text-xs whitespace-nowrap"
                        >
                          {uploadingFile ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          <span>{uploadingFile ? 'Đang tải…' : 'Chọn tệp tải lên'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {fileError && (
                  <div className="text-xs font-semibold text-[#991B1B] space-y-1" role="alert">
                    <p>{fileError}</p>
                    {fileErrorPublicUrl && (
                      <a
                        href={fileErrorPublicUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-bold text-[#1E40AF] hover:underline"
                      >
                        <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Mở thư mục Google Drive công khai để tải lên ngay</span>
                      </a>
                    )}
                  </div>
                )}

                {fileSuccess && (
                  <p className="text-xs font-semibold text-[#166534]" role="status">
                    {fileSuccess}
                  </p>
                )}

                {/* Uploaded File List */}
                {loadingFiles && totalUploadedCount === 0 ? (
                  <p className="text-xs text-[#64748B]">Đang kiểm tra tệp đính kèm…</p>
                ) : totalUploadedCount > 0 ? (
                  <ul className="divide-y divide-[#E2E8F0] rounded-xl border border-[#DCE4EE] bg-white">
                    {sharedPublicFiles.map((f) => (
                      <li
                        key={f.fileId}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <FileText className="w-4 h-4 text-[#475569] shrink-0" aria-hidden="true" />
                          <div className="min-w-0">
                            <div className="font-semibold text-[#09090B] truncate">{f.fileName}</div>
                            <div className="font-mono text-[11px] text-[#64748B] tabular-nums">
                              {formatBytesCompact(f.sizeBytes)} · Kho chung · {f.uploadedByName || f.uploadedBy}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <a
                            href={f.webViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-bold text-[#1E40AF] hover:underline whitespace-nowrap"
                          >
                            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Mở Drive</span>
                          </a>
                          {canUploadFiles && (
                            <button
                              type="button"
                              aria-label={`Xóa tệp đính kèm ${f.fileName} trên Google Drive`}
                              onClick={() => setPendingDeleteSharedFile(f)}
                              className="inline-flex items-center gap-1 font-bold text-[#991B1B] hover:underline cursor-pointer whitespace-nowrap"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Xóa</span>
                            </button>
                          )}
                        </div>
                      </li>
                    ))}

                    {browserDriveFiles.map((f) => (
                      <li
                        key={f.fileId}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <FileText className="w-4 h-4 text-[#475569] shrink-0" aria-hidden="true" />
                          <div className="min-w-0">
                            <div className="font-semibold text-[#09090B] truncate">{f.fileName}</div>
                            <div className="font-mono text-[11px] text-[#64748B] tabular-nums">
                              {formatBytesCompact(f.byteSize)} · {f.folderName} · {f.uploadedBy}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <a
                            href={f.webViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-bold text-[#1E40AF] hover:underline whitespace-nowrap"
                          >
                            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Mở Drive</span>
                          </a>
                          {canUploadFiles && (
                            <button
                              type="button"
                              aria-label={`Xóa tệp đính kèm ${f.fileName} trên Google Drive`}
                              onClick={() => setPendingDeleteDriveFile(f)}
                              className="inline-flex items-center gap-1 font-bold text-[#991B1B] hover:underline cursor-pointer whitespace-nowrap"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Xóa</span>
                            </button>
                          )}
                        </div>
                      </li>
                    ))}

                    {driveFiles.map((f) => (
                      <li
                        key={f.id}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <FileText className="w-4 h-4 text-[#475569] shrink-0" aria-hidden="true" />
                          <div className="min-w-0">
                            <div className="font-semibold text-[#09090B] truncate">{f.fileName}</div>
                            <div className="font-mono text-[11px] text-[#64748B] tabular-nums">
                              {formatBytesCompact(f.sizeBytes)} · {f.uploadedBy}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handlePreviewDriveFile(f)}
                            className="inline-flex items-center gap-1 font-bold text-[#1E40AF] hover:underline cursor-pointer whitespace-nowrap"
                          >
                            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Xem</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDownloadDriveFile(f)}
                            className="inline-flex items-center gap-1 font-bold text-[#166534] hover:underline cursor-pointer whitespace-nowrap"
                          >
                            <Download className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Tải</span>
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : null}

                <DriveConfirmDeleteModal
                  open={Boolean(pendingDeleteSharedFile || pendingDeleteDriveFile)}
                  fileName={
                    pendingDeleteSharedFile?.fileName || pendingDeleteDriveFile?.fileName || ''
                  }
                  folderLabel={
                    pendingDeleteSharedFile
                      ? publicDriveConfig?.docsFolderName || 'Kho chung'
                      : pendingDeleteDriveFile?.folderName
                  }
                  deleting={deletingDriveFile}
                  onCancel={() => {
                    setPendingDeleteSharedFile(null);
                    setPendingDeleteDriveFile(null);
                  }}
                  onConfirm={() => void handleConfirmDeleteDriveAttachment()}
                />
              </div>
            )}
          </section>

          {/* ============================================================== */}
          {/* BLOCK 02: Phân công thực hiện                                  */}
          {/* ============================================================== */}
          <section
            aria-labelledby="section-task-assignment"
            className="pt-5 border-t border-[#E2E8F0] space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3
                id="section-task-assignment"
                className="text-sm font-extrabold tracking-tight text-[#09090B]"
              >
                02. Phân công thực hiện
              </h3>
              <div className="segmented-3d flex items-center gap-1">
                <button
                  type="button"
                  disabled={isAssignmentLocked}
                  onClick={() => handleCategoryChange('commune')}
                  className={`segmented-3d-btn px-3 py-1.5 text-xs whitespace-nowrap ${
                    unitCategory === 'commune'
                      ? 'segmented-3d-btn-active'
                      : 'segmented-3d-btn-idle'
                  }`}
                >
                  Đơn vị cấp xã
                </button>
                <button
                  type="button"
                  disabled={isAssignmentLocked}
                  onClick={() => handleCategoryChange('party_cell')}
                  className={`segmented-3d-btn px-3 py-1.5 text-xs whitespace-nowrap ${
                    unitCategory === 'party_cell'
                      ? 'segmented-3d-btn-active'
                      : 'segmented-3d-btn-idle'
                  }`}
                >
                  Tổ chức cơ sở Đảng
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="task-leadunit" className="block text-[13px] font-bold text-[#09090B] mb-1">
                  Đơn vị chủ trì *
                </label>
                <select
                  id="task-leadunit"
                  disabled={isAssignmentLocked}
                  value={selectedUnitValue}
                  onChange={(e) => handleLeadUnitChange(e.target.value)}
                  className={inputClass}
                >
                  {!categoryUnits.some((u) => u.name === leadUnit) && leadUnit && (
                    <option value={leadUnit}>{leadUnit}</option>
                  )}
                  {categoryUnits.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
                {errors.leadUnit && (
                  <p className="mt-1 text-xs font-semibold text-[#991B1B]">{errors.leadUnit}</p>
                )}
              </div>

              <div>
                <label htmlFor="task-assignee" className="block text-[13px] font-bold text-[#09090B] mb-1">
                  Cán bộ phụ trách tại đơn vị
                </label>
                <select
                  id="task-assignee"
                  disabled={isSpecialistLocked}
                  value={assigneeUid}
                  onChange={(e) => handleAssigneeChange(e.target.value)}
                  className={inputClass}
                >
                  <option value="">-- Giao chung cho đơn vị --</option>
                  {assigneeUid && !unitAssignees.some((u) => u.uid === assigneeUid) && (
                    <option value={assigneeUid}>
                      {assigneeName || assigneeUid}
                    </option>
                  )}
                  {unitAssignees.map((u) => (
                    <option key={u.uid} value={u.uid}>
                      {u.displayName}
                      {u.jobTitle ? ` · ${u.jobTitle}` : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="task-leader" className="block text-[13px] font-bold text-[#09090B] mb-1">
                Thường trực phụ trách chính *
              </label>
              <select
                id="task-leader"
                disabled={isAssignmentLocked}
                value={primaryLeader}
                onChange={(e) => setPrimaryLeader(e.target.value)}
                className={inputClass}
              >
                {STANDING_LEADERS.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
          </section>

          {/* ============================================================== */}
          {/* BLOCK 03: Hạn hoàn thành & Mức độ ưu tiên                      */}
          {/* ============================================================== */}
          <section
            aria-labelledby="section-task-schedule"
            className="pt-5 border-t border-[#E2E8F0] space-y-4"
          >
            <div className="flex items-baseline justify-between gap-2">
              <h3
                id="section-task-schedule"
                className="text-sm font-extrabold tracking-tight text-[#09090B]"
              >
                03. Hạn hoàn thành &amp; Mức độ ưu tiên
              </h3>
              <span
                className={`text-xs font-mono tabular-nums font-semibold ${
                  deadlineDelta.tone === 'overdue'
                    ? 'text-[#991B1B]'
                    : deadlineDelta.tone === 'soon'
                    ? 'text-[#B45309]'
                    : deadlineDelta.tone === 'normal'
                    ? 'text-[#166534]'
                    : 'text-[#64748B]'
                }`}
              >
                {deadlineDelta.label}
              </span>
            </div>

            {/* Deadline Input + Quick Preset Buttons */}
            <div className="space-y-2">
              <label htmlFor="task-deadline" className="block text-[13px] font-bold text-[#09090B]">
                Hạn hoàn thành
              </label>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                <div className="relative sm:w-52 shrink-0">
                  <input
                    id="task-deadline"
                    type="date"
                    disabled={isAssignmentLocked}
                    value={deadline}
                    onChange={(e) => setDeadline(e.target.value)}
                    className={`${inputClass} font-mono tabular-nums`}
                  />
                </div>
                {!isAssignmentLocked && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {QUICK_DEADLINE_PRESETS.map((preset) => {
                      const targetIso = computeQuickDeadlineIso(referenceDateIso, preset.id);
                      const isActive = deadline === targetIso;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => setDeadline(targetIso)}
                          className={`min-h-[38px] sm:min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                            isActive
                              ? 'bg-[#991B1B] text-white border-[#7F1D1D]'
                              : 'bg-white text-[#334155] border-[#CBD5E1] hover:border-[#991B1B] hover:text-[#991B1B]'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              {errors.deadline && (
                <p className="mt-1 text-xs font-semibold text-[#991B1B]">{errors.deadline}</p>
              )}
            </div>

            {/* Visual 3-Option Priority Selector */}
            <div className="space-y-1.5">
              <span className="block text-[13px] font-bold text-[#09090B]">
                Mức độ ưu tiên
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2" role="radiogroup" aria-label="Mức độ ưu tiên">
                {TASK_PRIORITY_OPTIONS.map((opt) => {
                  const active = weight === opt.weight;
                  return (
                    <button
                      key={opt.weight}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={isAssignmentLocked}
                      onClick={() => setWeight(opt.weight)}
                      className={`min-h-[44px] px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                        active
                          ? opt.weight === 3
                            ? 'bg-[#FEF2F2] border-[#991B1B] text-[#991B1B]'
                            : opt.weight === 2
                            ? 'bg-[#FFFBEB] border-[#D97706] text-[#92400E]'
                            : 'bg-[#F8FAFC] border-[#09090B] text-[#09090B]'
                          : 'bg-white border-[#DCE4EE] text-[#334155] hover:border-[#94A3B8]'
                      } ${isAssignmentLocked ? 'opacity-60 cursor-not-allowed' : ''}`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold truncate">{opt.label}</div>
                        <div className="text-[11px] opacity-80 truncate">{opt.shortNote}</div>
                      </div>
                      <span className="font-mono text-xs font-extrabold tabular-nums shrink-0">
                        {opt.multiplier}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* ============================================================== */}
          {/* EDIT MODE BLOCK 04: Tiến độ & Kết quả thực hiện                */}
          {/* ============================================================== */}
          {mode === 'edit' && (
            <section
              aria-labelledby="section-task-progress"
              className="pt-5 border-t border-[#E2E8F0] space-y-4"
            >
              <div className="flex items-baseline justify-between gap-2">
                <h3
                  id="section-task-progress"
                  className="text-sm font-extrabold tracking-tight text-[#09090B]"
                >
                  04. Tiến độ &amp; Kết quả thực hiện
                </h3>
                <span className="font-mono text-xs font-extrabold tabular-nums text-[#991B1B]">
                  {progress}%
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="task-status" className="block text-[13px] font-bold text-[#09090B] mb-1">
                    Trạng thái thực hiện
                  </label>
                  <select
                    id="task-status"
                    disabled={isProgressLocked}
                    value={status}
                    onChange={(e) => handleStatusChange(e.target.value as StoredTaskStatus)}
                    className={inputClass}
                  >
                    <option value="in_progress">Đang thực hiện</option>
                    <option value="completed">Đã hoàn thành</option>
                    <option value="paused">Tạm dừng / Chờ hướng dẫn</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="task-completed-date" className="block text-[13px] font-bold text-[#09090B] mb-1">
                    Ngày hoàn thành thực tế
                  </label>
                  <input
                    id="task-completed-date"
                    type="date"
                    disabled={isProgressLocked || status !== 'completed'}
                    value={completedDate}
                    onChange={(e) => setCompletedDate(e.target.value)}
                    className={`${inputClass} font-mono tabular-nums`}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <label htmlFor="task-progress" className="text-[13px] font-bold text-[#09090B]">
                    Tỷ lệ hoàn thành
                  </label>
                  <div className="grid grid-cols-5 sm:flex sm:items-center gap-1.5">
                    {[0, 25, 50, 75, 100].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        disabled={isProgressLocked}
                        onClick={() => {
                          setProgress(preset);
                          if (preset === 100) {
                            setStatus('completed');
                            if (!completedDate) setCompletedDate(referenceDateIso);
                          } else if (status === 'completed') {
                            setStatus('in_progress');
                          }
                        }}
                        className={`min-h-[38px] sm:min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-mono font-bold border transition-colors cursor-pointer tabular-nums ${
                          progress === preset
                            ? 'bg-[#991B1B] text-white border-[#7F1D1D]'
                            : 'bg-white text-[#334155] border-[#CBD5E1] hover:border-[#991B1B]'
                        }`}
                      >
                        {preset}%
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  id="task-progress"
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  disabled={isProgressLocked}
                  value={progress}
                  style={getSliderTrackStyle(progress, 0, 100) as React.CSSProperties}
                  onChange={(e) => setProgress(Number(e.target.value))}
                  className="slider-modern"
                />
                {errors.progress && (
                  <p className="mt-1 text-xs font-semibold text-[#991B1B]">{errors.progress}</p>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label htmlFor="task-result" className="block text-[13px] font-bold text-[#09090B]">
                    Kết quả thực hiện / Báo cáo mới nhất
                  </label>
                  {!isProgressLocked && (
                    <button
                      type="button"
                      disabled={analyzingCompletion}
                      onClick={() => void handleAnalyzeCompletion()}
                      className="btn-3d-secondary btn-3d-sm text-xs px-3 py-1.5 gap-1.5 font-bold text-[#1E40AF] bg-[#EFF6FF] border-[#BFDBFE] hover:bg-[#DBEAFE] cursor-pointer"
                    >
                      {analyzingCompletion ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>{analyzingCompletion ? 'Đang phân tích AI…' : '✨ Phân tích văn bản hoàn thành bằng AI'}</span>
                    </button>
                  )}
                </div>
                <textarea
                  id="task-result"
                  rows={3}
                  disabled={isProgressLocked}
                  value={resultSummary}
                  onChange={(e) => setResultSummary(e.target.value)}
                  placeholder="Ghi nhận kết quả bước đầu, văn bản đã ban hành hoặc vướng mắc cần Thường trực tháo gỡ…"
                  className={inputClass}
                />
              </div>
            </section>
          )}

          {/* ============================================================== */}
          {/* COLLAPSIBLE SECONDARY FIELDS (Compact by default on create)    */}
          {/* ============================================================== */}
          <section className="pt-4 border-t border-[#E2E8F0]">
            <button
              type="button"
              onClick={() => setShowExtraOptions((prev) => !prev)}
              aria-expanded={showExtraOptions}
              className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-[#DCE4EE] bg-[#F8FAFC] hover:bg-[#F1F5F9] transition-colors flex items-center justify-between gap-3 text-left cursor-pointer"
            >
              <div className="min-w-0">
                <span className="text-[13px] font-bold text-[#09090B]">
                  Tùy chọn bổ sung
                </span>
                <span className="ml-2 text-xs text-[#64748B] hidden sm:inline">
                  Cơ quan đầu mối · Đơn vị phối hợp · Vai trò lãnh đạo · Ghi chú tệp
                </span>
              </div>
              {showExtraOptions ? (
                <ChevronUp className="w-4 h-4 text-[#475569] shrink-0" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-4 h-4 text-[#475569] shrink-0" aria-hidden="true" />
              )}
            </button>

            {showExtraOptions && (
              <div className="mt-4 space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label htmlFor="task-focal" className="block text-[13px] font-bold text-[#09090B] mb-1">
                      Cơ quan đầu mối theo dõi
                    </label>
                    <select
                      id="task-focal"
                      disabled={isAssignmentLocked}
                      value={focalAgency}
                      onChange={(e) => setFocalAgency(e.target.value)}
                      className={inputClass}
                    >
                      {focalAgencyOptions.map((a) => (
                        <option key={a} value={a}>
                          {a}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="task-coord" className="block text-[13px] font-bold text-[#09090B] mb-1">
                      Đơn vị phối hợp
                    </label>
                    <input
                      id="task-coord"
                      type="text"
                      disabled={isAssignmentLocked}
                      value={coordinatingUnits}
                      onChange={(e) => setCoordinatingUnits(e.target.value)}
                      placeholder="VD: Phòng Kinh tế, Ủy ban MTTQ Việt Nam xã"
                      className={inputClass}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label htmlFor="task-leader-role" className="block text-[13px] font-bold text-[#09090B] mb-1">
                      Vai trò lãnh đạo
                    </label>
                    <select
                      id="task-leader-role"
                      disabled={isAssignmentLocked}
                      value={leaderRole}
                      onChange={(e) => setLeaderRole(e.target.value)}
                      className={inputClass}
                    >
                      {LEADER_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="task-sec-leaders" className="block text-[13px] font-bold text-[#09090B] mb-1">
                      Lãnh đạo phối hợp theo dõi
                    </label>
                    <input
                      id="task-sec-leaders"
                      type="text"
                      disabled={isAssignmentLocked}
                      value={secondaryLeaders}
                      onChange={(e) => setSecondaryLeaders(e.target.value)}
                      placeholder="VD: Phó Bí thư Thường trực"
                      className={inputClass}
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="task-attachment" className="block text-[13px] font-bold text-[#09090B] mb-1">
                    Tên tệp / Hồ sơ giấy ghi chú (tự điền khi tải tệp)
                  </label>
                  <div className="relative">
                    <FileText
                      className="w-4 h-4 text-[#475569] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="task-attachment"
                      type="text"
                      disabled={isAssignmentLocked}
                      value={attachmentName}
                      onChange={(e) => setAttachmentName(e.target.value)}
                      placeholder="VD: CV-248-DU-HuongLap-2026.pdf hoặc Bản giấy lưu Văn phòng"
                      className={`${inputClass} pl-9`}
                    />
                  </div>
                </div>

                {mode === 'create' && (
                  <div>
                    <label htmlFor="task-result-create" className="block text-[13px] font-bold text-[#09090B] mb-1">
                      Ghi chú chỉ đạo ban đầu (nếu có)
                    </label>
                    <textarea
                      id="task-result-create"
                      rows={2}
                      disabled={isAssignmentLocked}
                      value={resultSummary}
                      onChange={(e) => setResultSummary(e.target.value)}
                      placeholder="Ghi chú thêm về yêu cầu báo cáo hoặc lưu ý triển khai…"
                      className={inputClass}
                    />
                  </div>
                )}
              </div>
            )}
          </section>
        </form>

        {/* Footer Actions */}
        <div className="px-4 sm:px-6 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:py-4 border-t border-[#D8E0EA] bg-white/90 backdrop-blur-md flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 shrink-0">
          <div className="min-w-0">
            {canDeleteCurrentTask && task && onDelete ? (
              confirmDelete ? (
                <div className="flex items-center gap-2">
                  <span className="text-[13px] text-[#991B1B] font-bold">Xác nhận xóa?</span>
                  <button
                    type="button"
                    disabled={deleting || saving}
                    onClick={async () => {
                      setSubmitError(null);
                      setDeleting(true);
                      try {
                        await onDelete(task);
                        onClose();
                      } catch (err) {
                        setSubmitError(
                          formatUserFacingError(err, 'Không thể xóa nhiệm vụ. Vui lòng thử lại.')
                        );
                        setConfirmDelete(false);
                      } finally {
                        setDeleting(false);
                      }
                    }}
                    className="btn-3d-danger btn-3d-sm min-h-[40px] px-3 py-1.5 text-sm"
                  >
                    {deleting ? 'Đang xóa…' : 'Xóa ngay'}
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => setConfirmDelete(false)}
                    className="btn-3d-secondary btn-3d-sm min-h-[40px] px-2.5 py-1.5 text-sm"
                  >
                    Hủy
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="btn-3d-outline-crimson min-h-[44px] gap-1.5 px-3 py-2 text-sm"
                >
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                  <span className="hidden sm:inline">Xóa nhiệm vụ</span>
                  <span className="sm:hidden">Xóa</span>
                </button>
              )
            ) : mode === 'create' ? (
              <div className="hidden sm:flex items-center gap-2 text-xs text-[#64748B]">
                <CalendarClock className="w-3.5 h-3.5 text-[#475569]" aria-hidden="true" />
                <span className="font-mono tabular-nums">
                  {totalUploadedCount > 0
                    ? `${totalUploadedCount} tệp đã tải lên Drive`
                    : 'Chưa đính kèm tệp'}
                </span>
              </div>
            ) : null}
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="btn-3d-secondary min-h-[44px] px-4 py-2 text-sm whitespace-nowrap"
            >
              Đóng
            </button>
            {!isProgressLocked && (
              <button
                type="button"
                disabled={saving || uploadingFile}
                onClick={handleSubmit}
                className="btn-3d-primary min-h-[44px] gap-2 px-4 sm:px-5 py-2 text-sm whitespace-nowrap"
              >
                <Save className="w-4 h-4" aria-hidden="true" />
                {saving
                  ? 'Đang lưu…'
                  : uploadingFile
                  ? 'Đang tải tệp…'
                  : mode === 'create'
                  ? 'Giao nhiệm vụ'
                  : !taskPerms.canEditAssignment
                  ? 'Cập nhật tiến độ'
                  : 'Cập nhật'}
              </button>
            )}
          </div>
        </div>

        {/* File Preview Modal */}
        {previewAsset && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4"
          >
            <div className="bg-white rounded-2xl border border-[#CBD5E1] max-w-3xl w-full max-h-[85vh] flex flex-col overflow-hidden">
              <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between gap-2">
                <div className="font-bold text-sm text-[#09090B] truncate">
                  {previewAsset.fileName}
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewAsset(null)}
                  className="btn-3d-secondary btn-3d-sm p-1.5"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 overflow-auto p-3 bg-[#F8FAFC] flex items-center justify-center">
                {previewAsset.mimeType.startsWith('image/') ? (
                  <img
                    src={previewAsset.url}
                    alt={previewAsset.fileName}
                    className="max-w-full max-h-[68vh] object-contain rounded"
                  />
                ) : previewAsset.mimeType === 'application/pdf' ? (
                  <iframe
                    src={previewAsset.url}
                    title={previewAsset.fileName}
                    className="w-full h-[68vh] rounded border border-[#DCE4EE] bg-white"
                  />
                ) : (
                  <p className="text-xs text-[#334155] text-center py-6">
                    Định dạng {previewAsset.mimeType} không xem trực tiếp trên trình duyệt. Vui lòng dùng nút Tải về.
                  </p>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
