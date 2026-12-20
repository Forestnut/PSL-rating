import * as React from "react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { useExpertMode } from "@/hooks/useExpertMode";
import { Link } from "react-router";
import { ArrowUpRight, ChevronDown, Search } from "lucide-react";
import type { MetricResult } from "@facelab/domain/metrics/types";
import { METRIC_BY_ID } from "@facelab/domain/metrics/registry";
import { EVIDENCE_HINT, EVIDENCE_LABEL, formatReference } from "@facelab/domain/metrics/reference";
import { LOW_RELIABILITY_THRESHOLD } from "@facelab/domain/landmarks/correction";
import { scoreColor } from "@/components/ui/DataViz";
import { Select } from "@/components/ui/Controls";
import { pickLocale, useLocale } from "@/lib/i18n";
import { localizeMetricGroup, localizeMetricLabel } from "@/lib/metricLabels";
import { cn } from "@/lib/utils";
import { RangeMeter } from "./RangeMeter";
import { needsAttention } from "./model";

type Sort = "default" | "worst" | "best";

const meaning = (r: MetricResult): string | undefined => {
  const def = METRIC_BY_ID[r.metricId];
  if (!def) return undefined;
  const direction = r.deviation?.direction;
  if (direction === "below") return def.interpretation.low ?? def.description;
  if (direction === "above") return def.interpretation.high ?? def.description;
  return def.interpretation.typical ?? def.description;
};

const Chip = ({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button
    type="button"
    aria-pressed={active}
    onClick={onClick}
    className={cn(
      "focusring min-h-[38px] shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors sm:min-h-0 sm:px-3 sm:py-1",
      active
        ? "border-transparent bg-ink text-canvas"
        : "border-line/70 bg-panel text-muted hover:bg-raised hover:text-ink",
    )}
  >
    {children}
  </button>
);

export const ParameterList = ({
  results,
  selectedId,
  onSelect,
  onOpenDetail,
  editorHref,
  emptyMessage,
  header,
}: {
  results: readonly MetricResult[];
  selectedId: string | null;
  onSelect: (metricId: string) => void;
  onOpenDetail: (metricId: string) => void;
  editorHref: (result: MetricResult) => string;
  emptyMessage: React.ReactNode;
  header?: React.ReactNode;
}) => {
  const reduced = useReducedMotion();
  const expertMode = useExpertMode();
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });
  const [query, setQuery] = React.useState("");
  const [region, setRegion] = React.useState<string>("all");
  const [sort, setSort] = React.useState<Sort>("worst");
  const [onlyFlagged, setOnlyFlagged] = React.useState(false);

  const sorts: { id: Sort; label: string }[] = [
    { id: "worst", label: L("Needs attention first", "Najpierw do uwagi") },
    { id: "default", label: L("Grouped by region", "Według obszaru") },
    { id: "best", label: L("Strongest first", "Najpierw najmocniejsze") },
  ];

  const regions = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of results) counts.set(r.group, (counts.get(r.group) ?? 0) + 1);
    return [...counts.entries()];
  }, [results]);

  React.useEffect(() => {
    if (region !== "all" && !regions.some(([name]) => name === region)) setRegion("all");
  }, [regions, region]);

  const flagged = results.filter(needsAttention).length;

  const shown = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = results.filter((r) => {
      if (region !== "all" && r.group !== region) return false;
      if (onlyFlagged && !needsAttention(r)) return false;
      if (!q) return true;
      const locLabel = localizeMetricLabel(r.metricId, r.label, locale).toLowerCase();
      const locGroup = localizeMetricGroup(r.group, locale).toLowerCase();
      return (
        r.label.toLowerCase().includes(q) ||
        r.group.toLowerCase().includes(q) ||
        locLabel.includes(q) ||
        locGroup.includes(q)
      );
    });
    if (sort === "worst") list = [...list].sort((a, b) => (a.score ?? 101) - (b.score ?? 101));
    if (sort === "best") list = [...list].sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    return list;
  }, [results, query, region, sort, onlyFlagged, locale]);

  const listRef = React.useRef<HTMLDivElement>(null);
  const move = (event: React.KeyboardEvent, index: number) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const next = shown[index + (event.key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    onSelect(next.metricId);
    listRef.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(next.metricId)}"]`)?.focus();
  };

  return (
    <div className="panel min-w-0 flex flex-col overflow-hidden border-line/70">
      <div className="space-y-3 border-b border-line/70 p-3.5 sm:p-4">
        {header}
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-[10rem] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={L("Find a measurement", "Szukaj pomiaru")}
              aria-label={L("Find a measurement", "Szukaj pomiaru")}
              className="focusring h-11 w-full rounded-full border border-line/70 bg-canvas pl-9 pr-3 text-sm text-ink placeholder:text-faint sm:h-9"
            />
          </label>
          <Select
            compact
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            aria-label={L("Sort measurements", "Sortuj pomiary")}
            className="h-11 w-auto text-xs sm:h-9"
          >
            {sorts.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </Select>
        </div>
        {(regions.length > 1 || flagged > 0) && (
          <div
            className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5"
            role="group"
            aria-label={L("Filter by region", "Filtruj według obszaru")}
          >
            <Chip active={region === "all" && !onlyFlagged} onClick={() => (setRegion("all"), setOnlyFlagged(false))}>
              {L("All", "Wszystkie")} {results.length}
            </Chip>
            {flagged > 0 && (
              <Chip active={onlyFlagged} onClick={() => setOnlyFlagged((v) => !v)}>
                {L("Needs attention", "Do uwagi")} {flagged}
              </Chip>
            )}
            {regions.length > 1 &&
              regions.map(([name, count]) => (
                <Chip key={name} active={region === name} onClick={() => setRegion(region === name ? "all" : name)}>
                  {localizeMetricGroup(name, locale)} {count}
                </Chip>
              ))}
          </div>
        )}
      </div>

      {shown.length === 0 ? (
        <div className="p-8 text-center text-sm leading-relaxed text-muted">
          {results.length === 0
            ? emptyMessage
            : L(
                "No measurement matches. Clear the search or filters.",
                "Brak wyników. Wyczyść wyszukiwanie lub filtry.",
              )}
        </div>
      ) : (
        <LayoutGroup>
          <div ref={listRef} className="max-h-[calc(100svh-18rem)] min-h-[20rem] overflow-y-auto p-1.5">
            {shown.map((r, index) => {
              const selected = r.metricId === selectedId;
              const def = METRIC_BY_ID[r.metricId];
              const lowReliability = r.value !== null && r.reliability < LOW_RELIABILITY_THRESHOLD;
              const displayLabel = localizeMetricLabel(r.metricId, r.label, locale);
              const displayGroup = localizeMetricGroup(r.group, locale);
              return (
                <div key={r.metricId} className="relative rounded-xl">
                  {selected && r.score !== null && (
                    <span
                      aria-hidden
                      className="absolute bottom-3 left-0 top-3 z-[1] w-[3px] rounded-full"
                      style={{ background: scoreColor(r.score) }}
                    />
                  )}
                  {selected && (
                    <motion.div
                      layoutId="row-highlight"
                      className="absolute inset-0 rounded-xl border border-line/70 bg-raised/70"
                      transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 36 }}
                    />
                  )}
                  <button
                    type="button"
                    data-row={r.metricId}
                    data-testid="parameter-row"
                    aria-pressed={selected}
                    onClick={() => onSelect(r.metricId)}
                    onKeyDown={(e) => move(e, index)}
                    className="focusring relative grid min-h-[56px] w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-2 rounded-xl px-3.5 py-2.5 text-left sm:grid-cols-[minmax(0,1.25fr)_4.5rem_minmax(7rem,1fr)_2.5rem]"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-ink">{displayLabel}</span>
                      <span className="block truncate text-xs text-faint">{displayGroup}</span>
                    </span>
                    <span className="numeric text-right text-xs text-muted sm:order-none">{r.formatted}</span>
                    <span className="order-last col-span-3 sm:order-none sm:col-span-1">
                      <RangeMeter
                        value={r.value}
                        reference={r.reference}
                        score={r.score}
                        delay={Math.min(index, 12) * 0.03}
                      />
                    </span>
                    <span
                      className="numeric text-right text-lg font-semibold"
                      style={{ color: r.score === null ? undefined : scoreColor(r.score) }}
                    >
                      {r.score === null ? <span className="text-faint">—</span> : Math.round(r.score)}
                    </span>
                  </button>
                  <AnimatePresence initial={false}>
                    {selected && (
                      <motion.div
                        key="detail"
                        initial={reduced ? false : { height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
                        transition={{ type: "spring", stiffness: 300, damping: 34 }}
                        className="relative overflow-hidden"
                      >
                        <div className="space-y-3 px-3.5 pb-3.5 pt-1">
                          <p className="max-w-prose text-sm leading-relaxed text-muted">{meaning(r)}</p>
                          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-3">
                            <div>
                              <dt className="text-faint">{L("Target range", "Zakres odniesienia")}</dt>
                              <dd className="numeric mt-0.5 font-medium text-ink">
                                {formatReference(r.reference, r.unit)}
                              </dd>
                            </div>
                            {r.deviation && (
                              <div>
                                <dt className="text-faint">{L("Position", "Odchylenie")}</dt>
                                <dd className="numeric mt-0.5 font-medium text-ink">
                                  {r.deviation.direction === "inside"
                                    ? L("In range", "W normie")
                                    : `${r.deviation.relative > 0 ? "+" : ""}${(r.deviation.relative * 100).toFixed(0)}%`}
                                </dd>
                              </div>
                            )}
                            <div>
                              <dt className="text-faint">{L("Confidence", "Pewność")}</dt>
                              <dd
                                className={cn("numeric mt-0.5 font-medium", lowReliability ? "text-warn" : "text-ink")}
                              >
                                {Math.round(r.reliability * 100)}%
                                {lowReliability ? L(" · check points", " · sprawdź punkty") : ""}
                              </dd>
                            </div>
                          </dl>

                          {expertMode && (def?.formula || def?.source || def?.evidence) && (
                            <details className="group rounded-lg border border-line/70 bg-canvas/60 px-3 py-2">
                              <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-medium text-muted hover:text-ink">
                                <span>{L("Methodology & formula", "Metodologia i wzór")}</span>
                                <ChevronDown
                                  className="h-3.5 w-3.5 transition-transform group-open:rotate-180"
                                  aria-hidden
                                />
                              </summary>
                              <div className="mt-2 space-y-1.5 border-t border-line/60 pt-2 text-xs text-muted">
                                {def && (
                                  <div data-testid="metric-evidence">
                                    <span className="text-faint">{L("Reference basis: ", "Podstawa normy: ")}</span>
                                    <span className="text-ink" title={EVIDENCE_HINT[def.evidence]}>
                                      {EVIDENCE_LABEL[def.evidence]}
                                      {def.source
                                        ? ` · ${def.source}`
                                        : L(" · heuristic estimate", " · szacunek heurystyczny")}
                                    </span>
                                  </div>
                                )}
                                {def?.formula && (
                                  <p className="numeric break-words rounded bg-raised px-2 py-1 text-2xs text-faint">
                                    {def.formula}
                                  </p>
                                )}
                              </div>
                            </details>
                          )}

                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => onOpenDetail(r.metricId)}
                              className="focusring inline-flex min-h-[44px] items-center gap-1 rounded-full bg-ink px-4 py-1.5 text-xs font-medium text-canvas transition-colors hover:bg-ink/85 sm:min-h-0"
                            >
                              {L("Full details", "Szczegóły")} <ArrowUpRight className="h-3.5 w-3.5" />
                            </button>
                            <Link
                              to={editorHref(r)}
                              className="focusring tap-link inline-flex min-h-[44px] items-center rounded-full border border-line/70 bg-panel px-4 py-1.5 text-xs font-medium text-muted transition-colors hover:text-ink sm:min-h-0"
                            >
                              {L("Check landmarks", "Sprawdź punkty")}
                            </Link>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        </LayoutGroup>
      )}
    </div>
  );
};
