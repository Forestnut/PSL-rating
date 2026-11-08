"use client";

/**
 * Compact banner for "metric focus" in the landmark editor.
 *
 * It answers the two questions the editor previously could not: *which* construction is being inspected,
 * and what the current value/score/reliability are while the landmarks move.
 */
import * as React from "react";
import { Info, Target, X } from "lucide-react";
import type { MetricDef } from "@/domain/metrics/types";
import type { MetricResult } from "@/domain/metrics/types";
import type { ViewType } from "@/domain/landmarks/types";
import { VIEW_LABEL } from "@/domain/landmarks/types";
import { ScorePill } from "@/components/ui/Indicators";
import { IconButton } from "@/components/ui/Button";

export const MetricFocusBanner = ({
  definition,
  result,
  view,
  hasConstruction,
  onClear,
  onOpenDetail,
  focusedView,
}: {
  definition: MetricDef;
  result: MetricResult | undefined;
  view: ViewType;
  hasConstruction: boolean;
  onClear: () => void;
  onOpenDetail: () => void;
  /** The view the visible result was computed for (may differ from the editor view when missing data). */
  focusedView?: ViewType;
}) => (
  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-accent/25 bg-accent/[0.05] px-3 py-1.5 text-[11px]">
    <Target className="h-3.5 w-3.5 shrink-0 text-accent" />
    <span className="font-medium text-ink">{definition.label}</span>
    <span className="rounded border border-line px-1 text-[8.5px] uppercase tracking-wide text-faint">
      {VIEW_LABEL[view]}
    </span>
    {result && result.view === view ? (
      <>
        <span className="numeric text-accent">{result.formatted}</span>
        <ScorePill score={result.score} />
        <span className="numeric text-[10px] text-faint">
          reliability {Math.round(result.reliability * 100)}%
        </span>
      </>
    ) : (
      <span className="text-[10.5px] text-faint">
        No value on this view{focusedView && focusedView !== view ? ` — computed on the ${focusedView} view` : ""}.
      </span>
    )}
    {!hasConstruction && (
      <span className="inline-flex items-center gap-1 text-[10px] text-warn">
        <Info className="h-3 w-3" />
        {definition.overlay
          ? "construction overlay could not be built for these landmarks — source landmarks shown"
          : "no dedicated overlay — source landmarks shown"}
      </span>
    )}
    <span className="min-w-0 flex-1 truncate text-[10px] text-faint" title={definition.formula}>
      {definition.formula}
    </span>
    <button onClick={onOpenDetail} className="text-[10.5px] text-accent hover:underline">
      Details
    </button>
    <IconButton label="Clear metric focus" size="xs" onClick={onClear}>
      <X className="h-3 w-3" />
    </IconButton>
  </div>
);
