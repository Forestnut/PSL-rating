/**
 * Additional harmony, profile and regional-symmetry metrics.
 *
 * These extend the core definitions in `front.ts` / `side.ts` with the remaining canons and
 * proportions that are commonly discussed in facial aesthetics, plus per-region symmetry so that a
 * single asymmetric feature can be located instead of only averaged.
 *
 * Evidence discipline is unchanged: bands taken from the neoclassical canons are `contested`
 * (the literature reports wide population variation), and anything derived from FaceLab's own
 * modelling is `heuristic` with a note. Nothing here is presented as a clinical norm.
 */
import { angleAt, distance, dot, sub, type Point } from "../geometry";
import type { LandmarkResolver } from "../landmarks/resolver";
import { HOMOLOGOUS_PAIRS } from "../landmarks/catalog";
import type { MetricDef } from "./types";
import { frankfurtVertical, horizontalExtent, mean, verticalExtent } from "./util";

const CANONS = "Neoclassical facial canons (da Vinci, Powell & Humphreys); population variation is wide.";

/** Signed distance from a point to the estimated facial midline. */
const axisDistance = (p: Point, axis: { a: Point; b: Point }): number => {
  const dx = axis.b.x - axis.a.x;
  const dy = axis.b.y - axis.a.y;
  const length = Math.hypot(dx, dy);
  if (length < 1e-9) return 0;
  return ((p.x - axis.a.x) * dy - (p.y - axis.a.y) * dx) / length;
};

/** Vertical distance between two side-view landmarks along the Frankfurt vertical. */
const verticalAlong = (r: LandmarkResolver, a: string, b: string): number | null => {
  const pa = r.get(a);
  const pb = r.get(b);
  const up = frankfurtVertical(r);
  if (!pa || !pb || !up) return null;
  return Math.abs(dot(sub(pb, pa), up));
};

/** Horizontal (anterior–posterior) distance between two side-view landmarks. */
const depthAlong = (r: LandmarkResolver, a: string, b: string): number | null => {
  const pa = r.get(a);
  const pb = r.get(b);
  const up = frankfurtVertical(r);
  if (!pa || !pb || !up) return null;
  const forward = { x: up.y, y: -up.x };
  return Math.abs(dot(sub(pb, pa), forward));
};

const ratioOrNull = (numerator: number | null, denominator: number | null): number | null =>
  numerator === null || denominator === null || Math.abs(denominator) < 1e-9 ? null : numerator / denominator;

const meanOf = (...values: (number | null)[]): number | null => mean(values);

const eyeWidth = (r: LandmarkResolver, side: "l" | "r"): number | null => r.dist(`endocanthion.${side}`, `exocanthion.${side}`);

/** Mean asymmetry of a set of homologous pairs, normalised by bizygomatic width. */
const regionalSymmetry = (r: LandmarkResolver, pairs: readonly (readonly [string, string])[]): number | null => {
  const axis = r.symmetryAxis();
  const width = r.bizygomaticWidth();
  if (!axis || !width) return null;
  const values: number[] = [];
  for (const [left, right] of pairs) {
    const pl = r.get(left);
    const pr = r.get(right);
    if (!pl || !pr) continue;
    values.push(Math.abs(axisDistance(pl, axis) + axisDistance(pr, axis)) / 2 / width);
  }
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
};

const PAIRS = {
  eyes: [
    ["endocanthion.l", "endocanthion.r"],
    ["exocanthion.l", "exocanthion.r"],
    ["pupil.l", "pupil.r"],
  ],
  brows: [
    ["brow.medial.l", "brow.medial.r"],
    ["brow.lateral.l", "brow.lateral.r"],
    ["brow.peak.l", "brow.peak.r"],
  ],
  nose: [
    ["alare.l", "alare.r"],
    ["subalare.l", "subalare.r"],
  ],
  mouth: [["chelion.l", "chelion.r"]],
  jaw: [
    ["gonion.l", "gonion.r"],
    ["jaw.mid.l", "jaw.mid.r"],
    ["malar.l", "malar.r"],
  ],
} as const satisfies Record<string, readonly (readonly [string, string])[]>;

const symmetryDef = (
  id: string,
  label: string,
  abbreviation: string,
  pairs: keyof typeof PAIRS,
  description: string,
  weight: number
): MetricDef => ({
  id,
  label,
  abbreviation,
  category: "symmetry",
  group: "Regional symmetry",
  views: ["front"],
  unit: "percent",
  formula: "mean(|d_left + d_right| / 2) / bizygomatic width for the region's homologous pairs",
  description,
  interpretation: {
    low: "Region is close to mirror-symmetric.",
    typical: "Normal subtle asymmetry; every face has some.",
    high: "Marked regional asymmetry — re-check landmark placement and head rotation before drawing conclusions.",
  },
  evidence: "contested",
  source: "FaceLab regional decomposition of the facial-midline symmetry measure",
  sources: PAIRS[pairs].flatMap(([a, b]) => [a, b]),
  reference: {
    kind: "maximum",
    max: 0.01,
    tolerance: 0.01,
    evidence: "contested",
    note: "Head rotation and lens distortion inflate this value substantially.",
  },
  weight,
  compute: (r) => regionalSymmetry(r, PAIRS[pairs]),
});

export const EXTRA_METRICS: readonly MetricDef[] = [
  // ------------------------------------------------------------------ vertical proportion ratios
  {
    id: "harmony.thirds.upperToMiddle",
    label: "Upper : middle facial third",
    abbreviation: "T1:T2",
    category: "harmony.front.balance",
    group: "Vertical proportions",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(trichion → glabella) / (glabella → subnasale)",
    description:
      "The top third of the face compared with the middle third. The canon is equality, but hairline position — not bone — dominates the upper third, so a low value often reflects forehead height rather than disproportion.",
    interpretation: {
      low: "Upper third shorter than the middle third (short forehead or high hairline placement).",
      typical: "Thirds are close to equal.",
      high: "Upper third longer than the middle third.",
    },
    evidence: "contested",
    source: CANONS,
    sources: ["trichion", "glabella", "subnasale"],
    reference: { kind: "band", min: 0.95, max: 1.15, tolerance: 0.12, evidence: "contested" },
    weight: 0.6,
    compute: (r) => ratioOrNull(verticalExtent(r, "trichion", "glabella"), verticalExtent(r, "glabella", "subnasale")),
  },
  {
    id: "harmony.thirds.middleToLower",
    label: "Middle : lower facial third",
    abbreviation: "T2:T3",
    category: "harmony.front.balance",
    group: "Vertical proportions",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(glabella → subnasale) / (subnasale → menton)",
    description: "Midface height against the lower facial third (upper lip, chin and jaw together).",
    interpretation: {
      low: "Midface shorter than the lower third.",
      typical: "Balanced middle and lower thirds.",
      high: "Midface longer than the lower third.",
    },
    evidence: "contested",
    source: CANONS,
    sources: ["glabella", "subnasale", "menton"],
    reference: { kind: "band", min: 0.92, max: 1.12, tolerance: 0.12, evidence: "contested" },
    weight: 0.6,
    compute: (r) => ratioOrNull(verticalExtent(r, "glabella", "subnasale"), verticalExtent(r, "subnasale", "menton")),
  },
  {
    id: "harmony.fifths.intercanthal",
    label: "Intercanthal width / face width",
    abbreviation: "ICD:BZW",
    category: "harmony.front.balance",
    group: "Horizontal proportions",
    views: ["front"],
    unit: "ratio",
    formula: "|endocanthion.l − endocanthion.r| / |zygion.l − zygion.r|",
    description:
      "The central fifth of the face: the canon divides bizygomatic width into five equal parts, with the intercanthal distance as one of them.",
    interpretation: {
      low: "Narrow central fifth — eyes closer together than the canon.",
      typical: "Central fifth close to one fifth of face width.",
      high: "Wide central fifth.",
    },
    evidence: "contested",
    source: CANONS,
    sources: ["endocanthion.l", "endocanthion.r", "zygion.l", "zygion.r"],
    reference: { kind: "band", min: 0.185, max: 0.235, tolerance: 0.03, evidence: "contested" },
    weight: 0.8,
    compute: (r) => ratioOrNull(horizontalExtent(r, "endocanthion.l", "endocanthion.r"), r.bizygomaticWidth()),
  },
  {
    id: "harmony.eyeWidthFace",
    label: "Eye width / face width",
    abbreviation: "EW:BZW",
    category: "harmony.front.balance",
    group: "Eyes",
    views: ["front"],
    unit: "ratio",
    formula: "mean(endocanthion → exocanthion) / bizygomatic width",
    description: "Palpebral fissure width relative to the widest part of the face.",
    interpretation: {
      low: "Short palpebral fissures for the face width.",
      typical: "Eye width near the canonical fifth.",
      high: "Long palpebral fissures.",
    },
    evidence: "contested",
    source: CANONS,
    sources: ["endocanthion.l", "exocanthion.l", "endocanthion.r", "exocanthion.r", "zygion.l", "zygion.r"],
    reference: { kind: "band", min: 0.185, max: 0.24, tolerance: 0.03, evidence: "contested" },
    weight: 0.7,
    compute: (r) => ratioOrNull(meanOf(eyeWidth(r, "l"), eyeWidth(r, "r")), r.bizygomaticWidth()),
  },
  {
    id: "harmony.palpebralHeight",
    label: "Palpebral fissure height / width",
    abbreviation: "PFH:PFW",
    category: "harmony.front.balance",
    group: "Eyes",
    views: ["front"],
    unit: "ratio",
    formula: "mean(|eyelid.upper − eyelid.lower|) / mean(endocanthion → exocanthion)",
    description:
      "How open the eye appears. Upper-lid position is largely soft tissue; ptosis, lid laxity and camera angle all move this value.",
    interpretation: {
      low: "Narrower aperture — hooded or lowered upper lid.",
      typical: "Common aperture proportion.",
      high: "Wide aperture (visible sclera above the iris is a separate observation).",
    },
    evidence: "contested",
    sources: ["eyelid.upper.l", "eyelid.lower.l", "eyelid.upper.r", "eyelid.lower.r", "endocanthion.l", "exocanthion.l", "endocanthion.r", "exocanthion.r"],
    reference: { kind: "band", min: 0.28, max: 0.42, tolerance: 0.07, evidence: "contested" },
    weight: 0.5,
    compute: (r) => {
      const height = meanOf(r.dist("eyelid.upper.l", "eyelid.lower.l"), r.dist("eyelid.upper.r", "eyelid.lower.r"));
      return ratioOrNull(height, meanOf(eyeWidth(r, "l"), eyeWidth(r, "r")));
    },
  },
  {
    id: "harmony.interpupillaryFace",
    label: "Interpupillary distance / face width",
    abbreviation: "IPD:BZW",
    category: "harmony.front.balance",
    group: "Horizontal proportions",
    views: ["front"],
    unit: "ratio",
    formula: "|pupil.l − pupil.r| / |zygion.l − zygion.r|",
    description: "Pupil separation relative to face width — a scale-free version of interpupillary distance.",
    interpretation: {
      low: "Pupils closer together than typical for the face width.",
      typical: "Typical interpupillary proportion.",
      high: "Wide interpupillary distance.",
    },
    evidence: "contested",
    sources: ["pupil.l", "pupil.r", "zygion.l", "zygion.r"],
    reference: { kind: "band", min: 0.42, max: 0.48, tolerance: 0.03, evidence: "contested" },
    weight: 0.6,
    compute: (r) => ratioOrNull(r.interpupillaryDistance(), r.bizygomaticWidth()),
  },
  {
    id: "harmony.noseToMouthWidth",
    label: "Nose width / mouth width",
    abbreviation: "NW:MW",
    category: "harmony.front.balance",
    group: "Nose & mouth",
    views: ["front"],
    unit: "ratio",
    formula: "|alare.l − alare.r| / |chelion.l − chelion.r|",
    description: "Alar base width against mouth width; the canon expects the nose to be roughly two thirds of the mouth.",
    interpretation: {
      low: "Nose narrower than the canon relative to the mouth.",
      typical: "Nose and mouth widths in the usual relationship.",
      high: "Wide nose relative to the mouth.",
    },
    evidence: "contested",
    source: CANONS,
    sources: ["alare.l", "alare.r", "chelion.l", "chelion.r"],
    reference: { kind: "band", min: 0.6, max: 0.78, tolerance: 0.08, evidence: "contested" },
    weight: 0.6,
    compute: (r) => ratioOrNull(horizontalExtent(r, "alare.l", "alare.r"), horizontalExtent(r, "chelion.l", "chelion.r")),
  },
  {
    id: "harmony.mouthEyeWidth",
    label: "Mouth width / eye width",
    abbreviation: "MW:EW",
    category: "harmony.front.balance",
    group: "Mouth",
    views: ["front"],
    unit: "ratio",
    formula: "|chelion.l − chelion.r| / mean(endocanthion → exocanthion)",
    description: "Mouth width relative to palpebral width; a common proportion used when comparing lip proportions across faces.",
    interpretation: {
      low: "Narrow mouth relative to the eyes.",
      typical: "Mouth about one and a half eye widths.",
      high: "Wide mouth relative to the eyes.",
    },
    evidence: "heuristic",
    sources: ["chelion.l", "chelion.r", "endocanthion.l", "exocanthion.l", "endocanthion.r", "exocanthion.r"],
    reference: { kind: "band", min: 1.35, max: 1.7, tolerance: 0.2, evidence: "heuristic" },
    weight: 0.5,
    compute: (r) => ratioOrNull(horizontalExtent(r, "chelion.l", "chelion.r"), meanOf(eyeWidth(r, "l"), eyeWidth(r, "r"))),
  },
  {
    id: "harmony.philtrumShare",
    label: "Philtrum length / lower face",
    abbreviation: "PH:LFH",
    category: "harmony.front.balance",
    group: "Mouth",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(subnasale → labrale.superius) / (subnasale → menton)",
    description: "Length of the upper lip's cutaneous portion (philtrum) as a share of the lower facial third.",
    interpretation: {
      low: "Short philtrum relative to the lower face.",
      typical: "Philtrum length in the usual range.",
      high: "Long philtrum relative to the lower face.",
    },
    evidence: "contested",
    sources: ["subnasale", "labrale.superius", "menton"],
    reference: { kind: "band", min: 0.18, max: 0.28, tolerance: 0.05, evidence: "contested" },
    weight: 0.5,
    compute: (r) => ratioOrNull(verticalExtent(r, "subnasale", "labrale.superius"), verticalExtent(r, "subnasale", "menton")),
  },
  {
    id: "harmony.upperLipShare",
    label: "Upper lip height / lower face",
    abbreviation: "ULH:LFH",
    category: "harmony.front.balance",
    group: "Mouth",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(subnasale → stomion) / (subnasale → menton)",
    description: "Height of the upper lip including the vermilion, as a share of the lower facial third.",
    interpretation: {
      low: "Short upper lip relative to the lower face.",
      typical: "Upper lip height in the usual range.",
      high: "Long upper lip relative to the lower face.",
    },
    evidence: "contested",
    sources: ["subnasale", "stomion", "menton"],
    reference: { kind: "band", min: 0.28, max: 0.38, tolerance: 0.05, evidence: "contested" },
    weight: 0.5,
    compute: (r) => ratioOrNull(verticalExtent(r, "subnasale", "stomion"), verticalExtent(r, "subnasale", "menton")),
  },
  {
    id: "harmony.chinShare",
    label: "Chin height / lower face",
    abbreviation: "CH:LFH",
    category: "harmony.front.balance",
    group: "Jaw & chin",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(stomion → menton) / (subnasale → menton)",
    description:
      "Chin height relative to the lower facial third. Soft-tissue chin length changes with lip posture, so keep the mouth relaxed.",
    interpretation: {
      low: "Short chin share of the lower face.",
      typical: "Chin height in the usual range.",
      high: "Long chin share of the lower face.",
    },
    evidence: "contested",
    sources: ["stomion", "menton", "subnasale"],
    reference: { kind: "band", min: 0.5, max: 0.6, tolerance: 0.05, evidence: "contested" },
    weight: 0.7,
    compute: (r) => ratioOrNull(verticalExtent(r, "stomion", "menton"), verticalExtent(r, "subnasale", "menton")),
  },
  {
    id: "harmony.malarWidth",
    label: "Malar width / bizygomatic width",
    abbreviation: "MW:BZW",
    category: "harmony.front.balance",
    group: "Cheekbones",
    views: ["front"],
    unit: "ratio",
    formula: "|malar.l − malar.r| / |zygion.l − zygion.r|",
    description:
      "The width across the malar eminences compared with the widest zygomatic span. A low value suggests the cheekbone prominence sits inside the facial silhouette.",
    interpretation: {
      low: "Malar width well inside the zygomatic width.",
      typical: "Moderate malar width.",
      high: "Broad malar width close to the full face width.",
    },
    evidence: "heuristic",
    sources: ["malar.l", "malar.r", "zygion.l", "zygion.r"],
    reference: { kind: "band", min: 0.78, max: 0.92, tolerance: 0.06, evidence: "heuristic" },
    weight: 0.6,
    compute: (r) => ratioOrNull(horizontalExtent(r, "malar.l", "malar.r"), r.bizygomaticWidth()),
  },
  {
    id: "harmony.chinWidth",
    label: "Chin width / face width",
    abbreviation: "CW:BZW",
    category: "harmony.front.balance",
    group: "Jaw & chin",
    views: ["front"],
    unit: "ratio",
    formula: "|jaw.mid.l − jaw.mid.r| / |zygion.l − zygion.r|",
    description: "Width across the anterior mandible compared with the face's widest span.",
    interpretation: {
      low: "Narrow, pointed chin width.",
      typical: "Moderate chin width.",
      high: "Broad chin width.",
    },
    evidence: "heuristic",
    sources: ["jaw.mid.l", "jaw.mid.r", "zygion.l", "zygion.r"],
    reference: { kind: "band", min: 0.5, max: 0.64, tolerance: 0.07, evidence: "heuristic" },
    weight: 0.5,
    compute: (r) => ratioOrNull(horizontalExtent(r, "jaw.mid.l", "jaw.mid.r"), r.bizygomaticWidth()),
  },
  {
    id: "harmony.browSpan",
    label: "Brow span / face width",
    abbreviation: "BS:BZW",
    category: "harmony.front.balance",
    group: "Brows",
    views: ["front"],
    unit: "ratio",
    formula: "|brow.lateral.l − brow.lateral.r| / |zygion.l − zygion.r|",
    description: "Distance between the lateral brow tails, measured against face width.",
    interpretation: {
      low: "Brows end well inside the facial silhouette.",
      typical: "Brow span in the usual range.",
      high: "Brows extend close to the temples.",
    },
    evidence: "heuristic",
    sources: ["brow.lateral.l", "brow.lateral.r", "zygion.l", "zygion.r"],
    reference: { kind: "band", min: 0.85, max: 0.98, tolerance: 0.05, evidence: "heuristic" },
    weight: 0.4,
    compute: (r) => ratioOrNull(horizontalExtent(r, "brow.lateral.l", "brow.lateral.r"), r.bizygomaticWidth()),
  },
  {
    id: "harmony.browPeakPosition",
    label: "Brow peak position",
    abbreviation: "BPP",
    category: "harmony.front.balance",
    group: "Brows",
    views: ["front"],
    unit: "ratio",
    formula: "(brow.medial → brow.peak) / (brow.medial → brow.lateral)",
    description:
      "Where the highest point of the brow sits along its length. Grooming changes this quickly; it is a shape descriptor, not a fixed anatomical landmark.",
    interpretation: {
      low: "Peak close to the medial brow.",
      typical: "Peak around the lateral two thirds.",
      high: "Peak near the brow tail.",
    },
    evidence: "heuristic",
    sources: ["brow.medial.l", "brow.peak.l", "brow.lateral.l"],
    reference: { kind: "band", min: 0.5, max: 0.7, tolerance: 0.1, evidence: "heuristic", note: "Grooming and brow styling dominate this value." },
    weight: 0.3,
    compute: (r) => {
      const span = r.dist("brow.medial.l", "brow.lateral.l");
      return ratioOrNull(r.dist("brow.medial.l", "brow.peak.l"), span);
    },
  },

  // ---------------------------------------------------------------------------------- profile
  {
    id: "profile.nasalTipAngle",
    label: "Nasal tip angle",
    abbreviation: "NTA",
    category: "harmony.side",
    group: "Nose",
    views: ["side"],
    unit: "deg",
    formula: "angle(nasion, pronasale, subnasale)",
    description:
      "The angle formed at the nasal tip between the dorsum and the columella. A sharper angle describes a more projecting tip.",
    interpretation: {
      low: "Sharp, projecting tip.",
      typical: "Tip angle in the usual range.",
      high: "Obtuse tip angle (under-projected or upturned).",
    },
    evidence: "contested",
    source: "Nasal tip aesthetics literature; normal range commonly quoted 90–115°",
    sources: ["nasion", "pronasale", "subnasale"],
    reference: { kind: "band", min: 90, max: 115, tolerance: 10, evidence: "contested" },
    weight: 0.7,
    compute: (r) => {
      const a = r.get("nasion");
      const v = r.get("pronasale");
      const c = r.get("subnasale");
      return a && v && c ? angleAt(a, v, c) : null;
    },
  },
  {
    id: "profile.noseHeightShare",
    label: "Nose height / total face height",
    abbreviation: "NH:TFH",
    category: "harmony.side",
    group: "Vertical proportions",
    views: ["side"],
    unit: "ratio",
    formula: "(nasion → subnasale) / (nasion → menton), measured along the Frankfurt vertical",
    description: "Nasal height as a share of the side-view face height.",
    interpretation: {
      low: "Short nose relative to the face height.",
      typical: "Nose height in the usual range.",
      high: "Long nose relative to the face height.",
    },
    evidence: "contested",
    sources: ["nasion", "subnasale", "menton"],
    reference: { kind: "band", min: 0.27, max: 0.33, tolerance: 0.04, evidence: "contested" },
    weight: 0.5,
    compute: (r) => ratioOrNull(verticalAlong(r, "nasion", "subnasale"), verticalAlong(r, "nasion", "menton")),
  },
  {
    id: "profile.upperLipShareSide",
    label: "Upper lip height / lower face",
    abbreviation: "ULH:LFH",
    category: "harmony.side",
    group: "Lips",
    views: ["side"],
    unit: "ratio",
    formula: "(subnasale → stomion) / (subnasale → menton), along the Frankfurt vertical",
    description: "Side-view upper lip height relative to the lower facial third.",
    interpretation: {
      low: "Short upper lip in profile.",
      typical: "Upper lip in proportion.",
      high: "Long upper lip in profile.",
    },
    evidence: "contested",
    sources: ["subnasale", "stomion", "menton"],
    reference: { kind: "band", min: 0.2, max: 0.3, tolerance: 0.05, evidence: "contested" },
    weight: 0.4,
    compute: (r) => ratioOrNull(verticalAlong(r, "subnasale", "stomion"), verticalAlong(r, "subnasale", "menton")),
  },
  {
    id: "profile.chinHeightShareSide",
    label: "Chin height / lower face (profile)",
    abbreviation: "CH:LFH",
    category: "harmony.side",
    group: "Chin",
    views: ["side"],
    unit: "ratio",
    formula: "(stomion → menton) / (subnasale → menton), along the Frankfurt vertical",
    description: "Soft-tissue chin height relative to the lower facial third in profile.",
    interpretation: {
      low: "Short chin in profile.",
      typical: "Chin height in proportion.",
      high: "Long chin in profile.",
    },
    evidence: "contested",
    sources: ["stomion", "menton", "subnasale"],
    reference: { kind: "band", min: 0.45, max: 0.56, tolerance: 0.05, evidence: "contested" },
    weight: 0.6,
    compute: (r) => ratioOrNull(verticalAlong(r, "stomion", "menton"), verticalAlong(r, "subnasale", "menton")),
  },
  {
    id: "profile.mentolabialDepth",
    label: "Mentolabial depth",
    abbreviation: "MLD",
    category: "harmony.side",
    group: "Lips",
    views: ["side"],
    unit: "ratio",
    formula: "distance(mentolabial, line subnasale → pogonion) / (subnasale → menton)",
    description:
      "How deep the fold between the lower lip and chin sits relative to the lower face. Lip posture changes it immediately.",
    interpretation: {
      low: "Shallow mentolabial fold.",
      typical: "Moderate fold depth.",
      high: "Deep fold — often reads as a strong chin or a retruded lower lip.",
    },
    evidence: "heuristic",
    sources: ["mentolabial", "subnasale", "pogonion", "menton"],
    reference: { kind: "band", min: 0.02, max: 0.08, tolerance: 0.03, evidence: "heuristic" },
    weight: 0.5,
    compute: (r) => {
      const depth = r.offsetFromLine(r.get("mentolabial"), "subnasale", "pogonion");
      const lower = verticalAlong(r, "subnasale", "menton");
      return depth === null ? null : ratioOrNull(Math.abs(depth), lower);
    },
  },
  {
    id: "profile.submentalShare",
    label: "Submental length / lower face",
    abbreviation: "SML:LFH",
    category: "harmony.side",
    group: "Submental",
    views: ["side"],
    unit: "ratio",
    formula: "(menton → submental) / (subnasale → menton)",
    description:
      "Length of the submental soft-tissue contour beneath the chin. Submental points are placed manually in profile; their precision is lower than bony landmarks.",
    interpretation: {
      low: "Short submental segment.",
      typical: "Submental length in the usual range.",
      high: "Long submental segment — often accompanies a low hyoid or fuller submental area.",
    },
    evidence: "heuristic",
    sources: ["menton", "submental", "subnasale"],
    reference: { kind: "band", min: 0.28, max: 0.48, tolerance: 0.08, evidence: "heuristic" },
    weight: 0.3,
    compute: (r) => ratioOrNull(r.dist("menton", "submental"), verticalAlong(r, "subnasale", "menton")),
  },
  {
    id: "profile.foreheadDepth",
    label: "Forehead projection",
    abbreviation: "FHP",
    category: "harmony.side",
    group: "Forehead",
    views: ["side"],
    unit: "ratio",
    formula: "|offset(forehead.side, facial plane)| / (nasion → menton)",
    description:
      "How far the forehead contour stands from the facial plane (nasion → pogonion), relative to face height. Manual landmark; treat as a shape descriptor.",
    interpretation: {
      low: "Flat forehead contour relative to the facial plane.",
      typical: "Moderate forehead projection.",
      high: "Strong forehead projection.",
    },
    evidence: "heuristic",
    sources: ["forehead.side", "nasion", "pogonion", "menton"],
    reference: { kind: "band", min: 0.02, max: 0.07, tolerance: 0.03, evidence: "heuristic" },
    weight: 0.3,
    compute: (r) => {
      const offset = r.offsetFromLine(r.get("forehead.side"), "nasion", "pogonion");
      const faceHeight = verticalAlong(r, "nasion", "menton");
      return offset === null ? null : ratioOrNull(Math.abs(offset), faceHeight);
    },
  },
  {
    id: "profile.orbitotragionSpan",
    label: "Orbitotragion span / jaw length",
    abbreviation: "OT:JL",
    category: "harmony.side",
    group: "Skull base",
    views: ["side"],
    unit: "ratio",
    formula: "distance(tragion, orbitale) / distance(gonion, menton)",
    description:
      "Depth of the midface (tragion to orbitale) against mandibular body length — a coarse skull-base-to-jaw proportion.",
    interpretation: {
      low: "Short midface depth relative to the jaw.",
      typical: "Balanced midface depth.",
      high: "Long midface depth relative to the jaw.",
    },
    evidence: "heuristic",
    sources: ["tragion.l", "tragion.r", "orbitale", "gonion.l", "gonion.r", "menton"],
    reference: { kind: "band", min: 0.55, max: 0.8, tolerance: 0.12, evidence: "heuristic" },
    weight: 0.3,
    compute: (r) => {
      const tragion = r.pick("tragion.l", "tragion.r");
      const orbitale = r.get("orbitale");
      const gonion = r.pick("gonion.l", "gonion.r");
      const menton = r.get("menton");
      if (!tragion || !orbitale || !gonion || !menton) return null;
      return ratioOrNull(distance(tragion, orbitale), distance(gonion, menton));
    },
  },
  {
    id: "profile.cheekDepth",
    label: "Cheek depth / face height",
    abbreviation: "CD:FH",
    category: "harmony.side",
    group: "Cheekbones",
    views: ["side"],
    unit: "ratio",
    formula: "|offset(cheekbone.side, facial plane)| / (nasion → menton)",
    description:
      "Anterior projection of the cheekbone relative to the facial plane. Landmark is manual; lighting changes how easy it is to place.",
    interpretation: {
      low: "Flatter cheek projection.",
      typical: "Moderate cheek projection.",
      high: "Strong cheek projection.",
    },
    evidence: "heuristic",
    sources: ["cheekbone.side", "nasion", "pogonion", "menton"],
    reference: { kind: "band", min: 0.01, max: 0.05, tolerance: 0.02, evidence: "heuristic" },
    weight: 0.4,
    compute: (r) => {
      const offset = r.offsetFromLine(r.get("cheekbone.side"), "nasion", "pogonion");
      const faceHeight = verticalAlong(r, "nasion", "menton");
      return offset === null ? null : ratioOrNull(Math.abs(offset), faceHeight);
    },
  },

  // ------------------------------------------------------------------------- regional symmetry
  symmetryDef(
    "symmetry.eyes",
    "Eye symmetry",
    "SYM-E",
    "eyes",
    "Asymmetry of the eye region: inner and outer canthi and pupil positions relative to the facial midline. A high value often means the head was rotated or one eye is slightly lower.",
    0.5
  ),
  symmetryDef(
    "symmetry.brows",
    "Brow symmetry",
    "SYM-B",
    "brows",
    "Asymmetry of brow position. Grooming and habitual expression move brows far more than bone does.",
    0.35
  ),
  symmetryDef(
    "symmetry.nose",
    "Nose symmetry",
    "SYM-N",
    "nose",
    "Asymmetry of the alar base and nostrils about the midline.",
    0.5
  ),
  symmetryDef(
    "symmetry.mouth",
    "Mouth symmetry",
    "SYM-M",
    "mouth",
    "Asymmetry of the oral commissures; a single pair, so it reflects mouth cant directly.",
    0.6
  ),
  symmetryDef(
    "symmetry.jaw",
    "Jaw symmetry",
    "SYM-J",
    "jaw",
    "Asymmetry across the mandibular border and malar eminences — the region most often affected by true skeletal asymmetry.",
    0.7
  ),
];
