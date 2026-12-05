import { motion, useReducedMotion } from "motion/react";
import { Glass } from "@/components/ui/Glass";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { scoreColor } from "@/components/ui/DataViz";
import { cn } from "@/lib/utils";

const Ring = ({ value, color, size = 64 }: { value: number | null; color: string; size?: number }) => {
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

export const ScoreCard = ({
  card,
  active,
  onSelect,
  primary,
}: {
  card: ScoreCardData;
  active?: boolean;
  onSelect?: () => void;
  primary?: boolean;
}) => {
  const percent = card.percent !== undefined ? card.percent : card.value;
  const color = scoreColor(percent);
  return (
    <Glass
      interactive={!!onSelect}
      refract
      className={cn("p-4", active && "ring-2 ring-accent/50", primary && "sm:col-span-1")}
    >
      <button
        type="button"
        onClick={onSelect}
        disabled={!onSelect}
        aria-pressed={onSelect ? !!active : undefined}
        className="focusring flex w-full items-center gap-4 rounded-xl text-left disabled:cursor-default"
        style={{ color: "inherit" }}
      >
        <div className="relative shrink-0">
          <Ring value={percent} color={color} size={primary ? 76 : 64} />
          <span
            className={cn(
              "numeric absolute inset-0 flex items-center justify-center font-semibold text-ink",
              primary ? "text-lg" : "text-md",
            )}
          >
            <AnimatedNumber value={card.value} decimals={card.decimals ?? 0} />
          </span>
        </div>
        <div className="min-w-0">
          <div className="text-md font-medium text-ink">{card.label}</div>
          <div className="mt-0.5 text-sm leading-snug text-muted">
            {card.value === null ? card.empty : card.caption}
          </div>
        </div>
      </button>
    </Glass>
  );
};
