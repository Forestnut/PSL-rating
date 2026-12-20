import * as React from "react";
import { Link } from "react-router";
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Camera,
  CheckCircle2,
  Search,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { METRIC_BY_ID } from "@facelab/domain/metrics/registry";
import { Page } from "@/components/layout/Page";
import { GuidesTab } from "@/components/social/GuidesTab";
import { Glass } from "@/components/ui/Glass";
import { Callout, Panel, SectionHeader } from "@/components/ui/Surfaces";
import { Input, SegmentedControl } from "@/components/ui/Controls";
import { Badge, type Tone } from "@/components/ui/Indicators";
import { Button } from "@/components/ui/Button";
import { pickLocale, useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  GLOSSARY,
  GLOSSARY_CATEGORIES,
  PHOTO_PROTOCOL_STEPS,
  searchGlossary,
  type GlossaryCategory,
  type GlossaryCategoryFilter,
} from "@/data/glossary";

const CATEGORY_TONE: Record<GlossaryCategory, Tone> = {
  harmony: "accent",
  eyes: "measured",
  jaw: "manual",
  profile: "neutral",
  proportions: "good",
  softMaxing: "warn",
};

export interface GuidesPageProps {
  initialLevel?: "beginner" | "pro";
}

export default function GuidesPage({ initialLevel = "beginner" }: GuidesPageProps) {
  const locale = useLocale();
  const [level, setLevel] = React.useState<"beginner" | "pro">(initialLevel);
  const [category, setCategory] = React.useState<GlossaryCategoryFilter>("all");
  const [query, setQuery] = React.useState("");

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
    <Page className="gap-6 pb-16">
      <Glass className="p-5 sm:p-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="accent">
                <BookOpen className="h-3 w-3" aria-hidden />
                {pickLocale(locale, { en: "Knowledge base", pl: "Baza wiedzy" })}
              </Badge>
              <Badge tone="good">{pickLocale(locale, { en: "EN / PL", pl: "PL / EN" })}</Badge>
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
              {pickLocale(locale, {
                en: "Facial geometry & aesthetics guide",
                pl: "Przewodnik po geometrii i estetyce twarzy",
              })}
            </h1>
            <p className="text-md leading-relaxed text-muted">
              {pickLocale(locale, {
                en: "Switch between plain-language summaries and clinical or PSL terminology. Every entry separates fixed bone proportions from realistic grooming, skincare, posture, and photo-accuracy levers.",
                pl: "Przełączaj między prostym opisem a terminologią kliniczną i PSL. Każde hasło uczciwie oddziela stałą budowę kostną od realnych zmian stylu życia, pielęgnacji, postawy i poprawności zdjęcia.",
              })}
            </p>
          </div>

          <div className="flex flex-col gap-3 lg:items-end">
            <div data-testid="guides-level-toggle" className="max-w-full">
              <SegmentedControl
                value={level}
                onChange={setLevel}
                wrap
                options={[
                  {
                    value: "beginner",
                    label: pickLocale(locale, {
                      en: "Beginner (plain language)",
                      pl: "Początkujący (prosty język)",
                    }),
                  },
                  {
                    value: "pro",
                    label: pickLocale(locale, {
                      en: "Pro / Looksmaxer (clinical & PSL terms)",
                      pl: "Pro / Looksmaxer (terminy kliniczne i PSL)",
                    }),
                  },
                ]}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href="#photo-protocol"
                className="focusring inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-raised px-3 text-sm font-medium text-ink transition-colors hover:border-faint/60"
              >
                <Camera className="h-3.5 w-3.5 text-accent" aria-hidden />
                {pickLocale(locale, { en: "Photo protocol", pl: "Protokół zdjęć" })}
              </a>
              <Link
                to="/library"
                className="focusring inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-raised px-3 text-sm font-medium text-ink transition-colors hover:border-faint/60"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-muted" aria-hidden />
                {pickLocale(locale, { en: "Metric library", pl: "Biblioteka metryk" })}
              </Link>
              <Link
                to="/new"
                className="focusring inline-flex h-8 items-center gap-1.5 rounded-lg bg-ink px-3.5 text-sm font-medium text-canvas transition-colors hover:bg-ink/85"
              >
                {pickLocale(locale, { en: "Measure your photo", pl: "Zmierz swoje zdjęcie" })}
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            </div>
          </div>
        </div>
      </Glass>

      <Panel className="space-y-3 p-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="relative w-full md:max-w-sm">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
              aria-hidden
            />
            <Input
              data-testid="guides-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={pickLocale(locale, {
                en: "Search terms (e.g. canthal tilt, gonial, E-line)…",
                pl: "Szukaj pojęć (np. canthal tilt, gonial, E-line)…",
              })}
              aria-label={pickLocale(locale, {
                en: "Search glossary terms",
                pl: "Szukaj haseł słownika",
              })}
              className="h-9 pl-9"
            />
          </div>
          <div className="text-sm text-muted">
            {pickLocale(locale, {
              en: `Showing ${filtered.length} of ${GLOSSARY.length} concepts`,
              pl: `Pokazano ${filtered.length} z ${GLOSSARY.length} pojęć`,
            })}
          </div>
        </div>

        <div
          className="no-scrollbar flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label={pickLocale(locale, { en: "Filter by category", pl: "Filtruj według kategorii" })}
        >
          {filterChips.map((chip) => {
            const active = category === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                aria-pressed={active}
                onClick={() => setCategory(chip.id)}
                className={cn(
                  "focusring rounded-full border px-3 py-1 text-sm font-medium transition-colors",
                  active
                    ? "border-ink bg-ink text-canvas"
                    : "border-line bg-raised/60 text-muted hover:border-faint/60 hover:text-ink",
                )}
              >
                {chip.label}
              </button>
            );
          })}
        </div>
      </Panel>

      {filtered.length > 0 ? (
        <div className="grid gap-4 md:grid-cols-2">
          {filtered.map((entry) => {
            const primaryTitle = locale === "pl" ? entry.plTerm : entry.term;
            const secondaryTitle = locale === "pl" ? entry.term : entry.plTerm;
            const bodyCopy = level === "pro" ? entry.proDetail[locale] : entry.beginnerSummary[locale];
            return (
              <Panel key={entry.id} as="article" className="flex flex-col justify-between gap-4 p-5">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={CATEGORY_TONE[entry.category]}>{categoryLabels[entry.category]}</Badge>
                        {level === "pro" && (
                          <Badge tone={entry.difficulty === "pro" ? "manual" : "neutral"}>
                            {entry.difficulty === "pro"
                              ? pickLocale(locale, { en: "Clinical / PSL", pl: "Kliniczny / PSL" })
                              : pickLocale(locale, { en: "Core", pl: "Podstawowy" })}
                          </Badge>
                        )}
                      </div>
                      <h2 className="text-lg font-semibold leading-snug text-ink">{primaryTitle}</h2>
                      <p className="text-xs text-faint">
                        {secondaryTitle}
                        {level === "pro" && entry.aka ? ` · ${entry.aka}` : ""}
                      </p>
                    </div>
                  </div>

                  <p className="text-base leading-relaxed text-ink">{bodyCopy}</p>

                  <div className="panel-inset space-y-2 p-3 text-sm">
                    <div>
                      <span className="micro-label block">
                        {pickLocale(locale, { en: "Typical reference range", pl: "Typowy zakres odniesienia" })}
                      </span>
                      <span className="mt-0.5 block font-medium text-ink">{entry.typicalRange[locale]}</span>
                    </div>
                    <div>
                      <span className="micro-label block">
                        {pickLocale(locale, {
                          en: "What actually changes it (bone vs soft-maxing)",
                          pl: "Co realnie na to wpływa (kość vs soft-maxing)",
                        })}
                      </span>
                      <span className="mt-0.5 block leading-relaxed text-muted">{entry.improvesWith[locale]}</span>
                    </div>
                    <div className="flex items-start gap-2 pt-0.5 text-xs leading-relaxed text-faint">
                      <Camera className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" aria-hidden />
                      <span>{entry.photoTip[locale]}</span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                  <div className="flex min-w-0 flex-wrap gap-1">
                    {entry.metricIds.length > 0 ? (
                      entry.metricIds.slice(0, 3).map((metricId) => {
                        const metric = METRIC_BY_ID[metricId];
                        return (
                          <Link
                            key={metricId}
                            to="/library"
                            className="focusring inline-flex items-center rounded border border-line bg-raised/70 px-2 py-0.5 text-xs text-muted transition-colors hover:border-faint/60 hover:text-ink"
                            title={metric?.label ?? metricId}
                          >
                            {level === "pro"
                              ? (metric?.abbreviation ?? metric?.label ?? metricId)
                              : (metric?.label ?? metricId)}
                          </Link>
                        );
                      })
                    ) : (
                      <Link
                        to="/new"
                        className="focusring inline-flex items-center gap-1 rounded border border-line bg-raised/70 px-2 py-0.5 text-xs text-muted transition-colors hover:border-faint/60 hover:text-ink"
                      >
                        <Sparkles className="h-3 w-3 text-accent" aria-hidden />
                        {pickLocale(locale, { en: "Rated in Features tab", pl: "Oceniane w zakładce Cechy" })}
                      </Link>
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-xs font-medium">
                    <Link to="/library" className="text-muted hover:text-ink">
                      {pickLocale(locale, { en: "Library", pl: "Biblioteka" })}
                    </Link>
                    <Link to="/new" className="inline-flex items-center gap-1 text-accent hover:underline">
                      {pickLocale(locale, { en: "Analyze", pl: "Analizuj" })}
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                    </Link>
                  </div>
                </div>
              </Panel>
            );
          })}
        </div>
      ) : (
        <Callout tone="neutral" title={pickLocale(locale, { en: "No matching terms", pl: "Brak pasujących haseł" })}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>
              {pickLocale(locale, {
                en: "Try a shorter keyword or switch back to All categories.",
                pl: "Spróbuj krótszego hasła lub przełącz filtr kategorii na Wszystkie.",
              })}
            </span>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setQuery("");
                setCategory("all");
              }}
            >
              {pickLocale(locale, { en: "Reset filters", pl: "Resetuj filtry" })}
            </Button>
          </div>
        </Callout>
      )}

      <section id="photo-protocol" className="scroll-mt-24 space-y-4">
        <SectionHeader
          eyebrow={pickLocale(locale, { en: "Photo acquisition protocol", pl: "Protokół fotograficzny" })}
          title={pickLocale(locale, {
            en: "How to take photos that don't lie",
            pl: "Jak robić zdjęcia, które nie przekłamują pomiarów",
          })}
          description={pickLocale(locale, {
            en: "Camera distance, lens focal length, and head tilt move measured ratios more than almost any real change. Follow these four steps for repeatable results.",
            pl: "Odległość aparatu, ogniskowa obiektywu i pochylenie głowy zmieniają wyniki bardziej niż większość realnych różnic. Trzymaj się czterech zasad poniżej.",
          })}
        />

        <Callout
          tone="accent"
          icon={<Camera className="h-4 w-4 text-accent" aria-hidden />}
          title={pickLocale(locale, {
            en: "Why selfie distance skews your score",
            pl: "Dlaczego selfie z bliska zniekształca ocenę",
          })}
        >
          {pickLocale(locale, {
            en: "At arm's length (~35 cm), perspective projection makes the center of your face (nose and lips) look larger while hiding your ears, cheekbones, and jaw corners behind perspective falloff. Stepping back to 1.5 m+ fixes this instantly.",
            pl: "Z odległości wyciągniętej ręki (~35 cm) perspektywa optycznie powiększa nos i usta, a chowa uszy, kości jarzmowe oraz kąty żuchwy. Odsunięcie aparatu na 1,5 m+ eliminuje ten efekt.",
          })}
        </Callout>

        <div className="grid gap-4 md:grid-cols-2">
          {PHOTO_PROTOCOL_STEPS.map((step) => (
            <Panel key={step.id} className="flex flex-col justify-between gap-3 p-4">
              <div className="space-y-2">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-good" aria-hidden />
                  <h3 className="text-md font-semibold text-ink">{step.title[locale]}</h3>
                </div>
                <p className="text-base leading-relaxed text-muted">{step.body[locale]}</p>
              </div>
              <div className="panel-inset flex items-start gap-2 px-3 py-2 text-xs leading-relaxed text-faint">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" aria-hidden />
                <span>
                  <strong className="font-medium text-ink">
                    {pickLocale(locale, { en: "Avoid: ", pl: "Unikaj: " })}
                  </strong>
                  {step.avoid[locale]}
                </span>
              </div>
            </Panel>
          ))}
        </div>
      </section>

      <section className="space-y-4" data-testid="guides-curated-checklists">
        <GuidesTab compact />
      </section>

      <Glass className="flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="min-w-0 space-y-1">
          <h2 className="text-lg font-semibold text-ink">
            {pickLocale(locale, {
              en: "Ready to measure your own ratios?",
              pl: "Gotowy, by zmierzyć własne proporcje?",
            })}
          </h2>
          <p className="text-sm text-muted">
            {pickLocale(locale, {
              en: "Photos stay locally in your browser. Nothing is uploaded unless you explicitly opt into cloud sync or friend groups.",
              pl: "Zdjęcia zostają lokalnie w Twojej przeglądarce. Nic nie trafia na serwer bez Twojej wyraźnej zgody.",
            })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/library"
            className="focusring inline-flex h-10 items-center rounded-full border border-line bg-raised px-4 text-sm font-medium text-ink transition-colors hover:border-faint/60"
          >
            {pickLocale(locale, { en: "Explore Metric Library", pl: "Przeglądaj Bibliotekę metryk" })}
          </Link>
          <Link
            to="/new"
            className="focusring inline-flex h-10 items-center gap-1.5 rounded-full bg-ink px-5 text-sm font-medium text-canvas transition-colors hover:bg-ink/85"
          >
            {pickLocale(locale, { en: "Start free analysis", pl: "Rozpocznij darmową analizę" })}
            <ArrowUpRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>
      </Glass>
    </Page>
  );
}
