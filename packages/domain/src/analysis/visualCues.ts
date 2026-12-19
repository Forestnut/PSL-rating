/**
 * Deterministic appearance cues derived from facial ROI pixels converted to CIE L*a*b*.
 *
 * All outputs are descriptive, lighting-sensitive image heuristics — never clinical diagnoses,
 * dermatological assessments, or scientifically validated attractiveness scores.
 */
export type Sex = "male" | "female" | "unknown";

export interface LabSample {
  readonly L: number;
  readonly a: number;
  readonly b: number;
}

/** Pre-masked facial region samples in CIE L*a*b* space; the domain module never reads DOM pixels. */
export interface RoiLabSamples {
  /** Pooled cheek samples (kept for callers that do not separate left and right cheeks). */
  cheek?: readonly LabSample[];
  /** Subject's left cheek samples (viewer's right on an unmirrored front photograph). */
  cheekLeft?: readonly LabSample[];
  /** Subject's right cheek samples (viewer's left on an unmirrored front photograph). */
  cheekRight?: readonly LabSample[];
  forehead?: readonly LabSample[];
  underEye?: readonly LabSample[];
  lips?: readonly LabSample[];
  eyes?: readonly LabSample[];
  hair?: readonly LabSample[];
  /** Local 2D discrete Laplacian |ΔL*| responses sampled inside cheek ROIs. */
  skinTexture?: readonly number[];
}

export type VisualCueRawUnit = "deltaE76" | "deltaL" | "labLaplacian";

export interface VisualCueValue {
  /** Bounded 0–100 descriptive heuristic index, or null when samples are insufficient. */
  value: number | null;
  /** Underlying physical CIE L*a*b* quantity before heuristic scaling. */
  rawValue: number | null;
  rawUnit: VisualCueRawUnit;
  /** 0–1 confidence reflecting sample count and left-right cheek lighting symmetry. */
  confidence: number;
  sampleCount: number;
  evidence: "heuristic";
  lightingSensitive: true;
  note: string;
}

export interface SkinColorSummary {
  L: number;
  a: number;
  b: number;
  chroma: number;
  hueDeg: number;
  itaDeg: number;
}

export interface UndertoneEstimate {
  label: "warm" | "cool" | "neutral" | "olive" | "unknown";
  confidence: number;
  evidence: "heuristic";
  lightingSensitive: true;
  skinLab: SkinColorSummary | null;
  note: string;
}

export interface LightingDiagnostics {
  cheekAsymmetryDeltaE: number | null;
  cheekAsymmetryDeltaL: number | null;
  reliabilityFactor: number;
  warning: "none" | "mild-asymmetry" | "strong-asymmetry";
}

export interface VisualCueReport {
  disclaimer: string;
  lighting: LightingDiagnostics;
  skinUniformity: VisualCueValue;
  skinClarity: VisualCueValue;
  underEyeContrast: VisualCueValue;
  facialContrast: VisualCueValue;
  hairContrast: VisualCueValue;
  undertone: UndertoneEstimate;
}

export const VISUAL_CUES_DISCLAIMER =
  "Descriptive CIE L*a*b* appearance cues computed from local pixels under ambient lighting. These are lighting-sensitive heuristic observations, not clinical diagnoses or calibrated attractiveness scores.";

const clamp = (x: number, low = 0, high = 100): number => Math.max(low, Math.min(high, x));

const isValidLab = (p: LabSample): boolean =>
  Number.isFinite(p.L) &&
  Number.isFinite(p.a) &&
  Number.isFinite(p.b) &&
  p.L >= 0 &&
  p.L <= 100 &&
  p.a >= -128 &&
  p.a <= 128 &&
  p.b >= -128 &&
  p.b <= 128;

const valid = (samples: readonly LabSample[] | undefined): LabSample[] => (samples ?? []).filter(isValidLab);

const mean = (values: readonly number[]): number | null =>
  values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : null;

const centroid = (samples: readonly LabSample[]): LabSample | null => {
  const L = mean(samples.map((p) => p.L));
  const a = mean(samples.map((p) => p.a));
  const b = mean(samples.map((p) => p.b));
  return L === null || a === null || b === null ? null : { L, a, b };
};

/** CIE76 Euclidean color difference in L*a*b* space. */
const deltaE76 = (a: LabSample, b: LabSample): number => Math.hypot(a.L - b.L, a.a - b.a, a.b - b.b);

/** Mean distance from a patch's own centroid; detects blotchiness even when region means match. */
const meanDeltaEFromCentroid = (samples: readonly LabSample[]): number | null => {
  if (samples.length < 2) return null;
  const center = centroid(samples);
  if (!center) return null;
  return mean(samples.map((sample) => deltaE76(sample, center)));
};

const buildCue = (
  value: number | null,
  rawValue: number | null,
  rawUnit: VisualCueRawUnit,
  confidence: number,
  sampleCount: number,
  note: string,
): VisualCueValue => ({
  value: value === null ? null : clamp(value, 0, 100),
  rawValue,
  rawUnit,
  confidence: value === null ? 0 : clamp(confidence, 0, 1),
  sampleCount,
  evidence: "heuristic",
  lightingSensitive: true,
  note,
});

/**
 * Compute deterministic CIE L*a*b* visual cues from pre-sampled ROI pixels.
 * `sex` is accepted strictly for API stability and never alters measured pixel outputs.
 */
export function computeVisualCues(samples: RoiLabSamples, _sex?: Sex): VisualCueReport {
  const cheekLeft = valid(samples.cheekLeft);
  const cheekRight = valid(samples.cheekRight);
  const hasSplitCheeks = cheekLeft.length > 0 || cheekRight.length > 0;
  const allCheek = hasSplitCheeks ? [...cheekLeft, ...cheekRight] : valid(samples.cheek);
  const forehead = valid(samples.forehead);
  const underEye = valid(samples.underEye);
  const lips = valid(samples.lips);
  const eyes = valid(samples.eyes);
  const hair = valid(samples.hair);

  // Measure side-lighting asymmetry across left/right cheeks when both sides are sufficiently sampled.
  let lighting: LightingDiagnostics = {
    cheekAsymmetryDeltaE: null,
    cheekAsymmetryDeltaL: null,
    reliabilityFactor: 1,
    warning: "none",
  };
  if (cheekLeft.length >= 6 && cheekRight.length >= 6) {
    const leftCenter = centroid(cheekLeft)!;
    const rightCenter = centroid(cheekRight)!;
    const cheekAsymmetryDeltaE = deltaE76(leftCenter, rightCenter);
    const cheekAsymmetryDeltaL = Math.abs(leftCenter.L - rightCenter.L);
    const reliabilityFactor = cheekAsymmetryDeltaE <= 4 ? 1 : clamp(1 - (cheekAsymmetryDeltaE - 4) / 24, 0.35, 1);
    const warning: LightingDiagnostics["warning"] =
      cheekAsymmetryDeltaE > 10 ? "strong-asymmetry" : cheekAsymmetryDeltaE > 5 ? "mild-asymmetry" : "none";
    lighting = { cheekAsymmetryDeltaE, cheekAsymmetryDeltaL, reliabilityFactor, warning };
  }

  const cheekCenter = centroid(allCheek);
  const foreheadCenter = centroid(forehead);
  const skinCount = allCheek.length + forehead.length;

  // Skin uniformity combines within-patch dispersion (separate per cheek when split) and forehead-cheek shift.
  const patchDispersions = (hasSplitCheeks ? [cheekLeft, cheekRight, forehead] : [allCheek, forehead])
    .map(meanDeltaEFromCentroid)
    .filter((value): value is number => value !== null);
  const withinDeltaE = mean(patchDispersions);
  const betweenDeltaE = cheekCenter && foreheadCenter ? deltaE76(cheekCenter, foreheadCenter) : null;
  const uniformityRaw =
    withinDeltaE !== null && betweenDeltaE !== null
      ? 0.65 * withinDeltaE + 0.35 * betweenDeltaE
      : (withinDeltaE ?? betweenDeltaE);
  const skinUniformity = buildCue(
    uniformityRaw === null ? null : 100 - uniformityRaw * 4.5,
    uniformityRaw,
    "deltaE76",
    clamp(skinCount / 24, 0, 1) * lighting.reliabilityFactor,
    skinCount,
    "Heuristic index combining within-patch CIE76 color dispersion and cheek-to-forehead shift; sensitive to lighting gradients and makeup.",
  );

  // Skin clarity uses local 2D lightness Laplacian responses (immune to pure linear illumination ramps).
  const texture = (samples.skinTexture ?? []).filter(Number.isFinite).map(Math.abs);
  const clarityRaw = mean(texture);
  const skinClarity = buildCue(
    clarityRaw === null ? null : 100 - clarityRaw * 8,
    clarityRaw,
    "labLaplacian",
    clamp(texture.length / 24, 0, 1) * lighting.reliabilityFactor,
    texture.length,
    "Heuristic texture smoothness proxy from local 2D lightness Laplacian on cheek ROIs; sensitive to camera focus, resolution, noise, and JPEG compression.",
  );

  // Under-eye contrast preserves signed luminance drop so bright glare/concealer is not misread as dark circles.
  const underEyeCenter = centroid(underEye);
  let underEyeRaw: number | null = null;
  let underEyeValue: number | null = null;
  if (underEyeCenter && cheekCenter) {
    const signedDeltaL = cheekCenter.L - underEyeCenter.L;
    const chromaShift = Math.hypot(underEyeCenter.a - cheekCenter.a, underEyeCenter.b - cheekCenter.b);
    const effectiveShadow = signedDeltaL > 0 ? signedDeltaL + 0.25 * chromaShift : 0.25 * Math.max(0, chromaShift - 3);
    underEyeRaw = signedDeltaL;
    underEyeValue = effectiveShadow * 5;
  }
  const underEyeContrast = buildCue(
    underEyeValue,
    underEyeRaw,
    "deltaL",
    clamp(Math.min(underEye.length, allCheek.length) / 12, 0, 1) * lighting.reliabilityFactor,
    underEye.length + allCheek.length,
    "Signed luminance drop (cheek L* minus under-eye L*) with chromatic adjustment; overhead shadows and concealer strongly affect this reading.",
  );

  // Facial contrast measures eyes and lips against skin only (excluding unsegmented hair).
  const skinCenter =
    cheekCenter && foreheadCenter
      ? {
          L: (cheekCenter.L + foreheadCenter.L) / 2,
          a: (cheekCenter.a + foreheadCenter.a) / 2,
          b: (cheekCenter.b + foreheadCenter.b) / 2,
        }
      : (cheekCenter ?? foreheadCenter);
  const featureCenters = [centroid(eyes), centroid(lips)].filter((item): item is LabSample => item !== null);
  const facialContrastRaw =
    skinCenter && featureCenters.length > 0
      ? mean(featureCenters.map((feature) => deltaE76(feature, skinCenter)))
      : null;
  const facialContrast = buildCue(
    facialContrastRaw === null ? null : facialContrastRaw * 2.5,
    facialContrastRaw,
    "deltaE76",
    clamp((eyes.length + lips.length + skinCount) / 36, 0, 1) *
      (featureCenters.length / 2) *
      lighting.reliabilityFactor,
    eyes.length + lips.length + skinCount,
    "Mean CIE76 contrast between eyes/lips and surrounding cheek/forehead skin; affected by exposure, white balance, and cosmetics.",
  );

  // Hair contrast is reported separately with capped confidence because hairline regions lack segmentation.
  const hairCenter = centroid(hair);
  const hairContrastRaw = skinCenter && hairCenter ? deltaE76(hairCenter, skinCenter) : null;
  const hairContrast = buildCue(
    hairContrastRaw === null ? null : hairContrastRaw * 2.0,
    hairContrastRaw,
    "deltaE76",
    clamp(Math.min(hair.length, skinCount) / 16, 0, 1) * 0.7 * lighting.reliabilityFactor,
    hair.length + skinCount,
    "Optional CIE76 contrast sampled above trichion; capped confidence because MediaPipe does not segment hair from forehead or background.",
  );

  // Undertone estimation from CIE L*C*h° hue angle and ITA° on pooled cheek/forehead skin pixels.
  const skinSamples = [...allCheek, ...forehead];
  const skinMean = centroid(skinSamples);
  const undertoneNote =
    "Heuristic undertone from uncalibrated sRGB CIE L*a*b* hue/chroma and ITA°; camera white balance and ambient light color temperature strongly shift this label.";
  let undertone: UndertoneEstimate = {
    label: "unknown",
    confidence: 0,
    evidence: "heuristic",
    lightingSensitive: true,
    skinLab: null,
    note: undertoneNote,
  };
  if (skinMean && skinSamples.length >= 12) {
    const chroma = Math.hypot(skinMean.a, skinMean.b);
    const hueDeg = ((Math.atan2(skinMean.b, skinMean.a) * 180) / Math.PI + 360) % 360;
    const itaDeg = (Math.atan2(skinMean.L - 50, Math.abs(skinMean.b) < 1e-6 ? 1e-6 : skinMean.b) * 180) / Math.PI;
    let label: UndertoneEstimate["label"];
    if (chroma < 6) {
      label = "neutral";
    } else if (hueDeg >= 64 && skinMean.a <= 11 && skinMean.b >= 12) {
      label = "olive";
    } else if (hueDeg >= 56 && skinMean.b > skinMean.a * 1.45) {
      label = "warm";
    } else if (hueDeg <= 46 || skinMean.a >= skinMean.b) {
      label = "cool";
    } else {
      label = "neutral";
    }
    undertone = {
      label,
      confidence: clamp(
        Math.min(1, skinSamples.length / 24) * Math.min(1, chroma / 12) * 0.85 * lighting.reliabilityFactor,
        0,
        1,
      ),
      evidence: "heuristic",
      lightingSensitive: true,
      skinLab: {
        L: skinMean.L,
        a: skinMean.a,
        b: skinMean.b,
        chroma,
        hueDeg,
        itaDeg,
      },
      note: undertoneNote,
    };
  }

  return {
    disclaimer: VISUAL_CUES_DISCLAIMER,
    lighting,
    skinUniformity,
    skinClarity,
    underEyeContrast,
    facialContrast,
    hairContrast,
    undertone,
  };
}
