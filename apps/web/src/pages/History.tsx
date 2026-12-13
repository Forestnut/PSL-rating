import { isEmptySnapshot } from "@facelab/domain/analysis/snapshots";
import type { AnalysisSnapshot } from "@facelab/domain/analysis/types";
import { Page } from "@/components/layout/Page";
import * as React from "react";
import { Link } from "react-router";
import { ArrowUpRight, CalendarClock, Download, Eye, GitCompareArrows } from "lucide-react";
import { useAnalysisLibrary, useAnalysisStore } from "@/store/analysis";
import { formatRelative } from "@/lib/utils";
import { slugify, snapshotToJson } from "@/lib/export";
import { SnapshotViewerModal } from "@/components/analysis/SnapshotViewerModal";
import { Button, IconButton } from "@/components/ui/Button";
import { Badge, Delta, ScorePill } from "@/components/ui/Indicators";
import { EmptyState, Skeleton, Stat } from "@/components/ui/Surfaces";
import { TrendChart } from "@/components/ui/DataViz";
import { Select } from "@/components/ui/Controls";
import { Glass } from "@/components/ui/Glass";
import { hasModelCoverage, LEGACY_COVERAGE_NOTE } from "@facelab/domain/scoring/describe";
import { METRIC_CATEGORY_LABEL } from "@facelab/domain/scoring/types";

const categoryLabel = (id: string) =>
  id === "features" ? "Features" : (METRIC_CATEGORY_LABEL[id as keyof typeof METRIC_CATEGORY_LABEL] ?? id);

interface Row {
  analysisId: string;
  analysisName: string;
  snapshotId: string;
  snapshot: AnalysisSnapshot;
  /** Taken before there was a landmark or a score (stored by builds before 0.6.0). */
  empty: boolean;
  createdAt: number;
  overall: number | null;
  coverage: number;
  /** `false`: the figure was counted the way engines before 0.5.2 counted it. */
  modelCoverage: boolean;
  profileName: string;
  profileVersion: number;
  engineVersion: string;
  delta: number | null;
}

export default function HistoryPage() {
  const library = useAnalysisLibrary();
  const hydrated = useAnalysisStore((s) => s.hydrated);
  const [analysisFilter, setAnalysisFilter] = React.useState<string>("all");
  const [viewedSnapshot, setViewedSnapshot] = React.useState<{
    analysisId: string;
    analysisName: string;
    snapshot: AnalysisSnapshot;
  } | null>(null);

  const rows = React.useMemo<Row[]>(() => {
    const all: Row[] = [];
    for (const analysis of library) {
      const snapshots = [...analysis.snapshots].sort((a, b) => a.createdAt - b.createdAt);
      snapshots.forEach((snapshot, index) => {
        // The change is measured from the snapshot before it that has a score: an empty one is not a baseline.
        const previous = snapshots
          .slice(0, index)
          .reverse()
          .find((item) => !isEmptySnapshot(item));
        all.push({
          analysisId: analysis.id,
          analysisName: analysis.name,
          snapshotId: snapshot.id,
          snapshot,
          empty: isEmptySnapshot(snapshot),
          createdAt: snapshot.createdAt,
          overall: snapshot.scores.raw,
          coverage: snapshot.summary.coverage,
          modelCoverage: hasModelCoverage(snapshot.scores),
          profileName: snapshot.profile.name,
          profileVersion: snapshot.profile.version,
          engineVersion: snapshot.engineVersion,
          delta:
            snapshot.scores.raw !== null && previous?.scores.raw !== null && previous !== undefined
              ? snapshot.scores.raw - (previous.scores.raw ?? 0)
              : null,
        });
      });
    }
    return all.sort((a, b) => b.createdAt - a.createdAt);
  }, [library]);

  const filtered = analysisFilter === "all" ? rows : rows.filter((row) => row.analysisId === analysisFilter);
  const analysesWithSnapshots = library.filter((analysis) => analysis.snapshots.length > 0);

  const chartAnalysis =
    analysisFilter === "all"
      ? analysesWithSnapshots.slice().sort((a, b) => b.updatedAt - a.updatedAt)[0]
      : analysesWithSnapshots.find((analysis) => analysis.id === analysisFilter);

  const chartSeries = React.useMemo(() => {
    if (!chartAnalysis) return [];
    const snapshots = [...chartAnalysis.snapshots].sort((a, b) => a.createdAt - b.createdAt);
    const pillarIds = [...new Set(snapshots.flatMap((snapshot) => Object.keys(snapshot.summary.pillars)))];
    const colors = [
      "rgb(var(--measured))",
      "rgb(var(--manual))",
      "rgb(var(--ai))",
      "rgb(var(--good))",
      "rgb(var(--warn))",
      "rgb(var(--faint))",
    ];
    return [
      {
        id: "overall",
        label: "Overall",
        color: "rgb(var(--ink))",
        points: snapshots.map((snapshot) => ({ t: snapshot.createdAt, value: snapshot.scores.raw })),
      },
      ...pillarIds.slice(0, 4).map((pillarId, index) => ({
        id: pillarId,
        label: categoryLabel(pillarId),
        color: colors[index % colors.length],
        points: snapshots.map((snapshot) => ({
          t: snapshot.createdAt,
          value: snapshot.summary.pillars[pillarId] ?? null,
        })),
      })),
    ];
  }, [chartAnalysis]);

  const latest = filtered.find((row) => !row.empty);
  const first = [...filtered].reverse().find((row) => !row.empty);
  const netChange =
    latest && first && latest.overall !== null && first.overall !== null ? latest.overall - first.overall : null;

  return (
    <Page className="gap-6 pt-8 lg:gap-7 lg:pt-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">History</h1>
          <p className="mt-1 text-[15px] text-muted">Snapshots never change, so every comparison is like with like.</p>
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-2">
          <Select
            value={analysisFilter}
            onChange={(event) => setAnalysisFilter(event.target.value)}
            aria-label="Show snapshots of"
            className="h-9 w-[200px] max-w-full text-base"
          >
            <option value="all">All analyses</option>
            {library.map((analysis) => (
              <option key={analysis.id} value={analysis.id}>
                {analysis.name}
              </option>
            ))}
          </Select>
          <Link to="/compare">
            <Button variant="secondary" leadingIcon={<GitCompareArrows className="h-4 w-4" />}>
              Compare
            </Button>
          </Link>
        </div>
      </div>

      {!hydrated ? (
        <div className="space-y-3">
          <Skeleton className="h-24" />
          <Skeleton className="h-64" />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<CalendarClock className="h-4 w-4" />}
          title="No snapshots yet"
          description="Take a snapshot from an analysis overview or the scoring screen. Each one freezes the current values so later edits cannot rewrite history."
          action={
            <Link to="/new">
              <Button size="sm" variant="primary">
                Create an analysis
              </Button>
            </Link>
          }
        />
      ) : (
        <>
          {/* Two by two on a phone: four short figures one under the other pushed the chart off the first screen. */}
          <Glass
            className="grid grid-cols-2 gap-x-4 gap-y-4 p-4 sm:grid-cols-4 sm:gap-6 sm:p-5"
            data-testid="history-stats"
          >
            <Stat
              label="Snapshots"
              value={`${filtered.length}`}
              hint={`across ${analysesWithSnapshots.length} analyses`}
            />
            <Stat
              label="Latest score"
              value={latest?.overall === null || !latest ? "—" : latest.overall.toFixed(0)}
              hint={latest ? formatRelative(latest.createdAt) : ""}
            />
            <Stat
              label="Change since first"
              value={netChange === null ? "—" : `${netChange > 0 ? "+" : ""}${netChange.toFixed(1)}`}
              hint={`Internal 0–100 score${netChange !== null ? ` · ${netChange > 0 ? "improved" : netChange < 0 ? "lower" : "unchanged"}` : ""}`}
            />
            <Stat
              label="Profiles used"
              value={`${new Set(filtered.map((row) => `${row.profileName} v${row.profileVersion}`)).size}`}
              hint="profile changes split the series"
            />
          </Glass>

          {chartAnalysis && (chartSeries[0]?.points.length ?? 0) >= 2 && (
            <Glass className="p-4 sm:p-5">
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h2 className="text-[17px] font-semibold text-ink">Progress · {chartAnalysis.name}</h2>
                  <p className="text-[13px] text-muted">
                    A change of scoring profile can move the line without any change to the face.
                  </p>
                </div>
                <Link
                  to={`/analysis/${chartAnalysis.id}/scoring`}
                  className="text-[14px] text-accent hover:underline tap-link"
                >
                  Scoring detail
                </Link>
              </div>
              <TrendChart series={chartSeries} height={200} formatY={(value) => value.toFixed(0)} />
            </Glass>
          )}

          <Glass className="overflow-hidden">
            <div className="px-4 pb-2 pt-4 sm:px-5">
              <h2 className="text-[17px] font-semibold text-ink">Timeline</h2>
              <p className="text-[13px] text-muted">Newest first. Export any snapshot as JSON to keep a copy.</p>
            </div>
            {filtered.some((row) => !row.modelCoverage) && filtered.some((row) => row.modelCoverage) && (
              <p
                className="border-y border-line/60 px-4 py-2 text-sm leading-snug text-warn sm:px-5"
                data-testid="coverage-versions-note"
              >
                Coverage is counted differently since engine 0.5.2: every input a profile asks for now counts,
                measurable or not. Figures marked “older count” read higher and cannot be compared with the others. The
                scores are unaffected.
              </p>
            )}
            <div className="divide-y divide-line/60">
              {filtered.map((row) => (
                <div
                  key={`${row.analysisId}-${row.snapshotId}`}
                  className="flex flex-wrap items-center gap-2 px-4 py-3 sm:px-5"
                  data-testid="history-row"
                  data-snapshot={row.snapshotId}
                >
                  {/* What the snapshot is keeps a line of its own on a narrow screen; the score and the
                      actions go under it. Sharing one line, the name was squeezed out of sight at 320 px. */}
                  <div className="min-w-[min(100%,14rem)] flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Link
                        to={`/analysis/${row.analysisId}`}
                        className="min-w-0 break-words text-[15px] font-medium text-ink hover:text-accent tap-link"
                        data-part="name"
                      >
                        {row.analysisName}
                      </Link>
                      <Badge tone="neutral">
                        {row.profileName} v{row.profileVersion}
                      </Badge>
                      <span className="text-2xs text-faint">engine {row.engineVersion}</span>
                    </div>
                    <div className="text-xs text-faint">
                      {new Date(row.createdAt).toLocaleString()} ·{" "}
                      <span
                        data-coverage-count={row.modelCoverage ? "model" : "legacy"}
                        data-analysis={row.analysisId}
                        title={row.modelCoverage ? undefined : LEGACY_COVERAGE_NOTE}
                      >
                        {row.empty
                          ? "Created — no landmarks yet"
                          : `coverage ${Math.round(row.coverage * 100)}%${row.modelCoverage ? "" : " (older count)"}`}
                      </span>
                    </div>
                  </div>
                  {row.delta !== null && <Delta value={row.delta} suffix="" />}
                  {!row.empty && <ScorePill score={row.overall} />}
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    leadingIcon={<Eye className="h-3 w-3" aria-hidden />}
                    onClick={() =>
                      setViewedSnapshot({
                        analysisId: row.analysisId,
                        analysisName: row.analysisName,
                        snapshot: row.snapshot,
                      })
                    }
                  >
                    View snapshot
                  </Button>
                  <Link to={`/compare?base=${row.analysisId}&snapshot=${row.snapshotId}`}>
                    <Button size="xs" variant="ghost" leadingIcon={<ArrowUpRight className="h-3 w-3" />}>
                      Compare
                    </Button>
                  </Link>
                  <IconButton
                    label="Export snapshot"
                    size="xs"
                    onClick={() => snapshotToJson(row.snapshot, slugify(row.analysisName))}
                  >
                    <Download className="h-3.5 w-3.5" />
                  </IconButton>
                </div>
              ))}
            </div>
          </Glass>
        </>
      )}

      <SnapshotViewerModal
        open={viewedSnapshot !== null}
        snapshot={viewedSnapshot?.snapshot ?? null}
        analysisName={viewedSnapshot?.analysisName}
        analysisId={viewedSnapshot?.analysisId}
        onClose={() => setViewedSnapshot(null)}
      />
    </Page>
  );
}
