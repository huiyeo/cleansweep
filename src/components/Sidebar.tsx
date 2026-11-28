import React from "react";
import {
  Layers,
  Power,
  Radar,
  ShieldCheck,
  AppWindow,
  Store,
  Cpu,
  History,
} from "lucide-react";
import type { ActiveTab, AppFilter, SystemSummary } from "../types";

interface SidebarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  appFilter: AppFilter;
  onSelectFilter: (filter: AppFilter) => void;
  summary: SystemSummary | null;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  appFilter,
  onSelectFilter,
  summary,
}) => {
  const desktopCount = summary
    ? Math.max(0, summary.totalApps - summary.storeApps - summary.systemComponents)
    : 0;

  const isNative = summary?.platformMode === "windows-native";

  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark">
          <ShieldCheck size={18} />
        </div>
        <div>
          <h1 className="brand-title">CleanSweep</h1>
          <div className="brand-sub">开源卸载与系统清理</div>
        </div>
      </div>

      <div>
        <div className="nav-section-label">核心模块</div>
        <nav className="nav-group">
          <button
            id="nav-uninstaller"
            className={`nav-item ${activeTab === "uninstaller" ? "active" : ""}`}
            onClick={() => onSelectTab("uninstaller")}
          >
            <span className="nav-item-left">
              <Layers size={16} />
              <span>应用卸载器</span>
            </span>
            <span className="nav-badge">{summary?.totalApps ?? 0}</span>
          </button>

          <button
            id="nav-startup"
            className={`nav-item ${activeTab === "startup" ? "active" : ""}`}
            onClick={() => onSelectTab("startup")}
          >
            <span className="nav-item-left">
              <Power size={16} />
              <span>启动项管理</span>
            </span>
            <span className="nav-badge">
              {summary ? `${summary.startupEnabled}/${summary.startupTotal}` : "0"}
            </span>
          </button>

          <button
            id="nav-tracker"
            className={`nav-item ${activeTab === "tracker" ? "active" : ""}`}
            onClick={() => onSelectTab("tracker")}
          >
            <span className="nav-item-left">
              <Radar size={16} />
              <span>安装跟踪器</span>
            </span>
            <span className="nav-badge">{summary?.trackedInstalls ?? 0}</span>
          </button>
        </nav>
      </div>

      {activeTab === "uninstaller" && (
        <div>
          <div className="nav-section-label">应用分类</div>
          <div className="nav-group">
            <button
              className={`nav-item ${appFilter === "all" ? "active" : ""}`}
              onClick={() => onSelectFilter("all")}
            >
              <span className="nav-item-left">
                <AppWindow size={15} />
                <span>全部应用</span>
              </span>
              <span className="nav-badge">{summary?.totalApps ?? 0}</span>
            </button>

            <button
              className={`nav-item ${appFilter === "desktop" ? "active" : ""}`}
              onClick={() => onSelectFilter("desktop")}
            >
              <span className="nav-item-left">
                <Layers size={15} />
                <span>桌面程序</span>
              </span>
              <span className="nav-badge">{desktopCount}</span>
            </button>

            <button
              className={`nav-item ${appFilter === "store" ? "active" : ""}`}
              onClick={() => onSelectFilter("store")}
            >
              <span className="nav-item-left">
                <Store size={15} />
                <span>Store 应用</span>
              </span>
              <span className="nav-badge">{summary?.storeApps ?? 0}</span>
            </button>

            <button
              className={`nav-item ${appFilter === "system" ? "active" : ""}`}
              onClick={() => onSelectFilter("system")}
            >
              <span className="nav-item-left">
                <Cpu size={15} />
                <span>系统组件</span>
              </span>
              <span className="nav-badge">{summary?.systemComponents ?? 0}</span>
            </button>

            <button
              className={`nav-item ${appFilter === "tracked" ? "active" : ""}`}
              onClick={() => onSelectFilter("tracked")}
            >
              <span className="nav-item-left">
                <History size={15} />
                <span>已追踪安装</span>
              </span>
              <span className="nav-badge">{summary?.trackedInstalls ?? 0}</span>
            </button>
          </div>
        </div>
      )}

      <div className="sidebar-footer">
        <div className="mode-row">
          <span>
            <span className={`mode-dot ${isNative ? "" : "sim"}`} />
            {isNative ? "Windows 原生引擎" : "开发仿真模式"}
          </span>
          <span className="mono">v0.1.0</span>
        </div>
        <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
          已启用系统路径与注册表防误删保护
        </div>
      </div>
    </aside>
  );
};
