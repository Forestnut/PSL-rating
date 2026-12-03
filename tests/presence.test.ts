/**
 * `createSessionPresence`: a page session says "I am alive and have something unsaved" with a Web
 * Lock, and asks which other sessions say so. The lock manager here grants a request only when the
 * test says so, because the interesting moments are the ones in between.
 */
import { describe, expect, it } from "vitest";
import { createSessionPresence, sessionLockName } from "../src/lib/persistence";

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

const manualLocks = () => {
  const held = new Set<string>();
  const waiting: { name: string; grant: () => void }[] = [];
  let requests = 0;
  return {
    held,
    waiting,
    requests: () => requests,
    request: (name: string, callback: (lock: unknown) => unknown) => {
      requests += 1;
      return new Promise((resolve, reject) => {
        waiting.push({
          name,
          grant: () => {
            held.add(name);
            Promise.resolve(callback({ name })).then(
              (value) => {
                held.delete(name);
                resolve(value);
              },
              (error) => {
                held.delete(name);
                reject(error);
              },
            );
          },
        });
      });
    },
    /** Grants every waiting request, oldest first. */
    grantAll: async () => {
      for (const next of waiting.splice(0)) next.grant();
      await tick();
    },
    query: async () => ({ held: [...held].map((name) => ({ name })), pending: waiting.map(({ name }) => ({ name })) }),
  };
};

describe("a page session's lock", () => {
  it("is asked for once, held from the grant on, and let go on release", async () => {
    const locks = manualLocks();
    const presence = createSessionPresence("s1", () => locks);
    expect(locks.requests()).toBe(0); // nothing is held by a page that has nothing unsaved

    presence.hold();
    presence.hold(); // a second change while the first is unsaved
    expect(locks.requests()).toBe(1);
    expect(presence.wanted()).toBe(true);
    await locks.grantAll();
    expect([...locks.held]).toEqual([sessionLockName("s1")]);

    presence.release();
    await tick();
    expect([...locks.held]).toEqual([]);
    expect(presence.wanted()).toBe(false);
  });

  it("counts as alive from the moment it is asked for, not only once it is granted", async () => {
    const locks = manualLocks();
    const mine = createSessionPresence("s1", () => locks);
    const other = createSessionPresence("s2", () => locks);
    mine.hold();
    // Asked for, not granted: a page is there to ask.
    expect(await other.alive(["s1", "s2", "s3"])).toEqual(new Set(["s1"]));
    await locks.grantAll();
    expect(await other.alive(["s1", "s2", "s3"])).toEqual(new Set(["s1"]));
    mine.release();
    await tick();
    expect(await other.alive(["s1", "s2", "s3"])).toEqual(new Set());
  });

  it("is not kept when it is granted after the release", async () => {
    const locks = manualLocks();
    const presence = createSessionPresence("s1", () => locks);
    presence.hold();
    presence.release(); // saved before the browser answered
    await locks.grantAll();
    expect([...locks.held]).toEqual([]);
    expect(locks.requests()).toBe(1);
  });

  it("is held again after a release, also when the next change comes before the first grant", async () => {
    const locks = manualLocks();
    const presence = createSessionPresence("s1", () => locks);
    presence.hold();
    presence.release();
    presence.hold(); // the next change: the first request is still waiting and will do
    expect(locks.requests()).toBe(1);
    await locks.grantAll();
    expect([...locks.held]).toEqual([sessionLockName("s1")]);

    presence.release();
    await tick();
    presence.hold();
    await tick();
    expect(locks.requests()).toBe(2);
    await locks.grantAll();
    expect([...locks.held]).toEqual([sessionLockName("s1")]);
  });

  it("is asked for again when the browser takes it away while it is still wanted", async () => {
    // A page that is put into the back/forward cache loses its locks; when it comes back with its
    // change still unsaved, it has to be seen as alive again.
    const locks = manualLocks();
    let take: (() => void) | null = null;
    const original = locks.request;
    locks.request = (name, callback) =>
      original(name, (lock) => {
        const hold = callback(lock);
        return Promise.race([hold, new Promise<void>((resolve) => (take = resolve))]);
      });
    const presence = createSessionPresence("s1", () => locks);
    presence.hold();
    await locks.grantAll();
    expect(locks.held.size).toBe(1);

    (take as (() => void) | null)?.();
    await tick();
    expect(locks.requests()).toBe(2);
    await locks.grantAll();
    expect([...locks.held]).toEqual([sessionLockName("s1")]);
  });

  it("cannot tell who is alive without the API — and says so instead of guessing", async () => {
    const none = createSessionPresence("s1", () => null);
    none.hold(); // nothing to ask for; must not throw
    none.release();
    expect(await none.alive(["s1", "s2"])).toBeNull();

    const broken = createSessionPresence("s1", () => ({
      request: () => {
        throw new Error("not allowed here");
      },
      query: () => Promise.reject(new Error("not allowed here")),
    }));
    expect(() => broken.hold()).not.toThrow();
    expect(await broken.alive(["s1"])).toBeNull();
    // A request that is refused later must not be reported as an unhandled rejection either.
    const refusing = createSessionPresence("s1", () => ({
      request: () => Promise.reject(new Error("refused")),
      query: async () => ({}),
    }));
    refusing.hold();
    await tick();
    expect(await refusing.alive(["s1"])).toEqual(new Set());
  });

  it("names its lock after the session and nothing else", () => {
    expect(sessionLockName("abc")).toBe("facelab.unsaved-session:abc");
    expect(sessionLockName("abc")).not.toBe(sessionLockName("abd"));
  });
});
