import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_LOCALE,
  LOCALES,
  LOCALE_KEY,
  LOCALE_LABELS,
  MESSAGES,
  isLocale,
  pickLocale,
  readLocale,
  saveLocale,
  t,
  useLocaleStore,
  type I18nKey,
} from "@/lib/i18n";

const memoryStorage = () => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
};

describe("i18n", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    useLocaleStore.setState({ locale: DEFAULT_LOCALE, hydrated: false });
  });

  it("pins English as the default SSR-safe locale", () => {
    expect(DEFAULT_LOCALE).toBe("en");
    expect(LOCALES).toEqual(["en", "pl"]);
    expect(LOCALE_LABELS).toEqual({ en: "English", pl: "Polski" });
    expect(useLocaleStore.getInitialState().locale).toBe("en");
    expect(useLocaleStore.getInitialState().hydrated).toBe(false);
  });

  it("validates supported locales with isLocale", () => {
    expect(isLocale("en")).toBe(true);
    expect(isLocale("pl")).toBe(true);
    expect(isLocale("de")).toBe(false);
    expect(isLocale("")).toBe(false);
    expect(isLocale(null)).toBe(false);
    expect(isLocale(123)).toBe(false);
  });

  it("provides non-empty EN and PL strings for every key in MESSAGES", () => {
    const requiredNavKeys: I18nKey[] = [
      "nav.dashboard",
      "nav.history",
      "nav.compare",
      "nav.facegpt",
      "nav.guides",
      "nav.groups",
      "nav.profiles",
      "nav.library",
      "nav.rate",
      "nav.account",
      "nav.settings",
      "nav.places",
      "nav.configure",
      "nav.tools",
      "nav.thisAnalysis",
      "nav.newAnalysis",
      "nav.search",
      "nav.more",
      "nav.savedLocally",
      "nav.saving",
      "nav.notSaved",
      "nav.conflict",
      "nav.idle",
    ];

    for (const key of requiredNavKeys) {
      expect(MESSAGES[key]).toBeDefined();
    }

    for (const key of Object.keys(MESSAGES) as I18nKey[]) {
      expect(typeof MESSAGES[key].en).toBe("string");
      expect(typeof MESSAGES[key].pl).toBe("string");
      expect(MESSAGES[key].en.trim().length).toBeGreaterThan(0);
      expect(MESSAGES[key].pl.trim().length).toBeGreaterThan(0);
      expect(t(key, "en")).toBe(MESSAGES[key].en);
      expect(t(key, "pl")).toBe(MESSAGES[key].pl);
    }
  });

  it("handles readLocale and saveLocale storage fallbacks safely", () => {
    expect(readLocale(null)).toBe(DEFAULT_LOCALE);

    const store = memoryStorage();
    expect(readLocale(store)).toBe("en");

    store.data.set(LOCALE_KEY, "fr");
    expect(readLocale(store)).toBe("en");

    saveLocale("pl", store);
    expect(readLocale(store)).toBe("pl");

    saveLocale("en", store);
    expect(readLocale(store)).toBe("en");

    const throwingStore = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("quota");
      },
    };
    expect(readLocale(throwingStore)).toBe("en");
    expect(() => saveLocale("pl", throwingStore)).not.toThrow();
    expect(() => saveLocale("pl", null)).not.toThrow();
  });

  it("picks copy by locale with pickLocale", () => {
    expect(pickLocale("en", { en: "Guides", pl: "Baza wiedzy" })).toBe("Guides");
    expect(pickLocale("pl", { en: "Guides", pl: "Baza wiedzy" })).toBe("Baza wiedzy");
  });

  it("toggles, sets, and hydrates locale state through useLocaleStore", () => {
    const store = memoryStorage();
    store.setItem(LOCALE_KEY, "pl");
    vi.stubGlobal("localStorage", store);

    expect(useLocaleStore.getState().locale).toBe("en");
    useLocaleStore.getState().hydrate();
    expect(useLocaleStore.getState().locale).toBe("pl");
    expect(useLocaleStore.getState().hydrated).toBe(true);
    expect(t("nav.guides")).toBe("Baza wiedzy");

    useLocaleStore.getState().toggleLocale();
    expect(useLocaleStore.getState().locale).toBe("en");
    expect(store.getItem(LOCALE_KEY)).toBe("en");
    expect(t("nav.guides")).toBe("Guides");

    useLocaleStore.getState().setLocale("pl");
    expect(useLocaleStore.getState().locale).toBe("pl");
    expect(store.getItem(LOCALE_KEY)).toBe("pl");
  });
});
