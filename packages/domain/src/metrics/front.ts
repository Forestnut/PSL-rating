/**
 * Front-view metric definitions.
 *
 * All values are either dimensionless ratios, percentages or degrees, because a photograph has
 * no absolute scale. Each definition carries its landmark dependencies, a reference range with an
 * explicit evidence level, and an optional vector overlay.
 */
import { distance, midpoint as mid2, mirrorPoint, type Point } from "../geometry";
import type { LandmarkResolver } from "../landmarks/resolver";
import { HOMOLOGOUS_PAIRS } from "../landmarks/catalog";
import type { MetricDef } from "./types";
import type { OverlayPrimitive } from "./overlay";
import { coefficientOfVariation, facialAxisDir, mean, verticalExtent, verticalOffset } from "./util";
import { bigonialRatio, fwhr, lipFullness, lipVermilionRatio, nasalIndex } from "./computations";

const PHI = 1.6180339887;

/** Unit "up" vector: perpendicular to nothing, just sign-disambiguated image up. */
const facialUp = (r: LandmarkResolver): Point => {
  const axis = facialAxisDir(r);
  return axis.y > 0 ? { x: -axis.x, y: -axis.y } : axis;
};

/** Signed tilt of a segment relative to the facial horizontal; positive = lateral end higher. */
const tiltDeg = (r: LandmarkResolver, from: Point | null, to: Point | null): number | null => {
  if (!from || !to) return null;
  const v = { x: to.x - from.x, y: to.y - from.y };
  const up = facialUp(r);
  const horiz = { x: -up.y, y: up.x };
  const verticalPart = v.x * up.x + v.y * up.y;
  const horizontalPart = Math.abs(v.x * horiz.x + v.y * horiz.y);
  if (horizontalPart < 1e-6) return null;
  return (Math.atan2(verticalPart, horizontalPart) * 180) / Math.PI;
};

const horizontalLine = (r: LandmarkResolver, y: number): { a: Point; b: Point } | null => {
  const zl = r.get("zygion.l");
  const zr = r.get("zygion.r");
  if (!zl || !zr) return null;
  const width = Math.abs(zr.x - zl.x) * 0.62;
  const cx = (zl.x + zr.x) / 2;
  return { a: { x: cx - width, y }, b: { x: cx + width, y } };
};

const linesAt = (
  r: LandmarkResolver,
  ids: readonly string[],
  tone: OverlayPrimitive["tone"] = "accent",
): OverlayPrimitive[] => {
  const out: OverlayPrimitive[] = [];
  for (const id of ids) {
    const p = r.get(id);
    if (!p) continue;
    const line = horizontalLine(r, p.y);
    if (line) out.push({ kind: "line", through: line, tone, dashed: true });
    out.push({ kind: "point", at: p, label: r.label(id) });
  }
  return out;
};

export const FRONT_METRICS: readonly MetricDef[] = [
  // ------------------------------------------------------------------ vertical proportions
  {
    id: "harmony.thirds.upper",
    label: "Upper facial third",
    abbreviation: "T1",
    category: "harmony.front.balance",
    group: "Facial thirds",
    views: ["front", "threeQuarter"],
    unit: "percent",
    formula: "(trichion → glabella) / (trichion → menton)",
    description:
      "Share of total facial height above the brow line. Canonical aesthetic proportion divides the face into three near-equal vertical thirds.",
    interpretation: {
      low: "Short upper third — often a low hairline or a relatively long midface.",
      typical: "Balanced upper third.",
      high: "Long upper third — high hairline or forehead dominance.",
    },
    evidence: "contested",
    source: "Neoclassical canons of facial proportion; Powell & Humphreys",
    sources: ["trichion", "glabella", "menton"],
    reference: {
      kind: "band",
      min: 0.3,
      max: 0.37,
      tolerance: 0.035,
      evidence: "contested",
      note: "Equal thirds imply 0.333; small deviations are common and not inherently unattractive.",
    },
    weight: 0.6,
    compute: (r) => {
      const total = verticalExtent(r, "trichion", "menton");
      const part = verticalExtent(r, "trichion", "glabella");
      return total && part ? part / total : null;
    },
    overlay: (r) => ({
      primitives: linesAt(r, ["trichion", "glabella", "subnasale", "menton"]),
      caption: "Facial thirds: trichion → glabella → subnasale → menton",
    }),
  },
  {
    id: "harmony.thirds.middle",
    label: "Middle facial third",
    abbreviation: "T2",
    category: "harmony.front.balance",
    group: "Facial thirds",
    views: ["front", "threeQuarter"],
    unit: "percent",
    formula: "(glabella → subnasale) / (trichion → menton)",
    description: "Share of facial height between the brow and the nasal base. This is the midface height.",
    interpretation: {
      low: "Compact midface.",
      typical: "Balanced midface height.",
      high: "Elongated midface — a frequently discussed aesthetic variable.",
    },
    evidence: "contested",
    sources: ["trichion", "glabella", "subnasale", "menton"],
    reference: { kind: "band", min: 0.3, max: 0.37, tolerance: 0.035, evidence: "contested" },
    weight: 0.7,
    compute: (r) => {
      const total = verticalExtent(r, "trichion", "menton");
      const part = verticalExtent(r, "glabella", "subnasale");
      return total && part ? part / total : null;
    },
  },
  {
    id: "harmony.thirds.lower",
    label: "Lower facial third",
    abbreviation: "T3",
    category: "harmony.front.balance",
    group: "Facial thirds",
    views: ["front", "threeQuarter"],
    unit: "percent",
    formula: "(subnasale → menton) / (trichion → menton)",
    description: "Share of facial height between the nasal base and the chin.",
    interpretation: {
      low: "Short lower third — can read as a compressed chin or a long midface by comparison.",
      typical: "Balanced lower third.",
      high: "Long lower third — mandibular or chin height dominance.",
    },
    evidence: "contested",
    sources: ["trichion", "subnasale", "menton"],
    reference: { kind: "band", min: 0.3, max: 0.37, tolerance: 0.035, evidence: "contested" },
    weight: 0.7,
    compute: (r) => {
      const total = verticalExtent(r, "trichion", "menton");
      const part = verticalExtent(r, "subnasale", "menton");
      return total && part ? part / total : null;
    },
  },
  {
    id: "harmony.thirds.balance",
    label: "Thirds balance",
    abbreviation: "Tbal",
    category: "harmony.front.balance",
    group: "Facial thirds",
    views: ["front", "threeQuarter"],
    unit: "percent",
    formula: "coefficient_of_variation(upper, middle, lower)",
    description:
      "Dispersion of the three facial thirds. Zero means the thirds are exactly equal; 10 % means they differ by roughly a tenth on average.",
    interpretation: {
      low: "Thirds are closely matched.",
      high: "Thirds are visibly unequal — usually driven by hairline position or chin height.",
    },
    evidence: "heuristic",
    sources: ["trichion", "glabella", "subnasale", "menton"],
    reference: {
      kind: "maximum",
      max: 0.09,
      tolerance: 0.05,
      evidence: "heuristic",
      note: "Best used to compare your own analyses over time rather than against other people.",
    },
    weight: 0.9,
    compute: (r) => {
      const total = verticalExtent(r, "trichion", "menton");
      const upper = verticalExtent(r, "trichion", "glabella");
      const middle = verticalExtent(r, "glabella", "subnasale");
      const lower = verticalExtent(r, "subnasale", "menton");
      if (!total || !upper || !middle || !lower) return null;
      const cv = coefficientOfVariation([upper / total, middle / total, lower / total]);
      return cv;
    },
    overlay: (r) => ({
      primitives: linesAt(r, ["trichion", "glabella", "subnasale", "menton"]),
      caption: "Equal thirds would place the second and third lines at 1/3 and 2/3 of face height",
    }),
  },
  {
    id: "harmony.faceHeightWidth",
    label: "Face height / width",
    abbreviation: "FHW",
    category: "harmony.front.balance",
    group: "Overall proportions",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(trichion → menton) / (zygion.l → zygion.r)",
    description:
      "Vertical face length relative to the widest facial width. Classic 'oval' faces sit near the golden ratio, but healthy variation is wide.",
    interpretation: {
      low: "Wide or short face.",
      typical: "Balanced height-to-width.",
      high: "Long or narrow face.",
    },
    evidence: "contested",
    sources: ["trichion", "menton", "zygion.l", "zygion.r"],
    reference: { kind: "band", min: 1.3, max: 1.6, tolerance: 0.12, evidence: "contested" },
    weight: 0.7,
    compute: (r) => r.ratio(r.faceHeight(), r.bizygomaticWidth()),
  },
  {
    id: "harmony.morphologicalFaceIndex",
    label: "Morphological facial index",
    abbreviation: "MFI",
    category: "harmony.front.balance",
    group: "Overall proportions",
    views: ["front"],
    unit: "index",
    formula: "100 × nasion → menton / zygion.l → zygion.r",
    description:
      "Nasion-to-menton facial height relative to bizygomatic width. It describes facial shape, not attractiveness; the reference values are population-specific.",
    interpretation: {
      low: "Broader face relative to nasion-to-chin height.",
      typical: "Facial height and width within the reference band.",
      high: "Longer, narrower face relative to the reference band.",
    },
    evidence: "established",
    source: "Farkas & Munro, Anthropometric Facial Proportions in Medicine (1987), Table 6-4",
    sources: ["nasion", "menton", "zygion.l", "zygion.r"],
    reference: {
      kind: "band",
      min: 77,
      max: 99,
      tolerance: 5,
      evidence: "established",
      source: "Farkas & Munro (1987), Table 6-4",
      note: "Sex-specific bands use young-adult North American White means ±2 SD; combined band is a fallback, not a universal norm.",
      bySex: {
        male: {
          kind: "band",
          min: 78.3,
          max: 98.7,
          tolerance: 5.1,
          evidence: "established",
          source: "Farkas & Munro (1987), Table 6-4: facial index 88.5 ±5.1",
        },
        female: {
          kind: "band",
          min: 77,
          max: 95.4,
          tolerance: 4.6,
          evidence: "established",
          source: "Farkas & Munro (1987), Table 6-4: facial index 86.2 ±4.6",
        },
      },
    },
    weight: 0.6,
    compute: (r) => {
      const height = r.dist("nasion", "menton");
      const width = r.bizygomaticWidth();
      const ratio = r.ratio(height, width);
      return ratio === null ? null : ratio * 100;
    },
  },
  {
    id: "harmony.fwhr",
    label: "Facial width-to-height ratio",
    abbreviation: "fWHR",
    category: "harmony.front.balance",
    group: "Overall proportions",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(zygion.l → zygion.r) / (brow line → labrale superius)",
    description:
      "The widely used fWHR: bizygomatic width divided by the height from the upper lip to the brow. Heavily studied, frequently over-interpreted — it is a shape descriptor, not a personality test.",
    interpretation: {
      low: "Narrower, longer midface.",
      typical: "Mid-range fWHR (common adult values cluster near 1.8–2.0).",
      high: "Broader, shorter midface.",
    },
    evidence: "established",
    source: "Weston et al. 2007; Lefevre et al. 2012",
    sources: ["zygion.l", "zygion.r", "brow.medial.l", "brow.medial.r", "labrale.superius"],
    reference: {
      kind: "band",
      min: 1.75,
      max: 2.1,
      tolerance: 0.16,
      evidence: "established",
      note: "Reported adult means differ by sex and population; the band is deliberately wide.",
    },
    weight: 0.8,
    compute: fwhr,
    overlay: (r) => {
      const brow = r.mid("brow.medial.l", "brow.medial.r");
      const lip = r.get("labrale.superius");
      const zl = r.get("zygion.l");
      const zr = r.get("zygion.r");
      const primitives: OverlayPrimitive[] = [];
      if (zl && zr) primitives.push({ kind: "segment", from: zl, to: zr, label: "width" });
      if (brow && lip) primitives.push({ kind: "segment", from: brow, to: lip, label: "height", tone: "accent" });
      return { primitives, caption: "fWHR uses the brow-to-upper-lip height, not full face height" };
    },
  },
  {
    id: "harmony.midfaceRatio",
    label: "Midface ratio",
    abbreviation: "MFR",
    category: "harmony.front.balance",
    group: "Overall proportions",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(pupil.l → pupil.r) / (pupillary line → labrale.superius)",
    description:
      "Interpupillary distance divided by the vertical distance from the pupillary line to the upper vermilion border. A compact midface scores high; a long midface scores low.",
    interpretation: {
      low: "Long midface relative to eye spacing.",
      typical: "Balanced midface compactness.",
      high: "Very compact midface.",
    },
    evidence: "contested",
    sources: ["pupil.l", "pupil.r", "labrale.superius"],
    reference: {
      kind: "band",
      min: 0.95,
      max: 1.15,
      tolerance: 0.12,
      evidence: "contested",
      note: "Popular in looks-analysis communities; normative values are not well standardised.",
    },
    weight: 0.9,
    compute: (r) => {
      const ipd = r.interpupillaryDistance();
      const pl = r.get("pupil.l");
      const pr = r.get("pupil.r");
      const ls = r.get("labrale.superius");
      if (!ipd || !pl || !pr || !ls) return null;
      const axis = facialAxisDir(r);
      const pupilLine = mid2(pl, pr);
      const h = Math.abs((ls.x - pupilLine.x) * axis.x + (ls.y - pupilLine.y) * axis.y);
      return h > 1 ? ipd / h : null;
    },
    overlay: (r) => {
      const pl = r.get("pupil.l");
      const pr = r.get("pupil.r");
      const ls = r.get("labrale.superius");
      const primitives: OverlayPrimitive[] = [];
      if (pl && pr) primitives.push({ kind: "segment", from: pl, to: pr, label: "IPD" });
      if (pl && pr && ls)
        primitives.push({ kind: "segment", from: mid2(pl, pr), to: ls, label: "midface height", tone: "accent" });
      return { primitives };
    },
  },
  {
    id: "harmony.lowerThirdProportion",
    label: "Lower third: lip / chin split",
    abbreviation: "L3",
    category: "harmony.front.balance",
    group: "Facial thirds",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(subnasale → stomion) / (stomion → menton)",
    description:
      "Splits the lower facial third at the mouth line. The canonical ideal places the mouth at one third of the lower third, giving a ratio of 0.5.",
    interpretation: {
      low: "Short upper lip / low mouth line.",
      typical: "Mouth line near the canonical one-third position.",
      high: "Long upper lip / high mouth line.",
    },
    evidence: "established",
    sources: ["subnasale", "stomion", "menton"],
    reference: { kind: "band", min: 0.42, max: 0.58, tolerance: 0.08, evidence: "established" },
    weight: 1,
    compute: (r) => {
      const upper = verticalExtent(r, "subnasale", "stomion");
      const lower = verticalExtent(r, "stomion", "menton");
      return upper !== null && lower !== null && lower > 1 ? upper / lower : null;
    },
  },
  {
    id: "harmony.chinToPhiltrum",
    label: "Chin / philtrum height",
    abbreviation: "C:P",
    category: "harmony.front.balance",
    group: "Facial thirds",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(stomion → menton) / (subnasale → stomion)",
    description: "How much chin height the lower face carries relative to the philtrum.",
    interpretation: { low: "Relatively short chin.", typical: "Balanced chin height.", high: "Relatively tall chin." },
    evidence: "heuristic",
    sources: ["stomion", "menton", "subnasale"],
    reference: { kind: "band", min: 1.7, max: 2.4, tolerance: 0.35, evidence: "heuristic" },
    weight: 0.5,
    compute: (r) => {
      const chin = verticalExtent(r, "stomion", "menton");
      const philtrum = verticalExtent(r, "subnasale", "stomion");
      return chin !== null && philtrum !== null && philtrum > 1 ? chin / philtrum : null;
    },
  },
  {
    id: "harmony.noseLength",
    label: "Nose length / midface",
    abbreviation: "NL",
    category: "harmony.front.balance",
    group: "Nose",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(nasion → subnasale) / (glabella → subnasale)",
    description: "Proportion of the middle third occupied by the nose.",
    interpretation: {
      low: "Short nose for the midface.",
      typical: "Nose fills most of the middle third.",
      high: "Long nose reaching the full middle third.",
    },
    evidence: "heuristic",
    sources: ["nasion", "subnasale", "glabella"],
    reference: { kind: "band", min: 0.78, max: 0.95, tolerance: 0.08, evidence: "heuristic" },
    weight: 0.4,
    compute: (r) => {
      const nose = verticalExtent(r, "nasion", "subnasale");
      const midface = verticalExtent(r, "glabella", "subnasale");
      return nose !== null && midface !== null && midface > 1 ? nose / midface : null;
    },
  },

  // ------------------------------------------------------------------ horizontal proportions
  {
    id: "harmony.fifths.balance",
    label: "Fifths balance",
    abbreviation: "F5",
    category: "harmony.front.balance",
    group: "Facial fifths",
    views: ["front"],
    unit: "percent",
    formula: "coefficient_of_variation(five horizontal fifths)",
    description:
      "The classic 'rule of fifths' divides face width into five bands of roughly one eye width each. This measures how far the five bands diverge from equal.",
    interpretation: {
      low: "Fifths are close to equal.",
      high: "Vertical bands are visibly unequal — often wide-set eyes or a wide nasal base.",
    },
    evidence: "contested",
    sources: ["zygion.l", "zygion.r", "exocanthion.l", "exocanthion.r", "endocanthion.l", "endocanthion.r"],
    reference: { kind: "maximum", max: 0.1, tolerance: 0.06, evidence: "contested" },
    weight: 0.6,
    compute: (r) => {
      const zl = r.get("zygion.l");
      const zr = r.get("zygion.r");
      const exl = r.get("exocanthion.l");
      const exr = r.get("exocanthion.r");
      const enl = r.get("endocanthion.l");
      const enr = r.get("endocanthion.r");
      if (!zl || !zr || !exl || !exr || !enl || !enr) return null;
      const widths = [distance(zl, exl), distance(exl, enl), distance(enl, enr), distance(enr, exr), distance(exr, zr)];
      return coefficientOfVariation(widths);
    },
    overlay: (r) => {
      const ids = ["zygion.l", "exocanthion.l", "endocanthion.l", "endocanthion.r", "exocanthion.r", "zygion.r"];
      const pts = ids.map((id) => r.get(id));
      if (pts.some((p) => !p)) return null;
      const ps = pts as Point[];
      const y = Math.max(...ps.map((p) => p.y));
      const primitives: OverlayPrimitive[] = ps.map((p) => ({
        kind: "line",
        through: { a: { x: p.x, y: Math.min(...ps.map((q) => q.y)) - 20 }, b: { x: p.x, y: y + 20 } },
        tone: "muted",
        dashed: true,
      }));
      ps.forEach((p, i) => primitives.push({ kind: "point", at: p, label: ["Z", "Ex", "En", "En", "Ex", "Z"][i] }));
      return { primitives, caption: "Five vertical bands, ideally one eye width each" };
    },
  },
  {
    id: "harmony.intercanthalEyeWidth",
    label: "Intercanthal distance / eye width",
    abbreviation: "ICD:EW",
    category: "harmony.front.balance",
    group: "Eyes",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(endocanthion.l → endocanthion.r) / mean(palpebral fissure widths)",
    description:
      "The single most cited eye-spacing ratio: the space between the inner corners should roughly equal one eye's width.",
    interpretation: {
      low: "Close-set eyes (hypertelorism's opposite).",
      typical: "Intercanthal distance matches eye width — the classic norm.",
      high: "Wide-set eyes.",
    },
    evidence: "established",
    source: "Farkas & Munro, Anthropometric Facial Proportions in Medicine (1987), young-adult facial indices",
    sources: ["endocanthion.l", "endocanthion.r", "exocanthion.l", "exocanthion.r"],
    reference: { kind: "band", min: 0.9, max: 1.1, tolerance: 0.14, evidence: "established" },
    weight: 1,
    compute: (r) => {
      const icd = r.dist("endocanthion.l", "endocanthion.r");
      const ew = mean([r.dist("exocanthion.l", "endocanthion.l"), r.dist("exocanthion.r", "endocanthion.r")]);
      return r.ratio(icd, ew);
    },
    overlay: (r) => {
      const enl = r.get("endocanthion.l");
      const enr = r.get("endocanthion.r");
      const exl = r.get("exocanthion.l");
      const exr = r.get("exocanthion.r");
      if (!enl || !enr || !exl || !exr) return null;
      return {
        primitives: [
          { kind: "segment", from: enl, to: enr, label: "ICD" },
          { kind: "segment", from: exl, to: enl, label: "eye width", tone: "muted" },
          { kind: "segment", from: enr, to: exr, label: "eye width", tone: "muted" },
        ],
      };
    },
  },
  {
    id: "harmony.eyeSeparation",
    label: "Interpupillary distance / face width",
    abbreviation: "IPD:FW",
    category: "harmony.front.balance",
    group: "Eyes",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(pupil.l → pupil.r) / (zygion.l → zygion.r)",
    description: "Eye spacing relative to total facial width.",
    interpretation: {
      low: "Eyes relatively close for the face width.",
      typical: "Typical eye spacing.",
      high: "Eyes relatively far apart for the face width.",
    },
    evidence: "contested",
    sources: ["pupil.l", "pupil.r", "zygion.l", "zygion.r"],
    reference: { kind: "band", min: 0.42, max: 0.49, tolerance: 0.04, evidence: "contested" },
    weight: 0.5,
    compute: (r) => r.ratio(r.interpupillaryDistance(), r.bizygomaticWidth()),
  },
  {
    id: "harmony.eyeWidth",
    label: "Eye width / face width",
    abbreviation: "EW:FW",
    category: "harmony.front.balance",
    group: "Eyes",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "mean(exocanthion → endocanthion) / (zygion.l → zygion.r)",
    description: "Palpebral fissure width relative to bizygomatic width.",
    interpretation: {
      low: "Narrow eyes for the face.",
      typical: "Typical eye width.",
      high: "Large eyes for the face.",
    },
    evidence: "heuristic",
    sources: ["exocanthion.l", "endocanthion.l", "exocanthion.r", "endocanthion.r", "zygion.l", "zygion.r"],
    reference: { kind: "band", min: 0.2, max: 0.245, tolerance: 0.025, evidence: "heuristic" },
    weight: 0.4,
    compute: (r) => {
      const ew = mean([r.dist("exocanthion.l", "endocanthion.l"), r.dist("exocanthion.r", "endocanthion.r")]);
      return r.ratio(ew, r.bizygomaticWidth());
    },
  },
  {
    id: "harmony.eyeAspect",
    label: "Eye height / width",
    abbreviation: "EAR",
    category: "harmony.front.balance",
    group: "Eyes",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "mean(upper lid → lower lid) / mean(palpebral fissure width)",
    description: "Aperture of the palpebral fissure. Larger values read as rounder, more open eyes.",
    interpretation: {
      low: "Narrow, almond eye aperture.",
      typical: "Typical aperture.",
      high: "Round, wide-open eyes.",
    },
    evidence: "heuristic",
    sources: [
      "eyelid.upper.l",
      "eyelid.lower.l",
      "eyelid.upper.r",
      "eyelid.lower.r",
      "exocanthion.l",
      "endocanthion.l",
      "exocanthion.r",
      "endocanthion.r",
    ],
    reference: { kind: "band", min: 0.28, max: 0.42, tolerance: 0.07, evidence: "heuristic" },
    weight: 0.3,
    compute: (r) => {
      const height = mean([r.dist("eyelid.upper.l", "eyelid.lower.l"), r.dist("eyelid.upper.r", "eyelid.lower.r")]);
      const width = mean([r.dist("exocanthion.l", "endocanthion.l"), r.dist("exocanthion.r", "endocanthion.r")]);
      return r.ratio(height, width);
    },
  },
  {
    id: "harmony.canthalTilt",
    label: "Canthal tilt",
    abbreviation: "CT",
    category: "harmony.front.balance",
    group: "Eyes",
    views: ["front", "threeQuarter"],
    unit: "deg",
    formula: "mean signed angle of endocanthion → exocanthion from the facial horizontal",
    description:
      "Positive values mean the outer eye corner sits higher than the inner corner. A frequently discussed aesthetic trait; the population distribution overlaps heavily across values.",
    interpretation: {
      low: "Negative canthal tilt — outer corners sit lower.",
      typical: "Neutral to slightly positive tilt.",
      high: "Strongly positive canthal tilt.",
    },
    evidence: "contested",
    sources: ["exocanthion.l", "endocanthion.l", "exocanthion.r", "endocanthion.r"],
    reference: {
      kind: "band",
      min: -1,
      max: 8,
      tolerance: 3.5,
      evidence: "contested",
      note: "Aesthetic communities favour positive tilt; clinical literature treats tilt as a descriptor, not a defect.",
    },
    weight: 0.8,
    compute: (r) =>
      mean([
        tiltDeg(r, r.get("endocanthion.l"), r.get("exocanthion.l")),
        tiltDeg(r, r.get("endocanthion.r"), r.get("exocanthion.r")),
      ]),
    overlay: (r) => {
      const enl = r.get("endocanthion.l");
      const exl = r.get("exocanthion.l");
      const enr = r.get("endocanthion.r");
      const exr = r.get("exocanthion.r");
      const primitives: OverlayPrimitive[] = [];
      if (enl && exl) primitives.push({ kind: "segment", from: enl, to: exl, label: "L tilt" });
      if (enr && exr) primitives.push({ kind: "segment", from: enr, to: exr, label: "R tilt" });
      return { primitives, caption: "Positive tilt = lateral canthus higher than medial canthus" };
    },
  },
  {
    id: "harmony.browLength",
    label: "Brow length / face width",
    abbreviation: "BL",
    category: "harmony.front.balance",
    group: "Brows",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "mean(brow.medial → brow.lateral) / (zygion.l → zygion.r)",
    description: "Eyebrow length relative to face width.",
    interpretation: { low: "Short brows.", typical: "Typical brow length.", high: "Long brows." },
    evidence: "heuristic",
    sources: ["brow.medial.l", "brow.lateral.l", "brow.medial.r", "brow.lateral.r", "zygion.l", "zygion.r"],
    reference: { kind: "band", min: 0.2, max: 0.29, tolerance: 0.05, evidence: "heuristic" },
    weight: 0.4,
    compute: (r) => {
      const len = mean([r.dist("brow.medial.l", "brow.lateral.l"), r.dist("brow.medial.r", "brow.lateral.r")]);
      return r.ratio(len, r.bizygomaticWidth());
    },
  },
  {
    id: "harmony.browTilt",
    label: "Eyebrow tilt",
    abbreviation: "BT",
    category: "harmony.front.balance",
    group: "Brows",
    views: ["front", "threeQuarter"],
    unit: "deg",
    formula: "mean signed angle of brow.medial → brow.lateral from the facial horizontal",
    description: "Slope of the eyebrow. Positive means the brow tail rises toward the temple.",
    interpretation: {
      low: "Descending brow tail.",
      typical: "Nearly level brow.",
      high: "Strongly ascending brow tail.",
    },
    evidence: "heuristic",
    sources: ["brow.medial.l", "brow.lateral.l", "brow.medial.r", "brow.lateral.r"],
    reference: { kind: "band", min: 0, max: 12, tolerance: 5, evidence: "heuristic" },
    weight: 0.3,
    compute: (r) =>
      mean([
        tiltDeg(r, r.get("brow.medial.l"), r.get("brow.lateral.l")),
        tiltDeg(r, r.get("brow.medial.r"), r.get("brow.lateral.r")),
      ]),
  },
  {
    id: "harmony.browEyeHeight",
    label: "Brow-to-eye distance / eye height",
    abbreviation: "BE:EH",
    category: "harmony.front.balance",
    group: "Brows",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "mean(brow.lower margin → upper lid) / mean(eye height)",
    description:
      "Vertical gap between the brow and the upper eyelid. Small values read as a low, heavy brow; large values as a high brow or deep-set eyes.",
    interpretation: {
      low: "Low brow, compact lid space.",
      typical: "Typical brow height.",
      high: "High brow with exposed lid space.",
    },
    evidence: "heuristic",
    sources: ["brow.medial.l", "brow.medial.r", "eyelid.upper.l", "eyelid.upper.r", "eyelid.lower.l", "eyelid.lower.r"],
    reference: { kind: "band", min: 0.9, max: 1.8, tolerance: 0.45, evidence: "heuristic" },
    weight: 0.3,
    compute: (r) => {
      const gapL = verticalOffset(r, r.get("eyelid.upper.l"), r.get("brow.medial.l"));
      const gapR = verticalOffset(r, r.get("eyelid.upper.r"), r.get("brow.medial.r"));
      const eyeHeight = mean([r.dist("eyelid.upper.l", "eyelid.lower.l"), r.dist("eyelid.upper.r", "eyelid.lower.r")]);
      const gap = mean([gapL === null ? null : Math.abs(gapL), gapR === null ? null : Math.abs(gapR)]);
      return r.ratio(gap, eyeHeight);
    },
  },
  {
    id: "harmony.noseWidthFace",
    label: "Nose width / face width",
    abbreviation: "NW:FW",
    category: "harmony.front.balance",
    group: "Nose",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(alare.l → alare.r) / (zygion.l → zygion.r)",
    description: "Alar base width relative to bizygomatic width.",
    interpretation: { low: "Narrow nasal base.", typical: "Typical nasal width.", high: "Wide nasal base." },
    evidence: "established",
    sources: ["alare.l", "alare.r", "zygion.l", "zygion.r"],
    reference: { kind: "band", min: 0.22, max: 0.28, tolerance: 0.035, evidence: "established" },
    weight: 0.7,
    compute: (r) => r.ratio(r.dist("alare.l", "alare.r"), r.bizygomaticWidth()),
  },
  {
    id: "harmony.noseWidthIntercanthal",
    label: "Nose width / intercanthal distance",
    abbreviation: "NW:ICD",
    category: "harmony.front.balance",
    group: "Nose",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(alare.l → alare.r) / (endocanthion.l → endocanthion.r)",
    description: "The alar base should approximately match the intercanthal distance — a classic proportion.",
    interpretation: {
      low: "Narrow nose relative to eye spacing.",
      typical: "Nasal base matches intercanthal span.",
      high: "Wide nose relative to eye spacing.",
    },
    evidence: "established",
    sources: ["alare.l", "alare.r", "endocanthion.l", "endocanthion.r"],
    reference: { kind: "band", min: 0.9, max: 1.15, tolerance: 0.14, evidence: "established" },
    weight: 0.7,
    compute: (r) => r.ratio(r.dist("alare.l", "alare.r"), r.dist("endocanthion.l", "endocanthion.r")),
  },
  {
    id: "harmony.nasalIndex",
    label: "Nasal width / length",
    abbreviation: "NI",
    category: "harmony.front.balance",
    group: "Nose",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(alare.l → alare.r) / (nasion → subnasale)",
    description: "Nasal index: width divided by length. Higher values describe a broader, shorter nose.",
    interpretation: { low: "Long, narrow nose.", typical: "Leptorrhine range.", high: "Broad, short nose." },
    evidence: "established",
    source: "Standard anthropometric nasal index",
    sources: ["alare.l", "alare.r", "nasion", "subnasale"],
    reference: { kind: "band", min: 0.6, max: 0.8, tolerance: 0.09, evidence: "established" },
    weight: 0.5,
    compute: nasalIndex,
  },
  {
    id: "harmony.mouthNoseWidth",
    label: "Mouth width / nose width",
    abbreviation: "MW:NW",
    category: "harmony.front.balance",
    group: "Mouth",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(chelion.l → chelion.r) / (alare.l → alare.r)",
    description: "Classic mouth-to-nose proportion, often cited as approaching the golden ratio.",
    interpretation: {
      low: "Narrow mouth relative to the nose.",
      typical: "Near the classical 1.6 proportion.",
      high: "Wide mouth relative to the nose.",
    },
    evidence: "contested",
    sources: ["chelion.l", "chelion.r", "alare.l", "alare.r"],
    reference: {
      kind: "band",
      min: 1.45,
      max: 1.75,
      tolerance: 0.2,
      evidence: "contested",
      note: `Classical target ${PHI.toFixed(2)}; real faces vary substantially.`,
    },
    weight: 0.7,
    compute: (r) => r.ratio(r.dist("chelion.l", "chelion.r"), r.dist("alare.l", "alare.r")),
  },
  {
    id: "harmony.mouthFaceWidth",
    label: "Mouth width / face width",
    abbreviation: "MW:FW",
    category: "harmony.front.balance",
    group: "Mouth",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(chelion.l → chelion.r) / (zygion.l → zygion.r)",
    description: "Mouth width relative to bizygomatic width.",
    interpretation: {
      low: "Small mouth for the face.",
      typical: "Typical mouth width.",
      high: "Wide mouth for the face.",
    },
    evidence: "heuristic",
    sources: ["chelion.l", "chelion.r", "zygion.l", "zygion.r"],
    reference: {
      kind: "band",
      min: 0.34,
      max: 0.42,
      tolerance: 0.045,
      evidence: "heuristic",
      source: "General fallback band; sex-specific bands use Farkas & Munro (1987), Table 6-4",
      note: "General band is a fallback. Sex-specific bands use young-adult North American White reference means ±2 SD; population-specific, not universal.",
      bySex: {
        male: {
          kind: "band",
          min: 0.339,
          max: 0.439,
          tolerance: 0.025,
          evidence: "established",
          source: "Farkas & Munro (1987), Table 6-4: mouth-face width 38.9% ±2.5%",
        },
        female: {
          kind: "band",
          min: 0.334,
          max: 0.434,
          tolerance: 0.025,
          evidence: "established",
          source: "Farkas & Munro (1987), Table 6-4: mouth-face width 38.4% ±2.5%",
        },
      },
    },
    weight: 0.5,
    compute: (r) => r.ratio(r.dist("chelion.l", "chelion.r"), r.bizygomaticWidth()),
  },
  {
    id: "harmony.lipRatio",
    label: "Upper / lower lip vermilion",
    abbreviation: "ULR",
    category: "harmony.front.balance",
    group: "Mouth",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(labrale.superius → stomion) / (stomion → labrale.inferius)",
    description: "Vermilion height split between upper and lower lip. The lower lip is typically fuller.",
    interpretation: {
      low: "Very thin upper lip relative to the lower.",
      typical: "Lower lip roughly 1.5× the upper.",
      high: "Unusually full upper lip.",
    },
    evidence: "contested",
    sources: ["labrale.superius", "stomion", "labrale.inferius"],
    reference: { kind: "band", min: 0.5, max: 0.8, tolerance: 0.13, evidence: "contested" },
    weight: 0.6,
    compute: lipVermilionRatio,
    overlay: (r) => {
      const ls = r.get("labrale.superius");
      const sto = r.get("stomion");
      const li = r.get("labrale.inferius");
      if (!ls || !sto || !li) return null;
      return {
        primitives: [
          { kind: "segment", from: ls, to: sto, label: "upper" },
          { kind: "segment", from: sto, to: li, label: "lower", tone: "muted" },
        ],
      };
    },
  },
  {
    id: "harmony.lipFullness",
    label: "Lip fullness / face width",
    abbreviation: "LF",
    category: "harmony.front.balance",
    group: "Mouth",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(labrale.superius → labrale.inferius) / (zygion.l → zygion.r)",
    description: "Total vermilion height relative to face width.",
    interpretation: {
      low: "Thin lips for the face.",
      typical: "Typical lip fullness.",
      high: "Full lips for the face.",
    },
    evidence: "established",
    source: "Farkas 1994 (vermilion height ls–li / bizygomatic width zy–zy)",
    sources: ["labrale.superius", "labrale.inferius", "zygion.l", "zygion.r"],
    reference: {
      kind: "band",
      min: 0.06,
      max: 0.175,
      tolerance: 0.045,
      evidence: "established",
      source: "Farkas 1994 (vermilion height ls–li / bizygomatic width zy–zy)",
    },
    weight: 0.3,
    compute: lipFullness,
  },
  {
    id: "harmony.bizygomaticWidth",
    label: "Bizygomatic width / face height",
    abbreviation: "Bizy",
    category: "harmony.front.balance",
    group: "Overall proportions",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(zygion.l → zygion.r) / (trichion → menton)",
    description:
      "Facial width measured at the cheekbones, expressed against face height. The inverse of face height/width, useful in the scoring engine as a width dimension.",
    interpretation: { low: "Narrow face.", typical: "Balanced width.", high: "Broad face." },
    evidence: "heuristic",
    sources: ["zygion.l", "zygion.r", "trichion", "menton"],
    reference: { kind: "band", min: 0.62, max: 0.77, tolerance: 0.06, evidence: "heuristic" },
    weight: 0.3,
    compute: (r) => r.ratio(r.bizygomaticWidth(), r.faceHeight()),
  },
  {
    id: "harmony.bigonialWidth",
    label: "Bigonial / bizygomatic width",
    abbreviation: "Bg:Bz",
    category: "harmony.front.balance",
    group: "Jaw",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(gonion.l → gonion.r) / (zygion.l → zygion.r)",
    description:
      "How wide the jaw is compared with the cheekbones. Higher values describe a broader, more square lower face.",
    interpretation: {
      low: "Narrow jaw relative to cheekbones.",
      typical: "Typical tapered jaw.",
      high: "Broad, square jaw.",
    },
    evidence: "contested",
    sources: ["gonion.l", "gonion.r", "zygion.l", "zygion.r"],
    reference: { kind: "band", min: 0.74, max: 0.9, tolerance: 0.07, evidence: "contested" },
    weight: 0.8,
    compute: bigonialRatio,
    overlay: (r) => {
      const gl = r.get("gonion.l");
      const gr = r.get("gonion.r");
      const zl = r.get("zygion.l");
      const zr = r.get("zygion.r");
      if (!gl || !gr || !zl || !zr) return null;
      return {
        primitives: [
          { kind: "segment", from: zl, to: zr, label: "bizygomatic", tone: "muted" },
          { kind: "segment", from: gl, to: gr, label: "bigonial" },
        ],
      };
    },
  },
  {
    id: "symmetry.overall",
    label: "Facial symmetry",
    abbreviation: "SYM",
    category: "symmetry",
    group: "Symmetry",
    views: ["front"],
    unit: "percent",
    formula: "mean(distance(left, mirror(right, facial midline)) / 2) / bizygomatic width",
    description:
      "Normalised asymmetry: for each homologous landmark pair, how far the two points are from being perfect mirrors about the estimated facial midline. Expressed as a percentage of face width.",
    interpretation: {
      low: "Highly symmetric.",
      typical: "Normal, subtle asymmetry (every face has some).",
      high: "Noticeable asymmetry — check landmark placement and head rotation before trusting the value.",
    },
    evidence: "contested",
    sources: [
      "endocanthion.l",
      "endocanthion.r",
      "exocanthion.l",
      "exocanthion.r",
      "alare.l",
      "alare.r",
      "chelion.l",
      "chelion.r",
      "gonion.l",
      "gonion.r",
      "zygion.l",
      "zygion.r",
    ],
    reference: {
      kind: "maximum",
      max: 0.012,
      tolerance: 0.01,
      evidence: "contested",
      note: "Head rotation inflates asymmetry; re-shoot straight-on for reliable values.",
    },
    weight: 0.9,
    compute: (r) => {
      const axis = r.symmetryAxis();
      const width = r.bizygomaticWidth();
      if (!axis || !width) return null;
      const values: number[] = [];
      for (const [l, r2] of HOMOLOGOUS_PAIRS) {
        const pl = r.get(l);
        const pr = r.get(r2);
        if (!pl || !pr) continue;
        values.push(distance(pl, mirrorPoint(pr, axis)) / 2 / width);
      }
      return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
    },
    overlay: (r) => {
      const axis = r.symmetryAxis();
      const primitives: OverlayPrimitive[] = [];
      if (axis) primitives.push({ kind: "line", through: axis, label: "midline", tone: "accent", dashed: true });
      for (const [l, rr] of HOMOLOGOUS_PAIRS) {
        const pl = r.get(l);
        const pr = r.get(rr);
        if (pl && pr) primitives.push({ kind: "segment", from: pl, to: pr, tone: "muted", dashed: true });
      }
      return { primitives, caption: "Perfect symmetry = midpoint of every pair lies exactly on the midline" };
    },
  },
];
