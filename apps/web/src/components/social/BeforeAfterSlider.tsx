import * as React from "react";
import { GitCompareArrows } from "lucide-react";
import { Badge } from "@/components/ui/Indicators";
import { pickLocale, useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export interface BeforeAfterSliderProps {
  beforeImage?: string | null;
  afterImage?: string | null;
  beforeLabel?: string;
  afterLabel?: string;
  beforeNote?: string | null;
  afterNote?: string | null;
  timeframe?: string | null;
  beforeScore?: number | null;
  afterScore?: number | null;
  scoreScale?: string | null;
  className?: string;
  /** Initial split percentage (0–100). */
  initialPosition?: number;
  testId?: string;
}

/** Privacy-safe stylized portrait plate rendered when no raw photos are attached to a Before/After post. */
function SchematicPlate({ variant, score }: { variant: "before" | "after"; score?: number | null }) {
  const isAfter = variant === "after";
  return (
    <svg viewBox="0 0 400 500" className="h-full w-full" aria-hidden preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id={`ba-bg-${variant}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={isAfter ? "#102427" : "#181d29"} />
          <stop offset="1" stopColor={isAfter ? "#081216" : "#0b0e14"} />
        </linearGradient>
        <radialGradient id={`ba-glow-${variant}`} cx="50%" cy="44%" r="55%">
          <stop offset="0" stopColor={isAfter ? "rgba(52,211,153,0.28)" : "rgba(148,163,184,0.22)"} />
          <stop offset="1" stopColor="rgba(0,0,0,0)" />
        </radialGradient>
      </defs>
      <rect width="400" height="500" fill={`url(#ba-bg-${variant})`} />
      <rect width="400" height="500" fill={`url(#ba-glow-${variant})`} />
      {/* Subtle measurement grid */}
      {[120, 200, 280, 360].map((y) => (
        <line
          key={y}
          x1="48"
          x2="352"
          y1={y}
          y2={y}
          stroke={isAfter ? "rgba(52,211,153,0.16)" : "rgba(148,163,184,0.12)"}
          strokeDasharray="4 6"
          strokeWidth="1"
        />
      ))}
      <line
        x1="200"
        x2="200"
        y1="64"
        y2="420"
        stroke={isAfter ? "rgba(52,211,153,0.2)" : "rgba(148,163,184,0.12)"}
        strokeWidth="1"
      />
      {/* Stylized canonical contour */}
      <path
        d={
          isAfter
            ? "M200 94 C262 94 294 148 288 232 C282 308 248 366 200 388 C152 366 118 308 112 232 C106 148 138 94 200 94 Z"
            : "M200 98 C264 98 298 152 292 236 C286 314 252 368 200 390 C148 368 114 314 108 236 C102 152 136 98 200 98 Z"
        }
        fill={isAfter ? "rgba(52,211,153,0.08)" : "rgba(148,163,184,0.06)"}
        stroke={isAfter ? "rgba(52,211,153,0.75)" : "rgba(148,163,184,0.5)"}
        strokeWidth="2.2"
      />
      {/* Jawline emphasis arc */}
      <polyline
        points={isAfter ? "122,272 158,348 200,384 242,348 278,272" : "120,276 164,352 200,386 236,352 280,276"}
        fill="none"
        stroke={isAfter ? "#34d399" : "#94a3b8"}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Eye line */}
      <line
        x1="138"
        x2="180"
        y1="214"
        y2="212"
        stroke={isAfter ? "#34d399" : "#94a3b8"}
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <line
        x1="220"
        x2="262"
        y1="212"
        y2="214"
        stroke={isAfter ? "#34d399" : "#94a3b8"}
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      {/* Large score watermark if provided */}
      {typeof score === "number" && Number.isFinite(score) && (
        <text
          x="200"
          y="444"
          textAnchor="middle"
          fill={isAfter ? "#6ee7b7" : "#cbd5e1"}
          fontSize="44"
          fontWeight="700"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        >
          {score.toFixed(1)}
        </text>
      )}
    </svg>
  );
}

/**
 * Interactive drag-to-compare Before/After slider supporting real photos or privacy-safe schematic plates.
 */
export function BeforeAfterSlider({
  beforeImage,
  afterImage,
  beforeLabel,
  afterLabel,
  beforeNote,
  afterNote,
  timeframe,
  beforeScore,
  afterScore,
  scoreScale,
  className,
  initialPosition = 50,
  testId = "before-after-slider",
}: BeforeAfterSliderProps) {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });

  const [position, setPosition] = React.useState(() => Math.max(0, Math.min(100, initialPosition)));
  const frameRef = React.useRef<HTMLDivElement | null>(null);

  const leftLabel = beforeLabel ?? L("Before", "Przed");
  const rightLabel = afterLabel ?? L("After", "Po");

  const hasScores = typeof beforeScore === "number" && typeof afterScore === "number";
  const delta = hasScores ? afterScore - beforeScore : null;
  const deltaText = delta === null ? null : `${delta > 0 ? "+" : ""}${delta.toFixed(1)}`;

  const moveToClientX = (clientX: number) => {
    const rect = frameRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setPosition(Math.max(0, Math.min(100, pct)));
  };

  return (
    <div className={cn("overflow-hidden rounded-2xl border border-line/85 bg-canvas", className)} data-testid={testId}>
      <div
        ref={frameRef}
        className="relative aspect-[4/5] w-full cursor-ew-resize touch-none select-none overflow-hidden bg-[#0b0e14]"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId);
          moveToClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
            moveToClientX(e.clientX);
          }
        }}
      >
        {/* After layer (base) */}
        <div className="absolute inset-0">
          {afterImage ? (
            <img
              src={afterImage}
              alt={rightLabel}
              draggable={false}
              className="h-full w-full object-cover object-center"
            />
          ) : (
            <SchematicPlate variant="after" score={afterScore} />
          )}
        </div>

        {/* Before layer (clipped) */}
        <div className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}>
          {beforeImage ? (
            <img
              src={beforeImage}
              alt={leftLabel}
              draggable={false}
              className="h-full w-full object-cover object-center"
            />
          ) : (
            <SchematicPlate variant="before" score={beforeScore} />
          )}
        </div>

        {/* Corner labels */}
        <span className="pointer-events-none absolute left-3 top-3 rounded-full border border-white/15 bg-black/60 px-2.5 py-1 text-xs font-semibold text-white backdrop-blur-md">
          {leftLabel}
        </span>
        <span className="pointer-events-none absolute right-3 top-3 rounded-full border border-emerald-400/35 bg-black/60 px-2.5 py-1 text-xs font-semibold text-emerald-300 backdrop-blur-md">
          {rightLabel}
        </span>

        {/* Divider line + handle */}
        <div
          className="pointer-events-none absolute inset-y-0 w-0.5 bg-white/90 shadow-[0_0_12px_rgba(0,0,0,0.6)]"
          style={{ left: `${position}%` }}
        />
        <div
          role="slider"
          tabIndex={0}
          aria-label={L("Compare before and after", "Porównaj przed i po")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(position)}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") setPosition((v) => Math.max(0, v - 5));
            if (e.key === "ArrowRight") setPosition((v) => Math.min(100, v + 5));
          }}
          className="focusring absolute top-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/85 bg-black/60 text-white shadow-pop backdrop-blur-md"
          style={{ left: `${position}%` }}
        >
          <GitCompareArrows className="h-4 w-4" aria-hidden />
        </div>
      </div>

      {/* Bottom progress strip */}
      <div className="space-y-2 border-t border-line/80 bg-panel px-3.5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {timeframe ? <Badge tone="neutral">{timeframe}</Badge> : null}
            {hasScores ? (
              <span className="numeric text-xs font-semibold text-ink">
                {`${beforeScore.toFixed(1)} → ${afterScore.toFixed(1)}${scoreScale ? ` ${scoreScale}` : ""}`}
              </span>
            ) : null}
          </div>
          {deltaText !== null ? (
            <Badge tone={delta! > 0 ? "good" : delta! < 0 ? "warn" : "neutral"}>{deltaText}</Badge>
          ) : (
            <span className="text-xs text-muted">{L("Drag slider to compare", "Przesuń suwak, aby porównać")}</span>
          )}
        </div>

        {(beforeNote || afterNote) && (
          <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
            {beforeNote ? (
              <p className="leading-snug text-muted">
                <span className="font-semibold text-ink">{`${leftLabel}: `}</span>
                {beforeNote}
              </p>
            ) : null}
            {afterNote ? (
              <p className="leading-snug text-muted">
                <span className="font-semibold text-good">{`${rightLabel}: `}</span>
                {afterNote}
              </p>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
