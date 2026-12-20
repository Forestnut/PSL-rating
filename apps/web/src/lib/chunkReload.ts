/**
 * After a new deploy, the previous build's hashed chunks are gone (HTTP 404), so a lazy `import()` fails with
 * "error loading dynamically imported module". One automatic reload fetches the fresh index.html and chunks.
 * A sessionStorage guard makes sure a genuinely broken deploy cannot cause a reload loop.
 */
const GUARD_KEY = "facelab.chunkReloadAt";
const GUARD_WINDOW_MS = 30_000;

const CHUNK_ERROR_RE =
  /(error loading dynamically imported module|failed to fetch dynamically imported module|importing a module script failed|unable to preload css|loading (css )?chunk [\w-]+ failed)/i;

export const isChunkLoadError = (error: unknown): boolean => {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? "");
  return CHUNK_ERROR_RE.test(message);
};

/** Reloads once per window. Returns true when a reload was started. */
export const reloadOnceForNewDeploy = (): boolean => {
  if (typeof window === "undefined") return false;
  try {
    const last = Number(window.sessionStorage.getItem(GUARD_KEY) ?? "0");
    if (Number.isFinite(last) && Date.now() - last < GUARD_WINDOW_MS) return false;
    window.sessionStorage.setItem(GUARD_KEY, String(Date.now()));
  } catch {
    return false; // Without storage the loop guard is impossible, so do not reload.
  }
  window.location.reload();
  return true;
};

export const installPreloadErrorRecovery = (): void => {
  window.addEventListener("vite:preloadError", (event) => {
    if (reloadOnceForNewDeploy()) event.preventDefault();
  });
};
