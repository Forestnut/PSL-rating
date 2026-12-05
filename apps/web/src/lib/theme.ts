/**
 * Colour theme: `dark` (default), `light` or `warm`. The palettes live in `styles/globals.css` as
 * `[data-theme]` blocks; this module only chooses one. The choice is a preference of this browser, so
 * it is kept in its own localStorage key and not in the exported settings blob.
 */
export const THEMES = ["dark", "light", "warm"] as const;
export type Theme = (typeof THEMES)[number];
export const DEFAULT_THEME: Theme = "dark";
export const THEME_KEY = "facelab.theme";

export const THEME_LABELS: Record<Theme, string> = {
  dark: "Dark",
  light: "Light",
  warm: "Warm paper",
};

export const isTheme = (value: unknown): value is Theme =>
  typeof value === "string" && (THEMES as readonly string[]).includes(value);

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Root = { setAttribute(name: string, value: string): void; removeAttribute(name: string): void };

const storage = (): Store | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

export function readTheme(store: Store | null = storage()): Theme {
  try {
    const stored = store?.getItem(THEME_KEY);
    return isTheme(stored) ? stored : DEFAULT_THEME;
  } catch {
    // A storage that throws on read (blocked cookies, sandboxed frame) must not stop the app mounting.
    return DEFAULT_THEME;
  }
}

/** Sets the theme on <html>. The default (dark) leaves the attribute off. */
export function applyTheme(theme: Theme, root: Root = document.documentElement): void {
  if (theme === DEFAULT_THEME) root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
}

export function saveTheme(theme: Theme, store: Store | null = storage()): void {
  try {
    if (theme === DEFAULT_THEME) store?.removeItem(THEME_KEY);
    else store?.setItem(THEME_KEY, theme);
  } catch {
    // Private mode or a full quota: the theme still applies for this session.
  }
}
