"use client";

import * as React from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Crosshair, Info } from "lucide-react";
import { AnalysisGuard } from "@/components/analysis/AnalysisGuard";
import { MetricSummaryStrip, SectionHeader, ViewAvailabilityNote } from "@/components/analysis/SectionHeader";
import { MetricExplorer } from "@/components/metric/MetricExplorer";
import { useActiveAnalysis, useAnalysisComputation } from "@/hooks/useAnalysisData";
import { METRIC_COLLECTIONS } from "@facelab/domain/metrics/registry";
import { Panel, PanelHeader } from "@/components/ui/Surfaces";
import { Badge } from "@/components/ui/Indicators";
import { Button } from "@/components/ui/Button";
import { SegmentedControl } from "@/components/ui/Controls";
import type { ViewType } from "@facelab/domain/landmarks/types";

type Tab = "front" | "side" | "all";
import { Page } from "@/components/layout/Page";

const HarmonyContent = ({ id }: { id: string }) => {
  const analysis = useActiveAnalysis();
  const computation = useAnalysisComputation();
  const [tab, setTab] = React.useState<Tab>("front");

  if (!analysis || !computation) return null;

  const frontIds = new Set(METRIC_COLLECTIONS["harmony.front"].metricIds);
  const sideIds = new Set(METRIC_COLLECTIONS["harmony.side"].metricIds);
  const symmetryIds = new Set(METRIC_COLLECTIONS.symmetry.metricIds);

  const all = computation.resultsByView;
  const dedupe = (results: typeof all.front) => {
    const seen = new Set<string>();
    return results.filter((r) => {
      if (seen.has(r.metricId)) return false;
      seen.add(r.metricId);
      return true;
    });
  };

  const front = dedupe(all.front.filter((r) => frontIds.has(r.metricId)));
  const side = dedupe(all.side.filter((r) => sideIds.has(r.metricId)));
  const symmetry = dedupe([...all.front, ...all.threeQuarter, ...all.side].filter((r) => symmetryIds.has(r.metricId)));

  const shown = tab === "front" ? front : tab === "side" ? side : [...front, ...side];
  const views: ViewType[] = ["front", "side"];

  return (
    <Page>
      <SectionHeader
        id={id}
        title="Facial harmony"
        description="Proportional balance measured from landmarks. Every value is deterministic geometry; the score expresses distance from its reference band, not aesthetic worth."
        actions={
          <>
            <Link href={`/analysis/${id}/editor`}>
              <Button size="sm" variant="secondary" leadingIcon={<Crosshair className="h-3.5 w-3.5" />}>
                Landmarks
              </Button>
            </Link>
            <Link href={`/analysis/${id}/report`}>
              <Button size="sm" variant="outline">
                Report
              </Button>
            </Link>
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl
          value={tab}
          onChange={setTab}
          options={[
            { value: "front", label: `Front · ${front.length}` },
            { value: "side", label: `Side · ${side.length}` },
            { value: "all", label: "Both" },
          ]}
        />
        <span className="inline-flex items-center gap-1 text-xs text-faint">
          <Info className="h-3 w-3" />
          Values in px are relative to the image; ratios and angles are scale-free.
        </span>
      </div>

      <MetricSummaryStrip results={shown} />

      {tab !== "side" && <ViewAvailabilityNote id={id} view="front" />}
      {tab !== "front" && <ViewAvailabilityNote id={id} view="side" />}

      {tab !== "side" && front.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <h2 className="text-md font-medium text-ink">Front harmony</h2>
            <Badge tone="measured">measured</Badge>
            <span className="text-xs text-faint">
              vertical thirds, fifths, eye and mouth geometry, facial width ratios
            </span>
          </div>
          <MetricExplorer results={front} groupBy="group" />
        </div>
      )}

      {tab !== "front" && (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <h2 className="text-md font-medium text-ink">Side harmony</h2>
            <Badge tone="measured">measured</Badge>
            <span className="text-xs text-faint">
              convexity, nasofrontal and nasolabial angles, lip position relative to E- and S-lines
            </span>
          </div>
          {side.length === 0 ? (
            <Panel className="p-4 text-sm leading-relaxed text-muted">
              No profile metrics can be computed yet. Add a side photograph, or place the profile landmarks manually in
              the editor (tragion, orbitale, pronasale, subnasale, labrale superius/inferius, pogonion, menton).
            </Panel>
          ) : (
            <MetricExplorer results={side} groupBy="group" />
          )}
        </div>
      )}

      <Panel>
        <PanelHeader
          title="Bilateral symmetry"
          subtitle="Signed horizontal deviation of homologous landmark pairs from the estimated facial midline."
          dense
        />
        <div className="p-3">
          {symmetry.length === 0 ? (
            <p className="text-sm text-muted">Symmetry needs both sides of the face visible on a front image.</p>
          ) : (
            <MetricExplorer results={symmetry} groupBy="group" />
          )}
          <p className="mt-2 text-xs leading-relaxed text-faint">
            Light asymmetry is universal and usually invisible in real life. Photographic pose, lens distortion and head
            tilt routinely produce more apparent asymmetry than anatomy does.
          </p>
        </div>
      </Panel>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {views.map((view) => {
          const results = view === "front" ? front : side;
          const worst = [...results]
            .filter((r) => r.score !== null && r.value !== null)
            .sort((a, b) => (a.score ?? 0) - (b.score ?? 0))
            .slice(0, 3);
          if (worst.length === 0) return null;
          return (
            <Panel key={view} className="p-3">
              <div className="micro-label mb-1.5">Furthest from reference · {view}</div>
              {worst.map((result) => (
                <div
                  key={result.metricId}
                  className="flex items-center justify-between border-b border-line/50 py-1 last:border-0"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm text-ink">{result.label}</span>
                    <span className="numeric block text-xs text-faint">
                      {result.formatted}
                      {result.deviation
                        ? ` · ${result.deviation.relative > 0 ? "+" : ""}${(result.deviation.relative * 100).toFixed(0)}% vs band`
                        : ""}
                    </span>
                  </span>
                  <Badge tone={(result.score ?? 0) < 50 ? "bad" : "warn"}>{Math.round(result.score ?? 0)}</Badge>
                </div>
              ))}
              <Link
                href={`/analysis/${id}/editor?view=${view}`}
                className="mt-2 inline-block text-xs text-accent hover:underline tap-link"
              >
                Check landmark placement →
              </Link>
            </Panel>
          );
        })}
      </div>
    </Page>
  );
};

export default function HarmonyPage() {
  const params = useParams<{ id: string }>();
  return (
    <AnalysisGuard id={params.id}>
      <HarmonyContent id={params.id} />
    </AnalysisGuard>
  );
}
