import * as React from "react";
import { useParams } from "react-router";
import { Link } from "react-router";
import { ChevronDown, History, RefreshCw, SlidersHorizontal } from "lucide-react";
import { AnalysisGuard } from "@/components/analysis/AnalysisGuard";
import { SectionHeader } from "@/components/analysis/SectionHeader";
import { useActiveAnalysis, useAnalysisComputation } from "@/hooks/useAnalysisData";
import { useAnalysisStore } from "@/store/analysis";
import { useProfiles } from "@/store/analysis";
import { toast } from "@/store/ui";
import { AGGREGATION_LABEL, sharedLabels, type PillarScore, type RegionScore } from "@facelab/domain/scoring/types";
import { cloneProfile } from "@facelab/domain/scoring/profiles";
import type { Contribution } from "@facelab/domain/scoring/types";
import { ENGINE_VERSION } from "@facelab/domain/analysis/types";
import { cn, formatRelative } from "@/lib/utils";
import { downloadJson, metricsToCsv, downloadText, slugify } from "@/lib/export";
import { Button, IconButton as _IconButton } from "@/components/ui/Button";
import { Badge, ConfidenceBar, ProvenanceBadge, ScorePill } from "@/components/ui/Indicators";
import { Panel, PanelHeader, Stat, Callout, Divider } from "@/components/ui/Surfaces";
import { CompositionBar, ScoreDial, TrendChart } from "@/components/ui/DataViz";
import { Select } from "@/components/ui/Controls";
import {
  CoverageStats,
  InputStateBadge,
  NotScoredPanel,
  PartialModelNotice,
  CoverageNote,
  stateOfMissing,
} from "@/components/scoring/CoverageSummary";
import { hasModelCoverage, LEGACY_COVERAGE_NOTE } from "@facelab/domain/scoring/describe";
import { Page } from "@/components/layout/Page";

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
            className="order-first min-w-0 basis-full text-muted sm:order-none sm:flex-1 sm:basis-0 sm:truncate"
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
        <button onClick={() => setExpanded((v) => !v)} className="mt-1 text-xs text-accent hover:underline">
          {expanded ? "Show less" : `Show all ${present.length} contributions`}
          {missing.length > 0 ? ` · ${missing.length} missing` : ""}
        </button>
      )}
      {expanded && missing.length > 0 && (
        <div className="mt-1 rounded border border-line/60 px-1.5 py-1">
          <div className="micro-label mb-1">
            Missing inputs (weight {Math.round(missing.reduce((acc, c) => acc + c.weight, 0) * 100)}%)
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
              <span className="min-w-0 sm:truncate">
                {contribution.label}
                {contribution.reason && <span className="text-faint"> — {contribution.reason}</span>}
              </span>
              <span className="shrink-0">{(contribution.weight * 100).toFixed(0)}%</span>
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

  const snapshots = [...analysis.snapshots].sort((a, b) => a.createdAt - b.createdAt);

  return (
    <Page>
      <SectionHeader
        id={id}
        title="Scoring"
        description="A profile turns measured values into a score. The profile is data — weights, curves, aggregation and trust levels — and every step of the calculation is shown below."
        actions={
          <>
            <Select
              value={analysis.profile.id}
              onChange={(event) => switchProfile(event.target.value)}
              className="h-7 w-[190px] text-sm"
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
              onClick={() => void duplicateProfile()}
              leadingIcon={<SlidersHorizontal className="h-3.5 w-3.5" />}
            >
              Duplicate
            </Button>
            <Button
              size="sm"
              variant="primary"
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

      {analysis.profile.builtIn && (
        <Callout tone="accent" title="Built-in profiles are configurable models, not standards">
          “{analysis.profile.name}” is one declared assessment model. Duplicate it to change weights, curve steepness or
          missing-data policy; the original stays untouched for comparison.
        </Callout>
      )}

      <PartialModelNotice report={scores} scale={scores.scale} />

      {/* `min-w-0`: a grid column is otherwise as wide as the longest unbroken row inside it — the
          missing-input rows made this page 631 px wide on a 390 px screen. */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[300px_1fr]">
        <div className="min-w-0 space-y-3">
          <Panel className="flex flex-col items-center p-4">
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
            <div className="mt-2 text-center">
              <Link to="/profiles" className="tap-link text-sm text-accent hover:underline">
                {scores.profileName} v{scores.profileVersion}
              </Link>
              <div className="mt-0.5 text-xs text-faint">
                {analysis.profile.curve.kind} curve · σ×{analysis.profile.curve.sigmaScale} ·{" "}
                {AGGREGATION_LABEL[analysis.profile.aggregation]}
              </div>
            </div>
            <Divider className="my-3" />
            <div className="grid w-full grid-cols-2 gap-2">
              <CoverageStats report={scores} />
              <Stat
                label="Missing inputs"
                value={scores.missing.length === 0 ? "none" : `${scores.missing.length}`}
                hint={
                  analysis.profile.missingData === "penalize"
                    ? `penalised at ${analysis.profile.missingPenalty}`
                    : "renormalised, never imputed"
                }
              />
            </div>
            {provenanceParts.length > 0 && (
              <div className="mt-3 w-full">
                <div className="micro-label mb-1">Provenance mix</div>
                <CompositionBar parts={provenanceParts} height={6} />
                <div className="mt-1 flex flex-wrap gap-2 text-2xs text-faint">
                  {provenanceParts.map((part) => (
                    <span key={part.id} className="inline-flex items-center gap-1">
                      <span className="h-1 w-2.5 rounded-full" style={{ background: part.color }} />
                      {part.label} {Math.round(part.value)}%
                    </span>
                  ))}
                </div>
              </div>
            )}
          </Panel>

          <Panel>
            <PanelHeader
              title="Layer blend"
              dense
              subtitle="Pillars and anatomical regions are combined with explicit weights."
            />
            <div className="space-y-2 p-3">
              {[
                { label: "Pillar layer", value: scores.layerScores.pillars, weight: analysis.profile.layers.pillars },
                { label: "Region layer", value: scores.layerScores.regions, weight: analysis.profile.layers.regions },
              ].map((layer) => (
                <div key={layer.label}>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted">{layer.label}</span>
                    <span className="flex items-center gap-2">
                      <span className="numeric text-faint">{(layer.weight * 100).toFixed(0)}%</span>
                      <span className="numeric text-ink">{layer.value === null ? "—" : layer.value.toFixed(1)}</span>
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
            <PanelHeader title="Engine settings" dense />
            <div className="space-y-1 p-3 text-xs">
              {[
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
                ["Engine version", ENGINE_VERSION],
              ].map(([label, value]) => (
                <div key={label} className="flex justify-between gap-2">
                  <span className="text-faint">{label}</span>
                  <span className="numeric text-muted">{value}</span>
                </div>
              ))}
            </div>
          </Panel>
        </div>

        <div className="min-w-0 space-y-4">
          <Panel>
            <PanelHeader
              title="How this number was produced"
              subtitle="The engine records each aggregation step; nothing here is retro-fitted prose."
              dense
            />
            <ol className="space-y-1 p-3">
              {scores.explanation.map((line, index) => (
                <li key={index} className="flex gap-2 text-sm leading-relaxed text-muted">
                  <span className="numeric w-4 shrink-0 text-faint">{index + 1}.</span>
                  <span>{line}</span>
                </li>
              ))}
            </ol>
          </Panel>

          <Panel>
            <PanelHeader
              title="Pillars"
              subtitle="Each pillar combines its metrics with its own aggregation method. Overriding a pillar replaces the computed value and is labelled manual."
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
                      {AGGREGATION_LABEL[pillar.aggregation]} · {pillar.contributions.filter((c) => c.present).length}/
                      {pillar.contributions.length} inputs present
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
            <PanelHeader
              title="Regions"
              subtitle="Anatomical regions re-combine the same inputs into a second layer."
              dense
            />
            <div className="grid grid-cols-1 gap-2 p-3 md:grid-cols-2">
              {(scores.regions as RegionScore[]).map((region) => (
                <div key={region.id} className="rounded border border-line/70 bg-canvas/30 p-2">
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

          {scores.missing.length > 0 && (
            <Panel>
              <PanelHeader
                title={`Missing inputs · ${scores.missing.length}`}
                subtitle="Each input is listed once, with what is missing and the pillars and regions that wait for it. What the score does without them depends on the profile's missing-data policy."
                dense
              />
              {(scores.gaps ?? []).length > 0 && (
                <ul
                  className="space-y-0.5 border-b border-line/60 px-3 py-2 text-sm text-muted"
                  data-testid="missing-actions"
                >
                  {(scores.gaps ?? []).map((gap) => (
                    <li
                      key={`${gap.state}:${(gap.views ?? []).join("+")}`}
                      className="flex items-center gap-2"
                      data-gap={gap.state}
                      data-count={gap.count}
                      data-action={gap.action}
                    >
                      <InputStateBadge state={gap.state} />
                      <span>{gap.action}</span>
                    </li>
                  ))}
                </ul>
              )}
              {/* Explicit columns are `minmax(0, 1fr)`; an implicit one is as wide as its longest row,
                  which made the page wider than a phone. One column wherever the panel is narrow. */}
              <div
                className="grid max-h-80 grid-cols-1 gap-x-5 gap-y-1.5 overflow-y-auto p-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2"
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
                  return (
                    <div
                      key={`${item.kind ?? "input"}:${item.id}`}
                      data-input={`${item.kind ?? "input"}:${item.id}`}
                      data-state={stateOfMissing(item)}
                      className="min-w-0 text-xs leading-snug"
                      title={`${item.label} (${item.id}) — ${reason}.${usedBy ? ` Used by: ${usedBy}.` : ""}`}
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        {/* Below `sm` the line wraps: cut short, it lost the pillars and regions the input belongs to. */}
                        <span className="min-w-0 text-muted sm:truncate" data-part="input-name">
                          {item.label}
                          {/* Different inputs can share a display name (the same measurement scored in two pillars); the id tells them apart. */}
                          {ambiguousMissingLabels.has(item.label) && (
                            <span className="numeric text-faint"> {item.id}</span>
                          )}
                          {usedBy && <span className="text-faint"> · {usedBy}</span>}
                        </span>
                        <span className="numeric shrink-0 text-faint">w {(item.weight * 100).toFixed(0)}%</span>
                      </div>
                      {/* The reason is never cut: which landmarks or which photograph is the point of the row. */}
                      <div className="text-faint" data-reason>
                        {reason}
                      </div>
                    </div>
                  );
                })}
              </div>
            </Panel>
          )}

          <NotScoredPanel items={scores.notScored ?? []} />
        </div>
      </div>

      <Panel>
        <PanelHeader
          title="Snapshots"
          subtitle="A snapshot freezes values, scores and the profile together. Later edits never rewrite it."
          action={
            <div className="flex gap-1">
              <Button
                size="xs"
                variant="ghost"
                onClick={() =>
                  downloadText(metricsToCsv(analysis, computation), `${slugify(analysis.name)}-metrics.csv`, "text/csv")
                }
              >
                CSV
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => downloadJson({ engine: ENGINE_VERSION, analysis }, `${slugify(analysis.name)}.json`)}
              >
                JSON
              </Button>
              <Link to={`/compare?base=${id}`}>
                <Button size="xs" variant="outline">
                  Compare
                </Button>
              </Link>
            </div>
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
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </Panel>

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
