import { describe, expect, it } from "vitest";
import { fitBradleyTerry } from "../src/scoring/bradley-terry";

describe("fitBradleyTerry", () => {
  it("ranks items by how often they win", () => {
    const wins = [
      ...Array(8).fill(["a", "b"]),
      ...Array(2).fill(["b", "a"]),
      ...Array(8).fill(["b", "c"]),
      ...Array(2).fill(["c", "b"]),
      ...Array(9).fill(["a", "c"]),
      ...Array(1).fill(["c", "a"]),
    ] as Array<[string, string]>;
    const fit = fitBradleyTerry(wins.map(([winner, loser]) => ({ winner, loser })));
    expect(fit.strength.a).toBeGreaterThan(fit.strength.b);
    expect(fit.strength.b).toBeGreaterThan(fit.strength.c);
    expect(Object.values(fit.strength).reduce((s, x) => s + x, 0)).toBeCloseTo(0, 6); // centred
    expect(fit.comparisons).toBe(30);
  });

  it("stays finite when one item never loses", () => {
    const fit = fitBradleyTerry([
      { winner: "a", loser: "b" },
      { winner: "a", loser: "b" },
      { winner: "a", loser: "c" },
    ]);
    for (const v of Object.values(fit.strength)) expect(Number.isFinite(v)).toBe(true);
    expect(fit.strength.a).toBeGreaterThan(fit.strength.b);
  });

  it("gives equal strength to evenly matched items and ignores self-comparisons", () => {
    const fit = fitBradleyTerry([
      { winner: "a", loser: "b" },
      { winner: "b", loser: "a" },
      { winner: "a", loser: "a" },
    ]);
    expect(fit.strength.a).toBeCloseTo(fit.strength.b, 6);
    expect(fit.comparisons).toBe(2);
  });

  it("returns nothing for no comparisons", () => {
    expect(fitBradleyTerry([])).toEqual({ strength: {}, comparisons: 0 });
  });
});
