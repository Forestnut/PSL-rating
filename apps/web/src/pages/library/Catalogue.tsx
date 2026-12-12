import * as React from "react";
import { ChevronDown } from "lucide-react";
import { ALL_METRICS } from "@facelab/domain/metrics/registry";
import { EVIDENCE_HINT, EVIDENCE_LABEL } from "@facelab/domain/metrics/reference";
import { cn } from "@/lib/utils";
import { EvidenceBadge } from "@/components/ui/Indicators";
import { Panel } from "@/components/ui/Surfaces";
import { SearchInput } from "@/components/ui/Controls";
import { CopyButton } from "@/components/ui/CopyButton";

const VIEW_FILTERS = [
  { id: "all", label: "All" },
  { id: "front", label: "Face (front)" },
  { id: "side", label: "Profile (side)" },
] as const;

type ViewFilter = (typeof VIEW_FILTERS)[number]["id"];

const titleCase = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

/** The catalogue in plain words: what a metric measures first, how it is computed only on request. */
export const Catalogue = () => {
  const [query, setQuery] = React.useState("");
  const [view, setView] = React.useState<ViewFilter>("all");
  const [open, setOpen] = React.useState<string | null>(null);

  const filtered = ALL_METRICS.filter((metric) => {
    if (view !== "all" && !(metric.views as readonly string[]).includes(view)) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      metric.label.toLowerCase().includes(q) ||
      metric.description.toLowerCase().includes(q) ||
      metric.group.toLowerCase().includes(q)
    );
  });

  return (
    <Panel>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-3">
        <div className="flex gap-1">
          {VIEW_FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={view === item.id}
              onClick={() => setView(item.id)}
              className={cn(
                "rounded-full px-3 py-1 text-sm transition-colors",
                view === item.id ? "bg-ink text-canvas" : "text-muted hover:text-ink",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
        <SearchInput value={query} onChange={setQuery} placeholder="Search metrics" className="w-48" />
      </div>
      <p className="px-3 pt-2 text-xs text-faint">
        {filtered.length} of {ALL_METRICS.length} measurements. “Evidence” tells you how well research supports a
        measurement; weaker ones are rough guides.
      </p>
      <div className="divide-y divide-line/60">
        {filtered.map((metric) => {
          const isOpen = open === metric.id;
          return (
            <div key={metric.id} className="px-3 py-2">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setOpen(isOpen ? null : metric.id)}
                className="flex w-full items-start gap-2 text-left"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-ink">{metric.label}</span>
                  <span className="block text-xs leading-relaxed text-muted">{metric.description}</span>
                  <span className="block text-2xs text-faint">{metric.group}</span>
                </span>
                <EvidenceBadge level={metric.evidence} title={EVIDENCE_HINT[metric.evidence]} />
                <ChevronDown className={cn("mt-0.5 h-4 w-4 shrink-0 text-faint", isOpen && "rotate-180")} />
              </button>
              {isOpen && (
                <div className="mt-2 space-y-1.5 rounded border border-line/60 bg-canvas/30 p-2.5 text-xs">
                  {metric.reference && (
                    <p className="text-muted">
                      <span className="text-faint">Healthy-looking range: </span>
                      {metric.reference.min ?? ""}
                      {metric.reference.max !== undefined ? `–${metric.reference.max}` : "+"}
                      {metric.reference.note ? ` · ${metric.reference.note}` : ""}
                    </p>
                  )}
                  {metric.interpretation.low && <p className="text-muted">Low: {metric.interpretation.low}</p>}
                  {metric.interpretation.typical && (
                    <p className="text-muted">Typical: {metric.interpretation.typical}</p>
                  )}
                  {metric.interpretation.high && <p className="text-muted">High: {metric.interpretation.high}</p>}
                  <p className="text-faint">
                    Evidence: {EVIDENCE_LABEL[metric.evidence]}
                    {metric.source ? ` · ${metric.source}` : ""}
                  </p>
                  <details className="text-faint">
                    <summary className="cursor-pointer text-muted hover:text-ink">How it’s measured</summary>
                    <div className="mt-1 flex items-center gap-1.5">
                      <code className="text-accent">{metric.formula}</code>
                      <CopyButton value={metric.formula} label="Copy formula" iconOnly />
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {metric.sources.map((source) => (
                        <span key={source} className="numeric rounded border border-line px-1 text-2xs">
                          {source}
                        </span>
                      ))}
                    </div>
                    <p className="mt-1 text-2xs">
                      {titleCase(metric.views.join(" + "))} photo · weight {metric.weight}
                    </p>
                  </details>
                </div>
              )}
            </div>
          );
        })}
        {filtered.length === 0 && (
          <div className="px-3 py-6 text-center text-sm text-faint">Nothing matches. Try a shorter search.</div>
        )}
      </div>
    </Panel>
  );
};
