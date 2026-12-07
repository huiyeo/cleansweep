import React, { useCallback, useEffect, useId, useMemo, useState } from "react";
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

type LeftoverCategoryFilter = "all" | "filesystem" | "registry";

interface LeftoverModalProps {
  appName: string;
  items: LeftoverItem[];
  cleaning: boolean;
  report: CleanupReport | null;
  onClean: (selected: LeftoverItem[]) => void;
  onClose: () => void;
}

function isRegistryLeftover(item: LeftoverItem): boolean {
  return item.kind === "registry_key";
}

function getDefaultSelectedIds(items: LeftoverItem[]): Set<string> {
  return new Set(items.filter((i) => i.selectedByDefault).map((i) => i.id));
}

export const LeftoverModal: React.FC<LeftoverModalProps> = ({
  appName,
  items,
  cleaning,
  report,
  onClean,
  onClose,
}) => {
  const titleId = useId();
  const [category, setCategory] = useState<LeftoverCategoryFilter>("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() =>
    getDefaultSelectedIds(items)
  );

  const itemsSignature = useMemo(
    () => items.map((i) => `${i.id}:${i.selectedByDefault ? "1" : "0"}`).join("|"),
    [items]
  );

  useEffect(() => {
    setSelectedIds(getDefaultSelectedIds(items));
    setCategory("all");
  }, [itemsSignature]);

  const handleRequestClose = useCallback(() => {
    if (cleaning) return;
    onClose();
  }, [cleaning, onClose]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !cleaning) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [cleaning, onClose]);

  const filesystemCount = useMemo(
    () => items.filter((i) => !isRegistryLeftover(i)).length,
    [items]
  );

  const registryCount = useMemo(
    () => items.filter((i) => isRegistryLeftover(i)).length,
    [items]
  );

  const visibleItems = useMemo(() => {
    if (category === "filesystem") {
      return items.filter((i) => !isRegistryLeftover(i));
    }
    if (category === "registry") {
      return items.filter((i) => isRegistryLeftover(i));
    }
    return items;
  }, [category, items]);

  const selectedItems = useMemo(
    () => items.filter((i) => selectedIds.has(i.id)),
    [items, selectedIds]
  );

  const totalSelectedBytes = useMemo(
    () => selectedItems.reduce((acc, i) => acc + i.sizeBytes, 0),
    [selectedItems]
  );

  const toggle = (id: string) => {
    if (cleaning) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAll = () => {
    setSelectedIds(new Set(items.map((i) => i.id)));
  };

  const selectRecommendedOnly = () => {
    setSelectedIds(new Set(items.filter((i) => i.risk !== "review").map((i) => i.id)));
  };

  const deselectAll = () => {
    setSelectedIds(new Set());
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
    <div
      className="modal-backdrop"
      data-testid="leftover-modal-backdrop"
      onClick={handleRequestClose}
    >
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <h3 id={titleId} style={{ margin: 0, fontSize: 16 }}>
              残留深度扫描向导 — {appName}
            </h3>
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
              发现 {items.length} 项关联文件与注册表残留，所有删除操作均受系统路径安全白名单保护
            </div>
          </div>
          <button
            type="button"
            className="btn btn-icon"
            onClick={handleRequestClose}
            disabled={cleaning}
            aria-label="关闭"
          >
            <X size={16} />
          </button>
        </div>

        {!report && items.length > 0 && (
          <div className="leftover-controls-bar">
            <div
              className="leftover-filter-tabs"
              role="tablist"
              aria-label="残留分类筛选"
            >
              <button
                type="button"
                role="tab"
                aria-selected={category === "all"}
                className={`leftover-filter-tab ${category === "all" ? "is-active" : ""}`}
                onClick={() => setCategory("all")}
              >
                全部 ({items.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={category === "filesystem"}
                className={`leftover-filter-tab ${category === "filesystem" ? "is-active" : ""}`}
                onClick={() => setCategory("filesystem")}
              >
                文件系统 ({filesystemCount})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={category === "registry"}
                className={`leftover-filter-tab ${category === "registry" ? "is-active" : ""}`}
                onClick={() => setCategory("registry")}
              >
                注册表 ({registryCount})
              </button>
            </div>

            <div className="leftover-bulk-actions" role="group" aria-label="批量选择">
              <button
                type="button"
                className="btn btn-sm"
                disabled={cleaning}
                onClick={selectAll}
              >
                全选
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={cleaning}
                onClick={selectRecommendedOnly}
              >
                仅选推荐项
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={cleaning}
                onClick={deselectAll}
              >
                取消全选
              </button>
            </div>
          </div>
        )}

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
          ) : visibleItems.length === 0 ? (
            <div className="empty-state" style={{ padding: "32px 12px" }}>
              <div>当前分类下无残留项</div>
            </div>
          ) : (
            visibleItems.map((item) => (
              <label
                key={item.id}
                className={`leftover-row ${cleaning ? "is-disabled" : ""}`}
              >
                <input
                  type="checkbox"
                  checked={selectedIds.has(item.id)}
                  disabled={cleaning}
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
              <button type="button" className="btn btn-primary" onClick={handleRequestClose}>
                完成
              </button>
            </>
          ) : (
            <>
              <span
                data-testid="leftover-selection-summary"
                style={{ fontSize: 12, color: "var(--text-muted)" }}
              >
                已选 {selectedItems.length} / {items.length} 项（预计释放{" "}
                {formatBytes(totalSelectedBytes)}）
              </span>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className="btn"
                  disabled={cleaning}
                  onClick={handleRequestClose}
                >
                  取消
                </button>
                <button
                  id="btn-confirm-clean-leftovers"
                  type="button"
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
