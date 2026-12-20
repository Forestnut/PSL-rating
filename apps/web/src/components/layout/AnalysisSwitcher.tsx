import * as React from "react";
import { useNavigate } from "react-router";
import { Link } from "react-router";
import { Check, ChevronDown, Plus } from "lucide-react";
import { useAnalysisStore } from "@/store/analysis";
import { cn, formatRelative } from "@/lib/utils";
import { StatusDot } from "@/components/ui/Indicators";
import { toast } from "@/store/ui";
import { pickLocale, useLocale } from "@/lib/i18n";

export const AnalysisSwitcher = ({ compact = false }: { compact?: boolean }) => {
  const navigate = useNavigate();
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });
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
          "flex h-8 w-full items-center gap-2 rounded-full border border-line bg-canvas/80 px-3 text-left text-sm text-ink transition-colors hover:border-faint/60 focus:border-accent/60 focus:outline-none focus:ring-1 focus:ring-accent/30",
          compact ? "max-w-none" : "max-w-[240px]",
        )}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={
          active
            ? L(`Switch analysis, currently ${active.name}`, `Zmień analizę, bieżąca: ${active.name}`)
            : L("Switch analysis", "Zmień analizę")
        }
      >
        <StatusDot tone={active?.status === "ready" ? "good" : "warn"} />
        <span className="min-w-0 flex-1 truncate">{active?.name ?? L("Select analysis", "Wybierz analizę")}</span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-faint" />
      </button>
      {open && (
        <div
          className={cn(
            "absolute top-[calc(100%+6px)] z-50 animate-fade-in overflow-hidden rounded-xl border border-line bg-panel shadow-pop",
            compact ? "left-0 w-[240px]" : "left-0 w-[300px]",
          )}
        >
          <div className="max-h-[320px] overflow-y-auto py-1">
            {library.length === 0 && (
              <div className="px-3 py-4 text-center text-sm text-faint">{L("No analyses yet", "Brak analiz")}</div>
            )}
            {library.slice(0, 12).map((analysis) => (
              <button
                key={analysis.id}
                data-analysis-id={analysis.id}
                onClick={() => {
                  navigate(`/analysis/${analysis.id}`);
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-start gap-2 px-3 py-2 text-left transition-colors hover:bg-raised",
                  active?.id === analysis.id && "bg-raised/60",
                )}
              >
                <span className="mt-1.5">
                  <StatusDot tone={analysis.status === "ready" ? "good" : "warn"} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink">{analysis.name}</span>
                  <span className="block text-xs text-faint">
                    {formatRelative(analysis.updatedAt)} · {analysis.images.length}{" "}
                    {L(
                      analysis.images.length === 1 ? "image" : "images",
                      analysis.images.length === 1 ? "zdjęcie" : "zdjęć",
                    )}
                  </span>
                </span>
                {active?.id === analysis.id && <Check className="mt-1 h-3.5 w-3.5 text-accent" />}
              </button>
            ))}
          </div>
          <div className="border-t border-line p-1.5">
            <button
              onClick={async () => {
                try {
                  const id = await createAnalysis({});
                  toast.success(
                    L("Analysis created", "Utworzono analizę"),
                    L("Add a photograph, then place the landmarks.", "Dodaj zdjęcie, aby rozpocząć."),
                  );
                  navigate(`/analysis/${id}/editor`);
                  setOpen(false);
                } catch (error) {
                  toast.error(
                    L("Could not create the analysis", "Nie udało się utworzyć analizy"),
                    error instanceof Error ? error.message : undefined,
                  );
                }
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm text-muted hover:bg-raised hover:text-ink"
            >
              <Plus className="h-3.5 w-3.5" /> {L("New analysis", "Nowa analiza")}
            </button>
            <Link
              to="/history"
              onClick={() => setOpen(false)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm text-muted hover:bg-raised hover:text-ink"
            >
              {L("View all analyses", "Wszystkie analizy")}
            </Link>
          </div>
        </div>
      )}
    </div>
  );
};
