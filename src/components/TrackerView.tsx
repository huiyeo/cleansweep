import React, { useState } from "react";
import {
  Radar,
  Play,
  Square,
  RotateCcw,
  Trash2,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  FilePlus,
  Database,
} from "lucide-react";
import type { ActiveTrackingSession, TrackedInstallation } from "../types";
import { formatBytes } from "../api/backend";

interface TrackerViewProps {
  activeSession: ActiveTrackingSession | null;
  records: TrackedInstallation[];
  busy: boolean;
  onStartTracking: (appName: string, installerPath: string, launch: boolean) => void;
  onFinishTracking: () => void;
  onCancelTracking: () => void;
  onRollback: (record: TrackedInstallation) => void;
  onDeleteRecord: (record: TrackedInstallation) => void;
}

export const TrackerView: React.FC<TrackerViewProps> = ({
  activeSession,
  records,
  busy,
  onStartTracking,
  onFinishTracking,
  onCancelTracking,
  onRollback,
  onDeleteRecord,
}) => {
  const [appName, setAppName] = useState("");
  const [installerPath, setInstallerPath] = useState("");
  const [launchInstaller, setLaunchInstaller] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const handleStart = (e: React.FormEvent) => {
    e.preventDefault();
    if (!appName.trim()) return;
    onStartTracking(appName.trim(), installerPath.trim(), launchInstaller);
  };

  return (
    <div className="tracker-layout">
      <section className="panel-card">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">快照式安装跟踪器 (Install Tracker)</h2>
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 3 }}>
              在运行软件安装包前拍摄文件系统与注册表基线快照，安装完成后精确计算变更清单，支持日后一键完整回滚
            </div>
          </div>
        </div>

        {activeSession ? (
          <div className="active-banner">
            <div>
              <div style={{ fontWeight: 700, display: "flex", alignItems: "center", gap: 8 }}>
                <Radar size={16} />
                <span>正在追踪安装：{activeSession.appName}</span>
              </div>
              <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 4 }}>
                基线快照已就绪（监控 {activeSession.watchPaths.length} 个系统目录，已索引{" "}
                {activeSession.baselineFsCount.toLocaleString()} 个文件项与{" "}
                {activeSession.baselineRegCount.toLocaleString()} 个注册表键）。
                请在软件安装向导结束后点击“完成并对比差异”。
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
              <button className="btn" onClick={onCancelTracking} disabled={busy}>
                取消
              </button>
              <button
                id="btn-finish-tracking"
                className="btn btn-primary"
                onClick={onFinishTracking}
                disabled={busy}
              >
                <Square size={13} />
                <span>{busy ? "正在对比快照..." : "完成并对比差异"}</span>
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleStart}>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="tracker-app-name">软件名称 *</label>
                <input
                  id="tracker-app-name"
                  className="text-input"
                  placeholder="例如：PotPlayer / OBS Studio"
                  value={appName}
                  onChange={(e) => setAppName(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="tracker-installer-path">安装包路径（可选，支持 .exe / .msi）</label>
                <input
                  id="tracker-installer-path"
                  className="text-input mono"
                  placeholder="C:\Users\Administrator\Downloads\Setup.exe"
                  value={installerPath}
                  onChange={(e) => setInstallerPath(e.target.value)}
                />
              </div>
              <button
                id="btn-start-tracking"
                type="submit"
                className="btn btn-primary"
                disabled={busy || !appName.trim()}
              >
                <Play size={14} />
                <span>{busy ? "正在建立基线快照..." : "开始追踪"}</span>
              </button>
            </div>

            <label
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                marginTop: 10,
                fontSize: 12,
                color: "var(--text-secondary)",
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={launchInstaller}
                onChange={(e) => setLaunchInstaller(e.target.checked)}
              />
              <span>基线快照完成后自动启动指定的安装包</span>
            </label>
          </form>
        )}
      </section>

      <section className="panel-card">
        <div className="panel-header">
          <h2 className="panel-title">已追踪的安装记录 ({records.length})</h2>
        </div>

        {records.length === 0 ? (
          <div className="empty-state" style={{ padding: "30px 16px" }}>
            <Radar size={28} />
            <div>暂无追踪记录。下次安装新软件前，可先在上方启动一次快照追踪。</div>
          </div>
        ) : (
          <div className="tracked-list">
            {records.map((rec) => {
              const isOpen = expandedId === rec.id;
              return (
                <div key={rec.id} className="tracked-card">
                  <div className="tracked-card-top">
                    <div
                      style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}
                      onClick={() => setExpandedId(isOpen ? null : rec.id)}
                    >
                      {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                      <div>
                        <div style={{ fontWeight: 600 }}>{rec.appName}</div>
                        <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                          记录于 {new Date(rec.trackedAt).toLocaleString()} · 体积{" "}
                          {formatBytes(rec.totalSizeBytes)}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span className="tag tag-blue">
                        <FolderPlus size={11} /> {rec.createdDirectories.length} 目录
                      </span>
                      <span className="tag tag-neutral">
                        <FilePlus size={11} /> {rec.createdFiles.length} 文件
                      </span>
                      <span className="tag tag-amber">
                        <Database size={11} /> {rec.createdRegistryKeys.length} 注册表
                      </span>

                      <button
                        className="btn btn-sm btn-danger"
                        onClick={() => onRollback(rec)}
                        disabled={busy}
                      >
                        <RotateCcw size={12} />
                        <span>彻底回滚卸载</span>
                      </button>
                      <button
                        className="btn btn-sm btn-icon"
                        onClick={() => onDeleteRecord(rec)}
                        title="仅移除追踪记录（不删文件）"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="diff-list mono">
                      {rec.createdDirectories.map((d) => (
                        <div key={d}>[DIR] {d}</div>
                      ))}
                      {rec.createdFiles.map((f) => (
                        <div key={f}>[FILE] {f}</div>
                      ))}
                      {rec.createdRegistryKeys.map((k) => (
                        <div key={k} style={{ color: "var(--warning)" }}>
                          [REG] {k}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
