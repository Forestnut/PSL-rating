"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { IconButton } from "./Button";
import { useUIStore, type ToastTone } from "@/store/ui";

const usePortalTarget = () => {
  const [target, setTarget] = React.useState<HTMLElement | null>(null);
  React.useEffect(() => {
    setTarget(document.body);
  }, []);
  return target;
};

const useEscape = (active: boolean, onEscape: () => void) => {
  React.useEffect(() => {
    if (!active) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onEscape();
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [active, onEscape]);
};

export const Modal = ({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
  dismissible = true,
}: {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
  dismissible?: boolean;
}) => {
  const target = usePortalTarget();
  useEscape(open, () => dismissible && onClose());
  const sizes = { sm: "max-w-sm", md: "max-w-lg", lg: "max-w-2xl", xl: "max-w-4xl" };

  React.useEffect(() => {
    if (!open) return;
    const original = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = original;
    };
  }, [open]);

  if (!target || !open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 pt-[8vh]">
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-[2px]"
        onClick={() => dismissible && onClose()}
        aria-hidden
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : "Dialog"}
        className={cn("relative w-full animate-fade-in rounded-xl border border-line bg-panel shadow-pop", sizes[size])}
      >
        {(title || dismissible) && (
          <div className="flex items-start justify-between gap-4 border-b border-line px-4 py-3">
            <div>
              {title && <div className="text-sm font-medium text-ink">{title}</div>}
              {description && <div className="mt-0.5 text-xs leading-relaxed text-muted">{description}</div>}
            </div>
            {dismissible && (
              <IconButton label="Close" onClick={onClose} size="xs">
                <X className="h-3.5 w-3.5" />
              </IconButton>
            )}
          </div>
        )}
        <div className="px-4 py-4">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 border-t border-line px-4 py-3">{footer}</div>}
      </div>
    </div>,
    target
  );
};

export const Sheet = ({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  width = "wide",
}: {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: "normal" | "wide";
}) => {
  const target = usePortalTarget();
  useEscape(open, onClose);

  if (!target || !open) return null;
  return createPortal(
    <div className="fixed inset-0 z-40 flex justify-end">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-[1px]" onClick={onClose} aria-hidden />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : "Details"}
        className={cn(
          "relative flex h-full w-full animate-slide-in flex-col border-l border-line bg-panel shadow-pop",
          width === "wide" ? "max-w-[560px]" : "max-w-[420px]"
        )}
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0">
            {/* Wraps: a metric name longer than a phone is wide was cut with an ellipsis, in the one place that explains the metric. */}
            {title && <div className="break-words text-sm font-medium text-ink">{title}</div>}
            {subtitle && <div className="mt-0.5 text-[11px] text-muted">{subtitle}</div>}
          </div>
          <IconButton label="Close panel" onClick={onClose} size="xs" className="shrink-0">
            <X className="h-3.5 w-3.5" />
          </IconButton>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
        {footer && <div className="border-t border-line px-4 py-3">{footer}</div>}
      </aside>
    </div>,
    target
  );
};

export const Tooltip = ({
  content,
  children,
  side = "top",
  className,
}: {
  content: React.ReactNode;
  children: React.ReactNode;
  side?: "top" | "bottom";
  className?: string;
}) => (
  <span className={cn("group/tt relative inline-flex", className)}>
    {children}
    <span
      role="tooltip"
      className={cn(
        "pointer-events-none absolute left-1/2 z-50 w-max max-w-[280px] -translate-x-1/2 rounded-md border border-line bg-raised px-2 py-1.5 text-[11px] leading-snug text-muted opacity-0 shadow-pop transition-opacity duration-150 group-hover/tt:opacity-100 group-focus-within/tt:opacity-100",
        side === "top" ? "bottom-[calc(100%+6px)]" : "top-[calc(100%+6px)]"
      )}
    >
      {content}
    </span>
  </span>
);

const TOAST_TONE: Record<ToastTone, string> = {
  info: "border-line bg-raised",
  success: "border-good/30 bg-good/[0.08]",
  warn: "border-warn/30 bg-warn/[0.08]",
  error: "border-bad/30 bg-bad/[0.08]",
};

export const Toaster = () => {
  const toasts = useUIStore((s) => s.toasts);
  const dismiss = useUIStore((s) => s.dismissToast);
  const target = usePortalTarget();
  if (!target || toasts.length === 0) return null;
  return createPortal(
    // Never wider than the screen: at 320 px a fixed 340 px column started 36 px left of the edge and cut every message.
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[min(340px,calc(100vw-2rem))] flex-col gap-2" data-testid="toasts">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cn("pointer-events-auto animate-fade-in rounded-lg border px-3 py-2.5 shadow-pop", TOAST_TONE[t.tone])}
          role="status"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-ink">{t.title}</div>
              {t.description && <div className="mt-0.5 text-[11px] leading-snug text-muted">{t.description}</div>}
            </div>
            <button
              onClick={() => dismiss(t.id)}
              aria-label="Dismiss notification"
              className="shrink-0 rounded p-0.5 text-faint hover:text-ink"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      ))}
    </div>,
    target
  );
};
