/**
 * Persistence contracts.
 *
 * These types are the boundary between the product and wherever its data happens to live. Today the
 * only adapter is IndexedDB (`indexeddb.ts`); a cloud adapter would implement the same interfaces
 * without any page, store or domain module changing.
 *
 * Rules that keep that migration realistic:
 *  - Records carry their own identity and ownership (`ownerId`), so a server can authorise them.
 *  - Everything is JSON-serialisable except stored image blobs, which sit behind `ImageRepository`.
 *  - The portable export (`PortableExport`) is versioned independently of the database schema.
 */
import type { Analysis, AnalysisVisibility } from "../../domain/analysis/types";
import type { ScoringProfile } from "../../domain/scoring/types";

/** Database schema version. Bump when a migration is added, never edit an existing migration. */
export const DATABASE_SCHEMA_VERSION = 2;

/** Portable file format identity and version (independent of the database schema). */
export const PORTABLE_FORMAT = "facelab.backup";
export const PORTABLE_VERSION = 2;

/**
 * Settings are split by scope: `app` settings belong to the installation (provider bindings, UI
 * density), `user` settings belong to a person and travel with an account once accounts exist.
 */
export type SettingScope = "app" | "user";

export interface SettingRecord {
  /** For `user` scope the key is namespaced as `user:<ownerId>:<key>`. */
  key: string;
  value: unknown;
  scope: SettingScope;
  ownerId: string | null;
  updatedAt: number;
}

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
  ownerId?: string;
}

export interface SavedPrompt {
  id: string;
  title: string;
  body: string;
  createdAt: number;
  tags: string[];
  ownerId?: string;
}

/** Image payload inside a portable export: base64 so the file is a single JSON document. */
export interface PortableImage {
  id: string;
  mimeType: string;
  width: number;
  height: number;
  createdAt: number;
  data: string;
  /** Optional provenance, preserved so a restore does not lose the original file name. */
  fileName?: string;
  originalBytes?: number;
}

/** A complete, portable backup. Self-describing enough to be opened years later. */
export interface PortableExport {
  format: typeof PORTABLE_FORMAT;
  version: number;
  exportedAt: number;
  /** Database schema the records were written with. */
  schemaVersion: number;
  /** Engine version that produced the numbers, for interpreting old snapshots. */
  engineVersion: string;
  owner: { id: string };
  counts: { analyses: number; images: number; profiles: number; chats: number; prompts: number };
  analyses: Analysis[];
  profiles: ScoringProfile[];
  chats: ChatRecord[];
  prompts: SavedPrompt[];
  settings: SettingRecord[];
  images: PortableImage[];
  /**
   * Records the reader could not migrate. Part of the document so a round-trip can explain them;
   * an export always writes an empty array.
   */
  skipped: { kind: string; id: string; reason: string }[];
}

/**
 * What to do when an incoming record id already exists in the workspace.
 *  - `skip` (default) never touches existing data — merging a friend's backup cannot damage yours.
 *  - `replace` overwrites matching records, which is what restoring your own backup means.
 *  - `copy` writes duplicates under new ids, so both versions survive.
 */
export type ImportConflictPolicy = "skip" | "replace" | "copy";

export interface ImportOptions {
  /** Skip embedded images (analyses keep their image metadata but reference missing blobs). */
  includeImages?: boolean;
  /** Defaults to `skip`. */
  onConflict?: ImportConflictPolicy;
}

export interface ImportSummary {
  analyses: number;
  images: number;
  profiles: number;
  chats: number;
  prompts: number;
  settings: number;
  /** Records that could not be migrated, with a human-readable reason. */
  skipped: { kind: string; id: string; reason: string }[];
  /** Set when records from another owner were imported; ownership is preserved as recorded. */
  foreignOwners: string[];
  /** Records whose id already existed (regardless of how the policy resolved them). */
  conflicts: number;
  /** Id remapping produced by the `copy` policy. */
  copied: { kind: string; from: string; to: string }[];
}

export interface StorageDescription {
  schemaVersion: number;
  owner: string;
  migratedAt: number | null;
  counts: { analyses: number; images: number; profiles: number; chats: number; prompts: number };
}

/** An analysis as the unsaved-change journal carries it: everything except the snapshot history. */
export type JournaledAnalysis = Omit<Analysis, "snapshots" | "snapshot">;

/**
 * Result of applying a journal entry.
 *  - `recovered` — the stored record was older and has been replaced;
 *  - `stale`     — the stored record is as new or newer, nothing was written;
 *  - `missing`   — the record no longer exists (it was deleted), nothing was written.
 */
export type RecoveryOutcome = "recovered" | "stale" | "missing";

export interface AnalysisRepository {
  /**
   * Writes the record. The write must be *issued* without waiting for a further turn of the event
   * loop once the connection is open, because a save can start while the page is being hidden.
   * Saves issued in order must be applied in order.
   */
  save(analysis: Analysis): Promise<void>;
  /**
   * Applies an unsaved change recovered from the journal, atomically: the stored record is replaced
   * only when it still exists and is older than `candidate`. The stored snapshot history is kept,
   * because the journal does not carry it. A record that no longer exists is never recreated.
   */
  recover(candidate: JournaledAnalysis): Promise<RecoveryOutcome>;
  load(id: string): Promise<Analysis | undefined>;
  /** Newest first. `ownerId` filters by ownership; omit to list everything in the workspace. */
  list(ownerId?: string): Promise<Analysis[]>;
  remove(id: string): Promise<void>;
}

export interface ImageRepository {
  put(image: StoredImage): Promise<void>;
  get(id: string): Promise<StoredImage | undefined>;
  list(): Promise<StoredImage[]>;
  remove(id: string): Promise<void>;
}

export interface ProfileRepository {
  save(profile: ScoringProfile): Promise<void>;
  list(): Promise<ScoringProfile[]>;
  remove(id: string): Promise<void>;
}

export interface SettingsRepository {
  read<T>(key: string, scope?: SettingScope, ownerId?: string): Promise<T | undefined>;
  write(key: string, value: unknown, scope?: SettingScope, ownerId?: string): Promise<void>;
  all(): Promise<SettingRecord[]>;
  remove(key: string, scope?: SettingScope, ownerId?: string): Promise<void>;
}

export interface ChatRepository {
  save(chat: ChatRecord): Promise<void>;
  list(): Promise<ChatRecord[]>;
  remove(id: string): Promise<void>;
}

export interface PromptRepository {
  save(prompt: SavedPrompt): Promise<void>;
  list(): Promise<SavedPrompt[]>;
  remove(id: string): Promise<void>;
}

export interface DataRepository {
  exportAll(): Promise<PortableExport>;
  importAll(payload: unknown, options?: ImportOptions): Promise<ImportSummary>;
  /** Removes every record but keeps the database and its schema in place. */
  wipe(): Promise<void>;
  /** Storage quota, when the browser exposes it. */
  storage(): Promise<{ usage: number; quota: number } | null>;
  describe(): Promise<StorageDescription>;
}

export interface Repositories {
  analyses: AnalysisRepository;
  images: ImageRepository;
  profiles: ProfileRepository;
  settings: SettingsRepository;
  chats: ChatRepository;
  prompts: PromptRepository;
  data: DataRepository;
}

/** Visibility helper kept next to the contract so adapters cannot invent their own defaults. */
export const defaultVisibility = (): AnalysisVisibility => "private";
