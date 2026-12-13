import { newestScoredSnapshot } from "@facelab/domain/analysis/snapshots";
import { Link } from "react-router";
import { ImageOff, Layers, Trash2 } from "lucide-react";
import { useImageUrl } from "@/hooks/useAnalysisData";
import type { Analysis } from "@facelab/domain/analysis/types";
import { cn, formatRelative } from "@/lib/utils";
import { IconButton } from "@/components/ui/Button";
import { Glass } from "@/components/ui/Glass";
import { scoreColor } from "@/components/ui/DataViz";

export const AnalysisThumb = ({ analysis, className }: { analysis: Analysis; className?: string }) => {
  const preferred = analysis.images.find((i) => i.role === "front") ?? analysis.images[0];
  const url = useImageUrl(preferred?.blobId);
  return (
    <div className={cn("relative overflow-hidden bg-canvas", className)}>
      {url ? (
        <img src={url} alt="" className="h-full w-full object-cover" loading="lazy" />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-faint">
          <ImageOff className="h-4 w-4" />
        </div>
      )}
    </div>
  );
};

/** A library entry: the face, the name, one score. Everything else is one click away in Results. */
export const AnalysisCard = ({
  analysis,
  onDelete,
}: {
  analysis: Analysis;
  onDelete?: (analysis: Analysis) => void;
}) => {
  const snapshot = newestScoredSnapshot(analysis);
  const display = snapshot?.scores.display ?? null;
  const scale = snapshot?.scores.scale ?? analysis.profile.scale;
  const percent = display === null ? null : ((display - scale.min) / (scale.max - scale.min)) * 100;

  return (
    <Link to={`/analysis/${analysis.id}`} className="focusring group block rounded-2xl" aria-label={analysis.name}>
      <Glass interactive className="flex items-center gap-4 p-3">
        <AnalysisThumb analysis={analysis} className="h-20 w-16 shrink-0 rounded-xl" />
        <div className="min-w-0 flex-1">
          <div
            className="break-words text-[15px] font-semibold leading-snug text-ink sm:truncate"
            title={analysis.name}
          >
            {analysis.name}
          </div>
          <div className="mt-0.5 text-[13px] text-muted">{formatRelative(analysis.updatedAt)}</div>
          <div className="mt-2 flex items-center gap-1.5 text-[13px] text-muted">
            <Layers className="h-3.5 w-3.5" aria-hidden />
            {analysis.images.length} photo{analysis.images.length === 1 ? "" : "s"}
            {analysis.status !== "ready" && <span className="text-warn">· {analysis.status}</span>}
          </div>
        </div>
        <div className="shrink-0 pr-1 text-right">
          {display === null ? (
            <span className="text-[13px] text-faint">Not scored</span>
          ) : (
            <>
              <div className="numeric text-2xl font-semibold leading-none" style={{ color: scoreColor(percent) }}>
                {display.toFixed(scale.decimals)}
              </div>
              <div className="mt-1 text-[12px] text-muted">{scale.label}</div>
            </>
          )}
        </div>
        {onDelete && (
          <IconButton
            type="button"
            label="Delete analysis"
            variant="ghost"
            size="xs"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onDelete(analysis);
            }}
            className="shrink-0 text-faint hover:text-bad"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden />
          </IconButton>
        )}
      </Glass>
    </Link>
  );
};
