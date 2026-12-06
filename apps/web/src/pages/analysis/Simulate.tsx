import * as React from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { RotateCcw, Wand2 } from "lucide-react";
import { AnalysisGuard } from "@/components/analysis/AnalysisGuard";
import { Page } from "@/components/layout/Page";
import { Glass } from "@/components/ui/Glass";
import { Badge, Delta } from "@/components/ui/Indicators";
import { Callout, EmptyState } from "@/components/ui/Surfaces";
import { Button } from "@/components/ui/Button";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { scoreColor } from "@/components/ui/DataViz";
import { RangeMeter } from "@/components/results/RangeMeter";
import { useActiveAnalysis } from "@/hooks/useAnalysisData";
import { useScoreRequest } from "@/hooks/useScoreRequest";
import { buildPlan, PLAN_DISCLAIMER } from "@facelab/domain/planning/plan";
import { CHANGEABILITY_LABEL } from "@facelab/domain/planning/levers";
import {
  decimalsOf,
  simulate,
  simulationLevers,
  withValue,
  type SimulationLever,
} from "@facelab/domain/planning/simulate";
import { formatValue } from "@facelab/domain/metrics/reference";
import { cn } from "@/lib/utils";

const LeverRow = ({
  lever,
  value,
  score,
  highlighted,
  onChange,
  onReset,
}: {
  lever: SimulationLever;
  value: number;
  score: number | null;
  highlighted: boolean;
  onChange: (value: number) => void;
  onReset: () => void;
}) => {
  const touched = Math.abs(value - lever.current) > lever.step / 2;
  const decimals = decimalsOf(lever.step);
  const ref = React.useRef<HTMLLIElement>(null);
  React.useEffect(() => {
    if (highlighted) ref.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [highlighted]);
  return (
    <li
      ref={ref}
      data-testid="sim-row"
      data-metric={lever.metricId}
      className={cn(
        "space-y-2.5 rounded-2xl border p-3.5 transition-colors",
        touched ? "border-accent/40 bg-accent/[0.05]" : "border-line/60 bg-panel/40",
        highlighted && "ring-2 ring-accent/40",
      )}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <span className="text-[15px] font-medium text-ink">{lever.label}</span>
          <span className="ml-2 text-[12px] text-faint">{CHANGEABILITY_LABEL[lever.changeability]}</span>
        </div>
        <div className="flex items-baseline gap-2 text-[13px]">
          <span className="numeric text-muted">
            {formatValue(lever.current, lever.unit)}
            {touched && " → "}
          </span>
          {touched && (
            <span className="numeric font-semibold text-ink" data-testid="sim-value">
              {formatValue(Number(value.toFixed(decimals)), lever.unit)}
            </span>
          )}
          <span className="numeric font-semibold" style={{ color: scoreColor(score) }}>
            {score === null ? "—" : Math.round(score)}
          </span>
          {touched && (
            <button
              type="button"
              onClick={onReset}
              className="focusring rounded-full p-1 text-faint hover:text-ink"
              aria-label={`Reset ${lever.label}`}
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
      <RangeMeter value={value} reference={lever.reference} score={score} />
      <input
        type="range"
        min={lever.min}
        max={lever.max}
        step={lever.step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="w-full"
        aria-label={`${lever.label}, realistic range ${formatValue(lever.min, lever.unit)} to ${formatValue(lever.max, lever.unit)}`}
      />
      <div className="flex justify-between text-[11px] text-faint">
        <span className="numeric">{formatValue(lever.min, lever.unit)}</span>
        <span className="numeric">{formatValue(lever.max, lever.unit)}</span>
      </div>
    </li>
  );
};

const SimulateContent = ({ id }: { id: string }) => {
  const analysis = useActiveAnalysis();
  const request = useScoreRequest();
  const [params] = useSearchParams();
  const focus = params.get("m");
  const [adjust, setAdjust] = React.useState<Record<string, number>>({});
  const [showAll, setShowAll] = React.useState(false);

  const levers = React.useMemo(() => (request ? simulationLevers(request.results, request.profile) : []), [request]);
  // The most to gain first: the sliders where a realistic move changes the score most.
  const sorted = React.useMemo(
    () =>
      [...levers].sort(
        (a, b) => (b.reachableScore ?? 0) - (b.currentScore ?? 0) - ((a.reachableScore ?? 0) - (a.currentScore ?? 0)),
      ),
    [levers],
  );
  const outcome = React.useMemo(() => (request ? simulate(request, adjust) : null), [request, adjust]);

  if (!analysis || !request || !outcome) return null;
  const scale = analysis.profile.scale;
  const decimals = scale.decimals;

  if (outcome.before.display === null || levers.length === 0) {
    return (
      <Page>
        <EmptyState
          title="Nothing to simulate yet"
          description="Simulate needs measurements with a score. Place landmarks on a photograph first."
          action={
            <Link to={`/analysis/${id}/editor`}>
              <Button>Open the landmark editor</Button>
            </Link>
          }
        />
      </Page>
    );
  }

  const scoreOf = (lever: SimulationLever): number | null => {
    const base = request.results.find((r) => r.metricId === lever.metricId);
    const value = adjust[lever.metricId];
    if (!base || value === undefined) return lever.currentScore;
    return withValue(base, value, request.profile).score;
  };

  const limit = 8;
  const touchedIds = new Set(Object.keys(adjust));
  const visible = showAll
    ? sorted
    : sorted.filter((l, i) => i < limit || touchedIds.has(l.metricId) || l.metricId === focus);
  const changedCount = outcome.changed.length;
  const delta = outcome.overallDelta;

  const applyPlan = () => {
    const plan = buildPlan(request);
    const next: Record<string, number> = {};
    for (const item of plan.items) {
      const lever = levers.find((l) => l.metricId === item.metricId);
      if (!lever || item.target === null) continue;
      next[item.metricId] = Math.min(lever.max, Math.max(lever.min, item.target));
    }
    setAdjust(next);
  };

  return (
    <Page>
      <div className="min-w-0">
        <div className="mb-1 flex flex-wrap items-center gap-1.5">
          <Badge tone="neutral">{analysis.profile.name}</Badge>
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Simulate</h1>
        <p className="mt-1 max-w-[62ch] text-[15px] leading-relaxed text-muted">
          Move a measurement inside the range it could realistically reach and watch the score respond. It is the same
          scoring as the Results screen, run again with your values. Nothing is saved.
        </p>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="space-y-4 lg:sticky lg:top-24">
          <Glass refract className="space-y-4 p-4 sm:p-5" data-testid="sim-summary" aria-live="polite">
            <div className="flex items-end justify-between gap-3">
              <div>
                <div className="text-[13px] text-muted">{scale.label}</div>
                <div className="numeric text-4xl font-semibold tracking-tight text-ink" data-testid="sim-overall">
                  <AnimatedNumber value={outcome.after.display} decimals={decimals} duration={0.35} />
                </div>
              </div>
              <div className="pb-1 text-right text-[13px] text-muted">
                <div>
                  measured <span className="numeric text-ink">{outcome.before.display?.toFixed(decimals)}</span>
                </div>
                <Delta value={delta} decimals={Math.max(1, decimals)} />
              </div>
            </div>
            <ul className="space-y-1.5">
              {outcome.pillars
                .filter((p) => p.before !== null)
                .map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 text-[14px]">
                    <span className="text-muted">{p.label}</span>
                    <span className="numeric flex items-baseline gap-2">
                      <span className="font-medium text-ink">{p.after === null ? "—" : Math.round(p.after)}</span>
                      <Delta value={p.delta} decimals={1} />
                    </span>
                  </li>
                ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" leadingIcon={<Wand2 className="h-3.5 w-3.5" />} onClick={applyPlan}>
                Apply the plan's targets
              </Button>
              <Button size="sm" variant="ghost" disabled={changedCount === 0} onClick={() => setAdjust({})}>
                Reset all
              </Button>
            </div>
          </Glass>
          <Callout tone="neutral" title="A what-if, not a forecast">
            {PLAN_DISCLAIMER}
          </Callout>
        </div>

        <div className="space-y-3">
          <ul className="space-y-2.5" data-testid="sim-list">
            {visible.map((lever) => (
              <LeverRow
                key={lever.metricId}
                lever={lever}
                value={adjust[lever.metricId] ?? lever.current}
                score={scoreOf(lever)}
                highlighted={focus === lever.metricId}
                onChange={(value) => setAdjust((prev) => ({ ...prev, [lever.metricId]: value }))}
                onReset={() =>
                  setAdjust((prev) => {
                    const { [lever.metricId]: _drop, ...rest } = prev;
                    return rest;
                  })
                }
              />
            ))}
          </ul>
          {sorted.length > visible.length || showAll ? (
            <Button variant="ghost" size="sm" onClick={() => setShowAll((v) => !v)}>
              {showAll ? "Show the weakest only" : `Show all ${sorted.length} adjustable measurements`}
            </Button>
          ) : null}
          <p className="text-[12px] text-faint">
            Mostly fixed measurements (bone and cartilage) have no slider on purpose: nothing everyday moves them.
          </p>
        </div>
      </div>
    </Page>
  );
};

export default function SimulatePage() {
  const params = useParams() as { id: string };
  return (
    <AnalysisGuard id={params.id}>
      <SimulateContent id={params.id} />
    </AnalysisGuard>
  );
}
