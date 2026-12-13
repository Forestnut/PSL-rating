import * as React from "react";
import { Link, useLocation } from "react-router";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { ChevronDown, Command, MoreHorizontal, Plus, Search } from "lucide-react";
import { Glass } from "@/components/ui/Glass";
import { StatusDot } from "@/components/ui/Indicators";
import { useAnalysisStore } from "@/store/analysis";
import { useUIStore } from "@/store/ui";
import { cn } from "@/lib/utils";
import { BrandMark } from "./BrandMark";
import { AnalysisSwitcher } from "./AnalysisSwitcher";
import { MoreMenu } from "./MoreMenu";
import { NAV_ICONS } from "./navIcons";
import { WORKSPACE_NAV, analysisNav, analysisSecondaryNav, isNavItemActive, type NavItem } from "./navigation";

const chip =
  "focusring flex h-9 items-center rounded-full bg-panel/55 text-muted shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] transition-colors hover:bg-panel/90 hover:text-ink";

const activePillClass =
  "absolute inset-0 rounded-full bg-panel shadow-[0_4px_14px_-6px_rgba(28,40,74,0.4),inset_0_1px_0_rgba(255,255,255,0.95)]";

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
  const siblings = React.useMemo(() => [...items, ...related], [items, related]);
  return (
    <LayoutGroup id={group}>
      <nav aria-label={label} className="no-scrollbar flex min-w-0 items-center gap-0.5 overflow-x-auto">
        {items.map((item) => {
          const active = isNavItemActive(item, pathname, siblings);
          return (
            <Link
              key={item.href}
              to={item.href}
              title={item.description}
              aria-current={active ? "page" : undefined}
              className={cn(
                "focusring relative whitespace-nowrap rounded-full px-3 py-1.5 text-base font-medium transition-colors",
                active ? "text-ink" : "text-muted hover:text-ink",
              )}
            >
              {active && (
                <motion.span
                  layoutId="nav-pill"
                  className={activePillClass}
                  transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 460, damping: 36 }}
                />
              )}
              <span className="relative">{item.label}</span>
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
  const ref = React.useRef<HTMLDivElement>(null);
  const items = React.useMemo(() => analysisSecondaryNav(analysisId), [analysisId]);
  const allItems = React.useMemo(() => [...analysisNav(analysisId), ...items], [analysisId, items]);
  const activeItem = items.find((item) => isNavItemActive(item, pathname, allItems)) ?? null;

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
        aria-label={activeItem ? `Tools: ${activeItem.label}` : "Tools"}
        data-active={activeItem ? "true" : undefined}
        data-testid="analysis-tools-trigger"
        className={cn(
          "focusring relative flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-base font-medium transition-colors",
          activeItem ? "text-ink" : "text-muted hover:text-ink",
        )}
      >
        {activeItem && <span className={activePillClass} aria-hidden />}
        <span className="relative flex items-center gap-1.5">
          <span>Tools</span>
          {activeItem && <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />}
          <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} strokeWidth={2} />
        </span>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            aria-label="Tools"
            initial={reduced ? false : { opacity: 0, y: -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.97 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            className="absolute right-0 top-12 z-40 w-[18.5rem] origin-top-right"
          >
            <div className="rounded-2xl border border-line/70 bg-panel p-2 shadow-pop">
              <div className="px-3 pb-1 text-xs font-medium text-faint">Tools</div>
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
                      "focusring tap-row flex items-center gap-3 rounded-xl px-3 py-2 text-base transition-colors",
                      active ? "bg-raised text-ink" : "text-muted hover:bg-raised/60 hover:text-ink",
                    )}
                  >
                    <Icon className={cn("h-4 w-4 shrink-0", active ? "text-accent" : "text-faint")} strokeWidth={1.8} />
                    <span className="min-w-0">
                      <span className="block truncate">{item.label}</span>
                      <span className="block truncate text-xs text-faint">{item.description}</span>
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
  const active = useAnalysisStore((s) => s.active);
  const dirty = useAnalysisStore((s) => s.dirty);
  const saveError = useAnalysisStore((s) => s.saveError);
  const conflict = useAnalysisStore((s) => s.conflicts.length > 0);
  const state = conflict ? "conflict" : saveError ? "error" : dirty ? "saving" : active ? "saved" : "idle";
  const text = conflict
    ? "Not saved · conflict"
    : saveError
      ? "Not saved"
      : dirty
        ? "Saving"
        : active
          ? "Saved locally"
          : "Idle";
  return (
    <div
      className="flex shrink-0 items-center gap-1.5 text-sm text-muted"
      data-testid="save-status"
      data-state={state}
      data-analysis-id={active?.id ?? ""}
      role="status"
      aria-label={text}
      title={
        conflict
          ? "A change made here is not saved: another tab changed the same analysis. Choose which version to keep in the notice below."
          : saveError
            ? `The last save failed: ${saveError}. It is retried with the next change, or press Save.`
            : undefined
      }
    >
      <StatusDot tone={conflict || saveError ? "bad" : dirty ? "warn" : active ? "good" : "neutral"} />
      <span className={cn(state === "saved" || state === "idle" ? "hidden 2xl:inline" : "hidden sm:inline")}>
        {text}
      </span>
      <span className="sm:hidden" data-testid="save-status-short">
        {conflict ? "Conflict" : saveError ? "Not saved" : dirty ? "Saving" : ""}
      </span>
    </div>
  );
};

/**
 * The one bar at the top. Outside an analysis it carries the places you go; inside one it carries the
 * steps of that analysis plus a compact Tools menu for secondary screens. Below `lg` it is only the
 * brand and the quick actions: the places are in the bar at the bottom (BottomNav).
 */
export const TopNav = () => {
  const pathname = useLocation().pathname;
  const analysisId = pathname.match(/^\/analysis\/([^/]+)/)?.[1] ?? null;
  const active = useAnalysisStore((s) => s.active);
  const setPaletteOpen = useUIStore((s) => s.setPaletteOpen);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [toolsOpen, setToolsOpen] = React.useState(false);

  React.useEffect(() => {
    setMenuOpen(false);
    setToolsOpen(false);
  }, [pathname]);

  const primaryItems = React.useMemo(() => (analysisId ? analysisNav(analysisId) : []), [analysisId]);
  const secondaryItems = React.useMemo(() => (analysisId ? analysisSecondaryNav(analysisId) : []), [analysisId]);

  return (
    <header className="no-print sticky top-3 z-30 px-3 pt-3 lg:px-5">
      <Glass pill refract className="mx-auto flex h-14 max-w-[1240px] items-center gap-2 pl-4 pr-2 lg:gap-3">
        <Link to="/" className="focusring flex shrink-0 items-center gap-2 rounded-full" aria-label="FaceLab home">
          <BrandMark className="h-6 w-6" />
          <span className="hidden text-md font-semibold tracking-[0.14em] text-ink sm:inline">FACELAB</span>
        </Link>

        <div className="hidden min-w-0 flex-1 items-center gap-1.5 lg:flex xl:gap-2">
          {analysisId ? (
            <>
              <div className="w-[9.5rem] shrink-0 xl:w-[12.5rem]">
                <AnalysisSwitcher compact />
              </div>
              <TabPills items={primaryItems} related={secondaryItems} label="Analysis steps" group="analysis-tabs" />
              <AnalysisToolsMenu
                analysisId={analysisId}
                open={toolsOpen}
                onToggle={() => {
                  setMenuOpen(false);
                  setToolsOpen((v) => !v);
                }}
                onClose={() => setToolsOpen(false)}
              />
            </>
          ) : (
            <TabPills items={WORKSPACE_NAV} label="Places" group="places-tabs" />
          )}
        </div>
        <div className="min-w-0 flex-1 lg:hidden">
          {analysisId && active?.id === analysisId && (
            <span className="block truncate text-base font-medium text-ink" title={active.name}>
              {active.name}
            </span>
          )}
        </div>

        <SaveStatus />
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          aria-label="Search metrics"
          className={chip + " gap-2 px-3 text-sm"}
        >
          <Search className="h-4 w-4" />
          <span className="hidden 2xl:inline">Search</span>
          <span className="hidden items-center gap-0.5 rounded border border-line px-1 py-0.5 text-2xs 2xl:inline-flex">
            <Command className="h-2.5 w-2.5" />K
          </span>
        </button>
        <Link
          to="/new"
          className="focusring inline-flex h-9 items-center gap-1.5 rounded-full bg-ink px-3.5 text-base font-medium text-canvas"
        >
          <Plus className="h-4 w-4" />
          <span className="hidden sm:inline">New analysis</span>
        </Link>
        <div className="relative hidden lg:block">
          <button
            type="button"
            onClick={() => {
              setToolsOpen(false);
              setMenuOpen((v) => !v);
            }}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="More"
            className={chip + " w-9 justify-center"}
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
          <MoreMenu variant="popover" open={menuOpen} onClose={() => setMenuOpen(false)} />
        </div>
      </Glass>
    </header>
  );
};
