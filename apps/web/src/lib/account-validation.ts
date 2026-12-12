/** Checks for the sign-up form: plain functions so they can be tested without a browser. */
export const MIN_PASSWORD = 8;

const EMAIL = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

export function checkEmail(value: string): string | null {
  const email = value.trim();
  if (!email) return "Enter your e-mail address.";
  if (!EMAIL.test(email)) return "That does not look like an e-mail address (name@example.com).";
  return null;
}

export type PasswordStrength = { level: 0 | 1 | 2 | 3; label: "Too short" | "Weak" | "OK" | "Strong" };

/** A simple rule, not a guarantee: length first, then variety (lower/upper case, digits, symbols). */
export function passwordStrength(password: string): PasswordStrength {
  if (password.length < MIN_PASSWORD) return { level: 0, label: "Too short" };
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((rule) => rule.test(password)).length;
  if (new Set(password).size < 4) return { level: 1, label: "Weak" };
  if (password.length >= 14 || (password.length >= 10 && kinds >= 3)) return { level: 3, label: "Strong" };
  if (kinds >= 2) return { level: 2, label: "OK" };
  return { level: 1, label: "Weak" };
}

export function checkPassword(password: string): string | null {
  if (!password) return "Choose a password.";
  if (password.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  return null;
}

export function checkRepeat(password: string, repeat: string): string | null {
  if (!repeat) return "Type the password again.";
  return password === repeat ? null : "The two passwords are different.";
}

/** The first problem of the sign-up form, or null when it can be sent. */
export function signUpProblem(email: string, password: string, repeat: string): string | null {
  return checkEmail(email) ?? checkPassword(password) ?? checkRepeat(password, repeat);
}
