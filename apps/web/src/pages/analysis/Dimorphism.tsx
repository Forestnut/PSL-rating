import { LOW_RELIABILITY_THRESHOLD } from "@facelab/domain/landmarks/correction";
import * as React from "react";
import { useParams } from "react-router";
import { Link } from "react-router";
import { Info, Scale } from "lucide-react";
import { AnalysisGuard } from "@/components/analysis/AnalysisGuard";
import { MetricSummaryStrip, SectionHeader } from "@/components/analysis/SectionHeader";
import { MetricExplorer } from "@/components/metric/MetricExplorer";
import { useActiveAnalysis, useAnalysisComputation } from "@/hooks/useAnalysisData";
import { useAnalysisStore } from "@/store/analysis";
import { METRIC_COLLECTIONS } from "@facelab/domain/metrics/registry";
import { Panel, PanelHeader } from "@/components/ui/Surfaces";
import { Badge, EvidenceBadge } from "@/components/ui/Indicators";
import { RangeBar } from "@/components/ui/DataViz";
import { SegmentedControl } from "@/components/ui/Controls";
import { cn } from "@/lib/utils";
import { Page } from "@/components/layout/Page";

const DimorphismContent = ({ id }: { id: string }) => {
  const analysis = useActiveAnalysis();
  const computation = useAnalysisComputation();
  const patch = useAnalysisStore((s) => s.patch);

  if (!analysis || !computation) return null;

  const ids = new Set(METRIC_COLLECTIONS.dimorphism.metricIds);
  const seen = new Set<string>();
  const results = computation.scoringResults.filter((r) => {
    if (!ids.has(r.metricId) || seen.has(r.metricId)) return false;
    seen.add(r.metricId);
    return true;
  });

  const withValues = results.filter((r) => r.value !== null && r.reliability >= 0.5);
  const mean = withValues.length ? withValues.reduce((acc, r) => acc + (r.score ?? 0), 0) / withValues.length : null;
  const inBand = withValues.filter((r) => (r.score ?? 0) >= 85).length;
  const alignment = withValues.length ? inBand / withValues.length : 0;

  const trait = analysis.settings.targetSex ?? "neutral";
  const setTrait = (next: "male" | "female" | "neutral") => {
    patch((draft) => {
      draft.settings.targetSex = next === "neutral" ? null : next;
      draft.settings.referenceSex = next === "neutral" ? null : next;
    });
  };

  const sorted = [...results].sort((a, b) => (a.score ?? 101) - (b.score ?? 101));

  return (
    <Page>
      <SectionHeader
        id={id}
        title="Dimorphism"
        description="How far each measured trait sits toward one end of the sex-typical shape spectrum. These are population tendencies with very large overlap — they describe geometry, not identity."
        actions={
          <Link to={`/analysis/${id}/scoring`} className="text-sm text-accent hover:underline tap-link">
            How this is weighted →
          </Link>
        }
      />

      <Panel className="p-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <Scale className="h-3.5 w-3.5 text-faint" />
            <span className="text-sm text-muted">Reference presentation</span>
          </div>
          <SegmentedControl
            size="sm"
            value={trait}
            onChange={setTrait}
            options={[
              { value: "female", label: "Feminine-typical" },
              { value: "neutral", label: "Neutral / pooled" },
              { value: "male", label: "Masculine-typical" },
            ]}
          />
          <span className="text-xs text-faint">
            {trait === "neutral"
              ? "Uses the pooled reference band where one exists."
              : `Uses reference bands reported for ${trait === "male" ? "men" : "women"} where the literature provides them.`}
          </span>
        </div>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-line">
          <div className="relative h-full">
            <div
              className="absolute top-0 h-full w-1 rounded bg-ink"
              style={{ left: `${Math.max(1, Math.min(99, alignment * 100))}%` }}
            />
          </div>
        </div>
        <div className="mt-1 flex justify-between text-2xs uppercase tracking-wider text-faint">
          <span>weak alignment</span>
          <span>{withValues.length} traits evaluated</span>
          <span>strong alignment</span>
        </div>
      </Panel>

      <MetricSummaryStrip results={results} />

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Panel className="p-3">
          <div className="micro-label">Dimorphism score</div>
          <div className="numeric mt-1 text-3xl leading-none text-ink">{mean === null ? "—" : mean.toFixed(0)}</div>
          <p className="mt-1.5 text-xs leading-relaxed text-faint">
            Reliability-weighted mean of {withValues.length} trait scores against the selected presentation.
          </p>
        </Panel>
        <Panel className="p-3">
          <div className="micro-label">Traits inside band</div>
          <div className="numeric mt-1 text-3xl leading-none text-ink">
            {inBand}
            <span className="text-md text-faint">/{withValues.length}</span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-faint">Scoring at or above 85 on their reference band.</p>
        </Panel>
        <Panel className="p-3">
          <div className="micro-label">Most divergent</div>
          {sorted[0] ? (
            <>
              <div className="mt-1 truncate text-base text-ink">{sorted[0].label}</div>
              <div className="numeric text-base text-warn">{sorted[0].formatted}</div>
              <div className="mt-1 flex items-center gap-1.5">
                <EvidenceBadge level={sorted[0].reference?.evidence ?? "heuristic"} />
                <span className="text-2xs text-faint">{sorted[0].unit}</span>
              </div>
            </>
          ) : (
            <p className="mt-2 text-xs text-faint">Not enough trait values.</p>
          )}
        </Panel>
      </div>

      <Panel>
        <PanelHeader
          title="Trait positions"
          subtitle="Each bar shows the value inside its reference band; the filled marker is where this face sits."
          dense
        />
        <div className="grid grid-cols-1 gap-x-6 gap-y-3 p-3 md:grid-cols-2">
          {sorted.map((result) => (
            <div key={result.metricId} className="min-w-0" data-trait={result.metricId}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 text-sm text-ink">{result.label}</span>
                <span className="flex shrink-0 items-center gap-1.5">
                  <span className="numeric text-sm text-muted">{result.formatted}</span>
                  <Badge
                    tone={
                      result.score === null
                        ? "neutral"
                        : result.score >= 85
                          ? "good"
                          : result.score >= 65
                            ? "warn"
                            : "bad"
                    }
                  >
                    {result.score === null ? "—" : Math.round(result.score)}
                  </Badge>
                </span>
              </div>
              {result.reference ? (
                <RangeBar
                  value={result.value}
                  reference={result.reference}
                  unit={result.unit}
                  score={result.score}
                  compact
                />
              ) : (
                <div className="text-2xs text-faint">no reference</div>
              )}
              <div
                className={cn(
                  "mt-0.5 text-2xs",
                  result.reliability < LOW_RELIABILITY_THRESHOLD ? "text-warn" : "text-faint",
                )}
              >
                reliability {Math.round(result.reliability * 100)}% · {result.reference?.evidence ?? "heuristic"}
              </div>
            </div>
          ))}
          {sorted.length === 0 && <p className="text-sm text-muted">No dimorphism traits can be evaluated yet.</p>}
        </div>
      </Panel>

      <Panel>
        <PanelHeader title="All dimorphism metrics" dense />
        <div className="p-3">
          <MetricExplorer results={results} groupBy="group" showViewFilter />
        </div>
      </Panel>

      <div className="flex items-start gap-2 rounded-md border border-line bg-panel/50 px-3 py-2 text-xs leading-relaxed text-faint">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          Sex-typical facial shape is a statistical distribution, not a binary, and every trait here overlaps
          substantially between populations. Reference bands tagged <em>contested</em> or <em>heuristic</em> are weaker
          evidence than clinical cephalometric norms. Nothing in this module is a medical or identity assessment.
        </span>
      </div>
    </Page>
  );
};

export default function DimorphismPage() {
  const params = useParams() as { id: string };
  return (
    <AnalysisGuard id={params.id}>
      <DimorphismContent id={params.id} />
    </AnalysisGuard>
  );
}
