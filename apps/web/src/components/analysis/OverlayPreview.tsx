"use client";

import * as React from "react";
import { ImageWithOverlay } from "./ImageWithOverlay";
import { useActiveAnalysis, useAnalysisComputation, useImageUrl } from "@/hooks/useAnalysisData";
import { METRIC_BY_ID } from "@facelab/domain/metrics/registry";
import type { ViewType } from "@facelab/domain/landmarks/types";
import type { OverlayPrimitive } from "@facelab/domain/metrics/overlay";
import { measurementOverlay } from "@facelab/domain/analysis/measurements";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/store/settings";

/**
 * Renders the deterministic construction of one metric over the source photograph, so a number can
 * always be traced back to the geometry that produced it.
 */
export const OverlayPreview = ({
  view,
  metricId,
  measurementId,
  className,
  caption,
  showLandmarks,
}: {
  view: ViewType;
  metricId?: string;
  measurementId?: string;
  className?: string;
  caption?: string;
  showLandmarks?: boolean;
}) => {
  const analysis = useActiveAnalysis();
  const computation = useAnalysisComputation();
  /** Settings → Appearance → Overlays: off means the construction is not drawn on photographs. */
  const overlaysEnabled = useSettingsStore((s) => s.settings.ui.showOverlays);
  const image = analysis?.images.find((i) => i.role === view);
  const url = useImageUrl(image?.blobId);
  const resolver = computation?.resolvers[view];
  const drawLandmarks = (showLandmarks ?? true) && overlaysEnabled;

  let primitives: OverlayPrimitive[] = [];
  let effectiveCaption = caption ?? null;
  if (metricId && resolver) {
    const def = METRIC_BY_ID[metricId];
    const overlay = def?.overlay?.(resolver) ?? null;
    primitives = overlay?.primitives ?? [];
    effectiveCaption = caption ?? overlay?.caption ?? def?.formula ?? null;
  }
  if (measurementId && computation) {
    const result = computation.measurements.find((m) => m.measurement.id === measurementId);
    if (result) {
      // Same annotation function as the editor, so a preview can never disagree with the canvas.
      primitives = measurementOverlay(result);
      effectiveCaption = `${result.measurement.name}: ${result.formatted}`;
    }
  }

  const points =
    drawLandmarks && analysis?.landmarkSets[view]
      ? Object.entries(analysis.landmarkSets[view]!.points).map(([id, point]) => ({
          id,
          point,
          tone: point.source === "detected" ? ("ground" as const) : ("manual" as const),
        }))
      : [];

  return (
    <div className={cn("overflow-hidden rounded-lg border border-line bg-panel", className)}>
      {image && url ? (
        <ImageWithOverlay
          src={url}
          width={image.width}
          height={image.height}
          points={points}
          primitives={overlaysEnabled ? primitives : []}
          className="max-h-[320px]"
        />
      ) : (
        <div className="flex h-[180px] items-center justify-center text-sm text-faint">No {view} image</div>
      )}
      {effectiveCaption && (
        <div className="border-t border-line/70 px-2 py-1 text-xs leading-snug text-faint">{effectiveCaption}</div>
      )}
    </div>
  );
};
