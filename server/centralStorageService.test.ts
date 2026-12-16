import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  bootstrapFirstAdmin,
  createAccountByAdmin,
  loginSheetAccount,
  saveSheetBackendConfigForAdmin,
  setSheetAuthDataDirForTest,
  type RequestLike,
} from './sheetAuthService.ts';
import {
  bootstrapAndAutoConnectStorageOnStartup,
  clearBackgroundTimersForTest,
  createCentralBackupSnapshot,
  flushAutoSyncWorkspaceToSheetNow,
  getCentralOverviewForAdmin,
  getGasBundleForAdmin,
  getPermissionsMatrixForAdmin,
  hydrateCentralConfigFromSystemConfigSheet,
  listBackupsForAdmin,
  queryCentralLogsForAdmin,
  restoreBackupForAdmin,
  saveCentralStorageConfigForAdmin,
  saveModuleForAdmin,
  scheduleAutoSyncWorkspaceToSheet,
  setupUnifiedStorageOnceForAdmin,
  unlockCentralStorageConfigForAdmin,
  updateBackupScheduleForAdmin,
  updatePermissionMatrixRuleForAdmin,
  uploadCentralFileForUser,
  validateBackupForAdmin,
  waitForStartupHydrationForTest,
} from './centralStorageService.ts';
import {
  getPublicDriveSnapshot,
  savePublicDriveConfigForAdmin,
} from './publicDriveService.ts';
import { GOOGLE_APPS_SCRIPT_TEMPLATE } from './googleSheetConnector.ts';
import { extractDriveFolderId, isValidDriveIdFormat } from './googleDriveConnector.ts';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'hl-central-storage-test-'));
}

function makeAuthReq(token: string): RequestLike {
  return {
    headers: {
      authorization: `Bearer ${token}`,
    },
  };
}

test('extractDriveFolderId extracts IDs cleanly from Drive URLs and validates format', () => {
  const sampleId = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345';
  assert.equal(
    extractDriveFolderId(`https://drive.google.com/drive/folders/${sampleId}?usp=sharing`),
    sampleId
  );
  assert.equal(
    extractDriveFolderId(`https://drive.google.com/open?id=${sampleId}`),
    sampleId
  );
  assert.equal(extractDriveFolderId(sampleId), sampleId);
  assert.equal(isValidDriveIdFormat(sampleId), true);
  assert.equal(isValidDriveIdFormat('bad'), false);
});

test('central storage starts honestly unconfigured and enforces safe migration & validation rules', async () => {
  const tmp = makeTempDir();
  setSheetAuthDataDirForTest(tmp);
  try {
    const admin = await bootstrapFirstAdmin({
      email: 'root@huonglap.gov.vn',
      displayName: 'Quản trị Gốc',
      password: 'RootPassword#2026',
    });
    const req = makeAuthReq(admin.token);

    // 1. Initial state must be honestly unconfigured
    const initial = await getCentralOverviewForAdmin(req);
    assert.equal(initial.overview.sheetsStatus, 'unconfigured');
    assert.equal(initial.overview.driveStatus, 'unconfigured');
    assert.equal(initial.overview.activeModulesCount, 5);
    assert.equal(initial.overview.totalUsersCount, 1);

    // 2. Reject SSRF / invalid Apps Script URL & invalid Drive Folder ID
    await assert.rejects(
      () =>
        saveCentralStorageConfigForAdmin(req, {
          sheetsMode: 'apps_script',
          appsScriptUrl: 'http://169.254.169.254/latest/meta-data',
        }),
      /URL Google Apps Script Web App không hợp lệ/
    );

    await assert.rejects(
      () =>
        saveCentralStorageConfigForAdmin(req, {
          rootFolderId: 'short',
        }),
      /Root Folder ID của Google Drive không đúng định dạng/
    );

    // 3. Save valid initial Spreadsheet ID and Drive Root Folder ID
    const sheetId1 = '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms';
    const folderId1 = '1XyZAbCdEfGhIjKlMnOpQrStUvWxYz998877';
    const saved1 = await saveCentralStorageConfigForAdmin(req, {
      sheetsMode: 'service_account',
      spreadsheetId: `https://docs.google.com/spreadsheets/d/${sheetId1}/edit#gid=0`,
      spreadsheetName: 'DATABASE_CENTRAL_SYSTEM',
      rootFolderId: `https://drive.google.com/drive/folders/${folderId1}`,
      rootFolderName: 'CENTRAL_STORAGE_SYSTEM',
    });
    assert.equal(saved1.config.spreadsheetId, sheetId1);
    assert.equal(saved1.config.rootFolderId, folderId1);

    // 4. Changing active Spreadsheet ID or Root Folder ID without confirmMigration must fail with 409
    const folderId2 = '1MnOpQrStUvWxYzAbCdEfGhIjKlMnOpQr554433';
    await assert.rejects(
      () =>
        saveCentralStorageConfigForAdmin(req, {
          rootFolderId: folderId2,
        }),
      /xác nhận chuyển đổi an toàn/
    );

    // 5. Confirming migration succeeds and appends configHistory
    const saved2 = await saveCentralStorageConfigForAdmin(req, {
      rootFolderId: folderId2,
      confirmMigration: true,
    });
    assert.equal(saved2.config.rootFolderId, folderId2);
    assert.equal(saved2.config.configHistory.length, 1);
    assert.equal(saved2.config.configHistory[0]?.previousRootFolderId, folderId1);
    assert.equal(saved2.config.configHistory[0]?.nextRootFolderId, folderId2);
  } finally {
    setSheetAuthDataDirForTest(null);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('file upload enforces policy before Drive and fails honestly when Drive is disconnected', async () => {
  const tmp = makeTempDir();
  setSheetAuthDataDirForTest(tmp);
  try {
    const admin = await bootstrapFirstAdmin({
      email: 'root@huonglap.gov.vn',
      displayName: 'Quản trị Gốc',
      password: 'RootPassword#2026',
    });
    const req = makeAuthReq(admin.token);

    // Blocked .exe extension
    await assert.rejects(
      () =>
        uploadCentralFileForUser(req, {
          fileName: 'payload.exe',
          mimeType: 'application/octet-stream',
          base64Data: Buffer.from('MZtest').toString('base64'),
          moduleCode: 'MOD_TASKS',
        }),
      /bị chặn theo chính sách bảo mật/
    );

    // Disallowed extension (.svg)
    await assert.rejects(
      () =>
        uploadCentralFileForUser(req, {
          fileName: 'diagram.svg',
          mimeType: 'image/svg+xml',
          base64Data: Buffer.from('<svg></svg>').toString('base64'),
          moduleCode: 'MOD_TASKS',
        }),
      /không nằm trong danh sách được phép/
    );

    // Oversized file (> 1 MB after setting policy to 1 MB)
    await saveCentralStorageConfigForAdmin(req, {
      filePolicy: { maxFileSizeMb: 1 },
    });
    const oversized = Buffer.alloc(1024 * 1024 + 512, 65).toString('base64');
    await assert.rejects(
      () =>
        uploadCentralFileForUser(req, {
          fileName: 'big.pdf',
          mimeType: 'application/pdf',
          base64Data: oversized,
          moduleCode: 'MOD_TASKS',
        }),
      /vượt quá giới hạn chính sách/
    );

    // Valid PDF must fail honestly while Google Drive is not connected
    await assert.rejects(
      () =>
        uploadCentralFileForUser(req, {
          fileName: 'valid.pdf',
          mimeType: 'application/pdf',
          base64Data: Buffer.from('%PDF-1.4 sample').toString('base64'),
          moduleCode: 'MOD_TASKS',
        }),
      /Google Drive chưa kết nối/
    );
  } finally {
    setSheetAuthDataDirForTest(null);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('dynamic modules, permissions matrix anti-escalation, backups, restore, logs, and 20-file GAS bundle', async () => {
  const tmp = makeTempDir();
  setSheetAuthDataDirForTest(tmp);
  try {
    const rootAdmin = await bootstrapFirstAdmin({
      email: 'root@huonglap.gov.vn',
      displayName: 'Quản trị Gốc',
      password: 'RootPassword#2026',
    });
    const rootReq = makeAuthReq(rootAdmin.token);

    // Create secondary non-root admin to test anti-privilege-escalation
    await createAccountByAdmin(rootReq, {
      email: 'admin2@huonglap.gov.vn',
      displayName: 'Quản trị Phó',
      password: 'Admin2Password#2026',
      role: 'admin',
      roles: ['admin'],
      status: 'active',
    });
    const admin2Login = await loginSheetAccount({
      email: 'admin2@huonglap.gov.vn',
      password: 'Admin2Password#2026',
    });
    const admin2Req = makeAuthReq(admin2Login.token);

    // Create dynamic module without autoProvision (Sheets/Drive not connected in unit test)
    const modRes = await saveModuleForAdmin(rootReq, {
      moduleCode: 'MOD_MEETINGS',
      moduleName: 'Họp Ban Thường vụ',
      sheetName: 'Cuoc_hop',
      driveFolderCode: 'MODULE_06',
      description: 'Quản lý biên bản cuộc họp',
      autoProvision: false,
    });
    assert.equal(modRes.module.moduleCode, 'MOD_MEETINGS');

    // Permissions matrix should now include 6 modules * 5 roles = 30 rules
    const matrix = await getPermissionsMatrixForAdmin(rootReq);
    assert.equal(matrix.modules.length, 6);
    assert.equal(matrix.permissions.length, 30);

    // Non-root admin CANNOT modify SUPER_ADMIN permissions
    await assert.rejects(
      () =>
        updatePermissionMatrixRuleForAdmin(admin2Req, {
          roleCode: 'SUPER_ADMIN',
          moduleCode: 'MOD_MEETINGS',
          can_view: true,
          can_create: false,
          can_edit: false,
          can_delete: false,
          can_export: false,
          can_upload: false,
          can_download: false,
        }),
      /SUPER_ADMIN/
    );

    // Updating STAFF permissions succeeds
    const updatedRule = await updatePermissionMatrixRuleForAdmin(rootReq, {
      roleCode: 'STAFF',
      moduleCode: 'MOD_MEETINGS',
      can_view: true,
      can_create: true,
      can_edit: true,
      can_delete: false,
      can_export: true,
      can_upload: true,
      can_download: true,
    });
    assert.equal(updatedRule.rule.can_export, true);

    // Backup create -> validate -> restore guard -> confirmed restore
    const bkpRes = await createCentralBackupSnapshot('FULL', 'MANUAL', 'root@huonglap.gov.vn');
    assert.equal(bkpRes.backup.status, 'SUCCESS');
    assert.equal(bkpRes.backup.storageLocation, 'server_vault');

    const listed = await listBackupsForAdmin(rootReq);
    assert.equal(listed.backups.length, 1);

    const validated = await validateBackupForAdmin(rootReq, bkpRes.backup.id);
    assert.equal(validated.ok, true);
    assert.equal(validated.checksumMatches, true);

    await assert.rejects(
      () => restoreBackupForAdmin(rootReq, bkpRes.backup.id, false),
      /xác nhận khôi phục/
    );

    const restored = await restoreBackupForAdmin(rootReq, bkpRes.backup.id, true);
    assert.equal(restored.ok, true);

    const sched = await updateBackupScheduleForAdmin(rootReq, 'daily');
    assert.equal(sched.schedule, 'daily');
    // Reset schedule back to manual so no background timer lingers after test
    await updateBackupScheduleForAdmin(rootReq, 'manual');

    // Audit logs recorded actions
    const logs = await queryCentralLogsForAdmin(rootReq, { limit: 50 });
    assert.ok(logs.total >= 4);
    assert.ok(logs.logs.some((l) => l.actionName === 'RESTORE_BACKUP'));

    // GAS bundle contains all 20 modular files
    const gas = await getGasBundleForAdmin(rootReq);
    assert.equal(gas.files.length, 20);
    assert.ok(gas.files.some((f) => f.fileName === '01_Code.gs'));
    assert.ok(gas.files.some((f) => f.fileName === '15_ApiController.gs'));
    assert.ok(gas.files.some((f) => f.fileName === 'appsscript.json'));
  } finally {
    clearBackgroundTimersForTest();
    setSheetAuthDataDirForTest(null);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('1-time unified setup locks form, persists to SYSTEM_CONFIG, hydrates after local reset, and auto-syncs', async () => {
  const tmp = makeTempDir();
  setSheetAuthDataDirForTest(tmp);
  const originalFetch = globalThis.fetch;

  const mockSheetTabs: Record<string, unknown[][]> = {};
  const mockGasUrl = 'https://script.google.com/macros/s/AKfycbMockOneTimeSetup999/exec';
  const mockSheetId = '1MockCentralSheetId1234567890';
  const mockSecret = 'super-secret-value-never-written-to-sheet';

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (!url.startsWith(mockGasUrl)) {
      throw new Error(`Unexpected fetch URL in test: ${url}`);
    }
    let body: Record<string, unknown> = {};
    if (typeof init?.body === 'string') {
      body = JSON.parse(init.body) as Record<string, unknown>;
    }
    const action = String(body.action || 'ping');

    if (action === 'ping') {
      return new Response(
        JSON.stringify({
          ok: true,
          spreadsheetId: mockSheetId,
          spreadsheetTitle: 'KHO_TAP_TRUNG_HL',
          tabs: Object.keys(mockSheetTabs),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (action === 'driveEnsurePublicFolder') {
      const rootName = String(body.rootFolderName || 'HuongLap_LuuTru');
      const docsName = String(body.docsFolderName || 'Van_ban_nguon');
      const backupsName = String(body.backupsFolderName || 'Sao_luu_JSON');
      return new Response(
        JSON.stringify({
          ok: true,
          rootFolderId: '1MockRootDriveFolder123456789',
          rootFolderName: rootName,
          rootFolderUrl: 'https://drive.google.com/drive/folders/1MockRootDriveFolder123456789',
          docsFolderId: '1MockDocsDriveFolder123456789',
          docsFolderName: docsName,
          docsFolderUrl: 'https://drive.google.com/drive/folders/1MockDocsDriveFolder123456789',
          backupsFolderId: '1MockBackupsDrive123456789',
          backupsFolderName: backupsName,
          backupsFolderUrl: 'https://drive.google.com/drive/folders/1MockBackupsDrive123456789',
          sourceAccountEmail: 'source@huonglap.gov.vn',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (action === 'writeTabs') {
      const tabs = (body.tabsData || {}) as Record<string, unknown[][]>;
      for (const [k, rows] of Object.entries(tabs)) {
        mockSheetTabs[k] = rows;
      }
      return new Response(
        JSON.stringify({ ok: true, writtenTabs: Object.keys(tabs) }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (action === 'writeTab') {
      const sheetName = String(body.tabName || '');
      const rows = (body.rows || []) as unknown[][];
      if (sheetName) {
        mockSheetTabs[sheetName] = rows;
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (action === 'readTab') {
      const sheetName = String(body.tabName || '');
      return new Response(
        JSON.stringify({ ok: true, rows: mockSheetTabs[sheetName] || [] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (action === 'readTabs') {
      const tabNames = Array.isArray(body.tabNames) ? (body.tabNames as string[]) : [];
      const tabsData: Record<string, unknown[][]> = {};
      for (const name of tabNames) {
        tabsData[name] = mockSheetTabs[name] || [];
      }
      return new Response(JSON.stringify({ ok: true, tabsData }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const admin = await bootstrapFirstAdmin({
      email: 'root@huonglap.gov.vn',
      displayName: 'Quản trị Gốc',
      password: 'RootPassword#2026',
    });
    const req = makeAuthReq(admin.token);

    // 1. Run 1-time unified setup (Sheets + Drive + Auto-Sync/Backup + Lock)
    const setupRes = await setupUnifiedStorageOnceForAdmin(req, {
      sheetsMode: 'apps_script',
      appsScriptUrl: mockGasUrl,
      appsScriptSecret: mockSecret,
      spreadsheetId: mockSheetId,
      spreadsheetName: 'KHO_TAP_TRUNG_HL',
      driveMode: 'auto_create',
      rootFolderName: 'HL_Kho_Chung',
      docsFolderName: 'HL_Van_Ban',
      backupsFolderName: 'HL_Sao_Luu',
      autoArchiveAiDocs: true,
      autoSyncEnabled: true,
      autoSyncIntervalSeconds: 15,
      backupSchedule: 'daily',
      filePolicy: { maxFileSizeMb: 42 },
      lockAfterSave: true,
    });

    assert.equal(setupRes.ok, true);
    assert.equal(setupRes.config.configLocked, true);
    assert.equal(setupRes.config.autoSyncEnabled, true);
    assert.equal(setupRes.config.autoSyncIntervalSeconds, 15);
    assert.equal(setupRes.config.backupSchedule, 'daily');
    assert.equal(setupRes.config.filePolicy.maxFileSizeMb, 42);
    assert.equal(setupRes.publicDrive.enabled, true);
    assert.equal(setupRes.publicDrive.rootFolderId, '1MockRootDriveFolder123456789');

    // Secret must stay on server and never be written into SYSTEM_CONFIG sheet cells
    const systemConfigSheetRaw = JSON.stringify(mockSheetTabs.SYSTEM_CONFIG || []);
    assert.ok(systemConfigSheetRaw.includes('DRIVE_DEFAULT_CONFIG'));
    assert.ok(systemConfigSheetRaw.includes('STORAGE_SETUP_LOCK'));
    assert.equal(systemConfigSheetRaw.includes(mockSecret), false);

    // 2. While locked, setup-once and all child config mutations cannot overwrite without unlocking first (409)
    await assert.rejects(
      () =>
        setupUnifiedStorageOnceForAdmin(req, {
          sheetsMode: 'apps_script',
          appsScriptUrl: mockGasUrl,
          spreadsheetId: mockSheetId,
        }),
      /đang được khóa bảo vệ/
    );
    await assert.rejects(
      () =>
        saveCentralStorageConfigForAdmin(req, {
          filePolicy: { maxFileSizeMb: 10 },
        }),
      /đang được khóa bảo vệ/
    );
    await assert.rejects(
      () =>
        saveSheetBackendConfigForAdmin(req, {
          mode: 'apps_script',
          appsScriptUrl: mockGasUrl,
        }),
      /đang được khóa bảo vệ/
    );
    await assert.rejects(
      () =>
        savePublicDriveConfigForAdmin(req, {
          publicFolderLink: 'https://drive.google.com/drive/folders/1MockRootDriveFolder123456789',
        }),
      /đang được khóa bảo vệ/
    );
    await assert.rejects(
      () => updateBackupScheduleForAdmin(req, 'weekly'),
      /đang được khóa bảo vệ/
    );

    // 3. Delete local central/public-drive JSON files (simulating fresh container restart with connector anchor)
    const centralFile = path.join(tmp, 'central-storage-store.json');
    const pubDriveFile = path.join(tmp, 'public-drive-default.json');
    assert.equal(fs.existsSync(centralFile), true);
    assert.equal(fs.existsSync(pubDriveFile), true);
    fs.unlinkSync(centralFile);
    fs.unlinkSync(pubDriveFile);

    clearBackgroundTimersForTest();
    bootstrapAndAutoConnectStorageOnStartup();
    await waitForStartupHydrationForTest();

    const overviewAfterRestart = await getCentralOverviewForAdmin(req);
    assert.equal(overviewAfterRestart.config.configLocked, true);
    assert.equal(overviewAfterRestart.config.sheetsStatus, 'connected');
    assert.equal(overviewAfterRestart.config.driveStatus, 'connected');
    assert.equal(overviewAfterRestart.config.backupSchedule, 'daily');
    assert.equal(overviewAfterRestart.config.autoSyncIntervalSeconds, 15);
    assert.equal(overviewAfterRestart.config.filePolicy.maxFileSizeMb, 42);

    const hydratedDrive = getPublicDriveSnapshot();
    assert.equal(hydratedDrive.enabled, true);
    assert.equal(hydratedDrive.rootFolderId, '1MockRootDriveFolder123456789');
    assert.equal(hydratedDrive.docsFolderName, 'HL_Van_Ban');

    // 4. Unlock requires explicit confirmation and persists unlock state
    await assert.rejects(
      () => unlockCentralStorageConfigForAdmin(req, false),
      /xác nhận mở khóa/
    );
    const unlocked = await unlockCentralStorageConfigForAdmin(req, true);
    assert.equal(unlocked.config.configLocked, false);
    assert.equal(unlocked.config.unlockedBy, 'root@huonglap.gov.vn');

    // Re-hydrating directly confirms unlocked state was synced back to SYSTEM_CONFIG
    const rehydrated = await hydrateCentralConfigFromSystemConfigSheet();
    assert.equal(rehydrated.hydrated, true);
    assert.equal(rehydrated.config.configLocked, false);

    // 5. Auto-sync scheduling & immediate flush write workspace tabs
    assert.equal(scheduleAutoSyncWorkspaceToSheet(), true);
    const flushed = await flushAutoSyncWorkspaceToSheetNow();
    assert.equal(flushed.synced, true);
    assert.ok(Boolean(flushed.syncedAtIso));
    assert.ok(Array.isArray(mockSheetTabs.Don_vi));
    assert.ok(Array.isArray(mockSheetTabs.Nhiem_vu));
  } finally {
    globalThis.fetch = originalFetch;
    clearBackgroundTimersForTest();
    setSheetAuthDataDirForTest(null);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Apps Script template and 20-file gas-backend expose full Sheets + Drive action parity', () => {
  const controllerPath = path.resolve(process.cwd(), 'gas-backend', '15_ApiController.gs');
  const controllerSrc = fs.readFileSync(controllerPath, 'utf8');
  const requiredActions = [
    'ping',
    'readTab',
    'writeTab',
    'readTabs',
    'writeTabs',
    'saveStorageIds',
    'driveEnsurePublicFolder',
    'driveListFiles',
    'driveDeleteFile',
    'drivePing',
    'driveEnsureTree',
    'driveBrowse',
    'driveUploadFile',
    'driveDownloadFile',
    'driveMoveFile',
    'driveSoftDeleteFile',
    'driveRestoreFile',
  ];
  for (const action of requiredActions) {
    assert.ok(
      GOOGLE_APPS_SCRIPT_TEMPLATE.includes(`action === '${action}'`),
      `GOOGLE_APPS_SCRIPT_TEMPLATE missing action: ${action}`
    );
    assert.ok(
      controllerSrc.includes(`case '${action}':`),
      `gas-backend/15_ApiController.gs missing action: ${action}`
    );
  }
});
