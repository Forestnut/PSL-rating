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
  const wins: Record<string, number> = {};
  const games = new Map<string, number>(); // "a|b" -> number of comparisons between a and b
  for (const i of items) wins[i] = PRIOR;
  for (const c of valid) {
    wins[c.winner] += 1;
    const key = c.winner < c.loser ? `${c.winner}|${c.loser}` : `${c.loser}|${c.winner}`;
    games.set(key, (games.get(key) ?? 0) + 1);
  }

  // Minorisation–maximisation updates on the positive scale p_i = exp(s_i).
  let p: Record<string, number> = Object.fromEntries(items.map((i) => [i, 1]));
  for (let step = 0; step < iterations; step++) {
    const denom: Record<string, number> = Object.fromEntries(items.map((i) => [i, (2 * PRIOR) / (p[i]! + 1)]));
    for (const [key, n] of games) {
      const [a, b] = key.split("|") as [string, string];
      const d = n / (p[a]! + p[b]!);
      denom[a]! += d;
      denom[b]! += d;
    }
    const next: Record<string, number> = {};
    let drift = 0;
    for (const i of items) {
      next[i] = wins[i]! / denom[i]!;
      drift = Math.max(drift, Math.abs(Math.log(next[i]!) - Math.log(p[i]!)));
    }
    p = next;
    if (drift < 1e-10) break;
  }

  const logs = items.map((i) => Math.log(p[i]!));
  const mean = logs.reduce((s, x) => s + x, 0) / logs.length;
  return {
    strength: Object.fromEntries(items.map((i, k) => [i, logs[k]! - mean])),
    comparisons: valid.length,
  };
}
