/**
 * Clipboard access with a real fallback.
 *
 * `navigator.clipboard.writeText()` rejects when the document is not focused, when the page is not a
 * secure context, or when a permissions policy blocks clipboard writes (common in embedded previews
 * and iframes). An unhandled rejection there produced a console error in the app; this helper
 * resolves to a result object instead, tries the legacy `execCommand("copy")` path, and never throws.
 */

export type CopyMethod = "clipboard" | "execCommand";

export interface CopyResult {
  ok: boolean;
  method: CopyMethod | null;
  /** Present when both paths failed; safe to surface to the user. */
  error?: string;
}

const describe = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);

const legacyCopy = (text: string): CopyResult => {
  if (typeof document === "undefined" || typeof document.execCommand !== "function") {
    return { ok: false, method: null, error: "Clipboard access is unavailable in this environment." };
  }
  let area: HTMLTextAreaElement | null = null;
  try {
    area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.setAttribute("aria-hidden", "true");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    area.style.left = "0";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.focus();
    area.select();
    area.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    return ok
      ? { ok: true, method: "execCommand" }
      : { ok: false, method: null, error: "The browser rejected the copy command." };
  } catch (error) {
    return { ok: false, method: null, error: describe(error) };
  } finally {
    area?.remove();
  }
};

/**
 * Copies text, preferring the async Clipboard API and falling back to the legacy path.
 * Resolves — never rejects — so callers can branch on `ok` without a try/catch.
 */
export const copyText = async (text: string): Promise<CopyResult> => {
  // Reading `navigator.clipboard` itself can throw under a restrictive policy, and `writeText` can
  // throw synchronously (not just reject) in some browsers. Both are treated as "try the legacy path".
  let clipboard: Clipboard | undefined;
  try {
    clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
  } catch {
    clipboard = undefined;
  }

  if (clipboard && typeof clipboard.writeText === "function") {
    try {
      await clipboard.writeText(text);
      return { ok: true, method: "clipboard" };
    } catch (error) {
      // Permissions policy / focus / insecure context: fall through to the legacy path.
      const fallback = legacyCopy(text);
      return fallback.ok ? fallback : { ...fallback, error: `${describe(error)} · ${fallback.error ?? ""}`.trim() };
    }
  }
  return legacyCopy(text);
};
