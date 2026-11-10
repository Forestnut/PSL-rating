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
import { ENGINE_VERSION, type Analysis } from "../../domain/analysis/types";
import type { ScoringProfile } from "../../domain/scoring/types";
import { migrateAnalysis, migrateChat, migrateSetting, migratePortableExport } from "./migrations";
import {
  DATABASE_SCHEMA_VERSION,
  PORTABLE_FORMAT,
  PORTABLE_VERSION,
  type ChatRecord,
  type DataRepository,
  type PortableExport,
  type ImportOptions,
  type ImportSummary,
  type Repositories,
  type SavedPrompt,
  type SettingRecord,
  type SettingScope,
  type StoredImage,
} from "./types";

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

// ------------------------------------------------------------------------------- repositories

export const createIndexedDbRepositories = (engineVersion: string = ENGINE_VERSION): Repositories => {
  const analyses = {
    async save(analysis: Analysis): Promise<void> {
      const db = await getDatabase();
      // Normalise before writing: nothing invalid ever reaches the store.
      await db.put("analyses", migrateAnalysis(analysis));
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
      const records = ownerId
        ? await db.getAllFromIndex("analyses", "by-owner", ownerId)
        : await db.getAll("analyses");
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
      if (analysis) {
        const tx = db.transaction(["analyses", "images"], "readwrite");
        for (const image of analysis.images) await tx.objectStore("images").delete(image.blobId);
        await tx.objectStore("analyses").delete(id);
        await tx.done;
        return;
      }
      await db.delete("analyses", id);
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

      const migrated = analysisRecords
        .map((record) => {
          try {
            return migrateAnalysis(record);
          } catch {
            return null;
          }
        })
        .filter((record): record is Analysis => record !== null);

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
          }))
        ),
        skipped: [] as { kind: string; id: string; reason: string }[],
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

    async importAll(raw: unknown, options: ImportOptions = {}): Promise<ImportSummary> {
      const payload = migratePortableExport(raw);
      const db = await getDatabase();
      const stores = ["analyses", "profiles", "chats", "prompts", "settings", "images"] as const;
      const tx = db.transaction([...stores], "readwrite");

      for (const analysis of payload.analyses) await tx.objectStore("analyses").put(analysis);
      for (const profile of payload.profiles) await tx.objectStore("profiles").put(profile);
      for (const chat of payload.chats) await tx.objectStore("chats").put(chat);
      for (const prompt of payload.prompts) await tx.objectStore("prompts").put(prompt);
      for (const setting of payload.settings) await tx.objectStore("settings").put(setting);
      if (options.includeImages !== false) {
        for (const image of payload.images) {
          await tx.objectStore("images").put({
            id: image.id,
            blob: base64ToBlob(image.data, image.mimeType),
            mimeType: image.mimeType,
            width: image.width,
            height: image.height,
            createdAt: image.createdAt,
          });
        }
      }
      await tx.done;

      const owners = new Set(payload.analyses.map((analysis) => analysis.ownerId));
      return {
        analyses: payload.analyses.length,
        images: options.includeImages === false ? 0 : payload.images.length,
        profiles: payload.profiles.length,
        chats: payload.chats.length,
        prompts: payload.prompts.length,
        settings: payload.settings.length,
        skipped: payload.skipped,
        foreignOwners: [...owners].filter((owner) => owner !== "local"),
      };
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
