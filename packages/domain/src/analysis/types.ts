/**
 * Analysis session model.
 *
 * An analysis is an immutable-in-spirit snapshot: it owns its images, landmark sets, measurements,
 * ratings, metric overrides *and* a full copy of the scoring profile it was evaluated with. Later
 * edits to profiles or metric definitions therefore cannot rewrite past results.
 */
import type { FeatureRating } from "../features/catalog";
import type { LandmarkSet, ViewType } from "../landmarks/types";
import type { MetricResult } from "../metrics/types";
import type { MetricOverride } from "../metrics/evaluate";
import type { ReferenceRange } from "../metrics/reference";
import type { RegionOverride, ScoreReport, ScoringProfile } from "../scoring/types";

export type ImageRole = ViewType;

/**
 * Ownership metadata lives in the domain so a record carries its own access boundary wherever it
 * travels (IndexedDB, an export file, a future server). Visibility is deliberately coarse for now:
 * everything is private to its owner until sharing is implemented.
 */
export const LOCAL_OWNER_ID = "local";
export const ANALYSIS_SCHEMA_VERSION = 2;
export type AnalysisVisibility = "private" | "shared";

export interface AnalysisOwnership {
  ownerId: string;
  visibility: AnalysisVisibility;
  /** When the record was last imported from another workspace, if ever. */
  importedFrom?: { ownerId: string; at: number };
}

export interface ImageTransform {
  /** Degrees, applied for display only. Landmarks stay in original image coordinates. */
  rotation: number;
  /** Normalised crop rectangle in original image space (0–1). Display only. */
  crop?: { x: number; y: number; width: number; height: number };
  /** User zoom/pan defaults for the editor (view state, never affects geometry). */
  view?: { zoom: number; offsetX: number; offsetY: number };
}

export interface HeadPose {
  yaw: number;
  pitch: number;
  roll: number;
}

export interface QualityIssue {
  id: string;
  severity: "info" | "warn" | "error";
  message: string;
  hint?: string;
}

export interface ImageQualityReport {
  /** 0–100 overall suitability for anthropometric measurement. */
  overall: number;
  sharpness: number;
  exposure: number;
  contrast: number;
  resolution: number;
  faceCoverage: number | null;
  headPose: HeadPose | null;
  /** 0–1 suitability per perspective. */
  suitability: Record<ViewType, number>;
  issues: QualityIssue[];
  raw: {
    laplacianVariance: number;
    meanLuma: number;
    clippedHighlights: number;
    clippedShadows: number;
    megapixels: number;
    landmarkCoverage: number;
    yaw: number | null;
    roll: number | null;
    pitch: number | null;
  };
  measuredAt: number;
  /** Which detector produced the pose information, if any. */
  poseSource?: "mediapipe" | "landmarks" | "none";
}

export interface AnalysisImage {
  id: string;
  /** IDB record id of the stored blob, or a session-scoped temporary id before persistence. */
  blobId: string;
  role: ImageRole;
  width: number;
  height: number;
  fileName?: string;
  mimeType: string;
  sizeBytes: number;
  addedAt: number;
  transform: ImageTransform;
  quality?: ImageQualityReport;
  note?: string;
}

export type MeasurementKind =
  "distance" | "angle" | "ratio" | "line" | "parallel" | "perpendicular" | "midpoint" | "symmetry";

export interface Measurement {
  id: string;
  name: string;
  kind: MeasurementKind;
  /** Landmark ids in the order the tool expects them. */
  landmarkIds: string[];
  /** Optional reference ids for ratio/parallel/perpendicular tools (second pair). */
  secondaryIds?: string[];
  view: ViewType;
  visible: boolean;
  /** Marks canonical anatomical reference lines (midline, eye line, E-line, …). */
  referenceRole?: string;
  note?: string;
  createdAt: number;
  updatedAt: number;
}

export interface CustomMetricDef {
  id: string;
  name: string;
  description: string;
  formula: string;
  category: "custom";
  group: string;
  unit: "ratio" | "percent" | "deg" | "index";
  views: ViewType[];
  reference?: ReferenceRange;
  weight: number;
  createdAt: number;
  updatedAt: number;
  /** Normalisation note shown in the metric detail panel. */
  normalization?: string;
  /** Last compile error, shown in the library UI. */
  error?: string;
}

export interface AIInterpretation {
  /** Metric id, region id, or "overall" / "summary". */
  targetId: string;
  text: string;
  model: string;
  provider: string;
  at: number;
  durationMs: number;
  /** Prompt/config fingerprint so a stale interpretation can be identified. */
  fingerprint?: string;
}

export interface AnalysisSnapshot {
  id: string;
  createdAt: number;
  /**
   * Why it was taken: `detection` is the baseline after the first successful detection, `auto` the
   * timed rule, `manual` a person pressing Snapshot. Absent on snapshots stored before 0.6.0.
   */
  origin?: "detection" | "auto" | "manual";
  engineVersion: string;
  profile: ScoringProfile;
  /** Metric results per view at snapshot time. */
  results: Record<ViewType, MetricResult[]>;
  scores: ScoreReport;
  features: FeatureRating[];
  /** Reliability-weighted summary used for history charts. */
  summary: {
    overall: number | null;
    pillars: Record<string, number | null>;
    regions: Record<string, number | null>;
    /**
     * Model coverage as the engine of `engineVersion` defined it. 0.5.2 changed the definition
     * (`ScoreReport.coverage`), so figures of snapshots made before and after are not comparable.
     */
    coverage: number;
    /** Photo coverage; snapshots made by engine 0.5.2 or later. */
    photoCoverage?: number;
  };
}

export interface Analysis {
  /** Version of this record shape, so files can be migrated independently of the database. */
  schemaVersion: number;
  ownerId: string;
  visibility: AnalysisVisibility;
  importedFrom?: { ownerId: string; at: number };
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  status: "draft" | "ready";
  notes: string;
  tags: string[];
  images: AnalysisImage[];
  landmarkSets: Partial<Record<ViewType, LandmarkSet>>;
  measurements: Measurement[];
  customMetrics: CustomMetricDef[];
  featureRatings: FeatureRating[];
  metricOverrides: Record<string, MetricOverride>;
  regionOverrides: Record<string, RegionOverride>;
  /** Human overrides applied to a whole pillar (category) before aggregation. */
  pillarOverrides: Record<string, RegionOverride>;
  /** Frozen copy of the profile used for scoring this analysis. */
  profile: ScoringProfile;
  settings: {
    targetSex: "male" | "female" | null;
    /** Reference selection sex; defaults to targetSex. */
    referenceSex: "male" | "female" | null;
    showConfidence: boolean;
    preferredView: ViewType;
  };
  interpretations: Record<string, AIInterpretation>;
  /** Snapshots taken over time; the newest is also mirrored in `snapshot`. */
  snapshots: AnalysisSnapshot[];
  snapshot?: AnalysisSnapshot;
  /**
   * Number of times this record has been written to storage. Set by the persistence adapter on every
   * write; absent on records written before 2026-11-17 (read as 0). What is held in memory is the
   * value that was loaded — only the stored record is authoritative.
   */
  revision?: number;
  /**
   * Id of the write that produced the stored record, new on every write. Two tabs that edit the same
   * analysis are told apart by it: a tab may replace only a write it has seen or made itself
   * (`AnalysisRepository.save`, `expect`). Absent on older records.
   */
  writeId?: string;
}

/**
 * Version of the deterministic engine, recorded in snapshots and exports.
 * 0.5.1 — `ScoreReport.missing` lists each absent input once (see `MissingInput`); scores are unchanged.
 * 0.5.2 — every input has a state and a reason (`InputState`); a pillar lists the metrics of a view
 *         that has no photograph; coverage is computed per layer and comes as model coverage and photo
 *         coverage; a result keeps the view it was measured on. **Scores are unchanged** — every one
 *         of them, under `renormalize` and under `penalize` (`tests/score-golden.test.ts`). Coverage
 *         figures are not comparable with those of 0.5.1 (`ScoreReport.coverage`).
 * 0.6.0 — the scoring decisions of `docs/design/scoring-decisions.md`. Under `penalize` a pillar
 *         penalises every absent input as a region does, also those of a photograph never added
 *         unless the profile exempts them (`penalizeMissingViews: false`, D2). A report says what its
 *         score rests on (`basis`, "from N of M inputs") and where it could lie (`range`), and is
 *         `partial` whenever an input is missing. **Scores move under `penalize` only**; under
 *         `renormalize` every one is what 0.5.1 produced (`tests/score-golden.test.ts`), and
 *         `tests/score-golden-0.6.0.test.ts` holds the new record.
 * 0.7.0 — the `smooth` scoring curve in the built-in profiles (roadmap stage 1): a metric scores 100
 *         only at the centre of its reference and 90 at its edges, instead of 100 anywhere inside.
 *         Every score of a built-in profile moves. A profile is frozen per analysis, so an existing
 *         analysis keeps its `gaussian` curve and its scores until its profile is replaced;
 *         `tests/score-golden-0.7.0.test.ts` holds the new record.
 * 0.7.1 — profile geometry fix. The "anterior direction" of a side photograph was the Frankfurt
 *         *vertical* (a perpendicular of tragion → orbitale), not the direction the face looks. Every
 *         profile metric that asks "how far in front of" was wrong: chin projection, both E-line
 *         distances, facial plane angle, forehead slope, brow-ridge projection and the vertical
 *         shares of the profile (nose height, upper lip, chin height, submental). Scores move for
 *         every analysis with side landmarks and for nothing else. The 0.5.1–0.7.0 records still
 *         hold for scenarios without a side photograph; `tests/score-golden-0.7.1.test.ts` holds the
 *         record for all of them.
 * 0.8.0 — two profile measures are new, the Holdaway H angle (weight 0.6) and the Merrifield Z
 *         angle (weight 0.5), and the facial convexity band is narrowed to 160–176°. The number of
 *         inputs grows by two, so coverage figures and `penalize` scores move for every analysis;
 *         `tests/score-golden-0.8.0.test.ts` holds the new record.
 * 0.9.0 — `harmony.lipFullness` and `dimorphism.lipFullness` bands recalibrated to Farkas 1994 adult
 *         vermilion height to bizygomatic width ratios (0.06–0.175 overall, 0.06–0.16 male,
 *         0.075–0.185 female, tolerance 0.045) so realistic human lips score accurately under
 *         `smooth` while keeping synthetic `plateau` fixtures unchanged. Scores move for `smooth`
 *         analyses with front or three-quarter landmarks; `tests/score-golden-0.9.0.test.ts` holds
 *         the new record.
 * 0.9.1 — `harmony.midfaceRatio` uses the pupillary line to labrale superius, matching its intended
 *         lip-based lower boundary. Scores move for analyses where the metric is available;
 *         `tests/score-golden-0.9.1.test.ts` holds the new record.
 * 0.9.2 — `symmetry.overall` measures the full 2D distance between mirrored landmark pairs, including
 *         vertical displacement; `tests/score-golden-0.9.2.test.ts` holds the new record.
 * 0.9.3 — the front mouth-face-width and angularity jaw-taper indices use sex-specific Farkas
 *         adult reference bands; `tests/score-golden-0.9.3.test.ts` holds the new record.
 * 0.9.4 — adds the Farkas morphological facial index (nasion-to-menton / bizygomatic width);
 *         `tests/score-golden-0.9.4.test.ts` holds the new record.
 * 0.9.5 — discounts metrics that depend on the variable hairline landmark trichion;
 *         `tests/score-golden-0.9.5.test.ts` holds the new record.
 */
export const ENGINE_VERSION = "0.9.5";

export const emptyAnalysis = (id: string, profile: ScoringProfile, ownerId: string = LOCAL_OWNER_ID): Analysis => ({
  schemaVersion: ANALYSIS_SCHEMA_VERSION,
  ownerId,
  visibility: "private",
  id,
  name: "Untitled analysis",
  createdAt: Date.now(),
  updatedAt: Date.now(),
  status: "draft",
  notes: "",
  tags: [],
  images: [],
  landmarkSets: {},
  measurements: [],
  customMetrics: [],
  featureRatings: [],
  metricOverrides: {},
  regionOverrides: {},
  pillarOverrides: {},
  profile: structuredClone(profile),
  settings: {
    targetSex: null,
    referenceSex: null,
    showConfidence: true,
    preferredView: "front",
  },
  interpretations: {},
  snapshots: [],
});
