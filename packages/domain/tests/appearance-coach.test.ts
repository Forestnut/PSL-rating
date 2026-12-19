import { describe, expect, it } from "vitest";
import { computeVisualCues } from "../src/analysis/visualCues";
import { answerCoachQuestion, buildAppearanceBlueprint, recommendColorPalette } from "../src/assistant/appearanceCoach";

const hexPattern = /^#[0-9A-Fa-f]{6}$/;

const cueFor = (L: number, a: number, b: number) =>
  computeVisualCues({
    cheekLeft: Array.from({ length: 12 }, () => ({ L, a, b })),
    cheekRight: Array.from({ length: 12 }, () => ({ L, a, b })),
    forehead: Array.from({ length: 12 }, () => ({ L, a, b })),
    eyes: Array.from({ length: 12 }, () => ({ L: 25, a: 1, b: 2 })),
    lips: Array.from({ length: 12 }, () => ({ L: 46, a: 22, b: 12 })),
  });

describe("appearanceCoach", () => {
  it("recommends valid hex palettes with lighting caveats across undertones and unknown input", () => {
    const scenarios = [
      undefined,
      cueFor(65, 14, 10), // cool
      cueFor(58, 6.5, 17), // olive
      cueFor(64, 12, 22), // warm
      cueFor(64, 12, 14.5), // neutral
    ];
    for (const cues of scenarios) {
      const palette = recommendColorPalette(cues, "en");
      expect(palette.bestColors.length).toBeGreaterThanOrEqual(4);
      expect(palette.avoidColors.length).toBeGreaterThanOrEqual(2);
      expect(palette.lightingCaveat).toMatch(/light|white balance/i);
      for (const swatch of [...palette.bestColors, ...palette.avoidColors]) {
        expect(swatch.hex).toMatch(hexPattern);
      }
    }
    expect(recommendColorPalette(undefined, "pl").season).toBe("unknown");
  });

  it("builds all 7 pillars, 30/60/90-day roadmap, and enforces 100% free habits under budget=free", () => {
    const blueprint = buildAppearanceBlueprint({
      locale: "pl",
      budget: "free",
      faceShape: "square",
      skinType: "oily",
      skinConcerns: ["dark_circles"],
      visualCues: cueFor(64, 12, 22),
    });
    expect(blueprint.pillars.map((p) => p.id)).toEqual([
      "skincare",
      "hair_brows",
      "body_composition",
      "posture_neck",
      "style_color",
      "grooming_teeth",
      "sleep_lifestyle",
    ]);
    expect(blueprint.roadmap.map((r) => r.phase)).toEqual(["days_1_30", "days_31_60", "days_61_90"]);
    for (const pillar of blueprint.pillars) {
      expect(pillar.habits.length).toBeGreaterThan(0);
      for (const habit of pillar.habits) {
        expect(habit.costTier).toBe("free");
      }
    }
    const allText = JSON.stringify(blueprint);
    expect(allText).not.toMatch(/bonesmash|steroid|peptide|filler|botox|surgery/i);
  });

  it("answers bilingual EN/PL coach questions deterministically", () => {
    const free = answerCoachQuestion({
      question: "Jakie nawyki sa darmowe?",
      profile: { locale: "pl", budget: "free", faceShape: "round" },
    });
    expect(free.intent).toBe("budget_free");
    expect(free.tier).toBe("tier0-deterministic");
    expect(free.bullets.length).toBeGreaterThan(0);

    const colors = answerCoachQuestion({
      question: "Which clothing colors suit me best?",
      profile: { locale: "en", visualCues: cueFor(65, 14, 10) },
    });
    expect(colors.intent).toBe("style_color");
    expect(colors.bullets.some((b) => hexPattern.test(b.match(/#[0-9A-Fa-f]{6}/)?.[0] ?? ""))).toBe(true);
  });
});
