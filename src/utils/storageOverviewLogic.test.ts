import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStorageOverviewSummary,
  shouldShowQuickSheetBar,
} from './storageOverviewLogic';
import type { CentralStorageOverview, SafeCentralStorageConfig } from '../types/centralStorage';

test('shouldShowQuickSheetBar hides bar inside Quản lý lưu trữ tab and shows elsewhere for active admin', () => {
  assert.equal(
    shouldShowQuickSheetBar({
      isCloudActive: true,
      isAdmin: true,
      isAccountActive: true,
      activeSection: 'cau-hinh',
      activeConfigTab: 'storage',
    }),
    false
  );

  assert.equal(
    shouldShowQuickSheetBar({
      isCloudActive: true,
      isAdmin: true,
      isAccountActive: true,
      activeSection: 'cau-hinh',
      activeConfigTab: 'guide',
    }),
    true
  );

  assert.equal(
    shouldShowQuickSheetBar({
      isCloudActive: true,
      isAdmin: true,
      isAccountActive: true,
      activeSection: 'nhiem-vu',
      activeConfigTab: 'storage',
    }),
    true
  );

  assert.equal(
    shouldShowQuickSheetBar({
      isCloudActive: true,
      isAdmin: false,
      isAccountActive: true,
      activeSection: 'nhiem-vu',
      activeConfigTab: 'units',
    }),
    false
  );
});

test('buildStorageOverviewSummary combines live Google Sheets and connected browser Google Drive state', () => {
  const config = {
    sheetsMode: 'apps_script',
    sheetsStatus: 'connected',
    spreadsheetId: 'sheet_123',
    spreadsheetName: 'DangUy_KhoDuLieu',
    lastSheetsTestAtIso: '2026-12-14T02:00:00.000Z',
  } as SafeCentralStorageConfig;

  const overview = {
    sheetsStatus: 'connected',
    spreadsheetId: 'sheet_123',
    spreadsheetName: 'DangUy_KhoDuLieu',
    spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/sheet_123/edit',
    totalSheets: 14,
    totalRecords: 82,
    lastSyncAtIso: '2026-12-14T03:00:00.000Z',
  } as CentralStorageOverview;

  const storageConfig = {
    googleDrive: {
      enabled: true,
      rootFolderId: 'root_abc',
      rootFolderName: 'HuongLap_LuuTru',
      docsFolderId: 'docs_def',
      docsFolderName: 'Van_ban_nguon',
      backupsFolderId: 'bak_ghi',
      backupsFolderName: 'Sao_luu_JSON',
      linkedAccountEmail: 'admin@example.com',
      lastBackupFileName: 'backup_2026-12-14.json',
      lastSyncAtIso: '2026-12-14T03:15:00.000Z',
    },
  };

  const summary = buildStorageOverviewSummary({
    config,
    overview,
    storageConfig,
    driveTokenReady: true,
    driveConnectedEmail: 'admin@example.com',
    tasksCount: 12,
    targetsCount: 8,
    unitsCount: 10,
    usersCount: 10,
  });

  assert.equal(summary.sheets.status, 'connected');
  assert.equal(summary.sheets.modeLabel, 'Apps Script Web App');
  assert.equal(summary.sheets.totalSheets, 14);
  assert.equal(summary.drive.status, 'connected');
  assert.equal(summary.drive.readyFoldersCount, 3);
  assert.equal(
    summary.drive.rootFolderUrl,
    'https://drive.google.com/drive/folders/root_abc'
  );
  assert.equal(summary.metrics.length, 4);
  assert.equal(summary.metrics[1].value, '20');
  assert.equal(summary.metrics[3].value, '3/3');
  assert.equal(summary.totalWorkspaceItems, 40);
  assert.equal(summary.datasetRows[0].sharePercent, 30);
});

test('buildStorageOverviewSummary reports linked_idle when Drive was previously linked without active session token', () => {
  const summary = buildStorageOverviewSummary({
    config: null,
    overview: null,
    storageConfig: {
      googleDrive: {
        linkedAccountEmail: 'canbo@example.com',
        rootFolderId: 'root_1',
        docsFolderId: '',
        backupsFolderId: '',
      },
    },
    driveTokenReady: false,
    tasksCount: 0,
    targetsCount: 0,
    unitsCount: 0,
    usersCount: 0,
  });

  assert.equal(summary.drive.status, 'linked_idle');
  assert.equal(summary.drive.statusLabel, 'Cần kết nối lại phiên');
  assert.equal(summary.drive.readyFoldersCount, 1);
  assert.equal(summary.sheets.status, 'disconnected');
  assert.equal(summary.datasetRows.every((r) => r.sharePercent === 0), true);
});
