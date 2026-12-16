import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_STORAGE_CONFIG } from '../types/domain';
import {
  buildBackupSnapshot,
  buildEnableAiDriveSyncConfig,
  buildEnvTemplateSnippet,
  buildGoogleSheetsMatrix,
  buildSupabaseSchemaSql,
  deriveAiDriveArchiveStatus,
  extractSpreadsheetIdFromInput,
  isSafeExternalHttpsUrl,
  isValidDriveFolderName,
  resetGoogleDriveFolderLinks,
  resetGoogleSheetsLink,
  resetSupabaseProjectLink,
  sanitizeDriveFolderName,
  sanitizeFileNameForObjectKey,
  validateStorageConfigInput,
} from './storageConfig';

describe('storageConfig pure helpers', () => {
  it('extracts spreadsheet ID from full Google Sheets URL or raw ID', () => {
    assert.equal(
      extractSpreadsheetIdFromInput(
        'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0'
      ),
      '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms'
    );
    assert.equal(
      extractSpreadsheetIdFromInput('  1AbCdEfGhIjKlMnOpQrStUvWxYz  '),
      '1AbCdEfGhIjKlMnOpQrStUvWxYz'
    );
    assert.equal(extractSpreadsheetIdFromInput('   '), '');
  });

  it('rejects private/loopback URLs to protect against SSRF', () => {
    assert.equal(isSafeExternalHttpsUrl('https://xyz.supabase.co'), true);
    assert.equal(isSafeExternalHttpsUrl('https://docs.huonglap.vn/files'), true);
    assert.equal(isSafeExternalHttpsUrl('http://xyz.supabase.co'), false);
    assert.equal(isSafeExternalHttpsUrl('https://localhost:5432'), false);
    assert.equal(isSafeExternalHttpsUrl('https://127.0.0.1/rest'), false);
    assert.equal(isSafeExternalHttpsUrl('https://169.254.169.254/latest'), false);
    assert.equal(isSafeExternalHttpsUrl('https://10.0.0.5/api'), false);
    assert.equal(isSafeExternalHttpsUrl('https://192.168.1.10/api'), false);
    assert.equal(isSafeExternalHttpsUrl('https://user:pass@xyz.supabase.co'), false);
  });

  it('validates Google Drive folder names and sanitizes filenames safely', () => {
    assert.equal(isValidDriveFolderName('HuongLap_LuuTru'), true);
    assert.equal(isValidDriveFolderName('Văn bản chỉ đạo 2026'), true);
    assert.equal(isValidDriveFolderName(''), false);
    assert.equal(isValidDriveFolderName('../escape'), false);
    assert.equal(isValidDriveFolderName('sub/folder'), false);
    assert.equal(isValidDriveFolderName('sub\\folder'), false);

    assert.equal(
      sanitizeDriveFolderName('Thu/muc\\con', 'Van_ban_nguon'),
      'Thu-muc-con'
    );
    assert.equal(sanitizeDriveFolderName('..', 'HuongLap_LuuTru'), 'HuongLap_LuuTru');
    assert.equal(
      sanitizeFileNameForObjectKey('Công văn 123/ĐU-VP (bản chính).pdf'),
      'Cong-van-123-U-VP-ban-chinh-.pdf'
    );
  });

  it('validates default storage config cleanly and catches invalid overrides', () => {
    const valid = validateStorageConfigInput(DEFAULT_STORAGE_CONFIG);
    assert.equal(valid.valid, true);
    assert.deepEqual(valid.errors, {});

    const invalid = validateStorageConfigInput({
      googleSheets: {
        ...DEFAULT_STORAGE_CONFIG.googleSheets,
        enabled: true,
        spreadsheetId: '',
        tasksSheetName: 'Nhiem_vu',
        targetsSheetName: 'nhiem_vu',
        logsSheetName: 'Nhat/ky',
      },
      googleDrive: {
        ...DEFAULT_STORAGE_CONFIG.googleDrive,
        rootFolderName: 'bad/root',
        docsFolderName: 'Luu_tru',
        backupsFolderName: 'luu_tru',
      },
      supabase: {
        ...DEFAULT_STORAGE_CONFIG.supabase,
        projectUrl: 'https://192.168.1.1',
        schemaName: 'bad-schema',
        tasksTable: 'same_tbl',
        targetsTable: 'same_tbl',
      },
    });
    assert.equal(invalid.valid, false);
    assert.ok(invalid.errors.spreadsheetId);
    assert.ok(invalid.errors.logsSheetName);
    assert.ok(invalid.errors.driveRootFolderName);
    assert.ok(invalid.errors.driveBackupsFolderName);
    assert.ok(invalid.errors.supabaseProjectUrl);
    assert.ok(invalid.errors.supabaseSchemaName);
    assert.ok(invalid.errors.supabaseTargetsTable);
  });

  it('generates Supabase SQL DDL and clean .env template without R2 keys', () => {
    const sql = buildSupabaseSchemaSql({
      ...DEFAULT_STORAGE_CONFIG.supabase,
      schemaName: 'dang_uy',
      tasksTable: 'nhiem_vu',
    });
    assert.match(sql, /CREATE SCHEMA IF NOT EXISTS "dang_uy";/);
    assert.match(sql, /CREATE TABLE IF NOT EXISTS "dang_uy"\."nhiem_vu"/);
    assert.match(sql, /ENABLE ROW LEVEL SECURITY;/);

    const envText = buildEnvTemplateSnippet({
      ...DEFAULT_STORAGE_CONFIG,
      supabase: {
        ...DEFAULT_STORAGE_CONFIG.supabase,
        projectUrl: 'https://hlproject.supabase.co',
      },
    });
    assert.doesNotMatch(envText, /R2_/);
    assert.match(envText, /SUPABASE_URL="https:\/\/hlproject\.supabase\.co"/);
  });

  it('formats Google Sheets matrices and JSON backup snapshot accurately', () => {
    const matrix = buildGoogleSheetsMatrix({
      tasks: [
        {
          id: 't1',
          code: 'NV-01',
          title: 'Xây dựng kế hoạch chuyển đổi số',
          source: 'Ban Thường vụ Đảng ủy',
          documentRef: '12-KH/ĐU',
          attachmentName: '',
          field: 'Chuyển đổi số - CCHC',
          unitId: 'u1',
          leadUnit: 'Văn phòng Đảng ủy',
          unitCategory: 'commune',
          assigneeUid: '',
          assigneeName: 'Nguyễn Văn A',
          coordinatingUnits: '',
          focalAgency: 'Văn phòng Đảng ủy',
          primaryLeader: 'Bí thư Đảng ủy',
          leaderRole: 'Chỉ đạo trực tiếp',
          secondaryLeaders: '',
          weight: 2,
          deadline: '2026-12-30',
          completedDate: '',
          status: 'in_progress',
          progress: 50,
          resultSummary: 'Đang triển khai',
          ownerId: 'u_admin',
          createdAtIso: '2026-12-01T00:00:00.000Z',
          updatedAtIso: '2026-12-10T00:00:00.000Z',
        },
      ],
      targets: [],
      logs: [],
    });

    assert.equal(matrix.taskRows.length, 2);
    assert.equal(matrix.taskRows[0][0], 'Mã NV');
    assert.equal(matrix.taskRows[1][0], 'NV-01');
    assert.equal(matrix.taskRows[1][11], 'Trọng tâm');
    assert.equal(matrix.taskRows[1][14], 'Đang thực hiện');

    const snapshot = buildBackupSnapshot({
      units: [],
      tasks: [],
      targets: [],
      logs: [],
      exportedBy: 'tkien170298888@gmail.com',
    });
    assert.equal(snapshot.schemaVersion, '1.0');
    assert.equal(snapshot.exportedBy, 'tkien170298888@gmail.com');
    assert.equal(snapshot.counts.tasks, 0);
  });

  it('derives Admin AI Google Drive archive statuses across all lifecycle states', () => {
    const hidden = deriveAiDriveArchiveStatus({
      isAdmin: false,
      isCloudActive: true,
      googleDrive: { enabled: true, autoArchiveAiDocs: true },
      hasDriveToken: true,
    });
    assert.equal(hidden.state, 'hidden');
    assert.equal(hidden.canSyncNow, false);

    const preview = deriveAiDriveArchiveStatus({
      isAdmin: true,
      isCloudActive: false,
      googleDrive: DEFAULT_STORAGE_CONFIG.googleDrive,
      hasDriveToken: false,
    });
    assert.equal(preview.state, 'preview_only');
    assert.equal(preview.targetPath, 'HuongLap_LuuTru / Van_ban_nguon');

    const disabled = deriveAiDriveArchiveStatus({
      isAdmin: true,
      isCloudActive: true,
      googleDrive: { enabled: false, autoArchiveAiDocs: false },
      hasDriveToken: true,
    });
    assert.equal(disabled.state, 'disabled');
    assert.equal(disabled.canSyncNow, false);

    const autoOff = deriveAiDriveArchiveStatus({
      isAdmin: true,
      isCloudActive: true,
      googleDrive: { enabled: true, autoArchiveAiDocs: false },
      hasDriveToken: true,
    });
    assert.equal(autoOff.state, 'auto_archive_off');
    assert.equal(autoOff.canSyncNow, false);

    const needsToken = deriveAiDriveArchiveStatus({
      isAdmin: true,
      isCloudActive: true,
      googleDrive: {
        enabled: true,
        autoArchiveAiDocs: true,
        rootFolderName: 'HL_Root',
        docsFolderName: 'Docs_AI',
      },
      hasDriveToken: false,
    });
    assert.equal(needsToken.state, 'needs_token');
    assert.equal(needsToken.targetPath, 'HL_Root / Docs_AI');
    assert.equal(needsToken.canSyncNow, false);

    const ready = deriveAiDriveArchiveStatus({
      isAdmin: true,
      isCloudActive: true,
      googleDrive: {
        enabled: true,
        autoArchiveAiDocs: true,
        rootFolderId: 'root123',
        docsFolderId: 'docs456',
        lastBackupFileName: '2026-12-12_cong-van.pdf',
      },
      hasDriveToken: true,
    });
    assert.equal(ready.state, 'ready');
    assert.equal(ready.canSyncNow, true);
    assert.equal(
      ready.folderUrl,
      'https://drive.google.com/drive/folders/docs456'
    );
    assert.equal(ready.lastFileName, '2026-12-12_cong-van.pdf');
  });

  it('builds enabled AI Drive sync config while preserving existing folder and service settings', () => {
    const enabled = buildEnableAiDriveSyncConfig({
      googleSheets: {
        ...DEFAULT_STORAGE_CONFIG.googleSheets,
        enabled: true,
        spreadsheetId: 'sheet_abc_123456',
      },
      googleDrive: {
        ...DEFAULT_STORAGE_CONFIG.googleDrive,
        enabled: false,
        autoArchiveAiDocs: false,
        rootFolderName: 'Custom_Root',
        docsFolderName: 'Custom_Docs',
        docsFolderId: 'folder_99',
      },
      supabase: {
        ...DEFAULT_STORAGE_CONFIG.supabase,
        projectUrl: 'https://demo.supabase.co',
      },
    });
    assert.equal(enabled.googleDrive.enabled, true);
    assert.equal(enabled.googleDrive.autoArchiveAiDocs, true);
    assert.equal(enabled.googleDrive.rootFolderName, 'Custom_Root');
    assert.equal(enabled.googleDrive.docsFolderId, 'folder_99');
    assert.equal(enabled.googleSheets.spreadsheetId, 'sheet_abc_123456');
    assert.equal(enabled.supabase.projectUrl, 'https://demo.supabase.co');
  });

  it('resets Google Sheets, Google Drive folder links, and Supabase project cleanly when switching accounts', () => {
    const sheetsReset = resetGoogleSheetsLink(
      {
        ...DEFAULT_STORAGE_CONFIG.googleSheets,
        enabled: true,
        spreadsheetId: 'sheet_old_123456',
        spreadsheetTitle: 'Bảng tính cũ',
        linkedAccountEmail: 'old@gmail.com',
        lastSyncAtIso: '2026-12-01T00:00:00.000Z',
        lastSyncCount: 42,
      },
      'new-storage@gmail.com'
    );
    assert.equal(sheetsReset.enabled, false);
    assert.equal(sheetsReset.spreadsheetId, '');
    assert.equal(sheetsReset.spreadsheetTitle, '');
    assert.equal(sheetsReset.linkedAccountEmail, 'new-storage@gmail.com');
    assert.equal(sheetsReset.lastSyncCount, 0);
    assert.equal(sheetsReset.tasksSheetName, DEFAULT_STORAGE_CONFIG.googleSheets.tasksSheetName);

    const driveReset = resetGoogleDriveFolderLinks(
      {
        ...DEFAULT_STORAGE_CONFIG.googleDrive,
        enabled: true,
        rootFolderName: 'ThuMucRieng',
        rootFolderId: 'old_root_id',
        docsFolderId: 'old_docs_id',
        backupsFolderId: 'old_bak_id',
        linkedAccountEmail: 'old@gmail.com',
        lastBackupFileName: 'backup.json',
      },
      'other-drive@gmail.com'
    );
    assert.equal(driveReset.rootFolderName, 'ThuMucRieng');
    assert.equal(driveReset.rootFolderId, '');
    assert.equal(driveReset.docsFolderId, '');
    assert.equal(driveReset.backupsFolderId, '');
    assert.equal(driveReset.linkedAccountEmail, 'other-drive@gmail.com');
    assert.equal(driveReset.lastBackupFileName, '');

    const supaReset = resetSupabaseProjectLink({
      ...DEFAULT_STORAGE_CONFIG.supabase,
      enabled: true,
      projectUrl: 'https://oldproj.supabase.co',
      accountLabel: 'Tài khoản cũ',
      schemaName: 'dang_uy',
      lastSyncCount: 99,
    });
    assert.equal(supaReset.enabled, false);
    assert.equal(supaReset.projectUrl, '');
    assert.equal(supaReset.accountLabel, '');
    assert.equal(supaReset.schemaName, 'dang_uy');
    assert.equal(supaReset.lastSyncCount, 0);
  });

  it('rejects overly long linkedAccountEmail and accountLabel values', () => {
    const res = validateStorageConfigInput({
      googleSheets: {
        ...DEFAULT_STORAGE_CONFIG.googleSheets,
        linkedAccountEmail: `${'a'.repeat(161)}@gmail.com`,
      },
      googleDrive: {
        ...DEFAULT_STORAGE_CONFIG.googleDrive,
        linkedAccountEmail: `${'b'.repeat(161)}@gmail.com`,
      },
      supabase: {
        ...DEFAULT_STORAGE_CONFIG.supabase,
        accountLabel: 'x'.repeat(121),
      },
    });
    assert.equal(res.valid, false);
    assert.ok(res.errors.sheetsAccountEmail);
    assert.ok(res.errors.driveAccountEmail);
    assert.ok(res.errors.supabaseAccountLabel);
  });
});

