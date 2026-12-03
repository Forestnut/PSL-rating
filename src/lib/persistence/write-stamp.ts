/**
 * Write stamps: how a stored analysis says which write produced it.
 *
 * Two tabs can hold the same analysis. Each keeps the stamps of the stored states its own copy is
 * based on, and a write goes through only while the stored record still carries one of them
 * (`AnalysisRepository.save`, `expect`). Nothing here reads a clock to decide who is newer: a state
 * replaces another only when it was made from it.
 *
 * Pure functions, no storage access.
 */

export interface WriteStamped {
  writeId?: string | null;
  updatedAt: number;
}

/**
 * Identifies one stored state. The write id alone would do between tabs running this code; the edit
 * time is part of it because a tab running a build from before write ids writes the record back with
 * the id it read, unchanged — and `updatedAt` is the one field every build stamps on every edit.
 */
export const writeToken = (record: WriteStamped): string =>
  `${typeof record.writeId === "string" ? record.writeId : ""}@${record.updatedAt}`;

const randomPart = (): string => {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function")
      return crypto.randomUUID().replace(/-/g, "");
  } catch {
    // Not a secure context: fall through.
  }
  let text = Date.now().toString(36);
  while (text.length < 24) text += Math.random().toString(36).slice(2);
  return text.slice(0, 24);
};

export interface WriteIdSource {
  /** Stands for one page load of one tab. */
  readonly session: string;
  /** The next id: `<session>.<n>`, with `n` counting up. */
  next(): string;
}

/** Write ids of one page session. Their order is the order in which the session's states were made. */
export const createWriteIds = (session: string = randomPart()): WriteIdSource => {
  let count = 0;
  return {
    session,
    next: () => {
      count += 1;
      return `${session}.${count}`;
    },
  };
};

/** A write id that belongs to no session (a record created by the adapter itself, e.g. an import). */
export const standaloneWriteId = (): string => `${randomPart()}.0`;

const parse = (writeId: string | null | undefined): { session: string; count: number } | null => {
  if (typeof writeId !== "string") return null;
  const dot = writeId.lastIndexOf(".");
  if (dot <= 0) return null;
  const count = Number(writeId.slice(dot + 1));
  return Number.isInteger(count) && count > 0 ? { session: writeId.slice(0, dot), count } : null;
};

/**
 * True when `candidate` was issued by the same page session as `reference`, after it. A session's
 * states form one line, so the later one was made with the earlier one in view.
 */
export const isLaterWriteOfSameSession = (
  candidate: string | null | undefined,
  reference: string | null | undefined,
): boolean => {
  const later = parse(candidate);
  const earlier = parse(reference);
  return later !== null && earlier !== null && later.session === earlier.session && later.count > earlier.count;
};

/** The stored revision of a record; 0 for a record written before revisions existed. */
export const revisionOf = (record: { revision?: unknown } | null | undefined): number =>
  record && typeof record.revision === "number" && Number.isFinite(record.revision) && record.revision > 0
    ? Math.floor(record.revision)
    : 0;
