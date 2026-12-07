import React, { useEffect, useId } from "react";
import { AlertTriangle, ShieldAlert, X } from "lucide-react";

export interface ConfirmDialogProps {
  title: string;
  description: string;
  details?: string[];
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  title,
  description,
  details = [],
  confirmLabel = "确认",
  cancelLabel = "取消",
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}) => {
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        onCancel();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [busy, onCancel]);

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!busy) onCancel();
      }}
    >
      <div
        className="modal-card confirm-dialog-card"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="confirm-dialog-header">
            <span
              className={`confirm-dialog-icon ${danger ? "is-danger" : ""}`}
              aria-hidden="true"
            >
              {danger ? <ShieldAlert size={18} /> : <AlertTriangle size={18} />}
            </span>
            <h3 id={titleId} className="confirm-dialog-title">
              {title}
            </h3>
          </div>
          <button
            type="button"
            className="btn btn-icon"
            onClick={onCancel}
            disabled={busy}
            aria-label="关闭确认对话框"
          >
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <p id={descriptionId} className="confirm-dialog-description">
            {description}
          </p>
          {details.length > 0 && (
            <div className="confirm-dialog-details mono">
              {details.map((line, index) => (
                <div key={`${index}-${line}`}>{line}</div>
              ))}
            </div>
          )}
        </div>

        <div className="modal-footer confirm-dialog-footer">
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`btn ${danger ? "btn-danger" : "btn-primary"}`}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? "正在执行..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
