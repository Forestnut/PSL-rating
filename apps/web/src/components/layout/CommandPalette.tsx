import * as React from "react";
import { useLocation, useNavigate } from "react-router";
import { ArrowRight, Crosshair, Ruler, Search } from "lucide-react";
import { useUIStore } from "@/store/ui";
import { useAnalysisStore } from "@/store/analysis";
import { ALL_METRICS } from "@facelab/domain/metrics/registry";
import { ALL_NAV, localizedNavDescription, localizedNavLabel } from "./navigation";
import { cn } from "@/lib/utils";
import { Kbd } from "@/components/ui/Indicators";
import { toast } from "@/store/ui";
import { THEMES, THEME_LABELS, applyTheme, saveTheme } from "@/lib/theme";
import { pickLocale, useLocale } from "@/lib/i18n";

interface Item {
  id: string;
  label: string;
  hint?: string;
  group: string;
  run: () => void;
}

export const CommandPalette = ({ onShowShortcuts }: { onShowShortcuts?: () => void }) => {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });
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
    if (outcome.ok)
      toast.success(
        pickLocale(locale, { en: "Saved", pl: "Zapisano" }),
        pickLocale(locale, {
          en: "Every change is in local storage.",
          pl: "Wszystkie zmiany są zapisane lokalnie.",
        }),
      );
    else if (outcome.reason === "conflict")
      toast.warn(
        pickLocale(locale, { en: "Not saved yet", pl: "Jeszcze nie zapisano" }),
        pickLocale(locale, {
          en: "Another tab changed this analysis. Look for the notice at the top.",
          pl: "Inna karta zmieniła tę analizę. Sprawdź komunikat u góry.",
        }),
      );
    else
      toast.error(
        pickLocale(locale, { en: "Could not save", pl: "Nie udało się zapisać" }),
        outcome.message ??
          pickLocale(locale, {
            en: "Storage refused the write. Nothing was discarded — try again.",
            pl: "Spróbuj ponownie.",
          }),
      );
  }, [saveNow, locale]);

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
      label: localizedNavLabel(item.href, item.label, locale),
      hint: localizedNavDescription(item.href, item.description, locale),
      group: locale === "pl" ? "Nawigacja" : "Navigate",
      run: () => {
        navigate(item.href);
        setOpen(false);
      },
    }));

    const analysisItems: Item[] = library.slice(0, 6).map((analysis) => ({
      id: `analysis:${analysis.id}`,
      label: analysis.name,
      hint:
        locale === "pl"
          ? `Otwórz analizę · ${analysis.images.length} zdjęć`
          : `Open analysis · ${analysis.images.length} image${analysis.images.length === 1 ? "" : "s"}`,
      group: locale === "pl" ? "Analizy" : "Analyses",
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
        group: locale === "pl" ? "Metryki" : "Metrics",
        run: () => {
          openMetric(metric.id, metric.views[0]);
          setOpen(false);
        },
      }));

    const actionGroup = locale === "pl" ? "Akcje" : "Actions";
    const actionItems: Item[] = [
      {
        id: "action:new",
        label: locale === "pl" ? "Nowy skan" : "New analysis",
        hint: locale === "pl" ? "Uruchom skan 3D lub dodaj zdjęcia" : "Import photographs and start one",
        group: actionGroup,
        run: () => {
          navigate("/new");
          setOpen(false);
        },
      },
    ];
    for (const theme of THEMES) {
      const themeName =
        locale === "pl" ? (theme === "dark" ? "ciemny" : theme === "light" ? "jasny" : "ciepły") : THEME_LABELS[theme];
      actionItems.push({
        id: `action:theme:${theme}`,
        label:
          locale === "pl"
            ? `Przełącz na motyw ${themeName}`
            : `Switch to the ${THEME_LABELS[theme].toLowerCase()} theme`,
        hint:
          locale === "pl"
            ? "Działa od razu i zapisuje się w przeglądarce"
            : "Applies now and is remembered in this browser",
        group: actionGroup,
        run: () => {
          applyTheme(theme);
          saveTheme(theme);
          setOpen(false);
        },
      });
    }
    actionItems.push({
      id: "action:welcome",
      label: locale === "pl" ? "Czym jest FaceLab?" : "What is FaceLab?",
      hint: locale === "pl" ? "Krótkie wprowadzenie i przykład 3D" : "The short tour, with an example face",
      group: actionGroup,
      run: () => {
        navigate("/welcome");
        setOpen(false);
      },
    });
    if (analysisId) {
      actionItems.push(
        {
          id: "action:save",
          label: locale === "pl" ? "Zapisz bieżącą analizę" : "Save the open analysis now",
          hint: active?.name
            ? locale === "pl"
              ? `Zapisz zmiany w „${active.name}”`
              : `Write every pending change to “${active.name}”`
            : locale === "pl"
              ? "Zapisz oczekujące zmiany"
              : "Write every pending change now",
          group: actionGroup,
          run: () => {
            setOpen(false);
            void saveQueueFlush();
          },
        },
        {
          id: "action:report",
          label: locale === "pl" ? "Otwórz raport" : "Open the report",
          hint: locale === "pl" ? "Markdown, CSV, JSON i wydruk" : "Markdown, CSV, JSON and print for this analysis",
          group: actionGroup,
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
        label: locale === "pl" ? "Skróty klawiszowe" : "Keyboard shortcuts",
        hint: locale === "pl" ? "Wszystkie skróty dostępne bez myszy" : "Every key that works without a mouse",
        group: actionGroup,
        run: () => {
          setOpen(false);
          onShowShortcuts();
        },
      });
    }

    const filteredNav = q ? navItems.filter((i) => i.label.toLowerCase().includes(q)) : navItems;
    const filteredAnalyses = q ? analysisItems.filter((i) => i.label.toLowerCase().includes(q)) : analysisItems;
    const filteredActions = q ? actionItems.filter((i) => i.label.toLowerCase().includes(q)) : actionItems;
    return [...metricItems, ...filteredNav, ...filteredActions, ...filteredAnalyses];
  }, [
    query,
    navigate,
    setOpen,
    library,
    openMetric,
    analysisId,
    onShowShortcuts,
    saveQueueFlush,
    active?.name,
    locale,
  ]);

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
      <div className="relative w-full max-w-xl animate-fade-in overflow-hidden rounded-2xl border glass-strong shadow-pop">
        <div className="flex items-center gap-2 border-b border-line px-3.5 py-3">
          <Search className="h-4 w-4 text-faint" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKey}
            placeholder={L("Search metrics, pages and analyses…", "Szukaj metryk, stron i analiz…")}
            className="h-6 flex-1 bg-transparent text-md text-ink outline-none placeholder:text-faint"
            aria-label={L("Command palette search", "Szukaj w palecie poleceń")}
          />
          <Kbd>esc</Kbd>
        </div>
        <div className="max-h-[52vh] overflow-y-auto py-1">
          {items.length === 0 && (
            <div className="px-3 py-6 text-center text-sm text-faint">
              {query
                ? L(`Nothing matches “${query}”`, `Brak wyników dla „${query}”`)
                : L("Type to search, or pick a destination", "Wpisz frazę lub wybierz sekcję")}
            </div>
          )}
          {items.map((item, i) => (
            <button
              key={item.id}
              onMouseEnter={() => setIndex(i)}
              onClick={item.run}
              className={cn(
                "flex w-full items-center gap-2.5 px-3.5 py-2 text-left transition-colors",
                i === index ? "bg-raised" : "hover:bg-raised/60",
              )}
            >
              <span className="text-faint">
                {item.group === "Metrics" || item.group === "Metryki" ? (
                  <Ruler className="h-3.5 w-3.5" />
                ) : item.group === "Analyses" || item.group === "Analizy" ? (
                  <Crosshair className="h-3.5 w-3.5" />
                ) : (
                  <ArrowRight className="h-3.5 w-3.5" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-ink">{item.label}</span>
                {item.hint && <span className="block truncate text-xs text-faint">{item.hint}</span>}
              </span>
              <span className="shrink-0 text-2xs uppercase tracking-wider text-faint">{item.group}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between border-t border-line px-3.5 py-2 text-xs text-faint">
          <span className="flex items-center gap-2">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd> {L("navigate", "wybierz")} <Kbd>↵</Kbd> {L("open", "otwórz")}
          </span>
          <span>{L("Metrics open in the detail panel", "Metryki otwierają się w panelu szczegółów")}</span>
        </div>
      </div>
    </div>
  );
};
