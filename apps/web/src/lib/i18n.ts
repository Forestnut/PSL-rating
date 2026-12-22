/**
 * Application locale (`en` default, `pl` Polish).
 *
 * Mirrors `theme.ts`: kept in its own localStorage key and always initialized to `DEFAULT_LOCALE`
 * during SSR so server-rendered HTML never mismatches client hydration before `hydrate()` runs.
 */
import { create } from "zustand";

export const LOCALES = ["en", "pl"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";
export const LOCALE_KEY = "facelab.locale.v1";

export const LOCALE_LABELS: Record<Locale, string> = {
  en: "English",
  pl: "Polski",
};

export const isLocale = (value: unknown): value is Locale => value === "en" || value === "pl";

type ReadStore = Pick<Storage, "getItem">;
type WriteStore = Pick<Storage, "setItem">;
type FullStore = ReadStore & WriteStore;

const storage = (): FullStore | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

export function readLocale(store: ReadStore | null = storage()): Locale {
  try {
    const stored = store?.getItem(LOCALE_KEY);
    return isLocale(stored) ? stored : DEFAULT_LOCALE;
  } catch {
    // Blocked cookies or sandboxed frames must never stop the app from rendering.
    return DEFAULT_LOCALE;
  }
}

export function saveLocale(locale: Locale, store: WriteStore | null = storage()): void {
  try {
    if (!isLocale(locale)) return;
    store?.setItem(LOCALE_KEY, locale);
  } catch {
    // Private mode or full quota: the locale still applies in memory for this session.
  }
}

export interface LocaleState {
  locale: Locale;
  hydrated: boolean;
  hydrate: () => void;
  setLocale: (next: Locale) => void;
  toggleLocale: () => void;
}

export const useLocaleStore = create<LocaleState>((set, get) => ({
  locale: DEFAULT_LOCALE,
  hydrated: false,
  hydrate: () => {
    if (get().hydrated) return;
    const next = readLocale();
    if (typeof document !== "undefined") {
      document.documentElement.lang = next;
    }
    set({ locale: next, hydrated: true });
  },
  setLocale: (next) => {
    const resolved = isLocale(next) ? next : DEFAULT_LOCALE;
    saveLocale(resolved);
    if (typeof document !== "undefined") {
      document.documentElement.lang = resolved;
    }
    set({ locale: resolved, hydrated: true });
  },
  toggleLocale: () => {
    const next: Locale = get().locale === "en" ? "pl" : "en";
    get().setLocale(next);
  },
}));

export const useLocale = (): Locale => useLocaleStore((s) => s.locale);

export const pickLocale = <T>(locale: Locale, copy: { en: T; pl: T }): T =>
  copy[isLocale(locale) ? locale : DEFAULT_LOCALE];

export const MESSAGES = {
  "nav.dashboard": { en: "Dashboard", pl: "Pulpit" },
  "nav.history": { en: "History", pl: "Historia" },
  "nav.compare": { en: "Compare", pl: "Porównaj" },
  "nav.facegpt": { en: "FaceGPT", pl: "FaceGPT" },
  "nav.guides": { en: "Guides", pl: "Baza wiedzy" },
  "nav.groups": { en: "Friend groups", pl: "Grupy znajomych" },
  "nav.profiles": { en: "Scoring Profiles", pl: "Profile oceny" },
  "nav.library": { en: "Metric Library", pl: "Biblioteka metryk" },
  "nav.rate": { en: "Rate faces", pl: "Ocenianie" },
  "nav.account": { en: "Account", pl: "Konto" },
  "nav.settings": { en: "Settings", pl: "Ustawienia" },
  "nav.places": { en: "Places", pl: "Sekcje" },
  "nav.configure": { en: "Configure", pl: "Konfiguracja" },
  "nav.tools": { en: "Tools", pl: "Narzędzia" },
  "nav.thisAnalysis": { en: "This analysis", pl: "Ta analiza" },
  "nav.newAnalysis": { en: "New analysis", pl: "Nowa analiza" },
  "nav.search": { en: "Search", pl: "Szukaj" },
  "nav.more": { en: "More", pl: "Więcej" },
  "nav.savedLocally": { en: "Saved locally", pl: "Zapisano lokalnie" },
  "nav.saving": { en: "Saving", pl: "Zapisywanie" },
  "nav.notSaved": { en: "Not saved", pl: "Niezapisano" },
  "nav.conflict": { en: "Not saved · conflict", pl: "Niezapisano · konflikt" },
  "nav.idle": { en: "Idle", pl: "Gotowy" },
  "nav.results": { en: "Results", pl: "Wyniki" },
  "nav.landmarks": { en: "Landmarks", pl: "Punkty" },
  "nav.features": { en: "Features", pl: "Cechy" },
  "nav.plan": { en: "Plan", pl: "Plan" },
  "nav.report": { en: "Report", pl: "Raport" },
  "nav.summary": { en: "Summary", pl: "Podsumowanie" },
  "nav.scoring": { en: "Scoring", pl: "Punktacja" },
  "nav.simulate": { en: "Simulate", pl: "Symulacja" },
  "nav.aiAssistant": { en: "AI assistant", pl: "Asystent AI" },
  "nav.welcome": { en: "Landing page", pl: "Strona główna" },
  "nav.home": { en: "Home", pl: "Start" },
  "nav.scan": { en: "Scan", pl: "Skan 3D" },
  "nav.discover": { en: "Discover", pl: "Odkrywaj" },
  "nav.profile": { en: "Profile", pl: "Profil" },
  "nav.signOut": { en: "Sign out", pl: "Wyloguj się" },
  "nav.ai": { en: "AI", pl: "AI" },
  "nav.community": { en: "Community", pl: "Społeczność" },
  "nav.progress": { en: "Progress", pl: "Postępy" },
  "nav.admin": { en: "Admin", pl: "Admin" },
  "nav.moreTools": { en: "More tools", pl: "Więcej narzędzi" },
  "nav.privacy": { en: "Privacy", pl: "Prywatność" },
  "nav.terms": { en: "Terms", pl: "Regulamin" },
  "action.startAnalysis": { en: "Start analysis", pl: "Rozpocznij analizę" },
  "action.openApp": { en: "Open FaceLab", pl: "Otwórz FaceLab" },
  "action.copy": { en: "Copy", pl: "Kopiuj" },
  "action.copied": { en: "Copied", pl: "Skopiowano" },
  "action.save": { en: "Save", pl: "Zapisz" },
  "action.cancel": { en: "Cancel", pl: "Anuluj" },
  "action.delete": { en: "Delete", pl: "Usuń" },
  "action.close": { en: "Close", pl: "Zamknij" },
  "action.reset": { en: "Reset", pl: "Resetuj" },
  "action.back": { en: "Back", pl: "Wstecz" },
  "action.next": { en: "Next", pl: "Dalej" },
  "action.viewAll": { en: "View all", pl: "Zobacz wszystko" },
  "action.learnMore": { en: "Learn more", pl: "Dowiedz się więcej" },
  "action.switchLanguage": { en: "Switch language", pl: "Zmień język" },
  "common.all": { en: "All", pl: "Wszystkie" },
  "common.beginner": { en: "Beginner", pl: "Początkujący" },
  "common.pro": { en: "Pro", pl: "Pro" },
  "common.optional": { en: "Optional", pl: "Opcjonalne" },
  "common.free": { en: "Free", pl: "Bezpłatne" },
  "common.localOnly": { en: "On this device", pl: "Lokalnie na urządzeniu" },
  "common.noResults": { en: "No results found", pl: "Brak wyników" },
} as const satisfies Record<string, Record<Locale, string>>;

export type I18nKey = keyof typeof MESSAGES;

export const t = (key: I18nKey, locale?: Locale): string => {
  const active = locale ?? useLocaleStore.getState().locale;
  return MESSAGES[key][isLocale(active) ? active : DEFAULT_LOCALE];
};
