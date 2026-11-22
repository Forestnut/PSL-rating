/**
 * Unsaved-change journal: a synchronous safety net for the last edit.
 *
 * IndexedDB is asynchronous: a write is requested and confirmed later, and a page that dies in
 * between — closed, crashed, killed by the system, discarded to free memory — may or may not have
 * had it applied. `localStorage` is synchronous for the page: when `setItem` returns, the browser
 * has the value, and it no longer depends on this page staying alive. (The browser writes it to disk
 * a moment later, in its own time. A browser that crashes, or a machine that loses power, inside
 * that moment can still lose it; nothing a page can call closes that window.)
 *
 * So every change that the store has not confirmed is also written here — at the moment the change
 * is made (`SaveQueue`, guarantee 10), not when the page is hidden: a page that dies gives no
 * warning. The entry is removed as soon as the IndexedDB write is confirmed. If the page died first,
 * the next start finds the entry and applies it — only when the stored record still exists and is
 * still a state the change was made from (`AnalysisRepository.recover`). A journal can therefore
 * never bring back a deleted analysis, and never replace what another tab stored in the meantime:
 * such an entry is kept and reported as a conflict, for a person to decide.
 *
 * One slot per analysis and page session. `localStorage` is shared by every tab of the origin, and
 * two tabs can hold unsaved changes of the same analysis at the same time (one of them is then
 * heading for a conflict). With one slot per analysis the second tab's copy would replace the
 * first's, and the first would believe its change was safe. So a session writes and clears only its
 * own slot, and a start-up reads every slot.
 *
 * A start-up can meet the slot of a tab that is still alive. That is harmless: the state is stored
 * under the write id its tab gave it, and the tab's own write of the same state then finds a record
 * it recognises (the store registers the id when it journals the state).
 *
 * What an entry holds: the analysis without its snapshot history. A snapshot is about 100 kB and up
 * to 40 are kept, which would not fit a `localStorage` quota; the history is append-only and is kept
 * from the stored record on recovery — so a snapshot taken in the last moments before the page died
 * is not recovered, only the state it was taken of. No image is ever written here — images live in
 * IndexedDB only.
 */
import type { Analysis } from "../../domain/analysis/types";
import type { JournaledAnalysis, RecoveryGuard, RecoveryOutcome } from "./types";

/** Slots of this build: `<prefix><analysis id><separator><page session>`. */
export const UNSAVED_JOURNAL_PREFIX = "facelab.unsaved.v2:";
/**
 * Slots of builds before 2026-11-22: `<prefix><analysis id>`, one per analysis for all tabs. Still
 * read and removed, never written. (A new prefix rather than a longer key under the old one: an
 * older build that starts up removes every entry under its prefix that it cannot read.)
 */
export const LEGACY_JOURNAL_PREFIX = "facelab.unsaved.v1:";
const SESSION_SEPARATOR = "~";

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

export interface UnsavedEntry {
  /** 2: a slot of one page session. 1: the shared slot of an earlier build. */
  version: 1 | 2;
  id: string;
  /** The page session that wrote the entry (version 2). */
  session?: string;
  /** `updatedAt` of the analysis when it was journaled; recovery compares it with the stored record. */
  updatedAt: number;
  writtenAt: number;
  analysis: JournaledAnalysis;
  /**
   * Where the change came from (`RecoveryGuard`): the stored states it was made from and the write
   * id the tab gave it. Recovery applies the change only if the stored record is still one of those
   * states; otherwise another tab has written it and the entry is kept for a person to decide.
   * Absent in entries written before 2026-11-17, which are applied by age as they always were.
   */
  expect?: string[];
  writeId?: string;
}

const browserStorage = (): StorageLike | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    // Access itself can throw when storage is blocked.
    return null;
  }
};

const randomSession = (): string => {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID().replace(/-/g, "");
  } catch {
    // Not a secure context: fall through.
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
};

/** The key an entry belongs under. An entry found under any other key is not trusted. */
const keyOfEntry = (entry: Pick<UnsavedEntry, "version" | "id" | "session">): string =>
  entry.version === 2 ? `${UNSAVED_JOURNAL_PREFIX}${entry.id}${SESSION_SEPARATOR}${entry.session}` : `${LEGACY_JOURNAL_PREFIX}${entry.id}`;

const isEntry = (value: unknown, key: string): value is UnsavedEntry => {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Partial<UnsavedEntry>;
  if (entry.version !== 1 && entry.version !== 2) return false;
  if (typeof entry.id !== "string" || !entry.id) return false;
  if (entry.version === 2 && (typeof entry.session !== "string" || !entry.session)) return false;
  return (
    keyOfEntry(entry as UnsavedEntry) === key &&
    typeof entry.updatedAt === "number" &&
    Number.isFinite(entry.updatedAt) &&
    typeof entry.analysis === "object" &&
    entry.analysis !== null &&
    (entry.analysis as { id?: unknown }).id === entry.id
  );
};

/** Newest change first; ties are settled the same way every time. */
const newestFirst = (a: UnsavedEntry, b: UnsavedEntry): number =>
  b.updatedAt - a.updatedAt || (b.writtenAt ?? 0) - (a.writtenAt ?? 0) || keyOfEntry(a).localeCompare(keyOfEntry(b));

/**
 * `session` names the page session the journal writes for; every instance made without one is a
 * session of its own.
 */
export const createUnsavedJournal = (resolveStorage: () => StorageLike | null = browserStorage, session: string = randomSession()) => {
  const ownKey = (id: string): string => keyOfEntry({ version: 2, id, session });

  const keys = (storage: StorageLike): string[] => {
    const found: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key?.startsWith(UNSAVED_JOURNAL_PREFIX) || key?.startsWith(LEGACY_JOURNAL_PREFIX)) found.push(key);
    }
    return found;
  };

  const read = (storage: StorageLike, key: string): UnsavedEntry | null => {
    try {
      const raw = storage.getItem(key);
      if (raw === null) return null;
      const parsed: unknown = JSON.parse(raw);
      return isEntry(parsed, key) ? parsed : null;
    } catch {
      return null;
    }
  };

  /** Every readable entry, newest change first. Entries that cannot be parsed are removed: they can never be applied. */
  const entries = (): UnsavedEntry[] => {
    const storage = resolveStorage();
    if (!storage) return [];
    const found: UnsavedEntry[] = [];
    try {
      for (const key of keys(storage)) {
        const entry = read(storage, key);
        if (entry) found.push(entry);
        else storage.removeItem(key);
      }
    } catch {
      /* storage blocked */
    }
    return found.sort(newestFirst);
  };

  return {
    /** The page session this journal writes for. */
    session,

    /**
     * Synchronous. Writes this session's slot of the analysis. Returns `false` when nothing could be
     * written (storage blocked, quota exceeded, value not serialisable). Never throws: this runs
     * inside edit handlers and page-hide handlers.
     */
    write(analysis: Analysis, guard?: RecoveryGuard): boolean {
      const storage = resolveStorage();
      if (!storage) return false;
      try {
        const { snapshots: _history, snapshot: _latest, ...rest } = analysis;
        const entry: UnsavedEntry = {
          version: 2,
          id: analysis.id,
          session,
          updatedAt: analysis.updatedAt,
          writtenAt: Date.now(),
          analysis: rest,
          ...(guard ? { expect: [...guard.expect], writeId: guard.writeId } : {}),
        };
        storage.setItem(ownKey(analysis.id), JSON.stringify(entry));
        return true;
      } catch {
        return false;
      }
    },

    /** Removes this session's slot of one analysis. Slots of other sessions are theirs; see `remove`. */
    clear(id: string): void {
      const storage = resolveStorage();
      if (!storage) return;
      try {
        storage.removeItem(ownKey(id));
      } catch {
        /* storage blocked: nothing to remove */
      }
    },

    /**
     * Removes the slot an entry was read from — whichever session wrote it — but only while it still
     * holds that state. Its tab may be alive and may have journaled a newer state in the meantime.
     */
    remove(entry: UnsavedEntry): void {
      const storage = resolveStorage();
      if (!storage) return;
      try {
        const key = keyOfEntry(entry);
        const current = read(storage, key);
        if (current && (current.updatedAt !== entry.updatedAt || current.writeId !== entry.writeId)) return;
        storage.removeItem(key);
      } catch {
        /* storage blocked: nothing to remove */
      }
    },

    /** The newest readable entry of one analysis, from any session. */
    entry(id: string): UnsavedEntry | null {
      return entries().find((entry) => entry.id === id) ?? null;
    },

    /** Every readable entry of one analysis, newest change first. */
    entriesOf(id: string): UnsavedEntry[] {
      return entries().filter((entry) => entry.id === id);
    },

    entries,

    /** Removes every slot of every session, including those of earlier builds. */
    clearAll(): void {
      const storage = resolveStorage();
      if (!storage) return;
      try {
        for (const key of keys(storage)) storage.removeItem(key);
      } catch {
        /* storage blocked */
      }
    },
  };
};

export type UnsavedJournal = ReturnType<typeof createUnsavedJournal>;

export interface JournalReplay {
  recovered: string[];
  stale: string[];
  missing: string[];
  /**
   * Another tab wrote the record after the journaled change was based on it. Nothing was written and
   * the entry is kept: it is the only copy of that change, and choosing is a person's decision.
   */
  conflict: string[];
  /** The store could not be written; the entry is kept and tried again on the next start. */
  failed: string[];
}

/** The guard an entry carries, or `undefined` when it has none or it is not what it should be. */
export const guardOf = (entry: UnsavedEntry): RecoveryGuard | undefined =>
  typeof entry.writeId === "string" && entry.writeId && Array.isArray(entry.expect) && entry.expect.every((value) => typeof value === "string")
    ? { expect: entry.expect, writeId: entry.writeId }
    : undefined;

/**
 * Applies every journal entry once, at start-up, before anything is read from the store.
 * An entry is removed after the store has answered, and kept in two cases: the store itself failed,
 * or the change conflicts with what another tab stored.
 */
export const replayUnsavedJournal = async (
  journal: UnsavedJournal,
  recover: (candidate: JournaledAnalysis, guard?: RecoveryGuard) => Promise<RecoveryOutcome>
): Promise<JournalReplay> => {
  const replay: JournalReplay = { recovered: [], stale: [], missing: [], conflict: [], failed: [] };
  // Newest change first. Two sessions can each have left a change of the same analysis; the newer
  // one is applied, and the older one then no longer fits what is stored — it is kept and reported
  // as a conflict instead of being lost, which is what one shared slot did to it.
  for (const entry of journal.entries()) {
    try {
      const outcome = await recover(entry.analysis, guardOf(entry));
      if (!replay[outcome].includes(entry.id)) replay[outcome].push(entry.id);
      if (outcome !== "conflict") journal.remove(entry);
    } catch {
      if (!replay.failed.includes(entry.id)) replay.failed.push(entry.id);
    }
  }
  return replay;
};
