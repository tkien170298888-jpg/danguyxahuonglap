import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDriveConnectionChecklist,
  buildDriveFileUrl,
  buildDriveFolderUrl,
  buildTaskDriveFileName,
  DRIVE_MAX_FILE_BYTES,
  mergeAttachmentNameString,
  removeAttachmentNameString,
  validateDriveAttachmentFile,
  validateDriveFolderTreeNames,
} from './driveConnectionLogic.ts';

describe('validateDriveAttachmentFile', () => {
  it('accepts supported document, spreadsheet, image, and markdown files up to 25 MB', () => {
    const pdf = validateDriveAttachmentFile({
      name: 'CV-248-DU.pdf',
      size: 1024 * 500,
      type: 'application/pdf',
    });
    assert.equal(pdf.valid, true);
    assert.equal(pdf.inferredMimeType, 'application/pdf');

    const xlsx = validateDriveAttachmentFile({
      name: 'bao-cao-chi-tieu.xlsx',
      size: 20480,
      type: '',
    });
    assert.equal(xlsx.valid, true);
    assert.equal(
      xlsx.inferredMimeType,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );

    const csv = validateDriveAttachmentFile({
      name: 'danh-sach.csv',
      size: 1024,
    });
    assert.equal(csv.valid, true);
    assert.equal(csv.inferredMimeType, 'text/csv');
  });

  it('rejects unsupported extensions, empty files, and files over 25 MB', () => {
    const exe = validateDriveAttachmentFile({
      name: 'installer.exe',
      size: 1024,
      type: 'application/x-msdownload',
    });
    assert.equal(exe.valid, false);
    assert.match(exe.error ?? '', /PDF, DOCX/);

    const empty = validateDriveAttachmentFile({
      name: 'empty.pdf',
      size: 0,
      type: 'application/pdf',
    });
    assert.equal(empty.valid, false);

    const huge = validateDriveAttachmentFile({
      name: 'huge.pdf',
      size: DRIVE_MAX_FILE_BYTES + 1,
      type: 'application/pdf',
    });
    assert.equal(huge.valid, false);
    assert.match(huge.error ?? '', /25 MB/);
  });
});

describe('validateDriveFolderTreeNames', () => {
  it('validates clean Vietnamese and ASCII folder names and blocks collisions or path traversal', () => {
    assert.equal(
      validateDriveFolderTreeNames({
        rootFolderName: 'HuongLap_LuuTru',
        docsFolderName: 'Tai_lieu',
        backupsFolderName: 'Sao_luu',
      }).valid,
      true
    );

    const dup = validateDriveFolderTreeNames({
      rootFolderName: 'HuongLap_LuuTru',
      docsFolderName: 'Tai_lieu',
      backupsFolderName: 'tai_lieu',
    });
    assert.equal(dup.valid, false);

    const traversal = validateDriveFolderTreeNames({
      rootFolderName: '../secret',
      docsFolderName: 'Tai_lieu',
      backupsFolderName: 'Sao_luu',
    });
    assert.equal(traversal.valid, false);
  });
});

describe('buildDriveConnectionChecklist', () => {
  it('tracks all 4 onboarding steps accurately from disconnected to fully ready', () => {
    const initial = buildDriveConnectionChecklist({
      tokenReady: false,
      driveConfig: null,
    });
    assert.equal(initial.length, 4);
    assert.equal(initial.filter((s) => s.completed).length, 0);

    const full = buildDriveConnectionChecklist({
      tokenReady: true,
      connectedEmail: 'admin@example.com',
      driveConfig: {
        enabled: true,
        autoArchiveAiDocs: true,
        rootFolderName: 'HuongLap_LuuTru',
        rootFolderId: 'root-123',
        docsFolderName: 'Tai_lieu',
        docsFolderId: 'docs-456',
        backupsFolderName: 'Sao_luu',
        backupsFolderId: 'bk-789',
        lastBackupFileName: 'huong-lap-backup-2026-12-14.json',
      },
    });
    assert.equal(full.filter((s) => s.completed).length, 4);
    assert.match(full[0].statusText, /admin@example\.com/);
    assert.match(full[3].statusText, /huong-lap-backup-2026-12-14\.json/);
  });
});

describe('filename and attachment helpers', () => {
  it('builds safe task-prefixed Drive filenames and Drive URLs', () => {
    const name = buildTaskDriveFileName(
      'NV-BTV-11',
      'Báo cáo quý IV.pdf',
      '2026-12-14T10:00:00Z'
    );
    assert.equal(name, '2026-12-14_NV-BTV-11_Bao-cao-quy-IV.pdf');
    assert.equal(
      buildDriveFolderUrl('folder_abc'),
      'https://drive.google.com/drive/folders/folder_abc'
    );
    assert.equal(
      buildDriveFileUrl('file_xyz'),
      'https://drive.google.com/file/d/file_xyz/view'
    );
  });

  it('merges and removes attachment names without duplicates', () => {
    const merged1 = mergeAttachmentNameString('', 'a.pdf');
    assert.equal(merged1, 'a.pdf');
    const merged2 = mergeAttachmentNameString(merged1, 'b.docx');
    assert.equal(merged2, 'a.pdf, b.docx');
    const dedup = mergeAttachmentNameString(merged2, 'A.PDF');
    assert.equal(dedup, 'a.pdf, b.docx');
    const removed = removeAttachmentNameString(dedup, 'a.pdf');
    assert.equal(removed, 'b.docx');
  });
});
