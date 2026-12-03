/**
 * What a score rests on, said next to the score.
 *
 * Presentation only: these components read a `ScoreReport` and change nothing in it. The sentences
 * come from the scoring domain (`describeCoverage`, `CoverageGap.action`), which the AI grounding and
 * the exports use as well.
 */
import * as React from "react";
import { AlertTriangle } from "lucide-react";
import { describeCoverage, describeRange } from "@facelab/domain/scoring/describe";
import { formatScaled } from "@facelab/domain/scoring/aggregate";
import {
  INPUT_STATE_LABEL,
  type InputState,
  type MissingInput,
  type NotScoredValue,
  type ScoreReport,
} from "@facelab/domain/scoring/types";
import { Badge } from "@/components/ui/Indicators";
import { cn } from "@/lib/utils";
import { Callout, Panel, PanelHeader, Stat } from "@/components/ui/Surfaces";

type CoverageReport = Pick<ScoreReport, "coverage" | "raw"> &
  Partial<Pick<ScoreReport, "photoCoverage" | "partial" | "gaps" | "basis" | "range">>;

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
 * Shown above a score that is missing an input it asks for. The score is not hidden and not altered;
 * the notice says what it rests on and what would supply the rest — and, on the Scoring page, where
 * it could lie (`scale`: decision P2).
 */
export const PartialModelNotice = ({
  report,
  scale,
  className,
}: {
  report: CoverageReport;
  scale?: ScoreReport["scale"];
  className?: string;
}) => {
  const coverage = describeCoverage(report);
  if (!coverage.partial) return null;
  const range = scale ? describeRange(report) : null;
  return (
    <div data-testid="partial-model" data-coverage={report.coverage.toFixed(4)}>
      <Callout tone="warn" icon={<AlertTriangle className="h-4 w-4" />} title="Partial score" className={className}>
        {report.basis ? (
          <p>
            This score rests on{" "}
            <strong className="text-ink">
              {report.basis.scored} of the {report.basis.asked} inputs
            </strong>{" "}
            the profile asks for. It describes those and says nothing about the rest.
          </p>
        ) : (
          <p>
            This score comes from <strong className="text-ink">{coverage.model}</strong> of the scoring model. It
            describes the part that was evaluated and says nothing about the rest.
          </p>
        )}
        {range && scale && (
          <p
            className="mt-1"
            data-testid="score-range"
            data-low={range.low.toFixed(4)}
            data-high={range.high.toFixed(4)}
          >
            With every missing input at 0 it would be{" "}
            <strong className="numeric text-ink">{formatScaled(range.low, scale)}</strong>; with every one at 100,{" "}
            <strong className="numeric text-ink">{formatScaled(range.high, scale)}</strong>.
          </p>
        )}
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

/**
 * One line under a headline score: what it rests on (decision P1) — "from 61 of 123 inputs · 30 need
 * a side photograph · 32 features not rated", or "complete · all 123 inputs". A report stored before
 * 0.6.0 counted no inputs; for it the line appears only when the score is partial.
 */
export const CoverageNote = ({ report, className }: { report: CoverageReport; className?: string }) => {
  const coverage = describeCoverage(report);
  const text = coverage.headline ?? coverage.note;
  if (!text || report.raw === null) return null;
  return (
    <p
      className={cn("text-sm leading-snug", coverage.partial ? "text-warn" : "text-faint", className)}
      data-testid="coverage-note"
      data-partial={coverage.partial ? "true" : "false"}
    >
      {text}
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
