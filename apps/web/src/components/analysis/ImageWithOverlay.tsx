/**
 * Image + SVG overlay renderer.
 *
 * Landmarks are stored in original image pixel coordinates, so the SVG uses the same viewBox as the
 * photograph and both are drawn with identical aspect-ratio handling. Display rotation is applied to
 * the wrapping element only — geometry is never mutated for presentation.
 *
 * Two details make the overlay readable at any size:
 *  - marker sizes and label text are compensated by the fitted display scale, so a dot stays ~5 px and
 *    a label stays ~11 px on screen regardless of the image resolution or how far it is zoomed out;
 *  - every primitive kind can carry a label (points, segments, lines, arcs), drawn with a dark chip
 *    and a leader offset so it remains legible over skin, hair and background.
 */
import { placeLabels } from "@/lib/labelPlacement";
import * as React from "react";
import { cn } from "@/lib/utils";
import type { OverlayPrimitive, OverlayTone } from "@facelab/domain/metrics/overlay";
import type { Point } from "@facelab/domain/geometry";

export interface OverlayPoint {
  id: string;
  point: Point;
  tone?: OverlayTone | "ground" | "low";
  label?: string;
  active?: boolean;
  selected?: boolean;
  confidence?: number;
  /** Where the position came from (`detected`, `manual`, `adjusted`, `custom`, …); published as `data-source`. */
  source?: string;
}

const TONE_COLOR: Record<string, string> = {
  accent: "rgb(var(--accent))",
  muted: "rgb(var(--muted))",
  warn: "rgb(var(--warn))",
  manual: "rgb(var(--manual))",
  ai: "rgb(var(--ai))",
  ground: "rgb(var(--measured))",
  low: "rgb(var(--warn))",
};

const TONES: OverlayTone[] = ["accent", "muted", "warn", "manual", "ai"];

const normalise = (x: number, y: number): { x: number; y: number } => {
  const len = Math.hypot(x, y) || 1;
  return { x: x / len, y: y / len };
};

/** Angle in degrees at `vertex` between the two rays, always the minor angle (0–180). */
const vertexAngle = (vertex: Point, from: Point, to: Point): number => {
  const a = normalise(from.x - vertex.x, from.y - vertex.y);
  const b = normalise(to.x - vertex.x, to.y - vertex.y);
  const dotProduct = Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y));
  return (Math.acos(dotProduct) * 180) / Math.PI;
};

/** Screen-space fit scale of an object-contain image inside its box. */
const useFitScale = (ref: React.RefObject<HTMLDivElement | null>, width: number, height: number): number => {
  const [box, setBox] = React.useState({ w: 0, h: 0 });

  React.useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setBox({ w: element.clientWidth, h: element.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);

  if (!box.w || !box.h || !width || !height) return 1;
  return Math.min(box.w / width, box.h / height) || 1;
};

export const ImageWithOverlay = ({
  src,
  width,
  height,
  rotation = 0,
  viewportScale = 1,
  points = [],
  primitives = [],
  className,
  imageClassName,
  showLabels = false,
  opacity = 1,
  onPointPointerDown,
  onSurfacePointerDown,
  svgRef,
  children,
  alt = "Facial analysis image",
}: {
  src: string | null;
  width: number;
  height: number;
  rotation?: number;
  /**
   * CSS scale applied by an ancestor (the editor's zoom). Marker radii, label sizes and chip padding
   * are divided by it, so a dot stays ~5 px and a label ~11 px on screen at any zoom level.
   */
  viewportScale?: number;
  points?: OverlayPoint[];
  primitives?: OverlayPrimitive[];
  className?: string;
  imageClassName?: string;
  showLabels?: boolean;
  opacity?: number;
  onPointPointerDown?: (id: string, event: React.PointerEvent<SVGElement>) => void;
  onSurfacePointerDown?: (point: Point, event: React.PointerEvent<SVGSVGElement>) => void;
  svgRef?: React.Ref<SVGSVGElement>;
  children?: React.ReactNode;
  alt?: string;
}) => {
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const fit = useFitScale(wrapRef, width, height);
  // Image-space units that render as one screen pixel, so strokes and text keep a constant size.
  // `viewportScale` folds in the editor's zoom, which is a CSS transform outside this component and
  // therefore invisible to `fit`.
  const unit = 1 / ((fit || 1) * (viewportScale > 0 ? viewportScale : 1));
  const dotRadius = 4.4 * unit;
  const labelSize = 11 * unit;
  const chipPad = 3 * unit;
  const arrowSize = 9 * unit;

  const chipWidth = (text: string) => text.length * labelSize * 0.6 + chipPad * 2;

  const Chip = ({
    at,
    text,
    color,
    align = "middle",
    boxed = true,
  }: {
    at: Point;
    text: string;
    color: string;
    align?: "start" | "middle" | "end";
    boxed?: boolean;
  }) => {
    if (!boxed) {
      return (
        <text
          x={at.x}
          y={at.y}
          fill={color}
          fontSize={labelSize}
          textAnchor={align}
          dominantBaseline="middle"
          className="pointer-events-none select-none"
          style={{ paintOrder: "stroke", stroke: "rgba(0,0,0,0.78)", strokeWidth: 3 * unit }}
        >
          {text}
        </text>
      );
    }
    const w = chipWidth(text);
    const h = labelSize * 1.5;
    const left = align === "middle" ? at.x - w / 2 : align === "end" ? at.x - w : at.x;
    const textX = align === "middle" ? at.x : align === "end" ? at.x - chipPad : at.x + chipPad;
    return (
      <g className="pointer-events-none select-none">
        <rect
          x={left}
          y={at.y - h / 2}
          width={w}
          height={h}
          rx={h * 0.3}
          fill="rgba(5,7,10,0.74)"
          stroke="rgba(255,255,255,0.10)"
          strokeWidth={1}
        />
        <text
          x={textX}
          y={at.y}
          fill={color}
          fontSize={labelSize}
          textAnchor={align}
          dominantBaseline="central"
          style={{ letterSpacing: "0.01em" }}
        >
          {text}
        </text>
      </g>
    );
  };

  const renderPrimitive = (primitive: OverlayPrimitive, index: number) => {
    const color = TONE_COLOR[primitive.tone ?? "accent"];
    switch (primitive.kind) {
      case "point":
        return (
          <circle
            key={index}
            cx={primitive.at.x}
            cy={primitive.at.y}
            r={dotRadius}
            fill="none"
            stroke={color}
            strokeWidth={1.4}
            vectorEffect="non-scaling-stroke"
          />
        );
      case "segment": {
        const dx = primitive.to.x - primitive.from.x;
        const dy = primitive.to.y - primitive.from.y;
        const length = Math.hypot(dx, dy);
        const normal = normalise(dy, -dx);
        const labelAt = {
          x: (primitive.from.x + primitive.to.x) / 2 + normal.x * 11 * unit,
          y: (primitive.from.y + primitive.to.y) / 2 + normal.y * 11 * unit,
        };
        return (
          <g key={index}>
            <line
              x1={primitive.from.x}
              y1={primitive.from.y}
              x2={primitive.to.x}
              y2={primitive.to.y}
              stroke={color}
              strokeWidth={1.7}
              strokeDasharray={primitive.dashed ? "5 4" : undefined}
              markerEnd={
                primitive.arrow === "end" || primitive.arrow === "both"
                  ? `url(#fl-arrow-${primitive.tone ?? "accent"})`
                  : undefined
              }
              markerStart={
                primitive.arrow === "start" || primitive.arrow === "both"
                  ? `url(#fl-arrow-start-${primitive.tone ?? "accent"})`
                  : undefined
              }
              vectorEffect="non-scaling-stroke"
            />
            {primitive.label && length > 1e-6 && <Chip at={labelAt} text={primitive.label} color={color} />}
          </g>
        );
      }
      case "line": {
        const dx = primitive.through.b.x - primitive.through.a.x;
        const dy = primitive.through.b.y - primitive.through.a.y;
        const len = Math.hypot(dx, dy) || 1;
        const scale = (Math.max(width, height) * 2) / len;
        const mx = (primitive.through.a.x + primitive.through.b.x) / 2;
        const my = (primitive.through.a.y + primitive.through.b.y) / 2;
        const normal = normalise(dy, -dx);
        return (
          <g key={index}>
            <line
              x1={mx - dx * scale}
              y1={my - dy * scale}
              x2={mx + dx * scale}
              y2={my + dy * scale}
              stroke={color}
              strokeOpacity={0.75}
              strokeWidth={1.25}
              strokeDasharray={primitive.dashed === false ? undefined : "8 5"}
              vectorEffect="non-scaling-stroke"
            />
            {primitive.label && (
              <Chip
                at={{ x: mx + normal.x * 12 * unit, y: my + normal.y * 12 * unit }}
                text={primitive.label}
                color={color}
              />
            )}
          </g>
        );
      }
      case "arc": {
        const r1 = Math.hypot(primitive.from.x - primitive.vertex.x, primitive.from.y - primitive.vertex.y);
        const r2 = Math.hypot(primitive.to.x - primitive.vertex.x, primitive.to.y - primitive.vertex.y);
        if (r1 < 1e-6 || r2 < 1e-6) return null;
        const fraction = Math.max(0.1, Math.min(0.8, primitive.radius ?? 0.34));
        const radius = Math.max(Math.min(r1, r2) * fraction, 14 * unit);
        const a1 = Math.atan2(primitive.from.y - primitive.vertex.y, primitive.from.x - primitive.vertex.x);
        const a2 = Math.atan2(primitive.to.y - primitive.vertex.y, primitive.to.x - primitive.vertex.x);
        // Signed sweep of the minor arc: positive means the "clockwise" (SVG sweep=1) direction.
        const cross =
          (primitive.from.x - primitive.vertex.x) * (primitive.to.y - primitive.vertex.y) -
          (primitive.from.y - primitive.vertex.y) * (primitive.to.x - primitive.vertex.x);
        const sweep = cross >= 0 ? 1 : 0;
        const start = {
          x: primitive.vertex.x + Math.cos(a1) * radius,
          y: primitive.vertex.y + Math.sin(a1) * radius,
        };
        const end = {
          x: primitive.vertex.x + Math.cos(a2) * radius,
          y: primitive.vertex.y + Math.sin(a2) * radius,
        };
        // Bisector of the minor arc, used to place the value label just outside the arc.
        let delta = a2 - a1;
        while (delta > Math.PI) delta -= Math.PI * 2;
        while (delta < -Math.PI) delta += Math.PI * 2;
        const bisector = a1 + delta / 2;
        const labelPoint = {
          x: primitive.vertex.x + Math.cos(bisector) * (radius + 13 * unit),
          y: primitive.vertex.y + Math.sin(bisector) * (radius + 13 * unit),
        };
        const text = primitive.label ?? `${vertexAngle(primitive.vertex, primitive.from, primitive.to).toFixed(1)}°`;
        return (
          <g key={index}>
            <path
              d={`M${start.x},${start.y} A${radius},${radius} 0 0 ${sweep} ${end.x},${end.y}`}
              fill="none"
              stroke={color}
              strokeWidth={1.5}
              vectorEffect="non-scaling-stroke"
            />
            <Chip at={labelPoint} text={text} color={color} />
          </g>
        );
      }
      case "label":
        return (
          <Chip
            key={index}
            at={primitive.at}
            text={primitive.text}
            color={color}
            align={primitive.align ?? "middle"}
            boxed={primitive.boxed ?? true}
          />
        );
      default:
        return null;
    }
  };

  // Names of the landmarks that are shown, each at a corner of its point where it overlaps neither
  // another name nor a marker (`lib/labelPlacement.ts`).
  const labelAt = new Map(
    placeLabels(
      points
        .filter((p) => (showLabels || p.active || p.selected) && p.label)
        .map((p) => ({
          id: p.id,
          x: p.point.x,
          y: p.point.y,
          text: p.label as string,
          priority: !!(p.active || p.selected),
        })),
      { fontSize: labelSize, markerRadius: dotRadius * 1.5, gap: 4 * unit },
      points.map((p) => p.point),
    ).map((placed) => [placed.id, placed]),
  );

  const standaloneLabels = primitives.filter((primitive) => primitive.kind === "label");
  const geometry = primitives.filter((primitive) => primitive.kind !== "label");

  return (
    <div ref={wrapRef} className={cn("relative overflow-hidden", className)}>
      <div
        className="relative h-full w-full"
        style={{ transform: `rotate(${rotation}deg)`, transition: "transform 160ms ease-out" }}
      >
        {src ? (
          <img
            src={src}
            alt={alt}
            className={cn("pointer-events-none h-full w-full select-none object-contain", imageClassName)}
            draggable={false}
            style={{ opacity }}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-canvas text-base text-faint">No image</div>
        )}
        <svg
          ref={svgRef}
          data-testid="image-overlay"
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="xMidYMid meet"
          // The overlay takes pointer input only where somebody listens for it (the editor canvas).
          // Everywhere else it stays transparent to the pointer, so a read-only preview never swallows
          // a click. It used to be transparent always, and the handler below was never reached: the
          // add tool, guided placement and dragging the background did nothing.
          className={cn(
            "absolute inset-0 h-full w-full touch-none",
            onSurfacePointerDown ? "pointer-events-auto" : "pointer-events-none",
          )}
          data-interactive={onSurfacePointerDown ? "true" : undefined}
          onPointerDown={(event) => {
            if (!onSurfacePointerDown) return;
            // The SVG screen CTM already accounts for viewBox scaling, letterboxing,
            // CSS transforms, zoom and rotation — no manual rect maths required.
            const ctm = event.currentTarget.getScreenCTM();
            if (!ctm) return;
            const p = event.currentTarget.createSVGPoint();
            p.x = event.clientX;
            p.y = event.clientY;
            const mapped = p.matrixTransform(ctm.inverse());
            onSurfacePointerDown({ x: mapped.x, y: mapped.y }, event);
          }}
        >
          <defs>
            {TONES.map((tone) => (
              <React.Fragment key={tone}>
                <marker
                  id={`fl-arrow-${tone}`}
                  viewBox="0 0 10 10"
                  refX="8.5"
                  refY="5"
                  markerWidth={arrowSize}
                  markerHeight={arrowSize}
                  markerUnits="userSpaceOnUse"
                  orient="auto-start-reverse"
                >
                  <path d="M0,0 L10,5 L0,10 z" fill={TONE_COLOR[tone]} />
                </marker>
                <marker
                  id={`fl-arrow-start-${tone}`}
                  viewBox="0 0 10 10"
                  refX="1.5"
                  refY="5"
                  markerWidth={arrowSize}
                  markerHeight={arrowSize}
                  markerUnits="userSpaceOnUse"
                  orient="auto-start-reverse"
                >
                  <path d="M10,0 L0,5 L10,10 z" fill={TONE_COLOR[tone]} />
                </marker>
              </React.Fragment>
            ))}
          </defs>

          <g className="fl-overlay-layer">{geometry.map(renderPrimitive)}</g>

          {points.map((p) => {
            const color = TONE_COLOR[p.tone ?? "ground"] ?? TONE_COLOR.ground;
            const r = p.active || p.selected ? dotRadius * 1.5 : dotRadius;
            return (
              <g
                key={p.id}
                className="pointer-events-auto"
                data-point-id={p.id}
                data-x={p.point.x}
                data-y={p.point.y}
                data-source={p.source}
                data-confidence={p.confidence}
              >
                <title>{`${p.label ?? p.id} · ${Math.round(p.point.x)}, ${Math.round(p.point.y)}`}</title>
                {(p.active || p.selected) && (
                  <circle cx={p.point.x} cy={p.point.y} r={r * 2.1} fill={color} fillOpacity={0.12} />
                )}
                <circle
                  cx={p.point.x}
                  cy={p.point.y}
                  r={r}
                  fill={p.active || p.selected ? color : "rgba(6,8,10,0.65)"}
                  stroke={color}
                  strokeWidth={1.5}
                  vectorEffect="non-scaling-stroke"
                  style={{ cursor: onPointPointerDown ? "grab" : "default", transition: "r 120ms ease-out" }}
                  onPointerDown={(event) => onPointPointerDown?.(p.id, event)}
                />
                {labelAt.has(p.id) && p.label && (
                  <Chip
                    at={{ x: labelAt.get(p.id)!.x, y: labelAt.get(p.id)!.y }}
                    text={p.label}
                    color={color}
                    align={labelAt.get(p.id)!.align}
                    boxed={false}
                  />
                )}
              </g>
            );
          })}

          <g className="fl-overlay-layer">{standaloneLabels.map(renderPrimitive)}</g>
        </svg>
      </div>
      {children}
    </div>
  );
};
