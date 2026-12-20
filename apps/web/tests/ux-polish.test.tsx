import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import * as React from "react";
import { MemoryRouter, Route, Routes, type RouteObject } from "react-router";
import { computeAnalysis, createSnapshot } from "@facelab/domain/analysis/compute";
import { emptyAnalysis, type Analysis } from "@facelab/domain/analysis/types";
import type { LandmarkSet } from "@facelab/domain/landmarks/types";
import type { MetricResult } from "@facelab/domain/metrics/types";
import type { ReferenceRange } from "@facelab/domain/metrics/reference";
import type { SimulationLever } from "@facelab/domain/planning/simulate";
import { BUILT_IN_PROFILES, cloneProfile } from "@facelab/domain/scoring/profiles";
import type { ScoringProfile } from "@facelab/domain/scoring/types";
import { frontSet, sideSet } from "@facelab/domain/testing/fixtures";

const mockState = vi.hoisted(() => ({
  analysis: null as Analysis | null,
  profiles: [] as ScoringProfile[],
  expert: false,
}));

vi.mock("@/hooks/useExpertMode", () => ({ useExpertMode: () => mockState.expert }));

vi.mock("@/components/analysis/AnalysisGuard", () => ({
  AnalysisGuard: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/hooks/useAnalysisData", async () => {
  const { computeAnalysis: compute } = await import("@facelab/domain/analysis/compute");
  return {
    useActiveAnalysis: () => mockState.analysis,
    useAnalysisComputation: () => (mockState.analysis ? compute(mockState.analysis) : null),
    useImageUrl: () => null,
    findResult: (results: readonly MetricResult[], metricId: string) => results.find((r) => r.metricId === metricId),
    byCategory: (results: readonly MetricResult[], category: MetricResult["category"]) =>
      results.filter((r) => r.category === category),
  };
});

vi.mock("@/store/analysis", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/store/analysis")>();
  return {
    ...actual,
    useActiveAnalysis: () => mockState.analysis,
    useAnalysisLibrary: () => (mockState.analysis ? [mockState.analysis] : []),
    useProfiles: () => mockState.profiles,
  };
});

vi.mock("@/hooks/useAI", async () => {
  const { DEFAULT_SETTINGS } = await import("@/lib/settings");
  const { AI_TASK_LABEL } = await import("@facelab/ai/catalog");
  return {
    useAI: () => ({
      providers: [],
      loading: false,
      error: null,
      refresh: async () => undefined,
      bindingFor: () => null,
      taskLabel: (task: keyof typeof AI_TASK_LABEL) => AI_TASK_LABEL[task],
      configuredCount: 0,
      settings: DEFAULT_SETTINGS,
      serverConfigured: false,
    }),
  };
});

import {
  CONFIG_NAV,
  WORKSPACE_NAV,
  analysisNav,
  analysisSecondaryNav,
  isNavItemActive,
} from "@/components/layout/navigation";
import { NAV_ICONS } from "@/components/layout/navIcons";
import { FaceStage } from "@/components/results/FaceStage";
import { routes } from "@/router";
import FeaturesPage from "@/pages/analysis/Features";
import SimulatePage, { bestTargetInRange } from "@/pages/analysis/Simulate";
import PlanPage from "@/pages/analysis/Plan";
import OverviewPage from "@/pages/analysis/Overview";
import ScoringPage from "@/pages/analysis/Scoring";
import ReportPage from "@/pages/analysis/Report";
import AIPage, { buildOfflineInsights } from "@/pages/analysis/AI";
import FaceGPTPage from "@/pages/FaceGPT";
import { useSettingsStore } from "@/store/settings";

const FORBIDDEN_JARGON = [/FACELAB_/, /base url/i, /\bbearer\b/i];

const normalizeHtml = (html: string): string =>
  html
    .replace(/<!--.*?-->/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'");

const visibleText = (html: string): string =>
  normalizeHtml(html)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const findAnalysisRoute = (list: readonly RouteObject[]): RouteObject | undefined => {
  for (const route of list) {
    if (route.path === "analysis/:id") return route;
    if (route.children) {
      const match = findAnalysisRoute(route.children);
      if (match) return match;
    }
  }
  return undefined;
};

const meshOf = (count = 468): [number, number, number][] =>
  Array.from({ length: count }, (_, i) => [0.3 + ((i % 20) / 20) * 0.4, 0.2 + Math.floor(i / 20) * 0.02, -0.02]);

const buildFixtureAnalysis = (id = "a1"): Analysis => {
  const front = frontSet();
  front.points["brow.lateral.l"] = { ...front.points["brow.lateral.l"], y: 472 };
  front.points["brow.lateral.r"] = { ...front.points["brow.lateral.r"], y: 468 };
  front.points["gonion.l"] = { ...front.points["gonion.l"], x: 650 };
  front.points["gonion.r"] = { ...front.points["gonion.r"], x: 350 };

  const analysis = emptyAnalysis(id, cloneProfile(BUILT_IN_PROFILES[0]));
  analysis.name = "UX polish test portrait";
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
    {
      id: "img-side",
      blobId: "blob-side",
      role: "side",
      width: 1000,
      height: 1200,
      mimeType: "image/jpeg",
      sizeBytes: 2048,
      addedAt: 1_700_000_001_000,
      transform: { rotation: 0 },
    },
  ];
  analysis.landmarkSets = {
    front,
    side: sideSet(),
  };
  analysis.featureRatings = [{ featureId: "skin.clarity", value: 76, source: "manual", at: 1_700_000_002_000 }];

  const snap = createSnapshot(analysis, computeAnalysis(analysis));
  analysis.snapshots = [snap];
  analysis.snapshot = snap;
  return analysis;
};

const renderRoute = (initialEntry: string, routePath: string, element: React.ReactElement): string =>
  normalizeHtml(
    renderToString(
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path={routePath} element={element} />
        </Routes>
      </MemoryRouter>,
    ),
  );

describe("navigation model and router parity", () => {
  it("returns 5 primary tabs and 4 secondary tools with valid NAV_ICONS and router.tsx paths", () => {
    const primary = analysisNav("a1");
    const secondary = analysisSecondaryNav("a1");

    expect(primary).toHaveLength(5);
    expect(primary.map((item) => item.label)).toEqual(["Results", "Landmarks", "Features", "Plan", "Report"]);
    expect(primary.map((item) => item.href)).toEqual([
      "/analysis/a1",
      "/analysis/a1/editor",
      "/analysis/a1/features",
      "/analysis/a1/plan",
      "/analysis/a1/report",
    ]);

    expect(secondary).toHaveLength(4);
    expect(secondary.map((item) => item.label)).toEqual(["Summary", "Scoring", "Simulate", "AI assistant"]);
    expect(secondary.map((item) => item.href)).toEqual([
      "/analysis/a1/summary",
      "/analysis/a1/scoring",
      "/analysis/a1/simulate",
      "/analysis/a1/ai",
    ]);

    for (const item of [...primary, ...secondary, ...WORKSPACE_NAV, ...CONFIG_NAV]) {
      expect(Object.prototype.hasOwnProperty.call(NAV_ICONS, item.icon), `Missing NAV_ICONS.${item.icon}`).toBe(true);
    }

    const analysisRoute = findAnalysisRoute(routes);
    expect(analysisRoute).toBeDefined();
    const mountedChildren = new Set(
      (analysisRoute?.children ?? []).map((child) => (child.index ? "" : (child.path ?? ""))),
    );
    for (const item of [...primary, ...secondary]) {
      const childPath = item.href.replace(/^\/analysis\/a1\/?/, "");
      expect(mountedChildren.has(childPath), `Route not mounted in router.tsx: ${item.href}`).toBe(true);
    }

    const siblings = [...primary, ...secondary];
    expect(isNavItemActive(primary[0], "/analysis/a1", siblings)).toBe(true);
    expect(isNavItemActive(primary[0], "/analysis/a1/summary", siblings)).toBe(false);
    expect(isNavItemActive(secondary[0], "/analysis/a1/summary", siblings)).toBe(true);
  });
});

describe("FaceStage SSR zoom controls and 3D toggle", () => {
  const image = { width: 1000, height: 1200, rotation: 0 };
  const meshLandmarkSet: LandmarkSet = {
    ...frontSet(),
    mesh3d: meshOf(468),
  };

  it("renders zoom controls alongside stage-3d-toggle on front view with 3D geometry", () => {
    const html = normalizeHtml(
      renderToString(
        <FaceStage
          view="front"
          image={image}
          imageUrl="blob:front"
          landmarkSet={meshLandmarkSet}
          overlay={null}
          selected={null}
          title="Zoom check"
        />,
      ),
    );

    expect(html).toContain('aria-label="Zoom controls"');
    expect(html).toContain('aria-label="Zoom in"');
    expect(html).toContain('aria-label="Zoom out"');
    expect(html).toContain('data-testid="stage-3d-toggle"');
  });

  it("keeps zoom controls on side view while hiding stage-3d-toggle", () => {
    const html = normalizeHtml(
      renderToString(
        <FaceStage
          view="side"
          image={image}
          imageUrl="blob:side"
          landmarkSet={sideSet()}
          overlay={null}
          selected={null}
          title="Side zoom check"
        />,
      ),
    );

    expect(html).toContain('aria-label="Zoom controls"');
    expect(html).toContain('aria-label="Zoom in"');
    expect(html).toContain('aria-label="Zoom out"');
    expect(html).not.toContain('data-testid="stage-3d-toggle"');
  });
});

describe("Wave 3 pages SSR smoke and offline helpers", () => {
  beforeEach(() => {
    mockState.analysis = buildFixtureAnalysis("a1");
    mockState.profiles = BUILT_IN_PROFILES.map((profile) => cloneProfile(profile));
  });

  afterEach(() => {
    mockState.analysis = null;
    mockState.profiles = [];
    mockState.expert = false;
    useSettingsStore.getState().reset();
  });

  it("renders Features, Simulate, Plan, Overview, Scoring, and Report cleanly without throwing", () => {
    const featuresHtml = renderRoute("/analysis/a1/features", "/analysis/:id/features", <FeaturesPage />);
    expect(featuresHtml).toContain('data-testid="features-status"');
    expect(featuresHtml).toContain("Manual rating is ready");

    const simulateHtml = renderRoute("/analysis/a1/simulate", "/analysis/:id/simulate", <SimulatePage />);
    expect(simulateHtml).toContain('data-testid="sim-row"');
    expect(simulateHtml).toContain('data-testid="sim-summary"');
    expect(simulateHtml).toContain("What-If focus presets");

    const planHtml = renderRoute("/analysis/a1/plan", "/analysis/:id/plan", <PlanPage />);
    expect(planHtml).toContain('data-testid="plan-item"');
    expect(planHtml).toContain('data-testid="plan-summary"');
    expect(planHtml).toContain("Adjustable priorities");

    const overviewHtml = renderRoute("/analysis/a1/summary", "/analysis/:id/summary", <OverviewPage />);
    expect(overviewHtml).toContain("Key measurements");
    expect(overviewHtml).toContain("Coverage & provenance");

    const scoringHtml = renderRoute("/analysis/a1/scoring", "/analysis/:id/scoring", <ScoringPage />);
    expect(scoringHtml).toContain('data-testid="scoring-executive"');
    expect(scoringHtml).toContain('data-testid="scoring-summary"');
    expect(scoringHtml).not.toContain('data-testid="scoring-exports"');

    const reportHtml = renderRoute("/analysis/a1/report", "/analysis/:id/report", <ReportPage />);
    expect(reportHtml).toContain('data-testid="report-row-reference"');
    expect(reportHtml).toContain("Editorial aesthetic dossier");
    expect(reportHtml).not.toContain('data-testid="report-methodology"');

    for (const html of [featuresHtml, simulateHtml, planHtml, overviewHtml, scoringHtml, reportHtml]) {
      const text = visibleText(html);
      for (const pattern of FORBIDDEN_JARGON) expect(text).not.toMatch(pattern);
    }
  });

  it("shows scoring exports and report technical methodology when expertMode is enabled", () => {
    mockState.expert = true;

    const scoringHtml = renderRoute("/analysis/a1/scoring", "/analysis/:id/scoring", <ScoringPage />);
    expect(scoringHtml).toContain('data-testid="scoring-exports"');

    const reportHtml = renderRoute("/analysis/a1/report", "/analysis/:id/report", <ReportPage />);
    expect(reportHtml).toContain('data-testid="report-methodology"');
  });

  it("renders AIPage with ai-off-card and offline helper prompts without forbidden jargon", () => {
    const html = renderRoute("/analysis/a1/ai", "/analysis/:id/ai", <AIPage />);
    const text = visibleText(html);

    expect(html).toContain('data-testid="ai-off-card"');
    expect(html).toContain('data-testid="offline-insights-card"');
    expect(text).toContain("AI is off");
    expect(text).toContain("Free offline insights & prompt builder");
    expect(text).toContain("Why did my score land here?");
    expect(text).toContain("Top 3 improvements");
    expect(text).toContain("Copy analysis prompt");
    for (const pattern of FORBIDDEN_JARGON) expect(text).not.toMatch(pattern);
  });

  it("renders FaceGPTPage with ai-off-card, mode distinction, and Free Offline Q&A & Copy Prompt Helper", () => {
    const html = renderRoute("/facegpt", "/facegpt", <FaceGPTPage />);
    const text = visibleText(html);

    expect(html).toContain('data-testid="facegpt-ai-off"');
    expect(html).toContain('data-testid="ai-off-card"');
    expect(html).toContain('data-testid="facegpt-offline-helper"');
    expect(html).toContain('href="/analysis/a1/ai"');
    expect(text).toContain("AI is off");
    expect(text).toContain("FaceGPT chat vs. single-metric AI insights");
    expect(text).toContain("100% optional");
    expect(text).toContain("local Ollama runs free on your device");
    expect(text).toContain("Free Offline Q&A & Copy Prompt Helper");
    expect(text).toContain("Top 3 priorities");
    expect(text).toContain("Why is my score here?");
    expect(text).toContain("Missing inputs & next step");
    expect(text).toContain("Copy grounded prompt");
    for (const pattern of FORBIDDEN_JARGON) expect(text).not.toMatch(pattern);
  });

  it("snaps bestTargetInRange strictly to the range slider step grid (min + k * step) for off-grid ideals", () => {
    const profile = cloneProfile(BUILT_IN_PROFILES[0]);
    const reference: ReferenceRange = {
      kind: "band",
      min: 2.6,
      max: 3.1,
      tolerance: 0.3,
      evidence: "established",
    };
    const base: MetricResult = {
      metricId: "harmony.eyeAspect",
      label: "Eye aspect",
      category: "harmony.front.window",
      group: "Eyes",
      view: "front",
      unit: "ratio",
      value: 2.0,
      formatted: "2.00",
      score: 30,
      baseScore: 30,
      reliability: 0.95,
      reference,
      provenance: "measured",
    };
    const lever: SimulationLever = {
      metricId: "harmony.eyeAspect",
      label: "Eye aspect",
      unit: "ratio",
      current: 2.0,
      currentScore: 30,
      reachableScore: 98,
      min: 1.8,
      max: 2.9,
      step: 0.2,
      ideal: 2.73,
      reference,
      changeability: "partly",
      areas: [],
    };

    const target = bestTargetInRange(lever, base, profile);
    expect(target).not.toBeNull();
    expect(target!).toBeGreaterThanOrEqual(lever.min);
    expect(target!).toBeLessThanOrEqual(lever.max);
    const gridIndex = (target! - lever.min) / lever.step;
    expect(Math.abs(gridIndex - Math.round(gridIndex))).toBeLessThan(1e-9);
    expect(target).toBe(2.8);
  });

  it("renders view-specific side-profile retake advice instead of straight-on when low-reliability metrics are on side view", () => {
    const base = buildFixtureAnalysis("a-side-low");
    const sideLow = sideSet();
    for (const id of Object.keys(sideLow.points)) {
      sideLow.points[id] = { ...sideLow.points[id], confidence: 0.4 };
    }
    base.landmarkSets = {
      front: base.landmarkSets.front,
      side: sideLow,
    };
    mockState.analysis = base;

    const html = renderRoute("/analysis/a-side-low/ai", "/analysis/:id/ai", <AIPage />);
    const text = visibleText(html);

    expect(text).toContain("side-profile value");
    expect(text).toContain("90° side-profile photo facing purely sideways");
    expect(text).not.toContain("straight-on");

    const threeQuarter = buildFixtureAnalysis("a-3q-low");
    const tqSet: LandmarkSet = { ...frontSet(), view: "threeQuarter" };
    for (const id of Object.keys(tqSet.points)) {
      tqSet.points[id] = { ...tqSet.points[id], confidence: 0.4 };
    }
    threeQuarter.images = [
      {
        id: "img-3q",
        blobId: "blob-3q",
        role: "threeQuarter",
        width: 1000,
        height: 1200,
        mimeType: "image/jpeg",
        sizeBytes: 2048,
        addedAt: 1_700_000_000_000,
        transform: { rotation: 0 },
      },
    ];
    threeQuarter.landmarkSets = { threeQuarter: tqSet };
    const tqBundle = buildOfflineInsights(threeQuarter);
    const tqReliability = tqBundle.qaItems.find((item) => item.id === "strengths-reliability");
    expect(tqReliability?.bullets.join(" ")).toContain("45° three-quarter photo");
    expect(tqReliability?.bullets.join(" ")).not.toContain("straight-on");
  });
});
