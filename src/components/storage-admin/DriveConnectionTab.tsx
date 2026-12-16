import type {
  ActivityLogItem,
  StorageConfigRecord,
  TargetItem,
  TaskItem,
  UnitConfig,
} from '../../types/domain';
import type { EditableStorageConfig } from '../../utils/storageConfig';
import type { PublicDriveDefaultConfig } from '../../utils/publicDriveLogic';
import { BrowserGoogleDrivePanel } from './BrowserGoogleDrivePanel';

interface DriveConnectionTabProps {
  storageConfig: StorageConfigRecord | null;
  publicDriveConfig: PublicDriveDefaultConfig | null;
  configLocked?: boolean;
  driveTokenReady: boolean;
  driveConnectedEmail: string;
  driveConnecting?: boolean;
  units: UnitConfig[];
  tasks: TaskItem[];
  targets: TargetItem[];
  logs: ActivityLogItem[];
  actorEmail: string;
  onConnectGoogleDrive: (options?: { forceAccountPicker?: boolean }) => Promise<boolean>;
  onDisconnectGoogleDrive: () => Promise<void>;
  onSaveStorageConfig: (
    nextConfig: EditableStorageConfig,
    logSummary?: string
  ) => Promise<void> | void;
  onPublicDriveConfigUpdated?: (next: PublicDriveDefaultConfig) => void;
  onNotify?: (msg: string) => void;
}

export function DriveConnectionTab({
  storageConfig,
  publicDriveConfig,
  configLocked = false,
  driveTokenReady,
  driveConnectedEmail,
  driveConnecting = false,
  units,
  tasks,
  targets,
  logs,
  actorEmail,
  onConnectGoogleDrive,
  onDisconnectGoogleDrive,
  onSaveStorageConfig,
  onPublicDriveConfigUpdated,
  onNotify,
}: DriveConnectionTabProps) {
  return (
    <BrowserGoogleDrivePanel
      storageConfig={storageConfig}
      publicDriveConfig={publicDriveConfig}
      configLocked={configLocked}
      driveTokenReady={driveTokenReady}
      driveConnectedEmail={driveConnectedEmail}
      driveConnecting={driveConnecting}
      units={units}
      tasks={tasks}
      targets={targets}
      logs={logs}
      actorEmail={actorEmail}
      onConnectGoogleDrive={onConnectGoogleDrive}
      onDisconnectGoogleDrive={onDisconnectGoogleDrive}
      onSaveStorageConfig={onSaveStorageConfig}
      onPublicDriveConfigUpdated={onPublicDriveConfigUpdated}
      onNotify={onNotify}
    />
  );
}
