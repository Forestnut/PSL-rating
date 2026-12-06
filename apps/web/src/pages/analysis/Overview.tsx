import { newestScoredSnapshot } from "@facelab/domain/analysis/snapshots";
import { LOW_RELIABILITY_THRESHOLD } from "@facelab/domain/landmarks/correction";
import * as React from "react";
import { Link } from "react-router";
import { useNavigate, useParams } from "react-router";
import { AlertTriangle, Camera, Crosshair, FileText, History, ImagePlus, RefreshCw, Trash2 } from "lucide-react";
import { AnalysisGuard } from "@/components/analysis/AnalysisGuard";
import { useActiveAnalysis, useAnalysisComputation, useImageUrl } from "@/hooks/useAnalysisData";
import { ImageActions } from "@/components/analysis/ImageActions";
import { useAnalysisStore } from "@/store/analysis";
import { CORE_LANDMARKS_BY_VIEW, isCorePlaced } from "@facelab/domain/landmarks/catalog";
import { sharedLabels } from "@facelab/domain/scoring/types";
import { estimateFromRegions, isCalibratedProfile, LONDON_MODEL } from "@facelab/domain/scoring/calibration-models";
import { cn, formatRelative } from "@/lib/utils";
import { Button, IconButton } from "@/components/ui/Button";
import { Badge, ConfidenceBar, ScorePill } from "@/components/ui/Indicators";
import { Callout, Divider, Panel, PanelHeader, Stat } from "@/components/ui/Surfaces";
import { CompositionBar, RadarChart, ScoreDial, TrendChart } from "@/components/ui/DataViz";
import { CoverageNote } from "@/components/scoring/CoverageSummary";
import { MetricHighlights } from "@/components/metric/MetricTable";
import { Modal } from "@/components/ui/Overlay";
import { GrowingField } from "@/components/ui/Controls";
import { toast } from "@/store/ui";
import type { ViewType } from "@facelab/domain/landmarks/types";

import { Page } from "@/components/layout/Page";

const ImageCard = ({ view }: { view: ViewType }) => {
  const analysis = useActiveAnalysis();
  const image = analysis?.images.find((i) => i.role === view);
  const url = useImageUrl(image?.blobId);
  const set = analysis?.landmarkSets[view];
  const core = CORE_LANDMARKS_BY_VIEW[view];
  const placed = set ? core.filter((id) => isCorePlaced(view, set.points, id)).length : 0;
  const coverage = core.length ? placed / core.length : 0;

  if (!image) {
    return (
      <div className="flex min-h-[240px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-line bg-panel/40 p-4 text-center">
        <ImagePlus className="h-5 w-5 text-faint" />
        <div className="text-base text-muted">No {view === "threeQuarter" ? "three-quarter" : view} view</div>
        <p className="max-w-[190px] text-xs leading-snug text-faint">
          {view === "side"
            ? "A true profile unlocks convexity, gonial angle, E-line and submental metrics."
            : "Add this view to broaden metric coverage."}
        </p>
        <ImageActions view={view} />
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-lg border border-line bg-panel">
      <div className="relative">
        {url ? (
          <img src={url} alt="" className="h-[220px] w-full object-cover" style={{ objectPosition: "center 35%" }} />
        ) : (
          <div className="flex h-[220px] items-center justify-center text-faint">
            <Camera className="h-5 w-5" />
          </div>
        )}
        <div className="absolute left-2 top-2 flex gap-1">
          <Badge tone="neutral" className="bg-black/60 backdrop-blur">
            {view === "threeQuarter" ? "Three-quarter" : view}
          </Badge>
          {image.quality && (
            <Badge
              tone={image.quality.overall >= 70 ? "good" : image.quality.overall >= 45 ? "warn" : "bad"}
              className="bg-black/60 backdrop-blur"
            >
              quality {image.quality.overall}
            </Badge>
          )}
        </div>
      </div>
      <div className="space-y-2 p-2.5">
        <div className="flex items-center justify-between text-xs">
          <span className="text-faint">Core landmarks</span>
          <span className="numeric text-muted">
            {placed}/{core.length}
          </span>
        </div>
        <ConfidenceBar value={coverage} />
        <div className="flex gap-1">
          <Link to={`/analysis/${analysis!.id}/editor?view=${view}`} className="flex-1">
            <Button size="xs" variant="secondary" className="w-full" leadingIcon={<Crosshair className="h-3 w-3" />}>
              Landmarks
            </Button>
          </Link>
          <ImageActions view={view} />
        </div>
      </div>
    </div>
  );
};

const OverviewContent = ({ id }: { id: string }) => {
  const navigate = useNavigate();
  const analysis = useActiveAnalysis();
  const computation = useAnalysisComputation();
  const fetchSnapshot = useAnalysisStore((s) => s.fetchSnapshot);
  const removeAnalysis = useAnalysisStore((s) => s.removeAnalysis);
  const rename = useAnalysisStore((s) => s.rename);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [name, setName] = React.useState(analysis?.name ?? "");

  React.useEffect(() => {
    setName(analysis?.name ?? "");
  }, [analysis?.name]);

  if (!analysis || !computation) return null;

  const { scores, scoringResults } = computation;
  const ambiguousMissingLabels = sharedLabels(scores.missing);
  const scoredCount = scoringResults.filter((r) => r.score !== null).length;
  const lowConfidence = scoringResults.filter(
    (r) => r.value !== null && r.reliability < LOW_RELIABILITY_THRESHOLD,
  ).length;
  const needsSide = !analysis.images.some((i) => i.role === "side");
  // The inputs that wait for a side photograph, as the score report counts them. (Counting results
  // filed under the side view gave 0 here: without a side photograph there are no such results.)
  const sideMetrics =
    (scores.gaps ?? []).find((gap) => gap.state === "no-view" && gap.views?.join() === "side")?.count ?? 0;
  const snapshot = newestScoredSnapshot(analysis);
  const stale =
    !!snapshot &&
    (analysis.updatedAt > snapshot.createdAt + 2000 ||
      snapshot.profile.id !== analysis.profile.id ||
      snapshot.profile.version !== analysis.profile.version);

  // Only for the exact profile the model was fitted on, and not when a person has overridden scores.
  const estimate =
    isCalibratedProfile(analysis.profile) &&
    Object.keys(analysis.regionOverrides).length === 0 &&
    Object.keys(analysis.pillarOverrides).length === 0
      ? estimateFromRegions(scores.regions, analysis.settings.targetSex)
      : null;
  const pillarItems = scores.pillars.map((p) => ({ id: p.id, label: p.label, value: p.score }));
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

  const changeName = () => {
    if (name.trim() && name.trim() !== analysis.name) {
      rename(name.trim());
      toast.success("Renamed");
    }
  };

  return (
    <Page>
      <h1 className="sr-only">Summary</h1>
      {/* The name keeps a usable width: when the actions do not fit beside it they go underneath. With
          `min-w-0` alone the name field was 10 px wide on a 320 px screen, under the buttons. */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-[min(100%,16rem)] flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-1.5">
            <Badge tone={analysis.status === "ready" ? "good" : "warn"}>{analysis.status}</Badge>
            <Badge tone="neutral">{analysis.profile.name}</Badge>
            {analysis.settings.targetSex && <Badge tone="neutral">{analysis.settings.targetSex} reference</Badge>}
            <span className="text-xs text-faint">updated {formatRelative(analysis.updatedAt)}</span>
          </div>
          {/* The name is the title of this page, so it is shown whole: it wraps. As a single-line field
              it showed a third of a long name on a phone, and the rest only by moving the caret. */}
          <GrowingField
            value={name}
            onChange={(event) => setName(event.target.value.replace(/[\r\n]+/g, " "))}
            onBlur={changeName}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault(); // a name is one line; Enter finishes it
              event.currentTarget.blur();
            }}
            className="-ml-1 w-full max-w-md rounded border border-transparent bg-transparent px-1 py-0.5 text-xl font-medium leading-snug tracking-tight text-ink outline-none hover:border-line focus:border-accent/50"
            aria-label="Analysis name"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            leadingIcon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={() => {
              fetchSnapshot();
              toast.success("Snapshot stored", "Scores are now frozen with this scoring profile.");
            }}
          >
            Take snapshot
          </Button>
          <Link to={`/analysis/${id}/report`}>
            <Button size="sm" variant="outline" leadingIcon={<FileText className="h-3.5 w-3.5" />}>
              Report
            </Button>
          </Link>
          <IconButton label="Delete analysis" size="sm" variant="ghost" onClick={() => setDeleteOpen(true)}>
            <Trash2 className="h-3.5 w-3.5" />
          </IconButton>
        </div>
      </div>

      {analysis.images.length === 0 && (
        <Callout tone="warn" title="No images yet" icon={<AlertTriangle className="h-4 w-4" />}>
          Add a front view to start measuring.{" "}
          <Link to="/new" className="text-accent hover:underline">
            Create an analysis with images
          </Link>
          .
        </Callout>
      )}

      {stale && (
        <Callout tone="warn" title="Snapshot is behind your edits" icon={<History className="h-4 w-4" />}>
          Landmarks, ratings or the scoring profile changed after the last snapshot. Take a new snapshot to record the
          current state — the previous snapshot is preserved unchanged.
        </Callout>
      )}

      {needsSide && analysis.images.length > 0 && (
        <Callout
          tone="accent"
          title="Profile metrics are waiting for a side view"
          icon={<Camera className="h-4 w-4" />}
        >
          <span data-testid="side-view-waiting" data-count={sideMetrics}>
            {sideMetrics > 0
              ? `${sideMetrics} side-view metrics cannot be evaluated.`
              : "Side-view metrics cannot be evaluated."}
          </span>{" "}
          Gonial angle, facial convexity, E-line and submental analysis all require a true profile.{" "}
          {/* Adding it here, not in another analysis: the whole point of the profile is to be measured together with the front view. */}
          <Button
            size="xs"
            variant="secondary"
            className="mt-1.5"
            data-testid="add-side-photo"
            onClick={() => document.querySelector<HTMLInputElement>('[data-testid="image-input-side"]')?.click()}
          >
            Add a profile photograph
          </Button>
        </Callout>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.45fr_1fr]">
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <ImageCard view="front" />
            <ImageCard view="side" />
            <ImageCard view="threeQuarter" />
          </div>

          <Panel>
            <PanelHeader
              title="Key measurements"
              subtitle="Strongest results and the values furthest from their reference range."
              action={
                <Link to={`/analysis/${id}/harmony`} className="text-sm text-accent hover:underline tap-link">
                  All metrics
                </Link>
              }
            />
            <div className="p-3">
              <MetricHighlights results={scoringResults} />
            </div>
          </Panel>

          <Panel>
            <PanelHeader
              title="Coverage & provenance"
              subtitle="How much of the model has data, and where it came from."
            />
            <div className="space-y-3 p-3">
              <div
                className="flex items-center justify-between text-sm"
                title="How much of the scoring model was evaluated at all."
              >
                <span className="text-muted">Model coverage</span>
                <span className="numeric text-ink">{Math.round(scores.coverage * 100)}%</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-line">
                <div className="h-full rounded-full bg-measured" style={{ width: `${scores.coverage * 100}%` }} />
              </div>
              {scores.photoCoverage !== undefined && (
                <>
                  <div
                    className="flex items-center justify-between text-sm"
                    title="How much of what the supplied photographs allow is done."
                  >
                    <span className="text-muted">Photo coverage</span>
                    <span className="numeric text-ink">{Math.round(scores.photoCoverage * 100)}%</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-line">
                    <div
                      className="h-full rounded-full bg-measured/70"
                      style={{ width: `${scores.photoCoverage * 100}%` }}
                    />
                  </div>
                </>
              )}
              {(scores.gaps ?? []).length > 0 && (
                <ul
                  className="list-disc space-y-0.5 pl-4 text-xs leading-snug text-muted"
                  data-testid="coverage-actions"
                >
                  {(scores.gaps ?? []).map((gap) => (
                    <li key={`${gap.state}:${(gap.views ?? []).join("+")}`}>{gap.action}</li>
                  ))}
                </ul>
              )}
              {provenanceParts.length > 0 ? (
                <>
                  <CompositionBar parts={provenanceParts} height={6} />
                  <div className="flex flex-wrap gap-3 text-xs text-faint">
                    {provenanceParts.map((part) => (
                      <span key={part.id} className="inline-flex items-center gap-1">
                        <span className="h-1.5 w-3 rounded-full" style={{ background: part.color }} />
                        {part.label} {Math.round(part.value)}%
                      </span>
                    ))}
                  </div>
                </>
              ) : (
                <p className="text-sm text-faint">No contributions yet — place landmarks to begin.</p>
              )}
              <Divider />
              <div className="grid grid-cols-2 gap-3">
                <Stat label="Scored metrics" value={`${scoredCount}`} hint={`${scoringResults.length} evaluated`} />
                <Stat
                  label="Low confidence"
                  value={`${lowConfidence}`}
                  hint={lowConfidence > 0 ? "Check landmark placement" : "All values well-supported"}
                />
              </div>
              {scores.missing.length > 0 && (
                <details className="group">
                  <summary className="cursor-pointer text-sm text-muted hover:text-ink">
                    {scores.missing.length} inputs missing — reason list
                  </summary>
                  <ul className="mt-2 space-y-1">
                    {scores.missing.slice(0, 10).map((item) => (
                      <li
                        key={`${item.kind ?? "input"}:${item.id}`}
                        className="flex flex-col gap-x-2 text-xs text-faint sm:flex-row sm:items-center sm:justify-between"
                        data-missing-row
                      >
                        <span className="sm:truncate" title={`${item.label} (${item.id})`}>
                          {item.label}
                          {ambiguousMissingLabels.has(item.label) && <span className="numeric"> {item.id}</span>}
                        </span>
                        <span className="sm:max-w-[60%] sm:shrink-0 sm:truncate" title={item.reason} data-part="reason">
                          {item.reason}
                        </span>
                      </li>
                    ))}
                    {scores.missing.length > 10 && (
                      <li className="text-xs text-faint">
                        +{scores.missing.length - 10} more —{" "}
                        <Link to={`/analysis/${id}/scoring`} className="text-accent hover:underline">
                          full list in Scoring
                        </Link>
                      </li>
                    )}
                  </ul>
                </details>
              )}
            </div>
          </Panel>
        </div>

        <div className="space-y-4">
          <Panel className="p-4">
            <div className="flex flex-col items-center">
              <ScoreDial
                score={scores.raw}
                display={scores.display === null ? "—" : String(scores.display)}
                label={analysis.profile.scale.label}
                tier={scores.tier}
                coverage={scores.coverage}
                partial={scores.partial}
                basis={scores.basis}
                size={148}
              />
              <CoverageNote report={scores} className="mt-1 max-w-[260px] text-center text-xs" />
              <div className="mt-2 flex items-center gap-1.5">
                <Link to={`/analysis/${id}/scoring`} className="tap-link text-sm text-accent hover:underline">
                  {analysis.profile.name}
                </Link>
                {snapshot && <Badge tone="neutral">snapshot {formatRelative(snapshot.createdAt)}</Badge>}
              </div>
              <p className="mt-2 text-center text-xs leading-relaxed text-faint">{scores.explanation.at(-1)}</p>
            </div>
            {estimate && (
              <>
                <Divider className="my-3" />
                <div className="text-center" data-testid="calibrated-estimate">
                  <div className="text-xs uppercase tracking-wide text-faint">Estimated rating by people</div>
                  <div className="numeric mt-1 text-2xl text-ink">
                    {estimate.rating.toFixed(1)} <span className="text-sm text-faint">/ 7</span>
                  </div>
                  <div className="numeric text-xs text-muted">
                    likely {estimate.low.toFixed(1)}–{estimate.high.toFixed(1)} · about the{" "}
                    {Math.round(estimate.percentile)}th percentile for your sex
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-faint">
                    Rough guide, not a verdict. Fitted on {LONDON_MODEL.n} photographs (r≈{LONDON_MODEL.cvR.toFixed(2)}{" "}
                    on unseen faces), so the range is wide.
                  </p>
                </div>
              </>
            )}
            <Divider className="my-3" />
            <div className="space-y-2.5">
              {scores.pillars.map((pillar) => (
                <div key={pillar.id}>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted">{pillar.label}</span>
                    <span className="flex items-center gap-1.5">
                      {pillar.manualOverride && <Badge tone="manual">manual</Badge>}
                      <span className="numeric text-ink">{pillar.score === null ? "—" : pillar.score.toFixed(0)}</span>
                    </span>
                  </div>
                  <div className="mt-1 h-1 overflow-hidden rounded-full bg-line">
                    <div
                      className={cn(
                        "h-full rounded-full",
                        (pillar.score ?? 0) >= 90
                          ? "bg-good"
                          : (pillar.score ?? 0) >= 70
                            ? "bg-measured"
                            : (pillar.score ?? 0) >= 45
                              ? "bg-warn"
                              : "bg-bad",
                      )}
                      style={{ width: `${pillar.score ?? 0}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </Panel>

          {pillarItems.some((p) => p.value !== null) && (
            <Panel className="flex flex-col items-center p-3">
              <div className="micro-label mb-1 self-start">Pillar profile</div>
              <RadarChart items={pillarItems} size={260} />
            </Panel>
          )}

          {analysis.snapshots.length >= 2 && (
            <Panel>
              <PanelHeader
                title="Your trend"
                subtitle={`${analysis.snapshots.length} snapshots in this analysis`}
                dense
              />
              <div className="p-3">
                <TrendChart
                  series={[
                    {
                      id: "overall",
                      label: "Overall",
                      color: "rgb(var(--measured))",
                      points: [...analysis.snapshots]
                        .sort((a, b) => a.createdAt - b.createdAt)
                        .map((s) => ({ t: s.createdAt, value: s.summary.overall })),
                    },
                  ]}
                  height={140}
                  formatY={(v) => v.toFixed(0)}
                />
              </div>
            </Panel>
          )}

          <Panel>
            <PanelHeader title="Next steps" dense />
            <div className="space-y-1.5 p-3">
              {[
                {
                  done: scoringResults.filter((r) => r.value !== null).length > 20,
                  label: "Complete the landmark set",
                  href: `/analysis/${id}/editor`,
                },
                { done: !needsSide, label: "Add a true profile view", href: "/new" },
                {
                  done: analysis.featureRatings.length >= 10,
                  label: "Rate visible features",
                  href: `/analysis/${id}/features`,
                },
                { done: !!snapshot, label: "Take a snapshot", href: `/analysis/${id}/scoring` },
              ].map((step) => (
                <Link
                  key={step.label}
                  to={step.href}
                  className="tap-row flex items-center gap-2 rounded px-2 py-1.5 text-sm text-muted transition-colors hover:bg-raised/60 hover:text-ink"
                >
                  <span
                    className={cn(
                      "flex h-3.5 w-3.5 items-center justify-center rounded-full border text-3xs",
                      step.done ? "border-good/50 bg-good/20 text-good" : "border-line text-faint",
                    )}
                  >
                    {step.done ? "✓" : ""}
                  </span>
                  {step.label}
                </Link>
              ))}
            </div>
          </Panel>

          <Panel className="p-3">
            <div className="micro-label mb-1.5">Snapshots</div>
            {analysis.snapshots.length === 0 ? (
              <p className="text-sm leading-snug text-faint">
                Snapshots freeze metric values and the scoring profile. They power history, compare and trend charts.
              </p>
            ) : (
              <div className="space-y-1">
                {analysis.snapshots.slice(0, 5).map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between rounded border border-line/60 px-2 py-1 text-xs"
                  >
                    <span className="text-muted">{formatRelative(s.createdAt)}</span>
                    <span className="flex items-center gap-2">
                      <span className="numeric text-faint">cov {Math.round(s.summary.coverage * 100)}%</span>
                      <ScorePill score={s.summary.overall} />
                    </span>
                  </div>
                ))}
              </div>
            )}
            <Link
              to={`/analysis/${id}/report`}
              className="mt-2 inline-flex items-center gap-1 text-xs text-accent hover:underline tap-link"
            >
              <FileText className="h-3 w-3" /> Generate report
            </Link>
          </Panel>
        </div>
      </div>

      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Delete this analysis?"
        description="The analysis, its snapshots and its stored images will be removed from this browser. This cannot be undone."
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setDeleteOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={async () => {
                await removeAnalysis(id);
                toast.success("Analysis deleted");
                navigate("/");
              }}
            >
              Delete permanently
            </Button>
          </>
        }
      >
        <div className="flex items-center gap-2 text-base text-muted">
          <AlertTriangle className="h-4 w-4 text-warn" />
          {analysis.images.length} image{analysis.images.length === 1 ? "" : "s"} and {analysis.snapshots.length}{" "}
          snapshot
          {analysis.snapshots.length === 1 ? "" : "s"} will be deleted.
        </div>
      </Modal>
    </Page>
  );
};

export default function AnalysisOverviewPage() {
  const params = useParams() as { id: string };
  return (
    <AnalysisGuard id={params.id}>
      <OverviewContent id={params.id} />
    </AnalysisGuard>
  );
}
