import {
  BROWSER_LOCAL_STORAGE_KEYS,
  BROWSER_SESSION_STORAGE_KEYS,
} from '../constants/storageKeys.ts';
import type { AuthAccountSession } from '../utils/sheetAccountCodec.ts';

let inMemoryAuthToken: string | null = null;
let inMemorySessionUser: AuthAccountSession | null = null;
let rememberPreference: boolean | null = null;

function readStorageItem(
  kind: 'session' | 'local',
  key: string
): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const storage =
      kind === 'local' ? window.localStorage : window.sessionStorage;
    const value = storage.getItem(key);
    return value && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

function writeStorageItem(
  kind: 'session' | 'local',
  key: string,
  value: string | null
): void {
  try {
    if (typeof window === 'undefined') return;
    const storage =
      kind === 'local' ? window.localStorage : window.sessionStorage;
    if (value) {
      storage.setItem(key, value);
    } else {
      storage.removeItem(key);
    }
  } catch {
    // Ignore storage quota or sandbox iframe restrictions
  }
}

function hydrateStoredTokenIfNeeded(): void {
  if (inMemoryAuthToken) return;
  const sessionToken = readStorageItem(
    'session',
    BROWSER_SESSION_STORAGE_KEYS.authSessionToken
  );
  if (sessionToken) {
    inMemoryAuthToken = sessionToken;
    if (rememberPreference === null) {
      rememberPreference = false;
    }
    return;
  }
  const rememberedToken = readStorageItem(
    'local',
    BROWSER_LOCAL_STORAGE_KEYS.authRememberToken
  );
  if (rememberedToken) {
    inMemoryAuthToken = rememberedToken;
    if (rememberPreference === null) {
      rememberPreference = true;
    }
  }
}

export function getInMemoryAuthToken(): string | null {
  hydrateStoredTokenIfNeeded();
  return inMemoryAuthToken;
}

export function getInMemorySessionUser(): AuthAccountSession | null {
  return inMemorySessionUser;
}

export function isRememberMeActive(): boolean {
  hydrateStoredTokenIfNeeded();
  if (rememberPreference !== null) return rememberPreference;
  return Boolean(
    readStorageItem('local', BROWSER_LOCAL_STORAGE_KEYS.authRememberToken)
  );
}

export function setInMemoryAuthSession(
  token: string | null,
  user: AuthAccountSession | null,
  rememberMe?: boolean
): void {
  const cleanToken = token && token.trim() ? token.trim() : null;
  inMemoryAuthToken = cleanToken;
  inMemorySessionUser = user;

  if (typeof rememberMe === 'boolean') {
    rememberPreference = rememberMe;
  } else if (rememberPreference === null) {
    rememberPreference = Boolean(
      readStorageItem('local', BROWSER_LOCAL_STORAGE_KEYS.authRememberToken)
    );
  }

  if (!cleanToken) {
    writeStorageItem(
      'session',
      BROWSER_SESSION_STORAGE_KEYS.authSessionToken,
      null
    );
    writeStorageItem(
      'local',
      BROWSER_LOCAL_STORAGE_KEYS.authRememberToken,
      null
    );
    return;
  }

  if (rememberPreference) {
    writeStorageItem(
      'local',
      BROWSER_LOCAL_STORAGE_KEYS.authRememberToken,
      cleanToken
    );
    writeStorageItem(
      'session',
      BROWSER_SESSION_STORAGE_KEYS.authSessionToken,
      null
    );
  } else {
    writeStorageItem(
      'session',
      BROWSER_SESSION_STORAGE_KEYS.authSessionToken,
      cleanToken
    );
    writeStorageItem(
      'local',
      BROWSER_LOCAL_STORAGE_KEYS.authRememberToken,
      null
    );
  }
}

export function clearInMemoryAuthSession(): void {
  inMemoryAuthToken = null;
  inMemorySessionUser = null;
  rememberPreference = null;
  writeStorageItem(
    'session',
    BROWSER_SESSION_STORAGE_KEYS.authSessionToken,
    null
  );
  writeStorageItem(
    'local',
    BROWSER_LOCAL_STORAGE_KEYS.authRememberToken,
    null
  );
}

export function getSessionAuthHeaders(
  includeJsonContentType = true
): Record<string, string> {
  const token = getInMemoryAuthToken();
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}
