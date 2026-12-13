import * as React from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { ArrowRight, RotateCcw, Sparkles, Wand2 } from "lucide-react";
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
import type { MetricResult } from "@facelab/domain/metrics/types";
import type { ScoringProfile } from "@facelab/domain/scoring/types";
import { cn } from "@/lib/utils";

type FocusPresetId = "jawline" | "eyes" | "harmony";

const JAWLINE_LEVER_IDS = new Set([
  "harmony.bigonialWidth",
  "dimorphism.bigonialRatio",
  "angularity.jawContourAngle",
  "angularity.jawSilhouetteAngle",
  "angularity.jawTaper",
  "dimorphism.jawTaper",
  "angularity.jawSlope",
  "angularity.mandibleHeight",
  "profile.cervicomentalAngle",
  "profile.submentalShare",
  "profile.mentolabialDepth",
  "profile.mentolabial",
  "profile.facialPlaneAngle",
  "symmetry.jaw",
]);

const EYE_LEVER_IDS = new Set([
  "harmony.eyeAspect",
  "harmony.palpebralHeight",
  "harmony.browLength",
  "harmony.browTilt",
  "harmony.browEyeHeight",
  "harmony.browSpan",
  "harmony.browPeakPosition",
  "symmetry.brows",
  "symmetry.eyes",
]);

const FOCUS_PRESETS: readonly {
  id: FocusPresetId;
  label: string;
  hint: string;
  matches: (metricId: string) => boolean;
}[] = [
  {
    id: "jawline",
    label: "Define jawline",
    hint: "Jaw contour, submental angle & lower-face framing",
    matches: (metricId) => JAWLINE_LEVER_IDS.has(metricId),
  },
  {
    id: "eyes",
    label: "Eye area balance",
    hint: "Eye aperture, brow tilt, position & symmetry",
    matches: (metricId) => EYE_LEVER_IDS.has(metricId),
  },
  {
    id: "harmony",
    label: "Facial harmony boost",
    hint: "Optimize every adjustable harmony & symmetry lever",
    matches: () => true,
  },
];

const decimalPlaces = (n: number): number => {
  if (!Number.isFinite(n)) return 0;
  const text = n.toString();
  const expMatch = text.match(/e-(\d+)$/i);
  if (expMatch) return Number(expMatch[1]);
  const dot = text.indexOf(".");
  return dot >= 0 ? text.length - dot - 1 : 0;
};

export const bestTargetInRange = (
  lever: SimulationLever,
  base: MetricResult | undefined,
  profile: ScoringProfile,
): number | null => {
  if (!base || !base.reference) return null;
  const step = lever.step > 0 && Number.isFinite(lever.step) ? lever.step : 1;
  const maxStepIndex = Math.max(0, Math.floor((lever.max - lever.min) / step + 1e-9));
  if (maxStepIndex === 0) return null;
  const decimals = Math.min(10, Math.max(decimalsOf(step), decimalPlaces(step), decimalPlaces(lever.min)));
  const snapToStep = (n: number) => {
    const idx = Math.min(maxStepIndex, Math.max(0, Math.round((n - lever.min) / step)));
    const snapped = Number((lever.min + idx * step).toFixed(decimals));
    return Math.min(lever.max, Math.max(lever.min, snapped));
  };
  const currentScore = lever.currentScore ?? 0;
  let bestValue = lever.current;
  let bestScore = currentScore;

  const candidates = new Set<number>([snapToStep(lever.min), snapToStep(lever.min + maxStepIndex * step)]);
  if (lever.ideal !== null && Number.isFinite(lever.ideal)) {
    candidates.add(snapToStep(lever.ideal));
  }
  const sampleCount = Math.min(200, maxStepIndex);
  for (let i = 0; i <= sampleCount; i += 1) {
    const stepIndex = Math.round((i / sampleCount) * maxStepIndex);
    candidates.add(snapToStep(lever.min + stepIndex * step));
  }

  for (const candidate of candidates) {
    if (candidate < lever.min - 1e-9 || candidate > lever.max + 1e-9) continue;
    const rescored = withValue(base, candidate, profile).score;
    if (rescored === null) continue;
    const improved = rescored > bestScore + 1e-6;
    const tiedCloser =
      Math.abs(rescored - bestScore) <= 1e-6 &&
      Math.abs(candidate - lever.current) < Math.abs(bestValue - lever.current);
    if (improved || tiedCloser) {
      bestScore = rescored;
      bestValue = candidate;
    }
  }

  if (
    bestScore <= currentScore + 0.5 ||
    bestValue < lever.min - 1e-9 ||
    bestValue > lever.max + 1e-9 ||
    Math.abs(bestValue - lever.current) < step / 2
  ) {
    return null;
  }
  return bestValue;
};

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
  const [activePreset, setActivePreset] = React.useState<FocusPresetId | "plan" | null>(null);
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

  const presetTargets = React.useMemo(() => {
    const out: Record<FocusPresetId, Record<string, number>> = { jawline: {}, eyes: {}, harmony: {} };
    if (!request) return out;
    const byId = new Map(request.results.map((r) => [r.metricId, r]));
    for (const preset of FOCUS_PRESETS) {
      const next: Record<string, number> = {};
      for (const lever of levers) {
        if (!preset.matches(lever.metricId)) continue;
        const target = bestTargetInRange(lever, byId.get(lever.metricId), request.profile);
        if (target !== null) next[lever.metricId] = target;
      }
      out[preset.id] = next;
    }
    return out;
  }, [levers, request]);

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
    setActivePreset("plan");
  };

  const applyFocusPreset = (presetId: FocusPresetId) => {
    setAdjust(presetTargets[presetId]);
    setActivePreset(presetId);
  };

  const resetAll = () => {
    setAdjust({});
    setActivePreset(null);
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

      <Glass className="space-y-2.5 p-3.5 sm:p-4" aria-label="What-If Focus Presets">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-accent" aria-hidden />
            <span className="text-sm font-medium text-ink">What-If focus presets</span>
          </div>
          <span className="text-xs text-faint">Targets stay strictly inside each lever’s realistic range</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {FOCUS_PRESETS.map((preset) => {
            const count = Object.keys(presetTargets[preset.id]).length;
            const active = activePreset === preset.id;
            return (
              <Button
                key={preset.id}
                size="sm"
                variant={active ? "primary" : "secondary"}
                disabled={count === 0}
                title={preset.hint}
                onClick={() => applyFocusPreset(preset.id)}
              >
                <span>{preset.label}</span>
                {count > 0 && <span className="numeric text-xs">· {count}</span>}
              </Button>
            );
          })}
          <Button
            size="sm"
            variant={activePreset === "plan" ? "primary" : "outline"}
            leadingIcon={<Wand2 className="h-3.5 w-3.5" />}
            onClick={applyPlan}
          >
            Apply plan targets
          </Button>
          <Button size="sm" variant="ghost" disabled={changedCount === 0} onClick={resetAll}>
            Reset all
          </Button>
        </div>
      </Glass>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="space-y-4 lg:sticky lg:top-24">
          <Glass refract className="space-y-4 p-4 sm:p-5" data-testid="sim-summary" aria-live="polite">
            <div className="flex items-center justify-between gap-2">
              <span className="micro-label">Projected outcome</span>
              <Badge tone={changedCount > 0 ? "accent" : "neutral"}>
                {changedCount === 0 ? "Baseline" : `${changedCount} lever${changedCount === 1 ? "" : "s"} adjusted`}
              </Badge>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-stretch">
              <div className="rounded-xl border border-line/70 bg-canvas/50 p-3">
                <div className="text-xs text-muted">Current · {scale.label}</div>
                <div className="numeric mt-1 text-2xl font-semibold tracking-tight text-ink">
                  {outcome.before.display?.toFixed(decimals)}
                </div>
                {outcome.before.tier && <div className="mt-0.5 text-xs text-faint">{outcome.before.tier}</div>}
              </div>

              <div className="flex items-center justify-center text-faint">
                <ArrowRight className="h-4 w-4 rotate-90 sm:rotate-0" aria-hidden />
              </div>

              <div
                className={cn(
                  "rounded-xl border p-3 transition-colors",
                  changedCount > 0 ? "border-accent/40 bg-accent/[0.06]" : "border-line/70 bg-canvas/50",
                )}
              >
                <div className="flex items-center justify-between gap-2 text-xs text-muted">
                  <span>Simulated</span>
                  <Delta value={delta} decimals={Math.max(1, decimals)} />
                </div>
                <div className="numeric mt-1 text-3xl font-semibold tracking-tight text-ink" data-testid="sim-overall">
                  <AnimatedNumber value={outcome.after.display} decimals={decimals} duration={0.35} />
                </div>
                {outcome.after.tier && <div className="mt-0.5 text-xs text-faint">{outcome.after.tier}</div>}
              </div>
            </div>

            <ul className="space-y-1.5 border-t border-line/60 pt-3">
              {outcome.pillars
                .filter((p) => p.before !== null)
                .map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 text-[14px]">
                    <span className="min-w-0 truncate text-muted">{p.label}</span>
                    <span className="numeric flex shrink-0 items-baseline gap-2">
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
              <Button size="sm" variant="ghost" disabled={changedCount === 0} onClick={resetAll}>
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
                onChange={(value) => {
                  setActivePreset(null);
                  setAdjust((prev) => ({ ...prev, [lever.metricId]: value }));
                }}
                onReset={() => {
                  setActivePreset(null);
                  setAdjust((prev) => {
                    const { [lever.metricId]: _drop, ...rest } = prev;
                    return rest;
                  });
                }}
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
