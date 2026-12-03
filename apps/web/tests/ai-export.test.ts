import { describe, expect, it } from "vitest";
import {
  buildFeaturePrompt,
  buildMetricPrompt,
  parseFeatureResponse,
  interpretationSystem,
} from "../src/server/prompts";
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

describe("AI prompt construction", () => {
  it("includes the measured value, reference evidence and reliability", () => {
    const prompt = buildMetricPrompt({
      metricId: "harmony.faceHeightWidth",
      label: "Face height to width",
      view: "front",
      value: 1.42,
      formatted: "1.42",
      unit: "ratio",
      score: 88.4,
      reliability: 0.91,
      evidence: "contested",
      reference: { kind: "band", min: 1.3, max: 1.55, evidence: "contested", source: "test" },
      sources: ["trichion", "menton"],
      profileName: "Test profile",
      scaleLabel: "0–100",
    });
    expect(prompt).toContain("harmony.faceHeightWidth");
    expect(prompt).toContain("1.42");
    expect(prompt).toContain("1.3 to 1.55");
    expect(prompt).toContain("reliability: 91%");
    expect(prompt).toContain("trichion, menton");
    expect(prompt).toContain("contested");
  });

  it("states when no reference band exists instead of inventing one", () => {
    const prompt = buildMetricPrompt({
      metricId: "custom.example",
      label: "Example",
      value: 3,
      formatted: "3.000",
      unit: "ratio",
      score: null,
      reliability: 1,
    });
    expect(prompt).toMatch(/Reference band: none/);
  });

  it("forbids the model from recomputing geometry", () => {
    expect(interpretationSystem("0–100")).toMatch(/Never recalculate/);
  });

  it("builds a feature prompt from catalogue anchors only", () => {
    const prompt = buildFeaturePrompt(
      [
        {
          featureId: "skin.clarity",
          label: "Skin clarity",
          description: "lesions",
          lookFor: ["papules"],
          anchors: [{ value: 0, label: "marked" }],
          aiHint: "grade lesions",
        },
      ],
      "front",
    );
    expect(prompt).toContain("skin.clarity");
    expect(prompt).toContain("papules");
    expect(prompt).toContain("0=marked");
  });
});

describe("feature response parsing", () => {
  const allowed = new Set(["skin.clarity", "eyes.brightness"]);

  it("parses plain JSON and clamps values", () => {
    const result = parseFeatureResponse(
      JSON.stringify({
        ratings: [
          { featureId: "skin.clarity", value: 130, confidence: 1.7, rationale: "clear" },
          { featureId: "unknown.feature", value: 50, rationale: "should be dropped" },
        ],
        imageNotes: "soft light",
      }),
      allowed,
    );
    expect(result.error).toBeUndefined();
    expect(result.ratings).toEqual([{ featureId: "skin.clarity", value: 100, confidence: 1, rationale: "clear" }]);
    expect(result.imageNotes).toBe("soft light");
  });

  it("strips markdown fences and nested prose", () => {
    const fenced = parseFeatureResponse(
      '```json\n{"ratings":[{"featureId":"eyes.brightness","value":64}]}\n```',
      allowed,
    );
    expect(fenced.ratings[0]?.value).toBe(64);
    expect(fenced.ratings[0]?.confidence).toBe(0.5);

    const prose = parseFeatureResponse(
      'Here you go: {"ratings":[{"featureId":"eyes.brightness","value":40,"confidence":0.3}]} thanks',
      allowed,
    );
    expect(prose.ratings).toHaveLength(1);
  });

  it("reports invalid output instead of guessing", () => {
    expect(parseFeatureResponse("I cannot see the image.", allowed).error).toMatch(/JSON/);
    expect(parseFeatureResponse('{"ratings":"nope"}', allowed).error).toMatch(/ratings/);
  });
});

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
