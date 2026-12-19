/**
 * Deterministic appearance cues derived from image pixels converted to CIE L*a*b*.
 * These are descriptive image observations, not diagnoses or objective attractiveness measures.
 */
export type Sex = "male" | "female" | "unknown";

export interface LabSample {
  L: number;
  a: number;
  b: number;
}

/** Small, already-masked samples from facial regions; the domain module never reads image data. */
export interface RoiLabSamples {
  cheek?: readonly LabSample[];
  forehead?: readonly LabSample[];
  underEye?: readonly LabSample[];
  lips?: readonly LabSample[];
  eyes?: readonly LabSample[];
  hair?: readonly LabSample[];
  /** Local lightness differences from skin patches; used as a coarse texture/clarity proxy. */
  skinTexture?: readonly number[];
}

export interface VisualCueValue {
  value: number | null;
  confidence: number;
  sampleCount: number;
}

export interface VisualCueReport {
  skinUniformity: VisualCueValue;
  skinClarity: VisualCueValue;
  underEyeContrast: VisualCueValue;
  facialContrast: VisualCueValue;
  undertone: { label: "warm" | "cool" | "neutral" | "olive" | "unknown"; confidence: number };
}

const clamp = (x: number, low = 0, high = 100) => Math.max(low, Math.min(high, x));
const valid = (samples: readonly LabSample[] | undefined): LabSample[] =>
  (samples ?? []).filter((p) => Number.isFinite(p.L) && Number.isFinite(p.a) && Number.isFinite(p.b));

const mean = (values: readonly number[]): number | null =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;

const centroid = (samples: readonly LabSample[]): LabSample | null => {
  const L = mean(samples.map((p) => p.L));
  const a = mean(samples.map((p) => p.a));
  const b = mean(samples.map((p) => p.b));
  return L === null || a === null || b === null ? null : { L, a, b };
};

/** CIE76 distance, used as a transparent and deterministic proxy for regional colour contrast. */
const deltaE76 = (a: LabSample, b: LabSample) => Math.hypot(a.L - b.L, a.a - b.a, a.b - b.b);

const cue = (value: number | null, sampleCount: number, required = 12): VisualCueValue => ({
  value: value === null ? null : clamp(value),
  confidence: clamp(sampleCount / required, 0, 1),
  sampleCount,
});

/** Compute image-derived cues. `sex` is accepted for API stability but never changes pixel values. */
export function computeVisualCues(samples: RoiLabSamples, _sex?: Sex): VisualCueReport {
  const cheek = valid(samples.cheek);
  const forehead = valid(samples.forehead);
  const underEye = valid(samples.underEye);
  const lips = valid(samples.lips);
  const eyes = valid(samples.eyes);
  const hair = valid(samples.hair);

  const cheekCenter = centroid(cheek);
  const foreheadCenter = centroid(forehead);
  const skinCount = cheek.length + forehead.length;
  const regionDistance = cheekCenter && foreheadCenter ? deltaE76(cheekCenter, foreheadCenter) : null;
  const skinUniformity = cue(regionDistance === null ? null : 100 - regionDistance * 2.5, skinCount);

  const texture = (samples.skinTexture ?? []).filter(Number.isFinite);
  const textureMean = mean(texture.map(Math.abs));
  const skinClarity = cue(textureMean === null ? null : 100 - textureMean * 4, texture.length);

  const underEyeCenter = centroid(underEye);
  const underEyeDelta = underEyeCenter && cheekCenter ? deltaE76(underEyeCenter, cheekCenter) : null;
  const underEyeContrast = cue(underEyeDelta === null ? null : underEyeDelta * 4, underEye.length + cheek.length);

  const skinCenter =
    cheekCenter && foreheadCenter
      ? {
          L: (cheekCenter.L + foreheadCenter.L) / 2,
          a: (cheekCenter.a + foreheadCenter.a) / 2,
          b: (cheekCenter.b + foreheadCenter.b) / 2,
        }
      : (cheekCenter ?? foreheadCenter);
  const featureCenters = [centroid(lips), centroid(eyes), centroid(hair)].filter((x): x is LabSample => x !== null);
  const contrastCount = lips.length + eyes.length + hair.length + skinCount;
  const contrast =
    skinCenter && featureCenters.length ? mean(featureCenters.map((feature) => deltaE76(feature, skinCenter))) : null;
  const facialContrast = cue(contrast === null ? null : contrast * 2.5, contrastCount);

  const skinSamples = [...cheek, ...forehead];
  const skinMean = centroid(skinSamples);
  let undertone: VisualCueReport["undertone"] = { label: "unknown", confidence: 0 };
  if (skinMean && skinSamples.length >= 12) {
    const chroma = Math.hypot(skinMean.a, skinMean.b);
    const hueBias = skinMean.b - skinMean.a * 0.35;
    const label =
      chroma < 6
        ? "neutral"
        : skinMean.a > 4 && skinMean.b < 16
          ? "olive"
          : hueBias > 8
            ? "warm"
            : hueBias < 4
              ? "cool"
              : "neutral";
    undertone = { label, confidence: clamp((skinSamples.length / 24) * Math.min(1, chroma / 12), 0, 1) };
  }

  return { skinUniformity, skinClarity, underEyeContrast, facialContrast, undertone };
}
