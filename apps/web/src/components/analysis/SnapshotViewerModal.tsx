import { Link } from "react-router";
import { ArrowUpRight, GitCompareArrows } from "lucide-react";
import type { AnalysisSnapshot } from "@facelab/domain/analysis/types";
import { describeCoverage } from "@facelab/domain/scoring/describe";
import { METRIC_CATEGORY_LABEL } from "@facelab/domain/scoring/types";
import { formatDate } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { ScoreDial, scoreColor } from "@/components/ui/DataViz";
import { Badge } from "@/components/ui/Indicators";
import { Modal } from "@/components/ui/Overlay";

export interface SnapshotViewerModalProps {
  open: boolean;
  snapshot: AnalysisSnapshot | null;
  analysisName?: string;
  analysisId?: string;
  onClose: () => void;
}

const pillarLabel = (id: string): string =>
  id === "features" ? "Features" : (METRIC_CATEGORY_LABEL[id as keyof typeof METRIC_CATEGORY_LABEL] ?? id);

const originLabel = (origin: AnalysisSnapshot["origin"]): string | null => {
  if (origin === "detection") return "Baseline";
  if (origin === "auto") return "Auto";
  if (origin === "manual") return "Manual";
  return null;
};

export const SnapshotViewerContent = ({ snapshot }: { snapshot: AnalysisSnapshot }) => {
  const scale = snapshot.scores.scale ?? snapshot.profile.scale;
  const display = snapshot.scores.display;
  const raw = snapshot.scores.raw;
  const percent = display === null ? null : ((display - scale.min) / (scale.max - scale.min || 1)) * 100;
  const coverage = describeCoverage(snapshot.scores);
  const modelCoveragePct = Math.round((snapshot.summary.coverage ?? snapshot.scores.coverage) * 100);
  const photoCoverage = snapshot.summary.photoCoverage ?? snapshot.scores.photoCoverage;
  const origin = originLabel(snapshot.origin);

  const pillars: { id: string; label: string; score: number | null; coverage?: number }[] =
    snapshot.scores.pillars.length > 0
      ? snapshot.scores.pillars.map((pillar) => ({
          id: pillar.id,
          label: pillarLabel(pillar.id),
          score: pillar.score,
          coverage: pillar.coverage,
        }))
      : Object.entries(snapshot.summary.pillars ?? {}).map(([id, score]) => ({
          id,
          label: pillarLabel(id),
          score,
        }));

  return (
    <div className="space-y-5" data-testid="snapshot-viewer-content" data-snapshot-id={snapshot.id}>
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <Badge tone="neutral">
          {snapshot.profile.name} v{snapshot.profile.version}
        </Badge>
        <Badge tone="neutral">engine {snapshot.engineVersion}</Badge>
        {origin && <Badge tone="accent">{origin}</Badge>}
        <span className="ml-auto text-xs text-muted" data-testid="snapshot-timestamp">
          {formatDate(snapshot.createdAt, { dateStyle: "medium", timeStyle: "medium" })}
        </span>
      </div>

      <div className="flex flex-col items-center gap-5 rounded-xl border border-line bg-panel p-4 sm:flex-row sm:items-start">
        <div className="shrink-0">
          <ScoreDial
            score={raw}
            display={display === null ? "—" : display.toFixed(scale.decimals)}
            label={scale.label}
            tier={snapshot.scores.tier}
            coverage={snapshot.summary.coverage}
            partial={coverage.partial}
            basis={snapshot.scores.basis}
            size={132}
          />
        </div>

        <div className="min-w-0 flex-1 space-y-3 text-center sm:text-left">
          <div>
            <div className="text-xs font-medium uppercase tracking-[0.08em] text-faint">Frozen overall score</div>
            {display === null ? (
              <div className="mt-1 text-md font-medium text-muted">No landmarks scored when taken</div>
            ) : (
              <div className="mt-1 flex flex-wrap items-baseline justify-center gap-2 sm:justify-start">
                <span
                  className="numeric text-4xl font-semibold leading-none tracking-tight"
                  style={{ color: scoreColor(percent) }}
                  data-testid="snapshot-display-score"
                >
                  {display.toFixed(scale.decimals)}
                  {scale.suffix ?? ""}
                </span>
                <span className="text-sm text-muted">{scale.label}</span>
                {snapshot.scores.tier && (
                  <Badge tone="neutral" className="ml-1">
                    {snapshot.scores.tier}
                  </Badge>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 rounded-lg border border-line/70 bg-raised/50 p-3 text-left sm:grid-cols-3">
            <div>
              <div className="text-xs text-faint">Model coverage</div>
              <div className="numeric mt-0.5 text-md font-semibold text-ink" data-testid="snapshot-coverage">
                {modelCoveragePct}%
              </div>
            </div>
            <div>
              <div className="text-xs text-faint">Internal (0–100)</div>
              <div className="numeric mt-0.5 text-md font-semibold text-ink">{raw === null ? "—" : raw.toFixed(1)}</div>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <div className="text-xs text-faint">{snapshot.scores.basis ? "Inputs scored" : "Photo coverage"}</div>
              <div className="numeric mt-0.5 text-md font-semibold text-ink">
                {snapshot.scores.basis
                  ? `${snapshot.scores.basis.scored} / ${snapshot.scores.basis.asked}`
                  : photoCoverage !== undefined
                    ? `${Math.round(photoCoverage * 100)}%`
                    : "—"}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div>
        <div className="mb-2.5 flex items-baseline justify-between">
          <h3 className="text-sm font-semibold text-ink">Pillar breakdown</h3>
          <span className="text-xs text-faint">0–100 scale per category</span>
        </div>
        {pillars.length === 0 ? (
          <p className="rounded-lg border border-line/60 px-3 py-3 text-sm text-muted">
            No pillar scores recorded in this snapshot.
          </p>
        ) : (
          <ul className="space-y-2.5" data-testid="snapshot-pillars">
            {pillars.map((pillar) => {
              const width = pillar.score === null ? 0 : Math.max(2, Math.min(100, pillar.score));
              return (
                <li key={pillar.id} className="space-y-1" data-pillar-id={pillar.id}>
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="truncate font-medium text-ink">{pillar.label}</span>
                    <div className="flex shrink-0 items-baseline gap-2">
                      {pillar.coverage !== undefined && (
                        <span className="numeric text-xs text-faint">{Math.round(pillar.coverage * 100)}% cov</span>
                      )}
                      <span className="numeric font-semibold text-ink">
                        {pillar.score === null ? "—" : Math.round(pillar.score)}
                      </span>
                    </div>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-line/70">
                    <div
                      className="h-full rounded-full transition-[width] duration-300"
                      style={{
                        width: `${width}%`,
                        background: scoreColor(pillar.score),
                      }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
};

export const SnapshotViewerModal = ({
  open,
  snapshot,
  analysisName,
  analysisId,
  onClose,
}: SnapshotViewerModalProps) => {
  if (!snapshot) {
    return (
      <Modal open={false} onClose={onClose} title="Snapshot" size="lg">
        <div />
      </Modal>
    );
  }

  const compareHref = analysisId ? `/compare?base=${analysisId}&snapshot=${snapshot.id}` : "/compare";

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={analysisName ? `${analysisName} · Snapshot` : "Snapshot"}
      description={`Frozen ${formatDate(snapshot.createdAt, { dateStyle: "medium", timeStyle: "medium" })}`}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Link to={compareHref} onClick={onClose}>
              <Button
                size="sm"
                variant="secondary"
                leadingIcon={<GitCompareArrows className="h-3.5 w-3.5" aria-hidden />}
              >
                Compare
              </Button>
            </Link>
            {analysisId && (
              <Link to={`/analysis/${analysisId}`} onClick={onClose}>
                <Button size="sm" variant="primary" trailingIcon={<ArrowUpRight className="h-3.5 w-3.5" aria-hidden />}>
                  Open analysis
                </Button>
              </Link>
            )}
          </div>
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        </div>
      }
    >
      <SnapshotViewerContent snapshot={snapshot} />
    </Modal>
  );
};
