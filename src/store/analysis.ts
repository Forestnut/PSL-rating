"use client";

/**
 * Analysis library + editing store.
 *
 * The active analysis is held in memory for instant interaction. Every mutation goes through
 * `patch`, which guarantees that `updatedAt` changes, that the library index stays in sync and that
 * the new state is handed to the save queue (`lib/autosave.ts`) — there is one write path, so no
 * screen can drift from persistence.
 *
 * The queue writes after a short quiet period, at the latest after two seconds of continuous
 * editing, and immediately when the page is hidden (`installAutosaveGuards`). It keeps unsaved state
 * per analysis, so opening another analysis cannot drop the last change of the previous one.
 */
import { create } from "zustand";
import { immer } from "zustand/middleware/immer";
import {
  clearAllData,
  createUnsavedJournal,
  deleteAnalysis,
  getImage,
  listAnalyses,
  listCustomProfiles,
  loadAnalysis,
  putImage,
  recoverAnalysis,
  replayUnsavedJournal,
  saveAnalysis,
  saveProfile as persistProfile,
  deleteProfile as removeProfile,
} from "../lib/persistence";
import { createSaveQueue, onPageHide, type PageLifecycle } from "../lib/autosave";
import {
  emptyAnalysis,
  type AIInterpretation,
  type Analysis,
  type AnalysisImage,
  type CustomMetricDef,
  type Measurement,
} from "../domain/analysis/types";
import type { LandmarkPoint, LandmarkSet, ViewType } from "../domain/landmarks/types";
import type { FeatureRating } from "../domain/features/catalog";
import type { MetricOverride } from "../domain/metrics/evaluate";
import type { RegionOverride as RegionOverrideType } from "../domain/scoring/types";
import { BUILT_IN_PROFILES, cloneProfile, profileById } from "../domain/scoring/profiles";
import type { ScoringProfile } from "../domain/scoring/types";
import { createSnapshot, computeAnalysis } from "../domain/analysis/compute";
import { readSettings } from "../lib/settings";
import { uid } from "../lib/utils";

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
  /** Analyses whose last change was recovered from the unsaved-change journal at start-up. */
  recovered: string[];
  error: string | null;

  hydrate: () => Promise<void>;
  refreshLibrary: () => Promise<void>;
  createAnalysis: (options?: { name?: string; profileId?: string; fromId?: string }) => Promise<string>;
  openAnalysis: (id: string) => Promise<void>;
  closeAnalysis: () => void;
  patch: (recipe: (draft: Analysis) => void, options?: { save?: boolean }) => void;
  /** Writes every pending change now. Resolves when nothing is waiting or a write has failed (`saveError`). */
  save: () => Promise<void>;
  removeAnalysis: (id: string) => Promise<void>;
  /**
   * Call before storage is changed behind the store's back (a backup import): pending changes are
   * written first, so they are part of what the change sees.
   */
  beforeStorageChange: () => Promise<void>;
  /** Call afterwards: the in-memory analysis is released, so the next screen reads what is stored. */
  afterStorageChange: () => Promise<void>;
  /** Deletes every local record. Pending saves are dropped first, so nothing is written back. */
  wipeLocalData: () => Promise<void>;
  duplicateAnalysis: (id: string) => Promise<string | null>;
  rename: (name: string) => void;

  setLandmarkSet: (view: ViewType, set: LandmarkSet) => void;
  moveLandmark: (view: ViewType, id: string, point: Partial<LandmarkPoint>) => void;
  removeLandmark: (view: ViewType, id: string) => void;
  addCustomLandmark: (view: ViewType, def: { id: string; name: string; description?: string; color?: string }, point: LandmarkPoint) => void;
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
  fetchSnapshot: () => void;
  saveProfile: (profile: ScoringProfile) => Promise<void>;
  removeProfile: (id: string) => Promise<void>;
  refreshProfiles: () => Promise<void>;
}

const journal = createUnsavedJournal();

/**
 * The single write path for analyses. Declared before the store; `onChange` only runs later, when
 * the store exists.
 */
const saveQueue = createSaveQueue<Analysis>({
  write: async (analysis) => {
    await saveAnalysis(analysis);
    try {
      considerAutoSnapshot(analysis.id);
    } catch {
      // The record is stored. A snapshot that could not be computed must not turn the save into a failure.
    }
  },
  journal: { write: (analysis) => journal.write(analysis), clear: (id) => journal.clear(id) },
  onChange: (status) => {
    useAnalysisStore.setState({ dirty: status.unsaved, saveError: status.error });
  },
});

/**
 * Optional automatic snapshot after a save of the open analysis: only when there is something to
 * record and the last snapshot is older than ten minutes, so repeated saves do not flood the history.
 * The snapshot is itself a mutation, so it goes back through `patch` and the queue.
 */
const AUTO_SNAPSHOT_INTERVAL_MS = 10 * 60 * 1000;

const considerAutoSnapshot = (savedId: string) => {
  const state = useAnalysisStore.getState();
  const active = state.active;
  if (!active || active.id !== savedId) return;
  if (!readSettings().analysis.autoSnapshotOnSave) return;
  const hasScores = Object.keys(active.landmarkSets ?? {}).length > 0;
  const lastSnapshotAt = active.snapshot?.createdAt ?? 0;
  if (hasScores && Date.now() - lastSnapshotAt > AUTO_SNAPSHOT_INTERVAL_MS) state.fetchSnapshot();
};

/**
 * Writes pending changes the moment the page is hidden or about to go away. Install once, from the
 * client root. Returns the function that removes the listeners.
 */
export const installAutosaveGuards = (lifecycle?: PageLifecycle): (() => void) =>
  onPageHide(() => {
    void saveQueue.flushNow();
  }, lifecycle);

/**
 * Copies the blobs an analysis references and rewrites `blobId`s.
 *
 * Analyses must never share a stored blob: deleting one analysis cascades to its images, so a shared
 * blob would silently destroy another analysis's photograph. Copying costs only a blob read/write,
 * and a blob whose record is already missing is left untouched rather than fabricated.
 */
const cloneImages = async (analysis: Analysis): Promise<AnalysisImage[]> => {
  const images: AnalysisImage[] = [];
  for (const image of analysis.images) {
    const source = await getImage(image.blobId);
    if (!source) {
      images.push(image);
      continue;
    }
    const blobId = uid("img");
    await putImage({ ...source, id: blobId });
    images.push({ ...image, blobId });
  }
  return images;
};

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
    error: null,

    hydrate: async () => {
      if (get().hydrated) return;
      set({ loading: true });
      try {
        // A change that was journaled when the page was hidden and never confirmed by the store is
        // applied first, so everything read below already contains it.
        const replay = await replayUnsavedJournal(journal, recoverAnalysis);
        if (replay.recovered.length > 0) set({ recovered: replay.recovered });
        const [storedAnalyses, customProfiles] = await Promise.all([listAnalyses(), listCustomProfiles()]);
        // Retention policy: prune analyses untouched for longer than the configured window.
        const retentionDays = readSettings().privacy.retentionDays;
        let analyses = storedAnalyses;
        if (retentionDays && retentionDays > 0) {
          const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
          const expired = analyses.filter((analysis) => analysis.updatedAt < cutoff);
          for (const analysis of expired) {
            await saveQueue.discard(analysis.id);
            await deleteAnalysis(analysis.id);
          }
          analyses = analyses.filter((analysis) => analysis.updatedAt >= cutoff);
        }
        set({
          library: analyses,
          profiles: [...BUILT_IN_PROFILES, ...customProfiles.filter((p) => !p.builtIn)],
          hydrated: true,
          loading: false,
        });
      } catch (error) {
        set({ error: error instanceof Error ? error.message : "Could not read local storage", loading: false, hydrated: true });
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
      await saveAnalysis(analysis);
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
        if (!analysis) {
          set({ loading: false, error: "Analysis not found" });
          return;
        }
        set({ active: analysis, loading: false, error: null });
      } catch (error) {
        set({ loading: false, error: error instanceof Error ? error.message : "Could not open analysis" });
      }
    },

    closeAnalysis: () => {
      // The queue holds its own reference to the unsaved state, so releasing `active` loses nothing.
      void saveQueue.flush();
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
      if (next) saveQueue.track(next, { schedule: options?.save !== false });
    },

    save: async () => {
      // Resolves once the queue is idle; an automatic snapshot taken by a write is part of that.
      await saveQueue.flush();
    },

    removeAnalysis: async (id) => {
      // Drop the pending save first and wait for one in flight: a write issued after the delete would
      // bring the record back, without its photographs.
      await saveQueue.discard(id);
      await deleteAnalysis(id);
      set((state) => {
        state.library = state.library.filter((a) => a.id !== id);
        if (state.active?.id === id) state.active = null;
      });
    },

    beforeStorageChange: async () => {
      await saveQueue.flush();
    },

    afterStorageChange: async () => {
      // Anything still held in memory may now be older than what is stored; writing it back would
      // undo the change. Nothing is pending (see `beforeStorageChange`), so releasing is safe.
      await saveQueue.discardAll();
      set({ active: null });
      await Promise.all([get().refreshLibrary(), get().refreshProfiles()]);
    },

    wipeLocalData: async () => {
      await saveQueue.discardAll();
      set({ active: null });
      await clearAllData();
      journal.clearAll();
      set({ library: [], recovered: [], saveError: null });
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
      await saveAnalysis(copy);
      set((state) => {
        state.library.unshift(copy);
      });
      return copy.id;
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
        set.points[id] = {
          x: point.x ?? existing?.x ?? 0,
          y: point.y ?? existing?.y ?? 0,
          z: point.z ?? existing?.z,
          confidence: point.source === "manual" || point.source === "custom" ? 1 : point.confidence ?? existing?.confidence ?? 1,
          source: point.source ?? existing?.source ?? "manual",
        };
      });
    },

    removeLandmark: (view, id) => {
      get().patch((draft) => {
        const set = draft.landmarkSets[view];
        if (!set) return;
        delete set.points[id];
        set.customDefs = set.customDefs.filter((c) => c.id !== id);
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

    fetchSnapshot: () => {
      const active = get().active;
      if (!active) return;
      const computation = computeAnalysis(active);
      const snapshot = createSnapshot(active, computation);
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
  }))
);

/** Convenience selectors. */
export const useActiveAnalysis = () => useAnalysisStore((s) => s.active);
export const useAnalysisLibrary = () => useAnalysisStore((s) => s.library);
export const useProfiles = () => useAnalysisStore((s) => s.profiles);
