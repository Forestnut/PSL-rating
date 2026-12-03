import * as React from "react";
import { cn } from "@/lib/utils";
import type { MetricProvenance } from "@facelab/domain/metrics/types";
import type { EvidenceLevel } from "@facelab/domain/metrics/reference";

export type Tone = "neutral" | "accent" | "measured" | "manual" | "ai" | "good" | "warn" | "bad";

const TONE_CLASS: Record<Tone, string> = {
  neutral: "border-line bg-raised/70 text-muted",
  accent: "border-accent/30 bg-accent/10 text-accent",
  measured: "border-measured/30 bg-measured/10 text-measured",
  manual: "border-manual/30 bg-manual/10 text-manual",
  ai: "border-ai/30 bg-ai/10 text-ai",
  good: "border-good/30 bg-good/10 text-good",
  warn: "border-warn/30 bg-warn/10 text-warn",
  bad: "border-bad/30 bg-bad/10 text-bad",
};

export const Badge = ({
  tone = "neutral",
  className,
  children,
  title,
}: {
  tone?: Tone;
  className?: string;
  children: React.ReactNode;
  title?: string;
}) => (
  <span
    title={title}
    className={cn(
      "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-medium uppercase tracking-[0.08em]",
      TONE_CLASS[tone],
      className,
    )}
  >
    {children}
  </span>
);

const PROVENANCE_META: Record<MetricProvenance, { label: string; tone: Tone; hint: string }> = {
  measured: { label: "Measured", tone: "measured", hint: "Computed deterministically from landmarks." },
  manual: { label: "Manual", tone: "manual", hint: "Entered or overridden by you." },
  ai: { label: "AI", tone: "ai", hint: "Produced by a language or vision model." },
  derived: { label: "Derived", tone: "neutral", hint: "Aggregated from other scores." },
};

export const ProvenanceBadge = ({
  provenance,
  withHint = true,
}: {
  provenance: MetricProvenance;
  withHint?: boolean;
}) => {
  const meta = PROVENANCE_META[provenance];
  return (
    <Badge tone={meta.tone} title={withHint ? meta.hint : undefined}>
      <span aria-hidden className="h-1 w-1 rounded-full bg-current" />
      {meta.label}
    </Badge>
  );
};

const EVIDENCE_TONE: Record<EvidenceLevel, Tone> = {
  established: "good",
  contested: "warn",
  heuristic: "neutral",
};

export const EvidenceBadge = ({ level, title }: { level: EvidenceLevel; title?: string }) => (
  <Badge tone={EVIDENCE_TONE[level]} title={title ?? "How well supported this reference range is"}>
    {level}
  </Badge>
);

export const StatusDot = ({ tone = "neutral", pulse }: { tone?: Tone; pulse?: boolean }) => {
  const color: Record<Tone, string> = {
    neutral: "bg-faint",
    accent: "bg-accent",
    measured: "bg-measured",
    manual: "bg-manual",
    ai: "bg-ai",
    good: "bg-good",
    warn: "bg-warn",
    bad: "bg-bad",
  };
  return (
    <span className="relative inline-flex h-1.5 w-1.5">
      {pulse && (
        <span className={cn("absolute inline-flex h-full w-full animate-ping rounded-full opacity-60", color[tone])} />
      )}
      <span className={cn("relative inline-flex h-1.5 w-1.5 rounded-full", color[tone])} />
    </span>
  );
};

export const Delta = ({
  value,
  suffix = "",
  invert = false,
  decimals = 1,
  className,
}: {
  value: number | null;
  suffix?: string;
  invert?: boolean;
  decimals?: number;
  className?: string;
}) => {
  if (value === null || !Number.isFinite(value)) return <span className={cn("text-faint", className)}>—</span>;
  const positive = value > 0;
  const neutral = Math.abs(value) < 10 ** -decimals / 2;
  const good = invert ? !positive : positive;
  return (
    <span
      className={cn(
        "numeric inline-flex items-center gap-0.5 text-xs",
        neutral ? "text-muted" : good ? "text-good" : "text-bad",
        className,
      )}
    >
      {neutral ? "" : positive ? "▲" : "▼"}
      {positive ? "+" : ""}
      {value.toFixed(decimals)}
      {suffix}
    </span>
  );
};

export const Kbd = ({ children }: { children: React.ReactNode }) => (
  <kbd className="rounded border border-line bg-raised px-1.5 py-0.5 font-mono text-xs text-muted">{children}</kbd>
);

/** Compact score pill with a colour ramp shared by tables and cards. */
export const ScorePill = ({
  score,
  label,
  className,
}: {
  score: number | null;
  label?: string;
  className?: string;
}) => {
  if (score === null) {
    return <span className={cn("numeric text-xs text-faint", className)}>—</span>;
  }
  const tone: Tone = score >= 90 ? "good" : score >= 70 ? "accent" : score >= 45 ? "warn" : "bad";
  return (
    <span
      className={cn(
        "numeric inline-flex min-w-[3.25rem] items-center justify-center rounded border px-1.5 py-0.5 text-sm",
        TONE_CLASS[tone],
        className,
      )}
      title={label ?? `Score ${score.toFixed(1)} / 100`}
    >
      {score.toFixed(0)}
    </span>
  );
};

export const ConfidenceBar = ({ value, showLabel = false }: { value: number; showLabel?: boolean }) => {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  const color = pct >= 80 ? "bg-good" : pct >= 55 ? "bg-accent" : pct >= 35 ? "bg-warn" : "bg-bad";
  return (
    <span className="inline-flex items-center gap-2" title={`Measurement reliability ${pct}%`}>
      <span className="h-1 w-12 overflow-hidden rounded-full bg-line">
        <span className={cn("block h-full rounded-full", color)} style={{ width: `${pct}%` }} />
      </span>
      {showLabel && <span className="numeric text-xs text-faint">{pct}%</span>}
    </span>
  );
};
