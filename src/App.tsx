import React, { useCallback, useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import type {
  ActiveTab,
  ActiveTrackingSession,
  AppFilter,
  CleanupReport,
  InstalledApp,
  LeftoverItem,
  StartupItem,
  SystemSummary,
  TrackedInstallation,
} from "./types";
import { backend, formatKb } from "./api/backend";
import { Sidebar } from "./components/Sidebar";
import { UninstallerView } from "./components/UninstallerView";
import { StartupView } from "./components/StartupView";
import { TrackerView } from "./components/TrackerView";
import { LeftoverModal } from "./components/LeftoverModal";

export const App: React.FC = () => {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [activeTab, setActiveTab] = useState<ActiveTab>("uninstaller");
  const [appFilter, setAppFilter] = useState<AppFilter>("all");

  const [summary, setSummary] = useState<SystemSummary | null>(null);
  const [apps, setApps] = useState<InstalledApp[]>([]);
  const [startupItems, setStartupItems] = useState<StartupItem[]>([]);
  const [activeSession, setActiveSession] = useState<ActiveTrackingSession | null>(null);
  const [trackedRecords, setTrackedRecords] = useState<TrackedInstallation[]>([]);

  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [leftoverTarget, setLeftoverTarget] = useState<{
    appName: string;
    items: LeftoverItem[];
    report: CleanupReport | null;
    cleaning: boolean;
  } | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3600);
  }, []);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    try {
      const [sum, appList, startups, session, tracked] = await Promise.all([
        backend.getSummary(),
        backend.listInstalledApps(),
        backend.listStartupItems(),
        backend.getActiveTrackingSession(),
        backend.listTrackedInstalls(),
      ]);
      setSummary(sum);
      setApps(appList);
      setStartupItems(startups);
      setActiveSession(session);
      setTrackedRecords(tracked);
    } catch (err) {
      notify(`加载数据失败: ${String(err)}`);
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  const handleUninstall = async (app: InstalledApp, quiet: boolean) => {
    try {
      setLoading(true);
      const res = await backend.uninstallApp(app.id, quiet);
      notify(res.message);
      await refreshAll();

      // Automatically trigger Uninstall Wizard leftover scan after uninstall
      const leftovers = await backend.scanLeftovers(app);
      setLeftoverTarget({
        appName: app.name,
        items: leftovers,
        report: null,
        cleaning: false,
      });
    } catch (err) {
      notify(`卸载失败: ${String(err)}`);
    } finally {
      setLoading(false);
    }
  };

  const handleForceRemove = async (app: InstalledApp) => {
    try {
      setLoading(true);
      const [res, leftovers] = await backend.forceRemoveApp(app.id);
      notify(res.message);
      await refreshAll();
      setLeftoverTarget({
        appName: app.name,
        items: leftovers,
        report: null,
        cleaning: false,
      });
    } catch (err) {
      notify(`强制移除失败: ${String(err)}`);
    } finally {
      setLoading(false);
    }
  };

  const handleScanLeftovers = async (app: InstalledApp) => {
    try {
      setLoading(true);
      const leftovers = await backend.scanLeftovers(app);
      setLeftoverTarget({
        appName: app.name,
        items: leftovers,
        report: null,
        cleaning: false,
      });
    } catch (err) {
      notify(`扫描残留失败: ${String(err)}`);
    } finally {
      setLoading(false);
    }
  };

  const handleCleanLeftovers = async (selected: LeftoverItem[]) => {
    if (!leftoverTarget) return;
    setLeftoverTarget({ ...leftoverTarget, cleaning: true });
    try {
      const report = await backend.cleanLeftovers(selected);
      setLeftoverTarget({ ...leftoverTarget, cleaning: false, report });
      await refreshAll();
    } catch (err) {
      setLeftoverTarget({ ...leftoverTarget, cleaning: false });
      notify(`清理失败: ${String(err)}`);
    }
  };

  const handleToggleStartup = async (item: StartupItem, enabled: boolean) => {
    try {
      await backend.setStartupEnabled(item.id, enabled);
      notify(`${enabled ? "已启用" : "已禁用"}启动项：${item.name}`);
      await refreshAll();
    } catch (err) {
      notify(`操作失败: ${String(err)}`);
    }
  };

  const handleDeleteStartup = async (item: StartupItem) => {
    try {
      await backend.deleteStartupItem(item.id);
      notify(`已删除启动项：${item.name}`);
      await refreshAll();
    } catch (err) {
      notify(`删除失败: ${String(err)}`);
    }
  };

  const handleStartTracking = async (
    appName: string,
    installerPath: string,
    launch: boolean
  ) => {
    try {
      setLoading(true);
      const session = await backend.startTrackingSession(appName, installerPath, launch);
      setActiveSession(session);
      notify(`已为 "${appName}" 建立基线快照，开始追踪安装`);
    } catch (err) {
      notify(`启动追踪失败: ${String(err)}`);
    } finally {
      setLoading(false);
    }
  };

  const handleFinishTracking = async () => {
    try {
      setLoading(true);
      const record = await backend.finishTrackingSession();
      notify(
        `追踪完成：${record.appName} 新增 ${record.createdFiles.length} 个文件与 ${record.createdRegistryKeys.length} 个注册表项`
      );
      await refreshAll();
    } catch (err) {
      notify(`生成追踪差异失败: ${String(err)}`);
    } finally {
      setLoading(false);
    }
  };

  const handleCancelTracking = async () => {
    await backend.cancelTrackingSession();
    setActiveSession(null);
    notify("已取消当前安装追踪会话");
  };

  const handleRollbackTracked = async (rec: TrackedInstallation) => {
    try {
      setLoading(true);
      const report = await backend.rollbackTrackedInstall(rec.id);
      notify(`已回滚卸载 ${rec.appName}，共移除 ${report.removedCount} 项记录变更`);
      await refreshAll();
    } catch (err) {
      notify(`回滚失败: ${String(err)}`);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteTrackedRecord = async (rec: TrackedInstallation) => {
    await backend.deleteTrackedRecord(rec.id);
    notify(`已删除追踪记录：${rec.appName}`);
    await refreshAll();
  };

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
            onRefresh={refreshAll}
            onUninstall={handleUninstall}
            onForceRemove={handleForceRemove}
            onScanLeftovers={handleScanLeftovers}
            onNotify={notify}
          />
        )}

        {activeTab === "startup" && (
          <StartupView
            items={startupItems}
            loading={loading}
            onRefresh={refreshAll}
            onToggle={handleToggleStartup}
            onDelete={handleDeleteStartup}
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
            onRollback={handleRollbackTracked}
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
          <button
            id="btn-toggle-theme"
            className="btn btn-sm"
            style={{ padding: "2px 8px", height: 22 }}
            onClick={() => setTheme(theme === "light" ? "dark" : "light")}
          >
            {theme === "light" ? <Moon size={12} /> : <Sun size={12} />}
            <span>{theme === "light" ? "深色" : "浅色"}</span>
          </button>
        </div>
      </footer>

      {leftoverTarget && (
        <LeftoverModal
          appName={leftoverTarget.appName}
          items={leftoverTarget.items}
          cleaning={leftoverTarget.cleaning}
          report={leftoverTarget.report}
          onClean={handleCleanLeftovers}
          onClose={() => setLeftoverTarget(null)}
        />
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};

export default App;
