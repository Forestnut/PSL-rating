/**
 * Bradley–Terry strengths from pairwise "who looks better" choices.
 * P(i beats j) = 1 / (1 + exp(-(s_i - s_j))). Strengths are log-odds, centred on 0.
 * A weak ridge pull towards 0 (a pseudo-win and pseudo-loss against an average opponent) keeps the
 * answer finite when an item never loses or never wins.
 */
export interface Comparison {
  winner: string;
  loser: string;
}

export interface BradleyTerryFit {
  strength: Record<string, number>;
  comparisons: number;
}

const PRIOR = 0.5;

export function fitBradleyTerry(comparisons: readonly Comparison[], iterations = 500): BradleyTerryFit {
  const valid = comparisons.filter((c) => c.winner !== c.loser);
  if (valid.length === 0) return { strength: {}, comparisons: 0 };

  const items = [...new Set(valid.flatMap((c) => [c.winner, c.loser]))];
  const index = new Map(items.map((id, k) => [id, k] as const));
  const n = items.length;
  const wins: number[] = items.map(() => PRIOR);
  // Comparisons per unordered pair of item numbers (numbers, not ids, so no id can collide).
  const games = new Map<number, number>();
  for (const c of valid) {
    const w = index.get(c.winner)!;
    const l = index.get(c.loser)!;
    wins[w]! += 1;
    const key = Math.min(w, l) * n + Math.max(w, l);
    games.set(key, (games.get(key) ?? 0) + 1);
  }

  // Minorisation–maximisation updates on the positive scale p_i = exp(s_i).
  let p: number[] = items.map(() => 1);
  for (let step = 0; step < iterations; step++) {
    const denom = p.map((x) => (2 * PRIOR) / (x + 1));
    for (const [key, count] of games) {
      const a = Math.floor(key / n);
      const b = key % n;
      const d = count / (p[a]! + p[b]!);
      denom[a]! += d;
      denom[b]! += d;
    }
    let drift = 0;
    const next = p.map((x, i) => {
      const value = wins[i]! / denom[i]!;
      drift = Math.max(drift, Math.abs(Math.log(value) - Math.log(x)));
      return value;
    });
    p = next;
    if (drift < 1e-10) break;
  }

  const logs = p.map((x) => Math.log(x));
  const mean = logs.reduce((s, x) => s + x, 0) / logs.length;
  return {
    strength: Object.fromEntries(items.map((i, k) => [i, logs[k]! - mean])),
    comparisons: valid.length,
  };
}
