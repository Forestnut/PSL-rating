/**
 * Manual geometry measurements.
 *
 * Measurements are declarative (kind + landmark ids) so they stay live: move a landmark in the
 * editor and every dependent measurement updates. Values are computed here, never cached by hand.
 */
import { distance, midpoint, mirrorPoint, type Point, type Segment } from "../geometry";
import type { LandmarkResolver } from "../landmarks/resolver";
import type { OverlayPrimitive } from "../metrics/overlay";
import type { Measurement, MeasurementKind } from "./types";

export interface MeasurementResult {
  measurement: Measurement;
  value: number | null;
  unit: "px" | "deg" | "ratio" | "none";
  formatted: string;
  points: Point[];
  segments: Segment[];
  /** Pixels, for overlay scaling. */
  label: string;
  error?: string;
  /** Extra lines shown in the measurement panel. */
  details?: string[];
}

export const MEASUREMENT_KIND_LABEL: Record<MeasurementKind, string> = {
  distance: "Distance",
  angle: "Angle",
  ratio: "Ratio",
  line: "Reference line",
  parallel: "Parallelism",
  perpendicular: "Perpendicularity",
  midpoint: "Midpoint",
  symmetry: "Symmetry offset",
};

export const MEASUREMENT_ARITY: Record<MeasurementKind, { primary: number; secondary: number; hint: string }> = {
  distance: { primary: 2, secondary: 0, hint: "Pick two landmarks." },
  angle: { primary: 3, secondary: 0, hint: "Pick three landmarks; the angle is measured at the second." },
  ratio: { primary: 2, secondary: 2, hint: "Pick a numerator pair and a denominator pair." },
  line: { primary: 2, secondary: 0, hint: "Pick two landmarks to define a reference line." },
  parallel: { primary: 2, secondary: 2, hint: "Pick two landmarks per line; 0° means parallel." },
  perpendicular: { primary: 2, secondary: 2, hint: "Pick two landmarks per line; 0° deviation means perpendicular." },
  midpoint: { primary: 2, secondary: 0, hint: "Pick two landmarks to construct their midpoint." },
  symmetry: {
    primary: 2,
    secondary: 0,
    hint: "Pick a homologous left/right pair; the midline is estimated automatically.",
  },
};

const resolveMany = (r: LandmarkResolver, ids: readonly string[]): (Point | null)[] => ids.map((id) => r.get(id));

const allPresent = (points: readonly (Point | null)[]): points is Point[] => points.every((p) => p !== null);

const lineAngle = (a: Point, b: Point): number => {
  const rad = Math.atan2(b.y - a.y, b.x - a.x);
  return (rad * 180) / Math.PI;
};

export const evaluateMeasurement = (measurement: Measurement, resolver: LandmarkResolver): MeasurementResult => {
  const primary = resolveMany(resolver, measurement.landmarkIds);
  const secondary = resolveMany(resolver, measurement.secondaryIds ?? []);
  const points = [...primary, ...secondary].filter((p): p is Point => p !== null);
  const base: Omit<MeasurementResult, "value" | "unit" | "formatted" | "label"> = {
    measurement,
    points,
    segments: [],
  };

  const missing = [...measurement.landmarkIds, ...(measurement.secondaryIds ?? [])].filter((id) => !resolver.get(id));
  if (!allPresent(primary)) {
    return {
      ...base,
      value: null,
      unit: "none",
      formatted: "—",
      label: "Missing landmarks",
      error: `Missing: ${missing.join(", ")}`,
    };
  }

  switch (measurement.kind) {
    case "distance": {
      const d = distance(primary[0], primary[1]);
      return {
        ...base,
        value: d,
        unit: "px",
        formatted: `${d.toFixed(1)} px`,
        label: `${d.toFixed(0)} px`,
        segments: [{ a: primary[0], b: primary[1] }],
        details: normalisationNote(resolver, d),
      };
    }
    case "angle": {
      const v = primary[1];
      const angle = Math.abs(lineAngle(primary[0], v) - lineAngle(primary[2], v));
      const value = angle > 180 ? 360 - angle : angle;
      return {
        ...base,
        value,
        unit: "deg",
        formatted: `${value.toFixed(1)}°`,
        label: `${value.toFixed(0)}°`,
        segments: [
          { a: primary[0], b: v },
          { a: v, b: primary[2] },
        ],
      };
    }
    case "ratio": {
      if (!allPresent(secondary)) {
        return {
          ...base,
          value: null,
          unit: "ratio",
          formatted: "—",
          label: "Missing landmarks",
          error: `Missing: ${missing.join(", ")}`,
        };
      }
      const num = distance(primary[0], primary[1]);
      const den = distance(secondary[0], secondary[1]);
      const value = Math.abs(den) < 1e-6 ? null : num / den;
      return {
        ...base,
        value,
        unit: "ratio",
        formatted: value === null ? "—" : value.toFixed(3),
        label: value === null ? "—" : value.toFixed(2),
        segments: [
          { a: primary[0], b: primary[1] },
          { a: secondary[0], b: secondary[1] },
        ],
      };
    }
    case "line": {
      const slope = lineAngle(primary[0], primary[1]);
      return {
        ...base,
        value: slope,
        unit: "deg",
        formatted: `${slope.toFixed(1)}° from horizontal`,
        label: measurement.name,
        segments: [{ a: primary[0], b: primary[1] }],
      };
    }
    case "parallel":
    case "perpendicular": {
      if (!allPresent(secondary)) {
        return {
          ...base,
          value: null,
          unit: "deg",
          formatted: "—",
          label: "Missing landmarks",
          error: `Missing: ${missing.join(", ")}`,
        };
      }
      const a1 = lineAngle(primary[0], primary[1]);
      const a2 = lineAngle(secondary[0], secondary[1]);
      let diff = Math.abs(a1 - a2) % 180;
      if (diff > 90) diff = 180 - diff;
      const value = measurement.kind === "perpendicular" ? Math.abs(90 - diff) : diff;
      return {
        ...base,
        value,
        unit: "deg",
        formatted: `${value.toFixed(1)}° ${measurement.kind === "perpendicular" ? "from perpendicular" : "from parallel"}`,
        label: `${value.toFixed(1)}°`,
        segments: [
          { a: primary[0], b: primary[1] },
          { a: secondary[0], b: secondary[1] },
        ],
      };
    }
    case "midpoint": {
      const m = midpoint(primary[0], primary[1]);
      return {
        ...base,
        value: null,
        unit: "none",
        formatted: `(${m.x.toFixed(0)}, ${m.y.toFixed(0)})`,
        label: measurement.name,
        points: [...base.points, m],
        segments: [{ a: primary[0], b: primary[1] }],
      };
    }
    case "symmetry": {
      const axis = resolver.symmetryAxis();
      if (!axis) {
        return {
          ...base,
          value: null,
          unit: "px",
          formatted: "—",
          label: "No midline",
          error: "Need at least one homologous pair to estimate the midline.",
        };
      }
      const mirrored = mirrorPoint(primary[0], axis);
      const gap = distance(mirrored, primary[1]);
      const width = resolver.bizygomaticWidth();
      return {
        ...base,
        value: gap,
        unit: "px",
        formatted: `${gap.toFixed(1)} px${width ? ` (${((gap / width) * 100).toFixed(2)}% of face width)` : ""}`,
        label: `${gap.toFixed(0)} px`,
        segments: [
          { a: primary[0], b: primary[1] },
          { a: mirrored, b: primary[1] },
        ],
      };
    }
    default:
      return {
        ...base,
        value: null,
        unit: "none",
        formatted: "—",
        label: "Unsupported",
        error: "Unknown measurement kind",
      };
  }
};

/**
 * Annotated overlay for one evaluated measurement.
 *
 * Measurements used to be drawn as bare segments on the canvas, so the number lived only in the side
 * panel. This is the single place that turns a result into labelled geometry — the editor and the
 * analysis previews both use it, so the drawn value can never disagree with the panel.
 */
export const measurementOverlay = (result: MeasurementResult): OverlayPrimitive[] => {
  const { measurement, value, formatted, label, segments, points } = result;
  if (segments.length === 0) return [];

  const short = label || formatted;
  const primitives: OverlayPrimitive[] = [];

  switch (measurement.kind) {
    case "distance": {
      const [segment] = segments;
      primitives.push({
        kind: "segment",
        from: segment.a,
        to: segment.b,
        tone: "accent",
        label: formatted,
        arrow: "both",
      });
      break;
    }
    case "angle": {
      const [first, second] = segments;
      primitives.push({ kind: "segment", from: first.a, to: first.b, tone: "accent" });
      primitives.push({ kind: "segment", from: second.a, to: second.b, tone: "accent" });
      if (value !== null && second) {
        primitives.push({
          kind: "arc",
          vertex: first.b,
          from: first.a,
          to: second.b,
          label: formatted,
          tone: "accent",
        });
      }
      break;
    }
    case "ratio": {
      const [numerator, denominator] = segments;
      primitives.push({
        kind: "segment",
        from: numerator.a,
        to: numerator.b,
        tone: "accent",
        label: formatted,
      });
      if (denominator) {
        primitives.push({ kind: "segment", from: denominator.a, to: denominator.b, tone: "muted", dashed: true });
      }
      break;
    }
    case "line": {
      const [segment] = segments;
      // A single chip: two labels on the same line would overlap when the construction is short.
      primitives.push({
        kind: "line",
        through: segment,
        tone: "accent",
        dashed: false,
        label: `${measurement.name} · ${formatted}`,
      });
      break;
    }
    case "parallel":
    case "perpendicular": {
      const [first, second] = segments;
      primitives.push({ kind: "segment", from: first.a, to: first.b, tone: "accent" });
      if (second) {
        primitives.push({ kind: "segment", from: second.a, to: second.b, tone: "manual" });
        const anchor = midpoint(midpoint(first.a, first.b), midpoint(second.a, second.b));
        primitives.push({ kind: "label", at: anchor, text: short, align: "middle", tone: "accent" });
      }
      break;
    }
    case "midpoint": {
      const [segment] = segments;
      primitives.push({ kind: "segment", from: segment.a, to: segment.b, tone: "muted", dashed: true });
      const constructed = points[points.length - 1];
      if (constructed) {
        primitives.push({ kind: "point", at: constructed, tone: "accent" });
        primitives.push({
          kind: "label",
          at: { x: constructed.x, y: constructed.y },
          text: measurement.name,
          tone: "accent",
        });
      }
      break;
    }
    case "symmetry": {
      const [pair, mismatch] = segments;
      primitives.push({ kind: "segment", from: pair.a, to: pair.b, tone: "muted", dashed: true });
      if (mismatch) {
        primitives.push({ kind: "segment", from: mismatch.a, to: mismatch.b, tone: "warn", label: formatted });
      }
      break;
    }
    default:
      break;
  }

  return primitives;
};

const normalisationNote = (r: LandmarkResolver, value: number): string[] => {
  const height = r.faceHeight();
  const width = r.bizygomaticWidth();
  const out: string[] = [];
  if (height) out.push(`${(value / height).toFixed(3)} × face height`);
  if (width) out.push(`${(value / width).toFixed(3)} × bizygomatic width`);
  if (height && width) out.push(`Reference: ${width.toFixed(0)} px wide, ${height.toFixed(0)} px tall`);
  return out;
};

/** Canonical reference lines the geometry editor can materialise in one click. */
export interface ReferenceLinePreset {
  id: string;
  name: string;
  kind: MeasurementKind;
  landmarkIds: string[];
  secondaryIds?: string[];
  view: "front" | "side" | "threeQuarter";
  description: string;
}

export const REFERENCE_LINE_PRESETS: readonly ReferenceLinePreset[] = [
  {
    id: "midline",
    name: "Facial midline",
    kind: "line",
    landmarkIds: ["glabella", "menton"],
    view: "front",
    description: "Glabella → menton. The vertical reference every symmetry measurement is compared against.",
  },
  {
    id: "eye-line",
    name: "Interpupillary line",
    kind: "line",
    landmarkIds: ["pupil.l", "pupil.r"],
    view: "front",
    description: "Line through both pupil centres; the horizontal reference for canthal tilt and eye level.",
  },
  {
    id: "brow-line",
    name: "Brow line",
    kind: "line",
    landmarkIds: ["brow.medial.l", "brow.medial.r"],
    view: "front",
    description: "Connects the medial brow points; used for brow height and fWHR.",
  },
  {
    id: "mouth-line",
    name: "Mouth line",
    kind: "line",
    landmarkIds: ["chelion.l", "chelion.r"],
    view: "front",
    description: "Commissure-to-commissure line; reveals mouth cant and facial asymmetry.",
  },
  {
    id: "jaw-line-left",
    name: "Left jawline",
    kind: "line",
    landmarkIds: ["gonion.l", "menton"],
    view: "front",
    description: "Left mandibular border, used for jaw slope checks.",
  },
  {
    id: "jaw-line-right",
    name: "Right jawline",
    kind: "line",
    landmarkIds: ["gonion.r", "menton"],
    view: "front",
    description: "Right mandibular border.",
  },
  {
    id: "e-line",
    name: "E-line (Ricketts)",
    kind: "line",
    landmarkIds: ["pronasale", "pogonion"],
    view: "side",
    description: "Nasal tip → chin. Both lips should sit slightly behind it.",
  },
  {
    id: "s-line",
    name: "S-line (Steiner)",
    kind: "line",
    landmarkIds: ["subnasale", "pogonion"],
    view: "side",
    description: "Mid-columella → chin soft-tissue point; a lip-position reference.",
  },
  {
    id: "facial-plane",
    name: "Facial plane",
    kind: "line",
    landmarkIds: ["nasion", "pogonion"],
    view: "side",
    description: "Nasion → pogonion; the profile's principal inclination line.",
  },
  {
    id: "mandibular-plane",
    name: "Mandibular plane",
    kind: "line",
    landmarkIds: ["gonion.l", "menton"],
    view: "side",
    description: "Gonion → menton; compare with the Frankfurt horizontal for the mandibular plane angle.",
  },
  {
    id: "frankfurt-horizontal",
    name: "Frankfurt horizontal",
    kind: "line",
    landmarkIds: ["tragion.l", "orbitale"],
    view: "side",
    description: "Tragion → orbitale; the standard horizontal reference for profile angles.",
  },
];
