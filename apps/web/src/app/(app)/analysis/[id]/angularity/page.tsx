"use client";

import * as React from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Crosshair, Info } from "lucide-react";
import { AnalysisGuard } from "@/components/analysis/AnalysisGuard";
import { MetricSummaryStrip, SectionHeader, ViewAvailabilityNote } from "@/components/analysis/SectionHeader";
import { OverlayPreview } from "@/components/analysis/OverlayPreview";
import { MetricExplorer } from "@/components/metric/MetricExplorer";
import { useActiveAnalysis, useAnalysisComputation } from "@/hooks/useAnalysisData";
import { METRIC_COLLECTIONS } from "@facelab/domain/metrics/registry";
import { Panel, PanelHeader } from "@/components/ui/Surfaces";
import { Badge, ScorePill } from "@/components/ui/Indicators";
import { RangeBar } from "@/components/ui/DataViz";
import { Button } from "@/components/ui/Button";
import { Page } from "@/components/layout/Page";

const KEY_METRICS = [
  { id: "angularity.jawContourAngle", view: "front" as const, label: "Jaw contour angle" },
  { id: "profile.gonialAngle", view: "side" as const, label: "Gonial angle" },
  { id: "angularity.jawTaper", view: "front" as const, label: "Jaw taper" },
  { id: "angularity.malarProjection", view: "front" as const, label: "Malar projection" },
];

const AngularityContent = ({ id }: { id: string }) => {
  const analysis = useActiveAnalysis();
  const computation = useAnalysisComputation();
  const [focus, setFocus] = React.useState(KEY_METRICS[0].id);

  if (!analysis || !computation) return null;

  const ids = new Set(METRIC_COLLECTIONS.angularity.metricIds);
  const seen = new Set<string>();
  const results = computation.scoringResults.filter((r) => {
    if (!ids.has(r.metricId) || seen.has(r.metricId)) return false;
    seen.add(r.metricId);
    return true;
  });
  const pillar = computation.scores.pillars.find((p) => p.id === "angularity");
  const focusDef = KEY_METRICS.find((m) => m.id === focus) ?? KEY_METRICS[0];
  const focusResult = computation.scoringResults.find((r) => r.metricId === focus);

  return (
    <Page>
      <SectionHeader
        id={id}
        title="Angularity"
        description="Bone-structure geometry: mandibular contour, chin and cheekbone projection, jaw taper. Angularity is a shape reading — lighting, body fat and camera angle all change how it looks."
        actions={
          <Link href={`/analysis/${id}/editor`}>
            <Button size="sm" variant="secondary" leadingIcon={<Crosshair className="h-3.5 w-3.5" />}>
              Landmarks
            </Button>
          </Link>
        }
      />

      <MetricSummaryStrip results={results} />
      <ViewAvailabilityNote id={id} view="front" />
      <ViewAvailabilityNote id={id} view="side" />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_1.1fr]">
        <Panel>
          <PanelHeader
            title="Geometry under inspection"
            subtitle="The construction that produces the selected value, drawn over the source image."
            dense
            action={
              <Link
                href={`/analysis/${id}/editor?view=${focusDef.view}`}
                className="text-xs text-accent hover:underline tap-link"
              >
                Open editor
              </Link>
            }
          />
          <div className="space-y-2 p-3">
            <div className="flex flex-wrap gap-1">
              {KEY_METRICS.map((metric) => (
                <button
                  key={metric.id}
                  onClick={() => setFocus(metric.id)}
                  className={
                    focus === metric.id
                      ? "rounded border border-accent/40 bg-accent/10 px-1.5 py-0.5 text-xs text-accent transition-colors"
                      : "rounded border border-line px-1.5 py-0.5 text-xs text-muted transition-colors hover:text-ink"
                  }
                >
                  {metric.label}
                </button>
              ))}
            </div>
            <OverlayPreview view={focusDef.view} metricId={focusDef.id} />
            {focusResult && (
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-sm text-ink">{focusResult.label}</div>
                  <div className="numeric text-md text-accent">{focusResult.formatted}</div>
                </div>
                <ScorePill score={focusResult.score} />
              </div>
            )}
            <p className="text-xs leading-relaxed text-faint">
              Overlays come from the metric definition itself, so what you see is exactly what was measured — not a
              separate illustration.
            </p>
          </div>
        </Panel>

        <div className="space-y-3">
          <Panel className="p-3">
            <div className="flex items-center justify-between">
              <span className="micro-label">Angularity pillar</span>
              {pillar?.manualOverride && <Badge tone="manual">manual</Badge>}
            </div>
            <div className="mt-1 flex items-end gap-3">
              <span className="numeric text-4xl leading-none text-ink">
                {pillar?.score === null || pillar === undefined ? "—" : pillar.score.toFixed(0)}
              </span>
              <span className="mb-0.5 text-xs text-faint">/ 100 · reliability-weighted</span>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-faint">
              {pillar?.score === null
                ? "Not enough angularity values to build a pillar score."
                : "A low pillar score means the measured geometry sits outside the profile's reference bands. It is not a judgement about the face; it is a comparison with one declared model."}
            </p>
          </Panel>

          <Panel>
            <PanelHeader title="Key angles & ratios" dense />
            <div className="space-y-2.5 p-3">
              {KEY_METRICS.map((metric) => {
                const result = computation.scoringResults.find((r) => r.metricId === metric.id);
                if (!result) return null;
                return (
                  <div key={metric.id}>
                    <div className="flex items-baseline justify-between">
                      <span className="text-sm text-muted">{result.label}</span>
                      <span className="numeric text-sm text-ink">{result.formatted}</span>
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
                      <div className="text-xs text-faint">No reference band — informational value.</div>
                    )}
                  </div>
                );
              })}
            </div>
          </Panel>
        </div>
      </div>

      <Panel>
        <PanelHeader
          title="All angularity metrics"
          subtitle="Mandible, chin, cheekbones, submental contour and jaw silhouette."
        />
        <div className="p-3">
          <MetricExplorer results={results} groupBy="group" showViewFilter />
        </div>
      </Panel>

      <div className="flex items-start gap-2 rounded-md border border-line bg-panel/50 px-3 py-2 text-xs leading-relaxed text-faint">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          Why angularity is separate from harmony: harmony asks whether proportions balance, angularity asks how much of
          the underlying skeleton reads through the soft tissue. The two can move independently — a face can be highly
          proportional and visually soft, or angular with unusual proportions.
        </span>
      </div>
    </Page>
  );
};

export default function AngularityPage() {
  const params = useParams<{ id: string }>();
  return (
    <AnalysisGuard id={params.id}>
      <AngularityContent id={params.id} />
    </AnalysisGuard>
  );
}
