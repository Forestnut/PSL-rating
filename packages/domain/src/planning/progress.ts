/**
 * Following a plan over time.
 *
 * A person marks the areas they are working on (`PlanProgress`); snapshots of the analysis taken
 * before and after say what the score did. The two are shown side by side and nothing more: a score
 * that moves after someone starts an area is not evidence that the area moved it. A new photograph,
 * a different light or a different head angle moves scores too, and the summary says so.
 *
 * Pure and deterministic. Storage is the caller's business.
 */
import type { AreaId } from "./levers";
import { AREAS } from "./levers";

export const PROGRESS_VERSION = 1;

export interface ProgressEntry {
  /** Epoch ms when the person started working on the area. */
  startedAt: number;
  note?: string;
}

export interface PlanProgress {
  version: typeof PROGRESS_VERSION;
  actions: Partial<Record<AreaId, ProgressEntry>>;
}

export const emptyProgress = (): PlanProgress => ({ version: PROGRESS_VERSION, actions: {} });

const isAreaId = (id: string): id is AreaId => id in AREAS;

/** Reads what storage returned, dropping anything that is not a valid entry; never throws. */
export const parseProgress = (value: unknown): PlanProgress => {
  const out = emptyProgress();
  if (!value || typeof value !== "object") return out;
  const actions = (value as { actions?: unknown }).actions;
  if (!actions || typeof actions !== "object") return out;
  for (const [id, entry] of Object.entries(actions as Record<string, unknown>)) {
    if (!isAreaId(id) || !entry || typeof entry !== "object") continue;
    const { startedAt, note } = entry as { startedAt?: unknown; note?: unknown };
    if (typeof startedAt !== "number" || !Number.isFinite(startedAt)) continue;
    out.actions[id] = {
      startedAt,
      ...(typeof note === "string" && note.trim() ? { note: note.trim().slice(0, 280) } : {}),
    };
  }
  return out;
};

export const startArea = (progress: PlanProgress, id: AreaId, now: number, note?: string): PlanProgress => ({
  ...progress,
  actions: {
    ...progress.actions,
    [id]: { startedAt: progress.actions[id]?.startedAt ?? now, ...(note ? { note } : {}) },
  },
});

export const stopArea = (progress: PlanProgress, id: AreaId): PlanProgress => {
  const { [id]: _removed, ...rest } = progress.actions;
  return { ...progress, actions: rest };
};

/** What the score history needs from a snapshot. */
export interface ScorePoint {
  at: number;
  /** Profile and version the score was made with: scores of different ones are not comparable. */
  profileKey: string;
  display: number | null;
}

export interface ProgressSummary {
  /** Areas being worked on, oldest first, with whole days since the start. */
  active: { id: AreaId; title: string; startedAt: number; days: number; note?: string }[];
  /** The last score before the earliest start and the newest score after it, when both exist and are comparable. */
  before: ScorePoint | null;
  after: ScorePoint | null;
  /** After minus before, on the shared display scale. `null` when there is nothing comparable to say. */
  delta: number | null;
  /** Scores from the earliest start on, oldest first: what a small chart draws. */
  series: ScorePoint[];
  /** Why there is no comparison yet, in a sentence a person can act on. */
  hint: string | null;
}

const DAY = 86_400_000;

export const summariseProgress = (
  progress: PlanProgress,
  points: readonly ScorePoint[],
  now: number,
): ProgressSummary => {
  const active = (Object.entries(progress.actions) as [AreaId, ProgressEntry][])
    .filter(([id]) => isAreaId(id))
    .map(([id, e]) => ({
      id,
      title: AREAS[id].title,
      startedAt: e.startedAt,
      days: Math.max(0, Math.floor((now - e.startedAt) / DAY)),
      ...(e.note ? { note: e.note } : {}),
    }))
    .sort((a, b) => a.startedAt - b.startedAt);

  const empty = { before: null, after: null, delta: null, series: [] as ScorePoint[] };
  if (active.length === 0) return { active, ...empty, hint: "Pick an area to work on to start following it." };

  const start = active[0].startedAt;
  const scored = [...points].filter((p) => p.display !== null).sort((a, b) => a.at - b.at);
  const before = [...scored].reverse().find((p) => p.at <= start) ?? null;
  if (!before) {
    return {
      active,
      ...empty,
      hint: "No score from before you started. Take a snapshot now, then another after a few weeks.",
    };
  }
  const comparable = scored.filter((p) => p.at >= before.at && p.profileKey === before.profileKey);
  const after = comparable.filter((p) => p.at > start).at(-1) ?? null;
  const series = comparable;
  if (!after) {
    return {
      active,
      before,
      after: null,
      delta: null,
      series,
      hint: "No newer snapshot yet. Take one after a new photograph.",
    };
  }
  return { active, before, after, delta: after.display! - before.display!, series, hint: null };
};

export const PROGRESS_CAVEAT =
  "A change in score after you started an area is not proof that the area caused it. A new photograph, light or head angle moves the score too.";
