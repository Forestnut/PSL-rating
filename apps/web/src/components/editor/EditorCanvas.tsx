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
 *
 * Touch. A finger is handled by rules of its own (`domain/geometry/touch`); a mouse or a pen keeps
 * the behaviour described above.
 *  - A tap acts on the landmark nearest to it within `touchSlopPx` — the marker is about 7 px wide —
 *    and otherwise on the photograph, with the meaning the active tool gives it.
 *  - A drag moves the view. It moves a landmark only when it starts on the landmark that is already
 *    selected: with markers a few pixels apart, a pan must not be able to shift one by accident. The
 *    landmark keeps its distance from the finger, so it is not hidden under it.
 *  - Two fingers zoom and move the view together.
 *  - A gesture the system takes away (`pointercancel`) changes nothing.
 *  - A landmark moved by a finger goes where it is put: it is not pulled onto the symmetry axis or
 *    into line with its neighbours (the parent decides; see `onDragMove`). With a mouse that pull is
 *    released by holding Alt; a finger has nothing to hold, and at the size of a phone every position
 *    is within the pull of some neighbour.
 *  - No click follows a touch on the photograph: what the tap does, it does when the finger is lifted,
 *    and the click the browser would add went to whatever the tap had just put under the finger.
 * The canvas has `touch-action: none`: the page does not scroll or zoom under a gesture that starts
 * on the photograph.
 */
import * as React from "react";
import { Crosshair, Maximize2, RotateCw, ZoomIn, ZoomOut } from "lucide-react";
import { ImageWithOverlay, type OverlayPoint } from "@/components/analysis/ImageWithOverlay";
import type { LandmarkSet } from "@facelab/domain/landmarks/types";
import type { OverlayPrimitive } from "@facelab/domain/metrics/overlay";
import type { Point } from "@facelab/domain/geometry";
import {
  DEFAULT_VIEWPORT,
  centreOnOffset,
  clampViewport,
  isDefaultViewport,
  zoomViewportAt,
  type Viewport,
} from "@facelab/domain/geometry/viewport";
import {
  TOUCH_SLOP_PX,
  isTouchDrag,
  nearestWithin,
  pinchViewport,
  type ScreenPoint,
} from "@facelab/domain/geometry/touch";
import { LANDMARK_BY_ID } from "@facelab/domain/landmarks/catalog";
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
  touchHint,
  status,
  focusRequest,
  onViewportChange,
  showLoupe = true,
  touchSlopPx = TOUCH_SLOP_PX,
  canDragPoints = true,
  onDragCancel,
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
  /** `touch`: the landmark is moved by a finger, which has no modifier key to hold. */
  onDragMove: (point: Point, modifiers: { altKey: boolean; shiftKey: boolean; touch: boolean }) => void;
  onDragEnd: () => void;
  onSurfaceClick: (point: Point) => void;
  onPointPointerDown: (id: string, event: React.PointerEvent<SVGElement>) => boolean;
  onRotate: (delta: number) => void;
  /** Contextual instruction shown over the canvas (measurement picking, guided placement). */
  hint?: string | null;
  /**
   * What a finger does with the tool in hand. Shown on a touch screen only, above the photograph,
   * while there is no `hint`: a finger follows other rules than a mouse (select first, then drag;
   * two fingers zoom), and nothing else on the screen says so.
   */
  touchHint?: string | null;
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
  /**
   * How far from a landmark, in screen pixels, a touch still counts as a touch on it. `0` asks for an
   * exact hit — for a tool that places points, which must be able to place one next to another.
   */
  touchSlopPx?: number;
  /** Whether a touch drag that starts on the selected landmark moves it (the select tool). */
  canDragPoints?: boolean;
  /** The drag in progress was taken away by the system: discard the preview, commit nothing. */
  onDragCancel?: () => void;
  className?: string;
  disabled?: boolean;
}) => {
  const svgRef = React.useRef<SVGSVGElement>(null);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const dragging = React.useRef(false);
  const [viewport, setViewport] = React.useState<Viewport>(DEFAULT_VIEWPORT);
  // Latest handlers, so the window listeners below are attached once per gesture instead of on every
  // pointermove (the previous version re-subscribed on each move because `drag` was a dependency).
  const handlers = React.useRef({ onDragMove, onDragEnd, onDragCancel });
  handlers.current = { onDragMove, onDragEnd, onDragCancel };
  /** Touch contacts currently on the canvas, in client coordinates. */
  const touches = React.useRef(new Map<number, ScreenPoint>());
  /** A two-finger gesture in progress: the two contacts as they started, and the view they started from. */
  const pinch = React.useRef<{ ids: [number, number]; start: [ScreenPoint, ScreenPoint]; origin: Viewport } | null>(
    null,
  );
  /** Ends the one-finger gesture in progress without a tap; called when a second finger comes down. */
  const cancelTouchGesture = React.useRef<(() => void) | null>(null);
  /** A touch drag follows one contact and keeps the landmark's distance from it (image pixels). */
  const dragPointer = React.useRef<number | null>(null);
  const dragOffset = React.useRef<Point>({ x: 0, y: 0 });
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
    [applyViewport],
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
      }),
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
      if (dragPointer.current !== null && event.pointerId !== dragPointer.current) return;
      const mapped = p.matrixTransform(ctm.inverse());
      handlers.current.onDragMove(
        {
          x: Math.max(0, Math.min(imageWidth, mapped.x + dragOffset.current.x)),
          y: Math.max(0, Math.min(imageHeight, mapped.y + dragOffset.current.y)),
        },
        { altKey: event.altKey, shiftKey: event.shiftKey, touch: event.pointerType === "touch" },
      );
    };
    const release = () => {
      dragging.current = false;
      dragPointer.current = null;
      dragOffset.current = { x: 0, y: 0 };
    };
    const up = (event: PointerEvent) => {
      if (dragPointer.current !== null && event.pointerId !== dragPointer.current) return;
      release();
      handlers.current.onDragEnd();
    };
    // The system took the gesture (a notification pulled down, the app switcher, palm rejection): the
    // landmark was not put anywhere on purpose, so the preview is dropped. Without this listener the
    // drag stayed "active" until the next pointer-up anywhere on the page committed it.
    const cancel = (event: PointerEvent) => {
      if (dragPointer.current !== null && event.pointerId !== dragPointer.current) return;
      release();
      (handlers.current.onDragCancel ?? handlers.current.onDragEnd)();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
    };
  }, [dragActive, imageWidth, imageHeight]);

  // ------------------------------------------------------------------------------------- touch
  /** Client coordinates → image pixels, through the overlay's own transform. */
  const toImage = (at: ScreenPoint): Point | null => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return null;
    const p = svg.createSVGPoint();
    p.x = at.x;
    p.y = at.y;
    const mapped = p.matrixTransform(ctm.inverse());
    return { x: mapped.x, y: mapped.y };
  };

  /** The landmark a finger at `at` (client coordinates) is on: the nearest one within the slop. */
  const landmarkUnder = (at: ScreenPoint): string | null => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return null;
    const p = svg.createSVGPoint();
    const onScreen = points.map((candidate) => {
      p.x = candidate.point.x;
      p.y = candidate.point.y;
      const mapped = p.matrixTransform(ctm);
      return { id: candidate.id, x: mapped.x, y: mapped.y };
    });
    return nearestWithin(onScreen, at, touchSlopPx);
  };

  /** Relative to the centre of the container, the origin the viewport helpers work in. */
  const fromCentre = (at: ScreenPoint): ScreenPoint => {
    const rect = containerRef.current?.getBoundingClientRect();
    return rect ? { x: at.x - (rect.left + rect.width / 2), y: at.y - (rect.top + rect.height / 2) } : at;
  };

  // Contacts are forgotten when they leave the screen, and two of them drive the view while both are
  // down. Registered once: the handlers read refs only.
  React.useEffect(() => {
    const move = (event: PointerEvent) => {
      const state = pinch.current;
      if (!state || !state.ids.includes(event.pointerId)) return;
      touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const [a, b] = state.ids.map((id) => touches.current.get(id));
      if (!a || !b) return;
      applyViewport(pinchViewport(state.origin, state.start, [fromCentre(a), fromCentre(b)]));
    };
    const end = (event: PointerEvent) => {
      touches.current.delete(event.pointerId);
      // The finger that stays down does nothing more: it would otherwise drag the view by a jump.
      if (pinch.current?.ids.includes(event.pointerId)) pinch.current = null;
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  }, [applyViewport]);

  // A touch on the photograph is dealt with completely by the pointer events of this component. The
  // click the browser makes up after the finger is lifted goes to whatever lies under the finger *by
  // then* — and a tap with the add tool has just opened the dialog that asks for the landmark's name:
  // depending on where on the photograph the finger was, the click closed that dialog again or pressed
  // one of its buttons. Cancelling `touchend` is how a page says that no click is to follow. Only for a
  // touch that began on the photograph: the buttons of the canvas work by their click.
  React.useEffect(() => {
    const surface = containerRef.current;
    if (!surface) return;
    const noClick = (event: TouchEvent) => {
      const overlay = svgRef.current;
      if (event.cancelable && overlay && event.target instanceof Node && overlay.contains(event.target))
        event.preventDefault();
    };
    surface.addEventListener("touchend", noClick, { passive: false });
    return () => surface.removeEventListener("touchend", noClick);
  }, []);

  /**
   * A finger came down on the canvas — on a marker (`exactId`) or anywhere else. See the header for
   * the rules.
   */
  const handleTouchDown = (event: React.PointerEvent<SVGElement>, exactId: string | null) => {
    if (disabled) return;
    const pointerId = event.pointerId;
    const start: ScreenPoint = { x: event.clientX, y: event.clientY };
    // The first finger of a gesture: nothing else can be down. A contact whose release was never
    // delivered (it ended over another window) must not turn the next tap into half a pinch.
    if (event.isPrimary) {
      touches.current.clear();
      pinch.current = null;
    }
    touches.current.set(pointerId, start);

    if (touches.current.size >= 2) {
      // A second finger. While a landmark is being moved it is ignored; otherwise the two take the view.
      if (dragging.current || pinch.current || touches.current.size > 2) return;
      cancelTouchGesture.current?.();
      const [first, second] = [...touches.current.entries()];
      pinch.current = {
        ids: [first[0], second[0]],
        start: [fromCentre(first[1]), fromCentre(second[1])],
        origin: viewportRef.current,
      };
      return;
    }

    const targetId = exactId ?? landmarkUnder(start);
    const startOnImage = toImage(start);
    const origin = viewportRef.current;
    const target = targetId ? set?.points[targetId] : undefined;
    let mode: "pending" | "pan" | "drag" | "over" = "pending";

    const detach = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      if (cancelTouchGesture.current === abandon) cancelTouchGesture.current = null;
    };
    const abandon = () => {
      if (mode === "drag") return; // a landmark drag is ended by its own listeners
      mode = "over";
      detach();
    };
    function move(moveEvent: PointerEvent) {
      if (moveEvent.pointerId !== pointerId || mode === "over" || mode === "drag") return;
      const here: ScreenPoint = { x: moveEvent.clientX, y: moveEvent.clientY };
      touches.current.set(pointerId, here);
      if (mode === "pending") {
        if (!isTouchDrag(start, here)) return;
        if (targetId && target && startOnImage && targetId === selectedId && canDragPoints) {
          mode = "drag";
          detach();
          dragPointer.current = pointerId;
          dragOffset.current = { x: target.x - startOnImage.x, y: target.y - startOnImage.y };
          dragging.current = true;
          onDragStart(targetId);
          return;
        }
        mode = "pan";
      }
      applyViewport({ scale: origin.scale, x: origin.x + (here.x - start.x), y: origin.y + (here.y - start.y) });
    }
    function up(upEvent: PointerEvent) {
      if (upEvent.pointerId !== pointerId) return;
      const tapped = mode === "pending";
      mode = "over";
      detach();
      if (!tapped) return;
      if (targetId) {
        // Select, delete or pick — whatever the tool does with a landmark. A tap never starts a drag.
        onPointPointerDown(targetId, event);
        return;
      }
      if (
        startOnImage &&
        startOnImage.x >= 0 &&
        startOnImage.x <= imageWidth &&
        startOnImage.y >= 0 &&
        startOnImage.y <= imageHeight
      ) {
        onSurfaceClick(startOnImage);
      }
    }
    function cancel(cancelEvent: PointerEvent) {
      if (cancelEvent.pointerId !== pointerId) return;
      mode = "over";
      detach();
    }
    cancelTouchGesture.current = abandon;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
  };

  /**
   * Surface interaction: modifier/middle-button drags pan immediately, a plain drag pans after a
   * small threshold, and a click (no movement) keeps its tool meaning. Without this, the background
   * looked draggable but only clicked.
   */
  const handleSurfacePointerDown = (point: Point, event: React.PointerEvent<SVGSVGElement>) => {
    if (disabled) return;
    if (event.pointerType === "touch") {
      handleTouchDown(event, null);
      return;
    }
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
    const detach = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", detach);
    };
    const up = () => {
      detach();
      if (!moved && !explicitPan && onImage && primary) onSurfaceClick(point);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    // A cancelled press is not a click, and must not leave the two listeners above behind.
    window.addEventListener("pointercancel", detach);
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

  // The loupe is parked top-right. On a canvas a few hundred pixels wide that corner is a good part
  // of the photograph: when the landmark it magnifies is under it, it moves to the other side.
  const loupeOnLeft = React.useMemo(() => {
    const svg = svgRef.current;
    const container = containerRef.current;
    const ctm = svg?.getScreenCTM();
    if (!activePoint || !svg || !container || !ctm) return false;
    const p = svg.createSVGPoint();
    p.x = activePoint.x;
    p.y = activePoint.y;
    const at = p.matrixTransform(ctm);
    const rect = container.getBoundingClientRect();
    return at.x > rect.right - LOUPE_SIZE - 32 && at.y < rect.top + LOUPE_SIZE + 48;
    // `viewport`: the same landmark is somewhere else on screen after a pan or a zoom.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePoint, viewport]);

  return (
    // From `lg` up the editor is as high as the window and the canvas takes what the toolbars leave.
    // Below that the editor is a page that scrolls, and the canvas is as tall as the photograph needs
    // at the width of the screen (`.canvas-surface` in globals.css): in a box of a fixed height a
    // portrait photograph was shown at half the width the screen has.
    <div
      className={cn(
        "relative flex w-full flex-none flex-col overflow-hidden rounded-lg border border-line bg-[#06070800] lg:min-h-0 lg:flex-1",
        className,
      )}
      data-testid="editor-canvas"
    >
      {hint && (
        // With a mouse: a note over the lower edge of the photograph. On a touch screen: a line above
        // it — over a canvas a few hundred pixels high it lay on the chin it asked to be marked.
        <div
          className="pointer-events-none absolute bottom-2 left-1/2 z-10 max-w-[70%] -translate-x-1/2 rounded-md border border-accent/40 bg-panel/95 px-2.5 py-1 text-center text-xs leading-snug text-ink shadow-lg backdrop-blur coarse:static coarse:order-first coarse:max-w-none coarse:translate-x-0 coarse:rounded-none coarse:border-x-0 coarse:border-t-0 coarse:py-1.5 coarse:shadow-none"
          data-testid="canvas-hint"
        >
          {hint}
        </div>
      )}
      {!hint && touchHint && (
        <div
          className="pointer-events-none order-first hidden border-b border-line/70 bg-panel/60 px-2.5 py-1.5 text-center text-xs leading-snug text-muted coarse:block"
          data-testid="canvas-touch-hint"
        >
          {touchHint}
        </div>
      )}
      <div
        ref={containerRef}
        className="canvas-surface relative cursor-grab touch-none select-none active:cursor-grabbing lg:min-h-0 lg:flex-1"
        style={{ ["--photo-aspect" as string]: `${imageWidth || 1} / ${imageHeight || 1}` } as React.CSSProperties}
        data-testid="canvas-surface"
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
                if (event.pointerType === "touch") {
                  handleTouchDown(event, id);
                  return;
                }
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

        {showLoupe && activePoint && rotation % 360 === 0 && imageUrl && (
          /* Magnifier: the photograph region around the active point at 4×, with a crosshair. It is a
             background-image sample, so it costs nothing and cannot desynchronise from the geometry. */
          <div
            className={cn(
              "pointer-events-none absolute top-2 overflow-hidden rounded-md border border-line bg-panel shadow-lg",
              loupeOnLeft ? "left-2" : "right-2",
            )}
            data-testid="loupe"
            data-side={loupeOnLeft ? "left" : "right"}
          >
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
            <div className="flex items-center justify-between px-1.5 py-0.5 text-2xs text-faint">
              <span>{LOUPE_ZOOM}× loupe</span>
              <span className="numeric">
                {Math.round(activePoint.x)}, {Math.round(activePoint.y)} px
              </span>
            </div>
          </div>
        )}
      </div>

      {/* The readout and the view controls. With a mouse they float over the lower corners of the
          photograph, as they always did. On a touch screen the buttons are finger-sized, and over a
          canvas a few hundred pixels high they hid the chin and the jaw: there they are a bar under
          the photograph and cover nothing. */}
      <div
        className="pointer-events-none absolute inset-x-2 bottom-2 flex items-end justify-between gap-2 coarse:pointer-events-auto coarse:static coarse:items-center coarse:border-t coarse:border-line coarse:bg-panel/60 coarse:px-1.5 coarse:py-1"
        data-testid="canvas-bar"
      >
        <div
          className="pointer-events-auto flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md border border-line bg-panel/90 px-2 py-1 text-xs text-faint backdrop-blur coarse:border-0 coarse:bg-transparent coarse:px-1 coarse:backdrop-blur-none"
          data-testid="canvas-readout"
        >
          <Crosshair className="h-3 w-3 shrink-0" />
          <span className="numeric" data-testid="canvas-zoom">
            {Math.round(viewport.scale * 100)}%
          </span>
          <span className="text-line">|</span>
          <span className="whitespace-nowrap">{points.length} points</span>
          {status && (
            <>
              <span className="text-line">|</span>
              <span className="text-accent">{status}</span>
            </>
          )}
        </div>

        <div
          className="pointer-events-auto grid shrink-0 grid-cols-1 gap-1 rounded-md border border-line bg-panel/90 p-1 backdrop-blur coarse:grid-cols-4 coarse:border-0 coarse:bg-transparent coarse:p-0 coarse:backdrop-blur-none"
          data-testid="canvas-controls"
        >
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
      </div>
    </div>
  );
};
