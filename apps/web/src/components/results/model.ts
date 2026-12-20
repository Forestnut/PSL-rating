/** What the results screen shows: which metrics belong to which tab, and where on the photograph a metric lives. */
import { METRIC_BY_ID, METRIC_COLLECTIONS } from "@facelab/domain/metrics/registry";
import type { AnalysisComputation } from "@facelab/domain/analysis/compute";
import type { MetricResult } from "@facelab/domain/metrics/types";
import type { LandmarkResolver } from "@facelab/domain/landmarks/resolver";
import type { MetricOverlay, OverlayPrimitive } from "@facelab/domain/metrics/overlay";
import type { Point } from "@facelab/domain/geometry";
import { LANDMARK_BY_ID } from "@facelab/domain/landmarks/catalog";
import { pickLocale, type Locale } from "@/lib/i18n";

export type StudioTab = "front" | "side" | "angularity" | "dimorphism" | "symmetry";

export const STUDIO_TABS: readonly {
  id: StudioTab;
  label: string;
  collection: string;
  /** The score pillar the tab belongs to. */
  pillar: string;
  hint: string;
}[] = [
  {
    id: "front",
    label: "Front",
    collection: "harmony.front",
    pillar: "harmony.front.balance",
    hint: "Proportions on a front-on photograph",
  },
  {
    id: "side",
    label: "Profile",
    collection: "harmony.side",
    pillar: "harmony.side",
    hint: "Angles and lip–chin relationships in profile",
  },
  {
    id: "angularity",
    label: "Bone structure",
    collection: "angularity",
    pillar: "angularity",
    hint: "Jaw, chin and cheekbone geometry",
  },
  {
    id: "dimorphism",
    label: "Dimorphism",
    collection: "dimorphism",
    pillar: "dimorphism",
    hint: "Sex-typical shape",
  },
  {
    id: "symmetry",
    label: "Symmetry",
    collection: "symmetry",
    pillar: "symmetry",
    hint: "Left–right balance",
  },
];

const STUDIO_TAB_PL: Record<StudioTab, { label: string; hint: string }> = {
  front: { label: "Przód", hint: "Proporcje na zdjęciu z przodu" },
  side: { label: "Profil", hint: "Kąty i relacje warg oraz brody w profilu" },
  angularity: { label: "Struktura", hint: "Geometria żuchwy, brody i kości policzkowych" },
  dimorphism: { label: "Dymorfizm", hint: "Cechy typowe dla płci" },
  symmetry: { label: "Symetria", hint: "Balans lewa–prawa strona" },
};

export const studioTabLabel = (tab: StudioTab, locale: Locale): string => {
  const entry = STUDIO_TABS.find((t) => t.id === tab);
  if (!entry) return tab;
  return locale === "pl" ? STUDIO_TAB_PL[tab].label : entry.label;
};

export const studioTabHint = (tab: StudioTab, locale: Locale): string => {
  const entry = STUDIO_TABS.find((t) => t.id === tab);
  if (!entry) return "";
  return pickLocale(locale, { en: entry.hint, pl: STUDIO_TAB_PL[tab].hint });
};

export const isStudioTab = (value: string | null): value is StudioTab => STUDIO_TABS.some((t) => t.id === value);

export const NEEDS_ATTENTION_BELOW = 70;
export const needsAttention = (r: MetricResult): boolean => r.score !== null && r.score < NEEDS_ATTENTION_BELOW;

/** The metrics of a tab, one result each, in the order the registry lists them. */
export const resultsForTab = (computation: AnalysisComputation, tab: StudioTab): MetricResult[] => {
  const collection = STUDIO_TABS.find((t) => t.id === tab)!.collection;
  const ids = METRIC_COLLECTIONS[collection]?.metricIds ?? [];
  const pool = new Map<string, MetricResult>();
  for (const r of computation.scoringResults) if (!pool.has(r.metricId)) pool.set(r.metricId, r);
  for (const view of ["front", "threeQuarter", "side"] as const) {
    for (const r of computation.resultsByView[view] ?? []) if (!pool.has(r.metricId)) pool.set(r.metricId, r);
  }
  return ids.map((id) => pool.get(id)).filter((r): r is MetricResult => !!r);
};

/** The drawing for a metric: its own construction, or the landmarks it reads joined up. */
export const overlayFor = (metricId: string, resolver: LandmarkResolver | undefined): MetricOverlay | null => {
  const def = METRIC_BY_ID[metricId];
  if (!def || !resolver) return null;
  try {
    const explicit = def.overlay?.(resolver);
    if (explicit) return explicit;
    const primitives: OverlayPrimitive[] = [];
    const points = def.sources
      .map((id) => ({ id, p: resolver.get(id) }))
      .filter((entry): entry is { id: string; p: { x: number; y: number } } => !!entry.p);
    for (const point of points)
      primitives.push({ kind: "point", at: point.p, label: LANDMARK_BY_ID[point.id]?.abbr ?? point.id });
    // Formulas read landmarks in pairs (a length over a length), so the pairs are joined: the eye sees
    // what is measured. A lone last landmark stays a dot.
    for (let i = 0; i + 1 < points.length; i += 2)
      primitives.push({ kind: "segment", from: points[i].p, to: points[i + 1].p, tone: i === 0 ? "accent" : "manual" });
    return primitives.length ? { primitives } : null;
  } catch {
    return null;
  }
};

/** The profile measurements that read at a glance, in the order they are drawn: contour first, then lips, then the jaw and neck. */
export const KEY_PROFILE_METRICS: readonly string[] = [
  "profile.nasofrontal",
  "profile.nasolabial",
  "profile.eLineUpper",
  "profile.facialConvexity",
  "profile.chinProjection",
  "profile.gonialAngle",
  "profile.cervicomentalAngle",
];

/**
 * All the key constructions of a tab drawn together on one photograph, each quiet, so the whole
 * profile can be read at once. Only the profile has one: the front tab's measures cross each other.
 */
export const overviewFor = (tab: StudioTab, resolver: LandmarkResolver | undefined): MetricOverlay | null => {
  if (tab !== "side" || !resolver) return null;
  const primitives: OverlayPrimitive[] = [];
  for (const id of KEY_PROFILE_METRICS) {
    const overlay = overlayFor(id, resolver);
    if (!overlay) continue;
    for (const primitive of overlay.primitives) {
      if (primitive.kind === "label") continue;
      primitives.push({ ...primitive, tone: "muted", label: undefined });
    }
  }
  return primitives.length ? { primitives, caption: "Key profile lines together" } : null;
};

const pointsOf = (primitive: OverlayPrimitive): Point[] => {
  switch (primitive.kind) {
    case "point":
      return [primitive.at];
    case "segment":
      return [primitive.from, primitive.to];
    case "line":
      return [primitive.through.a, primitive.through.b];
    case "arc":
      return [primitive.vertex, primitive.from, primitive.to];
    default:
      return [];
  }
};

/** Where to look: the centre and radius, in image pixels, of what a metric draws. */
export const focusOf = (overlay: MetricOverlay | null, width: number, height: number) => {
  const whole = { center: { x: width / 2, y: height / 2 }, radius: Math.max(width, height) };
  if (!overlay) return whole;
  if (overlay.focus) return overlay.focus;
  // Lines run to the edge of the picture; only the points they pass through say where the detail is.
  const pts = overlay.primitives.flatMap(pointsOf).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (pts.length === 0) return whole;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return {
    center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
    radius: Math.max(maxX - minX, maxY - minY) / 2,
  };
};

/** Zoom and offset (in fractions of the frame) that bring a focus into view, never past the photograph's edge. */
export const frameFor = (focus: { center: Point; radius: number }, width: number, height: number) => {
  const span = Math.min(width, height);
  // The detail fills about 55% of the frame, and the zoom stays between "whole face" and 2.1×.
  const scale = Math.max(1, Math.min(2.1, (0.55 * span) / Math.max(focus.radius, span * 0.06)));
  const clamp = (v: number) => Math.max(1 - scale, Math.min(0, v));
  return {
    scale,
    x: clamp(0.5 - (scale * focus.center.x) / width),
    y: clamp(0.5 - (scale * focus.center.y) / height),
  };
};
