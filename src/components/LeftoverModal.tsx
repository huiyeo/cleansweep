import React, { useMemo, useState } from "react";
import {
  X,
  Folder,
  FileText,
  Database,
  Link2,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  Trash2,
} from "lucide-react";
import type { CleanupReport, LeftoverItem } from "../types";
import { formatBytes } from "../api/backend";

interface LeftoverModalProps {
  appName: string;
  items: LeftoverItem[];
  cleaning: boolean;
  report: CleanupReport | null;
  onClean: (selected: LeftoverItem[]) => void;
  onClose: () => void;
}

export const LeftoverModal: React.FC<LeftoverModalProps> = ({
  appName,
  items,
  cleaning,
  report,
  onClean,
  onClose,
}) => {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(items.filter((i) => i.selectedByDefault).map((i) => i.id))
  );

  const selectedItems = useMemo(
    () => items.filter((i) => selectedIds.has(i.id)),
    [items, selectedIds]
  );

  const totalSelectedBytes = useMemo(
    () => selectedItems.reduce((acc, i) => acc + i.sizeBytes, 0),
    [selectedItems]
  );

  const toggle = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectSafeOnly = () => {
    setSelectedIds(
      new Set(items.filter((i) => i.risk !== "review").map((i) => i.id))
    );
  };

  const renderIcon = (kind: LeftoverItem["kind"]) => {
    switch (kind) {
      case "directory":
        return <Folder size={15} color="var(--accent)" />;
      case "registry_key":
        return <Database size={15} color="var(--warning)" />;
      case "shortcut":
        return <Link2 size={15} color="var(--text-muted)" />;
      default:
        return <FileText size={15} color="var(--text-secondary)" />;
    }
  };

  const renderRisk = (risk: LeftoverItem["risk"]) => {
    if (risk === "safe") {
      return (
        <span className="tag tag-green">
          <ShieldCheck size={11} /> 安全清理
        </span>
      );
    }
    if (risk === "moderate") {
      return <span className="tag tag-blue">常规残留</span>;
    }
    return (
      <span className="tag tag-amber">
        <AlertTriangle size={11} /> 建议人工确认
      </span>
    );
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3 style={{ margin: 0, fontSize: 16 }}>
              残留深度扫描向导 — {appName}
            </h3>
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
              发现 {items.length} 项关联文件与注册表残留，所有删除操作均受系统路径安全白名单保护
            </div>
          </div>
          <button className="btn btn-icon" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          {report ? (
            <div className="empty-state" style={{ padding: "32px 12px" }}>
              <CheckCircle2 size={38} color="var(--success)" />
              <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text-primary)" }}>
                清理完成
              </div>
              <div>
                已成功移除 <strong>{report.removedCount}</strong> 项残留，释放约{" "}
                <strong>{formatBytes(report.freedBytes)}</strong> 磁盘空间
              </div>
              {report.failures.length > 0 && (
                <div style={{ width: "100%", textAlign: "left", marginTop: 12 }}>
                  <div style={{ fontSize: 12, color: "var(--danger)", fontWeight: 600 }}>
                    以下 {report.failures.length} 项未能移除（可能正被占用或受安全策略保护）：
                  </div>
                  {report.failures.map((f) => (
                    <div key={f.path} className="mono" style={{ marginTop: 4 }}>
                      {f.path} — {f.error}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : items.length === 0 ? (
            <div className="empty-state">
              <ShieldCheck size={34} color="var(--success)" />
              <div>未发现明显的文件或注册表残留，非常干净！</div>
            </div>
          ) : (
            items.map((item) => (
              <label key={item.id} className="leftover-row">
                <input
                  type="checkbox"
                  checked={selectedIds.has(item.id)}
                  onChange={() => toggle(item.id)}
                  style={{ marginTop: 3 }}
                />
                <div style={{ marginTop: 2 }}>{renderIcon(item.kind)}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <span className="mono" style={{ fontWeight: 500, wordBreak: "break-all" }}>
                      {item.path}
                    </span>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                      {item.sizeBytes > 0 && (
                        <span className="mono" style={{ color: "var(--text-muted)" }}>
                          {formatBytes(item.sizeBytes)}
                        </span>
                      )}
                      {renderRisk(item.risk)}
                    </div>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 3 }}>
                    {item.reason}
                  </div>
                </div>
              </label>
            ))
          )}
        </div>

        <div className="modal-footer">
          {report ? (
            <>
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
                系统保持整洁
              </span>
              <button className="btn btn-primary" onClick={onClose}>
                完成
              </button>
            </>
          ) : (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <button className="btn btn-sm" onClick={selectSafeOnly}>
                  仅选推荐项
                </button>
                <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
                  已选 {selectedItems.length} / {items.length} 项（预计释放{" "}
                  {formatBytes(totalSelectedBytes)}）
                </span>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn" onClick={onClose}>
                  取消
                </button>
                <button
                  id="btn-confirm-clean-leftovers"
                  className="btn btn-danger"
                  disabled={selectedItems.length === 0 || cleaning}
                  onClick={() => onClean(selectedItems)}
                >
                  <Trash2 size={14} />
                  <span>{cleaning ? "正在清理..." : "立即清理所选项"}</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
