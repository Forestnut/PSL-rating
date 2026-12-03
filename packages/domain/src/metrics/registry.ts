/**
 * Metric registry — the single place metric definitions are assembled and validated.
 *
 * New metrics are added by appending a definition to one of the category modules; nothing in the
 * UI needs to change because every screen reads from this registry.
 */
import { FRONT_METRICS } from "./front";
import { SIDE_METRICS } from "./side";
import { ANGULARITY_METRICS } from "./angularity";
import { DIMORPHISM_METRICS } from "./dimorphism";
import { EXTRA_METRICS } from "./extensions";
import type { MetricCategory, MetricDef } from "./types";
import { LANDMARK_BY_ID } from "../landmarks/catalog";
import { METRIC_CATEGORY_LABEL } from "../scoring/types";

export const ALL_METRICS: readonly MetricDef[] = Object.freeze([
  ...FRONT_METRICS,
  ...SIDE_METRICS,
  ...ANGULARITY_METRICS,
  ...DIMORPHISM_METRICS,
  ...EXTRA_METRICS,
]);

export const METRIC_BY_ID: Readonly<Record<string, MetricDef>> = Object.freeze(
  Object.fromEntries(ALL_METRICS.map((m) => [m.id, m])),
);

export interface MetricCollection {
  id: string;
  label: string;
  description: string;
  metricIds: readonly string[];
}

/** Curated groups used by the analysis pages. A metric can legitimately appear in more than one. */
export const METRIC_COLLECTIONS: Record<string, MetricCollection> = {
  "harmony.front": {
    id: "harmony.front",
    label: "Front harmony",
    description: "Vertical and horizontal proportions measured on a front-on photograph.",
    metricIds: ALL_METRICS.filter((m) => m.category === "harmony.front.balance").map((m) => m.id),
  },
  "harmony.side": {
    id: "harmony.side",
    label: "Side harmony",
    description: "Profile angles and lip/chin relationships, measured relative to the Frankfurt horizontal.",
    metricIds: ALL_METRICS.filter((m) => m.category === "harmony.side").map((m) => m.id),
  },
  angularity: {
    id: "angularity",
    label: "Angularity",
    description: "Bone-structure geometry: mandible, chin, cheekbones and submental contour.",
    metricIds: [
      ...ALL_METRICS.filter((m) => m.category === "angularity").map((m) => m.id),
      "harmony.bigonialWidth",
      "harmony.malarWidth",
      "harmony.chinWidth",
    ],
  },
  dimorphism: {
    id: "dimorphism",
    label: "Dimorphism",
    description: "Sex-typical shape descriptors scored against the target presentation chosen in settings.",
    metricIds: ALL_METRICS.filter((m) => m.category === "dimorphism").map((m) => m.id),
  },
  symmetry: {
    id: "symmetry",
    label: "Symmetry",
    description:
      "Bilateral deviation of homologous landmarks from the estimated facial midline, overall and per region.",
    metricIds: ALL_METRICS.filter((m) => m.category === "symmetry").map((m) => m.id),
  },
};

export const METRICS_BY_CATEGORY = (category: MetricCategory): MetricDef[] =>
  ALL_METRICS.filter((m) => m.category === category);

/** Metric ids grouped by their UI group inside a view, preserving declaration order. */
export const groupedMetrics = (defs: readonly MetricDef[]): { group: string; metrics: MetricDef[] }[] => {
  const groups = new Map<string, MetricDef[]>();
  for (const m of defs) {
    const list = groups.get(m.group) ?? [];
    list.push(m);
    groups.set(m.group, list);
  }
  return [...groups.entries()].map(([group, metrics]) => ({ group, metrics }));
};

export const categoryLabel = (category: MetricCategory): string => METRIC_CATEGORY_LABEL[category] ?? category;

export interface RegistryValidationIssue {
  severity: "error" | "warning";
  message: string;
}

/**
 * Static validation of the catalogue. Run in tests and exposed in the developer diagnostics panel
 * so a malformed definition can never ship silently.
 */
export const validateRegistry = (): RegistryValidationIssue[] => {
  const issues: RegistryValidationIssue[] = [];
  const seen = new Set<string>();
  for (const metric of ALL_METRICS) {
    if (seen.has(metric.id)) issues.push({ severity: "error", message: `Duplicate metric id: ${metric.id}` });
    seen.add(metric.id);
    if (metric.views.length === 0) issues.push({ severity: "error", message: `${metric.id} declares no views` });
    if (metric.sources.length === 0)
      issues.push({ severity: "error", message: `${metric.id} declares no source landmarks` });
    for (const source of metric.sources) {
      if (!LANDMARK_BY_ID[source]) {
        issues.push({ severity: "error", message: `${metric.id} references unknown landmark "${source}"` });
      }
    }
    if (metric.reference && metric.reference.kind === "band") {
      const { min, max } = metric.reference;
      if (min !== undefined && max !== undefined && min >= max) {
        issues.push({ severity: "error", message: `${metric.id} has an inverted reference band` });
      }
    }
    if (!metric.formula.trim()) issues.push({ severity: "warning", message: `${metric.id} has no formula text` });
    if (metric.weight < 0) issues.push({ severity: "warning", message: `${metric.id} has a negative weight` });
  }
  return issues;
};
