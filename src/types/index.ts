export type AppSource =
  | "registry64"
  | "registry32"
  | "registry_current_user"
  | "windows_store";

export interface InstalledApp {
  id: string;
  name: string;
  version: string;
  publisher: string;
  installDate: string | null;
  installLocation: string | null;
  uninstallString: string | null;
  quietUninstallString: string | null;
  registryKey: string;
  estimatedSizeKb: number;
  source: AppSource;
  isSystemComponent: boolean;
  isWindowsInstaller: boolean;
  urlInfoAbout: string | null;
  trackedInstallId: string | null;
}

export type CompletionGateStatus = "confirmed_removed" | "still_registered";

export type UninstallSessionPhase =
  | "running_uninstaller"
  | "awaiting_completion_gate";

export interface ActiveUninstallSession {
  sessionId: string;
  appId: string;
  appName: string;
  quiet: boolean;
  phase: UninstallSessionPhase;
  startedAt: string;
}

export interface UninstallSessionUiState {
  app: InstalledApp;
  quiet: boolean;
  phase: UninstallSessionPhase;
  message: string;
}

export interface UninstallResult {
  appId: string;
  appName: string;
  exitCode: number;
  success: boolean;
  forced: boolean;
  completionGate: CompletionGateStatus;
  message: string;
}

export type LeftoverKind = "directory" | "file" | "registry_key" | "shortcut";
export type RiskLevel = "safe" | "moderate" | "review";

export interface LeftoverItem {
  id: string;
  path: string;
  kind: LeftoverKind;
  sizeBytes: number;
  risk: RiskLevel;
  reason: string;
  selectedByDefault: boolean;
}

export interface CleanupFailure {
  path: string;
  error: string;
}

export interface CleanupReport {
  removedCount: number;
  freedBytes: number;
  failures: CleanupFailure[];
}

export type StartupSource =
  | "registry_current_user_run"
  | "registry_local_machine_run"
  | "registry_local_machine_wow64_run"
  | "registry_current_user_run_once"
  | "registry_local_machine_run_once"
  | "user_startup_folder"
  | "common_startup_folder";

export interface StartupItem {
  id: string;
  name: string;
  command: string;
  publisher: string;
  source: StartupSource;
  location: string;
  enabled: boolean;
  impact: string;
}

export interface ActiveTrackingSession {
  sessionId: string;
  appName: string;
  installerPath: string;
  startedAt: string;
  watchPaths: string[];
  baselineFsCount: number;
  baselineRegCount: number;
}

export interface TrackedInstallation {
  id: string;
  appName: string;
  installerPath: string;
  trackedAt: string;
  createdDirectories: string[];
  createdFiles: string[];
  createdRegistryKeys: string[];
  totalSizeBytes: number;
}

export interface SystemSummary {
  totalApps: number;
  systemComponents: number;
  storeApps: number;
  totalSizeKb: number;
  startupEnabled: number;
  startupTotal: number;
  trackedInstalls: number;
  platformMode: string;
}

export type ActiveTab = "uninstaller" | "startup" | "tracker";
export type AppFilter = "all" | "desktop" | "store" | "system" | "tracked";
export type ThemeMode = "light" | "dark";
export type ToastSeverity = "success" | "warning" | "error";

export interface ToastMessage {
  id: number;
  message: string;
  severity: ToastSeverity;
}
