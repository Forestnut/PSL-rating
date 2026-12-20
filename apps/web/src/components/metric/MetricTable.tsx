import { LOW_RELIABILITY_THRESHOLD } from "@facelab/domain/landmarks/correction";
import * as React from "react";
import { Info } from "lucide-react";
import { METRIC_BY_ID } from "@facelab/domain/metrics/registry";
import type { MetricResult } from "@facelab/domain/metrics/types";
import { viewList } from "@facelab/domain/scoring/engine";
import { ConfidenceBar, ProvenanceBadge, ScorePill } from "@/components/ui/Indicators";
import { RangeBar } from "@/components/ui/DataViz";
import { pickLocale, useLocale } from "@/lib/i18n";
import { localizeMetricGroup, localizeMetricLabel, localizePillarLabel } from "@/lib/metricLabels";
import { cn } from "@/lib/utils";
import { useUIStore } from "@/store/ui";

const Row = ({ result, onOpen }: { result: MetricResult; onOpen: (id: string) => void }) => {
  const locale = useLocale();
  const def = METRIC_BY_ID[result.metricId];
  const lowReliability = result.reliability < LOW_RELIABILITY_THRESHOLD;
  const label = localizeMetricLabel(result.metricId, result.label, locale);
  const group = localizeMetricGroup(result.group, locale);
  return (
    <tr
      className="group cursor-pointer border-b border-line/60 transition-colors last:border-0 hover:bg-raised/40"
      onClick={() => onOpen(result.metricId)}
    >
      <td className="max-w-[240px] py-2 pl-3 pr-2">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-base text-ink">{label}</span>
          <Info className="h-3 w-3 shrink-0 text-faint opacity-0 transition-opacity group-hover:opacity-100" />
        </div>
        <div className="truncate text-xs text-faint">
          {def?.abbreviation ? `${def.abbreviation} · ` : ""}
          {group}
          {/* A front metric read from a three-quarter image is not a front-view value. */}
          {result.sourceView && (
            <span
              data-source-view={result.sourceView}
              title={`This ${viewList([result.view])}-view metric was measured on the ${viewList([result.sourceView])} image.`}
            >
              {" "}
              · measured on the {viewList([result.sourceView])} image
            </span>
          )}
        </div>
      </td>
      <td className="w-[92px] px-2 py-2">
        <div className="numeric text-base text-ink">{result.formatted}</div>
        <div className="text-2xs uppercase tracking-wider text-faint">{result.unit}</div>
      </td>
      <td className="hidden w-[220px] px-2 py-2 lg:table-cell">
        <RangeBar
          value={result.value}
          reference={result.reference}
          unit={result.unit}
          score={result.score}
          compact
          showLabels={false}
        />
      </td>
      <td className="w-[64px] px-2 py-2 text-right">
        <ScorePill score={result.score} />
        {/* A custom metric can have a reference band and therefore a score; no profile gives it weight. */}
        {!def && result.category === "custom" && (
          <div
            className="mt-0.5 text-2xs uppercase tracking-wider text-faint"
            data-not-scored={result.metricId}
            title="Custom metrics are shown for reference. No profile gives them weight, so they cannot change a score."
          >
            not scored
          </div>
        )}
      </td>
      <td className="hidden w-[104px] px-2 py-2 xl:table-cell">
        <div className="flex flex-col items-end gap-1">
          <ConfidenceBar value={result.reliability} />
          {lowReliability && <span className="text-2xs uppercase tracking-wider text-warn">low conf.</span>}
        </div>
      </td>
      <td className="hidden w-[92px] px-2 py-2 text-right md:table-cell">
        <ProvenanceBadge provenance={result.provenance} withHint={false} />
      </td>
    </tr>
  );
};

/**
 * One metric as a block, for a screen too narrow for the table's columns. It carries everything the
 * widest table shows — value, reference range, score, reliability, source — where the table used to
 * drop the reference range, the reliability and the source one after another as the screen narrowed,
 * and scrolled sideways with only the names in view below 372 px.
 */
const Block = ({ result, onOpen }: { result: MetricResult; onOpen: (id: string) => void }) => {
  const locale = useLocale();
  const def = METRIC_BY_ID[result.metricId];
  const lowReliability = result.reliability < LOW_RELIABILITY_THRESHOLD;
  const label = localizeMetricLabel(result.metricId, result.label, locale);
  const group = localizeMetricGroup(result.group, locale);
  return (
    <li className="border-b border-line/60 last:border-0" data-metric-block={result.metricId} data-view={result.view}>
      <button
        type="button"
        onClick={() => onOpen(result.metricId)}
        className="block w-full px-3 py-2.5 text-left transition-colors hover:bg-raised/40 focusring"
      >
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0">
            <span className="block text-base leading-snug text-ink" data-part="name">
              {label}
            </span>
            <span className="mt-0.5 block text-xs leading-snug text-faint">
              {def?.abbreviation ? `${def.abbreviation} · ` : ""}
              {group}
              {result.sourceView && (
                <span data-source-view={result.sourceView}>
                  {" "}
                  · measured on the {viewList([result.sourceView])} image
                </span>
              )}
            </span>
          </span>
          <span className="shrink-0 text-right" data-part="score">
            <ScorePill score={result.score} />
            {!def && result.category === "custom" && (
              <span
                className="mt-0.5 block text-2xs uppercase tracking-wider text-faint"
                data-not-scored={result.metricId}
              >
                not scored
              </span>
            )}
          </span>
        </span>
        <span className="mt-2 flex items-baseline gap-1.5" data-part="value">
          <span className="numeric text-md text-ink">{result.formatted}</span>
          <span className="text-2xs uppercase tracking-wider text-faint">{result.unit}</span>
        </span>
        <span className="mt-1.5 block" data-part="reference">
          <RangeBar value={result.value} reference={result.reference} unit={result.unit} score={result.score} compact />
        </span>
        <span className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          <span className="inline-flex items-center gap-2 text-xs text-faint" data-part="reliability">
            reliability <ConfidenceBar value={result.reliability} showLabel />
            {lowReliability && <span className="text-2xs uppercase tracking-wider text-warn">low conf.</span>}
          </span>
          <span data-part="source">
            <ProvenanceBadge provenance={result.provenance} withHint={false} />
          </span>
        </span>
      </button>
    </li>
  );
};

export const MetricTable = ({
  results,
  onOpen,
  groupBy = "group",
  emptyMessage = "No metrics match the current filters.",
}: {
  results: readonly MetricResult[];
  onOpen?: (metricId: string) => void;
  groupBy?: "group" | "category" | "none";
  emptyMessage?: string;
}) => {
  const locale = useLocale();
  const openMetricDetail = useUIStore((s) => s.openMetricDetail);
  const handleOpen = onOpen ?? ((id: string) => openMetricDetail(id));

  const groups = React.useMemo(() => {
    if (groupBy === "none") return [{ key: "all", label: "", rows: [...results] }];
    const map = new Map<string, MetricResult[]>();
    for (const result of results) {
      const key = groupBy === "category" ? result.category : result.group;
      const list = map.get(key) ?? [];
      list.push(result);
      map.set(key, list);
    }
    return [...map.entries()].map(([key, rows]) => ({
      key,
      label: groupBy === "category" ? localizePillarLabel(key, key, locale) : localizeMetricGroup(key, locale),
      rows,
    }));
  }, [results, groupBy, locale]);

  if (results.length === 0) {
    return <div className="px-3 py-8 text-center text-base text-faint">{emptyMessage}</div>;
  }

  return (
    <>
      {/* Below the `md` breakpoint: blocks. The table needs about 600 px before its columns say anything. */}
      <ul className="md:hidden" data-testid="metric-blocks">
        {groups.map((group) => (
          <React.Fragment key={group.key}>
            {groupBy !== "none" && (
              <li className="bg-canvas/40 px-3 pb-1 pt-2.5">
                <span className="micro-label">{group.label}</span>
                <span className="ml-2 text-xs text-faint">{group.rows.length}</span>
              </li>
            )}
            {group.rows.map((result) => (
              <Block key={`${result.metricId}-${result.view}`} result={result} onOpen={handleOpen} />
            ))}
          </React.Fragment>
        ))}
      </ul>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-line text-2xs uppercase tracking-[0.12em] text-faint">
              <th className="py-2 pl-3 pr-2 font-medium">Metric</th>
              <th className="px-2 py-2 font-medium">Value</th>
              <th className="hidden px-2 py-2 font-medium lg:table-cell">Reference range</th>
              <th className="px-2 py-2 text-right font-medium">Score</th>
              <th className="hidden px-2 py-2 text-right font-medium xl:table-cell">Reliability</th>
              <th className="hidden px-2 py-2 text-right font-medium md:table-cell">Source</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => (
              <React.Fragment key={group.key}>
                {groupBy !== "none" && (
                  <tr className="bg-canvas/40">
                    <td colSpan={6} className="px-3 pb-1 pt-2.5">
                      <span className="micro-label">{group.label}</span>
                      <span className="ml-2 text-xs text-faint">{group.rows.length}</span>
                    </td>
                  </tr>
                )}
                {group.rows.map((result) => (
                  <Row key={`${result.metricId}-${result.view}`} result={result} onOpen={handleOpen} />
                ))}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
};

export const scoreSummary = (results: readonly MetricResult[]) => {
  const scored = results.filter((r) => r.score !== null && r.reliability >= 0.5);
  if (scored.length === 0) return { mean: null as number | null, outside: 0, total: results.length, lowConfidence: 0 };
  const mean = scored.reduce((acc, r) => acc + (r.score ?? 0), 0) / scored.length;
  const outside = scored.filter((r) => (r.score ?? 100) < 70).length;
  const lowConfidence = results.filter((r) => r.value !== null && r.reliability < LOW_RELIABILITY_THRESHOLD).length;
  return { mean, outside, total: results.length, lowConfidence };
};

/** Compact "strongest / weakest" list used on overview screens. */
export const MetricHighlights = ({
  results,
  limit = 5,
  className,
}: {
  results: readonly MetricResult[];
  limit?: number;
  className?: string;
}) => {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });
  const openMetricDetail = useUIStore((s) => s.openMetricDetail);
  const ranked = [...results]
    .filter((r) => r.score !== null && r.value !== null && r.reliability >= 0.5)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const best = ranked.slice(0, limit);
  const worst = [...ranked].reverse().slice(0, limit);

  const list = (items: MetricResult[], tone: "good" | "warn") => (
    <div className="space-y-0.5">
      {items.length === 0 && (
        <div className="px-2 py-3 text-sm text-faint">
          {L("Not enough scored metrics.", "Za mało ocenionych pomiarów.")}
        </div>
      )}
      {items.map((result) => (
        <button
          key={result.metricId}
          onClick={() => openMetricDetail(result.metricId, result.view)}
          className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-raised/60 sm:min-h-0"
        >
          <span className="min-w-0">
            <span className="block truncate text-sm text-ink">
              {localizeMetricLabel(result.metricId, result.label, locale)}
            </span>
            <span className="numeric block text-xs text-faint">{result.formatted}</span>
          </span>
          <span className={cn("numeric text-sm", tone === "good" ? "text-good" : "text-warn")}>
            {(result.score ?? 0).toFixed(0)}
          </span>
        </button>
      ))}
    </div>
  );

  return (
    <div className={cn("grid gap-3 sm:grid-cols-2", className)}>
      <div className="min-w-0">
        <div className="micro-label mb-1.5 px-2">{L("Strongest", "Najmocniejsze")}</div>
        {list(best, "good")}
      </div>
      <div className="min-w-0">
        <div className="micro-label mb-1.5 px-2">{L("Further from reference", "Dalej od normy")}</div>
        {list(worst, "warn")}
      </div>
    </div>
  );
};
