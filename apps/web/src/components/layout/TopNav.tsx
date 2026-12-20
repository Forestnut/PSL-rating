import * as React from "react";
import { Link, useLocation } from "react-router";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { ChevronDown, Command, Globe, MoreHorizontal, ScanFace, Search } from "lucide-react";
import { StatusDot } from "@/components/ui/Indicators";
import { pickLocale, t, useLocale, useLocaleStore } from "@/lib/i18n";
import { useAnalysisStore } from "@/store/analysis";
import { useUIStore } from "@/store/ui";
import { cn } from "@/lib/utils";
import { BrandMark } from "./BrandMark";
import { AnalysisSwitcher } from "./AnalysisSwitcher";
import { MoreMenu } from "./MoreMenu";
import { NAV_ICONS } from "./navIcons";
import {
  WORKSPACE_NAV,
  analysisNav,
  analysisSecondaryNav,
  isNavItemActive,
  localizedNavDescription,
  localizedNavLabel,
  type NavItem,
} from "./navigation";

const chip =
  "focusring flex h-9 items-center rounded-full border border-line/80 bg-panel text-muted transition-colors hover:border-line hover:bg-raised hover:text-ink";

const activePillClass = "absolute inset-0 rounded-full bg-raised border border-line/80 shadow-sm";

export const TabPills = ({
  items,
  label,
  group,
  related = [],
}: {
  items: NavItem[];
  label: string;
  group: string;
  related?: NavItem[];
}) => {
  const pathname = useLocation().pathname;
  const reduced = useReducedMotion();
  const locale = useLocale();
  const siblings = React.useMemo(() => [...items, ...related], [items, related]);
  const ariaLabel =
    locale === "en"
      ? label
      : label === "Places"
        ? t("nav.places", locale)
        : label === "Analysis steps"
          ? "Etapy analizy"
          : label;

  return (
    <LayoutGroup id={group}>
      <nav aria-label={ariaLabel} className="no-scrollbar flex min-w-0 items-center gap-1 overflow-x-auto">
        {items.map((item) => {
          const active = isNavItemActive(item, pathname, siblings);
          return (
            <Link
              key={item.href}
              to={item.href}
              title={localizedNavDescription(item.href, item.description, locale)}
              aria-current={active ? "page" : undefined}
              className={cn(
                "focusring relative shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors",
                active ? "text-ink" : "text-muted hover:text-ink",
              )}
            >
              {active && (
                <motion.span
                  layoutId={`nav-pill-${group}`}
                  className={activePillClass}
                  transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 460, damping: 36 }}
                />
              )}
              <span className="relative">{localizedNavLabel(item.href, item.label, locale)}</span>
            </Link>
          );
        })}
      </nav>
    </LayoutGroup>
  );
};

const AnalysisToolsMenu = ({
  analysisId,
  open,
  onToggle,
  onClose,
}: {
  analysisId: string;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
}) => {
  const pathname = useLocation().pathname;
  const reduced = useReducedMotion();
  const locale = useLocale();
  const ref = React.useRef<HTMLDivElement>(null);
  const items = React.useMemo(() => analysisSecondaryNav(analysisId), [analysisId]);
  const allItems = React.useMemo(() => [...analysisNav(analysisId), ...items], [analysisId, items]);
  const activeItem = items.find((item) => isNavItemActive(item, pathname, allItems)) ?? null;
  const toolsLabel = locale === "en" ? "Tools" : t("nav.tools", locale);
  const activeLabel = activeItem ? localizedNavLabel(activeItem.href, activeItem.label, locale) : null;

  React.useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const onOutside = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onClose();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onOutside);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onOutside);
    };
  }, [open, onClose]);

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={onToggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={activeLabel ? `${toolsLabel}: ${activeLabel}` : toolsLabel}
        data-active={activeItem ? "true" : undefined}
        data-testid="analysis-tools-trigger"
        className={cn(
          "focusring relative flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors",
          activeItem ? "text-ink" : "text-muted hover:text-ink",
        )}
      >
        {activeItem && <span className={activePillClass} aria-hidden />}
        <span className="relative flex items-center gap-1.5">
          <span>{toolsLabel}</span>
          {activeItem && <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />}
          <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} strokeWidth={2} />
        </span>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            aria-label={toolsLabel}
            initial={reduced ? false : { opacity: 0, y: -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.97 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            className="absolute right-0 top-11 z-40 w-[18.5rem] origin-top-right"
          >
            <div className="rounded-2xl border border-line bg-panel p-2 shadow-pop">
              <div className="px-3 pb-1 text-xs font-medium text-faint">{toolsLabel}</div>
              {items.map((item) => {
                const Icon = NAV_ICONS[item.icon] ?? NAV_ICONS.LayoutDashboard;
                const active = isNavItemActive(item, pathname, allItems);
                return (
                  <Link
                    key={item.href}
                    to={item.href}
                    role="menuitem"
                    onClick={onClose}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "focusring tap-row flex items-center gap-3 rounded-xl px-3 py-2 text-sm transition-colors",
                      active ? "bg-raised text-ink" : "text-muted hover:bg-raised/60 hover:text-ink",
                    )}
                  >
                    <Icon className={cn("h-4 w-4 shrink-0", active ? "text-accent" : "text-faint")} strokeWidth={1.8} />
                    <span className="min-w-0">
                      <span className="block truncate font-medium">
                        {localizedNavLabel(item.href, item.label, locale)}
                      </span>
                      <span className="block truncate text-xs text-faint">
                        {localizedNavDescription(item.href, item.description, locale)}
                      </span>
                    </span>
                  </Link>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

const SaveStatus = () => {
  const locale = useLocale();
  const active = useAnalysisStore((s) => s.active);
  const dirty = useAnalysisStore((s) => s.dirty);
  const saveError = useAnalysisStore((s) => s.saveError);
  const conflict = useAnalysisStore((s) => s.conflicts.length > 0);
  const state = conflict ? "conflict" : saveError ? "error" : dirty ? "saving" : active ? "saved" : "idle";
  const text =
    locale === "en"
      ? conflict
        ? "Not saved · conflict"
        : saveError
          ? "Not saved"
          : dirty
            ? "Saving"
            : active
              ? "Saved locally"
              : "Idle"
      : conflict
        ? t("nav.conflict", locale)
        : saveError
          ? t("nav.notSaved", locale)
          : dirty
            ? t("nav.saving", locale)
            : active
              ? t("nav.savedLocally", locale)
              : t("nav.idle", locale);
  const shortText =
    locale === "en"
      ? conflict
        ? "Conflict"
        : saveError
          ? "Not saved"
          : dirty
            ? "Saving"
            : ""
      : conflict
        ? t("nav.conflict", locale)
        : saveError
          ? t("nav.notSaved", locale)
          : dirty
            ? t("nav.saving", locale)
            : "";

  return (
    <div
      className="flex shrink-0 items-center gap-1.5 text-xs text-muted"
      data-testid="save-status"
      data-state={state}
      data-analysis-id={active?.id ?? ""}
      role="status"
      aria-label={text}
      title={
        conflict
          ? pickLocale(locale, {
              en: "A change made here is not saved: another tab changed the same analysis. Choose which version to keep in the notice below.",
              pl: "Zmiana nie została zapisana: inna karta zmieniła tę samą analizę. Wybierz wersję w komunikacie poniżej.",
            })
          : saveError
            ? pickLocale(locale, {
                en: `The last save failed: ${saveError}. It is retried with the next change, or press Save.`,
                pl: `Ostatni zapis nie powiódł się: ${saveError}. Ponowimy przy kolejnej zmianie lub kliknij Zapisz.`,
              })
            : undefined
      }
    >
      <StatusDot tone={conflict || saveError ? "bad" : dirty ? "warn" : active ? "good" : "neutral"} />
      <span className={cn(state === "saved" || state === "idle" ? "hidden 2xl:inline" : "hidden sm:inline")}>
        {text}
      </span>
      <span className="sm:hidden" data-testid="save-status-short">
        {shortText}
      </span>
    </div>
  );
};

/**
 * Full-width sticky frosted top header with zero top gap so scrolled content never peeks behind it.
 * Outside an analysis it shows the 5 primary destinations; inside an analysis a clean secondary bar
 * holds the analysis switcher, the 5 analysis tabs, and the Tools menu so labels never truncate.
 */
export const TopNav = () => {
  const pathname = useLocation().pathname;
  const locale = useLocale();
  const toggleLocale = useLocaleStore((s) => s.toggleLocale);
  const analysisId = pathname.match(/^\/analysis\/([^/]+)/)?.[1] ?? null;
  const active = useAnalysisStore((s) => s.active);
  const setPaletteOpen = useUIStore((s) => s.setPaletteOpen);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [toolsOpen, setToolsOpen] = React.useState(false);

  React.useEffect(() => {
    useLocaleStore.getState().hydrate();
  }, []);

  React.useEffect(() => {
    setMenuOpen(false);
    setToolsOpen(false);
  }, [pathname]);

  const primaryItems = React.useMemo(() => (analysisId ? analysisNav(analysisId) : []), [analysisId]);
  const secondaryItems = React.useMemo(() => (analysisId ? analysisSecondaryNav(analysisId) : []), [analysisId]);
  const isOnNew = pathname === "/new";

  return (
    <header className="no-print sticky top-0 z-30 border-b border-line/80 bg-canvas/85 backdrop-blur-xl">
      <div className="mx-auto flex h-14 max-w-[1240px] items-center gap-3 px-4 lg:px-6">
        <Link to="/" className="focusring flex shrink-0 items-center gap-2 rounded-full" aria-label="FaceLab home">
          <BrandMark className="h-6 w-6" />
          <span className="text-sm font-semibold tracking-[0.16em] text-ink">FACELAB</span>
        </Link>

        <div className="hidden min-w-0 flex-1 items-center justify-center lg:flex">
          <TabPills items={WORKSPACE_NAV} label="Places" group="places-tabs" />
        </div>

        <div className="min-w-0 flex-1 lg:hidden">
          {analysisId && active?.id === analysisId && (
            <span className="block truncate text-sm font-medium text-ink" title={active.name}>
              {active.name}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <SaveStatus />
          <button
            type="button"
            onClick={toggleLocale}
            data-testid="locale-toggle"
            aria-label="Switch language"
            title={pickLocale(locale, { en: "Switch to Polish (PL)", pl: "Przełącz na angielski (EN)" })}
            className={chip + " gap-1.5 px-2.5 text-xs font-semibold tracking-wider text-ink"}
          >
            <Globe className="h-3.5 w-3.5 text-accent" aria-hidden />
            <span>{locale.toUpperCase()}</span>
          </button>
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            aria-label={locale === "en" ? "Search metrics" : t("nav.search", locale)}
            className={chip + " gap-2 px-2.5 text-xs"}
          >
            <Search className="h-4 w-4" />
            <span className="hidden items-center gap-0.5 rounded border border-line px-1 py-0.5 text-2xs xl:inline-flex">
              <Command className="h-2.5 w-2.5" />K
            </span>
          </button>
          {!isOnNew && (
            <Link
              to="/new"
              className="focusring hidden h-9 items-center gap-1.5 rounded-full bg-ink px-4 text-sm font-medium text-canvas transition-colors hover:bg-ink/85 sm:inline-flex"
            >
              <ScanFace className="h-4 w-4" aria-hidden />
              <span>{pickLocale(locale, { en: "New scan", pl: "Nowy skan" })}</span>
            </Link>
          )}
          <div className="relative hidden lg:block">
            <button
              type="button"
              onClick={() => {
                setToolsOpen(false);
                setMenuOpen((v) => !v);
              }}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label={locale === "en" ? "More" : t("nav.more", locale)}
              className={chip + " w-9 justify-center"}
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
            <MoreMenu variant="popover" open={menuOpen} onClose={() => setMenuOpen(false)} />
          </div>
        </div>
      </div>

      {analysisId && (
        <div className="hidden border-t border-line/60 bg-panel/80 backdrop-blur-lg lg:block">
          <div className="mx-auto flex h-12 max-w-[1240px] items-center justify-between gap-3 px-4 lg:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <div className="w-[12.5rem] shrink-0">
                <AnalysisSwitcher compact />
              </div>
              <TabPills items={primaryItems} related={secondaryItems} label="Analysis steps" group="analysis-tabs" />
            </div>
            <AnalysisToolsMenu
              analysisId={analysisId}
              open={toolsOpen}
              onToggle={() => {
                setMenuOpen(false);
                setToolsOpen((v) => !v);
              }}
              onClose={() => setToolsOpen(false)}
            />
          </div>
        </div>
      )}
    </header>
  );
};
