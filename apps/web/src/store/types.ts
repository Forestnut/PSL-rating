/** Public types of the analysis store. */
import type {
  AIInterpretation,
  Analysis,
  AnalysisImage,
  AnalysisSnapshot,
  CustomMetricDef,
  ImageQualityReport,
  Measurement,
} from "@facelab/domain/analysis/types";
import type { LandmarkPoint, LandmarkSet, ViewType } from "@facelab/domain/landmarks/types";
import type { FeatureRating } from "@facelab/domain/features/catalog";
import type { MetricOverride } from "@facelab/domain/metrics/evaluate";
import type { RegionOverride as RegionOverrideType, ScoringProfile } from "@facelab/domain/scoring/types";

/**
 * A change made in this tab that was not written, because the stored record is no longer one the
 * change was made from: another tab wrote it, or deleted it.
 */
export interface SaveConflict {
  id: string;
  /** Name and last edit of the version held in this tab. */
  name: string;
  mineUpdatedAt: number;
  /** What is stored instead; `null` when the analysis has been deleted. */
  stored: { name: string; updatedAt: number } | null;
  /**
   * How it was found: a write that storage refused, a comparison with storage (after a notice from
   * the other tab, or when this tab came back into view), or a journaled change at start-up.
   */
  source: "write" | "storage" | "recovery";
  detectedAt: number;
}

/**
 * What a person can decide about a conflict:
 *  - `keep-mine`   — this tab's version replaces what is stored (a deleted analysis is written back,
 *                    without its photographs: those were deleted with it);
 *  - `take-theirs` — this tab's unsaved change is dropped and the stored version is shown (a deleted
 *                    analysis stays deleted);
 *  - `keep-both`   — this tab's version is stored as a new analysis, then as `take-theirs`.
 *
 * A choice is never made for the user and never decided by age. It is also not a fixed moment: the
 * analysis can be edited while a choice is carried out (copying photographs, writing the stored
 * version), and `resolveConflict` reads the newest state before it lets go of anything — see
 * "Keep both" below. A change that is not in the copy and not in storage is never dropped; if it
 * cannot be copied (`keep-both`) or written (`keep-mine`), it stays queued and the question is asked
 * again.
 */
export type ConflictChoice = "keep-mine" | "take-theirs" | "keep-both";

export interface AnalysisState {
  library: Analysis[];
  active: Analysis | null;
  profiles: ScoringProfile[];
  hydrated: boolean;
  loading: boolean;
  /** True while the newest state of any analysis has not been written yet. */
  dirty: boolean;
  /** Message of the last failed save; cleared by the next successful one. */
  saveError: string | null;
  /**
   * Analyses whose last change this start-up stored from the unsaved-change journal, after the page
   * that made it had gone. Announced to the user. A change that belongs to a tab that is still open
   * is not in here — see `recovery`.
   */
  recovered: string[];
  /**
   * Analyses removed by the retention window at start-up (`Settings → Privacy → Retention`), with the
   * names they had. Announced, because the removal is irreversible and used to happen silently.
   */
  pruned: { id: string; name: string }[];
  /**
   * What start-up found in the unsaved-change journal, by what it means for the user:
   *  - `restored`: a change no living page was going to store; stored now (the same list as `recovered`);
   *  - `alreadyStored`: the store had the change already — nothing was at risk and nothing was done;
   *  - `openElsewhere`: the change belongs to a tab that is open; it is that tab's to store;
   *  - `conflicts`: another tab stored something else meanwhile; a person has to choose (`conflicts`);
   *  - `failed`: the store could not be written; the entry is kept for the next start.
   * `null` until start-up has read the journal.
   */
  recovery: {
    restored: string[];
    alreadyStored: string[];
    openElsewhere: string[];
    conflicts: string[];
    failed: string[];
  } | null;
  /** Changes of this tab that are not stored because another tab changed the same analysis. */
  conflicts: SaveConflict[];
  /**
   * Counts how often the open analysis was replaced, while it stayed open, by a stored version this
   * tab did not make: another tab's write was followed, or that version was chosen in a conflict.
   * A screen that keeps a history of the open analysis of its own — the editor's undo steps — must
   * drop it when this changes: applying such a step would put the earlier version back over the
   * other tab's work without anybody having asked for that.
   */
  replacedFromStorage: number;
  /**
   * What the last photograph change in this analysis took out, held only until the user is offered
   * the undo or the next change replaces it. A replaced photograph's blob is still in storage while
   * this is non-null — see `undoImageChange`.
   */
  lastImageChange: ImageChangeRecord | null;
  error: string | null;

  hydrate: () => Promise<void>;
  refreshLibrary: () => Promise<void>;
  createAnalysis: (options?: { name?: string; profileId?: string; fromId?: string }) => Promise<string>;
  openAnalysis: (id: string) => Promise<void>;
  closeAnalysis: () => void;
  patch: (recipe: (draft: Analysis) => void, options?: { save?: boolean }) => void;
  /**
   * Writes every pending change now. Resolves when nothing is waiting, a write has failed
   * (`saveError`) or what is left conflicts with another tab (`conflicts`).
   */
  /**
   * Writes what is pending and reports what happened: `stored` (everything is in storage),
   * `error` (a write failed; the message is the queue's) or `conflict` (another tab holds the record).
   * A caller that shows "Saved" must read this, because an empty queue is not proof of a write.
   */
  save: () => Promise<{ ok: boolean; reason: "stored" | "error" | "conflict"; message: string | null }>;
  /** Settles a conflict the way a person chose. Never called by the app on its own. */
  resolveConflict: (id: string, choice: ConflictChoice) => Promise<void>;
  /**
   * Compares the open analysis, and every analysis with an unsaved change, with what is stored now.
   * A copy with nothing unsaved is replaced by the stored one; one with an unsaved change becomes a
   * conflict. Runs when the tab comes back into view; safe to call at any time.
   */
  syncWithStorage: () => Promise<void>;
  removeAnalysis: (id: string) => Promise<void>;
  /** Keeps only the newest `keep` snapshots of every analysis; returns how many were removed. */
  trimSnapshots: (keep: number) => Promise<number>;
  /**
   * Call before storage is changed behind the store's back (a backup import): pending changes are
   * written first, so they are part of what the change sees. Throws while a change is left that is
   * not stored — a conflict nobody has settled, or a write that failed — because what follows
   * (`afterStorageChange`) would drop that edit without anyone having decided.
   */
  beforeStorageChange: () => Promise<void>;
  /** Call afterwards: the in-memory analysis is released, so the next screen reads what is stored. */
  afterStorageChange: () => Promise<void>;
  /**
   * Call before a backup is exported: pending changes are written first, so the file holds what the
   * user sees. Unlike `beforeStorageChange` this never refuses the export — a change that cannot be
   * written, or that conflicts with another tab, is reported back so the caller can say that the
   * file does not contain it. Nothing is changed here either way.
   */
  beforeExport: () => Promise<{ stored: boolean; missing: string[] }>;
  /** Deletes every local record. Pending saves are dropped first, so nothing is written back. */
  wipeLocalData: () => Promise<void>;
  duplicateAnalysis: (id: string) => Promise<string | null>;
  /**
   * Puts a photograph into the open analysis, under a view. A view holds one photograph, so an
   * occupied one is replaced, and everything derived from the old photograph is dropped: its
   * landmark set, the custom lines drawn on it, the measurements that used them and the
   * interpretations that described them. What the replacement could not take back from the old
   * photograph is left in storage — see `undoImageChange`.
   */
  setImage: (change: {
    view: ViewType;
    image: AnalysisImage;
    quality?: ImageQualityReport;
    analysisId?: string;
  }) => Promise<ImageChangeResult>;
  /** Takes a photograph out of the open analysis, with the same consequences for what used it. */
  removeImage: (view: ViewType, options?: { analysisId?: string }) => Promise<ImageChangeResult>;
  /** Puts back what the last `setImage`/`removeImage` of this analysis took out. */
  undoImageChange: (analysisId?: string) => Promise<ImageChangeResult>;
  rename: (name: string) => void;

  setLandmarkSet: (view: ViewType, set: LandmarkSet) => void;
  moveLandmark: (view: ViewType, id: string, point: Partial<LandmarkPoint>) => void;
  removeLandmark: (view: ViewType, id: string) => void;
  addCustomLandmark: (
    view: ViewType,
    def: { id: string; name: string; description?: string; color?: string },
    point: LandmarkPoint,
  ) => void;
  setMeasurements: (measurements: Measurement[]) => void;
  addMeasurement: (measurement: Measurement) => void;
  removeMeasurement: (id: string) => void;
  setFeatureRating: (rating: FeatureRating) => void;
  clearFeatureRating: (featureId: string) => void;
  setMetricOverride: (metricId: string, override: MetricOverride | null) => void;
  setRegionOverride: (regionId: string, override: RegionOverrideType | null) => void;
  setPillarOverride: (pillarId: string, override: RegionOverrideType | null) => void;
  setInterpretation: (targetId: string, interpretation: AIInterpretation | null) => void;
  addCustomMetric: (metric: CustomMetricDef) => void;
  removeCustomMetric: (id: string) => void;
  /** `origin`: why the snapshot is taken; a person pressing the button is `manual`. */
  fetchSnapshot: (origin?: NonNullable<AnalysisSnapshot["origin"]>) => void;
  saveProfile: (profile: ScoringProfile) => Promise<void>;
  removeProfile: (id: string) => Promise<void>;
  refreshProfiles: () => Promise<void>;
}

/**
 * Enough of the state before an image change to be able to put it back: the photograph (its blob is
 * still in storage, because a replacement is only allowed once the new blob is written), the
 * landmark set drawn on it, and the measurements that referred to it.
 */
export interface ImageChangeRecord {
  /** The analysis this belongs to; an undo is refused once another analysis is open. */
  analysisId: string;
  /** What the change described itself as, for the notice that offers the undo. */
  label: string;
  before: { image: AnalysisImage | null; landmarkSet: LandmarkSet | null };
  after: { image: AnalysisImage | null; landmarkSet: LandmarkSet | null };
  /** Measurements of that view that were in the analysis before the change (one of them replaced). */
  previousMeasurements: Measurement[];
  view: ViewType;
  /** Blob of the replaced photograph, still in storage, to be deleted once the undo is no longer possible. */
  orphanBlobId: string | null;
  /** How many interpretations were about the view that changed; they are gone for good. */
  droppedInterpretations: number;
  /** Quality of the photograph that was put in, measured when it arrived. */
  quality?: ImageQualityReport;
}

/** What a screen says about an image change — counted, so it can be specific rather than vague. */
export interface ImageChangeReport {
  label: string;
  view: ViewType;
  /** True when an earlier photograph of that view was taken out. */
  replacedImage: boolean;
  /** The view now has no photograph. */
  empty: boolean;
  removedLandmarkPoints: number;
  removedMeasurements: number;
  droppedInterpretations: number;
  /** Whether the previous state can still be put back (`undoImageChange`). */
  undoable: boolean;
}

export interface ImageChangeResult {
  ok: boolean;
  reason: "stored" | "error" | "conflict";
  message: string | null;
  /** `null` when the change was refused before it began. */
  report: ImageChangeReport | null;
}
