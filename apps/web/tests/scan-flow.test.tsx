import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import * as React from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { ScanOverlay } from "@/components/analysis/ScanOverlay";
import { VisualCuesCard } from "@/components/results/VisualCuesCard";
import ResultsPage, { PartialScoreBanner } from "@/pages/analysis/Results";
import { emptyAnalysis, type Analysis } from "@facelab/domain/analysis/types";
import { computeVisualCues } from "@facelab/domain/analysis/visualCues";
import { BUILT_IN_PROFILES, cloneProfile } from "@facelab/domain/scoring/profiles";
import { frontSet } from "@facelab/domain/testing/fixtures";

let currentAnalysis: Analysis | null = null;

vi.mock("@/components/analysis/AnalysisGuard", () => ({
  AnalysisGuard: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/hooks/useAnalysisData", async () => {
  const { computeAnalysis } = await import("@facelab/domain/analysis/compute");
  return {
    useActiveAnalysis: () => currentAnalysis,
    useAnalysisComputation: () => (currentAnalysis ? computeAnalysis(currentAnalysis) : null),
    useImageUrl: () => null,
  };
});

const normalizeHtml = (html: string): string =>
  html
    .replace(/<!--.*?-->/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'");

const makeAnalysis = (id: string, images: Analysis["images"]): Analysis => {
  const analysis = emptyAnalysis(id, cloneProfile(BUILT_IN_PROFILES[0]));
  analysis.name = "Scan flow test";
  analysis.images = images;
  analysis.landmarkSets = { front: frontSet() };
  return analysis;
};

const frontImage: Analysis["images"][number] = {
  id: "img-front",
  blobId: "blob-front",
  role: "front",
  width: 1000,
  height: 1200,
  mimeType: "image/jpeg",
  sizeBytes: 1024,
  addedAt: 1,
  transform: { rotation: 0 },
};

const sideImage: Analysis["images"][number] = {
  id: "img-side",
  blobId: "blob-side",
  role: "side",
  width: 1000,
  height: 1200,
  mimeType: "image/jpeg",
  sizeBytes: 1024,
  addedAt: 2,
  transform: { rotation: 0 },
};

const renderResults = (analysis: Analysis): string => {
  currentAnalysis = analysis;
  return normalizeHtml(
    renderToString(
      <MemoryRouter initialEntries={[`/analysis/${analysis.id}`]}>
        <Routes>
          <Route path="/analysis/:id" element={<ResultsPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
};

describe("ScanOverlay SSR", () => {
  it("renders nothing when closed", () => {
    expect(renderToString(<ScanOverlay open={false} step="Scanning…" progress={50} />)).toBe("");
  });

  it("renders dark glass card, scanning elements, step label, view label, and progress percentage when open", () => {
    const html = normalizeHtml(
      renderToString(
        <ScanOverlay
          open
          step="Detecting landmarks on front photo…"
          viewLabel="Front · 1 of 2"
          progress={64}
          detail="Running locally in your browser"
          previewUrl="blob:preview-front"
        />,
      ),
    );
    expect(html).toContain('data-testid="scan-overlay"');
    expect(html).toContain('data-testid="scan-laser"');
    expect(html).toContain('data-testid="scan-ring"');
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="64"');
    expect(html).toContain("64%");
    expect(html).toContain("Front · 1 of 2");
    expect(html).toContain("Detecting landmarks on front photo…");
    expect(html).toContain("Running locally in your browser");
    expect(html).toContain('src="blob:preview-front"');
  });

  it("clamps progress values to 0..100", () => {
    const low = normalizeHtml(renderToString(<ScanOverlay open progress={-15} />));
    const high = normalizeHtml(renderToString(<ScanOverlay open progress={140} />));
    expect(low).toContain('aria-valuenow="0"');
    expect(low).toContain("0%");
    expect(high).toContain('aria-valuenow="100"');
    expect(high).toContain("100%");
  });
});

describe("Results partial score banner SSR", () => {
  afterEach(() => {
    currentAnalysis = null;
  });

  it("renders PartialScoreBanner directly for both side-photo states", () => {
    const withSide = normalizeHtml(
      renderToString(
        <MemoryRouter>
          <PartialScoreBanner id="a1" hasSidePhoto />
        </MemoryRouter>,
      ),
    );
    expect(withSide).toContain('data-testid="partial-banner"');
    expect(withSide).toContain("Mark landmarks on your side photo to unlock full profile scores.");
    expect(withSide).toContain("Mark side photo");
    expect(withSide).toContain('href="/analysis/a1/editor?view=side&guide=1"');

    const withoutSide = normalizeHtml(
      renderToString(
        <MemoryRouter>
          <PartialScoreBanner id="a2" hasSidePhoto={false} />
        </MemoryRouter>,
      ),
    );
    expect(withoutSide).toContain('data-testid="partial-banner"');
    expect(withoutSide).toContain("Add the side photo to improve accuracy: part of the score is missing without it.");
    expect(withoutSide).toContain("Add side photo");
    expect(withoutSide).toContain('href="/analysis/a2/editor?view=side"');
  });

  it("prompts to mark the side photo with guided editor link when side image is present in ResultsPage", () => {
    const analysis = makeAnalysis("res-has-side", [frontImage, sideImage]);
    const html = renderResults(analysis);

    expect(html).toContain('data-testid="partial-banner"');
    expect(html).toContain("Mark landmarks on your side photo to unlock full profile scores.");
    expect(html).toContain("Mark side photo");
    expect(html).toContain('href="/analysis/res-has-side/editor?view=side&guide=1"');
    expect(html).not.toContain("Add side photo");
  });

  it("prompts to add a side photo when no side image is staged in ResultsPage", () => {
    const analysis = makeAnalysis("res-no-side", [frontImage]);
    const html = renderResults(analysis);

    expect(html).toContain('data-testid="partial-banner"');
    expect(html).toContain("Add the side photo to improve accuracy: part of the score is missing without it.");
    expect(html).toContain("Add side photo");
    expect(html).toContain('href="/analysis/res-no-side/editor?view=side"');
    expect(html).not.toContain("Mark side photo");
  });
});

describe("VisualCuesCard SSR", () => {
  it("renders heuristic badges, lighting warning, and disclaimer when cues are present", () => {
    const report = computeVisualCues({
      cheekLeft: Array.from({ length: 24 }, () => ({ L: 72, a: 10, b: 16 })),
      cheekRight: Array.from({ length: 24 }, () => ({ L: 50, a: 9, b: 14 })),
      forehead: Array.from({ length: 24 }, () => ({ L: 65, a: 9, b: 15 })),
      underEye: Array.from({ length: 20 }, () => ({ L: 58, a: 10, b: 14 })),
      lips: Array.from({ length: 20 }, () => ({ L: 46, a: 22, b: 12 })),
      eyes: Array.from({ length: 20 }, () => ({ L: 28, a: 3, b: 4 })),
      hair: Array.from({ length: 20 }, () => ({ L: 20, a: 2, b: 4 })),
      skinTexture: Array.from({ length: 24 }, () => 1.2),
    });
    const html = normalizeHtml(renderToString(<VisualCuesCard initialReport={report} />));
    expect(html).toContain('data-testid="visual-cues-card"');
    expect(html).toContain("Heuristic");
    expect(html).toContain("Lighting-sensitive");
    expect(html).toContain('data-testid="visual-cues-lighting-warning"');
    expect(html).toContain('data-testid="visual-cues-disclaimer"');
    expect(html).toContain("Skin tone uniformity");
    expect(html).toContain("Undertone estimate");
  });
});
