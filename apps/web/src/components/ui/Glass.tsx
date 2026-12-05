import * as React from "react";
import { motion } from "motion/react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { cn } from "@/lib/utils";

/**
 * A pane of liquid glass (see styles/glass.css). With `interactive` it lifts on hover, presses in on
 * click, and its highlight follows the pointer.
 */
export const Glass = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & { interactive?: boolean; refract?: boolean; pill?: boolean }
>(({ className, interactive, refract, pill, children, onPointerMove, ...rest }, ref) => {
  const reduced = useReducedMotion();
  const handleMove = (event: React.PointerEvent<HTMLDivElement>) => {
    onPointerMove?.(event);
    if (!interactive) return;
    const box = event.currentTarget.getBoundingClientRect();
    event.currentTarget.style.setProperty("--mx", `${event.clientX - box.left}px`);
    event.currentTarget.style.setProperty("--my", `${event.clientY - box.top}px`);
  };
  const Component = motion.div as React.ElementType;
  return (
    <Component
      ref={ref}
      data-interactive={interactive ? "true" : undefined}
      onPointerMove={handleMove}
      whileHover={interactive && !reduced ? { y: -2 } : undefined}
      whileTap={interactive && !reduced ? { scale: 0.985 } : undefined}
      transition={{ type: "spring", stiffness: 420, damping: 30 }}
      className={cn("lg", refract && "lg-refract", pill ? "lg-pill" : "rounded-2xl", className)}
      {...rest}
    >
      {children}
    </Component>
  );
});
Glass.displayName = "Glass";

/** The SVG filter `.lg-refract` points at. Rendered once, near the root. */
export const LiquidGlassDefs = () => (
  <svg width="0" height="0" aria-hidden className="pointer-events-none absolute">
    <defs>
      <filter id="lg-refraction" x="-5%" y="-5%" width="110%" height="110%" colorInterpolationFilters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency="0.012 0.02" numOctaves="2" seed="7" result="noise" />
        <feDisplacementMap in="SourceGraphic" in2="noise" scale="14" xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </defs>
  </svg>
);

export const AmbientBackdrop = () => (
  <div className="ambient" aria-hidden>
    <i />
    <i />
    <i />
  </div>
);
