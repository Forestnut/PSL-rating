/**
 * Chart primitives.
 *
 * Hand-rolled SVG rather than a chart library: these visualisations are specific to the domain
 * (reference bands, provenance, coverage) and benefit from full control over density and colour.
 */
import * as React from "react";
import { motion } from "motion/react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { cn } from "@/lib/utils";
import { useElementWidth } from "@/hooks/useElementWidth";
import { defaultSigma, formatValue, scoreBand, type ReferenceRange } from "@facelab/domain/metrics/reference";

export const scoreColor = (score: number | null): string => {
  if (score === null) return "rgb(var(--faint))";
  if (score >= 90) return "rgb(var(--good))";
  if (score >= 70) return "rgb(var(--measured))";
  if (score >= 45) return "rgb(var(--warn))";
  return "rgb(var(--bad))";
};

interface Domain {
  lo: number;
  hi: number;
}

export const domainFor = (ref: ReferenceRange): Domain => {
  const sigma = defaultSigma(ref);
  switch (ref.kind) {
    case "band":
      return { lo: (ref.min ?? 0) - sigma * 3, hi: (ref.max ?? 1) + sigma * 3 };
    case "minimum":
      return { lo: (ref.min ?? 0) - sigma * 6, hi: (ref.min ?? 0) + sigma * 6 };
    case "maximum":
      return { lo: (ref.max ?? 0) - sigma * 6, hi: (ref.max ?? 0) + sigma * 6 };
    case "target":
      return { lo: (ref.target ?? 0) - sigma * 6, hi: (ref.target ?? 0) + sigma * 6 };
    default:
      return { lo: 0, hi: 1 };
  }
};

export const RangeBar = ({
  value,
  reference,
  unit,
  score,
  compact,
  className,
  showLabels = true,
}: {
  value: number | null;
  reference?: ReferenceRange;
  unit: string;
  score?: number | null;
  compact?: boolean;
  className?: string;
  showLabels?: boolean;
}) => {
  if (!reference) {
    return (
      <div className={cn("flex items-center gap-2", className)}>
        <div className="h-1.5 flex-1 rounded-full bg-line" />
        <span className="text-xs text-faint">no reference</span>
      </div>
    );
  }
  const domain = domainFor(reference);
  const pos = (v: number) => Math.max(0, Math.min(1, (v - domain.lo) / (domain.hi - domain.lo))) * 100;
  const marker = value === null ? null : pos(value);

  let bandStart = 0;
  let bandEnd = 100;
  if (reference.kind === "band") {
    bandStart = pos(reference.min ?? domain.lo);
    bandEnd = pos(reference.max ?? domain.hi);
  } else if (reference.kind === "minimum") {
    bandStart = pos(reference.min ?? domain.lo);
  } else if (reference.kind === "maximum") {
    bandEnd = pos(reference.max ?? domain.hi);
  } else if (reference.kind === "target") {
    bandStart = pos(reference.min ?? reference.target ?? domain.lo);
    bandEnd = pos(reference.max ?? reference.target ?? domain.hi);
  }

  return (
    <div className={cn("w-full", className)}>
      <div className={cn("relative w-full rounded-full bg-line/70", compact ? "h-1.5" : "h-2.5")}>
        <div
          className="absolute inset-y-0 rounded-full bg-measured/25 ring-1 ring-inset ring-measured/10"
          style={{ left: `${bandStart}%`, width: `${Math.max(0.5, bandEnd - bandStart)}%` }}
          title="Reference range"
        />
        {reference.kind === "target" && reference.target !== undefined && (
          <div className="absolute inset-y-0 w-px bg-measured/60" style={{ left: `${pos(reference.target)}%` }} />
        )}
        {marker !== null && (
          <>
            <div
              className="absolute -inset-y-1 w-[2px] rounded-full"
              style={{ left: `calc(${marker}% - 1px)`, background: scoreColor(score ?? null) }}
            />
            <div
              className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-canvas"
              style={{ left: `${marker}%`, background: scoreColor(score ?? null) }}
            />
          </>
        )}
      </div>
      {showLabels && (
        <div className="mt-1 flex items-center justify-between text-xs text-faint">
          <span className="numeric">
            {formatValue(
              reference.kind === "band"
                ? (reference.min ?? domain.lo)
                : reference.kind === "minimum"
                  ? (reference.min ?? 0)
                  : domain.lo,
              unit,
            )}
          </span>
          <span className="text-xs uppercase tracking-[0.1em]">
            {score === null || score === undefined ? "unscored" : scoreBand(score)}
          </span>
          <span className="numeric">
            {formatValue(
              reference.kind === "band"
                ? (reference.max ?? domain.hi)
                : reference.kind === "maximum"
                  ? (reference.max ?? 0)
                  : domain.hi,
              unit,
            )}
          </span>
        </div>
      )}
    </div>
  );
};

export const ScoreDial = ({
  score,
  display,
  label,
  tier,
  size = 132,
  coverage,
  partial,
  basis,
  caption,
}: {
  score: number | null;
  display?: string;
  label?: string;
  tier?: string;
  size?: number;
  /** Model coverage, 0–1. */
  coverage?: number;
  /** The score rests on only part of the scoring model: said next to it, wherever the dial is shown. */
  partial?: boolean;
  /** How many inputs the score rests on, of how many asked for (engine 0.6.0+). Said instead of `coverage`. */
  basis?: { scored: number; asked: number };
  caption?: string;
}) => {
  const stroke = size / 11;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const ratio = score === null ? 0 : Math.max(0, Math.min(1, score / 100));
  const dash = circumference * ratio * 0.75;
  const gap = circumference - dash;
  const color = scoreColor(score);

  return (
    <div className="flex flex-col items-center" style={{ width: size }}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label={`${label ?? "Score"}: ${display ?? "no score"}${
          partial && basis
            ? ` — partial, from ${basis.scored} of ${basis.asked} inputs`
            : partial && coverage !== undefined
              ? ` — partial, from ${Math.round(coverage * 100)}% of the model`
              : ""
        }`}
      >
        <g transform={`rotate(135 ${size / 2} ${size / 2})`}>
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="rgb(var(--line))"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${circumference * 0.75} ${circumference}`}
          />
          {score !== null && (
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={color}
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={`${dash} ${gap}`}
              style={{ transition: "stroke-dasharray 500ms cubic-bezier(0.2,0.8,0.2,1)" }}
            />
          )}
        </g>
        <text
          x="50%"
          y="48%"
          textAnchor="middle"
          className="numeric"
          style={{ fill: "rgb(var(--ink))", fontSize: size * 0.24, fontWeight: 500 }}
        >
          {display ?? "—"}
        </text>
        {label && (
          <text
            x="50%"
            y="63%"
            textAnchor="middle"
            style={{
              fill: "rgb(var(--faint))",
              fontSize: size * 0.085,
              letterSpacing: "0.12em",
              textTransform: "uppercase",
            }}
          >
            {label}
          </text>
        )}
      </svg>
      {(tier || coverage !== undefined || basis) && (
        <div className="mt-1 flex flex-col items-center gap-0.5">
          {tier && <span className="text-sm font-medium text-muted">{tier}</span>}
          {(basis || coverage !== undefined) && (
            <span
              className={
                partial ? "numeric text-center text-xs font-medium text-warn" : "numeric text-center text-xs text-faint"
              }
              data-testid="score-coverage"
              data-partial={partial ? "true" : "false"}
            >
              {/* The figure stays in one piece: a narrow dial breaks the line after "partial ·", not inside it. */}
              {partial ? "partial · " : ""}
              <span className="whitespace-nowrap">
                {basis
                  ? basis.scored >= basis.asked
                    ? `all ${basis.asked} inputs`
                    : `${basis.scored} of ${basis.asked} inputs`
                  : `${Math.round((coverage ?? 0) * 100)}% of the model`}
              </span>
            </span>
          )}
        </div>
      )}
      {caption && <span className="mt-1 text-center text-xs leading-tight text-faint">{caption}</span>}
    </div>
  );
};

export const Sparkline = ({
  values,
  width = 120,
  height = 28,
  tone = "measured",
  showArea = true,
}: {
  values: (number | null)[];
  width?: number;
  height?: number;
  tone?: "measured" | "ai" | "manual" | "muted";
  showArea?: boolean;
}) => {
  const clean = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (clean.length < 2) return <div className="text-xs text-faint">not enough data</div>;
  const min = Math.min(...clean);
  const max = Math.max(...clean);
  const span = max - min || 1;
  const points = values.map((v, i) => {
    const x = (i / (values.length - 1)) * width;
    const y = v === null ? null : height - ((v - min) / span) * (height - 4) - 2;
    return { x, y };
  });
  const color =
    tone === "ai"
      ? "rgb(var(--ai))"
      : tone === "manual"
        ? "rgb(var(--manual))"
        : tone === "muted"
          ? "rgb(var(--faint))"
          : "rgb(var(--measured))";
  const path = points
    .filter((p): p is { x: number; y: number } => p.y !== null)
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");
  const last = points.filter((p): p is { x: number; y: number } => p.y !== null).at(-1);
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="overflow-visible" aria-hidden>
      {showArea && <path d={`${path} L${width},${height} L0,${height} Z`} fill={color} opacity={0.1} />}
      <path d={path} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
      {last && <circle cx={last.x} cy={last.y} r={2} fill={color} />}
    </svg>
  );
};

export interface RadarItem {
  id: string;
  label: string;
  value: number | null;
}

export const RadarChart = ({
  items,
  size = 260,
  max = 100,
  className,
}: {
  items: RadarItem[];
  size?: number;
  max?: number;
  className?: string;
}) => {
  const [ref, measured] = useElementWidth<HTMLDivElement>();
  const reduceMotion = useReducedMotion();
  const [active, setActive] = React.useState<number | null>(null);
  const count = Math.max(3, items.length);
  const angleFor = (index: number) => (index / count) * Math.PI * 2 - Math.PI / 2;
  // A label starts at the tip of its axis and runs outwards, so the widest label decides how large
  // the polygon can be: in a 288 px panel a fixed 260-unit chart cut "Side harmony" and "Dimorphism"
  // off at the edges. The chart is drawn in the width it has; only the polygon gives way.
  const LABEL_SIZE = 9.5;
  const LABEL_REACH = 1.16;
  const labelWidth = (text: string) => text.length * LABEL_SIZE * 0.58 + 4;
  const width = measured === null ? size : Math.max(160, Math.min(measured, size + 140));
  const nominal = size / 2 - 34;
  const radius = Math.max(
    36,
    items.reduce((limit, item, index) => {
      const reach = Math.abs(Math.cos(angleFor(index))) * LABEL_REACH;
      if (reach < 0.05) return limit; // the label is centred above or below the chart
      return Math.min(limit, (width / 2 - 2 - labelWidth(item.label)) / reach);
    }, nominal),
  );
  const centerX = width / 2;
  const centerY = 14 + radius * LABEL_REACH;
  const height = Math.round(centerY + radius * LABEL_REACH + 24);
  const pointFor = (index: number, value: number) => {
    const r = (Math.max(0, Math.min(max, value)) / max) * radius;
    return { x: centerX + Math.cos(angleFor(index)) * r, y: centerY + Math.sin(angleFor(index)) * r };
  };
  const polygon = items
    .map((item, index) => pointFor(index, item.value ?? 0))
    .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");

  return (
    <div ref={ref} className={cn("flex w-full justify-center", className)} data-testid="radar-chart">
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Pillar profile">
        {[0.25, 0.5, 0.75, 1].map((ring) => (
          <polygon
            key={ring}
            points={items
              .map((_, index) => {
                const p = pointFor(index, max * ring);
                return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
              })
              .join(" ")}
            fill="none"
            stroke="rgb(var(--line))"
            strokeWidth={1}
          />
        ))}
        {items.map((item, index) => {
          const p = pointFor(index, max);
          return (
            <line key={item.id} x1={centerX} y1={centerY} x2={p.x} y2={p.y} stroke="rgb(var(--line))" strokeWidth={1} />
          );
        })}
        <motion.g
          style={{ transformOrigin: `${centerX}px ${centerY}px`, transformBox: "view-box" }}
          initial={reduceMotion ? false : { scale: 0.2, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: "spring", stiffness: 140, damping: 20 }}
        >
          <polygon
            points={polygon}
            fill="rgb(var(--measured) / 0.14)"
            stroke="rgb(var(--measured))"
            strokeWidth={1.5}
            strokeLinejoin="round"
          />
        </motion.g>
        {items.map((item, index) => {
          const p = pointFor(index, item.value ?? 0);
          const labelP = pointFor(index, max * LABEL_REACH);
          const anchor = labelP.x > centerX + 4 ? "start" : labelP.x < centerX - 4 ? "end" : "middle";
          return (
            <g key={item.id}>
              {active === index && (
                <line
                  x1={centerX}
                  y1={centerY}
                  x2={pointFor(index, max).x}
                  y2={pointFor(index, max).y}
                  stroke="rgb(var(--measured))"
                  strokeWidth={1.25}
                />
              )}
              {item.value !== null && (
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={active === index ? 4.5 : 2.5}
                  fill="rgb(var(--measured))"
                  style={{ transition: "r 150ms ease" }}
                />
              )}
              {item.value !== null && (
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={14}
                  fill="transparent"
                  tabIndex={0}
                  role="img"
                  aria-label={`${item.label}: ${item.value?.toFixed(0)}`}
                  className="cursor-default outline-none"
                  onMouseEnter={() => setActive(index)}
                  onMouseLeave={() => setActive((c) => (c === index ? null : c))}
                  onFocus={() => setActive(index)}
                  onBlur={() => setActive((c) => (c === index ? null : c))}
                />
              )}
              <text
                x={labelP.x}
                y={labelP.y}
                textAnchor={anchor}
                dominantBaseline="middle"
                data-radar-label={item.id}
                style={{
                  fill: active === index ? "rgb(var(--ink))" : "rgb(var(--muted))",
                  fontSize: LABEL_SIZE,
                  letterSpacing: "0.02em",
                  fontWeight: active === index ? 600 : 400,
                }}
              >
                {item.label}
              </text>
              <text
                x={labelP.x}
                y={labelP.y + 11}
                textAnchor={anchor}
                dominantBaseline="middle"
                className="numeric"
                style={{ fill: "rgb(var(--faint))", fontSize: 8.5 }}
              >
                {item.value === null ? "—" : item.value.toFixed(0)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};

export interface TrendPoint {
  t: number;
  value: number | null;
}

export interface TrendSeries {
  id: string;
  label: string;
  color: string;
  points: TrendPoint[];
}

export const TrendChart = ({
  series,
  height = 180,
  yMin,
  yMax,
  formatY = (v) => v.toFixed(0),
  formatX,
  className,
}: {
  series: TrendSeries[];
  height?: number;
  yMin?: number;
  yMax?: number;
  formatY?: (value: number) => string;
  formatX?: (ts: number) => string;
  className?: string;
}) => {
  // Drawn in the width the chart has, up to 640 units; a wider container scales those 640 units up
  // as it always did. Scaling them *down* is what made the axis unreadable on a phone: 9 px labels
  // came out at under 4 px in a 260 px panel.
  const [ref, measured] = useElementWidth<HTMLDivElement>();
  const width = measured === null ? 640 : Math.max(200, Math.min(640, measured));
  const narrow = width < 640;
  const labelSize = narrow ? 10 : 9;
  const padding = { left: 34, right: 12, top: 12, bottom: 22 };
  const allPoints = series.flatMap((s) => s.points.filter((p) => p.value !== null));
  const [hover, setHover] = React.useState<{ x: number; label: string } | null>(null);

  if (allPoints.length === 0) {
    return (
      <div ref={ref} className="flex h-[140px] items-center justify-center text-base text-faint">
        No stored snapshots yet
      </div>
    );
  }

  const xs = allPoints.map((p) => p.t);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const values = allPoints.map((p) => p.value as number);
  const lo = yMin ?? Math.min(...values) - 4;
  const hi = yMax ?? Math.max(...values) + 4;
  const spanY = hi - lo || 1;
  const spanX = xMax - xMin || 1;

  const xFor = (t: number) => padding.left + ((t - xMin) / spanX) * (width - padding.left - padding.right);
  const yFor = (v: number) => padding.top + (1 - (v - lo) / spanY) * (height - padding.top - padding.bottom);

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => lo + f * spanY);

  return (
    <div ref={ref} className={cn("relative", className)} data-testid="trend-chart" data-drawn-width={width}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full"
        role="img"
        aria-label="Score trend over time"
        onMouseLeave={() => setHover(null)}
        onMouseMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const ratio = (event.clientX - rect.left) / rect.width;
          const t = xMin + ratio * spanX;
          setHover({ x: ratio * width, label: new Date(t).toLocaleDateString() });
        }}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={padding.left}
              x2={width - padding.right}
              y1={yFor(tick)}
              y2={yFor(tick)}
              stroke="rgb(var(--line))"
              strokeWidth={1}
            />
            <text
              x={padding.left - 6}
              y={yFor(tick) + 3}
              textAnchor="end"
              style={{ fill: "rgb(var(--faint))", fontSize: labelSize }}
              className="numeric"
            >
              {formatY(tick)}
            </text>
          </g>
        ))}
        {series.map((s) => {
          const pts = s.points.filter((p) => p.value !== null) as { t: number; value: number }[];
          if (pts.length === 0) return null;
          const path = pts
            .map((p, i) => `${i === 0 ? "M" : "L"}${xFor(p.t).toFixed(1)},${yFor(p.value).toFixed(1)}`)
            .join(" ");
          return (
            <g key={s.id}>
              <path
                d={path}
                fill="none"
                stroke={s.color}
                strokeWidth={1.75}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {pts.map((p) => (
                <circle
                  key={`${s.id}-${p.t}`}
                  cx={xFor(p.t)}
                  cy={yFor(p.value)}
                  r={2.6}
                  fill={s.color}
                  stroke="rgb(var(--panel))"
                  strokeWidth={1}
                />
              ))}
            </g>
          );
        })}
        <text x={padding.left} y={height - 6} style={{ fill: "rgb(var(--faint))", fontSize: labelSize }}>
          {formatX ? formatX(xMin) : new Date(xMin).toLocaleDateString()}
        </text>
        <text
          x={width - padding.right}
          y={height - 6}
          textAnchor="end"
          style={{ fill: "rgb(var(--faint))", fontSize: labelSize }}
        >
          {formatX ? formatX(xMax) : new Date(xMax).toLocaleDateString()}
        </text>
        {hover && (
          <line
            x1={hover.x}
            x2={hover.x}
            y1={padding.top}
            y2={height - padding.bottom}
            stroke="rgb(var(--faint))"
            strokeDasharray="3 3"
          />
        )}
      </svg>
      <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-faint">
        {series.map((s) => (
          <span key={s.id} className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-3 rounded-full" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
        {hover && <span className="numeric ml-auto">{hover.label}</span>}
      </div>
    </div>
  );
};

export const Dumbbell = ({
  rows,
  className,
}: {
  rows: { id: string; label: string; a: number | null; b: number | null; unit?: string; max?: number }[];
  className?: string;
}) => (
  <div className={cn("flex flex-col gap-2.5", className)}>
    {rows.map((row) => {
      const max = row.max ?? Math.max(100, row.a ?? 0, row.b ?? 0);
      const pa = row.a === null ? null : Math.max(0, Math.min(1, row.a / max)) * 100;
      const pb = row.b === null ? null : Math.max(0, Math.min(1, row.b / max)) * 100;
      return (
        // On a narrow screen the label takes a line of its own: beside a 160 px label and two 64 px
        // figures the bar had no width left at 320 px, and both markers sat on one spot.
        <div key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1" data-dumbbell-row={row.id}>
          <span className="w-full shrink-0 text-sm text-muted sm:w-40 sm:truncate" title={row.label}>
            {row.label}
          </span>
          <div className="relative h-2 min-w-[6rem] flex-1 rounded-full bg-line/60" data-part="bar">
            {pa !== null && pb !== null && (
              <div
                className="absolute inset-y-0 rounded-full bg-faint/50"
                style={{ left: `${Math.min(pa, pb)}%`, width: `${Math.max(0.5, Math.abs(pb - pa))}%` }}
              />
            )}
            {pa !== null && (
              <span
                className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-faint ring-2 ring-panel"
                style={{ left: `${pa}%` }}
              />
            )}
            {pb !== null && (
              <span
                className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-measured ring-2 ring-panel"
                style={{ left: `${pb}%` }}
              />
            )}
          </div>
          <span className="numeric w-12 shrink-0 text-right text-sm text-muted sm:w-16">
            {row.a === null ? "—" : row.a.toFixed(1)}
          </span>
          <span className="numeric w-12 shrink-0 text-right text-sm text-ink sm:w-16">
            {row.b === null ? "—" : row.b.toFixed(1)}
          </span>
        </div>
      );
    })}
  </div>
);

export const MiniBars = ({
  items,
  className,
}: {
  items: { id: string; label: string; value: number | null; max?: number; tone?: string }[];
  className?: string;
}) => (
  <div className={cn("flex flex-col gap-2", className)}>
    {items.map((item) => {
      const pct = item.value === null ? 0 : Math.max(0, Math.min(1, item.value / (item.max ?? 100))) * 100;
      return (
        <div key={item.id} className="flex items-center gap-3">
          <span className="w-32 shrink-0 truncate text-sm text-muted">{item.label}</span>
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-line/70">
            <div
              className="h-full rounded-full"
              style={{ width: `${pct}%`, background: item.tone ?? scoreColor(item.value) }}
            />
          </div>
          <span className="numeric w-10 text-right text-sm text-ink">
            {item.value === null ? "—" : item.value.toFixed(0)}
          </span>
        </div>
      );
    })}
  </div>
);

/** Horizontal composition bar used for provenance mixes and coverage. */
export const CompositionBar = ({
  parts,
  className,
  height = 8,
}: {
  parts: { id: string; value: number; color: string; label: string }[];
  className?: string;
  height?: number;
}) => {
  const total = parts.reduce((a, b) => a + b.value, 0) || 1;
  return (
    <div className={cn("flex w-full overflow-hidden rounded-full bg-line/60", className)} style={{ height }}>
      {parts.map((part) => (
        <div
          key={part.id}
          title={`${part.label}: ${Math.round((part.value / total) * 100)}%`}
          style={{ width: `${(part.value / total) * 100}%`, background: part.color }}
          className="h-full"
        />
      ))}
    </div>
  );
};
