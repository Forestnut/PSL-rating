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

  it("handles item ids that contain the old pair delimiter", () => {
    const fit = fitBradleyTerry([
      { winner: "a|b", loser: "c" },
      { winner: "a|b", loser: "c" },
      { winner: "a", loser: "b" },
      { winner: "b", loser: "a" },
    ]);
    for (const v of Object.values(fit.strength)) expect(Number.isFinite(v)).toBe(true);
    expect(Object.keys(fit.strength).sort()).toEqual(["a", "a|b", "b", "c"]);
    expect(fit.strength["a|b"]).toBeGreaterThan(fit.strength["c"]!);
  });

  it("gives the same strengths whatever the ids look like", () => {
    const pairs: Array<[string, string]> = [
      ["a|b", "c"],
      ["a|b", "c"],
      ["c", "a|b"],
      ["a", "b"],
      ["b", "a"],
      ["a", "c"],
    ];
    const rename: Record<string, string> = { "a|b": "x", c: "y", a: "z", b: "w" };
    const odd = fitBradleyTerry(pairs.map(([winner, loser]) => ({ winner, loser })));
    const plain = fitBradleyTerry(pairs.map(([winner, loser]) => ({ winner: rename[winner]!, loser: rename[loser]! })));
    for (const [id, v] of Object.entries(odd.strength)) expect(v).toBeCloseTo(plain.strength[rename[id]!]!, 8);
  });
});
