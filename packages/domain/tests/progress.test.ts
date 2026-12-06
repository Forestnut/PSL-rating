import { describe, expect, it } from "vitest";
import {
  emptyProgress,
  parseProgress,
  startArea,
  stopArea,
  summariseProgress,
  type ScorePoint,
} from "../src/planning/progress";

const D = 86_400_000;
const p = (day: number, display: number | null, profileKey = "psl@1"): ScorePoint => ({
  at: day * D,
  display,
  profileKey,
});

describe("progress storage", () => {
  it("starts an area once and keeps the first start", () => {
    const a = startArea(emptyProgress(), "brows", 10 * D);
    const b = startArea(a, "brows", 20 * D, "shaping");
    expect(b.actions.brows).toEqual({ startedAt: 10 * D, note: "shaping" });
    expect(stopArea(b, "brows").actions).toEqual({});
  });
  it("reads storage defensively", () => {
    expect(parseProgress(undefined)).toEqual(emptyProgress());
    expect(parseProgress("x")).toEqual(emptyProgress());
    const parsed = parseProgress({
      actions: { brows: { startedAt: 5, note: "  hi  " }, nope: { startedAt: 1 }, posture: { startedAt: "x" } },
    });
    expect(parsed.actions).toEqual({ brows: { startedAt: 5, note: "hi" } });
  });
});

describe("progress summary", () => {
  const progress = startArea(emptyProgress(), "brows", 10 * D);
  it("says what to do when nothing is followed or nothing is scored", () => {
    expect(summariseProgress(emptyProgress(), [], 0).hint).toMatch(/Pick an area/);
    expect(summariseProgress(progress, [p(20, 6)], 30 * D).hint).toMatch(/before you started/);
    expect(summariseProgress(progress, [p(5, 6)], 30 * D).hint).toMatch(/No newer snapshot/);
  });
  it("compares the last score before the start with the newest after it", () => {
    const s = summariseProgress(progress, [p(1, 5), p(8, 6), p(15, 6.5), p(40, 7.25)], 45 * D);
    expect(s.before?.display).toBe(6);
    expect(s.after?.display).toBe(7.25);
    expect(s.delta).toBeCloseTo(1.25);
    expect(s.series.map((x) => x.display)).toEqual([6, 6.5, 7.25]);
    expect(s.active[0].days).toBe(35);
  });
  it("does not compare scores made with a different profile", () => {
    const s = summariseProgress(progress, [p(8, 6), p(40, 70, "other@2")], 45 * D);
    expect(s.delta).toBeNull();
    expect(s.hint).toMatch(/No newer snapshot/);
  });
  it("ignores snapshots without a score", () => {
    const s = summariseProgress(progress, [p(8, null), p(9, 6), p(40, 7)], 45 * D);
    expect(s.before?.display).toBe(6);
  });
});
