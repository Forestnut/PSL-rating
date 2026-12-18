/**
 * Angularity metrics — front-view bone structure proxies.
 *
 * Angularity is partly a soft-tissue phenomenon (submental definition, buccal fullness) that no
 * landmark model can measure. Those qualities live in the feature module where they can be rated
 * by a human or a vision model. This file only contains what geometry can actually support.
 */
import type { MetricDef } from "./types";
import {
  chinHeightShare,
  jawContourAngle,
  jawSilhouetteAngle,
  jawSlopeFront,
  jawTaper,
  malarProjection,
  mandibleHeightRatio,
} from "./computations";

export const ANGULARITY_METRICS: readonly MetricDef[] = [
  {
    id: "angularity.jawContourAngle",
    label: "Jaw contour angle",
    abbreviation: "JCA",
    category: "angularity",
    group: "Jaw",
    views: ["front", "threeQuarter"],
    unit: "deg",
    formula: "mean angle(menton, gonion, zygion) over both sides",
    description:
      "Front-view angle at the jaw corner between the chin and the cheekbone. A sharper angle describes a jaw that turns rather than tapers smoothly.",
    interpretation: {
      low: "Very sharp jaw corner — pronounced angularity.",
      typical: "Typical jaw corner angle.",
      high: "Smooth taper from cheekbone to chin.",
    },
    evidence: "heuristic",
    sources: ["menton", "gonion.l", "gonion.r", "zygion.l", "zygion.r"],
    reference: { kind: "band", min: 112, max: 138, tolerance: 10, evidence: "heuristic" },
    weight: 0.8,
    compute: jawContourAngle,
    overlay: (r) => {
      const m = r.get("menton");
      const gl = r.get("gonion.l");
      const gr = r.get("gonion.r");
      const zl = r.get("zygion.l");
      const zr = r.get("zygion.r");
      if (!m || !gl || !gr || !zl || !zr) return null;
      return {
        primitives: [
          { kind: "segment", from: m, to: gl },
          { kind: "segment", from: gl, to: zl, tone: "muted" },
          { kind: "segment", from: m, to: gr },
          { kind: "segment", from: gr, to: zr, tone: "muted" },
        ],
        caption: "Angle measured separately per side, then averaged",
      };
    },
  },
  {
    id: "angularity.jawSilhouetteAngle",
    label: "Jawline straightness",
    abbreviation: "JSA",
    category: "angularity",
    group: "Jaw",
    views: ["front", "threeQuarter"],
    unit: "deg",
    formula: "mean angle(gonion, mandible midpoint, menton)",
    description:
      "How straight the mandibular border runs from the jaw corner to the chin. Values near 180° describe a straight, flat jawline; lower values describe a curved contour.",
    interpretation: {
      low: "Strongly curved mandibular border.",
      typical: "Slightly curved jaw contour.",
      high: "Straight, flat jawline.",
    },
    evidence: "heuristic",
    sources: ["gonion.l", "gonion.r", "jaw.mid.l", "jaw.mid.r", "menton"],
    reference: { kind: "band", min: 158, max: 180, tolerance: 7, evidence: "heuristic" },
    weight: 0.6,
    compute: jawSilhouetteAngle,
  },
  {
    id: "angularity.jawTaper",
    label: "Jaw taper",
    abbreviation: "JT",
    category: "angularity",
    group: "Jaw",
    views: ["front", "threeQuarter"],
    unit: "percent",
    formula: "(bizygomatic − bigonial) / bizygomatic",
    description:
      "How much narrower the jaw is than the cheekbones. Small values describe a wide, square lower face; large values a tapered, V-shaped jaw.",
    interpretation: {
      low: "Wide jaw relative to cheekbones — square lower face.",
      typical: "Moderate taper.",
      high: "Strong taper — narrow jaw relative to cheekbones.",
    },
    evidence: "contested",
    sources: ["zygion.l", "zygion.r", "gonion.l", "gonion.r"],
    reference: {
      kind: "band",
      min: 0.08,
      max: 0.26,
      tolerance: 0.07,
      evidence: "contested",
      source: "Farkas & Munro (1987), Table 6-4",
      note: "General band is a fallback. Sex-specific bands invert the Farkas mandible-face width index (1 − Go-Go/Zy-Zy); young-adult North American White reference means ±2 SD, population-specific.",
      bySex: {
        male: {
          kind: "band",
          min: 0.216,
          max: 0.368,
          tolerance: 0.038,
          evidence: "established",
          source: "Farkas & Munro (1987), Table 6-4: mandible-face width 70.8% ±3.8%",
        },
        female: {
          kind: "band",
          min: 0.215,
          max: 0.383,
          tolerance: 0.042,
          evidence: "established",
          source: "Farkas & Munro (1987), Table 6-4: mandible-face width 70.1% ±4.2%",
        },
      },
    },
    weight: 0.9,
    compute: jawTaper,
    overlay: (r) => {
      const zl = r.get("zygion.l");
      const zr = r.get("zygion.r");
      const gl = r.get("gonion.l");
      const gr = r.get("gonion.r");
      if (!zl || !zr || !gl || !gr) return null;
      return {
        primitives: [
          { kind: "segment", from: zl, to: zr, label: "bizygomatic", tone: "muted" },
          { kind: "segment", from: gl, to: gr, label: "bigonial" },
        ],
      };
    },
  },
  {
    id: "angularity.malarProjection",
    label: "Cheekbone prominence",
    abbreviation: "CP",
    category: "angularity",
    group: "Cheekbones",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "mean perpendicular distance(malar, canthus → gonion) / bizygomatic width",
    description:
      "Lateral projection of the malar prominence relative to the line joining the outer eye corner and the jaw corner, normalised by face width. A front-view proxy — bone projection is best confirmed on a three-quarter view.",
    interpretation: {
      low: "Flat or recessed cheekbones.",
      typical: "Moderate cheekbone projection.",
      high: "Strongly projecting cheekbones.",
    },
    evidence: "heuristic",
    sources: ["malar.l", "malar.r", "exocanthion.l", "exocanthion.r", "gonion.l", "gonion.r", "zygion.l", "zygion.r"],
    reference: { kind: "band", min: 0.012, max: 0.045, tolerance: 0.018, evidence: "heuristic" },
    weight: 0.7,
    compute: malarProjection,
    overlay: (r) => {
      const primitives = (["l", "r"] as const).flatMap((side) => {
        const malar = r.get(`malar.${side}`);
        const ex = r.get(`exocanthion.${side}`);
        const go = r.get(`gonion.${side}`);
        if (!malar || !ex || !go) return [];
        return [
          { kind: "segment" as const, from: ex, to: go, tone: "muted" as const, dashed: true },
          { kind: "point" as const, at: malar, label: "malar" },
        ];
      });
      return primitives.length ? { primitives } : null;
    },
  },
  {
    id: "angularity.mandibleHeight",
    label: "Mandible height / face height",
    abbreviation: "MH",
    category: "angularity",
    group: "Jaw",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(gonion → menton) / (trichion → menton)",
    description: "Vertical depth of the mandible relative to total face height.",
    interpretation: { low: "Shallow mandible.", typical: "Typical mandible height.", high: "Deep mandible." },
    evidence: "heuristic",
    sources: ["gonion.l", "gonion.r", "menton", "trichion"],
    reference: { kind: "band", min: 0.17, max: 0.24, tolerance: 0.035, evidence: "heuristic" },
    weight: 0.6,
    compute: mandibleHeightRatio,
  },
  {
    id: "angularity.chinHeightShare",
    label: "Chin height / lower third",
    abbreviation: "CH:L3",
    category: "angularity",
    group: "Chin",
    views: ["front", "threeQuarter"],
    unit: "ratio",
    formula: "(stomion → menton) / (subnasale → menton)",
    description: "How much of the lower facial third is chin rather than lip.",
    interpretation: {
      low: "Short chin relative to the lower third.",
      typical: "Balanced chin height.",
      high: "Tall chin.",
    },
    evidence: "heuristic",
    sources: ["stomion", "menton", "subnasale"],
    reference: { kind: "band", min: 0.6, max: 0.73, tolerance: 0.06, evidence: "heuristic" },
    weight: 0.5,
    compute: chinHeightShare,
  },
  {
    id: "angularity.jawSlope",
    label: "Jaw slope",
    abbreviation: "JS",
    category: "angularity",
    group: "Jaw",
    views: ["front", "threeQuarter"],
    unit: "deg",
    formula: "mean |angle of (gonion → menton) from horizontal|",
    description:
      "Steepness of the mandibular border on the front view. Flatter slopes read as a more horizontal, square jawline.",
    interpretation: { low: "Nearly horizontal jawline.", typical: "Typical slope.", high: "Steeply rising jawline." },
    evidence: "heuristic",
    sources: ["gonion.l", "gonion.r", "menton"],
    reference: { kind: "band", min: 14, max: 30, tolerance: 8, evidence: "heuristic" },
    weight: 0.6,
    compute: jawSlopeFront,
  },
];
