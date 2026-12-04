import type { GuideDefinition, GuideId, GuideResult } from "@facelab/domain/analysis/guides";
import { LANDMARK_BY_ID } from "@facelab/domain/landmarks/catalog";
import type { ViewType } from "@facelab/domain/landmarks/types";
import { ALL_METRICS } from "@facelab/domain/metrics/registry";
import { Select } from "@/components/ui/Controls";
import { StatusDot } from "@/components/ui/Indicators";
import { cn } from "@/lib/utils";

interface LayersBarProps {
  view: ViewType;
  guideStates: { guide: GuideDefinition; result: GuideResult }[];
  activeGuides: ReadonlySet<GuideId>;
  annotateGuides: boolean;
  focusedMetricId: string | null;
  annotationCount: number;
  onToggleGuide: (id: GuideId) => void;
  onToggleAnnotate: () => void;
  onFocusMetric: (id: string | null) => void;
}

/** Guide layers, the values switch and the metric focus selector above the canvas. */
export const LayersBar = ({
  view,
  guideStates,
  activeGuides,
  annotateGuides,
  focusedMetricId,
  annotationCount,
  onToggleGuide,
  onToggleAnnotate,
  onFocusMetric,
}: LayersBarProps) => (
  <div className="flex flex-wrap items-center gap-1.5 border-b border-line bg-panel/30 px-3 py-1.5">
    <span className="micro-label mr-0.5">Layers</span>
    {guideStates.map(({ guide, result }) => {
      const active = activeGuides.has(guide.id);
      const ready = result.primitives.length > 0;
      const missingLabel = result.missing
        .map((landmarkId) => LANDMARK_BY_ID[landmarkId]?.name ?? landmarkId)
        .join(", ");
      const title = ready
        ? `${guide.label} — ${guide.description}`
        : missingLabel
          ? `${guide.label} needs: ${missingLabel}.`
          : `${guide.label} is not available for this view yet.`;
      return (
        <button
          key={guide.id}
          type="button"
          onClick={() => onToggleGuide(guide.id)}
          disabled={!ready}
          title={title}
          aria-pressed={active && ready}
          className={cn(
            "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs transition-colors",
            active && ready
              ? "border-accent/50 bg-accent/10 text-accent"
              : ready
                ? "border-line text-muted hover:border-faint/60 hover:text-ink"
                : "cursor-not-allowed border-line/60 text-faint",
          )}
        >
          <StatusDot tone={active && ready ? "good" : ready ? "neutral" : "warn"} />
          {guide.short}
        </button>
      );
    })}
    <button
      type="button"
      onClick={onToggleAnnotate}
      aria-pressed={annotateGuides}
      title="Show or hide values and names drawn on guides and the focused construction"
      className={cn(
        "rounded border px-1.5 py-0.5 text-xs transition-colors",
        annotateGuides ? "border-line text-muted hover:text-ink" : "border-line/60 text-faint hover:text-muted",
      )}
    >
      {annotateGuides ? "Values on" : "Values off"}
    </button>

    <div className="ml-auto flex items-center gap-1.5">
      {/* At every width: without it a phone showed a field that said "None", and not of what. */}
      <span className="text-xs text-faint" data-testid="metric-focus-label">
        Metric focus
      </span>
      <Select
        value={focusedMetricId ?? ""}
        onChange={(event) => onFocusMetric(event.target.value || null)}
        className="h-7 w-[190px] text-xs"
        aria-label="Focus a metric construction"
      >
        <option value="">None</option>
        {ALL_METRICS.filter((metric) => metric.views.includes(view)).map((metric) => (
          <option key={metric.id} value={metric.id}>
            {metric.label}
          </option>
        ))}
      </Select>
      <span className="hidden text-xs text-faint lg:inline">
        {annotationCount > 0
          ? `${annotationCount} annotation${annotationCount === 1 ? "" : "s"}`
          : "No measurements yet"}
      </span>
    </div>
  </div>
);
