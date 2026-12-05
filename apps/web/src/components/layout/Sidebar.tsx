import { Link } from "react-router";
import { useLocation } from "react-router";
import {
  Crosshair,
  Gauge,
  LayoutList,
  GitCompareArrows,
  History,
  LayoutDashboard,
  Library,
  MessageSquare,
  Ruler,
  ScanFace,
  Scale,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  SlidersVertical,
  Triangle,
  UserRound,
  UsersRound,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { CONFIG_NAV, WORKSPACE_NAV, analysisNav, type NavItem } from "./navigation";
import { useAnalysisStore } from "@/store/analysis";
import { StatusDot } from "@/components/ui/Indicators";
import { AnalysisSwitcher } from "./AnalysisSwitcher";

const ICONS: Record<string, React.ComponentType<{ className?: string; strokeWidth?: number }>> = {
  LayoutDashboard,
  History,
  GitCompareArrows,
  MessageSquare,
  Gauge,
  LayoutList,
  Crosshair,
  Ruler,
  Triangle,
  Scale,
  ScanFace,
  SlidersHorizontal,
  SlidersVertical,
  Library,
  Settings,
  UserRound,
  UsersRound,
};

const NavLink = ({ item, active, dense }: { item: NavItem; active: boolean; dense?: boolean }) => {
  const Icon = ICONS[item.icon] ?? LayoutDashboard;
  return (
    <Link
      to={item.href}
      title={item.description}
      className={cn(
        "tap-row group flex items-center gap-2.5 rounded-md border border-transparent px-2 text-base transition-colors",
        dense ? "h-7" : "h-8",
        active ? "border-line bg-raised text-ink" : "text-muted hover:border-line/70 hover:bg-raised/50 hover:text-ink",
      )}
    >
      <Icon
        className={cn("h-3.5 w-3.5 shrink-0", active ? "text-accent" : "text-faint group-hover:text-muted")}
        strokeWidth={1.8}
      />
      <span className="truncate">{item.label}</span>
      {active && <span className="ml-auto h-1 w-1 rounded-full bg-accent" />}
    </Link>
  );
};

export const BrandMark = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 32 32" className={className} aria-hidden>
    <circle cx="16" cy="16" r="12.5" fill="none" stroke="rgb(var(--accent))" strokeOpacity="0.5" strokeWidth="1" />
    <circle cx="16" cy="16" r="6" fill="none" stroke="rgb(var(--accent))" strokeWidth="1.2" />
    <path
      d="M16 1.5v6M16 24.5v6M1.5 16h6M24.5 16h6"
      stroke="rgb(var(--accent))"
      strokeWidth="1.2"
      strokeLinecap="round"
    />
    <circle cx="16" cy="16" r="1.6" fill="rgb(var(--accent))" />
  </svg>
);

export const Sidebar = ({ onNavigate }: { onNavigate?: () => void }) => {
  const pathname = useLocation().pathname;
  const active = useAnalysisStore((s) => s.active);
  const dirty = useAnalysisStore((s) => s.dirty);
  const analysisId = pathname.match(/^\/analysis\/([^/]+)/)?.[1] ?? null;

  return (
    <div className="flex h-full w-full flex-col glass">
      <div className="flex h-14 items-center gap-2.5 border-b border-line px-3.5">
        <BrandMark className="h-6 w-6" />
        <div className="min-w-0">
          <div className="text-md font-semibold tracking-[0.14em] text-ink">FACELAB</div>
          <div className="text-2xs uppercase tracking-[0.18em] text-faint">facial analysis workbench</div>
        </div>
      </div>

      <nav className="flex-1 space-y-5 overflow-y-auto px-2 py-3">
        <div className="space-y-0.5">
          <div className="micro-label px-2 pb-1">Workspace</div>
          {WORKSPACE_NAV.map((item) => (
            <div key={item.href} onClick={onNavigate}>
              <NavLink item={item} active={pathname === item.href} />
            </div>
          ))}
        </div>

        {analysisId && (
          <div className="space-y-0.5">
            <div className="flex items-center justify-between px-2 pb-1">
              <span className="micro-label">Analysis</span>
              {dirty && (
                <span className="inline-flex items-center gap-1 text-2xs uppercase tracking-wider text-warn">
                  <StatusDot tone="warn" /> unsaved
                </span>
              )}
            </div>
            {/* On a wide screen the top bar offers the switcher; below `lg` it is hidden, and this is
                the only way to move to another analysis without going through the dashboard. */}
            <div className="px-1 pb-1 lg:hidden" onClick={(event) => event.stopPropagation()}>
              <AnalysisSwitcher compact />
            </div>
            {active && active.id === analysisId && (
              <Link
                to={`/analysis/${analysisId}`}
                onClick={onNavigate}
                className="tap-row mb-1 flex items-center rounded-md border border-line/60 bg-canvas/60 px-2 py-1.5 text-sm text-muted hover:text-ink"
                title={active.name}
                data-nav="analysis-name"
              >
                {/* In the drawer of a narrow screen a long name wraps; in the sidebar of a wide one it is cut,
                    where the pointer shows the rest. (Cut inside a span: a flex box draws no ellipsis for
                    text that is its direct content.) */}
                <span className="block min-w-0 break-words lg:truncate">{active.name}</span>
              </Link>
            )}
            {analysisNav(analysisId).map((item) => (
              <div key={item.href} onClick={onNavigate}>
                <NavLink item={item} active={pathname === item.href} dense />
              </div>
            ))}
          </div>
        )}

        <div className="space-y-0.5">
          <div className="micro-label px-2 pb-1">Configure</div>
          {CONFIG_NAV.map((item) => (
            <div key={item.href} onClick={onNavigate}>
              <NavLink item={item} active={pathname === item.href} />
            </div>
          ))}
        </div>
      </nav>

      <div className="border-t border-line px-3 py-3">
        <div className="flex items-start gap-2 text-xs leading-relaxed text-faint">
          <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0 text-good" strokeWidth={1.8} />
          <span>Local-first: photos stay in this browser. External AI is opt-in per request and clearly labelled.</span>
        </div>
      </div>
    </div>
  );
};
