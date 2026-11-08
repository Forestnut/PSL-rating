"use client";

import * as React from "react";
import { ImageWithOverlay } from "./ImageWithOverlay";
import { useActiveAnalysis, useAnalysisComputation, useImageUrl } from "@/hooks/useAnalysisData";
import { METRIC_BY_ID } from "@/domain/metrics/registry";
import type { ViewType } from "@/domain/landmarks/types";
import type { OverlayPrimitive } from "@/domain/metrics/overlay";
import { cn } from "@/lib/utils";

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
  showLandmarks = true,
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
  const image = analysis?.images.find((i) => i.role === view);
  const url = useImageUrl(image?.blobId);
  const resolver = computation?.resolvers[view];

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
      primitives = result.segments.map((segment) => ({ kind: "segment", from: segment.a, to: segment.b, tone: "accent" }));
      if (result.measurement.kind === "midpoint" && result.points.length >= 2) {
        primitives.push({ kind: "point", at: result.points[result.points.length - 1], tone: "manual" });
      }
      effectiveCaption = `${result.measurement.name}: ${result.formatted}`;
    }
  }

  const points = showLandmarks && analysis?.landmarkSets[view]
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
          primitives={primitives}
          className="max-h-[320px]"
        />
      ) : (
        <div className="flex h-[180px] items-center justify-center text-[11px] text-faint">No {view} image</div>
      )}
      {effectiveCaption && (
        <div className="border-t border-line/70 px-2 py-1 text-[10px] leading-snug text-faint">{effectiveCaption}</div>
      )}
    </div>
  );
};
