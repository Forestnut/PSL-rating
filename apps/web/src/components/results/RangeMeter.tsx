import { motion } from "motion/react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { domainFor, scoreColor } from "@/components/ui/DataViz";
import type { ReferenceRange } from "@facelab/domain/metrics/reference";

/**
 * Where a value sits against its reference: a soft green band for "within reference", amber
 * shoulders either side, and a marker that glides to the value when the row appears.
 */
export const RangeMeter = ({
  value,
  reference,
  score,
  delay = 0,
}: {
  value: number | null;
  reference?: ReferenceRange;
  score: number | null;
  delay?: number;
}) => {
  const reduced = useReducedMotion();
  if (!reference) return <div className="h-2.5 rounded-full bg-line/60" aria-hidden />;
  const { lo, hi } = domainFor(reference);
  const pos = (v: number) => Math.max(0, Math.min(1, (v - lo) / (hi - lo))) * 100;
  let start = 0;
  let end = 100;
  if (reference.kind === "band") {
    start = pos(reference.min ?? lo);
    end = pos(reference.max ?? hi);
  } else if (reference.kind === "minimum") start = pos(reference.min ?? lo);
  else if (reference.kind === "maximum") end = pos(reference.max ?? hi);
  else if (reference.kind === "target") {
    start = pos(reference.min ?? reference.target ?? lo);
    end = pos(reference.max ?? reference.target ?? hi);
    if (end - start < 4) {
      const mid = (start + end) / 2;
      start = mid - 2;
      end = mid + 2;
    }
  }
  const shoulder = 16;
  const track = `linear-gradient(90deg,
    rgb(var(--bad) / 0.5) 0%,
    rgb(var(--warn) / 0.55) ${Math.max(0, start - shoulder)}%,
    rgb(var(--good) / 0.75) ${start}%,
    rgb(var(--good) / 0.75) ${end}%,
    rgb(var(--warn) / 0.55) ${Math.min(100, end + shoulder)}%,
    rgb(var(--bad) / 0.5) 100%)`;
  const marker = value === null ? null : pos(value);
  const mid = (start + end) / 2;
  return (
    <div className="relative h-2.5 w-full rounded-full" style={{ background: track }} aria-hidden>
      {marker !== null && (
        <motion.span
          className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_1px_4px_rgba(20,30,60,0.35)]"
          style={{ background: scoreColor(score) }}
          initial={reduced ? false : { left: `${mid}%`, opacity: 0 }}
          animate={{ left: `${marker}%`, opacity: 1 }}
          transition={{ type: "spring", stiffness: 160, damping: 20, delay }}
        />
      )}
    </div>
  );
};
