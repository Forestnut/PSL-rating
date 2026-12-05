import { newestScoredSnapshot } from "@facelab/domain/analysis/snapshots";
import { Link } from "react-router";
import { ImageOff, Layers, MoreHorizontal } from "lucide-react";
import { useImageUrl } from "@/hooks/useAnalysisData";
import type { Analysis } from "@facelab/domain/analysis/types";
import { cn, formatRelative } from "@/lib/utils";
import { Badge, ScorePill } from "@/components/ui/Indicators";
import { MiniBars } from "@/components/ui/DataViz";
import { METRIC_CATEGORY_LABEL } from "@facelab/domain/scoring/types";

const pillarLabel = (id: string) =>
  id === "features" ? "Features" : (METRIC_CATEGORY_LABEL[id as keyof typeof METRIC_CATEGORY_LABEL] ?? id);

export const AnalysisThumb = ({ analysis, className }: { analysis: Analysis; className?: string }) => {
  const preferred = analysis.images.find((i) => i.role === "front") ?? analysis.images[0];
  const url = useImageUrl(preferred?.blobId);
  return (
    <div className={cn("relative overflow-hidden rounded-md border border-line bg-canvas", className)}>
      {url ? (
        <img src={url} alt="" className="h-full w-full object-cover opacity-90" loading="lazy" />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-faint">
          <ImageOff className="h-4 w-4" />
        </div>
      )}
    </div>
  );
};

export const AnalysisCard = ({ analysis }: { analysis: Analysis }) => {
  const snapshot = newestScoredSnapshot(analysis);
  const score = snapshot?.summary.overall ?? null;
  const pillars = Object.entries(snapshot?.summary.pillars ?? {})
    .filter(([, value]) => value !== null)
    .slice(0, 5)
    .map(([id, value]) => ({ id, label: pillarLabel(id), value: value ?? null }));

  return (
    <Link
      to={`/analysis/${analysis.id}`}
      className="group panel flex flex-col overflow-hidden transition-colors hover:border-faint/40"
    >
      <div className="flex gap-3 p-3">
        <AnalysisThumb analysis={analysis} className="h-[74px] w-[58px] shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              {/* The name is what tells one card from another: below `sm`, where no pointer shows the rest, it wraps. */}
              <div
                className="break-words text-md font-medium leading-snug text-ink group-hover:text-accent sm:truncate"
                title={analysis.name}
              >
                {analysis.name}
              </div>
              <div className="mt-0.5 text-xs text-faint">{formatRelative(analysis.updatedAt)}</div>
            </div>
            <MoreHorizontal className="h-3.5 w-3.5 shrink-0 text-faint opacity-0 transition-opacity group-hover:opacity-100" />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Badge tone={analysis.images.length >= 2 ? "good" : "neutral"}>
              <Layers className="h-2.5 w-2.5" /> {analysis.images.length} view{analysis.images.length === 1 ? "" : "s"}
            </Badge>
            <Badge tone={analysis.status === "ready" ? "good" : "warn"}>{analysis.status}</Badge>
            {snapshot && (
              <span className="ml-auto flex items-center gap-1 text-xs text-faint">
                score <ScorePill score={score} />
              </span>
            )}
          </div>
        </div>
      </div>
      <div className="border-t border-line px-3 py-2">
        {pillars.length > 0 ? (
          <MiniBars items={pillars} />
        ) : (
          <div className="text-xs text-faint">Not scored yet — open to evaluate and snapshot.</div>
        )}
      </div>
    </Link>
  );
};
