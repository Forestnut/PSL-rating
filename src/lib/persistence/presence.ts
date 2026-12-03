/**
 * Which page sessions are alive.
 *
 * The unsaved-change journal is shared by every tab of the origin, and a tab that starts up reads
 * all of it. An entry it finds can belong to a page that died — then it is the only copy of a change
 * and has to be stored — or to a page that is open and about to store that change itself. In
 * `localStorage` the two look the same, and a start-up that treats both alike stores a living tab's
 * pending change and then tells the user that an unsaved change was "restored", which nothing was.
 *
 * A Web Lock tells them apart. A session holds a lock named after itself for as long as it has an
 * entry in the journal, and the browser releases a lock when its page goes away, whichever way it
 * goes — closed, crashed, discarded. Whoever starts up asks which of those locks are held.
 *
 * The lock is held only while something is unsaved: a page that holds a Web Lock is kept out of the
 * back/forward cache and is not frozen in the background, which is right for a page with an unsaved
 * change and not for one that is merely open.
 *
 * Where the API is missing (a page served over plain HTTP from another machine, an old browser),
 * `alive` answers `null` and the caller falls back to waiting out the owner's longest save delay.
 */

interface LockInfoLike {
  name?: string;
}
interface LockManagerLike {
  request(name: string, callback: (lock: unknown) => Promise<unknown> | unknown): Promise<unknown>;
  query(): Promise<{ held?: LockInfoLike[]; pending?: LockInfoLike[] }>;
}

export const SESSION_LOCK_PREFIX = "facelab.unsaved-session:";
export const sessionLockName = (session: string): string => `${SESSION_LOCK_PREFIX}${session}`;

const browserLocks = (): LockManagerLike | null => {
  try {
    const locks = typeof navigator === "undefined" ? undefined : (navigator as Navigator & { locks?: unknown }).locks;
    if (
      !locks ||
      typeof (locks as LockManagerLike).request !== "function" ||
      typeof (locks as LockManagerLike).query !== "function"
    )
      return null;
    return locks as LockManagerLike;
  } catch {
    return null;
  }
};

export interface SessionPresence {
  /** This session has an entry in the journal from now on. Synchronous; the lock follows a moment later. */
  hold(): void;
  /** This session's journal slots are empty again. */
  release(): void;
  /** Whether `hold` is in effect (requested or granted). */
  wanted(): boolean;
  /** Of `sessions`, those whose page is alive. `null` when this browser cannot tell. */
  alive(sessions: readonly string[]): Promise<Set<string> | null>;
}

export const createSessionPresence = (
  session: string,
  resolveLocks: () => LockManagerLike | null = browserLocks,
): SessionPresence => {
  const name = sessionLockName(session);
  let wanted = false;
  /** A request is outstanding: waiting to be granted, or granted and held. */
  let requested = false;
  /** Ends the hold once the lock has been granted. */
  let letGo: (() => void) | null = null;

  const request = () => {
    const locks = resolveLocks();
    if (!locks || requested) return;
    requested = true;
    const settled = () => {
      requested = false;
      letGo = null;
      // Asked for again while the previous hold was ending, or the browser took the lock away while
      // it was still wanted (a page restored from the back/forward cache): hold it again.
      if (wanted) request();
    };
    try {
      void Promise.resolve(
        locks.request(name, () => {
          if (!wanted) return undefined; // released before it was granted
          return new Promise<void>((resolve) => {
            letGo = resolve;
          });
        }),
      ).then(settled, () => {
        requested = false;
        letGo = null;
      });
    } catch {
      requested = false;
    }
  };

  return {
    hold() {
      if (wanted) return;
      wanted = true;
      request();
    },
    release() {
      if (!wanted) return;
      wanted = false;
      letGo?.();
      letGo = null;
    },
    wanted: () => wanted,
    async alive(sessions) {
      const locks = resolveLocks();
      if (!locks) return null;
      try {
        const state = await locks.query();
        // A request that is still waiting counts: its page is there to make it.
        const names = new Set([...(state.held ?? []), ...(state.pending ?? [])].map((lock) => lock.name));
        return new Set(sessions.filter((candidate) => names.has(sessionLockName(candidate))));
      } catch {
        return null;
      }
    },
  };
};
