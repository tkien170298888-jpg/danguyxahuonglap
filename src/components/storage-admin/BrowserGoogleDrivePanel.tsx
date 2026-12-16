import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudUpload,
  Code2,
  Copy,
  DatabaseBackup,
  ExternalLink,
  FileText,
  Folder,
  FolderPlus,
  Globe,
  Link2,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type {
  ActivityLogItem,
  StorageConfigRecord,
  TargetItem,
  TaskItem,
  UnitConfig,
} from '../../types/domain';
import { DEFAULT_STORAGE_CONFIG } from '../../types/domain';
import { buildBackupSnapshot, type EditableStorageConfig } from '../../utils/storageConfig';
import {
  DRIVE_FILE_INPUT_ACCEPT,
  validateDriveAttachmentFile,
  validateDriveFolderTreeNames,
} from '../../utils/driveConnectionLogic';
import {
  buildPublicDriveShareUrl,
  DEFAULT_PUBLIC_DRIVE_CONFIG,
  extractGoogleDriveFolderId,
  type PublicDriveDefaultConfig,
  type PublicDriveFileItem,
} from '../../utils/publicDriveLogic';
import {
  backupSnapshotToGoogleDrive,
  deleteDriveFile,
  uploadDocumentToGoogleDrive,
  verifyOrCreatePublicAppFolders,
} from '../../services/googleDriveService';
import {
  deletePublicDriveFileApi,
  fetchPublicDriveConfigApi,
  initPublicDriveViaSourceApi,
  listPublicDriveFilesApi,
  PublicDriveClientError,
  recordExternalPublicDriveFileApi,
  savePublicDriveConfigApi,
  uploadFileToPublicDriveApi,
} from '../../services/publicDriveClient';
import { getDriveAccessToken } from '../../firebase';
import { formatUserFacingError } from '../../utils/errorFormat';
import { GoogleSignInButton } from '../GoogleSignInButton';
import { DriveConfirmDeleteModal } from '../DriveConfirmDeleteModal';
import { PublicDriveConfirmModal } from '../PublicDriveConfirmModal';
import { formatBytesCompact, formatTimestampVi } from './StorageUtils';

export interface BrowserGoogleDrivePanelProps {
  storageConfig: StorageConfigRecord | null;
  publicDriveConfig: PublicDriveDefaultConfig | null;
  configLocked?: boolean;
  driveTokenReady: boolean;
  driveConnectedEmail: string;
  driveConnecting?: boolean;
  units: UnitConfig[];
  tasks: TaskItem[];
  targets: TargetItem[];
  logs: ActivityLogItem[];
  actorEmail: string;
  onConnectGoogleDrive: (options?: { forceAccountPicker?: boolean }) => Promise<boolean>;
  onDisconnectGoogleDrive: () => Promise<void>;
  onSaveStorageConfig: (
    nextConfig: EditableStorageConfig,
    logSummary?: string
  ) => Promise<void> | void;
  onPublicDriveConfigUpdated?: (next: PublicDriveDefaultConfig) => void;
  onNotify?: (message: string) => void;
}

export function BrowserGoogleDrivePanel({
  storageConfig,
  publicDriveConfig,
  configLocked = false,
  driveTokenReady,
  driveConnectedEmail,
  driveConnecting = false,
  units,
  tasks,
  targets,
  logs,
  actorEmail,
  onConnectGoogleDrive,
  onDisconnectGoogleDrive,
  onSaveStorageConfig,
  onPublicDriveConfigUpdated,
  onNotify,
}: BrowserGoogleDrivePanelProps) {
  const effectivePublic = useMemo(
    () => ({
      ...DEFAULT_PUBLIC_DRIVE_CONFIG,
      ...(publicDriveConfig ?? {}),
    }),
    [publicDriveConfig]
  );

  const driveCfg = useMemo(
    () => ({
      ...DEFAULT_STORAGE_CONFIG.googleDrive,
      ...(storageConfig?.googleDrive ?? {}),
      ...(effectivePublic.enabled
        ? {
            enabled: true,
            rootFolderId: effectivePublic.rootFolderId,
            rootFolderName: effectivePublic.rootFolderName,
            docsFolderId: effectivePublic.docsFolderId,
            docsFolderName: effectivePublic.docsFolderName,
            backupsFolderId: effectivePublic.backupsFolderId,
            backupsFolderName: effectivePublic.backupsFolderName,
            linkedAccountEmail:
              effectivePublic.sourceAccountEmail ||
              storageConfig?.googleDrive?.linkedAccountEmail ||
              '',
          }
        : {}),
    }),
    [storageConfig?.googleDrive, effectivePublic]
  );

  const [rootFolderName, setRootFolderName] = useState(driveCfg.rootFolderName);
  const [docsFolderName, setDocsFolderName] = useState(driveCfg.docsFolderName);
  const [backupsFolderName, setBackupsFolderName] = useState(driveCfg.backupsFolderName);
  const [pastedPublicLink, setPastedPublicLink] = useState(effectivePublic.rootFolderUrl || '');
  const [autoArchiveAiDocs, setAutoArchiveAiDocs] = useState(driveCfg.autoArchiveAiDocs);

  const [bridgeAvailable, setBridgeAvailable] = useState(false);
  const [appsScriptTemplate, setAppsScriptTemplate] = useState('');
  const [showBridgeGuide, setShowBridgeGuide] = useState(false);
  const [copiedKey, setCopiedKey] = useState<null | 'root' | 'docs' | 'script'>(null);

  const [busyAction, setBusyAction] = useState<
    null | 'create_public' | 'save_link' | 'backup' | 'upload' | 'list' | 'delete'
  >(null);
  const [feedback, setFeedback] = useState<{
    ok: boolean;
    message: string;
    publicUrl?: string;
  } | null>(null);
  const [activeFolderTab, setActiveFolderTab] = useState<'docs' | 'backups'>('docs');
  const [sharedFiles, setSharedFiles] = useState<PublicDriveFileItem[]>([]);
  const [pendingDeleteFile, setPendingDeleteFile] = useState<PublicDriveFileItem | null>(null);
  const [confirmModal, setConfirmModal] = useState<null | 'create_source' | 'save_link'>(null);

  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setRootFolderName(driveCfg.rootFolderName);
    setDocsFolderName(driveCfg.docsFolderName);
    setBackupsFolderName(driveCfg.backupsFolderName);
    setAutoArchiveAiDocs(driveCfg.autoArchiveAiDocs);
  }, [
    driveCfg.rootFolderName,
    driveCfg.docsFolderName,
    driveCfg.backupsFolderName,
    driveCfg.autoArchiveAiDocs,
  ]);

  useEffect(() => {
    if (effectivePublic.rootFolderUrl) {
      setPastedPublicLink(effectivePublic.rootFolderUrl);
    }
  }, [effectivePublic.rootFolderUrl]);

  const loadServerPublicDriveMeta = useCallback(async () => {
    try {
      const res = await fetchPublicDriveConfigApi();
      setBridgeAvailable(res.bridgeAvailable);
      if (res.appsScriptTemplate) {
        setAppsScriptTemplate(res.appsScriptTemplate);
      }
      onPublicDriveConfigUpdated?.(res.config);
    } catch {
      // Ignore if offline or unauthenticated
    }
  }, [onPublicDriveConfigUpdated]);

  const refreshSharedFiles = useCallback(
    async (folderKind: 'docs' | 'backups', refreshLive = false) => {
      setBusyAction('list');
      try {
        const res = await listPublicDriveFilesApi({ folderKind, refreshLive });
        setSharedFiles(res.files);
      } catch {
        setSharedFiles([]);
      } finally {
        setBusyAction(null);
      }
    },
    []
  );

  useEffect(() => {
    void loadServerPublicDriveMeta();
  }, [loadServerPublicDriveMeta]);

  useEffect(() => {
    void refreshSharedFiles(activeFolderTab, false);
  }, [activeFolderTab, refreshSharedFiles]);

  const copyText = async (key: 'root' | 'docs' | 'script', text: string, label: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onNotify?.(`Đã sao chép ${label}.`);
      window.setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
      }, 2200);
    } catch {
      setFeedback({ ok: false, message: 'Trình duyệt không cho phép sao chép tự động.' });
    }
  };

  const buildMergedEditableConfig = useCallback(
    (driveOverrides: Partial<typeof driveCfg>): EditableStorageConfig => ({
      googleSheets: {
        ...DEFAULT_STORAGE_CONFIG.googleSheets,
        ...(storageConfig?.googleSheets ?? {}),
      },
      googleDrive: {
        ...driveCfg,
        rootFolderName: rootFolderName.trim() || DEFAULT_STORAGE_CONFIG.googleDrive.rootFolderName,
        docsFolderName: docsFolderName.trim() || DEFAULT_STORAGE_CONFIG.googleDrive.docsFolderName,
        backupsFolderName:
          backupsFolderName.trim() || DEFAULT_STORAGE_CONFIG.googleDrive.backupsFolderName,
        autoArchiveAiDocs,
        ...driveOverrides,
      },
      supabase: {
        ...DEFAULT_STORAGE_CONFIG.supabase,
        ...(storageConfig?.supabase ?? {}),
      },
    }),
    [
      storageConfig?.googleSheets,
      storageConfig?.supabase,
      driveCfg,
      rootFolderName,
      docsFolderName,
      backupsFolderName,
      autoArchiveAiDocs,
    ]
  );

  const syncLocalStorageConfig = useCallback(
    async (pub: PublicDriveDefaultConfig, logMsg: string) => {
      const merged = buildMergedEditableConfig({
        enabled: true,
        autoArchiveAiDocs,
        rootFolderId: pub.rootFolderId,
        rootFolderName: pub.rootFolderName,
        docsFolderId: pub.docsFolderId,
        docsFolderName: pub.docsFolderName,
        backupsFolderId: pub.backupsFolderId,
        backupsFolderName: pub.backupsFolderName,
        linkedAccountEmail: pub.sourceAccountEmail || driveConnectedEmail || '',
        lastTestAtIso: pub.updatedAtIso || new Date().toISOString(),
      });
      await onSaveStorageConfig(merged, logMsg);
    },
    [autoArchiveAiDocs, buildMergedEditableConfig, driveConnectedEmail, onSaveStorageConfig]
  );

  const handleRequestCreatePublic = () => {
    const nameCheck = validateDriveFolderTreeNames({
      rootFolderName,
      docsFolderName,
      backupsFolderName,
    });
    if (!nameCheck.valid) {
      setFeedback({ ok: false, message: nameCheck.error || 'Tên thư mục không hợp lệ.' });
      return;
    }
    setConfirmModal('create_source');
  };

  const handleRequestSavePublicLink = () => {
    const folderId = extractGoogleDriveFolderId(pastedPublicLink);
    if (!folderId) {
      setFeedback({
        ok: false,
        message:
          'Đường link thư mục Google Drive không hợp lệ. Vui lòng dán link dạng https://drive.google.com/drive/folders/...',
      });
      return;
    }
    setConfirmModal('save_link');
  };

  const executeCreatePublicFolder = async () => {
    setConfirmModal(null);
    setBusyAction('create_public');
    setFeedback(null);

    try {
      // 1) Try creating directly on Source Account via connected Apps Script bridge (zero extra Google login!)
      if (bridgeAvailable) {
        try {
          const res = await initPublicDriveViaSourceApi({
            rootFolderName: rootFolderName.trim(),
            docsFolderName: docsFolderName.trim(),
            backupsFolderName: backupsFolderName.trim(),
            existingRootFolderLink: pastedPublicLink.trim() || undefined,
          });
          onPublicDriveConfigUpdated?.(res.config);
          setPastedPublicLink(res.config.rootFolderUrl);
          await syncLocalStorageConfig(
            res.config,
            `Tạo thư mục Google Drive công khai mặc định (${res.config.rootFolderName}) qua tài khoản nguồn.`
          );
          setFeedback({
            ok: true,
            message: res.detail,
            publicUrl: res.config.docsFolderUrl || res.config.rootFolderUrl,
          });
          onNotify?.('Đã tạo thư mục Google Drive công khai làm mặc định toàn hệ thống.');
          await refreshSharedFiles(activeFolderTab, true);
          return;
        } catch (bridgeErr) {
          // If Apps Script just needs the Drive snippet upgrade and user has browser Google OAuth or wants to sign in, fall through cleanly
          if (
            bridgeErr instanceof PublicDriveClientError &&
            bridgeErr.code === 'APPS_SCRIPT_DRIVE_UPGRADE_NEEDED'
          ) {
            setShowBridgeGuide(true);
            const existingToken = getDriveAccessToken();
            if (!existingToken) {
              setFeedback({
                ok: false,
                message:
                  'Bản Apps Script hiện tại trên Google Sheet chưa có lệnh tạo thư mục Drive. Bạn có thể bấm "Đăng nhập với Google" (tài khoản nguồn) để tạo ngay trên trình duyệt, hoặc sao chép mã Apps Script hợp nhất bên dưới và triển khai lại.',
              });
              return;
            }
          } else if (
            !(
              bridgeErr instanceof PublicDriveClientError &&
              bridgeErr.code === 'NO_APPS_SCRIPT_BRIDGE'
            )
          ) {
            throw bridgeErr;
          }
        }
      }

      // 2) Fallback: Create on Source Account via Browser Google OAuth + set Anyone-with-link Editor permission
      let token = getDriveAccessToken();
      if (!token) {
        const ok = await onConnectGoogleDrive();
        if (!ok) {
          setFeedback({
            ok: false,
            message:
              'Vui lòng đăng nhập tài khoản Google nguồn hoặc cập nhật mã Apps Script hợp nhất để tạo thư mục công khai mặc định.',
          });
          return;
        }
        token = getDriveAccessToken();
      }
      if (!token) return;

      const folders = await verifyOrCreatePublicAppFolders(token, {
        ...driveCfg,
        rootFolderName: rootFolderName.trim(),
        docsFolderName: docsFolderName.trim(),
        backupsFolderName: backupsFolderName.trim(),
      });

      const saved = await savePublicDriveConfigApi({
        enabled: true,
        applyGlobally: true,
        publicAccessRole: 'anyone_writer',
        sourceAccountEmail: driveConnectedEmail || effectivePublic.sourceAccountEmail || actorEmail,
        rootFolderId: folders.rootFolderId,
        rootFolderName: folders.rootFolderName,
        docsFolderId: folders.docsFolderId,
        docsFolderName: folders.docsFolderName,
        backupsFolderId: folders.backupsFolderId,
        backupsFolderName: folders.backupsFolderName,
        autoArchiveAiDocs,
      });

      onPublicDriveConfigUpdated?.(saved.config);
      setPastedPublicLink(saved.config.rootFolderUrl);
      await syncLocalStorageConfig(
        saved.config,
        `Tạo & bật công khai (Ai có link được chỉnh sửa) cây thư mục "${folders.rootFolderName}" làm mặc định toàn hệ thống.`
      );
      setFeedback({
        ok: true,
        message: `Đã tạo và bật quyền công khai (Ai có link đều có quyền chỉnh sửa & tải tệp) cho thư mục "${folders.rootFolderName}" và đặt làm mặc định cho toàn bộ tài khoản hệ thống.`,
        publicUrl: saved.config.docsFolderUrl || saved.config.rootFolderUrl,
      });
      onNotify?.('Đã tạo thư mục Google Drive công khai mặc định toàn hệ thống.');
      await refreshSharedFiles(activeFolderTab, false);
    } catch (err) {
      setFeedback({
        ok: false,
        message: formatUserFacingError(
          err,
          'Không thể tạo thư mục Google Drive công khai trên tài khoản nguồn.'
        ),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const executeSavePublicLink = async () => {
    setConfirmModal(null);
    setBusyAction('save_link');
    setFeedback(null);
    try {
      const saved = await savePublicDriveConfigApi({
        enabled: true,
        applyGlobally: true,
        publicAccessRole: 'anyone_writer',
        publicFolderLink: pastedPublicLink.trim(),
        rootFolderName: rootFolderName.trim() || effectivePublic.rootFolderName,
        docsFolderName: docsFolderName.trim() || effectivePublic.docsFolderName,
        backupsFolderName: backupsFolderName.trim() || effectivePublic.backupsFolderName,
        sourceAccountEmail: driveConnectedEmail || effectivePublic.sourceAccountEmail || actorEmail,
        autoArchiveAiDocs,
      });
      onPublicDriveConfigUpdated?.(saved.config);
      setPastedPublicLink(saved.config.rootFolderUrl);
      await syncLocalStorageConfig(
        saved.config,
        `Đặt đường link thư mục Google Drive công khai (${saved.config.rootFolderId}) làm mặc định toàn hệ thống.`
      );
      setFeedback({
        ok: true,
        message:
          'Đã lưu đường link thư mục Google Drive công khai làm cấu hình mặc định chung cho toàn bộ tài khoản hệ thống.',
        publicUrl: saved.config.rootFolderUrl,
      });
      onNotify?.('Đã lưu thư mục Google Drive công khai mặc định toàn hệ thống.');
    } catch (err) {
      setFeedback({
        ok: false,
        message: formatUserFacingError(
          err,
          'Không thể lưu đường link thư mục Google Drive công khai.'
        ),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleAutoArchive = async (nextChecked: boolean) => {
    setAutoArchiveAiDocs(nextChecked);
    const merged = buildMergedEditableConfig({
      enabled: nextChecked ? true : driveCfg.enabled,
      autoArchiveAiDocs: nextChecked,
    });
    await onSaveStorageConfig(
      merged,
      nextChecked
        ? 'Bật tự động lưu văn bản AI lên Google Drive mặc định.'
        : 'Tạm tắt tự động lưu văn bản AI lên Google Drive.'
    );
    if (effectivePublic.enabled && effectivePublic.rootFolderId) {
      try {
        const res = await savePublicDriveConfigApi({
          rootFolderId: effectivePublic.rootFolderId,
          autoArchiveAiDocs: nextChecked,
        });
        onPublicDriveConfigUpdated?.(res.config);
      } catch {
        // Ignore secondary sync failure
      }
    }
  };

  const handleUploadToSharedDrive = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const check = validateDriveAttachmentFile({
      name: file.name,
      size: file.size,
      type: file.type,
    });
    if (!check.valid) {
      setFeedback({ ok: false, message: check.error || 'Tệp không hợp lệ.' });
      return;
    }

    setBusyAction('upload');
    setFeedback(null);
    try {
      // 1) Try uploading via Source Account Bridge (works without browser Google sign-in!)
      if (effectivePublic.enabled && bridgeAvailable) {
        try {
          const uploaded = await uploadFileToPublicDriveApi({
            file,
            fileName: file.name,
            mimeType: check.inferredMimeType,
            folderKind: 'docs',
          });
          onPublicDriveConfigUpdated?.(uploaded.config);
          setActiveFolderTab('docs');
          setSharedFiles((prev) => [
            uploaded.file,
            ...prev.filter((item) => item.fileId !== uploaded.file.fileId),
          ]);
          setFeedback({
            ok: true,
            message: `Đã tải tệp "${uploaded.file.fileName}" (${formatBytesCompact(
              uploaded.file.sizeBytes
            )}) lên thư mục công khai mặc định qua tài khoản nguồn.`,
            publicUrl: uploaded.file.webViewLink,
          });
          onNotify?.(`Đã tải lên Google Drive chung: ${uploaded.file.fileName}`);
          return;
        } catch (bridgeErr) {
          if (
            !(
              bridgeErr instanceof PublicDriveClientError &&
              bridgeErr.code === 'APPS_SCRIPT_DRIVE_UPGRADE_NEEDED'
            )
          ) {
            throw bridgeErr;
          }
          setShowBridgeGuide(true);
        }
      }

      // 2) Fallback: Browser OAuth token if connected
      const token = getDriveAccessToken();
      if (!token) {
        setFeedback({
          ok: false,
          message:
            'Cầu nối Apps Script chưa có lệnh Drive và bạn chưa đăng nhập Google trên trình duyệt. Hãy cập nhật mã Apps Script hợp nhất bên dưới (để mọi tài khoản tải thẳng không cần đăng nhập Google) hoặc mở trực tiếp đường link thư mục công khai.',
          publicUrl: effectivePublic.docsFolderUrl || effectivePublic.rootFolderUrl,
        });
        return;
      }

      const uploaded = await uploadDocumentToGoogleDrive(token, driveCfg, file);
      const recorded = await recordExternalPublicDriveFileApi({
        fileId: uploaded.fileId,
        fileName: uploaded.fileName,
        mimeType: check.inferredMimeType,
        sizeBytes: uploaded.byteSize,
        webViewLink: uploaded.webViewLink,
        folderId: uploaded.folders.docsFolderId,
        folderKind: 'docs',
      });
      setActiveFolderTab('docs');
      setSharedFiles((prev) => [
        recorded.file,
        ...prev.filter((item) => item.fileId !== recorded.file.fileId),
      ]);
      setFeedback({
        ok: true,
        message: `Đã tải tệp "${uploaded.fileName}" (${formatBytesCompact(
          uploaded.byteSize
        )}) lên thư mục "${uploaded.folders.docsFolderName}".`,
        publicUrl: uploaded.webViewLink,
      });
      onNotify?.(`Đã lưu tệp lên Google Drive: ${uploaded.fileName}`);
    } catch (err) {
      setFeedback({
        ok: false,
        message: formatUserFacingError(err, 'Không thể tải tệp lên thư mục Google Drive mặc định.'),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleBackupNowToDrive = async () => {
    setBusyAction('backup');
    setFeedback(null);
    try {
      const snapshot = buildBackupSnapshot({
        units,
        tasks,
        targets,
        logs,
        exportedBy: actorEmail || effectivePublic.sourceAccountEmail || 'Quản trị viên',
      });
      const stamp = snapshot.exportedAtIso.replace(/[:.]/g, '-').slice(0, 19);
      const fileName = `huong-lap-backup-${stamp}.json`;
      const jsonBlob = new Blob([JSON.stringify(snapshot, null, 2)], {
        type: 'application/json; charset=utf-8',
      });

      if (effectivePublic.enabled && bridgeAvailable) {
        try {
          const uploaded = await uploadFileToPublicDriveApi({
            file: jsonBlob,
            fileName,
            mimeType: 'application/json',
            folderKind: 'backups',
          });
          onPublicDriveConfigUpdated?.(uploaded.config);
          setActiveFolderTab('backups');
          setSharedFiles((prev) => [
            uploaded.file,
            ...prev.filter((item) => item.fileId !== uploaded.file.fileId),
          ]);
          setFeedback({
            ok: true,
            message: `Đã sao lưu "${uploaded.file.fileName}" (${formatBytesCompact(
              uploaded.file.sizeBytes
            )}) vào thư mục Sao lưu trên tài khoản nguồn.`,
            publicUrl: uploaded.file.webViewLink,
          });
          onNotify?.(`Đã sao lưu JSON lên Google Drive: ${uploaded.file.fileName}`);
          return;
        } catch (bridgeErr) {
          if (
            !(
              bridgeErr instanceof PublicDriveClientError &&
              bridgeErr.code === 'APPS_SCRIPT_DRIVE_UPGRADE_NEEDED'
            )
          ) {
            throw bridgeErr;
          }
          setShowBridgeGuide(true);
        }
      }

      const token = getDriveAccessToken();
      if (!token) {
        setFeedback({
          ok: false,
          message:
            'Cầu nối Apps Script chưa có lệnh Drive. Vui lòng cập nhật mã Apps Script hợp nhất bên dưới hoặc đăng nhập tài khoản Google nguồn để sao lưu.',
        });
        return;
      }

      const result = await backupSnapshotToGoogleDrive(token, driveCfg, {
        units,
        tasks,
        targets,
        logs,
        exportedBy: actorEmail || driveConnectedEmail || 'Quản trị viên',
      });
      const recorded = await recordExternalPublicDriveFileApi({
        fileId: result.fileId,
        fileName: result.fileName,
        mimeType: 'application/json',
        sizeBytes: result.byteSize,
        webViewLink: result.webViewLink,
        folderId: result.folders.backupsFolderId,
        folderKind: 'backups',
      });
      setActiveFolderTab('backups');
      setSharedFiles((prev) => [
        recorded.file,
        ...prev.filter((item) => item.fileId !== recorded.file.fileId),
      ]);
      setFeedback({
        ok: true,
        message: `Đã sao lưu "${result.fileName}" (${formatBytesCompact(result.byteSize)}) lên Google Drive.`,
        publicUrl: result.webViewLink,
      });
    } catch (err) {
      setFeedback({
        ok: false,
        message: formatUserFacingError(err, 'Không thể sao lưu JSON lên Google Drive.'),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmDeleteFile = async () => {
    if (!pendingDeleteFile) return;
    setBusyAction('delete');
    setFeedback(null);
    try {
      await deletePublicDriveFileApi(pendingDeleteFile.fileId);
      const token = getDriveAccessToken();
      if (token && !effectivePublic.bridgeReady) {
        await deleteDriveFile(token, pendingDeleteFile.fileId).catch(() => {});
      }
      setSharedFiles((prev) => prev.filter((item) => item.fileId !== pendingDeleteFile.fileId));
      setFeedback({
        ok: true,
        message: `Đã xóa tệp "${pendingDeleteFile.fileName}" khỏi kho Google Drive mặc định.`,
      });
      onNotify?.(`Đã xóa tệp "${pendingDeleteFile.fileName}".`);
    } catch (err) {
      setFeedback({
        ok: false,
        message: formatUserFacingError(err, 'Không thể xóa tệp khỏi Google Drive.'),
      });
    } finally {
      setBusyAction(null);
      setPendingDeleteFile(null);
    }
  };

  const rootPublicUrl =
    effectivePublic.rootFolderUrl || buildPublicDriveShareUrl(driveCfg.rootFolderId);
  const docsPublicUrl =
    effectivePublic.docsFolderUrl || buildPublicDriveShareUrl(driveCfg.docsFolderId);

  return (
    <div className="space-y-5">
      {/* Primary Card: Global Default Public Google Drive Folder (Source Account) */}
      <div className="p-5 rounded-xl border border-[#CBD5E1] bg-white space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h3 className="text-base font-extrabold text-[#09090B] inline-flex items-center gap-2">
                <Globe className="w-4 h-4 text-[#991B1B] shrink-0" aria-hidden="true" />
                <span>Kho Google Drive Công khai Mặc định Toàn Hệ Thống</span>
              </h3>
              <span
                className={`inline-flex items-center gap-1.5 text-xs font-bold ${
                  effectivePublic.enabled ? 'text-[#166534]' : 'text-[#B45309]'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    effectivePublic.enabled ? 'bg-[#16A34A]' : 'bg-[#D97706]'
                  }`}
                  aria-hidden="true"
                />
                {effectivePublic.enabled
                  ? 'Công khai (Chỉnh sửa & Tải tệp) · Mặc định toàn hệ thống'
                  : 'Chưa thiết lập thư mục công khai mặc định'}
              </span>
            </div>
            <p className="text-xs text-[#475569] leading-relaxed">
              Tạo một thư mục công khai trên <strong>tài khoản Google nguồn</strong> (quyền{' '}
              <span className="font-semibold text-[#09090B]">
                Ai có link đều có quyền chỉnh sửa &amp; tải tệp
              </span>
              ) và lưu làm cấu hình mặc định. Mọi tài khoản cán bộ khác đăng nhập hệ thống đều tự động tải tài liệu thẳng lên kho chung này mà không cần đăng nhập Google.
            </p>
            {(effectivePublic.sourceAccountEmail || driveConnectedEmail) && (
              <div className="text-xs text-[#334155] flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5">
                <span>
                  Tài khoản nguồn:{' '}
                  <strong className="font-mono text-[#09090B]">
                    {effectivePublic.sourceAccountEmail || driveConnectedEmail}
                  </strong>
                </span>
                <span
                  className={`font-semibold ${
                    effectivePublic.bridgeReady ? 'text-[#166534]' : 'text-[#B45309]'
                  }`}
                >
                  ·{' '}
                  {effectivePublic.bridgeReady
                    ? 'Cầu nối tải trực tiếp cho mọi tài khoản: Sẵn sàng'
                    : bridgeAvailable
                      ? 'Cầu nối Apps Script: Cần cập nhật mã Drive để tải không cần Google'
                      : 'Chưa gắn Apps Script'}
                </span>
              </div>
            )}
          </div>

          {!configLocked && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!driveTokenReady ? (
                <GoogleSignInButton
                  size="sm"
                  loading={driveConnecting}
                  onClick={() => void onConnectGoogleDrive()}
                  label="Đăng nhập tài khoản nguồn Google"
                />
              ) : (
                <>
                  <GoogleSignInButton
                    size="sm"
                    loading={driveConnecting}
                    onClick={() => void onConnectGoogleDrive({ forceAccountPicker: true })}
                    label="Đổi tài khoản nguồn"
                  />
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void onDisconnectGoogleDrive()}
                    className="btn-3d-secondary btn-3d-sm gap-1.5 px-2.5 py-1.5 text-xs"
                  >
                    <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Ngắt phiên Google</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {configLocked && (
          <div className="p-3.5 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] flex items-start gap-2.5 text-xs text-[#166534]">
            <Lock className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <span className="font-extrabold">Cấu hình thư mục Drive mặc định đang khóa bảo vệ.</span>{' '}
              <span>
                Vui lòng mở khóa tại mục <strong>&quot;1. Cấu hình 1 lần &amp; Tổng quan&quot;</strong> nếu cần đổi tên thư mục hoặc thay đường link mặc định. Chức năng tải tệp lên kho chung, sao lưu JSON và quản lý tệp bên dưới vẫn hoạt động bình thường.
              </span>
            </div>
          </div>
        )}

        {/* Public Share Link Banner (when configured) */}
        {effectivePublic.enabled && rootPublicUrl && (
          <div className="p-4 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-[#166534] inline-flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                Đường link thư mục công khai mặc định (Áp dụng cho mọi tài khoản)
              </span>
              {effectivePublic.updatedAtIso && (
                <span className="font-mono text-[11px] text-[#15803D] tabular-nums">
                  Cập nhật: {formatTimestampVi(effectivePublic.updatedAtIso)}
                </span>
              )}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <div className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-[#86EFAC] bg-white font-mono text-xs text-[#09090B] truncate">
                {docsPublicUrl || rootPublicUrl}
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    void copyText(
                      'docs',
                      docsPublicUrl || rootPublicUrl,
                      'đường link thư mục công khai'
                    )
                  }
                  className="btn-3d-secondary btn-3d-sm gap-1.5 px-3 py-2 text-xs"
                >
                  {copiedKey === 'docs' ? (
                    <Check className="w-3.5 h-3.5 text-[#166534]" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{copiedKey === 'docs' ? 'Đã sao chép' : 'Sao chép link'}</span>
                </button>
                <a
                  href={docsPublicUrl || rootPublicUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-3d-primary btn-3d-sm gap-1.5 px-3 py-2 text-xs"
                >
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Mở thư mục Drive</span>
                </a>
              </div>
            </div>
          </div>
        )}

        {/* Option 1: Auto-create Public Folder Tree on Source Account */}
        <div className="pt-4 border-t border-[#E2E8F0] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wide text-[#334155]">
                Cách 1 · Tạo cây thư mục công khai tự động từ tài khoản nguồn
              </h4>
              <p className="text-xs text-[#64748B] mt-0.5">
                Tự tạo thư mục gốc và 2 nhánh (Tài liệu &amp; Sao lưu), tự động bật quyền công khai chỉnh sửa và áp dụng mặc định cho toàn bộ tài khoản.
              </p>
            </div>
            <label
              className={`inline-flex items-center gap-2 text-xs font-bold text-[#09090B] select-none ${
                configLocked ? 'opacity-65 cursor-not-allowed' : 'cursor-pointer'
              }`}
            >
              <input
                type="checkbox"
                disabled={configLocked}
                checked={autoArchiveAiDocs}
                onChange={(e) => void handleToggleAutoArchive(e.target.checked)}
                className="w-4 h-4 accent-[#991B1B] rounded cursor-pointer disabled:cursor-not-allowed"
              />
              <span>Tự động lưu văn bản AI vào kho chung</span>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="p-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] space-y-1.5">
              <label
                htmlFor="public-drive-root-name"
                className="block text-xs font-bold text-[#09090B]"
              >
                Thư mục gốc cơ quan
              </label>
              <input
                id="public-drive-root-name"
                type="text"
                disabled={configLocked}
                value={rootFolderName}
                onChange={(e) => setRootFolderName(e.target.value)}
                placeholder="HuongLap_LuuTru"
                className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-[#CBD5E1] bg-white disabled:bg-[#F1F5F9] disabled:text-[#64748B]"
              />
              <div className="text-[11px] font-semibold text-[#64748B]">
                {effectivePublic.rootFolderId
                  ? `ID: ${effectivePublic.rootFolderId.slice(0, 12)}…`
                  : 'Chưa tạo trên tài khoản nguồn'}
              </div>
            </div>

            <div className="p-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] space-y-1.5">
              <label
                htmlFor="public-drive-docs-name"
                className="block text-xs font-bold text-[#09090B]"
              >
                Nhánh 1 · Tài liệu dùng chung
              </label>
              <input
                id="public-drive-docs-name"
                type="text"
                disabled={configLocked}
                value={docsFolderName}
                onChange={(e) => setDocsFolderName(e.target.value)}
                placeholder="Van_ban_nguon"
                className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-[#CBD5E1] bg-white disabled:bg-[#F1F5F9] disabled:text-[#64748B]"
              />
              <div className="text-[11px] font-semibold text-[#64748B]">
                {effectivePublic.docsFolderId
                  ? `ID: ${effectivePublic.docsFolderId.slice(0, 12)}…`
                  : 'Nơi lưu văn bản AI & tệp nhiệm vụ'}
              </div>
            </div>

            <div className="p-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] space-y-1.5">
              <label
                htmlFor="public-drive-backups-name"
                className="block text-xs font-bold text-[#09090B]"
              >
                Nhánh 2 · Sao lưu JSON
              </label>
              <input
                id="public-drive-backups-name"
                type="text"
                disabled={configLocked}
                value={backupsFolderName}
                onChange={(e) => setBackupsFolderName(e.target.value)}
                placeholder="Sao_luu_JSON"
                className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-[#CBD5E1] bg-white disabled:bg-[#F1F5F9] disabled:text-[#64748B]"
              />
              <div className="text-[11px] font-semibold text-[#64748B]">
                {effectivePublic.backupsFolderId
                  ? `ID: ${effectivePublic.backupsFolderId.slice(0, 12)}…`
                  : 'Nơi lưu các bản sao lưu dữ liệu'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={configLocked || busyAction !== null || driveConnecting}
              onClick={handleRequestCreatePublic}
              className="btn-3d-primary gap-1.5 px-3.5 py-2 text-xs disabled:opacity-50"
            >
              {busyAction === 'create_public' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>
                {busyAction === 'create_public'
                  ? 'Đang tạo thư mục công khai…'
                  : 'Tạo thư mục công khai & Đặt làm mặc định'}
              </span>
            </button>

            <input
              ref={uploadInputRef}
              type="file"
              accept={DRIVE_FILE_INPUT_ACCEPT}
              onChange={(e) => void handleUploadToSharedDrive(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={busyAction !== null || !effectivePublic.enabled}
              onClick={() => uploadInputRef.current?.click()}
              className="btn-3d-secondary gap-1.5 px-3.5 py-2 text-xs disabled:opacity-50"
            >
              {busyAction === 'upload' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <CloudUpload className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{busyAction === 'upload' ? 'Đang tải lên…' : 'Tải thử tệp lên kho chung'}</span>
            </button>

            <button
              type="button"
              disabled={busyAction !== null || !effectivePublic.enabled}
              onClick={() => void handleBackupNowToDrive()}
              className="btn-3d-secondary gap-1.5 px-3.5 py-2 text-xs disabled:opacity-50"
            >
              {busyAction === 'backup' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <DatabaseBackup className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>
                {busyAction === 'backup' ? 'Đang sao lưu…' : 'Sao lưu JSON lên Drive'}
              </span>
            </button>
          </div>
        </div>

        {/* Option 2: Paste Existing Public Google Drive Folder Link */}
        <div className="pt-4 border-t border-[#E2E8F0] space-y-2.5">
          <label
            htmlFor="public-drive-link-input"
            className="block text-xs font-extrabold uppercase tracking-wide text-[#334155]"
          >
            Cách 2 · Hoặc dán đường link thư mục Google Drive công khai có sẵn
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              id="public-drive-link-input"
              type="url"
              disabled={configLocked}
              value={pastedPublicLink}
              onChange={(e) => setPastedPublicLink(e.target.value)}
              placeholder="https://drive.google.com/drive/folders/... (đã bật Ai có link đều có quyền chỉnh sửa)"
              className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-[#CBD5E1] bg-white disabled:bg-[#F1F5F9] disabled:text-[#64748B]"
            />
            <button
              type="button"
              disabled={configLocked || busyAction !== null || !pastedPublicLink.trim()}
              onClick={handleRequestSavePublicLink}
              className="btn-3d-secondary gap-1.5 px-3.5 py-2 text-xs shrink-0 disabled:opacity-50"
            >
              {busyAction === 'save_link' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>Lưu link làm mặc định</span>
            </button>
          </div>
        </div>

        {feedback && (
          <div
            role="status"
            className={`p-3.5 rounded-lg border text-xs font-medium flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
              feedback.ok
                ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'
                : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
            }`}
          >
            <div className="flex items-start gap-2">
              {feedback.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <span>{feedback.message}</span>
            </div>
            {feedback.publicUrl && (
              <a
                href={feedback.publicUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-bold text-[#1E40AF] hover:underline shrink-0 self-end sm:self-auto"
              >
                <span>Mở trên Drive</span>
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
            )}
          </div>
        )}

        {/* Unified Apps Script Source-Account Bridge Accordion */}
        <div className="border border-[#E2E8F0] rounded-lg overflow-hidden">
          <button
            type="button"
            aria-expanded={showBridgeGuide}
            onClick={() => setShowBridgeGuide((v) => !v)}
            className="w-full px-3.5 py-2.5 bg-[#F8FAFC] hover:bg-[#F1F5F9] flex items-center justify-between gap-2 text-left text-xs font-bold text-[#1E293B] cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Code2 className="w-4 h-4 text-[#991B1B] shrink-0" aria-hidden="true" />
              <span>
                Mã Apps Script hợp nhất (Cho phép mọi tài khoản khác tải tệp thẳng không cần đăng nhập Google)
              </span>
            </span>
            {showBridgeGuide ? (
              <ChevronUp className="w-4 h-4 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
          </button>

          {showBridgeGuide && (
            <div className="p-4 bg-white border-t border-[#E2E8F0] space-y-3 text-xs text-[#334155]">
              <ol className="list-decimal pl-5 space-y-1 leading-relaxed">
                <li>
                  Mở file <strong>Google Sheet của tài khoản nguồn</strong> →{' '}
                  <strong>Tiện ích mở rộng → Apps Script</strong>.
                </li>
                <li>
                  Dán đoạn mã hợp nhất bên dưới vào <code>Code.gs</code> (hỗ trợ cả đồng bộ Sheets và tạo/nhận tệp Google Drive công khai).
                </li>
                <li>
                  Bấm <strong>Triển khai → Quản lý bản triển khai → Chọn bản mới</strong> (Thực thi dưới danh nghĩa: <strong>Tôi (Me)</strong> · Quyền truy cập: <strong>Bất kỳ ai</strong>) và cấp quyền Google Drive.
                </li>
                <li>
                  Quay lại đây bấm <strong>Tạo thư mục công khai &amp; Đặt làm mặc định</strong> để kích hoạt tải tệp trực tiếp cho toàn bộ tài khoản.
                </li>
              </ol>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!appsScriptTemplate}
                  onClick={() =>
                    void copyText('script', appsScriptTemplate, 'mã Apps Script hợp nhất')
                  }
                  className="btn-3d-primary btn-3d-sm gap-1.5 px-3 py-1.5 text-xs disabled:opacity-50"
                >
                  {copiedKey === 'script' ? (
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {copiedKey === 'script'
                      ? 'Đã sao chép mã Apps Script'
                      : 'Sao chép mã Apps Script hợp nhất (Sheets + Drive)'}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Shared Files Index on Global Default Public Drive */}
      <div className="p-5 rounded-xl border border-[#CBD5E1] bg-white space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Folder className="w-4 h-4 text-[#991B1B] shrink-0" aria-hidden="true" />
            <h4 className="text-sm font-extrabold text-[#09090B]">
              Tệp trong Kho Google Drive Công khai Mặc định
            </h4>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="tablist"
              aria-label="Chọn nhánh thư mục kho Drive mặc định"
              className="inline-flex rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeFolderTab === 'docs'}
                onClick={() => setActiveFolderTab('docs')}
                className={`px-2.5 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                  activeFolderTab === 'docs'
                    ? 'bg-white text-[#991B1B] border border-[#CBD5E1]'
                    : 'text-[#475569] hover:text-[#09090B]'
                }`}
              >
                Tài liệu ({docsFolderName || 'Van_ban_nguon'})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeFolderTab === 'backups'}
                onClick={() => setActiveFolderTab('backups')}
                className={`px-2.5 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                  activeFolderTab === 'backups'
                    ? 'bg-white text-[#991B1B] border border-[#CBD5E1]'
                    : 'text-[#475569] hover:text-[#09090B]'
                }`}
              >
                Sao lưu ({backupsFolderName || 'Sao_luu_JSON'})
              </button>
            </div>

            <button
              type="button"
              disabled={busyAction === 'list'}
              onClick={() => void refreshSharedFiles(activeFolderTab, true)}
              aria-label="Làm mới danh sách tệp kho Drive mặc định"
              className="btn-3d-secondary btn-3d-sm gap-1.5 px-2.5 py-1.5 text-xs disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${busyAction === 'list' ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Làm mới</span>
            </button>
          </div>
        </div>

        {busyAction === 'list' ? (
          <div className="p-6 text-center text-xs text-[#64748B] flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-[#991B1B]" aria-hidden="true" />
            <span>Đang tải danh sách tệp…</span>
          </div>
        ) : sharedFiles.length === 0 ? (
          <div className="p-5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-center text-xs text-[#64748B]">
            {effectivePublic.enabled
              ? 'Chưa có tệp nào được tải lên qua hệ thống trong nhánh này. Mọi tài khoản cán bộ có thể tải tài liệu lên ngay tại đây hoặc trong chi tiết nhiệm vụ.'
              : 'Hãy thiết lập thư mục Google Drive công khai mặc định phía trên để bắt đầu lưu trữ dùng chung cho toàn bộ tài khoản.'}
          </div>
        ) : (
          <ul className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-lg">
            {sharedFiles.map((file) => (
              <li
                key={file.fileId}
                className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-[#F8FAFC]"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <FileText className="w-4 h-4 text-[#475569] shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="font-semibold text-[#09090B] truncate">{file.fileName}</div>
                    <div className="font-mono text-[11px] text-[#64748B] tabular-nums">
                      {formatBytesCompact(file.sizeBytes)} · {file.uploadedByName || file.uploadedBy}
                      {file.uploadedAtIso ? ` · ${formatTimestampVi(file.uploadedAtIso)}` : ''}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0 self-end sm:self-auto">
                  <a
                    href={file.webViewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-bold text-[#1E40AF] hover:underline"
                  >
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Mở Drive</span>
                  </a>
                  <button
                    type="button"
                    aria-label={`Xóa tệp ${file.fileName} trên Google Drive`}
                    onClick={() => setPendingDeleteFile(file)}
                    className="inline-flex items-center gap-1 font-bold text-[#991B1B] hover:underline cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Xóa</span>
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Explicit Confirmation Modal before enabling public Editor access */}
      <PublicDriveConfirmModal
        open={confirmModal !== null}
        mode={confirmModal || 'create_source'}
        folderName={rootFolderName.trim() || 'HuongLap_LuuTru'}
        folderLink={pastedPublicLink.trim()}
        busy={busyAction === 'create_public' || busyAction === 'save_link'}
        onCancel={() => setConfirmModal(null)}
        onConfirm={() => {
          if (confirmModal === 'create_source') {
            void executeCreatePublicFolder();
          } else {
            void executeSavePublicLink();
          }
        }}
      />

      {/* Explicit Destructive Confirmation Modal for file deletion */}
      <DriveConfirmDeleteModal
        open={Boolean(pendingDeleteFile)}
        fileName={pendingDeleteFile?.fileName || ''}
        folderLabel={activeFolderTab === 'docs' ? docsFolderName : backupsFolderName}
        deleting={busyAction === 'delete'}
        onCancel={() => setPendingDeleteFile(null)}
        onConfirm={() => void handleConfirmDeleteFile()}
      />
    </div>
  );
}
