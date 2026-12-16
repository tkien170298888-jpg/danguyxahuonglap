import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BROWSER_LOCAL_STORAGE_KEYS,
  BROWSER_SESSION_STORAGE_KEYS,
  FIRESTORE_COLLECTIONS,
  FIRESTORE_SINGLETON_DOCS,
  PINNED_FIRESTORE_DATABASE_ID,
} from './storageKeys.ts';

test('pinned Firestore collection names and singleton doc IDs remain immutable across builds', () => {
  assert.deepEqual(FIRESTORE_COLLECTIONS, {
    units: 'units',
    tasks: 'tasks',
    targets: 'targets',
    activityLogs: 'activityLogs',
    users: 'users',
    userInvites: 'userInvites',
    admins: 'admins',
    unitDirectory: 'unitDirectory',
    storageConfigs: 'storageConfigs',
    heroDisplayConfigs: 'heroDisplayConfigs',
    heroSlides: 'heroSlides',
  });

  assert.deepEqual(FIRESTORE_SINGLETON_DOCS, {
    storageConfig: 'default',
    heroDisplayConfig: 'default',
  });

  assert.equal(Object.isFrozen(FIRESTORE_COLLECTIONS), true);
  assert.equal(Object.isFrozen(FIRESTORE_SINGLETON_DOCS), true);
});

test('pinned browser localStorage and sessionStorage keys remain stable across builds', () => {
  assert.deepEqual(BROWSER_LOCAL_STORAGE_KEYS, {
    desktopSidebarCollapsed: 'hl_desktop_sidebar_collapsed',
    heroDisplayConfig: 'hl_hero_display_config_v1',
    heroCustomSlides: 'hl_hero_custom_slides_v1',
    clientApiUsage: 'hl_client_api_usage_v1',
    targetCustomMilestones: 'hl_target_custom_milestones_v1',
    aiDocDraftPrefix: 'hl_ai_doc_draft_v1:',
    aiDocHistoryPrefix: 'hl_ai_doc_history_v1:',
    workspaceStorageMode: 'hl_workspace_storage_mode_v1',
    workspaceSheetsDriveCache: 'hl_workspace_sheets_drive_cache_v1',
    workspaceStorageConfigCache: 'hl_workspace_storage_config_cache_v1',
    aiModelPreference: 'hl_ai_model_preference_v1',
    authRememberToken: 'hl_auth_remember_token_v1',
  });

  assert.deepEqual(BROWSER_SESSION_STORAGE_KEYS, {
    guestSession: 'hl_guest_session_v1',
    authSessionToken: 'hl_auth_session_token_v1',
  });

  assert.equal(Object.isFrozen(BROWSER_LOCAL_STORAGE_KEYS), true);
  assert.equal(Object.isFrozen(BROWSER_SESSION_STORAGE_KEYS), true);
});

test('firebase-applet-config.json matches pinned Firestore database ID', () => {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(cfgPath, 'utf8');
  const parsed = JSON.parse(raw) as { firestoreDatabaseId?: string };
  assert.equal(parsed.firestoreDatabaseId, PINNED_FIRESTORE_DATABASE_ID);
});
