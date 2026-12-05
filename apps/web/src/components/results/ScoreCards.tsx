import { motion } from "motion/react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { Glass } from "@/components/ui/Glass";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { scoreColor } from "@/components/ui/DataViz";
import { cn } from "@/lib/utils";

const Ring = ({ value, color, size = 52 }: { value: number | null; color: string; size?: number }) => {
  const reduced = useReducedMotion();
  const r = (size - 8) / 2;
  const c = 2 * Math.PI * r;
  const fraction = value === null ? 0 : Math.max(0, Math.min(1, value / 100));
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden className="-rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgb(var(--line))" strokeWidth={5} opacity={0.7} />
      <motion.circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={color}
        strokeWidth={5}
        strokeLinecap="round"
        strokeDasharray={c}
        initial={reduced ? false : { strokeDashoffset: c }}
        animate={{ strokeDashoffset: c * (1 - fraction) }}
        transition={{ duration: 1.1, ease: [0.2, 0.8, 0.2, 1] }}
      />
    </svg>
  );
};

export interface ScoreCardData {
  id: string;
  label: string;
  /** 0–100 for a pillar; the engine's own scale for the overall card. */
  value: number | null;
  /** Where the value sits on its scale, 0–100, when the scale is not 0–100. */
  percent?: number | null;
  decimals?: number;
  suffix?: string;
  caption: string;
  empty?: React.ReactNode;
}

/** One segment of the score strip: a ring with the number, and what it is. */
export const ScoreCard = ({
  card,
  active,
  onSelect,
}: {
  card: ScoreCardData;
  active?: boolean;
  onSelect?: () => void;
  primary?: boolean;
}) => {
  const percent = card.percent !== undefined ? card.percent : card.value;
  const color = scoreColor(percent);
  return (
    <button
      type="button"
      onClick={onSelect}
      disabled={!onSelect}
      aria-pressed={onSelect ? !!active : undefined}
      className={cn(
        "focusring relative flex min-w-0 flex-col items-center gap-1.5 rounded-xl px-2 py-3 text-center transition-colors sm:flex-row sm:gap-4 sm:px-4 sm:text-left",
        onSelect && "hover:bg-panel/50",
        active && "bg-panel/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]",
        !onSelect && "cursor-default",
      )}
    >
      <div className="relative shrink-0">
        <Ring value={percent} color={color} size={52} />
        <span
          className={cn(
            "numeric absolute inset-0 flex items-center justify-center font-semibold tracking-tight text-ink",
            (card.decimals ?? 0) > 0 ? "text-[13px]" : "text-[15px]",
          )}
        >
          <AnimatedNumber value={card.value} decimals={card.decimals ?? 0} />
        </span>
      </div>
      <div className="min-w-0">
        <div className="text-[15px] font-semibold text-ink">{card.label}</div>
        <div className="hidden text-[13px] leading-snug text-muted sm:block">
          {card.value === null ? card.empty : card.caption}
        </div>
      </div>
    </button>
  );
};

/** The three scores side by side, in one pane. */
export const ScoreStrip = ({ children }: { children: React.ReactNode }) => (
  <Glass refract className="grid grid-cols-3 divide-x divide-line/40 p-1.5" data-testid="score-cards">
    {children}
  </Glass>
);
