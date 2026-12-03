/**
 * Notices between the tabs of this origin (`BroadcastChannel`).
 *
 * A notice is a hint, never the safeguard: it lets another tab react before its user runs into a
 * refused write. It can be late, and it can be missing — no channel in the engine, a frozen tab, a
 * page restored from the back/forward cache. Whether a write may replace a stored record is decided
 * where the write happens (`AnalysisRepository.save`), with or without a notice.
 *
 * Nothing leaves the browser: a `BroadcastChannel` reaches documents of the same origin in the same
 * browser profile only.
 */

export interface TabNotices<T> {
  /** Sends to every other tab; the sender does not receive its own notice. Never throws. */
  post(notice: T): void;
  /** Stops listening and releases the channel. */
  close(): void;
  /** False when the engine has no `BroadcastChannel`; `post` then does nothing. */
  readonly connected: boolean;
}

interface ChannelLike {
  postMessage(message: unknown): void;
  close(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}

type ChannelConstructor = new (name: string) => ChannelLike;

const channelConstructor = (): ChannelConstructor | null => {
  const candidate = (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
  return typeof candidate === "function" ? (candidate as ChannelConstructor) : null;
};

/**
 * Opens the channel `name` and calls `onNotice` for what other tabs send. A listener that throws is
 * contained: one bad notice must not stop the next one.
 */
export const openTabNotices = <T>(name: string, onNotice: (notice: T) => void): TabNotices<T> => {
  let channel: ChannelLike | null = null;
  try {
    const Channel = channelConstructor();
    if (Channel) {
      channel = new Channel(name);
      channel.onmessage = (event) => {
        try {
          onNotice(event.data as T);
        } catch {
          // See above.
        }
      };
      // Node keeps a process alive for an open channel; browsers have no such method.
      (channel as { unref?: () => void }).unref?.();
    }
  } catch {
    channel = null;
  }
  return {
    get connected() {
      return channel !== null;
    },
    post(notice) {
      try {
        channel?.postMessage(notice);
      } catch {
        // Closed, or the notice could not be cloned: the other tab finds out when it writes.
      }
    },
    close() {
      try {
        channel?.close();
      } catch {
        // Already closed.
      }
      channel = null;
    },
  };
};
