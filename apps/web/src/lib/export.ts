/**
 * Export helpers.
 *
 * JSON exports are the round-trip format (everything, including images as base64). CSV and Markdown are
 * one-way artefacts for sharing or archiving. Every export states the engine version and the scoring
 * profile snapshot so a reader can tell how the numbers were produced.
 */
import { newestScoredSnapshot } from "@facelab/domain/analysis/snapshots";
import type { Analysis, AnalysisSnapshot } from "@facelab/domain/analysis/types";
import type { AnalysisComputation } from "@facelab/domain/analysis/compute";
import { ENGINE_VERSION } from "@facelab/domain/analysis/types";
import { FEATURE_BY_ID } from "@facelab/domain/features/catalog";
import { METRIC_BY_ID } from "@facelab/domain/metrics/registry";
import { coverageLine, describeCoverage } from "@facelab/domain/scoring/describe";
import { INPUT_STATE_LABEL } from "@facelab/domain/scoring/types";

export const downloadBlob = (blob: Blob, filename: string) => {
  if (typeof document === "undefined") return;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
};

export const downloadText = (text: string, filename: string, mime = "text/plain;charset=utf-8") =>
  downloadBlob(new Blob([text], { type: mime }), filename);

export const downloadJson = (data: unknown, filename: string) =>
  downloadText(JSON.stringify(data, null, 2), filename, "application/json");

export const slugify = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "analysis";

const csvCell = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export const metricsToCsv = (analysis: Analysis, computation: AnalysisComputation): string => {
  const header = [
    "metric_id",
    "label",
    "group",
    "view",
    "value",
    "formatted",
    "unit",
    "score",
    "reliability",
    "provenance",
    "reference_kind",
    "reference_min",
    "reference_max",
    "reference_evidence",
    "deviation_relative",
    "override_score",
    // Appended, so the columns before it keep their positions. `view` is the view the metric is filed
    // under; `measured_on` is the photograph the value was read from, which can be another one.
    "measured_on",
    "state",
  ];
  const stateById = new Map(
    [...computation.scores.pillars, ...computation.scores.regions].flatMap((owner) =>
      owner.contributions.map((c) => [c.id, c.state] as const),
    ),
  );
  const rows = computation.scoringResults.map((result) => {
    const reference = result.reference;
    return [
      result.metricId,
      result.label,
      result.group,
      result.view,
      result.value,
      result.formatted,
      result.unit,
      result.score,
      result.reliability,
      result.provenance,
      reference?.kind,
      reference?.min,
      reference?.max,
      reference?.evidence,
      result.deviation?.relative,
      result.override?.score,
      result.sourceView ?? result.view,
      // Custom metrics have no weight in any profile and therefore no state among its inputs.
      stateById.get(result.metricId) ?? "not-scored",
    ];
  });
  const featureHeader = ["feature_id", "label", "value", "source", "model", "note", "at"];
  const featureRows = analysis.featureRatings.map((rating) => [
    rating.featureId,
    FEATURE_BY_ID[rating.featureId]?.label ?? rating.featureId,
    rating.value,
    rating.source,
    rating.model,
    rating.note,
    new Date(rating.at).toISOString(),
  ]);
  return [
    `# FaceLab export · analysis: ${analysis.name}`,
    `# engine ${ENGINE_VERSION} · profile ${analysis.profile.name} v${analysis.profile.version}`,
    `# exported ${new Date().toISOString()}`,
    "",
    "METRICS",
    header.map(csvCell).join(","),
    ...rows.map((row) => row.map(csvCell).join(",")),
    "",
    "FEATURES",
    featureHeader.map(csvCell).join(","),
    ...featureRows.map((row) => row.map(csvCell).join(",")),
  ].join("\n");
};

export const measurementsToCsv = (computation: AnalysisComputation): string => {
  const header = ["name", "kind", "view", "value", "unit", "formatted", "landmarks", "error"];
  const rows = computation.measurements.map((result) => [
    result.measurement.name,
    result.measurement.kind,
    result.measurement.view,
    result.value,
    result.unit,
    result.formatted,
    [...result.measurement.landmarkIds, ...(result.measurement.secondaryIds ?? [])].join("|"),
    result.error,
  ]);
  return [header.map(csvCell).join(","), ...rows.map((row) => row.map(csvCell).join(","))].join("\n");
};

const table = (rows: string[][], headers: string[]): string =>
  [
    `| ${headers.join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.map((cell) => cell.replace(/\|/g, "\\|")).join(" | ")} |`),
  ].join("\n");

export const analysisToMarkdown = (analysis: Analysis, computation: AnalysisComputation): string => {
  const { scores } = computation;
  const snapshot = newestScoredSnapshot(analysis);
  const top = [...computation.scoringResults]
    .filter((r) => r.score !== null && r.value !== null)
    .sort((a, b) => (a.score ?? 0) - (b.score ?? 0))
    .slice(0, 8);

  const lines: string[] = [
    `# ${analysis.name}`,
    "",
    `Generated by FaceLab ${ENGINE_VERSION} · ${new Date().toLocaleString()}`,
    "",
    "> Experimental aesthetic assessment generated from a photograph. Not a medical assessment, not a diagnosis and not a statement about a person's worth. Reference bands are population averages; individual variation is wide.",
    "",
    "## Summary",
    "",
    `- Profile: **${scores.profileName}** v${scores.profileVersion} · scale ${scores.scale.label}`,
    `- Overall: **${scores.display === null ? "—" : scores.display.toFixed(scores.scale.decimals)}${scores.scale.suffix ?? ""}** (${scores.tier})`,
    ...(describeCoverage(scores).headline ? [`- Rests on: ${describeCoverage(scores).headline}`] : []),
    `- Coverage: ${coverageLine(scores)}`,
    ...(describeCoverage(scores).note ? [`- **${describeCoverage(scores).note}**`] : []),
    ...describeCoverage(scores).actions.map((action) => `  - ${action}`),
    `- Engine: ${ENGINE_VERSION}${snapshot ? ` · snapshot ${new Date(snapshot.createdAt).toLocaleString()}` : ""}`,
    "",
    "## Pillars",
    "",
    table(
      scores.pillars.map((pillar) => [
        pillar.label,
        pillar.score === null ? "—" : pillar.score.toFixed(0),
        `${Math.round(pillar.weight * 100)}%`,
        `${Math.round(pillar.coverage * 100)}%`,
        pillar.manualOverride ? "manual override" : "",
      ]),
      ["Pillar", "Score", "Weight", "Coverage", "Note"],
    ),
    "",
    ...(scores.missing.length === 0
      ? []
      : [
          `## Missing inputs (${scores.missing.length})`,
          "",
          "Not part of the score above. What the score does without them depends on the profile's missing-data policy.",
          "",
          table(
            scores.missing.map((item) => [
              item.label,
              item.id,
              item.state ? INPUT_STATE_LABEL[item.state] : "",
              item.reason,
            ]),
            ["Input", "Id", "State", "What is missing"],
          ),
          "",
        ]),
    ...(scores.notScored && scores.notScored.length > 0
      ? [
          "## Computed, not scored",
          "",
          table(
            scores.notScored.map((item) => [item.label, item.formattedValue ?? "—", item.reason]),
            ["Value", "Result", "Why it has no score"],
          ),
          "",
        ]
      : []),
    "## Values furthest from their reference band",
    "",
    table(
      top.map((result) => [
        result.label,
        result.formatted,
        result.reference
          ? `${result.reference.kind} ${result.reference.min ?? ""}${result.reference.max !== undefined ? `–${result.reference.max}` : ""}`.trim()
          : "—",
        result.score === null ? "—" : result.score.toFixed(0),
        `${Math.round(result.reliability * 100)}%`,
      ]),
      ["Metric", "Value", "Reference", "Score", "Reliability"],
    ),
    "",
    "## Measurements",
    "",
    table(
      computation.measurements
        .slice(0, 25)
        .map((result) => [
          result.measurement.name,
          result.measurement.kind,
          result.measurement.view,
          result.formatted,
          result.error ?? "",
        ]),
      ["Name", "Kind", "View", "Value", "Error"],
    ),
    "",
    "## Feature ratings",
    "",
    analysis.featureRatings.length === 0
      ? "_No features rated._"
      : table(
          analysis.featureRatings.map((rating) => [
            FEATURE_BY_ID[rating.featureId]?.label ?? rating.featureId,
            `${Math.round(rating.value)}/100`,
            rating.source,
            rating.note ?? "",
          ]),
          ["Feature", "Rating", "Source", "Note"],
        ),
    "",
    "## Method",
    "",
    `Landmarks were placed on ${analysis.images.length} image(s). Every geometric value is computed deterministically from those coordinates; no language model participates in measurement or scoring. Scores express distance from a reference band under a declared profile, using a ${analysis.profile.curve.kind} curve.`,
    "",
    "### How the overall score is built",
    "",
    ...scores.explanation.map((line) => `- ${line}`),
    "",
    "## Provenance of this document",
    "",
    "- Measured: landmark geometry (deterministic).",
    "- Derived: scores from the declared profile and its weights.",
    "- Manual: human ratings and overrides, always labelled.",
    "- AI: only text explanations and vision feature ratings, each stored with provider and model.",
  ];
  return lines.join("\n");
};

export const snapshotToJson = (snapshot: AnalysisSnapshot, analysisName: string) =>
  downloadJson(
    { analysis: analysisName, engineVersion: ENGINE_VERSION, snapshot },
    `${slugify(analysisName)}-snapshot-${snapshot.id}.json`,
  );

export const metricReferenceLabel = (metricId: string): string => {
  const def = METRIC_BY_ID[metricId];
  if (!def?.reference) return "—";
  const reference = def.reference;
  if (reference.kind === "band") return `${reference.min ?? "–"} – ${reference.max ?? "–"}`;
  if (reference.kind === "minimum") return `≥ ${reference.min}`;
  if (reference.kind === "maximum") return `≤ ${reference.max}`;
  return `≈ ${reference.target}`;
};
