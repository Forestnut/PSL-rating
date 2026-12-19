import type { SocialErrorLike, SocialLocale } from "./types";

const SCHEMA_MISSING_CODES = new Set(["42P01", "42883", "PGRST205", "PGRST202"]);

export function isSocialSchemaMissing(error: SocialErrorLike | null | undefined): boolean {
  if (!error) return false;
  const code = (error.code ?? "").trim().toUpperCase();
  if (SCHEMA_MISSING_CODES.has(code)) return true;

  const text = `${error.message ?? ""} ${error.details ?? ""} ${error.hint ?? ""}`.toLowerCase();
  if (!text.trim()) return false;
  return (
    text.includes("does not exist") ||
    text.includes("could not find the table") ||
    text.includes("could not find the function") ||
    text.includes("undefined table") ||
    text.includes("undefined function")
  );
}

export function describeSocialError(error: SocialErrorLike | null | undefined, locale: SocialLocale = "en"): string {
  if (!error) return "";
  const pl = locale === "pl";
  const code = (error.code ?? "").trim().toUpperCase();
  const text = `${error.message ?? ""} ${error.details ?? ""}`.toLowerCase();

  if (isSocialSchemaMissing(error)) {
    return pl
      ? "Warstwa społecznościowa wymaga zastosowania migracji bazy danych (M1)."
      : "The community layer requires the M1 database migrations to be applied first.";
  }

  if (code === "28000" || text.includes("sign in first") || text.includes("not signed in")) {
    return pl ? "Zaloguj się, aby wykonać tę akcję." : "Sign in to perform this action.";
  }

  if (text.includes("daily limit reached") || text.includes("post limit reached")) {
    return error.message?.trim() || (pl ? "Osiągnięto dzienny limit." : "Daily limit reached.");
  }

  if (code === "23505" || text.includes("duplicate")) {
    return pl ? "Taki wpis już istnieje." : "This entry already exists.";
  }

  if (code === "42501" || text.includes("row-level security") || text.includes("permission denied")) {
    return pl
      ? "Nie masz uprawnień do wykonania tej akcji (sprawdź potwierdzenie 18+ i status konta)."
      : "You do not have permission for this action (check your 18+ confirmation and account status).";
  }

  if (
    text.includes("failed to fetch") ||
    text.includes("networkerror") ||
    text.includes("network request failed") ||
    text.includes("load failed")
  ) {
    return pl
      ? "Nie można połączyć się z serwerem. Sprawdź połączenie z internetem."
      : "Cannot reach the server. Check your internet connection.";
  }

  return error.message?.trim() || (pl ? "Coś poszło nie tak. Spróbuj ponownie." : "Something went wrong. Try again.");
}
