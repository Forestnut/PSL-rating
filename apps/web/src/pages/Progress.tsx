import * as React from "react";
import { Link } from "react-router";
import {
  ArrowUpRight,
  BookOpen,
  CalendarClock,
  Camera,
  Check,
  Flame,
  GitCompareArrows,
  History,
  Plus,
  RotateCcw,
  ScanFace,
  Trash2,
  TrendingUp,
} from "lucide-react";
import { isEmptySnapshot, newestScoredSnapshot } from "@facelab/domain/analysis/snapshots";
import type { Analysis, AnalysisSnapshot } from "@facelab/domain/analysis/types";
import { Page } from "@/components/layout/Page";
import { Button } from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Controls";
import { TrendChart, scoreColor, type TrendSeries } from "@/components/ui/DataViz";
import { Glass } from "@/components/ui/Glass";
import { Badge, Delta, type Tone } from "@/components/ui/Indicators";
import { useImageUrl } from "@/hooks/useAnalysisData";
import { pickLocale, useLocale, useLocaleStore } from "@/lib/i18n";
import {
  HABIT_CATEGORIES,
  HABIT_CATEGORY_LABELS,
  MAX_HABIT_TITLE_LENGTH,
  computeStreak,
  daysUntilNextCheckIn,
  isHabitCategory,
  toIsoDate,
  useRoutineStore,
  weeklyCompletionRate,
  type HabitCategory,
} from "@/lib/routines";
import { cn } from "@/lib/utils";
import { useAnalysisLibrary } from "@/store/analysis";

const CATEGORY_TONE: Record<HabitCategory, Tone> = {
  skincare: "measured",
  posture: "accent",
  sleep: "manual",
  fitness: "good",
  grooming: "warn",
  custom: "neutral",
};

const INTERVAL_OPTIONS = [7, 14, 21, 30] as const;

const formatShortDate = (ts: number, locale: "en" | "pl"): string =>
  new Intl.DateTimeFormat(locale === "pl" ? "pl-PL" : "en-US", {
    month: "short",
    day: "numeric",
  }).format(new Date(ts));

interface ScoredTrajectoryEntry {
  analysis: Analysis;
  snapshot: AnalysisSnapshot;
  t: number;
  raw: number;
  display: number | null;
}

/** Circular iOS Activity-style 14-day check-in countdown ring. */
function CheckInCountdownRing({
  intervalDays,
  daysRemaining,
  overdue,
  hasBaseline,
  centerLabel,
  subLabel,
}: {
  intervalDays: number;
  daysRemaining: number;
  overdue: boolean;
  hasBaseline: boolean;
  centerLabel: string;
  subLabel: string;
}) {
  const radius = 50;
  const circumference = 2 * Math.PI * radius;
  const elapsedRatio = !hasBaseline
    ? 0.08
    : overdue
      ? 1
      : Math.max(0.06, Math.min(1, (intervalDays - daysRemaining) / Math.max(1, intervalDays)));
  const dashOffset = circumference * (1 - elapsedRatio);
  const strokeColor = !hasBaseline
    ? "rgb(var(--accent))"
    : overdue
      ? "rgb(var(--warn))"
      : daysRemaining === 0
        ? "rgb(var(--good))"
        : "rgb(var(--accent))";

  return (
    <div className="relative flex h-32 w-32 shrink-0 items-center justify-center" data-testid="checkin-countdown-ring">
      <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90" aria-hidden>
        <circle cx="60" cy="60" r={radius} fill="none" stroke="rgb(var(--line))" strokeOpacity="0.6" strokeWidth="9" />
        <circle
          cx="60"
          cy="60"
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className="transition-[stroke-dashoffset] duration-500"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center px-2 text-center">
        <span className="numeric text-xl font-bold leading-none tracking-tight text-ink">{centerLabel}</span>
        <span className="mt-1 text-[11px] font-medium leading-tight text-muted">{subLabel}</span>
      </div>
    </div>
  );
}

/** Lazy thumbnail for a saved scan in the visual timeline. */
function ScanTimelineThumb({ analysis }: { analysis: Analysis }) {
  const front = analysis.images.find((im) => im.role === "front") ?? analysis.images[0];
  const url = useImageUrl(front?.blobId);
  if (url) {
    return (
      <img
        src={url}
        alt={analysis.name}
        className="h-12 w-12 shrink-0 rounded-2xl border border-line/70 object-cover shadow-sm"
      />
    );
  }
  return (
    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-line/70 bg-raised/70 text-accent">
      <ScanFace className="h-5 w-5" aria-hidden />
    </span>
  );
}

export interface ProgressPageProps {
  todayIso?: string;
  nowTs?: number;
}

export default function ProgressPage({ todayIso: todayIsoProp, nowTs: nowTsProp }: ProgressPageProps = {}) {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });

  const library = useAnalysisLibrary();
  const habits = useRoutineStore((s) => s.habits);
  const checkInIntervalDays = useRoutineStore((s) => s.checkInIntervalDays);
  const toggleToday = useRoutineStore((s) => s.toggleToday);
  const addHabit = useRoutineStore((s) => s.addHabit);
  const removeHabit = useRoutineStore((s) => s.removeHabit);
  const setIntervalDays = useRoutineStore((s) => s.setIntervalDays);
  const resetDefaults = useRoutineStore((s) => s.resetDefaults);

  const titleInputId = React.useId();
  const categorySelectId = React.useId();
  const [newTitle, setNewTitle] = React.useState("");
  const [newCategory, setNewCategory] = React.useState<HabitCategory>("custom");
  const [formError, setFormError] = React.useState<string | null>(null);

  React.useEffect(() => {
    useLocaleStore.getState().hydrate();
    useRoutineStore.getState().hydrate();
  }, []);

  const nowTs = nowTsProp ?? Date.now();
  const todayIso = todayIsoProp ?? toIsoDate(nowTs);

  const weeklyRate = React.useMemo(() => weeklyCompletionRate(habits, todayIso), [habits, todayIso]);

  const habitStats = React.useMemo(() => {
    const daily = habits.filter((h) => h.frequency === "daily");
    const doneToday = daily.filter((h) => h.completedDates.includes(todayIso)).length;
    const streaks = habits.map((h) => computeStreak(h.completedDates, todayIso));
    const bestStreak = streaks.length > 0 ? Math.max(...streaks) : 0;
    return { dailyTotal: daily.length, doneToday, bestStreak };
  }, [habits, todayIso]);

  const latestCheckIn = React.useMemo(() => {
    if (library.length === 0) return null;
    const entries = library
      .map((analysis) => {
        const scored = newestScoredSnapshot(analysis);
        const ts = scored?.createdAt ?? analysis.createdAt;
        return { analysis, scored, ts };
      })
      .sort((a, b) => b.ts - a.ts);
    return entries[0] ?? null;
  }, [library]);

  const checkIn = React.useMemo(
    () => daysUntilNextCheckIn(latestCheckIn?.ts ?? null, checkInIntervalDays, nowTs),
    [latestCheckIn?.ts, checkInIntervalDays, nowTs],
  );

  const daysOverdue = React.useMemo(() => {
    if (!checkIn.overdue || !checkIn.dueDateIso) return 0;
    const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
    const dueMs = Date.parse(`${checkIn.dueDateIso}T00:00:00Z`);
    if (!Number.isFinite(todayMs) || !Number.isFinite(dueMs)) return 0;
    return Math.max(1, Math.round((todayMs - dueMs) / 86_400_000));
  }, [checkIn.overdue, checkIn.dueDateIso, todayIso]);

  const scoredEntries = React.useMemo<ScoredTrajectoryEntry[]>(() => {
    const collected: ScoredTrajectoryEntry[] = [];
    for (const analysis of library) {
      const seenIds = new Set<string>();
      const candidates = [...(analysis.snapshots ?? []), ...(analysis.snapshot ? [analysis.snapshot] : [])];
      for (const snapshot of candidates) {
        if (seenIds.has(snapshot.id)) continue;
        seenIds.add(snapshot.id);
        if (isEmptySnapshot(snapshot) || snapshot.scores.raw === null) continue;
        collected.push({
          analysis,
          snapshot,
          t: snapshot.createdAt || analysis.createdAt,
          raw: snapshot.scores.raw,
          display: snapshot.scores.display,
        });
      }
    }
    return collected.sort((a, b) => a.t - b.t);
  }, [library]);

  const trendSeries = React.useMemo<TrendSeries[]>(() => {
    if (scoredEntries.length === 0) return [];
    return [
      {
        id: "overall",
        label: pickLocale(locale, { en: "Overall score (0–100)", pl: "Wynik ogólny (0–100)" }),
        color: "rgb(var(--measured))",
        points: scoredEntries.map((entry) => ({ t: entry.t, value: entry.raw })),
      },
    ];
  }, [scoredEntries, locale]);

  const latestScored = scoredEntries.at(-1) ?? null;
  const firstScored = scoredEntries[0] ?? null;
  const trajectoryDelta =
    scoredEntries.length >= 2 && latestScored && firstScored ? latestScored.raw - firstScored.raw : null;

  const handleAddHabit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = newTitle.trim();
    if (!trimmed) {
      setFormError(L("Enter a short habit name first.", "Wpisz najpierw krótką nazwę nawyku."));
      return;
    }
    if (trimmed.length > MAX_HABIT_TITLE_LENGTH) {
      setFormError(
        L(
          `Keep habit titles under ${MAX_HABIT_TITLE_LENGTH} characters.`,
          `Nazwa nawyku może mieć maksymalnie ${MAX_HABIT_TITLE_LENGTH} znaków.`,
        ),
      );
      return;
    }
    addHabit(trimmed, newCategory);
    setNewTitle("");
    setFormError(null);
  };

  const ringCenterLabel =
    latestCheckIn === null
      ? `${checkInIntervalDays}d`
      : checkIn.overdue
        ? `+${daysOverdue}d`
        : checkIn.daysRemaining === 0
          ? L("Today", "Dziś")
          : `${checkIn.daysRemaining}d`;

  const ringSubLabel =
    latestCheckIn === null
      ? L("cycle", "cykl")
      : checkIn.overdue
        ? L("overdue", "po terminie")
        : checkIn.daysRemaining === 0
          ? L("ready", "gotowe")
          : L("left", "do skanu");

  const timelineEntries = React.useMemo(() => [...scoredEntries].reverse(), [scoredEntries]);

  return (
    <Page className="gap-5">
      {/* Light iOS Liquid Glass Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="accent">
              <TrendingUp className="h-3 w-3" aria-hidden />
              {L("Glow-up tracker", "Śledzenie postępów")}
            </Badge>
            <Badge tone="good">{L("On this device", "Lokalnie")}</Badge>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
            {L("Progress & daily routine", "Postępy i codzienna rutyna")}
          </h1>
          <p className="max-w-xl text-sm text-muted">
            {L(
              "Track daily habits, follow your 14-day check-in cycle, and compare saved scans over time.",
              "Śledź codzienne nawyki, pilnuj 14-dniowego cyklu check-inów i obserwuj trend swoich skanów.",
            )}
          </p>
        </div>

        <div className="grid w-full grid-cols-4 gap-2 sm:w-auto sm:min-w-[360px]">
          {[
            { label: L("Today", "Dzisiaj"), value: `${habitStats.doneToday}/${habitStats.dailyTotal}` },
            { label: L("Streak", "Seria"), value: `${habitStats.bestStreak}d` },
            { label: L("7-day", "7 dni"), value: `${weeklyRate}%` },
            { label: L("Scans", "Skany"), value: `${scoredEntries.length}` },
          ].map((kpi) => (
            <div
              key={kpi.label}
              className="min-w-0 rounded-2xl border border-white/60 bg-panel/80 px-1.5 py-2.5 text-center shadow-sm backdrop-blur-xl sm:px-3"
            >
              <div className="numeric text-base font-semibold leading-tight text-ink sm:text-lg">{kpi.value}</div>
              <div className="mt-0.5 truncate text-[11px] font-medium text-muted">{kpi.label}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Top Row: Score Trajectory Chart + 14-Day Check-In Countdown Ring */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.35fr_1fr]">
        {/* Score Trajectory Card */}
        <Glass className="flex flex-col justify-between rounded-[28px] p-5" data-testid="progress-trajectory">
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-base font-semibold text-ink">
                  <TrendingUp className="h-4 w-4 text-measured" aria-hidden />
                  <span>{L("Score trajectory", "Trajektoria wyniku")}</span>
                </div>
                <p className="mt-0.5 text-xs text-muted">
                  {L("Saved snapshots over time (0–100 scale)", "Zapisane skany w czasie (skala 0–100)")}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <Link to="/compare">
                  <Button
                    variant="ghost"
                    size="xs"
                    className="rounded-full"
                    leadingIcon={<GitCompareArrows className="h-3.5 w-3.5" />}
                  >
                    {L("Compare", "Porównaj")}
                  </Button>
                </Link>
                <Link to="/history">
                  <Button
                    variant="ghost"
                    size="xs"
                    className="rounded-full"
                    leadingIcon={<History className="h-3.5 w-3.5" />}
                  >
                    {L("History", "Historia")}
                  </Button>
                </Link>
              </div>
            </div>

            {scoredEntries.length >= 2 && latestScored ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line/65 bg-canvas/75 px-4 py-3">
                  <div className="flex items-baseline gap-2.5">
                    <span
                      className="numeric text-3xl font-bold tracking-tight"
                      style={{ color: scoreColor(latestScored.raw) }}
                    >
                      {latestScored.raw.toFixed(1)}
                    </span>
                    <span className="text-xs font-medium text-muted">{L("latest score", "ostatni wynik")}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-faint">{L("Change:", "Zmiana:")}</span>
                    <Delta value={trajectoryDelta} decimals={1} />
                  </div>
                </div>

                <TrendChart
                  series={trendSeries}
                  height={195}
                  formatY={(v) => v.toFixed(0)}
                  formatX={(ts) => formatShortDate(ts, locale)}
                />
              </>
            ) : (
              <div className="space-y-4 rounded-2xl border border-line/65 bg-canvas/70 p-5">
                {scoredEntries.length === 1 && latestScored ? (
                  <div className="flex items-center justify-between gap-3 border-b border-line/70 pb-3">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-faint">
                        {L("Current baseline", "Wynik bazowy")}
                      </div>
                      <div className="mt-0.5 truncate text-base font-semibold text-ink">
                        {latestScored.analysis.name}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <span className="numeric text-2xl font-bold" style={{ color: scoreColor(latestScored.raw) }}>
                        {latestScored.raw.toFixed(1)}
                      </span>
                      <span className="ml-1 text-xs text-muted">/ 100</span>
                    </div>
                  </div>
                ) : null}

                <p className="text-sm leading-relaxed text-muted">
                  {scoredEntries.length === 1
                    ? L(
                        "One scored scan is saved. Add a second check-in after your cycle to unlock the trajectory chart.",
                        "Masz jeden zapisany skan. Dodaj drugi check-in po zakończeniu cyklu, aby odblokować wykres trajektorii.",
                      )
                    : L(
                        "Save two scored scans over time to see your score trajectory in consistent lighting.",
                        "Zapisz co najmniej dwa ocenione skany w czasie, aby zobaczyć wykres trajektorii w stałym świetle.",
                      )}
                </p>

                <div className="flex flex-wrap items-center gap-2">
                  <Link to="/new">
                    <Button
                      variant="primary"
                      size="sm"
                      className="rounded-full"
                      leadingIcon={<Camera className="h-4 w-4" aria-hidden />}
                    >
                      {L("New scan", "Nowy skan")}
                    </Button>
                  </Link>
                  <Link to="/compare">
                    <Button
                      variant="secondary"
                      size="sm"
                      className="rounded-full"
                      leadingIcon={<GitCompareArrows className="h-4 w-4" aria-hidden />}
                    >
                      {L("Compare analyses", "Porównaj analizy")}
                    </Button>
                  </Link>
                </div>
              </div>
            )}
          </div>
        </Glass>

        {/* 14-Day Check-In Countdown Ring Card */}
        <Glass className="flex flex-col justify-between rounded-[28px] p-5" data-testid="progress-checkin">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-base font-semibold text-ink">
                <CalendarClock className="h-4 w-4 text-accent" aria-hidden />
                <span>{L("14-day check-in", "Check-in co 14 dni")}</span>
              </div>
              <Select
                compact
                value={String(checkInIntervalDays)}
                onChange={(event) => setIntervalDays(Number(event.target.value))}
                aria-label={L("Check-in cadence in days", "Częstotliwość check-inu w dniach")}
                className="w-[126px] rounded-full"
              >
                {INTERVAL_OPTIONS.map((days) => (
                  <option key={days} value={String(days)}>
                    {L(`Every ${days} days`, `Co ${days} dni`)}
                  </option>
                ))}
              </Select>
            </div>

            <div className="flex flex-col items-center gap-4 rounded-2xl border border-line/65 bg-canvas/75 p-4 sm:flex-row">
              <CheckInCountdownRing
                intervalDays={checkInIntervalDays}
                daysRemaining={checkIn.daysRemaining}
                overdue={checkIn.overdue}
                hasBaseline={latestCheckIn !== null}
                centerLabel={ringCenterLabel}
                subLabel={ringSubLabel}
              />

              <div className="min-w-0 flex-1 space-y-2 text-center sm:text-left">
                <div className="flex flex-wrap items-center justify-center gap-1.5 sm:justify-start">
                  <Badge tone={latestCheckIn === null ? "accent" : checkIn.overdue ? "warn" : "good"}>
                    {latestCheckIn === null
                      ? L("Baseline needed", "Brak bazy")
                      : checkIn.overdue
                        ? L("Overdue", "Po terminie")
                        : L("On track", "Zgodnie z planem")}
                  </Badge>
                </div>

                <p className="text-sm font-medium text-ink">
                  {latestCheckIn === null
                    ? L("Capture your first baseline scan", "Zrób pierwszy skan bazowy")
                    : checkIn.overdue
                      ? L(
                          `${daysOverdue}d past ${checkIn.dueDateIso} — ready to re-scan`,
                          `${daysOverdue} dni po ${checkIn.dueDateIso} — czas na nowy skan`,
                        )
                      : checkIn.daysRemaining === 0
                        ? L("Check-in due today", "Check-in zaplanowany na dziś")
                        : L(`Next scan on ${checkIn.dueDateIso}`, `Kolejny skan: ${checkIn.dueDateIso}`)}
                </p>

                <p className="text-xs leading-relaxed text-muted">
                  {latestCheckIn
                    ? L(
                        `Last check-in: ${toIsoDate(latestCheckIn.ts)}. Keep lighting & distance steady.`,
                        `Ostatni skan: ${toIsoDate(latestCheckIn.ts)}. Zachowaj to samo światło i dystans.`,
                      )
                    : L(
                        "One standardized scan starts your 14-day countdown ring.",
                        "Jeden ustandaryzowany skan uruchamia 14-dniowy pierścień odliczania.",
                      )}
                </p>
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2 pt-1">
            <Link to="/new" className="flex-1 sm:flex-none">
              <Button
                variant="primary"
                size="sm"
                className="min-h-[40px] w-full rounded-full sm:min-h-0"
                leadingIcon={<Camera className="h-4 w-4" aria-hidden />}
                trailingIcon={<ArrowUpRight className="h-4 w-4" aria-hidden />}
              >
                {L("Start check-in", "Nowy check-in")}
              </Button>
            </Link>
            <Link to="/guides#photo-protocol">
              <Button
                variant="secondary"
                size="sm"
                className="min-h-[40px] rounded-full sm:min-h-0"
                leadingIcon={<BookOpen className="h-4 w-4" aria-hidden />}
              >
                {L("Photo rules", "Protokół zdjęć")}
              </Button>
            </Link>
          </div>
        </Glass>
      </div>

      {/* Bottom Row: Simple Daily Routine Checklist + Visual Timeline of Saved Scans */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.2fr_1fr]">
        {/* Daily Routine Checklist */}
        <Glass className="space-y-4 rounded-[28px] p-5" data-testid="progress-habits">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-base font-semibold text-ink">
                <Flame className="h-4 w-4 text-good" aria-hidden />
                <span>{L("Daily routine", "Dzienna rutyna")}</span>
              </div>
              <p className="mt-0.5 text-xs text-muted">
                {`${L("Today", "Dzisiaj")}: ${habitStats.doneToday}/${habitStats.dailyTotal} · ${L("Best streak", "Najlepsza seria")}: ${habitStats.bestStreak}d`}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Badge tone={weeklyRate >= 75 ? "good" : weeklyRate >= 40 ? "accent" : "neutral"}>
                {`${weeklyRate}%`}
              </Badge>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="rounded-full"
                leadingIcon={<RotateCcw className="h-3.5 w-3.5" aria-hidden />}
                onClick={resetDefaults}
              >
                {L("Reset", "Resetuj")}
              </Button>
            </div>
          </div>

          <div className="h-2 w-full overflow-hidden rounded-full bg-line/70">
            <div
              className={cn(
                "h-full rounded-full transition-[width] duration-300",
                weeklyRate >= 75 ? "bg-good" : "bg-accent",
              )}
              style={{ width: `${weeklyRate}%` }}
            />
          </div>

          <ul className="divide-y divide-line/65 overflow-hidden rounded-2xl border border-line/65 bg-canvas/75">
            {habits.map((habit) => {
              const checkedToday = habit.completedDates.includes(todayIso);
              const streak = computeStreak(habit.completedDates, todayIso);
              const categoryLabel = pickLocale(locale, HABIT_CATEGORY_LABELS[habit.category]);
              const habitTitle = pickLocale(locale, habit.title);

              return (
                <li
                  key={habit.id}
                  data-habit-id={habit.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-3 transition-colors hover:bg-panel/60"
                >
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={checkedToday}
                    onClick={() => toggleToday(habit.id, todayIso)}
                    className="focusring flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left"
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-all",
                        checkedToday
                          ? "border-good bg-good text-canvas shadow-sm"
                          : "border-line bg-panel text-transparent hover:border-accent/60",
                      )}
                    >
                      <Check className="h-3.5 w-3.5" strokeWidth={2.75} />
                    </span>
                    <span
                      className={cn(
                        "min-w-0 break-words text-sm font-medium transition-colors",
                        checkedToday ? "text-muted line-through" : "text-ink",
                      )}
                    >
                      {habitTitle}
                    </span>
                  </button>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="hidden sm:inline-flex">
                      <Badge tone={CATEGORY_TONE[habit.category]}>{categoryLabel}</Badge>
                    </span>
                    <Badge tone={streak > 0 ? "good" : "neutral"}>
                      <Flame className="h-3 w-3" aria-hidden />
                      {`${streak}d`}
                    </Badge>
                    {habit.custom && (
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        aria-label={L(`Remove ${habitTitle}`, `Usuń ${habitTitle}`)}
                        onClick={() => removeHabit(habit.id)}
                        className="rounded-full text-muted hover:text-bad"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>

          <form
            onSubmit={handleAddHabit}
            className="flex flex-col gap-2.5 rounded-2xl border border-line/65 bg-canvas/70 p-3 sm:flex-row sm:items-end"
          >
            <div className="min-w-0 flex-1 space-y-1">
              <label htmlFor={titleInputId} className="text-[11px] font-semibold uppercase tracking-wider text-faint">
                {L("Add custom habit", "Dodaj własny nawyk")}
              </label>
              <Input
                id={titleInputId}
                value={newTitle}
                maxLength={MAX_HABIT_TITLE_LENGTH}
                onChange={(event) => {
                  setNewTitle(event.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder={L("e.g. Retinoid 3x/week or 10k steps", "np. Retinoid 3x/tydz. lub 10 tys. kroków")}
                aria-label={L("Custom habit title", "Nazwa własnego nawyku")}
              />
            </div>

            <div className="w-full space-y-1 sm:w-36">
              <label
                htmlFor={categorySelectId}
                className="text-[11px] font-semibold uppercase tracking-wider text-faint"
              >
                {L("Category", "Kategoria")}
              </label>
              <Select
                id={categorySelectId}
                value={newCategory}
                onChange={(event) =>
                  setNewCategory(isHabitCategory(event.target.value) ? event.target.value : "custom")
                }
                aria-label={L("Habit category", "Kategoria nawyku")}
              >
                {HABIT_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {pickLocale(locale, HABIT_CATEGORY_LABELS[category])}
                  </option>
                ))}
              </Select>
            </div>

            <Button
              type="submit"
              variant="primary"
              size="sm"
              leadingIcon={<Plus className="h-4 w-4" aria-hidden />}
              className="min-h-[40px] rounded-full sm:h-8 sm:min-h-0"
            >
              {L("Add", "Dodaj")}
            </Button>
          </form>
          {formError && (
            <p role="alert" className="text-xs font-medium text-bad">
              {formError}
            </p>
          )}
        </Glass>

        {/* Visual Timeline of Saved Scans */}
        <Glass className="space-y-4 rounded-[28px] p-5" data-testid="progress-scan-timeline">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-base font-semibold text-ink">
                <History className="h-4 w-4 text-accent" aria-hidden />
                <span>{L("Saved scans timeline", "Oś czasu skanów")}</span>
              </div>
              <p className="mt-0.5 text-xs text-muted">
                {L("Newest to oldest check-ins on this device", "Od najnowszego do najstarszego skanu")}
              </p>
            </div>
            <Badge tone="neutral">{`${timelineEntries.length}`}</Badge>
          </div>

          {timelineEntries.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-line/80 bg-canvas/50 px-4 py-10 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-accent/12 text-accent">
                <ScanFace className="h-6 w-6" aria-hidden />
              </span>
              <div className="space-y-1">
                <p className="text-sm font-medium text-ink">{L("No saved scans yet", "Brak zapisanych skanów")}</p>
                <p className="max-w-xs text-xs text-muted">
                  {L(
                    "Complete your first 3D scan to place the opening milestone on your timeline.",
                    "Wykonaj pierwszy skan 3D, aby dodać pierwszy punkt na osi czasu.",
                  )}
                </p>
              </div>
              <Link to="/new">
                <Button size="sm" variant="primary" className="rounded-full">
                  {L("Start first scan", "Pierwszy skan")}
                </Button>
              </Link>
            </div>
          ) : (
            <ol className="relative space-y-3 pl-5 before:absolute before:bottom-3 before:left-[7px] before:top-3 before:w-0.5 before:bg-line/80">
              {timelineEntries.map((entry, idx) => {
                const scale = entry.snapshot.scores.scale ?? entry.analysis.profile.scale;
                const previousOlder = timelineEntries[idx + 1];
                const stepDelta = previousOlder ? entry.raw - previousOlder.raw : null;
                const isLatest = idx === 0;
                return (
                  <li key={`${entry.analysis.id}:${entry.snapshot.id}`} className="relative">
                    <span
                      aria-hidden
                      className={cn(
                        "absolute -left-5 top-5 h-3.5 w-3.5 rounded-full border-2 border-panel",
                        isLatest ? "bg-accent shadow-[0_0_0_3px_rgba(0,102,204,0.18)]" : "bg-muted/60",
                      )}
                    />
                    <Link
                      to={`/analysis/${entry.analysis.id}`}
                      data-testid="trajectory-entry"
                      data-snapshot-id={entry.snapshot.id}
                      className="focusring flex items-center gap-3 rounded-2xl border border-line/65 bg-canvas/80 p-3 transition-all hover:border-accent/40 hover:bg-panel"
                    >
                      <ScanTimelineThumb analysis={entry.analysis} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-semibold text-ink">{entry.analysis.name}</span>
                          <span
                            className="numeric shrink-0 text-base font-bold"
                            style={{ color: scoreColor(entry.raw) }}
                          >
                            {entry.display !== null ? entry.display.toFixed(scale.decimals) : entry.raw.toFixed(0)}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                          <span>{formatShortDate(entry.t, locale)}</span>
                          <div className="flex items-center gap-1.5">
                            {stepDelta !== null && <Delta value={stepDelta} decimals={1} />}
                            {isLatest && <Badge tone="accent">{L("Latest", "Najnowszy")}</Badge>}
                          </div>
                        </div>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ol>
          )}
        </Glass>
      </div>
    </Page>
  );
}
