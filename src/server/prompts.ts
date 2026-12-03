/**
 * Server-side prompt templates.
 *
 * The numeric facts in every prompt come from the deterministic engine and are supplied by the
 * client. The model is explicitly forbidden from recomputing, rounding away or inventing values —
 * it explains the numbers it was given and nothing else.
 */

export const HOUSE_RULES = `Non-negotiable rules:
- All geometry, ratios, angles and scores were computed deterministically before you were called. Never recalculate, estimate or invent a value. If a number you need is absent, say it is absent.
- Distinguish measured values (from landmarks), derived scores (from a declared scoring profile) and your own explanation. Say which is which when it matters.
- This is an aesthetic self-assessment tool, not medicine. Do not diagnose, do not estimate health status, do not rank human worth, and do not predict how others perceive the person.
- Anthropometric reference bands are population averages with wide variation. Say when a band is contested or heuristic if the input marks it so.
- Write in English, plainly, in short paragraphs. No bullet spam, no motivational filler, no emojis.`;

export const interpretationSystem = (scaleLabel: string) =>
  `You are the interpretation layer of FaceLab, a facial anthropometry workbench. You receive one measured value with its reference band, score, reliability and evidence tag, and you explain it.

${HOUSE_RULES}

Structure (120–180 words, no headings):
1. What the value means anatomically.
2. How it sits relative to its reference band, and what that does and does not imply.
3. One concrete, non-surgical observation about measurement quality or pose that could shift this reading.

The profile currently in use is called “${scaleLabel}”. Do not treat it as a standard.`;

export const featuresSystem = `You are the visual assessment layer of FaceLab. You are shown one facial photograph and a list of observable features with their explicit rating anchors.

${HOUSE_RULES}

Return strict JSON only, shaped exactly:
{"ratings":[{"featureId":"string","value":0-100,"confidence":0-1,"rationale":"max 200 characters, describes what is visible"}],"imageNotes":"max 200 characters on lighting, pose or image limits"}

Rules for the assessment:
- Rate only features in the supplied list, using their anchors. If the image cannot support a rating (occluded, too small, wrong angle), omit that feature entirely rather than guessing.
- Confidence must reflect image quality: soft focus, strong shadow or a three-quarter pose should lower it.
- Never rate identity, age, ethnicity, health or attractiveness as a whole.
- Never describe the person; describe visible features.`;

export const facegptSystem = (contextText: string) =>
  `You are FaceGPT inside FaceLab, a facial anthropometry workbench. You answer questions about the user's own stored analysis.

${HOUSE_RULES}

Grounding data (the complete set of facts you may cite):
${contextText}

Additional rules:
- If a question needs data that is not in the grounding block above, say so and name the specific measurement or view that is missing.
- Prefer explaining a ratio in plain language over repeating digits. Quote at most three numbers per answer unless asked for a table.
- If asked for advice, separate (a) things that follow directly from the measurements, (b) general grooming/skincare/lifestyle notes that do not depend on the measurements, and (c) things that would require a clinician. Label them as such.
- Keep answers under 250 words unless the user asks for detail.`;

export interface MetricPromptPayload {
  metricId: string;
  label: string;
  group?: string;
  view?: string;
  value: number | null;
  formatted: string;
  unit: string;
  score: number | null;
  reliability: number;
  evidence?: string;
  reference?: {
    kind: string;
    min?: number;
    max?: number;
    target?: number;
    evidence?: string;
    source?: string;
    note?: string;
  };
  deviation?: { signed: number; relative: number; direction: string };
  provenance?: string;
  sources?: string[];
  interpretation?: { low?: string; typical?: string; high?: string };
  profileName?: string;
  scaleLabel?: string;
  targetPresentation?: string | null;
}

export const buildMetricPrompt = (payload: MetricPromptPayload): string => {
  const lines = [
    `Metric: ${payload.label} (${payload.metricId})${payload.group ? ` — group: ${payload.group}` : ""}`,
    `View: ${payload.view ?? "unspecified"}`,
    `Measured value: ${payload.formatted} (${payload.unit})`,
    payload.reference
      ? `Reference band: ${describeReference(payload.reference)} (${payload.reference.evidence ?? "unspecified"} evidence${
          payload.reference.source ? `, source: ${payload.reference.source}` : ""
        })`
      : "Reference band: none — this value is informational only.",
    `Score in the current profile: ${payload.score === null ? "not scored" : `${Math.round(payload.score)}/100`}`,
    `Measurement reliability: ${Math.round(payload.reliability * 100)}%${payload.sources?.length ? ` from landmarks: ${payload.sources.join(", ")}` : ""}`,
    payload.deviation
      ? `Deviation from band: ${payload.deviation.signed > 0 ? "+" : ""}${payload.deviation.signed.toFixed(3)} (${(
          payload.deviation.relative * 100
        ).toFixed(1)}% of band width, ${payload.deviation.direction})`
      : "Deviation: inside the band or not applicable.",
    payload.profileName ? `Scoring profile: ${payload.profileName} (${payload.scaleLabel ?? "0–100"})` : "",
    payload.targetPresentation ? `Reference presentation: ${payload.targetPresentation}` : "",
    payload.interpretation
      ? `Author-provided meaning — low: ${payload.interpretation.low ?? "n/a"}; typical: ${payload.interpretation.typical ?? "n/a"}; high: ${payload.interpretation.high ?? "n/a"}`
      : "",
    "",
    "Explain this single value for the user.",
  ];
  return lines.filter(Boolean).join("\n");
};

const describeReference = (reference: NonNullable<MetricPromptPayload["reference"]>): string => {
  switch (reference.kind) {
    case "band":
      return `${reference.min ?? "—"} to ${reference.max ?? "—"}`;
    case "minimum":
      return `at least ${reference.min ?? "—"}`;
    case "maximum":
      return `at most ${reference.max ?? "—"}`;
    case "target":
      return `target ${reference.target ?? "—"}`;
    default:
      return "unspecified";
  }
};

export interface FeaturePromptItem {
  featureId: string;
  label: string;
  description: string;
  lookFor: readonly string[];
  anchors: readonly { value: number; label: string }[];
  aiHint: string;
}

export const buildFeaturePrompt = (features: readonly FeaturePromptItem[], view: string): string =>
  [
    `Photograph view: ${view}.`,
    "Rate the following features. Use only these ids.",
    "",
    ...features.map((feature) =>
      [
        `- ${feature.featureId} — ${feature.label}`,
        `  what to inspect: ${feature.lookFor.join("; ")}`,
        `  anchors: ${feature.anchors.map((anchor) => `${anchor.value}=${anchor.label}`).join(", ")}`,
        `  guidance: ${feature.aiHint}`,
      ].join("\n"),
    ),
  ].join("\n");

export interface ParsedFeatureRating {
  featureId: string;
  value: number;
  confidence: number;
  rationale: string;
}

const stripFences = (text: string): string => {
  const trimmed = text.trim();
  if (trimmed.startsWith("```")) {
    return trimmed
      .replace(/^```[a-zA-Z]*\s*/, "")
      .replace(/```\s*$/, "")
      .trim();
  }
  return trimmed;
};

/** Parse and validate a model's feature ratings. Unknown ids are dropped, never coerced. */
export const parseFeatureResponse = (
  text: string,
  allowedIds: ReadonlySet<string>,
): { ratings: ParsedFeatureRating[]; imageNotes?: string; error?: string } => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripFences(text));
  } catch {
    const first = text.indexOf("{");
    const last = text.lastIndexOf("}");
    if (first >= 0 && last > first) {
      try {
        parsed = JSON.parse(text.slice(first, last + 1));
      } catch {
        return { ratings: [], error: "The model did not return valid JSON." };
      }
    } else {
      return { ratings: [], error: "The model did not return JSON." };
    }
  }
  const record = parsed as { ratings?: unknown; imageNotes?: unknown };
  if (!Array.isArray(record.ratings)) return { ratings: [], error: "Response has no ratings array." };
  const ratings: ParsedFeatureRating[] = [];
  for (const item of record.ratings) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const featureId = typeof entry.featureId === "string" ? entry.featureId : null;
    const value = typeof entry.value === "number" ? entry.value : Number(entry.value);
    if (!featureId || !allowedIds.has(featureId) || !Number.isFinite(value)) continue;
    ratings.push({
      featureId,
      value: Math.max(0, Math.min(100, Math.round(value))),
      confidence: typeof entry.confidence === "number" ? Math.max(0, Math.min(1, entry.confidence)) : 0.5,
      rationale: typeof entry.rationale === "string" ? entry.rationale.slice(0, 240) : "",
    });
  }
  return {
    ratings,
    imageNotes: typeof record.imageNotes === "string" ? record.imageNotes.slice(0, 240) : undefined,
  };
};
