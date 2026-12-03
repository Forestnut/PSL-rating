/**
 * Prompt construction and parsing of model output (moved from apps/web/tests/ai-export.test.ts).
 */
import { describe, expect, it } from "vitest";
import { buildFeaturePrompt, buildMetricPrompt, interpretationSystem, parseFeatureResponse } from "../src/ai/prompts";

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
