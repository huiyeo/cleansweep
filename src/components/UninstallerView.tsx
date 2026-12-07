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
  Loader2,
  Clock,
  AlertTriangle,
} from "lucide-react";
import type { AppFilter, InstalledApp, UninstallSessionUiState } from "../types";
import { formatKb } from "../api/backend";

interface UninstallerViewProps {
  apps: InstalledApp[];
  filter: AppFilter;
  loading: boolean;
  uninstallSession: UninstallSessionUiState | null;
  uninstallActionBusy: boolean;
  onRefresh: () => void;
  onUninstall: (app: InstalledApp, quiet: boolean) => void;
  onConfirmUninstallComplete: () => void;
  onCancelUninstallSession: () => void;
  onForceRemove: (app: InstalledApp) => void;
  onScanLeftovers: (app: InstalledApp) => void;
  onOpenPath: (path: string) => void;
  onOpenRegistryKey: (keyPath: string) => void;
}

type SortKey = "name" | "publisher" | "estimatedSizeKb" | "installDate";

function hasStandardUninstallCommand(app: InstalledApp | null): boolean {
  if (!app) return false;
  return app.source === "windows_store" || Boolean(app.uninstallString?.trim());
}

function hasQuietUninstallCommand(app: InstalledApp | null): boolean {
  if (!app) return false;
  return app.source === "windows_store" || Boolean(app.quietUninstallString?.trim());
}

export const UninstallerView: React.FC<UninstallerViewProps> = ({
  apps,
  filter,
  loading,
  uninstallSession,
  uninstallActionBusy,
  onRefresh,
  onUninstall,
  onConfirmUninstallComplete,
  onCancelUninstallSession,
  onForceRemove,
  onScanLeftovers,
  onOpenPath,
  onOpenRegistryKey,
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

  const sessionLocked = uninstallSession !== null;
  const sessionLockHint = uninstallSession
    ? `当前正在卸载 ${uninstallSession.app.name}，请等待完成或取消后再试`
    : undefined;
  const canStandardUninstall = hasStandardUninstallCommand(selectedApp);
  const canQuietUninstall = hasQuietUninstallCommand(selectedApp);
  const standardUninstallTooltip = sessionLocked
    ? sessionLockHint
    : !canStandardUninstall
    ? "该应用未提供原生卸载命令，请使用“强制移除”清理"
    : undefined;
  const quietUninstallTooltip = sessionLocked
    ? sessionLockHint
    : !canQuietUninstall
    ? "该应用未提供静默卸载命令"
    : "使用静默参数自动卸载";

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
            disabled={!selectedApp || sessionLocked || !canQuietUninstall}
            onClick={() => selectedApp && onUninstall(selectedApp, true)}
            title={quietUninstallTooltip}
          >
            <Zap size={14} />
            <span>静默卸载</span>
          </button>
          <button
            id="btn-uninstall"
            className="btn btn-primary"
            disabled={!selectedApp || sessionLocked || !canStandardUninstall}
            onClick={() => selectedApp && onUninstall(selectedApp, false)}
            title={standardUninstallTooltip}
          >
            <Trash2 size={14} />
            <span>卸载</span>
          </button>
        </div>
      </div>

      {uninstallSession && (
        <div
          className={`uninstall-session-banner ${
            uninstallSession.phase === "awaiting_completion_gate" ? "is-waiting" : ""
          }`}
          data-testid="uninstall-session-banner"
          role="status"
          aria-live="polite"
        >
          <div className="uninstall-session-info">
            <span className="uninstall-session-icon" aria-hidden="true">
              {uninstallSession.phase === "running_uninstaller" ? (
                <Loader2 size={18} className="spin" />
              ) : (
                <Clock size={18} />
              )}
            </span>
            <div className="uninstall-session-copy">
              <div className="uninstall-session-title">
                {uninstallSession.phase === "running_uninstaller"
                  ? `正在卸载 ${uninstallSession.app.name}（${
                      uninstallSession.quiet ? "静默卸载" : "标准卸载"
                    }）`
                  : `等待卸载完成确认 — ${uninstallSession.app.name}`}
              </div>
              <div className="uninstall-session-desc">
                {uninstallSession.phase === "running_uninstaller"
                  ? uninstallSession.message
                  : "卸载程序已退出，但该应用仍在系统中注册。CleanSweep 每 2 秒自动检测一次，检测到移除后将自动进入残留扫描。"}
              </div>
            </div>
          </div>

          {uninstallSession.phase === "awaiting_completion_gate" && (
            <div className="uninstall-session-actions">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={uninstallActionBusy}
                onClick={onConfirmUninstallComplete}
              >
                <Sparkles size={13} />
                <span>我已完成卸载，扫描残留</span>
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={uninstallActionBusy}
                onClick={onCancelUninstallSession}
              >
                <span>取消</span>
              </button>
            </div>
          )}
        </div>
      )}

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
                disabled={sessionLocked || !canStandardUninstall}
                title={standardUninstallTooltip}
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
                disabled={sessionLocked}
                title={sessionLockHint}
                onClick={() => onForceRemove(selectedApp)}
              >
                <ShieldAlert size={14} />
                <span>强制移除（跳过卸载程序并清理残留）</span>
              </button>
            </div>

            {sessionLocked && (
              <div className="inspector-notice inspector-notice-info" data-testid="session-lock-hint">
                <Clock size={14} aria-hidden="true" />
                <span>{sessionLockHint}</span>
              </div>
            )}

            {!canStandardUninstall && (
              <div
                className="inspector-notice inspector-notice-warning"
                data-testid="missing-uninstall-guidance"
              >
                <AlertTriangle size={14} aria-hidden="true" />
                <span>
                  该应用未提供原生卸载命令，标准卸载已禁用。请使用上方的“强制移除”直接扫描并清理残留项。
                </span>
              </div>
            )}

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
                      onClick={() => onOpenPath(selectedApp.installLocation!)}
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
                      onClick={() => onOpenRegistryKey(selectedApp.registryKey)}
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
