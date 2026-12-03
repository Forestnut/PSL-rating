/**
 * Record migrations — pure functions, no database access.
 *
 * Every persisted shape gets exactly one migration entry point. Both the IndexedDB upgrade path and
 * the portable-import path call these, so an old browser database and an old backup file are
 * reconstructed by the same code. They must be idempotent: running a migration on an already-current
 * record returns an equivalent record.
 */
import {
  ANALYSIS_SCHEMA_VERSION,
  LOCAL_OWNER_ID,
  type Analysis,
  type AnalysisVisibility,
} from "@facelab/domain/analysis/types";
import type { ScoringProfile } from "@facelab/domain/scoring/types";
import {
  DATABASE_SCHEMA_VERSION,
  PORTABLE_FORMAT,
  PORTABLE_VERSION,
  type ChatRecord,
  type PortableExport,
  type PortableImage,
  type SavedPrompt,
  type SettingRecord,
} from "./types";

export class MigrationError extends Error {
  constructor(
    readonly kind: string,
    readonly id: string,
    message: string,
  ) {
    super(message);
    this.name = "MigrationError";
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asArray = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

const asString = (value: unknown, fallback: string): string => (typeof value === "string" ? value : fallback);

const asNumber = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const normaliseVisibility = (value: unknown): AnalysisVisibility => (value === "shared" ? "shared" : "private");

/**
 * Brings an analysis record up to `ANALYSIS_SCHEMA_VERSION`.
 *
 * v1 records (schema version 1, written before ownership existed) have no `ownerId`, `visibility` or
 * `schemaVersion`. They belong to the local workspace, so they are adopted by `LOCAL_OWNER_ID`.
 */
export const migrateAnalysis = (raw: unknown): Analysis => {
  if (!isRecord(raw)) {
    throw new MigrationError("analysis", "unknown", "An analysis record is not an object.");
  }
  const id = asString(raw.id, "");
  if (!id) throw new MigrationError("analysis", "unknown", "An analysis record has no id.");
  if (!isRecord(raw.profile)) {
    throw new MigrationError(
      "analysis",
      id,
      "An analysis record has no scoring profile, so its scores cannot be interpreted.",
    );
  }

  const base = raw as unknown as Analysis;
  // Write stamps are optional and set by the adapter; a damaged one is dropped, never repaired.
  const { revision: _revision, writeId: _writeId, ...rest } = base;
  const stamps: Pick<Analysis, "revision" | "writeId"> = {};
  if (typeof raw.revision === "number" && Number.isFinite(raw.revision) && raw.revision > 0)
    stamps.revision = Math.floor(raw.revision);
  if (typeof raw.writeId === "string" && raw.writeId) stamps.writeId = raw.writeId;
  return {
    ...rest,
    ...stamps,
    schemaVersion: ANALYSIS_SCHEMA_VERSION,
    ownerId: asString(raw.ownerId, LOCAL_OWNER_ID),
    visibility: normaliseVisibility(raw.visibility),
    id,
    name: asString(raw.name, "Untitled analysis"),
    createdAt: asNumber(raw.createdAt, Date.now()),
    updatedAt: asNumber(raw.updatedAt, asNumber(raw.createdAt, Date.now())),
    status: raw.status === "ready" ? "ready" : "draft",
    notes: asString(raw.notes, ""),
    tags: asArray<string>(raw.tags).filter((tag) => typeof tag === "string"),
    images: asArray(base.images),
    landmarkSets: isRecord(raw.landmarkSets) ? withReadableRemovals(raw.landmarkSets as Analysis["landmarkSets"]) : {},
    measurements: asArray(base.measurements),
    customMetrics: asArray(base.customMetrics),
    featureRatings: asArray(base.featureRatings),
    metricOverrides: isRecord(raw.metricOverrides) ? (raw.metricOverrides as Analysis["metricOverrides"]) : {},
    regionOverrides: isRecord(raw.regionOverrides) ? (raw.regionOverrides as Analysis["regionOverrides"]) : {},
    pillarOverrides: isRecord(raw.pillarOverrides) ? (raw.pillarOverrides as Analysis["pillarOverrides"]) : {},
    interpretations: isRecord(raw.interpretations) ? (raw.interpretations as Analysis["interpretations"]) : {},
    snapshots: asArray(base.snapshots),
    settings: isRecord(raw.settings)
      ? (raw.settings as Analysis["settings"])
      : { targetSex: null, referenceSex: null, showConfidence: true, preferredView: "front" },
  } as Analysis;
};

/**
 * Removal records (`LandmarkSet.removed`, added 2026-11-22) as the editor can rely on them: every
 * entry has the time of the removal and the point as it was, and no landmark that has a point is
 * listed as removed. An entry that is not of that shape is dropped — the landmark is then simply
 * "not placed", which is what it was before removals were recorded. A set without `removed`, and a
 * set whose records are all sound, is returned as it is (the same object): migrations are idempotent.
 */
const withReadableRemovals = (sets: Analysis["landmarkSets"]): Analysis["landmarkSets"] => {
  const isPoint = (value: unknown): boolean =>
    isRecord(value) &&
    typeof value.x === "number" &&
    Number.isFinite(value.x) &&
    typeof value.y === "number" &&
    Number.isFinite(value.y) &&
    typeof value.source === "string" &&
    typeof value.confidence === "number" &&
    Number.isFinite(value.confidence);

  let changed = false;
  const next: Record<string, unknown> = {};
  for (const [view, set] of Object.entries(sets as Record<string, unknown>)) {
    next[view] = set;
    if (!isRecord(set) || !("removed" in set)) continue;
    const points = isRecord(set.points) ? set.points : {};
    const kept: Record<string, unknown> = {};
    let dropped = !isRecord(set.removed);
    for (const [id, record] of Object.entries(isRecord(set.removed) ? set.removed : {})) {
      const sound =
        isRecord(record) &&
        typeof record.at === "number" &&
        Number.isFinite(record.at) &&
        isPoint(record.point) &&
        !(id in points);
      if (sound) kept[id] = record;
      else dropped = true;
    }
    if (!dropped && Object.keys(kept).length > 0) continue;
    changed = true;
    const { removed: _removed, ...rest } = set;
    next[view] = Object.keys(kept).length > 0 ? { ...rest, removed: kept } : rest;
  }
  return changed ? (next as Analysis["landmarkSets"]) : sets;
};

/** v1 settings records were `{ key, value }` with no scope; they are installation settings. */
export const migrateSetting = (raw: unknown): SettingRecord => {
  if (!isRecord(raw) || typeof raw.key !== "string") {
    throw new MigrationError("setting", "unknown", "A settings record has no key.");
  }
  const scope = raw.scope === "user" ? "user" : "app";
  return {
    key: raw.key,
    value: raw.value,
    scope,
    ownerId: scope === "user" ? asString(raw.ownerId, LOCAL_OWNER_ID) : null,
    updatedAt: asNumber(raw.updatedAt, Date.now()),
  };
};

export const migrateChat = (raw: unknown): ChatRecord => {
  if (!isRecord(raw) || typeof raw.id !== "string") {
    throw new MigrationError("chat", "unknown", "A chat record has no id.");
  }
  const chat = raw as unknown as ChatRecord;
  return {
    ...chat,
    title: asString(raw.title, "Untitled chat"),
    createdAt: asNumber(raw.createdAt, Date.now()),
    updatedAt: asNumber(raw.updatedAt, asNumber(raw.createdAt, Date.now())),
    analysisId: typeof raw.analysisId === "string" ? raw.analysisId : null,
    provider: typeof raw.provider === "string" ? raw.provider : null,
    model: typeof raw.model === "string" ? raw.model : null,
    messages: asArray(chat.messages),
    ownerId: asString(raw.ownerId, LOCAL_OWNER_ID),
  };
};

export const migratePrompt = (raw: unknown): SavedPrompt => {
  if (!isRecord(raw) || typeof raw.id !== "string") {
    throw new MigrationError("prompt", "unknown", "A saved prompt has no id.");
  }
  const prompt = raw as unknown as SavedPrompt;
  return {
    ...prompt,
    title: asString(raw.title, "Untitled prompt"),
    body: asString(raw.body, ""),
    createdAt: asNumber(raw.createdAt, Date.now()),
    tags: asArray<string>(raw.tags).filter((tag) => typeof tag === "string"),
    ownerId: asString(raw.ownerId, LOCAL_OWNER_ID),
  };
};

const migrateProfile = (raw: unknown): ScoringProfile => {
  if (!isRecord(raw) || typeof raw.id !== "string") {
    throw new MigrationError("profile", "unknown", "A scoring profile has no id.");
  }
  return raw as unknown as ScoringProfile;
};

/** Base64 that `atob` can decode. Rejecting it here keeps a corrupt payload out of the transaction. */
const isBase64 = (value: string): boolean =>
  value.length > 0 && value.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(value);

const migrateImage = (raw: unknown): PortableImage => {
  if (!isRecord(raw) || typeof raw.id !== "string" || typeof raw.data !== "string") {
    throw new MigrationError("image", "unknown", "An exported image is missing its id or data.");
  }
  if (!isBase64(raw.data)) {
    throw new MigrationError("image", raw.id, "The image payload is not valid base64 and cannot be restored.");
  }
  return {
    id: raw.id,
    mimeType: asString(raw.mimeType, "image/jpeg"),
    width: asNumber(raw.width, 0),
    height: asNumber(raw.height, 0),
    createdAt: asNumber(raw.createdAt, Date.now()),
    data: raw.data,
    fileName: typeof raw.fileName === "string" ? raw.fileName : undefined,
    originalBytes: asNumber(raw.originalBytes, 0) || undefined,
  };
};

const countsOf = (payload: Omit<PortableExport, "counts">) => ({
  analyses: payload.analyses.length,
  images: payload.images.length,
  profiles: payload.profiles.length,
  chats: payload.chats.length,
  prompts: payload.prompts.length,
});

/**
 * Accepts every historical backup layout and returns the current one.
 *
 * v1: `{ version: 1, exportedAt, analyses, profiles, chats, prompts, settings: Record<string, unknown>, images }`
 * v2: self-describing document with `format`, `schemaVersion`, `engineVersion`, `owner` and scoped settings.
 */
export const migratePortableExport = (raw: unknown, engineVersion = "unknown"): PortableExport => {
  if (!isRecord(raw)) throw new MigrationError("backup", "unknown", "The file is not a FaceLab backup.");
  const version = asNumber(raw.version, 0);
  if (version < 1) throw new MigrationError("backup", "unknown", "The backup has no version number.");
  if (version > PORTABLE_VERSION) {
    throw new MigrationError(
      "backup",
      "unknown",
      `The backup was written by a newer FaceLab (format ${version}); this build understands up to ${PORTABLE_VERSION}.`,
    );
  }

  const skipped: { kind: string; id: string; reason: string }[] = [];
  const collect = <T>(kind: string, items: unknown[], migrate: (item: unknown) => T): T[] => {
    const out: T[] = [];
    for (const item of items) {
      try {
        out.push(migrate(item));
      } catch (error) {
        const id = isRecord(item) && typeof item.id === "string" ? item.id : "unknown";
        skipped.push({ kind, id, reason: error instanceof Error ? error.message : String(error) });
      }
    }
    return out;
  };

  const analyses = collect("analysis", asArray<unknown>(raw.analyses), migrateAnalysis);
  const profiles = collect("profile", asArray<unknown>(raw.profiles), migrateProfile);
  const chats = collect("chat", asArray<unknown>(raw.chats), migrateChat);
  const prompts = collect("prompt", asArray<unknown>(raw.prompts), migratePrompt);
  const images = collect("image", asArray<unknown>(raw.images), migrateImage);

  let settings: SettingRecord[];
  if (Array.isArray(raw.settings)) {
    settings = collect("setting", raw.settings, migrateSetting);
  } else if (isRecord(raw.settings)) {
    // v1 stored a plain key → value map.
    settings = collect(
      "setting",
      Object.entries(raw.settings).map(([key, value]) => ({ key, value })),
      migrateSetting,
    );
  } else {
    settings = [];
  }

  const owner = isRecord(raw.owner) && typeof raw.owner.id === "string" ? raw.owner.id : LOCAL_OWNER_ID;

  const payload: Omit<PortableExport, "counts"> = {
    format: PORTABLE_FORMAT,
    version: PORTABLE_VERSION,
    exportedAt: asNumber(raw.exportedAt, Date.now()),
    schemaVersion: asNumber(raw.schemaVersion, DATABASE_SCHEMA_VERSION),
    engineVersion: asString(raw.engineVersion, engineVersion),
    owner: { id: owner },
    analyses,
    profiles,
    chats,
    prompts,
    settings,
    images,
    skipped,
  };
  return { ...payload, counts: countsOf(payload) };
};

/** Version of a backup file without migrating it — used to explain what will happen before import. */
export const portableVersionOf = (raw: unknown): number | null => {
  if (!isRecord(raw)) return null;
  const version = raw.version;
  return typeof version === "number" && Number.isFinite(version) ? version : null;
};
