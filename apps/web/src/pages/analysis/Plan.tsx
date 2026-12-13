import * as React from "react";
import { Link, useParams } from "react-router";
import { motion } from "motion/react";
import { ArrowRight, CheckCircle2, Lock, SlidersHorizontal, Sparkles } from "lucide-react";
import { AnalysisGuard } from "@/components/analysis/AnalysisGuard";
import { Page } from "@/components/layout/Page";
import { Glass } from "@/components/ui/Glass";
import { Badge } from "@/components/ui/Indicators";
import { Callout, Divider, EmptyState, Stat } from "@/components/ui/Surfaces";
import { Button } from "@/components/ui/Button";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { scoreColor, Sparkline } from "@/components/ui/DataViz";
import { RangeMeter } from "@/components/results/RangeMeter";
import { useActiveAnalysis } from "@/hooks/useAnalysisData";
import { useScoreRequest } from "@/hooks/useScoreRequest";
import { usePlanProgress } from "@/hooks/usePlanProgress";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { buildPlan, type PlanItem } from "@facelab/domain/planning/plan";
import { PROGRESS_CAVEAT, summariseProgress, type PlanProgress } from "@facelab/domain/planning/progress";
import type { AreaId } from "@facelab/domain/planning/levers";
import { CHANGEABILITY_HINT, CHANGEABILITY_LABEL } from "@facelab/domain/planning/levers";
import { cn } from "@/lib/utils";

type PlanFilter = "all" | "quick" | "structural";

const gainLabel = (gain: number, decimals: number): string =>
  gain < 10 ** -decimals / 2 ? "tiny effect" : `+${gain.toFixed(Math.max(1, decimals))} overall`;

const effortLabel = (item: PlanItem): string =>
  item.changeability === "adjustable" ? "Quick win · grooming or capture" : "Gradual · habits, posture or capture";

const PlanCard = ({
  item,
  rank,
  id,
  resultReference,
  decimals,
  followed,
  onToggle,
}: {
  followed: ReadonlySet<AreaId>;
  onToggle: (id: AreaId) => void;
  item: PlanItem;
  rank: number;
  id: string;
  resultReference: Parameters<typeof RangeMeter>[0]["reference"];
  decimals: number;
}) => {
  const reduced = useReducedMotion();
  return (
    <motion.li
      initial={reduced ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: reduced ? 0 : 0.06 * rank, type: "spring", stiffness: 260, damping: 28 }}
    >
      <Glass className="space-y-4 p-4 sm:p-5" data-testid="plan-item" data-metric={item.metricId}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="numeric flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink text-[14px] font-semibold text-canvas">
              {rank}
            </span>
            <div className="min-w-0">
              <h2 className="break-words text-[17px] font-semibold tracking-tight text-ink">{item.label}</h2>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-muted">
                <span>{item.group}</span>
                <span className="text-faint">·</span>
                <span className="text-faint">{effortLabel(item)}</span>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge
              tone={item.changeability === "adjustable" ? "good" : "neutral"}
              title={CHANGEABILITY_HINT[item.changeability]}
            >
              {CHANGEABILITY_LABEL[item.changeability]}
            </Badge>
            <Badge tone="accent">{gainLabel(item.overallGain, decimals)}</Badge>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
          <div className="space-y-2">
            <RangeMeter value={item.value} reference={resultReference} score={item.score} />
            <div className="flex flex-wrap items-baseline gap-x-2 text-[14px] text-muted">
              <span className="numeric font-medium text-ink">{item.formatted}</span>
              <span>scores</span>
              <span className="numeric font-semibold" style={{ color: scoreColor(item.score) }}>
                {Math.round(item.score)}
              </span>
              {item.targetScore !== null && (
                <>
                  <ArrowRight className="h-3.5 w-3.5 self-center text-faint" aria-hidden />
                  <span className="numeric font-semibold" style={{ color: scoreColor(item.targetScore) }}>
                    about {Math.round(item.targetScore)}
                  </span>
                  <span>with a realistic change</span>
                </>
              )}
            </div>
          </div>
          <Link to={`/analysis/${id}/simulate?m=${encodeURIComponent(item.metricId)}`}>
            <Button size="sm" variant="secondary" leadingIcon={<SlidersHorizontal className="h-3.5 w-3.5" />}>
              Try it in Simulate
            </Button>
          </Link>
        </div>

        <ul className="grid gap-2.5 sm:grid-cols-2">
          {item.areas.map((area) => (
            <li key={area.id} className="rounded-xl border border-line/60 bg-panel/40 p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 text-[14px] font-medium text-ink">{area.title}</div>
                <span
                  className={cn(
                    "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium",
                    area.effect === "measured" ? "bg-good/10 text-good" : "bg-line/60 text-muted",
                  )}
                  title={
                    area.effect === "measured"
                      ? "A new photograph would measure differently."
                      : "The geometry stays; only how the face reads changes."
                  }
                >
                  {area.effect === "measured" ? "changes the measurement" : "changes how it reads"}
                </span>
              </div>
              <p className="mt-1.5 text-[13px] leading-snug text-muted">{area.detail}</p>
              <button
                type="button"
                aria-pressed={followed.has(area.id)}
                onClick={() => onToggle(area.id)}
                className={cn(
                  "focusring mt-2.5 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors",
                  followed.has(area.id)
                    ? "border-transparent bg-ink text-canvas"
                    : "border-line/80 bg-panel/40 text-muted hover:bg-panel/80 hover:text-ink",
                )}
              >
                {followed.has(area.id) ? "Following" : "Work on this"}
              </button>
              {area.caution && <p className="mt-1.5 text-[12px] leading-snug text-faint">{area.caution}</p>}
            </li>
          ))}
        </ul>
        {item.note && <p className="text-[13px] leading-snug text-muted">{item.note}</p>}
      </Glass>
    </motion.li>
  );
};

const FixedRow = ({ item }: { item: PlanItem }) => (
  <li
    className="flex flex-wrap items-start gap-3 rounded-xl border border-line/60 bg-panel/40 p-4"
    data-testid="plan-fixed"
  >
    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-canvas/70 text-faint">
      <Lock className="h-3.5 w-3.5" aria-hidden />
    </div>
    <div className="min-w-0 flex-1 space-y-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[15px] font-medium text-ink">{item.label}</span>
        <Badge tone="neutral">Bone &amp; cartilage</Badge>
      </div>
      <div className="numeric text-[13px] text-muted">
        {item.formatted} · scores {Math.round(item.score)}
      </div>
      <p className="text-[13px] leading-snug text-muted">{item.note}</p>
    </div>
  </li>
);

const ProgressPanel = ({
  progress,
  snapshots,
  decimals,
  onStop,
  id,
}: {
  progress: PlanProgress;
  snapshots: readonly {
    createdAt: number;
    profile: { id: string; version: number };
    scores: { display: number | null };
  }[];
  decimals: number;
  onStop: (id: AreaId) => void;
  id: string;
}) => {
  const summary = React.useMemo(
    () =>
      summariseProgress(
        progress,
        snapshots.map((s) => ({
          at: s.createdAt,
          profileKey: `${s.profile.id}@${s.profile.version}`,
          display: s.scores.display,
        })),
        Date.now(),
      ),
    [progress, snapshots],
  );
  if (summary.active.length === 0) return null;
  return (
    <Glass className="space-y-3 p-4 sm:p-5" data-testid="plan-progress">
      <h2 className="text-[17px] font-semibold tracking-tight text-ink">Your progress</h2>
      <ul className="flex flex-wrap gap-2">
        {summary.active.map((a) => (
          <li
            key={a.id}
            className="flex items-center gap-2 rounded-full border border-line/70 bg-panel/50 py-1 pl-3 pr-1.5 text-[13px]"
          >
            <span className="text-ink">{a.title}</span>
            <span className="numeric text-faint">{a.days === 0 ? "today" : `${a.days} d`}</span>
            <button
              type="button"
              onClick={() => onStop(a.id)}
              className="focusring rounded-full px-2 py-0.5 text-[12px] text-muted hover:text-ink"
              aria-label={`Stop following ${a.title}`}
            >
              Stop
            </button>
          </li>
        ))}
      </ul>
      {summary.delta !== null && summary.before && summary.after ? (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <div className="text-[14px] text-muted">
            Score <span className="numeric font-medium text-ink">{summary.before.display?.toFixed(decimals)}</span>{" "}
            before you started,{" "}
            <span className="numeric font-medium text-ink">{summary.after.display?.toFixed(decimals)}</span> in the
            newest snapshot{" "}
            <span className={cn("numeric font-semibold", summary.delta >= 0 ? "text-good" : "text-bad")}>
              ({summary.delta >= 0 ? "+" : ""}
              {summary.delta.toFixed(Math.max(1, decimals))})
            </span>
          </div>
          <Sparkline values={summary.series.map((p) => p.display)} width={160} height={32} />
        </div>
      ) : (
        <p className="text-[14px] text-muted">{summary.hint}</p>
      )}
      <p className="text-[12px] leading-snug text-faint">
        {PROGRESS_CAVEAT} Take a snapshot from the{" "}
        <Link to={`/analysis/${id}`} className="underline">
          Results
        </Link>{" "}
        screen after a new photograph.
      </p>
    </Glass>
  );
};

const PlanContent = ({ id }: { id: string }) => {
  const analysis = useActiveAnalysis();
  const request = useScoreRequest();
  const plan = React.useMemo(() => (request ? buildPlan(request) : null), [request]);
  const { progress, start, stop } = usePlanProgress(id);
  const [filter, setFilter] = React.useState<PlanFilter>("all");
  const followed = React.useMemo(() => new Set(Object.keys(progress.actions) as AreaId[]), [progress]);
  const toggle = (areaId: AreaId) => (followed.has(areaId) ? stop(areaId) : start(areaId));
  if (!analysis || !request || !plan) return null;
  const scale = analysis.profile.scale;
  const decimals = scale.decimals;
  const now = plan.overall.now;
  const projected = plan.overall.projected;
  const references = new Map(request.results.map((r) => [r.metricId, r.reference]));

  if (now === null) {
    return (
      <Page>
        <EmptyState
          title="A plan needs a score first"
          description="Place landmarks on a photograph and FaceLab will pick out what is worth working on."
          action={
            <Link to={`/analysis/${id}/editor`}>
              <Button>Open the landmark editor</Button>
            </Link>
          }
        />
      </Page>
    );
  }

  const totalPriorities = plan.items.length + plan.fixed.length;
  const directAdjustable = plan.items.filter((item) => item.changeability === "adjustable").length;
  const partlyAdjustable = plan.items.length - directAdjustable;
  const showQuick = filter === "all" || filter === "quick";
  const showStructural = filter === "all" || filter === "structural";

  const filterOptions: readonly { id: PlanFilter; label: string; count: number }[] = [
    { id: "all", label: "All", count: totalPriorities },
    { id: "quick", label: "Quick wins", count: plan.items.length },
    { id: "structural", label: "Structural", count: plan.fixed.length },
  ];

  return (
    <Page>
      <div className="min-w-0">
        <div className="mb-1 flex flex-wrap items-center gap-1.5">
          <Badge tone="neutral">{analysis.profile.name}</Badge>
          {plan.partial && <Badge tone="warn">partial score</Badge>}
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Plan</h1>
        <p className="mt-1 max-w-[62ch] text-[15px] leading-relaxed text-muted">
          The weakest measurements you can actually do something about, ordered by what they are worth to your score.
          Everything here is everyday: grooming, posture, sleep, the photo itself.
        </p>
      </div>

      <Glass refract className="space-y-4 p-4 sm:p-5" data-testid="plan-summary">
        <div className="grid gap-4 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
          <div>
            <div className="text-[13px] text-muted">Score now</div>
            <div className="numeric text-3xl font-semibold tracking-tight text-ink">
              <AnimatedNumber value={now} decimals={decimals} />
              {scale.suffix && <span className="ml-1 text-[15px] font-medium text-muted">{scale.suffix}</span>}
            </div>
          </div>
          <ArrowRight className="hidden h-5 w-5 text-faint sm:block" aria-hidden />
          <div>
            <div className="text-[13px] text-muted">If every item below reaches its realistic target</div>
            <div className="numeric text-3xl font-semibold tracking-tight text-ink">
              <AnimatedNumber value={projected} decimals={decimals} />
              {projected !== null && now !== null && projected - now > 0 && (
                <span className="ml-2 text-[15px] font-medium text-good">
                  +{(projected - now).toFixed(Math.max(1, decimals))}
                </span>
              )}
            </div>
          </div>
        </div>

        <Divider />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Stat
            label="Total priorities"
            value={totalPriorities}
            hint={`${plan.items.length} improvable · ${plan.fixed.length} structural`}
          />
          <Stat
            label="Adjustable quick wins"
            value={plan.items.length}
            hint={
              directAdjustable > 0
                ? `${directAdjustable} direct grooming · ${partlyAdjustable} habit & capture`
                : "Everyday habits, posture & capture"
            }
          />
          <Stat
            label="Tracked improvements"
            value={followed.size}
            hint={followed.size > 0 ? "Active in your progress log" : "Tap “Work on this” below"}
          />
        </div>
      </Glass>

      <Callout tone="neutral" title="What this is, and is not">
        {plan.disclaimer}
      </Callout>

      <ProgressPanel progress={progress} snapshots={analysis.snapshots} decimals={decimals} onStop={stop} id={id} />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="no-scrollbar flex max-w-full flex-nowrap gap-1.5 overflow-x-auto pb-0.5"
          role="group"
          aria-label="Filter plan priorities"
        >
          {filterOptions.map((option) => {
            const active = filter === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(option.id)}
                className={cn(
                  "focusring flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors",
                  active
                    ? "border-transparent bg-ink text-canvas"
                    : "border-line/80 bg-panel/50 text-muted hover:bg-panel/80 hover:text-ink",
                )}
              >
                <span>{option.label}</span>
                <span className={cn("numeric text-xs", active ? "text-canvas" : "text-faint")}>{option.count}</span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-good" aria-hidden />
            Improvable everyday levers
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-faint" aria-hidden />
            Fixed bone &amp; cartilage
          </span>
        </div>
      </div>

      {showQuick &&
        (plan.items.length === 0 ? (
          <EmptyState
            icon={<CheckCircle2 className="h-5 w-5 text-good" />}
            title="Nothing here to work on"
            description="Every measurement you can influence already scores 90 or more. The measurements that remain weak are mostly fixed."
          />
        ) : (
          <section className="space-y-3" aria-labelledby="improvable-heading">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="improvable-heading" className="text-[17px] font-semibold tracking-tight text-ink">
                Adjustable priorities
              </h2>
              <span className="text-xs text-faint">Ranked by projected overall impact</span>
            </div>
            <ol className="flex flex-col gap-4" data-testid="plan-list">
              {plan.items.map((item, i) => (
                <PlanCard
                  key={item.metricId}
                  item={item}
                  rank={i + 1}
                  id={id}
                  resultReference={references.get(item.metricId)}
                  decimals={decimals}
                  followed={followed}
                  onToggle={toggle}
                />
              ))}
            </ol>
          </section>
        ))}

      {showStructural &&
        (plan.fixed.length > 0 ? (
          <section className="space-y-3 pt-1" aria-labelledby="fixed-heading">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="fixed-heading" className="text-[17px] font-semibold tracking-tight text-ink">
                Weak, but mostly fixed
              </h2>
              <Badge tone="neutral">Structural · no everyday lever</Badge>
            </div>
            <p className="max-w-[62ch] text-[14px] text-muted">
              These pull the score down too. They rest on bone or cartilage, so there is no everyday plan for them and
              FaceLab does not promise one. They are not a flaw to fix, only a part of the picture.
            </p>
            <ul className="grid gap-3 md:grid-cols-2">
              {plan.fixed.map((item) => (
                <FixedRow key={item.metricId} item={item} />
              ))}
            </ul>
          </section>
        ) : filter === "structural" ? (
          <EmptyState
            title="No weak structural measurements"
            description="Fixed bone and cartilage measurements are either inside reference or not yet evaluated on this photo set."
          />
        ) : null)}
    </Page>
  );
};

export default function PlanPage() {
  const params = useParams() as { id: string };
  return (
    <AnalysisGuard id={params.id}>
      <PlanContent id={params.id} />
    </AnalysisGuard>
  );
}
