import React, { useMemo, useState } from "react";
import { Search, RefreshCw, Trash2, Power } from "lucide-react";
import type { StartupItem } from "../types";

interface StartupViewProps {
  items: StartupItem[];
  loading: boolean;
  onRefresh: () => void;
  onToggle: (item: StartupItem, enabled: boolean) => void;
  onDelete: (item: StartupItem) => void;
}

export const StartupView: React.FC<StartupViewProps> = ({
  items,
  loading,
  onRefresh,
  onToggle,
  onDelete,
}) => {
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        i.command.toLowerCase().includes(q) ||
        i.location.toLowerCase().includes(q)
    );
  }, [items, query]);

  const sourceBadge = (source: StartupItem["source"]) => {
    if (source.includes("folder")) return <span className="tag tag-green">启动文件夹</span>;
    if (source.includes("local_machine")) return <span className="tag tag-amber">HKLM 全局</span>;
    return <span className="tag tag-blue">HKCU 用户</span>;
  };

  return (
    <>
      <div className="toolbar">
        <div className="toolbar-left">
          <div className="search-box">
            <Search size={15} />
            <input
              id="startup-search-input"
              className="search-input"
              placeholder="搜索启动项名称、命令行或位置..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <button className="btn" onClick={onRefresh} disabled={loading}>
            <RefreshCw size={14} />
            <span>刷新</span>
          </button>
        </div>

        <div className="toolbar-right" style={{ fontSize: 12, color: "var(--text-muted)" }}>
          禁用操作通过 Windows StartupApproved 无损生效，可随时恢复
        </div>
      </div>

      <div className="table-pane">
        {filtered.length === 0 ? (
          <div className="empty-state">
            <Power size={28} />
            <div>没有找到开机启动项</div>
          </div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: "8%" }}>状态</th>
                <th style={{ width: "20%" }}>启动项名称</th>
                <th style={{ width: "13%" }}>来源</th>
                <th style={{ width: "39%" }}>启动命令行</th>
                <th style={{ width: "10%" }}>启动影响</th>
                <th style={{ width: "10%" }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => (
                <tr key={item.id}>
                  <td>
                    <button
                      className={`switch ${item.enabled ? "on" : ""}`}
                      onClick={() => onToggle(item, !item.enabled)}
                      aria-label={item.enabled ? "禁用启动项" : "启用启动项"}
                    >
                      <span className="switch-thumb" />
                    </button>
                  </td>
                  <td style={{ fontWeight: 500 }} title={item.name}>
                    {item.name}
                  </td>
                  <td>{sourceBadge(item.source)}</td>
                  <td className="mono" style={{ color: "var(--text-secondary)" }} title={item.command}>
                    {item.command}
                  </td>
                  <td>
                    <span
                      className={`tag ${
                        item.impact === "高"
                          ? "tag-red"
                          : item.impact === "中"
                          ? "tag-amber"
                          : "tag-green"
                      }`}
                    >
                      {item.impact}
                    </span>
                  </td>
                  <td>
                    <button
                      className="btn btn-sm btn-danger-ghost"
                      onClick={() => onDelete(item)}
                      title="删除启动项"
                    >
                      <Trash2 size={13} />
                      <span>删除</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
};
