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

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Keeps the keyboard inside a dialog and gives focus back afterwards.
 *
 * Without this, Tab walked out of the modal into the page behind it (which is inert to the eye but
 * still in the tab order), and closing left focus on <body>, so a keyboard user lost their place.
 * The element that had focus is remembered and restored; the first focusable descendant is focused
 * on open, falling back to the dialog itself.
 */
const useModalFocus = (open: boolean, ref: React.RefObject<HTMLElement | null>) => {
  React.useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const container = ref.current;
    if (!container) return;

    const focusables = () =>
      [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((node) => node.offsetParent !== null);
    const first = focusables()[0];
    (first ?? container).focus({ preventScroll: true });

    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const items = focusables();
      if (items.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }
      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (event.shiftKey && (active === firstItem || active === container)) {
        event.preventDefault();
        lastItem.focus();
      } else if (!event.shiftKey && active === lastItem) {
        event.preventDefault();
        firstItem.focus();
      }
    };

    document.addEventListener("keydown", handler, true);
    return () => {
      document.removeEventListener("keydown", handler, true);
      // Only take focus back if it is still somewhere in the dialog (or nowhere): a screen change
      // that already moved it must not be undone.
      if (!document.activeElement || container.contains(document.activeElement)) {
        previous?.focus?.({ preventScroll: true });
      }
    };
  }, [open, ref]);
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
  const dialogRef = React.useRef<HTMLDivElement | null>(null);
  useEscape(open, () => dismissible && onClose());
  useModalFocus(open, dialogRef);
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
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : "Dialog"}
        tabIndex={-1}
        className={cn(
          "relative w-full animate-fade-in rounded-xl border glass-strong shadow-pop outline-none",
          sizes[size],
        )}
      >
        {(title || dismissible) && (
          <div className="flex items-start justify-between gap-4 border-b border-line px-4 py-3">
            <div>
              {title && <div className="text-md font-medium text-ink">{title}</div>}
              {description && <div className="mt-0.5 text-base leading-relaxed text-muted">{description}</div>}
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
    target,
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
  const panelRef = React.useRef<HTMLElement | null>(null);
  useEscape(open, onClose);
  useModalFocus(open, panelRef);

  if (!target || !open) return null;
  return createPortal(
    <div className="fixed inset-0 z-40 flex justify-end">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-[1px]" onClick={onClose} aria-hidden />
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : "Details"}
        tabIndex={-1}
        className={cn(
          "relative flex h-full w-full animate-slide-in flex-col border-l glass-strong shadow-pop outline-none",
          width === "wide" ? "max-w-[560px]" : "max-w-[420px]",
        )}
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0">
            {/* Wraps: a metric name longer than a phone is wide was cut with an ellipsis, in the one place that explains the metric. */}
            {title && <div className="break-words text-md font-medium text-ink">{title}</div>}
            {subtitle && <div className="mt-0.5 text-sm text-muted">{subtitle}</div>}
          </div>
          <IconButton label="Close panel" onClick={onClose} size="xs" className="shrink-0">
            <X className="h-3.5 w-3.5" />
          </IconButton>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
        {footer && <div className="border-t border-line px-4 py-3">{footer}</div>}
      </aside>
    </div>,
    target,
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
        "pointer-events-none absolute left-1/2 z-50 w-max max-w-[280px] -translate-x-1/2 rounded-md border border-line bg-raised px-2 py-1.5 text-sm leading-snug text-muted opacity-0 shadow-pop transition-opacity duration-150 group-hover/tt:opacity-100 group-focus-within/tt:opacity-100",
        side === "top" ? "bottom-[calc(100%+6px)]" : "top-[calc(100%+6px)]",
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

export const TOASTER_CONTAINER_CLASS =
  "pointer-events-none fixed inset-x-4 bottom-[calc(6rem+env(safe-area-inset-bottom))] z-[60] mx-auto flex w-[min(340px,calc(100vw-2rem))] flex-col gap-2 lg:inset-x-auto lg:bottom-4 lg:right-4 lg:mx-0";

export const Toaster = () => {
  const toasts = useUIStore((s) => s.toasts);
  const dismiss = useUIStore((s) => s.dismissToast);
  const target = usePortalTarget();
  if (!target || toasts.length === 0) return null;
  return createPortal(
    // Never wider than the screen: at 320 px a fixed 340 px column started 36 px left of the edge and cut every message.
    <div className={TOASTER_CONTAINER_CLASS} data-testid="toasts">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cn(
            "pointer-events-auto animate-fade-in rounded-lg border px-3 py-2.5 shadow-pop",
            TOAST_TONE[t.tone],
          )}
          role="status"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-md font-medium text-ink">{t.title}</div>
              {t.description && <div className="mt-0.5 text-sm leading-snug text-muted">{t.description}</div>}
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
    target,
  );
};
