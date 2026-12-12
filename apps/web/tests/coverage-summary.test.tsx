/**
 * What a score rests on, as the screens say it (engine 0.5.2, decisions D1-A, D3-A and D6 of the
 * scoring design; since 0.6.0 also P1 — counted inputs — and P2 — the two ends of the score). Rendered on the server, like `render.test.tsx`; the Scoring page itself is
 * exercised in a browser (`e2e/synthetic/scoring.e2e.ts`).
 */
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import * as React from "react";
import {
  CoverageNote,
  CoverageStats,
  InputStateBadge,
  NotScoredPanel,
  PartialModelNotice,
  stateOfMissing,
} from "../src/components/scoring/CoverageSummary";
import { MetricTable } from "../src/components/metric/MetricTable";
import { ScoreDial } from "../src/components/ui/DataViz";
import { computeAnalysis, createSnapshot } from "@facelab/domain/analysis/compute";
import { hasModelCoverage } from "@facelab/domain/scoring/describe";
import { emptyAnalysis, type Analysis } from "@facelab/domain/analysis/types";
import { BUILT_IN_PROFILES, cloneProfile } from "@facelab/domain/scoring/profiles";
import { plateau } from "@facelab/domain/testing/plateau";
import { frontSet, sideSet } from "@facelab/domain/testing/fixtures";

const analysisWith = (sets: Analysis["landmarkSets"]): Analysis => {
  const analysis = emptyAnalysis(
    "coverage-summary",
    plateau(cloneProfile(BUILT_IN_PROFILES.find((profile) => profile.id === "psl")!)),
  );
  analysis.landmarkSets = sets;
  return analysis;
};
const frontOnly = computeAnalysis(analysisWith({ front: frontSet() })).scores;

/** Text as a reader gets it. */
const text = (html: string): string =>
  html
    .replace(/<!--.*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

/**
 * The two presentations of a metric table: one block per metric below the `md` breakpoint, the table
 * from there up. CSS shows one of them; the markup holds both.
 */
const presentations = (html: string): { blocks: string; table: string } => {
  const cut = html.indexOf("<table");
  expect(cut).toBeGreaterThan(0);
  const blocks = html.slice(0, cut);
  expect(blocks).toContain('data-testid="metric-blocks"');
  return { blocks, table: html.slice(cut) };
};

describe("partial model", () => {
  it("says how many inputs the score rests on, and what would supply the rest", () => {
    const html = renderToString(<PartialModelNotice report={frontOnly} />);
    expect(html).toContain('data-testid="partial-model"');
    expect(html).toContain(`data-coverage="${frontOnly.coverage.toFixed(4)}"`);
    const shown = text(html);
    expect(shown).toContain("Partial score");
    expect(shown).toContain("This score rests on 61 of the 125 inputs the profile asks for.");
    expect(shown).toContain("says nothing about the rest");
    expect(shown).toContain("Add a side photograph: 32 inputs need one.");
    expect(shown).toContain("Rate the features: 32 features are not rated.");
    // The notice describes the score. It does not show, alter or withhold it.
    expect(shown).not.toMatch(/9\.35|92\.7/);
    // Without the scale — everywhere but the Scoring page — it gives no range.
    expect(html).not.toContain("score-range");
  });

  it("on the Scoring page, says where the score could lie (P2)", () => {
    const html = renderToString(<PartialModelNotice report={frontOnly} scale={frontOnly.scale} />);
    expect(html).toContain(`data-low="${frontOnly.range!.low!.toFixed(4)}"`);
    expect(text(html)).toMatch(
      /With every missing input at 0 it would be 5\.52 \/ 10 ?; with every one at 100, 9\.57 \/ 10 ?\./,
    );
  });

  it("a report stored before 0.6.0 is still described by its coverage", () => {
    const stored = { coverage: 0.61, raw: 92.7, partial: true, gaps: frontOnly.gaps };
    const shown = text(renderToString(<PartialModelNotice report={stored} scale={frontOnly.scale} />));
    expect(shown).toContain("This score comes from 61% of the scoring model.");
    expect(shown).not.toContain("With every missing input");
  });

  it("is not shown for a complete model, nor where there is no score to qualify", () => {
    expect(renderToString(<PartialModelNotice report={{ coverage: 0.93, raw: 71, partial: false, gaps: [] }} />)).toBe(
      "",
    );
    const nothing = computeAnalysis(analysisWith({})).scores;
    expect(nothing.raw).toBeNull();
    expect(renderToString(<PartialModelNotice report={nothing} />)).toBe("");
  });

  it("marks the dial as partial and says so to a screen reader", () => {
    const html = renderToString(
      <ScoreDial
        score={frontOnly.raw}
        display="9.35"
        label="PSL"
        tier={frontOnly.tier}
        coverage={frontOnly.coverage}
        partial={frontOnly.partial}
      />,
    );
    expect(html).toContain('data-partial="true"');
    expect(text(html)).toContain("Partial score · 55% of the model");
    expect(html).toContain('aria-label="PSL: 9.35 — partial, from 55% of the model"');
    expect(text(html)).toContain("9.35"); // the score is shown as it is

    const whole = renderToString(<ScoreDial score={80} display="8.2" label="PSL" coverage={0.91} partial={false} />);
    expect(whole).toContain('data-partial="false"');
    expect(text(whole)).toContain("91% of the model");
    expect(text(whole)).not.toContain("partial");

    // From engine 0.6.0 the dial counts inputs.
    const counted = renderToString(
      <ScoreDial score={frontOnly.raw} display="9.35" label="PSL" partial basis={frontOnly.basis} />,
    );
    expect(text(counted)).toContain("Partial score · 61 of 125 measurements");
    expect(counted).toContain('aria-label="PSL: 9.35 — partial, from 61 of 125 measurements"');
    const complete = renderToString(
      <ScoreDial score={80} display="8.2" label="PSL" partial={false} basis={{ scored: 125, asked: 125 }} />,
    );
    expect(text(complete)).toContain("all 125 measurements");
  });

  it("gives the one-line headline (P1): counted inputs and what is missing; complete only when nothing is", () => {
    const html = renderToString(<CoverageNote report={frontOnly} />);
    expect(text(html)).toBe("from 61 of 125 inputs · 32 need a side photograph · 32 features not rated");
    expect(html).toContain('data-partial="true"');
    const whole = renderToString(
      <CoverageNote report={{ coverage: 1, raw: 70, partial: false, gaps: [], basis: { scored: 125, asked: 125 } }} />,
    );
    expect(text(whole)).toBe("complete · all 125 inputs");
    expect(whole).toContain('data-partial="false"');
    // A report stored before 0.6.0: a line only when it was partial.
    expect(renderToString(<CoverageNote report={{ coverage: 0.9, raw: 70, partial: false }} />)).toBe("");
    // No score, no line.
    expect(renderToString(<CoverageNote report={computeAnalysis(analysisWith({})).scores} />)).toBe("");
  });
});

describe("two coverage figures", () => {
  it("shows model coverage and photo coverage, each with what it answers", () => {
    const html = renderToString(<CoverageStats report={frontOnly} />);
    expect(html).toContain(`data-testid="model-coverage" data-value="${frontOnly.coverage.toFixed(4)}"`);
    expect(html).toContain(`data-testid="photo-coverage" data-value="${frontOnly.photoCoverage!.toFixed(4)}"`);
    const shown = text(html);
    expect(shown).toMatch(/Model coverage 55% of the whole scoring model was evaluated/);
    expect(shown).toMatch(/Photo coverage 71% of what the supplied photographs allow/);
  });

  it("shows a dash for a report that was stored before there was a second figure", () => {
    const shown = text(renderToString(<CoverageStats report={{ coverage: 0.61, raw: 92.7 }} />));
    expect(shown).toMatch(/Model coverage 61%/);
    expect(shown).toMatch(/Photo coverage — not recorded by the engine that made this report/);
  });

  it("the two agree once every view has landmarks", () => {
    const both = computeAnalysis(analysisWith({ front: frontSet(), side: sideSet() })).scores;
    const html = renderToString(<CoverageStats report={both} />);
    expect(text(html)).toMatch(/Model coverage 74%.*Photo coverage 74%/);
  });
});

describe("coverage across engine versions", () => {
  it("tells a figure counted the present way from one an older engine counted", () => {
    expect(hasModelCoverage(frontOnly)).toBe(true);
    // As engine 0.5.1 stored a report: one coverage figure, nothing else about completeness.
    expect(hasModelCoverage({ coverage: 0.61, raw: 92.7 } as { photoCoverage?: number })).toBe(false);
    expect(hasModelCoverage(undefined)).toBe(false);
    // Nothing evaluated is still a figure counted the present way: zero, not absent.
    const nothing = computeAnalysis(analysisWith({})).scores;
    expect(nothing.photoCoverage).toBe(0);
    expect(hasModelCoverage(nothing)).toBe(true);
  });

  it("a snapshot keeps both figures and the version that counted them", () => {
    const analysis = analysisWith({ front: frontSet() });
    const snapshot = createSnapshot(analysis, computeAnalysis(analysis));
    expect(snapshot.engineVersion).toBe("0.8.0");
    expect(snapshot.summary.coverage).toBe(snapshot.scores.coverage);
    expect(snapshot.summary.photoCoverage).toBe(snapshot.scores.photoCoverage);
    expect(hasModelCoverage(snapshot.scores)).toBe(true);
  });
});

describe("states", () => {
  it("names each state for a reader", () => {
    const shown = (
      ["measured", "overridden", "rated", "missing-landmark", "no-view", "unrated", "not-scored"] as const
    ).map((state) => {
      const html = renderToString(<InputStateBadge state={state} />);
      expect(html).toContain(`data-input-state="${state}"`);
      return text(html);
    });
    expect(shown).toEqual([
      "Measured",
      "Set by hand",
      "Rated",
      "Landmarks missing",
      "No photograph",
      "Not rated",
      "Not scored",
    ]);
  });

  it("reads the state of a missing input from a report stored before states existed", () => {
    expect(stateOfMissing({ id: "a", label: "A", weight: 1, reason: "Missing landmarks", kind: "metric" })).toBe(
      "missing-landmark",
    );
    expect(stateOfMissing({ id: "b", label: "B", weight: 1, reason: "Feature not rated", kind: "feature" })).toBe(
      "unrated",
    );
    expect(
      stateOfMissing({
        id: "c",
        label: "C",
        weight: 1,
        reason: "Needs a side photograph.",
        kind: "metric",
        state: "no-view",
      }),
    ).toBe("no-view");
  });
});

describe("custom metrics", () => {
  const items = [
    {
      id: "custom.band",
      label: "Face width to height",
      formattedValue: "0.686",
      reason: "Custom metrics are shown for reference. No profile gives them weight, so they cannot change a score.",
    },
    {
      id: "custom.broken",
      label: "No value",
      reason: "Custom metrics are shown for reference. No profile gives them weight, so they cannot change a score.",
    },
  ];

  it("are listed in a block of their own that says they cannot change a score", () => {
    const html = renderToString(<NotScoredPanel items={items} />);
    expect(html).toContain('data-testid="not-scored" data-count="2"');
    expect(html).toContain('data-not-scored="custom.band"');
    const shown = text(html);
    expect(shown).toContain("Computed, not scored · 2");
    expect(shown).toContain("cannot change a score");
    expect(shown).toMatch(/Face width to height custom\.band 0\.686 Not scored/);
    expect(shown).toMatch(/No value custom\.broken — Not scored/);
    expect(renderToString(<NotScoredPanel items={[]} />)).toBe("");
  });

  it("carry the label in a metric table too, next to a score that goes nowhere", () => {
    const analysis = analysisWith({ front: frontSet() });
    analysis.customMetrics = [
      {
        id: "custom.band",
        name: "Face width to height",
        description: "",
        formula: "dist(zygion.l, zygion.r) / dist(trichion, menton)",
        category: "custom",
        group: "custom",
        unit: "ratio",
        views: ["front"],
        reference: { kind: "band", min: 0.7, max: 0.8, evidence: "heuristic" },
        weight: 1,
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    const computation = computeAnalysis(analysis);
    const html = renderToString(
      <MetricTable results={[...computation.customResults, computation.scoringResults[0]]} groupBy="none" />,
    );
    // Both presentations are in the markup — blocks for a narrow screen, the table from `md` up — and
    // each has to say it by itself: only one of them is on screen at a time.
    for (const shown of Object.values(presentations(html))) {
      expect(shown.match(/data-not-scored=/g)).toHaveLength(1); // the custom metric, not the registry metric next to it
      expect(shown).toContain('data-not-scored="custom.band"');
      expect(text(shown)).toContain("not scored");
    }
  });
});

describe("the photograph a value was measured on", () => {
  it("is named in the table when it is not the metric's own view", () => {
    const fromThreeQuarter = computeAnalysis(analysisWith({ threeQuarter: { ...frontSet(), view: "threeQuarter" } }));
    const html = renderToString(<MetricTable results={fromThreeQuarter.scoringResults.slice(0, 3)} groupBy="none" />);
    for (const shown of Object.values(presentations(html))) {
      expect(shown.match(/data-source-view="threeQuarter"/g)).toHaveLength(3);
      expect(text(shown).match(/measured on the three-quarter image/g)).toHaveLength(3);
    }

    const fromFront = computeAnalysis(analysisWith({ front: frontSet() }));
    const plain = renderToString(<MetricTable results={fromFront.scoringResults.slice(0, 3)} groupBy="none" />);
    expect(plain).not.toContain("data-source-view");
    expect(text(plain)).not.toContain("measured on");
  });

  it("is one block per metric on a narrow screen, with everything the table row says and the two columns the table drops", () => {
    const results = computeAnalysis(analysisWith({ front: frontSet() })).scoringResults.slice(0, 4);
    const { blocks } = presentations(renderToString(<MetricTable results={results} groupBy="none" />));
    const each = blocks.split("<li ").slice(1);
    expect(each).toHaveLength(results.length);
    each.forEach((block, index) => {
      const result = results[index];
      expect(block).toContain(`data-metric-block="${result.metricId}"`);
      // Name, score, value, reference range, reliability and source: none is left out to make it fit.
      for (const part of ["name", "score", "value", "reference", "reliability", "source"])
        expect(block, `${result.metricId}: ${part}`).toContain(`data-part="${part}"`);
      const shown = text(block);
      expect(shown).toContain(result.label);
      expect(shown).toContain(result.formatted);
      expect(shown).toContain(`${Math.round(result.reliability * 100)}%`);
      // The whole block is one button: the detail opens from anywhere on it.
      expect(block.match(/<button/g)).toHaveLength(1);
    });
  });
});
