/**
 * The password of the FaceLab API (`FACELAB_API_PASSWORD` on the server), remembered in this browser.
 *
 * It lives in localStorage, not in the settings record, so a settings backup or a JSON export never
 * carries it. Storage can be unavailable (private mode, blocked site data): then nothing is remembered.
 */
const KEY = "facelab.apiPassword";

export const readApiPassword = (): string => {
  try {
    return globalThis.localStorage?.getItem(KEY) ?? "";
  } catch {
    return "";
  }
};

export const writeApiPassword = (password: string): void => {
  try {
    if (password) globalThis.localStorage?.setItem(KEY, password);
    else globalThis.localStorage?.removeItem(KEY);
  } catch {
    /* storage unavailable: the password is used for this page only */
  }
};

/** Headers to add to every `/api/ai/*` request. */
export const apiAuthHeaders = (): Record<string, string> => {
  const password = readApiPassword();
  return password ? { authorization: `Bearer ${password}` } : {};
};
