import { Link, useLocation } from "react-router";
import { LayoutGroup, motion } from "motion/react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { Menu } from "lucide-react";
import { pickLocale, t, useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { WORKSPACE_NAV, analysisNav, analysisSecondaryNav, isNavItemActive, localizedNavLabel } from "./navigation";
import { NAV_ICONS } from "./navIcons";

const MOBILE_SHORT_LABELS: Record<string, { en: string; pl: string }> = {
  "/community": { en: "Feed", pl: "Feed" },
};

/** Phones: 5 thumb-reachable slots — Home, Scan, AI, Feed + Profile (or 4 analysis steps + More). */
export const BottomNav = ({ onMore, moreOpen }: { onMore: () => void; moreOpen: boolean }) => {
  const pathname = useLocation().pathname;
  const reduced = useReducedMotion();
  const locale = useLocale();
  const analysisId = pathname.match(/^\/analysis\/([^/]+)/)?.[1] ?? null;
  const primary = analysisId ? analysisNav(analysisId) : [];
  const items = analysisId
    ? primary.filter((i) => ["Results", "Landmarks", "Features", "Plan"].includes(i.label))
    : WORKSPACE_NAV;
  const siblings = analysisId ? [...primary, ...analysisSecondaryNav(analysisId)] : WORKSPACE_NAV;
  const anyBottomActive = items.some((item) => isNavItemActive(item, pathname, siblings));
  const moreActive = moreOpen || !anyBottomActive;
  const showMore = Boolean(analysisId);

  return (
    <nav
      aria-label={pickLocale(locale, { en: "Main", pl: "Nawigacja główna" })}
      className="no-print pointer-events-none fixed inset-x-0 bottom-0 z-30 px-2.5 lg:hidden"
      style={{ paddingBottom: "max(0.5rem, env(safe-area-inset-bottom))" }}
    >
      <div className="pointer-events-auto mx-auto flex max-w-md items-center justify-between rounded-[26px] border border-white/60 bg-panel/75 px-1 py-1.5 shadow-[0_8px_30px_rgba(15,23,42,0.12)] backdrop-blur-2xl">
        <LayoutGroup id="bottom-nav">
          {items.map((item) => {
            const Icon = NAV_ICONS[item.icon] ?? NAV_ICONS.LayoutDashboard;
            const active = isNavItemActive(item, pathname, siblings);
            const shortOverride = MOBILE_SHORT_LABELS[item.href];
            const label = shortOverride
              ? pickLocale(locale, shortOverride)
              : localizedNavLabel(item.href, item.label, locale);
            return (
              <Link
                key={item.href}
                to={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "focusring relative flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-xl px-0.5 py-1.5 text-[11px] font-medium leading-tight transition-colors",
                  active ? "text-ink" : "text-muted",
                )}
              >
                {active && (
                  <motion.span
                    layoutId="bottom-pill"
                    className="absolute inset-x-1 inset-y-0 rounded-[20px] bg-accent/10"
                    transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 460, damping: 36 }}
                  />
                )}
                <Icon className={cn("relative h-[19px] w-[19px]", active && "text-accent")} strokeWidth={1.8} />
                <span className="relative max-w-full truncate">{label}</span>
              </Link>
            );
          })}
        </LayoutGroup>
        {showMore && (
          <button
            type="button"
            onClick={onMore}
            data-testid="open-navigation"
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            aria-controls="mobile-navigation"
            className={cn(
              "focusring relative flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-xl px-1 py-1.5 text-2xs font-medium transition-colors",
              moreActive ? "text-ink" : "text-muted",
            )}
          >
            <span className="relative">
              <Menu className={cn("h-[19px] w-[19px]", moreActive && "text-accent")} strokeWidth={1.8} />
              {!anyBottomActive && (
                <span className="absolute -right-1 -top-0.5 h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />
              )}
            </span>
            <span>{locale === "en" ? "More" : t("nav.more", locale)}</span>
          </button>
        )}
      </div>
    </nav>
  );
};
