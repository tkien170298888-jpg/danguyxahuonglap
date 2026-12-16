import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AiExtractionHttpError,
  autoConfigureFreeGemini,
  clearAiExtractionCache,
  diagnoseGeminiConnection,
  extractTasksFromDocumentRequest,
  getAiStatusSnapshot,
  getDetailedAiUsageReport,
  isGeminiConfigured,
  MAX_INLINE_MEDIA_TOTAL_BYTES,
  MAX_TOTAL_UPLOAD_BYTES,
  MAX_UPLOAD_BYTES,
  resetAiUsageStats,
  resolveGeminiModelName,
} from './server/aiTaskExtractor.ts';
import { buildCorsHeaders } from './server/aiHttpHandler.ts';
import {
  getStorageEnvStatus,
  getSupabaseUsageSnapshot,
  inspectOptionalCallerAuth,
  requireVerifiedAdmin,
  resetSupabaseUsageStats,
  StorageHttpError,
  syncDataToSupabase,
  testSupabaseConnection,
} from './server/storageService.ts';
import {
  bootstrapFirstAdmin,
  changeOwnPassword,
  clearSessionCookieHeader,
  createAccountByAdmin,
  deleteAccountByAdmin,
  ensureDefaultAdminAccount,
  formatSessionCookieHeader,
  getAuthBootstrapStatus,
  getAuthenticatedWorkspaceSnapshot,
  getPublicWorkspaceSummary,
  getSheetBackendConfigForAdmin,
  listDirectoryForAuthenticatedUser,
  listSheetUsersForAdmin,
  loginSheetAccount,
  loginWithFirebaseGoogle,
  readWorkspaceFromGoogleSheetForAdmin,
  registerSheetAccount,
  saveSheetBackendConfigForAdmin,
  saveWorkspaceSnapshotForAuthenticatedUser,
  SheetAuthHttpError,
  signSessionToken,
  syncAccountsWithGoogleSheet,
  syncWorkspaceToGoogleSheetForAdmin,
  testSheetBackendConnectionForAdmin,
  updateAccountByAdmin,
  verifyBearerOrCookieSession,
} from './server/sheetAuthService.ts';
import {
  bootstrapAndAutoConnectStorageOnStartup,
  browseCentralDriveForAdmin,
  CentralStorageHttpError,
  createCentralBackupSnapshot,
  downloadCentralFileForUser,
  flushAutoSyncWorkspaceToSheetNow,
  getCentralOverviewForAdmin,
  getGasBundleForAdmin,
  getPermissionsMatrixForAdmin,
  hydrateCentralConfigFromSystemConfigSheet,
  initializeCentralDatabaseForAdmin,
  initializeCentralDriveTreeForAdmin,
  listBackupsForAdmin,
  listCentralFilesForUser,
  listModulesForAuthenticated,
  previewGoogleSheetTableForAdmin,
  queryCentralLogsForAdmin,
  restoreBackupForAdmin,
  saveCentralStorageConfigForAdmin,
  saveModuleForAdmin,
  scheduleAutoSyncWorkspaceToSheet,
  setupUnifiedStorageOnceForAdmin,
  testCentralDriveConnectionForAdmin,
  testCentralSheetsConnectionForAdmin,
  unlockCentralStorageConfigForAdmin,
  updateBackupScheduleForAdmin,
  updateCentralFileLifecycleForAdmin,
  updatePermissionMatrixRuleForAdmin,
  uploadCentralFileForUser,
  validateBackupForAdmin,
  validateCentralDatabaseForAdmin,
} from './server/centralStorageService.ts';
import { requireAdminSession } from './server/sheetAuthService.ts';
import { GOOGLE_APPS_SCRIPT_TEMPLATE } from './server/googleSheetConnector.ts';
import {
  deletePublicDriveFileForUser,
  getPublicDriveConfigForUser,
  initPublicDriveViaSourceAccountForAdmin,
  listPublicDriveFilesForUser,
  PublicDriveHttpError,
  recordExternalPublicDriveFileForUser,
  savePublicDriveConfigForAdmin,
  uploadFileToPublicDriveForUser,
} from './server/publicDriveService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverStartedAtMs = Date.now();
const serverStartedAtIso = new Date(serverStartedAtMs).toISOString();

function buildServerApiUsagePayload() {
  return {
    serverStartedAtIso,
    uptimeSeconds: Math.max(0, Math.floor((Date.now() - serverStartedAtMs) / 1000)),
    uploadLimits: {
      maxPerFileBytes: MAX_UPLOAD_BYTES,
      maxBatchBytes: MAX_TOTAL_UPLOAD_BYTES,
      filesApiThresholdBytes: MAX_INLINE_MEDIA_TOTAL_BYTES,
    },
    gemini: getDetailedAiUsageReport(),
    supabase: getSupabaseUsageSnapshot(),
  };
}

function handleKnownError(res: Response, err: unknown, fallbackMessage: string) {
  if (err instanceof PublicDriveHttpError) {
    res.status(err.statusCode).json({
      error: err.message,
      ...(err.code ? { code: err.code } : {}),
      ...(err.publicFolderUrl ? { publicFolderUrl: err.publicFolderUrl } : {}),
    });
    return;
  }
  if (
    err instanceof StorageHttpError ||
    err instanceof SheetAuthHttpError ||
    err instanceof CentralStorageHttpError
  ) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  if (err instanceof AiExtractionHttpError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  res.status(500).json({ error: fallbackMessage });
}

async function startServer() {
  ensureDefaultAdminAccount();
  bootstrapAndAutoConnectStorageOnStartup();

  const app = express();
  const port = Number(process.env.PORT) || 3000;

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '72mb' }));

  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const corsHeaders = buildCorsHeaders(req.headers.origin);
    for (const [k, v] of Object.entries(corsHeaders)) {
      res.setHeader(k, v);
    }
    if (corsHeaders['Access-Control-Allow-Origin']) {
      res.setHeader(
        'Access-Control-Allow-Methods',
        'GET, POST, PUT, PATCH, DELETE, OPTIONS'
      );
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, Accept, X-Requested-With'
      );
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      runtime: 'express-node',
      aiConfigured: isGeminiConfigured(),
      activeModel: resolveGeminiModelName(),
    });
  });

  // --- Google Sheet Account Auth Endpoints ---

  app.get('/api/auth/bootstrap-status', async (_req: Request, res: Response) => {
    try {
      const status = await getAuthBootstrapStatus();
      res.json(status);
    } catch (err) {
      handleKnownError(res, err, 'Không thể kiểm tra trạng thái khởi tạo tài khoản hệ thống.');
    }
  });

  app.post('/api/auth/bootstrap-admin', async (req: Request, res: Response) => {
    try {
      const result = await bootstrapFirstAdmin(req.body ?? {});
      res.setHeader('Set-Cookie', formatSessionCookieHeader(result.token, req));
      res.status(201).json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể tạo tài khoản Quản trị viên đầu tiên.');
    }
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    try {
      const clientIp = req.ip || req.socket?.remoteAddress || '';
      const result = await loginSheetAccount(req.body ?? {}, clientIp);
      res.setHeader(
        'Set-Cookie',
        formatSessionCookieHeader(result.token, req, result.rememberMe)
      );
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể đăng nhập vào hệ thống.');
    }
  });

  app.post('/api/auth/register', async (req: Request, res: Response) => {
    try {
      const result = await registerSheetAccount(req.body ?? {});
      if (result.token) {
        res.setHeader('Set-Cookie', formatSessionCookieHeader(result.token, req));
      }
      res.status(201).json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể đăng ký tài khoản lên Google Sheet.');
    }
  });

  app.post('/api/auth/firebase-google', async (req: Request, res: Response) => {
    try {
      const clientIp = req.ip || req.socket?.remoteAddress || '';
      const result = await loginWithFirebaseGoogle(req.body ?? {}, clientIp);
      if (result.token && result.active) {
        res.setHeader(
          'Set-Cookie',
          formatSessionCookieHeader(result.token, req, result.rememberMe)
        );
        res.json(result);
        return;
      }
      res.status(202).json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể đăng nhập bằng tài khoản Google qua Firebase.');
    }
  });

  app.get('/api/auth/me', async (req: Request, res: Response) => {
    try {
      const session = await verifyBearerOrCookieSession(req);
      if (!session) {
        res.json({ authenticated: false, user: null });
        return;
      }
      const token = formatSessionTokenRefresh(
        req,
        session.uid,
        session.email,
        session.providerId || 'google_sheet'
      );
      res.json({ authenticated: true, user: session, token });
    } catch (err) {
      handleKnownError(res, err, 'Không thể khôi phục phiên đăng nhập.');
    }
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    res.setHeader('Set-Cookie', clearSessionCookieHeader(req));
    res.json({ ok: true });
  });

  app.post('/api/auth/change-password', async (req: Request, res: Response) => {
    try {
      const result = await changeOwnPassword(req, req.body ?? {});
      if (result.token) {
        res.setHeader('Set-Cookie', formatSessionCookieHeader(result.token, req, true));
      }
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể đổi mật khẩu tài khoản.');
    }
  });

  // --- Admin Account & Role Management (synced with Google Sheet Tai_khoan) ---

  app.get('/api/admin/users', async (req: Request, res: Response) => {
    try {
      const result = await listSheetUsersForAdmin(req);
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể tải danh sách tài khoản từ Google Sheet.');
    }
  });

  app.post('/api/admin/users', async (req: Request, res: Response) => {
    try {
      const result = await createAccountByAdmin(req, req.body ?? {});
      res.status(201).json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể tạo tài khoản mới.');
    }
  });

  app.patch('/api/admin/users/:uid', async (req: Request, res: Response) => {
    try {
      const result = await updateAccountByAdmin(req, req.params.uid, req.body ?? {});
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể cập nhật phân quyền tài khoản.');
    }
  });

  app.delete('/api/admin/users/:uid', async (req: Request, res: Response) => {
    try {
      const result = await deleteAccountByAdmin(req, req.params.uid);
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể xóa tài khoản.');
    }
  });

  app.post('/api/admin/users/sync-sheet', async (req: Request, res: Response) => {
    try {
      const mode =
        req.body?.mode === 'push' || req.body?.mode === 'pull' || req.body?.mode === 'merge'
          ? req.body.mode
          : 'merge';
      const result = await syncAccountsWithGoogleSheet(req, mode);
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể đồng bộ tài khoản với Google Sheet.');
    }
  });

  // --- Non-PII Workspace Directory & Snapshots ---

  app.get('/api/workspace/directory', async (req: Request, res: Response) => {
    try {
      const users = await listDirectoryForAuthenticatedUser(req);
      res.json({ users });
    } catch (err) {
      handleKnownError(res, err, 'Không thể tải danh bạ cán bộ đơn vị.');
    }
  });

  app.get('/api/workspace/public-summary', (_req: Request, res: Response) => {
    res.json(getPublicWorkspaceSummary());
  });

  app.get('/api/workspace/state', async (req: Request, res: Response) => {
    try {
      const snap = await getAuthenticatedWorkspaceSnapshot(req);
      res.json(snap);
    } catch (err) {
      handleKnownError(res, err, 'Không thể tải dữ liệu làm việc từ máy chủ.');
    }
  });

  app.post('/api/workspace/state', async (req: Request, res: Response) => {
    try {
      const result = await saveWorkspaceSnapshotForAuthenticatedUser(req, req.body ?? {});
      const sheetAutoSyncScheduled = scheduleAutoSyncWorkspaceToSheet();
      res.json({ ...result, sheetAutoSyncScheduled });
    } catch (err) {
      handleKnownError(res, err, 'Không thể lưu dữ liệu làm việc lên máy chủ.');
    }
  });

  // --- Server-Side Google Sheet Storage Config & Sync ---

  app.get('/api/storage/sheet-config', async (req: Request, res: Response) => {
    try {
      const config = await getSheetBackendConfigForAdmin(req);
      res.json({
        config,
        appsScriptTemplate: GOOGLE_APPS_SCRIPT_TEMPLATE,
      });
    } catch (err) {
      handleKnownError(res, err, 'Không thể tải cấu hình kết nối Google Sheet.');
    }
  });

  app.put('/api/storage/sheet-config', async (req: Request, res: Response) => {
    try {
      const config = await saveSheetBackendConfigForAdmin(req, req.body ?? {});
      res.json({ ok: true, config });
    } catch (err) {
      handleKnownError(res, err, 'Không thể lưu cấu hình Google Sheet.');
    }
  });

  app.post('/api/storage/sheet/test', async (req: Request, res: Response) => {
    try {
      const report = await testSheetBackendConnectionForAdmin(req, req.body);
      res.json(report);
    } catch (err) {
      handleKnownError(res, err, 'Không thể kiểm tra kết nối Google Sheet.');
    }
  });

  app.post('/api/storage/sheet/sync', async (req: Request, res: Response) => {
    try {
      const result = await syncWorkspaceToGoogleSheetForAdmin(req, {
        units: Array.isArray(req.body?.units) ? req.body.units : [],
        tasks: Array.isArray(req.body?.tasks) ? req.body.tasks : [],
        targets: Array.isArray(req.body?.targets) ? req.body.targets : [],
        logs: Array.isArray(req.body?.logs) ? req.body.logs : [],
      });
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể đồng bộ dữ liệu lên Google Sheet.');
    }
  });

  app.post('/api/storage/sheet/read', async (req: Request, res: Response) => {
    try {
      const result = await readWorkspaceFromGoogleSheetForAdmin(req);
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể đọc dữ liệu từ Google Sheet.');
    }
  });

  // --- Centralized Google Sheets & Google Drive Governance Endpoints ---

  app.get('/api/central-storage/overview', async (req: Request, res: Response) => {
    try {
      const result = await getCentralOverviewForAdmin(req);
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể tải tổng quan hệ thống lưu trữ trung tâm.');
    }
  });

  app.post('/api/central-storage/setup-once', async (req: Request, res: Response) => {
    try {
      const result = await setupUnifiedStorageOnceForAdmin(req, req.body ?? {});
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể hoàn tất cấu hình lưu trữ một lần.');
    }
  });

  app.post('/api/central-storage/unlock', async (req: Request, res: Response) => {
    try {
      const result = await unlockCentralStorageConfigForAdmin(
        req,
        Boolean(req.body?.confirmUnlock)
      );
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể mở khóa biểu mẫu cấu hình lưu trữ.');
    }
  });

  app.post('/api/central-storage/hydrate', async (req: Request, res: Response) => {
    try {
      await requireAdminSession(req);
      const result = await hydrateCentralConfigFromSystemConfigSheet();
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể nạp cấu hình từ Google Sheets SYSTEM_CONFIG.');
    }
  });

  app.post('/api/central-storage/sync-now', async (req: Request, res: Response) => {
    try {
      await requireAdminSession(req);
      const result = await flushAutoSyncWorkspaceToSheetNow();
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể đồng bộ ngay dữ liệu lên Google Sheets.');
    }
  });

  app.put('/api/central-storage/config', async (req: Request, res: Response) => {
    try {
      const result = await saveCentralStorageConfigForAdmin(req, req.body ?? {});
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể lưu cấu hình lưu trữ trung tâm.');
    }
  });

  app.post('/api/central-storage/sheets/test', async (req: Request, res: Response) => {
    try {
      const result = await testCentralSheetsConnectionForAdmin(req);
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể kiểm tra kết nối Google Sheets.');
    }
  });

  app.post('/api/central-storage/sheets/init', async (req: Request, res: Response) => {
    try {
      const result = await initializeCentralDatabaseForAdmin(req);
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể khởi tạo cấu trúc DATABASE_CENTRAL_SYSTEM.');
    }
  });

  app.post('/api/central-storage/sheets/validate', async (req: Request, res: Response) => {
    try {
      const result = await validateCentralDatabaseForAdmin(req);
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể kiểm tra cấu trúc Google Sheets.');
    }
  });

  app.get('/api/central-storage/sheets/preview', async (req: Request, res: Response) => {
    try {
      const sheetName = typeof req.query.sheetName === 'string' ? req.query.sheetName : '';
      const search = typeof req.query.search === 'string' ? req.query.search : '';
      const limit = Number(req.query.limit || 50);
      const result = await previewGoogleSheetTableForAdmin(req, sheetName, search, limit);
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể xem dữ liệu trang tính Google Sheets.');
    }
  });

  app.post('/api/central-storage/drive/test', async (req: Request, res: Response) => {
    try {
      const rootFolderId =
        typeof req.body?.rootFolderId === 'string' ? req.body.rootFolderId : undefined;
      const result = await testCentralDriveConnectionForAdmin(req, rootFolderId);
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể kiểm tra kết nối Google Drive.');
    }
  });

  app.post('/api/central-storage/drive/init-tree', async (req: Request, res: Response) => {
    try {
      const result = await initializeCentralDriveTreeForAdmin(req);
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể khởi tạo cây thư mục Google Drive.');
    }
  });

  app.get('/api/central-storage/drive/browse', async (req: Request, res: Response) => {
    try {
      const folderId = typeof req.query.folderId === 'string' ? req.query.folderId : undefined;
      const result = await browseCentralDriveForAdmin(req, folderId);
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể duyệt thư mục Google Drive.');
    }
  });

  app.get('/api/central-storage/modules', async (req: Request, res: Response) => {
    try {
      const result = await listModulesForAuthenticated(req);
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể tải danh sách phân hệ lưu trữ.');
    }
  });

  app.post('/api/central-storage/modules', async (req: Request, res: Response) => {
    try {
      const result = await saveModuleForAdmin(req, req.body ?? {});
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể lưu cấu hình phân hệ.');
    }
  });

  app.get('/api/central-storage/permissions', async (req: Request, res: Response) => {
    try {
      const result = await getPermissionsMatrixForAdmin(req);
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể tải ma trận phân quyền phân hệ.');
    }
  });

  app.put('/api/central-storage/permissions', async (req: Request, res: Response) => {
    try {
      const result = await updatePermissionMatrixRuleForAdmin(req, req.body ?? {});
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể cập nhật quyền phân hệ.');
    }
  });

  app.get('/api/central-storage/files', async (req: Request, res: Response) => {
    try {
      const result = await listCentralFilesForUser(req, {
        moduleCode: typeof req.query.moduleCode === 'string' ? req.query.moduleCode : undefined,
        recordId: typeof req.query.recordId === 'string' ? req.query.recordId : undefined,
        status:
          req.query.status === 'DELETED' || req.query.status === 'ALL'
            ? req.query.status
            : 'ACTIVE',
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
      });
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể tải danh sách tệp đính kèm.');
    }
  });

  app.post('/api/central-storage/files/upload', async (req: Request, res: Response) => {
    try {
      const result = await uploadCentralFileForUser(req, req.body ?? {});
      res.status(201).json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể tải tệp lên Google Drive.');
    }
  });

  // ===== GLOBAL PUBLIC DEFAULT GOOGLE DRIVE (SOURCE ACCOUNT BRIDGE) =====
  app.get('/api/public-drive/config', async (req: Request, res: Response) => {
    try {
      const result = await getPublicDriveConfigForUser(req);
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể tải cấu hình Google Drive mặc định.');
    }
  });

  app.put('/api/public-drive/config', async (req: Request, res: Response) => {
    try {
      const result = await savePublicDriveConfigForAdmin(req, req.body ?? {});
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể lưu cấu hình thư mục Google Drive công khai.');
    }
  });

  app.post('/api/public-drive/init-via-source', async (req: Request, res: Response) => {
    try {
      const result = await initPublicDriveViaSourceAccountForAdmin(req, req.body ?? {});
      res.json(result);
    } catch (err) {
      handleKnownError(
        res,
        err,
        'Không thể khởi tạo thư mục Google Drive công khai trên tài khoản nguồn.'
      );
    }
  });

  app.post('/api/public-drive/upload', async (req: Request, res: Response) => {
    try {
      const result = await uploadFileToPublicDriveForUser(req, req.body ?? {});
      res.status(201).json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể tải tệp lên thư mục Google Drive mặc định.');
    }
  });

  app.post('/api/public-drive/files/record', async (req: Request, res: Response) => {
    try {
      const result = await recordExternalPublicDriveFileForUser(req, req.body ?? {});
      res.status(201).json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể ghi nhận tệp Google Drive.');
    }
  });

  app.get('/api/public-drive/files', async (req: Request, res: Response) => {
    try {
      const folderKind =
        req.query.folderKind === 'docs' || req.query.folderKind === 'backups'
          ? req.query.folderKind
          : 'all';
      const taskId = typeof req.query.taskId === 'string' ? req.query.taskId : undefined;
      const refreshLive = req.query.refresh === '1';
      const result = await listPublicDriveFilesForUser(req, {
        folderKind,
        taskId,
        refreshLive,
      });
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể tải danh sách tệp trong kho Google Drive mặc định.');
    }
  });

  app.delete('/api/public-drive/files/:fileId', async (req: Request, res: Response) => {
    try {
      const result = await deletePublicDriveFileForUser(req, req.params.fileId);
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể xóa tệp khỏi kho Google Drive mặc định.');
    }
  });

  app.get('/api/central-storage/files/:fileId/download', async (req: Request, res: Response) => {
    try {
      const file = await downloadCentralFileForUser(req, req.params.fileId);
      res.setHeader('Content-Type', file.mimeType || 'application/octet-stream');
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${encodeURIComponent(file.fileName)}"`
      );
      res.send(file.buffer);
    } catch (err) {
      handleKnownError(res, err, 'Không thể tải xuống tệp từ Google Drive.');
    }
  });

  app.post('/api/central-storage/files/:fileId/lifecycle', async (req: Request, res: Response) => {
    try {
      const action =
        req.body?.action === 'move' ||
        req.body?.action === 'soft_delete' ||
        req.body?.action === 'restore'
          ? req.body.action
          : 'soft_delete';
      const targetFolderId =
        typeof req.body?.targetFolderId === 'string' ? req.body.targetFolderId : undefined;
      const result = await updateCentralFileLifecycleForAdmin(
        req,
        req.params.fileId,
        action,
        targetFolderId
      );
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể cập nhật trạng thái tệp.');
    }
  });

  app.get('/api/central-storage/backups', async (req: Request, res: Response) => {
    try {
      const result = await listBackupsForAdmin(req);
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể tải danh sách sao lưu.');
    }
  });

  app.post('/api/central-storage/backups', async (req: Request, res: Response) => {
    try {
      const caller = await requireAdminSession(req);
      const rawType = String(req.body?.backupType || 'DATABASE').toUpperCase();
      const backupType =
        rawType === 'FILES' || rawType === 'FULL' || rawType === 'CONFIG'
          ? rawType
          : 'DATABASE';
      const result = await createCentralBackupSnapshot(backupType, 'MANUAL', caller.email);
      res.status(201).json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể tạo bản sao lưu hệ thống.');
    }
  });

  app.post('/api/central-storage/backups/:backupId/validate', async (req: Request, res: Response) => {
    try {
      const result = await validateBackupForAdmin(req, req.params.backupId);
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể kiểm tra tính toàn vẹn bản sao lưu.');
    }
  });

  app.post('/api/central-storage/backups/:backupId/restore', async (req: Request, res: Response) => {
    try {
      const result = await restoreBackupForAdmin(
        req,
        req.params.backupId,
        Boolean(req.body?.confirmRestore)
      );
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể khôi phục dữ liệu từ bản sao lưu.');
    }
  });

  app.put('/api/central-storage/backups/schedule', async (req: Request, res: Response) => {
    try {
      const schedule =
        req.body?.schedule === 'daily' ||
        req.body?.schedule === 'weekly' ||
        req.body?.schedule === 'monthly'
          ? req.body.schedule
          : 'manual';
      const result = await updateBackupScheduleForAdmin(req, schedule);
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể lưu lịch sao lưu tự động.');
    }
  });

  app.get('/api/central-storage/logs', async (req: Request, res: Response) => {
    try {
      const result = await queryCentralLogsForAdmin(req, {
        severity:
          req.query.severity === 'INFO' ||
          req.query.severity === 'WARN' ||
          req.query.severity === 'ERROR'
            ? req.query.severity
            : '',
        moduleCode: typeof req.query.moduleCode === 'string' ? req.query.moduleCode : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        limit: Number(req.query.limit || 200),
      });
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể tải nhật ký hệ thống lưu trữ.');
    }
  });

  app.get('/api/central-storage/gas-bundle', async (req: Request, res: Response) => {
    try {
      const result = await getGasBundleForAdmin(req);
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể tải bộ mã nguồn Google Apps Script.');
    }
  });

  // --- Gemini AI Endpoints ---

  app.get('/api/ai/status', async (req: Request, res: Response) => {
    const authContext = await inspectOptionalCallerAuth(req.headers.authorization, req);
    const preferredModel =
      typeof req.query.model === 'string' ? req.query.model : undefined;
    res.json(
      getAiStatusSnapshot(undefined, Date.now(), process.env, {
        preferredModel,
        authProvider: authContext.providerId,
        authEmail: authContext.email,
      })
    );
  });

  app.post('/api/ai/diagnose', async (req: Request, res: Response) => {
    try {
      await requireVerifiedAdmin(req.headers.authorization, req);
      const model =
        typeof req.body?.preferredModel === 'string'
          ? req.body.preferredModel
          : undefined;
      const report = await diagnoseGeminiConnection({
        runtime: 'express-node',
        model,
      });
      res.json(report);
    } catch (err) {
      handleKnownError(res, err, 'Không thể thực hiện kiểm tra kết nối AI trên máy chủ.');
    }
  });

  app.post('/api/ai/auto-configure', async (_req: Request, res: Response) => {
    try {
      const report = await autoConfigureFreeGemini({
        runtime: 'express-node',
      });
      res.json(report);
    } catch (err) {
      handleKnownError(
        res,
        err,
        'Không thể tự động cấu hình Gemini AI miễn phí trên máy chủ.'
      );
    }
  });

  app.post('/api/ai/extract-tasks', async (req: Request, res: Response) => {
    try {
      const authContext = await inspectOptionalCallerAuth(req.headers.authorization, req);
      const result = await extractTasksFromDocumentRequest(req.body, {
        authContext,
      });
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Đã xảy ra lỗi không mong muốn khi bóc tách nhiệm vụ từ văn bản.');
    }
  });

  app.post('/api/ai/extract-targets', async (req: Request, res: Response) => {
    try {
      const authContext = await inspectOptionalCallerAuth(req.headers.authorization, req);
      const payload =
        req.body && typeof req.body === 'object'
          ? {
              ...(req.body as Record<string, unknown>),
              extractionMode: 'targets_only',
              includeTargets: true,
            }
          : req.body;
      const result = await extractTasksFromDocumentRequest(payload, {
        authContext,
      });
      res.json(result);
    } catch (err) {
      handleKnownError(
        res,
        err,
        'Đã xảy ra lỗi không mong muốn khi bóc tách chỉ tiêu phát triển từ tài liệu.'
      );
    }
  });

  // --- Supabase & API Usage Admin Endpoints ---

  app.get('/api/storage/env-status', async (req: Request, res: Response) => {
    try {
      await requireVerifiedAdmin(req.headers.authorization, req);
      res.json(getStorageEnvStatus());
    } catch (err) {
      handleKnownError(res, err, 'Không thể kiểm tra trạng thái biến môi trường lưu trữ.');
    }
  });

  app.post('/api/storage/supabase/test', async (req: Request, res: Response) => {
    try {
      await requireVerifiedAdmin(req.headers.authorization, req);
      const result = await testSupabaseConnection(req.body ?? {});
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể kiểm tra kết nối Supabase PostgreSQL.');
    }
  });

  app.post('/api/storage/supabase/sync', async (req: Request, res: Response) => {
    try {
      await requireVerifiedAdmin(req.headers.authorization, req);
      const result = await syncDataToSupabase(req.body ?? {});
      res.json(result);
    } catch (err) {
      handleKnownError(res, err, 'Không thể đồng bộ dữ liệu sang Supabase PostgreSQL.');
    }
  });

  app.get('/api/admin/api-usage', async (req: Request, res: Response) => {
    try {
      await requireVerifiedAdmin(req.headers.authorization, req);
      res.json(buildServerApiUsagePayload());
    } catch (err) {
      handleKnownError(res, err, 'Không thể tải báo cáo mức sử dụng API từ máy chủ.');
    }
  });

  app.post('/api/admin/api-usage/clear-cache', async (req: Request, res: Response) => {
    try {
      await requireVerifiedAdmin(req.headers.authorization, req);
      const { clearedEntries } = clearAiExtractionCache();
      res.json({
        ok: true,
        clearedEntries,
        snapshot: buildServerApiUsagePayload(),
      });
    } catch (err) {
      handleKnownError(res, err, 'Không thể xóa bộ nhớ đệm AI trên máy chủ.');
    }
  });

  app.post('/api/admin/api-usage/reset', async (req: Request, res: Response) => {
    try {
      await requireVerifiedAdmin(req.headers.authorization, req);
      resetAiUsageStats();
      resetSupabaseUsageStats();
      res.json({
        ok: true,
        snapshot: buildServerApiUsagePayload(),
      });
    } catch (err) {
      handleKnownError(res, err, 'Không thể đặt lại bộ đếm phiên API trên máy chủ.');
    }
  });

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (!err) {
      next();
      return;
    }
    const errObj = err as { type?: string; status?: number };
    if (errObj.type === 'entity.too.large' || errObj.status === 413) {
      res.status(413).json({
        error: 'Tổng dung lượng dữ liệu văn bản tải lên vượt quá giới hạn cho phép (50 MB).',
      });
      return;
    }
    if (err instanceof SyntaxError && errObj.status === 400) {
      res.status(400).json({
        error: 'Dữ liệu JSON gửi lên máy chủ không hợp lệ.',
      });
      return;
    }
    res.status(500).json({ error: 'Lỗi xử lý máy chủ nội bộ.' });
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Không tìm thấy đường dẫn API yêu cầu.' });
  });

  const distDir = path.resolve(__dirname, 'dist');
  const indexHtml = path.join(distDir, 'index.html');
  const hasDistBuild = fs.existsSync(indexHtml);
  const useViteDevMiddleware =
    process.env.NODE_ENV === 'development' ||
    (!hasDistBuild && process.env.NODE_ENV !== 'production');

  if (useViteDevMiddleware) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Not found');
      }
    });
  }

  const httpServer = app.listen(port, '0.0.0.0', () => {
    console.log(
      `Server listening on http://0.0.0.0:${port} (mode=${useViteDevMiddleware ? 'vite-dev' : 'static-dist'})`
    );
  });
  httpServer.requestTimeout = 180_000;
  httpServer.headersTimeout = 65_000;
}

function formatSessionTokenRefresh(
  req: Request,
  uid: string,
  email: string,
  provider = 'google_sheet'
): string {
  const rawAuth = req.headers.authorization?.trim() ?? '';
  if (rawAuth.toLowerCase().startsWith('bearer ')) {
    const bearer = rawAuth.slice(7).trim();
    if (bearer) return bearer;
  }
  return signSessionToken(uid, email, undefined, provider);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
