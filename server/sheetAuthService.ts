import {
  createHmac,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ActivityLogItem,
  TargetItem,
  TaskItem,
  UnitConfig,
  UnitDirectoryRecord,
  UserRole,
} from '../src/types/domain.ts';
import {
  ADMIN_EMAIL,
  PARTY_OFFICE_UNIT_ID,
  PARTY_OFFICE_UNIT_NAME,
} from '../src/types/domain.ts';
import type {
  HeroCustomSlideRecord,
  HeroDisplayConfig,
} from '../src/utils/heroDisplayConfig.ts';
import {
  isFirebaseGoogleAuthConfigured,
  verifyFirebaseGoogleIdToken,
} from './firebaseTokenVerifier.ts';
import {
  DEFAULT_ACCOUNTS_SHEET_NAME,
  decodeAccountsFromSheetRows,
  encodeAccountsToSheetRows,
  extractSpreadsheetId,
  isValidAccountIdentifier,
  isValidAppsScriptWebAppUrl,
  normalizeAccountIdentifier,
  toPublicAuthSession,
  type AccountStatus,
  type AuthAccountSession,
  type SheetAccountRecord,
} from '../src/utils/sheetAccountCodec.ts';
import {
  getPrimaryUserRole,
  isPartyOfficeUnit,
  isPartyOfficeUnitLeader,
  normalizeUserRoles,
} from '../src/utils/permissions.ts';
import {
  DEFAULT_UNITS_SHEET_NAME,
  decodeWorkspaceFromGoogleSheets,
  encodeWorkspaceToGoogleSheets,
  type WorkspaceDataset,
} from '../src/utils/sheetsCodec.ts';
import {
  clearServiceAccountTokenCache,
  isSheetConnectorConfigured,
  readGoogleSheetTab,
  readGoogleSheetTabsBatch,
  SheetConnectorHttpError,
  testGoogleSheetConnection,
  writeGoogleSheetTab,
  writeGoogleSheetTabsBatch,
  type SheetConnectionTestReport,
  type SheetConnectorConfig,
  type SheetConnectorMode,
} from './googleSheetConnector.ts';

export class SheetAuthHttpError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'SheetAuthHttpError';
    this.statusCode = statusCode;
  }
}

export interface SheetAccountPublicRecord {
  uid: string;
  email: string;
  displayName: string;
  unitId: string;
  unitName: string;
  jobTitle: string;
  role: UserRole;
  roles: UserRole[];
  status: AccountStatus;
  active: boolean;
  hasPassword: boolean;
  isRootAdmin: boolean;
  note: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface SafeSheetBackendConfig {
  mode: SheetConnectorMode;
  configured: boolean;
  appsScriptUrl: string;
  hasAppsScriptSecret: boolean;
  spreadsheetId: string;
  spreadsheetTitle: string;
  hasServiceAccountJson: boolean;
  serviceAccountEmailHint: string;
  accountsSheetName: string;
  unitsSheetName: string;
  tasksSheetName: string;
  targetsSheetName: string;
  logsSheetName: string;
  lastSyncAtIso: string;
  lastError: string;
}

interface StoredSheetBackendConfig {
  mode: SheetConnectorMode;
  appsScriptUrl: string;
  appsScriptSecret: string;
  spreadsheetId: string;
  spreadsheetTitle: string;
  serviceAccountJson: string;
  accountsSheetName: string;
  unitsSheetName: string;
  tasksSheetName: string;
  targetsSheetName: string;
  logsSheetName: string;
  lastSyncAtIso: string;
  lastError: string;
}

interface SheetAuthStoreFile {
  version: number;
  accounts: SheetAccountRecord[];
  sheetConfig: StoredSheetBackendConfig;
}

export interface WorkspaceSnapshotFile {
  units: UnitConfig[];
  tasks: TaskItem[];
  targets: TargetItem[];
  logs: ActivityLogItem[];
  heroDisplayConfig?: HeroDisplayConfig;
  heroCustomSlides?: HeroCustomSlideRecord[];
  updatedAtIso: string;
}

export interface RequestLike {
  headers?: Record<string, string | string[] | undefined>;
  secure?: boolean;
}

const SESSION_COOKIE_NAME = 'hl_sheet_session';
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const SHORT_SESSION_TTL_SECONDS = 24 * 60 * 60;
const LOGIN_RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_FAILURES_PER_ACCOUNT = 10;
const MAX_LOGIN_FAILURES_PER_IP = 30;
let dataDirOverrideForTest: string | null = null;
let cachedSessionSecret: Buffer | null = null;
const loginFailureBuckets = new Map<string, number[]>();

export function setSheetAuthDataDirForTest(dirPath: string | null): void {
  dataDirOverrideForTest = dirPath;
  cachedSessionSecret = null;
}

export function resetLoginRateLimiterForTest(): void {
  loginFailureBuckets.clear();
}

function getDataDir(): string {
  if (dataDirOverrideForTest) return dataDirOverrideForTest;
  const envDir = process.env.SHEET_AUTH_DATA_DIR?.trim();
  if (envDir) return envDir;
  return path.resolve(process.cwd(), '.runtime-data');
}

function ensureDataDir(): string {
  const dir = getDataDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  return dir;
}

function getStoreFilePath(): string {
  return path.join(getDataDir(), 'sheet-auth-store.json');
}

function getWorkspaceFilePath(): string {
  return path.join(getDataDir(), 'workspace-snapshot.json');
}

function getSessionSecret(): Buffer {
  const envSecret = process.env.AUTH_SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return Buffer.from(envSecret, 'utf8');
  }
  if (cachedSessionSecret) return cachedSessionSecret;

  const dir = ensureDataDir();
  const keyPath = path.join(dir, 'session-secret.key');
  try {
    if (fs.existsSync(keyPath)) {
      const hex = fs.readFileSync(keyPath, 'utf8').trim();
      if (/^[a-f0-9]{64,}$/i.test(hex)) {
        cachedSessionSecret = Buffer.from(hex, 'hex');
        return cachedSessionSecret;
      }
    }
  } catch {
    // Regenerate below
  }

  const generated = randomBytes(32);
  try {
    fs.writeFileSync(keyPath, generated.toString('hex'), {
      encoding: 'utf8',
      mode: 0o600,
    });
  } catch {
    // Keep in memory if read-only fs
  }
  cachedSessionSecret = generated;
  return cachedSessionSecret;
}

function defaultSheetBackendConfig(): StoredSheetBackendConfig {
  const envAppsScriptUrl = (process.env.GOOGLE_APPS_SCRIPT_URL ?? '').trim();
  const envAppsScriptSecret = (process.env.GOOGLE_APPS_SCRIPT_SECRET ?? '').trim();
  const envSpreadsheetId = extractSpreadsheetId(
    (process.env.GOOGLE_ACCOUNTS_SPREADSHEET_ID ?? '').trim()
  );
  const envSaJson = (process.env.GOOGLE_SERVICE_ACCOUNT_JSON ?? '').trim();
  const envAccountsSheet =
    (process.env.GOOGLE_ACCOUNTS_SHEET_NAME ?? '').trim() || DEFAULT_ACCOUNTS_SHEET_NAME;

  let mode: SheetConnectorMode = 'none';
  if (envAppsScriptUrl) {
    mode = 'apps_script';
  } else if (envSpreadsheetId && envSaJson) {
    mode = 'service_account';
  }

  return {
    mode,
    appsScriptUrl: envAppsScriptUrl,
    appsScriptSecret: envAppsScriptSecret,
    spreadsheetId: envSpreadsheetId,
    spreadsheetTitle: '',
    serviceAccountJson: envSaJson,
    accountsSheetName: envAccountsSheet,
    unitsSheetName: DEFAULT_UNITS_SHEET_NAME,
    tasksSheetName: 'Nhiem_vu',
    targetsSheetName: 'Chi_tieu',
    logsSheetName: 'Nhat_ky',
    lastSyncAtIso: '',
    lastError: '',
  };
}

function readStore(): SheetAuthStoreFile {
  const filePath = getStoreFilePath();
  const defaults = defaultSheetBackendConfig();
  if (!fs.existsSync(filePath)) {
    return {
      version: 1,
      accounts: [],
      sheetConfig: defaults,
    };
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<SheetAuthStoreFile>;
    const sc: Partial<StoredSheetBackendConfig> = parsed.sheetConfig ?? {};
    const mergedConfig: StoredSheetBackendConfig = {
      ...defaults,
      ...sc,
      appsScriptUrl: (sc.appsScriptUrl ?? defaults.appsScriptUrl ?? '').trim(),
      appsScriptSecret: sc.appsScriptSecret || defaults.appsScriptSecret || '',
      spreadsheetId: extractSpreadsheetId(
        (sc.spreadsheetId ?? defaults.spreadsheetId ?? '').trim()
      ),
      serviceAccountJson: sc.serviceAccountJson || defaults.serviceAccountJson || '',
      accountsSheetName:
        (sc.accountsSheetName ?? '').trim() || defaults.accountsSheetName,
      unitsSheetName: (sc.unitsSheetName ?? '').trim() || defaults.unitsSheetName,
      tasksSheetName: (sc.tasksSheetName ?? '').trim() || defaults.tasksSheetName,
      targetsSheetName:
        (sc.targetsSheetName ?? '').trim() || defaults.targetsSheetName,
      logsSheetName: (sc.logsSheetName ?? '').trim() || defaults.logsSheetName,
    };
    if (mergedConfig.mode !== 'apps_script' && mergedConfig.mode !== 'service_account') {
      if (mergedConfig.appsScriptUrl) mergedConfig.mode = 'apps_script';
      else if (mergedConfig.spreadsheetId && mergedConfig.serviceAccountJson) {
        mergedConfig.mode = 'service_account';
      } else {
        mergedConfig.mode = 'none';
      }
    }
    const accounts = Array.isArray(parsed.accounts) ? parsed.accounts : [];
    return {
      version: 1,
      accounts,
      sheetConfig: mergedConfig,
    };
  } catch {
    return {
      version: 1,
      accounts: [],
      sheetConfig: defaults,
    };
  }
}

function writeStore(store: SheetAuthStoreFile): void {
  const dir = ensureDataDir();
  const filePath = path.join(dir, 'sheet-auth-store.json');
  const tmpPath = `${filePath}.${randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(tmpPath, filePath);
}

function toConnectorConfig(sc: StoredSheetBackendConfig): SheetConnectorConfig {
  return {
    mode: sc.mode,
    appsScriptUrl: sc.appsScriptUrl,
    appsScriptSecret: sc.appsScriptSecret,
    spreadsheetId: sc.spreadsheetId,
    serviceAccountJson: sc.serviceAccountJson,
    accountsSheetName: sc.accountsSheetName || DEFAULT_ACCOUNTS_SHEET_NAME,
    unitsSheetName: sc.unitsSheetName || DEFAULT_UNITS_SHEET_NAME,
    tasksSheetName: sc.tasksSheetName || 'Nhiem_vu',
    targetsSheetName: sc.targetsSheetName || 'Chi_tieu',
    logsSheetName: sc.logsSheetName || 'Nhat_ky',
  };
}

function extractSaEmailHint(rawJson: string): string {
  const trimmed = rawJson.trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed) as { client_email?: unknown };
    return typeof parsed.client_email === 'string' ? parsed.client_email : '';
  } catch {
    return '';
  }
}

export function sanitizeSheetBackendConfig(
  sc: StoredSheetBackendConfig
): SafeSheetBackendConfig {
  const connectorCfg = toConnectorConfig(sc);
  return {
    mode: sc.mode,
    configured: isSheetConnectorConfigured(connectorCfg),
    appsScriptUrl: sc.appsScriptUrl,
    hasAppsScriptSecret: Boolean(sc.appsScriptSecret),
    spreadsheetId: sc.spreadsheetId,
    spreadsheetTitle: sc.spreadsheetTitle,
    hasServiceAccountJson: Boolean(sc.serviceAccountJson),
    serviceAccountEmailHint: extractSaEmailHint(sc.serviceAccountJson),
    accountsSheetName: sc.accountsSheetName || DEFAULT_ACCOUNTS_SHEET_NAME,
    unitsSheetName: sc.unitsSheetName || DEFAULT_UNITS_SHEET_NAME,
    tasksSheetName: sc.tasksSheetName || 'Nhiem_vu',
    targetsSheetName: sc.targetsSheetName || 'Chi_tieu',
    logsSheetName: sc.logsSheetName || 'Nhat_ky',
    lastSyncAtIso: sc.lastSyncAtIso,
    lastError: sc.lastError,
  };
}

export function toPublicAccountRecord(
  record: SheetAccountRecord
): SheetAccountPublicRecord {
  const roles = normalizeUserRoles(record.roles, record.role);
  const active = record.status === 'active' && record.active !== false;
  return {
    uid: record.uid,
    email: record.email,
    displayName: record.displayName,
    unitId: record.unitId,
    unitName: record.unitName,
    jobTitle: record.jobTitle,
    role: getPrimaryUserRole(roles),
    roles,
    status: active ? 'active' : record.status === 'locked' ? 'locked' : 'pending',
    active,
    hasPassword: Boolean(record.passwordHash),
    isRootAdmin: Boolean(record.isRootAdmin),
    note: record.note || '',
    createdAtIso: record.createdAtIso,
    updatedAtIso: record.updatedAtIso,
  };
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!password || !storedHash || !storedHash.startsWith('scrypt$')) {
    return false;
  }
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const expected = Buffer.from(hexHash, 'hex');
    const actual = scryptSync(password, salt, expected.length);
    if (expected.length !== actual.length) return false;
    return timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function validatePasswordPolicy(password: string): string {
  if (typeof password !== 'string' || password.length < 6) {
    throw new SheetAuthHttpError(
      400,
      'Mật khẩu phải có ít nhất 6 ký tự.'
    );
  }
  if (password.length > 128) {
    throw new SheetAuthHttpError(
      400,
      'Mật khẩu không được vượt quá 128 ký tự.'
    );
  }
  return password;
}

interface SessionTokenPayload {
  uid: string;
  email: string;
  provider?: string;
  iat: number;
  exp: number;
}

export function signSessionToken(
  uid: string,
  email: string,
  ttlSeconds: number = SESSION_TTL_SECONDS,
  provider = 'google_sheet'
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const effectiveTtl = Math.max(60, Math.floor(ttlSeconds));
  const payload: SessionTokenPayload = {
    uid,
    email,
    provider,
    iat: nowSec,
    exp: nowSec + effectiveTtl,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = createHmac('sha256', getSessionSecret())
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sigB64}`;
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  const trimmed = token.trim();
  const dotIdx = trimmed.indexOf('.');
  if (dotIdx <= 0) return null;
  const payloadB64 = trimmed.slice(0, dotIdx);
  const sigB64 = trimmed.slice(dotIdx + 1);
  if (!payloadB64 || !sigB64) return null;

  try {
    const expectedSig = createHmac('sha256', getSessionSecret())
      .update(payloadB64)
      .digest();
    const providedSig = Buffer.from(sigB64, 'base64url');
    if (expectedSig.length !== providedSig.length) return null;
    if (!timingSafeEqual(expectedSig, providedSig)) return null;

    const payload = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as Partial<SessionTokenPayload>;
    if (!payload.uid || !payload.email || typeof payload.exp !== 'number') {
      return null;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.exp <= nowSec) return null;
    return {
      uid: payload.uid,
      email: payload.email,
      provider: typeof payload.provider === 'string' && payload.provider ? payload.provider : 'google_sheet',
      iat: Number(payload.iat ?? nowSec),
      exp: payload.exp,
    };
  } catch {
    return null;
  }
}

function getHeaderValue(req: RequestLike | undefined, name: string): string {
  if (!req?.headers) return '';
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(req.headers)) {
    if (k.toLowerCase() === target) {
      if (Array.isArray(v)) return v[0] ?? '';
      return typeof v === 'string' ? v : '';
    }
  }
  return '';
}

export function extractCookieValue(
  cookieHeader: string,
  cookieName: string
): string {
  if (!cookieHeader) return '';
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === cookieName) {
      return decodeURIComponent(part.slice(eqIdx + 1).trim());
    }
  }
  return '';
}

function isRequestHttps(req: RequestLike | undefined): boolean {
  if (!req) return false;
  if (req.secure) return true;
  const proto = getHeaderValue(req, 'x-forwarded-proto').toLowerCase();
  return proto.split(',').some((p) => p.trim() === 'https');
}

export function formatSessionCookieHeader(
  token: string,
  req?: RequestLike,
  persistent = true
): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
  ];
  if (persistent) {
    parts.push(`Max-Age=${SESSION_TTL_SECONDS}`);
  }
  if (isRequestHttps(req)) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function clearSessionCookieHeader(req?: RequestLike): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (isRequestHttps(req)) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

function pruneFailureBucket(key: string, nowMs: number): number[] {
  const existing = loginFailureBuckets.get(key);
  if (!existing || existing.length === 0) return [];
  const cutoff = nowMs - LOGIN_RATE_WINDOW_MS;
  const recent = existing.filter((ts) => ts > cutoff);
  if (recent.length === 0) {
    loginFailureBuckets.delete(key);
  } else if (recent.length !== existing.length) {
    loginFailureBuckets.set(key, recent);
  }
  return recent;
}

function checkLoginRateLimit(identifier: string, clientIp?: string): void {
  const nowMs = Date.now();
  const idKey = `id:${identifier}`;
  if (pruneFailureBucket(idKey, nowMs).length >= MAX_LOGIN_FAILURES_PER_ACCOUNT) {
    throw new SheetAuthHttpError(
      429,
      'Tài khoản đã nhập sai mật khẩu quá nhiều lần. Vui lòng thử lại sau 15 phút hoặc liên hệ Quản trị viên để được hỗ trợ đặt lại mật khẩu.'
    );
  }
  const cleanIp = (clientIp ?? '').trim();
  if (cleanIp) {
    const ipKey = `ip:${cleanIp}`;
    if (pruneFailureBucket(ipKey, nowMs).length >= MAX_LOGIN_FAILURES_PER_IP) {
      throw new SheetAuthHttpError(
        429,
        'Địa chỉ mạng đã thử đăng nhập sai quá nhiều lần. Vui lòng chờ 15 phút trước khi thử lại.'
      );
    }
  }
}

function recordLoginFailure(identifier: string, clientIp?: string): void {
  const nowMs = Date.now();
  if (loginFailureBuckets.size > 5000) {
    loginFailureBuckets.clear();
  }
  const idKey = `id:${identifier}`;
  const idArr = pruneFailureBucket(idKey, nowMs);
  idArr.push(nowMs);
  loginFailureBuckets.set(idKey, idArr);

  const cleanIp = (clientIp ?? '').trim();
  if (cleanIp) {
    const ipKey = `ip:${cleanIp}`;
    const ipArr = pruneFailureBucket(ipKey, nowMs);
    ipArr.push(nowMs);
    loginFailureBuckets.set(ipKey, ipArr);
  }
}

function clearLoginFailure(identifier: string): void {
  loginFailureBuckets.delete(`id:${identifier}`);
}

function isEffectiveAdminAccount(acc: SheetAccountRecord): boolean {
  if (!acc.active || acc.status !== 'active') return false;
  const roles = normalizeUserRoles(acc.roles, acc.role);
  if (roles.includes('admin')) return true;
  return isPartyOfficeUnitLeader({
    role: acc.role,
    roles,
    unitId: acc.unitId,
    unitName: acc.unitName,
    active: acc.active,
  });
}

function countActiveAdmins(accounts: readonly SheetAccountRecord[]): number {
  return accounts.filter((acc) => isEffectiveAdminAccount(acc)).length;
}

async function tryPushAccountsToSheet(store: SheetAuthStoreFile): Promise<{
  synced: boolean;
  warning?: string;
}> {
  const connectorCfg = toConnectorConfig(store.sheetConfig);
  if (!isSheetConnectorConfigured(connectorCfg)) {
    return { synced: false };
  }
  try {
    const rows = encodeAccountsToSheetRows(store.accounts);
    await writeGoogleSheetTab(
      connectorCfg,
      connectorCfg.accountsSheetName || DEFAULT_ACCOUNTS_SHEET_NAME,
      rows
    );
    store.sheetConfig.lastSyncAtIso = new Date().toISOString();
    store.sheetConfig.lastError = '';
    writeStore(store);
    return { synced: true };
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Không thể đồng bộ lên Google Sheet.';
    store.sheetConfig.lastError = msg;
    writeStore(store);
    return { synced: false, warning: msg };
  }
}

async function pullAndMergeAccountsFromSheet(
  store: SheetAuthStoreFile
): Promise<{ pulled: boolean; added: number; updated: number; warning?: string }> {
  const connectorCfg = toConnectorConfig(store.sheetConfig);
  if (!isSheetConnectorConfigured(connectorCfg)) {
    return { pulled: false, added: 0, updated: 0 };
  }
  try {
    const rows = await readGoogleSheetTab(
      connectorCfg,
      connectorCfg.accountsSheetName || DEFAULT_ACCOUNTS_SHEET_NAME
    );
    const decoded = decodeAccountsFromSheetRows(rows, store.accounts);
    if (decoded.length === 0) {
      return { pulled: true, added: 0, updated: 0 };
    }

    const existingByEmail = new Map<string, SheetAccountRecord>();
    for (const acc of store.accounts) {
      existingByEmail.set(normalizeAccountIdentifier(acc.email), acc);
    }

    let added = 0;
    let updated = 0;
    const mergedMap = new Map<string, SheetAccountRecord>(existingByEmail);

    for (const sheetAcc of decoded) {
      const emailKey = normalizeAccountIdentifier(sheetAcc.email);
      const local = existingByEmail.get(emailKey);
      if (!local) {
        mergedMap.set(emailKey, sheetAcc);
        added += 1;
        continue;
      }

      // Preserve local root-admin safety & local passwordHash unless Sheet carries valid scrypt$ hash
      const passwordHash =
        sheetAcc.passwordHash.startsWith('scrypt$') && sheetAcc.passwordHash.length > 30
          ? sheetAcc.passwordHash
          : local.passwordHash;
      const isRootAdmin = local.isRootAdmin || sheetAcc.isRootAdmin;
      const roles = isRootAdmin
        ? normalizeUserRoles(['admin', ...sheetAcc.roles], 'admin')
        : sheetAcc.roles;
      const status: AccountStatus = isRootAdmin ? 'active' : sheetAcc.status;
      const active = isRootAdmin ? true : sheetAcc.active;

      mergedMap.set(emailKey, {
        ...local,
        displayName: sheetAcc.displayName || local.displayName,
        unitId: sheetAcc.unitId,
        unitName: sheetAcc.unitName,
        jobTitle: sheetAcc.jobTitle,
        roles,
        role: getPrimaryUserRole(roles),
        status,
        active,
        passwordHash,
        isRootAdmin,
        note: sheetAcc.note,
        updatedAtIso: sheetAcc.updatedAtIso || new Date().toISOString(),
      });
      updated += 1;
    }

    store.accounts = Array.from(mergedMap.values());
    store.sheetConfig.lastSyncAtIso = new Date().toISOString();
    store.sheetConfig.lastError = '';
    writeStore(store);
    return { pulled: true, added, updated };
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Không thể đọc tài khoản từ Google Sheet.';
    store.sheetConfig.lastError = msg;
    writeStore(store);
    return { pulled: false, added: 0, updated: 0, warning: msg };
  }
}

export const DEFAULT_ADMIN_USERNAME = 'admin';
export const DEFAULT_ADMIN_PASSWORD =
  (process.env.DEFAULT_ADMIN_PASSWORD ?? '').trim() || '123456';

/**
 * Ensures the default root admin account (`admin` / `123456`) exists and has
 * full active admin permissions on fresh server startups (e.g. Cloud Run).
 * Preserves any existing customized passwordHash.
 */
export function ensureDefaultAdminAccount(): {
  created: boolean;
  updated: boolean;
  email: string;
} {
  const store = readStore();
  const nowIso = new Date().toISOString();
  const adminIdx = store.accounts.findIndex(
    (a) => normalizeAccountIdentifier(a.email) === DEFAULT_ADMIN_USERNAME
  );

  if (adminIdx < 0) {
    const defaultAdmin: SheetAccountRecord = {
      uid: `acc_admin_default`,
      email: DEFAULT_ADMIN_USERNAME,
      displayName: 'Quản trị viên hệ thống',
      unitId: PARTY_OFFICE_UNIT_ID,
      unitName: PARTY_OFFICE_UNIT_NAME,
      jobTitle: 'Quản trị viên hệ thống',
      role: 'admin',
      roles: ['admin'],
      status: 'active',
      active: true,
      passwordHash: hashPassword(DEFAULT_ADMIN_PASSWORD),
      isRootAdmin: true,
      note: 'Quản trị gốc mặc định',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };
    store.accounts.unshift(defaultAdmin);
    writeStore(store);
    return { created: true, updated: false, email: DEFAULT_ADMIN_USERNAME };
  }

  const existing = store.accounts[adminIdx];
  const existingRoles = normalizeUserRoles(existing.roles, existing.role);
  const needsRepair =
    existing.status !== 'active' ||
    !existing.active ||
    !existingRoles.includes('admin') ||
    !existing.isRootAdmin ||
    !existing.passwordHash ||
    !existing.unitId ||
    !existing.unitName;

  if (needsRepair) {
    const nextRoles = normalizeUserRoles(['admin', ...existingRoles], 'admin');
    store.accounts[adminIdx] = {
      ...existing,
      displayName:
        existing.displayName && existing.displayName.toLowerCase() !== 'admin'
          ? existing.displayName
          : 'Quản trị viên hệ thống',
      unitId: existing.unitId || PARTY_OFFICE_UNIT_ID,
      unitName: existing.unitName || PARTY_OFFICE_UNIT_NAME,
      jobTitle: existing.jobTitle || 'Quản trị viên hệ thống',
      role: 'admin',
      roles: nextRoles,
      status: 'active',
      active: true,
      passwordHash: existing.passwordHash || hashPassword(DEFAULT_ADMIN_PASSWORD),
      isRootAdmin: true,
      note:
        existing.note && !existing.note.includes('chờ cấp quyền')
          ? existing.note
          : 'Quản trị gốc mặc định',
      updatedAtIso: nowIso,
    };
    writeStore(store);
    return { created: false, updated: true, email: DEFAULT_ADMIN_USERNAME };
  }

  return { created: false, updated: false, email: DEFAULT_ADMIN_USERNAME };
}

export async function getAuthBootstrapStatus() {
  const store = readStore();
  if (
    countActiveAdmins(store.accounts) === 0 &&
    isSheetConnectorConfigured(toConnectorConfig(store.sheetConfig))
  ) {
    await pullAndMergeAccountsFromSheet(store);
  }
  const activeAdminCount = countActiveAdmins(store.accounts);
  const connectorCfg = toConnectorConfig(store.sheetConfig);
  return {
    needsFirstAdminSetup: activeAdminCount === 0,
    activeAdminCount,
    totalAccounts: store.accounts.length,
    sheetConnected: isSheetConnectorConfigured(connectorCfg),
    sheetMode: store.sheetConfig.mode,
    firebaseGoogleEnabled: isFirebaseGoogleAuthConfigured(),
  };
}

export async function bootstrapFirstAdmin(input: {
  email: string;
  displayName: string;
  password: string;
  jobTitle?: string;
  unitId?: string;
  unitName?: string;
}): Promise<{
  user: AuthAccountSession;
  token: string;
  sheetSynced: boolean;
  sheetWarning?: string;
}> {
  const store = readStore();
  if (
    countActiveAdmins(store.accounts) === 0 &&
    isSheetConnectorConfigured(toConnectorConfig(store.sheetConfig))
  ) {
    await pullAndMergeAccountsFromSheet(store);
  }

  if (countActiveAdmins(store.accounts) > 0) {
    throw new SheetAuthHttpError(
      409,
      'Hệ thống đã có Quản trị viên hoạt động. Vui lòng đăng nhập bằng tài khoản đã được cấp.'
    );
  }

  const email = normalizeAccountIdentifier(input.email ?? '');
  if (!isValidAccountIdentifier(email)) {
    throw new SheetAuthHttpError(
      400,
      'Email hoặc tên đăng nhập không hợp lệ (tối thiểu 3 ký tự, không có khoảng trắng).'
    );
  }
  const displayName = (input.displayName ?? '').trim();
  if (!displayName || displayName.length < 2 || displayName.length > 120) {
    throw new SheetAuthHttpError(
      400,
      'Vui lòng nhập họ và tên Quản trị viên (2–120 ký tự).'
    );
  }
  const password = validatePasswordPolicy(input.password);
  const nowIso = new Date().toISOString();

  const existingIdx = store.accounts.findIndex(
    (a) => normalizeAccountIdentifier(a.email) === email
  );
  const record: SheetAccountRecord = {
    uid:
      existingIdx >= 0
        ? store.accounts[existingIdx].uid
        : `acc_admin_${randomUUID().slice(0, 8)}`,
    email,
    displayName,
    unitId: (input.unitId ?? '').trim() || 'unit_xa_03',
    unitName: (input.unitName ?? '').trim() || 'Văn phòng Đảng ủy',
    jobTitle: (input.jobTitle ?? '').trim() || 'Quản trị viên hệ thống',
    role: 'admin',
    roles: ['admin'],
    status: 'active',
    active: true,
    passwordHash: hashPassword(password),
    isRootAdmin: true,
    note: 'Quản trị gốc',
    createdAtIso: existingIdx >= 0 ? store.accounts[existingIdx].createdAtIso : nowIso,
    updatedAtIso: nowIso,
  };

  if (existingIdx >= 0) {
    store.accounts[existingIdx] = record;
  } else {
    store.accounts.unshift(record);
  }
  writeStore(store);

  const pushRes = await tryPushAccountsToSheet(store);
  const token = signSessionToken(record.uid, record.email);

  return {
    user: toPublicAuthSession(record),
    token,
    sheetSynced: pushRes.synced,
    sheetWarning: pushRes.warning,
  };
}

export async function registerSheetAccount(input: {
  email: string;
  displayName: string;
  password: string;
  unitId?: string;
  unitName?: string;
  jobTitle?: string;
}): Promise<{
  ok: true;
  status: AccountStatus;
  active: boolean;
  message: string;
  user: AuthAccountSession;
  token?: string;
  sheetSynced: boolean;
  sheetWarning?: string;
}> {
  const email = normalizeAccountIdentifier(input.email ?? '');
  if (!isValidAccountIdentifier(email)) {
    throw new SheetAuthHttpError(
      400,
      'Email hoặc tên đăng nhập không hợp lệ (tối thiểu 3 ký tự, không chứa khoảng trắng).'
    );
  }
  const displayName = (input.displayName ?? '').trim();
  if (!displayName || displayName.length < 2 || displayName.length > 120) {
    throw new SheetAuthHttpError(
      400,
      'Vui lòng nhập họ và tên đầy đủ (2–120 ký tự).'
    );
  }
  const password = validatePasswordPolicy(input.password);
  const unitId = (input.unitId ?? '').trim().slice(0, 80);
  const unitName = (input.unitName ?? '').trim().slice(0, 160);
  const jobTitle = (input.jobTitle ?? '').trim().slice(0, 120) || 'Chuyên viên';

  const store = readStore();
  if (isSheetConnectorConfigured(toConnectorConfig(store.sheetConfig))) {
    await pullAndMergeAccountsFromSheet(store);
  }

  const existingIdx = store.accounts.findIndex(
    (a) => normalizeAccountIdentifier(a.email) === email
  );
  const nowIso = new Date().toISOString();
  const passwordHash = hashPassword(password);

  let savedRecord: SheetAccountRecord;
  if (existingIdx >= 0) {
    const existing = store.accounts[existingIdx];
    if (existing.passwordHash) {
      throw new SheetAuthHttpError(
        409,
        'Tài khoản hoặc email này đã được đăng ký. Vui lòng đăng nhập hoặc liên hệ Quản trị viên nếu quên mật khẩu.'
      );
    }
    // Pre-declared row in Google Sheet without password yet: attach password and honor Sheet status/roles (excluding self-claiming admin)
    const preRoles = normalizeUserRoles(existing.roles, existing.role).filter(
      (r) => r !== 'admin'
    );
    const safeRoles = preRoles.length > 0 ? preRoles : (['member'] as UserRole[]);
    const preStatus: AccountStatus = existing.status === 'locked' ? 'locked' : existing.status;
    savedRecord = {
      ...existing,
      displayName: existing.displayName || displayName,
      unitId: existing.unitId || unitId,
      unitName: existing.unitName || unitName,
      jobTitle: existing.jobTitle || jobTitle,
      roles: safeRoles,
      role: getPrimaryUserRole(safeRoles),
      status: preStatus,
      active: preStatus === 'active',
      passwordHash,
      updatedAtIso: nowIso,
    };
    store.accounts[existingIdx] = savedRecord;
  } else {
    savedRecord = {
      uid: `acc_${randomUUID().slice(0, 10)}`,
      email,
      displayName,
      unitId,
      unitName,
      jobTitle,
      role: 'member',
      roles: ['member'],
      status: 'pending',
      active: false,
      passwordHash,
      isRootAdmin: false,
      note: 'Đăng ký mới chờ cấp quyền',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };
    store.accounts.push(savedRecord);
  }

  writeStore(store);
  const pushRes = await tryPushAccountsToSheet(store);

  const sessionUser = toPublicAuthSession(savedRecord);
  const canAutoSignIn = savedRecord.status === 'active' && savedRecord.active;

  return {
    ok: true,
    status: savedRecord.status,
    active: savedRecord.active,
    message: canAutoSignIn
      ? 'Đăng ký hoàn tất. Tài khoản đã được kích hoạt từ danh sách Google Sheet.'
      : pushRes.synced
        ? 'Tài khoản đã được lưu vào bảng Google Sheet (Tai_khoan) ở trạng thái "Chờ cấp quyền". Vui lòng chờ Quản trị viên phê duyệt và phân quyền truy cập trước khi đăng nhập.'
        : 'Tài khoản đã được ghi nhận trên máy chủ ở trạng thái "Chờ cấp quyền" (sẽ tự đồng bộ sang bảng Tai_khoan khi gắn Google Sheet). Vui lòng chờ Quản trị viên phê duyệt và phân quyền truy cập trước khi đăng nhập.',
    user: sessionUser,
    token: canAutoSignIn ? signSessionToken(savedRecord.uid, savedRecord.email) : undefined,
    sheetSynced: pushRes.synced,
    sheetWarning: pushRes.warning,
  };
}

export async function loginSheetAccount(
  input: {
    email?: string;
    username?: string;
    identifier?: string;
    password: string;
    rememberMe?: boolean;
  },
  clientIp?: string
): Promise<{
  user: AuthAccountSession;
  token: string;
  rememberMe: boolean;
  sheetSynced: boolean;
}> {
  const rawIdentifier = input.email ?? input.username ?? input.identifier ?? '';
  const email = normalizeAccountIdentifier(rawIdentifier);
  const password = typeof input.password === 'string' ? input.password : '';
  if (!email || !password) {
    throw new SheetAuthHttpError(
      400,
      'Vui lòng nhập đầy đủ Tên đăng nhập / Email và Mật khẩu.'
    );
  }

  checkLoginRateLimit(email, clientIp);

  const store = readStore();
  let sheetSynced = false;
  if (isSheetConnectorConfigured(toConnectorConfig(store.sheetConfig))) {
    const pullRes = await pullAndMergeAccountsFromSheet(store);
    sheetSynced = pullRes.pulled;
  }

  const account = store.accounts.find(
    (a) => normalizeAccountIdentifier(a.email) === email
  );

  if (!account || !account.passwordHash || !verifyPassword(password, account.passwordHash)) {
    recordLoginFailure(email, clientIp);
    throw new SheetAuthHttpError(
      401,
      'Email / tên đăng nhập hoặc mật khẩu không chính xác.'
    );
  }

  clearLoginFailure(email);

  if (account.status === 'locked') {
    throw new SheetAuthHttpError(
      403,
      'Tài khoản này đang bị tạm khóa quyền truy cập. Vui lòng liên hệ Quản trị viên Văn phòng Đảng ủy.'
    );
  }

  if (account.status !== 'active' || account.active === false) {
    throw new SheetAuthHttpError(
      403,
      isSheetConnectorConfigured(toConnectorConfig(store.sheetConfig))
        ? 'Tài khoản đã được lưu trên Google Sheet nhưng đang ở trạng thái "Chờ cấp quyền". Vui lòng liên hệ Quản trị viên để kích hoạt và gán vai trò.'
        : 'Tài khoản đã được ghi nhận nhưng đang ở trạng thái "Chờ cấp quyền". Vui lòng liên hệ Quản trị viên để kích hoạt và gán vai trò.'
    );
  }

  const rememberMe = input.rememberMe !== false;
  const token = signSessionToken(
    account.uid,
    account.email,
    rememberMe ? SESSION_TTL_SECONDS : SHORT_SESSION_TTL_SECONDS
  );
  return {
    user: toPublicAuthSession(account, 'google_sheet'),
    token,
    rememberMe,
    sheetSynced,
  };
}

export async function loginWithFirebaseGoogle(
  input: {
    idToken?: string;
    rememberMe?: boolean;
  },
  clientIp?: string
): Promise<{
  ok: true;
  status: AccountStatus;
  active: boolean;
  message: string;
  user: AuthAccountSession;
  token?: string;
  rememberMe: boolean;
  sheetSynced: boolean;
  sheetWarning?: string;
}> {
  const rawToken = typeof input.idToken === 'string' ? input.idToken.trim() : '';
  if (!rawToken) {
    throw new SheetAuthHttpError(
      400,
      'Thiếu mã xác thực Google Firebase. Vui lòng thử đăng nhập lại.'
    );
  }

  let verified;
  try {
    verified = await verifyFirebaseGoogleIdToken(rawToken);
  } catch (err) {
    recordLoginFailure(`google:${clientIp || 'unknown'}`, clientIp);
    const detail =
      err instanceof Error && err.message
        ? err.message
        : 'Không thể xác thực phiên đăng nhập Google từ Firebase.';
    throw new SheetAuthHttpError(401, detail);
  }

  if (!verified.emailVerified) {
    throw new SheetAuthHttpError(
      403,
      'Địa chỉ email Google này chưa được xác minh. Vui lòng sử dụng tài khoản Google đã xác minh email.'
    );
  }

  const email = normalizeAccountIdentifier(verified.email);
  if (!isValidAccountIdentifier(email)) {
    throw new SheetAuthHttpError(400, 'Địa chỉ email tài khoản Google không hợp lệ.');
  }

  const store = readStore();
  let sheetSynced = false;
  let sheetWarning: string | undefined;
  if (isSheetConnectorConfigured(toConnectorConfig(store.sheetConfig))) {
    const pullRes = await pullAndMergeAccountsFromSheet(store);
    sheetSynced = pullRes.pulled;
    sheetWarning = pullRes.warning;
  }

  const rememberMe = input.rememberMe !== false;
  const nowIso = new Date().toISOString();
  const isOwnerAdminEmail = email === normalizeAccountIdentifier(ADMIN_EMAIL);

  const existingIdx = store.accounts.findIndex(
    (a) => normalizeAccountIdentifier(a.email) === email
  );

  let account: SheetAccountRecord;
  let storeChanged = false;

  if (existingIdx >= 0) {
    account = store.accounts[existingIdx];

    if (account.status === 'locked' && !isOwnerAdminEmail) {
      throw new SheetAuthHttpError(
        403,
        'Tài khoản Google này đang bị tạm khóa quyền truy cập. Vui lòng liên hệ Quản trị viên Văn phòng Đảng ủy.'
      );
    }

    if (isOwnerAdminEmail) {
      const nextRoles = normalizeUserRoles(['admin', ...account.roles], 'admin');
      if (
        account.status !== 'active' ||
        !account.active ||
        !account.roles.includes('admin') ||
        !account.isRootAdmin
      ) {
        account = {
          ...account,
          displayName: account.displayName || verified.displayName,
          unitId: account.unitId || PARTY_OFFICE_UNIT_ID,
          unitName: account.unitName || PARTY_OFFICE_UNIT_NAME,
          jobTitle: account.jobTitle || 'Quản trị viên hệ thống',
          role: 'admin',
          roles: nextRoles,
          status: 'active',
          active: true,
          isRootAdmin: true,
          updatedAtIso: nowIso,
        };
        store.accounts[existingIdx] = account;
        storeChanged = true;
      }
    } else if (!account.displayName && verified.displayName) {
      account = {
        ...account,
        displayName: verified.displayName,
        updatedAtIso: nowIso,
      };
      store.accounts[existingIdx] = account;
      storeChanged = true;
    }

    if (account.status !== 'active' || account.active === false) {
      if (storeChanged) {
        writeStore(store);
        const pushRes = await tryPushAccountsToSheet(store);
        sheetSynced = pushRes.synced || sheetSynced;
        sheetWarning = pushRes.warning ?? sheetWarning;
      }
      return {
        ok: true,
        status: 'pending',
        active: false,
        message: isSheetConnectorConfigured(toConnectorConfig(store.sheetConfig))
          ? `Tài khoản Google (${email}) đã được lưu trên Google Sheet và đang ở trạng thái "Chờ cấp quyền". Vui lòng chờ Quản trị viên phê duyệt và phân quyền truy cập.`
          : `Tài khoản Google (${email}) đã được ghi nhận ở trạng thái "Chờ cấp quyền". Vui lòng chờ Quản trị viên phê duyệt và phân quyền truy cập.`,
        user: toPublicAuthSession(account, 'google.com'),
        rememberMe,
        sheetSynced,
        sheetWarning,
      };
    }
  } else {
    account = {
      uid: `acc_google_${randomUUID().slice(0, 10)}`,
      email,
      displayName: verified.displayName,
      unitId: isOwnerAdminEmail ? PARTY_OFFICE_UNIT_ID : '',
      unitName: isOwnerAdminEmail ? PARTY_OFFICE_UNIT_NAME : '',
      jobTitle: isOwnerAdminEmail ? 'Quản trị viên hệ thống' : 'Chuyên viên',
      role: isOwnerAdminEmail ? 'admin' : 'member',
      roles: isOwnerAdminEmail ? ['admin'] : ['member'],
      status: isOwnerAdminEmail ? 'active' : 'pending',
      active: isOwnerAdminEmail,
      passwordHash: '',
      isRootAdmin: isOwnerAdminEmail,
      note: isOwnerAdminEmail
        ? 'Quản trị gốc (Google Firebase)'
        : 'Đăng nhập Google qua Firebase · Chờ cấp quyền',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };
    store.accounts.push(account);
    storeChanged = true;
  }

  if (storeChanged) {
    writeStore(store);
    const pushRes = await tryPushAccountsToSheet(store);
    sheetSynced = pushRes.synced || sheetSynced;
    sheetWarning = pushRes.warning ?? sheetWarning;
  }

  const sessionUser = toPublicAuthSession(account, 'google.com');
  if (account.status !== 'active' || !account.active) {
    return {
      ok: true,
      status: 'pending',
      active: false,
      message: sheetSynced
        ? `Tài khoản Google (${email}) đã được ghi vào bảng Google Sheet (Tai_khoan) ở trạng thái "Chờ cấp quyền". Vui lòng chờ Quản trị viên kích hoạt và phân quyền.`
        : `Tài khoản Google (${email}) đã được ghi nhận trên hệ thống ở trạng thái "Chờ cấp quyền". Vui lòng chờ Quản trị viên kích hoạt và phân quyền.`,
      user: sessionUser,
      rememberMe,
      sheetSynced,
      sheetWarning,
    };
  }

  clearLoginFailure(email);
  const token = signSessionToken(
    account.uid,
    account.email,
    rememberMe ? SESSION_TTL_SECONDS : SHORT_SESSION_TTL_SECONDS,
    'google.com'
  );
  return {
    ok: true,
    status: 'active',
    active: true,
    message: `Chào mừng ${account.displayName} đã đăng nhập bằng Google.`,
    user: sessionUser,
    token,
    rememberMe,
    sheetSynced,
    sheetWarning,
  };
}

function resolveTokenFromRequest(req?: RequestLike): string {
  const authHeader = getHeaderValue(req, 'authorization');
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer && bearer.length <= 4096) return bearer;
  }
  const cookieHeader = getHeaderValue(req, 'cookie');
  const cookieToken = extractCookieValue(cookieHeader, SESSION_COOKIE_NAME);
  if (cookieToken && cookieToken.length <= 4096) return cookieToken;
  return '';
}

export async function verifyBearerOrCookieSession(
  req?: RequestLike,
  authorizationHeaderFallback?: string
): Promise<AuthAccountSession | null> {
  let token = resolveTokenFromRequest(req);
  if (!token && authorizationHeaderFallback) {
    const raw = authorizationHeaderFallback.trim();
    if (raw.toLowerCase().startsWith('bearer ')) {
      token = raw.slice(7).trim();
    }
  }
  if (!token) return null;

  const verified = verifySessionToken(token);
  if (!verified) return null;

  const store = readStore();
  const account = store.accounts.find(
    (a) =>
      a.uid === verified.uid ||
      normalizeAccountIdentifier(a.email) === normalizeAccountIdentifier(verified.email)
  );
  if (!account || !account.active || account.status !== 'active') {
    return null;
  }
  return toPublicAuthSession(account, verified.provider || 'google_sheet');
}

export async function requireAuthenticatedSession(
  req?: RequestLike
): Promise<AuthAccountSession> {
  const session = await verifyBearerOrCookieSession(req);
  if (!session) {
    throw new SheetAuthHttpError(
      401,
      'Vui lòng đăng nhập tài khoản để thực hiện thao tác này.'
    );
  }
  return session;
}

export async function requireAdminSession(
  req?: RequestLike,
  authorizationHeaderFallback?: string
): Promise<AuthAccountSession> {
  const session = await verifyBearerOrCookieSession(req, authorizationHeaderFallback);
  if (!session) {
    throw new SheetAuthHttpError(
      401,
      'Vui lòng đăng nhập tài khoản Quản trị viên để tiếp tục.'
    );
  }
  const isAdmin =
    session.roles.includes('admin') ||
    isPartyOfficeUnitLeader({
      role: session.role,
      roles: session.roles,
      unitId: session.unitId,
      unitName: session.unitName,
      active: session.active,
    });
  if (!isAdmin) {
    throw new SheetAuthHttpError(
      403,
      'Chỉ Quản trị viên hệ thống hoặc Lãnh đạo Văn phòng Đảng ủy mới có quyền thực hiện thao tác này.'
    );
  }
  return session;
}

export async function changeOwnPassword(
  req: RequestLike,
  input: { currentPassword: string; newPassword: string }
): Promise<{
  ok: true;
  token: string;
  sheetSynced: boolean;
  sheetWarning?: string;
}> {
  const session = await requireAuthenticatedSession(req);
  const currentPassword = typeof input.currentPassword === 'string' ? input.currentPassword : '';
  const newPassword = validatePasswordPolicy(input.newPassword);

  const store = readStore();
  const idx = store.accounts.findIndex((a) => a.uid === session.uid);
  if (idx < 0) {
    throw new SheetAuthHttpError(404, 'Không tìm thấy hồ sơ tài khoản hiện tại.');
  }

  const acc = store.accounts[idx];
  if (!acc.passwordHash || !verifyPassword(currentPassword, acc.passwordHash)) {
    throw new SheetAuthHttpError(400, 'Mật khẩu hiện tại không đúng. Vui lòng kiểm tra lại.');
  }

  store.accounts[idx] = {
    ...acc,
    passwordHash: hashPassword(newPassword),
    updatedAtIso: new Date().toISOString(),
  };
  writeStore(store);
  const pushRes = await tryPushAccountsToSheet(store);
  const token = signSessionToken(acc.uid, acc.email);
  return {
    ok: true,
    token,
    sheetSynced: pushRes.synced,
    sheetWarning: pushRes.warning,
  };
}

export async function listSheetUsersForAdmin(
  req: RequestLike
): Promise<{
  users: SheetAccountPublicRecord[];
  sheetConnected: boolean;
  lastSyncAtIso: string;
}> {
  await requireAdminSession(req);
  const store = readStore();
  return {
    users: store.accounts.map(toPublicAccountRecord),
    sheetConnected: isSheetConnectorConfigured(toConnectorConfig(store.sheetConfig)),
    lastSyncAtIso: store.sheetConfig.lastSyncAtIso,
  };
}

export async function createAccountByAdmin(
  req: RequestLike,
  input: {
    email: string;
    displayName: string;
    password: string;
    unitId?: string;
    unitName?: string;
    jobTitle?: string;
    roles?: UserRole[];
    role?: UserRole;
    status?: AccountStatus;
    active?: boolean;
    note?: string;
  }
): Promise<{
  user: SheetAccountPublicRecord;
  sheetSynced: boolean;
  sheetWarning?: string;
}> {
  await requireAdminSession(req);
  const email = normalizeAccountIdentifier(input.email ?? '');
  if (!isValidAccountIdentifier(email)) {
    throw new SheetAuthHttpError(
      400,
      'Email hoặc tên đăng nhập không hợp lệ (tối thiểu 3 ký tự, không chứa khoảng trắng).'
    );
  }
  const displayName = (input.displayName ?? '').trim();
  if (!displayName || displayName.length < 2 || displayName.length > 120) {
    throw new SheetAuthHttpError(400, 'Vui lòng nhập họ và tên cán bộ (2–120 ký tự).');
  }
  const password = validatePasswordPolicy(input.password);

  const store = readStore();
  if (store.accounts.some((a) => normalizeAccountIdentifier(a.email) === email)) {
    throw new SheetAuthHttpError(409, 'Email hoặc tên đăng nhập này đã tồn tại.');
  }

  const roles = normalizeUserRoles(input.roles, input.role ?? 'member');
  const status: AccountStatus =
    input.status === 'pending' || input.status === 'locked'
      ? input.status
      : input.active === false
        ? 'locked'
        : 'active';
  const nowIso = new Date().toISOString();

  const created: SheetAccountRecord = {
    uid: `acc_${randomUUID().slice(0, 10)}`,
    email,
    displayName,
    unitId: (input.unitId ?? '').trim().slice(0, 80),
    unitName: (input.unitName ?? '').trim().slice(0, 160),
    jobTitle: (input.jobTitle ?? '').trim().slice(0, 120),
    role: getPrimaryUserRole(roles),
    roles,
    status,
    active: status === 'active',
    passwordHash: hashPassword(password),
    isRootAdmin: false,
    note: (input.note ?? '').trim().slice(0, 200),
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
  };

  store.accounts.push(created);
  writeStore(store);
  const pushRes = await tryPushAccountsToSheet(store);
  return {
    user: toPublicAccountRecord(created),
    sheetSynced: pushRes.synced,
    sheetWarning: pushRes.warning,
  };
}

export async function updateAccountByAdmin(
  req: RequestLike,
  uid: string,
  updates: {
    displayName?: string;
    unitId?: string;
    unitName?: string;
    jobTitle?: string;
    roles?: UserRole[];
    role?: UserRole;
    status?: AccountStatus;
    active?: boolean;
    note?: string;
    newPassword?: string;
  }
): Promise<{
  user: SheetAccountPublicRecord;
  sheetSynced: boolean;
  sheetWarning?: string;
}> {
  const caller = await requireAdminSession(req);
  const store = readStore();
  const idx = store.accounts.findIndex((a) => a.uid === uid);
  if (idx < 0) {
    throw new SheetAuthHttpError(404, 'Không tìm thấy tài khoản cần cập nhật.');
  }

  const existing = store.accounts[idx];
  const nextRoles =
    updates.roles || updates.role
      ? normalizeUserRoles(updates.roles, updates.role ?? existing.role)
      : normalizeUserRoles(existing.roles, existing.role);

  let nextStatus: AccountStatus = existing.status;
  if (updates.status === 'active' || updates.status === 'pending' || updates.status === 'locked') {
    nextStatus = updates.status;
  } else if (typeof updates.active === 'boolean') {
    nextStatus = updates.active ? 'active' : 'locked';
  }
  let nextActive = nextStatus === 'active';

  const nextUnitId =
    updates.unitId !== undefined ? updates.unitId.trim().slice(0, 80) : existing.unitId;
  const nextUnitName =
    updates.unitName !== undefined ? updates.unitName.trim().slice(0, 160) : existing.unitName;

  if (existing.isRootAdmin) {
    if (!nextRoles.includes('admin')) {
      throw new SheetAuthHttpError(
        400,
        'Không thể gỡ vai trò Quản trị viên khỏi tài khoản Quản trị gốc.'
      );
    }
    if (!nextActive) {
      throw new SheetAuthHttpError(
        400,
        'Không thể khóa hoặc vô hiệu hóa tài khoản Quản trị gốc.'
      );
    }
  }

  if (existing.uid === caller.uid) {
    const stillAdmin =
      nextRoles.includes('admin') ||
      (nextRoles.includes('unit_leader') && isPartyOfficeUnit(nextUnitId, nextUnitName));
    if (!stillAdmin) {
      throw new SheetAuthHttpError(
        400,
        'Bạn không thể tự gỡ quyền Quản trị của chính mình.'
      );
    }
    if (!nextActive) {
      throw new SheetAuthHttpError(
        400,
        'Bạn không thể tự khóa tài khoản đang đăng nhập của chính mình.'
      );
    }
  }

  let nextPasswordHash = existing.passwordHash;
  if (updates.newPassword && updates.newPassword.trim()) {
    nextPasswordHash = hashPassword(validatePasswordPolicy(updates.newPassword));
  }

  // Ensure at least one active admin remains
  const remainingAdminCount = store.accounts.filter((a, i) => {
    if (i === idx) {
      return (
        nextActive &&
        (nextRoles.includes('admin') ||
          isPartyOfficeUnitLeader({
            roles: nextRoles,
            unitId: nextUnitId,
            unitName: nextUnitName,
            active: nextActive,
          }))
      );
    }
    return isEffectiveAdminAccount(a);
  }).length;

  if (remainingAdminCount === 0) {
    throw new SheetAuthHttpError(
      400,
      'Hệ thống phải có ít nhất 1 Quản trị viên đang hoạt động.'
    );
  }

  const nextDisplayName =
    updates.displayName !== undefined
      ? updates.displayName.trim().slice(0, 120) || existing.displayName
      : existing.displayName;
  const nextJobTitle =
    updates.jobTitle !== undefined
      ? updates.jobTitle.trim().slice(0, 120)
      : existing.jobTitle;
  const nextNote =
    updates.note !== undefined ? updates.note.trim().slice(0, 200) : existing.note;

  nextActive = nextStatus === 'active';

  const updated: SheetAccountRecord = {
    ...existing,
    displayName: nextDisplayName,
    unitId: nextUnitId,
    unitName: nextUnitName,
    jobTitle: nextJobTitle,
    roles: nextRoles,
    role: getPrimaryUserRole(nextRoles),
    status: nextStatus,
    active: nextActive,
    passwordHash: nextPasswordHash,
    note: nextNote,
    updatedAtIso: new Date().toISOString(),
  };

  store.accounts[idx] = updated;
  writeStore(store);
  const pushRes = await tryPushAccountsToSheet(store);
  return {
    user: toPublicAccountRecord(updated),
    sheetSynced: pushRes.synced,
    sheetWarning: pushRes.warning,
  };
}

export async function deleteAccountByAdmin(
  req: RequestLike,
  uid: string
): Promise<{
  ok: true;
  sheetSynced: boolean;
  sheetWarning?: string;
}> {
  const caller = await requireAdminSession(req);
  const store = readStore();
  const idx = store.accounts.findIndex((a) => a.uid === uid);
  if (idx < 0) {
    throw new SheetAuthHttpError(404, 'Không tìm thấy tài khoản cần xóa.');
  }

  const target = store.accounts[idx];
  if (target.isRootAdmin) {
    throw new SheetAuthHttpError(400, 'Không thể xóa tài khoản Quản trị gốc.');
  }
  if (target.uid === caller.uid) {
    throw new SheetAuthHttpError(400, 'Không thể tự xóa tài khoản đang đăng nhập.');
  }
  if (isEffectiveAdminAccount(target) && countActiveAdmins(store.accounts) <= 1) {
    throw new SheetAuthHttpError(
      400,
      'Không thể xóa Quản trị viên hoạt động cuối cùng của hệ thống.'
    );
  }

  store.accounts.splice(idx, 1);
  writeStore(store);
  const pushRes = await tryPushAccountsToSheet(store);
  return {
    ok: true,
    sheetSynced: pushRes.synced,
    sheetWarning: pushRes.warning,
  };
}

export async function syncAccountsWithGoogleSheet(
  req: RequestLike,
  mode: 'push' | 'pull' | 'merge' = 'merge'
): Promise<{
  ok: true;
  mode: 'push' | 'pull' | 'merge';
  totalAccounts: number;
  added: number;
  updated: number;
  users: SheetAccountPublicRecord[];
  syncedAtIso: string;
}> {
  await requireAdminSession(req);
  const store = readStore();
  const connectorCfg = toConnectorConfig(store.sheetConfig);
  if (!isSheetConnectorConfigured(connectorCfg)) {
    throw new SheetAuthHttpError(
      400,
      'Chưa cấu hình kết nối Google Sheet. Vui lòng thiết lập tại tab Lưu trữ & Kết nối trước.'
    );
  }

  let added = 0;
  let updated = 0;

  if (mode === 'pull' || mode === 'merge') {
    const pullRes = await pullAndMergeAccountsFromSheet(store);
    if (!pullRes.pulled) {
      throw new SheetAuthHttpError(
        502,
        pullRes.warning || 'Không thể đọc danh sách tài khoản từ Google Sheet.'
      );
    }
    added = pullRes.added;
    updated = pullRes.updated;
  }

  if (mode === 'push' || mode === 'merge') {
    const pushRes = await tryPushAccountsToSheet(store);
    if (!pushRes.synced) {
      throw new SheetAuthHttpError(
        502,
        pushRes.warning || 'Không thể ghi danh sách tài khoản lên Google Sheet.'
      );
    }
  }

  return {
    ok: true,
    mode,
    totalAccounts: store.accounts.length,
    added,
    updated,
    users: store.accounts.map(toPublicAccountRecord),
    syncedAtIso: store.sheetConfig.lastSyncAtIso || new Date().toISOString(),
  };
}

export async function listDirectoryForAuthenticatedUser(
  req: RequestLike
): Promise<UnitDirectoryRecord[]> {
  await requireAuthenticatedSession(req);
  const store = readStore();
  return store.accounts.map((acc) => {
    const roles = normalizeUserRoles(acc.roles, acc.role);
    return {
      uid: acc.uid,
      displayName: acc.displayName,
      unitId: acc.unitId,
      unitName: acc.unitName,
      jobTitle: acc.jobTitle,
      role: getPrimaryUserRole(roles),
      roles,
      active: acc.status === 'active' && acc.active !== false,
      updatedAtIso: acc.updatedAtIso,
    };
  });
}

export async function getSheetBackendConfigForAdmin(
  req: RequestLike
): Promise<SafeSheetBackendConfig> {
  await requireAdminSession(req);
  const store = readStore();
  return sanitizeSheetBackendConfig(store.sheetConfig);
}

function buildEffectiveSheetConfigFromDraft(
  base: StoredSheetBackendConfig,
  draft?: Partial<{
    mode: SheetConnectorMode;
    appsScriptUrl: string;
    appsScriptSecret: string;
    clearAppsScriptSecret: boolean;
    spreadsheetId: string;
    spreadsheetTitle: string;
    serviceAccountJson: string;
    clearServiceAccountJson: boolean;
    accountsSheetName: string;
    unitsSheetName: string;
    tasksSheetName: string;
    targetsSheetName: string;
    logsSheetName: string;
  }>
): StoredSheetBackendConfig {
  if (!draft) return { ...base };
  const mode: SheetConnectorMode =
    draft.mode === 'apps_script' ||
    draft.mode === 'service_account' ||
    draft.mode === 'none'
      ? draft.mode
      : base.mode;
  const appsScriptUrl =
    draft.appsScriptUrl !== undefined
      ? draft.appsScriptUrl.trim()
      : base.appsScriptUrl;
  const appsScriptSecret = draft.clearAppsScriptSecret
    ? ''
    : draft.appsScriptSecret !== undefined && draft.appsScriptSecret.trim()
      ? draft.appsScriptSecret.trim()
      : base.appsScriptSecret;
  const spreadsheetId =
    draft.spreadsheetId !== undefined
      ? extractSpreadsheetId(draft.spreadsheetId)
      : base.spreadsheetId;
  const serviceAccountJson = draft.clearServiceAccountJson
    ? ''
    : draft.serviceAccountJson !== undefined && draft.serviceAccountJson.trim()
      ? draft.serviceAccountJson.trim()
      : base.serviceAccountJson;

  return {
    ...base,
    mode,
    appsScriptUrl,
    appsScriptSecret,
    spreadsheetId,
    spreadsheetTitle:
      draft.spreadsheetTitle !== undefined
        ? draft.spreadsheetTitle.trim()
        : base.spreadsheetTitle,
    serviceAccountJson,
    accountsSheetName:
      (draft.accountsSheetName ?? base.accountsSheetName).trim() ||
      DEFAULT_ACCOUNTS_SHEET_NAME,
    unitsSheetName:
      (draft.unitsSheetName ?? base.unitsSheetName).trim() ||
      DEFAULT_UNITS_SHEET_NAME,
    tasksSheetName:
      (draft.tasksSheetName ?? base.tasksSheetName).trim() || 'Nhiem_vu',
    targetsSheetName:
      (draft.targetsSheetName ?? base.targetsSheetName).trim() || 'Chi_tieu',
    logsSheetName:
      (draft.logsSheetName ?? base.logsSheetName).trim() || 'Nhat_ky',
  };
}

export function isCentralStorageConfigLocked(): boolean {
  try {
    const centralStorePath = path.join(getDataDir(), 'central-storage-store.json');
    if (!fs.existsSync(centralStorePath)) return false;
    const raw = fs.readFileSync(centralStorePath, 'utf8');
    const parsed = JSON.parse(raw) as { configLocked?: unknown };
    return Boolean(parsed?.configLocked);
  } catch {
    return false;
  }
}

export async function saveSheetBackendConfigForAdmin(
  req: RequestLike,
  input: Parameters<typeof buildEffectiveSheetConfigFromDraft>[1]
): Promise<SafeSheetBackendConfig> {
  await requireAdminSession(req);
  if (isCentralStorageConfigLocked()) {
    throw new SheetAuthHttpError(
      409,
      'Cấu hình lưu trữ đang được khóa bảo vệ. Vui lòng bấm "Mở khóa để chỉnh sửa" trước khi thay đổi kết nối Google Sheets.'
    );
  }
  const store = readStore();
  const next = buildEffectiveSheetConfigFromDraft(store.sheetConfig, input);

  if (next.mode === 'apps_script' && next.appsScriptUrl && !isValidAppsScriptWebAppUrl(next.appsScriptUrl)) {
    throw new SheetAuthHttpError(
      400,
      'URL Apps Script Web App không hợp lệ. Phải bắt đầu bằng https://script.google.com/ hoặc https://script.googleusercontent.com/.'
    );
  }
  if (next.mode === 'service_account' && next.serviceAccountJson) {
    // Validate JSON syntax before saving
    try {
      const parsed = JSON.parse(next.serviceAccountJson) as {
        client_email?: unknown;
        private_key?: unknown;
      };
      if (
        typeof parsed.client_email !== 'string' ||
        typeof parsed.private_key !== 'string'
      ) {
        throw new Error('missing');
      }
    } catch {
      throw new SheetAuthHttpError(
        400,
        'Service Account JSON không hợp lệ (cần có client_email và private_key).'
      );
    }
  }

  clearServiceAccountTokenCache();
  store.sheetConfig = next;
  writeStore(store);
  return sanitizeSheetBackendConfig(next);
}

export async function testSheetBackendConnectionForAdmin(
  req: RequestLike,
  draft?: Parameters<typeof buildEffectiveSheetConfigFromDraft>[1]
): Promise<SheetConnectionTestReport & { config: SafeSheetBackendConfig }> {
  await requireAdminSession(req);
  const store = readStore();
  const effective = buildEffectiveSheetConfigFromDraft(store.sheetConfig, draft);
  try {
    const report = await testGoogleSheetConnection(toConnectorConfig(effective));
    store.sheetConfig = {
      ...effective,
      spreadsheetTitle: report.spreadsheetTitle || effective.spreadsheetTitle,
      spreadsheetId: report.spreadsheetId || effective.spreadsheetId,
      lastError: '',
    };
    writeStore(store);
    return {
      ...report,
      config: sanitizeSheetBackendConfig(store.sheetConfig),
    };
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Không thể kiểm tra kết nối Google Sheet.';
    store.sheetConfig.lastError = msg;
    writeStore(store);
    if (err instanceof SheetConnectorHttpError) {
      throw new SheetAuthHttpError(err.statusCode, err.message);
    }
    throw err;
  }
}

export async function syncWorkspaceToGoogleSheetForAdmin(
  req: RequestLike,
  dataset: WorkspaceDataset
): Promise<{
  ok: true;
  counts: {
    accounts: number;
    units: number;
    tasks: number;
    targets: number;
    logs: number;
  };
  syncedAtIso: string;
}> {
  await requireAdminSession(req);
  const store = readStore();
  const connectorCfg = toConnectorConfig(store.sheetConfig);
  if (!isSheetConnectorConfigured(connectorCfg)) {
    throw new SheetAuthHttpError(
      400,
      'Chưa cấu hình kết nối Google Sheet trên máy chủ.'
    );
  }

  const { unitRows, taskRows, targetRows, logRows } =
    encodeWorkspaceToGoogleSheets(dataset);
  const accountRows = encodeAccountsToSheetRows(store.accounts);

  try {
    await writeGoogleSheetTabsBatch(connectorCfg, {
      [connectorCfg.accountsSheetName]: accountRows,
      [connectorCfg.unitsSheetName]: unitRows,
      [connectorCfg.tasksSheetName]: taskRows,
      [connectorCfg.targetsSheetName]: targetRows,
      [connectorCfg.logsSheetName]: logRows,
    });
    const nowIso = new Date().toISOString();
    store.sheetConfig.lastSyncAtIso = nowIso;
    store.sheetConfig.lastError = '';
    writeStore(store);
    return {
      ok: true,
      counts: {
        accounts: store.accounts.length,
        units: dataset.units.length,
        tasks: dataset.tasks.length,
        targets: dataset.targets.length,
        logs: dataset.logs.length,
      },
      syncedAtIso: nowIso,
    };
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Không thể đồng bộ dữ liệu lên Google Sheet.';
    store.sheetConfig.lastError = msg;
    writeStore(store);
    if (err instanceof SheetConnectorHttpError) {
      throw new SheetAuthHttpError(err.statusCode, err.message);
    }
    throw err;
  }
}

export async function readWorkspaceFromGoogleSheetForAdmin(
  req: RequestLike
): Promise<WorkspaceDataset & { accountsCount: number; pulledAtIso: string }> {
  await requireAdminSession(req);
  const store = readStore();
  const connectorCfg = toConnectorConfig(store.sheetConfig);
  if (!isSheetConnectorConfigured(connectorCfg)) {
    throw new SheetAuthHttpError(
      400,
      'Chưa cấu hình kết nối Google Sheet trên máy chủ.'
    );
  }

  try {
    const tabsData = await readGoogleSheetTabsBatch(connectorCfg, [
      connectorCfg.accountsSheetName,
      connectorCfg.unitsSheetName,
      connectorCfg.tasksSheetName,
      connectorCfg.targetsSheetName,
      connectorCfg.logsSheetName,
    ]);

    const accountRows = tabsData[connectorCfg.accountsSheetName] ?? [];
    if (accountRows.length > 1) {
      await pullAndMergeAccountsFromSheet(store);
    }

    const dataset = decodeWorkspaceFromGoogleSheets({
      unitRows: tabsData[connectorCfg.unitsSheetName] ?? [],
      taskRows: tabsData[connectorCfg.tasksSheetName] ?? [],
      targetRows: tabsData[connectorCfg.targetsSheetName] ?? [],
      logRows: tabsData[connectorCfg.logsSheetName] ?? [],
    });

    const nowIso = new Date().toISOString();
    store.sheetConfig.lastSyncAtIso = nowIso;
    store.sheetConfig.lastError = '';
    writeStore(store);

    return {
      ...dataset,
      accountsCount: store.accounts.length,
      pulledAtIso: nowIso,
    };
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Không thể đọc dữ liệu từ Google Sheet.';
    store.sheetConfig.lastError = msg;
    writeStore(store);
    if (err instanceof SheetConnectorHttpError) {
      throw new SheetAuthHttpError(err.statusCode, err.message);
    }
    throw err;
  }
}

function readWorkspaceSnapshotFile(): WorkspaceSnapshotFile | null {
  const filePath = getWorkspaceFilePath();
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as WorkspaceSnapshotFile;
  } catch {
    return null;
  }
}

export function getPublicWorkspaceSummary(): {
  units: UnitConfig[];
  tasks: TaskItem[];
  targets: TargetItem[];
  heroDisplayConfig?: HeroDisplayConfig;
  heroCustomSlides?: HeroCustomSlideRecord[];
  updatedAtIso: string;
} {
  const snap = readWorkspaceSnapshotFile();
  if (!snap) {
    return {
      units: [],
      tasks: [],
      targets: [],
      updatedAtIso: '',
    };
  }
  return {
    units: Array.isArray(snap.units) ? snap.units : [],
    tasks: Array.isArray(snap.tasks)
      ? snap.tasks.map((t) => ({ ...t, assigneeUid: '' }))
      : [],
    targets: Array.isArray(snap.targets) ? snap.targets : [],
    heroDisplayConfig: snap.heroDisplayConfig,
    heroCustomSlides: Array.isArray(snap.heroCustomSlides)
      ? snap.heroCustomSlides
      : undefined,
    updatedAtIso: snap.updatedAtIso || '',
  };
}

export async function getAuthenticatedWorkspaceSnapshot(
  req: RequestLike
): Promise<WorkspaceSnapshotFile> {
  await requireAuthenticatedSession(req);
  const snap = readWorkspaceSnapshotFile();
  if (!snap) {
    return {
      units: [],
      tasks: [],
      targets: [],
      logs: [],
      updatedAtIso: '',
    };
  }
  return snap;
}

export async function saveWorkspaceSnapshotForAuthenticatedUser(
  req: RequestLike,
  payload: Partial<WorkspaceSnapshotFile>
): Promise<{ ok: true; updatedAtIso: string }> {
  await requireAuthenticatedSession(req);
  const existing = readWorkspaceSnapshotFile();
  const next: WorkspaceSnapshotFile = {
    units: Array.isArray(payload.units)
      ? payload.units
      : existing?.units ?? [],
    tasks: Array.isArray(payload.tasks)
      ? payload.tasks
      : existing?.tasks ?? [],
    targets: Array.isArray(payload.targets)
      ? payload.targets
      : existing?.targets ?? [],
    logs: Array.isArray(payload.logs)
      ? payload.logs.slice(0, 500)
      : existing?.logs ?? [],
    heroDisplayConfig:
      payload.heroDisplayConfig ?? existing?.heroDisplayConfig,
    heroCustomSlides: Array.isArray(payload.heroCustomSlides)
      ? payload.heroCustomSlides
      : existing?.heroCustomSlides,
    updatedAtIso: new Date().toISOString(),
  };

  const dir = ensureDataDir();
  const filePath = path.join(dir, 'workspace-snapshot.json');
  const tmpPath = `${filePath}.${randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(tmpPath, filePath);

  return { ok: true, updatedAtIso: next.updatedAtIso };
}

export function getCentralAuthBridgeData(): {
  dataDir: string;
  connectorConfig: SheetConnectorConfig;
  safeSheetConfig: SafeSheetBackendConfig;
  accounts: SheetAccountPublicRecord[];
  workspace: WorkspaceSnapshotFile;
} {
  const store = readStore();
  const snap = readWorkspaceSnapshotFile();
  return {
    dataDir: getDataDir(),
    connectorConfig: toConnectorConfig(store.sheetConfig),
    safeSheetConfig: sanitizeSheetBackendConfig(store.sheetConfig),
    accounts: store.accounts.map(toPublicAccountRecord),
    workspace: snap ?? {
      units: [],
      tasks: [],
      targets: [],
      logs: [],
      updatedAtIso: '',
    },
  };
}

export function updateSheetConnectorFromCentral(updates: Partial<{
  mode: SheetConnectorMode;
  appsScriptUrl: string;
  appsScriptSecret: string;
  clearAppsScriptSecret: boolean;
  spreadsheetId: string;
  spreadsheetTitle: string;
  serviceAccountJson: string;
  clearServiceAccountJson: boolean;
  lastSyncAtIso: string;
  lastError: string;
}>): SafeSheetBackendConfig {
  const store = readStore();
  const next = buildEffectiveSheetConfigFromDraft(store.sheetConfig, updates);
  if (updates.lastSyncAtIso !== undefined) next.lastSyncAtIso = updates.lastSyncAtIso;
  if (updates.lastError !== undefined) next.lastError = updates.lastError;
  clearServiceAccountTokenCache();
  store.sheetConfig = next;
  writeStore(store);
  return sanitizeSheetBackendConfig(next);
}

export function restoreWorkspaceSnapshotFromCentral(
  snap: Partial<WorkspaceSnapshotFile>
): WorkspaceSnapshotFile {
  const existing = readWorkspaceSnapshotFile();
  const next: WorkspaceSnapshotFile = {
    units: Array.isArray(snap.units) ? snap.units : existing?.units ?? [],
    tasks: Array.isArray(snap.tasks) ? snap.tasks : existing?.tasks ?? [],
    targets: Array.isArray(snap.targets) ? snap.targets : existing?.targets ?? [],
    logs: Array.isArray(snap.logs) ? snap.logs : existing?.logs ?? [],
    heroDisplayConfig: snap.heroDisplayConfig ?? existing?.heroDisplayConfig,
    heroCustomSlides: snap.heroCustomSlides ?? existing?.heroCustomSlides,
    updatedAtIso: new Date().toISOString(),
  };
  const dir = ensureDataDir();
  const filePath = path.join(dir, 'workspace-snapshot.json');
  const tmpPath = `${filePath}.${randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(tmpPath, filePath);
  return next;
}

