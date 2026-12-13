import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import * as React from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { computeAnalysis } from "@facelab/domain/analysis/compute";
import { emptyAnalysis, type Analysis } from "@facelab/domain/analysis/types";
import { BUILT_IN_PROFILES, cloneProfile } from "@facelab/domain/scoring/profiles";
import { frontSet } from "@facelab/domain/testing/fixtures";

const mockState = vi.hoisted(() => ({
  analysis: null as Analysis | null,
}));

vi.mock("@/components/analysis/AnalysisGuard", () => ({
  AnalysisGuard: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/hooks/useAnalysisData", async () => {
  const { computeAnalysis: compute } = await import("@facelab/domain/analysis/compute");
  return {
    useActiveAnalysis: () => mockState.analysis,
    useAnalysisComputation: () => (mockState.analysis ? compute(mockState.analysis) : null),
    useImageUrl: () => null,
  };
});

import { InteractiveResultCard } from "@/components/share/InteractiveResultCard";
import { SHARE_THEMES, encodeSharePayload, scoreReportToSharePayload, type ShareCardPayload } from "@/lib/shareLink";
import PublicSharePage from "@/pages/PublicShare";
import ShareCardPage from "@/pages/analysis/ShareCard";
import { routes } from "@/router";

const normalizeHtml = (html: string): string =>
  html
    .replace(/<!--.*?-->/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'");

const makeAnalysis = (id = "share-a1"): Analysis => {
  const analysis = emptyAnalysis(id, cloneProfile(BUILT_IN_PROFILES[0]));
  analysis.name = "Żółć Portrait";
  analysis.status = "ready";
  analysis.images = [
    {
      id: "img-front",
      blobId: "blob-front",
      role: "front",
      width: 1000,
      height: 1200,
      mimeType: "image/jpeg",
      sizeBytes: 2048,
      addedAt: 1_700_000_000_000,
      transform: { rotation: 0 },
    },
  ];
  analysis.landmarkSets = { front: frontSet() };
  return analysis;
};

describe("PublicSharePage & ShareCardPage SSR", () => {
  afterEach(() => {
    mockState.analysis = null;
  });

  it("mounts /share as a sibling of /welcome under RootLayout in router.tsx", () => {
    const rootChildren = routes[0]?.children ?? [];
    const childPaths = rootChildren.map((route) => route.path);
    expect(childPaths).toContain("welcome");
    expect(childPaths).toContain("share");
  });

  it("renders valid PublicSharePage payload with score, name, note, privacy callout, and CTAs", () => {
    const payload: ShareCardPayload = {
      v: 1,
      scaleLabel: "PSL",
      scaleMin: 0,
      scaleMax: 10,
      decimals: 2,
      display: 6.75,
      tier: "High",
      partial: true,
      name: "Łukasz Ćma",
      note: "8 weeks consistency progress",
      theme: "cobalt",
      pillars: [
        { id: "symmetry", label: "Symmetry", score: 91 },
        { id: "harmony.front.balance", label: "Front harmony", score: 82 },
      ],
      createdAt: 1_700_000_000_000,
    };
    const token = encodeSharePayload(payload);

    const html = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/share"]}>
          <PublicSharePage initialHash={`#${token}`} />
        </MemoryRouter>,
      ),
    );

    expect(html).toContain('data-testid="public-share-stage"');
    expect(html).toContain('data-testid="interactive-result-card"');
    expect(html).toContain('data-card-theme="cobalt"');
    expect(html).toContain("6.75");
    expect(html).toContain("PSL");
    expect(html).toContain("High");
    expect(html).toContain("Partial score");
    expect(html).toContain("Łukasz Ćma");
    expect(html).toContain("8 weeks consistency progress");
    expect(html).toContain("Symmetry");
    expect(html).toContain("Front harmony");
    expect(html).toContain("Geometry on a photo, not a medical verdict");
    expect(html).toContain("Zero photos shared — numbers & labels encoded locally in the URL fragment only");
    expect(html).toContain("Try your own face free");
    expect(html).toContain('href="/new"');
    expect(html).toContain("Explore FaceLab");
    expect(html).toContain('href="/welcome"');
    expect(html).not.toContain("<img");
    expect(html).not.toContain("Device-only preview");
  });

  it("reads hash from MemoryRouter location when initialHash prop is omitted", () => {
    const analysis = makeAnalysis();
    const payload = scoreReportToSharePayload(computeAnalysis(analysis).scores, {
      theme: "emerald",
      note: "Progress check",
      createdAt: 1_700_000_000_000,
    });
    const token = encodeSharePayload(payload);

    const html = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={[`/share#${token}`]}>
          <Routes>
            <Route path="/share" element={<PublicSharePage />} />
          </Routes>
        </MemoryRouter>,
      ),
    );

    expect(html).toContain('data-card-theme="emerald"');
    expect(html).toContain("Progress check");
  });

  it("renders graceful fallback when initialHash is missing or invalid", () => {
    for (const badHash of ["", "#", "#broken-token!!", "#eyJ2IjoyfQ"]) {
      const html = normalizeHtml(
        renderToString(
          <MemoryRouter initialEntries={["/share"]}>
            <PublicSharePage initialHash={badHash} />
          </MemoryRouter>,
        ),
      );

      expect(html).toContain('data-testid="public-share-invalid"');
      expect(html).toContain("Invalid or incomplete share card link");
      expect(html).toContain("Try your own face free");
      expect(html).toContain('href="/new"');
    }
  });

  it("renders InteractiveResultCard across all 4 themes and shows local-only notice only when photoUrl is given", () => {
    const basePayload: ShareCardPayload = {
      v: 1,
      scaleLabel: "PSL",
      scaleMin: 0,
      scaleMax: 10,
      decimals: 2,
      display: null,
      tier: "Incomplete",
      partial: false,
      theme: "glass",
      pillars: [],
      createdAt: 1_700_000_000_000,
    };

    for (const theme of SHARE_THEMES) {
      const html = normalizeHtml(renderToString(<InteractiveResultCard payload={{ ...basePayload, theme }} />));
      expect(html).toContain(`data-card-theme="${theme}"`);
      expect(html).toContain("—");
      expect(html).not.toContain("Device-only preview — never uploaded or encoded in link");
    }

    const withPhotoHtml = normalizeHtml(
      renderToString(<InteractiveResultCard payload={basePayload} photoUrl="blob:local-only-preview" />),
    );
    expect(withPhotoHtml).toContain('src="blob:local-only-preview"');
    expect(withPhotoHtml).toContain("Device-only preview — never uploaded or encoded in link");
  });

  it("renders ShareCardPage customizer, actions, and collapsible static preview cleanly in SSR", () => {
    const analysis = makeAnalysis("sc-1");
    mockState.analysis = analysis;
    const expectedScore = computeAnalysis(analysis).scores.display!.toFixed(2);

    const html = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/analysis/sc-1/card"]}>
          <Routes>
            <Route path="/analysis/:id/card" element={<ShareCardPage />} />
          </Routes>
        </MemoryRouter>,
      ),
    );

    expect(html).toContain("Share card");
    expect(html).toContain("Glass");
    expect(html).toContain("Obsidian");
    expect(html).toContain("Cobalt");
    expect(html).toContain("Emerald");
    expect(html).toContain("Include analysis name");
    expect(html).toContain("Show local photo thumbnail on interactive preview");
    expect(html).toContain("Optional caption / note");
    expect(html).toContain("Copy interactive link");
    expect(html).toContain("Preview link");
    expect(html).toContain('href="/share#');
    expect(html).toContain("Download PNG");
    expect(html).toContain("SVG");
    expect(html).toContain('data-testid="interactive-result-card"');
    expect(html).toContain(expectedScore);
    expect(html).toContain("Static PNG/SVG export preview");
    expect(html).not.toContain("Device-only preview — never uploaded or encoded in link");
  });
});
