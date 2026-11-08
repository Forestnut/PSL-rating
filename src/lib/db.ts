/**
 * Local persistence.
 *
 * Images live in IndexedDB as Blobs and are only ever surfaced through `URL.createObjectURL`, so
 * there is no public URL for a face photo. Analyses, custom profiles, chats and settings are stored
 * in the same database. Nothing is uploaded by this module.
 */
import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { Analysis } from "../domain/analysis/types";
import type { ScoringProfile } from "../domain/scoring/types";

export interface StoredImage {
  id: string;
  blob: Blob;
  mimeType: string;
  width: number;
  height: number;
  createdAt: number;
  fileName?: string;
  /** Original byte size before downscaling, for the storage panel. */
  originalBytes?: number;
}

export interface ChatMessageRecord {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  at: number;
  provider?: string;
  model?: string;
  /** Metric/analysis references the message was grounded in. */
  contextRefs?: string[];
  error?: string;
}

export interface ChatRecord {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  analysisId: string | null;
  provider: string | null;
  model: string | null;
  messages: ChatMessageRecord[];
}

export interface SavedPrompt {
  id: string;
  title: string;
  body: string;
  createdAt: number;
  tags: string[];
}

interface FaceLabSchema extends DBSchema {
  images: { key: string; value: StoredImage };
  analyses: { key: string; value: Analysis; indexes: { "by-updated": number } };
  profiles: { key: string; value: ScoringProfile };
  settings: { key: string; value: { key: string; value: unknown } };
  chats: { key: string; value: ChatRecord; indexes: { "by-updated": number } };
  prompts: { key: string; value: SavedPrompt };
}

const DB_NAME = "facelab";
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<FaceLabSchema>> | null = null;

const getDB = () => {
  if (typeof indexedDB === "undefined") {
    throw new Error("IndexedDB is not available in this environment");
  }
  if (!dbPromise) {
    dbPromise = openDB<FaceLabSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains("images")) db.createObjectStore("images", { keyPath: "id" });
        if (!db.objectStoreNames.contains("analyses")) {
          const store = db.createObjectStore("analyses", { keyPath: "id" });
          store.createIndex("by-updated", "updatedAt");
        }
        if (!db.objectStoreNames.contains("profiles")) db.createObjectStore("profiles", { keyPath: "id" });
        if (!db.objectStoreNames.contains("settings")) db.createObjectStore("settings", { keyPath: "key" });
        if (!db.objectStoreNames.contains("chats")) {
          const store = db.createObjectStore("chats", { keyPath: "id" });
          store.createIndex("by-updated", "updatedAt");
        }
        if (!db.objectStoreNames.contains("prompts")) db.createObjectStore("prompts", { keyPath: "id" });
      },
    });
  }
  return dbPromise;
};

// ------------------------------------------------------------------ images
export const putImage = async (image: StoredImage): Promise<void> => {
  const db = await getDB();
  await db.put("images", image);
};

export const getImage = async (id: string): Promise<StoredImage | undefined> => {
  const db = await getDB();
  return db.get("images", id);
};

export const deleteImage = async (id: string): Promise<void> => {
  const db = await getDB();
  await db.delete("images", id);
};

export const listImages = async (): Promise<StoredImage[]> => {
  const db = await getDB();
  return db.getAll("images");
};

// ------------------------------------------------------------------ analyses
export const saveAnalysis = async (analysis: Analysis): Promise<void> => {
  const db = await getDB();
  await db.put("analyses", analysis);
};

export const loadAnalysis = async (id: string): Promise<Analysis | undefined> => {
  const db = await getDB();
  return db.get("analyses", id);
};

export const listAnalyses = async (): Promise<Analysis[]> => {
  const db = await getDB();
  const all = await db.getAllFromIndex("analyses", "by-updated");
  return all.reverse();
};

export const deleteAnalysis = async (id: string): Promise<void> => {
  const db = await getDB();
  const analysis = await db.get("analyses", id);
  if (analysis) {
    for (const image of analysis.images) {
      await db.delete("images", image.blobId);
    }
  }
  await db.delete("analyses", id);
};

// ------------------------------------------------------------------ profiles
export const saveProfile = async (profile: ScoringProfile): Promise<void> => {
  const db = await getDB();
  await db.put("profiles", profile);
};

export const listCustomProfiles = async (): Promise<ScoringProfile[]> => {
  const db = await getDB();
  return db.getAll("profiles");
};

export const deleteProfile = async (id: string): Promise<void> => {
  const db = await getDB();
  await db.delete("profiles", id);
};

// ------------------------------------------------------------------ settings
export const readSetting = async <T>(key: string): Promise<T | undefined> => {
  const db = await getDB();
  const record = await db.get("settings", key);
  return record?.value as T | undefined;
};

export const writeSetting = async (key: string, value: unknown): Promise<void> => {
  const db = await getDB();
  await db.put("settings", { key, value });
};

// ------------------------------------------------------------------ chats
export const saveChat = async (chat: ChatRecord): Promise<void> => {
  const db = await getDB();
  await db.put("chats", chat);
};

export const listChats = async (): Promise<ChatRecord[]> => {
  const db = await getDB();
  const all = await db.getAllFromIndex("chats", "by-updated");
  return all.reverse();
};

export const deleteChat = async (id: string): Promise<void> => {
  const db = await getDB();
  await db.delete("chats", id);
};

// ------------------------------------------------------------------ prompts
export const savePrompt = async (prompt: SavedPrompt): Promise<void> => {
  const db = await getDB();
  await db.put("prompts", prompt);
};

export const listPrompts = async (): Promise<SavedPrompt[]> => {
  const db = await getDB();
  return db.getAll("prompts");
};

export const deletePrompt = async (id: string): Promise<void> => {
  const db = await getDB();
  await db.delete("prompts", id);
};

// ------------------------------------------------------------------ bulk operations
export interface DataExport {
  version: 1;
  exportedAt: number;
  analyses: Analysis[];
  profiles: ScoringProfile[];
  chats: ChatRecord[];
  prompts: SavedPrompt[];
  settings: Record<string, unknown>;
  /** Images are base64 encoded so a single JSON file is a complete backup. */
  images: { id: string; mimeType: string; width: number; height: number; createdAt: number; data: string }[];
}

const blobToBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

const base64ToBlob = (data: string, mimeType: string): Blob => {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
};

export const exportAllData = async (): Promise<DataExport> => {
  const db = await getDB();
  const [analyses, profiles, chats, prompts, settingsRecords, images] = await Promise.all([
    db.getAll("analyses"),
    db.getAll("profiles"),
    db.getAll("chats"),
    db.getAll("prompts"),
    db.getAll("settings"),
    db.getAll("images"),
  ]);
  return {
    version: 1,
    exportedAt: Date.now(),
    analyses,
    profiles,
    chats,
    prompts,
    settings: Object.fromEntries(settingsRecords.map((s) => [s.key, s.value])),
    images: await Promise.all(
      images.map(async (img) => ({
        id: img.id,
        mimeType: img.mimeType,
        width: img.width,
        height: img.height,
        createdAt: img.createdAt,
        data: await blobToBase64(img.blob),
      }))
    ),
  };
};

export const importAllData = async (data: DataExport, options: { includeImages?: boolean } = {}): Promise<void> => {
  if (data.version !== 1) throw new Error(`Unsupported export version: ${data.version}`);
  const db = await getDB();
  const tx = db.transaction(["analyses", "profiles", "chats", "prompts", "settings", "images"], "readwrite");
  await Promise.all([
    ...data.analyses.map((a) => tx.objectStore("analyses").put(a)),
    ...data.profiles.map((p) => tx.objectStore("profiles").put(p)),
    ...data.chats.map((c) => tx.objectStore("chats").put(c)),
    ...data.prompts.map((p) => tx.objectStore("prompts").put(p)),
    ...Object.entries(data.settings).map(([key, value]) => tx.objectStore("settings").put({ key, value })),
    ...(options.includeImages === false
      ? []
      : data.images.map((img) =>
          tx.objectStore("images").put({
            id: img.id,
            blob: base64ToBlob(img.data, img.mimeType),
            mimeType: img.mimeType,
            width: img.width,
            height: img.height,
            createdAt: img.createdAt,
          })
        )),
  ]);
  await tx.done;
};

export const wipeAllData = async (): Promise<void> => {
  const db = await getDB();
  const tx = db.transaction(["analyses", "profiles", "chats", "prompts", "settings", "images"], "readwrite");
  await Promise.all([
    tx.objectStore("analyses").clear(),
    tx.objectStore("profiles").clear(),
    tx.objectStore("chats").clear(),
    tx.objectStore("prompts").clear(),
    tx.objectStore("settings").clear(),
    tx.objectStore("images").clear(),
  ]);
  await tx.done;
};

/** Storage estimate for the privacy/settings panel. */
export const storageEstimate = async (): Promise<{ usage: number; quota: number } | null> => {
  if (typeof navigator === "undefined" || !navigator.storage?.estimate) return null;
  const estimate = await navigator.storage.estimate();
  return { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 };
};

/** Delete every record FaceLab stores in this browser. Used by the privacy controls. */
export const clearAllData = async (): Promise<void> => {
  const db = await getDB();
  const stores = ["analyses", "profiles", "chats", "prompts", "settings", "images"] as const;
  const tx = db.transaction([...stores], "readwrite");
  await Promise.all(stores.map((store) => tx.objectStore(store).clear()));
  await tx.done;
};
