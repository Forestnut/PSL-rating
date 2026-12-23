/** Cloud (Supabase) configuration, read defensively: a secret key must never be usable in the browser. */
export type CloudConfig =
  { ok: true; url: string; key: string } | { ok: false; reason: "not-configured" | "bad-url" | "secret-key" };

interface CloudEnv {
  FACELAB_SUPABASE_URL?: string;
  FACELAB_SUPABASE_ANON_KEY?: string;
  /** "off" hides the Google button on the Account screen. Anything else (or nothing) shows it. */
  FACELAB_AUTH_GOOGLE?: string;
}

function jwtRole(token: string): string | null {
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/"));
    const role = (JSON.parse(json) as { role?: unknown }).role;
    return typeof role === "string" ? role : null;
  } catch {
    return null;
  }
}

/** The only variables that may reach the browser bundle (two keys and one switch). Everything else is dropped by name. */
export function pickCloudEnv(env: Record<string, string | undefined>): CloudEnv {
  return {
    FACELAB_SUPABASE_URL: env.FACELAB_SUPABASE_URL,
    FACELAB_SUPABASE_ANON_KEY: env.FACELAB_SUPABASE_ANON_KEY,
    FACELAB_AUTH_GOOGLE: env.FACELAB_AUTH_GOOGLE,
  };
}

/** True when the Google button should be shown: always, unless it is switched off with `FACELAB_AUTH_GOOGLE=off`. */
export function googleSignInEnabled(env: CloudEnv): boolean {
  return !["off", "false", "0", "no"].includes((env.FACELAB_AUTH_GOOGLE ?? "").trim().toLowerCase());
}

/**
 * Sign-in errors in plain words. Supabase returns a machine code (`code`) and an English sentence
 * written for developers; a person needs to know what to do next. Unknown errors keep their original
 * text, so nothing is hidden.
 */
export function describeAuthError(
  error: { message?: string; code?: string; status?: number } | null | undefined,
  locale: "en" | "pl" = "en",
): string {
  if (!error) return "";
  const code = (error.code ?? "").toLowerCase();
  const text = (error.message ?? "").toLowerCase();
  const has = (...needles: string[]) => needles.some((needle) => text.includes(needle));
  const pl = locale === "pl";

  if (code === "invalid_credentials" || has("invalid login credentials")) {
    return pl
      ? "Nieprawidłowy e-mail lub hasło. Jeśli nie masz jeszcze konta, wybierz „Utwórz konto”."
      : "Wrong e-mail or password. If you have not created an account yet, use “Create account”.";
  }
  if (code === "email_not_confirmed" || has("email not confirmed")) {
    return pl
      ? "Ten adres e-mail nie został jeszcze potwierdzony. Otwórz link z wysłanej wiadomości i zaloguj się ponownie."
      : "This address is not confirmed yet. Open the link in the e-mail we sent, then sign in.";
  }
  if (
    code === "user_already_exists" ||
    code === "email_exists" ||
    has("already registered", "already been registered")
  ) {
    return pl
      ? "Konto z tym adresem e-mail już istnieje. Zaloguj się albo użyj opcji „Nie pamiętasz hasła?”."
      : "An account with this e-mail already exists. Sign in instead, or use “Forgot password”.";
  }
  if (code === "weak_password" || has("password should be", "weak password")) {
    return pl
      ? "To hasło jest zbyt słabe. Użyj co najmniej 8 znaków — najlepiej dłuższej frazy."
      : "That password is too weak. Use at least 8 characters; a longer phrase is better.";
  }
  if (code === "same_password" || has("different from the old password")) {
    return pl ? "Nowe hasło musi różnić się od poprzedniego." : "The new password must be different from the old one.";
  }
  if (
    code === "over_email_send_rate_limit" ||
    code === "over_request_rate_limit" ||
    error.status === 429 ||
    has("rate limit")
  ) {
    return pl
      ? "Zbyt wiele prób w krótkim czasie. Odczekaj kilka minut i spróbuj ponownie."
      : "Too many attempts in a short time. Wait a few minutes and try again.";
  }
  if (code === "signup_disabled" || has("signups not allowed")) {
    return pl
      ? "Zakładanie nowych kont jest obecnie wyłączone."
      : "Creating accounts is switched off for this project.";
  }
  if (code === "provider_disabled" || has("provider is not enabled", "unsupported provider")) {
    return pl
      ? "Logowanie przez Google nie jest jeszcze włączone. Użyj adresu e-mail i hasła."
      : "Google sign-in is not set up yet. Use e-mail and password for now.";
  }
  if (code === "validation_failed" && has("email")) {
    return pl ? "To nie wygląda jak poprawny adres e-mail." : "That does not look like an e-mail address.";
  }
  if (code === "otp_expired" || has("expired", "invalid or has expired")) {
    return pl ? "Ten link wygasł. Poproś o wysłanie nowego." : "That link has expired. Ask for a new one.";
  }
  if (
    has("failed to fetch", "networkerror", "network request failed", "load failed") ||
    (code === "unexpected_failure" && has("fetch"))
  ) {
    return pl
      ? "Nie udało się połączyć z serwerem. Sprawdź internet i spróbuj ponownie."
      : "Cannot reach the server. Check your connection and try again.";
  }
  if (pl) {
    return "Nie udało się wykonać tej operacji. Spróbuj ponownie za chwilę.";
  }
  return error.message?.trim() || "Something went wrong. Try again.";
}

export function readCloudConfig(env: CloudEnv): CloudConfig {
  const rawUrl = env.FACELAB_SUPABASE_URL?.trim();
  const key = env.FACELAB_SUPABASE_ANON_KEY?.trim();
  if (!rawUrl || !key) return { ok: false, reason: "not-configured" };

  if (key.startsWith("sb_secret_") || jwtRole(key) === "service_role") return { ok: false, reason: "secret-key" };

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "bad-url" };
  }
  if (parsed.protocol !== "https:" || !parsed.hostname.endsWith(".supabase.co")) {
    return { ok: false, reason: "bad-url" };
  }
  return { ok: true, url: `https://${parsed.hostname}`, key };
}

export const CLOUD_PROBLEM: Record<Exclude<CloudConfig, { ok: true }>["reason"], string> = {
  "not-configured": "Cloud is not configured. Add FACELAB_SUPABASE_URL and FACELAB_SUPABASE_ANON_KEY to .env.local.",
  "bad-url": "FACELAB_SUPABASE_URL must look like https://<project-ref>.supabase.co.",
  "secret-key":
    "FACELAB_SUPABASE_ANON_KEY holds a secret key. Use the Publishable key instead and remove the secret one.",
};

/** End-user friendly description for cloud availability issues without exposing env variable names. */
export function describeCloudProblem(
  reason: Exclude<CloudConfig, { ok: true }>["reason"],
  locale: "en" | "pl" = "en",
): string {
  if (locale === "pl") {
    if (reason === "not-configured") {
      return "Funkcje chmury nie są teraz dostępne. Możesz korzystać ze wszystkich skanów lokalnie bez konta.";
    }
    return "Nie udało się nawiązać bezpiecznego połączenia z chmurą. Tryb lokalny działa bez zmian.";
  }
  if (reason === "not-configured") {
    return "Cloud features are currently unavailable. You can still use all face scans privately offline.";
  }
  return "Could not establish a secure cloud connection. Local offline mode continues to work normally.";
}
