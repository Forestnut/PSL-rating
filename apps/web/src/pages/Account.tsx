import * as React from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { AuthChangeEvent } from "@supabase/supabase-js";
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  CheckCircle2,
  Cloud,
  HardDrive,
  Lock,
  LogOut,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { ProfileHub } from "@/components/account/ProfileHub";
import { Page } from "@/components/layout/Page";
import { Button } from "@/components/ui/Button";
import { Field, FileInput, Input, SegmentedControl, Switch, Textarea } from "@/components/ui/Controls";
import { Badge, type Tone } from "@/components/ui/Indicators";
import { Callout, Panel, PanelHeader } from "@/components/ui/Surfaces";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import {
  MIN_PASSWORD,
  checkEmail,
  checkPassword,
  checkRepeat,
  localizePasswordStrengthLabel,
  passwordStrength,
  signUpProblem,
} from "@/lib/account-validation";
import { describeAuthError, describeCloudProblem } from "@/lib/cloud";
import { pickLocale, useLocale, type Locale } from "@/lib/i18n";
import { AVATARS_BUCKET, AVATAR_MAX_BYTES, describeSocialError, getPublicAvatarUrl } from "@/lib/social";
import { cloudConfig, googleEnabled, supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import { useAnalysisLibrary } from "@/store/analysis";
import {
  rememberPendingAgeConfirmation,
  useAuthStore,
  useIsAdmin,
  useIsStaff,
  type AccountStatus,
  type AppRole,
  type BiometricConsentPurpose,
  type BiometricConsentRow,
} from "@/store/auth";

type Mode = "in" | "up" | "forgot";
/** The "check your inbox" step after sign-up or a reset request. */
type Sent = { kind: "signup" | "reset"; email: string };
type Message = { tone: "bad" | "good"; text: string };

const RESEND_SECONDS = 30;
const USERNAME_PATTERN = /^[a-z0-9_]{3,24}$/;
const AVATAR_MIME_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
const BASE_POLICY_VERSION = "2026-12";

const CONSENT_PURPOSES: readonly BiometricConsentPurpose[] = ["face_scan", "video_scan", "photo_sharing"];

const safeNextPath = (raw: string | null): string | null => {
  if (!raw) return null;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return null;
  return raw;
};

/** Supabase sends a failed redirect (a cancelled Google sign-in, an expired e-mail link) back as `#error_description=…`. */
const errorFromAddress = (): string | null => {
  if (typeof window === "undefined") return null;
  const read = (raw: string) => {
    const params = new URLSearchParams(raw.replace(/^[#?]/, ""));
    const description = params.get("error_description");
    if (!description) return null;
    return describeAuthError({ message: description.replace(/\+/g, " "), code: params.get("error_code") ?? undefined });
  };
  return read(window.location.hash) ?? read(window.location.search);
};

const roleBadgeMeta = (role: AppRole, locale: Locale): { label: string; tone: Tone } => {
  if (role === "admin") return { label: pickLocale(locale, { en: "Admin", pl: "Administrator" }), tone: "accent" };
  if (role === "moderator") return { label: pickLocale(locale, { en: "Moderator", pl: "Moderator" }), tone: "ai" };
  return { label: pickLocale(locale, { en: "Member", pl: "Użytkownik" }), tone: "neutral" };
};

const statusBadgeMeta = (status: AccountStatus, locale: Locale): { label: string; tone: Tone } => {
  if (status === "banned") return { label: pickLocale(locale, { en: "Banned", pl: "Zablokowane" }), tone: "bad" };
  if (status === "suspended") {
    return { label: pickLocale(locale, { en: "Suspended", pl: "Zawieszone" }), tone: "warn" };
  }
  return { label: pickLocale(locale, { en: "Active", pl: "Aktywne" }), tone: "good" };
};

const consentLabel = (purpose: BiometricConsentPurpose, locale: Locale): { title: string; description: string } => {
  if (purpose === "face_scan") {
    return {
      title: pickLocale(locale, { en: "Face photo analysis", pl: "Analiza zdjęć twarzy" }),
      description: pickLocale(locale, {
        en: "Allows processing still face photos for geometric landmark measurements (processed on your device).",
        pl: "Pozwala przetwarzać zdjęcia twarzy do pomiarów punktów geometrycznych (lokalnie na urządzeniu).",
      }),
    };
  }
  if (purpose === "video_scan") {
    return {
      title: pickLocale(locale, { en: "Live & video face scan", pl: "Skan twarzy na żywo i z wideo" }),
      description: pickLocale(locale, {
        en: "Allows extracting key frames locally during guided camera or video scans.",
        pl: "Pozwala lokalnie wybierać klatki podczas skanu kamerą na żywo lub z klipu wideo.",
      }),
    };
  }
  return {
    title: pickLocale(locale, { en: "Optional cloud photo sharing", pl: "Opcjonalne udostępnianie zdjęć w chmurze" }),
    description: pickLocale(locale, {
      en: "Allows uploading private photographs only when you explicitly share them with friend groups.",
      pl: "Pozwala przesyłać prywatne zdjęcia wyłącznie wtedy, gdy sam je udostępnisz grupie znajomych.",
    }),
  };
};

const nextPolicyVersion = (consents: readonly BiometricConsentRow[], purpose: BiometricConsentPurpose): string => {
  const existing = new Set(consents.filter((c) => c.purpose === purpose).map((c) => c.policy_version));
  if (!existing.has(BASE_POLICY_VERSION)) return BASE_POLICY_VERSION;
  let index = 2;
  while (existing.has(`${BASE_POLICY_VERSION}-r${index}`) && index < 999) {
    index += 1;
  }
  return `${BASE_POLICY_VERSION}-r${index}`;
};

const formatDate = (iso: string, locale: Locale): string => {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString(locale === "pl" ? "pl-PL" : "en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
};

const GoogleMark = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden>
    <path
      fill="#4285F4"
      d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.4a5.5 5.5 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.6-5.2 3.6-8.8Z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.9-3c-1.1.7-2.4 1.2-4 1.2-3.1 0-5.7-2.1-6.6-4.900H1.400v3.100A12 12 0 0 0 12 24Z"
    />
    <path fill="#FBBC05" d="M5.4 14.400a7.2 7.2 0 0 1 0-4.700V6.600H1.400a12 12 0 0 0 0 10.800l4-3Z" />
    <path
      fill="#EA4335"
      d="M12 4.800c1.8 0 3.3.6 4.6 1.800l3.4-3.400A12 12 0 0 0 1.4 6.600l4 3.100C6.3 6.9 8.9 4.8 12 4.800Z"
    />
  </svg>
);

const STRENGTH_BAR = ["bg-line", "bg-bad", "bg-warn", "bg-good"] as const;

/** A password input with a show/hide button, optional strength meter and its own error text. */
function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  error,
  hint,
  meter,
  locale,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  error?: string | null;
  hint?: React.ReactNode;
  meter?: boolean;
  locale: Locale;
}) {
  const [shown, setShown] = React.useState(false);
  const strength = passwordStrength(value);
  return (
    <Field label={label} htmlFor={id} error={error} hint={hint}>
      <div className="relative">
        <Input
          id={id}
          type={shown ? "text" : "password"}
          autoComplete={autoComplete}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="pr-16"
        />
        <button
          type="button"
          className="focusring absolute inset-y-0 right-2 rounded px-1 text-sm text-accent hover:underline"
          aria-pressed={shown}
          onClick={() => setShown((current) => !current)}
        >
          {shown ? pickLocale(locale, { en: "Hide", pl: "Ukryj" }) : pickLocale(locale, { en: "Show", pl: "Pokaż" })}
        </button>
      </div>
      {meter && value && (
        <div className="mt-1 flex items-center gap-2" aria-live="polite">
          <span className="flex flex-1 gap-1" aria-hidden>
            {[1, 2, 3].map((step) => (
              <span
                key={step}
                className={`h-1 flex-1 rounded-full ${step <= strength.level ? STRENGTH_BAR[strength.level] : "bg-line"}`}
              />
            ))}
          </span>
          <span className="text-sm text-muted">{localizePasswordStrengthLabel(strength.label, locale)}</span>
        </div>
      )}
    </Field>
  );
}

const initialsOf = (
  displayName: string | null | undefined,
  username: string | undefined,
  email: string | undefined,
) => {
  const source = (displayName || username || email || "FL").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return source.slice(0, 2).toUpperCase();
};

export default function AccountPage() {
  const client = supabase();
  const locale = useLocale();
  const reduced = useReducedMotion();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const nextPath = safeNextPath(searchParams.get("next"));
  const library = useAnalysisLibrary();

  const user = useAuthStore((s) => s.user);
  const profile = useAuthStore((s) => s.profile);
  const consents = useAuthStore((s) => s.consents);
  const appMode = useAuthStore((s) => s.appMode);
  const preferLocal = useAuthStore((s) => s.preferLocal);
  const refreshSession = useAuthStore((s) => s.refreshSession);
  const updateProfile = useAuthStore((s) => s.updateProfile);
  const loadConsents = useAuthStore((s) => s.loadConsents);
  const recordConsent = useAuthStore((s) => s.recordConsent);
  const revokeConsent = useAuthStore((s) => s.revokeConsent);
  const signOutStore = useAuthStore((s) => s.signOut);
  const setPreferLocal = useAuthStore((s) => s.setPreferLocal);
  const isStaff = useIsStaff();
  const isAdmin = useIsAdmin();

  // Auth / recovery state
  const [recovering, setRecovering] = React.useState(false);
  const [mode, setMode] = React.useState<Mode>(searchParams.get("mode") === "up" ? "up" : "in");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [repeat, setRepeat] = React.useState("");
  const [touched, setTouched] = React.useState({ email: false, password: false, repeat: false });
  const [sent, setSent] = React.useState<Sent | null>(null);
  const [signupAge18, setSignupAge18] = React.useState(false);
  const [signupAgeAttempted, setSignupAgeAttempted] = React.useState(false);
  const [wait, setWait] = React.useState(0);
  const [newPassword, setNewPassword] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [confirmEmail, setConfirmEmail] = React.useState("");
  const [message, setMessage] = React.useState<Message | null>(() => {
    const text = errorFromAddress();
    return text ? { tone: "bad", text } : null;
  });

  // Profile editor state
  const [displayNameDraft, setDisplayNameDraft] = React.useState(profile?.display_name ?? "");
  const [usernameDraft, setUsernameDraft] = React.useState(profile?.username ?? "");
  const [bioDraft, setBioDraft] = React.useState(profile?.bio ?? "");
  const [isPublicDraft, setIsPublicDraft] = React.useState(profile?.is_public ?? true);
  const [ageConfirmedDraft, setAgeConfirmedDraft] = React.useState(profile?.age_confirmed_18_plus ?? false);
  const [profileSaving, setProfileSaving] = React.useState(false);
  const [profileMessage, setProfileMessage] = React.useState<Message | null>(null);
  const [avatarBusy, setAvatarBusy] = React.useState(false);
  const [avatarError, setAvatarError] = React.useState<string | null>(null);
  const [consentBusy, setConsentBusy] = React.useState<BiometricConsentPurpose | null>(null);
  const [consentMessage, setConsentMessage] = React.useState<Message | null>(null);

  React.useEffect(() => {
    setDisplayNameDraft(profile?.display_name ?? "");
    setUsernameDraft(profile?.username ?? "");
    setBioDraft(profile?.bio ?? "");
    setIsPublicDraft(profile?.is_public ?? true);
    setAgeConfirmedDraft(profile?.age_confirmed_18_plus ?? false);
  }, [
    profile?.id,
    profile?.display_name,
    profile?.username,
    profile?.bio,
    profile?.is_public,
    profile?.age_confirmed_18_plus,
  ]);

  React.useEffect(() => {
    if (!client) return;
    const { data } = client.auth.onAuthStateChange((event: AuthChangeEvent) => {
      if (event === "PASSWORD_RECOVERY") setRecovering(true);
    });
    return () => data.subscription.unsubscribe();
  }, [client]);

  const refreshProfile = useAuthStore((s) => s.refreshProfile);
  React.useEffect(() => {
    if (!user || !client) return;
    void loadConsents().catch(() => undefined);
    void refreshProfile().catch(() => undefined);
  }, [user, client, loadConsents, refreshProfile]);

  React.useEffect(() => {
    if (user && !recovering && nextPath) {
      navigate(nextPath, { replace: true });
    }
  }, [user, recovering, nextPath, navigate]);

  React.useEffect(() => {
    if (wait <= 0) return;
    const timer = window.setTimeout(() => setWait((seconds) => seconds - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [wait]);

  const touch = (field: keyof typeof touched) => setTouched((current) => ({ ...current, [field]: true }));
  const emailError = checkEmail(email, locale);
  const passwordError = mode === "up" ? checkPassword(password, locale) : null;
  const repeatError = mode === "up" ? checkRepeat(password, repeat, locale) : null;
  const problem =
    mode === "up"
      ? signUpProblem(email, password, repeat, locale)
      : mode === "forgot"
        ? emailError
        : (emailError ?? (password ? null : pickLocale(locale, { en: "Enter your password.", pl: "Wpisz hasło." })));

  const fail = (error: Parameters<typeof describeAuthError>[0]) =>
    setMessage({ tone: "bad", text: describeAuthError(error, locale) });

  const submit = async () => {
    if (!client) return;
    setTouched({ email: true, password: true, repeat: true });
    if (problem) return;
    if (mode === "up" && !signupAge18) {
      setSignupAgeAttempted(true);
      setMessage({
        tone: "bad",
        text: pickLocale(locale, {
          en: "Confirm that you are 18 or older to create an account.",
          pl: "Potwierdź, że masz ukończone 18 lat, aby założyć konto.",
        }),
      });
      return;
    }
    if (mode === "up") rememberPendingAgeConfirmation();
    setBusy(true);
    setMessage(null);
    const result =
      mode === "in"
        ? await client.auth.signInWithPassword({ email: email.trim(), password })
        : await client.auth.signUp({
            email: email.trim(),
            password,
            options: {
              emailRedirectTo: `${window.location.origin}/account`,
              data: { age_confirmed_18_plus: true },
            },
          });
    setBusy(false);
    if (result.error) return fail(result.error);
    if (result.data.session) {
      await refreshSession();
      return;
    }
    if (mode === "up") {
      setSent({ kind: "signup", email: email.trim() });
      setWait(RESEND_SECONDS);
    }
  };

  const resend = async () => {
    if (!client || !sent || wait > 0) return;
    setBusy(true);
    setMessage(null);
    const { error } =
      sent.kind === "signup"
        ? await client.auth.resend({
            type: "signup",
            email: sent.email,
            options: { emailRedirectTo: `${window.location.origin}/account` },
          })
        : await client.auth.resetPasswordForEmail(sent.email, { redirectTo: `${window.location.origin}/account` });
    setBusy(false);
    if (error) return fail(error);
    setWait(RESEND_SECONDS);
    setMessage({ tone: "good", text: pickLocale(locale, { en: "Sent again.", pl: "Wysłano ponownie." }) });
  };

  const switchMode = (next: Mode) => {
    setMode(next);
    setMessage(null);
    setSent(null);
    setSignupAgeAttempted(false);
    setTouched({ email: false, password: false, repeat: false });
    setRepeat("");
  };

  const google = async () => {
    if (!client) return;
    setBusy(true);
    setMessage(null);
    const { error } = await client.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/account${nextPath ? `?next=${encodeURIComponent(nextPath)}` : ""}`,
      },
    });
    if (error) {
      setBusy(false);
      fail(error);
    }
  };

  const forgot = async () => {
    if (!client) return;
    touch("email");
    if (emailError) return;
    setBusy(true);
    setMessage(null);
    const { error } = await client.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/account`,
    });
    setBusy(false);
    if (error) return fail(error);
    setSent({ kind: "reset", email: email.trim() });
    setWait(RESEND_SECONDS);
  };

  const saveNewPassword = async () => {
    if (!client) return;
    setBusy(true);
    setMessage(null);
    const { error } = await client.auth.updateUser({ password: newPassword });
    setBusy(false);
    if (error) return fail(error);
    setNewPassword("");
    setRecovering(false);
    setMessage({ tone: "good", text: pickLocale(locale, { en: "Password changed.", pl: "Hasło zostało zmienione." }) });
  };

  const handleAvatarFiles = async (files: File[]) => {
    const file = files[0];
    if (!file || !client || !user) return;
    setAvatarError(null);
    setProfileMessage(null);

    const ext = AVATAR_MIME_EXT[file.type];
    if (!ext) {
      setAvatarError(
        pickLocale(locale, {
          en: "Choose a JPEG, PNG, or WebP image.",
          pl: "Wybierz obraz JPEG, PNG lub WebP.",
        }),
      );
      return;
    }
    if (file.size > AVATAR_MAX_BYTES) {
      setAvatarError(
        pickLocale(locale, {
          en: "Avatar must be 300 KB or smaller.",
          pl: "Awatar może mieć maksymalnie 300 KB.",
        }),
      );
      return;
    }
    if (!profile?.age_confirmed_18_plus) {
      setAvatarError(
        pickLocale(locale, {
          en: "Confirm you are 18+ and save your profile before uploading an avatar.",
          pl: "Potwierdź pełnoletność (18+) i zapisz profil, aby dodać awatar.",
        }),
      );
      return;
    }

    setAvatarBusy(true);
    try {
      const existing = await client.storage.from(AVATARS_BUCKET).list(user.id, { limit: 100 });
      const oldNames = (existing.data ?? []).map((item) => `${user.id}/${item.name}`);
      const nextPathInBucket = `${user.id}/avatar-${Date.now()}.${ext}`;
      const upload = await client.storage.from(AVATARS_BUCKET).upload(nextPathInBucket, file, {
        upsert: false,
        contentType: file.type,
      });
      if (upload.error) throw upload.error;

      const publicUrl = getPublicAvatarUrl(client, nextPathInBucket);
      await updateProfile({ avatar_url: publicUrl });

      if (oldNames.length > 0) {
        await client.storage
          .from(AVATARS_BUCKET)
          .remove(oldNames)
          .catch(() => undefined);
      }
      setProfileMessage({
        tone: "good",
        text: pickLocale(locale, { en: "Avatar updated.", pl: "Awatar zaktualizowany." }),
      });
    } catch (error) {
      setAvatarError(describeSocialError(error as { code?: string; message?: string }, locale));
    } finally {
      setAvatarBusy(false);
    }
  };

  /** 18+ is saved the moment it is toggled (no separate Save step) and the store is refreshed from the server. */
  const handleToggleAge = async (next: boolean) => {
    const previous = ageConfirmedDraft;
    setAgeConfirmedDraft(next);
    setProfileMessage(null);
    try {
      await updateProfile({ age_confirmed_18_plus: next });
      setProfileMessage({
        tone: "good",
        text: pickLocale(locale, {
          en: next ? "18+ confirmation saved." : "18+ confirmation removed.",
          pl: next ? "Potwierdzenie 18+ zapisane." : "Potwierdzenie 18+ usunięte.",
        }),
      });
    } catch (error) {
      setAgeConfirmedDraft(previous);
      setProfileMessage({
        tone: "bad",
        text: describeSocialError(error as { code?: string; message?: string }, locale),
      });
    }
  };

  const handleSaveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    setProfileMessage(null);
    const cleanedUsername = usernameDraft.trim().toLowerCase();
    const cleanedDisplayName = displayNameDraft.trim();
    const cleanedBio = bioDraft.trim();

    if (!USERNAME_PATTERN.test(cleanedUsername)) {
      setProfileMessage({
        tone: "bad",
        text: pickLocale(locale, {
          en: "Username must be 3–24 characters using lowercase letters, digits, or underscores.",
          pl: "Nazwa użytkownika musi mieć 3–24 znaki: małe litery, cyfry lub podkreślenie (_).",
        }),
      });
      return;
    }
    if (cleanedDisplayName.length > 60) {
      setProfileMessage({
        tone: "bad",
        text: pickLocale(locale, {
          en: "Display name must be at most 60 characters.",
          pl: "Wyświetlana nazwa może mieć maksymalnie 60 znaków.",
        }),
      });
      return;
    }
    if (cleanedBio.length > 280) {
      setProfileMessage({
        tone: "bad",
        text: pickLocale(locale, {
          en: "Bio must be at most 280 characters.",
          pl: "Opis profilu może mieć maksymalnie 280 znaków.",
        }),
      });
      return;
    }

    setProfileSaving(true);
    try {
      await updateProfile({
        username: cleanedUsername,
        display_name: cleanedDisplayName || null,
        bio: cleanedBio || null,
        is_public: isPublicDraft,
        age_confirmed_18_plus: ageConfirmedDraft,
      });
      setProfileMessage({
        tone: "good",
        text: pickLocale(locale, { en: "Profile saved.", pl: "Profil zapisany." }),
      });
    } catch (error) {
      const err = error as { code?: string; message?: string };
      if (err.code === "23505") {
        setProfileMessage({
          tone: "bad",
          text: pickLocale(locale, {
            en: "That @username is already taken. Try another one.",
            pl: "Ta nazwa @username jest już zajęta. Wybierz inną.",
          }),
        });
      } else {
        setProfileMessage({
          tone: "bad",
          text: describeSocialError(err, locale),
        });
      }
    } finally {
      setProfileSaving(false);
    }
  };

  const handleGrantConsent = async (purpose: BiometricConsentPurpose) => {
    setConsentBusy(purpose);
    setConsentMessage(null);
    try {
      const version = nextPolicyVersion(consents, purpose);
      await recordConsent(purpose, version);
      setConsentMessage({
        tone: "good",
        text: pickLocale(locale, { en: "Consent recorded.", pl: "Zgoda została zapisana." }),
      });
    } catch (error) {
      // Local state can be stale (another tab, a retry): re-read what the server actually holds.
      void loadConsents().catch(() => undefined);
      setConsentMessage({
        tone: "bad",
        text: describeSocialError(error as { code?: string; message?: string }, locale),
      });
    } finally {
      setConsentBusy(null);
    }
  };

  const handleRevokeConsent = async (purpose: BiometricConsentPurpose, consentId: string) => {
    setConsentBusy(purpose);
    setConsentMessage(null);
    try {
      await revokeConsent(consentId);
      setConsentMessage({
        tone: "good",
        text: pickLocale(locale, { en: "Consent withdrawn.", pl: "Zgoda została wycofana." }),
      });
    } catch (error) {
      setConsentMessage({
        tone: "bad",
        text: describeSocialError(error as { code?: string; message?: string }, locale),
      });
    } finally {
      setConsentBusy(null);
    }
  };

  /** Files first (Supabase does not remove them with the account), then the account, which takes photos and votes along. */
  const deleteAccount = async () => {
    if (!client || !user) return;
    setBusy(true);
    setMessage(null);
    try {
      const folder = user.id;
      for (;;) {
        const listed = await client.storage.from("photos").list(folder, { limit: 100 });
        if (listed.error) throw listed.error;
        const names = (listed.data ?? []).map((f) => `${folder}/${f.name}`);
        if (names.length === 0) break;
        const gone = await client.storage.from("photos").remove(names);
        if (gone.error) throw gone.error;
      }
      // Best-effort cleanup of avatar objects before deleting auth.users
      const avatarsListed = await client.storage.from(AVATARS_BUCKET).list(folder, { limit: 100 });
      if (!avatarsListed.error && (avatarsListed.data ?? []).length > 0) {
        const avatarNames = avatarsListed.data.map((f) => `${folder}/${f.name}`);
        await client.storage
          .from(AVATARS_BUCKET)
          .remove(avatarNames)
          .catch(() => undefined);
      }

      const { error } = await client.rpc("delete_my_account");
      if (error) throw error;
      await signOutStore();
      setDeleting(false);
      setConfirmEmail("");
      setMessage({
        tone: "good",
        text: pickLocale(locale, {
          en: "Your account and everything stored in the cloud were deleted.",
          pl: "Twoje konto i wszystkie dane w chmurze zostały usunięte.",
        }),
      });
    } catch (e) {
      setMessage({
        tone: "bad",
        text: pickLocale(locale, {
          en: `Could not delete the account: ${describeAuthError(e as { message?: string }, "en")}. Nothing else was changed.`,
          pl: `Nie udało się usunąć konta: ${describeAuthError(e as { message?: string }, "pl")}. Pozostałe dane nie zostały zmienione.`,
        }),
      });
    } finally {
      setBusy(false);
    }
  };

  const roleMeta = roleBadgeMeta(profile?.role ?? "user", locale);
  const statusMeta = statusBadgeMeta(profile?.status ?? "active", locale);
  const cloudActive = appMode.mode === "cloud";

  return (
    <Page width="form">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-title font-semibold tracking-tight text-ink">
            {pickLocale(locale, { en: "Account", pl: "Konto" })}
          </h1>
          <p className="mt-1 text-md text-muted">
            {pickLocale(locale, {
              en: "Manage your profile, privacy consents, and cloud or offline workspace mode.",
              pl: "Zarządzaj profilem, zgodami prywatności oraz trybem pracy lokalnej lub w chmurze.",
            })}
          </p>
        </div>
        <Badge tone={cloudActive ? "accent" : "measured"}>
          {cloudActive ? (
            <Cloud className="h-3.5 w-3.5" aria-hidden />
          ) : (
            <HardDrive className="h-3.5 w-3.5" aria-hidden />
          )}
          {cloudActive
            ? pickLocale(locale, { en: "Cloud sync", pl: "Chmura" })
            : pickLocale(locale, { en: "Local offline mode", pl: "Tryb lokalny offline" })}
        </Badge>
      </div>

      {user && recovering ? (
        <Panel className="max-w-lg p-5">
          <PanelHeader
            title={pickLocale(locale, { en: "Reset your password", pl: "Ustaw nowe hasło" })}
            subtitle={pickLocale(locale, {
              en: `Choose a new password for ${user.email}.`,
              pl: `Wybierz nowe hasło dla konta ${user.email}.`,
            })}
          />
          <form
            className="mt-4 flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void saveNewPassword();
            }}
          >
            <PasswordField
              id="account-new-password"
              label={pickLocale(locale, { en: "New password", pl: "Nowe hasło" })}
              hint={pickLocale(locale, {
                en: `At least ${MIN_PASSWORD} characters.`,
                pl: `Co najmniej ${MIN_PASSWORD} znaków.`,
              })}
              value={newPassword}
              onChange={setNewPassword}
              autoComplete="new-password"
              meter
              locale={locale}
            />
            {message && <Callout tone={message.tone}>{message.text}</Callout>}
            <div>
              <Button type="submit" disabled={busy || newPassword.length < MIN_PASSWORD}>
                {pickLocale(locale, { en: "Save new password", pl: "Zapisz nowe hasło" })}
              </Button>
            </div>
          </form>
        </Panel>
      ) : user && searchParams.get("view") !== "edit" ? (
        <ProfileHub />
      ) : user ? (
        <div className="flex flex-col gap-5" data-testid="account-profile">
          <Link to="/account" className="focusring w-fit rounded text-sm font-medium text-accent hover:underline">
            ← {pickLocale(locale, { en: "Back to profile", pl: "Wróć do profilu" })}
          </Link>
          {/* Profile Hero Card */}
          <Panel className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex min-w-0 items-center gap-4">
                <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-full border border-line bg-raised">
                  {profile?.avatar_url ? (
                    <img
                      src={profile.avatar_url}
                      alt={profile.display_name || profile.username}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-accent/15 text-xl font-semibold text-accent">
                      {initialsOf(profile?.display_name, profile?.username, user.email)}
                    </div>
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate text-section font-semibold text-ink">
                      {profile?.display_name || (profile?.username ? `@${profile.username}` : user.email)}
                    </h2>
                    <Badge tone={roleMeta.tone}>{roleMeta.label}</Badge>
                    <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
                  </div>
                  <p className="mt-0.5 truncate text-md text-muted">
                    {profile?.username ? `@${profile.username}` : "@member"}
                    {user.email ? ` · ${user.email}` : ""}
                  </p>
                  <p className="mt-1 text-sm text-faint">
                    {pickLocale(locale, {
                      en: `Signed in${user.app_metadata?.provider === "google" ? " with Google" : ""}`,
                      pl: `Zalogowano${user.app_metadata?.provider === "google" ? " przez Google" : ""}`,
                    })}
                    {profile?.created_at
                      ? ` · ${pickLocale(locale, { en: "Joined", pl: "Dołączono" })} ${formatDate(profile.created_at, locale)}`
                      : ""}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {isStaff && (
                  <Link
                    to="/admin"
                    data-testid="account-admin-link"
                    className="focusring inline-flex h-10 items-center gap-2 rounded-full border border-accent/40 bg-accent/10 px-4 text-sm font-medium text-accent transition-colors hover:bg-accent/15"
                  >
                    <ShieldCheck className="h-4 w-4" aria-hidden />
                    {pickLocale(locale, {
                      en: "Moderation & Admin Console",
                      pl: "Panel administracji i moderacji",
                    })}
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                  </Link>
                )}
              </div>
            </div>

            {profile && profile.status !== "active" && (
              <Callout tone={profile.status === "banned" ? "bad" : "warn"} className="mt-4">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  <div>
                    <p className="font-medium">
                      {profile.status === "banned"
                        ? pickLocale(locale, {
                            en: "Your account is restricted.",
                            pl: "Twoje konto zostało zablokowane.",
                          })
                        : pickLocale(locale, {
                            en: "Your account is temporarily suspended.",
                            pl: "Twoje konto jest tymczasowo zawieszone.",
                          })}
                    </p>
                    {profile.status_reason && <p className="mt-0.5 text-sm">{profile.status_reason}</p>}
                    {profile.suspended_until && (
                      <p className="mt-0.5 text-sm">
                        {pickLocale(locale, {
                          en: `Until ${formatDate(profile.suspended_until, locale)}`,
                          pl: `Do ${formatDate(profile.suspended_until, locale)}`,
                        })}
                      </p>
                    )}
                  </div>
                </div>
              </Callout>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4">
              <FileInput
                variant="button"
                accept="image/jpeg,image/png,image/webp"
                disabled={avatarBusy || !client}
                onFiles={(files) => void handleAvatarFiles(files)}
                icon={<Camera className="h-4 w-4" aria-hidden />}
                label={
                  avatarBusy
                    ? pickLocale(locale, { en: "Uploading…", pl: "Wysyłanie…" })
                    : pickLocale(locale, { en: "Upload avatar", pl: "Zmień awatar" })
                }
                hint={pickLocale(locale, {
                  en: "JPEG, PNG or WebP · max 300 KB",
                  pl: "JPEG, PNG lub WebP · maks. 300 KB",
                })}
                error={avatarError}
              />
            </div>
          </Panel>

          <div className="grid gap-5 lg:grid-cols-2">
            {/* Profile Editor */}
            <Panel className="p-5" data-testid="account-profile-editor">
              <PanelHeader
                className="px-0 pt-0"
                title={pickLocale(locale, { en: "Public profile", pl: "Profil publiczny" })}
                subtitle={pickLocale(locale, {
                  en: "Edit how you appear in community posts, guides, and friend groups.",
                  pl: "Ustaw, jak wyświetlasz się w społeczności i grupach znajomych.",
                })}
              />
              <form className="mt-4 flex flex-col gap-3.5" onSubmit={(e) => void handleSaveProfile(e)}>
                <Field
                  label={pickLocale(locale, { en: "Display name", pl: "Wyświetlana nazwa" })}
                  htmlFor="profile-display-name"
                >
                  <Input
                    id="profile-display-name"
                    maxLength={60}
                    value={displayNameDraft}
                    onChange={(e) => setDisplayNameDraft(e.target.value)}
                    placeholder={pickLocale(locale, { en: "Your name", pl: "Twoje imię lub pseudonim" })}
                  />
                </Field>

                <Field
                  label={pickLocale(locale, { en: "Username", pl: "Nazwa użytkownika (@username)" })}
                  htmlFor="profile-username"
                  hint={pickLocale(locale, {
                    en: "3–24 characters: lowercase letters, numbers, underscores.",
                    pl: "3–24 znaki: małe litery, cyfry i podkreślenie (_).",
                  })}
                >
                  <Input
                    id="profile-username"
                    maxLength={24}
                    value={usernameDraft}
                    onChange={(e) => setUsernameDraft(e.target.value.toLowerCase())}
                    placeholder="alex_fit"
                  />
                </Field>

                <Field
                  label={pickLocale(locale, { en: "Bio", pl: "O mnie" })}
                  htmlFor="profile-bio"
                  hint={`${bioDraft.length} / 280`}
                >
                  <Textarea
                    id="profile-bio"
                    maxLength={280}
                    value={bioDraft}
                    onChange={(e) => setBioDraft(e.target.value)}
                    placeholder={pickLocale(locale, {
                      en: "Short note about your goals or routines.",
                      pl: "Krótki opis Twoich celów lub rutyny.",
                    })}
                  />
                </Field>

                <div className="space-y-3 border-t border-line pt-3">
                  <Switch
                    id="profile-is-public"
                    checked={isPublicDraft}
                    onChange={setIsPublicDraft}
                    label={pickLocale(locale, { en: "Public profile", pl: "Profil publiczny" })}
                    description={pickLocale(locale, {
                      en: "Allow community members to view your @username, display name, and avatar.",
                      pl: "Pozwól członkom społeczności widzieć Twoje @username, nazwę i awatar.",
                    })}
                  />
                  <Switch
                    id="profile-age-18"
                    checked={ageConfirmedDraft}
                    onChange={(next) => void handleToggleAge(next)}
                    label={pickLocale(locale, {
                      en: "I confirm I am 18 or older",
                      pl: "Potwierdzam, że mam ukończone 18 lat",
                    })}
                    description={pickLocale(locale, {
                      en: "Required before posting to the community, uploading avatars/photos, or moderating.",
                      pl: "Wymagane do publikowania w społeczności, dodawania zdjęć/awataru i moderacji.",
                    })}
                  />
                </div>

                {profileMessage && <Callout tone={profileMessage.tone}>{profileMessage.text}</Callout>}

                <div>
                  <Button type="submit" disabled={profileSaving || !client}>
                    {profileSaving
                      ? pickLocale(locale, { en: "Saving…", pl: "Zapisywanie…" })
                      : pickLocale(locale, { en: "Save profile", pl: "Zapisz profil" })}
                  </Button>
                </div>
              </form>
            </Panel>

            {/* Mode & Quick Links */}
            <div className="flex flex-col gap-5">
              <Panel className="p-5" data-testid="account-mode-card">
                <PanelHeader
                  className="px-0 pt-0"
                  title={pickLocale(locale, { en: "Workspace mode", pl: "Tryb pracy" })}
                  subtitle={pickLocale(locale, {
                    en: "Face scans always stay on your device unless you choose to share them.",
                    pl: "Skany twarzy zawsze zostają na Twoim urządzeniu, dopóki sam ich nie udostępnisz.",
                  })}
                />
                <div className="mt-4 flex flex-col gap-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="min-w-0 rounded-xl border border-line/70 bg-canvas/50 p-3">
                      <div className="text-xs text-faint">
                        {pickLocale(locale, { en: "Current mode", pl: "Aktywny tryb" })}
                      </div>
                      <div className="mt-1 text-md font-semibold text-ink">
                        {cloudActive
                          ? pickLocale(locale, { en: "Cloud connected", pl: "Połączono z chmurą" })
                          : pickLocale(locale, { en: "Local offline", pl: "Lokalny offline" })}
                      </div>
                    </div>
                    <div className="min-w-0 rounded-xl border border-line/70 bg-canvas/50 p-3">
                      <div className="text-xs text-faint">
                        {pickLocale(locale, { en: "Local scans", pl: "Lokalne skany" })}
                      </div>
                      <div className="numeric mt-1 text-md font-semibold text-ink">{library.length}</div>
                    </div>
                  </div>

                  <Switch
                    id="account-prefer-local"
                    checked={preferLocal}
                    onChange={(val) => setPreferLocal(val)}
                    label={pickLocale(locale, { en: "Prefer local offline mode", pl: "Preferuj tryb lokalny offline" })}
                    description={pickLocale(locale, {
                      en: "Pause cloud sync and social publishing while keeping full local analysis.",
                      pl: "Wstrzymaj synchronizację chmury i publikowanie, zachowując pełną analizę lokalną.",
                    })}
                  />

                  <div className="flex flex-wrap gap-2 border-t border-line/70 pt-3">
                    <Link
                      to="/new"
                      className="focusring inline-flex min-h-[44px] items-center rounded-full border border-line/70 bg-raised px-4 text-sm font-medium text-ink hover:border-faint sm:min-h-0 sm:h-9 sm:px-3.5"
                    >
                      {pickLocale(locale, { en: "New scan", pl: "Nowy skan" })}
                    </Link>
                    <Link
                      to="/progress"
                      className="focusring inline-flex min-h-[44px] items-center rounded-full border border-line/70 bg-raised px-4 text-sm font-medium text-ink hover:border-faint sm:min-h-0 sm:h-9 sm:px-3.5"
                    >
                      {pickLocale(locale, { en: "Progress", pl: "Postępy" })}
                    </Link>
                    <Link
                      to="/groups"
                      className="focusring inline-flex min-h-[44px] items-center rounded-full border border-line/70 bg-raised px-4 text-sm font-medium text-ink hover:border-faint sm:min-h-0 sm:h-9 sm:px-3.5"
                    >
                      {pickLocale(locale, { en: "Friend groups", pl: "Grupy znajomych" })}
                    </Link>
                    <Link
                      to="/rate"
                      className="focusring inline-flex min-h-[44px] items-center rounded-full border border-line/70 bg-raised px-4 text-sm font-medium text-ink hover:border-faint sm:min-h-0 sm:h-9 sm:px-3.5"
                    >
                      {pickLocale(locale, { en: "Rate photos", pl: "Oceniaj zdjęcia" })}
                    </Link>
                  </div>
                </div>
              </Panel>

              <Panel className="min-w-0 p-5">
                <PanelHeader
                  className="px-0 pt-0"
                  title={pickLocale(locale, { en: "Session & access", pl: "Sesja i dostęp" })}
                  subtitle={
                    isAdmin
                      ? pickLocale(locale, {
                          en: "Administrator privileges active for moderation and audit logs.",
                          pl: "Aktywne uprawnienia administratora do moderacji i logów audytu.",
                        })
                      : isStaff
                        ? pickLocale(locale, {
                            en: "Moderator privileges active for report review.",
                            pl: "Aktywne uprawnienia moderatora do obsługi zgłoszeń.",
                          })
                        : pickLocale(locale, {
                            en: "Sign out on shared devices or permanently delete your cloud account.",
                            pl: "Wyloguj się na współdzielonym urządzeniu lub trwale usuń konto w chmurze.",
                          })
                  }
                />
                {message && (
                  <Callout tone={message.tone} className="mt-3">
                    {message.text}
                  </Callout>
                )}
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <Button variant="secondary" className="min-h-[44px] sm:min-h-0" onClick={() => void signOutStore()}>
                    <LogOut className="h-4 w-4" aria-hidden />
                    {pickLocale(locale, { en: "Sign out", pl: "Wyloguj się" })}
                  </Button>
                  {!deleting && (
                    <Button variant="ghost" className="min-h-[44px] sm:min-h-0" onClick={() => setDeleting(true)}>
                      <Trash2 className="h-4 w-4" aria-hidden />
                      {pickLocale(locale, { en: "Delete account…", pl: "Usuń konto…" })}
                    </Button>
                  )}
                </div>

                {deleting && (
                  <div className="mt-4 flex flex-col gap-2.5 rounded-xl border border-bad/30 bg-bad/5 p-3.5">
                    <p className="text-sm text-muted">
                      {pickLocale(locale, {
                        en: "This deletes your account, avatars, every photograph you added, and all your votes in the cloud. It cannot be undone. Analyses saved in this browser are not touched. Type your e-mail to confirm.",
                        pl: "To trwale usunie Twoje konto, awatary, wszystkie dodane zdjęcia i głosy w chmurze. Operacja jest nieodwracalna. Lokalne analizy w przeglądarce pozostaną nietknięte. Wpisz swój e-mail, aby potwierdzić.",
                      })}
                    </p>
                    <Input
                      value={confirmEmail}
                      onChange={(e) => setConfirmEmail(e.target.value)}
                      placeholder={user.email ?? ""}
                      aria-label={pickLocale(locale, {
                        en: "Type your e-mail to confirm",
                        pl: "Wpisz swój e-mail, aby potwierdzić",
                      })}
                      autoComplete="off"
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="danger"
                        className="min-h-[44px] sm:min-h-0"
                        disabled={busy || confirmEmail.trim().toLowerCase() !== (user.email ?? "").toLowerCase()}
                        onClick={() => void deleteAccount()}
                      >
                        {pickLocale(locale, { en: "Delete my account", pl: "Usuń moje konto" })}
                      </Button>
                      <Button variant="ghost" className="min-h-[44px] sm:min-h-0" onClick={() => setDeleting(false)}>
                        {pickLocale(locale, { en: "Cancel", pl: "Anuluj" })}
                      </Button>
                    </div>
                  </div>
                )}
              </Panel>
            </div>
          </div>

          {/* Biometric Consents (GDPR / RODO Art. 9) */}
          <Panel className="min-w-0 p-5" data-testid="account-consents">
            <PanelHeader
              className="px-0 pt-0"
              title={pickLocale(locale, {
                en: "Biometric privacy consents (GDPR / RODO Art. 9)",
                pl: "Zgody prywatności biometrycznej (RODO Art. 9)",
              })}
              subtitle={pickLocale(locale, {
                en: "Explicit, revocable permissions recorded per purpose. Withdrawal applies immediately.",
                pl: "Wyraźne zgody zapisywane osobno dla każdego celu. Możesz je wycofać w dowolnym momencie.",
              })}
            />
            {consentMessage && (
              <Callout tone={consentMessage.tone} className="mt-3">
                {consentMessage.text}
              </Callout>
            )}
            <div className="mt-4 divide-y divide-line">
              {CONSENT_PURPOSES.map((purpose) => {
                const copy = consentLabel(purpose, locale);
                const latest = consents.find((c) => c.purpose === purpose) ?? null;
                const active = consents.find((c) => c.purpose === purpose && !c.revoked_at) ?? null;
                const isBusy = consentBusy === purpose;

                return (
                  <div
                    key={purpose}
                    className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-md font-medium text-ink">{copy.title}</span>
                        <Badge tone={active ? "good" : "neutral"}>
                          {active && <CheckCircle2 className="h-3 w-3" aria-hidden />}
                          {active
                            ? pickLocale(locale, { en: "Granted", pl: "Aktywna" })
                            : latest?.revoked_at
                              ? pickLocale(locale, { en: "Withdrawn", pl: "Wycofana" })
                              : pickLocale(locale, { en: "Not granted", pl: "Brak zgody" })}
                        </Badge>
                      </div>
                      <p className="mt-0.5 text-sm text-muted">{copy.description}</p>
                      {active ? (
                        <p className="mt-1 text-xs text-faint">
                          {pickLocale(locale, {
                            en: `Policy ${active.policy_version} · granted ${formatDate(active.granted_at, locale)}`,
                            pl: `Polityka ${active.policy_version} · udzielono ${formatDate(active.granted_at, locale)}`,
                          })}
                        </p>
                      ) : latest?.revoked_at ? (
                        <p className="mt-1 text-xs text-faint">
                          {pickLocale(locale, {
                            en: `Withdrawn ${formatDate(latest.revoked_at, locale)}`,
                            pl: `Wycofano ${formatDate(latest.revoked_at, locale)}`,
                          })}
                        </p>
                      ) : null}
                    </div>
                    <div className="shrink-0">
                      {active ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          className="min-h-[44px] sm:min-h-0"
                          disabled={isBusy || !client}
                          onClick={() => void handleRevokeConsent(purpose, active.id)}
                        >
                          {pickLocale(locale, { en: "Withdraw", pl: "Wycofaj" })}
                        </Button>
                      ) : (
                        <Button
                          variant="primary"
                          size="sm"
                          className="min-h-[44px] sm:min-h-0"
                          disabled={isBusy || !client}
                          onClick={() => void handleGrantConsent(purpose)}
                        >
                          {pickLocale(locale, { en: "Grant consent", pl: "Udziel zgody" })}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="mt-4 flex flex-wrap gap-4 border-t border-line/70 pt-3 text-sm">
              <Link to="/privacy" className="text-accent hover:underline">
                {pickLocale(locale, { en: "Privacy & RODO Notice", pl: "Prywatność i RODO" })}
              </Link>
              <Link to="/terms" className="text-accent hover:underline">
                {pickLocale(locale, { en: "Terms of Service", pl: "Regulamin" })}
              </Link>
            </div>
          </Panel>
        </div>
      ) : (
        <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
          {/* Local Workspace Summary */}
          <Panel className="min-w-0 p-5" data-testid="account-local-card">
            <div className="flex items-center gap-4">
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border border-line/70 bg-accent/15 text-lg font-semibold text-accent">
                FL
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-section font-semibold text-ink">
                    {pickLocale(locale, { en: "Local Workspace", pl: "Lokalna przestrzeń robocza" })}
                  </h2>
                  <Badge tone="measured">
                    {pickLocale(locale, { en: "Local offline mode", pl: "Tryb lokalny offline" })}
                  </Badge>
                </div>
                <p className="mt-1 text-md text-muted">
                  {pickLocale(locale, {
                    en: "All face scans and measurements work privately in your browser without an account.",
                    pl: "Wszystkie skany twarzy i pomiary działają prywatnie w przeglądarce bez konieczności logowania.",
                  })}
                </p>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0 rounded-xl border border-line/70 bg-canvas/50 p-3.5">
                <div className="text-xs text-faint">
                  {pickLocale(locale, { en: "Saved local scans", pl: "Zapisane skany lokalne" })}
                </div>
                <div className="numeric mt-1 text-xl font-semibold text-ink">{library.length}</div>
              </div>
              <div className="min-w-0 rounded-xl border border-line/70 bg-canvas/50 p-3.5">
                <div className="text-xs text-faint">
                  {pickLocale(locale, { en: "Data storage", pl: "Przechowywanie danych" })}
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-md font-semibold text-ink">
                  <Lock className="h-4 w-4 text-good" aria-hidden />
                  {pickLocale(locale, { en: "On this device", pl: "Tylko na urządzeniu" })}
                </div>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap gap-2">
              <Link
                to="/new"
                className="focusring inline-flex min-h-[44px] items-center rounded-full bg-accent px-5 text-sm font-medium text-canvas hover:opacity-95 sm:min-h-0 sm:h-10 sm:px-4"
              >
                {pickLocale(locale, { en: "Start face scan", pl: "Rozpocznij skan" })}
              </Link>
              <Link
                to="/progress"
                className="focusring inline-flex h-10 items-center rounded-full border border-line bg-raised px-4 text-sm font-medium text-ink hover:border-faint"
              >
                {pickLocale(locale, { en: "View progress", pl: "Zobacz postępy" })}
              </Link>
            </div>

            <div className="mt-5 flex flex-wrap gap-4 border-t border-line pt-3 text-sm">
              <Link to="/privacy" className="text-accent hover:underline">
                {pickLocale(locale, { en: "Privacy & RODO Notice", pl: "Prywatność i RODO" })}
              </Link>
              <Link to="/terms" className="text-accent hover:underline">
                {pickLocale(locale, { en: "Terms of Service", pl: "Regulamin" })}
              </Link>
            </div>
          </Panel>

          {/* Cloud Sign-In / Sign-Up Card */}
          <Panel className="min-w-0 p-5">
            <PanelHeader
              className="px-0 pt-0"
              title={pickLocale(locale, { en: "Cloud account", pl: "Konto w chmurze" })}
              subtitle={pickLocale(locale, {
                en: "Needed only for community posts, friend groups, and cloud profile backup.",
                pl: "Potrzebne wyłącznie do społeczności, grup znajomych i synchronizacji profilu.",
              })}
            />

            <div className="mt-4">
              {!cloudConfig.ok ? (
                <Callout tone="warn">{describeCloudProblem(cloudConfig.reason, locale)}</Callout>
              ) : (
                <AnimatePresence initial={false} mode="wait">
                  {sent ? (
                    <motion.div
                      key={`sent-${sent.kind}`}
                      initial={reduced ? false : { opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={reduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
                      transition={{ duration: 0.2, ease: [0.2, 0.7, 0.2, 1] }}
                      className="flex flex-col gap-3"
                      role="status"
                    >
                      <h3 className="text-lg font-medium text-ink">
                        {pickLocale(locale, { en: "Check your inbox", pl: "Sprawdź skrzynkę e-mail" })}
                      </h3>
                      <p className="text-md text-muted">
                        {sent.kind === "signup"
                          ? pickLocale(locale, {
                              en: "We sent a confirmation link to ",
                              pl: "Wysłaliśmy link potwierdzający na adres ",
                            })
                          : pickLocale(locale, {
                              en: "If that address has an account, a link to set a new password is on its way to ",
                              pl: "Jeśli konto istnieje, link do zmiany hasła został wysłany na adres ",
                            })}
                        <span className="break-all text-ink">{sent.email}</span>.{" "}
                        {pickLocale(locale, {
                          en: "Open it on this device to finish.",
                          pl: "Otwórz go na tym urządzeniu, aby dokończyć.",
                        })}
                      </p>
                      <p className="text-base text-faint">
                        {pickLocale(locale, {
                          en: "Nothing there after a minute? Check spam or promotions.",
                          pl: "Nie widzisz wiadomości po minucie? Sprawdź folder spam lub oferty.",
                        })}
                      </p>
                      {message && <Callout tone={message.tone}>{message.text}</Callout>}
                      <div className="flex flex-wrap items-center gap-3">
                        <Button
                          variant="secondary"
                          className="min-h-[44px] sm:min-h-0"
                          disabled={busy || wait > 0}
                          onClick={() => void resend()}
                        >
                          {wait > 0
                            ? pickLocale(locale, { en: `Send again in ${wait}s`, pl: `Wyślij ponownie za ${wait}s` })
                            : pickLocale(locale, { en: "Send again", pl: "Wyślij ponownie" })}
                        </Button>
                        <button
                          type="button"
                          className="focusring rounded text-base text-accent hover:underline"
                          onClick={() => switchMode("in")}
                        >
                          {pickLocale(locale, { en: "Back to sign in", pl: "Wróć do logowania" })}
                        </button>
                      </div>
                    </motion.div>
                  ) : (
                    <motion.div
                      key={mode}
                      initial={reduced ? false : { opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={reduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
                      transition={{ duration: 0.2, ease: [0.2, 0.7, 0.2, 1] }}
                      className="flex flex-col gap-4"
                    >
                      {mode === "forgot" ? (
                        <div>
                          <h3 className="text-lg font-medium text-ink">
                            {pickLocale(locale, { en: "Reset your password", pl: "Zresetuj hasło" })}
                          </h3>
                          <p className="text-base text-muted">
                            {pickLocale(locale, {
                              en: "We will send a link to set a new one.",
                              pl: "Wyślemy link do ustawienia nowego hasła.",
                            })}
                          </p>
                        </div>
                      ) : (
                        <SegmentedControl
                          value={mode}
                          onChange={switchMode}
                          options={[
                            { value: "in", label: pickLocale(locale, { en: "Sign in", pl: "Zaloguj się" }) },
                            { value: "up", label: pickLocale(locale, { en: "Create account", pl: "Utwórz konto" }) },
                          ]}
                          fullWidth
                        />
                      )}
                      {googleEnabled && mode !== "forgot" && (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            className="min-h-[44px] sm:min-h-0"
                            disabled={busy}
                            onClick={() => void google()}
                          >
                            <GoogleMark />
                            {pickLocale(locale, { en: "Continue with Google", pl: "Kontynuuj przez Google" })}
                          </Button>
                          <div className="flex items-center gap-3 text-sm text-faint" aria-hidden>
                            <span className="h-px flex-1 bg-line" />
                            {pickLocale(locale, { en: "or with e-mail", pl: "lub przez e-mail" })}
                            <span className="h-px flex-1 bg-line" />
                          </div>
                        </>
                      )}
                      <form
                        className="flex flex-col gap-3"
                        noValidate
                        onSubmit={(event) => {
                          event.preventDefault();
                          void (mode === "forgot" ? forgot() : submit());
                        }}
                      >
                        <Field
                          label={pickLocale(locale, { en: "E-mail", pl: "E-mail" })}
                          htmlFor="account-email"
                          error={touched.email ? emailError : null}
                        >
                          <Input
                            id="account-email"
                            type="email"
                            autoComplete="email"
                            value={email}
                            onChange={(event) => setEmail(event.target.value)}
                            onBlur={() => touch("email")}
                          />
                        </Field>
                        {mode !== "forgot" && (
                          <PasswordField
                            id="account-password"
                            label={pickLocale(locale, { en: "Password", pl: "Hasło" })}
                            value={password}
                            onChange={setPassword}
                            autoComplete={mode === "in" ? "current-password" : "new-password"}
                            error={mode === "up" && touched.password ? passwordError : null}
                            hint={
                              mode === "up"
                                ? pickLocale(locale, {
                                    en: `At least ${MIN_PASSWORD} characters. A longer phrase is better.`,
                                    pl: `Co najmniej ${MIN_PASSWORD} znaków. Dłuższa fraza jest bezpieczniejsza.`,
                                  })
                                : undefined
                            }
                            meter={mode === "up"}
                            locale={locale}
                          />
                        )}
                        {mode === "up" && (
                          <PasswordField
                            id="account-repeat"
                            label={pickLocale(locale, { en: "Repeat password", pl: "Powtórz hasło" })}
                            value={repeat}
                            onChange={setRepeat}
                            autoComplete="new-password"
                            error={touched.repeat ? repeatError : null}
                            locale={locale}
                          />
                        )}
                        {mode === "up" && (
                          <div
                            className={cn(
                              "rounded-2xl border px-3.5 py-3 transition-colors",
                              signupAge18
                                ? "border-good/35 bg-good/5"
                                : signupAgeAttempted
                                  ? "border-bad/50 bg-bad/5"
                                  : "border-line/80 bg-canvas/50",
                            )}
                          >
                            <div className="mb-1.5 flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wide text-muted">
                              <ShieldCheck className="h-3.5 w-3.5 text-accent" aria-hidden />
                              {pickLocale(locale, {
                                en: "Age verification · Required step",
                                pl: "Potwierdzenie wieku · Wymagany krok",
                              })}
                            </div>
                            <Switch
                              id="signup-age-18"
                              checked={signupAge18}
                              onChange={(checked) => {
                                setSignupAge18(checked);
                                if (checked) {
                                  setSignupAgeAttempted(false);
                                  setMessage(null);
                                }
                              }}
                              label={pickLocale(locale, { en: "I am 18 or older", pl: "Mam ukończone 18 lat" })}
                              description={pickLocale(locale, {
                                en: "FaceLab is for adults only. Required to create an account.",
                                pl: "FaceLab jest tylko dla osób pełnoletnich. Wymagane do założenia konta.",
                              })}
                            />
                          </div>
                        )}
                        {message && (
                          <Callout tone={message.tone}>
                            <span role={message.tone === "bad" ? "alert" : "status"}>{message.text}</span>
                          </Callout>
                        )}
                        <div className="flex flex-wrap items-center gap-3 pt-0.5">
                          <Button
                            type="submit"
                            className="min-h-[44px] sm:min-h-0"
                            disabled={busy || Boolean(problem)}
                            title={problem ?? undefined}
                          >
                            {mode === "in"
                              ? pickLocale(locale, { en: "Sign in", pl: "Zaloguj się" })
                              : mode === "up"
                                ? pickLocale(locale, { en: "Create account", pl: "Utwórz konto" })
                                : pickLocale(locale, { en: "Send reset link", pl: "Wyślij link resetujący" })}
                          </Button>
                          {mode === "in" && (
                            <button
                              type="button"
                              className="focusring rounded text-base text-accent hover:underline"
                              disabled={busy}
                              onClick={() => switchMode("forgot")}
                            >
                              {pickLocale(locale, { en: "Forgot password?", pl: "Nie pamiętasz hasła?" })}
                            </button>
                          )}
                          {mode === "forgot" && (
                            <button
                              type="button"
                              className="focusring rounded text-base text-accent hover:underline"
                              onClick={() => switchMode("in")}
                            >
                              {pickLocale(locale, { en: "Back to sign in", pl: "Wróć do logowania" })}
                            </button>
                          )}
                        </div>
                        {problem && (touched.email || touched.password || touched.repeat) && (
                          <p className="text-sm text-faint">{problem}</p>
                        )}
                      </form>
                    </motion.div>
                  )}
                </AnimatePresence>
              )}
            </div>
          </Panel>
        </div>
      )}
    </Page>
  );
}
