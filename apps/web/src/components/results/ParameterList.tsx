import * as React from "react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { Link } from "react-router";
import { ArrowUpRight, Search } from "lucide-react";
import type { MetricResult } from "@facelab/domain/metrics/types";
import { METRIC_BY_ID } from "@facelab/domain/metrics/registry";
import { EVIDENCE_HINT, EVIDENCE_LABEL, formatReference } from "@facelab/domain/metrics/reference";
import { LOW_RELIABILITY_THRESHOLD } from "@facelab/domain/landmarks/correction";
import { scoreColor } from "@/components/ui/DataViz";
import { Glass } from "@/components/ui/Glass";
import { cn } from "@/lib/utils";
import { RangeMeter } from "./RangeMeter";
import { needsAttention } from "./model";

type Sort = "default" | "worst" | "best";
const SORTS: { id: Sort; label: string }[] = [
  { id: "worst", label: "Needs attention first" },
  { id: "default", label: "Grouped by region" },
  { id: "best", label: "Strongest first" },
];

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
      "focusring whitespace-nowrap rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors",
      active
        ? "border-transparent bg-ink text-canvas"
        : "border-line/80 bg-panel/40 text-muted hover:bg-panel/80 hover:text-ink",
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
  /** Something that belongs above this list only (the reference presentation for dimorphism). */
  header?: React.ReactNode;
}) => {
  const reduced = useReducedMotion();
  const [query, setQuery] = React.useState("");
  const [region, setRegion] = React.useState<string>("all");
  const [sort, setSort] = React.useState<Sort>("worst");
  const [onlyFlagged, setOnlyFlagged] = React.useState(false);

  const regions = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of results) counts.set(r.group, (counts.get(r.group) ?? 0) + 1);
    return [...counts.entries()];
  }, [results]);

  // A tab with other regions must not keep a region that is not there.
  React.useEffect(() => {
    if (region !== "all" && !regions.some(([name]) => name === region)) setRegion("all");
  }, [regions, region]);

  const flagged = results.filter(needsAttention).length;

  const shown = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = results.filter((r) => {
      if (region !== "all" && r.group !== region) return false;
      if (onlyFlagged && !needsAttention(r)) return false;
      return !q || r.label.toLowerCase().includes(q) || r.group.toLowerCase().includes(q);
    });
    if (sort === "worst") list = [...list].sort((a, b) => (a.score ?? 101) - (b.score ?? 101));
    if (sort === "best") list = [...list].sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    return list;
  }, [results, query, region, sort, onlyFlagged]);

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
    <Glass className="flex flex-col overflow-hidden">
      <div className="space-y-3 border-b border-line/50 p-3">
        {header}
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-[10rem] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find a measurement"
              aria-label="Find a measurement"
              className="focusring h-10 w-full rounded-full border border-line/70 bg-panel/50 pl-9 pr-3 text-[14px] text-ink placeholder:text-faint"
            />
          </label>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            aria-label="Sort measurements"
            className="focusring h-10 rounded-full border border-line/70 bg-panel/50 px-3 text-[14px] text-ink"
          >
            {SORTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        {(regions.length > 1 || flagged > 0) && (
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5" role="group" aria-label="Filter by region">
            <Chip active={region === "all" && !onlyFlagged} onClick={() => (setRegion("all"), setOnlyFlagged(false))}>
              All {results.length}
            </Chip>
            {flagged > 0 && (
              <Chip active={onlyFlagged} onClick={() => setOnlyFlagged((v) => !v)}>
                Needs attention {flagged}
              </Chip>
            )}
            {regions.length > 1 &&
              regions.map(([name, count]) => (
                <Chip key={name} active={region === name} onClick={() => setRegion(region === name ? "all" : name)}>
                  {name} {count}
                </Chip>
              ))}
          </div>
        )}
      </div>

      {shown.length === 0 ? (
        <div className="p-8 text-center text-sm leading-relaxed text-muted">
          {results.length === 0 ? emptyMessage : "No measurement matches. Clear the search or the filters."}
        </div>
      ) : (
        <LayoutGroup>
          <div ref={listRef} className="max-h-[calc(100svh-17rem)] min-h-[20rem] overflow-y-auto p-1.5">
            {shown.map((r, index) => {
              const selected = r.metricId === selectedId;
              const def = METRIC_BY_ID[r.metricId];
              const lowReliability = r.value !== null && r.reliability < LOW_RELIABILITY_THRESHOLD;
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
                      className="absolute inset-0 rounded-xl bg-panel/90 shadow-[0_6px_22px_-10px_rgba(28,40,74,0.35),inset_0_1px_0_rgba(255,255,255,0.9)]"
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
                    className="focusring relative grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-2 rounded-xl px-3 py-2.5 text-left sm:grid-cols-[minmax(0,1.25fr)_4.5rem_minmax(7rem,1fr)_2.5rem]"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-[15px] font-medium text-ink">{r.label}</span>
                      <span className="block truncate text-[12px] text-faint">{r.group}</span>
                    </span>
                    <span className="numeric text-right text-[13px] text-muted sm:order-none">{r.formatted}</span>
                    <span className="order-last col-span-3 sm:order-none sm:col-span-1">
                      <RangeMeter
                        value={r.value}
                        reference={r.reference}
                        score={r.score}
                        delay={Math.min(index, 12) * 0.03}
                      />
                    </span>
                    <span
                      className="numeric text-right text-[19px] font-semibold"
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
                        <div className="space-y-3 px-3 pb-3 pt-0.5">
                          <p className="max-w-prose text-[14px] leading-relaxed text-muted">{meaning(r)}</p>
                          <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[14px] sm:grid-cols-3">
                            <div>
                              <dt className="text-[12px] text-faint">Reference</dt>
                              <dd className="numeric text-ink">{formatReference(r.reference, r.unit)}</dd>
                            </div>
                            {r.deviation && (
                              <div>
                                <dt className="text-[12px] text-faint">Against reference</dt>
                                <dd className="numeric text-ink">
                                  {r.deviation.direction === "inside"
                                    ? "Inside"
                                    : `${r.deviation.relative > 0 ? "+" : ""}${(r.deviation.relative * 100).toFixed(0)}%`}
                                </dd>
                              </div>
                            )}
                            {def && (
                              <div className="col-span-2 sm:col-span-3" data-testid="metric-evidence">
                                <dt className="text-[12px] text-faint">Where the reference comes from</dt>
                                <dd className="text-ink" title={EVIDENCE_HINT[def.evidence]}>
                                  {EVIDENCE_LABEL[def.evidence]}
                                  {def.source ? ` · ${def.source}` : " · no single source; see the notes on norms"}
                                </dd>
                              </div>
                            )}
                            <div>
                              <dt className="text-[12px] text-faint">Reliability</dt>
                              <dd className={cn("numeric", lowReliability ? "text-warn" : "text-ink")}>
                                {Math.round(r.reliability * 100)}%{lowReliability ? " · check landmarks" : ""}
                              </dd>
                            </div>
                          </dl>
                          {def?.formula && <p className="numeric text-[12px] text-faint">{def.formula}</p>}
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => onOpenDetail(r.metricId)}
                              className="focusring inline-flex items-center gap-1 rounded-full bg-ink px-4 py-2 text-[13px] font-medium text-canvas"
                            >
                              Full details <ArrowUpRight className="h-3.5 w-3.5" />
                            </button>
                            <Link
                              to={editorHref(r)}
                              className="focusring tap-link rounded-full border border-line/80 px-4 py-2 text-[13px] font-medium text-muted hover:text-ink"
                            >
                              Check landmarks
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
    </Glass>
  );
};
