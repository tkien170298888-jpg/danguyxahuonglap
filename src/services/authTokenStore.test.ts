import test from 'node:test';
import assert from 'node:assert/strict';
import { BROWSER_LOCAL_STORAGE_KEYS, BROWSER_SESSION_STORAGE_KEYS } from '../constants/storageKeys.ts';
import type { AuthAccountSession } from '../utils/sheetAccountCodec.ts';
import {
  clearInMemoryAuthSession,
  getInMemoryAuthToken,
  getSessionAuthHeaders,
  isRememberMeActive,
  setInMemoryAuthSession,
} from './authTokenStore.ts';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => {
      map.clear();
    },
  };
}

const SAMPLE_USER: AuthAccountSession = {
  uid: 'acc_test',
  email: 'canbo@huonglap.gov.vn',
  displayName: 'Nguyễn Văn A',
  unitId: 'unit_xa_01',
  unitName: 'Văn phòng Đảng ủy',
  jobTitle: 'Chuyên viên',
  role: 'member',
  roles: ['member'],
  status: 'active',
  active: true,
  providerId: 'sheet-password',
  isRootAdmin: false,
  createdAtIso: '2026-01-01T00:00:00.000Z',
  updatedAtIso: '2026-01-01T00:00:00.000Z',
};

test('authTokenStore persists in localStorage when rememberMe=true and sessionStorage when rememberMe=false', () => {
  const localStorageMock = createMemoryStorage();
  const sessionStorageMock = createMemoryStorage();
  const originalWindow = (globalThis as { window?: unknown }).window;

  (globalThis as { window?: unknown }).window = {
    localStorage: localStorageMock,
    sessionStorage: sessionStorageMock,
  };

  try {
    clearInMemoryAuthSession();
    assert.equal(getInMemoryAuthToken(), null);

    setInMemoryAuthSession('tok.remember', SAMPLE_USER, true);
    assert.equal(isRememberMeActive(), true);
    assert.equal(
      localStorageMock.getItem(BROWSER_LOCAL_STORAGE_KEYS.authRememberToken),
      'tok.remember'
    );
    assert.equal(
      sessionStorageMock.getItem(BROWSER_SESSION_STORAGE_KEYS.authSessionToken),
      null
    );
    assert.equal(getSessionAuthHeaders().Authorization, 'Bearer tok.remember');
    assert.equal(getSessionAuthHeaders()['X-Requested-With'], 'XMLHttpRequest');

    // Hydrate without changing rememberMe preserves localStorage mode
    setInMemoryAuthSession('tok.refreshed', SAMPLE_USER);
    assert.equal(isRememberMeActive(), true);
    assert.equal(
      localStorageMock.getItem(BROWSER_LOCAL_STORAGE_KEYS.authRememberToken),
      'tok.refreshed'
    );

    // Switch to session-only mode
    setInMemoryAuthSession('tok.session', SAMPLE_USER, false);
    assert.equal(isRememberMeActive(), false);
    assert.equal(
      localStorageMock.getItem(BROWSER_LOCAL_STORAGE_KEYS.authRememberToken),
      null
    );
    assert.equal(
      sessionStorageMock.getItem(BROWSER_SESSION_STORAGE_KEYS.authSessionToken),
      'tok.session'
    );

    clearInMemoryAuthSession();
    assert.equal(getInMemoryAuthToken(), null);
    assert.equal(
      localStorageMock.getItem(BROWSER_LOCAL_STORAGE_KEYS.authRememberToken),
      null
    );
    assert.equal(
      sessionStorageMock.getItem(BROWSER_SESSION_STORAGE_KEYS.authSessionToken),
      null
    );
  } finally {
    clearInMemoryAuthSession();
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }
});
