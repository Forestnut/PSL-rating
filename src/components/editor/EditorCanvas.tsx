"use client";

/**
 * Interactive landmark canvas.
 *
 * Pointer → image coordinates are resolved through the SVG's own screen CTM matrix, so zoom, pan and
 * display rotation cannot desynchronise the cursor from the geometry. Dragging is local (previewed)
 * and committed once on pointer up, which keeps undo history meaningful instead of storing every
 * mouse move.
 */
import * as React from "react";
import { ZoomIn, ZoomOut, Maximize2, RotateCw, Crosshair } from "lucide-react";
import { ImageWithOverlay, type OverlayPoint } from "@/components/analysis/ImageWithOverlay";
import type { LandmarkSet } from "@/domain/landmarks/types";
import type { OverlayPrimitive } from "@/domain/metrics/overlay";
import type { Point } from "@/domain/geometry";
import { LANDMARK_BY_ID } from "@/domain/landmarks/catalog";
import { cn } from "@/lib/utils";
import { IconButton } from "@/components/ui/Button";

export interface DragPreview {
  id: string;
  x: number;
  y: number;
}

export const EditorCanvas = ({
  imageUrl,
  imageWidth,
  imageHeight,
  set,
  visibleIds,
  selectedId,
  pendingIds,
  highlightIds,
  primitives,
  rotation,
  showLabels,
  drag,
  onDragStart,
  onDragMove,
  onDragEnd,
  onSurfaceClick,
  onPointPointerDown,
  onRotate,
  className,
  disabled,
}: {
  imageUrl: string | null;
  imageWidth: number;
  imageHeight: number;
  set: LandmarkSet | null;
  visibleIds: ReadonlySet<string>;
  selectedId: string | null;
  pendingIds: readonly string[];
  highlightIds: ReadonlySet<string>;
  primitives: OverlayPrimitive[];
  rotation: number;
  showLabels: boolean;
  drag: DragPreview | null;
  onDragStart: (id: string) => void;
  onDragMove: (point: Point) => void;
  onDragEnd: () => void;
  onSurfaceClick: (point: Point) => void;
  onPointPointerDown: (id: string, event: React.PointerEvent<SVGElement>) => boolean;
  onRotate: (delta: number) => void;
  className?: string;
  disabled?: boolean;
}) => {
  const svgRef = React.useRef<SVGSVGElement>(null);
  const dragging = React.useRef(false);
  const [zoom, setZoom] = React.useState(1);
  const [pan, setPan] = React.useState({ x: 0, y: 0 });
  const panRef = React.useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(null);

  const points: OverlayPoint[] = React.useMemo(() => {
    if (!set) return [];
    const out: OverlayPoint[] = [];
    for (const [id, point] of Object.entries(set.points)) {
      if (!visibleIds.has(id)) continue;
      const def = LANDMARK_BY_ID[id];
      const custom = set.customDefs.find((c) => c.id === id);
      const isPending = pendingIds.includes(id);
      const tone =
        id === selectedId || isPending
          ? "accent"
          : highlightIds.has(id)
            ? "ai"
            : point.source === "manual" || point.source === "custom"
              ? "manual"
              : point.confidence < 0.6
                ? "low"
                : "ground";
      out.push({
        id,
        point: drag && drag.id === id ? { x: drag.x, y: drag.y } : point,
        tone,
        label: def?.abbr ?? custom?.name ?? id,
        selected: id === selectedId,
        active: isPending || highlightIds.has(id),
      });
    }
    return out;
  }, [set, visibleIds, selectedId, pendingIds, highlightIds, drag]);

  const toImagePoint = React.useCallback((event: React.PointerEvent<SVGSVGElement> | React.MouseEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const p = svg.createSVGPoint();
    p.x = event.clientX;
    p.y = event.clientY;
    const mapped = p.matrixTransform(ctm.inverse());
    return { x: mapped.x, y: mapped.y };
  }, []);

  React.useEffect(() => {
    if (!dragging.current) return;
    const move = (event: PointerEvent) => {
      const svg = svgRef.current;
      if (!svg) return;
      const ctm = svg.getScreenCTM();
      if (!ctm) return;
      const p = svg.createSVGPoint();
      p.x = event.clientX;
      p.y = event.clientY;
      const mapped = p.matrixTransform(ctm.inverse());
      onDragMove({ x: Math.max(0, Math.min(imageWidth, mapped.x)), y: Math.max(0, Math.min(imageHeight, mapped.y)) });
    };
    const up = () => {
      dragging.current = false;
      onDragEnd();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [onDragMove, onDragEnd, imageWidth, imageHeight, drag]);

  const handleSurfacePointerDown = (point: Point, event: React.PointerEvent<SVGSVGElement>) => {
    if (disabled) return;
    if (event.button === 1 || event.shiftKey || event.altKey) {
      // Pan gesture
      panRef.current = { startX: event.clientX, startY: event.clientY, originX: pan.x, originY: pan.y };
      const move = (moveEvent: PointerEvent) => {
        if (!panRef.current) return;
        setPan({
          x: panRef.current.originX + (moveEvent.clientX - panRef.current.startX),
          y: panRef.current.originY + (moveEvent.clientY - panRef.current.startY),
        });
      };
      const up = () => {
        panRef.current = null;
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      return;
    }
    onSurfaceClick(point);
  };

  return (
    <div className={cn("relative flex h-full w-full flex-col overflow-hidden rounded-lg border border-line bg-[#06070800]", className)}>
      <div className="relative min-h-0 flex-1">
        <div className="absolute inset-0 flex items-center justify-center overflow-hidden p-2">
          <div
            className="relative h-full w-full transition-transform"
            style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: "center" }}
          >
            <ImageWithOverlay
              src={imageUrl}
              width={imageWidth}
              height={imageHeight}
              rotation={rotation}
              points={points}
              primitives={primitives}
              showLabels={showLabels}
              svgRef={svgRef}
              className="h-full w-full"
              onPointPointerDown={(id, event) => {
                if (disabled) return;
                event.stopPropagation();
                // The parent decides whether this click starts a drag (select tool) or is a pick
                // for a measurement / deletion, keeping tool semantics out of the canvas.
                if (onPointPointerDown(id, event)) {
                  dragging.current = true;
                  onDragStart(id);
                }
              }}
              onSurfacePointerDown={(point, event) => handleSurfacePointerDown(point, event)}
            />
          </div>
        </div>

        {/* zoom / rotate controls */}
        <div className="absolute bottom-2 right-2 flex flex-col gap-1 rounded-md border border-line bg-panel/90 p-1 backdrop-blur">
          <IconButton label="Zoom in" size="xs" onClick={() => setZoom((z) => Math.min(4, z * 1.25))}>
            <ZoomIn className="h-3.5 w-3.5" />
          </IconButton>
          <IconButton label="Zoom out" size="xs" onClick={() => setZoom((z) => Math.max(0.5, z / 1.25))}>
            <ZoomOut className="h-3.5 w-3.5" />
          </IconButton>
          <IconButton
            label="Reset view"
            size="xs"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </IconButton>
          <IconButton label="Rotate image 90°" size="xs" onClick={() => onRotate(90)}>
            <RotateCw className="h-3.5 w-3.5" />
          </IconButton>
        </div>

        <div className="absolute bottom-2 left-2 flex items-center gap-2 rounded-md border border-line bg-panel/90 px-2 py-1 text-[10px] text-faint backdrop-blur">
          <Crosshair className="h-3 w-3" />
          <span className="numeric">{Math.round(zoom * 100)}%</span>
          <span className="text-line">|</span>
          <span>{points.length} points visible</span>
        </div>
      </div>
    </div>
  );
};
