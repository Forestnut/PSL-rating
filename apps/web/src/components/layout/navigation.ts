import { pickLocale, t, type I18nKey, type Locale } from "@/lib/i18n";

/** Navigation model. Single source of truth for the sidebar, command palette and mobile nav. */
export interface NavItem {
  href: string;
  label: string;
  icon: string;
  description: string;
  badge?: string;
}

export const WORKSPACE_NAV: NavItem[] = [
  { href: "/", label: "Dashboard", icon: "LayoutDashboard", description: "Library overview and recent activity" },
  { href: "/history", label: "History", icon: "History", description: "Every stored analysis snapshot" },
  { href: "/compare", label: "Compare", icon: "GitCompareArrows", description: "Side-by-side analysis comparison" },
  { href: "/facegpt", label: "FaceGPT", icon: "MessageSquare", description: "Context-aware assistant" },
];

export const analysisNav = (id: string): NavItem[] => [
  {
    href: `/analysis/${id}`,
    label: "Results",
    icon: "Gauge",
    description: "Scores, face overlay and every measurement",
  },
  {
    href: `/analysis/${id}/editor`,
    label: "Landmarks",
    icon: "Crosshair",
    description: "Detect, place and correct landmarks",
  },
  {
    href: `/analysis/${id}/features`,
    label: "Features",
    icon: "ScanFace",
    description: "Skin, features and soft tissue ratings",
  },
  {
    href: `/analysis/${id}/plan`,
    label: "Plan",
    icon: "ListChecks",
    description: "What is worth working on, and what it is worth",
  },
  { href: `/analysis/${id}/report`, label: "Report", icon: "FileText", description: "A printable report" },
];

export const analysisSecondaryNav = (id: string): NavItem[] => [
  {
    href: `/analysis/${id}/summary`,
    label: "Summary",
    icon: "LayoutList",
    description: "Coverage, snapshots and next steps",
  },
  {
    href: `/analysis/${id}/scoring`,
    label: "Scoring",
    icon: "SlidersHorizontal",
    description: "PSL model, regions and profiles",
  },
  {
    href: `/analysis/${id}/simulate`,
    label: "Simulate",
    icon: "FlaskConical",
    description: "Try values and watch the score respond",
  },
  {
    href: `/analysis/${id}/ai`,
    label: "AI assistant",
    icon: "Sparkles",
    description: "Optional interpretation and recommendations",
  },
];

export const isNavItemActive = (item: NavItem, pathname: string, siblings: readonly NavItem[] = []): boolean => {
  if (pathname === item.href) return true;
  if (item.href === "/") return false;
  const deeper = siblings.some(
    (other) =>
      other.href.length > item.href.length && (pathname === other.href || pathname.startsWith(`${other.href}/`)),
  );
  return pathname.startsWith(`${item.href}/`) && !deeper;
};

export const CONFIG_NAV: NavItem[] = [
  { href: "/guides", label: "Guides", icon: "BookOpen", description: "Beginner & Pro glossary and photo protocol" },
  {
    href: "/progress",
    label: "Progress",
    icon: "TrendingUp",
    description: "Glow-up habits, streaks and score trends",
  },
  {
    href: "/community",
    label: "Community",
    icon: "Flame",
    description: "Soft-maxing guides, creator protocols and forum roadmap",
  },
  { href: "/groups", label: "Friend groups", icon: "Users", description: "Private invite-only comparisons" },
  { href: "/profiles", label: "Scoring Profiles", icon: "SlidersVertical", description: "Weights, curves and scales" },
  {
    href: "/library",
    label: "Metric Library",
    icon: "Library",
    description: "Custom metrics, reference lines, prompts",
  },
  { href: "/rate", label: "Rate faces", icon: "UsersRound", description: "Pick the better face in pairs" },
  { href: "/account", label: "Account", icon: "UserRound", description: "Sign in to use the cloud" },
  { href: "/settings", label: "Settings", icon: "Settings", description: "AI providers, privacy and data" },
];

export const ALL_NAV = [...WORKSPACE_NAV, ...CONFIG_NAV];

const STATIC_NAV_KEYS: Record<string, I18nKey> = {
  "/": "nav.dashboard",
  "/history": "nav.history",
  "/compare": "nav.compare",
  "/facegpt": "nav.facegpt",
  "/guides": "nav.guides",
  "/groups": "nav.groups",
  "/profiles": "nav.profiles",
  "/library": "nav.library",
  "/rate": "nav.rate",
  "/account": "nav.account",
  "/settings": "nav.settings",
};

const STATIC_NAV_LABELS: Record<string, { en: string; pl: string }> = {
  "/progress": { en: "Progress", pl: "Postępy" },
  "/community": { en: "Community", pl: "Społeczność" },
};

const ANALYSIS_SUFFIX_LABELS: Record<string, { en: string; pl: string }> = {
  "": { en: "Results", pl: "Wyniki" },
  "/editor": { en: "Landmarks", pl: "Punkty" },
  "/features": { en: "Features", pl: "Cechy" },
  "/plan": { en: "Plan", pl: "Plan" },
  "/report": { en: "Report", pl: "Raport" },
  "/summary": { en: "Summary", pl: "Podsumowanie" },
  "/scoring": { en: "Scoring", pl: "Ocena" },
  "/simulate": { en: "Simulate", pl: "Symulacja" },
  "/ai": { en: "AI assistant", pl: "Asystent AI" },
};

const STATIC_NAV_DESCRIPTIONS: Record<string, { en: string; pl: string }> = {
  "/": { en: "Library overview and recent activity", pl: "Przegląd biblioteki i ostatnie analizy" },
  "/history": { en: "Every stored analysis snapshot", pl: "Wszystkie zapisane migawki analiz" },
  "/compare": { en: "Side-by-side analysis comparison", pl: "Porównanie analiz obok siebie" },
  "/facegpt": { en: "Context-aware assistant", pl: "Asystent osadzony w analizie" },
  "/guides": {
    en: "Beginner & Pro glossary and photo protocol",
    pl: "Słownik Beginner i Pro oraz protokół zdjęć",
  },
  "/progress": {
    en: "Glow-up habits, streaks and score trends",
    pl: "Nawyki glow-up, serie i trendy wyników",
  },
  "/community": {
    en: "Soft-maxing guides, creator protocols and forum roadmap",
    pl: "Poradniki soft-maxingu, protokoły twórców i plan forum",
  },
  "/groups": { en: "Private invite-only comparisons", pl: "Prywatne porównania na zaproszenie" },
  "/profiles": { en: "Weights, curves and scales", pl: "Wagi, krzywe i skale oceny" },
  "/library": { en: "Custom metrics, reference lines, prompts", pl: "Własne metryki, linie i prompty" },
  "/rate": { en: "Pick the better face in pairs", pl: "Wybieraj lepszą twarz w parach" },
  "/account": { en: "Sign in to use the cloud", pl: "Zaloguj się do funkcji chmury" },
  "/settings": { en: "AI providers, privacy and data", pl: "Dostawcy AI, prywatność i dane" },
};

const ANALYSIS_SUFFIX_DESCRIPTIONS: Record<string, { en: string; pl: string }> = {
  "": { en: "Scores, face overlay and every measurement", pl: "Wyniki, siatka na zdjęciu i wszystkie metryki" },
  "/editor": { en: "Detect, place and correct landmarks", pl: "Wykrywaj, ustawiaj i poprawiaj punkty" },
  "/features": { en: "Skin, features and soft tissue ratings", pl: "Ocena skóry, włosów i tkanek miękkich" },
  "/plan": { en: "What is worth working on, and what it is worth", pl: "Co warto poprawić i ile to daje" },
  "/report": { en: "A printable report", pl: "Raport gotowy do wydruku lub eksportu" },
  "/summary": { en: "Coverage, snapshots and next steps", pl: "Pokrycie modelu, migawki i kolejne kroki" },
  "/scoring": { en: "PSL model, regions and profiles", pl: "Model PSL, obszary i profile" },
  "/simulate": { en: "Try values and watch the score respond", pl: "Testuj wartości i sprawdzaj zmianę wyniku" },
  "/ai": { en: "Optional interpretation and recommendations", pl: "Opcjonalna interpretacja i wskazówki" },
};

export const localizedNavLabel = (href: string, fallbackLabel: string, locale: Locale): string => {
  if (locale === "en") return fallbackLabel;
  const staticKey = STATIC_NAV_KEYS[href];
  if (staticKey) return t(staticKey, locale);
  const staticLabel = STATIC_NAV_LABELS[href];
  if (staticLabel) return pickLocale(locale, staticLabel);
  const analysisMatch = href.match(/^\/analysis\/[^/]+(\/.*)?$/);
  if (analysisMatch) {
    const suffix = analysisMatch[1] ?? "";
    const entry = ANALYSIS_SUFFIX_LABELS[suffix];
    if (entry) return pickLocale(locale, entry);
  }
  return fallbackLabel;
};

export const localizedNavDescription = (href: string, fallbackDescription: string, locale: Locale): string => {
  if (locale === "en") return fallbackDescription;
  const staticDesc = STATIC_NAV_DESCRIPTIONS[href];
  if (staticDesc) return pickLocale(locale, staticDesc);
  const analysisMatch = href.match(/^\/analysis\/[^/]+(\/.*)?$/);
  if (analysisMatch) {
    const suffix = analysisMatch[1] ?? "";
    const entry = ANALYSIS_SUFFIX_DESCRIPTIONS[suffix];
    if (entry) return pickLocale(locale, entry);
  }
  return fallbackDescription;
};
