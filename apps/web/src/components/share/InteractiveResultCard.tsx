import * as React from "react";
import { ShieldCheck } from "lucide-react";
import { BrandMark } from "@/components/layout/BrandMark";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { isShareTheme, type ShareCardPayload, type ShareCardTheme } from "@/lib/shareLink";
import { cn } from "@/lib/utils";

export interface InteractiveResultCardProps {
  payload: ShareCardPayload;
  /** Local-only object URL (never encoded in share links or exported images). */
  photoUrl?: string | null;
  /** Optional CSS clip-path isolating the detected face oval (local-only). */
  cutoutClipPath?: string | null;
  className?: string;
  testId?: string;
}

interface ThemeTokens {
  surface: string;
  accentCssVar?: string;
  primaryText: string;
  secondaryText: string;
  mutedText: string;
  divider: string;
  ringTrack: string;
  ringStart: string;
  ringEnd: string;
  barTrack: string;
  tierBadge: string;
  partialBadge: string;
  noteBox: string;
  previewBox: string;
  avatarRing: string;
  glareColor: string;
}

const THEME_TOKENS: Record<ShareCardTheme, ThemeTokens> = {
  glass: {
    surface: "lg border border-line/80 bg-panel text-ink shadow-pop",
    primaryText: "text-ink",
    secondaryText: "text-muted",
    mutedText: "text-faint",
    divider: "border-line/70",
    ringTrack: "rgb(var(--line))",
    ringStart: "rgb(var(--measured))",
    ringEnd: "rgb(var(--manual))",
    barTrack: "bg-line/70",
    tierBadge: "border-accent/40 bg-accent/15 text-ink",
    partialBadge: "border-warn/40 bg-warn/15 text-warn",
    noteBox: "border-line/80 bg-raised/70 text-ink",
    previewBox: "border-line/80 bg-raised/75 text-ink",
    avatarRing: "ring-line",
    glareColor: "rgba(255, 255, 255, 0.22)",
  },
  obsidian: {
    surface:
      "border border-white/20 bg-gradient-to-br from-[#0e1118] via-[#141925] to-[#090c12] text-slate-50 shadow-pop",
    accentCssVar: "96 210 224",
    primaryText: "text-slate-50",
    secondaryText: "text-slate-200",
    mutedText: "text-slate-300",
    divider: "border-white/15",
    ringTrack: "rgba(255, 255, 255, 0.16)",
    ringStart: "#38bdf8",
    ringEnd: "#a78bfa",
    barTrack: "bg-white/15",
    tierBadge: "border-cyan-300/40 bg-cyan-400/15 text-cyan-100",
    partialBadge: "border-amber-300/45 bg-amber-400/15 text-amber-200",
    noteBox: "border-white/15 bg-white/5 text-slate-100",
    previewBox: "border-white/20 bg-white/10 text-slate-100",
    avatarRing: "ring-white/25",
    glareColor: "rgba(125, 211, 252, 0.22)",
  },
  cobalt: {
    surface:
      "border border-sky-300/30 bg-gradient-to-br from-[#0a1938] via-[#102654] to-[#08132d] text-slate-50 shadow-pop",
    accentCssVar: "125 211 252",
    primaryText: "text-slate-50",
    secondaryText: "text-sky-100",
    mutedText: "text-sky-200",
    divider: "border-sky-200/20",
    ringTrack: "rgba(186, 230, 253, 0.2)",
    ringStart: "#38bdf8",
    ringEnd: "#818cf8",
    barTrack: "bg-sky-100/15",
    tierBadge: "border-sky-300/45 bg-sky-400/20 text-sky-100",
    partialBadge: "border-amber-300/45 bg-amber-400/15 text-amber-200",
    noteBox: "border-sky-200/20 bg-sky-200/10 text-sky-50",
    previewBox: "border-sky-200/25 bg-sky-200/10 text-sky-50",
    avatarRing: "ring-sky-200/30",
    glareColor: "rgba(186, 230, 253, 0.24)",
  },
  emerald: {
    surface:
      "border border-emerald-300/30 bg-gradient-to-br from-[#062018] via-[#0a2f24] to-[#041711] text-slate-50 shadow-pop",
    accentCssVar: "110 231 183",
    primaryText: "text-slate-50",
    secondaryText: "text-emerald-100",
    mutedText: "text-emerald-200",
    divider: "border-emerald-200/20",
    ringTrack: "rgba(167, 243, 208, 0.2)",
    ringStart: "#34d399",
    ringEnd: "#2dd4bf",
    barTrack: "bg-emerald-100/15",
    tierBadge: "border-emerald-300/45 bg-emerald-400/20 text-emerald-100",
    partialBadge: "border-amber-300/45 bg-amber-400/15 text-amber-200",
    noteBox: "border-emerald-200/20 bg-emerald-200/10 text-emerald-50",
    previewBox: "border-emerald-200/25 bg-emerald-200/10 text-emerald-50",
    avatarRing: "ring-emerald-200/30",
    glareColor: "rgba(167, 243, 208, 0.22)",
  },
};

const barFillColor = (score: number, theme: ShareCardTheme): string => {
  if (theme === "glass") {
    if (score >= 90) return "rgb(var(--good))";
    if (score >= 70) return "rgb(var(--measured))";
    if (score >= 45) return "rgb(var(--warn))";
    return "rgb(var(--bad))";
  }
  if (score >= 90) return "#34d399";
  if (score >= 70) return "#38bdf8";
  if (score >= 45) return "#fbbf24";
  return "#f87171";
};

const RESTING_TILT = { rx: 0, ry: 0, gx: 50, gy: 24, active: false };

export const InteractiveResultCard = ({
  payload,
  photoUrl,
  cutoutClipPath,
  className,
  testId,
}: InteractiveResultCardProps) => {
  const reduced = useReducedMotion();
  const rawGradientId = React.useId();
  const gradientId = `irc-ring-${rawGradientId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [tilt, setTilt] = React.useState(RESTING_TILT);

  const theme: ShareCardTheme = isShareTheme(payload.theme) ? payload.theme : "glass";
  const tokens = THEME_TOKENS[theme];

  React.useEffect(() => {
    if (reduced) setTilt(RESTING_TILT);
  }, [reduced]);

  const handlePointerMove = (event: React.PointerEvent<HTMLElement>) => {
    if (reduced) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
    const maxDeg = 7.5;
    setTilt({
      rx: (0.5 - ny) * 2 * maxDeg,
      ry: (nx - 0.5) * 2 * maxDeg,
      gx: nx * 100,
      gy: ny * 100,
      active: true,
    });
  };

  const resetTilt = () => {
    if (reduced) return;
    setTilt(RESTING_TILT);
  };

  const span = payload.scaleMax - payload.scaleMin;
  const fraction =
    payload.display === null || span <= 0 ? 0 : Math.max(0, Math.min(1, (payload.display - payload.scaleMin) / span));
  const formattedScore = payload.display === null ? "—" : payload.display.toFixed(payload.decimals);
  const sortedPillars = React.useMemo(() => [...payload.pillars].sort((a, b) => b.score - a.score), [payload.pillars]);

  const size = 152;
  const strokeWidth = 11;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const arcLength = circumference * fraction;

  const cardStyle: React.CSSProperties & { "--accent"?: string } = reduced
    ? {}
    : {
        transform: `perspective(1000px) rotateX(${tilt.rx.toFixed(2)}deg) rotateY(${tilt.ry.toFixed(2)}deg)`,
        transition: tilt.active
          ? "transform 90ms cubic-bezier(0.2, 0.8, 0.2, 1)"
          : "transform 420ms cubic-bezier(0.22, 1, 0.36, 1)",
        transformStyle: "preserve-3d",
      };
  if (tokens.accentCssVar) {
    cardStyle["--accent"] = tokens.accentCssVar;
  }

  const showTier = Boolean(payload.tier && payload.tier.trim().length > 0);

  return (
    <article
      data-testid={testId ?? "interactive-result-card"}
      data-card-theme={theme}
      data-reduced-motion={reduced ? "true" : "false"}
      onPointerMove={handlePointerMove}
      onPointerLeave={resetTilt}
      onPointerCancel={resetTilt}
      style={cardStyle}
      className={cn("relative w-full max-w-[440px] overflow-hidden rounded-3xl p-6 sm:p-7", tokens.surface, className)}
    >
      {!reduced && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 z-0"
          style={{
            background: `radial-gradient(280px circle at ${tilt.gx.toFixed(1)}% ${tilt.gy.toFixed(1)}%, ${tokens.glareColor}, transparent 68%)`,
            opacity: tilt.active ? 1 : 0.45,
            transition: "opacity 240ms ease-out",
          }}
        />
      )}

      <div className="relative z-10 flex flex-col gap-5">
        <header className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <BrandMark className="h-5 w-5 shrink-0" />
            <span className={cn("text-xs font-semibold uppercase tracking-[0.22em]", tokens.primaryText)}>FACELAB</span>
          </div>
          {payload.name && (
            <span
              data-testid="share-card-name"
              className={cn("min-w-0 max-w-[60%] break-words text-right text-sm font-medium", tokens.secondaryText)}
            >
              {payload.name}
            </span>
          )}
        </header>

        {photoUrl && (
          <div
            data-testid="share-card-local-photo"
            className={cn("flex items-center gap-3 rounded-2xl border px-3 py-2.5", tokens.previewBox)}
          >
            <div
              className={cn(
                "relative h-12 w-12 shrink-0 overflow-hidden rounded-xl ring-1",
                cutoutClipPath ? "bg-slate-900/90" : "",
                tokens.avatarRing,
              )}
            >
              <img
                src={photoUrl}
                alt="Device-only local preview"
                style={cutoutClipPath ? { clipPath: cutoutClipPath } : undefined}
                className={cn("h-full w-full object-cover", cutoutClipPath && "scale-125")}
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-medium">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span>Local preview</span>
              </div>
              <p className={cn("mt-0.5 text-xs leading-snug", tokens.mutedText)}>
                Device-only preview — never uploaded or encoded in link
              </p>
            </div>
          </div>
        )}

        <div className="flex flex-col items-center text-center">
          <div className="relative flex items-center justify-center" style={{ width: size, height: size }}>
            <svg
              width={size}
              height={size}
              viewBox={`0 0 ${size} ${size}`}
              role="img"
              aria-label={`${payload.scaleLabel}: ${formattedScore}`}
            >
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor={tokens.ringStart} />
                  <stop offset="100%" stopColor={tokens.ringEnd} />
                </linearGradient>
              </defs>
              <circle
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={tokens.ringTrack}
                strokeWidth={strokeWidth}
              />
              {payload.display !== null && (
                <circle
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={`url(#${gradientId})`}
                  strokeWidth={strokeWidth}
                  strokeLinecap="round"
                  strokeDasharray={`${arcLength.toFixed(1)} ${circumference.toFixed(1)}`}
                  transform={`rotate(-90 ${size / 2} ${size / 2})`}
                />
              )}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center px-3">
              <span className={cn("numeric text-4xl font-semibold tracking-tight", tokens.primaryText)}>
                {formattedScore}
              </span>
            </div>
          </div>

          <div className={cn("mt-2 text-md font-semibold tracking-tight", tokens.primaryText)}>
            {payload.scaleLabel}
          </div>

          {(showTier || payload.partial) && (
            <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
              {showTier && (
                <span
                  data-testid="share-card-tier"
                  className={cn("rounded-full border px-2.5 py-0.5 text-xs font-medium", tokens.tierBadge)}
                >
                  {payload.tier}
                </span>
              )}
              {payload.partial && (
                <span
                  data-testid="share-card-partial"
                  className={cn("rounded-full border px-2.5 py-0.5 text-xs font-medium", tokens.partialBadge)}
                >
                  Partial score
                </span>
              )}
            </div>
          )}
        </div>

        {payload.note && (
          <p
            data-testid="share-card-note"
            className={cn(
              "break-words rounded-2xl border px-3.5 py-2.5 text-center text-sm leading-snug",
              tokens.noteBox,
            )}
          >
            {payload.note}
          </p>
        )}

        <div className={cn("border-t pt-4", tokens.divider)}>
          {sortedPillars.length === 0 ? (
            <p className={cn("text-center text-sm", tokens.mutedText)}>No pillar breakdown available yet.</p>
          ) : (
            <div className="space-y-2.5" data-testid="share-card-pillars">
              {sortedPillars.map((pillar) => {
                const clamped = Math.max(0, Math.min(100, pillar.score));
                return (
                  <div key={pillar.id} className="space-y-1">
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <span className={cn("min-w-0 truncate font-medium", tokens.secondaryText)}>{pillar.label}</span>
                      <span className={cn("numeric shrink-0 font-semibold", tokens.primaryText)}>
                        {`${Math.round(clamped)}`}
                      </span>
                    </div>
                    <div className={cn("h-2 w-full overflow-hidden rounded-full", tokens.barTrack)}>
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${clamped.toFixed(1)}%`,
                          background: barFillColor(clamped, theme),
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <footer className={cn("border-t pt-3 text-center text-xs leading-snug", tokens.divider, tokens.mutedText)}>
          Geometry on a photo, not a medical verdict
        </footer>
      </div>
    </article>
  );
};
