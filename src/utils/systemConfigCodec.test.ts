import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBootstrapEnvSnippet,
  buildSystemConfigRows,
  clampAutoSyncIntervalSeconds,
  parseSystemConfigRows,
  SYSTEM_CONFIG_HEADERS,
  SYSTEM_CONFIG_KEYS,
} from './systemConfigCodec.ts';
import { DEFAULT_PUBLIC_DRIVE_CONFIG } from './publicDriveLogic.ts';

test('clampAutoSyncIntervalSeconds normalizes bounds and defaults safely', () => {
  assert.equal(clampAutoSyncIntervalSeconds(undefined), 30);
  assert.equal(clampAutoSyncIntervalSeconds('bad'), 30);
  assert.equal(clampAutoSyncIntervalSeconds(2), 10);
  assert.equal(clampAutoSyncIntervalSeconds(15.6), 16);
  assert.equal(clampAutoSyncIntervalSeconds(999), 300);
});

test('buildSystemConfigRows and parseSystemConfigRows round-trip all 3-in-1 storage sections without leaking secrets', () => {
  const rows = buildSystemConfigRows({
    schemaVersion: '2.0.0',
    updatedAtIso: '2026-12-15T01:00:00.000Z',
    updatedBy: 'admin@huonglap.gov.vn',
    sheetsSettings: {
      mode: 'apps_script',
      spreadsheetId: '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms',
      spreadsheetName: 'DATABASE_CENTRAL_SYSTEM',
      appsScriptUrl: 'https://script.google.com/macros/s/AKfycbTest123/exec',
      hasAppsScriptSecret: true,
      hasServiceAccountJson: false,
      serviceAccountEmailHint: '',
    },
    driveDefault: {
      ...DEFAULT_PUBLIC_DRIVE_CONFIG,
      enabled: true,
      rootFolderId: '1RootDriveFolderId123456',
      rootFolderName: 'HuongLap_LuuTru',
      rootFolderUrl: 'https://drive.google.com/drive/folders/1RootDriveFolderId123456',
      docsFolderId: '1DocsDriveFolderId123456',
      docsFolderName: 'Van_ban_nguon',
      docsFolderUrl: 'https://drive.google.com/drive/folders/1DocsDriveFolderId123456',
      backupsFolderId: '1BackupsDriveFolderId1234',
      backupsFolderName: 'Sao_luu_JSON',
      backupsFolderUrl: 'https://drive.google.com/drive/folders/1BackupsDriveFolderId1234',
      autoArchiveAiDocs: true,
      bridgeReady: true,
    },
    autoSyncAndBackup: {
      autoSyncEnabled: true,
      autoSyncIntervalSeconds: 45,
      backupSchedule: 'weekly',
      lastSyncAtIso: '2026-12-15T00:55:00.000Z',
      lastBackupAtIso: '2026-12-14T23:00:00.000Z',
    },
    filePolicy: {
      maxFileSizeMb: 35,
      maxFilesPerUpload: 12,
      allowedExtensions: ['pdf', 'docx'],
      blockedExtensions: ['exe', 'bat'],
      autoArchiveDeletedDays: 45,
      publicSharingDefault: false,
    },
    setupLock: {
      locked: true,
      lockedAtIso: '2026-12-15T01:00:00.000Z',
      lockedBy: 'admin@huonglap.gov.vn',
      unlockedAtIso: '',
      unlockedBy: '',
    },
  });

  assert.deepEqual(rows[0], [...SYSTEM_CONFIG_HEADERS]);
  const parsed = parseSystemConfigRows(rows);
  assert.equal(parsed.schemaVersion, '2.0.0');
  assert.ok(parsed.foundKeys.includes(SYSTEM_CONFIG_KEYS.SHEETS_CONNECTOR_SETTINGS));
  assert.ok(parsed.foundKeys.includes(SYSTEM_CONFIG_KEYS.DRIVE_DEFAULT_CONFIG));
  assert.ok(parsed.foundKeys.includes(SYSTEM_CONFIG_KEYS.AUTO_SYNC_AND_BACKUP));
  assert.ok(parsed.foundKeys.includes(SYSTEM_CONFIG_KEYS.FILE_POLICY));
  assert.ok(parsed.foundKeys.includes(SYSTEM_CONFIG_KEYS.STORAGE_SETUP_LOCK));

  assert.equal(parsed.sheetsSettings?.mode, 'apps_script');
  assert.equal(
    parsed.sheetsSettings?.spreadsheetId,
    '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms'
  );
  assert.equal(parsed.sheetsSettings?.hasAppsScriptSecret, true);

  assert.equal(parsed.driveDefault?.enabled, true);
  assert.equal(parsed.driveDefault?.rootFolderId, '1RootDriveFolderId123456');
  assert.equal(parsed.driveDefault?.docsFolderName, 'Van_ban_nguon');

  assert.equal(parsed.autoSyncAndBackup?.autoSyncEnabled, true);
  assert.equal(parsed.autoSyncAndBackup?.autoSyncIntervalSeconds, 45);
  assert.equal(parsed.autoSyncAndBackup?.backupSchedule, 'weekly');

  assert.equal(parsed.filePolicy?.maxFileSizeMb, 35);
  assert.equal(parsed.setupLock?.locked, true);
  assert.equal(parsed.setupLock?.lockedBy, 'admin@huonglap.gov.vn');
});

test('buildBootstrapEnvSnippet outputs safe env anchor without literal secret values', () => {
  const snippet = buildBootstrapEnvSnippet({
    sheetsMode: 'apps_script',
    appsScriptUrl: 'https://script.google.com/macros/s/AKfycbTest123/exec',
    hasAppsScriptSecret: true,
    spreadsheetId: '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms',
    rootFolderId: '1RootDriveFolderId123456',
  });

  assert.match(snippet, /GOOGLE_ACCOUNTS_SPREADSHEET_ID="1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms"/);
  assert.match(snippet, /GOOGLE_APPS_SCRIPT_URL="https:\/\/script\.google\.com\/macros\/s\/AKfycbTest123\/exec"/);
  assert.match(snippet, /GOOGLE_APPS_SCRIPT_SECRET="<NHẬP_APP_SECRET_CỦA_BẠN_NẾU_CÓ>"/);
  assert.match(snippet, /GOOGLE_DRIVE_ROOT_FOLDER_ID="1RootDriveFolderId123456"/);
});
