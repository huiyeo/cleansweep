import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Moon, Sun, X, XCircle } from "lucide-react";
import type {
  ActiveTab,
  ActiveTrackingSession,
  ActiveUninstallSession,
  AppFilter,
  CleanupReport,
  InstalledApp,
  LeftoverItem,
  StartupItem,
  SystemSummary,
  ThemeMode,
  ToastMessage,
  ToastSeverity,
  TrackedInstallation,
  UninstallSessionUiState,
} from "./types";
import { backend, formatKb, type BackendApi } from "./api/backend";
import { Sidebar } from "./components/Sidebar";
import { UninstallerView } from "./components/UninstallerView";
import { StartupView } from "./components/StartupView";
import { TrackerView } from "./components/TrackerView";
import { LeftoverModal } from "./components/LeftoverModal";
import { ConfirmDialog } from "./components/ConfirmDialog";

export const THEME_STORAGE_KEY = "cleansweep.theme";
export const COMPLETION_GATE_POLL_INTERVAL_MS = 2000;

type PendingConfirmAction =
  | { kind: "force_remove"; app: InstalledApp }
  | { kind: "delete_startup"; item: StartupItem }
  | { kind: "rollback_tracked"; record: TrackedInstallation };

async function pollAppInstalled(
  api: BackendApi,
  appId: string
): Promise<boolean | null> {
  try {
    return await api.checkAppInstalled(appId);
  } catch {
    return null;
  }
}

function hydrateUninstallSession(
  session: ActiveUninstallSession | null,
  appList: InstalledApp[]
): UninstallSessionUiState | null {
  if (!session) return null;
  const matchedApp = appList.find((a) => a.id === session.appId) ?? {
    id: session.appId,
    name: session.appName,
    version: "",
    publisher: "",
    installDate: null,
    installLocation: null,
    uninstallString: null,
    quietUninstallString: null,
    registryKey: session.appId,
    estimatedSizeKb: 0,
    source: session.appId.startsWith("uwp::") ? "windows_store" : "registry64",
    isSystemComponent: false,
    isWindowsInstaller: false,
    urlInfoAbout: null,
    trackedInstallId: null,
  };
  return {
    app: matchedApp,
    quiet: session.quiet,
    phase: session.phase,
    message:
      session.phase === "awaiting_completion_gate"
        ? `卸载程序已退出，但 ${session.appName} 仍在已安装列表中，正在等待卸载完成确认`
        : session.quiet
        ? `正在运行 ${session.appName} 的静默卸载程序，您可以自由切换其他标签页`
        : `正在运行 ${session.appName} 的标准卸载程序，请在弹出的卸载向导中完成操作`,
  };
}

function resolveInitialTheme(): ThemeMode {
  if (typeof window === "undefined") return "light";
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "light" || stored === "dark") {
      return stored;
    }
  } catch {
    // Ignore restricted storage environments and fall back to OS preference.
  }
  if (typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return "light";
}

export interface AppProps {
  api?: BackendApi;
}

export const App: React.FC<AppProps> = ({ api = backend }) => {
  const [theme, setTheme] = useState<ThemeMode>(resolveInitialTheme);
  const [activeTab, setActiveTab] = useState<ActiveTab>("uninstaller");
  const [appFilter, setAppFilter] = useState<AppFilter>("all");

  const [summary, setSummary] = useState<SystemSummary | null>(null);
  const [apps, setApps] = useState<InstalledApp[]>([]);
  const [startupItems, setStartupItems] = useState<StartupItem[]>([]);
  const [activeSession, setActiveSession] = useState<ActiveTrackingSession | null>(null);
  const [trackedRecords, setTrackedRecords] = useState<TrackedInstallation[]>([]);
  const [uninstallSession, setUninstallSession] = useState<UninstallSessionUiState | null>(null);
  const [uninstallActionBusy, setUninstallActionBusy] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmAction | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastIdRef = useRef(0);

  const [leftoverTarget, setLeftoverTarget] = useState<{
    appName: string;
    items: LeftoverItem[];
    report: CleanupReport | null;
    cleaning: boolean;
  } | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: ThemeMode = prev === "light" ? "dark" : "light";
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // Ignore storage write failures in restricted environments.
      }
      return next;
    });
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const notify = useCallback((message: string, severity: ToastSeverity = "success") => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    const id = ++toastIdRef.current;
    setToast({ id, message, severity });
    const durationMs = severity === "error" ? 5000 : 3600;
    toastTimerRef.current = window.setTimeout(() => {
      setToast((curr) => (curr?.id === id ? null : curr));
      toastTimerRef.current = null;
    }, durationMs);
  }, []);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    try {
      const [sum, appList, startups, session, tracked, backendUninstallSession] =
        await Promise.all([
          api.getSummary(),
          api.listInstalledApps(),
          api.listStartupItems(),
          api.getActiveTrackingSession(),
          api.listTrackedInstalls(),
          api.getActiveUninstallSession(),
        ]);
      setSummary(sum);
      setApps(appList);
      setStartupItems(startups);
      setActiveSession(session);
      setTrackedRecords(tracked);
      setUninstallSession((curr) => curr ?? hydrateUninstallSession(backendUninstallSession, appList));
    } catch (err) {
      notify(`加载数据失败: ${String(err)}`, "error");
    } finally {
      setLoading(false);
    }
  }, [api, notify]);

  const openLeftoverScanForApp = useCallback(
    async (app: InstalledApp) => {
      await refreshAll();
      const leftovers = await api.scanLeftovers(app);
      setLeftoverTarget({
        appName: app.name,
        items: leftovers,
        report: null,
        cleaning: false,
      });
    },
    [api, refreshAll]
  );

  useEffect(() => {
    if (uninstallSession?.phase !== "awaiting_completion_gate") {
      return;
    }

    const targetApp = uninstallSession.app;
    let cancelled = false;
    let inFlight = false;

    const intervalId = window.setInterval(async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const stillInstalled = await pollAppInstalled(api, targetApp.id);
        if (cancelled || stillInstalled !== false) return;
        cancelled = true;
        window.clearInterval(intervalId);
        setUninstallSession(null);
        notify(`已确认 ${targetApp.name} 卸载完成，正在扫描残留项`, "success");
        try {
          await openLeftoverScanForApp(targetApp);
        } catch (err) {
          notify(`扫描残留失败: ${String(err)}`, "error");
        }
      } finally {
        inFlight = false;
      }
    }, COMPLETION_GATE_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [api, notify, openLeftoverScanForApp, uninstallSession?.app, uninstallSession?.phase]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  const handleUninstall = async (app: InstalledApp, quiet: boolean) => {
    if (uninstallSession) {
      return;
    }
    if (!quiet && app.source !== "windows_store" && !app.uninstallString?.trim()) {
      return;
    }

    setUninstallSession({
      app,
      quiet,
      phase: "running_uninstaller",
      message: quiet
        ? `正在运行 ${app.name} 的静默卸载程序，您可以自由切换其他标签页`
        : `正在运行 ${app.name} 的标准卸载程序，请在弹出的卸载向导中完成操作`,
    });

    try {
      const res = await api.uninstallApp(app.id, quiet);
      if (res.completionGate === "confirmed_removed") {
        setUninstallSession(null);
        notify(res.message, res.success ? "success" : "warning");
        await openLeftoverScanForApp(app);
      } else {
        notify(res.message, "warning");
        setUninstallSession({
          app,
          quiet,
          phase: "awaiting_completion_gate",
          message: res.message,
        });
      }
    } catch (err) {
      setUninstallSession(null);
      notify(`卸载失败: ${String(err)}`, "error");
    }
  };

  const handleConfirmUninstallComplete = async () => {
    if (!uninstallSession || uninstallSession.phase !== "awaiting_completion_gate") {
      return;
    }
    const targetApp = uninstallSession.app;
    setUninstallActionBusy(true);
    try {
      await api.completeUninstallSession();
      setUninstallSession(null);
      await openLeftoverScanForApp(targetApp);
    } catch (err) {
      notify(`确认卸载完成失败: ${String(err)}`, "error");
    } finally {
      setUninstallActionBusy(false);
    }
  };

  const handleCancelUninstallSession = async () => {
    if (!uninstallSession) {
      return;
    }
    const appName = uninstallSession.app.name;
    setUninstallActionBusy(true);
    try {
      await api.cancelUninstallSession();
      setUninstallSession(null);
      notify(`已取消 ${appName} 的卸载等待会话`, "warning");
    } catch (err) {
      notify(`取消卸载会话失败: ${String(err)}`, "error");
    } finally {
      setUninstallActionBusy(false);
    }
  };

  const handleForceRemove = async (app: InstalledApp) => {
    try {
      setLoading(true);
      const [res, leftovers] = await api.forceRemoveApp(app.id);
      notify(res.message);
      await refreshAll();
      setLeftoverTarget({
        appName: app.name,
        items: leftovers,
        report: null,
        cleaning: false,
      });
    } catch (err) {
      notify(`强制移除失败: ${String(err)}`, "error");
    } finally {
      setLoading(false);
    }
  };

  const handleScanLeftovers = async (app: InstalledApp) => {
    try {
      setLoading(true);
      const leftovers = await api.scanLeftovers(app);
      setLeftoverTarget({
        appName: app.name,
        items: leftovers,
        report: null,
        cleaning: false,
      });
    } catch (err) {
      notify(`扫描残留失败: ${String(err)}`, "error");
    } finally {
      setLoading(false);
    }
  };

  const handleCleanLeftovers = async (selected: LeftoverItem[]) => {
    if (!leftoverTarget) return;
    setLeftoverTarget((curr) => (curr ? { ...curr, cleaning: true } : null));
    try {
      const report = await api.cleanLeftovers(selected);
      setLeftoverTarget((curr) => (curr ? { ...curr, cleaning: false, report } : null));
      await refreshAll();
    } catch (err) {
      setLeftoverTarget((curr) => (curr ? { ...curr, cleaning: false } : null));
      notify(`清理失败: ${String(err)}`, "error");
    }
  };

  const handleToggleStartup = async (item: StartupItem, enabled: boolean) => {
    try {
      await api.setStartupEnabled(item.id, enabled);
      notify(`${enabled ? "已启用" : "已禁用"}启动项：${item.name}`);
      await refreshAll();
    } catch (err) {
      notify(`操作失败: ${String(err)}`, "error");
    }
  };

  const handleDeleteStartup = async (item: StartupItem) => {
    try {
      await api.deleteStartupItem(item.id);
      notify(`已删除启动项：${item.name}`);
      await refreshAll();
    } catch (err) {
      notify(`删除失败: ${String(err)}`, "error");
    }
  };

  const handleStartTracking = async (
    appName: string,
    installerPath: string,
    launch: boolean
  ) => {
    try {
      setLoading(true);
      const session = await api.startTrackingSession(appName, installerPath, launch);
      setActiveSession(session);
      notify(`已为 "${appName}" 建立基线快照，开始追踪安装`);
    } catch (err) {
      notify(`启动追踪失败: ${String(err)}`, "error");
    } finally {
      setLoading(false);
    }
  };

  const handleFinishTracking = async () => {
    try {
      setLoading(true);
      const record = await api.finishTrackingSession();
      notify(
        `追踪完成：${record.appName} 新增 ${record.createdFiles.length} 个文件与 ${record.createdRegistryKeys.length} 个注册表项`
      );
      await refreshAll();
    } catch (err) {
      notify(`生成追踪差异失败: ${String(err)}`, "error");
    } finally {
      setLoading(false);
    }
  };

  const handleCancelTracking = async () => {
    try {
      await api.cancelTrackingSession();
      setActiveSession(null);
      notify("已取消当前安装追踪会话", "warning");
    } catch (err) {
      notify(`取消追踪失败: ${String(err)}`, "error");
    }
  };

  const handleRollbackTracked = async (rec: TrackedInstallation) => {
    try {
      setLoading(true);
      const report = await api.rollbackTrackedInstall(rec.id);
      notify(`已回滚卸载 ${rec.appName}，共移除 ${report.removedCount} 项记录变更`);
      await refreshAll();
    } catch (err) {
      notify(`回滚失败: ${String(err)}`, "error");
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteTrackedRecord = async (rec: TrackedInstallation) => {
    try {
      await api.deleteTrackedRecord(rec.id);
      notify(`已删除追踪记录：${rec.appName}`, "success");
      await refreshAll();
    } catch (err) {
      notify(`删除追踪记录失败: ${String(err)}`, "error");
    }
  };

  const handleOpenPath = async (path: string) => {
    try {
      await api.openPath(path);
      notify("已请求打开安装目录", "success");
    } catch (err) {
      notify(`打开目录失败: ${String(err)}`, "error");
    }
  };

  const handleOpenRegistryKey = async (keyPath: string) => {
    try {
      await api.openRegistryKey(keyPath);
      notify("已请求在注册表编辑器中定位", "success");
    } catch (err) {
      notify(`打开注册表失败: ${String(err)}`, "error");
    }
  };

  const requestForceRemove = (app: InstalledApp) => {
    setPendingConfirm({ kind: "force_remove", app });
  };

  const requestDeleteStartup = (item: StartupItem) => {
    setPendingConfirm({ kind: "delete_startup", item });
  };

  const requestRollbackTracked = (record: TrackedInstallation) => {
    setPendingConfirm({ kind: "rollback_tracked", record });
  };

  const handleConfirmDestructiveAction = async () => {
    if (!pendingConfirm || confirmBusy) return;
    const action = pendingConfirm;
    setConfirmBusy(true);
    try {
      if (action.kind === "force_remove") {
        await handleForceRemove(action.app);
      } else if (action.kind === "delete_startup") {
        await handleDeleteStartup(action.item);
      } else {
        await handleRollbackTracked(action.record);
      }
    } finally {
      setConfirmBusy(false);
      setPendingConfirm(null);
    }
  };

  const confirmDialogConfig = pendingConfirm
    ? pendingConfirm.kind === "force_remove"
      ? {
          title: `确认强制移除 ${pendingConfirm.app.name}`,
          description:
            "强制移除将跳过该应用的原生卸载程序，直接扫描其残留文件与注册表项供您清理。建议仅在原生卸载程序缺失或损坏时使用。",
          details: [
            pendingConfirm.app.installLocation
              ? `安装目录：${pendingConfirm.app.installLocation}`
              : `注册表键：${pendingConfirm.app.registryKey}`,
          ],
          confirmLabel: "确认强制移除",
        }
      : pendingConfirm.kind === "delete_startup"
      ? {
          title: `确认删除启动项`,
          description: `确定要永久删除开机启动项“${pendingConfirm.item.name}”吗？删除后无法通过开关恢复（若仅需暂时禁用，请使用左侧开关）。`,
          details: [pendingConfirm.item.location, pendingConfirm.item.command],
          confirmLabel: "确认删除",
        }
      : {
          title: `确认回滚卸载 ${pendingConfirm.record.appName}`,
          description: `此操作将按安装快照永久删除记录的 ${pendingConfirm.record.createdFiles.length} 个文件、${pendingConfirm.record.createdDirectories.length} 个目录与 ${pendingConfirm.record.createdRegistryKeys.length} 个注册表项，且不可撤销。`,
          details: pendingConfirm.record.installerPath
            ? [`安装包：${pendingConfirm.record.installerPath}`]
            : [],
          confirmLabel: "确认回滚卸载",
        }
    : null;

  return (
    <div className="app-shell">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        appFilter={appFilter}
        onSelectFilter={setAppFilter}
        summary={summary}
      />

      <main className="main-area">
        {activeTab === "uninstaller" && (
          <UninstallerView
            apps={apps}
            filter={appFilter}
            loading={loading}
            theme={theme}
            uninstallSession={uninstallSession}
            uninstallActionBusy={uninstallActionBusy}
            onRefresh={refreshAll}
            onToggleTheme={toggleTheme}
            onUninstall={handleUninstall}
            onConfirmUninstallComplete={handleConfirmUninstallComplete}
            onCancelUninstallSession={handleCancelUninstallSession}
            onForceRemove={requestForceRemove}
            onScanLeftovers={handleScanLeftovers}
            onOpenPath={handleOpenPath}
            onOpenRegistryKey={handleOpenRegistryKey}
          />
        )}

        {activeTab === "startup" && (
          <StartupView
            items={startupItems}
            loading={loading}
            onRefresh={refreshAll}
            onToggle={handleToggleStartup}
            onDelete={requestDeleteStartup}
          />
        )}

        {activeTab === "tracker" && (
          <TrackerView
            activeSession={activeSession}
            records={trackedRecords}
            busy={loading}
            onStartTracking={handleStartTracking}
            onFinishTracking={handleFinishTracking}
            onCancelTracking={handleCancelTracking}
            onRollback={requestRollbackTracked}
            onDeleteRecord={handleDeleteTrackedRecord}
          />
        )}
      </main>

      <footer className="statusbar">
        <div className="statusbar-left">
          <span>已安装应用：{summary?.totalApps ?? 0}</span>
          <span>总占用估算：{formatKb(summary?.totalSizeKb ?? 0)}</span>
          <span>
            启动项已启用：{summary?.startupEnabled ?? 0} / {summary?.startupTotal ?? 0}
          </span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span>MIT Open Source</span>
          {activeTab !== "uninstaller" && (
            <button
              id="btn-toggle-theme"
              type="button"
              className="btn btn-sm"
              style={{ padding: "2px 8px", height: 22 }}
              onClick={toggleTheme}
            >
              {theme === "light" ? <Moon size={12} /> : <Sun size={12} />}
              <span>{theme === "light" ? "深色" : "浅色"}</span>
            </button>
          )}
        </div>
      </footer>

      {confirmDialogConfig && (
        <ConfirmDialog
          title={confirmDialogConfig.title}
          description={confirmDialogConfig.description}
          details={confirmDialogConfig.details}
          confirmLabel={confirmDialogConfig.confirmLabel}
          danger
          busy={confirmBusy}
          onConfirm={handleConfirmDestructiveAction}
          onCancel={() => {
            if (!confirmBusy) setPendingConfirm(null);
          }}
        />
      )}

      {leftoverTarget && (
        <LeftoverModal
          appName={leftoverTarget.appName}
          items={leftoverTarget.items}
          cleaning={leftoverTarget.cleaning}
          report={leftoverTarget.report}
          onClean={handleCleanLeftovers}
          onClose={() => {
            setLeftoverTarget((curr) => (curr?.cleaning ? curr : null));
          }}
        />
      )}

      {toast && (
        <div
          className={`toast toast-${toast.severity}`}
          data-severity={toast.severity}
          role={toast.severity === "success" ? "status" : "alert"}
          aria-live={toast.severity === "error" ? "assertive" : "polite"}
        >
          <span className="toast-icon" aria-hidden="true">
            {toast.severity === "success" && <CheckCircle2 size={16} />}
            {toast.severity === "warning" && <AlertTriangle size={16} />}
            {toast.severity === "error" && <XCircle size={16} />}
          </span>
          <span className="toast-message">{toast.message}</span>
          <button
            type="button"
            className="toast-dismiss"
            onClick={dismissToast}
            aria-label="关闭通知"
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
};

export default App;
