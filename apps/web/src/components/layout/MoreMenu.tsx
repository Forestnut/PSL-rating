import * as React from "react";
import { Link, useLocation } from "react-router";
import { AnimatePresence, motion } from "motion/react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { ChevronDown, ShieldCheck, X } from "lucide-react";
import { pickLocale, t, useLocale } from "@/lib/i18n";
import { useIsStaff } from "@/store/auth";
import { cn } from "@/lib/utils";
import {
  ADMIN_NAV_ITEM,
  ADVANCED_NAV,
  SECONDARY_QUICK_NAV,
  WORKSPACE_NAV,
  analysisNav,
  analysisSecondaryNav,
  isNavItemActive,
  localizedNavDescription,
  localizedNavLabel,
  type NavItem,
} from "./navigation";
import { NAV_ICONS } from "./navIcons";

const Row = ({ item, onNavigate, active }: { item: NavItem; onNavigate: () => void; active: boolean }) => {
  const locale = useLocale();
  const Icon = NAV_ICONS[item.icon] ?? NAV_ICONS.LayoutDashboard;
  return (
    <Link
      to={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "focusring tap-row flex items-center gap-3 rounded-xl px-3 py-2 text-sm transition-colors",
        active ? "bg-raised text-ink" : "text-muted hover:bg-raised/60 hover:text-ink",
      )}
    >
      <Icon className={cn("h-4 w-4 shrink-0", active ? "text-accent" : "text-faint")} strokeWidth={1.8} />
      <span className="min-w-0">
        <span className="block truncate font-medium">{localizedNavLabel(item.href, item.label, locale)}</span>
        <span className="block truncate text-xs text-faint">
          {localizedNavDescription(item.href, item.description, locale)}
        </span>
      </span>
    </Link>
  );
};

const Sections = ({ onNavigate, everything }: { onNavigate: () => void; everything: boolean }) => {
  const pathname = useLocation().pathname;
  const locale = useLocale();
  const isStaff = useIsStaff();
  const analysisId = pathname.match(/^\/analysis\/([^/]+)/)?.[1] ?? null;
  const primaryAnalysis = analysisId ? analysisNav(analysisId) : [];
  const secondaryAnalysis = analysisId ? analysisSecondaryNav(analysisId) : [];
  const allSiblings = [
    ...primaryAnalysis,
    ...secondaryAnalysis,
    ...WORKSPACE_NAV,
    ...SECONDARY_QUICK_NAV,
    ...ADVANCED_NAV,
    ADMIN_NAV_ITEM,
  ];

  const sections: { title: string; items: NavItem[] }[] = [];
  if (everything && analysisId) {
    sections.push({
      title: locale === "en" ? "This analysis" : t("nav.thisAnalysis", locale),
      items: primaryAnalysis,
    });
  }
  if (analysisId) {
    sections.push({
      title: locale === "en" ? "Tools" : t("nav.tools", locale),
      items: secondaryAnalysis,
    });
  }
  if (everything) {
    sections.push({
      title: locale === "en" ? "Places" : t("nav.places", locale),
      items: WORKSPACE_NAV,
    });
  }
  sections.push({
    title: locale === "en" ? "More tools" : t("nav.moreTools", locale),
    items: isStaff ? [...SECONDARY_QUICK_NAV, ADMIN_NAV_ITEM] : SECONDARY_QUICK_NAV,
  });

  const advancedActive = ADVANCED_NAV.some((item) => isNavItemActive(item, pathname, allSiblings));

  return (
    <div className="space-y-3">
      {sections.map((section) => (
        <div key={section.title}>
          <div className="px-3 pb-1 text-xs font-medium text-faint">{section.title}</div>
          {section.items.map((item) => (
            <Row
              key={item.href}
              item={item}
              onNavigate={onNavigate}
              active={isNavItemActive(item, pathname, allSiblings)}
            />
          ))}
        </div>
      ))}

      <details open={advancedActive} className="group border-t border-line/60 pt-2">
        <summary className="focusring flex cursor-pointer list-none items-center justify-between rounded-xl px-3 py-2 text-xs font-medium text-faint hover:bg-raised/50 hover:text-ink">
          <span>{pickLocale(locale, { en: "Advanced tools", pl: "Zaawansowane narzędzia" })}</span>
          <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <div className="mt-1 space-y-0.5">
          {ADVANCED_NAV.map((item) => (
            <Row
              key={item.href}
              item={item}
              onNavigate={onNavigate}
              active={isNavItemActive(item, pathname, allSiblings)}
            />
          ))}
        </div>
      </details>

      <div className="border-t border-line/60 px-2 pt-2">
        <div className="flex flex-wrap items-center gap-1 text-xs" data-testid="more-menu-legal-links">
          <Link
            to="/welcome"
            onClick={onNavigate}
            className="focusring tap-link rounded-lg px-2 py-1.5 font-medium text-muted transition-colors hover:bg-raised/70 hover:text-ink"
          >
            {pickLocale(locale, { en: "Landing", pl: "Strona główna" })}
          </Link>
          <Link
            to="/privacy"
            onClick={onNavigate}
            className="focusring tap-link rounded-lg px-2 py-1.5 font-medium text-muted transition-colors hover:bg-raised/70 hover:text-ink"
          >
            {pickLocale(locale, { en: "Privacy", pl: "Prywatność" })}
          </Link>
          <Link
            to="/terms"
            onClick={onNavigate}
            className="focusring tap-link rounded-lg px-2 py-1.5 font-medium text-muted transition-colors hover:bg-raised/70 hover:text-ink"
          >
            {pickLocale(locale, { en: "Terms", pl: "Regulamin" })}
          </Link>
        </div>
        <div className="flex items-start gap-2 px-1 pt-1.5 text-xs leading-relaxed text-faint">
          <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0 text-good" strokeWidth={1.8} />
          <span>
            {pickLocale(locale, {
              en: "Local-first: photos stay in this browser unless you opt into cloud sync.",
              pl: "Lokalnie najpierw: zdjęcia zostają w tej przeglądarce bez zgody na chmurę.",
            })}
          </span>
        </div>
      </div>
    </div>
  );
};

/**
 * Clean secondary navigation menu. On desktop a crisp popover; on mobile a bottom sheet.
 * Power-user workbench screens live inside a collapsible Advanced section.
 */
export const MoreMenu = ({
  variant,
  open,
  onClose,
}: {
  variant: "popover" | "sheet";
  open: boolean;
  onClose: () => void;
}) => {
  const reduced = useReducedMotion();
  const locale = useLocale();
  const ref = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const key = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    const outside = (event: MouseEvent) => {
      if (variant === "popover" && ref.current && !ref.current.contains(event.target as Node)) {
        if (!(event.target as HTMLElement).closest("[aria-haspopup='menu']")) onClose();
      }
    };
    document.addEventListener("keydown", key);
    document.addEventListener("mousedown", outside);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("mousedown", outside);
    };
  }, [open, onClose, variant]);

  React.useEffect(() => {
    if (!open || variant !== "sheet") return;
    const previous = document.activeElement as HTMLElement | null;
    const container = ref.current;
    container?.querySelector<HTMLElement>("a, button")?.focus({ preventScroll: true });
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || !container) return;
      const items = [...container.querySelectorAll<HTMLElement>("a[href], button:not([disabled])")];
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", trap, true);
    return () => {
      document.removeEventListener("keydown", trap, true);
      previous?.focus?.({ preventScroll: true });
    };
  }, [open, variant]);

  if (variant === "popover") {
    return (
      <AnimatePresence>
        {open && (
          <motion.div
            ref={ref}
            role="menu"
            aria-label={locale === "en" ? "More" : t("nav.more", locale)}
            initial={reduced ? false : { opacity: 0, y: -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.97 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            className="absolute right-0 top-11 z-40 w-[19rem] origin-top-right"
          >
            <div className="no-scrollbar max-h-[75vh] overflow-y-auto rounded-2xl border border-line bg-panel p-2 shadow-pop">
              <Sections onNavigate={onClose} everything={false} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    );
  }

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" data-testid="navigation-drawer">
          <motion.div
            className="absolute inset-0 bg-black/50"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            aria-hidden
          />
          <motion.div
            ref={ref}
            role="dialog"
            aria-modal="true"
            aria-label={pickLocale(locale, { en: "Navigation", pl: "Nawigacja" })}
            id="mobile-navigation"
            initial={reduced ? false : { y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", stiffness: 380, damping: 38 }}
            className="absolute inset-x-0 bottom-0 max-h-[85svh] overflow-y-auto"
          >
            <div className="rounded-t-3xl border-t border-line bg-panel p-3 pb-6 shadow-pop">
              <div className="mb-2 flex items-center justify-between px-3">
                <span className="text-md font-semibold text-ink">Menu</span>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={pickLocale(locale, { en: "Close navigation", pl: "Zamknij nawigację" })}
                  className="focusring flex h-9 w-9 items-center justify-center rounded-full bg-raised text-muted hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <Sections onNavigate={onClose} everything />
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
