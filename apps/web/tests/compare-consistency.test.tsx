import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import * as React from "react";
import { MemoryRouter } from "react-router";
import { comparePhotoConsistency } from "@facelab/domain/analysis/consistency";
import { computeAnalysis, createSnapshot } from "@facelab/domain/analysis/compute";
import { emptyAnalysis, type Analysis, type AnalysisImage } from "@facelab/domain/analysis/types";
import { BUILT_IN_PROFILES, cloneProfile } from "@facelab/domain/scoring/profiles";
import { frontSet, sideSet } from "@facelab/domain/testing/fixtures";

const mockState = vi.hoisted(() => ({
  library: [] as Analysis[],
  hydrated: true,
}));

vi.mock("@/store/analysis", () => ({
  useAnalysisLibrary: () => mockState.library,
  useAnalysisStore: (
    selector?: (s: {
      hydrated: boolean;
      library: Analysis[];
      duplicateAnalysis: (id: string) => Promise<string | null>;
    }) => unknown,
  ) => {
    const state = {
      hydrated: mockState.hydrated,
      library: mockState.library,
      duplicateAnalysis: async () => null,
    };
    return selector ? selector(state) : state;
  },
}));

import ComparePage, { COMPARISON_CARD_SIZE, buildComparisonCardSvg } from "@/pages/Compare";

const normalizeHtml = (html: string): string =>
  html
    .replace(/<!--.*?-->/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'");

const makeImage = (role: AnalysisImage["role"], width = 1000, height = 1200, rotation = 0): AnalysisImage => ({
  id: `img-${role}`,
  blobId: `blob-${role}`,
  role,
  width,
  height,
  mimeType: "image/jpeg",
  sizeBytes: 2048,
  addedAt: 1_700_000_000_000,
  transform: { rotation },
});

const makeAnalysis = (
  id: string,
  name: string,
  opts: {
    images?: AnalysisImage[];
    front?: ReturnType<typeof frontSet>;
    side?: ReturnType<typeof sideSet>;
  } = {},
): Analysis => {
  const analysis = emptyAnalysis(id, cloneProfile(BUILT_IN_PROFILES[0]));
  analysis.name = name;
  analysis.status = "ready";
  analysis.images = opts.images ?? [makeImage("front")];
  analysis.landmarkSets.front = opts.front ?? frontSet();
  if (opts.side) analysis.landmarkSets.side = opts.side;
  return analysis;
};

describe("ComparePage photo consistency & Before/After card SSR", () => {
  afterEach(() => {
    mockState.library = [];
    mockState.hydrated = true;
  });

  it("renders compare-consistency, score readout, check deltas, and export buttons cleanly in SSR for live analyses", () => {
    const left = makeAnalysis("cmp-left", "Week 1 Baseline", {
      images: [makeImage("front"), makeImage("side")],
      front: frontSet(),
      side: sideSet(),
    });
    const right = makeAnalysis("cmp-right", "Week 8 Check-in", {
      images: [makeImage("front"), makeImage("side")],
      front: frontSet(),
      side: sideSet(),
    });
    mockState.library = [left, right];

    const html = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/compare"]}>
          <ComparePage />
        </MemoryRouter>,
      ),
    );

    expect(html).toContain('data-testid="compare-consistency"');
    expect(html).toContain('data-testid="compare-consistency-score"');
    expect(html).toContain("Photo consistency");
    expect(html).toContain("100/100");
    expect(html).toContain("High");
    expect(html).toContain('data-consistency-check="scale"');
    expect(html).toContain('data-consistency-check="roll"');
    expect(html).toContain('data-consistency-check="aspect"');
    expect(html).toContain('data-consistency-check="coverage"');
    expect(html).toContain("0.0%");
    expect(html).toContain("0.0°");
    expect(html).toContain("2/2");
    expect(html).toContain('data-testid="compare-export-png"');
    expect(html).toContain('data-testid="compare-export-svg"');
    expect(html).toContain("Download Before/After PNG");
  });

  it("omits photo consistency scoring and displays Snapshots notice when comparing frozen snapshots", () => {
    const base = makeAnalysis("cmp-snap", "Tracked Face", {
      images: [makeImage("front"), makeImage("side")],
      front: frontSet(),
      side: sideSet(),
    });
    const snap = createSnapshot(base, computeAnalysis(base));
    base.snapshots = [snap];
    base.snapshot = snap;
    const right = makeAnalysis("cmp-live", "Latest Follow-up", {
      images: [makeImage("front"), makeImage("side")],
      front: frontSet(),
      side: sideSet(),
    });
    mockState.library = [base, right];

    const html = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={[`/compare?base=${base.id}&snapshot=${snap.id}`]}>
          <ComparePage />
        </MemoryRouter>,
      ),
    );

    expect(html).toContain('data-testid="compare-consistency"');
    expect(html).toContain("Snapshots");
    expect(html).toContain('data-testid="compare-consistency-snapshots-notice"');
    expect(html).toContain(
      "Snapshots store scores without separate frozen landmark geometry — switch both sides to current analyses to run photo consistency.",
    );
    expect(html).not.toContain('data-testid="compare-consistency-score"');
    expect(html).not.toContain("100/100");
    expect(html).toContain('data-testid="compare-export-png"');
    expect(html).toContain('data-testid="compare-export-svg"');
  });

  it("renders lowered consistency grade and mismatch deltas when framing and views differ", () => {
    const left = makeAnalysis("cmp-a", "Baseline", {
      images: [makeImage("front", 1000, 1200), makeImage("side", 1000, 1200)],
      front: frontSet(),
      side: sideSet(),
    });
    const tiltedFront = frontSet();
    tiltedFront.points["pupil.r"] = { ...tiltedFront.points["pupil.r"], x: 360, y: 480 };
    tiltedFront.points["pupil.l"] = { ...tiltedFront.points["pupil.l"], x: 640, y: 520 };
    const right = makeAnalysis("cmp-b", "Tilted Follow-up", {
      images: [makeImage("front", 1000, 1200)],
      front: tiltedFront,
    });
    mockState.library = [left, right];

    const expected = comparePhotoConsistency(left, right);
    const html = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/compare"]}>
          <ComparePage />
        </MemoryRouter>,
      ),
    );

    expect(html).toContain('data-testid="compare-consistency"');
    expect(html).toContain(`${expected.score}/100`);
    expect(html).toContain("Low");
    expect(html).toContain("1/2");
    expect(html).toContain('data-consistency-status="fail"');
  });

  it("renders empty state and unhydrated skeleton safely", () => {
    mockState.library = [];
    mockState.hydrated = true;
    const emptyHtml = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/compare"]}>
          <ComparePage />
        </MemoryRouter>,
      ),
    );
    expect(emptyHtml).toContain("Nothing to compare yet");
    expect(emptyHtml).not.toContain('data-testid="compare-consistency"');

    mockState.hydrated = false;
    const loadingHtml = renderToString(
      <MemoryRouter initialEntries={["/compare"]}>
        <ComparePage />
      </MemoryRouter>,
    );
    expect(loadingHtml).toContain("animate-sweep");
  });

  it("generates a 1080x1080 photo-free Comparison Card SVG with escaped strings and top changed pillars", () => {
    const left = makeAnalysis("svg-l", 'Before <W1> & "Raw"');
    const right = makeAnalysis("svg-r", "After 'Week 8'");
    const consistency = comparePhotoConsistency(left, right);

    const svg = buildComparisonCardSvg({
      leftName: left.name,
      rightName: right.name,
      leftDisplay: "6.25",
      rightDisplay: "6.90",
      leftScale: "PSL",
      rightScale: "PSL",
      leftTier: "High",
      rightTier: "High",
      leftProfile: "Standard v1",
      rightProfile: "Standard v1",
      overallDelta: 4.5,
      consistency,
      pillars: [
        { id: "symmetry", label: "Symmetry", a: 80, b: 81 },
        { id: "angularity", label: "Angularity & <Jaw>", a: 62, b: 78 },
        { id: "harmony", label: "Front harmony", a: 70, b: 75 },
      ],
    });

    expect(COMPARISON_CARD_SIZE).toBe(1080);
    expect(svg).toContain('width="1080" height="1080" viewBox="0 0 1080 1080"');
    expect(svg).not.toMatch(/<image|href=|data:image/i);
    expect(svg).toContain("Before &lt;W1&gt; &amp; &quot;Raw&quot;");
    expect(svg).toContain("After &apos;Week 8&apos;");
    expect(svg).toContain("Angularity &amp; &lt;Jaw&gt;");
    expect(svg).toContain("6.25");
    expect(svg).toContain("6.90");
    expect(svg).toContain("+4.5");
    expect(svg).toContain("100/100");
    expect(svg.indexOf("Angularity")).toBeLessThan(svg.indexOf("Front harmony"));
    expect(svg.indexOf("Front harmony")).toBeLessThan(svg.indexOf("Symmetry"));
  });

  it("builds a photo-free Comparison Card SVG when consistency is null (snapshot comparison)", () => {
    const svgEn = buildComparisonCardSvg({
      leftName: "Baseline Snapshot",
      rightName: "Current Analysis",
      leftDisplay: "6.10",
      rightDisplay: "6.45",
      leftScale: "PSL",
      rightScale: "PSL",
      leftTier: "High",
      rightTier: "High",
      leftProfile: "Standard v1",
      rightProfile: "Standard v1",
      overallDelta: 3.5,
      consistency: null,
      pillars: [{ id: "symmetry", label: "Symmetry", a: 78, b: 84 }],
      locale: "en",
    });

    expect(svgEn).toContain('width="1080" height="1080" viewBox="0 0 1080 1080"');
    expect(svgEn).toContain("Snapshots");
    expect(svgEn).toContain("Snapshots store frozen scores without separate landmark geometry.");
    expect(svgEn).not.toContain("/100");
    expect(svgEn).not.toMatch(/<image|href=|data:image/i);

    const svgPl = buildComparisonCardSvg({
      leftName: "Migawka",
      rightName: "Bieżąca",
      leftDisplay: "70",
      rightDisplay: "74",
      leftScale: "0–100",
      rightScale: "0–100",
      leftTier: "Dobry",
      rightTier: "Dobry",
      leftProfile: "Default v1",
      rightProfile: "Default v1",
      overallDelta: 4,
      consistency: null,
      pillars: [],
      locale: "pl",
    });

    expect(svgPl).toContain("Snapshoty");
    expect(svgPl).toContain("Migawki zapisują wyniki bez osobnej zamrożonej geometrii punktów.");
    expect(svgPl).not.toMatch(/<image|href=|data:image/i);
  });

  it("supports Polish localization in buildComparisonCardSvg", () => {
    const left = makeAnalysis("pl-l", "Lewa");
    const right = makeAnalysis("pl-r", "Prawa");
    const consistency = comparePhotoConsistency(left, right);

    const svg = buildComparisonCardSvg({
      leftName: left.name,
      rightName: right.name,
      leftDisplay: "70",
      rightDisplay: "74",
      leftScale: "0–100",
      rightScale: "0–100",
      leftTier: "Dobry",
      rightTier: "Dobry",
      leftProfile: "Default v1",
      rightProfile: "Default v1",
      overallDelta: 4,
      consistency,
      pillars: [],
      locale: "pl",
    });

    expect(svg).toContain("PORÓWNANIE PRZED / PO");
    expect(svg).toContain("Spójność zdjęć");
    expect(svg).toContain("Wysoka · 100/100");
    expect(svg).not.toMatch(/<image|href=|data:image/i);
  });
});
