/**
 * Structural geometry guides.
 *
 * A guide is a reusable anatomical construction (thirds, fifths, midline, eye line, profile planes)
 * expressed in the same `OverlayPrimitive` model the metric overlays use. Guides are pure: they read a
 * `LandmarkResolver`, return primitives plus structured readouts, and never touch the store or React.
 *
 * This is what lets the editor behave like an instrument instead of a dot placer: the same geometry a
 * metric uses internally is exposed continuously, and updates live as landmarks move.
 */
import {
  angleBetweenSegments,
  distance,
  dot,
  intersectLines,
  midpoint,
  normalize,
  sub,
  type Point,
  type Segment,
} from "../geometry";
import { HOMOLOGOUS_PAIRS, LANDMARK_BY_ID } from "../landmarks/catalog";
import type { LandmarkResolver } from "../landmarks/resolver";
import type { ViewType } from "../landmarks/types";
import type { OverlayPrimitive } from "../metrics/overlay";
import { facialAxisDir, facialHorizontalDir, frankfurtHorizontal } from "../metrics/util";

export type GuideId = "thirds" | "fifths" | "midline" | "eyeLine" | "profilePlanes";

export interface GuideValue {
  label: string;
  value: string;
  hint?: string;
}

export interface GuideResult {
  primitives: OverlayPrimitive[];
  /** Landmark ids this guide needs but could not resolve. */
  missing: string[];
  /** One-line summary of the construction; null when it cannot be built. */
  caption: string | null;
  values: GuideValue[];
}

export interface GuideContext {
  resolver: LandmarkResolver;
  width: number;
  height: number;
}

export interface GuideDefinition {
  id: GuideId;
  label: string;
  short: string;
  description: string;
  views: readonly ViewType[];
  build: (context: GuideContext) => GuideResult;
}

const missingOf = (resolver: LandmarkResolver, ids: readonly string[]): string[] =>
  ids.filter((id) => !resolver.get(id));

const fmt = (value: number, digits = 1): string => value.toFixed(digits);

/** "Up" vector of the face: perpendicular to the midline and pointing towards the top of the image. */
const facialUp = (resolver: LandmarkResolver): Point => {
  const axis = facialAxisDir(resolver);
  return axis.y > 0 ? { x: -axis.x, y: -axis.y } : axis;
};

const name = (id: string): string => LANDMARK_BY_ID[id]?.abbr ?? LANDMARK_BY_ID[id]?.name ?? id;

/** A rule perpendicular to the facial axis through `at`, `half` long in each direction. */
const crossRule = (at: Point, up: Point, half: number): Segment => {
  const horizontal = { x: -up.y, y: up.x };
  return {
    a: { x: at.x - horizontal.x * half, y: at.y - horizontal.y * half },
    b: { x: at.x + horizontal.x * half, y: at.y + horizontal.y * half },
  };
};

/** Extends a segment across the image so it reads as a reference line rather than a measurement. */
const acrossImage = (segment: Segment, width: number, height: number): Segment => {
  const length = distance(segment.a, segment.b);
  if (length < 1e-6) return segment;
  const factor = Math.max(width, height) / length;
  return {
    a: { x: segment.a.x - (segment.b.x - segment.a.x) * factor, y: segment.a.y - (segment.b.y - segment.a.y) * factor },
    b: { x: segment.b.x + (segment.b.x - segment.a.x) * factor, y: segment.b.y + (segment.b.y - segment.a.y) * factor },
  };
};

// ------------------------------------------------------------------------------------------------ thirds

const buildThirds = ({ resolver: r }: GuideContext): GuideResult => {
  const ids = ["trichion", "glabella", "subnasale", "menton"] as const;
  const missing = missingOf(r, ids);
  if (missing.length) {
    return { primitives: [], missing, caption: null, values: [] };
  }
  const points = ids.map((id) => r.get(id)!);
  const up = facialUp(r);
  const horizontal = facialHorizontalDir(r);
  const width = r.bizygomaticWidth() ?? distance(points[0], points[3]) * 0.6;
  const half = width * 0.56;

  const extents = [0, 1, 2].map((index) => Math.abs(dot(sub(points[index + 1], points[index]), up)));
  const total = extents.reduce((a, b) => a + b, 0) || 1;
  const shares = extents.map((extent) => extent / total);
  const maxDeviation = Math.max(...shares.map((share) => Math.abs(share - 1 / 3) * 100));

  const primitives: OverlayPrimitive[] = [];
  points.forEach((point) => {
    const rule = crossRule(point, up, half);
    primitives.push({ kind: "segment", from: rule.a, to: rule.b, tone: "muted", dashed: true });
  });

  // Span shares on the left, landmark names on the right — the two annotations that make the layer readable.
  for (let index = 0; index < 3; index += 1) {
    const middle = midpoint(points[index], points[index + 1]);
    const left = {
      x: middle.x - horizontal.x * (half + width * 0.02),
      y: middle.y - horizontal.y * (half + width * 0.02),
    };
    primitives.push({
      kind: "label",
      at: left,
      text: `${(shares[index] * 100).toFixed(1)}%`,
      align: "end",
      tone: "accent",
    });
  }
  points.forEach((point, index) => {
    primitives.push({
      kind: "label",
      at: { x: point.x + horizontal.x * (half + width * 0.02), y: point.y + horizontal.y * (half + width * 0.02) },
      text: name(ids[index]),
      align: "start",
      tone: "muted",
    });
  });

  return {
    primitives,
    missing: [],
    caption: `Thirds ${(shares[0] * 100).toFixed(1)} / ${(shares[1] * 100).toFixed(1)} / ${(shares[2] * 100).toFixed(1)}% · max deviation ${fmt(maxDeviation)} pp from equal thirds`,
    values: [
      { label: "Upper third", value: `${(shares[0] * 100).toFixed(1)}%`, hint: "trichion → glabella" },
      { label: "Middle third", value: `${(shares[1] * 100).toFixed(1)}%`, hint: "glabella → subnasale" },
      { label: "Lower third", value: `${(shares[2] * 100).toFixed(1)}%`, hint: "subnasale → menton" },
      { label: "Deviation", value: `${fmt(maxDeviation)} pp`, hint: "largest difference from 33.3%" },
    ],
  };
};

// ------------------------------------------------------------------------------------------------- fifths

const buildFifths = ({ resolver: r }: GuideContext): GuideResult => {
  const missing = missingOf(r, ["zygion.l", "zygion.r"]);
  if (missing.length) {
    return { primitives: [], missing, caption: null, values: [] };
  }
  const left = r.get("zygion.l")!;
  const right = r.get("zygion.r")!;
  const span = distance(left, right);
  const center = midpoint(left, right);
  const up = facialUp(r);
  const along = normalize(sub(right, left));

  const top = r.pick("trichion", "glabella");
  const bottom = r.get("menton");
  const verticalHalf = top && bottom ? Math.abs(dot(sub(bottom, top), up)) / 2 + span * 0.04 : span * 0.66;

  const primitives: OverlayPrimitive[] = [];
  // Boundary rules at 1/5 … 4/5, drawn parallel to the facial axis.
  for (let fifth = 1; fifth <= 4; fifth += 1) {
    const t = fifth / 5 - 0.5;
    const base = { x: center.x + along.x * span * t, y: center.y + along.y * span * t };
    const rule: Segment = {
      a: { x: base.x - up.x * verticalHalf, y: base.y - up.y * verticalHalf },
      b: { x: base.x + up.x * verticalHalf, y: base.y + up.y * verticalHalf },
    };
    primitives.push({ kind: "segment", from: rule.a, to: rule.b, tone: "muted", dashed: true });
    primitives.push({
      kind: "label",
      // Just inside the top edge: outside the rule would fall off-frame when the face fills the shot.
      at: { x: rule.b.x - up.x * span * 0.035, y: rule.b.y - up.y * span * 0.035 },
      text: `${fifth}/5`,
      align: "middle",
      tone: "muted",
    });
  }

  // The measured intercanthal span, projected onto the same axis, is the useful comparison here.
  const intercantal = r.has("endocanthion.l", "endocanthion.r")
    ? Math.abs(dot(sub(r.get("endocanthion.r")!, r.get("endocanthion.l")!), along))
    : null;
  let caption = `Five equal fifths of ${fmt(span, 0)} px (${fmt(span / 5, 0)} px each)`;
  const values: GuideValue[] = [
    { label: "Face width", value: `${fmt(span, 0)} px` },
    { label: "One fifth", value: `${fmt(span / 5, 0)} px` },
  ];

  if (intercantal !== null && span > 0) {
    const share = (intercantal / span) * 100;
    const innerL = r.get("endocanthion.l")!;
    const innerR = r.get("endocanthion.r")!;
    const innerMid = midpoint(innerL, innerR);
    primitives.push({
      kind: "segment",
      from: { x: innerMid.x - up.x * verticalHalf, y: innerMid.y - up.y * verticalHalf },
      to: { x: innerMid.x + up.x * verticalHalf, y: innerMid.y + up.y * verticalHalf },
      tone: "accent",
      dashed: true,
      label: `ICD ${share.toFixed(1)}%`,
    });
    caption += ` · intercanthal span ${share.toFixed(1)}% (canon 20%)`;
    values.push({ label: "Intercanthal span", value: `${share.toFixed(1)}%`, hint: "canonical fifth = 20%" });
  }

  return { primitives, missing: [], caption, values };
};

// ------------------------------------------------------------------------------------------------ midline

const buildMidline = ({ resolver: r, width, height }: GuideContext): GuideResult => {
  const axis = r.symmetryAxis();
  const faceWidth = r.bizygomaticWidth();
  if (!axis || !faceWidth) {
    return {
      primitives: [],
      missing: missingOf(r, ["endocanthion.l", "endocanthion.r"]),
      caption: "Needs at least one homologous landmark pair (and a measurable face width) to estimate the midline.",
      values: [],
    };
  }

  const line = acrossImage(axis, width, height);
  const primitives: OverlayPrimitive[] = [
    { kind: "line", through: line, tone: "accent" },
    { kind: "label", at: edgeLabelPoint(line, width, height), text: "symmetry axis", align: "middle", tone: "accent" },
  ];

  const pairs: { left: string; right: string; deviation: number; normalized: number }[] = [];
  for (const [leftId, rightId] of HOMOLOGOUS_PAIRS) {
    const pl = r.get(leftId);
    const pr = r.get(rightId);
    if (!pl || !pr) continue;
    const dl = signedDistance(pl, axis);
    const dr = signedDistance(pr, axis);
    const deviation = Math.abs(dl + dr) / 2;
    pairs.push({ left: leftId, right: rightId, deviation, normalized: deviation / faceWidth });
  }

  const meanNormalized = pairs.length ? pairs.reduce((acc, pair) => acc + pair.normalized, 0) / pairs.length : 0;
  const worst = [...pairs].sort((a, b) => b.normalized - a.normalized).slice(0, 4);

  for (const pair of worst) {
    if (pair.normalized < 0.002) continue;
    const pl = r.get(pair.left)!;
    const pr = r.get(pair.right)!;
    primitives.push({
      kind: "segment",
      from: pl,
      to: pr,
      tone: pair.normalized > 0.01 ? "warn" : "muted",
      dashed: true,
      label: pair.normalized > 0.004 ? `${(pair.normalized * 100).toFixed(2)}%` : undefined,
    });
  }

  const outlierCount = pairs.filter((pair) => pair.normalized > 0.01).length;
  return {
    primitives,
    missing: [],
    caption: `${pairs.length} homologous pairs · mean asymmetry ${(meanNormalized * 100).toFixed(2)}% of face width${
      outlierCount ? ` · ${outlierCount} pair${outlierCount === 1 ? "" : "s"} above 1%` : ""
    }`,
    values: [
      {
        label: "Mean asymmetry",
        value: `${(meanNormalized * 100).toFixed(2)}%`,
        hint: "mean |dL + dR| / 2 ÷ face width",
      },
      {
        label: "Largest pair",
        value: worst.length ? `${(worst[0].normalized * 100).toFixed(2)}%` : "—",
        hint: worst.length ? `${name(worst[0].left)} / ${name(worst[0].right)}` : undefined,
      },
      { label: "Pairs measured", value: `${pairs.length}` },
    ],
  };
};

/**
 * A point on the extended reference line near the top edge of the image, so the label sits at the
 * margin instead of on top of the face. Falls back to the line midpoint.
 */
const edgeLabelPoint = (line: Segment, width: number, height: number): Point => {
  const dir = normalize(sub(line.b, line.a));
  if (Math.abs(dir.y) > 1e-3) {
    for (const y of [height * 0.045, height * 0.955]) {
      const t = (y - line.a.y) / dir.y;
      const x = line.a.x + dir.x * t;
      if (x >= 0 && x <= width) return { x, y };
    }
  }
  return midpoint(line.a, line.b);
};

const signedDistance = (point: Point, axis: Segment): number => {
  const dx = axis.b.x - axis.a.x;
  const dy = axis.b.y - axis.a.y;
  const length = Math.hypot(dx, dy) || 1;
  return ((point.x - axis.a.x) * dy - (point.y - axis.a.y) * dx) / length;
};

// ------------------------------------------------------------------------------------------------ eye line

const buildEyeLine = ({ resolver: r, width, height }: GuideContext): GuideResult => {
  const missing = missingOf(r, ["pupil.l", "pupil.r"]);
  if (missing.length) {
    return { primitives: [], missing, caption: null, values: [] };
  }
  const left = r.get("pupil.l")!;
  const right = r.get("pupil.r")!;
  const segment: Segment = { a: left, b: right };
  const along = sub(right, left);
  const up = facialUp(r);
  const horizontalPart = Math.abs(dot(along, { x: -up.y, y: up.x }));
  const tilt = horizontalPart < 1e-6 ? 0 : (Math.atan2(dot(along, up), horizontalPart) * 180) / Math.PI;
  const ipd = distance(left, right);
  const faceWidth = r.bizygomaticWidth();
  const share = faceWidth ? (ipd / faceWidth) * 100 : null;

  const primitives: OverlayPrimitive[] = [
    {
      kind: "line",
      through: acrossImage(segment, width, height),
      tone: "muted",
      label: `${Math.abs(tilt) < 0.05 ? "level" : `${tilt > 0 ? "+" : ""}${tilt.toFixed(1)}° tilt`}`,
    },
    {
      kind: "segment",
      from: left,
      to: right,
      tone: "accent",
      label: `${fmt(ipd, 0)} px${share ? ` · ${share.toFixed(1)}% of width` : ""}`,
    },
  ];

  return {
    primitives,
    missing: [],
    caption: `Interpupillary line: ${fmt(ipd, 0)} px${share ? ` (${share.toFixed(1)}% of face width)` : ""} · tilt ${
      tilt > 0 ? "+" : ""
    }${tilt.toFixed(1)}° (positive = right eye higher on screen)`,
    values: [
      { label: "Interpupillary distance", value: `${fmt(ipd, 0)} px` },
      { label: "Share of face width", value: share ? `${share.toFixed(1)}%` : "—" },
      { label: "Tilt", value: `${tilt > 0 ? "+" : ""}${tilt.toFixed(1)}°` },
    ],
  };
};

// ------------------------------------------------------------------------------------------------ planes

const buildProfilePlanes = ({ resolver: r, width, height }: GuideContext): GuideResult => {
  const tragion = r.pick("tragion.l", "tragion.r");
  const orbitale = r.get("orbitale");
  const nasion = r.get("nasion");
  const pogonion = r.get("pogonion");
  const gonion = r.pick("gonion.l", "gonion.r");
  const menton = r.get("menton");

  const missing: string[] = [];
  if (!tragion || !orbitale) missing.push(...missingOf(r, ["tragion.l", "orbitale"]));
  if (!nasion) missing.push("nasion");
  if (!pogonion) missing.push("pogonion");
  if (!gonion) missing.push(...missingOf(r, ["gonion.l", "gonion.r"]));
  if (!menton) missing.push("menton");

  const primitives: OverlayPrimitive[] = [];
  const values: GuideValue[] = [];
  const notes: string[] = [];

  const fh = frankfurtHorizontal(r);
  if (fh) {
    primitives.push({
      kind: "line",
      through: acrossImage(fh, width, height),
      tone: "muted",
      label: "Frankfurt horizontal",
    });
  }

  const facial: Segment | null = nasion && pogonion ? { a: nasion, b: pogonion } : null;
  const mandible: Segment | null = gonion && menton ? { a: gonion, b: menton } : null;

  if (facial) {
    primitives.push({
      kind: "line",
      through: acrossImage(facial, width, height),
      tone: "accent",
      label: "facial plane",
    });
    if (fh) {
      const angle = angleBetweenSegments(fh, facial);
      values.push({ label: "Facial plane to FH", value: `${angle.toFixed(1)}°`, hint: "0° would be parallel" });
      notes.push(`facial plane ${angle.toFixed(1)}° to FH`);
    }
  }

  if (mandible) {
    primitives.push({
      kind: "line",
      through: acrossImage(mandible, width, height),
      tone: "manual",
      label: "mandibular plane",
    });
    if (fh) {
      const angle = angleBetweenSegments(fh, mandible);
      values.push({ label: "Mandibular plane", value: `${angle.toFixed(1)}°`, hint: "angle to FH, commonly 20–30°" });
      notes.push(`mandibular plane ${angle.toFixed(1)}° to FH`);

      const intersection = intersectLines(fh, mandible);
      if (intersection) {
        const arcLength = Math.min(distance(tragion!, orbitale!), distance(gonion!, menton!)) * 0.6;
        const towardOrbitale = normalize(sub(orbitale!, intersection));
        const towardMenton = normalize(sub(menton!, intersection));
        primitives.push({
          kind: "arc",
          vertex: intersection,
          from: { x: intersection.x + towardOrbitale.x * arcLength, y: intersection.y + towardOrbitale.y * arcLength },
          to: { x: intersection.x + towardMenton.x * arcLength, y: intersection.y + towardMenton.y * arcLength },
          label: `${angle.toFixed(1)}°`,
          tone: "manual",
        });
      }
    }
  }

  return {
    primitives,
    missing: [...new Set(missing)],
    caption: notes.length ? `Profile planes · ${notes.join(" · ")}` : null,
    values,
  };
};

// ------------------------------------------------------------------------------------------------ registry

export const GUIDES: readonly GuideDefinition[] = [
  {
    id: "thirds",
    label: "Facial thirds",
    short: "Thirds",
    description:
      "Trichion, glabella, subnasale and menton rules with the measured share of each third. Rules are drawn perpendicular to the estimated facial axis, so head roll does not distort them.",
    views: ["front", "threeQuarter"],
    build: buildThirds,
  },
  {
    id: "fifths",
    label: "Facial fifths",
    short: "Fifths",
    description:
      "Bizygomatic width divided into five equal vertical bands, with the measured intercanthal span drawn on top for comparison with the canonical central fifth.",
    views: ["front", "threeQuarter"],
    build: buildFifths,
  },
  {
    id: "midline",
    label: "Symmetry axis",
    short: "Midline",
    description:
      "The estimated facial midline plus connector lines for the most asymmetric homologous pairs, labelled as a percentage of face width.",
    views: ["front", "threeQuarter"],
    build: buildMidline,
  },
  {
    id: "eyeLine",
    label: "Interpupillary line",
    short: "Eye line",
    description: "Line through both pupil centres with interpupillary distance, share of face width and canthal tilt.",
    views: ["front", "threeQuarter"],
    build: buildEyeLine,
  },
  {
    id: "profilePlanes",
    label: "Profile planes",
    short: "Planes",
    description:
      "Frankfurt horizontal, facial plane (nasion → pogonion) and mandibular plane (gonion → menton), with their angles and an arc at the mandibular/FH intersection.",
    views: ["side"],
    build: buildProfilePlanes,
  },
];

export const GUIDE_BY_ID: Readonly<Record<GuideId, GuideDefinition>> = Object.freeze(
  Object.fromEntries(GUIDES.map((guide) => [guide.id, guide])) as Record<GuideId, GuideDefinition>,
);

export const guidesForView = (view: ViewType): GuideDefinition[] =>
  GUIDES.filter((guide) => guide.views.includes(view));

/** Build every requested guide for one view, skipping ids that do not apply to it. */
export const buildGuides = (ids: Iterable<GuideId>, context: GuideContext): { id: GuideId; result: GuideResult }[] => {
  const requested = new Set(ids);
  return GUIDES.filter((guide) => requested.has(guide.id) && guide.views.includes(context.resolver.view)).map(
    (guide) => ({ id: guide.id, result: guide.build(context) }),
  );
};
