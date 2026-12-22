import * as React from "react";
import { Link } from "react-router";
import {
  ArrowRight,
  ArrowUpRight,
  Bookmark,
  BookOpen,
  Camera,
  CheckCircle2,
  Clock,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { METRIC_BY_ID } from "@facelab/domain/metrics/registry";
import { Page } from "@/components/layout/Page";
import { GuidesTab } from "@/components/social/GuidesTab";
import { Glass } from "@/components/ui/Glass";
import { Input } from "@/components/ui/Controls";
import { Badge, type Tone } from "@/components/ui/Indicators";
import { pickLocale, useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  GLOSSARY,
  GLOSSARY_CATEGORIES,
  PHOTO_PROTOCOL_STEPS,
  searchGlossary,
  type GlossaryCategory,
  type GlossaryCategoryFilter,
  type GlossaryEntry,
} from "@/data/glossary";

const BOOKMARKS_KEY = "facelab.guideBookmarks";

const CATEGORY_TONE: Record<GlossaryCategory, Tone> = {
  harmony: "accent",
  eyes: "measured",
  jaw: "manual",
  profile: "neutral",
  proportions: "good",
  softMaxing: "warn",
};

const readBookmarks = (): string[] => {
  try {
    const raw = window.localStorage.getItem(BOOKMARKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
};

const saveBookmarks = (ids: string[]) => {
  try {
    window.localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(ids));
  } catch {
    /* ignore storage errors */
  }
};

const readTimeMinutes = (entry: GlossaryEntry): number => {
  const words = (entry.beginnerSummary.en + " " + entry.proDetail.en + " " + entry.improvesWith.en)
    .trim()
    .split(/\s+/).length;
  return Math.max(2, Math.min(8, Math.round(words / 28)));
};

const ProtocolGraphic = () => (
  <svg viewBox="0 0 280 150" className="h-36 w-full max-w-[260px] shrink-0 text-accent/70" aria-hidden fill="none">
    <rect x="20" y="54" width="54" height="42" rx="10" fill="currentColor" fillOpacity="0.12" stroke="currentColor" />
    <circle cx="47" cy="75" r="10" stroke="currentColor" strokeWidth="2" />
    <line x1="78" y1="75" x2="184" y2="75" stroke="currentColor" strokeDasharray="5 5" strokeWidth="1.75" />
    <text x="131" y="66" textAnchor="middle" fill="currentColor" fontSize="11" fontWeight="600">
      2.0 m
    </text>
    <ellipse cx="218" cy="75" rx="32" ry="44" fill="currentColor" fillOpacity="0.08" stroke="currentColor" />
    <line x1="186" y1="75" x2="250" y2="75" stroke="currentColor" strokeOpacity="0.45" />
    <line x1="218" y1="31" x2="218" y2="119" stroke="currentColor" strokeOpacity="0.45" />
    <circle cx="206" cy="67" r="2.5" fill="currentColor" />
    <circle cx="230" cy="67" r="2.5" fill="currentColor" />
  </svg>
);

const CategoryAccent = ({ category }: { category: GlossaryCategory }) => {
  const tints: Record<GlossaryCategory, string> = {
    harmony: "from-sky-100/90 via-cyan-50/70 to-white/60",
    eyes: "from-indigo-100/80 via-sky-50/70 to-white/60",
    jaw: "from-emerald-100/80 via-teal-50/70 to-white/60",
    profile: "from-slate-200/80 via-slate-50/70 to-white/60",
    proportions: "from-cyan-100/80 via-sky-50/70 to-white/60",
    softMaxing: "from-amber-100/80 via-orange-50/60 to-white/60",
  };
  return (
    <div
      className={cn(
        "relative flex h-28 w-full items-center justify-center overflow-hidden rounded-t-2xl bg-gradient-to-br",
        tints[category],
      )}
      aria-hidden
    >
      <div className="h-16 w-16 rounded-full border border-ink/10 bg-white/55 backdrop-blur-sm" />
      <div className="absolute h-px w-24 bg-ink/10" />
      <div className="absolute h-20 w-px bg-ink/10" />
    </div>
  );
};

export interface GuidesPageProps {
  /** Kept optional for backwards compatibility with older callers. */
  initialLevel?: "beginner" | "pro";
}

export default function GuidesPage(_props: GuidesPageProps = {}) {
  const locale = useLocale();
  const [category, setCategory] = React.useState<GlossaryCategoryFilter>("all");
  const [query, setQuery] = React.useState("");
  const [bookmarks, setBookmarks] = React.useState<string[]>([]);
  const [activeArticle, setActiveArticle] = React.useState<GlossaryEntry | null>(null);
  const [protocolOpen, setProtocolOpen] = React.useState(false);

  React.useEffect(() => {
    setBookmarks(readBookmarks());
  }, []);

  React.useEffect(() => {
    if (!activeArticle && !protocolOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setActiveArticle(null);
        setProtocolOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeArticle, protocolOpen]);

  const toggleBookmark = (id: string) => {
    setBookmarks((prev) => {
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id];
      saveBookmarks(next);
      return next;
    });
  };

  const categoryLabels = React.useMemo(
    () =>
      Object.fromEntries(GLOSSARY_CATEGORIES.map((c) => [c.id, pickLocale(locale, c.label)])) as Record<
        GlossaryCategory,
        string
      >,
    [locale],
  );

  const filtered = React.useMemo(() => searchGlossary(GLOSSARY, query, category, "all"), [query, category]);

  const filterChips: { id: GlossaryCategoryFilter; label: string }[] = [
    { id: "all", label: pickLocale(locale, { en: "All", pl: "Wszystkie" }) },
    ...GLOSSARY_CATEGORIES.map((item) => ({ id: item.id, label: pickLocale(locale, item.label) })),
  ];

  return (
    <Page className="gap-6 pb-16" data-testid="guides-editorial">
      {/* Header + search */}
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
            {pickLocale(locale, { en: "Knowledge base", pl: "Baza wiedzy" })}
          </h1>
          <p className="mt-1 text-sm text-muted">
            {pickLocale(locale, {
              en: "Explore facial proportions, anatomy, photography and everyday care.",
              pl: "Odkrywaj naukę o proporcjach, anatomii i pielęgnacji twarzy.",
            })}
          </p>
        </div>
        <div className="relative w-full md:w-80">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
            aria-hidden
          />
          <Input
            type="search"
            data-testid="guides-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={pickLocale(locale, {
              en: "Search canthal tilt, fWHR, skincare…",
              pl: "Szukaj pojęć, np. canthal tilt, fWHR…",
            })}
            className="rounded-full bg-panel/80 pl-10 backdrop-blur-md"
          />
        </div>
      </div>

      {/* Category pills */}
      <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1" data-testid="guides-categories">
        {filterChips.map((chip) => {
          const active = category === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              onClick={() => setCategory(chip.id)}
              aria-pressed={active}
              className={cn(
                "focusring shrink-0 rounded-full border px-4 py-1.5 text-sm font-medium transition-colors",
                active
                  ? "border-ink bg-ink text-canvas shadow-sm"
                  : "border-line/70 bg-panel/75 text-muted hover:bg-raised hover:text-ink",
              )}
            >
              {chip.label}
            </button>
          );
        })}
      </div>

      {/* Featured Hero Guide */}
      <Glass
        className="flex flex-col items-start justify-between gap-6 p-6 md:flex-row md:items-center"
        data-testid="guides-hero"
      >
        <div className="max-w-xl space-y-3">
          <div className="inline-flex items-center gap-2 rounded-full bg-panel/80 px-3 py-1 text-2xs font-semibold uppercase tracking-wider text-muted">
            <Camera className="h-3 w-3 text-accent" aria-hidden />
            {pickLocale(locale, { en: "Essentials · 3 min", pl: "Podstawy · 3 min" })}
          </div>
          <h2 className="text-xl font-semibold tracking-tight text-ink sm:text-2xl">
            {pickLocale(locale, {
              en: "2m photo protocol — how to capture repeatable scans",
              pl: "Protokół zdjęcia 2m — jak robić powtarzalne skany",
            })}
          </h2>
          <p className="text-sm leading-relaxed text-muted">
            {pickLocale(locale, {
              en: "Learn why lens distance and camera height matter for 3D proportion accuracy and how to avoid perspective distortion.",
              pl: "Dowiedz się, dlaczego odległość i kąt obiektywu decydują o dokładności pomiarów 3D i jak uniknąć zniekształceń perspektywy.",
            })}
          </p>
          <button
            type="button"
            onClick={() => setProtocolOpen(true)}
            data-testid="guides-hero-cta"
            className="focusring inline-flex h-10 items-center gap-2 rounded-full bg-ink px-5 text-sm font-medium text-canvas transition-colors hover:bg-ink/90"
          >
            <span>{pickLocale(locale, { en: "Read guide", pl: "Czytaj poradnik" })}</span>
            <ArrowRight className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <ProtocolGraphic />
      </Glass>

      {/* Editorial Grid */}
      {filtered.length === 0 ? (
        <Glass className="p-8 text-center">
          <p className="text-sm font-medium text-ink">
            {pickLocale(locale, { en: "No articles match your filter.", pl: "Brak artykułów pasujących do filtra." })}
          </p>
          <p className="mt-1 text-xs text-muted">
            {pickLocale(locale, {
              en: "Try clearing your search or choosing another category.",
              pl: "Spróbuj wyczyścić wyszukiwanie lub wybrać inną kategorię.",
            })}
          </p>
        </Glass>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="guides-grid">
          {filtered.map((entry) => {
            const saved = bookmarks.includes(entry.id);
            const mins = readTimeMinutes(entry);
            return (
              <article
                key={entry.id}
                data-testid={`guide-card-${entry.id}`}
                className="group relative flex flex-col overflow-hidden rounded-2xl border border-line/70 bg-panel/85 shadow-sm backdrop-blur-xl transition-all hover:-translate-y-0.5 hover:shadow-md"
              >
                <div className="relative">
                  <CategoryAccent category={entry.category} />
                  <div className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-white/85 px-2.5 py-1 text-2xs font-semibold uppercase tracking-wide text-ink backdrop-blur-md">
                    <span>{categoryLabels[entry.category]}</span>
                    <span className="text-faint">·</span>
                    <span className="inline-flex items-center gap-0.5 text-muted">
                      <Clock className="h-2.5 w-2.5" aria-hidden />
                      {mins} min
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleBookmark(entry.id)}
                    aria-label={pickLocale(locale, {
                      en: saved ? "Remove bookmark" : "Bookmark article",
                      pl: saved ? "Usuń z zapisanych" : "Zapisz artykuł",
                    })}
                    aria-pressed={saved}
                    className={cn(
                      "focusring absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-white/85 backdrop-blur-md transition-colors hover:bg-white",
                      saved ? "text-accent" : "text-muted hover:text-ink",
                    )}
                  >
                    <Bookmark className={cn("h-4 w-4", saved && "fill-current")} aria-hidden />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setActiveArticle(entry)}
                  className="focusring flex flex-1 flex-col items-start gap-2 p-4 text-left"
                >
                  <h3 className="text-[15px] font-semibold leading-snug text-ink group-hover:text-accent">
                    {locale === "pl" ? entry.plTerm : entry.term}
                  </h3>
                  <p className="line-clamp-3 text-xs leading-relaxed text-muted">
                    {pickLocale(locale, entry.beginnerSummary)}
                  </p>
                </button>
              </article>
            );
          })}
        </div>
      )}

      {/* Curated community guides */}
      <section className="space-y-3 pt-4">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-accent" aria-hidden />
          <h2 className="text-lg font-semibold tracking-tight text-ink">
            {pickLocale(locale, { en: "More reading", pl: "Polecane poradniki" })}
          </h2>
        </div>
        <GuidesTab />
      </section>

      {/* Clean Article Reader Modal */}
      {activeArticle && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/30 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          data-testid="guide-reader-modal"
          onClick={() => setActiveArticle(null)}
        >
          <div
            className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-line/80 bg-panel p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={CATEGORY_TONE[activeArticle.category]}>{categoryLabels[activeArticle.category]}</Badge>
                <span className="inline-flex items-center gap-1 text-xs text-muted">
                  <Clock className="h-3 w-3" aria-hidden />
                  {readTimeMinutes(activeArticle)} min
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => toggleBookmark(activeArticle.id)}
                  aria-label={pickLocale(locale, { en: "Bookmark", pl: "Zapisz" })}
                  className={cn(
                    "focusring flex h-9 w-9 items-center justify-center rounded-full border border-line bg-canvas",
                    bookmarks.includes(activeArticle.id) ? "text-accent" : "text-muted hover:text-ink",
                  )}
                >
                  <Bookmark
                    className={cn("h-4 w-4", bookmarks.includes(activeArticle.id) && "fill-current")}
                    aria-hidden
                  />
                </button>
                <button
                  type="button"
                  onClick={() => setActiveArticle(null)}
                  aria-label={pickLocale(locale, { en: "Close", pl: "Zamknij" })}
                  className="focusring flex h-9 w-9 items-center justify-center rounded-full border border-line bg-canvas text-muted hover:text-ink"
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </div>
            </div>

            <h2 className="mt-4 text-2xl font-semibold tracking-tight text-ink">
              {locale === "pl" ? activeArticle.plTerm : activeArticle.term}
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-ink/90">
              {pickLocale(locale, activeArticle.beginnerSummary)}
            </p>

            <div className="mt-5 rounded-2xl border border-line/70 bg-canvas/70 p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted">
                {pickLocale(locale, { en: "In depth", pl: "Szczegóły" })}
              </p>
              <p className="mt-1.5 text-sm leading-relaxed text-ink/90">
                {pickLocale(locale, activeArticle.proDetail)}
              </p>
            </div>

            <div className="mt-4 rounded-2xl border border-good/30 bg-good/5 p-4">
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-good">
                <Sparkles className="h-3.5 w-3.5" aria-hidden />
                {pickLocale(locale, { en: "What helps", pl: "Co realnie pomaga" })}
              </p>
              <p className="mt-1.5 text-sm leading-relaxed text-ink/90">
                {pickLocale(locale, activeArticle.improvesWith)}
              </p>
            </div>

            {activeArticle.metricIds.some((id) => Boolean(METRIC_BY_ID[id])) && (
              <div className="mt-5 flex justify-end">
                <Link
                  to="/new"
                  onClick={() => setActiveArticle(null)}
                  className="focusring inline-flex h-10 items-center gap-1.5 rounded-full bg-ink px-4 text-sm font-medium text-canvas"
                >
                  <span>{pickLocale(locale, { en: "Scan this metric", pl: "Zmierz w skanie 3D" })}</span>
                  <ArrowUpRight className="h-4 w-4" aria-hidden />
                </Link>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Photo Protocol Modal */}
      {protocolOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/30 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          data-testid="guides-protocol-modal"
          onClick={() => setProtocolOpen(false)}
        >
          <div
            className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-line/80 bg-panel p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <h2 className="text-xl font-semibold tracking-tight text-ink">
                {pickLocale(locale, { en: "Photo acquisition protocol", pl: "Protokół robienia zdjęć" })}
              </h2>
              <button
                type="button"
                onClick={() => setProtocolOpen(false)}
                aria-label={pickLocale(locale, { en: "Close", pl: "Zamknij" })}
                className="focusring flex h-9 w-9 items-center justify-center rounded-full border border-line bg-canvas text-muted hover:text-ink"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
            <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {PHOTO_PROTOCOL_STEPS.map((step) => (
                <div key={step.id} className="rounded-2xl border border-line/70 bg-canvas/70 p-4">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                    <span>{pickLocale(locale, step.title)}</span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted">{pickLocale(locale, step.body)}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </Page>
  );
}
