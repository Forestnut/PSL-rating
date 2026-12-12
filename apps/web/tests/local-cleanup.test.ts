import { describe, expect, it } from "vitest";
import { staleAnalyses, surplusSnapshots } from "../src/lib/localCleanup";

const DAY = 24 * 60 * 60 * 1000;

describe("local clean-up choices", () => {
  it("lists only analyses untouched for longer than the window, oldest first", () => {
    const now = 1_000 * DAY;
    const library = [
      { id: "new", updatedAt: now - 10 * DAY },
      { id: "older", updatedAt: now - 200 * DAY },
      { id: "old", updatedAt: now - 100 * DAY },
    ];
    expect(staleAnalyses(library, 90, now).map((a) => a.id)).toEqual(["older", "old"]);
    expect(staleAnalyses(library, 365, now)).toEqual([]);
  });

  it("counts snapshots beyond the ones kept", () => {
    const snaps = (n: number) => ({ snapshots: Array.from({ length: n }) as never[] });
    expect(surplusSnapshots([snaps(2), snaps(5), snaps(12), snaps(40)], 5)).toBe(7 + 35);
  });
});
