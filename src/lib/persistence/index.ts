/**
 * Persistence facade.
 *
 * Pages, stores and hooks import from here; they never touch `indexedDB` and never depend on the
 * physical layout. Two equivalent entry points are exported on purpose:
 *  - `repositories`, the interface-first API used by new code and by tests (injectable, swappable);
 *  - named helpers (`saveAnalysis`, `putImage`, …) which are thin bindings to that same object, kept
 *    because they read better at call sites that only need one operation.
 *
 * A future cloud adapter implements `Repositories` and replaces the singleton below; no domain or
 * component code has to change.
 */
import { repositories as indexedDbRepositories } from "./indexeddb";

export * from "./types";
export { getDatabase, resetDatabaseConnection, userSettingKey } from "./indexeddb";
export { migrateAnalysis, migratePortableExport, MigrationError } from "./migrations";
export {
  createWriteIds,
  isLaterWriteOfSameSession,
  revisionOf,
  standaloneWriteId,
  writeToken,
  type WriteIdSource,
} from "./write-stamp";
export {
  LEGACY_JOURNAL_PREFIX,
  LOCK_GRACE_MS,
  OWNER_SETTLE_MS,
  UNSAVED_JOURNAL_PREFIX,
  createUnsavedJournal,
  guardOf,
  replayJournalAtStartup,
  replayUnsavedJournal,
  type JournalReplay,
  type OwnerCheck,
  type StartupReplay,
  type UnsavedEntry,
  type UnsavedJournal,
} from "./journal";
export { SESSION_LOCK_PREFIX, createSessionPresence, sessionLockName, type SessionPresence } from "./presence";

export const repositories = indexedDbRepositories;

// ------------------------------------------------------------------------------------ images
export const putImage = repositories.images.put;
export const getImage = repositories.images.get;
export const listImages = repositories.images.list;
export const deleteImage = repositories.images.remove;

// ---------------------------------------------------------------------------------- analyses
export const saveAnalysis = repositories.analyses.save;
export const recoverAnalysis = repositories.analyses.recover;
export const loadAnalysis = repositories.analyses.load;
export const listAnalyses = repositories.analyses.list;
export const deleteAnalysis = repositories.analyses.remove;

// ---------------------------------------------------------------------------------- profiles
export const saveProfile = repositories.profiles.save;
export const listCustomProfiles = repositories.profiles.list;
export const deleteProfile = repositories.profiles.remove;

// ---------------------------------------------------------------------------------- settings
export const readSetting = repositories.settings.read;
export const writeSetting = repositories.settings.write;

// ------------------------------------------------------------------------------- chats/prompts
export const saveChat = repositories.chats.save;
export const listChats = repositories.chats.list;
export const deleteChat = repositories.chats.remove;

export const savePrompt = repositories.prompts.save;
export const listPrompts = repositories.prompts.list;
export const deletePrompt = repositories.prompts.remove;

// ------------------------------------------------------------------------------------- data
/** Full portable backup, including base64 images. */
export const exportAllData = repositories.data.exportAll;
/** Accepts any historical backup layout (v1 or v2) and reports what it skipped. */
export const importAllData = repositories.data.importAll;
/** Removes every record, keeping the database/schema in place. */
export const clearAllData = repositories.data.wipe;
/** Alias kept for older call sites. */
export const wipeAllData = repositories.data.wipe;
export const storageEstimate = repositories.data.storage;
export const describeStorage = repositories.data.describe;
