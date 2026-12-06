import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * What a Field tells the control inside it: the id its label points to and the ids of its hint and
 * error. A control that takes no id of its own picks them up, so a label is always connected to its
 * field without every page having to pair `htmlFor` with `id` by hand.
 */
const FieldContext = React.createContext<{ id: string; describedBy?: string; invalid: boolean } | null>(null);

type FieldAttributes = {
  id?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: React.AriaAttributes["aria-invalid"];
};

const useFieldProps = (own: FieldAttributes) => {
  const field = React.useContext(FieldContext);
  if (!field) return own;
  return {
    id: own.id ?? field.id,
    "aria-describedby": own["aria-describedby"] ?? field.describedBy,
    "aria-invalid": own["aria-invalid"] ?? (field.invalid ? true : undefined),
  };
};

export const Field = ({
  label,
  hint,
  error,
  htmlFor,
  children,
  className,
}: {
  label?: React.ReactNode;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  htmlFor?: string;
  children: React.ReactNode;
  className?: string;
}) => {
  const generated = React.useId();
  const id = htmlFor ?? generated;
  const noteId = `${id}-note`;
  const note = error || hint;
  return (
    <FieldContext.Provider value={{ id, describedBy: note ? noteId : undefined, invalid: Boolean(error) }}>
      <div className={cn("flex flex-col gap-1.5", className)}>
        {label && (
          <label htmlFor={id} className="micro-label">
            {label}
          </label>
        )}
        {children}
        {error ? (
          <p id={noteId} role="alert" className="text-sm leading-snug text-bad">
            {error}
          </p>
        ) : hint ? (
          <p id={noteId} className="text-sm leading-snug text-faint">
            {hint}
          </p>
        ) : null}
      </div>
    </FieldContext.Provider>
  );
};

const CONTROL_BASE =
  "w-full rounded-md border border-line bg-canvas/80 px-2.5 text-md text-ink placeholder:text-faint transition-colors hover:border-faint/50 focus:border-accent/60 focus:outline-none focus:ring-1 focus:ring-accent/30 disabled:text-muted";

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...props },
  ref,
) {
  return <input ref={ref} className={cn(CONTROL_BASE, "h-8", className)} {...props} {...useFieldProps(props)} />;
});

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...props }, ref) {
    return (
      <textarea
        ref={ref}
        className={cn(CONTROL_BASE, "min-h-[72px] resize-y py-2 leading-relaxed", className)}
        {...props}
        {...useFieldProps(props)}
      />
    );
  },
);

/**
 * A field for one line of text that wraps instead of scrolling: it is as tall as its text.
 *
 * A single-line input shows as much of its value as fits and hides the rest behind the caret. For a
 * name that is a title — on a phone, a third of it — that means it cannot be read where it stands.
 * The caller decides what Enter does; a line break typed or pasted is the caller's to refuse.
 * Unstyled apart from what the growing needs.
 */
export const GrowingField = ({
  className,
  value,
  ...props
}: Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "rows">) => {
  const ref = React.useRef<HTMLTextAreaElement | null>(null);
  const fit = React.useCallback(() => {
    const field = ref.current;
    if (!field) return;
    field.style.height = "auto";
    // `scrollHeight` leaves the borders out; the height is set on the border box.
    field.style.height = `${field.scrollHeight + (field.offsetHeight - field.clientHeight)}px`;
  }, []);
  React.useLayoutEffect(fit, [fit, value]);
  React.useEffect(() => {
    const field = ref.current;
    if (!field) return;
    // The text wraps differently when the field gets another width, and when the web font arrives.
    void document.fonts?.ready.then(fit);
    if (typeof ResizeObserver === "undefined") return;
    let width = field.clientWidth;
    const observer = new ResizeObserver(() => {
      if (field.clientWidth === width) return; // its own change of height
      width = field.clientWidth;
      fit();
    });
    observer.observe(field);
    return () => observer.disconnect();
  }, [fit]);
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      className={cn("block resize-none overflow-hidden", className)}
      {...props}
    />
  );
};

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className, children, ...props }, ref) {
    return (
      <span className="relative block">
        <select
          ref={ref}
          className={cn(CONTROL_BASE, "h-8 appearance-none pr-7", className)}
          {...props}
          {...useFieldProps(props)}
        >
          {children}
        </select>
        <span aria-hidden className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-2xs text-faint">
          ▼
        </span>
      </span>
    );
  },
);

export const Switch = ({
  checked,
  onChange,
  label,
  description,
  disabled,
  id,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: React.ReactNode;
  description?: React.ReactNode;
  disabled?: boolean;
  id?: string;
}) => (
  <div className="flex items-start justify-between gap-4">
    <div className="min-w-0">
      <label htmlFor={id} className={cn("block text-md text-ink", disabled && "opacity-60")}>
        {label}
      </label>
      {description && <p className="mt-0.5 text-sm leading-snug text-faint">{description}</p>}
    </div>
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={typeof label === "string" ? label : "Toggle"}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition-colors focusring",
        checked ? "border-accent/50 bg-accent/30" : "border-line bg-raised",
        disabled && "cursor-not-allowed",
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 h-3.5 w-3.5 rounded-full transition-transform",
          checked ? "left-0.5 translate-x-4 bg-accent" : "left-0.5 bg-faint",
        )}
      />
    </button>
  </div>
);

export const Checkbox = ({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: React.ReactNode;
  description?: React.ReactNode;
  disabled?: boolean;
}) => (
  <label className={cn("flex cursor-pointer items-start gap-2.5", disabled && "cursor-not-allowed opacity-60")}>
    <input
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={(event) => onChange(event.target.checked)}
      className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[rgb(var(--accent))]"
    />
    <span className="min-w-0">
      <span className="block text-md leading-tight text-ink">{label}</span>
      {description && <span className="mt-0.5 block text-sm leading-snug text-faint">{description}</span>}
    </span>
  </label>
);

export const Slider = ({
  value,
  min = 0,
  max = 100,
  step = 1,
  onChange,
  label,
  valueLabel,
  marks,
  disabled,
}: {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (value: number) => void;
  label?: React.ReactNode;
  valueLabel?: React.ReactNode;
  marks?: { value: number; label: string }[];
  disabled?: boolean;
}) => (
  <div className="flex flex-col gap-1.5">
    {(label || valueLabel) && (
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted">{label}</span>
        <span className="numeric text-ink">{valueLabel ?? value}</span>
      </div>
    )}
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(Number(event.target.value))}
      className="w-full"
      aria-label={typeof label === "string" ? label : "Value"}
    />
    {marks && (
      <div className="flex justify-between text-xs text-faint">
        {marks.map((mark) => (
          <span key={mark.value}>{mark.label}</span>
        ))}
      </div>
    )}
  </div>
);

export interface SegmentOption<T extends string> {
  value: T;
  label: React.ReactNode;
  hint?: string;
}

export const SegmentedControl = <T extends string>({
  value,
  options,
  onChange,
  size = "md",
  fullWidth,
  wrap,
  className,
}: {
  value: T;
  options: readonly SegmentOption<T>[];
  onChange: (value: T) => void;
  size?: "sm" | "md";
  fullWidth?: boolean;
  /** Options go onto further rows when one row is too narrow for them, instead of being cut off. */
  wrap?: boolean;
  className?: string;
}) => (
  <div
    role="tablist"
    className={cn(
      "inline-flex items-center gap-0.5 rounded-md border border-line bg-canvas/60 p-0.5",
      fullWidth && "flex w-full",
      wrap && "max-w-full flex-wrap",
      className,
    )}
  >
    {options.map((option) => {
      const active = option.value === value;
      return (
        <button
          key={option.value}
          role="tab"
          aria-selected={active}
          title={option.hint}
          onClick={() => onChange(option.value)}
          className={cn(
            "rounded px-2.5 font-medium transition-colors focusring",
            size === "sm" ? "h-6 text-sm" : "h-7 text-base",
            fullWidth && "flex-1",
            wrap && "flex-auto whitespace-nowrap",
            active ? "bg-raised text-ink shadow-sm" : "text-faint hover:text-muted",
          )}
        >
          {option.label}
        </button>
      );
    })}
  </div>
);

export const NumberInput = ({
  value,
  onChange,
  min,
  max,
  step,
  suffix,
  className,
  ariaLabel,
}: {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  className?: string;
  ariaLabel?: string;
}) => (
  <div className={cn("relative", className)}>
    <input
      type="number"
      value={Number.isFinite(value) ? value : ""}
      min={min}
      max={max}
      step={step}
      aria-label={ariaLabel}
      onChange={(event) => {
        const next = Number(event.target.value);
        if (Number.isFinite(next)) onChange(next);
      }}
      className={cn(CONTROL_BASE, "numeric h-8", suffix && "pr-8")}
    />
    {suffix && (
      <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-faint">{suffix}</span>
    )}
  </div>
);

export const SearchInput = ({
  value,
  onChange,
  placeholder = "Search…",
  className,
  onSubmit,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  onSubmit?: () => void;
}) => (
  <div className={cn("relative", className)}>
    <span aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-base text-faint">
      ⌕
    </span>
    <input
      value={value}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") onSubmit?.();
      }}
      className={cn(CONTROL_BASE, "h-8 pl-7")}
      aria-label={placeholder}
    />
  </div>
);
