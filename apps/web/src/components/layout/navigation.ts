import { pickLocale, t, type I18nKey, type Locale } from "@/lib/i18n";

/** Navigation model. Single source of truth for the sidebar, command palette and mobile nav. */
export interface NavItem {
  href: string;
  label: string;
  icon: string;
  description: string;
  badge?: string;
}

/** Phone bottom bar: exactly five slots (Discover, 3D scan, AI, Community, Profile). */
export const WORKSPACE_NAV: NavItem[] = [
  { href: "/app", label: "Discover", icon: "Compass", description: "Your analyses and recent progress" },
  { href: "/new", label: "Scan", icon: "ScanFace", description: "Live 3D face scan or photo upload" },
  { href: "/facegpt", label: "AI", icon: "Sparkles", description: "Personal AI coach and analysis chat" },
  { href: "/community", label: "Community", icon: "Users", description: "Feed, reels, forum and products" },
  { href: "/account", label: "Profile", icon: "UserRound", description: "Profile, cloud sync and privacy" },
];

/** Desktop sidebar: the main sections, in the order shown in the design mock-ups. */
export const SIDEBAR_NAV: NavItem[] = [
  { href: "/app", label: "Discover", icon: "Compass", description: "Your analyses and recent progress" },
  { href: "/new", label: "3D scan", icon: "ScanFace", description: "Live 3D face scan or photo upload" },
  { href: "/facegpt", label: "FaceLab AI", icon: "Sparkles", description: "Personal AI coach and analysis chat" },
  { href: "/progress", label: "Progress", icon: "TrendingUp", description: "Habits, streaks and score trends" },
  { href: "/guides", label: "Knowledge base", icon: "BookOpen", description: "Guides and articles" },
  { href: "/community", label: "Community", icon: "Users", description: "Feed, reels, forum and products" },
  { href: "/messages", label: "Messages", icon: "MessageCircle", description: "Chats, groups and shared scan cards" },
  { href: "/rate", label: "Rate faces", icon: "UsersRound", description: "Pick the better face in pairs" },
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
    description: "Model, regions and profiles",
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
  if (item.href === "/app" && pathname === "/") return true;
  if (item.href === "/facegpt" && pathname === "/ai") return true;
  const deeper = siblings.some(
    (other) =>
      other.href.length > item.href.length && (pathname === other.href || pathname.startsWith(`${other.href}/`)),
  );
  return pathname.startsWith(`${item.href}/`) && !deeper;
};

export const SECONDARY_QUICK_NAV: NavItem[] = [
  { href: "/history", label: "History", icon: "History", description: "Every stored analysis snapshot" },
  { href: "/compare", label: "Compare", icon: "GitCompareArrows", description: "Side-by-side analysis comparison" },
  {
    href: "/progress",
    label: "Progress",
    icon: "TrendingUp",
    description: "Glow-up habits, streaks and score trends",
  },
  { href: "/groups", label: "Friend groups", icon: "Users", description: "Private invite-only comparisons" },
  { href: "/guides", label: "Guides", icon: "BookOpen", description: "Glossary and photo protocol" },
  { href: "/settings", label: "Settings", icon: "Settings", description: "Appearance, AI and privacy" },
];

export const ADVANCED_NAV: NavItem[] = [
  { href: "/profiles", label: "Scoring Profiles", icon: "SlidersVertical", description: "Weights, curves and scales" },
  {
    href: "/library",
    label: "Metric Library",
    icon: "Library",
    description: "Custom metrics, reference lines, prompts",
  },
  { href: "/rate", label: "Rate faces", icon: "UsersRound", description: "Pick the better face in pairs" },
];

export const ADMIN_NAV_ITEM: NavItem = {
  href: "/admin",
  label: "Admin",
  icon: "Shield",
  description: "Moderation queue, users and audit log",
};

export const CONFIG_NAV: NavItem[] = [...SECONDARY_QUICK_NAV, ...ADVANCED_NAV];

export const ALL_NAV = [...WORKSPACE_NAV, ...CONFIG_NAV];

const STATIC_NAV_KEYS: Record<string, I18nKey> = {
  "/": "nav.discover",
  "/app": "nav.discover",
  "/new": "nav.scan",
  "/history": "nav.history",
  "/compare": "nav.compare",
  "/facegpt": "nav.ai",
  "/ai": "nav.ai",
  "/guides": "nav.guides",
  "/progress": "nav.progress",
  "/community": "nav.community",
  "/groups": "nav.groups",
  "/profiles": "nav.profiles",
  "/library": "nav.library",
  "/rate": "nav.rate",
  "/account": "nav.profile",
  "/auth": "nav.account",
  "/admin": "nav.admin",
  "/settings": "nav.settings",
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
  "/": { en: "Your analyses and recent progress", pl: "Twoje analizy i ostatnie postępy" },
  "/app": { en: "Your analyses and recent progress", pl: "Twoje analizy i ostatnie postępy" },
  "/new": { en: "Live 3D face scan or photo upload", pl: "Skan twarzy 3D na żywo lub zdjęcia" },
  "/history": { en: "Every stored analysis snapshot", pl: "Wszystkie zapisane migawki analiz" },
  "/compare": { en: "Side-by-side analysis comparison", pl: "Porównanie analiz obok siebie" },
  "/facegpt": { en: "Personal AI coach and analysis chat", pl: "Osobisty asystent i trener AI" },
  "/ai": { en: "Personal AI coach and analysis chat", pl: "Osobisty asystent i trener AI" },
  "/guides": {
    en: "Glossary and photo protocol",
    pl: "Słownik pojęć i protokół zdjęć",
  },
  "/progress": {
    en: "Glow-up habits, streaks and score trends",
    pl: "Nawyki glow-up, serie i trendy wyników",
  },
  "/community": {
    en: "Feed, reels, forum, guides and products",
    pl: "Tablica, rolki, forum, poradniki i produkty",
  },
  "/groups": { en: "Private invite-only comparisons", pl: "Prywatne porównania na zaproszenie" },
  "/profiles": { en: "Weights, curves and scales", pl: "Wagi, krzywe i skale oceny" },
  "/library": { en: "Custom metrics, reference lines, prompts", pl: "Własne metryki, linie i prompty" },
  "/rate": { en: "Pick the better face in pairs", pl: "Wybieraj lepszą twarz w parach" },
  "/account": { en: "Profile, cloud sync and privacy", pl: "Profil, synchronizacja i prywatność" },
  "/auth": { en: "Sign in or create an account", pl: "Zaloguj się lub utwórz konto" },
  "/admin": { en: "Moderation queue, users and audit log", pl: "Zgłoszenia, użytkownicy i dziennik" },
  "/settings": { en: "Appearance, AI and privacy", pl: "Wygląd, AI i prywatność" },
};

const ANALYSIS_SUFFIX_DESCRIPTIONS: Record<string, { en: string; pl: string }> = {
  "": { en: "Scores, face overlay and every measurement", pl: "Wyniki, siatka na zdjęciu i wszystkie metryki" },
  "/editor": { en: "Detect, place and correct landmarks", pl: "Wykrywaj, ustawiaj i poprawiaj punkty" },
  "/features": { en: "Skin, features and soft tissue ratings", pl: "Ocena skóry, włosów i tkanek miękkich" },
  "/plan": { en: "What is worth working on, and what it is worth", pl: "Co warto poprawić i ile to daje" },
  "/report": { en: "A printable report", pl: "Raport gotowy do wydruku lub eksportu" },
  "/summary": { en: "Coverage, snapshots and next steps", pl: "Pokrycie modelu, migawki i kolejne kroki" },
  "/scoring": { en: "Model, regions and profiles", pl: "Model oceny, obszary i profile" },
  "/simulate": { en: "Try values and watch the score respond", pl: "Testuj wartości i sprawdzaj zmianę wyniku" },
  "/ai": { en: "Optional interpretation and recommendations", pl: "Opcjonalna interpretacja i wskazówki" },
};

export const localizedNavLabel = (href: string, fallbackLabel: string, locale: Locale): string => {
  if (locale === "en") return fallbackLabel;
  const staticKey = STATIC_NAV_KEYS[href];
  if (staticKey) return t(staticKey, locale);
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
