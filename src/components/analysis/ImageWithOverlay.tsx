"use client";

/**
 * Image + SVG overlay renderer.
 *
 * Landmarks are stored in original image pixel coordinates, so the SVG uses the same viewBox as the
 * photograph and both are drawn with identical aspect-ratio handling. Display rotation is applied to
 * the wrapping element only — geometry is never mutated for presentation.
 */
import * as React from "react";
import { cn } from "@/lib/utils";
import type { OverlayPrimitive, OverlayTone } from "@/domain/metrics/overlay";
import type { Point } from "@/domain/geometry";

export interface OverlayPoint {
  id: string;
  point: Point;
  tone?: OverlayTone | "ground" | "low";
  label?: string;
  active?: boolean;
  selected?: boolean;
  confidence?: number;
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

export const ImageWithOverlay = ({
  src,
  width,
  height,
  rotation = 0,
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
  const unit = Math.max(width, height) / 1000;
  const dotRadius = Math.max(2.5, 4.4 * unit);
  const labelSize = Math.max(9, 11 * unit);

  return (
    <div className={cn("relative overflow-hidden", className)}>
      <div
        className="relative h-full w-full"
        style={{ transform: `rotate(${rotation}deg)`, transition: "transform 160ms ease-out" }}
      >
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={src}
            alt={alt}
            className={cn("pointer-events-none h-full w-full select-none object-contain", imageClassName)}
            draggable={false}
            style={{ opacity }}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-canvas text-xs text-faint">No image</div>
        )}
        <svg
          ref={svgRef}
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="xMidYMid meet"
          className="pointer-events-none absolute inset-0 h-full w-full touch-none"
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
          {primitives.map((primitive, index) => {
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
              case "segment":
                return (
                  <line
                    key={index}
                    x1={primitive.from.x}
                    y1={primitive.from.y}
                    x2={primitive.to.x}
                    y2={primitive.to.y}
                    stroke={color}
                    strokeWidth={1.6}
                    strokeDasharray={primitive.dashed ? "5 4" : undefined}
                    vectorEffect="non-scaling-stroke"
                  />
                );
              case "line": {
                const dx = primitive.through.b.x - primitive.through.a.x;
                const dy = primitive.through.b.y - primitive.through.a.y;
                const len = Math.hypot(dx, dy) || 1;
                const scale = (Math.max(width, height) * 2) / len;
                const mx = (primitive.through.a.x + primitive.through.b.x) / 2;
                const my = (primitive.through.a.y + primitive.through.b.y) / 2;
                return (
                  <line
                    key={index}
                    x1={mx - dx * scale}
                    y1={my - dy * scale}
                    x2={mx + dx * scale}
                    y2={my + dy * scale}
                    stroke={color}
                    strokeOpacity={0.7}
                    strokeWidth={1.2}
                    strokeDasharray={primitive.dashed === false ? undefined : "8 5"}
                    vectorEffect="non-scaling-stroke"
                  />
                );
              }
              case "arc": {
                const r = Math.min(
                  Math.hypot(primitive.from.x - primitive.vertex.x, primitive.from.y - primitive.vertex.y),
                  Math.hypot(primitive.to.x - primitive.vertex.x, primitive.to.y - primitive.vertex.y)
                ) * 0.35;
                const a1 = Math.atan2(primitive.from.y - primitive.vertex.y, primitive.from.x - primitive.vertex.x);
                const a2 = Math.atan2(primitive.to.y - primitive.vertex.y, primitive.to.x - primitive.vertex.x);
                const start = { x: primitive.vertex.x + Math.cos(a1) * r, y: primitive.vertex.y + Math.sin(a1) * r };
                const end = { x: primitive.vertex.x + Math.cos(a2) * r, y: primitive.vertex.y + Math.sin(a2) * r };
                const large = Math.abs(a2 - a1) > Math.PI ? 1 : 0;
                return (
                  <path
                    key={index}
                    d={`M${start.x},${start.y} A${r},${r} 0 ${large} ${a2 > a1 ? 1 : 0} ${end.x},${end.y}`}
                    fill="none"
                    stroke={color}
                    strokeWidth={1.4}
                    vectorEffect="non-scaling-stroke"
                  />
                );
              }
              case "label":
                return (
                  <text
                    key={index}
                    x={primitive.at.x}
                    y={primitive.at.y}
                    fill={color}
                    fontSize={labelSize}
                    style={{ paintOrder: "stroke", stroke: "rgba(0,0,0,0.7)", strokeWidth: 3 }}
                  >
                    {primitive.text}
                  </text>
                );
              default:
                return null;
            }
          })}

          {points.map((p) => {
            const color = TONE_COLOR[p.tone ?? "ground"] ?? TONE_COLOR.ground;
            const r = p.active || p.selected ? dotRadius * 1.6 : dotRadius;
            return (
              <g key={p.id} className="pointer-events-auto">
                <circle
                  cx={p.point.x}
                  cy={p.point.y}
                  r={r}
                  fill={p.active || p.selected ? color : "rgba(6,8,10,0.65)"}
                  stroke={color}
                  strokeWidth={1.5}
                  vectorEffect="non-scaling-stroke"
                  style={{ cursor: onPointPointerDown ? "grab" : "default" }}
                  onPointerDown={(event) => onPointPointerDown?.(p.id, event)}
                />
                {(showLabels || p.active || p.selected) && p.label && (
                  <text
                    x={p.point.x + r + 3 * unit}
                    y={p.point.y - r - 2 * unit}
                    fill={color}
                    fontSize={labelSize}
                    style={{ paintOrder: "stroke", stroke: "rgba(0,0,0,0.75)", strokeWidth: 3 }}
                    className="pointer-events-none select-none"
                  >
                    {p.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      {children}
    </div>
  );
};
