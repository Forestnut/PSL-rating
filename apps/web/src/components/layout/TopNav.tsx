import * as React from "react";
import { Link, useLocation } from "react-router";
import { LayoutGroup, motion } from "motion/react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { Command, MoreHorizontal, Plus, Search } from "lucide-react";
import { Glass } from "@/components/ui/Glass";
import { StatusDot } from "@/components/ui/Indicators";
import { useAnalysisStore } from "@/store/analysis";
import { useUIStore } from "@/store/ui";
import { cn } from "@/lib/utils";
import { BrandMark } from "./BrandMark";
import { AnalysisSwitcher } from "./AnalysisSwitcher";
import { MoreMenu } from "./MoreMenu";
import { WORKSPACE_NAV, analysisNav, type NavItem } from "./navigation";

const chip =
  "focusring flex h-9 items-center rounded-full bg-panel/55 text-muted shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] transition-colors hover:bg-panel/90 hover:text-ink";

/** Which tab is current: the longest href that the path is on or under (Results is exact). */
const isActive = (item: NavItem, pathname: string, siblings: NavItem[]): boolean => {
  if (pathname === item.href) return true;
  if (item.href === "/") return false;
  const deeper = siblings.some((other) => other.href.length > item.href.length && pathname.startsWith(other.href));
  return pathname.startsWith(`${item.href}/`) && !deeper;
};

export const TabPills = ({ items, label, group }: { items: NavItem[]; label: string; group: string }) => {
  const pathname = useLocation().pathname;
  const reduced = useReducedMotion();
  return (
    <LayoutGroup id={group}>
      <nav aria-label={label} className="flex min-w-0 items-center gap-0.5 overflow-x-auto">
        {items.map((item) => {
          const active = isActive(item, pathname, items);
          return (
            <Link
              key={item.href}
              to={item.href}
              title={item.description}
              aria-current={active ? "page" : undefined}
              className={cn(
                "focusring relative whitespace-nowrap rounded-full px-3.5 py-1.5 text-base font-medium transition-colors",
                active ? "text-ink" : "text-muted hover:text-ink",
              )}
            >
              {active && (
                <motion.span
                  layoutId="nav-pill"
                  className="absolute inset-0 rounded-full bg-panel shadow-[0_4px_14px_-6px_rgba(28,40,74,0.4),inset_0_1px_0_rgba(255,255,255,0.95)]"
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
 * steps of that analysis, so there is never a second menu to read. Below `lg` it is only the brand and
 * the quick actions: the places are in the bar at the bottom (BottomNav).
 */
export const TopNav = () => {
  const pathname = useLocation().pathname;
  const analysisId = pathname.match(/^\/analysis\/([^/]+)/)?.[1] ?? null;
  const active = useAnalysisStore((s) => s.active);
  const setPaletteOpen = useUIStore((s) => s.setPaletteOpen);
  const [menuOpen, setMenuOpen] = React.useState(false);

  return (
    <header className="no-print sticky top-3 z-30 px-3 pt-3 lg:px-5">
      <Glass pill refract className="mx-auto flex h-14 max-w-[1240px] items-center gap-2 pl-4 pr-2 lg:gap-3">
        <Link to="/" className="focusring flex shrink-0 items-center gap-2 rounded-full" aria-label="FaceLab home">
          <BrandMark className="h-6 w-6" />
          <span className="hidden text-md font-semibold tracking-[0.14em] text-ink sm:inline">FACELAB</span>
        </Link>

        <div className="hidden min-w-0 flex-1 items-center gap-2 lg:flex">
          {analysisId ? (
            <>
              <div className="w-[11rem] shrink-0 xl:w-[13rem]">
                <AnalysisSwitcher compact />
              </div>
              <TabPills items={analysisNav(analysisId)} label="Analysis steps" group="analysis-tabs" />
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
            onClick={() => setMenuOpen((v) => !v)}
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
