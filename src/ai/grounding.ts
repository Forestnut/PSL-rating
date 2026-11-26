"use client";

/**
 * Grounding block for FaceGPT.
 *
 * Built entirely from the deterministic computation of one analysis. It is deliberately verbose about
 * provenance and limitations so a model cannot present a score as a measurement or a norm.
 */
import type { Analysis } from "@/domain/analysis/types";
import type { AnalysisComputation } from "@/domain/analysis/compute";
import { FEATURE_BY_ID } from "@/domain/features/catalog";
import { describeCoverage } from "@/domain/scoring/describe";
import { viewList } from "@/domain/scoring/engine";

/** The model is told how many inputs are missing in total, so a truncated list is never mistaken for a complete one. */
const MISSING_INPUT_LIMIT = 20;

const fmt = (value: number | null, unit: string): string => {
  if (value === null) return "not available";
  if (unit === "deg") return `${value.toFixed(1)}°`;
  if (unit === "percent") return `${(value * 100).toFixed(1)}%`;
  return value.toFixed(3);
};

export const buildGrounding = (analysis: Analysis, computation: AnalysisComputation): string => {
  const { scores } = computation;
  const lines: string[] = [];

  lines.push(`ANALYSIS: ${analysis.name}`);
  lines.push(`Created ${new Date(analysis.createdAt).toISOString()}; last updated ${new Date(analysis.updatedAt).toISOString()}.`);
  lines.push(
    `Images: ${analysis.images.map((image) => `${image.role}${image.quality ? ` (quality ${image.quality.overall}/100)` : ""}`).join(", ") || "none"}.`
  );
  lines.push(
    `Scoring profile: ${scores.profileName} v${scores.profileVersion} (${scores.scale.label}); aggregation ${analysis.profile.aggregation}; missing-data policy ${analysis.profile.missingData}.`
  );
  const coverage = describeCoverage(scores);
  lines.push(
    `Overall internal score: ${scores.raw === null ? "not computable" : `${scores.raw.toFixed(1)}/100`}; displayed ${scores.display === null ? "—" : scores.display.toFixed(scores.scale.decimals)}${scores.scale.suffix ?? ""}; tier “${scores.tier}”; model coverage ${coverage.model}${coverage.photo === null ? "" : `; photo coverage ${coverage.photo}`}.`
  );
  lines.push(
    "Model coverage is the share of the scoring model that was evaluated at all. Photo coverage is the share of what the supplied photographs allow."
  );
  if (coverage.note) {
    lines.push(`${coverage.note} Say so whenever you quote the overall score: it describes the evaluated part only.`);
  }
  lines.push("");
  lines.push("PILLARS");
  for (const pillar of scores.pillars) {
    lines.push(
      `- ${pillar.label}: ${pillar.score === null ? "not computable" : `${pillar.score.toFixed(0)}/100`} (weight ${Math.round(pillar.weight * 100)}%, coverage ${Math.round(pillar.coverage * 100)}%${pillar.manualOverride ? ", manually overridden" : ""})`
    );
  }

  const withValues = computation.scoringResults.filter((result) => result.value !== null);
  const outside = withValues
    .filter((result) => result.score !== null && result.score < 70)
    .sort((a, b) => (a.score ?? 0) - (b.score ?? 0));

  lines.push("");
  lines.push(`MEASURED VALUES (${withValues.length} of ${computation.scoringResults.length} metrics could be evaluated)`);
  for (const result of withValues.slice(0, 40)) {
    const reference = result.reference
      ? result.reference.kind === "band"
        ? `band ${result.reference.min}–${result.reference.max}`
        : result.reference.kind === "minimum"
          ? `min ${result.reference.min}`
          : result.reference.kind === "maximum"
            ? `max ${result.reference.max}`
            : `target ${result.reference.target}`
      : "no reference";
    // A front metric read from a three-quarter image is not a front-view value; say where it was measured.
    const measuredOn = result.sourceView ? `measured on the ${viewList([result.sourceView])} image (a ${viewList([result.view])}-view metric)` : `view ${result.view}`;
    lines.push(
      `- ${result.label} [${result.metricId}] = ${result.formatted} · ${reference} (${result.reference?.evidence ?? "n/a"}) · score ${result.score === null ? "—" : result.score.toFixed(0)} · reliability ${Math.round(result.reliability * 100)}% · ${result.provenance} · ${measuredOn}`
    );
  }

  if (outside.length > 0) {
    lines.push("");
    lines.push("FURTHEST FROM REFERENCE BAND");
    for (const result of outside.slice(0, 8)) {
      lines.push(`- ${result.label}: ${result.formatted} (score ${result.score?.toFixed(0)}), band ${result.reference?.min ?? "?"}–${result.reference?.max ?? "?"}, evidence ${result.reference?.evidence ?? "n/a"}`);
    }
  }

  if (analysis.featureRatings.length > 0) {
    lines.push("");
    lines.push("FEATURE RATINGS (observational, not measured)");
    for (const rating of analysis.featureRatings) {
      lines.push(
        `- ${FEATURE_BY_ID[rating.featureId]?.label ?? rating.featureId}: ${Math.round(rating.value)}/100 · source ${rating.source}${rating.model ? ` (${rating.model})` : ""}${rating.note ? ` · note: ${rating.note}` : ""}`
      );
    }
  }

  if (analysis.measurements.length > 0) {
    lines.push("");
    lines.push("MANUAL MEASUREMENTS");
    for (const measurement of computation.measurements.slice(0, 20)) {
      lines.push(`- ${measurement.measurement.name} (${measurement.measurement.kind}, ${measurement.measurement.view}): ${measurement.formatted}`);
    }
  }

  if (scores.missing.length > 0) {
    lines.push("");
    lines.push(`MISSING INPUTS (${scores.missing.length}; do not invent these)`);
    if (coverage.actions.length > 0) {
      lines.push("What would supply them:");
      for (const action of coverage.actions) lines.push(`  * ${action}`);
    }
    for (const item of scores.missing.slice(0, MISSING_INPUT_LIMIT)) {
      // Different inputs can share a display name; the id keeps two rows from reading as one.
      lines.push(`- ${item.label} [${item.id}]: ${item.reason}`);
    }
    if (scores.missing.length > MISSING_INPUT_LIMIT) {
      lines.push(`- …and ${scores.missing.length - MISSING_INPUT_LIMIT} more inputs that are also missing and not listed here.`);
    }
  }

  if (scores.notScored && scores.notScored.length > 0) {
    lines.push("");
    lines.push("COMPUTED BUT NOT SCORED (these cannot have influenced any score)");
    for (const item of scores.notScored) {
      lines.push(`- ${item.label} [${item.id}]${item.formattedValue ? ` = ${item.formattedValue}` : ""}: ${item.reason}`);
    }
  }

  const missingLandmarks = Object.entries(computation.missingLandmarks).flatMap(([view, ids]) =>
    ids.length ? [`${view}: ${ids.join(", ")}`] : []
  );
  if (missingLandmarks.length > 0) {
    lines.push("");
    lines.push("CORE LANDMARKS NOT PLACED");
    for (const line of missingLandmarks) lines.push(`- ${line}`);
  }

  lines.push("");
  lines.push("LIMITATIONS OF THIS DATA");
  lines.push("- Single-frame photographs cannot reveal focal length or perspective distortion.");
  lines.push("- Reference bands are population averages, often contested or heuristic; the evidence tag is given per metric.");
  lines.push("- Feature ratings are subjective and partly model-generated.");
  lines.push("- Nothing here is a medical finding, a health assessment or a statement about a person's worth.");

  return lines.join("\n");
};

export const suggestedPrompts = [
  "Which three measured proportions are furthest from their reference band, and what do they mean?",
  "Explain the difference between my harmony and angularity pillars without repeating numbers.",
  "What would a true profile photograph let me measure that I cannot measure now?",
  "Which of my measurements are least reliable, and how should I re-photograph to improve them?",
  "Summarise my analysis for a friend in five sentences, keeping the uncertainty visible.",
];
