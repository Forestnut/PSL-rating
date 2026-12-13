/**
 * Local-first Glow-Up habit tracker & standardized photo check-in schedule.
 *
 * Stored in its own localStorage key (`facelab.routines.v1`) and initialized to `DEFAULT_HABITS`
 * with empty check-ins during SSR so server-rendered HTML matches initial client hydration before
 * `useRoutineStore.getState().hydrate()` runs inside `useEffect`.
 */
import { create } from "zustand";

export const ROUTINES_KEY = "facelab.routines.v1";
export const DEFAULT_CHECK_IN_INTERVAL_DAYS = 14;
export const MAX_HABIT_TITLE_LENGTH = 64;

const MS_PER_DAY = 86_400_000;

export const HABIT_CATEGORIES = ["skincare", "posture", "sleep", "fitness", "grooming", "custom"] as const;
export type HabitCategory = (typeof HABIT_CATEGORIES)[number];

export const HABIT_CATEGORY_LABELS: Record<HabitCategory, { en: string; pl: string }> = {
  skincare: { en: "Skincare", pl: "Pielęgnacja" },
  posture: { en: "Posture", pl: "Postawa" },
  sleep: { en: "Sleep", pl: "Sen" },
  fitness: { en: "Fitness", pl: "Trening" },
  grooming: { en: "Grooming", pl: "Grooming" },
  custom: { en: "Custom", pl: "Własne" },
};

export interface RoutineHabit {
  id: string;
  category: HabitCategory;
  title: { en: string; pl: string };
  frequency: "daily" | "weekly";
  completedDates: string[];
  custom?: boolean;
}

export interface RoutineStateData {
  habits: RoutineHabit[];
  checkInIntervalDays: number;
}

export interface CheckInStatus {
  overdue: boolean;
  daysRemaining: number;
  dueDateIso: string | null;
}

export const DEFAULT_HABITS: readonly RoutineHabit[] = [
  {
    id: "spf-barrier",
    category: "skincare",
    title: {
      en: "SPF & skincare barrier",
      pl: "SPF 50 i bariera skórna",
    },
    frequency: "daily",
    completedDates: [],
  },
  {
    id: "neck-chin-posture",
    category: "posture",
    title: {
      en: "Neck & chin posture check",
      pl: "Kontrola postawy szyi i brody",
    },
    frequency: "daily",
    completedDates: [],
  },
  {
    id: "sleep-recovery",
    category: "sleep",
    title: {
      en: "Sleep 7.5h+ recovery",
      pl: "Sen 7,5h+ i regeneracja",
    },
    frequency: "daily",
    completedDates: [],
  },
  {
    id: "hydration-sodium",
    category: "skincare",
    title: {
      en: "Hydration & sodium balance",
      pl: "Nawodnienie i balans sodu",
    },
    frequency: "daily",
    completedDates: [],
  },
  {
    id: "strength-posture",
    category: "fitness",
    title: {
      en: "Strength & posture training",
      pl: "Trening siłowy i postawa",
    },
    frequency: "daily",
    completedDates: [],
  },
  {
    id: "hair-brow-grooming",
    category: "grooming",
    title: {
      en: "Hair, brow & beard grooming",
      pl: "Pielęgnacja włosów, brwi i zarostu",
    },
    frequency: "daily",
    completedDates: [],
  },
];

export const isHabitCategory = (value: unknown): value is HabitCategory =>
  typeof value === "string" && (HABIT_CATEGORIES as readonly string[]).includes(value);

const parseIsoDateUtc = (iso: string): number | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [yearStr, monthStr, dayStr] = iso.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const ms = Date.UTC(year, month - 1, day);
  if (!Number.isFinite(ms)) return null;
  const check = new Date(ms);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return null;
  }
  return ms;
};

export const isIsoDate = (value: unknown): value is string =>
  typeof value === "string" && parseIsoDateUtc(value) !== null;

/**
 * Formats a timestamp as a deterministic UTC `YYYY-MM-DD` date string.
 * Falls back to `Date.now()` when `ts` is not a valid finite timestamp.
 */
export function toIsoDate(ts: number): string {
  const safeTs = Number.isFinite(ts) ? ts : Date.now();
  const date = new Date(safeTs);
  if (Number.isNaN(date.getTime())) {
    return toIsoDate(Date.now());
  }
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

const shiftIsoDate = (iso: string, deltaDays: number): string | null => {
  const baseMs = parseIsoDateUtc(iso);
  if (baseMs === null) return null;
  return toIsoDate(baseMs + deltaDays * MS_PER_DAY);
};

/**
 * Computes the current daily completion streak relative to `todayIso` (`YYYY-MM-DD`).
 *
 * Semantics:
 * - If `todayIso` is in `completedDates`, counts consecutive completed days ending on `todayIso`
 *   (e.g. today + yesterday + day before = 3).
 * - If `todayIso` is NOT checked off yet, counts consecutive completed days ending on yesterday
 *   (`todayIso - 1 day`) so an active streak is preserved until the end of the day.
 * - Any dates strictly after `todayIso` or duplicate/malformed entries are ignored.
 * - If neither `todayIso` nor yesterday was completed, returns `0`.
 */
export function computeStreak(completedDates: readonly string[], todayIso: string): number {
  if (parseIsoDateUtc(todayIso) === null) return 0;
  const completed = new Set(completedDates.filter(isIsoDate));
  const yesterdayIso = shiftIsoDate(todayIso, -1);

  let cursor: string | null = null;
  if (completed.has(todayIso)) {
    cursor = todayIso;
  } else if (yesterdayIso && completed.has(yesterdayIso)) {
    cursor = yesterdayIso;
  } else {
    return 0;
  }

  let streak = 0;
  while (cursor && completed.has(cursor)) {
    streak += 1;
    cursor = shiftIsoDate(cursor, -1);
  }
  return streak;
}

/**
 * Computes the integer completion rate (`0`–`100`) of `daily` habit-days checked across the
 * 7-day UTC window ending on `todayIso` (inclusive: `todayIso - 6 days` through `todayIso`).
 * Returns `0` when there are no daily habits or `todayIso` is invalid.
 */
export function weeklyCompletionRate(habits: readonly RoutineHabit[], todayIso: string): number {
  if (parseIsoDateUtc(todayIso) === null) return 0;
  const dailyHabits = habits.filter((habit) => habit.frequency === "daily");
  if (dailyHabits.length === 0) return 0;

  const windowDates = new Set<string>();
  for (let offset = 0; offset < 7; offset += 1) {
    const day = shiftIsoDate(todayIso, -offset);
    if (day) windowDates.add(day);
  }

  let checkedSlots = 0;
  for (const habit of dailyHabits) {
    const uniqueDates = new Set(habit.completedDates.filter(isIsoDate));
    for (const date of uniqueDates) {
      if (windowDates.has(date)) checkedSlots += 1;
    }
  }

  const totalSlots = dailyHabits.length * 7;
  return Math.min(100, Math.max(0, Math.round((checkedSlots / totalSlots) * 100)));
}

const normalizeIntervalDays = (intervalDays: number): number =>
  Number.isFinite(intervalDays) ? Math.max(1, Math.min(90, Math.round(intervalDays))) : DEFAULT_CHECK_IN_INTERVAL_DAYS;

/**
 * Calculates how many days remain until the next standardized photo check-in.
 *
 * When `lastAnalysisTs` is `null` (no analysis recorded yet), returns
 * `{ overdue: false, daysRemaining: 0, dueDateIso: null }` so first-time users receive a
 * baseline invitation rather than an overdue alert.
 * Otherwise compares UTC calendar dates (`dueDateIso` vs `toIsoDate(nowTs)`):
 * - On or before `dueDateIso`: `overdue: false`, `daysRemaining >= 0` (`0` on the due day).
 * - Past `dueDateIso`: `overdue: true`, `daysRemaining: 0`.
 */
export function daysUntilNextCheckIn(
  lastAnalysisTs: number | null,
  intervalDays: number = DEFAULT_CHECK_IN_INTERVAL_DAYS,
  nowTs: number = Date.now(),
): CheckInStatus {
  if (lastAnalysisTs === null || !Number.isFinite(lastAnalysisTs)) {
    return { overdue: false, daysRemaining: 0, dueDateIso: null };
  }

  const safeInterval = normalizeIntervalDays(intervalDays);
  const lastIso = toIsoDate(lastAnalysisTs);
  const dueDateIso = shiftIsoDate(lastIso, safeInterval);
  if (!dueDateIso) {
    return { overdue: false, daysRemaining: 0, dueDateIso: null };
  }

  const todayIso = toIsoDate(nowTs);
  const dueMs = parseIsoDateUtc(dueDateIso);
  const todayMs = parseIsoDateUtc(todayIso);
  if (dueMs === null || todayMs === null) {
    return { overdue: false, daysRemaining: 0, dueDateIso };
  }

  const diffDays = Math.round((dueMs - todayMs) / MS_PER_DAY);
  if (diffDays < 0) {
    return { overdue: true, daysRemaining: 0, dueDateIso };
  }
  return { overdue: false, daysRemaining: diffDays, dueDateIso };
}

/**
 * Immutably toggles `dateIso` in `habit.completedDates` for the matching `habitId`.
 */
export function toggleHabitDate(habits: readonly RoutineHabit[], habitId: string, dateIso: string): RoutineHabit[] {
  if (!isIsoDate(dateIso)) return habits.map((habit) => ({ ...habit, completedDates: [...habit.completedDates] }));

  return habits.map((habit) => {
    if (habit.id !== habitId) return habit;
    const exists = habit.completedDates.includes(dateIso);
    const nextDates = exists
      ? habit.completedDates.filter((d) => d !== dateIso)
      : Array.from(new Set([...habit.completedDates.filter(isIsoDate), dateIso])).sort();
    return { ...habit, completedDates: nextDates };
  });
}

const stripControlChars = (value: string): string =>
  Array.from(value)
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .join("");

/**
 * Validates and appends a new custom daily habit without mutating the input array.
 * Rejects empty titles and titles longer than `MAX_HABIT_TITLE_LENGTH` (`64`) characters after trimming.
 */
export function addCustomHabit(
  habits: readonly RoutineHabit[],
  title: string,
  category: HabitCategory = "custom",
): RoutineHabit[] {
  const cleaned = stripControlChars(title).replace(/\s+/g, " ").trim();
  if (cleaned.length === 0 || cleaned.length > MAX_HABIT_TITLE_LENGTH) {
    return [...habits];
  }

  const safeCategory: HabitCategory = isHabitCategory(category) ? category : "custom";
  const baseSlug =
    cleaned
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 24) || "habit";
  const existingIds = new Set(habits.map((h) => h.id));
  let id = `custom-${baseSlug}`;
  let suffix = 2;
  while (existingIds.has(id)) {
    id = `custom-${baseSlug}-${suffix}`;
    suffix += 1;
  }

  const nextHabit: RoutineHabit = {
    id,
    category: safeCategory,
    title: { en: cleaned, pl: cleaned },
    frequency: "daily",
    completedDates: [],
    custom: true,
  };
  return [...habits, nextHabit];
}

/**
 * Immutably removes the habit matching `habitId` from `habits`.
 */
export function removeHabit(habits: readonly RoutineHabit[], habitId: string): RoutineHabit[] {
  return habits.filter((habit) => habit.id !== habitId);
}

const cloneHabit = (habit: RoutineHabit): RoutineHabit => ({
  id: habit.id,
  category: habit.category,
  title: { en: habit.title.en, pl: habit.title.pl },
  frequency: habit.frequency,
  completedDates: [...habit.completedDates],
  ...(habit.custom ? { custom: true } : {}),
});

export const defaultRoutineState = (): RoutineStateData => ({
  habits: DEFAULT_HABITS.map(cloneHabit),
  checkInIntervalDays: DEFAULT_CHECK_IN_INTERVAL_DAYS,
});

const sanitizeStoredHabit = (raw: unknown): RoutineHabit | null => {
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as Partial<RoutineHabit>;
  if (typeof candidate.id !== "string" || candidate.id.trim().length === 0) return null;
  if (!candidate.title || typeof candidate.title !== "object") return null;
  const en = typeof candidate.title.en === "string" ? candidate.title.en.trim() : "";
  const pl = typeof candidate.title.pl === "string" ? candidate.title.pl.trim() : en;
  if (!en) return null;

  const category: HabitCategory = isHabitCategory(candidate.category) ? candidate.category : "custom";
  const frequency: "daily" | "weekly" = candidate.frequency === "weekly" ? "weekly" : "daily";
  const completedDates = Array.isArray(candidate.completedDates)
    ? Array.from(new Set(candidate.completedDates.filter(isIsoDate))).sort()
    : [];

  return {
    id: candidate.id,
    category,
    title: { en, pl: pl || en },
    frequency,
    completedDates,
    ...(candidate.custom ? { custom: true } : {}),
  };
};

type ReadStore = Pick<Storage, "getItem">;
type WriteStore = Pick<Storage, "setItem">;
type FullStore = ReadStore & WriteStore;

const storage = (): FullStore | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

export function readRoutines(store: ReadStore | null = storage()): RoutineStateData {
  const fallback = defaultRoutineState();
  try {
    const raw = store?.getItem(ROUTINES_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<RoutineStateData>;
    if (!parsed || typeof parsed !== "object") return fallback;

    const parsedHabits = Array.isArray(parsed.habits)
      ? parsed.habits.map(sanitizeStoredHabit).filter((item): item is RoutineHabit => item !== null)
      : null;

    const habits =
      parsedHabits && (parsedHabits.length > 0 || (Array.isArray(parsed.habits) && parsed.habits.length === 0))
        ? parsedHabits
        : fallback.habits;

    const checkInIntervalDays =
      typeof parsed.checkInIntervalDays === "number"
        ? normalizeIntervalDays(parsed.checkInIntervalDays)
        : DEFAULT_CHECK_IN_INTERVAL_DAYS;

    return { habits, checkInIntervalDays };
  } catch {
    return fallback;
  }
}

export function saveRoutines(data: RoutineStateData, store: WriteStore | null = storage()): void {
  try {
    const payload: RoutineStateData = {
      habits: data.habits.map(cloneHabit),
      checkInIntervalDays: normalizeIntervalDays(data.checkInIntervalDays),
    };
    store?.setItem(ROUTINES_KEY, JSON.stringify(payload));
  } catch {
    // Private mode or full quota: keep state in memory for the current session.
  }
}

export interface RoutineStoreState extends RoutineStateData {
  hydrated: boolean;
  hydrate: () => void;
  toggleToday: (habitId: string, dateIso?: string) => void;
  addHabit: (title: string, category?: HabitCategory) => void;
  removeHabit: (habitId: string) => void;
  setIntervalDays: (days: number) => void;
  resetDefaults: () => void;
}

export const useRoutineStore = create<RoutineStoreState>((set, get) => ({
  ...defaultRoutineState(),
  hydrated: false,
  hydrate: () => {
    if (get().hydrated) return;
    const next = readRoutines();
    set({
      habits: next.habits,
      checkInIntervalDays: next.checkInIntervalDays,
      hydrated: true,
    });
  },
  toggleToday: (habitId, dateIso = toIsoDate(Date.now())) => {
    const current = get();
    const nextData: RoutineStateData = {
      habits: toggleHabitDate(current.habits, habitId, dateIso),
      checkInIntervalDays: current.checkInIntervalDays,
    };
    saveRoutines(nextData);
    set({ ...nextData, hydrated: true });
  },
  addHabit: (title, category = "custom") => {
    const current = get();
    const nextHabits = addCustomHabit(current.habits, title, category);
    if (nextHabits.length === current.habits.length) return;
    const nextData: RoutineStateData = {
      habits: nextHabits,
      checkInIntervalDays: current.checkInIntervalDays,
    };
    saveRoutines(nextData);
    set({ ...nextData, hydrated: true });
  },
  removeHabit: (habitId) => {
    const current = get();
    const nextHabits = removeHabit(current.habits, habitId);
    if (nextHabits.length === current.habits.length) return;
    const nextData: RoutineStateData = {
      habits: nextHabits,
      checkInIntervalDays: current.checkInIntervalDays,
    };
    saveRoutines(nextData);
    set({ ...nextData, hydrated: true });
  },
  setIntervalDays: (days) => {
    const current = get();
    const nextData: RoutineStateData = {
      habits: current.habits,
      checkInIntervalDays: normalizeIntervalDays(days),
    };
    saveRoutines(nextData);
    set({ ...nextData, hydrated: true });
  },
  resetDefaults: () => {
    const nextData = defaultRoutineState();
    saveRoutines(nextData);
    set({ ...nextData, hydrated: true });
  },
}));
