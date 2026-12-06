import * as React from "react";
import { cn } from "@/lib/utils";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "outline";
type Size = "xs" | "sm" | "md" | "lg";

/**
 * Disabled is shown with a colour, not with `opacity`: halving a label took it to about 2.6:1, well
 * under AA, in the state where knowing *what* is unavailable matters most. Each variant has a
 * disabled pair chosen to stay above 4.5:1 on every surface.
 */
const VARIANTS: Record<Variant, string> = {
  primary: "bg-ink text-canvas hover:bg-ink/85 disabled:bg-raised disabled:text-muted border border-transparent",
  secondary:
    "bg-raised text-ink border border-line hover:border-faint/60 hover:bg-raised/80 disabled:border-line disabled:text-muted",
  ghost:
    "bg-transparent text-muted hover:bg-raised/70 hover:text-ink border border-transparent disabled:text-faint disabled:hover:bg-transparent",
  danger:
    "bg-bad/15 text-bad border border-bad/30 hover:bg-bad/25 disabled:bg-raised disabled:text-muted disabled:border-line",
  outline:
    "bg-transparent text-ink border border-line hover:border-faint/70 hover:bg-raised/50 disabled:text-muted disabled:hover:bg-transparent",
};

const SIZES: Record<Size, string> = {
  xs: "h-6 px-2 text-sm gap-1 rounded-lg",
  sm: "h-8 px-3 text-base gap-1.5 rounded-lg",
  md: "h-9 px-3.5 text-md gap-2 rounded-lg",
  lg: "h-11 px-5 text-md gap-2 rounded-xl",
};

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  leadingIcon?: React.ReactNode;
  trailingIcon?: React.ReactNode;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant = "secondary", size = "md", loading, leadingIcon, trailingIcon, children, disabled, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        "inline-flex select-none items-center justify-center whitespace-nowrap font-medium transition-[background-color,border-color,color,transform] duration-150 focusring enabled:active:scale-[0.97] motion-reduce:transition-colors motion-reduce:enabled:active:scale-100",
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...props}
    >
      {loading ? (
        <span className="h-3 w-3 animate-spin rounded-full border border-current border-t-transparent" aria-hidden />
      ) : (
        leadingIcon
      )}
      {children}
      {trailingIcon}
    </button>
  );
});

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  variant?: Variant;
  size?: Size;
  active?: boolean;
}

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { className, label, variant = "ghost", size = "sm", active, children, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex items-center justify-center transition-colors focusring",
        VARIANTS[variant],
        SIZES[size],
        active && "border-accent/40 bg-accent/10 text-accent",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
});
