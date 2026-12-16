import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPublicDriveShareUrl,
  extractGoogleDriveFolderId,
  isValidPublicDriveFolderId,
  normalizePublicDriveConfig,
  resolveDriveUploadStrategy,
} from './publicDriveLogic';

test('extractGoogleDriveFolderId parses standard Drive folder URLs and raw IDs while rejecting unsafe URLs', () => {
  assert.equal(
    extractGoogleDriveFolderId('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz?usp=sharing'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz'
  );
  assert.equal(
    extractGoogleDriveFolderId('https://drive.google.com/drive/u/0/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz'
  );
  assert.equal(
    extractGoogleDriveFolderId('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz'
  );
  assert.equal(
    extractGoogleDriveFolderId('1AbCdEfGhIjKlMnOpQrStUvWxYz'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz'
  );

  // Reject unsafe or non-Google URLs
  assert.equal(extractGoogleDriveFolderId('javascript:alert(1)'), '');
  assert.equal(extractGoogleDriveFolderId('https://evil.example/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz'), '');
  assert.equal(extractGoogleDriveFolderId('short'), '');
  assert.equal(isValidPublicDriveFolderId('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz'), true);
  assert.equal(isValidPublicDriveFolderId('http://127.0.0.1/folders/123456789012'), false);
});

test('normalizePublicDriveConfig builds canonical public share URLs and falls back child folder IDs to root when pasted directly', () => {
  const cfg = normalizePublicDriveConfig({
    enabled: true,
    rootFolderId: 'https://drive.google.com/drive/folders/1PubRootFolderId12345?usp=sharing',
    sourceAccountEmail: 'nguon@example.com',
  });

  assert.equal(cfg.enabled, true);
  assert.equal(cfg.applyGlobally, true);
  assert.equal(cfg.publicAccessRole, 'anyone_writer');
  assert.equal(cfg.rootFolderId, '1PubRootFolderId12345');
  assert.equal(cfg.docsFolderId, '1PubRootFolderId12345');
  assert.equal(cfg.backupsFolderId, '1PubRootFolderId12345');
  assert.equal(
    cfg.rootFolderUrl,
    buildPublicDriveShareUrl('1PubRootFolderId12345')
  );
});

test('resolveDriveUploadStrategy prioritizes source_bridge for all accounts when public default folder and bridge are ready', () => {
  const pubReady = normalizePublicDriveConfig({
    enabled: true,
    rootFolderId: '1PubRootFolderId12345',
    bridgeReady: true,
  });

  assert.equal(
    resolveDriveUploadStrategy({ publicDrive: pubReady, driveTokenReady: false }),
    'source_bridge'
  );

  const pubLinkOnly = normalizePublicDriveConfig({
    enabled: true,
    rootFolderId: '1PubRootFolderId12345',
    bridgeReady: false,
  });
  assert.equal(
    resolveDriveUploadStrategy({
      publicDrive: pubLinkOnly,
      driveTokenReady: false,
      bridgeAvailable: false,
    }),
    'public_link_only'
  );
  assert.equal(
    resolveDriveUploadStrategy({
      publicDrive: pubLinkOnly,
      driveTokenReady: true,
      bridgeAvailable: false,
    }),
    'browser_oauth'
  );
  assert.equal(
    resolveDriveUploadStrategy({ publicDrive: null, driveTokenReady: false }),
    'unconfigured'
  );
});
