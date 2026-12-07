import { vi } from "vitest";
import type { BackendApi } from "../api/backend";
import type {
  ActiveTrackingSession,
  ActiveUninstallSession,
  CleanupReport,
  InstalledApp,
  LeftoverItem,
  StartupItem,
  SystemSummary,
  TrackedInstallation,
  UninstallResult,
} from "../types";

export const defaultTestApps: InstalledApp[] = [
  {
    id: "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\7-Zip",
    name: "7-Zip 24.09 (x64)",
    version: "24.09",
    publisher: "Igor Pavlov",
    installDate: "2026-09-12",
    installLocation: "C:\\Program Files\\7-Zip",
    uninstallString: '"C:\\Program Files\\7-Zip\\Uninstall.exe"',
    quietUninstallString: '"C:\\Program Files\\7-Zip\\Uninstall.exe" /S',
    registryKey: "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\7-Zip",
    estimatedSizeKb: 5840,
    source: "registry64",
    isSystemComponent: false,
    isWindowsInstaller: false,
    urlInfoAbout: "https://www.7-zip.org/",
    trackedInstallId: null,
  },
  {
    id: "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\VSCode",
    name: "Microsoft Visual Studio Code (User)",
    version: "1.96.2",
    publisher: "Microsoft Corporation",
    installDate: "2026-10-21",
    installLocation: "C:\\Users\\Tester\\AppData\\Local\\Programs\\Microsoft VS Code",
    uninstallString:
      '"C:\\Users\\Tester\\AppData\\Local\\Programs\\Microsoft VS Code\\unins000.exe"',
    quietUninstallString:
      '"C:\\Users\\Tester\\AppData\\Local\\Programs\\Microsoft VS Code\\unins000.exe" /VERYSILENT',
    registryKey: "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\VSCode",
    estimatedSizeKb: 412600,
    source: "registry_current_user",
    isSystemComponent: false,
    isWindowsInstaller: false,
    urlInfoAbout: "https://code.visualstudio.com/",
    trackedInstallId: null,
  },
];

export const defaultTestStartupItems: StartupItem[] = [
  {
    id: "reg::HKCU::Run::Discord",
    name: "Discord",
    command: '"C:\\Users\\Tester\\AppData\\Local\\Discord\\Update.exe" --processStart Discord.exe',
    publisher: "Discord Inc.",
    source: "registry_current_user_run",
    location: "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run",
    enabled: true,
    impact: "高",
  },
];

export interface FakeBackendOptions {
  apps?: InstalledApp[];
  startupItems?: StartupItem[];
  trackedInstalls?: TrackedInstallation[];
  activeTrackingSession?: ActiveTrackingSession | null;
  activeUninstallSession?: ActiveUninstallSession | null;
  overrides?: Partial<BackendApi>;
}

/**
 * Creates a stateful, controllable BackendApi double backed by Vitest spies
 * for mounting the top-level App in tests without a Tauri runtime.
 */
export function createFakeBackend(options: FakeBackendOptions = {}): BackendApi {
  let apps = structuredClone(options.apps ?? defaultTestApps);
  let startupItems = structuredClone(options.startupItems ?? defaultTestStartupItems);
  let trackedInstalls = structuredClone(options.trackedInstalls ?? []);
  let activeTrackingSession: ActiveTrackingSession | null =
    options.activeTrackingSession ?? null;
  let activeUninstallSession: ActiveUninstallSession | null =
    options.activeUninstallSession ?? null;

  const base: BackendApi = {
    getSummary: vi.fn(async (): Promise<SystemSummary> => ({
      totalApps: apps.length,
      systemComponents: apps.filter((a) => a.isSystemComponent).length,
      storeApps: apps.filter((a) => a.source === "windows_store").length,
      totalSizeKb: apps.reduce((acc, a) => acc + a.estimatedSizeKb, 0),
      startupEnabled: startupItems.filter((s) => s.enabled).length,
      startupTotal: startupItems.length,
      trackedInstalls: trackedInstalls.length,
      platformMode: "test-double",
    })),

    listInstalledApps: vi.fn(async () => [...apps]),

    uninstallApp: vi.fn(async (appId: string, quiet: boolean): Promise<UninstallResult> => {
      const app = apps.find((a) => a.id === appId);
      apps = apps.filter((a) => a.id !== appId);
      return {
        appId,
        appName: app?.name ?? appId,
        exitCode: 0,
        success: true,
        forced: false,
        completionGate: "confirmed_removed",
        message: quiet
          ? `已完成 ${app?.name ?? appId} 静默卸载`
          : `已完成 ${app?.name ?? appId} 标准卸载`,
      };
    }),

    checkAppInstalled: vi.fn(async (appId: string) => apps.some((a) => a.id === appId)),

    getActiveUninstallSession: vi.fn(async () => activeUninstallSession),

    completeUninstallSession: vi.fn(async () => {
      activeUninstallSession = null;
    }),

    cancelUninstallSession: vi.fn(async () => {
      activeUninstallSession = null;
    }),

    forceRemoveApp: vi.fn(
      async (appId: string): Promise<[UninstallResult, LeftoverItem[]]> => {
        const app = apps.find((a) => a.id === appId);
        const leftovers = app ? await base.scanLeftovers(app) : [];
        apps = apps.filter((a) => a.id !== appId);
        return [
          {
            appId,
            appName: app?.name ?? appId,
            exitCode: 0,
            success: true,
            forced: true,
            completionGate: "confirmed_removed",
            message: `已强制移除 ${app?.name ?? appId}`,
          },
          leftovers,
        ];
      }
    ),

    scanLeftovers: vi.fn(async (app: InstalledApp): Promise<LeftoverItem[]> => [
      {
        id: `leftover-${app.id}-dir`,
        path: app.installLocation ?? `C:\\Program Files\\${app.name}`,
        kind: "directory",
        sizeBytes: 1024 * 1024,
        risk: "safe",
        reason: "残留安装目录",
        selectedByDefault: true,
      },
      {
        id: `leftover-${app.id}-reg`,
        path: `HKCU\\SOFTWARE\\${app.name}`,
        kind: "registry_key",
        sizeBytes: 0,
        risk: "review",
        reason: "残留注册表项",
        selectedByDefault: false,
      },
    ]),

    cleanLeftovers: vi.fn(async (items: LeftoverItem[]): Promise<CleanupReport> => ({
      removedCount: items.length,
      freedBytes: items.reduce((acc, i) => acc + i.sizeBytes, 0),
      failures: [],
    })),

    listStartupItems: vi.fn(async () => [...startupItems]),

    setStartupEnabled: vi.fn(async (id: string, enabled: boolean) => {
      startupItems = startupItems.map((s) => (s.id === id ? { ...s, enabled } : s));
      const updated = startupItems.find((s) => s.id === id);
      if (!updated) throw new Error(`Startup item not found: ${id}`);
      return updated;
    }),

    deleteStartupItem: vi.fn(async (id: string) => {
      startupItems = startupItems.filter((s) => s.id !== id);
    }),

    openPath: vi.fn(async () => {}),

    openRegistryKey: vi.fn(async () => {}),

    startTrackingSession: vi.fn(
      async (appName: string, installerPath: string): Promise<ActiveTrackingSession> => {
        activeTrackingSession = {
          sessionId: "track-session-1",
          appName,
          installerPath,
          startedAt: "2026-12-07T00:00:00.000Z",
          watchPaths: ["C:\\Program Files"],
          baselineFsCount: 100,
          baselineRegCount: 20,
        };
        return activeTrackingSession;
      }
    ),

    getActiveTrackingSession: vi.fn(async () => activeTrackingSession),

    cancelTrackingSession: vi.fn(async () => {
      activeTrackingSession = null;
    }),

    finishTrackingSession: vi.fn(async (): Promise<TrackedInstallation> => {
      const session = activeTrackingSession;
      activeTrackingSession = null;
      const record: TrackedInstallation = {
        id: "tracked-1",
        appName: session?.appName ?? "TrackedApp",
        installerPath: session?.installerPath ?? "C:\\Setup.exe",
        trackedAt: "2026-12-07T00:05:00.000Z",
        createdDirectories: ["C:\\Program Files\\TrackedApp"],
        createdFiles: ["C:\\Program Files\\TrackedApp\\app.exe"],
        createdRegistryKeys: ["HKCU\\SOFTWARE\\TrackedApp"],
        totalSizeBytes: 2048,
      };
      trackedInstalls = [record, ...trackedInstalls];
      return record;
    }),

    listTrackedInstalls: vi.fn(async () => [...trackedInstalls]),

    deleteTrackedRecord: vi.fn(async (id: string) => {
      trackedInstalls = trackedInstalls.filter((t) => t.id !== id);
    }),

    rollbackTrackedInstall: vi.fn(async (id: string): Promise<CleanupReport> => {
      trackedInstalls = trackedInstalls.filter((t) => t.id !== id);
      return { removedCount: 3, freedBytes: 2048, failures: [] };
    }),
  };

  return { ...base, ...options.overrides };
}
