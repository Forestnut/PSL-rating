import * as React from "react";
import { useNavigate } from "react-router";
import { Link } from "react-router";
import { Check, ChevronDown, Plus } from "lucide-react";
import { useAnalysisStore } from "@/store/analysis";
import { cn, formatRelative } from "@/lib/utils";
import { StatusDot } from "@/components/ui/Indicators";
import { toast } from "@/store/ui";

export const AnalysisSwitcher = ({ compact = false }: { compact?: boolean }) => {
  const navigate = useNavigate();
  const library = useAnalysisStore((s) => s.library);
  const active = useAnalysisStore((s) => s.active);
  const createAnalysis = useAnalysisStore((s) => s.createAnalysis);
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const handler = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "flex h-8 w-full items-center gap-2 rounded-md border border-line bg-canvas/70 px-2.5 text-left text-base text-ink transition-colors hover:border-faint/60 focus:border-accent/60 focus:outline-none focus:ring-1 focus:ring-accent/30",
          compact ? "max-w-none" : "max-w-[240px]",
        )}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={active ? `Switch analysis, currently ${active.name}` : "Switch analysis"}
      >
        <StatusDot tone={active?.status === "ready" ? "good" : "warn"} />
        <span className="truncate">{active?.name ?? "Select analysis"}</span>
        <ChevronDown className="h-3 w-3 shrink-0 text-faint" />
      </button>
      {open && (
        <div
          className={cn(
            "absolute top-[calc(100%+6px)] z-50 animate-fade-in overflow-hidden rounded-lg border border-line bg-panel shadow-pop",
            compact ? "left-0 w-[228px]" : "left-0 w-[300px]",
          )}
        >
          <div className="max-h-[320px] overflow-y-auto py-1">
            {library.length === 0 && <div className="px-3 py-4 text-center text-base text-faint">No analyses yet</div>}
            {library.slice(0, 12).map((analysis) => (
              <button
                key={analysis.id}
                data-analysis-id={analysis.id}
                onClick={() => {
                  navigate(`/analysis/${analysis.id}`);
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-start gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-raised",
                  active?.id === analysis.id && "bg-raised/60",
                )}
              >
                <span className="mt-1.5">
                  <StatusDot tone={analysis.status === "ready" ? "good" : "warn"} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base text-ink">{analysis.name}</span>
                  <span className="block text-xs text-faint">
                    {formatRelative(analysis.updatedAt)} · {analysis.images.length} image
                    {analysis.images.length === 1 ? "" : "s"}
                  </span>
                </span>
                {active?.id === analysis.id && <Check className="mt-1 h-3 w-3 text-accent" />}
              </button>
            ))}
          </div>
          <div className="border-t border-line p-1.5">
            <button
              onClick={async () => {
                try {
                  const id = await createAnalysis({});
                  toast.success("Analysis created", "Add a photograph, then place the landmarks.");
                  navigate(`/analysis/${id}/editor`);
                  setOpen(false);
                } catch (error) {
                  toast.error("Could not create the analysis", error instanceof Error ? error.message : undefined);
                }
              }}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-base text-muted hover:bg-raised hover:text-ink"
            >
              <Plus className="h-3.5 w-3.5" /> New analysis
            </button>
            <Link
              to="/history"
              onClick={() => setOpen(false)}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-base text-muted hover:bg-raised hover:text-ink"
            >
              View all analyses
            </Link>
          </div>
        </div>
      )}
    </div>
  );
};
