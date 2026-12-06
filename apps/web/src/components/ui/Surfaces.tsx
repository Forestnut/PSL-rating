import * as React from "react";
import { cn } from "@/lib/utils";
import type { Tone } from "./Indicators";

export const Panel = ({
  className,
  children,
  as = "section",
  id,
}: {
  className?: string;
  children: React.ReactNode;
  as?: "section" | "div" | "article" | "aside";
  /** So a link or a button elsewhere on the page can bring it into view. */
  id?: string;
}) => {
  const Component = as;
  return (
    <Component className={cn("panel", className)} id={id}>
      {children}
    </Component>
  );
};

export const PanelHeader = ({
  title,
  subtitle,
  action,
  className,
  dense,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
  dense?: boolean;
}) => (
  // The action moves under the title when the two do not fit side by side. Without the wrap the
  // title block was squeezed to a column one word wide next to a row of controls (a 320 px screen),
  // and the title itself was cut with an ellipsis.
  <div
    className={cn(
      "flex flex-wrap items-start justify-between gap-x-3 gap-y-2 border-b border-line",
      dense ? "px-3 py-2" : "px-4 py-3",
      className,
    )}
  >
    <div className="min-w-[min(100%,11rem)] flex-1">
      <div className="break-words text-md font-medium text-ink" data-panel-title>
        {title}
      </div>
      {subtitle && <div className="mt-0.5 text-base leading-snug text-muted">{subtitle}</div>}
    </div>
    {action && <div className="max-w-full shrink-0">{action}</div>}
  </div>
);

export const SectionHeader = ({
  eyebrow,
  title,
  description,
  action,
  className,
}: {
  eyebrow?: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) => (
  <div className={cn("flex flex-wrap items-end justify-between gap-4", className)}>
    <div className="max-w-2xl">
      {eyebrow && <div className="micro-label mb-1.5">{eyebrow}</div>}
      <h2 className="text-section font-medium tracking-tight text-ink">{title}</h2>
      {description && <p className="mt-1 text-md leading-relaxed text-muted">{description}</p>}
    </div>
    {action && <div className="flex items-center gap-2">{action}</div>}
  </div>
);

export const Divider = ({ className, dotted }: { className?: string; dotted?: boolean }) => (
  <div
    className={cn("h-px w-full", dotted ? "border-t border-dashed border-line" : "bg-line", className)}
    role="separator"
  />
);

export const EmptyState = ({
  icon,
  title,
  description,
  action,
  className,
  titleAs: Title = "div",
}: {
  icon?: React.ReactNode;
  title: string;
  /** The element for the title: "h1" when the empty state is all a page has. */
  titleAs?: "div" | "h1" | "h2";
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) => (
  <div
    className={cn(
      "flex animate-[fl-empty-in_0.35s_ease-out_both] flex-col items-center justify-center gap-3 px-6 py-14 text-center motion-reduce:animate-none",
      className,
    )}
  >
    {icon && (
      <div className="flex h-11 w-11 items-center justify-center rounded-full border border-line/70 bg-panel/80 text-muted shadow-sm">
        {icon}
      </div>
    )}
    <div>
      <Title className="text-md font-medium text-ink">{title}</Title>
      {description && <div className="mx-auto mt-1 max-w-md text-base leading-relaxed text-muted">{description}</div>}
    </div>
    {action}
  </div>
);

const CALLOUT_TONE: Record<Tone, string> = {
  neutral: "border-line bg-raised/50",
  accent: "border-accent/25 bg-accent/[0.06]",
  measured: "border-measured/25 bg-measured/[0.06]",
  manual: "border-manual/25 bg-manual/[0.06]",
  ai: "border-ai/25 bg-ai/[0.06]",
  good: "border-good/25 bg-good/[0.06]",
  warn: "border-warn/30 bg-warn/[0.07]",
  bad: "border-bad/30 bg-bad/[0.07]",
};

export const Callout = ({
  tone = "neutral",
  title,
  children,
  icon,
  className,
}: {
  tone?: Tone;
  title?: React.ReactNode;
  children?: React.ReactNode;
  icon?: React.ReactNode;
  className?: string;
}) => (
  <div
    className={cn("flex gap-3 rounded-lg border px-3.5 py-3 text-base leading-relaxed", CALLOUT_TONE[tone], className)}
  >
    {icon && <div className="mt-0.5 shrink-0 text-muted">{icon}</div>}
    <div className="min-w-0">
      {title && <div className="mb-0.5 text-md font-medium text-ink">{title}</div>}
      <div className={cn("text-muted", !title && "text-base")}>{children}</div>
    </div>
  </div>
);

export const Skeleton = ({ className }: { className?: string }) => (
  <div className={cn("relative overflow-hidden rounded bg-raised", className)}>
    <div className="absolute inset-0 animate-sweep bg-gradient-to-r from-transparent via-ink/[0.06] to-transparent" />
  </div>
);

export const Stat = ({
  label,
  value,
  hint,
  action,
  className,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  hint?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) => (
  <div className={cn("flex flex-col gap-1", className)}>
    <div className="micro-label">{label}</div>
    <div className="flex items-baseline gap-2">
      <div className="numeric text-lg font-medium text-ink">{value}</div>
      {action}
    </div>
    {hint && <div className="text-base leading-snug text-faint">{hint}</div>}
  </div>
);

export const ScrollArea = ({ className, children }: { className?: string; children: React.ReactNode }) => (
  <div className={cn("min-h-0 overflow-y-auto overscroll-contain", className)}>{children}</div>
);
