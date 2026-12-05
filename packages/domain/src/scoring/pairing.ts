import type { Comparison } from "./bradley-terry";

export interface PairPhoto {
  id: string;
  sex: "male" | "female";
}

/**
 * Picks the next two photographs to show. Only photographs of the same sex are compared, and the pair
 * that has been compared the fewest times goes first; ties are broken with `random`.
 */
export function nextPair(
  photos: readonly PairPhoto[],
  done: readonly Comparison[],
  random: () => number,
): [string, string] | null {
  const count = new Map<string, number>();
  const key = (a: string, b: string) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);
  for (const c of done) count.set(key(c.winner, c.loser), (count.get(key(c.winner, c.loser)) ?? 0) + 1);

  let best: Array<[string, string]> = [];
  let bestCount = Infinity;
  for (let i = 0; i < photos.length; i++) {
    for (let j = i + 1; j < photos.length; j++) {
      const a = photos[i]!;
      const b = photos[j]!;
      if (a.sex !== b.sex) continue;
      const n = count.get(key(a.id, b.id)) ?? 0;
      if (n < bestCount) {
        bestCount = n;
        best = [];
      }
      if (n === bestCount) best.push([a.id, b.id]);
    }
  }
  if (best.length === 0) return null;
  const pick = best[Math.min(best.length - 1, Math.floor(random() * best.length))]!;
  return random() < 0.5 ? pick : [pick[1], pick[0]];
}
