import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEnvSnippetForSection,
  buildFullEnvTemplate,
  computeSetupReadiness,
  filterSetupGuideSections,
  SETUP_GUIDE_SECTIONS,
  type SetupGuideSignals,
} from './setupGuideLogic.ts';

function createBaseSignals(
  overrides: Partial<SetupGuideSignals> = {}
): SetupGuideSignals {
  return {
    aiConfigured: true,
    aiActiveModel: 'gemini-4-hydrogen',
    sheetConnected: true,
    firebaseProjectId: 'oceanic-list-098sv',
    firebaseAuthDomain: 'oceanic-list-098sv.firebaseapp.com',
    supabaseConfigured: false,
    supabaseHost: '',
    activeUnitsCount: 12,
    totalUnitsCount: 14,
    pendingUsersCount: 0,
    unlinkedRecordsCount: 0,
    ...overrides,
  };
}

describe('computeSetupReadiness', () => {
  it('marks all 4 core subsystems ready and Supabase optional when fully configured', () => {
    const report = computeSetupReadiness(createBaseSignals());
    assert.equal(report.coreTotalCount, 4);
    assert.equal(report.coreReadyCount, 4);
    assert.equal(report.readyCount, 4);
    assert.equal(report.attentionCount, 0);
    assert.equal(report.optionalCount, 1);

    const ai = report.items.find((i) => i.id === 'ai');
    assert.equal(ai?.status, 'ready');
    assert.match(ai?.summary ?? '', /gemini-4-hydrogen/);
  });

  it('flags AI, Google Sheet, pending users, and unlinked records as attention', () => {
    const report = computeSetupReadiness(
      createBaseSignals({
        aiConfigured: false,
        sheetConnected: false,
        pendingUsersCount: 3,
        unlinkedRecordsCount: 5,
        supabaseConfigured: true,
        supabaseHost: 'demo.supabase.co',
      })
    );

    assert.equal(report.coreReadyCount, 0);
    assert.equal(report.attentionCount, 4);
    assert.equal(report.readyCount, 1);

    const auth = report.items.find((i) => i.id === 'auth');
    assert.equal(auth?.status, 'attention');
    assert.equal(auth?.statusLabel, '3 chờ cấp quyền');

    const supabase = report.items.find((i) => i.id === 'supabase');
    assert.equal(supabase?.status, 'ready');
    assert.match(supabase?.summary ?? '', /demo\.supabase\.co/);

    const workspace = report.items.find((i) => i.id === 'workspace');
    assert.equal(workspace?.status, 'attention');
    assert.equal(workspace?.targetTab, 'sync');
  });

  it('handles loading state when aiConfigured is null and zero active units', () => {
    const report = computeSetupReadiness(
      createBaseSignals({
        aiConfigured: null,
        activeUnitsCount: 0,
        totalUnitsCount: 0,
      })
    );
    const ai = report.items.find((i) => i.id === 'ai');
    assert.equal(ai?.status, 'optional');
    assert.equal(ai?.statusLabel, 'Đang kiểm tra…');

    const workspace = report.items.find((i) => i.id === 'workspace');
    assert.equal(workspace?.status, 'attention');
    assert.equal(workspace?.targetTab, 'units');
  });

  it('marks Google Drive & Sheet ready when browser Google Drive token is active', () => {
    const report = computeSetupReadiness(
      createBaseSignals({
        sheetConnected: false,
        driveTokenReady: true,
        driveConnectedEmail: 'canbo@example.com',
        driveFoldersReady: true,
      })
    );
    const storage = report.items.find((i) => i.id === 'storage');
    assert.equal(storage?.status, 'ready');
    assert.equal(storage?.statusLabel, 'Drive đang kết nối');
    assert.match(storage?.summary ?? '', /canbo@example\.com/);
  });
});

describe('filterSetupGuideSections', () => {
  it('filters by exact category id', () => {
    const aiOnly = filterSetupGuideSections(SETUP_GUIDE_SECTIONS, 'ai', '');
    assert.equal(aiOnly.length, 1);
    assert.equal(aiOnly[0].id, 'ai');
  });

  it('supports Vietnamese diacritic-insensitive keyword search across env vars and steps', () => {
    const byEnvKey = filterSetupGuideSections(
      SETUP_GUIDE_SECTIONS,
      'all',
      'GEMINI_API_KEY'
    );
    assert.equal(byEnvKey.length, 1);
    assert.equal(byEnvKey[0].id, 'ai');

    const byVietnamese = filterSetupGuideSections(
      SETUP_GUIDE_SECTIONS,
      'all',
      'dang nhap google'
    );
    assert.ok(byVietnamese.some((s) => s.id === 'auth'));

    const none = filterSetupGuideSections(
      SETUP_GUIDE_SECTIONS,
      'all',
      'khong-ton-tai-xyz'
    );
    assert.equal(none.length, 0);
  });
});

describe('env snippet builders', () => {
  it('builds section snippet without real secrets and empty string for UI-only section', () => {
    const aiSnippet = buildEnvSnippetForSection('ai');
    assert.match(aiSnippet, /GEMINI_API_KEY=your_gemini_api_key_here/);
    assert.match(aiSnippet, /GEMINI_MODEL=gemini-4-hydrogen/);

    const workspaceSnippet = buildEnvSnippetForSection('workspace');
    assert.equal(workspaceSnippet, '');
  });

  it('builds full env template containing all server configuration sections', () => {
    const full = buildFullEnvTemplate();
    assert.match(full, /GEMINI_API_KEY=/);
    assert.match(full, /GOOGLE_APPS_SCRIPT_URL=/);
    assert.match(full, /AUTH_SESSION_SECRET=/);
    assert.match(full, /SUPABASE_URL=/);
    assert.match(full, /ALLOWED_ORIGINS=/);
  });
});
