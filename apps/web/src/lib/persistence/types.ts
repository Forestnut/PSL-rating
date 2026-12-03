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
import type { Analysis, AnalysisVisibility } from "@facelab/domain/analysis/types";
import type { ScoringProfile } from "@facelab/domain/scoring/types";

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
 *  - `recovered` — the stored record was the one the change was made from and has been replaced;
 *  - `stale`     — the stored record already holds this change, or a later state of the same tab;
 *                  nothing was written;
 *  - `missing`   — the record no longer exists (it was deleted), nothing was written;
 *  - `conflict`  — somebody else has written the record since the journaled change was based on
 *                  it. Nothing was written; which of the two to keep is for a person to decide.
 */
export type RecoveryOutcome = "recovered" | "stale" | "missing" | "conflict";

/**
 * Tokens (`writeToken`) of the stored states a caller's copy is based on: the record it read and the
 * writes it has issued itself since.
 */
export type KnownWrites = readonly string[];

export interface SaveOptions {
  /**
   * Makes the write conditional: the record is written only if the stored record is one of these
   * states. Otherwise — another tab wrote it, or it was deleted — nothing is written and the outcome
   * is `conflict`. Omit only for a write that cannot conflict (a record with a new id) or that a
   * person has asked for knowing what it replaces.
   */
  expect?: KnownWrites;
  /** Id of this write. Generated when absent; pass one to know the resulting token beforehand. */
  writeId?: string;
}

export type SaveOutcome =
  | { status: "saved"; revision: number; writeId: string; token: string }
  /** `stored` is the record that is there instead; `null` when it has been deleted. */
  | { status: "conflict"; stored: Analysis | null };

/** What a journaled change knows about where it came from; see `AnalysisRepository.recover`. */
export interface RecoveryGuard {
  /** Stored states the change was made from. */
  expect: KnownWrites;
  /** The write id the tab had assigned to this state. Recovery stores the state under it. */
  writeId: string;
}

export interface AnalysisRepository {
  /**
   * Writes the record and stamps it: `revision` is the stored revision plus one, `writeId` is new.
   * Check and write happen in one transaction, so two tabs cannot both pass the check.
   *
   * Saves issued in order must be applied in order. The write is issued as soon as the stored record
   * has been read — one callback after the call, with an open connection. A save that starts while
   * the page is being hidden may therefore not land; that is what the unsaved-change journal is for.
   */
  save(analysis: Analysis, options?: SaveOptions): Promise<SaveOutcome>;
  /**
   * Applies an unsaved change recovered from the journal, atomically. The stored snapshot history is
   * kept, because the journal does not carry it. A record that no longer exists is never recreated.
   *
   * With a `guard`, the decision follows where the change came from, not a clock:
   *  - the stored record is this very state, or a later write of the same tab → `stale`;
   *  - the stored record is one the change was made from → replaced, `recovered`;
   *  - anything else was written by somebody else → `conflict`, nothing is written.
   * Without one (entries journaled before write ids existed) the newer `updatedAt` wins, as before.
   */
  recover(candidate: JournaledAnalysis, guard?: RecoveryGuard): Promise<RecoveryOutcome>;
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
