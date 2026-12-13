import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import * as React from "react";
import { MemoryRouter } from "react-router";
import { computeAnalysis, createSnapshot } from "@facelab/domain/analysis/compute";
import { emptyAnalysis, type Analysis } from "@facelab/domain/analysis/types";
import { BUILT_IN_PROFILES, cloneProfile } from "@facelab/domain/scoring/profiles";
import { frontSet, sideSet } from "@facelab/domain/testing/fixtures";

vi.mock("@/components/ui/Overlay", () => ({
  Modal: ({
    open,
    title,
    description,
    children,
    footer,
  }: {
    open: boolean;
    title?: React.ReactNode;
    description?: React.ReactNode;
    children: React.ReactNode;
    footer?: React.ReactNode;
  }) =>
    open ? (
      <div role="dialog">
        {title && <div>{title}</div>}
        {description && <div>{description}</div>}
        <div>{children}</div>
        {footer && <div>{footer}</div>}
      </div>
    ) : null,
}));

import { SnapshotViewerContent, SnapshotViewerModal } from "../src/components/analysis/SnapshotViewerModal";
import { AnalysisCard } from "../src/components/analysis/AnalysisCard";

const buildFixture = (): Analysis => {
  const analysis = emptyAnalysis("snap-test-1", cloneProfile(BUILT_IN_PROFILES[0]));
  analysis.name = "Portrait study";
  analysis.images = [
    {
      id: "img-front",
      blobId: "blob-front",
      role: "front",
      width: 1000,
      height: 1200,
      mimeType: "image/jpeg",
      sizeBytes: 1024,
      addedAt: 1_700_000_000_000,
      transform: { rotation: 0 },
    },
  ];
  analysis.landmarkSets = {
    front: frontSet(),
    side: sideSet(),
  };
  analysis.featureRatings = [{ featureId: "skin.clarity", value: 78, source: "manual", at: 1_700_000_000_000 }];
  return analysis;
};

const analysis = buildFixture();
const computation = computeAnalysis(analysis);
const snapshot = createSnapshot(analysis, computation);
analysis.snapshots = [snapshot];
analysis.snapshot = snapshot;

const renderWithRouter = (node: React.ReactElement) => renderToString(<MemoryRouter>{node}</MemoryRouter>);

describe("SnapshotViewerModal", () => {
  it("renders frozen scores, metadata, coverage, pillar breakdown and action links", () => {
    const html = renderWithRouter(
      <SnapshotViewerModal
        open
        snapshot={snapshot}
        analysisName={analysis.name}
        analysisId={analysis.id}
        onClose={() => undefined}
      />,
    );

    const scale = snapshot.scores.scale;
    expect(html).toContain("Portrait study · Snapshot");
    expect(html).toContain(`${snapshot.profile.name} v${snapshot.profile.version}`);
    expect(html).toContain(`engine ${snapshot.engineVersion}`);
    expect(html).toContain(snapshot.scores.display!.toFixed(scale.decimals));
    expect(html).toContain(snapshot.scores.tier);
    expect(html).toContain(`${Math.round(snapshot.summary.coverage * 100)}%`);
    expect(html).toContain("Front harmony");
    expect(html).toContain("Side harmony");
    expect(html).toContain("Angularity");
    expect(html).toContain("Dimorphism");
    expect(html).toContain("Symmetry");
    expect(html).toContain("Features");
    expect(html).toContain(`href="/compare?base=${analysis.id}&amp;snapshot=${snapshot.id}"`);
    expect(html).toContain(`href="/analysis/${analysis.id}"`);
    expect(html).toContain("Compare");
    expect(html).toContain("Open analysis");
  });

  it("omits Open analysis link when analysisId is absent and renders nothing when closed or null", () => {
    const withoutId = renderWithRouter(
      <SnapshotViewerModal open snapshot={snapshot} analysisName="Standalone" onClose={() => undefined} />,
    );
    expect(withoutId).toContain('href="/compare"');
    expect(withoutId).not.toContain("Open analysis");

    expect(renderWithRouter(<SnapshotViewerModal open={false} snapshot={snapshot} onClose={() => undefined} />)).toBe(
      "",
    );
    expect(renderWithRouter(<SnapshotViewerModal open snapshot={null} onClose={() => undefined} />)).toBe("");
  });

  it("renders SnapshotViewerContent directly for empty snapshots without throwing", () => {
    const empty = emptyAnalysis("empty-1", cloneProfile(BUILT_IN_PROFILES[0]));
    const emptySnap = createSnapshot(empty, computeAnalysis(empty));
    const html = renderWithRouter(<SnapshotViewerContent snapshot={emptySnap} />);
    expect(html).toContain("No landmarks scored when taken");
    expect(html).toContain(`engine ${emptySnap.engineVersion}`);
  });
});

describe("AnalysisCard", () => {
  it("renders without a delete button when onDelete is omitted", () => {
    const html = renderWithRouter(<AnalysisCard analysis={analysis} />);
    expect(html).toContain(analysis.name);
    expect(html).toContain(`href="/analysis/${analysis.id}"`);
    expect(html).toContain(snapshot.scores.display!.toFixed(snapshot.scores.scale.decimals));
    expect(html).not.toContain("Delete analysis");
  });

  it("renders Delete analysis button when onDelete is passed while preserving the outer link", () => {
    const html = renderWithRouter(<AnalysisCard analysis={analysis} onDelete={() => undefined} />);
    expect(html).toContain(analysis.name);
    expect(html).toContain(`href="/analysis/${analysis.id}"`);
    expect(html).toContain('aria-label="Delete analysis"');
  });
});
