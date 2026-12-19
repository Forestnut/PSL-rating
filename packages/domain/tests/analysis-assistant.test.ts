import { describe, expect, it } from "vitest";
import { emptyAnalysis } from "../src/analysis/types";
import { computeVisualCues } from "../src/analysis/visualCues";
import { answerAnalysisQuestion, classifyFaceShape, runAnalysisAssistant } from "../src/assistant/analysisAssistant";
import { computeAnalysis } from "../src/analysis/compute";
import type { LandmarkPoint } from "../src/landmarks/types";
import { BUILT_IN_PROFILES, cloneProfile } from "../src/scoring/profiles";

const pt = (x: number, y: number, confidence = 0.95): LandmarkPoint => ({
  x,
  y,
  confidence,
  source: "detected",
});

const fullFrontPoints: Record<string, LandmarkPoint> = {
  trichion: pt(200, 60),
  glabella: pt(200, 120),
  nasion: pt(200, 138),
  subnasale: pt(200, 198),
  "labrale.superius": pt(200, 214),
  stomion: pt(200, 224),
  "labrale.inferius": pt(200, 236),
  menton: pt(200, 285),
  "zygion.r": pt(90, 170),
  "zygion.l": pt(310, 170),
  "gonion.r": pt(115, 250),
  "gonion.l": pt(285, 250),
  "brow.medial.r": pt(172, 126),
  "brow.medial.l": pt(228, 126),
  "brow.lateral.r": pt(132, 122),
  "brow.lateral.l": pt(268, 122),
  "exocanthion.r": pt(136, 150),
  "endocanthion.r": pt(176, 150),
  "pupil.r": pt(156, 150),
  "eyelid.upper.r": pt(156, 144),
  "eyelid.lower.r": pt(156, 156),
  "endocanthion.l": pt(224, 150),
  "exocanthion.l": pt(264, 150),
  "pupil.l": pt(244, 150),
  "eyelid.upper.l": pt(244, 144),
  "eyelid.lower.l": pt(244, 156),
  "alare.r": pt(178, 196),
  "alare.l": pt(222, 196),
  "chelion.r": pt(164, 224),
  "chelion.l": pt(236, 224),
  "malar.r": pt(124, 185),
  "malar.l": pt(276, 185),
  "jaw.mid.r": pt(155, 272),
  "jaw.mid.l": pt(245, 272),
};

const makeAnalysis = (withFront = true) => {
  const analysis = emptyAnalysis("test-assistant", cloneProfile(BUILT_IN_PROFILES[0]!));
  analysis.settings.targetSex = "male";
  analysis.settings.referenceSex = "male";
  if (withFront) {
    analysis.landmarkSets.front = { view: "front", points: fullFrontPoints, customDefs: [] };
  }
  return analysis;
};

const unevenVisualCues = computeVisualCues({
  cheekLeft: Array.from({ length: 16 }, () => ({ L: 74, a: 12, b: 18 })),
  cheekRight: Array.from({ length: 16 }, () => ({ L: 54, a: 12, b: 18 })),
  forehead: Array.from({ length: 16 }, () => ({ L: 64, a: 12, b: 18 })),
  underEye: Array.from({ length: 12 }, () => ({ L: 56, a: 12, b: 16 })),
  eyes: Array.from({ length: 12 }, () => ({ L: 28, a: 2, b: 4 })),
  lips: Array.from({ length: 12 }, () => ({ L: 46, a: 24, b: 12 })),
  skinTexture: Array.from({ length: 24 }, () => 0.4),
});

describe("analysisAssistant", () => {
  it("classifies face shape on complete front geometry and returns indeterminate when sparse", () => {
    const full = computeAnalysis(makeAnalysis(true));
    const shape = classifyFaceShape(full, "en");
    expect(shape.id).not.toBe("indeterminate");
    expect(shape.confidence).toBeGreaterThan(0.5);

    const sparse = computeAnalysis(makeAnalysis(false));
    const unknown = classifyFaceShape(sparse, "pl");
    expect(unknown.id).toBe("indeterminate");
    expect(unknown.confidence).toBe(0);
  });

  it("reports lighting asymmetry, honest calibration status, and trichion discount warnings", () => {
    const report = runAnalysisAssistant({
      analysis: makeAnalysis(true),
      visualCues: unevenVisualCues,
      locale: "pl",
    });
    expect(report.locale).toBe("pl");
    expect(report.visualAudit.available).toBe(true);
    expect(report.visualAudit.lightingWarning).toBe("strong-asymmetry");
    expect(report.calibrationNote).toMatch(/0\.9\.4.*0\.9\.5/);
    expect(report.dataQualityWarnings.some((w) => /trichion/i.test(w))).toBe(true);
    expect(report.dataQualityWarnings.some((w) => /asymetria oswietlenia|asymetria oświetlenia/i.test(w))).toBe(true);
    expect(report.disclaimer.length).toBeGreaterThan(20);
  });

  it("routes all 12 EN/PL intents (including diacritic-free Polish) without unsafe advice", () => {
    const analysis = makeAnalysis(true);
    const cases: [string, "en" | "pl", string][] = [
      ["What is my overall score?", "en", "overall_score"],
      ["What is my face shape?", "en", "face_shape"],
      ["What are my halos?", "en", "halos_strengths"],
      ["What are my failos?", "en", "failos_weaknesses"],
      ["Tell me about my eyes and brows", "en", "eyes_brows"],
      ["How is my jawline?", "en", "jaw_chin"],
      ["Check my midface and nose", "en", "midface_nose"],
      ["Analyze my lips", "en", "lips_mouth"],
      ["How is my symmetry?", "en", "symmetry"],
      ["How are my skin cues?", "en", "skin_visual_cues"],
      ["Why is London calibration inactive?", "en", "calibration_accuracy"],
      ["What is my improvement plan?", "en", "improvement_plan"],
      ["jaki mam ksztalt twarzy i zuchwe?", "pl", "face_shape"],
      ["jakie mam cienie pod oczami i koloryt skory?", "pl", "skin_visual_cues"],
      ["co najbardziej obniza wynik?", "pl", "failos_weaknesses"],
    ];

    for (const [question, locale, expectedIntent] of cases) {
      const reply = answerAnalysisQuestion({ question, analysis, visualCues: unevenVisualCues, locale });
      expect(reply.intent, question).toBe(expectedIntent);
      expect(reply.tier).toBe("tier0-deterministic");
      expect(reply.answer.length).toBeGreaterThan(10);
      expect(`${reply.answer} ${reply.bullets.join(" ")}`).not.toMatch(
        /bonesmash|filler|botox|implant|rhinoplasty|steroid/i,
      );
    }
  });
});
