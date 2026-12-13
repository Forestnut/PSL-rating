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
import { Glass } from "@/components/ui/Glass";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { Badge } from "@/components/ui/Indicators";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { pickLocale, useLocale, useLocaleStore, type Locale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** The page for someone who has not used FaceLab yet: what it does, shown on an illustrated face. */

type Probe = {
  id: "thirds" | "eyes" | "jaw";
  label: { en: string; pl: string };
  value: string;
  note: { en: string; pl: string };
  /** SVG drawn over the face when the probe is selected. */
  overlay: React.ReactNode;
};

const stroke = { stroke: "rgb(var(--accent))", strokeWidth: 2, fill: "none", strokeLinecap: "round" as const };

const PROBES: Probe[] = [
  {
    id: "thirds",
    label: { en: "Facial thirds", pl: "Tercje twarzy" },
    value: "32 / 31 / 37 %",
    note: {
      en: "Hairline to brow, brow to nose, nose to chin.",
      pl: "Linia włosów do brwi, brwi do nosa, nos do brody.",
    },
    overlay: (
      <>
        {[96, 188, 282, 408].map((y) => (
          <line key={y} x1="70" x2="330" y1={y} y2={y} {...stroke} strokeDasharray="5 5" />
        ))}
      </>
    ),
  },
  {
    id: "eyes",
    label: { en: "Eye spacing", pl: "Rozstaw oczu" },
    value: "0.98 × eye width",
    note: {
      en: "The gap between the eyes against the width of one eye.",
      pl: "Odległość między oczami w stosunku do szerokości jednego oka.",
    },
    overlay: (
      <>
        <line x1="108" x2="176" y1="206" y2="206" {...stroke} />
        <line x1="176" x2="224" y1="206" y2="206" {...stroke} strokeWidth={3} />
        <line x1="224" x2="292" y1="206" y2="206" {...stroke} />
        {[108, 176, 224, 292].map((x) => (
          <circle key={x} cx={x} cy="206" r="4" fill="rgb(var(--accent))" />
        ))}
      </>
    ),
  },
  {
    id: "jaw",
    label: { en: "Jaw angle", pl: "Kąt żuchwy" },
    value: "126°",
    note: {
      en: "The angle where the jaw turns from the ear towards the chin.",
      pl: "Kąt załamania żuchwy od ucha w stronę podbródka.",
    },
    overlay: (
      <>
        <polyline points="92,300 168,396 200,420 232,396 308,300" {...stroke} strokeWidth={3} />
        {[
          [92, 300],
          [200, 420],
          [308, 300],
        ].map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r="4.5" fill="rgb(var(--accent))" />
        ))}
      </>
    ),
  },
];

const IllustratedFace = ({ probe, reduced, locale }: { probe: Probe; reduced: boolean; locale: Locale }) => (
  <svg
    viewBox="0 0 400 500"
    className="h-full w-full"
    role="img"
    aria-label={pickLocale(locale, {
      en: "Illustrated example face with measurement lines",
      pl: "Ilustrowana przykładowa twarz z liniami pomiarowymi",
    })}
  >
    <defs>
      <linearGradient id="wl-bg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#dfe3ea" />
        <stop offset="1" stopColor="#b4bbc7" />
      </linearGradient>
      <radialGradient id="wl-skin" cx="50%" cy="48%" r="60%">
        <stop offset="0" stopColor="#e6c0a2" />
        <stop offset="1" stopColor="#cfa183" />
      </radialGradient>
    </defs>
    <rect width="400" height="500" fill="url(#wl-bg)" />
    <ellipse cx="200" cy="520" rx="190" ry="100" fill="#3a4250" />
    <rect x="168" y="380" width="64" height="90" fill="#c79a7b" />
    <ellipse cx="200" cy="165" rx="102" ry="108" fill="#2a2220" />
    <path
      d="M114 190C111 280 131 350 165 382C188 400 212 400 235 382C269 350 289 280 286 190C280 115 120 115 114 190Z"
      fill="url(#wl-skin)"
    />
    {[-1, 1].map((s) => (
      <g key={s}>
        <path
          d={`M${200 + s * 18} 199Q${200 + s * 50} 186 ${200 + s * 75} 196`}
          stroke="#2a2220"
          strokeWidth="6"
          fill="none"
          strokeLinecap="round"
        />
        <ellipse cx={200 + s * 41} cy="216" rx="23" ry="8.5" fill="#fbfaf8" />
        <circle cx={200 + s * 40} cy="216" r="7.5" fill="#4a3a2c" />
        <circle cx={200 + s * 40} cy="216" r="3.5" fill="#111" />
      </g>
    ))}
    <path d="M196 225Q189 270 181 280M204 225Q211 270 219 280" stroke="#b07f63" strokeWidth="2.5" fill="none" />
    <path d="M182 283Q200 293 218 283" stroke="#b07f63" strokeWidth="2.5" fill="none" />
    <path d="M170 316Q200 303 230 316Q200 334 170 316Z" fill="#b5685f" />
    <motion.g
      key={probe.id}
      initial={reduced ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.35 }}
    >
      {probe.overlay}
    </motion.g>
  </svg>
);

const STEPS = [
  {
    icon: Camera,
    title: { en: "Add photos", pl: "Dodaj zdjęcia" },
    text: {
      en: "Take or upload a straight-on photo, plus an optional 45° or 90° profile. Built-in quality checks flag tilt and blur before scoring.",
      pl: "Zrób lub wgraj zdjęcie przodem oraz opcjonalny profil 45° lub 90°. Wbudowana kontrola jakości wykrywa przekrzywienie i rozmycie.",
    },
  },
  {
    icon: Crosshair,
    title: { en: "Check the landmarks", pl: "Sprawdź punkty" },
    text: {
      en: "51+ anatomical landmarks are placed locally in your browser via WASM. Drag any point to adjust with a pixel loupe.",
      pl: "51+ punktów anatomicznych wykrywanych lokalnie w przeglądarce (WASM). Dowolny punkt poprawisz precyzyjnie z lupą.",
    },
  },
  {
    icon: Gauge,
    title: { en: "Read your results", pl: "Odczytaj wynik i plan" },
    text: {
      en: "See calibrated ratios, confidence intervals, a 3D face preview, and a leverage plan ranked by what actually moves the needle.",
      pl: "Zobacz skalibrowane proporcje, przedział niepewności, podgląd 3D i plan zmian uszeregowany według realnego wpływu.",
    },
  },
];

const SHOWCASE = [
  {
    icon: ScanFace,
    tag: { en: "Local WASM", pl: "Lokalne WASM" },
    title: { en: "Deterministic 51+ landmarks", pl: "Deterministyczne 51+ punktów" },
    text: {
      en: "Every distance, angle, and ratio is computed by pure geometry code from coordinates. Two runs on the same points always agree.",
      pl: "Każdy dystans, kąt i proporcja jest liczona deterministycznie ze współrzędnych. Ten sam układ punktów zawsze daje ten sam wynik.",
    },
  },
  {
    icon: Globe,
    tag: { en: "In-browser 3D", pl: "3D w przeglądarce" },
    title: { en: "Textured 3D face preview", pl: "Teksturowany podgląd twarzy 3D" },
    text: {
      en: "Rotate a textured Delaunay face mesh built directly from your photograph with live landmark and ratio overlays on top.",
      pl: "Obracaj teksturowaną siatkę Delaunaya zbudowaną bezpośrednio z Twojego zdjęcia z nałożonymi punktami i liniami proporcji.",
    },
  },
  {
    icon: TrendingUp,
    tag: { en: "Snapshots", pl: "Migawki" },
    title: { en: "Comparison & Consistency", pl: "Porównania i konsekwencja" },
    text: {
      en: "Freeze immutable snapshots, compare before/after deltas side by side, and test realistic changes in the What-If simulator.",
      pl: "Zamrażaj niezmienne migawki, porównuj postępy przed i po oraz testuj scenariusze w symulatorze What-If.",
    },
  },
  {
    icon: Users,
    tag: { en: "Opt-in cloud", pl: "Opcjonalna chmura" },
    title: { en: "Friend groups & Share card", pl: "Grupy znajomych i karta wyników" },
    text: {
      en: "Run private invite-only pairwise comparisons with explicit photo consent, or share zero-photo interactive score cards via URL.",
      pl: "Twórz prywatne grupy na zaproszenie z jawną zgodą na zdjęcia lub udostępniaj interaktywną kartę wyniku bez zdjęć w linku.",
    },
  },
];

const PRIVACY = [
  {
    icon: HardDrive,
    title: { en: "Stays on this device", pl: "Zostaje na urządzeniu" },
    text: {
      en: "Photos, landmarks, and analyses are stored in your browser's IndexedDB — never uploaded unless you opt into cloud groups.",
      pl: "Zdjęcia, punkty i analizy leżą lokalnie w IndexedDB przeglądarki — nic nie trafia na serwer bez Twojej zgody.",
    },
  },
  {
    icon: Lock,
    title: { en: "No account needed", pl: "Bez wymaganego konta" },
    text: {
      en: "Start immediately without signing up. Optional accounts only unlock private Friend Groups and cross-user pairwise voting.",
      pl: "Zacznij od razu bez rejestracji. Opcjonalne konto jest potrzebne wyłącznie do prywatnych grup znajomych i głosowania w parach.",
    },
  },
  {
    icon: Sparkles,
    title: { en: "AI is optional", pl: "AI zawsze opcjonalne" },
    text: {
      en: "All measurements, scoring, and What-If plans work 100% without AI. Language models only explain numbers you already measured.",
      pl: "Wszystkie pomiary, oceny i symulator działają w 100% bez AI. Modele językowe jedynie tłumaczą policzone wcześniej liczby.",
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
    feature: { en: "51+ landmarks & 91+ metrics (WASM)", pl: "51+ punktów i 91+ metryk (WASM)" },
    free: { en: "Unlimited, local", pl: "Bez limitu, lokalnie" },
    pro: { en: "Unlimited, local + sync", pl: "Bez limitu, lokalnie + sync" },
  },
  {
    feature: { en: "Textured 3D preview & What-If simulator", pl: "Podgląd 3D z teksturą i symulator What-If" },
    free: { en: "Included", pl: "W cenie (0 zł)" },
    pro: { en: "Included", pl: "W cenie" },
  },
  {
    feature: { en: "JSON / CSV / Markdown export & Share cards", pl: "Eksport JSON / CSV / Markdown i karty /share" },
    free: { en: "Included", pl: "W cenie (0 zł)" },
    pro: { en: "Included + Creator presets", pl: "W cenie + presety Creator" },
  },
  {
    feature: { en: "Encrypted multi-device cloud backup", pl: "Szyfrowana kopia i synchronizacja w chmurze" },
    free: { en: "Manual JSON backup", pl: "Ręczny eksport JSON" },
    pro: { en: "Planned automatic sync", pl: "Planowana automatyczna synch." },
  },
  {
    feature: { en: "Managed Cloud AI & photo coach", pl: "Zarządzane AI w chmurze i coach" },
    free: { en: "BYOK / local Ollama", pl: "Własny klucz / lokalna Ollama" },
    pro: { en: "Planned monthly credits", pl: "Planowany miesięczny pakiet" },
  },
];

export default function WelcomePage() {
  const reduced = useReducedMotion();
  const locale = useLocale();
  const toggleLocale = useLocaleStore((s) => s.toggleLocale);
  const [probeId, setProbeId] = React.useState<Probe["id"]>(PROBES[0]!.id);
  const probe = PROBES.find((item) => item.id === probeId) ?? PROBES[0]!;

  React.useEffect(() => {
    useLocaleStore.getState().hydrate();
  }, []);

  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-3 px-4 pt-5 lg:px-6">
        <div className="flex items-center gap-6">
          <Link to="/" className="focusring flex items-center gap-2 rounded-full">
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
            className="focusring inline-flex h-9 items-center gap-1.5 rounded-full border border-line bg-panel/75 px-3 text-xs font-semibold tracking-wider text-ink transition-colors hover:bg-panel"
          >
            <Globe className="h-3.5 w-3.5 text-accent" aria-hidden />
            <span>{locale.toUpperCase()}</span>
          </button>
          <Link to="/" className="focusring rounded-full">
            <Glass pill interactive className="px-4 py-2 text-sm font-medium text-ink">
              {pickLocale(locale, { en: "Open FaceLab", pl: "Otwórz FaceLab" })}
            </Glass>
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-[1120px] space-y-20 px-4 pb-20 pt-12 lg:space-y-24 lg:px-6 lg:pt-16">
        <section className="grid items-center gap-10 lg:grid-cols-[1.05fr_0.95fr]">
          <div>
            <Badge tone="accent" className="mb-4">
              {pickLocale(locale, {
                en: "Local-first facial geometry workbench",
                pl: "Lokalna pracownia geometrii twarzy",
              })}
            </Badge>
            <h1 className="text-[36px] font-semibold leading-[1.08] tracking-tight text-ink sm:text-5xl">
              {pickLocale(locale, {
                en: "Measure your face with real geometry.",
                pl: "Zmierz swoją twarz prawdziwą geometrią.",
              })}
            </h1>
            <p className="mt-5 max-w-lg text-lg leading-relaxed text-muted">
              {pickLocale(locale, {
                en: "Place 51+ anatomical landmarks in your browser, inspect every ratio and angle with evidence tags, and build a grounded improvement plan. No guessing, and AI is never required.",
                pl: "Ustaw 51+ punktów anatomicznych lokalnie w przeglądarce, sprawdź każdą proporcję i kąt z oznaczonym źródłem i zbuduj konkretny plan zmian. Zero zgadywania, a AI nie jest wymagane.",
              })}
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link
                to="/new"
                className="focusring tap-link inline-flex h-11 items-center gap-2 rounded-full bg-ink px-6 text-sm font-medium text-canvas transition-transform hover:-translate-y-0.5"
              >
                <span>{pickLocale(locale, { en: "Start free analysis", pl: "Rozpocznij darmową analizę" })}</span>
                <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
              <Link
                to="/guides"
                className="focusring tap-link inline-flex h-11 items-center gap-2 rounded-full border border-line bg-panel/75 px-5 text-sm font-medium text-ink transition-colors hover:bg-panel"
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
          </div>

          <Glass
            id="interactive-demo"
            className="scroll-mt-8 p-4 sm:p-5"
            aria-label={pickLocale(locale, { en: "Interactive example", pl: "Przykład interaktywny" })}
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_auto]">
              <div className="aspect-[4/5] overflow-hidden rounded-xl border border-line/60">
                <IllustratedFace probe={probe} reduced={reduced} locale={locale} />
              </div>
              <div className="flex flex-col justify-between gap-4 sm:w-36">
                <div>
                  <div className="text-xs text-faint">
                    {pickLocale(locale, { en: "Example score", pl: "Przykładowy wynik" })}
                  </div>
                  <div className="numeric text-4xl font-semibold text-ink">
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
                        "focusring w-full rounded-full px-3 py-1.5 text-left text-xs transition-colors",
                        item.id === probe.id ? "bg-ink text-canvas" : "bg-panel/60 text-muted hover:text-ink",
                      )}
                    >
                      {pickLocale(locale, item.label)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="mt-4" aria-live="polite">
              <div className="numeric text-lg font-medium text-ink">{probe.value}</div>
              <p className="text-sm text-muted">{pickLocale(locale, probe.note)}</p>
            </div>
          </Glass>
        </section>

        <section id="how" className="scroll-mt-8">
          <h2 className="text-2xl font-semibold tracking-tight text-ink">
            {pickLocale(locale, { en: "How it works", pl: "Jak to działa" })}
          </h2>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            {STEPS.map((step, index) => (
              <motion.div
                key={step.title.en}
                initial={reduced ? false : { opacity: 0, y: 14 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-60px" }}
                transition={{ type: "spring", stiffness: 220, damping: 26, delay: index * 0.08 }}
              >
                <Glass className="h-full p-5">
                  <step.icon className="h-5 w-5 text-accent" aria-hidden />
                  <h3 className="mt-4 text-md font-medium text-ink">{pickLocale(locale, step.title)}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted">{pickLocale(locale, step.text)}</p>
                </Glass>
              </motion.div>
            ))}
          </div>
        </section>

        <section aria-labelledby="showcase-heading">
          <div className="max-w-2xl">
            <div className="micro-label mb-1.5">
              {pickLocale(locale, { en: "Inside the workbench", pl: "W środku pracowni" })}
            </div>
            <h2 id="showcase-heading" className="text-2xl font-semibold tracking-tight text-ink">
              {pickLocale(locale, {
                en: "Built for accuracy, not black-box guesses.",
                pl: "Zbudowane pod precyzję, nie zgadywanie z czarnej skrzynki.",
              })}
            </h2>
          </div>
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            {SHOWCASE.map((card) => (
              <Glass key={card.title.en} className="h-full p-5">
                <div className="flex items-center justify-between gap-2">
                  <card.icon className="h-5 w-5 text-accent" aria-hidden />
                  <Badge tone="neutral">{pickLocale(locale, card.tag)}</Badge>
                </div>
                <h3 className="mt-4 text-md font-medium text-ink">{pickLocale(locale, card.title)}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">{pickLocale(locale, card.text)}</p>
              </Glass>
            ))}
          </div>
        </section>

        <section>
          <h2 className="text-2xl font-semibold tracking-tight text-ink">
            {pickLocale(locale, { en: "Private by default", pl: "Prywatność od pierwszego kliknięcia" })}
          </h2>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            {PRIVACY.map((item) => (
              <div key={item.title.en} className="flex gap-3">
                <item.icon className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden />
                <div>
                  <h3 className="text-md font-medium text-ink">{pickLocale(locale, item.title)}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-muted">{pickLocale(locale, item.text)}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section id="plans" className="scroll-mt-8" data-testid="welcome-plans">
          <div className="max-w-2xl">
            <div className="micro-label mb-1.5">
              {pickLocale(locale, { en: "Transparent tiers", pl: "Przejrzyste plany" })}
            </div>
            <h2 className="text-2xl font-semibold tracking-tight text-ink">
              {pickLocale(locale, {
                en: "Free Forever locally, honest roadmap for Cloud Pro.",
                pl: "Lokalnie zawsze za darmo, uczciwa mapa dla Cloud Pro.",
              })}
            </h2>
            <p className="mt-2 text-base leading-relaxed text-muted">
              {pickLocale(locale, {
                en: "The full measurement engine runs in your browser at zero cost. Cloud Pro is a planned future tier for automatic sync and managed AI — there is no paywall or checkout today.",
                pl: "Cały silnik pomiarów działa w Twojej przeglądarce bez opłat. Cloud Pro to planowany pakiet na synchronizację i zarządzane AI — dziś nie ma bramek płatności.",
              })}
            </p>
          </div>

          <div className="mt-6 grid gap-4 md:grid-cols-2">
            <Glass className="flex h-full flex-col justify-between p-5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-lg font-semibold text-ink">
                    {pickLocale(locale, { en: "Free Forever", pl: "Darmowy na zawsze" })}
                  </span>
                  <Badge tone="good">{pickLocale(locale, { en: "Available today", pl: "Dostępny dziś" })}</Badge>
                </div>
                <div className="numeric mt-2 text-3xl font-semibold text-ink">
                  {pickLocale(locale, { en: "$0", pl: "0 zł" })}
                </div>
                <p className="mt-2 text-sm text-muted">
                  {pickLocale(locale, {
                    en: "Runs locally on your device. Includes 51+ landmarks, 91+ metrics, textured 3D preview, snapshots, comparisons, zero-photo share cards, and optional BYOK / Ollama AI.",
                    pl: "Działa lokalnie na urządzeniu. Obejmuje 51+ punktów, 91+ metryk, teksturowany podgląd 3D, migawki, porównania, karty /share oraz opcjonalne AI (własny klucz / Ollama).",
                  })}
                </p>
              </div>
              <div className="mt-5">
                <Link
                  to="/new"
                  className="focusring tap-link inline-flex h-10 items-center gap-2 rounded-full bg-ink px-5 text-sm font-medium text-canvas"
                >
                  <span>{pickLocale(locale, { en: "Start free analysis", pl: "Rozpocznij za darmo" })}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </Link>
              </div>
            </Glass>

            <Glass className="flex h-full flex-col justify-between p-5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-lg font-semibold text-ink">
                    {pickLocale(locale, { en: "Cloud Pro (Planned)", pl: "Cloud Pro (Planowane)" })}
                  </span>
                  <Badge tone="neutral">{pickLocale(locale, { en: "No checkout yet", pl: "Bez płatności" })}</Badge>
                </div>
                <div className="numeric mt-2 text-3xl font-semibold text-ink">
                  {pickLocale(locale, { en: "Roadmap", pl: "W planach" })}
                </div>
                <p className="mt-2 text-sm text-muted">
                  {pickLocale(locale, {
                    en: "Designed for commercial infrastructure once launched: encrypted multi-device photo sync, managed Cloud AI coach, extended reference profiles, and creator exports.",
                    pl: "Projektowane pod infrastrukturę komercyjną: szyfrowana synchronizacja między urządzeniami, zarządzany coach AI, profile referencyjne i eksporty Creator.",
                  })}
                </p>
              </div>
              <div className="mt-5 flex flex-wrap gap-2">
                <Link
                  to="/guides"
                  className="focusring tap-link inline-flex h-10 items-center rounded-full border border-line bg-panel/75 px-4 text-sm font-medium text-ink hover:bg-panel"
                >
                  {pickLocale(locale, { en: "Read guides", pl: "Czytaj poradniki" })}
                </Link>
                <Link
                  to="/account"
                  className="focusring tap-link inline-flex h-10 items-center rounded-full px-3 text-sm font-medium text-muted hover:text-ink"
                >
                  {pickLocale(locale, { en: "Optional cloud account", pl: "Opcjonalne konto" })}
                </Link>
              </div>
            </Glass>
          </div>

          <Glass className="mt-4 overflow-x-auto p-1">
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
          </Glass>
        </section>

        <section className="text-center">
          <h2 className="text-3xl font-semibold tracking-tight text-ink">
            {pickLocale(locale, { en: "Ready when you are.", pl: "Gotowy, kiedy zechcesz." })}
          </h2>
          <p className="mx-auto mt-3 max-w-md text-muted">
            {pickLocale(locale, {
              en: "It takes about two minutes. The numbers are an experimental aesthetic assessment for 18+ self-study, not a medical opinion.",
              pl: "Całość trwa około dwóch minut. Liczby są eksperymentalną oceną estetyczną dla osób 18+, a nie opinią medyczną.",
            })}
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/new"
              className="focusring tap-link inline-flex h-11 items-center gap-2 rounded-full bg-ink px-6 text-sm font-medium text-canvas transition-transform hover:-translate-y-0.5"
            >
              <span>{pickLocale(locale, { en: "Start free analysis", pl: "Rozpocznij darmową analizę" })}</span>
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
            <Link
              to="/guides"
              className="focusring tap-link inline-flex h-11 items-center rounded-full border border-line bg-panel/75 px-5 text-sm font-medium text-ink hover:bg-panel"
            >
              {pickLocale(locale, { en: "Explore guides", pl: "Przeglądaj poradniki" })}
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-line/70 px-4 py-8 lg:px-6">
        <div className="mx-auto flex max-w-[1120px] flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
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
