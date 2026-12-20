import * as React from "react";
import { Link } from "react-router";
import { motion } from "motion/react";
import {
  ArrowRight,
  BookOpen,
  Camera,
  Check,
  Crosshair,
  Gauge,
  Globe,
  HardDrive,
  Lock,
  ScanFace,
  Shield,
  Sparkles,
  TrendingUp,
  Users,
} from "lucide-react";
import { BrandMark } from "@/components/layout/BrandMark";
import { HeroFace3D, type HeroProbeId } from "@/components/landing/HeroFace3D";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { Badge } from "@/components/ui/Indicators";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { pickLocale, useLocale, useLocaleStore } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { cloudConfig } from "@/lib/supabase";

type Probe = {
  id: HeroProbeId;
  label: { en: string; pl: string };
  value: string;
  note: { en: string; pl: string };
};

const PROBES: Probe[] = [
  {
    id: "thirds",
    label: { en: "Facial thirds", pl: "Tercje twarzy" },
    value: "32 / 31 / 37 %",
    note: {
      en: "Hairline to brow, brow to nose, nose to chin.",
      pl: "Linia włosów do brwi, brwi do nosa, nos do brody.",
    },
  },
  {
    id: "eyes",
    label: { en: "Eye spacing", pl: "Rozstaw oczu" },
    value: "0.98 × eye width",
    note: {
      en: "The gap between the eyes compared to one eye width.",
      pl: "Odstęp między oczami względem szerokości jednego oka.",
    },
  },
  {
    id: "jaw",
    label: { en: "Jaw angle", pl: "Kąt żuchwy" },
    value: "126°",
    note: {
      en: "The angle where the jaw turns from the ear toward the chin.",
      pl: "Kąt załamania żuchwy od ucha w stronę podbródka.",
    },
  },
];

const STEPS = [
  {
    icon: Camera,
    step: "01",
    title: { en: "Live guided scan", pl: "Skan twarzy na żywo" },
    text: {
      en: "Look straight ahead, then gently turn to profile. Our FaceID-style ring checks framing and lighting automatically.",
      pl: "Spójrz prosto w kamerę, a potem delikatnie obróć głowę. Pierścień w stylu FaceID sam sprawdzi kadr i światło.",
    },
  },
  {
    icon: Crosshair,
    step: "02",
    title: { en: "Instant 3D mapping", pl: "Natychmiastowa mapa 3D" },
    text: {
      en: "51+ landmarks are mapped directly in your browser. Fine-tune any point with a precision magnifier if you want.",
      pl: "51+ punktów wykrywanych jest bezpośrednio w przeglądarce. Dowolny punkt możesz poprawić precyzyjną lupą.",
    },
  },
  {
    icon: Gauge,
    step: "03",
    title: { en: "Clear score & plan", pl: "Czytelny wynik i plan" },
    text: {
      en: "Get an honest breakdown, interactive 3D preview, and practical glow-up steps ranked by what actually matters.",
      pl: "Otrzymasz uczciwe podsumowanie, interaktywny podgląd 3D i konkretny plan działań według realnego wpływu.",
    },
  },
];

const SHOWCASE = [
  {
    icon: ScanFace,
    tag: { en: "Instant", pl: "Natychmiastowe" },
    title: { en: "Deterministic 51+ landmarks", pl: "Deterministyczne 51+ punktów" },
    text: {
      en: "Every proportion and angle comes from real geometry on your photo. Same points always yield the exact same score.",
      pl: "Każda proporcja i kąt wynika z realnej geometrii zdjęcia. Ten sam układ punktów zawsze daje ten sam wynik.",
    },
  },
  {
    icon: Globe,
    tag: { en: "Interactive 3D", pl: "Interaktywne 3D" },
    title: { en: "Textured 3D face preview", pl: "Teksturowany podgląd twarzy 3D" },
    text: {
      en: "Orbit a smooth 3D mesh built right from your scan with live balance lines and symmetry overlays.",
      pl: "Obracaj gładką siatkę 3D zbudowaną z Twojego skanu z liniami proporcji i balansu nałożonymi na żywo.",
    },
  },
  {
    icon: TrendingUp,
    tag: { en: "Track progress", pl: "Śledź postępy" },
    title: { en: "Comparison & Consistency", pl: "Porównania i konsekwencja" },
    text: {
      en: "Save milestones, compare before and after with an interactive slider, and test changes in What-If mode.",
      pl: "Zapisuj kamienie milowe, porównuj przed i po suwakiem oraz testuj scenariusze w trybie symulacji.",
    },
  },
  {
    icon: Users,
    tag: { en: "Private sharing", pl: "Prywatne udostępnianie" },
    title: { en: "Friend groups & Share card", pl: "Grupy znajomych i karta wyników" },
    text: {
      en: "Share zero-photo score cards via link or run private invite-only comparisons with explicit consent.",
      pl: "Udostępniaj karty wyników bez zdjęć jednym linkiem albo porównuj się w prywatnych grupach za zgodą.",
    },
  },
];

const PRIVACY = [
  {
    icon: HardDrive,
    title: { en: "Photos stay on your device", pl: "Zdjęcia zostają u Ciebie" },
    text: {
      en: "Your scans and portraits live privately in browser storage. Nothing leaves your device unless you choose to share.",
      pl: "Skan i zdjęcia zapisują się lokalnie w pamięci przeglądarki. Nic nie opuszcza urządzenia bez Twojej zgody.",
    },
  },
  {
    icon: Lock,
    title: { en: "No account required", pl: "Bez zakładania konta" },
    text: {
      en: "Try the full scan immediately. Create an optional account only for cloud sync, community, or private groups.",
      pl: "Zrób pierwszy skan od razu. Opcjonalne konto przydaje się tylko do synchronizacji, społeczności i grup.",
    },
  },
  {
    icon: Sparkles,
    title: { en: "Smart, honest AI", pl: "Mądre i uczciwe AI" },
    text: {
      en: "Chat with our built-in assistant offline at $0, or connect your own key. Core measurements work without AI.",
      pl: "Rozmawiaj z wbudowanym asystentem offline za 0 zł albo podepnij własny klucz. Pomiary działają bez AI.",
    },
  },
];

type PlanRow = {
  feature: { en: string; pl: string };
  free: { en: string; pl: string };
  pro: { en: string; pl: string };
};

const PLAN_ROWS: PlanRow[] = [
  {
    feature: { en: "Live FaceID-style scan & 51+ landmarks", pl: "Skan w stylu FaceID i 51+ punktów" },
    free: { en: "Unlimited, local", pl: "Bez limitu, lokalnie" },
    pro: { en: "Unlimited, local + sync", pl: "Bez limitu, lokalnie + synch." },
  },
  {
    feature: { en: "3D preview & What-If simulator", pl: "Podgląd 3D i symulator zmian" },
    free: { en: "Included", pl: "W cenie (0 zł)" },
    pro: { en: "Included", pl: "W cenie" },
  },
  {
    feature: { en: "Before/After slider & Share cards", pl: "Suwak Przed/Po i karty /share" },
    free: { en: "Included", pl: "W cenie (0 zł)" },
    pro: { en: "Included + Creator presets", pl: "W cenie + presety Creator" },
  },
  {
    feature: { en: "Encrypted multi-device backup", pl: "Szyfrowana kopia między urządzeniami" },
    free: { en: "Manual JSON backup", pl: "Ręczny eksport JSON" },
    pro: { en: "Planned automatic sync", pl: "Planowana synch. automatyczna" },
  },
  {
    feature: { en: "AI coach & assistant", pl: "Asystent i trener AI" },
    free: { en: "Built-in offline / BYOK", pl: "Offline wbudowane / BYOK" },
    pro: { en: "Planned monthly credits", pl: "Planowane kredyty miesięczne" },
  },
];

export default function WelcomePage() {
  const reduced = useReducedMotion();
  const locale = useLocale();
  const toggleLocale = useLocaleStore((s) => s.toggleLocale);
  const [probeId, setProbeId] = React.useState<HeroProbeId>(PROBES[0]!.id);
  const probe = PROBES.find((item) => item.id === probeId) ?? PROBES[0]!;

  React.useEffect(() => {
    useLocaleStore.getState().hydrate();
  }, []);

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <header className="sticky top-0 z-30 border-b border-line/70 bg-canvas/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-[1160px] items-center justify-between gap-3 px-4 lg:px-6">
          <div className="flex items-center gap-7">
            <Link to="/welcome" className="focusring flex items-center gap-2 rounded-full">
              <BrandMark className="h-6 w-6" />
              <span className="text-sm font-semibold tracking-[0.18em] text-ink">FACELAB</span>
            </Link>
            <nav
              aria-label={pickLocale(locale, { en: "Landing sections", pl: "Sekcje strony" })}
              className="hidden items-center gap-5 text-sm font-medium text-muted md:flex"
            >
              <a href="#how" className="focusring rounded-full px-2 py-1 transition-colors hover:text-ink">
                {pickLocale(locale, { en: "How it works", pl: "Jak to działa" })}
              </a>
              <a href="#privacy" className="focusring rounded-full px-2 py-1 transition-colors hover:text-ink">
                {pickLocale(locale, { en: "Privacy", pl: "Prywatność" })}
              </a>
              <a href="#plans" className="focusring rounded-full px-2 py-1 transition-colors hover:text-ink">
                {pickLocale(locale, { en: "Free & Pro", pl: "Darmowy i Pro" })}
              </a>
              <Link to="/guides" className="focusring rounded-full px-2 py-1 transition-colors hover:text-ink">
                {pickLocale(locale, { en: "Guides", pl: "Poradniki" })}
              </Link>
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleLocale}
              data-testid="locale-toggle"
              aria-label="Switch language"
              className="focusring inline-flex h-9 items-center gap-1.5 rounded-full border border-line bg-panel px-3 text-xs font-semibold tracking-wider text-ink transition-colors hover:bg-raised"
            >
              <Globe className="h-3.5 w-3.5 text-accent" aria-hidden />
              <span>{locale.toUpperCase()}</span>
            </button>
            <Link
              to="/account"
              className="focusring hidden h-9 items-center rounded-full px-3 text-sm font-medium text-muted transition-colors hover:text-ink sm:inline-flex"
            >
              {pickLocale(locale, { en: "Sign in", pl: "Zaloguj" })}
            </Link>
            <Link
              to="/app"
              className="focusring inline-flex h-9 items-center rounded-full bg-ink px-4 text-sm font-medium text-canvas transition-transform hover:-translate-y-0.5"
            >
              {pickLocale(locale, { en: "Open FaceLab", pl: "Otwórz FaceLab" })}
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1160px] space-y-24 px-4 pb-24 pt-12 lg:space-y-28 lg:px-6 lg:pt-16">
        <section className="grid items-center gap-12 lg:grid-cols-[1.08fr_0.92fr]">
          <div>
            <h1 className="text-[40px] font-semibold leading-[1.04] tracking-tight text-ink sm:text-6xl">
              {pickLocale(locale, {
                en: "Know your face. Own your glow-up.",
                pl: "Poznaj swoją twarz. Zaplanuj realny glow-up.",
              })}
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted">
              {pickLocale(locale, {
                en: "Scan your face in seconds right inside the browser. Get precise 3D proportions, a clear score, and realistic steps that actually improve how you look — with your photos staying private on your device.",
                pl: "Zeskanuj twarz w kilka sekund bezpośrednio w przeglądarce. Otrzymasz dokładne proporcje 3D, czytelny wynik i realistyczny plan zmian — a Twoje zdjęcia na zawsze zostają prywatnie na urządzeniu.",
              })}
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link
                to="/new"
                className="focusring tap-link inline-flex h-12 items-center gap-2 rounded-full bg-ink px-7 text-sm font-semibold text-canvas transition-transform hover:-translate-y-0.5"
              >
                <span>{pickLocale(locale, { en: "Start free analysis", pl: "Rozpocznij darmową analizę" })}</span>
                <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
              {cloudConfig.ok && (
                <Link
                  to="/account?mode=up"
                  data-testid="welcome-create-account"
                  className="focusring tap-link inline-flex h-12 items-center gap-2 rounded-full border border-line bg-panel px-5 text-sm font-medium text-ink transition-colors hover:bg-raised"
                >
                  <span>{pickLocale(locale, { en: "Create account (18+)", pl: "Załóż konto (18+)" })}</span>
                </Link>
              )}
              <Link
                to="/guides"
                className="focusring tap-link inline-flex h-12 items-center gap-2 rounded-full border border-line bg-panel px-5 text-sm font-medium text-ink transition-colors hover:bg-raised"
              >
                <BookOpen className="h-4 w-4 text-accent" aria-hidden />
                <span>{pickLocale(locale, { en: "Explore guides", pl: "Przeglądaj poradniki" })}</span>
              </Link>
              <a
                href="#interactive-demo"
                className="focusring tap-link px-3 text-sm font-medium text-muted hover:text-ink"
              >
                {pickLocale(locale, { en: "See interactive example", pl: "Zobacz przykład interaktywny" })}
              </a>
            </div>
            <div className="mt-8 flex flex-wrap items-center gap-6 text-sm text-muted">
              <span className="inline-flex items-center gap-2">
                <Check className="h-4 w-4 text-good" aria-hidden />
                {pickLocale(locale, { en: "100% free locally", pl: "100% za darmo lokalnie" })}
              </span>
              <span className="inline-flex items-center gap-2">
                <Lock className="h-4 w-4 text-accent" aria-hidden />
                {pickLocale(locale, { en: "Zero photo uploads", pl: "Zero wysyłania zdjęć" })}
              </span>
              <span className="inline-flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-accent" aria-hidden />
                {pickLocale(locale, { en: "Built-in offline AI", pl: "Wbudowane AI offline" })}
              </span>
            </div>
          </div>

          <div
            id="interactive-demo"
            className="scroll-mt-24 rounded-3xl border border-line/85 bg-panel p-4 shadow-panel sm:p-5"
            aria-label={pickLocale(locale, { en: "Interactive example", pl: "Przykład interaktywny" })}
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_148px]">
              <div className="aspect-[4/5] w-full overflow-hidden rounded-2xl">
                <HeroFace3D probe={probe.id} locale={locale} />
              </div>
              <div className="flex flex-col justify-between gap-4">
                <div className="rounded-2xl border border-line/80 bg-canvas p-3.5">
                  <div className="text-xs text-faint">
                    {pickLocale(locale, { en: "Example score", pl: "Przykładowy wynik" })}
                  </div>
                  <div className="numeric mt-0.5 text-4xl font-semibold tracking-tight text-ink">
                    <AnimatedNumber value={7.8} decimals={1} />
                  </div>
                  <div className="text-xs text-muted">
                    {pickLocale(locale, { en: "PSL scale, illustrative", pl: "Skala PSL, przykład" })}
                  </div>
                </div>
                <div
                  className="space-y-1.5"
                  role="tablist"
                  aria-label={pickLocale(locale, { en: "Measurements", pl: "Pomiary" })}
                >
                  {PROBES.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={item.id === probe.id}
                      onClick={() => setProbeId(item.id)}
                      className={cn(
                        "focusring w-full rounded-xl px-3 py-2 text-left text-xs font-medium transition-colors",
                        item.id === probe.id
                          ? "bg-ink text-canvas"
                          : "border border-line/70 bg-canvas text-muted hover:text-ink",
                      )}
                    >
                      {pickLocale(locale, item.label)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-baseline justify-between gap-2 px-1" aria-live="polite">
              <div className="numeric text-lg font-semibold text-ink">{probe.value}</div>
              <p className="text-sm text-muted">{pickLocale(locale, probe.note)}</p>
            </div>
          </div>
        </section>

        <section id="how" className="scroll-mt-24">
          <div className="max-w-xl">
            <h2 className="text-3xl font-semibold tracking-tight text-ink">
              {pickLocale(locale, { en: "How it works", pl: "Jak to działa" })}
            </h2>
            <p className="mt-2 text-base text-muted">
              {pickLocale(locale, {
                en: "From live camera to clear, actionable breakdown in under two minutes.",
                pl: "Od kamery na żywo do czytelnego wyniku i planu w niecałe dwie minuty.",
              })}
            </p>
          </div>
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {STEPS.map((step, index) => (
              <motion.div
                key={step.title.en}
                initial={reduced ? false : { opacity: 0, y: 14 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-60px" }}
                transition={{ type: "spring", stiffness: 220, damping: 26, delay: index * 0.08 }}
                className="rounded-2xl border border-line/85 bg-panel p-6 shadow-panel"
              >
                <div className="flex items-center justify-between">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-raised text-accent">
                    <step.icon className="h-5 w-5" aria-hidden />
                  </span>
                  <span className="numeric text-xs font-semibold tracking-widest text-faint">{step.step}</span>
                </div>
                <h3 className="mt-5 text-lg font-semibold text-ink">{pickLocale(locale, step.title)}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">{pickLocale(locale, step.text)}</p>
              </motion.div>
            ))}
          </div>
        </section>

        <section aria-labelledby="showcase-heading">
          <div className="max-w-2xl">
            <h2 id="showcase-heading" className="text-3xl font-semibold tracking-tight text-ink">
              {pickLocale(locale, {
                en: "Built for clarity, not black-box guesses.",
                pl: "Zaprojektowane pod przejrzystość, nie wróżenie z algorytmu.",
              })}
            </h2>
          </div>
          <div className="mt-8 grid gap-4 sm:grid-cols-2">
            {SHOWCASE.map((card) => (
              <div
                key={card.title.en}
                className="rounded-2xl border border-line/85 bg-panel p-6 shadow-panel transition-colors hover:border-faint/60"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-raised text-accent">
                    <card.icon className="h-5 w-5" aria-hidden />
                  </span>
                  <Badge tone="neutral">{pickLocale(locale, card.tag)}</Badge>
                </div>
                <h3 className="mt-5 text-lg font-semibold text-ink">{pickLocale(locale, card.title)}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">{pickLocale(locale, card.text)}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="privacy" className="scroll-mt-24 rounded-3xl border border-line/85 bg-panel p-6 sm:p-10">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="max-w-xl">
              <h2 className="text-3xl font-semibold tracking-tight text-ink">
                {pickLocale(locale, {
                  en: "Your photos stay yours.",
                  pl: "Twoje zdjęcia zostają u Ciebie.",
                })}
              </h2>
              <p className="mt-2 text-base text-muted">
                {pickLocale(locale, {
                  en: "Privacy is built into how FaceLab works — not buried in fine print.",
                  pl: "Prywatność to fundament działania FaceLab — nie drobny druk w regulaminie.",
                })}
              </p>
            </div>
            <Link
              to="/privacy"
              className="focusring inline-flex h-10 items-center gap-1.5 rounded-full border border-line bg-canvas px-4 text-sm font-medium text-ink hover:bg-raised"
            >
              <Shield className="h-4 w-4 text-accent" aria-hidden />
              {pickLocale(locale, { en: "Read privacy details", pl: "Szczegóły prywatności" })}
            </Link>
          </div>
          <div className="mt-8 grid gap-6 md:grid-cols-3">
            {PRIVACY.map((item) => (
              <div key={item.title.en} className="space-y-2">
                <item.icon className="h-5 w-5 text-accent" aria-hidden />
                <h3 className="text-base font-semibold text-ink">{pickLocale(locale, item.title)}</h3>
                <p className="text-sm leading-relaxed text-muted">{pickLocale(locale, item.text)}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="plans" className="scroll-mt-24" data-testid="welcome-plans">
          <div className="max-w-2xl">
            <h2 className="text-3xl font-semibold tracking-tight text-ink">
              {pickLocale(locale, {
                en: "Free Forever locally. Honest roadmap for Cloud Pro.",
                pl: "Lokalnie zawsze za darmo. Uczciwe plany Cloud Pro.",
              })}
            </h2>
            <p className="mt-2 text-base leading-relaxed text-muted">
              {pickLocale(locale, {
                en: "Every core scan and measurement runs at zero cost in your browser. Cloud Pro is planned for optional sync and managed AI — there is no checkout today.",
                pl: "Każdy skan i pomiar działa bez opłat w Twojej przeglądarce. Cloud Pro to planowany pakiet na synchronizację i zarządzane AI — dziś bez płatności.",
              })}
            </p>
          </div>

          <div className="mt-8 grid gap-4 md:grid-cols-2">
            <div className="flex h-full flex-col justify-between rounded-2xl border border-accent/40 bg-panel p-6 shadow-panel">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-lg font-semibold text-ink">
                    {pickLocale(locale, { en: "Free Forever", pl: "Darmowy na zawsze" })}
                  </span>
                  <Badge tone="good">{pickLocale(locale, { en: "Available today", pl: "Dostępny dziś" })}</Badge>
                </div>
                <div className="numeric mt-3 text-4xl font-semibold text-ink">
                  {pickLocale(locale, { en: "$0", pl: "0 zł" })}
                </div>
                <p className="mt-3 text-sm leading-relaxed text-muted">
                  {pickLocale(locale, {
                    en: "Runs locally on your device. Includes FaceID-style scanning, 51+ landmarks, 3D preview, before/after comparisons, zero-photo share cards, and offline AI.",
                    pl: "Działa lokalnie na urządzeniu. Zawiera skan w stylu FaceID, 51+ punktów, podgląd 3D, porównania Przed/Po, karty /share oraz AI offline.",
                  })}
                </p>
              </div>
              <div className="mt-6">
                <Link
                  to="/new"
                  className="focusring tap-link inline-flex h-11 items-center gap-2 rounded-full bg-ink px-6 text-sm font-medium text-canvas"
                >
                  <span>{pickLocale(locale, { en: "Start free analysis", pl: "Rozpocznij za darmo" })}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </Link>
              </div>
            </div>

            <div className="flex h-full flex-col justify-between rounded-2xl border border-line/85 bg-panel p-6 shadow-panel">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-lg font-semibold text-ink">
                    {pickLocale(locale, { en: "Cloud Pro (Planned)", pl: "Cloud Pro (Planowane)" })}
                  </span>
                  <Badge tone="neutral">{pickLocale(locale, { en: "No checkout yet", pl: "Bez płatności" })}</Badge>
                </div>
                <div className="numeric mt-3 text-4xl font-semibold text-ink">
                  {pickLocale(locale, { en: "Roadmap", pl: "W planach" })}
                </div>
                <p className="mt-3 text-sm leading-relaxed text-muted">
                  {pickLocale(locale, {
                    en: "Future tier for multi-device encrypted backup, managed Cloud AI coaching, extended profiles, and creator exports.",
                    pl: "Przyszły pakiet z szyfrowaną kopią na wielu urządzeniach, zarządzanym trenerem AI i eksportami Creator.",
                  })}
                </p>
              </div>
              <div className="mt-6 flex flex-wrap gap-2">
                <Link
                  to="/guides"
                  className="focusring tap-link inline-flex h-11 items-center rounded-full border border-line bg-canvas px-5 text-sm font-medium text-ink hover:bg-raised"
                >
                  {pickLocale(locale, { en: "Read guides", pl: "Czytaj poradniki" })}
                </Link>
                <Link
                  to="/account"
                  className="focusring tap-link inline-flex h-11 items-center rounded-full px-3 text-sm font-medium text-muted hover:text-ink"
                >
                  {pickLocale(locale, { en: "Optional cloud account", pl: "Opcjonalne konto" })}
                </Link>
              </div>
            </div>
          </div>

          <div className="mt-4 overflow-x-auto rounded-2xl border border-line/85 bg-panel p-1 shadow-panel">
            <table className="w-full min-w-[480px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-line text-xs text-faint">
                  <th className="px-4 py-3 font-medium">{pickLocale(locale, { en: "Capability", pl: "Funkcja" })}</th>
                  <th className="px-4 py-3 font-medium">{pickLocale(locale, { en: "Free Forever", pl: "Darmowy" })}</th>
                  <th className="px-4 py-3 font-medium">
                    {pickLocale(locale, { en: "Future Cloud Pro", pl: "Przyszły Cloud Pro" })}
                  </th>
                </tr>
              </thead>
              <tbody>
                {PLAN_ROWS.map((row) => (
                  <tr key={row.feature.en} className="border-b border-line/60 last:border-b-0">
                    <td className="px-4 py-3 font-medium text-ink">{pickLocale(locale, row.feature)}</td>
                    <td className="px-4 py-3 text-muted">
                      <span className="inline-flex items-center gap-1.5">
                        <Check className="h-3.5 w-3.5 shrink-0 text-good" aria-hidden />
                        <span>{pickLocale(locale, row.free)}</span>
                      </span>
                    </td>
                    <td className="px-4 py-3 text-muted">{pickLocale(locale, row.pro)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="rounded-3xl border border-line/85 bg-panel px-6 py-14 text-center shadow-panel">
          <h2 className="text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
            {pickLocale(locale, { en: "Ready for your first scan?", pl: "Gotowy na pierwszy skan?" })}
          </h2>
          <p className="mx-auto mt-3 max-w-md text-muted">
            {pickLocale(locale, {
              en: "Takes under two minutes. Experimental aesthetic assessment for 18+ self-study, not medical advice.",
              pl: "Trwa niecałe dwie minuty. Eksperymentalna ocena estetyczna dla osób 18+, a nie porada medyczna.",
            })}
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/new"
              className="focusring tap-link inline-flex h-12 items-center gap-2 rounded-full bg-ink px-7 text-sm font-semibold text-canvas transition-transform hover:-translate-y-0.5"
            >
              <span>{pickLocale(locale, { en: "Start free analysis", pl: "Rozpocznij darmową analizę" })}</span>
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
            <Link
              to="/guides"
              className="focusring tap-link inline-flex h-12 items-center rounded-full border border-line bg-canvas px-6 text-sm font-medium text-ink hover:bg-raised"
            >
              {pickLocale(locale, { en: "Explore guides", pl: "Przeglądaj poradniki" })}
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-line/70 px-4 py-8 lg:px-6">
        <div className="mx-auto flex max-w-[1160px] flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2 text-xs leading-relaxed text-faint">
            <Shield className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" aria-hidden />
            <span>
              {pickLocale(locale, {
                en: "FaceLab — experimental facial anthropometry (18+). Not a medical device or diagnosis.",
                pl: "FaceLab — eksperymentalna antropometria twarzy (18+). Nie jest wyrobem medycznym ani diagnozą.",
              })}
            </span>
          </div>
          <nav
            aria-label={pickLocale(locale, { en: "Footer links", pl: "Linki stopki" })}
            className="flex flex-wrap items-center gap-4 text-sm font-medium text-muted"
          >
            <Link to="/privacy" className="focusring tap-link rounded px-1 hover:text-ink">
              {pickLocale(locale, { en: "Privacy & RODO", pl: "Prywatność i RODO" })}
            </Link>
            <Link to="/terms" className="focusring tap-link rounded px-1 hover:text-ink">
              {pickLocale(locale, { en: "Terms (18+)", pl: "Regulamin (18+)" })}
            </Link>
            <Link to="/guides" className="focusring tap-link rounded px-1 hover:text-ink">
              {pickLocale(locale, { en: "Guides", pl: "Poradniki" })}
            </Link>
            <Link to="/account" className="focusring tap-link rounded px-1 hover:text-ink">
              {pickLocale(locale, { en: "Account", pl: "Konto" })}
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
