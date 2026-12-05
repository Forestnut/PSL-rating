import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, THEME_KEY, applyTheme, isTheme, readTheme, saveTheme } from "../src/lib/theme";

const memory = () => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
};

const fakeRoot = () => {
  const attrs = new Map<string, string>();
  return {
    attrs,
    setAttribute: (k: string, v: string) => void attrs.set(k, v),
    removeAttribute: (k: string) => void attrs.delete(k),
  };
};

describe("theme", () => {
  it("falls back to light when nothing or garbage is stored", () => {
    const store = memory();
    expect(readTheme(store)).toBe(DEFAULT_THEME);
    store.data.set(THEME_KEY, "neon");
    expect(readTheme(store)).toBe("light");
  });

  it("round-trips a chosen theme and clears the key for the default", () => {
    const store = memory();
    saveTheme("dark", store);
    expect(readTheme(store)).toBe("dark");
    saveTheme("light", store);
    expect(store.data.has(THEME_KEY)).toBe(false);
  });

  it("survives a storage that throws", () => {
    const broken = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {},
    };
    expect(() => saveTheme("warm", broken)).not.toThrow();
  });

  it("falls back to light when reading storage throws", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {},
      removeItem: () => {},
    };
    expect(readTheme(broken)).toBe("light");
  });

  it("always writes data-theme, including for the stylesheet's bare dark palette", () => {
    const root = fakeRoot();
    applyTheme("warm", root);
    expect(root.attrs.get("data-theme")).toBe("warm");
    applyTheme("dark", root);
    expect(root.attrs.get("data-theme")).toBe("dark");
  });

  it("rejects unknown names", () => {
    expect(isTheme("light")).toBe(true);
    expect(isTheme("sepia")).toBe(false);
  });
});
