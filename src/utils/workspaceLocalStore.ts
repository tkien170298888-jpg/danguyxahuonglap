import {
  BROWSER_LOCAL_STORAGE_KEYS,
} from '../constants/storageKeys';
import type {
  ActivityLogItem,
  StorageConfigRecord,
  TargetItem,
  TaskItem,
  UnitConfig,
} from '../types/domain';

export type WorkspaceStorageMode = 'sheets_drive_primary' | 'firebase_realtime';

export type SheetsDriveSyncSource =
  | 'sheets'
  | 'drive'
  | 'firebase_import'
  | 'local';

export interface SheetsDriveWorkspaceCache {
  units: UnitConfig[];
  tasks: TaskItem[];
  targets: TargetItem[];
  logs: ActivityLogItem[];
  dirtyCount: number;
  lastSyncedSource: SheetsDriveSyncSource;
  lastSyncedAtIso: string;
  lastSourceLabel: string;
}

export const EMPTY_SHEETS_DRIVE_CACHE: SheetsDriveWorkspaceCache = {
  units: [],
  tasks: [],
  targets: [],
  logs: [],
  dirtyCount: 0,
  lastSyncedSource: 'local',
  lastSyncedAtIso: '',
  lastSourceLabel: '',
};

/**
 * Loads the persisted workspace storage mode.
 * Defaults to 'sheets_drive_primary' to minimize Firebase Firestore usage.
 */
export function loadWorkspaceStorageMode(): WorkspaceStorageMode {
  if (typeof window === 'undefined') return 'sheets_drive_primary';
  try {
    const raw = window.localStorage.getItem(
      BROWSER_LOCAL_STORAGE_KEYS.workspaceStorageMode
    );
    if (raw === 'firebase_realtime') return 'firebase_realtime';
    if (raw === 'sheets_drive_primary') return 'sheets_drive_primary';
    return 'sheets_drive_primary';
  } catch {
    return 'sheets_drive_primary';
  }
}

export function saveWorkspaceStorageMode(mode: WorkspaceStorageMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      BROWSER_LOCAL_STORAGE_KEYS.workspaceStorageMode,
      mode
    );
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export function loadSheetsDriveWorkspaceCache(): SheetsDriveWorkspaceCache {
  if (typeof window === 'undefined') return { ...EMPTY_SHEETS_DRIVE_CACHE };
  try {
    const raw = window.localStorage.getItem(
      BROWSER_LOCAL_STORAGE_KEYS.workspaceSheetsDriveCache
    );
    if (!raw) return { ...EMPTY_SHEETS_DRIVE_CACHE };
    const parsed = JSON.parse(raw) as Partial<SheetsDriveWorkspaceCache>;
    return {
      units: Array.isArray(parsed.units) ? parsed.units : [],
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      targets: Array.isArray(parsed.targets) ? parsed.targets : [],
      logs: Array.isArray(parsed.logs) ? parsed.logs : [],
      dirtyCount:
        typeof parsed.dirtyCount === 'number' && Number.isFinite(parsed.dirtyCount)
          ? Math.max(0, Math.round(parsed.dirtyCount))
          : 0,
      lastSyncedSource:
        parsed.lastSyncedSource === 'sheets' ||
        parsed.lastSyncedSource === 'drive' ||
        parsed.lastSyncedSource === 'firebase_import' ||
        parsed.lastSyncedSource === 'local'
          ? parsed.lastSyncedSource
          : 'local',
      lastSyncedAtIso:
        typeof parsed.lastSyncedAtIso === 'string' ? parsed.lastSyncedAtIso : '',
      lastSourceLabel:
        typeof parsed.lastSourceLabel === 'string' ? parsed.lastSourceLabel : '',
    };
  } catch {
    return { ...EMPTY_SHEETS_DRIVE_CACHE };
  }
}

export function saveSheetsDriveWorkspaceCache(
  cache: SheetsDriveWorkspaceCache
): void {
  if (typeof window === 'undefined') return;
  try {
    const bounded: SheetsDriveWorkspaceCache = {
      ...cache,
      logs: cache.logs.slice(0, 250),
    };
    window.localStorage.setItem(
      BROWSER_LOCAL_STORAGE_KEYS.workspaceSheetsDriveCache,
      JSON.stringify(bounded)
    );
  } catch {
    // Ignore quota errors (e.g., if user holds large data in restricted browser mode)
  }
}

export function loadCachedStorageConfig(): StorageConfigRecord | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(
      BROWSER_LOCAL_STORAGE_KEYS.workspaceStorageConfigCache
    );
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StorageConfigRecord;
    if (!parsed || typeof parsed !== 'object' || !parsed.googleSheets) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveCachedStorageConfig(config: StorageConfigRecord | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!config) {
      window.localStorage.removeItem(
        BROWSER_LOCAL_STORAGE_KEYS.workspaceStorageConfigCache
      );
      return;
    }
    window.localStorage.setItem(
      BROWSER_LOCAL_STORAGE_KEYS.workspaceStorageConfigCache,
      JSON.stringify(config)
    );
  } catch {
    // Ignore storage write errors
  }
}
