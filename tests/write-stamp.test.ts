/**
 * Write stamps: how a stored analysis says which write produced it, and how a tab tells its own
 * line of states from somebody else's. Pure functions; the storage side is in `autosave.test.ts`
 * and `two-tabs.test.ts`.
 */
import { describe, expect, it } from "vitest";
import {
  createWriteIds,
  isLaterWriteOfSameSession,
  revisionOf,
  standaloneWriteId,
  writeToken,
} from "../src/lib/persistence/write-stamp";

describe("write token", () => {
  it("names a stored state by the write that produced it and the edit time it carries", () => {
    expect(writeToken({ writeId: "s.1", updatedAt: 10 })).toBe("s.1@10");
    expect(writeToken({ writeId: "s.1", updatedAt: 10 })).toBe(writeToken({ writeId: "s.1", updatedAt: 10 }));
    expect(writeToken({ writeId: "s.2", updatedAt: 10 })).not.toBe(writeToken({ writeId: "s.1", updatedAt: 10 }));
  });

  it("changes when a build without write ids stores the record again: same id, later edit", () => {
    // Such a build spreads the record it read, so `writeId` comes back unchanged. `updatedAt` does not.
    expect(writeToken({ writeId: "s.1", updatedAt: 11 })).not.toBe(writeToken({ writeId: "s.1", updatedAt: 10 }));
  });

  it("gives a record from before write ids a token too", () => {
    expect(writeToken({ updatedAt: 10 })).toBe("@10");
    expect(writeToken({ writeId: null, updatedAt: 10 })).toBe("@10");
    expect(writeToken({ writeId: 7 as unknown as string, updatedAt: 10 })).toBe("@10"); // a damaged stamp is no stamp
    expect(writeToken({ updatedAt: 10 })).not.toBe(writeToken({ updatedAt: 11 }));
  });
});

describe("write ids", () => {
  it("count up within one page session and differ between sessions", () => {
    const first = createWriteIds();
    const second = createWriteIds();
    expect(first.session).not.toBe(second.session);
    expect(first.session.length).toBeGreaterThanOrEqual(16);
    expect(first.next()).toBe(`${first.session}.1`);
    expect(first.next()).toBe(`${first.session}.2`);
    expect(second.next()).toBe(`${second.session}.1`);
  });

  it("orders the writes of one session, and only those", () => {
    const tab = createWriteIds("tab");
    const [one, two, three] = [tab.next(), tab.next(), tab.next()];
    expect(isLaterWriteOfSameSession(two, one)).toBe(true);
    expect(isLaterWriteOfSameSession(three, one)).toBe(true);
    expect(isLaterWriteOfSameSession(one, two)).toBe(false);
    expect(isLaterWriteOfSameSession(one, one)).toBe(false);

    const other = createWriteIds("other");
    other.next();
    expect(isLaterWriteOfSameSession(other.next(), one)).toBe(false); // another tab: no order between them
    expect(isLaterWriteOfSameSession("tab.10", "tab.9")).toBe(true); // numbers, not text
  });

  it("claims no order for ids it cannot read", () => {
    for (const odd of [undefined, null, "", "plain", ".5", "tab.", "tab.x", "tab.0", "tab.-1", "tab.1.5x"]) {
      expect(isLaterWriteOfSameSession(odd, "tab.1"), String(odd)).toBe(false);
      expect(isLaterWriteOfSameSession("tab.9", odd), String(odd)).toBe(false);
    }
  });

  it("gives a write made outside any session an id that is later than nothing", () => {
    const id = standaloneWriteId();
    expect(id).toMatch(/\.0$/);
    expect(standaloneWriteId()).not.toBe(id);
    expect(isLaterWriteOfSameSession(id, id)).toBe(false);
    expect(isLaterWriteOfSameSession(`${id.slice(0, -2)}.1`, id)).toBe(false); // `.0` is not a position in a session
  });
});

describe("revision", () => {
  it("reads 0 from records without one and never returns nonsense", () => {
    expect(revisionOf(undefined)).toBe(0);
    expect(revisionOf(null)).toBe(0);
    expect(revisionOf({})).toBe(0);
    expect(revisionOf({ revision: 3 })).toBe(3);
    expect(revisionOf({ revision: 3.9 })).toBe(3);
    for (const odd of ["3", -1, 0, Number.NaN, Number.POSITIVE_INFINITY, null])
      expect(revisionOf({ revision: odd }), String(odd)).toBe(0);
  });
});
