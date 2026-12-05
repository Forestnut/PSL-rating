import { describe, expect, it } from "vitest";
import { nextPair, type PairPhoto } from "../src/scoring/pairing";

const photo = (id: string, sex: "male" | "female"): PairPhoto => ({ id, sex });

describe("nextPair", () => {
  it("returns two different photos of the same sex", () => {
    const photos = [photo("a", "male"), photo("b", "female"), photo("c", "male"), photo("d", "female")];
    for (let i = 0; i < 20; i++) {
      const pair = nextPair(photos, [], Math.random)!;
      const sexes = pair.map((id) => photos.find((p) => p.id === id)!.sex);
      expect(sexes[0]).toBe(sexes[1]);
      expect(pair[0]).not.toBe(pair[1]);
    }
  });

  it("prefers the pair compared least often", () => {
    const photos = [photo("a", "male"), photo("b", "male"), photo("c", "male")];
    const done = [
      { winner: "a", loser: "b" },
      { winner: "b", loser: "a" },
      { winner: "a", loser: "c" },
    ];
    const pair = nextPair(photos, done, () => 0)!;
    expect([...pair].sort()).toEqual(["b", "c"]);
  });

  it("returns null when no sex has two photos", () => {
    expect(nextPair([photo("a", "male"), photo("b", "female")], [], Math.random)).toBeNull();
    expect(nextPair([], [], Math.random)).toBeNull();
  });
});
