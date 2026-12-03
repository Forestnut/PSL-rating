"use client";

/**
 * What a score rests on, said next to the score.
 *
 * Presentation only: these components read a `ScoreReport` and change nothing in it. The sentences
 * come from the scoring domain (`describeCoverage`, `CoverageGap.action`), which the AI grounding and
 * the exports use as well.
 */
import * as React from "react";
import { AlertTriangle } from "lucide-react";
import { describeCoverage } from "@facelab/domain/scoring/describe";
import {
  INPUT_STATE_LABEL,
  type InputState,
  type MissingInput,
  type NotScoredValue,
  type ScoreReport,
} from "@facelab/domain/scoring/types";
import { Badge } from "@/components/ui/Indicators";
import { Callout, Panel, PanelHeader, Stat } from "@/components/ui/Surfaces";

type CoverageReport = Pick<ScoreReport, "coverage" | "raw"> &
  Partial<Pick<ScoreReport, "photoCoverage" | "partial" | "gaps">>;

const STATE_TONE: Record<InputState, "neutral" | "warn" | "good" | "manual"> = {
  measured: "good",
  overridden: "manual",
  rated: "good",
  "missing-landmark": "warn",
  "no-view": "neutral",
  unrated: "neutral",
  "not-scored": "neutral",
};

export const InputStateBadge = ({ state }: { state: InputState }) => (
  <Badge tone={STATE_TONE[state]} className="shrink-0 whitespace-nowrap">
    <span data-input-state={state}>{INPUT_STATE_LABEL[state]}</span>
  </Badge>
);

/**
 * Shown above a score that rests on less than the partial-model threshold. The score is not hidden
 * and not altered; the notice says how much of the model it covers and what would supply the rest.
 */
export const PartialModelNotice = ({ report, className }: { report: CoverageReport; className?: string }) => {
  const coverage = describeCoverage(report);
  if (!coverage.partial) return null;
  return (
    <div data-testid="partial-model" data-coverage={report.coverage.toFixed(4)}>
      <Callout tone="warn" icon={<AlertTriangle className="h-4 w-4" />} title="Partial model" className={className}>
        <p>
          This score comes from <strong className="text-ink">{coverage.model}</strong> of the scoring model. It
          describes the part that was evaluated and says nothing about the rest.
        </p>
        {coverage.actions.length > 0 && (
          <ul className="mt-1.5 list-disc space-y-0.5 pl-4" data-testid="coverage-actions">
            {coverage.actions.map((action) => (
              <li key={action}>{action}</li>
            ))}
          </ul>
        )}
      </Callout>
    </div>
  );
};

/** The two coverage figures side by side, each with what it answers. */
export const CoverageStats = ({ report }: { report: CoverageReport }) => {
  const coverage = describeCoverage(report);
  return (
    <>
      <div data-testid="model-coverage" data-value={report.coverage.toFixed(4)}>
        <Stat label="Model coverage" value={coverage.model} hint="of the whole scoring model was evaluated" />
      </div>
      <div
        data-testid="photo-coverage"
        data-value={report.photoCoverage === undefined ? "" : report.photoCoverage.toFixed(4)}
      >
        <Stat
          label="Photo coverage"
          value={coverage.photo ?? "—"}
          hint={
            coverage.photo === null
              ? "not recorded by the engine that made this report"
              : "of what the supplied photographs allow"
          }
        />
      </div>
    </>
  );
};

/** One line under a headline score on screens that have no room for the notice. */
export const CoverageNote = ({ report, className }: { report: CoverageReport; className?: string }) => {
  const coverage = describeCoverage(report);
  if (!coverage.note) return null;
  return (
    <p className={className ?? "text-sm leading-snug text-warn"} data-testid="coverage-note">
      {coverage.note}
    </p>
  );
};

/** Custom metrics: computed, listed, and unable to move a score — said where they are shown. */
export const NotScoredPanel = ({ items }: { items: readonly NotScoredValue[] }) => {
  if (items.length === 0) return null;
  return (
    <Panel>
      <PanelHeader
        title={`Computed, not scored · ${items.length}`}
        subtitle="These values are shown for reference. No profile gives them weight, so they are in no pillar and no region and cannot change a score."
        dense
      />
      <div className="divide-y divide-line/60" data-testid="not-scored" data-count={items.length}>
        {items.map((item) => (
          <div
            key={item.id}
            className="flex items-center justify-between gap-3 px-3 py-1.5 text-sm"
            data-not-scored={item.id}
            title={item.reason}
          >
            <span className="min-w-0 truncate text-muted">
              {item.label} <span className="numeric text-faint">{item.id}</span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <span className="numeric text-ink">{item.formattedValue ?? "—"}</span>
              <InputStateBadge state="not-scored" />
            </span>
          </div>
        ))}
      </div>
    </Panel>
  );
};

/** The state of a missing input, falling back for reports stored before states existed. */
export const stateOfMissing = (item: MissingInput): InputState =>
  item.state ?? (item.kind === "feature" ? "unrated" : "missing-landmark");
