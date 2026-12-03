import { describe, expect, it } from "vitest";
import { buildGrounding, suggestedPrompts } from "../src/ai/grounding";
import { analysisToMarkdown, measurementsToCsv, metricsToCsv, slugify } from "../src/lib/export";
import { computeAnalysis } from "@facelab/domain/analysis/compute";
import { emptyAnalysis } from "@facelab/domain/analysis/types";
import { BUILT_IN_PROFILES, cloneProfile } from "@facelab/domain/scoring/profiles";
import { frontSet, FRONT_COORDS } from "@facelab/domain/testing/fixtures";

const buildAnalysis = () => {
  const analysis = emptyAnalysis("analysis-1", cloneProfile(BUILT_IN_PROFILES[0]));
  analysis.name = "Test analysis";
  analysis.images = [
    {
      id: "img-1",
      blobId: "blob-1",
      role: "front",
      width: 1000,
      height: 1200,
      mimeType: "image/jpeg",
      sizeBytes: 1234,
      addedAt: Date.now(),
      transform: { rotation: 0 },
    },
  ];
  analysis.landmarkSets = { front: frontSet() };
  analysis.featureRatings = [
    { featureId: "skin.clarity", value: 72, source: "manual", at: Date.now(), note: "clear apart from two marks" },
  ];
  return analysis;
};

describe("grounding block", () => {
  it("summarises the deterministic computation with provenance and limits", () => {
    const analysis = buildAnalysis();
    const grounding = buildGrounding(analysis, computeAnalysis(analysis));
    expect(grounding).toContain("ANALYSIS: Test analysis");
    expect(grounding).toContain("PILLARS");
    expect(grounding).toContain("Scoring profile:");
    expect(grounding).toContain("FEATURE RATINGS");
    expect(grounding).toContain("LIMITATIONS OF THIS DATA");
    expect(grounding).toContain("a statement about a person's worth");
    // Values are quoted exactly as the engine formatted them.
    expect(grounding).toMatch(/reliability \d+%/);
  });

  it("says so when no metrics could be evaluated", () => {
    const analysis = emptyAnalysis("empty", cloneProfile(BUILT_IN_PROFILES[0]));
    const grounding = buildGrounding(analysis, computeAnalysis(analysis));
    expect(grounding).toContain("0 of");
    expect(grounding).toContain("LIMITATIONS");
  });

  it("ships suggested prompts that ask for uncertainty", () => {
    expect(suggestedPrompts.length).toBeGreaterThan(2);
    expect(suggestedPrompts.join(" ")).toMatch(/uncertainty|reliab/i);
  });
});

describe("exports", () => {
  it("produces a CSV with a metric row per canonical result", () => {
    const analysis = buildAnalysis();
    const computation = computeAnalysis(analysis);
    const csv = metricsToCsv(analysis, computation);
    const lines = csv.split("\n");
    expect(lines[0]).toContain("FaceLab export");
    expect(csv).toContain("metric_id,label,group,view,value");
    expect(csv).toContain("FEATURES");
    expect(csv).toContain("skin.clarity");
    const metricRows = lines.filter((line) => line.startsWith("harmony."));
    expect(metricRows.length).toBeGreaterThan(5);
  });

  it("escapes commas and quotes in CSV cells", () => {
    const analysis = buildAnalysis();
    analysis.name = 'Name, with "quotes"';
    const csv = metricsToCsv(analysis, computeAnalysis(analysis));
    expect(csv).toContain('Name, with "quotes"');
  });

  it("produces measurement CSV with a header even when empty", () => {
    const analysis = buildAnalysis();
    const csv = measurementsToCsv(computeAnalysis(analysis));
    expect(csv.split("\n")[0]).toBe("name,kind,view,value,unit,formatted,landmarks,error");
  });

  it("writes a markdown report that keeps the disclaimer and method", () => {
    const analysis = buildAnalysis();
    const markdown = analysisToMarkdown(analysis, computeAnalysis(analysis));
    expect(markdown).toContain("# Test analysis");
    expect(markdown).toMatch(/not a medical assessment/i);
    expect(markdown).toContain("## Method");
    expect(markdown).toContain("### How the overall score is built");
    expect(markdown).toContain("## Provenance of this document");
  });

  it("slugifies file names safely", () => {
    expect(slugify("My Face / 2026 (front)")).toBe("my-face-2026-front");
    expect(slugify("***")).toBe("analysis");
  });

  it("keeps the fixture geometry stable (guard against accidental edits)", () => {
    expect(FRONT_COORDS.menton[1] - FRONT_COORDS.trichion[1]).toBe(699);
  });
});
