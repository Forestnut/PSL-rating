import * as React from "react";
import { Link, useParams } from "react-router";
import { ChevronDown, Download, FileJson, History, RefreshCw, SlidersHorizontal } from "lucide-react";
import { AnalysisGuard } from "@/components/analysis/AnalysisGuard";
import { SectionHeader } from "@/components/analysis/SectionHeader";
import { useActiveAnalysis, useAnalysisComputation } from "@/hooks/useAnalysisData";
import { useExpertMode } from "@/hooks/useExpertMode";
import { useAnalysisStore, useProfiles } from "@/store/analysis";
import { toast } from "@/store/ui";
import { AGGREGATION_LABEL, sharedLabels, type PillarScore, type RegionScore } from "@facelab/domain/scoring/types";
import { cloneProfile } from "@facelab/domain/scoring/profiles";
import type { Contribution } from "@facelab/domain/scoring/types";
import { ENGINE_VERSION } from "@facelab/domain/analysis/types";
import { cn, formatRelative } from "@/lib/utils";
import { downloadJson, downloadText, metricsToCsv, slugify } from "@/lib/export";
import { useLocale } from "@/lib/i18n";
import { localizeMetricLabel, localizePillarLabel } from "@/lib/metricLabels";
import { Button } from "@/components/ui/Button";
import { Badge, ConfidenceBar, ProvenanceBadge, ScorePill } from "@/components/ui/Indicators";
import { Glass } from "@/components/ui/Glass";
import { Divider, Panel, PanelHeader, Stat } from "@/components/ui/Surfaces";
import { CompositionBar, ScoreDial, TrendChart, scoreColor } from "@/components/ui/DataViz";
import { Select } from "@/components/ui/Controls";
import {
  CoverageNote,
  CoverageStats,
  InputStateBadge,
  NotScoredPanel,
  PartialModelNotice,
  stateOfMissing,
} from "@/components/scoring/CoverageSummary";
import { hasModelCoverage, LEGACY_COVERAGE_NOTE } from "@facelab/domain/scoring/describe";
import { Page } from "@/components/layout/Page";
import { AdvancedSection } from "@/components/analysis/AdvancedSection";

const ContributionList = ({ contributions, limit = 8 }: { contributions: readonly Contribution[]; limit?: number }) => {
  const [expanded, setExpanded] = React.useState(false);
  const present = contributions.filter((c) => c.present);
  const missing = contributions.filter((c) => !c.present);
  const shown = expanded ? present : present.slice(0, limit);
  return (
    <div className="mt-1.5 space-y-0.5">
      {shown.map((contribution) => (
        // Below `sm` the name has a line of its own and the figures go under it. On one line a 320 px
        // screen left the name about 30 px: every contribution read "Fa…".
        <div
          key={`${contribution.kind}:${contribution.id}`}
          className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs sm:flex-nowrap"
          data-contribution-row={contribution.id}
        >
          <span className="w-9 shrink-0" data-part="weight">
            <span className="numeric text-faint">{(contribution.weight * 100).toFixed(0)}%</span>
          </span>
          <span
            className="order-first min-w-0 basis-full break-words text-muted sm:order-none sm:flex-1 sm:basis-0 sm:truncate"
            data-part="name"
          >
            {contribution.label}
          </span>
          <span className="ml-auto sm:ml-0" data-part="source">
            <ProvenanceBadge provenance={contribution.provenance} withHint={false} />
          </span>
          <span className="w-10 shrink-0 text-right" data-part="reliability">
            <ConfidenceBar value={contribution.reliability} />
          </span>
          <span className="numeric w-8 shrink-0 text-right text-ink" data-part="score">
            {contribution.score === null ? "—" : contribution.score.toFixed(0)}
          </span>
        </div>
      ))}
      {(present.length > limit || missing.length > 0) && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-1 text-xs text-accent hover:underline"
        >
          {expanded ? "Show less" : `Show all ${present.length} contributions`}
          {missing.length > 0 ? ` · ${missing.length} missing` : ""}
        </button>
      )}
      {expanded && missing.length > 0 && (
        <div className="mt-1 rounded border border-line/60 px-1.5 py-1">
          <div className="micro-label mb-1">
            Missing measurements (together {Math.round(missing.reduce((acc, c) => acc + c.weight, 0) * 100)}% of this
            category)
          </div>
          {missing.map((contribution) => (
            <div
              key={`missing:${contribution.id}`}
              className="flex justify-between gap-2 text-xs text-faint"
              data-contribution={contribution.id}
              data-state={contribution.state ?? ""}
              title={contribution.reason}
            >
              {/* The reason is the point of this line; on a phone it wraps instead of being cut. */}
              <span className="min-w-0 break-words sm:truncate">
                {contribution.label}
                {contribution.reason && <span className="text-faint"> — {contribution.reason}</span>}
              </span>
              <span className="shrink-0" title="Share of this category that the missing measurement would carry.">
                {(contribution.weight * 100).toFixed(0)}%
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

const OverrideControl = ({
  value,
  onApply,
  onClear,
}: {
  value?: { score: number; note?: string; at: number };
  onApply: (score: number) => void;
  onClear: () => void;
}) => {
  const [draft, setDraft] = React.useState<string>(value ? String(Math.round(value.score)) : "");
  // Re-sync only when the stored score changes, not on every parent render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  React.useEffect(() => setDraft(value ? String(Math.round(value.score)) : ""), [value?.score]);
  return (
    <div className="flex items-center gap-1">
      <input
        value={draft}
        onChange={(event) => setDraft(event.target.value.replace(/[^0-9.]/g, ""))}
        placeholder="—"
        className="numeric h-6 w-12 rounded border border-line bg-canvas px-1 text-right text-xs text-manual outline-none focus:border-manual/60"
        aria-label="Manual pillar score"
      />
      <Button
        size="xs"
        variant={value ? "ghost" : "outline"}
        onClick={() => {
          const parsed = Number(draft);
          if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
            toast.warn("Invalid override", "Enter a value between 0 and 100.");
            return;
          }
          onApply(parsed);
        }}
      >
        {value ? "Update" : "Set"}
      </Button>
      {value && (
        <Button size="xs" variant="ghost" onClick={onClear}>
          Clear
        </Button>
      )}
    </div>
  );
};

const ScoringContent = ({ id }: { id: string }) => {
  const analysis = useActiveAnalysis();
  const expertMode = useExpertMode();
  const locale = useLocale();
  const computation = useAnalysisComputation();
  const profiles = useProfiles();
  const patch = useAnalysisStore((s) => s.patch);
  const saveProfile = useAnalysisStore((s) => s.saveProfile);
  const fetchSnapshot = useAnalysisStore((s) => s.fetchSnapshot);
  const setPillarOverride = useAnalysisStore((s) => s.setPillarOverride);
  const setRegionOverride = useAnalysisStore((s) => s.setRegionOverride);
  const [expandedPillar, setExpandedPillar] = React.useState<string | null>(null);

  if (!analysis || !computation) return null;
  const { scores } = computation;
  const ambiguousMissingLabels = sharedLabels(scores.missing);

  const switchProfile = (profileId: string) => {
    const profile = profiles.find((p) => p.id === profileId);
    if (!profile) return;
    patch((draft) => {
      draft.profile = cloneProfile(profile);
    });
    toast.info("Profile switched", `${profile.name} now drives the score. Values and measurements are unchanged.`);
  };

  const duplicateProfile = async () => {
    const copy = cloneProfile(analysis.profile);
    copy.id = `custom.${Date.now().toString(36)}`;
    copy.name = `${analysis.profile.name} (my copy)`;
    copy.builtIn = false;
    copy.createdAt = Date.now();
    copy.updatedAt = Date.now();
    await saveProfile(copy);
    patch((draft) => {
      draft.profile = cloneProfile(copy);
    });
    toast.success("Profile duplicated", "Edit weights, curves and regions in the Profiles screen.");
  };

  const provenanceParts = Object.entries(scores.provenanceMix).map(([key, value]) => ({
    id: key,
    label: key,
    value: (value ?? 0) * 100,
    color:
      key === "measured"
        ? "rgb(var(--measured))"
        : key === "manual"
          ? "rgb(var(--manual))"
          : key === "ai"
            ? "rgb(var(--ai))"
            : "rgb(var(--faint))",
  }));

  const ranked = (scores.pillars as PillarScore[])
    .filter((pillar) => pillar.score !== null)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  // One category is never both a strength and the thing holding the score back.
  const strongCount = Math.min(3, Math.ceil(ranked.length / 2));
  const strongest = ranked.slice(0, strongCount);
  const weakest = ranked.slice(strongCount).slice(-3).reverse();
  const nextStep =
    (scores.gaps ?? [])[0]?.action ??
    (weakest[0]
      ? `Start with “${localizePillarLabel(weakest[0].id, weakest[0].label, locale)}”: it is the category that moves your score the most.`
      : "Add measurements to get a score.");

  const snapshots = [...analysis.snapshots].sort((a, b) => a.createdAt - b.createdAt);
  const coveragePillLabel = scores.basis
    ? `${scores.basis.scored}/${scores.basis.asked} inputs`
    : `${Math.round(scores.coverage * 100)}% model`;

  return (
    <Page className="min-w-0 space-y-5">
      <SectionHeader
        id={id}
        title="Scoring"
        description={
          expertMode
            ? "Your overall score, category breakdown, and what moves it next. Engine rules and raw exports live under details."
            : "Your overall score, category breakdown, and what moves it next."
        }
        actions={
          <>
            {expertMode && (
              <>
                <Select
                  aria-label="Scoring profile"
                  value={analysis.profile.id}
                  onChange={(event) => switchProfile(event.target.value)}
                  className="h-10 w-full text-sm sm:h-8 sm:w-[190px]"
                >
                  {profiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.name}
                    </option>
                  ))}
                </Select>
                <Button
                  size="sm"
                  variant="secondary"
                  className="min-h-[44px] sm:min-h-0"
                  onClick={() => void duplicateProfile()}
                  leadingIcon={<SlidersHorizontal className="h-3.5 w-3.5" />}
                >
                  Duplicate
                </Button>
              </>
            )}
            <Button
              size="sm"
              variant="primary"
              className="min-h-[44px] sm:min-h-0"
              leadingIcon={<History className="h-3.5 w-3.5" />}
              onClick={() => {
                fetchSnapshot();
                toast.success("Snapshot stored", "Values, scores and this profile are frozen together.");
              }}
            >
              Snapshot
            </Button>
          </>
        }
      />

      {expertMode && analysis.profile.builtIn && (
        <p className="-mt-2 max-w-2xl text-[14px] leading-relaxed text-muted">
          “{analysis.profile.name}” is a built-in model, not a standard. Duplicate it to change weights or curves; the
          original stays untouched.
        </p>
      )}

      <PartialModelNotice report={scores} scale={scores.scale} />

      <Glass refract className="min-w-0 overflow-hidden p-5 sm:p-6" data-testid="scoring-executive">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[290px_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col items-center rounded-xl border border-line/60 bg-canvas/50 p-4">
            <ScoreDial
              score={scores.raw}
              display={scores.display === null ? "—" : scores.display.toFixed(scores.scale.decimals)}
              // The scale only: with the tier appended the caption was wider than the dial and lost its
              // first and last letters. The tier is printed under the dial.
              label={scores.scale.label}
              tier={scores.tier}
              coverage={scores.coverage}
              partial={scores.partial}
              basis={scores.basis}
              size={160}
            />
            <CoverageNote report={scores} className="mt-1 max-w-[260px] text-center text-xs" />
            <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2">
              <Badge tone={scores.partial ? "warn" : "good"}>{coveragePillLabel}</Badge>
              <Link to="/profiles" className="tap-link text-sm text-accent hover:underline">
                {scores.profileName} v{scores.profileVersion}
              </Link>
            </div>
            <Divider className="my-3" />
            <div className="grid w-full grid-cols-2 gap-3">
              <CoverageStats report={scores} />
              <div className="col-span-2 border-t border-line/60 pt-2">
                <Stat
                  label="Missing inputs"
                  value={scores.missing.length === 0 ? "none" : `${scores.missing.length}`}
                  hint={
                    analysis.profile.missingData === "penalize"
                      ? `penalised at ${analysis.profile.missingPenalty}`
                      : "left out, never guessed"
                  }
                />
              </div>
            </div>
            {provenanceParts.length > 0 && (
              <div className="mt-3 w-full border-t border-line/60 pt-3">
                <div className="micro-label mb-1.5">Where the numbers come from</div>
                <CompositionBar parts={provenanceParts} height={6} />
                <div className="mt-1.5 flex flex-wrap gap-2 text-2xs text-faint">
                  {provenanceParts.map((part) => (
                    <span key={part.id} className="inline-flex items-center gap-1">
                      <span className="h-1 w-2.5 rounded-full" style={{ background: part.color }} />
                      {part.label} {Math.round(part.value)}%
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="flex min-w-0 flex-col justify-between gap-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold tracking-tight text-ink">
                  Executive score &amp; pillar breakdown
                </h2>
                <p className="mt-0.5 text-sm leading-relaxed text-muted">
                  Each category scores 0–100 from your measured geometry and optional feature ratings.
                </p>
              </div>
              <Badge tone={scores.partial ? "warn" : "good"}>
                {scores.partial ? "Partial coverage" : "Complete"} · {Math.round(scores.coverage * 100)}%
              </Badge>
            </div>

            <div className="space-y-3" data-testid="scoring-pillar-bars">
              {(scores.pillars as PillarScore[]).map((pillar) => {
                const widthPct = pillar.score === null ? 0 : Math.max(0, Math.min(100, pillar.score));
                const covPct = Math.round(pillar.coverage * 100);
                return (
                  <div key={pillar.id} className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="break-words text-sm font-medium text-ink">
                          {localizePillarLabel(pillar.id, pillar.label, locale)}
                        </span>
                        {pillar.manualOverride && <Badge tone="manual">manual</Badge>}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="numeric text-xs text-faint">{Math.round(pillar.weight * 100)}% weight</span>
                        <span className="numeric rounded border border-line/70 bg-canvas/50 px-1.5 py-0.5 text-2xs text-muted">
                          {covPct}% cov
                        </span>
                        <ScorePill score={pillar.score} />
                      </div>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-line/70">
                      <div
                        className="h-full rounded-full transition-[width] duration-300"
                        style={{
                          width: `${widthPct}%`,
                          background: scoreColor(pillar.score),
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="min-w-0 rounded-xl border border-line/70 bg-panel/70 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="micro-label">Key gap summary</span>
                {scores.missing.length > 0 && (
                  <span className="numeric text-xs text-warn">{scores.missing.length} inputs missing</span>
                )}
              </div>
              <p className="mt-1 break-words text-sm leading-relaxed text-ink">{nextStep}</p>
              {(scores.gaps ?? []).length > 1 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(scores.gaps ?? []).slice(1, 3).map((gap) => (
                    <Badge key={`${gap.state}:${(gap.views ?? []).join("+")}`} tone="neutral">
                      {gap.action}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </Glass>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className={cn("min-w-0", scores.missing.length === 0 && "lg:col-span-2")} data-testid="scoring-summary">
          <Panel className="min-w-0">
            <PanelHeader
              title="At a glance"
              subtitle="What lifts your score, what holds it back, and what to do next."
              dense
            />
            <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
              <div className="min-w-0">
                <div className="micro-label mb-1.5">Strongest</div>
                <ul className="space-y-1.5" data-testid="scoring-strongest">
                  {strongest.map((pillar) => (
                    <li key={pillar.id} className="flex items-center justify-between gap-2 text-sm text-muted">
                      <span className="min-w-0 break-words">
                        {localizePillarLabel(pillar.id, pillar.label, locale)}
                      </span>
                      <ScorePill score={pillar.score} />
                    </li>
                  ))}
                  {strongest.length === 0 && <li className="text-sm text-faint">Not enough measurements yet.</li>}
                </ul>
              </div>
              <div className="min-w-0">
                <div className="micro-label mb-1.5">Holding it back</div>
                <ul className="space-y-1.5" data-testid="scoring-weakest">
                  {weakest.map((pillar) => (
                    <li key={pillar.id} className="flex items-center justify-between gap-2 text-sm text-muted">
                      <span className="min-w-0 break-words">
                        {localizePillarLabel(pillar.id, pillar.label, locale)}
                      </span>
                      <ScorePill score={pillar.score} />
                    </li>
                  ))}
                  {weakest.length === 0 && <li className="text-sm text-faint">Not enough measurements yet.</li>}
                </ul>
              </div>
            </div>
            <div
              className="border-t border-line/60 px-4 py-3 text-sm leading-relaxed text-muted break-words"
              data-testid="scoring-next"
            >
              <span className="font-medium text-ink">Next step: </span>
              {nextStep}
            </div>
            <p className="border-t border-line/60 px-4 py-2.5 text-xs leading-relaxed text-faint">
              {expertMode
                ? "This is an experimental aesthetic estimate, not a medical or personal verdict. Open “Scoring details & exports” below to inspect the math or export raw files."
                : "This is an experimental aesthetic estimate, not a medical or personal verdict."}
            </p>
          </Panel>
        </div>

        {scores.missing.length > 0 && (
          <Panel className="min-w-0 overflow-hidden">
            <PanelHeader
              title={`Missing measurements · ${scores.missing.length}`}
              subtitle="Each input is listed once, with what is missing and the pillars and regions that wait for it."
              dense
            />
            {(scores.gaps ?? []).length > 0 && (
              <ul
                className="space-y-1 border-b border-line/60 px-3 py-2 text-sm text-muted"
                data-testid="missing-actions"
              >
                {(scores.gaps ?? []).map((gap) => (
                  <li
                    key={`${gap.state}:${(gap.views ?? []).join("+")}`}
                    className="flex flex-wrap items-center gap-2"
                    data-gap={gap.state}
                    data-count={gap.count}
                    data-action={gap.action}
                  >
                    <InputStateBadge state={gap.state} />
                    <span className="min-w-0 break-words">{gap.action}</span>
                  </li>
                ))}
              </ul>
            )}
            {/* Explicit columns are `minmax(0, 1fr)`; an implicit one is as wide as its longest row,
                which made the page wider than a phone. One column wherever the panel is narrow. */}
            <div
              className="grid max-h-80 grid-cols-1 gap-x-5 gap-y-2 overflow-y-auto p-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2"
              data-testid="missing-inputs"
              data-count={scores.missing.length}
            >
              {scores.missing.map((item) => {
                // Regions are named as such: a pillar and a region can share a label ("Symmetry").
                const usedBy = (item.usedBy ?? [])
                  .map((usage) => (usage.layer === "region" ? `${usage.label} region` : usage.label))
                  .join(", ");
                // A reason is a sentence since engine 0.5.2 and a phrase in older stored reports.
                const reason = item.reason.replace(/\.$/, "");
                const itemLabel = localizeMetricLabel(item.id, item.label, locale);
                return (
                  <div
                    key={`${item.kind ?? "input"}:${item.id}`}
                    data-input={`${item.kind ?? "input"}:${item.id}`}
                    data-state={stateOfMissing(item)}
                    className="min-w-0 text-xs leading-snug"
                    title={`${itemLabel} (${item.id}) — ${reason}.${usedBy ? ` Used by: ${usedBy}.` : ""}`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      {/* Below `sm` the line wraps: cut short, it lost the pillars and regions the input belongs to. */}
                      <span className="min-w-0 break-words text-muted sm:truncate" data-part="input-name">
                        {itemLabel}
                        {/* Different inputs can share a display name (the same measurement scored in two pillars); the id tells them apart. */}
                        {ambiguousMissingLabels.has(item.label) && !usedBy && (
                          <span className="numeric text-faint"> {item.id}</span>
                        )}
                        {usedBy && <span className="text-faint"> · {usedBy}</span>}
                      </span>
                      <span
                        className="numeric shrink-0 text-faint"
                        title="How much this measurement counts toward the score, compared with a standard one (×1.0)."
                      >
                        counts ×{item.weight.toFixed(1)}
                      </span>
                    </div>
                    {/* The reason is never cut: which landmarks or which photograph is the point of the row. */}
                    <div className="min-w-0 break-words text-faint" data-reason>
                      {reason}
                    </div>
                  </div>
                );
              })}
            </div>
          </Panel>
        )}
      </div>

      <NotScoredPanel items={scores.notScored ?? []} />

      <Panel className="min-w-0 overflow-hidden">
        <PanelHeader
          title="Snapshots"
          subtitle="A snapshot freezes values, scores and the profile together. Later edits never rewrite it."
          action={
            <Link to={`/compare?base=${id}`}>
              <Button size="xs" variant="outline">
                Compare
              </Button>
            </Link>
          }
        />
        <div className="p-3">
          {snapshots.length === 0 ? (
            <p className="text-sm text-muted">
              No snapshots yet. Take one before changing landmarks or the profile so later comparisons have a fixed
              reference.
            </p>
          ) : (
            <>
              {snapshots.length >= 2 && (
                <TrendChart
                  series={[
                    {
                      id: "overall",
                      label: "Overall",
                      color: "rgb(var(--measured))",
                      points: snapshots.map((snapshot) => ({ t: snapshot.createdAt, value: snapshot.scores.raw })),
                    },
                  ]}
                  height={120}
                  formatY={(value) => value.toFixed(0)}
                />
              )}
              <div className="mt-2 divide-y divide-line/60">
                {[...snapshots].reverse().map((snapshot) => (
                  <div key={snapshot.id} className="flex flex-wrap items-center gap-2 py-1.5 text-sm">
                    <span className="w-32 shrink-0 text-muted">{formatRelative(snapshot.createdAt)}</span>
                    <Badge tone="neutral">
                      {snapshot.profile.name} v{snapshot.profile.version}
                    </Badge>
                    <span
                      className="numeric text-faint"
                      data-coverage-count={hasModelCoverage(snapshot.scores) ? "model" : "legacy"}
                      title={hasModelCoverage(snapshot.scores) ? "Model coverage" : LEGACY_COVERAGE_NOTE}
                    >
                      cov {Math.round(snapshot.summary.coverage * 100)}%
                      {hasModelCoverage(snapshot.scores) ? "" : ` · engine ${snapshot.engineVersion}, older count`}
                    </span>
                    <span className="ml-auto flex items-center gap-2">
                      <ScorePill score={snapshot.scores.raw} />
                      {expertMode && (
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() =>
                            downloadJson(
                              { analysis: analysis.name, snapshot },
                              `${slugify(analysis.name)}-${snapshot.id}.json`,
                            )
                          }
                        >
                          Export
                        </Button>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </Panel>

      {expertMode && (
        <AdvancedSection
          title="Scoring details & exports"
          hint="engine version, formula config, trust weights & raw CSV/JSON"
          testId="scoring-details"
        >
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[310px_minmax(0,1fr)]">
            <div className="min-w-0 space-y-3">
              <Panel>
                <PanelHeader
                  title="How categories and face areas combine"
                  dense
                  subtitle="The score blends two views of the same measurements."
                />
                <div className="space-y-2 p-3">
                  {[
                    { label: "Categories", value: scores.layerScores.pillars, weight: analysis.profile.layers.pillars },
                    { label: "Face areas", value: scores.layerScores.regions, weight: analysis.profile.layers.regions },
                  ].map((layer) => (
                    <div key={layer.label}>
                      <div className="flex items-center justify-between text-sm">
                        <span className="text-muted">{layer.label}</span>
                        <span className="flex items-center gap-2">
                          <span className="numeric text-faint">{(layer.weight * 100).toFixed(0)}%</span>
                          <span className="numeric text-ink">
                            {layer.value === null ? "—" : layer.value.toFixed(1)}
                          </span>
                        </span>
                      </div>
                      <div className="mt-1 h-1 overflow-hidden rounded-full bg-line">
                        <div className="h-full bg-measured" style={{ width: `${layer.value ?? 0}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </Panel>

              <Panel>
                <PanelHeader title="Engine & formula configuration" dense />
                <div className="space-y-1.5 p-3 text-xs">
                  {[
                    ["Engine version", ENGINE_VERSION],
                    ["Curve", `${analysis.profile.curve.kind} · σ×${analysis.profile.curve.sigmaScale}`],
                    ["Combining method", AGGREGATION_LABEL[analysis.profile.aggregation]],
                    [
                      "Missing data",
                      analysis.profile.missingData === "penalize"
                        ? `penalise at ${analysis.profile.missingPenalty}`
                        : "renormalise weights",
                    ],
                    ["Reliability weighting", analysis.profile.reliabilityWeighting ? "on" : "off"],
                    ["Trust: measured", `${Math.round(analysis.profile.trustWeights.measured * 100)}%`],
                    ["Trust: manual", `${Math.round(analysis.profile.trustWeights.manual * 100)}%`],
                    ["Trust: AI", `${Math.round(analysis.profile.trustWeights.ai * 100)}%`],
                    ["AI feature ratings", `${Math.round(analysis.profile.trustWeights.featureAi * 100)}%`],
                  ].map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-2">
                      <span className="text-faint">{label}</span>
                      <span className="numeric text-right text-muted">{value}</span>
                    </div>
                  ))}
                </div>
              </Panel>

              <div className="min-w-0" data-testid="scoring-exports">
                <Panel>
                  <PanelHeader
                    title="Raw CSV & JSON exports"
                    subtitle="Download full metric tables or the raw analysis record."
                    dense
                  />
                  <div className="flex flex-wrap gap-2 p-3">
                    <Button
                      size="sm"
                      variant="secondary"
                      leadingIcon={<Download className="h-3.5 w-3.5" />}
                      onClick={() =>
                        downloadText(
                          metricsToCsv(analysis, computation),
                          `${slugify(analysis.name)}-metrics.csv`,
                          "text/csv",
                        )
                      }
                    >
                      Export CSV
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      leadingIcon={<FileJson className="h-3.5 w-3.5" />}
                      onClick={() =>
                        downloadJson({ engine: ENGINE_VERSION, analysis }, `${slugify(analysis.name)}.json`)
                      }
                    >
                      Export JSON
                    </Button>
                  </div>
                </Panel>
              </div>
            </div>

            <div className="min-w-0 space-y-4">
              <Panel>
                <PanelHeader
                  title="Step by step"
                  subtitle="Each step the score went through, recorded as it was calculated."
                  dense
                />
                <ol className="space-y-1 p-3">
                  {scores.explanation.map((line, index) => (
                    <li key={index} className="flex gap-2 text-sm leading-relaxed text-muted">
                      <span className="numeric w-4 shrink-0 text-faint">{index + 1}.</span>
                      <span className="min-w-0 break-words">{line}</span>
                    </li>
                  ))}
                </ol>
              </Panel>

              <Panel>
                <PanelHeader
                  title="Categories"
                  subtitle="Each category combines its measurements. Overriding a category replaces the calculated value and is labelled manual."
                />
                <div className="divide-y divide-line/60">
                  {(scores.pillars as PillarScore[]).map((pillar) => {
                    const expanded = expandedPillar === pillar.id;
                    return (
                      <div
                        key={pillar.id}
                        className="px-3 py-2"
                        data-pillar={pillar.id}
                        data-present={pillar.contributions.filter((c) => c.present).length}
                        data-asked={pillar.contributions.length}
                        data-coverage={pillar.coverage.toFixed(4)}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          {/* `min-w-[9rem]`: on a narrow screen the controls wrap under the name instead of
                          squeezing it to "Fr…". */}
                          <button
                            type="button"
                            onClick={() => setExpandedPillar(expanded ? null : pillar.id)}
                            className="flex min-w-[9rem] flex-1 items-center gap-2 text-left"
                          >
                            <ChevronDown
                              className={cn(
                                "h-3.5 w-3.5 shrink-0 text-faint transition-transform",
                                expanded && "rotate-180",
                              )}
                            />
                            <span className="min-w-0 break-words text-base text-ink">{pillar.label}</span>
                            {pillar.manualOverride && <Badge tone="manual">manual</Badge>}
                          </button>
                          <span className="numeric text-xs text-faint">w {(pillar.weight * 100).toFixed(0)}%</span>
                          <span className="w-20">
                            <ConfidenceBar value={pillar.coverage} showLabel />
                          </span>
                          <ScorePill score={pillar.score} />
                          <OverrideControl
                            value={pillar.manualOverride}
                            onApply={(score) => {
                              setPillarOverride(pillar.id, { score, at: Date.now(), note: "manual pillar override" });
                              toast.info("Pillar overridden", `${pillar.label} is now a manual value.`);
                            }}
                            onClear={() => setPillarOverride(pillar.id, null)}
                          />
                        </div>
                        <div className="mt-0.5 pl-6 text-2xs text-faint">
                          {AGGREGATION_LABEL[pillar.aggregation]} ·{" "}
                          {pillar.contributions.filter((c) => c.present).length}/{pillar.contributions.length} inputs
                          present
                        </div>
                        {expanded && (
                          <div className="pl-6">
                            <ContributionList contributions={pillar.contributions} />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </Panel>

              <Panel>
                <PanelHeader title="Face areas" subtitle="The same measurements grouped by part of the face." dense />
                <div className="grid grid-cols-1 gap-2 p-3 md:grid-cols-2">
                  {(scores.regions as RegionScore[]).map((region) => (
                    <div key={region.id} className="min-w-0 rounded border border-line/70 bg-canvas/30 p-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm text-ink">{region.label}</span>
                        <ScorePill score={region.score} />
                      </div>
                      <div className="mt-1 flex items-center gap-2">
                        <span className="numeric text-2xs text-faint">w {(region.weight * 100).toFixed(0)}%</span>
                        <span className="flex-1">
                          <ConfidenceBar value={region.coverage} />
                        </span>
                        {region.manualOverride && <Badge tone="manual">manual</Badge>}
                      </div>
                      <p className="mt-1 line-clamp-2 text-2xs leading-snug text-faint">{region.description}</p>
                      <div className="mt-1">
                        <OverrideControl
                          value={region.manualOverride}
                          onApply={(score) =>
                            setRegionOverride(region.id, { score, at: Date.now(), note: "manual region override" })
                          }
                          onClear={() => setRegionOverride(region.id, null)}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </Panel>
            </div>
          </div>
        </AdvancedSection>
      )}

      <div className="flex items-center justify-end gap-2 text-xs text-faint">
        <RefreshCw className="h-3 w-3" />
        Every value on this page recomputes from the current landmarks — there is no cached score to drift out of date.
      </div>
    </Page>
  );
};

export default function ScoringPage() {
  const params = useParams() as { id: string };
  return (
    <AnalysisGuard id={params.id}>
      <ScoringContent id={params.id} />
    </AnalysisGuard>
  );
}
