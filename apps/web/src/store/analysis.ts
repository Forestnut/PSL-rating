/**
 * Analysis library + editing store.
 *
 * The active analysis is held in memory for instant interaction. Every mutation goes through
 * `patch`, which guarantees that `updatedAt` changes, that the library index stays in sync and that
 * the new state is handed to the save queue (`lib/autosave.ts`) — there is one write path, so no
 * screen can drift from persistence.
 *
 * The queue copies every change to the unsaved-change journal the moment it is made — so a page
 * that dies without warning has lost nothing the next start cannot restore — and writes to the store
 * after a short quiet period, at the latest after two seconds of continuous editing, and immediately
 * when the page is hidden (`installAutosaveGuards`). It keeps unsaved state per analysis, so opening
 * another analysis cannot drop the last change of the previous one.
 *
 * Two tabs can hold the same analysis. A write goes through only while the stored record is still a
 * state this tab's copy was made from (`knownWrites`); otherwise nothing is written, the change stays
 * here and `conflicts` says so, until a person chooses (`resolveConflict`). A tab with nothing
 * unsaved follows what the other tab stored. See "two tabs" below.
 */
import { current as plain } from "immer";
import { create } from "zustand";
import { immer } from "zustand/middleware/immer";
import {
  clearAllData,
  createUnsavedJournal,
  createWriteIds,
  deleteAnalysis,
  deleteImage,
  getImage,
  guardOf,
  listAnalyses,
  listCustomProfiles,
  loadAnalysis,
  migrateAnalysis,
  putImage,
  recoverAnalysis,
  createSessionPresence,
  replayJournalAtStartup,
  saveAnalysis,
  saveProfile as persistProfile,
  deleteProfile as removeProfile,
  writeToken,
  type UnsavedEntry,
} from "../lib/persistence";
import {
  createSaveQueue,
  onPageHide,
  onPageLeaving,
  onPageShow,
  type LeaveGuard,
  type PageLifecycle,
} from "../lib/autosave";
import { openTabNotices, type TabNotices } from "../lib/tab-notices";
import {
  emptyAnalysis,
  type AIInterpretation,
  type Analysis,
  type AnalysisImage,
  type AnalysisSnapshot,
  type CustomMetricDef,
  type ImageQualityReport,
  type Measurement,
} from "@facelab/domain/analysis/types";
import { placeLandmarkInSet, removeLandmarkFromSet } from "@facelab/domain/landmarks/removal";
import type { LandmarkPoint, LandmarkSet, ViewType } from "@facelab/domain/landmarks/types";
import type { FeatureRating } from "@facelab/domain/features/catalog";
import type { MetricOverride } from "@facelab/domain/metrics/evaluate";
import type { RegionOverride as RegionOverrideType } from "@facelab/domain/scoring/types";
import { BUILT_IN_PROFILES, cloneProfile, profileById } from "@facelab/domain/scoring/profiles";
import type { ScoringProfile } from "@facelab/domain/scoring/types";
import { newestScoredSnapshot } from "@facelab/domain/analysis/snapshots";
import { CORE_LANDMARKS_BY_VIEW } from "@facelab/domain/landmarks/catalog";
import { createSnapshot, computeAnalysis } from "@facelab/domain/analysis/compute";
import { readSettings } from "../lib/settings";
import { imageChangeImpact, interpretationsOfView, viewLabel } from "../lib/imageChange";
import { uid } from "../lib/utils";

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

interface AnalysisState {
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

// ----------------------------------------------------------------------------------- two tabs
//
// Every stored write carries an id (`Analysis.writeId`); id and edit time together name one stored
// state (`writeToken`). Per analysis this tab remembers the stored states its copy was made from:
// the record it read, then every write it issued itself. A write is conditional on the stored
// record being one of them — checked by the adapter inside the write transaction, so two tabs cannot
// both pass. Nothing here compares clocks to decide which tab is "newer".

/** Write ids of this page session, in the order its states were made. */
const writeIds = createWriteIds();

/**
 * The unsaved-change journal. It keeps one slot per analysis for this page session, so another tab
 * that edits the same analysis cannot replace this tab's copy with its own.
 */
const journal = createUnsavedJournal(undefined, writeIds.session);

/**
 * Journal entries of sessions that are gone, which this tab took over at start-up because they
 * conflict with what is stored (`hydrate`). Each is this tab's unsaved change now and is removed
 * when this tab's own slot replaces it, or when the conflict is settled.
 */
/**
 * Says to other tabs that this page is alive while it has an entry in the journal, and tells which
 * of the entries found at start-up belong to pages that are (`lib/persistence/presence.ts`).
 */
const presence = createSessionPresence(writeIds.session);
/** Analyses with an entry in this session's journal slots: the lock is held while there is one. */
const journaledHere = new Set<string>();

/** The page session of this tab: the suffix of its journal slots and of its lock. */
export const pageSession = writeIds.session;

/**
 * Time, for the moments start-up has to wait before it decides whose a journal entry is. Replaceable
 * so that tests decide when time passes.
 */
export const startupClock = {
  now: (): number => Date.now(),
  wait: (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)),
};

const adopted = new Map<string, UnsavedEntry>();
const dropAdopted = (id: string): void => {
  const entry = adopted.get(id);
  if (!entry) return;
  adopted.delete(id);
  journal.remove(entry);
};

/** Per analysis: tokens of the stored states the copy in this tab was made from. */
const knownWrites = new Map<string, string[]>();

/**
 * Per analysis: the id of the copy "Keep both" already wrote for it, when the decision could not be
 * closed in one go (storage failed while a newer edit was copied in). A second attempt writes that
 * same record instead of leaving a second copy beside it.
 */
const pendingCopies = new Map<string, string>();

/** The copy in this tab is now `record` as it was read from storage. */
const basedOn = (record: Analysis): void => {
  knownWrites.set(record.id, [writeToken(record)]);
};

/**
 * The write id of one state, and the token its stored record will carry. Fixed per state object, so
 * the journal entry written when the page is hidden and the write issued for the same state agree —
 * whichever of the two reaches storage, the other recognises it.
 */
const stamps = new WeakMap<Analysis, { writeId: string; token: string }>();
const stampOf = (state: Analysis): { writeId: string; token: string } => {
  let stamp = stamps.get(state);
  if (!stamp) {
    const writeId = writeIds.next();
    stamp = { writeId, token: writeToken({ writeId, updatedAt: state.updatedAt }) };
    stamps.set(state, stamp);
  }
  return stamp;
};

/**
 * How many states are remembered per analysis; see `issued`. Every change is journaled, so the list
 * grows by one per edit until storage confirms a write — at most two seconds of editing (the queue's
 * longest wait). 512 leaves room for an edit on every frame of those two seconds, four times over.
 */
const KNOWN_WRITES_LIMIT = 512;

/**
 * A state of this tab may become the stored one: its write is about to be issued, or it was copied
 * to the journal, from where another tab's start-up can store it. Needed for a later write that
 * overlaps this one, for this write itself when it is tried again, and for the next write after
 * somebody stored the journaled copy.
 *
 * The list is cut back to the newest state whenever storage confirms a write (`confirmed`). Beyond
 * the limit the oldest entries after the base are dropped — states that were replaced in the journal
 * long ago, or whose write failed long ago, and that can no longer be what is stored.
 */
const issued = (id: string, token: string): string[] => {
  const known = knownWrites.get(id) ?? [];
  if (!known.includes(token)) known.push(token);
  if (known.length > KNOWN_WRITES_LIMIT) known.splice(1, known.length - KNOWN_WRITES_LIMIT);
  knownWrites.set(id, known);
  return known;
};

/** Storage confirmed a write of this tab: no earlier state can be the stored one any more. */
const confirmed = (id: string, token: string): void => {
  const known = knownWrites.get(id) ?? [];
  const at = known.indexOf(token);
  knownWrites.set(id, at >= 0 ? known.slice(at) : [...known, token]);
};

type TabNotice =
  /** An analysis was written; `token` names the stored state. */
  | { kind: "written"; id: string; token: string }
  | { kind: "deleted"; id: string }
  /** Storage changed wholesale (backup import, "delete all local data", retention). */
  | { kind: "changed" };

const TAB_CHANNEL = "facelab.analyses.v1";
let notices: TabNotices<TabNotice> | null = null;
const announce = (notice: TabNotice): void => notices?.post(notice);

/** Ids this tab was told, or found, to be deleted by another tab — for a precise message. */
const deletedElsewhere = new Set<string>();
const DELETED_ELSEWHERE = "This analysis was deleted in another tab.";

const raiseConflict = (id: string, stored: Analysis | null, source: SaveConflict["source"]): void => {
  saveQueue.hold(id);
  const mine = saveQueue.unsavedState(id);
  const state = useAnalysisStore.getState();
  const previous = state.conflicts.find((conflict) => conflict.id === id);
  const fallback = state.active?.id === id ? state.active : state.library.find((entry) => entry.id === id);
  const next: SaveConflict = {
    id,
    name: mine?.name ?? fallback?.name ?? previous?.name ?? "Analysis",
    mineUpdatedAt: mine?.updatedAt ?? fallback?.updatedAt ?? previous?.mineUpdatedAt ?? Date.now(),
    stored: stored ? { name: stored.name, updatedAt: stored.updatedAt } : null,
    source: previous?.source ?? source,
    detectedAt: previous?.detectedAt ?? Date.now(),
  };
  useAnalysisStore.setState({ conflicts: [...state.conflicts.filter((conflict) => conflict.id !== id), next] });
};

const clearConflict = (id: string): void => {
  const { conflicts } = useAnalysisStore.getState();
  if (conflicts.some((conflict) => conflict.id === id)) {
    useAnalysisStore.setState({ conflicts: conflicts.filter((conflict) => conflict.id !== id) });
  }
};

/** Puts a stored record into the library list, newest first. */
const withLibraryEntry = (library: Analysis[], record: Analysis): Analysis[] =>
  [record, ...library.filter((entry) => entry.id !== record.id)].sort((a, b) => b.updatedAt - a.updatedAt);

/**
 * Compares the copy of one analysis in this tab with the stored record.
 *
 *  - Stored is a state of this tab's own line: nothing to do.
 *  - This tab has an unsaved change: a conflict. Nothing is loaded and nothing is written.
 *  - Otherwise this tab has nothing to lose and takes what is stored (or drops a deleted analysis).
 *
 * The read is the only thing awaited. It runs after every write this tab issued before it — same
 * store, transactions in order — so by the time it answers, those writes have reported back; and
 * from the answer to the end nothing is awaited, so no edit can slip in between check and update.
 */
const followOnce = async (id: string): Promise<void> => {
  const stored = (await loadAnalysis(id)) ?? null;
  const known = knownWrites.get(id);
  if (stored && known?.includes(writeToken(stored))) return;
  if (saveQueue.unsavedState(id)) {
    raiseConflict(id, stored, "storage");
    return;
  }
  const state = useAnalysisStore.getState();
  const isActive = state.active?.id === id;
  if (!stored) {
    knownWrites.delete(id);
    if (!isActive && !state.library.some((entry) => entry.id === id)) return;
    deletedElsewhere.add(id);
    useAnalysisStore.setState({
      library: state.library.filter((entry) => entry.id !== id),
      ...(isActive ? { active: null, error: DELETED_ELSEWHERE } : {}),
    });
    return;
  }
  deletedElsewhere.delete(id);
  if (isActive) basedOn(stored);
  else knownWrites.delete(id); // no copy is being edited here; opening it reads the record again
  useAnalysisStore.setState({
    library: withLibraryEntry(state.library, stored),
    ...(isActive ? { active: stored, replacedFromStorage: state.replacedFromStorage + 1 } : {}),
  });
};

/** One comparison per analysis at a time; a request that arrives meanwhile runs once more afterwards. */
const following = new Map<string, { again: boolean }>();
const followStored = async (id: string): Promise<void> => {
  const running = following.get(id);
  if (running) {
    running.again = true;
    return;
  }
  const run = { again: false };
  following.set(id, run);
  try {
    do {
      run.again = false;
      await followOnce(id);
    } while (run.again);
  } catch {
    // Storage could not be read. Nothing was changed here, and the check at write time still applies.
  } finally {
    following.delete(id);
  }
};

const onNotice = (notice: TabNotice): void => {
  if (typeof notice !== "object" || notice === null) return;
  const state = useAnalysisStore.getState();
  if (!state.hydrated) return; // start-up reads storage anyway
  if (notice.kind === "written" || notice.kind === "deleted") {
    if (typeof notice.id !== "string") return;
    void followStored(notice.id);
  } else if (notice.kind === "changed") {
    void (async () => {
      try {
        await Promise.all([state.refreshLibrary(), state.refreshProfiles()]);
      } catch {
        // The lists stay as they were; see `followStored`.
      }
      await state.syncWithStorage();
    })();
  }
};

/**
 * The single write path for analyses. Declared before the store; `onChange` only runs later, when
 * the store exists.
 */
const saveQueue = createSaveQueue<Analysis>({
  write: async (analysis) => {
    const stamp = stampOf(analysis);
    // What the stored record may be for this write to go through: a state this copy was made from,
    // or this very state (stored by an earlier attempt, or by another tab from the journal). The
    // token is registered before the write is issued, because a write that overlaps this one (page
    // hide) is ordered after it and has to accept it.
    const expect = [...issued(analysis.id, stamp.token)];
    const outcome = await saveAnalysis(analysis, { expect, writeId: stamp.writeId });
    if (outcome.status === "conflict") {
      raiseConflict(analysis.id, outcome.stored, "write");
      return "held";
    }
    confirmed(analysis.id, outcome.token);
    announce({ kind: "written", id: analysis.id, token: outcome.token });
    try {
      considerAutoSnapshot(analysis.id);
    } catch {
      // The record is stored. A snapshot that could not be computed must not turn the save into a failure.
    }
  },
  journal: {
    write: (analysis) => {
      const stamp = stampOf(analysis);
      const copied = journal.write(analysis, {
        expect: [...(knownWrites.get(analysis.id) ?? [])],
        writeId: stamp.writeId,
      });
      // The journal is shared by every tab of the origin, and a tab that starts up applies what it
      // finds there — under the write id given here. From now on the stored record may therefore be
      // this state without this tab having written it, and this tab has to recognise it as its own:
      // otherwise its next write would report a conflict with its own earlier change.
      if (copied) {
        issued(analysis.id, stamp.token);
        // From here on a tab that starts up can find the entry; the lock tells it that this page is
        // alive and will store the change itself.
        journaledHere.add(analysis.id);
        presence.hold();
        // This slot now holds a later state of the change that was taken over; one copy is enough.
        dropAdopted(analysis.id);
      }
      return copied;
    },
    clear: (id) => {
      journal.clear(id);
      journaledHere.delete(id);
      if (journaledHere.size === 0) presence.release();
      dropAdopted(id);
    },
    // Every change is in the journal before `patch` returns: a page that is killed without an event
    // has not lost it. The store write still waits for the quiet period — a record with its snapshot
    // history can be megabytes, the journal entry (no history) is small.
    onChange: true,
  },
  onChange: (status) => {
    leaveGuard?.arm(status.unsaved);
    useAnalysisStore.setState({ dirty: status.unsaved, saveError: status.error });
  },
});

/** `beforeunload` listener, present only while something is unsaved; see `onPageLeaving`. */
let leaveGuard: LeaveGuard | null = null;

/**
 * Optional automatic snapshot after a save of the open analysis (`docs/design/first-snapshot.md`,
 * "D with B"). Nothing is recorded before there is a score. The first snapshot with a score is the
 * baseline: the state detection returned (`origin: "detection"`), or — for points placed by hand — the
 * first state in which one view has every core landmark. After that, at most one every ten minutes,
 * so repeated saves do not flood the history. An empty snapshot stored by an earlier build is not a
 * baseline. The snapshot is itself a mutation, so it goes back through `patch` and the queue.
 */
const AUTO_SNAPSHOT_INTERVAL_MS = 10 * 60 * 1000;

const hasDetectedPoints = (analysis: Analysis): boolean =>
  Object.values(analysis.landmarkSets ?? {}).some((set) =>
    Object.values(set?.points ?? {}).some((point) => point.source === "detected" || point.source === "adjusted"),
  );

const hasCompleteCoreSet = (analysis: Analysis): boolean =>
  (Object.entries(analysis.landmarkSets ?? {}) as [ViewType, Analysis["landmarkSets"][ViewType]][]).some(
    ([view, set]) => !!set && CORE_LANDMARKS_BY_VIEW[view].every((id) => !!set.points[id]),
  );

const considerAutoSnapshot = (savedId: string) => {
  const state = useAnalysisStore.getState();
  const active = state.active;
  if (!active || active.id !== savedId) return;
  if (!readSettings().analysis.autoSnapshotOnSave) return;
  if (computeAnalysis(active).scores.raw === null) return;
  const lastScored = newestScoredSnapshot(active);
  if (!lastScored) {
    if (hasDetectedPoints(active)) state.fetchSnapshot("detection");
    else if (hasCompleteCoreSet(active)) state.fetchSnapshot("auto");
    return;
  }
  if (Date.now() - lastScored.createdAt > AUTO_SNAPSHOT_INTERVAL_MS) state.fetchSnapshot("auto");
};

/**
 * Connects the store to the page it runs in. Install once, from the client root:
 *  - pending changes are written the moment the page is hidden or about to go away — and already
 *    when it is asked to unload, while something is unsaved (`onPageLeaving`). None of this is what
 *    keeps a change safe: the journal copy made when the change was (`saveQueue`) does that, because
 *    a page is not always told that it is going away. These handlers only bring the store write
 *    forward;
 *  - when the page comes back into view, what it holds is compared with what is stored meanwhile;
 *  - other tabs are told about stored changes, and their notices are followed.
 * Returns the function that undoes all of it.
 */
export const installAutosaveGuards = (lifecycle?: PageLifecycle): (() => void) => {
  const flushNow = () => {
    void saveQueue.flushNow();
  };
  const removeHide = onPageHide(flushNow, lifecycle);
  const removeShow = onPageShow(() => {
    void useAnalysisStore.getState().syncWithStorage();
  }, lifecycle);
  leaveGuard?.remove();
  const leaving = onPageLeaving(flushNow, lifecycle);
  leaving.arm(saveQueue.status().unsaved);
  leaveGuard = leaving;
  notices?.close();
  const channel = openTabNotices<TabNotice>(TAB_CHANNEL, onNotice);
  notices = channel;
  return () => {
    removeHide();
    removeShow();
    leaving.remove();
    if (leaveGuard === leaving) leaveGuard = null;
    channel.close();
    if (notices === channel) notices = null;
  };
};

/**
 * Copies the blobs an analysis references and rewrites `blobId`s.
 *
 * Analyses must never share a stored blob: deleting one analysis cascades to its images, so a shared
 * blob would silently destroy another analysis's photograph. Copying costs only a blob read/write,
 * and a blob whose record is already missing is left untouched rather than fabricated.
 */
const cloneImages = async (analysis: Analysis): Promise<AnalysisImage[]> => {
  const images: AnalysisImage[] = [];
  /** Blobs written here that nothing has pointed at yet, so a failure can take them back. */
  const written: string[] = [];
  try {
    for (const image of analysis.images) {
      const source = await getImage(image.blobId);
      if (!source) {
        images.push(image);
        continue;
      }
      const blobId = uid("img");
      await putImage({ ...source, id: blobId });
      written.push(blobId);
      images.push({ ...image, blobId });
    }
    return images;
  } catch (error) {
    // A copy that could not be completed leaves nothing behind: an unreferenced blob occupies quota
    // and can never be found again from the interface.
    await Promise.all(written.map((blobId) => deleteImage(blobId).catch(() => undefined)));
    throw error;
  }
};

/**
 * Takes back the blobs a copy wrote for itself when the copy cannot be stored: a blob that no record
 * points at can never be reached again from the interface, and it occupies quota for good.
 */
const discardClones = async (source: Analysis, images: AnalysisImage[]): Promise<void> => {
  const kept = new Set(source.images.map((image) => image.blobId));
  await Promise.all(
    images.filter((image) => !kept.has(image.blobId)).map((image) => deleteImage(image.blobId).catch(() => undefined)),
  );
};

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

/** Id of the analysis whose undo is still offered; the record itself lives in the store. */
let nextImageChange: string | null = null;

/**
 * Photographs set aside for an undo that this tab is still offering.
 *
 * The record of an undo lives in memory, because it is offered for the change just made and nothing
 * else may depend on it. The photograph it holds, though, is a stored blob, and a page that is
 * reloaded would forget the offer while the blob stayed — occupying quota for good and pointing
 * nowhere. The list below is written to `sessionStorage` (this tab only, no schema change), so the
 * next start can recognise exactly those blobs and take them back. Scoped to the tab because that is
 * how long the offer lasts: a second tab did not make this change and has nothing to undo.
 */
const PENDING_ORPHANS_KEY = "facelab.image-orphans";

const readPendingOrphans = (): { analysisId: string; blobId: string }[] => {
  try {
    const raw = globalThis.sessionStorage?.getItem(PENDING_ORPHANS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed)
      ? parsed.filter(
          (entry): entry is { analysisId: string; blobId: string } =>
            !!entry && typeof entry.analysisId === "string" && typeof entry.blobId === "string",
        )
      : [];
  } catch {
    return [];
  }
};

const writePendingOrphans = (entries: { analysisId: string; blobId: string }[]): void => {
  try {
    if (entries.length === 0) globalThis.sessionStorage?.removeItem(PENDING_ORPHANS_KEY);
    else globalThis.sessionStorage?.setItem(PENDING_ORPHANS_KEY, JSON.stringify(entries));
  } catch {
    // A browser that refuses session storage only loses the cleanup, not the change.
  }
};

const rememberOrphan = (analysisId: string, blobId: string | null): void => {
  if (!blobId) return;
  const entries = readPendingOrphans().filter((entry) => entry.blobId !== blobId);
  writePendingOrphans([...entries, { analysisId, blobId }]);
};

const forgetOrphan = (blobId: string | null): void => {
  if (!blobId) return;
  writePendingOrphans(readPendingOrphans().filter((entry) => entry.blobId !== blobId));
};

/**
 * At start-up: a photograph that was set aside for an undo, in a tab that is gone, and that no
 * stored analysis points at any more, is nothing but occupied quota.
 */
const discardUntakenUndoBlobs = async (): Promise<void> => {
  const entries = readPendingOrphans();
  if (entries.length === 0) return;
  for (const entry of entries) {
    const analysis = await loadAnalysis(entry.analysisId).catch(() => undefined);
    // A blob a stored analysis still points at is not an orphan, whatever this list believes.
    const referenced = !!analysis?.images.some((image) => image.blobId === entry.blobId);
    if (!referenced) await deleteImage(entry.blobId).catch(() => undefined);
    forgetOrphan(entry.blobId);
  }
};

/**
 * Closes the undo that is still open: the replaced photograph's blob is deleted, because nothing will
 * point at it again. Called when another image change begins and when the analysis is closed — an
 * undo is offered for the change just made, not for a change from last week.
 */
const settlePreviousImageChange = async (): Promise<void> => {
  const record = useAnalysisStore.getState().lastImageChange;
  if (!record) return;
  nextImageChange = null;
  useAnalysisStore.setState({ lastImageChange: null });
  forgetOrphan(record.orphanBlobId);
  const orphan = record.orphanBlobId;
  if (!orphan) return;
  // An undo that failed to save leaves `active` / the queue pointing at `orphan` again, while
  // `lastImageChange` stayed open for a retry. Never delete a blob that is still referenced.
  const active = useAnalysisStore.getState().active;
  const unsaved = saveQueue.unsavedState(record.analysisId);
  if (
    active?.images.some((image) => image.blobId === orphan) ||
    unsaved?.images.some((image) => image.blobId === orphan)
  ) {
    return;
  }
  const stored = await loadAnalysis(record.analysisId).catch(() => undefined);
  if (stored?.images.some((image) => image.blobId === orphan)) return;
  await deleteImage(orphan).catch(() => undefined);
};

const imageRecordExists = async (blobId: string): Promise<boolean> => !!(await getImage(blobId));

export const useAnalysisStore = create<AnalysisState>()(
  immer((set, get) => ({
    library: [],
    active: null,
    profiles: [...BUILT_IN_PROFILES],
    hydrated: false,
    loading: false,
    dirty: false,
    saveError: null,
    recovered: [],
    pruned: [],
    recovery: null,
    conflicts: [],
    replacedFromStorage: 0,
    lastImageChange: null,
    error: null,

    hydrate: async () => {
      if (get().hydrated) return;
      set({ loading: true });
      try {
        // A change that was journaled and never confirmed by the store is applied first, so
        // everything read below already contains it — unless the page that made it is still open:
        // that page stores its own change, and this one neither stores it nor announces it.
        const replay = await replayJournalAtStartup(journal, recoverAnalysis, {
          alive: (sessions) => presence.alive(sessions),
          wait: (ms) => startupClock.wait(ms),
          now: () => startupClock.now(),
        });
        set({
          recovery: {
            restored: replay.recovered,
            alreadyStored: replay.stale,
            openElsewhere: replay.live,
            conflicts: replay.conflict,
            failed: replay.failed,
          },
        });
        if (replay.recovered.length > 0) set({ recovered: replay.recovered });
        const [storedAnalyses, customProfiles] = await Promise.all([listAnalyses(), listCustomProfiles()]);
        // A recovered change is a stored write like any other: tabs that hold the analysis and have
        // nothing unsaved follow it, instead of running into a refused write at their next edit.
        for (const id of replay.recovered) {
          const stored = storedAnalyses.find((analysis) => analysis.id === id);
          if (stored) announce({ kind: "written", id, token: writeToken(stored) });
        }
        // Retention policy: prune analyses untouched for longer than the configured window.
        const retentionDays = readSettings().privacy.retentionDays;
        let prunedNow: { id: string; name: string }[] = [];
        let analyses = storedAnalyses;
        if (retentionDays && retentionDays > 0) {
          const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
          const expired = analyses.filter((analysis) => analysis.updatedAt < cutoff);
          for (const analysis of expired) {
            await saveQueue.discard(analysis.id);
            await deleteAnalysis(analysis.id);
            announce({ kind: "deleted", id: analysis.id });
          }
          // Reported, not silent: this deletes work nothing can bring back.
          if (expired.length > 0) {
            prunedNow = expired.map((analysis) => ({ id: analysis.id, name: analysis.name }));
          }
          analyses = analyses.filter((analysis) => analysis.updatedAt >= cutoff);
        }
        // A journaled change that another tab has written over since. It was not applied and its
        // entry is kept. Take it into the queue, held: it is this tab's unsaved change now, shown as
        // a conflict until somebody decides, and journaled again whenever the page is hidden.
        //
        // Two sessions can each have left such a change of one analysis. The newest is offered; the
        // others stay in the journal untouched and come up at a later start, one decision at a time.
        for (const id of replay.conflict) {
          // The newest entry that was refused — not the newest entry of the analysis, which can be a
          // living tab's and is not this page's to take over.
          const entry = replay.conflictEntries.find((candidate) => candidate.id === id);
          const stored = analyses.find((analysis) => analysis.id === id);
          if (!entry || !stored) continue;
          try {
            const mine = migrateAnalysis({ ...entry.analysis, snapshots: stored.snapshots, snapshot: stored.snapshot });
            knownWrites.set(id, [...(guardOf(entry)?.expect ?? [])]);
            adopted.set(id, entry);
            saveQueue.track(mine, { schedule: false, journaled: true });
            raiseConflict(id, stored, "recovery");
          } catch {
            // An entry that cannot be read as an analysis cannot be offered either; it stays in the journal.
            adopted.delete(id);
          }
        }
        set({
          library: analyses,
          profiles: [...BUILT_IN_PROFILES, ...customProfiles.filter((p) => !p.builtIn)],
          hydrated: true,
          loading: false,
          ...(prunedNow.length > 0 ? { pruned: prunedNow } : {}),
        });
        void discardUntakenUndoBlobs();
      } catch (error) {
        set({
          error: error instanceof Error ? error.message : "Could not read local storage",
          loading: false,
          hydrated: true,
        });
      }
    },

    refreshLibrary: async () => {
      const analyses = await listAnalyses();
      set({ library: analyses });
    },

    refreshProfiles: async () => {
      const custom = await listCustomProfiles();
      set({ profiles: [...BUILT_IN_PROFILES, ...custom.filter((p) => !p.builtIn)] });
    },

    createAnalysis: async (options) => {
      const settings = readSettings();
      const baseProfile =
        profileById(options?.profileId ?? settings.analysis.defaultProfileId) ??
        get().profiles.find((p) => p.id === (options?.profileId ?? settings.analysis.defaultProfileId)) ??
        BUILT_IN_PROFILES[0];

      let analysis: Analysis;
      if (options?.fromId) {
        const source = get().library.find((a) => a.id === options.fromId) ?? (await loadAnalysis(options.fromId));
        if (source) {
          analysis = structuredClone(source);
          analysis.id = uid("analysis");
          analysis.name = options?.name ?? `${source.name} (copy)`;
          analysis.createdAt = Date.now();
          analysis.updatedAt = Date.now();
          analysis.snapshots = [];
          analysis.snapshot = undefined;
          analysis.interpretations = {};
          // Own copies of the photographs; deleting either analysis must not affect the other.
          analysis.images = await cloneImages(source);
        } else {
          analysis = emptyAnalysis(uid("analysis"), cloneProfile(baseProfile));
        }
      } else {
        analysis = emptyAnalysis(uid("analysis"), cloneProfile(baseProfile));
      }
      if (options?.name) analysis.name = options.name;
      if (!options?.fromId) {
        analysis.profile = cloneProfile(baseProfile);
        analysis.settings.targetSex = settings.analysis.targetSex;
        analysis.settings.referenceSex = settings.analysis.referenceSex;
      }
      const outcome = await saveAnalysis(analysis);
      if (outcome.status === "saved") {
        // A new id cannot conflict; what was stored is the base of every edit that follows.
        analysis.revision = outcome.revision;
        analysis.writeId = outcome.writeId;
        knownWrites.set(analysis.id, [outcome.token]);
        announce({ kind: "written", id: analysis.id, token: outcome.token });
      } else if (options?.fromId) {
        // The copy could not be stored: the blobs written for it point at nothing, so they go. The
        // source record is not needed for that — every blob in `analysis` belongs to the copy.
        await discardClones({ ...analysis, images: [] }, analysis.images);
      }
      set((state) => {
        state.library.unshift(analysis);
        state.active = analysis;
        state.error = null;
      });
      return analysis.id;
    },

    openAnalysis: async (id) => {
      set({ loading: true });
      try {
        // Write what is pending before reading: the record being opened may be the one with the
        // unsaved change, and the stored copy would otherwise replace the newer one in memory.
        await saveQueue.flush();
        const analysis = (await loadAnalysis(id)) ?? get().library.find((a) => a.id === id) ?? null;
        // A change of this analysis that is still unsaved — the write failed, storage refused it
        // because another tab changed the record, or the edit was made while the record was being
        // read — stays what this tab shows. Replacing it with the stored copy would hide it while
        // the queue goes on holding it.
        const unsaved = saveQueue.unsavedState(id);
        if (unsaved) {
          set({ active: unsaved, loading: false, error: null });
          return;
        }
        if (!analysis) {
          set({ loading: false, error: deletedElsewhere.has(id) ? DELETED_ELSEWHERE : "Analysis not found" });
          return;
        }
        // From here on, edits are made from this stored state.
        basedOn(analysis);
        set({ active: analysis, loading: false, error: null });
      } catch (error) {
        set({ loading: false, error: error instanceof Error ? error.message : "Could not open analysis" });
      }
    },

    closeAnalysis: () => {
      // The queue holds its own reference to the unsaved state, so releasing `active` loses nothing.
      void saveQueue.flush();
      // The undo is offered for the change just made, in the analysis just edited. Once another
      // analysis is opened it is unreachable, and the blob it was keeping alive must go with it.
      void settlePreviousImageChange();
      set({ active: null });
    },

    patch: (recipe, options) => {
      const active = get().active;
      if (!active) return;
      set((state) => {
        if (!state.active) return;
        recipe(state.active);
        state.active.updatedAt = Date.now();
        state.dirty = true;
        const index = state.library.findIndex((a) => a.id === state.active!.id);
        if (index >= 0) {
          state.library[index] = state.active;
          state.library.sort((a, b) => b.updatedAt - a.updatedAt);
        } else {
          state.library.unshift(state.active);
        }
      });
      // The state object is immutable from here on (immer freezes it), so the queue can hold it as
      // the snapshot to write.
      const next = get().active;
      if (!next) return;
      saveQueue.track(next, { schedule: options?.save !== false });
      // Editing goes on while a conflict is unsettled; the notice describes the version as it is now.
      const conflicts = get().conflicts;
      if (conflicts.some((conflict) => conflict.id === next.id)) {
        set({
          conflicts: conflicts.map((conflict) =>
            conflict.id === next.id ? { ...conflict, name: next.name, mineUpdatedAt: next.updatedAt } : conflict,
          ),
        });
      }
    },

    save: async () => {
      // Resolves once the queue is idle; an automatic snapshot taken by a write is part of that.
      // The caller gets the outcome, because "the queue emptied" is not the same as "the change was
      // stored": a write can have failed or been refused in favour of another tab.
      await saveQueue.flush();
      const status = saveQueue.status();
      if (status.error) return { ok: false, reason: "error" as const, message: status.error };
      if (get().conflicts.length > 0) return { ok: false, reason: "conflict" as const, message: null };
      return { ok: true, reason: "stored" as const, message: null };
    },

    resolveConflict: async (id, choice) => {
      if (!get().conflicts.some((conflict) => conflict.id === id)) return;
      const mine = saveQueue.unsavedState(id) ?? null;
      // What is stored now, which need not be what was stored when the conflict was noticed.
      const stored = (await loadAnalysis(id)) ?? null;

      if (choice === "keep-mine" && mine) {
        if (stored) {
          // The person has been shown that another version exists and chose this one. The write is
          // still conditional — on the version just read: if the other tab stores yet another state
          // before this write lands, it is refused again and the question comes back.
          basedOn(stored);
        } else {
          // Deleted: written back under its id as a new record. Its photographs were deleted with
          // it and are not restored.
          const outcome = await saveAnalysis(mine, { writeId: stampOf(mine).writeId });
          if (outcome.status === "saved") knownWrites.set(id, [outcome.token]);
          deletedElsewhere.delete(id);
        }
        clearConflict(id);
        saveQueue.release(id);
        // The queue still holds the newest state (edits may have continued); it is written on top.
        await saveQueue.flush();
        if (!get().conflicts.some((conflict) => conflict.id === id)) {
          const written = (await loadAnalysis(id)) ?? null;
          if (written) set({ library: withLibraryEntry(get().library, written) });
        }
        return;
      }

      if (choice === "keep-both" && mine) {
        // This tab's version becomes an analysis of its own — with its own copies of the photographs,
        // because two analyses must never share a stored image (deleting one would destroy the
        // other's photograph).
        //
        // What the copy holds is not fixed when the notice appeared: a person can go on editing this
        // analysis while the photographs are copied and while the copy is written, and an edit made
        // in that time has to end up somewhere. `mine` (what the notice describes) is the starting
        // point; the loop below rewrites the copy with anything newer, and the decision is only
        // closed once the queue holds nothing that is not in the copy. The photographs are copied
        // once, and every rewritten state reuses them.
        let source = mine;
        const images = await cloneImages(source);
        const copyId = pendingCopies.get(id) ?? uid("analysis");
        /** The copy, with `state` as its content: one write of the copy, whichever state it holds. */
        const copyOfState = (state: Analysis): Analysis => {
          const next: Analysis = {
            ...(structuredClone(state) as Analysis),
            id: copyId,
            name: `${state.name} (my version)`,
            images,
            updatedAt: Date.now(),
          };
          delete next.revision;
          delete next.writeId;
          return next;
        };
        let copy: Analysis = copyOfState(source);
        /** Writes the copy; `false` when storage refused or failed (the error is not raised here). */
        let writeError: unknown = null;
        const writeCopy = async (state: Analysis): Promise<boolean> => {
          try {
            const outcome = await saveAnalysis(state);
            if (outcome.status !== "saved") return false;
            copy = state;
            copy.revision = outcome.revision;
            copy.writeId = outcome.writeId;
            announce({ kind: "written", id: copy.id, token: outcome.token });
            return true;
          } catch (error) {
            writeError = error;
            return false;
          }
        };
        if (!(await writeCopy(copy))) {
          // A new id cannot conflict, so this is storage failing or refusing a write. Nothing of the
          // change was discarded: it stays queued, still journaled, and the question can be answered
          // again. The blobs written for the copy point at nothing now, so they are taken back.
          await discardClones(source, images);
          throw new Error(
            `Your version could not be saved as a new analysis (${copy.name})${writeError instanceof Error ? `: ${writeError.message}` : ""}. Nothing was changed.`,
          );
        }
        pendingCopies.set(id, copyId);

        // Close the decision only when nothing the queue holds is missing from the copy. `taken` is
        // `true` once the state the copy was made from (or a later one, now in the copy as well) has
        // left the queue — then the analysis shows the stored version, in the same task, with no
        // await between, so an edit cannot slip in and be replaced.
        //
        // It is `false` while an edit arrived and was not in the copy yet (the loop rewrites the copy
        // with it) or while a write is in flight (the loop waits for it to land, since nothing can be
        // dropped under it). Neither is ever thrown away: the loop ends either with the queue empty of
        // that state, or with the copy holding everything and the state dropped in one step.
        let taken = false;
        /** A later write of the copy failed: the copy exists, but not with everything yet. */
        let incomplete = false;
        for (;;) {
          if (saveQueue.dropCurrent(id, source)) {
            taken = true;
            break;
          }
          const newest = saveQueue.unsavedState(id);
          if (newest && newest !== source) {
            source = newest;
            if (!(await writeCopy(copyOfState(source)))) {
              incomplete = true;
              break;
            }
            continue;
          }
          // Nothing newer is waiting, so a write is in flight. Let it land and look again: it carries
          // a state at least as new as the copy's content.
          await saveQueue.flush();
          const after = saveQueue.unsavedState(id);
          if (!after) {
            taken = true; // everything this tab had is stored, and the copy holds it
            break;
          }
          source = after;
          if (!(await writeCopy(copyOfState(source)))) {
            incomplete = true;
            break;
          }
        }

        const current = get();
        let library = withLibraryEntry(
          taken ? current.library.filter((entry) => entry.id !== id) : current.library,
          copy,
        );
        if (taken && stored) library = withLibraryEntry(library, stored);
        set({
          library,
          ...(taken
            ? {
                ...(current.active?.id === id
                  ? { active: stored ?? null, replacedFromStorage: current.replacedFromStorage + 1 }
                  : {}),
                conflicts: current.conflicts.filter((conflict) => conflict.id !== id),
                dirty: saveQueue.status().unsaved,
              }
            : {}),
        });
        if (taken) {
          pendingCopies.delete(id);
          if (stored) basedOn(stored);
          else {
            knownWrites.delete(id);
            deletedElsewhere.add(id);
            if (current.active?.id === id) set({ error: DELETED_ELSEWHERE });
          }
          return; // settled: nothing is left to discard
        }
        if (incomplete) {
          // The copy holds what it could be written with; the newest edit is still in the queue, and
          // the question is still open. Dropping it here (as the steps below would) would lose it, so
          // the analysis stays as it is and a person is asked again.
          throw new Error(
            `“${copy.name}” was saved without the newest change: storage could not be written. Nothing was discarded — decide again once saving works.`,
          );
        }
      }

      // `take-theirs`, the second half of `keep-both`, and `keep-mine` with nothing left to keep:
      // drop what is unsaved here (and its journal entry) and show what is stored.
      //
      // A copy left half-finished by an earlier "keep both" is not this decision's copy any more: the
      // next "keep both" starts a new record instead of rewriting that one.
      pendingCopies.delete(id);
      await saveQueue.discard(id);
      clearConflict(id);
      const settled = get();
      const isActive = settled.active?.id === id;
      if (stored) {
        if (isActive) basedOn(stored);
        else knownWrites.delete(id);
        set({
          library: withLibraryEntry(settled.library, stored),
          ...(isActive ? { active: stored, replacedFromStorage: settled.replacedFromStorage + 1 } : {}),
        });
      } else {
        knownWrites.delete(id);
        deletedElsewhere.add(id);
        set({
          library: settled.library.filter((entry) => entry.id !== id),
          ...(isActive ? { active: null, error: DELETED_ELSEWHERE } : {}),
        });
      }
    },

    syncWithStorage: async () => {
      if (!get().hydrated) return;
      const ids = new Set<string>(saveQueue.unsavedIds());
      const active = get().active;
      if (active) ids.add(active.id);
      await Promise.all([...ids].map((id) => followStored(id)));
    },

    removeAnalysis: async (id) => {
      // Drop the pending save first and wait for one in flight: a write issued after the delete would
      // bring the record back, without its photographs.
      await saveQueue.discard(id);
      await deleteAnalysis(id);
      knownWrites.delete(id);
      pendingCopies.delete(id);
      clearConflict(id);
      announce({ kind: "deleted", id });
      set((state) => {
        state.library = state.library.filter((a) => a.id !== id);
        if (state.active?.id === id) state.active = null;
      });
    },

    beforeStorageChange: async () => {
      await saveQueue.flush();
      const unsettled = get().conflicts;
      if (unsettled.length > 0) {
        throw new Error(
          `“${unsettled[0].name}” has a change that conflicts with another tab. Decide which version to keep, then try again.`,
        );
      }
      // Still unsaved after a flush and not a conflict: the write failed. `afterStorageChange`
      // releases what is held in memory, which would drop that change without a word.
      const status = saveQueue.status();
      if (status.unsaved) {
        throw new Error(
          `A change could not be saved${status.error ? ` (${status.error})` : ""}, and this would discard it. Try again once saving works.`,
        );
      }
    },

    beforeExport: async () => {
      await saveQueue.flush();
      const status = saveQueue.status();
      if (!status.unsaved) return { stored: true, missing: [] };
      // A write failed (`status.error`) or was refused because another tab changed the record
      // (`conflicts`). Either way the stored record is older than this tab's copy, and the names are
      // what the user needs in order to decide what to do about it.
      const unsaved = saveQueue.unsavedIds();
      const conflicts = new Set(get().conflicts.map((conflict) => conflict.id));
      const missing = [
        ...new Set(
          unsaved.map(
            (id) => saveQueue.unsavedState(id)?.name ?? get().library.find((entry) => entry.id === id)?.name ?? id,
          ),
        ),
      ];
      return { stored: !status.error && unsaved.every((id) => !conflicts.has(id)), missing };
    },

    afterStorageChange: async () => {
      // Anything still held in memory may now be older than what is stored; writing it back would
      // undo the change. Nothing is pending (see `beforeStorageChange`), so releasing is safe.
      await saveQueue.discardAll();
      knownWrites.clear();
      set({ active: null, conflicts: [] });
      announce({ kind: "changed" });
      await Promise.all([get().refreshLibrary(), get().refreshProfiles()]);
    },

    wipeLocalData: async () => {
      await saveQueue.discardAll();
      set({ active: null });
      await clearAllData();
      journal.clearAll();
      journaledHere.clear();
      presence.release();
      adopted.clear();
      knownWrites.clear();
      deletedElsewhere.clear();
      set({ library: [], recovered: [], pruned: [], recovery: null, conflicts: [], saveError: null });
      announce({ kind: "changed" });
      await get().refreshProfiles();
    },

    duplicateAnalysis: async (id) => {
      // The copy is made from the stored record, so pending changes have to be in it first.
      await saveQueue.flush();
      const source = (await loadAnalysis(id)) ?? get().library.find((a) => a.id === id);
      if (!source) return null;
      const copy = structuredClone(source);
      copy.id = uid("analysis");
      copy.name = `${source.name} (copy)`;
      copy.createdAt = Date.now();
      copy.updatedAt = Date.now();
      copy.snapshots = [];
      copy.snapshot = undefined;
      copy.images = await cloneImages(source);
      const outcome = await saveAnalysis(copy);
      if (outcome.status === "saved") {
        copy.revision = outcome.revision;
        copy.writeId = outcome.writeId;
        announce({ kind: "written", id: copy.id, token: outcome.token });
      } else {
        // Not stored, so nothing will ever point at the blobs written for it.
        await discardClones(source, copy.images);
      }
      set((state) => {
        state.library.unshift(copy);
      });
      return copy.id;
    },

    /**
     * Puts a photograph in, or replaces the one under that view.
     *
     * Everything derived from the photograph that leaves is dropped in the same `patch`: its landmark
     * set (including the custom lines drawn on it), the measurements that used those landmarks, and
     * the interpretations that described them. Keeping any of it would present measurements taken on
     * a face that is no longer there as measurements of this one — the failure the whole change is
     * built to avoid.
     *
     * The new blob is written before anything in memory changes, and the old blob is deleted only
     * after the change is stored, so a failure at either end leaves a consistent analysis rather than
     * an image the record points at and storage does not hold.
     */
    setImage: async ({ view, image, quality, analysisId }) => {
      const initial = get().active;
      const refused = (message: string): ImageChangeResult => ({ ok: false, reason: "error", message, report: null });
      if (!initial) return refused("No analysis is open.");
      if (analysisId && initial.id !== analysisId) return refused("That analysis is no longer open.");
      const targetId = analysisId ?? initial.id;
      if (nextImageChange !== null) await settlePreviousImageChange();
      // Written first: the record must never point at a blob that is not there.
      if (!(await imageRecordExists(image.blobId))) return refused("The photograph is no longer in local storage.");
      const active = get().active;
      if (!active || active.id !== targetId) return refused("That analysis is no longer open.");
      if (active.images.some((other) => other.blobId === image.blobId)) {
        return refused("That photograph is already in this analysis.");
      }

      const nextImage: AnalysisImage = image.role === view ? image : { ...image, role: view };
      const previous = active.images.find((candidate) => candidate.role === view) ?? null;
      const previousSet = active.landmarkSets[view]
        ? (structuredClone(active.landmarkSets[view]!) as LandmarkSet)
        : null;
      // One rule for what belongs to the view, shared with the dialog that asks for permission.
      const impact = imageChangeImpact(active, view);
      const droppedInterpretations = previousSet ? interpretationsOfView(active, view) : [];

      const freshSet: LandmarkSet = {
        view,
        points: {},
        customDefs: [],
        // A new photograph was not seen by any detector. The old provenance would describe another image.
      };
      const label = previous ? `Replaced the ${viewLabel(view)}` : `Added the ${viewLabel(view)}`;

      get().patch((draft) => {
        draft.images = previous
          ? draft.images.map((candidate) => (candidate.blobId === previous.blobId ? nextImage : candidate))
          : [...draft.images, nextImage];
        draft.landmarkSets[view] = freshSet;
        draft.measurements = impact.keptMeasurements;
        for (const key of droppedInterpretations) delete draft.interpretations[key];
      });
      const outcome = await get().save();

      set({
        lastImageChange: {
          analysisId: active.id,
          label,
          view,
          before: { image: previous, landmarkSet: previousSet },
          after: { image: nextImage, landmarkSet: freshSet },
          previousMeasurements: impact.droppedMeasurements,
          orphanBlobId: previous ? previous.blobId : null,
          droppedInterpretations: droppedInterpretations.length,
          quality,
        },
      });
      nextImageChange = active.id;
      rememberOrphan(active.id, previous ? previous.blobId : null);

      return {
        ...outcome,
        report: {
          label,
          view,
          replacedImage: !!previous,
          empty: false,
          removedLandmarkPoints: impact.landmarks,
          removedMeasurements: impact.droppedMeasurements.length,
          droppedInterpretations: droppedInterpretations.length,
          undoable: true,
        },
      };
    },

    removeImage: async (view, options) => {
      const initial = get().active;
      const refused = (message: string): ImageChangeResult => ({ ok: false, reason: "error", message, report: null });
      if (!initial) return refused("No analysis is open.");
      if (options?.analysisId && initial.id !== options.analysisId) return refused("That analysis is no longer open.");
      const targetId = options?.analysisId ?? initial.id;
      if (!initial.images.some((candidate) => candidate.role === view)) return refused("That view has no photograph.");
      if (nextImageChange !== null) await settlePreviousImageChange();

      const active = get().active;
      if (!active || active.id !== targetId) return refused("That analysis is no longer open.");
      const previous = active.images.find((candidate) => candidate.role === view);
      if (!previous) return refused("That view has no photograph.");

      const previousSet = active.landmarkSets[view]
        ? (structuredClone(active.landmarkSets[view]!) as LandmarkSet)
        : null;
      const impact = imageChangeImpact(active, view);
      const droppedInterpretations = previousSet ? interpretationsOfView(active, view) : [];
      const label = `Removed the ${viewLabel(view)}`;

      get().patch((draft) => {
        draft.images = draft.images.filter((candidate) => candidate.blobId !== previous.blobId);
        delete draft.landmarkSets[view];
        draft.measurements = impact.keptMeasurements;
        for (const key of droppedInterpretations) delete draft.interpretations[key];
      });
      const outcome = await get().save();

      set({
        lastImageChange: {
          analysisId: active.id,
          label,
          view,
          before: { image: previous, landmarkSet: previousSet },
          after: { image: null, landmarkSet: null },
          previousMeasurements: impact.droppedMeasurements,
          orphanBlobId: previous.blobId,
          droppedInterpretations: droppedInterpretations.length,
        },
      });
      nextImageChange = active.id;
      rememberOrphan(active.id, previous.blobId);

      return {
        ...outcome,
        report: {
          label,
          view,
          replacedImage: true,
          empty: true,
          removedLandmarkPoints: impact.landmarks,
          removedMeasurements: impact.droppedMeasurements.length,
          droppedInterpretations: droppedInterpretations.length,
          undoable: true,
        },
      };
    },

    /**
     * Puts the photograph and everything that was measured on it back. The blob of a replaced or
     * removed photograph has been kept in storage until now, precisely so this can be honest: the
     * undo restores the record it was, not an empty frame.
     */
    undoImageChange: async (analysisId) => {
      const initial = get().active;
      const record = get().lastImageChange;
      if (!initial || !record || record.analysisId !== initial.id || (analysisId && initial.id !== analysisId)) {
        return { ok: false, reason: "error" as const, message: "There is nothing to undo.", report: null };
      }
      const { before, after, previousMeasurements, orphanBlobId } = record;
      if (before.image && !(await imageRecordExists(before.image.blobId))) {
        return {
          ok: false,
          reason: "error" as const,
          message: "The earlier photograph is no longer in local storage.",
          report: null,
        };
      }
      const active = get().active;
      if (!active || active.id !== initial.id) {
        return { ok: false, reason: "error" as const, message: "That analysis is no longer open.", report: null };
      }

      get().patch((draft) => {
        if (before.image) {
          if (after.image) {
            draft.images = draft.images.some((candidate) => candidate.blobId === after.image!.blobId)
              ? draft.images.map((candidate) => (candidate.blobId === after.image!.blobId ? before.image! : candidate))
              : draft.images.some((candidate) => candidate.blobId === before.image!.blobId)
                ? draft.images
                : [...draft.images, before.image];
          } else if (!draft.images.some((candidate) => candidate.blobId === before.image!.blobId)) {
            draft.images = [...draft.images, before.image];
          }
        } else {
          draft.images = draft.images.filter((candidate) => candidate.blobId !== after.image?.blobId);
        }
        if (before.landmarkSet) draft.landmarkSets[record.view] = before.landmarkSet;
        else delete draft.landmarkSets[record.view];
        const present = new Set(draft.measurements.map((measurement) => measurement.id));
        for (const measurement of previousMeasurements)
          if (!present.has(measurement.id)) draft.measurements.push(measurement);
      });
      const outcome = await get().save();

      // Only settle once storage confirms the restore. Deleting `nowOrphan` before that would leave
      // a stored record pointing at a deleted blob, while clearing `lastImageChange` / the orphan
      // list would prevent a retry and lose recovery tracking.
      if (!outcome.ok) {
        return {
          ...outcome,
          report: {
            label: `Undid: ${record.label.toLowerCase()}`,
            view: record.view,
            replacedImage: !!after.image,
            empty: !before.image,
            removedLandmarkPoints: after.landmarkSet ? Object.keys(after.landmarkSet.points).length : 0,
            removedMeasurements: 0,
            droppedInterpretations: 0,
            undoable: true,
          },
        };
      }

      // The photograph that the change had put in is now the one nobody points at.
      const nowOrphan = after.image?.blobId ?? null;
      set({ lastImageChange: null });
      nextImageChange = null;
      forgetOrphan(orphanBlobId);
      if (nowOrphan && nowOrphan !== orphanBlobId) await deleteImage(nowOrphan).catch(() => undefined);

      return {
        ...outcome,
        report: {
          label: `Undid: ${record.label.toLowerCase()}`,
          view: record.view,
          replacedImage: !!after.image,
          empty: !before.image,
          removedLandmarkPoints: after.landmarkSet ? Object.keys(after.landmarkSet.points).length : 0,
          removedMeasurements: 0,
          droppedInterpretations: 0,
          undoable: false,
        },
      };
    },

    rename: (name) => {
      get().patch((draft) => {
        draft.name = name.trim() || "Untitled analysis";
      });
    },

    setLandmarkSet: (view, landmarkSet) => {
      get().patch((draft) => {
        draft.landmarkSets[view] = landmarkSet;
        draft.updatedAt = Date.now();
      });
    },

    moveLandmark: (view, id, point) => {
      get().patch((draft) => {
        const set = draft.landmarkSets[view];
        if (!set) return;
        const existing = set.points[id];
        // Placing a landmark ends a removal: it has a point again.
        draft.landmarkSets[view] = placeLandmarkInSet(plain(set), id, {
          x: point.x ?? existing?.x ?? 0,
          y: point.y ?? existing?.y ?? 0,
          z: point.z ?? existing?.z,
          confidence:
            point.source === "manual" || point.source === "custom"
              ? 1
              : (point.confidence ?? existing?.confidence ?? 1),
          source: point.source ?? existing?.source ?? "manual",
        });
      });
    },

    removeLandmark: (view, id) => {
      get().patch((draft) => {
        const set = draft.landmarkSets[view];
        if (!set) return;
        // A removal by a person is recorded, so that a later detector run does not put the point back.
        draft.landmarkSets[view] = removeLandmarkFromSet(plain(set), id);
      });
    },

    addCustomLandmark: (view, def, point) => {
      get().patch((draft) => {
        const set = (draft.landmarkSets[view] ??= { view, points: {}, customDefs: [] });
        set.customDefs.push({
          id: def.id,
          name: def.name,
          group: "custom",
          description: def.description,
          color: def.color,
          createdAt: Date.now(),
        });
        set.points[def.id] = { ...point, confidence: 1, source: "custom" };
      });
    },

    setMeasurements: (measurements) => {
      get().patch((draft) => {
        draft.measurements = measurements;
      });
    },

    addMeasurement: (measurement) => {
      get().patch((draft) => {
        draft.measurements.push(measurement);
      });
    },

    removeMeasurement: (id) => {
      get().patch((draft) => {
        draft.measurements = draft.measurements.filter((m) => m.id !== id);
      });
    },

    setFeatureRating: (rating) => {
      get().patch((draft) => {
        const index = draft.featureRatings.findIndex((r) => r.featureId === rating.featureId);
        if (index >= 0) draft.featureRatings[index] = rating;
        else draft.featureRatings.push(rating);
      });
    },

    clearFeatureRating: (featureId) => {
      get().patch((draft) => {
        draft.featureRatings = draft.featureRatings.filter((r) => r.featureId !== featureId);
      });
    },

    setMetricOverride: (metricId, override) => {
      get().patch((draft) => {
        if (override) draft.metricOverrides[metricId] = override;
        else delete draft.metricOverrides[metricId];
      });
    },

    setRegionOverride: (regionId, override) => {
      get().patch((draft) => {
        if (override) draft.regionOverrides[regionId] = override;
        else delete draft.regionOverrides[regionId];
      });
    },

    setInterpretation: (targetId, interpretation) => {
      get().patch((draft) => {
        if (interpretation) draft.interpretations[targetId] = interpretation;
        else delete draft.interpretations[targetId];
      });
    },

    setPillarOverride: (pillarId, override) => {
      get().patch((draft) => {
        if (!draft.pillarOverrides) draft.pillarOverrides = {};
        if (override) draft.pillarOverrides[pillarId] = override;
        else delete draft.pillarOverrides[pillarId];
      });
    },

    addCustomMetric: (metric) => {
      get().patch((draft) => {
        draft.customMetrics.push(metric);
      });
    },

    removeCustomMetric: (id) => {
      get().patch((draft) => {
        draft.customMetrics = draft.customMetrics.filter((m) => m.id !== id);
        delete draft.metricOverrides[id];
      });
    },

    fetchSnapshot: (origin = "manual") => {
      const active = get().active;
      if (!active) return;
      const computation = computeAnalysis(active);
      const snapshot = { ...createSnapshot(active, computation), origin };
      // Through `patch` like every other mutation, then written at once: a snapshot is a deliberate
      // record, not an edit to coalesce.
      get().patch((draft) => {
        draft.snapshots.unshift(snapshot);
        draft.snapshots = draft.snapshots.slice(0, 40);
        draft.snapshot = snapshot;
      });
      void saveQueue.flush();
    },

    saveProfile: async (profile) => {
      await persistProfile(profile);
      await get().refreshProfiles();
    },

    removeProfile: async (id) => {
      await removeProfile(id);
      await get().refreshProfiles();
    },
  })),
);

/** Convenience selectors. */
export const useActiveAnalysis = () => useAnalysisStore((s) => s.active);
export const useAnalysisLibrary = () => useAnalysisStore((s) => s.library);
export const useProfiles = () => useAnalysisStore((s) => s.profiles);
