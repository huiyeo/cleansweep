import { invoke } from "@tauri-apps/api/core";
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

const isTauriEnv = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

// Browser preview fallback state so the full UI can also be tested outside Tauri
let previewApps: InstalledApp[] = [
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
    installLocation: "C:\\Users\\Administrator\\AppData\\Local\\Programs\\Microsoft VS Code",
    uninstallString:
      '"C:\\Users\\Administrator\\AppData\\Local\\Programs\\Microsoft VS Code\\unins000.exe"',
    quietUninstallString:
      '"C:\\Users\\Administrator\\AppData\\Local\\Programs\\Microsoft VS Code\\unins000.exe" /VERYSILENT',
    registryKey: "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\VSCode",
    estimatedSizeKb: 412600,
    source: "registry_current_user",
    isSystemComponent: false,
    isWindowsInstaller: false,
    urlInfoAbout: "https://code.visualstudio.com/",
    trackedInstallId: null,
  },
  {
    id: "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Google Chrome",
    name: "Google Chrome",
    version: "131.0.6778.86",
    publisher: "Google LLC",
    installDate: "2026-11-04",
    installLocation: "C:\\Program Files\\Google\\Chrome\\Application",
    uninstallString:
      '"C:\\Program Files\\Google\\Chrome\\Application\\131.0.6778.86\\Installer\\setup.exe" --uninstall --system-level',
    quietUninstallString:
      '"C:\\Program Files\\Google\\Chrome\\Application\\131.0.6778.86\\Installer\\setup.exe" --uninstall --system-level --force-uninstall',
    registryKey: "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Google Chrome",
    estimatedSizeKb: 685200,
    source: "registry64",
    isSystemComponent: false,
    isWindowsInstaller: false,
    urlInfoAbout: "https://www.google.com/chrome/",
    trackedInstallId: null,
  },
  {
    id: "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam",
    name: "Steam",
    version: "2.10.91.91",
    publisher: "Valve Corporation",
    installDate: "2026-08-19",
    installLocation: "C:\\Program Files (x86)\\Steam",
    uninstallString: '"C:\\Program Files (x86)\\Steam\\uninstall.exe"',
    quietUninstallString: null,
    registryKey:
      "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam",
    estimatedSizeKb: 1240000,
    source: "registry32",
    isSystemComponent: false,
    isWindowsInstaller: false,
    urlInfoAbout: "https://store.steampowered.com/",
    trackedInstallId: null,
  },
  {
    id: "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\NodeJS",
    name: "Node.js",
    version: "22.11.0",
    publisher: "Node.js Foundation",
    installDate: "2026-10-05",
    installLocation: "C:\\Program Files\\nodejs",
    uninstallString: "MsiExec.exe /X{8F2C4E10-7A3B-4B9E-9A1F-4B1C2D3E4F5A}",
    quietUninstallString: "MsiExec.exe /X{8F2C4E10-7A3B-4B9E-9A1F-4B1C2D3E4F5A} /qn",
    registryKey:
      "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{8F2C4E10-7A3B-4B9E-9A1F-4B1C2D3E4F5A}",
    estimatedSizeKb: 94500,
    source: "registry64",
    isSystemComponent: false,
    isWindowsInstaller: true,
    urlInfoAbout: "https://nodejs.org/",
    trackedInstallId: null,
  },
  {
    id: "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\VCRedist2022",
    name: "Microsoft Visual C++ 2015-2022 Redistributable (x64)",
    version: "14.40.33810",
    publisher: "Microsoft Corporation",
    installDate: "2026-07-01",
    installLocation: null,
    uninstallString: '"C:\\ProgramData\\Package Cache\\vc_redist.x64.exe" /uninstall',
    quietUninstallString: '"C:\\ProgramData\\Package Cache\\vc_redist.x64.exe" /uninstall /quiet',
    registryKey: "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\VCRedist2022",
    estimatedSizeKb: 24800,
    source: "registry64",
    isSystemComponent: true,
    isWindowsInstaller: false,
    urlInfoAbout: null,
    trackedInstallId: null,
  },
  {
    id: "uwp::Microsoft.WindowsTerminal",
    name: "Windows Terminal",
    version: "1.21.2911.0",
    publisher: "Microsoft Corporation",
    installDate: "2026-11-18",
    installLocation: "C:\\Program Files\\WindowsApps\\Microsoft.WindowsTerminal",
    uninstallString: "Remove-AppxPackage -Package Microsoft.WindowsTerminal",
    quietUninstallString: "Remove-AppxPackage -Package Microsoft.WindowsTerminal",
    registryKey: "AppxPackage\\Microsoft.WindowsTerminal",
    estimatedSizeKb: 48200,
    source: "windows_store",
    isSystemComponent: false,
    isWindowsInstaller: false,
    urlInfoAbout: null,
    trackedInstallId: null,
  },
];

let previewStartup: StartupItem[] = [
  {
    id: "reg::HKCU::Run::Discord",
    name: "Discord",
    command: '"C:\\Users\\Administrator\\AppData\\Local\\Discord\\Update.exe" --processStart Discord.exe',
    publisher: "Discord Inc.",
    source: "registry_current_user_run",
    location: "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run",
    enabled: true,
    impact: "高",
  },
  {
    id: "reg::HKCU::Run::Steam",
    name: "Steam Client Bootstrapper",
    command: '"C:\\Program Files (x86)\\Steam\\steam.exe" -silent',
    publisher: "Valve Corporation",
    source: "registry_current_user_run",
    location: "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run",
    enabled: false,
    impact: "高",
  },
  {
    id: "reg::HKLM::Run::SecurityHealth",
    name: "Windows Security Notification",
    command: "%windir%\\system32\\SecurityHealthSystray.exe",
    publisher: "Microsoft Corporation",
    source: "registry_local_machine_run",
    location: "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run",
    enabled: true,
    impact: "低",
  },
  {
    id: "fs::Startup\\Everything.lnk",
    name: "Everything Search",
    command: "C:\\Program Files\\Everything\\Everything.exe -startup",
    publisher: "voidtools",
    source: "user_startup_folder",
    location: "C:\\Users\\Administrator\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup",
    enabled: true,
    impact: "低",
  },
];

let previewSession: ActiveTrackingSession | null = null;
let previewUninstallSession: ActiveUninstallSession | null = null;
let previewTracked: TrackedInstallation[] = [];

export interface BackendApi {
  getSummary(): Promise<SystemSummary>;
  listInstalledApps(): Promise<InstalledApp[]>;
  uninstallApp(appId: string, quiet: boolean): Promise<UninstallResult>;
  checkAppInstalled(appId: string): Promise<boolean>;
  getActiveUninstallSession(): Promise<ActiveUninstallSession | null>;
  completeUninstallSession(): Promise<void>;
  cancelUninstallSession(): Promise<void>;
  forceRemoveApp(appId: string): Promise<[UninstallResult, LeftoverItem[]]>;
  scanLeftovers(app: InstalledApp): Promise<LeftoverItem[]>;
  cleanLeftovers(items: LeftoverItem[]): Promise<CleanupReport>;
  listStartupItems(): Promise<StartupItem[]>;
  setStartupEnabled(id: string, enabled: boolean): Promise<StartupItem>;
  deleteStartupItem(id: string): Promise<void>;
  openPath(path: string): Promise<void>;
  openRegistryKey(keyPath: string): Promise<void>;
  startTrackingSession(
    appName: string,
    installerPath: string,
    launch: boolean
  ): Promise<ActiveTrackingSession>;
  getActiveTrackingSession(): Promise<ActiveTrackingSession | null>;
  cancelTrackingSession(): Promise<void>;
  finishTrackingSession(): Promise<TrackedInstallation>;
  listTrackedInstalls(): Promise<TrackedInstallation[]>;
  deleteTrackedRecord(id: string): Promise<void>;
  rollbackTrackedInstall(id: string): Promise<CleanupReport>;
}

export const backend: BackendApi = {
  async getSummary(): Promise<SystemSummary> {
    if (isTauriEnv()) return invoke("get_summary");
    return {
      totalApps: previewApps.length,
      systemComponents: previewApps.filter((a) => a.isSystemComponent).length,
      storeApps: previewApps.filter((a) => a.source === "windows_store").length,
      totalSizeKb: previewApps.reduce((acc, a) => acc + a.estimatedSizeKb, 0),
      startupEnabled: previewStartup.filter((s) => s.enabled).length,
      startupTotal: previewStartup.length,
      trackedInstalls: previewTracked.length,
      platformMode: "browser-preview",
    };
  },

  async listInstalledApps(): Promise<InstalledApp[]> {
    if (isTauriEnv()) return invoke("list_installed_apps");
    return [...previewApps];
  },

  async uninstallApp(appId: string, quiet: boolean): Promise<UninstallResult> {
    if (isTauriEnv()) return invoke("uninstall_app", { appId, quiet });
    const app = previewApps.find((a) => a.id === appId);
    previewApps = previewApps.filter((a) => a.id !== appId);
    return {
      appId,
      appName: app?.name ?? appId,
      exitCode: 0,
      success: true,
      forced: false,
      completionGate: "confirmed_removed",
      message: quiet
        ? `已完成 ${app?.name ?? appId} 静默卸载，建议扫描残留项`
        : `已完成 ${app?.name ?? appId} 标准卸载，建议扫描残留项`,
    };
  },

  async checkAppInstalled(appId: string): Promise<boolean> {
    if (isTauriEnv()) return invoke("check_app_installed", { appId });
    const stillInstalled = previewApps.some((a) => a.id === appId);
    if (
      !stillInstalled &&
      previewUninstallSession?.appId === appId &&
      previewUninstallSession.phase === "awaiting_completion_gate"
    ) {
      previewUninstallSession = null;
    }
    return stillInstalled;
  },

  async getActiveUninstallSession(): Promise<ActiveUninstallSession | null> {
    if (isTauriEnv()) return invoke("get_active_uninstall_session");
    return previewUninstallSession;
  },

  async completeUninstallSession(): Promise<void> {
    if (isTauriEnv()) return invoke("complete_uninstall_session");
    previewUninstallSession = null;
  },

  async cancelUninstallSession(): Promise<void> {
    if (isTauriEnv()) return invoke("cancel_uninstall_session");
    previewUninstallSession = null;
  },

  async forceRemoveApp(appId: string): Promise<[UninstallResult, LeftoverItem[]]> {
    if (isTauriEnv()) return invoke("force_remove_app", { appId });
    const app = previewApps.find((a) => a.id === appId);
    const leftovers = app ? await this.scanLeftovers(app) : [];
    previewApps = previewApps.filter((a) => a.id !== appId);
    return [
      {
        appId,
        appName: app?.name ?? appId,
        exitCode: 0,
        success: true,
        forced: true,
        completionGate: "confirmed_removed",
        message: `已强制移除 ${app?.name ?? appId} 注册表卸载项，发现 ${leftovers.length} 项残留`,
      },
      leftovers,
    ];
  },

  async scanLeftovers(app: InstalledApp): Promise<LeftoverItem[]> {
    if (isTauriEnv()) return invoke("scan_leftovers", { app });
    const short = app.name.split(" ").slice(0, 2).join("");
    return [
      {
        id: crypto.randomUUID(),
        path: app.installLocation ?? `C:\\Program Files\\${short}`,
        kind: "directory",
        sizeBytes: 18_432_000,
        risk: "safe",
        reason: "原软件安装目录仍残留未删除文件",
        selectedByDefault: true,
      },
      {
        id: crypto.randomUUID(),
        path: `C:\\Users\\Administrator\\AppData\\Roaming\\${short}`,
        kind: "directory",
        sizeBytes: 6_291_456,
        risk: "safe",
        reason: "与应用名称完全匹配的用户配置残留目录",
        selectedByDefault: true,
      },
      {
        id: crypto.randomUUID(),
        path: `C:\\Users\\Administrator\\AppData\\Local\\${short}\\Cache`,
        kind: "directory",
        sizeBytes: 42_991_616,
        risk: "moderate",
        reason: "本地缓存与日志文件目录",
        selectedByDefault: true,
      },
      {
        id: crypto.randomUUID(),
        path: `HKCU\\SOFTWARE\\${short}`,
        kind: "registry_key",
        sizeBytes: 0,
        risk: "safe",
        reason: "当前用户注册表配置残留项",
        selectedByDefault: true,
      },
      {
        id: crypto.randomUUID(),
        path: `HKLM\\SOFTWARE\\${app.publisher || short}`,
        kind: "registry_key",
        sizeBytes: 0,
        risk: "review",
        reason: `发行商 "${app.publisher}" 共享注册表项，请确认无其他同厂商软件`,
        selectedByDefault: false,
      },
    ];
  },

  async cleanLeftovers(items: LeftoverItem[]): Promise<CleanupReport> {
    if (isTauriEnv()) return invoke("clean_leftovers", { items });
    return {
      removedCount: items.length,
      freedBytes: items.reduce((acc, i) => acc + i.sizeBytes, 0),
      failures: [],
    };
  },

  async listStartupItems(): Promise<StartupItem[]> {
    if (isTauriEnv()) return invoke("list_startup_items");
    return [...previewStartup];
  },

  async setStartupEnabled(id: string, enabled: boolean): Promise<StartupItem> {
    if (isTauriEnv()) return invoke("set_startup_enabled", { id, enabled });
    previewStartup = previewStartup.map((s) => (s.id === id ? { ...s, enabled } : s));
    return previewStartup.find((s) => s.id === id)!;
  },

  async deleteStartupItem(id: string): Promise<void> {
    if (isTauriEnv()) return invoke("delete_startup_item", { id });
    previewStartup = previewStartup.filter((s) => s.id !== id);
  },

  async openPath(path: string): Promise<void> {
    if (isTauriEnv()) return invoke("open_path", { path });
  },

  async openRegistryKey(keyPath: string): Promise<void> {
    if (isTauriEnv()) return invoke("open_registry_key", { keyPath });
  },

  async startTrackingSession(
    appName: string,
    installerPath: string,
    launch: boolean
  ): Promise<ActiveTrackingSession> {
    if (isTauriEnv()) {
      return invoke("start_tracking_session", { appName, installerPath, launch });
    }
    previewSession = {
      sessionId: crypto.randomUUID(),
      appName,
      installerPath,
      startedAt: new Date().toISOString(),
      watchPaths: [
        "C:\\Program Files",
        "C:\\Program Files (x86)",
        "C:\\Users\\Administrator\\AppData\\Local",
        "C:\\Users\\Administrator\\AppData\\Roaming",
        "C:\\ProgramData",
      ],
      baselineFsCount: 48210,
      baselineRegCount: 1492,
    };
    return previewSession;
  },

  async getActiveTrackingSession(): Promise<ActiveTrackingSession | null> {
    if (isTauriEnv()) return invoke("get_active_tracking_session");
    return previewSession;
  },

  async cancelTrackingSession(): Promise<void> {
    if (isTauriEnv()) return invoke("cancel_tracking_session");
    previewSession = null;
  },

  async finishTrackingSession(): Promise<TrackedInstallation> {
    if (isTauriEnv()) return invoke("finish_tracking_session");
    const session = previewSession;
    previewSession = null;
    const slug = (session?.appName || "NewApp").replace(/\s+/g, "");
    const record: TrackedInstallation = {
      id: crypto.randomUUID(),
      appName: session?.appName ?? "TrackedApp",
      installerPath: session?.installerPath ?? "C:\\Downloads\\Setup.exe",
      trackedAt: new Date().toISOString(),
      createdDirectories: [
        `C:\\Program Files\\${slug}`,
        `C:\\Users\\Administrator\\AppData\\Roaming\\${slug}`,
      ],
      createdFiles: [
        `C:\\Program Files\\${slug}\\${slug}.exe`,
        `C:\\Program Files\\${slug}\\runtime.dll`,
        `C:\\Users\\Administrator\\AppData\\Roaming\\${slug}\\config.json`,
      ],
      createdRegistryKeys: [
        `HKCU\\SOFTWARE\\${slug}`,
        `HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${slug}`,
      ],
      totalSizeBytes: 34_812_416,
    };
    previewTracked = [record, ...previewTracked];
    return record;
  },

  async listTrackedInstalls(): Promise<TrackedInstallation[]> {
    if (isTauriEnv()) return invoke("list_tracked_installs");
    return [...previewTracked];
  },

  async deleteTrackedRecord(id: string): Promise<void> {
    if (isTauriEnv()) return invoke("delete_tracked_record", { id });
    previewTracked = previewTracked.filter((t) => t.id !== id);
  },

  async rollbackTrackedInstall(id: string): Promise<CleanupReport> {
    if (isTauriEnv()) return invoke("rollback_tracked_install", { id });
    const rec = previewTracked.find((t) => t.id === id);
    previewTracked = previewTracked.filter((t) => t.id !== id);
    const count =
      (rec?.createdFiles.length ?? 0) +
      (rec?.createdDirectories.length ?? 0) +
      (rec?.createdRegistryKeys.length ?? 0);
    return {
      removedCount: count,
      freedBytes: rec?.totalSizeBytes ?? 0,
      failures: [],
    };
  },
};

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "—";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${value.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatKb(kb: number): string {
  if (!kb || kb <= 0) return "—";
  return formatBytes(kb * 1024);
}
