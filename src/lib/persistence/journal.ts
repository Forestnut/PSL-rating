/**
 * Unsaved-change journal: a synchronous safety net for the last edit.
 *
 * IndexedDB is asynchronous. A write issued while the page is being closed is normally committed —
 * the adapter asks for the commit in the same task — but no specification promises it, and engines
 * differ. `localStorage` is synchronous: what `setItem` accepted is on disk when the handler returns.
 *
 * So when the page is hidden with changes that are not durable yet, the save queue also writes the
 * analysis here. The entry is removed as soon as the IndexedDB write is confirmed. If the page died
 * first, the next start finds the entry and applies it — only when the stored record still exists
 * and is still a state the change was made from (`AnalysisRepository.recover`). A journal can
 * therefore never bring back a deleted analysis, and never replace what another tab stored in the
 * meantime: such an entry is kept and reported as a conflict, for a person to decide.
 *
 * `localStorage` is shared by every tab of the origin, so a start-up can meet the entry of a tab that
 * is still alive. That is harmless: the state is stored under the write id its tab gave it, and the
 * tab's own write of the same state then finds a record it recognises.
 *
 * What an entry holds: the analysis without its snapshot history. A snapshot is about 100 kB and up
 * to 40 are kept, which would not fit a `localStorage` quota; the history is append-only and is kept
 * from the stored record on recovery. No image is ever written here — images live in IndexedDB only.
 */
import type { Analysis } from "../../domain/analysis/types";
import type { JournaledAnalysis, RecoveryGuard, RecoveryOutcome } from "./types";

export const UNSAVED_JOURNAL_PREFIX = "facelab.unsaved.v1:";

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

export interface UnsavedEntry {
  version: 1;
  id: string;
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

const isEntry = (value: unknown, id: string): value is UnsavedEntry => {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Partial<UnsavedEntry>;
  return (
    entry.version === 1 &&
    entry.id === id &&
    typeof entry.updatedAt === "number" &&
    Number.isFinite(entry.updatedAt) &&
    typeof entry.analysis === "object" &&
    entry.analysis !== null &&
    (entry.analysis as { id?: unknown }).id === id
  );
};

export const createUnsavedJournal = (resolveStorage: () => StorageLike | null = browserStorage) => {
  const keyOf = (id: string): string => `${UNSAVED_JOURNAL_PREFIX}${id}`;

  const keys = (storage: StorageLike): string[] => {
    const found: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key?.startsWith(UNSAVED_JOURNAL_PREFIX)) found.push(key);
    }
    return found;
  };

  const read = (storage: StorageLike, key: string): UnsavedEntry | null => {
    try {
      const raw = storage.getItem(key);
      if (raw === null) return null;
      const parsed: unknown = JSON.parse(raw);
      return isEntry(parsed, key.slice(UNSAVED_JOURNAL_PREFIX.length)) ? parsed : null;
    } catch {
      return null;
    }
  };

  return {
    /**
     * Synchronous. Returns `false` when nothing could be written (storage blocked, quota exceeded,
     * value not serialisable). Never throws: this runs inside a page-hide handler.
     */
    write(analysis: Analysis, guard?: RecoveryGuard): boolean {
      const storage = resolveStorage();
      if (!storage) return false;
      try {
        const { snapshots: _history, snapshot: _latest, ...rest } = analysis;
        const entry: UnsavedEntry = {
          version: 1,
          id: analysis.id,
          updatedAt: analysis.updatedAt,
          writtenAt: Date.now(),
          analysis: rest,
          ...(guard ? { expect: [...guard.expect], writeId: guard.writeId } : {}),
        };
        storage.setItem(keyOf(analysis.id), JSON.stringify(entry));
        return true;
      } catch {
        return false;
      }
    },

    /**
     * Removes the entry of one analysis. With `ifUpdatedAt`, only when the entry still is the one
     * the caller looked at — another tab may have journaled a newer state in the meantime.
     */
    clear(id: string, options: { ifUpdatedAt?: number } = {}): void {
      const storage = resolveStorage();
      if (!storage) return;
      try {
        if (options.ifUpdatedAt !== undefined) {
          const current = read(storage, keyOf(id));
          if (current && current.updatedAt !== options.ifUpdatedAt) return;
        }
        storage.removeItem(keyOf(id));
      } catch {
        /* storage blocked: nothing to remove */
      }
    },

    /** The entry of one analysis, if there is a readable one. */
    entry(id: string): UnsavedEntry | null {
      const storage = resolveStorage();
      if (!storage) return null;
      try {
        return read(storage, keyOf(id));
      } catch {
        return null;
      }
    },

    /** Every readable entry. Entries that cannot be parsed are removed: they can never be applied. */
    entries(): UnsavedEntry[] {
      const storage = resolveStorage();
      if (!storage) return [];
      const entries: UnsavedEntry[] = [];
      try {
        for (const key of keys(storage)) {
          const entry = read(storage, key);
          if (entry) entries.push(entry);
          else storage.removeItem(key);
        }
      } catch {
        /* storage blocked */
      }
      return entries;
    },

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
  for (const entry of journal.entries()) {
    try {
      const outcome = await recover(entry.analysis, guardOf(entry));
      replay[outcome].push(entry.id);
      if (outcome !== "conflict") journal.clear(entry.id, { ifUpdatedAt: entry.updatedAt });
    } catch {
      replay.failed.push(entry.id);
    }
  }
  return replay;
};
