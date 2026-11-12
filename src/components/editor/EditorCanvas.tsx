"use client";

/**
 * Interactive landmark canvas.
 *
 * Pointer → image coordinates are resolved through the SVG's own screen CTM matrix, so zoom, pan and
 * display rotation cannot desynchronise the cursor from the geometry. Dragging is local (previewed)
 * and committed once on pointer up, which keeps undo history meaningful instead of storing every
 * mouse move.
 *
 * The viewport (zoom + pan) is display-only and lives in pure helpers (`domain/geometry/viewport`):
 *  - zoom is anchored at the cursor, so the point under the pointer stays put;
 *  - pan is bounded, so the image can be nudged but never lost;
 *  - the overlay compensates with `viewportScale`, so markers and labels keep their screen size
 *    instead of ballooning at 5× zoom.
 */
import * as React from "react";
import { Crosshair, Maximize2, RotateCw, ZoomIn, ZoomOut } from "lucide-react";
import { ImageWithOverlay, type OverlayPoint } from "@/components/analysis/ImageWithOverlay";
import type { LandmarkSet } from "@/domain/landmarks/types";
import type { OverlayPrimitive } from "@/domain/metrics/overlay";
import type { Point } from "@/domain/geometry";
import {
  DEFAULT_VIEWPORT,
  centreOnOffset,
  clampViewport,
  isDefaultViewport,
  zoomViewportAt,
  type Viewport,
} from "@/domain/geometry/viewport";
import { LANDMARK_BY_ID } from "@/domain/landmarks/catalog";
import { cn } from "@/lib/utils";
import { IconButton } from "@/components/ui/Button";

/** Magnifier dimensions. Screen pixels, so they stay constant regardless of the image size. */
const LOUPE_SIZE = 132;
const LOUPE_ZOOM = 4;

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
  hint,
  status,
  focusRequest,
  onViewportChange,
  showLoupe = true,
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
  /** `modifiers` lets the parent disable snapping while a modifier key is held. */
  onDragMove: (point: Point, modifiers: { altKey: boolean; shiftKey: boolean }) => void;
  onDragEnd: () => void;
  onSurfaceClick: (point: Point) => void;
  onPointPointerDown: (id: string, event: React.PointerEvent<SVGElement>) => boolean;
  onRotate: (delta: number) => void;
  /** Contextual instruction shown over the canvas (measurement picking, guided placement). */
  hint?: string | null;
  /** Transient status shown in the canvas HUD (e.g. the active snap alignment). */
  status?: string | null;
  /** Bumped `nonce` re-centres the view on `x`/`y` (image pixels), optionally zooming in. */
  focusRequest?: { x: number; y: number; zoom?: number; nonce: number } | null;
  /**
   * Reports the display transform so callers can convert screen-space tolerances into image pixels.
   * `screenPxPerImagePx` includes both the fitted size and the zoom.
   */
  onViewportChange?: (info: { scale: number; screenPxPerImagePx: number }) => void;
  /** Shows a magnified inset around the active landmark (desktop precision aid). */
  showLoupe?: boolean;
  className?: string;
  disabled?: boolean;
}) => {
  const svgRef = React.useRef<SVGSVGElement>(null);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const dragging = React.useRef(false);
  const [viewport, setViewport] = React.useState<Viewport>(DEFAULT_VIEWPORT);
  // Latest handlers, so the window listeners below are attached once per gesture instead of on every
  // pointermove (the previous version re-subscribed on each move because `drag` was a dependency).
  const handlers = React.useRef({ onDragMove, onDragEnd });
  handlers.current = { onDragMove, onDragEnd };
  const viewportRef = React.useRef(viewport);
  viewportRef.current = viewport;
  const onViewportChangeRef = React.useRef(onViewportChange);
  onViewportChangeRef.current = onViewportChange;
  React.useEffect(() => {
    const container = containerRef.current;
    const fit =
      container && imageWidth && imageHeight
        ? Math.min(container.clientWidth / imageWidth, container.clientHeight / imageHeight)
        : 1;
    onViewportChangeRef.current?.({ scale: viewport.scale, screenPxPerImagePx: (fit || 1) * viewport.scale });
  }, [viewport, imageWidth, imageHeight]);

  /** Points the user has touched are visually distinct from untouched automatic detections. */
  const isHumanPlaced = (source: string) => source !== "detected";

  /** Every viewport change goes through here, so pan bounds are enforced in exactly one place. */
  const applyViewport = React.useCallback((next: Viewport | ((current: Viewport) => Viewport)) => {
    const container = containerRef.current;
    const bounds = {
      containerWidth: container?.clientWidth ?? 0,
      containerHeight: container?.clientHeight ?? 0,
    };
    setViewport((current) => clampViewport(typeof next === "function" ? next(current) : next, bounds));
  }, []);

  /** Zooms around a screen point so the geometry under the cursor stays put. */
  const zoomAt = React.useCallback(
    (nextScale: number, clientX?: number, clientY?: number) => {
      const container = containerRef.current;
      let px = 0;
      let py = 0;
      if (container && clientX !== undefined && clientY !== undefined) {
        const rect = container.getBoundingClientRect();
        px = clientX - (rect.left + rect.width / 2);
        py = clientY - (rect.top + rect.height / 2);
      }
      applyViewport((current) => zoomViewportAt(current, nextScale, px, py));
    },
    [applyViewport]
  );

  const resetViewport = React.useCallback(() => setViewport(DEFAULT_VIEWPORT), []);

  // Wheel zoom needs a non-passive listener to prevent the page from scrolling. The handler reads the
  // latest scale from a ref so the listener is registered once, not on every zoom step.
  React.useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onWheel = (event: WheelEvent) => {
      if (disabled) return;
      event.preventDefault();
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
      zoomAt(viewportRef.current.scale * factor, event.clientX, event.clientY);
    };
    container.addEventListener("wheel", onWheel, { passive: false });
    return () => container.removeEventListener("wheel", onWheel);
  }, [zoomAt, disabled]);

  // A different photograph means a different coordinate space: never carry a zoom across images.
  React.useEffect(() => {
    setViewport(DEFAULT_VIEWPORT);
  }, [imageUrl]);

  /**
   * Centre the view on a landmark. The point is mapped through the SVG's own CTM, so rotation and the
   * current zoom are already accounted for and the requested point lands exactly in the middle.
   */
  const focusNonce = focusRequest?.nonce ?? 0;
  React.useEffect(() => {
    if (!focusRequest) return;
    const svg = svgRef.current;
    const container = containerRef.current;
    if (!svg || !container) return;
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const target = svg.createSVGPoint();
    target.x = focusRequest.x;
    target.y = focusRequest.y;
    const onScreen = target.matrixTransform(ctm);
    const rect = container.getBoundingClientRect();
    const dx = onScreen.x - (rect.left + rect.width / 2);
    const dy = onScreen.y - (rect.top + rect.height / 2);
    setViewport((current) =>
      clampViewport(centreOnOffset(current, { dx, dy }, Math.max(current.scale, focusRequest.zoom ?? current.scale)), {
        containerWidth: rect.width,
        containerHeight: rect.height,
      })
    );
    // `focusNonce` is the trigger: the same point can be re-centred deliberately.
  }, [focusNonce, focusRequest]);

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
            : isHumanPlaced(point.source)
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
        source: point.source,
        confidence: point.confidence,
      });
    }
    return out;
  }, [set, visibleIds, selectedId, pendingIds, highlightIds, drag]);

  // One listener registration per drag gesture. Depends on whether a drag is active, not on the
  // preview coordinates, so a 60 Hz drag no longer detaches and re-attaches window listeners.
  const dragActive = drag !== null;
  React.useEffect(() => {
    if (!dragActive) return;
    const move = (event: PointerEvent) => {
      const svg = svgRef.current;
      if (!svg) return;
      const ctm = svg.getScreenCTM();
      if (!ctm) return;
      const p = svg.createSVGPoint();
      p.x = event.clientX;
      p.y = event.clientY;
      const mapped = p.matrixTransform(ctm.inverse());
      handlers.current.onDragMove(
        {
          x: Math.max(0, Math.min(imageWidth, mapped.x)),
          y: Math.max(0, Math.min(imageHeight, mapped.y)),
        },
        { altKey: event.altKey, shiftKey: event.shiftKey }
      );
    };
    const up = () => {
      dragging.current = false;
      handlers.current.onDragEnd();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [dragActive, imageWidth, imageHeight]);

  /**
   * Surface interaction: modifier/middle-button drags pan immediately, a plain drag pans after a
   * small threshold, and a click (no movement) keeps its tool meaning. Without this, the background
   * looked draggable but only clicked.
   */
  const handleSurfacePointerDown = (point: Point, event: React.PointerEvent<SVGSVGElement>) => {
    if (disabled) return;
    const startX = event.clientX;
    const startY = event.clientY;
    const origin = viewportRef.current;
    const explicitPan = event.button === 1 || event.shiftKey || event.altKey;
    // The overlay is as large as the canvas, the photograph is letter-boxed inside it. A click beside
    // the photograph can still start a pan, but it is not a click *on the image*: no tool acts on it,
    // so a landmark can never be created outside the picture.
    const onImage = point.x >= 0 && point.x <= imageWidth && point.y >= 0 && point.y <= imageHeight;
    // Primary button, touch contact or pen tip. A right click is not a tool click.
    const primary = event.button === 0;
    let moved = false;

    const move = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (!moved && !explicitPan && Math.hypot(dx, dy) < 3) return;
      moved = true;
      applyViewport({ scale: origin.scale, x: origin.x + dx, y: origin.y + dy });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (!moved && !explicitPan && onImage && primary) onSurfaceClick(point);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const atDefault = isDefaultViewport(viewport);

  /** The point the loupe follows: the one being dragged, otherwise the selection. */
  const activePoint = React.useMemo(() => {
    if (drag) return { x: drag.x, y: drag.y };
    if (selectedId && set?.points[selectedId]) {
      const point = set.points[selectedId];
      return { x: point.x, y: point.y };
    }
    return null;
  }, [drag, selectedId, set]);

  return (
    <div className={cn("relative flex h-full w-full flex-col overflow-hidden rounded-lg border border-line bg-[#06070800]", className)}>
      <div
        ref={containerRef}
        className="relative min-h-0 flex-1 cursor-grab touch-none select-none active:cursor-grabbing"
        onDoubleClick={resetViewport}
      >
        <div className="absolute inset-0 flex items-center justify-center overflow-hidden p-2">
          <div
            className="relative h-full w-full"
            style={{
              transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.scale})`,
              transformOrigin: "center",
            }}
          >
            <ImageWithOverlay
              src={imageUrl}
              width={imageWidth}
              height={imageHeight}
              rotation={rotation}
              points={points}
              primitives={primitives}
              showLabels={showLabels}
              viewportScale={viewport.scale}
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
          <IconButton label="Zoom in (scroll up)" size="xs" onClick={() => zoomAt(viewport.scale * 1.25)}>
            <ZoomIn className="h-3.5 w-3.5" />
          </IconButton>
          <IconButton label="Zoom out (scroll down)" size="xs" onClick={() => zoomAt(viewport.scale / 1.25)}>
            <ZoomOut className="h-3.5 w-3.5" />
          </IconButton>
          <IconButton label="Reset view (double-click)" size="xs" onClick={resetViewport} active={!atDefault}>
            <Maximize2 className="h-3.5 w-3.5" />
          </IconButton>
          <IconButton label="Rotate image 90°" size="xs" onClick={() => onRotate(90)}>
            <RotateCw className="h-3.5 w-3.5" />
          </IconButton>
        </div>

        <div className="absolute bottom-2 left-2 flex items-center gap-2 rounded-md border border-line bg-panel/90 px-2 py-1 text-[10px] text-faint backdrop-blur">
          <Crosshair className="h-3 w-3" />
          <span className="numeric">{Math.round(viewport.scale * 100)}%</span>
          <span className="text-line">|</span>
          <span>{points.length} points</span>
          {status && (
            <>
              <span className="text-line">|</span>
              <span className="text-accent">{status}</span>
            </>
          )}
        </div>

        {showLoupe && activePoint && rotation % 360 === 0 && imageUrl && (
          /* Magnifier: the photograph region around the active point at 4×, with a crosshair. It is a
             background-image sample, so it costs nothing and cannot desynchronise from the geometry. */
          <div className="pointer-events-none absolute right-2 top-2 overflow-hidden rounded-md border border-line bg-panel shadow-lg">
            <div
              className="relative"
              style={{
                width: LOUPE_SIZE,
                height: LOUPE_SIZE,
                backgroundImage: `url(${imageUrl})`,
                backgroundSize: `${imageWidth * LOUPE_ZOOM}px ${imageHeight * LOUPE_ZOOM}px`,
                backgroundPosition: `${-(activePoint.x * LOUPE_ZOOM - LOUPE_SIZE / 2)}px ${-(
                  activePoint.y * LOUPE_ZOOM -
                  LOUPE_SIZE / 2
                )}px`,
                backgroundRepeat: "no-repeat",
              }}
            >
              <div className="absolute inset-0 border border-accent/20" />
              <div className="absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-accent/60" />
              <div className="absolute top-1/2 left-0 h-px w-full -translate-y-1/2 bg-accent/60" />
              <div className="absolute inset-0 m-auto h-[3px] w-[3px] rounded-full bg-accent" />
            </div>
            <div className="flex items-center justify-between px-1.5 py-0.5 text-[9px] text-faint">
              <span>{LOUPE_ZOOM}× loupe</span>
              <span className="numeric">
                {Math.round(activePoint.x)}, {Math.round(activePoint.y)} px
              </span>
            </div>
          </div>
        )}

        {hint && (
          <div className="pointer-events-none absolute bottom-2 left-1/2 max-w-[70%] -translate-x-1/2 rounded-md border border-accent/40 bg-panel/95 px-2.5 py-1 text-center text-[10.5px] leading-snug text-ink shadow-lg backdrop-blur">
            {hint}
          </div>
        )}
      </div>
    </div>
  );
};
