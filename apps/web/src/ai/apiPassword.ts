/**
 * The password of the FaceLab API (`FACELAB_API_PASSWORD` on the server), remembered in this browser.
 *
 * It lives in localStorage, not in the settings record, so a settings backup or a JSON export never
 * carries it. Storage can be unavailable (private mode, blocked site data): then the
 * password is kept in memory and lasts until the page is closed.
 */
const KEY = "facelab.apiPassword";

let inMemory = "";

export const readApiPassword = (): string => {
  try {
    return globalThis.localStorage?.getItem(KEY) ?? inMemory;
  } catch {
    return inMemory;
  }
};

/** Returns whether the password will outlive this page. */
export const writeApiPassword = (password: string): boolean => {
  inMemory = password;
  try {
    if (!globalThis.localStorage) return false;
    if (password) globalThis.localStorage.setItem(KEY, password);
    else globalThis.localStorage.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
};

/** Headers to add to every `/api/ai/*` request. */
export const apiAuthHeaders = (): Record<string, string> => {
  const password = readApiPassword();
  return password ? { authorization: `Bearer ${password}` } : {};
};
