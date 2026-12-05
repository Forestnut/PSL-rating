import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * One page frame.
 *
 * The screens had drifted to four content widths (1180, 1240, 1100, 1000 px) and three padding sets,
 * which showed up as the layout shifting between tabs. `width` keeps the two deliberate exceptions
 * (a report reads better narrower; a form is narrower than a dashboard) and everything else shares
 * the default. Padding is the same everywhere.
 */
export const Page = ({
  children,
  width = "wide",
  className,
  ...rest
}: React.HTMLAttributes<HTMLDivElement> & { width?: "wide" | "form" | "report" }) => (
  <div
    className={cn(
      "mx-auto flex min-w-0 flex-col gap-4 p-4 pt-8 lg:gap-5 lg:p-6 lg:pt-10",
      width === "wide" && "max-w-[1240px]",
      width === "form" && "max-w-[1120px]",
      width === "report" && "max-w-[1000px]",
      className,
    )}
    {...rest}
  >
    {children}
  </div>
);
