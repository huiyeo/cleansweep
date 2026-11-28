import React, { useMemo, useState } from "react";
import {
  Search,
  Trash2,
  Zap,
  ShieldAlert,
  Sparkles,
  FolderOpen,
  Database,
  RefreshCw,
  ArrowUpDown,
} from "lucide-react";
import type { AppFilter, InstalledApp } from "../types";
import { backend, formatKb } from "../api/backend";

interface UninstallerViewProps {
  apps: InstalledApp[];
  filter: AppFilter;
  loading: boolean;
  onRefresh: () => void;
  onUninstall: (app: InstalledApp, quiet: boolean) => void;
  onForceRemove: (app: InstalledApp) => void;
  onScanLeftovers: (app: InstalledApp) => void;
  onNotify: (msg: string) => void;
}

type SortKey = "name" | "publisher" | "estimatedSizeKb" | "installDate";

export const UninstallerView: React.FC<UninstallerViewProps> = ({
  apps,
  filter,
  loading,
  onRefresh,
  onUninstall,
  onForceRemove,
  onScanLeftovers,
  onNotify,
}) => {
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortAsc, setSortAsc] = useState(true);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = apps.filter((app) => {
      if (filter === "desktop" && (app.isSystemComponent || app.source === "windows_store")) {
        return false;
      }
      if (filter === "store" && app.source !== "windows_store") return false;
      if (filter === "system" && !app.isSystemComponent) return false;
      if (filter === "tracked" && !app.trackedInstallId) return false;

      if (!q) return true;
      return (
        app.name.toLowerCase().includes(q) ||
        app.publisher.toLowerCase().includes(q) ||
        app.version.toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      let cmp = 0;
      if (sortKey === "estimatedSizeKb") {
        cmp = a.estimatedSizeKb - b.estimatedSizeKb;
      } else if (sortKey === "installDate") {
        cmp = (a.installDate ?? "").localeCompare(b.installDate ?? "");
      } else {
        cmp = a[sortKey].toLowerCase().localeCompare(b[sortKey].toLowerCase());
      }
      return sortAsc ? cmp : -cmp;
    });

    return list;
  }, [apps, filter, query, sortKey, sortAsc]);

  const selectedApp = useMemo(
    () => filtered.find((a) => a.id === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId]
  );

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc(!sortAsc);
    } else {
      setSortKey(key);
      setSortAsc(key === "name" || key === "publisher");
    }
  };

  const sourceLabel = (src: InstalledApp["source"]) => {
    switch (src) {
      case "registry64":
        return "64 位";
      case "registry32":
        return "32 位";
      case "registry_current_user":
        return "当前用户";
      case "windows_store":
        return "Store";
    }
  };

  return (
    <>
      <div className="toolbar">
        <div className="toolbar-left">
          <div className="search-box">
            <Search size={15} />
            <input
              id="app-search-input"
              className="search-input"
              placeholder="搜索应用名称、发行商或版本号..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <button
            id="btn-refresh-apps"
            className="btn"
            onClick={onRefresh}
            disabled={loading}
            title="刷新应用列表"
          >
            <RefreshCw size={14} />
            <span>刷新</span>
          </button>
        </div>

        <div className="toolbar-right">
          <button
            id="btn-scan-leftovers"
            className="btn"
            disabled={!selectedApp}
            onClick={() => selectedApp && onScanLeftovers(selectedApp)}
          >
            <Sparkles size={14} />
            <span>扫描残留</span>
          </button>
          <button
            id="btn-quiet-uninstall"
            className="btn"
            disabled={!selectedApp || !selectedApp.quietUninstallString}
            onClick={() => selectedApp && onUninstall(selectedApp, true)}
            title="使用静默参数自动卸载"
          >
            <Zap size={14} />
            <span>静默卸载</span>
          </button>
          <button
            id="btn-uninstall"
            className="btn btn-primary"
            disabled={!selectedApp}
            onClick={() => selectedApp && onUninstall(selectedApp, false)}
          >
            <Trash2 size={14} />
            <span>卸载</span>
          </button>
        </div>
      </div>

      <div className="workspace-split">
        <div className="table-pane">
          {filtered.length === 0 ? (
            <div className="empty-state">
              <Search size={28} />
              <div>没有找到匹配的应用程序</div>
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: "38%" }} onClick={() => toggleSort("name")}>
                    应用名称 <ArrowUpDown size={11} style={{ verticalAlign: "middle" }} />
                  </th>
                  <th style={{ width: "22%" }} onClick={() => toggleSort("publisher")}>
                    发行商
                  </th>
                  <th style={{ width: "13%" }}>版本</th>
                  <th style={{ width: "13%" }} onClick={() => toggleSort("estimatedSizeKb")}>
                    大小 <ArrowUpDown size={11} style={{ verticalAlign: "middle" }} />
                  </th>
                  <th style={{ width: "14%" }} onClick={() => toggleSort("installDate")}>
                    安装日期
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((app) => {
                  const isSelected = selectedApp?.id === app.id;
                  const avatarClass =
                    app.source === "windows_store"
                      ? "store"
                      : app.isSystemComponent
                      ? "sys"
                      : "";
                  return (
                    <tr
                      key={app.id}
                      className={isSelected ? "selected" : ""}
                      onClick={() => setSelectedId(app.id)}
                    >
                      <td>
                        <div className="app-name-cell">
                          <div className={`app-avatar ${avatarClass}`}>
                            {app.name.slice(0, 1).toUpperCase()}
                          </div>
                          <div className="app-title-wrap">
                            <span className="app-title-text" title={app.name}>
                              {app.name}
                            </span>
                            {app.source === "windows_store" && (
                              <span className="tag tag-green">Store</span>
                            )}
                            {app.isSystemComponent && (
                              <span className="tag tag-neutral">系统</span>
                            )}
                            {app.trackedInstallId && (
                              <span className="tag tag-blue">已追踪</span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td style={{ color: "var(--text-secondary)" }} title={app.publisher}>
                        {app.publisher || "—"}
                      </td>
                      <td className="mono" style={{ color: "var(--text-muted)" }}>
                        {app.version || "—"}
                      </td>
                      <td className="mono">{formatKb(app.estimatedSizeKb)}</td>
                      <td className="mono" style={{ color: "var(--text-muted)" }}>
                        {app.installDate ?? "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {selectedApp && (
          <aside className="inspector">
            <div className="inspector-header">
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <span className="tag tag-blue">{sourceLabel(selectedApp.source)}</span>
                {selectedApp.isWindowsInstaller && (
                  <span className="tag tag-neutral">MSI</span>
                )}
                {selectedApp.quietUninstallString && (
                  <span className="tag tag-green">支持静默</span>
                )}
              </div>
              <h2 className="inspector-title">{selectedApp.name}</h2>
              <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                {selectedApp.publisher || "未知发行商"} · v{selectedApp.version || "未知"}
              </div>
            </div>

            <div className="inspector-actions">
              <button
                className="btn btn-primary"
                onClick={() => onUninstall(selectedApp, false)}
              >
                <Trash2 size={14} />
                <span>标准卸载</span>
              </button>
              <button
                className="btn"
                onClick={() => onScanLeftovers(selectedApp)}
              >
                <Sparkles size={14} />
                <span>深度扫描</span>
              </button>
              <button
                className="btn btn-danger-ghost full-span"
                onClick={() => onForceRemove(selectedApp)}
              >
                <ShieldAlert size={14} />
                <span>强制移除（跳过卸载程序并清理残留）</span>
              </button>
            </div>

            <div className="meta-list">
              <div className="meta-row">
                <span className="meta-label">占用空间</span>
                <span className="meta-value mono">
                  {formatKb(selectedApp.estimatedSizeKb)}
                </span>
              </div>

              <div className="meta-row">
                <span className="meta-label">安装目录</span>
                <span className="meta-value mono">
                  {selectedApp.installLocation ?? "未在注册表中声明"}
                </span>
                {selectedApp.installLocation && (
                  <div>
                    <button
                      className="btn btn-sm"
                      style={{ marginTop: 4 }}
                      onClick={() => {
                        backend.openPath(selectedApp.installLocation!);
                        onNotify("已请求打开安装目录");
                      }}
                    >
                      <FolderOpen size={12} />
                      <span>在资源管理器中打开</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="meta-row">
                <span className="meta-label">注册表键</span>
                <span className="meta-value mono">{selectedApp.registryKey}</span>
                {selectedApp.source !== "windows_store" && (
                  <div>
                    <button
                      className="btn btn-sm"
                      style={{ marginTop: 4 }}
                      onClick={() => {
                        backend.openRegistryKey(selectedApp.registryKey);
                        onNotify("已请求在注册表编辑器中定位");
                      }}
                    >
                      <Database size={12} />
                      <span>在 Regedit 中查看</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="meta-row">
                <span className="meta-label">卸载命令行</span>
                <span className="meta-value mono">
                  {selectedApp.uninstallString ?? "无（可使用强制移除）"}
                </span>
              </div>
            </div>
          </aside>
        )}
      </div>
    </>
  );
};
