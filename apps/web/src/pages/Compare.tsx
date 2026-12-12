import * as React from "react";
import { Link } from "react-router";
import { GitCompareArrows, Info } from "lucide-react";
import { useAnalysisLibrary, useAnalysisStore } from "@/store/analysis";
import { computeAnalysis } from "@facelab/domain/analysis/compute";
import { METRIC_BY_ID } from "@facelab/domain/metrics/registry";
import type { MetricResult } from "@facelab/domain/metrics/types";
import { ENGINE_VERSION, type Analysis, type AnalysisSnapshot } from "@facelab/domain/analysis/types";
import { describeCoverage } from "@facelab/domain/scoring/describe";
import { formatRelative, cn } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Badge, Delta, EvidenceBadge, ScorePill } from "@/components/ui/Indicators";
import { EmptyState, Panel, PanelHeader, Skeleton } from "@/components/ui/Surfaces";
import { Dumbbell, MiniBars, ScoreDial } from "@/components/ui/DataViz";
import { Select } from "@/components/ui/Controls";
import { Glass } from "@/components/ui/Glass";
import { toast } from "@/store/ui";

interface Selection {
  analysisId: string;
  snapshotId: string | null;
}

interface Loaded {
  name: string;
  subtitle: string;
  results: MetricResult[];
  scores: {
    raw: number | null;
    display: number | null;
    tier: string;
    scaleLabel: string;
    coverage: number;
    /** The score rests on only part of the model. */
    partial: boolean;
    /** Inputs scored, of those asked for. Absent from snapshots made before engine 0.6.0. */
    basis?: { scored: number; asked: number };
    /** Engine that produced the figures; coverage is comparable only between equal versions. */
    engineVersion: string;
    pillars: { id: string; label: string; score: number | null }[];
    profileName: string;
    profileVersion: number;
  };
  images: { role: string; blobId: string; width: number; height: number }[];
  analysis: Analysis;
  snapshot: AnalysisSnapshot | null;
  measurementCount: number;
}

const canonical = (results: readonly MetricResult[]): MetricResult[] => {
  const seen = new Set<string>();
  const out: MetricResult[] = [];
  for (const result of results) {
    if (seen.has(result.metricId)) continue;
    seen.add(result.metricId);
    out.push(result);
  }
  return out;
};

const load = (analysis: Analysis, snapshotId: string | null): Loaded => {
  if (!snapshotId) {
    const computation = computeAnalysis(analysis);
    return {
      name: analysis.name,
      subtitle: `current state · ${formatRelative(analysis.updatedAt)}`,
      results: computation.scoringResults,
      scores: {
        raw: computation.scores.raw,
        display: computation.scores.display,
        tier: computation.scores.tier,
        scaleLabel: computation.scores.scale.label,
        coverage: computation.scores.coverage,
        partial: describeCoverage(computation.scores).partial,
        basis: computation.scores.basis,
        engineVersion: ENGINE_VERSION,
        pillars: computation.scores.pillars.map((pillar) => ({
          id: pillar.id,
          label: pillar.label,
          score: pillar.score,
        })),
        profileName: computation.scores.profileName,
        profileVersion: computation.scores.profileVersion,
      },
      images: analysis.images.map((image) => ({
        role: image.role,
        blobId: image.blobId,
        width: image.width,
        height: image.height,
      })),
      analysis,
      snapshot: null,
      measurementCount: computation.measurements.length,
    };
  }
  const snapshot = analysis.snapshots.find((item) => item.id === snapshotId);
  if (!snapshot) return load(analysis, null);
  return {
    name: analysis.name,
    subtitle: `snapshot · ${formatRelative(snapshot.createdAt)}`,
    results: canonical([...snapshot.results.front, ...snapshot.results.threeQuarter, ...snapshot.results.side]),
    scores: {
      raw: snapshot.scores.raw,
      display: snapshot.scores.display,
      tier: snapshot.scores.tier,
      scaleLabel: snapshot.scores.scale.label,
      coverage: snapshot.scores.coverage,
      partial: describeCoverage(snapshot.scores).partial,
      basis: snapshot.scores.basis,
      engineVersion: snapshot.engineVersion,
      pillars: snapshot.scores.pillars.map((pillar) => ({ id: pillar.id, label: pillar.label, score: pillar.score })),
      profileName: snapshot.profile.name,
      profileVersion: snapshot.profile.version,
    },
    images: analysis.images.map((image) => ({
      role: image.role,
      blobId: image.blobId,
      width: image.width,
      height: image.height,
    })),
    analysis,
    snapshot,
    measurementCount: 0,
  };
};

const SidePicker = ({
  label,
  value,
  onChange,
  analyses,
}: {
  label: string;
  value: Selection | null;
  onChange: (selection: Selection) => void;
  analyses: Analysis[];
}) => {
  const analysis = analyses.find((item) => item.id === value?.analysisId) ?? analyses[0];
  const snapshots = analysis ? [...analysis.snapshots].sort((a, b) => b.createdAt - a.createdAt) : [];
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="micro-label w-full">{label}</span>
      <Select
        aria-label={`${label}: analysis`}
        value={analysis?.id ?? ""}
        onChange={(event) => onChange({ analysisId: event.target.value, snapshotId: null })}
        className="h-7 w-[160px] text-sm"
      >
        {analyses.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </Select>
      <Select
        aria-label={`${label}: snapshot`}
        value={value?.snapshotId ?? "current"}
        onChange={(event) =>
          onChange({
            analysisId: analysis?.id ?? "",
            snapshotId: event.target.value === "current" ? null : event.target.value,
          })
        }
        className="h-7 w-[150px] text-sm"
      >
        <option value="current">Current state</option>
        {snapshots.map((snapshot) => (
          <option key={snapshot.id} value={snapshot.id}>
            {new Date(snapshot.createdAt).toLocaleDateString()}{" "}
            {new Date(snapshot.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </option>
        ))}
      </Select>
    </div>
  );
};

export default function ComparePage() {
  const library = useAnalysisLibrary();
  const hydrated = useAnalysisStore((s) => s.hydrated);
  const store = useAnalysisStore();
  const [left, setLeft] = React.useState<Selection | null>(null);
  const [right, setRight] = React.useState<Selection | null>(null);
  const [query, setQuery] = React.useState("");
  const [onlyChanges, setOnlyChanges] = React.useState(true);
  const [duplicating, setDuplicating] = React.useState(false);

  React.useEffect(() => {
    if (library.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    const base = params.get("base");
    const snapshot = params.get("snapshot");
    if (!left) {
      const analysis = library.find((item) => item.id === base) ?? library[0];
      setLeft({
        analysisId: analysis.id,
        snapshotId: snapshot && analysis.snapshots.some((s) => s.id === snapshot) ? snapshot : null,
      });
    }
    if (!right) {
      const other = library.find((item) => item.id !== (base ?? library[0].id)) ?? library[0];
      setRight({ analysisId: other.id, snapshotId: null });
    }
  }, [library, left, right]);

  const leftLoaded = React.useMemo(() => {
    if (!left) return null;
    const analysis = library.find((item) => item.id === left.analysisId);
    return analysis ? load(analysis, left.snapshotId) : null;
  }, [left, library]);

  const rightLoaded = React.useMemo(() => {
    if (!right) return null;
    const analysis = library.find((item) => item.id === right.analysisId);
    return analysis ? load(analysis, right.snapshotId) : null;
  }, [right, library]);

  const diffs = React.useMemo(() => {
    if (!leftLoaded || !rightLoaded) return [];
    const rightMap = new Map(rightLoaded.results.map((result) => [result.metricId, result]));
    const ids = new Set([...leftLoaded.results.map((r) => r.metricId), ...rightMap.keys()]);
    return [...ids]
      .map((metricId) => {
        const a = leftLoaded.results.find((result) => result.metricId === metricId) ?? null;
        const b = rightMap.get(metricId) ?? null;
        const def = METRIC_BY_ID[metricId];
        const valueDelta =
          a?.value !== null && a?.value !== undefined && b?.value !== null && b?.value !== undefined
            ? b.value - a.value
            : null;
        const scoreDelta =
          a?.score !== null && a?.score !== undefined && b?.score !== null && b?.score !== undefined
            ? b.score - a.score
            : null;
        return {
          metricId,
          label: a?.label ?? b?.label ?? def?.label ?? metricId,
          group: a?.group ?? b?.group ?? def?.group ?? "Other",
          unit: a?.unit ?? b?.unit ?? def?.unit ?? "ratio",
          a: a?.formatted ?? "—",
          b: b?.formatted ?? "—",
          aScore: a?.score ?? null,
          bScore: b?.score ?? null,
          valueDelta,
          scoreDelta,
          evidence: a?.reference?.evidence ?? b?.reference?.evidence,
          aProvenance: a?.provenance,
          bProvenance: b?.provenance,
        };
      })
      .filter((row) =>
        onlyChanges
          ? (row.scoreDelta !== null && Math.abs(row.scoreDelta) >= 1) ||
            (row.valueDelta !== null && Math.abs(row.valueDelta) > 1e-9)
          : true,
      )
      .sort((rowA, rowB) => Math.abs(rowB.scoreDelta ?? 0) - Math.abs(rowA.scoreDelta ?? 0));
  }, [leftLoaded, rightLoaded, onlyChanges]);

  const filteredDiffs = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return diffs;
    return diffs.filter((row) => row.label.toLowerCase().includes(q) || row.metricId.toLowerCase().includes(q));
  }, [diffs, query]);

  if (!hydrated) {
    return (
      <div className="mx-auto max-w-[1240px] space-y-3 p-6">
        <Skeleton className="h-24" />
        <Skeleton className="h-72" />
      </div>
    );
  }

  if (library.length === 0) {
    return (
      <div className="mx-auto max-w-[1240px] p-6">
        <EmptyState
          icon={<GitCompareArrows className="h-4 w-4" />}
          title="Nothing to compare yet"
          titleAs="h1"
          description="Comparison works over stored analyses and snapshots. Create an analysis, take a snapshot, change something, then compare the two states."
          action={
            <Link to="/new">
              <Button size="sm" variant="primary">
                Create an analysis
              </Button>
            </Link>
          }
        />
      </div>
    );
  }

  const overallDelta =
    leftLoaded?.scores.raw !== null &&
    leftLoaded?.scores.raw !== undefined &&
    rightLoaded?.scores.raw !== null &&
    rightLoaded?.scores.raw !== undefined
      ? rightLoaded.scores.raw - leftLoaded.scores.raw
      : null;

  const profileMismatch =
    leftLoaded && rightLoaded
      ? leftLoaded.scores.profileName !== rightLoaded.scores.profileName ||
        leftLoaded.scores.profileVersion !== rightLoaded.scores.profileVersion
      : false;

  const pillarRows =
    leftLoaded && rightLoaded
      ? leftLoaded.scores.pillars.map((pillar) => {
          const other = rightLoaded.scores.pillars.find((item) => item.id === pillar.id);
          return { id: pillar.id, label: pillar.label, a: pillar.score, b: other?.score ?? null };
        })
      : [];

  return (
    <div className="mx-auto max-w-[1240px] space-y-5 p-4 pt-8 lg:p-6 lg:pt-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Compare</h1>
          <p className="mt-1 max-w-2xl text-[15px] leading-relaxed text-muted">
            Two states side by side. Snapshots show real change, free of later edits.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <SidePicker label="Left" value={left} onChange={setLeft} analyses={library} />
          <SidePicker label="Right" value={right} onChange={setRight} analyses={library} />
        </div>
      </div>

      {profileMismatch && (
        <div className="flex items-start gap-2 rounded-xl border border-warn/30 bg-warn/[0.06] px-4 py-3 text-xs leading-relaxed text-muted">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" />
          <span>
            These two sides were scored with different profiles or profile versions. Score differences therefore mix
            real change with model change. Compare <em>values</em> for geometry, and treat score deltas as conditional
            on the profile shown.
          </span>
        </div>
      )}

      {leftLoaded && rightLoaded && (
        <>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_auto_1fr]">
            {[leftLoaded, rightLoaded].map((side, index) => (
              <React.Fragment key={index}>
                {index === 1 && (
                  <div className="flex flex-row items-center justify-center gap-2 px-2 md:flex-col md:gap-1">
                    <Delta value={overallDelta} suffix="" />
                    <span className="text-xs text-faint">overall change</span>
                  </div>
                )}
                <Glass className="flex min-w-0 items-center gap-4 p-4 sm:p-5">
                  <ScoreDial
                    score={side.scores.raw}
                    display={side.scores.display === null ? "—" : side.scores.display.toFixed(0)}
                    label={side.scores.scaleLabel}
                    tier={side.scores.tier}
                    coverage={side.scores.coverage}
                    partial={side.scores.partial}
                    basis={side.scores.basis}
                    size={104}
                  />
                  <div className="min-w-0">
                    <div className="break-words text-md font-medium text-ink">{side.name}</div>
                    <div className="text-xs text-faint">{side.subtitle}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <Badge tone="neutral">
                        {side.scores.profileName} v{side.scores.profileVersion}
                      </Badge>
                      <Badge
                        tone={side.scores.partial ? "warn" : "good"}
                        title={`Model coverage as engine ${side.scores.engineVersion} computed it. Coverage is comparable only between equal engine versions.`}
                      >
                        {side.scores.partial ? "partial · " : ""}
                        {side.scores.basis
                          ? `${side.scores.basis.scored} of ${side.scores.basis.asked} measurements`
                          : `coverage ${Math.round(side.scores.coverage * 100)}%`}{" "}
                        · engine {side.scores.engineVersion}
                      </Badge>
                      <span className="text-2xs text-faint">{side.measurementCount} measurements</span>
                    </div>
                  </div>
                </Glass>
              </React.Fragment>
            ))}
          </div>

          <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
            <Panel className="min-w-0">
              <PanelHeader title="Categories" subtitle="Left is the hollow marker, right is the filled marker." dense />
              <div className="p-3">
                {pillarRows.length > 0 ? (
                  <Dumbbell rows={pillarRows} />
                ) : (
                  <p className="text-sm text-faint">No category scores.</p>
                )}
              </div>
            </Panel>
            <Panel className="min-w-0">
              <PanelHeader title="Images" subtitle="Drag the handle to wipe between the two." dense />
              {(() => {
                const pick = (side: typeof leftLoaded) =>
                  side?.images.find((item) => item.role === "front") ?? side?.images[0];
                const leftImage = pick(leftLoaded);
                const rightImage = pick(rightLoaded);
                if (leftImage && rightImage) {
                  return (
                    <div className="p-3">
                      <BeforeAfter leftBlobId={leftImage.blobId} rightBlobId={rightImage.blobId} />
                    </div>
                  );
                }
                return (
                  <div className="grid grid-cols-2 gap-1.5 p-2">
                    {[leftImage, rightImage].map((image, index) => (
                      <div key={index} className="min-w-0 space-y-0.5">
                        {image ? (
                          <ImageThumb blobId={image.blobId} />
                        ) : (
                          <div className="flex h-28 items-center justify-center rounded border border-dashed border-line text-xs text-faint">
                            no image
                          </div>
                        )}
                        <div className="text-2xs text-faint">
                          {index === 0 ? "left" : "right"} · {image?.role ?? "none"}
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </Panel>
          </div>

          <Panel>
            <PanelHeader
              title={`Metric differences · ${filteredDiffs.length}`}
              subtitle="Value deltas are in the metric's own unit; score deltas are points on the 0–100 internal scale."
              action={
                <div className="flex max-w-full flex-wrap items-center gap-1.5">
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Filter metrics"
                    aria-label="Filter metrics"
                    className="h-7 w-[140px] min-w-0 rounded border border-line bg-canvas px-2 text-sm text-ink outline-none focus:border-accent/50"
                  />
                  <Button
                    size="xs"
                    variant={onlyChanges ? "secondary" : "ghost"}
                    onClick={() => setOnlyChanges((value) => !value)}
                  >
                    {onlyChanges ? "Only changes" : "All metrics"}
                  </Button>
                </div>
              }
              dense
            />
            {/* Below `md`: one block per metric. Eight columns need about 640 px; in a 288 px panel the
                table scrolled sideways with the names and one figure in view, and dropped the evidence. */}
            <ul className="md:hidden" data-testid="compare-blocks">
              {filteredDiffs.map((row) => (
                <li
                  key={row.metricId}
                  className="border-b border-line/50 px-3 py-2 last:border-0"
                  data-compare-block={row.metricId}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm leading-snug text-ink" data-part="name">
                        {row.label}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-2xs text-faint">
                        {row.group}
                        {row.evidence && <EvidenceBadge level={row.evidence} />}
                      </div>
                    </div>
                    <div className="shrink-0 text-right" data-part="score-delta">
                      <Delta value={row.scoreDelta} suffix="" />
                      <div className="text-2xs uppercase tracking-wider text-faint">Δ score</div>
                    </div>
                  </div>
                  <dl className="mt-1.5 grid grid-cols-3 gap-2 text-sm">
                    <div data-part="left">
                      <dt className="text-2xs uppercase tracking-wider text-faint">Left</dt>
                      <dd className="numeric text-muted">{row.a}</dd>
                      <dd className="mt-0.5">
                        <ScorePill score={row.aScore} />
                      </dd>
                    </div>
                    <div data-part="right">
                      <dt className="text-2xs uppercase tracking-wider text-faint">Right</dt>
                      <dd className="numeric text-ink">{row.b}</dd>
                      <dd className="mt-0.5">
                        <ScorePill score={row.bScore} />
                      </dd>
                    </div>
                    <div data-part="value-delta">
                      <dt className="text-2xs uppercase tracking-wider text-faint">Δ value</dt>
                      <dd
                        className={cn(
                          "numeric",
                          (row.valueDelta ?? 0) > 0
                            ? "text-good"
                            : (row.valueDelta ?? 0) < 0
                              ? "text-warn"
                              : "text-faint",
                        )}
                      >
                        {row.valueDelta === null
                          ? "—"
                          : `${row.valueDelta > 0 ? "+" : ""}${row.valueDelta.toFixed(row.unit === "deg" ? 1 : 3)}`}
                      </dd>
                    </div>
                  </dl>
                </li>
              ))}
              {filteredDiffs.length === 0 && (
                <li className="px-3 py-6 text-center text-sm text-faint">
                  {onlyChanges ? "No metric changed between these two states." : "No metrics match the filter."}
                </li>
              )}
            </ul>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-2xs uppercase tracking-wider text-faint">
                    <th className="py-1.5 pl-3 pr-2 font-medium">Metric</th>
                    <th className="px-2 py-1.5 text-right font-medium">Left</th>
                    <th className="px-2 py-1.5 text-right font-medium">Right</th>
                    <th className="px-2 py-1.5 text-right font-medium">Δ value</th>
                    <th className="px-2 py-1.5 text-right font-medium">Left score</th>
                    <th className="px-2 py-1.5 text-right font-medium">Right score</th>
                    <th className="px-2 py-1.5 text-right font-medium">Δ score</th>
                    <th className="hidden px-2 py-1.5 text-right font-medium sm:table-cell">Evidence</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDiffs.map((row) => (
                    <tr key={row.metricId} className="border-b border-line/50 last:border-0">
                      <td className="py-1 pl-3 pr-2">
                        <div className="text-sm text-ink">{row.label}</div>
                        <div className="text-2xs text-faint">{row.group}</div>
                      </td>
                      <td className="numeric px-2 py-1 text-right text-muted">{row.a}</td>
                      <td className="numeric px-2 py-1 text-right text-ink">{row.b}</td>
                      <td
                        className={cn(
                          "numeric px-2 py-1 text-right",
                          (row.valueDelta ?? 0) > 0
                            ? "text-good"
                            : (row.valueDelta ?? 0) < 0
                              ? "text-warn"
                              : "text-faint",
                        )}
                      >
                        {row.valueDelta === null
                          ? "—"
                          : `${row.valueDelta > 0 ? "+" : ""}${row.valueDelta.toFixed(row.unit === "deg" ? 1 : 3)}`}
                      </td>
                      <td className="px-2 py-1 text-right">
                        <span className="inline-flex justify-end">
                          <ScorePill score={row.aScore} />
                        </span>
                      </td>
                      <td className="px-2 py-1 text-right">
                        <span className="inline-flex justify-end">
                          <ScorePill score={row.bScore} />
                        </span>
                      </td>
                      <td className="px-2 py-1 text-right">
                        <span className="inline-flex justify-end">
                          <Delta value={row.scoreDelta} suffix="" />
                        </span>
                      </td>
                      <td className="hidden px-2 py-1 text-right sm:table-cell">
                        {row.evidence && <EvidenceBadge level={row.evidence} />}
                      </td>
                    </tr>
                  ))}
                  {filteredDiffs.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-3 py-6 text-center text-sm text-faint">
                        {onlyChanges ? "No metric changed between these two states." : "No metrics match the filter."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel>
            <PanelHeader title="Pillar change" subtitle="Right minus left, in internal points." dense />
            <div className="p-3">
              <MiniBars
                items={pillarRows.map((row) => ({
                  id: row.id,
                  label: row.label,
                  value: row.a !== null && row.b !== null ? row.b - row.a : null,
                  max: 40,
                }))}
              />
            </div>
            <div className="border-t border-line px-3 py-2 text-2xs leading-relaxed text-faint">
              Note that a change in score can come from a moved landmark, a new image, a different profile or a newly
              rated feature. The table above separates the numeric change; it cannot tell you why it happened.
            </div>
          </Panel>
        </>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          size="xs"
          variant="ghost"
          loading={duplicating}
          onClick={async () => {
            const sourceId = left?.analysisId ?? library[0]?.id;
            if (!sourceId) return;
            // The copy is made from the stored record, so it can take a moment; say so, and say how
            // it ended. Before this the button did nothing visible, success or failure.
            setDuplicating(true);
            try {
              const copyId = await store.duplicateAnalysis(sourceId);
              if (!copyId) {
                toast.error("Could not duplicate", "The analysis could not be read from local storage.");
                return;
              }
              const copy = store.library.find((entry) => entry.id === copyId);
              // Snapshots are not copied on purpose: a new baseline starts a fresh timeline.
              toast.success("Analysis duplicated", `${copy?.name ?? "The copy"} was added without its snapshots.`);
            } catch (error) {
              toast.error("Could not duplicate", error instanceof Error ? error.message : "Storage refused the write.");
            } finally {
              setDuplicating(false);
            }
          }}
        >
          Duplicate left analysis as a new baseline
        </Button>
      </div>
    </div>
  );
}

const ImageThumb = ({ blobId }: { blobId: string }) => {
  const [url, setUrl] = React.useState<string | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    void import("@/lib/imageCache").then(({ getImageUrl }) =>
      getImageUrl(blobId).then((next) => {
        if (!cancelled) setUrl(next);
      }),
    );
    return () => {
      cancelled = true;
    };
  }, [blobId]);
  return url ? (
    <img src={url} alt="" className="h-28 w-full rounded border border-line object-cover object-[center_35%]" />
  ) : (
    <div className="h-28 w-full animate-pulse rounded border border-line bg-raised" />
  );
};

const useBlobUrl = (blobId: string | undefined) => {
  const [url, setUrl] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!blobId) {
      setUrl(null);
      return;
    }
    let cancelled = false;
    void import("@/lib/imageCache").then(({ getImageUrl }) =>
      getImageUrl(blobId).then((next) => {
        if (!cancelled) setUrl(next);
      }),
    );
    return () => {
      cancelled = true;
    };
  }, [blobId]);
  return url;
};

/** Two photos in one frame: drag the handle (or use the arrow keys) to wipe from left to right. */
const BeforeAfter = ({ leftBlobId, rightBlobId }: { leftBlobId: string; rightBlobId: string }) => {
  const leftUrl = useBlobUrl(leftBlobId);
  const rightUrl = useBlobUrl(rightBlobId);
  const [position, setPosition] = React.useState(50);
  const frame = React.useRef<HTMLDivElement>(null);

  const moveTo = (clientX: number) => {
    const box = frame.current?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    setPosition(Math.min(100, Math.max(0, ((clientX - box.left) / box.width) * 100)));
  };

  if (!leftUrl || !rightUrl) return <div className="aspect-[4/5] w-full animate-pulse rounded-xl bg-raised" />;
  return (
    <div
      ref={frame}
      data-testid="before-after"
      className="relative mx-auto aspect-[4/5] w-full max-w-[340px] touch-none select-none overflow-hidden rounded-xl border border-line"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        moveTo(event.clientX);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) moveTo(event.clientX);
      }}
    >
      <img src={rightUrl} alt="Right state" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
      <img
        src={leftUrl}
        alt="Left state"
        draggable={false}
        className="absolute inset-0 h-full w-full object-cover"
        style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
      />
      <span className="pointer-events-none absolute left-2 top-2 rounded-full bg-black/45 px-2 py-0.5 text-2xs text-white">
        Left
      </span>
      <span className="pointer-events-none absolute right-2 top-2 rounded-full bg-black/45 px-2 py-0.5 text-2xs text-white">
        Right
      </span>
      <div
        className="pointer-events-none absolute inset-y-0 w-px bg-white/90 shadow"
        style={{ left: `${position}%` }}
      />
      <div
        role="slider"
        tabIndex={0}
        aria-label="Compare left and right photo"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(position)}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") setPosition((value) => Math.max(0, value - 5));
          if (event.key === "ArrowRight") setPosition((value) => Math.min(100, value + 5));
        }}
        className="absolute top-1/2 grid h-9 w-9 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize place-items-center rounded-full border border-white/80 bg-white/30 text-white shadow-lg outline-none backdrop-blur focus-visible:ring-2 focus-visible:ring-accent"
        style={{ left: `${position}%` }}
      >
        <span aria-hidden className="text-xs leading-none">
          ⇆
        </span>
      </div>
    </div>
  );
};
