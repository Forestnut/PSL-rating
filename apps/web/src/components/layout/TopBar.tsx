import * as React from "react";
import { Link } from "react-router";
import { useLocation } from "react-router";
import { Command, Menu, Plus, Search } from "lucide-react";
import { useAnalysisStore } from "@/store/analysis";
import { useUIStore } from "@/store/ui";
import { Button, IconButton } from "@/components/ui/Button";
import { StatusDot } from "@/components/ui/Indicators";
import { AnalysisSwitcher } from "./AnalysisSwitcher";
import { CONFIG_NAV, WORKSPACE_NAV } from "./navigation";

const SECTIONS: Record<string, string> = {
  editor: "Landmark Editor",
  harmony: "Harmony",
  angularity: "Angularity",
  dimorphism: "Dimorphism",
  features: "Features",
  scoring: "Scoring",
  ai: "AI Analysis",
  report: "Report",
  history: "History",
  compare: "Compare",
  library: "Metric Library",
  profiles: "Scoring Profiles",
  settings: "Settings",
  facegpt: "FaceGPT",
  account: "Account",
  rate: "Rate faces",
  new: "New analysis",
};

export const TopBar = ({ onMenu, mobileNavOpen = false }: { onMenu: () => void; mobileNavOpen?: boolean }) => {
  const pathname = useLocation().pathname;
  const active = useAnalysisStore((s) => s.active);
  const dirty = useAnalysisStore((s) => s.dirty);
  const saveError = useAnalysisStore((s) => s.saveError);
  const conflict = useAnalysisStore((s) => s.conflicts.length > 0);
  const setPaletteOpen = useUIStore((s) => s.setPaletteOpen);

  const analysisMatch = pathname.match(/^\/analysis\/([^/]+)(?:\/([^/]+))?/);
  const analysisId = analysisMatch?.[1];
  const section = analysisMatch?.[2]
    ? (SECTIONS[analysisMatch[2]] ?? analysisMatch[2])
    : analysisId
      ? "Overview"
      : null;
  const topLevel = !analysisId
    ? (WORKSPACE_NAV.concat(CONFIG_NAV).find((n) => n.href === pathname)?.label ?? SECTIONS[pathname.slice(1)])
    : null;

  return (
    <header className="no-print sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-canvas/85 px-3 backdrop-blur-md supports-[backdrop-filter]:bg-canvas/70 lg:px-5">
      <IconButton
        label="Open navigation"
        onClick={onMenu}
        className="lg:hidden"
        size="sm"
        aria-expanded={mobileNavOpen}
        aria-controls="mobile-navigation"
        data-testid="open-navigation"
      >
        <Menu className="h-4 w-4" />
      </IconButton>

      <div className="flex min-w-0 items-center gap-1.5 text-sm">
        <Link to="/" className="hidden shrink-0 text-faint hover:text-muted sm:block">
          FaceLab
        </Link>
        {(analysisId || topLevel) && <span className="hidden text-line sm:block">/</span>}
        {analysisId ? (
          <Link
            to={`/analysis/${analysisId}`}
            className="hidden max-w-[220px] truncate text-muted hover:text-ink sm:block"
          >
            {active?.id === analysisId ? active.name : "Analysis"}
          </Link>
        ) : (
          topLevel && <span className="text-muted">{topLevel}</span>
        )}
        {analysisId && section && (
          <>
            <span className="hidden text-line sm:block">/</span>
            <span className="truncate text-ink">{section}</span>
          </>
        )}
      </div>

      <div className="ml-auto flex items-center gap-2">
        {/* Shown at every width. Below `md` it used to be hidden altogether, so a phone never said that a
            save had failed; there it is the dot and one or two words, the full sentence in the title —
            and it keeps its width. From `md` it gives way as it always did: between 768 and about
            1100 px the bar is full, the two words go onto two lines, and nothing is pushed off the edge. */}
        <div
          className="flex shrink-0 items-center gap-1.5 text-xs uppercase tracking-wider text-faint md:shrink"
          data-testid="save-status"
          data-state={conflict ? "conflict" : saveError ? "error" : dirty ? "saving" : active ? "saved" : "idle"}
          data-analysis-id={active?.id ?? ""}
          role="status"
          aria-label={
            conflict
              ? "Not saved: conflict with another tab"
              : saveError
                ? "Not saved"
                : dirty
                  ? "Saving"
                  : active
                    ? "Saved locally"
                    : "Nothing open"
          }
          title={
            conflict
              ? "A change made here is not saved: another tab changed the same analysis. Choose which version to keep in the notice below."
              : saveError
                ? `The last save failed: ${saveError}. It is retried with the next change, or press Save.`
                : undefined
          }
        >
          <StatusDot tone={conflict || saveError ? "bad" : dirty ? "warn" : active ? "good" : "neutral"} />
          <span className="hidden md:inline">
            {conflict
              ? "Not saved · conflict"
              : saveError
                ? "Not saved"
                : dirty
                  ? "Saving"
                  : active
                    ? "Saved locally"
                    : "Idle"}
          </span>
          {/* Words only when something is not as it should be; "saved" is the green dot, so the page title keeps its room. */}
          <span className="md:hidden" data-testid="save-status-short">
            {conflict ? "Conflict" : saveError ? "Not saved" : dirty ? "Saving" : ""}
          </span>
        </div>
        <IconButton label="Search metrics" onClick={() => setPaletteOpen(true)} className="md:hidden" size="sm">
          <Search className="h-4 w-4" />
        </IconButton>
        <button
          onClick={() => setPaletteOpen(true)}
          className="hidden h-8 items-center gap-2 rounded-md border border-line bg-canvas/70 px-2.5 text-sm text-faint transition-colors hover:border-faint/60 hover:text-muted md:flex"
        >
          <Search className="h-3 w-3" />
          <span>Search metrics…</span>
          <span className="ml-4 inline-flex items-center gap-0.5 rounded border border-line px-1 py-0.5 text-2xs">
            <Command className="h-2.5 w-2.5" />K
          </span>
        </button>
        <div className="hidden md:block">
          <AnalysisSwitcher />
        </div>
        <Link to="/new">
          <Button size="sm" variant="primary" leadingIcon={<Plus className="h-3.5 w-3.5" />}>
            <span className="hidden sm:inline">New analysis</span>
          </Button>
        </Link>
      </div>
    </header>
  );
};
