import * as React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A collapsed block for the technical part of a screen. The content stays in the DOM (a native
 * `<details>`), so find-in-page, print and tests still reach it; it is simply folded away until the
 * person asks for it.
 */
export const AdvancedSection = ({
  title,
  hint,
  defaultOpen = false,
  className,
  children,
  testId,
}: {
  title: string;
  hint?: string;
  defaultOpen?: boolean;
  className?: string;
  children: React.ReactNode;
  testId?: string;
}) => (
  <details
    open={defaultOpen}
    data-testid={testId}
    className={cn("group rounded-2xl border border-line/70 bg-panel/50", className)}
  >
    <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-2xl px-4 py-2.5 text-sm font-medium text-ink [&::-webkit-details-marker]:hidden">
      <ChevronDown className="h-4 w-4 shrink-0 text-faint transition-transform group-open:rotate-180" aria-hidden />
      <span>{title}</span>
      {hint && <span className="ml-1 hidden text-xs font-normal text-faint sm:inline">{hint}</span>}
    </summary>
    <div className="space-y-4 border-t border-line/60 p-4">{children}</div>
  </details>
);
