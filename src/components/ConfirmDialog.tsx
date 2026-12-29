import React, { useEffect } from "react";
import { AlertTriangle, X } from "lucide-react";

interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  description: string;
  detail?: string | null;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  isOpen,
  title,
  description,
  detail,
  confirmLabel = "确认删除",
  cancelLabel = "取消",
  danger = true,
  onConfirm,
  onCancel,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, onCancel]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="dpf-confirm-title"
      onClick={onCancel}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 px-4 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="dpf-pop-in w-full max-w-[360px] rounded-2xl border border-white/[0.12] bg-[#181B29]/95 p-5 text-white shadow-[0_24px_80px_rgba(0,0,0,0.75)] backdrop-blur-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ring-1 ${
                danger
                  ? "bg-rose-500/15 text-rose-400 ring-rose-500/30"
                  : "bg-dy-accent/15 text-dy-accent ring-dy-accent/30"
              }`}
            >
              <AlertTriangle className="h-4 w-4" />
            </div>
            <h3
              id="dpf-confirm-title"
              className="text-sm font-semibold leading-snug text-white"
            >
              {title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="关闭弹窗"
            className="rounded-lg p-1 text-dy-muted transition hover:bg-white/[0.08] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-3 text-xs leading-relaxed text-white/75">
          {description}
        </p>

        {detail && (
          <div className="mt-2.5 rounded-xl border border-white/[0.07] bg-black/25 px-3 py-2 text-[11px] leading-relaxed text-dy-muted">
            {detail}
          </div>
        )}

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[40px] rounded-xl border border-white/10 bg-white/[0.05] px-4 py-2 text-xs font-medium text-white/85 transition hover:bg-white/[0.1] active:scale-[0.98]"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`min-h-[40px] rounded-xl px-4 py-2 text-xs font-medium text-white transition active:scale-[0.98] ${
              danger
                ? "bg-rose-600 shadow-lg shadow-rose-600/25 hover:bg-rose-500"
                : "bg-dy-accent shadow-lg shadow-dy-accent/25 hover:bg-dy-accent/90"
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
