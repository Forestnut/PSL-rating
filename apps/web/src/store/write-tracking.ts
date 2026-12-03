/**
 * What this tab knows about which stored states its copy of an analysis was made from, and the
 * write ids and journal slots that go with them. Nothing here touches the store.
 */
import {
  createSessionPresence,
  createUnsavedJournal,
  createWriteIds,
  writeToken,
  type UnsavedEntry,
} from "../lib/persistence";
import type { Analysis } from "@facelab/domain/analysis/types";

// ----------------------------------------------------------------------------------- two tabs
//
// Every stored write carries an id (`Analysis.writeId`); id and edit time together name one stored
// state (`writeToken`). Per analysis this tab remembers the stored states its copy was made from:
// the record it read, then every write it issued itself. A write is conditional on the stored
// record being one of them — checked by the adapter inside the write transaction, so two tabs cannot
// both pass. Nothing here compares clocks to decide which tab is "newer".

/** Write ids of this page session, in the order its states were made. */
export const writeIds = createWriteIds();

/**
 * The unsaved-change journal. It keeps one slot per analysis for this page session, so another tab
 * that edits the same analysis cannot replace this tab's copy with its own.
 */
export const journal = createUnsavedJournal(undefined, writeIds.session);

/**
 * Journal entries of sessions that are gone, which this tab took over at start-up because they
 * conflict with what is stored (`hydrate`). Each is this tab's unsaved change now and is removed
 * when this tab's own slot replaces it, or when the conflict is settled.
 */
/**
 * Says to other tabs that this page is alive while it has an entry in the journal, and tells which
 * of the entries found at start-up belong to pages that are (`lib/persistence/presence.ts`).
 */
export const presence = createSessionPresence(writeIds.session);
/** Analyses with an entry in this session's journal slots: the lock is held while there is one. */
export const journaledHere = new Set<string>();

/** The page session of this tab: the suffix of its journal slots and of its lock. */
export const pageSession = writeIds.session;

/**
 * Time, for the moments start-up has to wait before it decides whose a journal entry is. Replaceable
 * so that tests decide when time passes.
 */
export const startupClock = {
  now: (): number => Date.now(),
  wait: (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)),
};

export const adopted = new Map<string, UnsavedEntry>();
export const dropAdopted = (id: string): void => {
  const entry = adopted.get(id);
  if (!entry) return;
  adopted.delete(id);
  journal.remove(entry);
};

/** Per analysis: tokens of the stored states the copy in this tab was made from. */
export const knownWrites = new Map<string, string[]>();

/**
 * Per analysis: the id of the copy "Keep both" already wrote for it, when the decision could not be
 * closed in one go (storage failed while a newer edit was copied in). A second attempt writes that
 * same record instead of leaving a second copy beside it.
 */
export const pendingCopies = new Map<string, string>();

/** The copy in this tab is now `record` as it was read from storage. */
export const basedOn = (record: Analysis): void => {
  knownWrites.set(record.id, [writeToken(record)]);
};

/**
 * The write id of one state, and the token its stored record will carry. Fixed per state object, so
 * the journal entry written when the page is hidden and the write issued for the same state agree —
 * whichever of the two reaches storage, the other recognises it.
 */
const stamps = new WeakMap<Analysis, { writeId: string; token: string }>();
export const stampOf = (state: Analysis): { writeId: string; token: string } => {
  let stamp = stamps.get(state);
  if (!stamp) {
    const writeId = writeIds.next();
    stamp = { writeId, token: writeToken({ writeId, updatedAt: state.updatedAt }) };
    stamps.set(state, stamp);
  }
  return stamp;
};

/**
 * How many states are remembered per analysis; see `issued`. Every change is journaled, so the list
 * grows by one per edit until storage confirms a write — at most two seconds of editing (the queue's
 * longest wait). 512 leaves room for an edit on every frame of those two seconds, four times over.
 */
const KNOWN_WRITES_LIMIT = 512;

/**
 * A state of this tab may become the stored one: its write is about to be issued, or it was copied
 * to the journal, from where another tab's start-up can store it. Needed for a later write that
 * overlaps this one, for this write itself when it is tried again, and for the next write after
 * somebody stored the journaled copy.
 *
 * The list is cut back to the newest state whenever storage confirms a write (`confirmed`). Beyond
 * the limit the oldest entries after the base are dropped — states that were replaced in the journal
 * long ago, or whose write failed long ago, and that can no longer be what is stored.
 */
export const issued = (id: string, token: string): string[] => {
  const known = knownWrites.get(id) ?? [];
  if (!known.includes(token)) known.push(token);
  if (known.length > KNOWN_WRITES_LIMIT) known.splice(1, known.length - KNOWN_WRITES_LIMIT);
  knownWrites.set(id, known);
  return known;
};

/** Storage confirmed a write of this tab: no earlier state can be the stored one any more. */
export const confirmed = (id: string, token: string): void => {
  const known = knownWrites.get(id) ?? [];
  const at = known.indexOf(token);
  knownWrites.set(id, at >= 0 ? known.slice(at) : [...known, token]);
};
