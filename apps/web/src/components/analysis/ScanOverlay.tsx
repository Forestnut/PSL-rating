import * as React from "react";
import { createPortal } from "react-dom";
import { motion } from "motion/react";
import { ScanFace } from "lucide-react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { pickLocale, useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export interface ScanOverlayProps {
  open: boolean;
  step?: string;
  viewLabel?: string;
  progress?: number;
  detail?: string;
  previewUrl?: string | null;
}

/**
 * Full-screen dark-glass scanning overlay shown while creating an analysis and running local
 * multi-view landmark detection.
 */
export function ScanOverlay({ open, step, viewLabel, progress = 0, detail, previewUrl }: ScanOverlayProps) {
  const reduced = useReducedMotion();
  const locale = useLocale();
  const L = (en: string, pl: string) => pickLocale(locale, { en, pl });
  const resolvedStep = step ?? L("Scanning face geometry…", "Skanowanie geometrii twarzy…");
  const resolvedDetail =
    detail ??
    L(
      "Everything runs locally in your browser. Nothing is uploaded.",
      "Wszystko działa lokalnie w przeglądarce. Nic nie jest wysyłane.",
    );
  const resolvedViewLabel = viewLabel ?? L("Local scan", "Skan lokalny");
  const [portalTarget, setPortalTarget] = React.useState<HTMLElement | null>(null);

  React.useEffect(() => {
    setPortalTarget(document.body);
  }, []);

  React.useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  if (!open) return null;

  const pct = Math.round(Math.max(0, Math.min(100, Number.isFinite(progress) ? progress : 0)));

  const content = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={L("Scanning photographs", "Skanowanie zdjęć")}
      data-testid="scan-overlay"
      data-reduced-motion={reduced ? "true" : "false"}
    >
      <div className="relative w-full max-w-md overflow-hidden rounded-2xl border border-white/15 bg-[#0a0f18]/95 p-6 text-slate-100 shadow-[0_28px_90px_-18px_rgba(0,0,0,0.9)] backdrop-blur-2xl">
        {/* Top rim highlight */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-300/60 to-transparent"
        />

        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/30 bg-cyan-400/10 px-2.5 py-0.5 text-xs font-medium uppercase tracking-[0.1em] text-cyan-300">
            <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full bg-cyan-300", !reduced && "animate-pulse")} />
            {resolvedViewLabel}
          </span>
          <span className="numeric text-xs text-slate-400" data-testid="scan-percent">
            {`${pct}%`}
          </span>
        </div>

        {/* Scanner reticle stage */}
        <div className="relative mx-auto mt-5 flex h-44 w-44 items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-[#05080f]">
          {previewUrl && (
            <img src={previewUrl} alt="" className="absolute inset-0 h-full w-full object-cover opacity-50" />
          )}

          {/* Subtle vignette over photo */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_35%,rgba(5,8,15,0.85)_100%)]"
          />

          {/* Corner brackets */}
          <span
            aria-hidden
            className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 rounded-tl border-l-2 border-t-2 border-cyan-300/70"
          />
          <span
            aria-hidden
            className="pointer-events-none absolute right-2.5 top-2.5 h-3.5 w-3.5 rounded-tr border-r-2 border-t-2 border-cyan-300/70"
          />
          <span
            aria-hidden
            className="pointer-events-none absolute bottom-2.5 left-2.5 h-3.5 w-3.5 rounded-bl border-b-2 border-l-2 border-cyan-300/70"
          />
          <span
            aria-hidden
            className="pointer-events-none absolute bottom-2.5 right-2.5 h-3.5 w-3.5 rounded-br border-b-2 border-r-2 border-cyan-300/70"
          />

          {/* Pulsing biometric face ring */}
          <motion.div
            aria-hidden
            data-testid="scan-ring"
            className="pointer-events-none relative flex h-28 w-28 items-center justify-center rounded-full border border-cyan-300/65 shadow-[0_0_26px_rgba(96,210,224,0.22)]"
            initial={false}
            animate={reduced ? { scale: 1, opacity: 0.78 } : { scale: [1, 1.07, 1], opacity: [0.48, 0.95, 0.48] }}
            transition={reduced ? { duration: 0 } : { duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
          >
            <div className="flex h-20 w-20 items-center justify-center rounded-full border border-dashed border-cyan-200/35 bg-cyan-400/[0.06]">
              <ScanFace className="h-9 w-9 text-cyan-200/90" />
            </div>
          </motion.div>

          {/* Animated horizontal scanning laser line */}
          <motion.div
            aria-hidden
            data-testid="scan-laser"
            className="pointer-events-none absolute inset-x-3 h-0.5 rounded-full bg-gradient-to-r from-transparent via-cyan-300 to-transparent shadow-[0_0_16px_3px_rgba(96,210,224,0.65)]"
            initial={false}
            animate={reduced ? { top: "50%", opacity: 0.75 } : { top: ["12%", "86%", "12%"], opacity: [0.55, 1, 0.55] }}
            transition={reduced ? { duration: 0 } : { duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
          />
        </div>

        <div className="mt-5 text-center">
          <div className="text-base font-medium text-slate-100" role="status" aria-live="polite">
            {resolvedStep}
          </div>
          {resolvedDetail && <p className="mt-1 text-xs leading-relaxed text-slate-400">{resolvedDetail}</p>}
        </div>

        <div className="mt-5 space-y-1.5">
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            aria-label={resolvedStep}
            className="h-2 w-full overflow-hidden rounded-full bg-white/10"
          >
            <div
              className={cn(
                "h-full rounded-full bg-gradient-to-r from-cyan-400 to-emerald-400",
                !reduced && "transition-[width] duration-300 ease-out",
              )}
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document === "undefined") return content;
  return portalTarget ? createPortal(content, portalTarget) : null;
}
