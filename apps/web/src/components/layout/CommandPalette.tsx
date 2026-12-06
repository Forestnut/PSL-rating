import * as React from "react";
import { useLocation, useNavigate } from "react-router";
import { ArrowRight, Crosshair, Ruler, Search } from "lucide-react";
import { useUIStore } from "@/store/ui";
import { useAnalysisStore } from "@/store/analysis";
import { ALL_METRICS } from "@facelab/domain/metrics/registry";
import { ALL_NAV } from "./navigation";
import { cn } from "@/lib/utils";
import { Kbd } from "@/components/ui/Indicators";
import { toast } from "@/store/ui";
import { THEMES, THEME_LABELS, applyTheme, saveTheme } from "@/lib/theme";

interface Item {
  id: string;
  label: string;
  hint?: string;
  group: string;
  run: () => void;
}

export const CommandPalette = ({ onShowShortcuts }: { onShowShortcuts?: () => void }) => {
  const open = useUIStore((s) => s.paletteOpen);
  const setOpen = useUIStore((s) => s.setPaletteOpen);
  const openMetric = useUIStore((s) => s.openMetricDetail);
  const library = useAnalysisStore((s) => s.library);
  const saveNow = useAnalysisStore((s) => s.save);
  const active = useAnalysisStore((s) => s.active);
  const navigate = useNavigate();
  const pathname = useLocation().pathname;
  const [query, setQuery] = React.useState("");
  const [index, setIndex] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement>(null);

  const analysisId = pathname.match(/^\/analysis\/([^/]+)/)?.[1] ?? active?.id ?? null;

  /** Saves and says how it ended — an emptied queue is not proof of a write. */
  const saveQueueFlush = React.useCallback(async () => {
    const outcome = await saveNow();
    if (outcome.ok) toast.success("Saved", "Every change is in local storage.");
    else if (outcome.reason === "conflict")
      toast.warn("Not saved yet", "Another tab changed this analysis. Look for the notice at the top.");
    else
      toast.error("Could not save", outcome.message ?? "Storage refused the write. Nothing was discarded — try again.");
  }, [saveNow]);

  React.useEffect(() => {
    if (open) {
      setQuery("");
      setIndex(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  const items = React.useMemo<Item[]>(() => {
    const q = query.trim().toLowerCase();
    const navItems: Item[] = ALL_NAV.map((item) => ({
      id: `nav:${item.href}`,
      label: item.label,
      hint: item.description,
      group: "Navigate",
      run: () => {
        navigate(item.href);
        setOpen(false);
      },
    }));

    const analysisItems: Item[] = library.slice(0, 6).map((analysis) => ({
      id: `analysis:${analysis.id}`,
      label: analysis.name,
      hint: `Open analysis · ${analysis.images.length} image${analysis.images.length === 1 ? "" : "s"}`,
      group: "Analyses",
      run: () => {
        navigate(`/analysis/${analysis.id}`);
        setOpen(false);
      },
    }));

    const metricItems: Item[] = ALL_METRICS.filter((metric) => {
      if (!q) return false;
      return (
        metric.label.toLowerCase().includes(q) ||
        metric.id.toLowerCase().includes(q) ||
        metric.group.toLowerCase().includes(q) ||
        (metric.abbreviation ?? "").toLowerCase().includes(q)
      );
    })
      .slice(0, 12)
      .map((metric) => ({
        id: `metric:${metric.id}`,
        label: metric.label,
        hint: `${metric.group} · ${metric.views.join("/")}`,
        group: "Metrics",
        run: () => {
          openMetric(metric.id, metric.views[0]);
          setOpen(false);
        },
      }));

    // Actions, as opposed to destinations. Three of them exist nowhere else in the UI without first
    // finding the right screen: the shortcut list, a manual save of the open analysis, and the
    // report of the one that is open.
    const actionItems: Item[] = [
      {
        id: "action:new",
        label: "New analysis",
        hint: "Import photographs and start one",
        group: "Actions",
        run: () => {
          navigate("/new");
          setOpen(false);
        },
      },
    ];
    for (const theme of THEMES) {
      actionItems.push({
        id: `action:theme:${theme}`,
        label: `Switch to the ${THEME_LABELS[theme].toLowerCase()} theme`,
        hint: "Applies now and is remembered in this browser",
        group: "Actions",
        run: () => {
          applyTheme(theme);
          saveTheme(theme);
          setOpen(false);
        },
      });
    }
    actionItems.push({
      id: "action:welcome",
      label: "What is FaceLab?",
      hint: "The short tour, with an example face",
      group: "Actions",
      run: () => {
        navigate("/welcome");
        setOpen(false);
      },
    });
    if (analysisId) {
      actionItems.push(
        {
          id: "action:save",
          label: "Save the open analysis now",
          hint: active?.name ? `Write every pending change to “${active.name}”` : "Write every pending change now",
          group: "Actions",
          run: () => {
            setOpen(false);
            void saveQueueFlush();
          },
        },
        {
          id: "action:report",
          label: "Open the report",
          hint: "Markdown, CSV, JSON and print for this analysis",
          group: "Actions",
          run: () => {
            navigate(`/analysis/${analysisId}/report`);
            setOpen(false);
          },
        },
      );
    }
    if (onShowShortcuts) {
      actionItems.push({
        id: "action:shortcuts",
        label: "Keyboard shortcuts",
        hint: "Every key that works without a mouse",
        group: "Actions",
        run: () => {
          setOpen(false);
          onShowShortcuts();
        },
      });
    }
    const actions = actionItems;

    const filteredNav = q ? navItems.filter((i) => i.label.toLowerCase().includes(q)) : navItems;
    const filteredAnalyses = q ? analysisItems.filter((i) => i.label.toLowerCase().includes(q)) : analysisItems;
    const filteredActions = q ? actions.filter((i) => i.label.toLowerCase().includes(q)) : actions;
    return [...metricItems, ...filteredNav, ...filteredActions, ...filteredAnalyses];
  }, [query, navigate, setOpen, library, openMetric, analysisId, onShowShortcuts, saveQueueFlush, active?.name]);

  React.useEffect(() => setIndex(0), [query]);

  if (!open) return null;

  const handleKey = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setIndex((i) => Math.min(items.length - 1, i + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setIndex((i) => Math.max(0, i - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      items[index]?.run();
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center px-4 pt-[12vh]">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-[2px]" onClick={() => setOpen(false)} aria-hidden />
      <div className="relative w-full max-w-xl animate-fade-in overflow-hidden rounded-xl border glass-strong shadow-pop">
        <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
          <Search className="h-3.5 w-3.5 text-faint" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKey}
            placeholder="Search metrics, pages and analyses…"
            className="h-6 flex-1 bg-transparent text-md text-ink outline-none placeholder:text-faint"
            aria-label="Command palette search"
          />
          <Kbd>esc</Kbd>
        </div>
        <div className="max-h-[52vh] overflow-y-auto py-1">
          {items.length === 0 && (
            <div className="px-3 py-6 text-center text-base text-faint">
              {query ? `Nothing matches “${query}”` : "Type to search, or pick a destination"}
            </div>
          )}
          {items.map((item, i) => (
            <button
              key={item.id}
              onMouseEnter={() => setIndex(i)}
              onClick={item.run}
              className={cn(
                "flex w-full items-center gap-2.5 px-3 py-1.5 text-left transition-colors",
                i === index ? "bg-raised" : "hover:bg-raised/60",
              )}
            >
              <span className="text-faint">
                {item.group === "Metrics" ? (
                  <Ruler className="h-3.5 w-3.5" />
                ) : item.group === "Analyses" ? (
                  <Crosshair className="h-3.5 w-3.5" />
                ) : (
                  <ArrowRight className="h-3.5 w-3.5" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base text-ink">{item.label}</span>
                {item.hint && <span className="block truncate text-xs text-faint">{item.hint}</span>}
              </span>
              <span className="shrink-0 text-2xs uppercase tracking-wider text-faint">{item.group}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between border-t border-line px-3 py-1.5 text-xs text-faint">
          <span className="flex items-center gap-2">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd> navigate <Kbd>↵</Kbd> open
          </span>
          <span>Metrics open in the detail panel</span>
        </div>
      </div>
    </div>
  );
};
