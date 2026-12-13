import * as React from "react";
import { Link } from "react-router";
import {
  ArrowUpRight,
  BookOpen,
  CalendarClock,
  Camera,
  Check,
  CheckCircle2,
  Flame,
  GitCompareArrows,
  History,
  Plus,
  RotateCcw,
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
import { Callout, Panel, PanelHeader, Stat } from "@/components/ui/Surfaces";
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

  return (
    <Page className="gap-6 pb-16">
      <Glass className="p-5 sm:p-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="accent">
                <TrendingUp className="h-3 w-3" aria-hidden />
                {L("Glow-up tracker", "Śledzenie postępów")}
              </Badge>
              <Badge tone="good">{L("On this device", "Lokalnie na urządzeniu")}</Badge>
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
              {L("Progress & Soft-Maxing habits", "Postępy i nawyki Soft-Maxing")}
            </h1>
            <p className="text-md leading-relaxed text-muted">
              {L(
                "Pair daily skin, posture, sleep, and grooming consistency with standardized 14-day photo check-ins. Bone structure stays fixed; habits improve skin quality, facial leanness, posture, and framing.",
                "Połącz codzienną pielęgnację, postawę, sen i grooming z ustandaryzowanymi zdjęciami co 14 dni. Kościec jest stały — nawyki poprawiają cerę, definicję tkanek miękkich, postawę i oprawę twarzy.",
              )}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-4 rounded-xl border border-line bg-panel/70 p-4 sm:grid-cols-4 lg:min-w-[420px]">
            <Stat
              label={L("Weekly rate", "Tydzień")}
              value={`${weeklyRate}%`}
              hint={L("last 7 days", "ostatnie 7 dni")}
            />
            <Stat
              label={L("Today", "Dzisiaj")}
              value={`${habitStats.doneToday}/${habitStats.dailyTotal}`}
              hint={L("daily habits", "nawyki dzienne")}
            />
            <Stat
              label={L("Best streak", "Najdłuższa seria")}
              value={`${habitStats.bestStreak}d`}
              hint={L("consecutive days", "dni z rzędu")}
            />
            <Stat
              label={L("Check-ins", "Pomiary")}
              value={`${scoredEntries.length}`}
              hint={L("scored snapshots", "ocenione migawki")}
            />
          </div>
        </div>
      </Glass>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div data-testid="progress-checkin">
          <Panel className="flex h-full flex-col justify-between">
            <div>
              <PanelHeader
                title={
                  <span className="inline-flex items-center gap-2">
                    <CalendarClock className="h-4 w-4 text-accent" aria-hidden />
                    {L("14-day photo check-in", "14-dniowy check-in zdjęciowy")}
                  </span>
                }
                subtitle={L(
                  "Wait at least 1–2 weeks between check-ins so daily hydration or light shifts don't masquerade as progress.",
                  "Odstęp 1–2 tygodni zapobiega myleniu wahań nawodnienia lub światła z realną zmianą.",
                )}
                action={
                  <Select
                    compact
                    value={String(checkInIntervalDays)}
                    onChange={(event) => setIntervalDays(Number(event.target.value))}
                    aria-label={L("Check-in cadence in days", "Częstotliwość check-inu w dniach")}
                    className="w-[130px]"
                  >
                    {INTERVAL_OPTIONS.map((days) => (
                      <option key={days} value={String(days)}>
                        {L(`Every ${days} days`, `Co ${days} dni`)}
                      </option>
                    ))}
                  </Select>
                }
              />

              <div className="space-y-4 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-line bg-raised/50 p-4">
                  <Stat
                    label={L("Next check-in", "Kolejny check-in")}
                    value={
                      latestCheckIn === null
                        ? L("Baseline needed", "Brak bazy")
                        : checkIn.overdue
                          ? L("Overdue", "Po terminie")
                          : checkIn.daysRemaining === 0
                            ? L("Due today", "Dzisiaj")
                            : `${checkIn.daysRemaining}d`
                    }
                    hint={
                      latestCheckIn === null
                        ? L("No check-in logged yet", "Nie zapisano jeszcze żadnej analizy")
                        : checkIn.overdue
                          ? L(
                              `${daysOverdue}d past ${checkIn.dueDateIso}`,
                              `${daysOverdue} dni po ${checkIn.dueDateIso}`,
                            )
                          : checkIn.dueDateIso
                            ? `${L("Scheduled for", "Zaplanowano na")} ${checkIn.dueDateIso}`
                            : undefined
                    }
                  />
                  <div className="flex flex-col items-end gap-1.5">
                    <Badge tone={latestCheckIn === null ? "accent" : checkIn.overdue ? "warn" : "good"}>
                      {latestCheckIn === null
                        ? L("Start cycle", "Start cyklu")
                        : checkIn.overdue
                          ? L("Time to re-measure", "Czas na pomiar")
                          : L("On track", "Zgodnie z planem")}
                    </Badge>
                    {latestCheckIn && (
                      <span className="text-xs text-muted">
                        {L("Last:", "Ostatnio:")} {toIsoDate(latestCheckIn.ts)}
                      </span>
                    )}
                  </div>
                </div>

                {latestCheckIn === null ? (
                  <Callout tone="accent" icon={<Camera className="h-4 w-4 text-accent" aria-hidden />}>
                    {L(
                      "Capture one standardized front + side set from 1.5 m away to anchor your first score and start the 14-day timer.",
                      "Zrób pierwszy zestaw przód + profil z odległości 1,5 m, aby ustawić wynik bazowy i uruchomić 14-dniowy licznik.",
                    )}
                  </Callout>
                ) : checkIn.overdue ? (
                  <Callout tone="warn" icon={<Camera className="h-4 w-4 text-warn" aria-hidden />}>
                    {L(
                      "Your next standardized check-in is ready. Match the same camera distance (~1.5 m), focal length, and neutral lighting as your last photo.",
                      "Pora na kolejne zdjęcie kontrolne. Zachowaj ten sam dystans (~1,5 m), ogniskową i neutralne światło co poprzednio.",
                    )}
                  </Callout>
                ) : (
                  <Callout tone="neutral" icon={<CheckCircle2 className="h-4 w-4 text-good" aria-hidden />}>
                    {L(
                      `Stay consistent with daily habits until ${checkIn.dueDateIso}. Comparing same-protocol photos makes subtle improvements measurable.`,
                      `Trzymaj codzienne nawyki do ${checkIn.dueDateIso}. Porównywanie zdjęć z tego samego protokołu ułatwia wychwycenie zmian.`,
                    )}
                  </Callout>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3 sm:px-5">
              <Link to="/new">
                <Button
                  variant="primary"
                  size="sm"
                  leadingIcon={<Camera className="h-4 w-4" aria-hidden />}
                  trailingIcon={<ArrowUpRight className="h-4 w-4" aria-hidden />}
                >
                  {L("Start check-in analysis", "Rozpocznij analizę kontrolną")}
                </Button>
              </Link>
              <Link to="/guides#photo-protocol">
                <Button variant="secondary" size="sm" leadingIcon={<BookOpen className="h-4 w-4" aria-hidden />}>
                  {L("Photo rules", "Protokół zdjęć")}
                </Button>
              </Link>
            </div>
          </Panel>
        </div>

        <div data-testid="progress-trajectory">
          <Panel className="flex h-full flex-col justify-between">
            <div>
              <PanelHeader
                title={
                  <span className="inline-flex items-center gap-2">
                    <TrendingUp className="h-4 w-4 text-measured" aria-hidden />
                    {L("Score trajectory", "Trajektoria wyniku")}
                  </span>
                }
                subtitle={L(
                  "Scored snapshots ordered oldest to newest (0–100 internal scale).",
                  "Ocenione migawki od najstarszej do najnowszej (skala 0–100).",
                )}
                action={
                  <div className="flex items-center gap-2">
                    <Link to="/compare">
                      <Button variant="ghost" size="xs" leadingIcon={<GitCompareArrows className="h-3.5 w-3.5" />}>
                        {L("Compare", "Porównaj")}
                      </Button>
                    </Link>
                    <Link to="/history">
                      <Button variant="ghost" size="xs" leadingIcon={<History className="h-3.5 w-3.5" />}>
                        {L("History", "Historia")}
                      </Button>
                    </Link>
                  </div>
                }
              />

              <div className="space-y-4 p-4 sm:p-5">
                {scoredEntries.length >= 2 && latestScored ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-raised/50 px-4 py-3">
                      <div className="flex items-baseline gap-3">
                        <span
                          className="numeric text-2xl font-semibold"
                          style={{ color: scoreColor(latestScored.raw) }}
                        >
                          {latestScored.raw.toFixed(1)}
                        </span>
                        <span className="text-sm text-muted">{L("latest overall", "ostatni wynik")}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-faint">{L("Since first:", "Od pierwszej:")}</span>
                        <Delta value={trajectoryDelta} decimals={1} />
                      </div>
                    </div>

                    <TrendChart
                      series={trendSeries}
                      height={185}
                      formatY={(v) => v.toFixed(0)}
                      formatX={(ts) => formatShortDate(ts, locale)}
                    />

                    <div className="flex flex-wrap gap-2">
                      {scoredEntries.slice(-4).map((entry) => {
                        const scale = entry.snapshot.scores.scale ?? entry.analysis.profile.scale;
                        return (
                          <Link
                            key={`${entry.analysis.id}:${entry.snapshot.id}`}
                            to={`/analysis/${entry.analysis.id}`}
                            data-testid="trajectory-entry"
                            data-snapshot-id={entry.snapshot.id}
                            title={`${entry.analysis.name} · ${toIsoDate(entry.t)}`}
                            className="focusring inline-flex items-center gap-2 rounded-lg border border-line bg-raised/60 px-2.5 py-1.5 text-xs transition-colors hover:border-faint"
                          >
                            <span className="max-w-[9rem] truncate font-medium text-ink">{entry.analysis.name}</span>
                            <span className="text-faint">{formatShortDate(entry.t, locale)}</span>
                            <span className="numeric font-semibold" style={{ color: scoreColor(entry.raw) }}>
                              {entry.display !== null ? entry.display.toFixed(scale.decimals) : entry.raw.toFixed(0)}
                            </span>
                          </Link>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <div className="space-y-4 rounded-xl border border-line bg-raised/40 p-5">
                    {scoredEntries.length === 1 && latestScored ? (
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
                        <div>
                          <div className="micro-label">{L("Current baseline", "Obecna baza")}</div>
                          <div className="mt-0.5 text-md font-medium text-ink">{latestScored.analysis.name}</div>
                        </div>
                        <div className="text-right">
                          <span
                            className="numeric text-2xl font-semibold"
                            style={{ color: scoreColor(latestScored.raw) }}
                          >
                            {latestScored.raw.toFixed(1)}
                          </span>
                          <span className="ml-1.5 text-xs text-muted">/ 100</span>
                        </div>
                      </div>
                    ) : null}

                    <p className="text-base leading-relaxed text-muted">
                      {scoredEntries.length === 1
                        ? L(
                            "One scored analysis is saved. Complete a second standardized check-in later to unlock your score trajectory chart and side-by-side comparison.",
                            "Masz jedną ocenioną analizę. Dodaj drugi check-in po upływie cyklu, aby odblokować wykres trajektorii i porównanie zdjęć.",
                          )
                        : L(
                            "Record at least two scored photo analyses over time to visualize your score trend and isolate lighting or angle drift.",
                            "Zapisz co najmniej dwie ocenione analizy w czasie, aby zobaczyć wykres trendu i odsiać różnice światła lub kadru.",
                          )}
                    </p>

                    <div className="flex flex-wrap items-center gap-2">
                      <Link to="/new">
                        <Button variant="primary" size="sm" leadingIcon={<Camera className="h-4 w-4" aria-hidden />}>
                          {L("New analysis", "Nowa analiza")}
                        </Button>
                      </Link>
                      <Link to="/compare">
                        <Button
                          variant="secondary"
                          size="sm"
                          leadingIcon={<GitCompareArrows className="h-4 w-4" aria-hidden />}
                        >
                          {L("Compare analyses", "Porównaj analizy")}
                        </Button>
                      </Link>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="border-t border-line px-4 py-3 text-xs text-faint sm:px-5">
              {L(
                "Tip: keep the same scoring profile when comparing analyses so score shifts reflect your photos rather than model weights.",
                "Wskazówka: zachowaj ten sam profil oceny, aby zmiany na wykresie wynikały ze zdjęć, a nie z wag modelu.",
              )}
            </div>
          </Panel>
        </div>
      </div>

      <div data-testid="progress-habits">
        <Panel>
          <PanelHeader
            title={
              <span className="inline-flex items-center gap-2">
                <Flame className="h-4 w-4 text-good" aria-hidden />
                {L("Daily Soft-Maxing checklist & streaks", "Codzienna checklista Soft-Maxing i serie")}
              </span>
            }
            subtitle={`${L("Today", "Dzisiaj")}: ${todayIso} · ${L("7-day consistency", "Konsekwencja 7 dni")}: ${weeklyRate}%`}
            action={
              <Button
                type="button"
                variant="ghost"
                size="xs"
                leadingIcon={<RotateCcw className="h-3.5 w-3.5" aria-hidden />}
                onClick={resetDefaults}
              >
                {L("Reset defaults", "Przywróć domyślne")}
              </Button>
            }
          />

          <div className="space-y-5 p-4 sm:p-5">
            <div className="space-y-2 rounded-xl border border-line bg-raised/40 p-3.5">
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="font-medium text-ink">
                  {L("Weekly consistency across daily habits", "Konsekwencja tygodniowa w nawykach dziennych")}
                </span>
                <Badge tone={weeklyRate >= 75 ? "good" : weeklyRate >= 40 ? "accent" : "neutral"}>
                  {`${weeklyRate}%`}
                </Badge>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-line">
                <div
                  className={cn(
                    "h-full rounded-full transition-[width] duration-300",
                    weeklyRate >= 75 ? "bg-good" : "bg-measured",
                  )}
                  style={{ width: `${weeklyRate}%` }}
                />
              </div>
            </div>

            <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel/60">
              {habits.map((habit) => {
                const checkedToday = habit.completedDates.includes(todayIso);
                const streak = computeStreak(habit.completedDates, todayIso);
                const categoryLabel = pickLocale(locale, HABIT_CATEGORY_LABELS[habit.category]);
                const habitTitle = pickLocale(locale, habit.title);

                return (
                  <li
                    key={habit.id}
                    data-habit-id={habit.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                  >
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={checkedToday}
                      onClick={() => toggleToday(habit.id, todayIso)}
                      className="focusring flex min-w-[min(100%,14rem)] flex-1 items-center gap-3 rounded-lg text-left"
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors",
                          checkedToday
                            ? "border-good bg-good text-canvas"
                            : "border-line bg-canvas text-transparent hover:border-faint",
                        )}
                      >
                        <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                      </span>
                      <span
                        className={cn(
                          "min-w-0 break-words text-md font-medium",
                          checkedToday ? "text-muted" : "text-ink",
                        )}
                      >
                        {habitTitle}
                      </span>
                    </button>

                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={CATEGORY_TONE[habit.category]}>{categoryLabel}</Badge>
                      <Badge tone={streak > 0 ? "good" : "neutral"}>{`${streak}d`}</Badge>
                      {habit.custom && (
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          aria-label={L(`Remove ${habitTitle}`, `Usuń ${habitTitle}`)}
                          onClick={() => removeHabit(habit.id)}
                          className="text-muted hover:text-bad"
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
              className="flex flex-col gap-3 rounded-xl border border-line bg-raised/40 p-4 sm:flex-row sm:items-end"
            >
              <div className="min-w-0 flex-1 space-y-1.5">
                <label htmlFor={titleInputId} className="micro-label block">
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

              <div className="w-full space-y-1.5 sm:w-44">
                <label htmlFor={categorySelectId} className="micro-label block">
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
                className="sm:h-8"
              >
                {L("Add habit", "Dodaj nawyk")}
              </Button>
            </form>
            {formError && (
              <p role="alert" className="text-sm text-bad">
                {formError}
              </p>
            )}
          </div>
        </Panel>
      </div>
    </Page>
  );
}
