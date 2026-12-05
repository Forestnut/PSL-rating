import * as React from "react";
import { animate } from "motion/react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { motionReduced } from "@/lib/liquidGlass";

/** A number that counts up to its value when it appears and glides to a new one when it changes. */
export const AnimatedNumber = ({
  value,
  decimals = 0,
  duration = 0.9,
  className,
}: {
  value: number | null;
  decimals?: number;
  duration?: number;
  className?: string;
}) => {
  const ref = React.useRef<HTMLSpanElement>(null);
  const previous = React.useRef(0);
  const reduced = useReducedMotion();

  React.useEffect(() => {
    const node = ref.current;
    if (!node || value === null) return;
    const format = (n: number) => n.toFixed(decimals);
    if (reduced || motionReduced()) {
      node.textContent = format(value);
      previous.current = value;
      return;
    }
    const controls = animate(previous.current, value, {
      duration,
      ease: [0.2, 0.8, 0.2, 1],
      onUpdate: (latest) => {
        node.textContent = format(latest);
        previous.current = latest;
      },
    });
    return () => controls.stop();
  }, [value, decimals, duration, reduced]);

  if (value === null) return <span className={className}>—</span>;
  // The final value is in the markup, so a screen reader or a test reads it at once.
  return (
    <span ref={ref} className={className} aria-label={value.toFixed(decimals)}>
      {value.toFixed(decimals)}
    </span>
  );
};
