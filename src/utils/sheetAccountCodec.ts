import type { UserRole } from '../types/domain.ts';
import {
  getPrimaryUserRole,
  normalizeUserRoles,
} from './permissions.ts';

export type AccountStatus = 'active' | 'pending' | 'locked';

export interface SheetAccountRecord {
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
  passwordHash: string;
  isRootAdmin: boolean;
  note: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface AuthAccountSession {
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
  providerId: string;
  isRootAdmin: boolean;
  createdAtIso: string;
  updatedAtIso: string;
}

export const DEFAULT_ACCOUNTS_SHEET_NAME = 'Tai_khoan';

export const TAI_KHOAN_HEADERS: readonly string[] = [
  'Email',
  'Họ và tên',
  'Đơn vị',
  'Mã ĐV',
  'Chức danh',
  'Vai trò',
  'Trạng thái',
  'Mã băm mật khẩu (scrypt)',
  'UID',
  'Ngày tạo',
  'Cập nhật lần cuối',
  'Ghi chú',
];

const ROLE_TO_VIETNAMESE_CELL: Record<UserRole, string> = {
  admin: 'Quản trị viên',
  leader: 'Lãnh đạo Đảng ủy',
  unit_leader: 'Lãnh đạo đơn vị',
  member: 'Chuyên viên',
};

const IDENTIFIER_REGEX = /^[a-z0-9._@-]{3,120}$/;
const APPS_SCRIPT_ALLOWED_HOSTS = new Set([
  'script.google.com',
  'script.googleusercontent.com',
]);

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

export function normalizeAccountIdentifier(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidAccountIdentifier(raw: string): boolean {
  const clean = normalizeAccountIdentifier(raw);
  if (!clean || clean.length < 3 || clean.length > 120) return false;
  if (clean.includes('..') || clean.startsWith('.') || clean.endsWith('.')) return false;
  if (clean.includes('@')) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean);
  }
  return IDENTIFIER_REGEX.test(clean);
}

export function isValidAppsScriptWebAppUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.port && parsed.port !== '443') return false;
    const host = parsed.hostname.toLowerCase();
    return APPS_SCRIPT_ALLOWED_HOSTS.has(host);
  } catch {
    return false;
  }
}

export function extractSpreadsheetId(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (match && match[1]) {
    return match[1].slice(0, 160);
  }
  return trimmed.slice(0, 160);
}

export function parseRolesCell(raw: unknown): UserRole[] {
  const text = cellToString(raw);
  if (!text) return ['member'];

  const tokens = text
    .split(/[,;|·/\n]+/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);

  const picked: UserRole[] = [];

  for (const token of tokens) {
    if (
      token === 'admin' ||
      token.includes('quản trị') ||
      token.includes('quan tri')
    ) {
      picked.push('admin');
      continue;
    }
    if (
      token === 'unit_leader' ||
      token.includes('lãnh đạo đơn vị') ||
      token.includes('lanh dao don vi') ||
      token.includes('lđ đơn vị') ||
      token.includes('trưởng đơn vị') ||
      token.includes('bí thư chi bộ') ||
      token.includes('lđ vp')
    ) {
      picked.push('unit_leader');
      continue;
    }
    if (
      token === 'leader' ||
      token.includes('lãnh đạo đảng ủy') ||
      token.includes('lanh dao dang uy') ||
      token.includes('thường trực') ||
      token.includes('lđ đảng ủy') ||
      token.includes('lãnh đạo')
    ) {
      picked.push('leader');
      continue;
    }
    if (
      token === 'member' ||
      token.includes('chuyên viên') ||
      token.includes('chuyen vien') ||
      token.includes('cán bộ')
    ) {
      picked.push('member');
    }
  }

  return normalizeUserRoles(picked, 'member');
}

export function formatRolesCell(roles: readonly UserRole[], fallbackRole?: UserRole): string {
  const normalized = normalizeUserRoles(roles, fallbackRole);
  return normalized.map((r) => ROLE_TO_VIETNAMESE_CELL[r]).join(', ');
}

export function parseAccountStatusCell(raw: unknown): {
  status: AccountStatus;
  active: boolean;
} {
  const text = cellToString(raw).toLowerCase();
  if (!text) {
    return { status: 'pending', active: false };
  }
  if (
    text === 'locked' ||
    text === 'false' ||
    text === '0' ||
    text.includes('khóa') ||
    text.includes('khoa') ||
    text.includes('vô hiệu') ||
    text.includes('từ chối') ||
    text.includes('ngưng')
  ) {
    return { status: 'locked', active: false };
  }
  if (
    text === 'pending' ||
    text.includes('chờ') ||
    text.includes('cho ') ||
    text.includes('mới đăng ký')
  ) {
    return { status: 'pending', active: false };
  }
  if (
    text === 'active' ||
    text === 'true' ||
    text === '1' ||
    text.includes('hoạt động') ||
    text.includes('hoat dong') ||
    text.includes('đã duyệt') ||
    text.includes('cho phép')
  ) {
    return { status: 'active', active: true };
  }
  return { status: 'pending', active: false };
}

export function formatAccountStatusCell(status: AccountStatus): string {
  if (status === 'active') return 'Hoạt động';
  if (status === 'locked') return 'Tạm khóa';
  return 'Chờ cấp quyền';
}

export function toPublicAuthSession(
  record: SheetAccountRecord,
  providerId = 'google_sheet'
): AuthAccountSession {
  const normalizedRoles = normalizeUserRoles(record.roles, record.role);
  const active = record.status === 'active' && record.active !== false;
  return {
    uid: record.uid,
    email: record.email,
    displayName: record.displayName,
    unitId: record.unitId,
    unitName: record.unitName,
    jobTitle: record.jobTitle,
    role: getPrimaryUserRole(normalizedRoles),
    roles: normalizedRoles,
    status: active ? 'active' : record.status === 'locked' ? 'locked' : 'pending',
    active,
    providerId,
    isRootAdmin: Boolean(record.isRootAdmin),
    createdAtIso: record.createdAtIso,
    updatedAtIso: record.updatedAtIso,
  };
}

export function encodeAccountsToSheetRows(accounts: readonly SheetAccountRecord[]): string[][] {
  const rows: string[][] = [[...TAI_KHOAN_HEADERS]];
  for (const acc of accounts) {
    const roles = normalizeUserRoles(acc.roles, acc.role);
    const status: AccountStatus =
      acc.status === 'locked'
        ? 'locked'
        : acc.status === 'active' && acc.active !== false
          ? 'active'
          : 'pending';
    rows.push([
      acc.email,
      acc.displayName,
      acc.unitName,
      acc.unitId,
      acc.jobTitle,
      formatRolesCell(roles, acc.role),
      formatAccountStatusCell(status),
      acc.passwordHash || '',
      acc.uid,
      acc.createdAtIso,
      acc.updatedAtIso,
      acc.isRootAdmin ? (acc.note ? `${acc.note}` : 'Quản trị gốc') : acc.note || '',
    ]);
  }
  return rows;
}

function makeHeaderIndex(headerRow: unknown[]): Map<string, number> {
  const map = new Map<string, number>();
  headerRow.forEach((cell, idx) => {
    const key = cellToString(cell).toLowerCase();
    if (key) map.set(key, idx);
  });
  return map;
}

function getCol(
  row: unknown[],
  headerIndex: Map<string, number>,
  aliases: string[],
  fallbackIdx: number
): unknown {
  for (const alias of aliases) {
    const idx = headerIndex.get(alias.toLowerCase());
    if (idx !== undefined && idx < row.length) {
      return row[idx];
    }
  }
  return fallbackIdx < row.length ? row[fallbackIdx] : '';
}

export function decodeAccountsFromSheetRows(
  rows: unknown[][],
  existingAccounts: readonly SheetAccountRecord[] = []
): SheetAccountRecord[] {
  if (!Array.isArray(rows) || rows.length <= 1) {
    return [];
  }

  const byUid = new Map<string, SheetAccountRecord>();
  const byEmail = new Map<string, SheetAccountRecord>();
  for (const acc of existingAccounts) {
    if (acc.uid) byUid.set(acc.uid, acc);
    if (acc.email) byEmail.set(normalizeAccountIdentifier(acc.email), acc);
  }

  const headerIndex = makeHeaderIndex(rows[0] || []);
  const nowIso = new Date().toISOString();
  const decoded: SheetAccountRecord[] = [];
  const seenEmails = new Set<string>();

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (!Array.isArray(row)) continue;

    const rawEmail = cellToString(
      getCol(row, headerIndex, ['Email', 'Tài khoản', 'Tên đăng nhập', 'email'], 0)
    );
    const email = normalizeAccountIdentifier(rawEmail);
    if (!email || !isValidAccountIdentifier(email) || seenEmails.has(email)) {
      continue;
    }
    seenEmails.add(email);

    const rawUid = cellToString(getCol(row, headerIndex, ['UID', 'uid', 'ID'], 8));
    const existing = (rawUid ? byUid.get(rawUid) : undefined) ?? byEmail.get(email);

    const displayName =
      cellToString(getCol(row, headerIndex, ['Họ và tên', 'Họ tên', 'displayName'], 1)) ||
      existing?.displayName ||
      email;
    const unitName = cellToString(getCol(row, headerIndex, ['Đơn vị', 'unitName'], 2));
    const unitId = cellToString(getCol(row, headerIndex, ['Mã ĐV', 'unitId'], 3));
    const jobTitle = cellToString(getCol(row, headerIndex, ['Chức danh', 'jobTitle'], 4));
    const roles = parseRolesCell(getCol(row, headerIndex, ['Vai trò', 'roles', 'role'], 5));
    const statusParsed = parseAccountStatusCell(
      getCol(row, headerIndex, ['Trạng thái', 'status', 'active'], 6)
    );
    const sheetHash = cellToString(
      getCol(row, headerIndex, ['Mã băm mật khẩu (scrypt)', 'passwordHash', 'Mật khẩu'], 7)
    );
    const passwordHash =
      sheetHash.startsWith('scrypt$') && sheetHash.length > 30
        ? sheetHash
        : existing?.passwordHash || '';
    const createdAtIso =
      cellToString(getCol(row, headerIndex, ['Ngày tạo', 'createdAtIso'], 9)) ||
      existing?.createdAtIso ||
      nowIso;
    const updatedAtIso =
      cellToString(getCol(row, headerIndex, ['Cập nhật lần cuối', 'updatedAtIso'], 10)) ||
      existing?.updatedAtIso ||
      nowIso;
    const note = cellToString(getCol(row, headerIndex, ['Ghi chú', 'note'], 11));
    const isRootAdmin =
      Boolean(existing?.isRootAdmin) ||
      note.toLowerCase().includes('quản trị gốc');

    const finalRoles = isRootAdmin ? normalizeUserRoles(['admin', ...roles], 'admin') : roles;
    const finalStatus: AccountStatus = isRootAdmin ? 'active' : statusParsed.status;
    const finalActive = isRootAdmin ? true : statusParsed.active;

    decoded.push({
      uid: rawUid || existing?.uid || `acc_${email.replace(/[^a-z0-9]/g, '_').slice(0, 48)}`,
      email,
      displayName,
      unitId,
      unitName,
      jobTitle,
      role: getPrimaryUserRole(finalRoles),
      roles: finalRoles,
      status: finalStatus,
      active: finalActive,
      passwordHash,
      isRootAdmin,
      note,
      createdAtIso,
      updatedAtIso,
    });
  }

  return decoded;
}
