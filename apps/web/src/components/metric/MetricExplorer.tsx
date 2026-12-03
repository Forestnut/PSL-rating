import { LOW_RELIABILITY_THRESHOLD } from "@facelab/domain/landmarks/correction";
import * as React from "react";
import { Filter } from "lucide-react";
import type { MetricResult } from "@facelab/domain/metrics/types";
import type { ViewType } from "@facelab/domain/landmarks/types";
import { MetricTable } from "./MetricTable";
import { SearchInput, SegmentedControl, Select } from "@/components/ui/Controls";
import { Badge } from "@/components/ui/Indicators";
import { cn } from "@/lib/utils";

type FilterKey = "all" | "flagged" | "low" | "missing";
type SortKey = "group" | "score-asc" | "score-desc" | "name";

const FILTERS: { value: FilterKey; label: string; hint: string }[] = [
  { value: "all", label: "All", hint: "Every metric evaluated for this view" },
  { value: "flagged", label: "Outside range", hint: "Metrics scoring below 70" },
  { value: "low", label: "Low confidence", hint: "Reliability below 70% — check landmarks" },
  { value: "missing", label: "No value", hint: "Missing landmarks or unsupported view" },
];

export const MetricExplorer = ({
  results,
  description,
  showViewFilter = false,
  groupBy = "group",
}: {
  results: readonly MetricResult[];
  description?: string;
  showViewFilter?: boolean;
  groupBy?: "group" | "category";
}) => {
  const [query, setQuery] = React.useState("");
  const [filter, setFilter] = React.useState<FilterKey>("all");
  const [sort, setSort] = React.useState<SortKey>("group");
  const [view, setView] = React.useState<ViewType | "all">("all");

  const counts = React.useMemo(
    () => ({
      all: results.length,
      flagged: results.filter((r) => r.score !== null && r.score < 70).length,
      low: results.filter((r) => r.value !== null && r.reliability < LOW_RELIABILITY_THRESHOLD).length,
      missing: results.filter((r) => r.value === null).length,
    }),
    [results],
  );

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = results.filter((result) => {
      if (view !== "all" && result.view !== view) return false;
      if (filter === "flagged" && !(result.score !== null && result.score < 70)) return false;
      if (filter === "low" && !(result.value !== null && result.reliability < LOW_RELIABILITY_THRESHOLD)) return false;
      if (filter === "missing" && result.value !== null) return false;
      if (!q) return true;
      return (
        result.label.toLowerCase().includes(q) ||
        result.metricId.toLowerCase().includes(q) ||
        result.group.toLowerCase().includes(q)
      );
    });
    if (sort === "score-asc") {
      list = [...list].sort((a, b) => (a.score ?? 101) - (b.score ?? 101));
    } else if (sort === "score-desc") {
      list = [...list].sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    } else if (sort === "name") {
      list = [...list].sort((a, b) => a.label.localeCompare(b.label));
    }
    return list;
  }, [results, query, filter, sort, view]);

  const views = React.useMemo(() => [...new Set(results.map((r) => r.view))], [results]);

  return (
    <div className="panel overflow-hidden">
      <div className="border-b border-line px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder="Filter metrics by name…"
            className="w-full sm:w-56"
          />
          <SegmentedControl
            value={filter}
            onChange={setFilter}
            size="sm"
            wrap
            options={FILTERS.map((f) => ({
              value: f.value,
              label: (
                <span className="inline-flex items-center gap-1">
                  {f.label}
                  <span className="numeric text-2xs text-faint">{counts[f.value]}</span>
                </span>
              ),
              hint: f.hint,
            }))}
          />
          {showViewFilter && views.length > 1 && (
            <Select
              value={view}
              onChange={(event) => setView(event.target.value as ViewType | "all")}
              className="h-7 w-[130px] text-sm"
            >
              <option value="all">All views</option>
              {views.map((v) => (
                <option key={v} value={v}>
                  {v === "threeQuarter" ? "Three-quarter" : v === "front" ? "Front" : "Side"}
                </option>
              ))}
            </Select>
          )}
          <div className="ml-auto flex items-center gap-2">
            <span className="hidden items-center gap-1 text-xs text-faint sm:inline-flex">
              <Filter className="h-3 w-3" /> sort
            </span>
            <Select
              value={sort}
              onChange={(event) => setSort(event.target.value as SortKey)}
              className="h-7 w-[150px] text-sm"
            >
              <option value="group">Grouped</option>
              <option value="score-asc">Worst score first</option>
              <option value="score-desc">Best score first</option>
              <option value="name">Name (A–Z)</option>
            </Select>
          </div>
        </div>
        {(description || filtered.length !== results.length) && (
          <div className="mt-1.5 flex items-center gap-2 text-xs text-faint">
            {description}
            {filtered.length !== results.length && (
              <Badge tone="neutral">
                {filtered.length} / {results.length} shown
              </Badge>
            )}
          </div>
        )}
      </div>
      <div className={cn(sort === "group" ? "" : "px-0")}>
        <MetricTable results={filtered} groupBy={sort === "group" ? groupBy : "none"} />
      </div>
    </div>
  );
};
