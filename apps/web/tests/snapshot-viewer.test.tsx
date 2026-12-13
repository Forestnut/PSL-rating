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

const stripComments = (html: string): string => html.replace(/<!--.*?-->/g, "");

const text = (html: string): string =>
  stripComments(html)
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

const renderWithRouter = (node: React.ReactElement) => renderToString(<MemoryRouter>{node}</MemoryRouter>);

describe("SnapshotViewerModal", () => {
  it("renders frozen scores, metadata, coverage, pillar breakdown and action links", () => {
    const html = stripComments(
      renderWithRouter(
        <SnapshotViewerModal
          open
          snapshot={snapshot}
          analysisName={analysis.name}
          analysisId={analysis.id}
          onClose={() => undefined}
        />,
      ),
    );
    const shown = text(html);

    const scale = snapshot.scores.scale;
    expect(shown).toContain("Portrait study · Snapshot");
    expect(shown).toContain(`${snapshot.profile.name} v${snapshot.profile.version}`);
    expect(shown).toContain(`engine ${snapshot.engineVersion}`);
    expect(shown).toContain(snapshot.scores.display!.toFixed(scale.decimals));
    expect(shown).toContain(snapshot.scores.tier);
    expect(shown).toContain(`${Math.round(snapshot.summary.coverage * 100)}%`);
    expect(shown).toContain("Front harmony");
    expect(shown).toContain("Side harmony");
    expect(shown).toContain("Angularity");
    expect(shown).toContain("Dimorphism");
    expect(shown).toContain("Symmetry");
    expect(shown).toContain("Features");
    expect(html).toContain(`href="/compare?base=${analysis.id}&amp;snapshot=${snapshot.id}"`);
    expect(html).toContain(`href="/analysis/${analysis.id}"`);
    expect(shown).toContain("Compare");
    expect(shown).toContain("Open analysis");
  });

  it("omits Open analysis link when analysisId is absent and renders nothing when closed or null", () => {
    const withoutId = stripComments(
      renderWithRouter(
        <SnapshotViewerModal open snapshot={snapshot} analysisName="Standalone" onClose={() => undefined} />,
      ),
    );
    expect(withoutId).toContain('href="/compare"');
    expect(text(withoutId)).not.toContain("Open analysis");

    expect(renderWithRouter(<SnapshotViewerModal open={false} snapshot={snapshot} onClose={() => undefined} />)).toBe(
      "",
    );
    expect(renderWithRouter(<SnapshotViewerModal open snapshot={null} onClose={() => undefined} />)).toBe("");
  });

  it("renders SnapshotViewerContent directly for empty snapshots without throwing", () => {
    const empty = emptyAnalysis("empty-1", cloneProfile(BUILT_IN_PROFILES[0]));
    const emptySnap = createSnapshot(empty, computeAnalysis(empty));
    const shown = text(renderWithRouter(<SnapshotViewerContent snapshot={emptySnap} />));
    expect(shown).toContain("No landmarks scored when taken");
    expect(shown).toContain(`engine ${emptySnap.engineVersion}`);
  });
});

describe("AnalysisCard", () => {
  it("renders without a delete button when onDelete is omitted", () => {
    const html = stripComments(renderWithRouter(<AnalysisCard analysis={analysis} />));
    const shown = text(html);
    expect(shown).toContain(analysis.name);
    expect(html).toContain(`href="/analysis/${analysis.id}"`);
    expect(shown).toContain(snapshot.scores.display!.toFixed(snapshot.scores.scale.decimals));
    expect(html).not.toContain("Delete analysis");
  });

  it("renders Delete analysis button when onDelete is passed while preserving the outer link", () => {
    const html = stripComments(renderWithRouter(<AnalysisCard analysis={analysis} onDelete={() => undefined} />));
    const shown = text(html);
    expect(shown).toContain(analysis.name);
    expect(html).toContain(`href="/analysis/${analysis.id}"`);
    expect(html).toContain('aria-label="Delete analysis"');
  });
});
