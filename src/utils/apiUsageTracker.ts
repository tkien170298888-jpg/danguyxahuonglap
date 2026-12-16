import { BROWSER_LOCAL_STORAGE_KEYS } from '../constants/storageKeys.ts';

export const FIRESTORE_DAILY_CAPS = {
  readUnits: 50_000,
  writeUnits: 40_000,
  realtimeUnits: 50_000,
} as const;

export const ENTERPRISE_READ_UNIT_BYTES = 4096; // 4 KiB per Firestore Enterprise read/realtime unit
export const ENTERPRISE_WRITE_UNIT_BYTES = 1024; // 1 KiB per Firestore Enterprise write unit

export type QuotaHealthLevel = 'normal' | 'watch' | 'critical';

export interface ActiveFirestoreListenerInfo {
  id: string;
  collection: string;
  scope: string;
  queryLimit: number | null;
  startedAtIso: string;
  snapshotEvents: number;
  lastDocCount: number;
  lastEstimatedBytes: number;
}

export interface ClientRecentApiEvent {
  id: string;
  atIso: string;
  service: 'firestore' | 'drive' | 'sheets';
  action: string;
  detail: string;
  unitsLabel: string;
  status: 'ok' | 'error';
}

export interface ClientDailyUsageState {
  quotaDateKey: string;
  firestore: {
    getCalls: number;
    snapshotEvents: number;
    docsRead: number;
    estimatedReadUnits: number;
    realtimeUpdateUnits: number;
    writeCalls: number;
    deleteCalls: number;
    batchCommits: number;
    estimatedWriteUnits: number;
    errorCount: number;
    lastEventAtIso: string | null;
  };
  drive: {
    folderVerifyCalls: number;
    folderVerifyCacheHits: number;
    documentUploads: number;
    backupUploads: number;
    totalBytesUploaded: number;
    errorCount: number;
    lastCallAtIso: string | null;
  };
  sheets: {
    inspectCalls: number;
    createCalls: number;
    syncCalls: number;
    totalRowsSynced: number;
    errorCount: number;
    lastCallAtIso: string | null;
  };
  recentEvents: ClientRecentApiEvent[];
}

export interface ClientApiUsageSnapshot extends ClientDailyUsageState {
  activeListeners: ActiveFirestoreListenerInfo[];
  caps: typeof FIRESTORE_DAILY_CAPS;
}

const STORAGE_KEY = BROWSER_LOCAL_STORAGE_KEYS.clientApiUsage;
const MAX_RECENT_CLIENT_EVENTS = 25;

export function getPacificQuotaDateKey(date: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback to UTC ISO date if Intl timeZone is unavailable
  }
  return date.toISOString().slice(0, 10);
}

export function estimatePayloadBytes(value: unknown): number {
  if (value === null || value === undefined) return 64;
  if (typeof value === 'number') return Math.max(0, Math.round(value));
  if (typeof value === 'string') return value.length * 2;
  try {
    return JSON.stringify(value).length;
  } catch {
    return 512;
  }
}

export function estimateEnterpriseReadUnits(docCount: number, estimatedBytes = 0): number {
  const safeDocs = Math.max(0, Math.floor(docCount));
  const safeBytes = Math.max(0, Math.floor(estimatedBytes));
  if (safeDocs === 0 && safeBytes === 0) return 1; // Minimum 1 read unit per query/get
  const byBytes = safeBytes > 0 ? Math.ceil(safeBytes / ENTERPRISE_READ_UNIT_BYTES) : 0;
  return Math.max(1, safeDocs, byBytes);
}

export function estimateEnterpriseWriteUnits(docCount: number, estimatedBytes = 0): number {
  const safeDocs = Math.max(1, Math.floor(docCount));
  const safeBytes = Math.max(0, Math.floor(estimatedBytes));
  const byBytes = safeBytes > 0 ? Math.ceil(safeBytes / ENTERPRISE_WRITE_UNIT_BYTES) : 0;
  return Math.max(safeDocs, byBytes);
}

export function getQuotaStatusLevel(used: number, cap: number): {
  percent: number;
  level: QuotaHealthLevel;
  label: string;
} {
  if (cap <= 0) {
    return { percent: 0, level: 'normal', label: 'Bình thường' };
  }
  const rawPct = (Math.max(0, used) / cap) * 100;
  const percent = Math.min(100, Math.round(rawPct * 10) / 10);
  if (rawPct >= 85) {
    return { percent, level: 'critical', label: 'Gần chạm ngưỡng' };
  }
  if (rawPct >= 65) {
    return { percent, level: 'watch', label: 'Cần theo dõi' };
  }
  return { percent, level: 'normal', label: 'Bình thường' };
}

function createEmptyDailyState(quotaDateKey: string): ClientDailyUsageState {
  return {
    quotaDateKey,
    firestore: {
      getCalls: 0,
      snapshotEvents: 0,
      docsRead: 0,
      estimatedReadUnits: 0,
      realtimeUpdateUnits: 0,
      writeCalls: 0,
      deleteCalls: 0,
      batchCommits: 0,
      estimatedWriteUnits: 0,
      errorCount: 0,
      lastEventAtIso: null,
    },
    drive: {
      folderVerifyCalls: 0,
      folderVerifyCacheHits: 0,
      documentUploads: 0,
      backupUploads: 0,
      totalBytesUploaded: 0,
      errorCount: 0,
      lastCallAtIso: null,
    },
    sheets: {
      inspectCalls: 0,
      createCalls: 0,
      syncCalls: 0,
      totalRowsSynced: 0,
      errorCount: 0,
      lastCallAtIso: null,
    },
    recentEvents: [],
  };
}

function loadInitialState(): ClientDailyUsageState {
  const todayKey = getPacificQuotaDateKey();
  if (typeof window === 'undefined' || !window.localStorage) {
    return createEmptyDailyState(todayKey);
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyDailyState(todayKey);
    const parsed = JSON.parse(raw) as Partial<ClientDailyUsageState>;
    if (!parsed || parsed.quotaDateKey !== todayKey) {
      return createEmptyDailyState(todayKey);
    }
    const base = createEmptyDailyState(todayKey);
    return {
      quotaDateKey: todayKey,
      firestore: { ...base.firestore, ...(parsed.firestore ?? {}) },
      drive: { ...base.drive, ...(parsed.drive ?? {}) },
      sheets: { ...base.sheets, ...(parsed.sheets ?? {}) },
      recentEvents: Array.isArray(parsed.recentEvents)
        ? parsed.recentEvents.slice(0, MAX_RECENT_CLIENT_EVENTS)
        : [],
    };
  } catch {
    return createEmptyDailyState(todayKey);
  }
}

let dailyState: ClientDailyUsageState = loadInitialState();
const activeListeners = new Map<string, ActiveFirestoreListenerInfo>();
const subscribers = new Set<() => void>();
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let listenerSeq = 0;

function ensureTodayState(): void {
  const todayKey = getPacificQuotaDateKey();
  if (dailyState.quotaDateKey !== todayKey) {
    dailyState = createEmptyDailyState(todayKey);
  }
}

function schedulePersist(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(dailyState));
    } catch {
      // Ignore storage quota errors
    }
  }, 400);
}

function notifySubscribers(): void {
  schedulePersist();
  for (const cb of subscribers) {
    try {
      cb();
    } catch {
      // Ignore subscriber error
    }
  }
}

function pushRecentEvent(event: Omit<ClientRecentApiEvent, 'id'>): void {
  const id = `cli_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  dailyState.recentEvents.unshift({ id, ...event });
  if (dailyState.recentEvents.length > MAX_RECENT_CLIENT_EVENTS) {
    dailyState.recentEvents.length = MAX_RECENT_CLIENT_EVENTS;
  }
}

export function subscribeClientApiUsage(listener: () => void): () => void {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}

export function getClientApiUsageSnapshot(): ClientApiUsageSnapshot {
  ensureTodayState();
  return {
    quotaDateKey: dailyState.quotaDateKey,
    firestore: { ...dailyState.firestore },
    drive: { ...dailyState.drive },
    sheets: { ...dailyState.sheets },
    recentEvents: [...dailyState.recentEvents],
    activeListeners: Array.from(activeListeners.values()).map((item) => ({ ...item })),
    caps: FIRESTORE_DAILY_CAPS,
  };
}

export function resetClientApiUsage(): void {
  dailyState = createEmptyDailyState(getPacificQuotaDateKey());
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(dailyState));
    } catch {
      // Ignore
    }
  }
  notifySubscribers();
}

export function registerFirestoreListener(params: {
  collection: string;
  scope: string;
  queryLimit: number | null;
}): {
  onSnapshotData: (docCount: number, estimatedBytes?: number) => void;
  onSnapshotError: (detail?: string) => void;
  unregister: () => void;
} {
  listenerSeq += 1;
  const id = `lsn_${listenerSeq}_${params.collection}`;
  const info: ActiveFirestoreListenerInfo = {
    id,
    collection: params.collection,
    scope: params.scope,
    queryLimit: params.queryLimit,
    startedAtIso: new Date().toISOString(),
    snapshotEvents: 0,
    lastDocCount: 0,
    lastEstimatedBytes: 0,
  };
  activeListeners.set(id, info);
  notifySubscribers();

  return {
    onSnapshotData(docCount: number, estimatedBytes = docCount * 768) {
      ensureTodayState();
      const nowIso = new Date().toISOString();
      const isInitial = info.snapshotEvents === 0;
      info.snapshotEvents += 1;
      info.lastDocCount = Math.max(0, docCount);
      info.lastEstimatedBytes = Math.max(0, estimatedBytes);

      const units = estimateEnterpriseReadUnits(docCount, estimatedBytes);
      dailyState.firestore.snapshotEvents += 1;
      dailyState.firestore.docsRead += Math.max(0, docCount);
      dailyState.firestore.lastEventAtIso = nowIso;

      if (isInitial) {
        dailyState.firestore.estimatedReadUnits += units;
        pushRecentEvent({
          atIso: nowIso,
          service: 'firestore',
          action: `Lắng nghe ${params.collection}`,
          detail: `Nạp ban đầu ${docCount} tài liệu (${params.scope})`,
          unitsLabel: `~${units} đơn vị đọc`,
          status: 'ok',
        });
      } else {
        dailyState.firestore.realtimeUpdateUnits += units;
        pushRecentEvent({
          atIso: nowIso,
          service: 'firestore',
          action: `Cập nhật ${params.collection}`,
          detail: `Đồng bộ thời gian thực (${docCount} tài liệu)`,
          unitsLabel: `~${units} đơn vị cập nhật`,
          status: 'ok',
        });
      }
      notifySubscribers();
    },
    onSnapshotError(detail?: string) {
      ensureTodayState();
      const nowIso = new Date().toISOString();
      dailyState.firestore.errorCount += 1;
      dailyState.firestore.lastEventAtIso = nowIso;
      pushRecentEvent({
        atIso: nowIso,
        service: 'firestore',
        action: `Lỗi lắng nghe ${params.collection}`,
        detail: detail || params.scope,
        unitsLabel: 'Lỗi',
        status: 'error',
      });
      notifySubscribers();
    },
    unregister() {
      if (activeListeners.delete(id)) {
        notifySubscribers();
      }
    },
  };
}

export function trackFirestoreRead(params: {
  collection: string;
  action: string;
  docCount: number;
  estimatedBytes?: number;
  status?: 'ok' | 'error';
}): void {
  ensureTodayState();
  const nowIso = new Date().toISOString();
  const status = params.status ?? 'ok';
  const bytes = params.estimatedBytes ?? Math.max(512, params.docCount * 768);
  const units = estimateEnterpriseReadUnits(params.docCount, bytes);

  dailyState.firestore.getCalls += 1;
  dailyState.firestore.docsRead += Math.max(0, params.docCount);
  dailyState.firestore.estimatedReadUnits += units;
  dailyState.firestore.lastEventAtIso = nowIso;
  if (status === 'error') {
    dailyState.firestore.errorCount += 1;
  }

  pushRecentEvent({
    atIso: nowIso,
    service: 'firestore',
    action: params.action,
    detail: `${params.collection} · ${params.docCount} tài liệu`,
    unitsLabel: status === 'error' ? 'Lỗi' : `~${units} đơn vị đọc`,
    status,
  });
  notifySubscribers();
}

export function trackFirestoreWrite(params: {
  collection: string;
  action: string;
  kind: 'write' | 'delete' | 'batch';
  docCount?: number;
  estimatedBytes?: number;
  status?: 'ok' | 'error';
}): void {
  ensureTodayState();
  const nowIso = new Date().toISOString();
  const status = params.status ?? 'ok';
  const docCount = Math.max(1, params.docCount ?? 1);
  const bytes = params.estimatedBytes ?? docCount * 1024;
  const units = estimateEnterpriseWriteUnits(docCount, bytes);

  if (params.kind === 'delete') {
    dailyState.firestore.deleteCalls += 1;
  } else if (params.kind === 'batch') {
    dailyState.firestore.batchCommits += 1;
    dailyState.firestore.writeCalls += docCount;
  } else {
    dailyState.firestore.writeCalls += 1;
  }
  dailyState.firestore.estimatedWriteUnits += units;
  dailyState.firestore.lastEventAtIso = nowIso;
  if (status === 'error') {
    dailyState.firestore.errorCount += 1;
  }

  pushRecentEvent({
    atIso: nowIso,
    service: 'firestore',
    action: params.action,
    detail: `${params.collection}${docCount > 1 ? ` · ${docCount} mục` : ''}`,
    unitsLabel: status === 'error' ? 'Lỗi' : `~${units} đơn vị ghi`,
    status,
  });
  notifySubscribers();
}

export function trackDriveApiCall(params: {
  kind: 'folder_verify' | 'folder_cache_hit' | 'upload_doc' | 'upload_backup';
  bytes?: number;
  detail: string;
  status?: 'ok' | 'error';
}): void {
  ensureTodayState();
  const nowIso = new Date().toISOString();
  const status = params.status ?? 'ok';
  const bytes = Math.max(0, params.bytes ?? 0);

  if (params.kind === 'folder_cache_hit') {
    dailyState.drive.folderVerifyCacheHits += 1;
    notifySubscribers();
    return;
  }

  dailyState.drive.lastCallAtIso = nowIso;
  if (params.kind === 'folder_verify') {
    dailyState.drive.folderVerifyCalls += 1;
  } else if (params.kind === 'upload_doc') {
    dailyState.drive.documentUploads += 1;
    dailyState.drive.totalBytesUploaded += bytes;
  } else if (params.kind === 'upload_backup') {
    dailyState.drive.backupUploads += 1;
    dailyState.drive.totalBytesUploaded += bytes;
  }
  if (status === 'error') {
    dailyState.drive.errorCount += 1;
  }

  const label =
    params.kind === 'folder_verify'
      ? 'Xác minh thư mục Drive'
      : params.kind === 'upload_backup'
        ? 'Sao lưu JSON lên Drive'
        : 'Tải văn bản lên Drive';
  const unitsLabel =
    status === 'error'
      ? 'Lỗi'
      : bytes > 0
        ? `${(bytes / (1024 * 1024)).toFixed(2)} MB`
        : '1 yêu cầu';

  pushRecentEvent({
    atIso: nowIso,
    service: 'drive',
    action: label,
    detail: params.detail,
    unitsLabel,
    status,
  });
  notifySubscribers();
}

export function trackSheetsApiCall(params: {
  kind: 'inspect' | 'create' | 'sync';
  rowsSynced?: number;
  detail: string;
  status?: 'ok' | 'error';
}): void {
  ensureTodayState();
  const nowIso = new Date().toISOString();
  const status = params.status ?? 'ok';
  const rows = Math.max(0, params.rowsSynced ?? 0);

  dailyState.sheets.lastCallAtIso = nowIso;
  if (params.kind === 'inspect') {
    dailyState.sheets.inspectCalls += 1;
  } else if (params.kind === 'create') {
    dailyState.sheets.createCalls += 1;
  } else if (params.kind === 'sync') {
    dailyState.sheets.syncCalls += 1;
    dailyState.sheets.totalRowsSynced += rows;
  }
  if (status === 'error') {
    dailyState.sheets.errorCount += 1;
  }

  const action =
    params.kind === 'inspect'
      ? 'Kiểm tra Google Sheets'
      : params.kind === 'create'
        ? 'Tạo bảng tính Sheets'
        : 'Đồng bộ dữ liệu Sheets';
  const unitsLabel =
    status === 'error' ? 'Lỗi' : rows > 0 ? `${rows.toLocaleString('vi-VN')} dòng` : '1 yêu cầu';

  pushRecentEvent({
    atIso: nowIso,
    service: 'sheets',
    action,
    detail: params.detail,
    unitsLabel,
    status,
  });
  notifySubscribers();
}
