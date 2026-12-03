import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import * as React from "react";
import {
  RangeBar,
  ScoreDial,
  TrendChart,
  RadarChart,
  MiniBars,
  Dumbbell,
  Sparkline,
  CompositionBar,
} from "../src/components/ui/DataViz";
import {
  ScorePill,
  ConfidenceBar,
  ProvenanceBadge,
  EvidenceBadge,
  Badge,
  Delta,
} from "../src/components/ui/Indicators";
import { MetricTable, MetricHighlights } from "../src/components/metric/MetricTable";
import { MetricExplorer } from "../src/components/metric/MetricExplorer";
import { FeatureCard } from "../src/components/features/FeatureCard";
import { LandmarkPanel } from "../src/components/editor/LandmarkPanel";
import { ImageWithOverlay } from "../src/components/analysis/ImageWithOverlay";
import { MeasurementPanel } from "../src/components/editor/MeasurementPanel";
import { MetricFocusBanner } from "../src/components/editor/MetricFocusBanner";
import { METRIC_BY_ID } from "@facelab/domain/metrics/registry";
import { evaluateMeasurement } from "@facelab/domain/analysis/measurements";
import { computeAnalysis } from "@facelab/domain/analysis/compute";
import { emptyAnalysis } from "@facelab/domain/analysis/types";
import { BUILT_IN_PROFILES, cloneProfile } from "@facelab/domain/scoring/profiles";
import { FEATURE_BY_ID } from "@facelab/domain/features/catalog";
import { frontResolver, frontSet } from "@facelab/domain/testing/fixtures";

const analysis = (() => {
  const a = emptyAnalysis("render", cloneProfile(BUILT_IN_PROFILES[0]));
  a.name = "Render fixture";
  a.images = [
    {
      id: "i1",
      blobId: "b1",
      role: "front",
      width: 1000,
      height: 1200,
      mimeType: "image/jpeg",
      sizeBytes: 1,
      addedAt: Date.now(),
      transform: { rotation: 0 },
    },
  ];
  a.landmarkSets = { front: frontSet() };
  return a;
})();

const computation = computeAnalysis(analysis);

describe("component rendering (server)", () => {
  it("renders the metric table with real results", () => {
    const html = renderToString(<MetricTable results={computation.scoringResults.slice(0, 20)} groupBy="group" />);
    expect(html).toContain("<table");
    expect(html.length).toBeGreaterThan(500);
  });

  it("renders an empty metric table without throwing", () => {
    const html = renderToString(<MetricTable results={[]} />);
    expect(html).toContain("No metrics match");
  });

  it("renders the explorer with filters", () => {
    const html = renderToString(<MetricExplorer results={computation.scoringResults} showViewFilter />);
    expect(html).toContain("Outside range");
  });

  it("renders highlights for both ends of the distribution", () => {
    const html = renderToString(<MetricHighlights results={computation.scoringResults} />);
    expect(html).toContain("Strongest");
    expect(html).toContain("Further from reference");
  });

  it("renders indicator primitives", () => {
    const html = renderToString(
      <div>
        <ScorePill score={88} />
        <ScorePill score={null} />
        <ConfidenceBar value={0.62} showLabel />
        <ProvenanceBadge provenance="measured" />
        <ProvenanceBadge provenance="ai" withHint={false} />
        <EvidenceBadge level="contested" />
        <Badge tone="manual">manual</Badge>
        <Delta value={2.4} />
        <Delta value={null} />
      </div>,
    );
    expect(html).toContain("88");
    expect(html).toContain("measured");
  });

  it("renders charts including null and empty inputs", () => {
    const html = renderToString(
      <div>
        <RangeBar
          value={1.42}
          reference={{ kind: "band", min: 1.3, max: 1.55, evidence: "contested" }}
          unit="ratio"
          score={88}
        />
        <ScoreDial score={null} display="—" label="0–10" coverage={0} />
        <Sparkline values={[1, 2, 3]} />
        <Sparkline values={[]} />
        <MiniBars
          items={[
            { id: "a", label: "A", value: 70 },
            { id: "b", label: "B", value: null },
          ]}
        />
        <Dumbbell rows={[{ id: "x", label: "X", a: 50, b: null }]} />
        <RadarChart
          items={[
            { id: "p", label: "P", value: 70 },
            { id: "q", label: "Q", value: null },
          ]}
        />
        <CompositionBar parts={[{ id: "measured", label: "measured", value: 80, color: "cyan" }]} />
        <TrendChart series={[]} />
      </div>,
    );
    expect(html).toContain("No stored snapshots");
  });

  it("renders a trend chart with real series", () => {
    const now = Date.now();
    const html = renderToString(
      <TrendChart
        series={[
          {
            id: "a",
            label: "Overall",
            color: "red",
            points: [
              { t: now - 1000, value: 70 },
              { t: now, value: 74 },
            ],
          },
          {
            id: "b",
            label: "Pillar",
            color: "blue",
            points: [
              { t: now - 1000, value: null },
              { t: now, value: 68 },
            ],
          },
        ]}
      />,
    );
    expect(html).toContain("<svg");
  });

  it("renders a feature card for an unrated feature", () => {
    const html = renderToString(
      <FeatureCard
        def={FEATURE_BY_ID["skin.clarity"]}
        imageUrl={null}
        onRate={() => undefined}
        onClear={() => undefined}
        onNote={() => undefined}
        onAssess={() => undefined}
        assessing={false}
      />,
    );
    expect(html).toContain("Skin clarity");
    expect(html).toContain("Not rated");
  });

  it("renders overlay labels, arcs, arrowheads and chips", () => {
    const html = renderToString(
      <ImageWithOverlay
        src={null}
        width={1000}
        height={1200}
        primitives={[
          { kind: "segment", from: { x: 100, y: 100 }, to: { x: 300, y: 100 }, label: "120.0 px", arrow: "both" },
          { kind: "arc", vertex: { x: 200, y: 300 }, from: { x: 100, y: 300 }, to: { x: 200, y: 200 }, label: "90.0°" },
          { kind: "label", at: { x: 50, y: 50 }, text: "1/5", align: "end" },
        ]}
        points={[{ id: "menton", point: { x: 500, y: 900 }, label: "Me", selected: true }]}
        showLabels
      />,
    );
    expect(html).toContain('viewBox="0 0 1000 1200"');
    expect(html).toContain("120.0 px");
    expect(html).toContain("90.0°");
    expect(html).toContain("1/5");
    expect(html).toContain("marker-end");
    expect(html).toContain("Me");
  });

  it("lets the overlay take pointer input only where a surface handler listens", () => {
    // The editor's add tool, guided placement and background panning all start at the overlay. It
    // was `pointer-events: none` unconditionally, so none of them ever received a click.
    const overlayTag = (html: string) => html.match(/<svg[^>]*data-testid="image-overlay"[^>]*>/)?.[0] ?? "";
    const readOnly = overlayTag(renderToString(<ImageWithOverlay src={null} width={1000} height={1200} />));
    const interactive = overlayTag(
      renderToString(<ImageWithOverlay src={null} width={1000} height={1200} onSurfacePointerDown={() => undefined} />),
    );
    expect(readOnly).toContain("pointer-events-none");
    expect(readOnly).not.toContain("pointer-events-auto");
    expect(interactive).toContain("pointer-events-auto");
    expect(interactive).not.toContain("pointer-events-none");
  });

  it("renders measurements with their values and isolation state", () => {
    const resolver = frontResolver();
    const measurement = {
      id: "m-render",
      name: "Interpupillary distance",
      kind: "distance" as const,
      landmarkIds: ["pupil.l", "pupil.r"],
      view: "front" as const,
      visible: true,
      createdAt: 1,
      updatedAt: 1,
    };
    const result = evaluateMeasurement(measurement, resolver);
    const html = renderToString(
      <MeasurementPanel
        view="front"
        tool="distance"
        onToolSelect={() => undefined}
        pending={[]}
        pendingLabels={[]}
        onCancelPending={() => undefined}
        results={[result]}
        onRemove={() => undefined}
        onAddPreset={() => undefined}
        existingSignatures={new Set()}
        focusedId="m-render"
        onFocus={() => undefined}
        onToggleVisible={() => undefined}
      />,
    );
    expect(html).toContain("Interpupillary distance");
    expect(html).toContain("220.0 px");
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("1 isolated");
  });

  it("renders the metric focus banner with value, score and provenance of the construction", () => {
    const definition = METRIC_BY_ID["harmony.thirds.balance"];
    const result = computation.resultsByView.front.find((r) => r.metricId === definition.id)!;
    const html = renderToString(
      <MetricFocusBanner
        definition={definition}
        result={result}
        view="front"
        hasConstruction={false}
        onClear={() => undefined}
        onOpenDetail={() => undefined}
      />,
    );
    expect(html).toContain(definition.label);
    expect(html).toContain(result.formatted);
    expect(html).toContain("source landmarks shown");
    expect(html).toContain("Details");
  });

  it("renders the landmark panel and reports core completeness", () => {
    const html = renderToString(
      <LandmarkPanel
        set={frontSet()}
        view="front"
        selectedId="menton"
        onSelect={() => undefined}
        onDelete={() => undefined}
        hiddenGroups={new Set()}
        onToggleGroup={() => undefined}
        onNudge={() => undefined}
        affectedMetrics={{}}
      />,
    );
    expect(html).toContain("Core completeness");
    expect(html).toContain("Menton");
  });
});
