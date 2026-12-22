/**
 * IndexedDB adapter for the persistence contracts.
 *
 * This is the only module that knows about `indexedDB`. It owns two things the rest of the app must
 * not think about: the upgrade path (an old browser database is migrated in place) and the physical
 * layout (which object store holds what).
 *
 * The upgrade runs the same pure migration functions used by portable import, records what it did in
 * the `meta` store, and never fails the open because of one unreadable record — a corrupt row is left
 * untouched and its error is recorded instead of bricking the workspace.
 */
import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import { ENGINE_VERSION, type Analysis } from "@facelab/domain/analysis/types";
import type { ScoringProfile } from "@facelab/domain/scoring/types";
import { uid } from "../utils";
import { migrateAnalysis, migrateChat, migrateSetting, migratePortableExport } from "./migrations";
import { isLaterWriteOfSameSession, revisionOf, standaloneWriteId, writeToken } from "./write-stamp";
import {
  DATABASE_SCHEMA_VERSION,
  PORTABLE_FORMAT,
  PORTABLE_VERSION,
  type ChatRecord,
  type DataRepository,
  type PortableExport,
  type ImportOptions,
  type ImportSummary,
  type ImportConflictPolicy,
  type JournaledAnalysis,
  type RecoveryGuard,
  type RecoveryOutcome,
  type Repositories,
  type SaveOptions,
  type SaveOutcome,
  type SavedPrompt,
  type SettingRecord,
  type SettingScope,
  type StoredImage,
} from "./types";

const restoreMesh3d = (candidate: JournaledAnalysis, stored: Analysis): JournaledAnalysis => {
  let changed = false;
  const next: Analysis["landmarkSets"] = { ...candidate.landmarkSets };
  for (const key of Object.keys(stored.landmarkSets) as (keyof Analysis["landmarkSets"])[]) {
    const kept = stored.landmarkSets[key]?.mesh3d;
    const target = next[key];
    if (kept && target && !target.mesh3d) {
      changed = true;
      next[key] = { ...target, mesh3d: kept };
    }
  }
  return changed ? { ...candidate, landmarkSets: next } : candidate;
};

interface MetaRecord {
  key: string;
  value: {
    version: number;
    migratedAt: number;
    errors: { kind: string; id: string; reason: string }[];
  };
}

interface FaceLabSchema extends DBSchema {
  images: { key: string; value: StoredImage };
  analyses: {
    key: string;
    value: Analysis;
    indexes: { "by-updated": number; "by-owner": string };
  };
  profiles: { key: string; value: ScoringProfile };
  settings: {
    key: string;
    value: SettingRecord;
    indexes: { "by-scope": string };
  };
  chats: { key: string; value: ChatRecord; indexes: { "by-updated": number } };
  prompts: { key: string; value: SavedPrompt };
  meta: { key: string; value: MetaRecord };
}

const DATABASE_NAME = "facelab";

let dbPromise: Promise<IDBPDatabase<FaceLabSchema>> | null = null;

const requireIndexedDb = (): IDBFactory => {
  if (typeof indexedDB === "undefined") {
    throw new Error("IndexedDB is not available in this environment");
  }
  return indexedDB;
};

/**
 * Upgrades a v1 database in place.
 * v1 → v2: analyses gain `schemaVersion`, `ownerId`, `visibility` and a `by-owner` index; settings
 * records gain `scope`/`ownerId`/`updatedAt` and a `by-scope` index; chats gain `ownerId`.
 */
const openDatabase = (): Promise<IDBPDatabase<FaceLabSchema>> => {
  requireIndexedDb();
  return openDB<FaceLabSchema>(DATABASE_NAME, DATABASE_SCHEMA_VERSION, {
    async upgrade(db, oldVersion, _newVersion, tx) {
      if (!db.objectStoreNames.contains("images")) db.createObjectStore("images", { keyPath: "id" });
      if (!db.objectStoreNames.contains("analyses")) {
        const store = db.createObjectStore("analyses", { keyPath: "id" });
        store.createIndex("by-updated", "updatedAt");
        store.createIndex("by-owner", "ownerId");
      }
      if (!db.objectStoreNames.contains("profiles")) db.createObjectStore("profiles", { keyPath: "id" });
      if (!db.objectStoreNames.contains("settings")) {
        const store = db.createObjectStore("settings", { keyPath: "key" });
        store.createIndex("by-scope", "scope");
      }
      if (!db.objectStoreNames.contains("chats")) {
        const store = db.createObjectStore("chats", { keyPath: "id" });
        store.createIndex("by-updated", "updatedAt");
      }
      if (!db.objectStoreNames.contains("prompts")) db.createObjectStore("prompts", { keyPath: "id" });
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "key" });

      const errors: { kind: string; id: string; reason: string }[] = [];

      if (oldVersion > 0 && oldVersion < 2) {
        const analyses = tx.objectStore("analyses");
        if (!analyses.indexNames.contains("by-owner")) analyses.createIndex("by-owner", "ownerId");
        for await (const cursor of analyses) {
          try {
            await cursor.update(migrateAnalysis(cursor.value));
          } catch (error) {
            errors.push({
              kind: "analysis",
              id: String(cursor.primaryKey),
              reason: error instanceof Error ? error.message : String(error),
            });
          }
        }

        const settings = tx.objectStore("settings");
        if (!settings.indexNames.contains("by-scope")) settings.createIndex("by-scope", "scope");
        for await (const cursor of settings) {
          try {
            await cursor.update(migrateSetting(cursor.value));
          } catch (error) {
            errors.push({
              kind: "setting",
              id: String(cursor.primaryKey),
              reason: error instanceof Error ? error.message : String(error),
            });
          }
        }

        for await (const cursor of tx.objectStore("chats")) {
          try {
            await cursor.update(migrateChat(cursor.value));
          } catch (error) {
            errors.push({
              kind: "chat",
              id: String(cursor.primaryKey),
              reason: error instanceof Error ? error.message : String(error),
            });
          }
        }
      }

      await tx.objectStore("meta").put({
        key: "schema",
        value: { version: DATABASE_SCHEMA_VERSION, migratedAt: Date.now(), errors },
      });
    },
    blocked() {
      // Another tab holds an older version open. Nothing to do but let the caller retry.
    },
    blocking() {
      // This tab is holding an older connection open; release it so the upgrade can proceed.
      void dbPromise?.then((db) => db.close());
      dbPromise = null;
    },
  });
};

export const getDatabase = (): Promise<IDBPDatabase<FaceLabSchema>> => {
  if (!dbPromise) dbPromise = openDatabase();
  return dbPromise;
};

/** Test helper: forget the cached connection (used between fake-indexeddb instances). */
export const resetDatabaseConnection = () => {
  void dbPromise?.then((db) => db.close()).catch(() => undefined);
  dbPromise = null;
};

// ------------------------------------------------------------------------------- settings keys

/** User-scoped settings are namespaced so one browser can host several identities later. */
export const userSettingKey = (ownerId: string, key: string): string => `user:${ownerId}:${key}`;

const settingStorageKey = (key: string, scope: SettingScope, ownerId: string): string =>
  scope === "user" ? userSettingKey(ownerId, key) : key;

// ------------------------------------------------------------------------------ base64 helpers

const blobToBase64 = async (blob: Blob): Promise<string> => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
};

const base64ToBlob = (data: string, mimeType: string): Blob => {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: mimeType });
};

/**
 * Requests the commit of a transaction right away (`IDBTransaction.commit()`), where the engine has
 * it. Without it a transaction commits only after its requests have reported success, which takes
 * another turn of the event loop — one the page may not get when it is being closed.
 */
const commitNow = (tx: { commit?: () => void }): void => {
  try {
    tx.commit?.();
  } catch {
    // Already committing or finished: the normal auto-commit applies.
  }
};

// ------------------------------------------------------------------------------ write stamps

/** A stored record as callers may see it; a record that cannot be read is reported as gone. */
const readable = (record: unknown): Analysis | null => {
  try {
    return migrateAnalysis(record);
  } catch {
    return null;
  }
};

// ------------------------------------------------------------------------------- repositories

export const createIndexedDbRepositories = (engineVersion: string = ENGINE_VERSION): Repositories => {
  const analyses = {
    async save(analysis: Analysis, options: SaveOptions = {}): Promise<SaveOutcome> {
      const db = await getDatabase();
      // Normalise before writing: nothing invalid ever reaches the store.
      const normalised = migrateAnalysis(analysis);
      const writeId = options.writeId ?? standaloneWriteId();
      // Read and write in one transaction: readwrite transactions on one store run one after the
      // other, also across tabs, so whoever passes the check below is the only one writing.
      const tx = db.transaction("analyses", "readwrite");
      const stored = await tx.store.get(normalised.id);
      if (options.expect && (!stored || !options.expect.includes(writeToken(stored)))) {
        // Another tab wrote this record, or deleted it. Nothing is written: which state to keep is
        // not something storage can decide.
        await tx.done;
        return { status: "conflict", stored: stored ? readable(stored) : null };
      }
      const record: Analysis = { ...normalised, revision: revisionOf(stored) + 1, writeId };
      const request = tx.store.put(record);
      // Ask for the commit right away instead of waiting for the request's success event: one turn
      // of the event loop less for a save that started while the page was being hidden.
      commitNow(tx);
      await Promise.all([request, tx.done]);
      return { status: "saved", revision: record.revision!, writeId, token: writeToken(record) };
    },
    async recover(candidate: JournaledAnalysis, guard?: RecoveryGuard): Promise<RecoveryOutcome> {
      const db = await getDatabase();
      // Read and write in one transaction, so another tab cannot slip a newer record in between.
      const tx = db.transaction("analyses", "readwrite");
      const stored = await tx.store.get(candidate.id);
      let outcome: RecoveryOutcome;
      if (!stored) {
        outcome = "missing";
      } else if (!guard) {
        // An entry from before write ids: all there is to go by is which one was edited later.
        if (candidate.updatedAt > stored.updatedAt) {
          await tx.store.put({
            ...migrateAnalysis({
              ...restoreMesh3d(candidate, stored),
              snapshots: stored.snapshots,
              snapshot: stored.snapshot,
            }),
            revision: revisionOf(stored) + 1,
            writeId: standaloneWriteId(),
          });
          outcome = "recovered";
        } else {
          outcome = "stale";
        }
      } else if (
        writeToken(stored) === writeToken({ writeId: guard.writeId, updatedAt: candidate.updatedAt }) ||
        isLaterWriteOfSameSession(stored.writeId, guard.writeId)
      ) {
        // The write issued when the page was hidden did land, or the same tab stored a later state.
        outcome = "stale";
      } else if (guard.expect.includes(writeToken(stored))) {
        // Still the record the change was made from. Stored under the id the tab gave this state, so
        // that tab — should it still be alive — recognises the record as its own.
        await tx.store.put({
          ...migrateAnalysis({
            ...restoreMesh3d(candidate, stored),
            snapshots: stored.snapshots,
            snapshot: stored.snapshot,
          }),
          revision: revisionOf(stored) + 1,
          writeId: guard.writeId,
        });
        outcome = "recovered";
      } else {
        outcome = "conflict";
      }
      await tx.done;
      return outcome;
    },
    async load(id: string) {
      const db = await getDatabase();
      const record = await db.get("analyses", id);
      if (!record) return undefined;
      try {
        return migrateAnalysis(record);
      } catch {
        return undefined;
      }
    },
    async list(ownerId?: string) {
      const db = await getDatabase();
      const records = ownerId ? await db.getAllFromIndex("analyses", "by-owner", ownerId) : await db.getAll("analyses");
      return records
        .map((record) => {
          try {
            return migrateAnalysis(record);
          } catch {
            return null;
          }
        })
        .filter((record): record is Analysis => record !== null)
        .sort((a, b) => b.updatedAt - a.updatedAt);
    },
    async remove(id: string): Promise<void> {
      const db = await getDatabase();
      const analysis = await db.get("analyses", id);
      if (!analysis) {
        await db.delete("analyses", id);
        return;
      }
      // Another analysis may legitimately share a blob (duplicated analyses did before blobs were
      // cloned on copy, and imported backups can reference the same image). Never delete a blob that
      // is still referenced — a missing photograph is unrecoverable, a leftover blob is not.
      const collectBlobIds = (record: Analysis): string[] => {
        const ids = record.images.map((image) => image.blobId);
        const angles = record.landmarkSets.front?.mesh3dAngles;
        if (angles?.left?.blobId) ids.push(angles.left.blobId);
        if (angles?.right?.blobId) ids.push(angles.right.blobId);
        return ids;
      };
      const others = (await db.getAll("analyses")).filter((record) => record.id !== id);
      const referenced = new Set(others.flatMap(collectBlobIds));
      const tx = db.transaction(["analyses", "images"], "readwrite");
      for (const blobId of new Set(collectBlobIds(analysis))) {
        if (!referenced.has(blobId)) await tx.objectStore("images").delete(blobId);
      }
      await tx.objectStore("analyses").delete(id);
      await tx.done;
    },
  };

  const images = {
    async put(image: StoredImage) {
      const db = await getDatabase();
      await db.put("images", image);
    },
    async get(id: string) {
      const db = await getDatabase();
      return db.get("images", id);
    },
    async list() {
      const db = await getDatabase();
      return db.getAll("images");
    },
    async remove(id: string) {
      const db = await getDatabase();
      await db.delete("images", id);
    },
  };

  const profiles = {
    async save(profile: ScoringProfile) {
      const db = await getDatabase();
      await db.put("profiles", profile);
    },
    async list() {
      const db = await getDatabase();
      return db.getAll("profiles");
    },
    async remove(id: string) {
      const db = await getDatabase();
      await db.delete("profiles", id);
    },
  };

  const settings = {
    async read<T>(key: string, scope: SettingScope = "app", ownerId = "local"): Promise<T | undefined> {
      const db = await getDatabase();
      const record = await db.get("settings", settingStorageKey(key, scope, ownerId));
      return record?.value as T | undefined;
    },
    async write(key: string, value: unknown, scope: SettingScope = "app", ownerId = "local"): Promise<void> {
      const db = await getDatabase();
      const record = migrateSetting({
        key: settingStorageKey(key, scope, ownerId),
        value,
        scope,
        ownerId: scope === "user" ? ownerId : null,
        updatedAt: Date.now(),
      });
      await db.put("settings", record);
    },
    async all() {
      const db = await getDatabase();
      return db.getAll("settings");
    },
    async remove(key: string, scope: SettingScope = "app", ownerId = "local") {
      const db = await getDatabase();
      await db.delete("settings", settingStorageKey(key, scope, ownerId));
    },
  };

  const chats = {
    async save(chat: ChatRecord) {
      const db = await getDatabase();
      await db.put("chats", migrateChat(chat));
    },
    async list() {
      const db = await getDatabase();
      const records = await db.getAllFromIndex("chats", "by-updated");
      return records.reverse().map((record) => migrateChat(record));
    },
    async remove(id: string) {
      const db = await getDatabase();
      await db.delete("chats", id);
    },
  };

  const prompts = {
    async save(prompt: SavedPrompt) {
      const db = await getDatabase();
      await db.put("prompts", prompt);
    },
    async list() {
      const db = await getDatabase();
      return db.getAll("prompts");
    },
    async remove(id: string) {
      const db = await getDatabase();
      await db.delete("prompts", id);
    },
  };

  const data: DataRepository = {
    async exportAll(): Promise<PortableExport> {
      const db = await getDatabase();
      const [analysisRecords, profileRecords, chatRecords, promptRecords, settingRecords, imageRecords, schema] =
        await Promise.all([
          db.getAll("analyses"),
          db.getAll("profiles"),
          db.getAll("chats"),
          db.getAll("prompts"),
          db.getAll("settings"),
          db.getAll("images"),
          db.get("meta", "schema"),
        ]);

      const skipped: { kind: string; id: string; reason: string }[] = [];
      const migrated: Analysis[] = [];
      for (const record of analysisRecords) {
        try {
          migrated.push(migrateAnalysis(record));
        } catch (error) {
          // Never drop a record silently: the export says what it could not read.
          skipped.push({
            kind: "analysis",
            id: typeof record?.id === "string" ? record.id : "unknown",
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      }

      const payload = {
        format: PORTABLE_FORMAT,
        version: PORTABLE_VERSION,
        exportedAt: Date.now(),
        schemaVersion: schema?.value.version ?? DATABASE_SCHEMA_VERSION,
        engineVersion,
        owner: { id: migrated[0]?.ownerId ?? "local" },
        analyses: migrated,
        profiles: profileRecords,
        chats: chatRecords.map((record) => migrateChat(record)),
        prompts: promptRecords,
        settings: settingRecords.map((record) => migrateSetting(record)),
        images: await Promise.all(
          imageRecords.map(async (image) => ({
            id: image.id,
            mimeType: image.mimeType,
            width: image.width,
            height: image.height,
            createdAt: image.createdAt,
            data: await blobToBase64(image.blob),
            fileName: image.fileName,
            originalBytes: image.originalBytes,
          })),
        ),
        skipped,
      } satisfies Omit<PortableExport, "counts">;

      return {
        ...payload,
        counts: {
          analyses: payload.analyses.length,
          images: payload.images.length,
          profiles: payload.profiles.length,
          chats: payload.chats.length,
          prompts: payload.prompts.length,
        },
      };
    },

    /**
     * Writes a backup into this workspace.
     *
     * Two rules make this safe:
     *  1. **Nothing is written until the whole payload is validated and decoded**, so a corrupt file
     *     cannot leave half the workspace behind (and no non-database work happens inside the
     *     transaction, which would risk an auto-commit).
     *  2. **Existing records are never destroyed by accident**: colliding ids resolve through the
     *     caller's `onConflict` policy, which defaults to `skip`.
     */
    async importAll(raw: unknown, options: ImportOptions = {}): Promise<ImportSummary> {
      const payload = migratePortableExport(raw);
      const includeImages = options.includeImages !== false;
      const policy: ImportConflictPolicy = options.onConflict ?? "skip";
      const db = await getDatabase();

      const summary: ImportSummary = {
        analyses: 0,
        images: 0,
        profiles: 0,
        chats: 0,
        prompts: 0,
        settings: 0,
        skipped: [...payload.skipped],
        foreignOwners: [],
        conflicts: 0,
        copied: [],
      };

      // ---------------------------------------------------------------- prepare (no writes yet)
      const existing = {
        analyses: new Set(await db.getAllKeys("analyses")),
        images: new Set(await db.getAllKeys("images")),
        profiles: new Set(await db.getAllKeys("profiles")),
        chats: new Set(await db.getAllKeys("chats")),
        prompts: new Set(await db.getAllKeys("prompts")),
        settings: new Set(await db.getAllKeys("settings")),
      };

      const decoded = new Map<string, Blob>();
      if (includeImages) {
        for (const image of payload.images) {
          try {
            decoded.set(image.id, base64ToBlob(image.data, image.mimeType));
          } catch (error) {
            summary.skipped.push({
              kind: "image",
              id: image.id,
              reason: error instanceof Error ? error.message : "The image payload could not be decoded.",
            });
          }
        }
      }

      const analysesToWrite: Analysis[] = [];
      /** Maps an id in the file to the id it was written under (differs only under `copy`). */
      const analysisIdMap = new Map<string, string>();
      const imagesToWrite = new Map<string, StoredImage>();
      /** Set of image ids that a copied analysis already claimed, to avoid writing a blob twice. */
      const takenImageIds = new Set<string>();

      const queueImage = (
        imageId: string,
        finalId: string,
        source: {
          id: string;
          mimeType: string;
          width: number;
          height: number;
          createdAt: number;
          fileName?: string;
          originalBytes?: number;
        },
      ) => {
        const blob = decoded.get(imageId);
        if (!blob || imagesToWrite.has(finalId)) return;
        imagesToWrite.set(finalId, {
          id: finalId,
          blob,
          mimeType: source.mimeType,
          width: source.width,
          height: source.height,
          createdAt: source.createdAt,
          fileName: source.fileName,
          originalBytes: source.originalBytes,
        });
      };

      for (const analysis of payload.analyses) {
        const conflict = existing.analyses.has(analysis.id);
        if (conflict) summary.conflicts++;

        if (!conflict || policy === "replace") {
          analysesToWrite.push(analysis);
          analysisIdMap.set(analysis.id, analysis.id);
          for (const image of analysis.images) {
            queueImage(image.blobId, image.blobId, {
              id: image.blobId,
              mimeType: image.mimeType,
              width: image.width,
              height: image.height,
              createdAt: image.addedAt,
              fileName: image.fileName,
            });
          }
          continue;
        }

        if (policy === "skip") continue;

        // copy: new ids for the analysis and for every blob it owns.
        const newId = uid("analysis");
        const images = analysis.images.map((image) => {
          const newBlobId = uid("img");
          takenImageIds.add(newBlobId);
          queueImage(image.blobId, newBlobId, {
            id: image.blobId,
            mimeType: image.mimeType,
            width: image.width,
            height: image.height,
            createdAt: image.addedAt,
            fileName: image.fileName,
          });
          return { ...image, blobId: newBlobId };
        });
        analysesToWrite.push({
          ...analysis,
          id: newId,
          images,
          importedFrom: { ownerId: analysis.ownerId, at: Date.now() },
        });
        analysisIdMap.set(analysis.id, newId);
        summary.copied.push({ kind: "analysis", from: analysis.id, to: newId });
      }

      /**
       * Images are written when a written analysis references them. Images that no payload analysis
       * references are orphans — still restored, because they may belong to an analysis that already
       * existed here. Images belonging to a *skipped* analysis are not written: that would leave
       * unreferenced blobs behind without giving the user anything back.
       */
      const referencedByPayload = new Set(
        payload.analyses.flatMap((analysis) => analysis.images.map((image) => image.blobId)),
      );
      for (const image of payload.images) {
        if (takenImageIds.has(image.id)) continue;
        if (imagesToWrite.has(image.id)) continue;
        if (
          referencedByPayload.has(image.id) &&
          !analysesToWrite.some((analysis) => analysis.images.some((entry) => entry.blobId === image.id))
        ) {
          continue;
        }
        const conflict = existing.images.has(image.id);
        if (conflict && policy !== "replace") {
          summary.conflicts++;
          continue;
        }
        queueImage(image.id, image.id, image);
      }

      const profilesToWrite: ScoringProfile[] = [];
      for (const profile of payload.profiles) {
        const conflict = existing.profiles.has(profile.id);
        if (conflict) {
          summary.conflicts++;
          if (policy === "skip") continue;
          if (policy === "replace") {
            profilesToWrite.push(profile);
            continue;
          }
          const newId = `${profile.id}-copy-${uid("p").slice(-4)}`;
          profilesToWrite.push({ ...profile, id: newId, name: `${profile.name} (imported)` });
          summary.copied.push({ kind: "profile", from: profile.id, to: newId });
          continue;
        }
        profilesToWrite.push(profile);
      }

      const chatsToWrite: ChatRecord[] = [];
      for (const chat of payload.chats) {
        const conflict = existing.chats.has(chat.id);
        if (conflict) {
          summary.conflicts++;
          if (policy === "skip") continue;
        }
        const id = conflict && policy === "copy" ? uid("chat") : chat.id;
        if (id !== chat.id) summary.copied.push({ kind: "chat", from: chat.id, to: id });
        chatsToWrite.push({
          ...chat,
          id,
          analysisId: chat.analysisId ? (analysisIdMap.get(chat.analysisId) ?? chat.analysisId) : null,
        });
      }

      const promptsToWrite: SavedPrompt[] = [];
      for (const prompt of payload.prompts) {
        const conflict = existing.prompts.has(prompt.id);
        if (conflict) {
          summary.conflicts++;
          if (policy === "skip") continue;
        }
        const id = conflict && policy === "copy" ? uid("prompt") : prompt.id;
        if (id !== prompt.id) summary.copied.push({ kind: "prompt", from: prompt.id, to: id });
        promptsToWrite.push({ ...prompt, id });
      }

      // Settings records are keyed by name: duplicating one has no meaning, so `copy` behaves like `skip`.
      const settingsToWrite: SettingRecord[] = [];
      for (const setting of payload.settings) {
        const conflict = existing.settings.has(setting.key);
        if (conflict) {
          summary.conflicts++;
          if (policy !== "replace") continue;
        }
        settingsToWrite.push(setting);
      }

      // ------------------------------------------------------------------- write (one transaction)
      const stores = ["analyses", "profiles", "chats", "prompts", "settings", "images"] as const;
      const tx = db.transaction([...stores], "readwrite");
      try {
        for (const analysis of analysesToWrite) {
          // An import is a write like any other: a tab that has this analysis open must be able to
          // tell that the stored record is no longer the one it read.
          const previous = await tx.objectStore("analyses").get(analysis.id);
          await tx.objectStore("analyses").put({
            ...analysis,
            revision: Math.max(revisionOf(previous), revisionOf(analysis)) + 1,
            writeId: standaloneWriteId(),
          });
        }
        for (const profile of profilesToWrite) await tx.objectStore("profiles").put(profile);
        for (const chat of chatsToWrite) await tx.objectStore("chats").put(chat);
        for (const prompt of promptsToWrite) await tx.objectStore("prompts").put(prompt);
        for (const setting of settingsToWrite) await tx.objectStore("settings").put(setting);
        for (const image of imagesToWrite.values()) await tx.objectStore("images").put(image);
        await tx.done;
      } catch (error) {
        // Abort explicitly so a failure mid-way cannot leave a partially written workspace, and
        // observe `tx.done` so the abort does not surface as an unhandled rejection.
        try {
          tx.abort();
        } catch {
          /* already finished */
        }
        await tx.done.catch(() => undefined);
        throw new Error(
          `The import was rolled back: ${error instanceof Error ? error.message : String(error)}. Nothing was changed.`,
          { cause: error },
        );
      }

      summary.analyses = analysesToWrite.length;
      summary.images = imagesToWrite.size;
      summary.profiles = profilesToWrite.length;
      summary.chats = chatsToWrite.length;
      summary.prompts = promptsToWrite.length;
      summary.settings = settingsToWrite.length;
      summary.foreignOwners = [
        ...new Set(analysesToWrite.map((analysis) => analysis.ownerId).filter((owner) => owner !== "local")),
      ];
      return summary;
    },

    async wipe(): Promise<void> {
      const db = await getDatabase();
      const stores = ["analyses", "profiles", "chats", "prompts", "settings", "images"] as const;
      const tx = db.transaction([...stores], "readwrite");
      await Promise.all(stores.map((store) => tx.objectStore(store).clear()));
      await tx.done;
    },

    async storage() {
      if (typeof navigator === "undefined" || !navigator.storage?.estimate) return null;
      const estimate = await navigator.storage.estimate();
      return { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 };
    },

    async describe() {
      const db = await getDatabase();
      const [analyses, images, profiles, chats, prompts, schema] = await Promise.all([
        db.count("analyses"),
        db.count("images"),
        db.count("profiles"),
        db.count("chats"),
        db.count("prompts"),
        db.get("meta", "schema"),
      ]);
      return {
        schemaVersion: schema?.value.version ?? DATABASE_SCHEMA_VERSION,
        owner: "local",
        migratedAt: schema?.value.migratedAt ?? null,
        counts: { analyses, images, profiles, chats, prompts },
      };
    },
  };

  return { analyses, images, profiles, settings, chats, prompts, data };
};

/** The single adapter the app talks to. Swap this for a cloud adapter and nothing else changes. */
export const repositories: Repositories = createIndexedDbRepositories();
