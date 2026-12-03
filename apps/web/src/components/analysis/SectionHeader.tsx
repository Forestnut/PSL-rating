import { LOW_RELIABILITY_THRESHOLD } from "@facelab/domain/landmarks/correction";
import * as React from "react";
import { Link } from "react-router";
import { ChevronRight } from "lucide-react";
import { useActiveAnalysis } from "@/hooks/useAnalysisData";
import type { MetricResult } from "@facelab/domain/metrics/types";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/Indicators";

export const SectionHeader = ({
  id,
  title,
  description,
  actions,
}: {
  id: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) => {
  const analysis = useActiveAnalysis();
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <div className="mb-1 flex items-center gap-1 text-xs text-faint">
          {/* From `sm` up a long name is cut at 240 px and the pointer shows the rest; below, where there
              is no pointer, it wraps. (Cut inside a span: on a touch screen the link is a flex box, and
              a flex box draws no ellipsis for text that is its direct content.) */}
          <Link
            to={`/analysis/${id}`}
            className="tap-link min-w-0 hover:text-ink sm:max-w-[240px]"
            title={analysis?.name}
          >
            <span className="block min-w-0 break-words sm:truncate">{analysis?.name ?? "Analysis"}</span>
          </Link>
          <ChevronRight className="h-3 w-3 shrink-0" />
          <span className="text-muted">{title}</span>
        </div>
        <h1 className="text-lg font-medium tracking-tight text-ink">{title}</h1>
        {description && <p className="mt-0.5 max-w-2xl text-sm leading-relaxed text-muted">{description}</p>}
      </div>
      {/* `max-w-full`: without it the row keeps the width of all its controls side by side and
          cannot wrap them — the Scoring page was 422 px wide on a 390 px screen. */}
      {actions && <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
};

const Tile = ({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "good" | "warn" | "bad";
}) => (
  <div className="rounded-md border border-line bg-panel px-2.5 py-2">
    <div className="micro-label">{label}</div>
    <div
      className={cn(
        "numeric mt-0.5 text-section leading-none",
        tone === "good" ? "text-good" : tone === "warn" ? "text-warn" : tone === "bad" ? "text-bad" : "text-ink",
      )}
    >
      {value}
    </div>
    {hint && <div className="mt-1 text-2xs text-faint">{hint}</div>}
  </div>
);

/** Compact reliability/coverage strip shared by the metric sections. */
export const MetricSummaryStrip = ({ results }: { results: readonly MetricResult[] }) => {
  const withValues = results.filter((r) => r.value !== null);
  const scored = withValues.filter((r) => r.score !== null);
  const mean = scored.length ? scored.reduce((acc, r) => acc + (r.score ?? 0), 0) / scored.length : null;
  const below = scored.filter((r) => (r.score ?? 100) < 70).length;
  const lowConfidence = withValues.filter((r) => r.reliability < LOW_RELIABILITY_THRESHOLD).length;
  const missing = results.filter((r) => r.value === null).length;

  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <Tile
        label="Evaluated"
        value={`${withValues.length}/${results.length}`}
        hint={missing ? `${missing} need landmarks` : "All inputs present"}
      />
      <Tile
        label="Mean score"
        value={mean === null ? "—" : mean.toFixed(1)}
        tone={mean === null ? undefined : mean >= 85 ? "good" : mean >= 65 ? undefined : "warn"}
        hint="Weighted by reliability"
      />
      <Tile label="Outside range" value={`${below}`} tone={below > 0 ? "warn" : "good"} hint="Score below 70" />
      <Tile
        label="Low confidence"
        value={`${lowConfidence}`}
        tone={lowConfidence > 3 ? "warn" : undefined}
        hint="Reliability < 55%"
      />
    </div>
  );
};

export const ViewAvailabilityNote = ({ id, view }: { id: string; view: "front" | "side" }) => {
  const analysis = useActiveAnalysis();
  const has = analysis?.images.some((i) => i.role === view);
  if (has) return null;
  return (
    <div className="flex items-center gap-2 rounded-md border border-dashed border-line bg-panel/40 px-2.5 py-2 text-sm text-muted">
      <Badge tone="warn">no {view} view</Badge>
      <span>
        {view === "side" ? "Profile metrics need a true side photograph." : "Front metrics need a frontal photograph."}
      </span>
      <Link to="/new" className="ml-auto text-accent hover:underline">
        Add image
      </Link>
      <Link to={`/analysis/${id}/editor?view=${view}`} className="text-faint hover:text-ink">
        or place manually
      </Link>
    </div>
  );
};
