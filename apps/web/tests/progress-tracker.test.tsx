import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import * as React from "react";
import { MemoryRouter } from "react-router";
import { computeAnalysis, createSnapshot } from "@facelab/domain/analysis/compute";
import { emptyAnalysis, type Analysis } from "@facelab/domain/analysis/types";
import { BUILT_IN_PROFILES, cloneProfile } from "@facelab/domain/scoring/profiles";
import { frontSet, sideSet } from "@facelab/domain/testing/fixtures";

const mockState = vi.hoisted(() => ({
  library: [] as Analysis[],
}));

vi.mock("@/store/analysis", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/store/analysis")>();
  return {
    ...actual,
    useAnalysisLibrary: () => mockState.library,
  };
});

import {
  DEFAULT_CHECK_IN_INTERVAL_DAYS,
  DEFAULT_HABITS,
  MAX_HABIT_TITLE_LENGTH,
  ROUTINES_KEY,
  addCustomHabit,
  computeStreak,
  daysUntilNextCheckIn,
  readRoutines,
  removeHabit,
  saveRoutines,
  toIsoDate,
  toggleHabitDate,
  useRoutineStore,
  weeklyCompletionRate,
  type RoutineHabit,
} from "@/lib/routines";
import ProgressPage from "@/pages/Progress";

const normalizeHtml = (html: string): string =>
  html
    .replace(/<!--.*?-->/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'");

const memoryStorage = () => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
};

const buildScoredAnalysis = (id: string, name: string, createdAt: number, jawScale = 1): Analysis => {
  const front = frontSet();
  front.points["gonion.l"] = { ...front.points["gonion.l"], x: 640 + Math.round(12 * jawScale) };
  front.points["gonion.r"] = { ...front.points["gonion.r"], x: 360 - Math.round(12 * jawScale) };

  const analysis = emptyAnalysis(id, cloneProfile(BUILT_IN_PROFILES[0]));
  analysis.name = name;
  analysis.createdAt = createdAt;
  analysis.updatedAt = createdAt;
  analysis.status = "ready";
  analysis.images = [
    {
      id: `${id}-front`,
      blobId: `${id}-blob-front`,
      role: "front",
      width: 1000,
      height: 1200,
      mimeType: "image/jpeg",
      sizeBytes: 2048,
      addedAt: createdAt,
      transform: { rotation: 0 },
    },
    {
      id: `${id}-side`,
      blobId: `${id}-blob-side`,
      role: "side",
      width: 1000,
      height: 1200,
      mimeType: "image/jpeg",
      sizeBytes: 2048,
      addedAt: createdAt + 1000,
      transform: { rotation: 0 },
    },
  ];
  analysis.landmarkSets = { front, side: sideSet() };

  const snap = { ...createSnapshot(analysis, computeAnalysis(analysis)), createdAt };
  analysis.snapshots = [snap];
  analysis.snapshot = snap;
  return analysis;
};

describe("routines pure helpers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    mockState.library = [];
    useRoutineStore.getState().resetDefaults();
  });

  it("formats UTC timestamps deterministically with toIsoDate", () => {
    expect(toIsoDate(Date.UTC(2026, 0, 5, 0, 0, 0))).toBe("2026-01-05");
    expect(toIsoDate(Date.UTC(2026, 11, 13, 23, 59, 59))).toBe("2026-12-13");
  });

  it("computes consecutive daily streaks ending on todayIso or yesterday when today is not checked yet", () => {
    const today = "2026-12-13";
    expect(computeStreak([], today)).toBe(0);
    expect(computeStreak(["2026-12-13"], today)).toBe(1);
    expect(computeStreak(["2026-12-11", "2026-12-12", "2026-12-13"], today)).toBe(3);

    // Ongoing streak preserved through yesterday if today isn't checked yet
    expect(computeStreak(["2026-12-12"], today)).toBe(1);
    expect(computeStreak(["2026-12-10", "2026-12-11", "2026-12-12"], today)).toBe(3);

    // Gaps, duplicates, future dates, and invalid dates
    expect(computeStreak(["2026-12-10", "2026-12-13"], today)).toBe(1);
    expect(computeStreak(["2026-12-11"], today)).toBe(0);
    expect(computeStreak(["2026-12-12", "2026-12-12", "2026-12-13", "2026-12-14"], today)).toBe(2);
    expect(computeStreak(["2026-12-13"], "not-a-date")).toBe(0);
  });

  it("computes 7-day weeklyCompletionRate as a 0–100 integer over daily habits", () => {
    const today = "2026-12-13";
    expect(weeklyCompletionRate([], today)).toBe(0);

    const habitA: RoutineHabit = {
      id: "a",
      category: "skincare",
      title: { en: "A", pl: "A" },
      frequency: "daily",
      completedDates: [
        "2026-12-06", // outside 7-day window (8 days ago)
        "2026-12-07",
        "2026-12-08",
        "2026-12-09",
        "2026-12-10",
        "2026-12-11",
        "2026-12-12",
        "2026-12-13",
        "2026-12-13", // duplicate
      ],
    };
    const habitB: RoutineHabit = {
      id: "b",
      category: "sleep",
      title: { en: "B", pl: "B" },
      frequency: "daily",
      completedDates: [],
    };
    const weeklyOnly: RoutineHabit = {
      id: "w",
      category: "grooming",
      title: { en: "W", pl: "W" },
      frequency: "weekly",
      completedDates: ["2026-12-13"],
    };

    expect(weeklyCompletionRate([habitA], today)).toBe(100);
    expect(weeklyCompletionRate([habitA, habitB], today)).toBe(50);
    expect(weeklyCompletionRate([habitA, habitB, weeklyOnly], today)).toBe(50);
    expect(weeklyCompletionRate([weeklyOnly], today)).toBe(0);
  });

  it("computes daysUntilNextCheckIn accurately for baseline, countdown, due-today, and overdue states", () => {
    expect(daysUntilNextCheckIn(null)).toEqual({
      overdue: false,
      daysRemaining: 0,
      dueDateIso: null,
    });

    const lastTs = Date.UTC(2026, 11, 1, 10, 0, 0); // 2026-12-01
    expect(daysUntilNextCheckIn(lastTs, 14, Date.UTC(2026, 11, 1, 20, 0, 0))).toEqual({
      overdue: false,
      daysRemaining: 14,
      dueDateIso: "2026-12-15",
    });

    expect(daysUntilNextCheckIn(lastTs, 14, Date.UTC(2026, 11, 10, 12, 0, 0))).toEqual({
      overdue: false,
      daysRemaining: 5,
      dueDateIso: "2026-12-15",
    });

    expect(daysUntilNextCheckIn(lastTs, 14, Date.UTC(2026, 11, 15, 18, 0, 0))).toEqual({
      overdue: false,
      daysRemaining: 0,
      dueDateIso: "2026-12-15",
    });

    expect(daysUntilNextCheckIn(lastTs, 14, Date.UTC(2026, 11, 16, 8, 0, 0))).toEqual({
      overdue: true,
      daysRemaining: 0,
      dueDateIso: "2026-12-15",
    });

    expect(daysUntilNextCheckIn(lastTs, 7, Date.UTC(2026, 11, 5, 0, 0, 0))).toEqual({
      overdue: false,
      daysRemaining: 3,
      dueDateIso: "2026-12-08",
    });
  });

  it("toggles, adds, and removes habits immutably with title validation", () => {
    expect(DEFAULT_HABITS).toHaveLength(6);

    const snapshotBefore = structuredClone(DEFAULT_HABITS);
    const toggledOn = toggleHabitDate(DEFAULT_HABITS, "spf-barrier", "2026-12-13");
    expect(DEFAULT_HABITS).toEqual(snapshotBefore);
    expect(toggledOn.find((h) => h.id === "spf-barrier")?.completedDates).toEqual(["2026-12-13"]);

    const toggledOff = toggleHabitDate(toggledOn, "spf-barrier", "2026-12-13");
    expect(toggledOff.find((h) => h.id === "spf-barrier")?.completedDates).toEqual([]);

    // Empty and over-limit (>64 chars) titles are rejected without mutating input
    expect(addCustomHabit(DEFAULT_HABITS, "   ", "custom")).toHaveLength(6);
    expect(addCustomHabit(DEFAULT_HABITS, "x".repeat(MAX_HABIT_TITLE_LENGTH + 1), "custom")).toHaveLength(6);

    const added = addCustomHabit(DEFAULT_HABITS, "  Retinoid   3x weekly  ", "skincare");
    expect(added).toHaveLength(7);
    const customHabit = added[6]!;
    expect(customHabit.custom).toBe(true);
    expect(customHabit.category).toBe("skincare");
    expect(customHabit.title).toEqual({ en: "Retinoid 3x weekly", pl: "Retinoid 3x weekly" });
    expect(DEFAULT_HABITS).toHaveLength(6);

    const removed = removeHabit(added, customHabit.id);
    expect(removed).toHaveLength(6);
    expect(removeHabit(removed, "does-not-exist")).toHaveLength(6);
  });

  it("persists and recovers routine state safely via readRoutines, saveRoutines, and useRoutineStore", () => {
    expect(useRoutineStore.getInitialState().hydrated).toBe(false);
    expect(useRoutineStore.getInitialState().habits).toHaveLength(6);
    expect(useRoutineStore.getInitialState().checkInIntervalDays).toBe(DEFAULT_CHECK_IN_INTERVAL_DAYS);

    const store = memoryStorage();
    expect(readRoutines(store).habits).toHaveLength(6);

    store.setItem(ROUTINES_KEY, "{broken json");
    expect(readRoutines(store).habits).toHaveLength(6);

    const updated = toggleHabitDate(DEFAULT_HABITS, "sleep-recovery", "2026-12-13");
    saveRoutines({ habits: updated, checkInIntervalDays: 21 }, store);
    const loaded = readRoutines(store);
    expect(loaded.checkInIntervalDays).toBe(21);
    expect(loaded.habits.find((h) => h.id === "sleep-recovery")?.completedDates).toEqual(["2026-12-13"]);

    const brokenStore = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("quota");
      },
    };
    expect(readRoutines(brokenStore).habits).toHaveLength(6);
    expect(() => saveRoutines(loaded, brokenStore)).not.toThrow();

    vi.stubGlobal("localStorage", store);
    useRoutineStore.getState().toggleToday("spf-barrier", "2026-12-13");
    useRoutineStore.getState().addHabit("Jaw mobility", "posture");
    expect(useRoutineStore.getState().habits).toHaveLength(7);
    expect(useRoutineStore.getState().habits.find((h) => h.id === "spf-barrier")?.completedDates).toContain(
      "2026-12-13",
    );
  });
});

const buildSnapshotWithOffset = (snapshotId: string, createdAt: number, jawOffset: number) => {
  const front = frontSet();
  front.points["gonion.l"] = { ...front.points["gonion.l"], x: 640 + jawOffset };
  front.points["gonion.r"] = { ...front.points["gonion.r"], x: 360 - jawOffset };

  const temp = emptyAnalysis("tmp", cloneProfile(BUILT_IN_PROFILES[0]));
  temp.images = [
    {
      id: "tmp-front",
      blobId: "tmp-blob-front",
      role: "front",
      width: 1000,
      height: 1200,
      mimeType: "image/jpeg",
      sizeBytes: 2048,
      addedAt: createdAt,
      transform: { rotation: 0 },
    },
    {
      id: "tmp-side",
      blobId: "tmp-blob-side",
      role: "side",
      width: 1000,
      height: 1200,
      mimeType: "image/jpeg",
      sizeBytes: 2048,
      addedAt: createdAt + 1000,
      transform: { rotation: 0 },
    },
  ];
  temp.landmarkSets = { front, side: sideSet() };
  return { ...createSnapshot(temp, computeAnalysis(temp)), id: snapshotId, createdAt };
};

describe("ProgressPage SSR", () => {
  afterEach(() => {
    mockState.library = [];
  });

  it("renders checkin, starter trajectory, and all 6 default habits cleanly when library is empty", () => {
    mockState.library = [];
    const html = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/progress"]}>
          <ProgressPage todayIso="2026-12-13" nowTs={Date.UTC(2026, 11, 13, 12, 0, 0)} />
        </MemoryRouter>,
      ),
    );

    expect(html).toContain('data-testid="progress-checkin"');
    expect(html).toContain('data-testid="checkin-countdown-ring"');
    expect(html).toContain('data-testid="progress-trajectory"');
    expect(html).toContain('data-testid="progress-habits"');
    expect(html).toContain('data-testid="progress-scan-timeline"');
    expect(html).toContain("Baseline needed");
    expect(html).toContain('href="/new"');
    expect(html).toContain('href="/guides#photo-protocol"');
    expect(html).toContain('href="/compare"');

    for (const habit of DEFAULT_HABITS) {
      expect(html).toContain(habit.title.en);
    }
    expect(html).toContain("Add custom habit");
  });

  it("renders TrendChart trajectory and overdue check-in status when >= 2 scored analyses exist", () => {
    const first = buildScoredAnalysis("a1", "Baseline Dec 1", Date.UTC(2026, 11, 1, 12, 0, 0), 0.8);
    const second = buildScoredAnalysis("a2", "Check-in Dec 16", Date.UTC(2026, 11, 16, 12, 0, 0), 1.1);
    mockState.library = [second, first];

    // Check 20 days after the newest analysis (overdue on 14-day schedule)
    const html = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/progress"]}>
          <ProgressPage todayIso="2027-01-05" nowTs={Date.UTC(2027, 0, 5, 12, 0, 0)} />
        </MemoryRouter>,
      ),
    );

    expect(html).toContain('data-testid="progress-checkin"');
    expect(html).toContain("Overdue");
    expect(html).toContain('data-testid="progress-trajectory"');
    expect(html).toContain('data-testid="trend-chart"');
    expect(html).toContain("Baseline Dec 1");
    expect(html).toContain("Check-in Dec 16");
    expect(html).toContain('data-testid="progress-habits"');
  });

  it("renders all scored snapshots from a single analysis, deduplicates mirrored snapshot, skips empty ones, and computes delta", () => {
    const single = buildScoredAnalysis("solo", "Solo Evolution", Date.UTC(2026, 11, 1, 12, 0, 0), 0);
    const emptyBase = createSnapshot(
      emptyAnalysis("empty", cloneProfile(BUILT_IN_PROFILES[0])),
      computeAnalysis(emptyAnalysis("empty", cloneProfile(BUILT_IN_PROFILES[0]))),
    );
    emptyBase.id = "snap-empty";
    emptyBase.createdAt = Date.UTC(2026, 10, 25, 12, 0, 0);

    const snap1 = buildSnapshotWithOffset("snap-1", Date.UTC(2026, 11, 1, 12, 0, 0), -30);
    const snap2 = buildSnapshotWithOffset("snap-2", Date.UTC(2026, 11, 15, 12, 0, 0), 25);

    single.snapshots = [snap2, emptyBase, snap1];
    single.snapshot = snap2; // mirrored latest snapshot must be deduplicated cleanly
    mockState.library = [single];

    const html = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/progress"]}>
          <ProgressPage todayIso="2026-12-20" nowTs={Date.UTC(2026, 11, 20, 12, 0, 0)} />
        </MemoryRouter>,
      ),
    );

    expect(html).toContain('data-testid="trend-chart"');
    expect(html).toContain('data-snapshot-id="snap-1"');
    expect(html).toContain('data-snapshot-id="snap-2"');
    expect(html).not.toContain('data-snapshot-id="snap-empty"');
    expect(html.match(/data-testid="trajectory-entry"/g)).toHaveLength(2);

    const latestRaw = snap2.scores.raw!;
    const expectedDelta = latestRaw - snap1.scores.raw!;
    expect(html).toContain(latestRaw.toFixed(1));
    expect(html).toContain(`+${expectedDelta.toFixed(1)}`);
    expect(html).toContain("On track");
    expect(html).toContain("9d");
  });
});
