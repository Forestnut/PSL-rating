import { Link, useLocation } from "react-router";
import { LayoutGroup, motion } from "motion/react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { Menu } from "lucide-react";
import { Glass } from "@/components/ui/Glass";
import { cn } from "@/lib/utils";
import { WORKSPACE_NAV, analysisNav } from "./navigation";
import { NAV_ICONS } from "./navIcons";

/** Phones: the places that matter, under the thumb. The rest is in the menu. */
export const BottomNav = ({ onMore, moreOpen }: { onMore: () => void; moreOpen: boolean }) => {
  const pathname = useLocation().pathname;
  const reduced = useReducedMotion();
  const analysisId = pathname.match(/^\/analysis\/([^/]+)/)?.[1] ?? null;
  const items = analysisId
    ? analysisNav(analysisId).filter((i) => ["Results", "Landmarks", "Features", "Scoring"].includes(i.label))
    : WORKSPACE_NAV;

  return (
    <nav
      aria-label="Main"
      className="no-print fixed inset-x-3 bottom-3 z-30 lg:hidden"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <Glass pill className="flex items-center justify-between p-1.5">
        <LayoutGroup id="bottom-nav">
          {items.map((item) => {
            const Icon = NAV_ICONS[item.icon] ?? NAV_ICONS.LayoutDashboard;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                to={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "focusring relative flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-full px-1 py-1.5 text-2xs font-medium",
                  active ? "text-ink" : "text-muted",
                )}
              >
                {active && (
                  <motion.span
                    layoutId="bottom-pill"
                    className="absolute inset-0 rounded-full bg-panel shadow-[0_4px_14px_-6px_rgba(28,40,74,0.4),inset_0_1px_0_rgba(255,255,255,0.95)]"
                    transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 460, damping: 36 }}
                  />
                )}
                <Icon className="relative h-[18px] w-[18px]" strokeWidth={1.8} />
                <span className="relative max-w-full truncate">{item.label}</span>
              </Link>
            );
          })}
        </LayoutGroup>
        <button
          type="button"
          onClick={onMore}
          data-testid="open-navigation"
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          aria-controls="mobile-navigation"
          className="focusring flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-full px-1 py-1.5 text-2xs font-medium text-muted"
        >
          <Menu className="h-[18px] w-[18px]" strokeWidth={1.8} />
          <span>More</span>
        </button>
      </Glass>
    </nav>
  );
};
