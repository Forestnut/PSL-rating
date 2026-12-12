import * as React from "react";
import { Link } from "react-router";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { Page } from "@/components/layout/Page";
import { Button } from "@/components/ui/Button";
import { Callout, Panel, PanelHeader } from "@/components/ui/Surfaces";
import { Field, Input, SegmentedControl } from "@/components/ui/Controls";
import { CLOUD_PROBLEM, describeAuthError } from "@/lib/cloud";
import {
  MIN_PASSWORD,
  checkEmail,
  checkPassword,
  checkRepeat,
  passwordStrength,
  signUpProblem,
} from "@/lib/account-validation";
import { cloudConfig, googleEnabled, supabase } from "@/lib/supabase";

type Mode = "in" | "up" | "forgot";
/** The "check your inbox" step after sign-up or a reset request. */
type Sent = { kind: "signup" | "reset"; email: string };
type Message = { tone: "bad" | "good"; text: string };

const RESEND_SECONDS = 30;

/** Supabase sends a failed redirect (a cancelled Google sign-in, an expired e-mail link) back as `#error_description=…`. */
const errorFromAddress = (): string | null => {
  const read = (raw: string) => {
    const params = new URLSearchParams(raw.replace(/^[#?]/, ""));
    const description = params.get("error_description");
    if (!description) return null;
    return describeAuthError({ message: description.replace(/\+/g, " "), code: params.get("error_code") ?? undefined });
  };
  return read(window.location.hash) ?? read(window.location.search);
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
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  error?: string | null;
  hint?: React.ReactNode;
  meter?: boolean;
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
          className="pr-14"
        />
        <button
          type="button"
          className="focusring absolute inset-y-0 right-2 rounded px-1 text-sm text-accent hover:underline"
          aria-pressed={shown}
          onClick={() => setShown((current) => !current)}
        >
          {shown ? "Hide" : "Show"}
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
          <span className="text-sm text-muted">{strength.label}</span>
        </div>
      )}
    </Field>
  );
}

export default function AccountPage() {
  const client = supabase();
  const [session, setSession] = React.useState<Session | null>(null);
  const [recovering, setRecovering] = React.useState(false);
  const [mode, setMode] = React.useState<Mode>("in");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [repeat, setRepeat] = React.useState("");
  const [touched, setTouched] = React.useState({ email: false, password: false, repeat: false });
  const [sent, setSent] = React.useState<Sent | null>(null);
  const [wait, setWait] = React.useState(0);
  const [newPassword, setNewPassword] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [confirmEmail, setConfirmEmail] = React.useState("");
  const [message, setMessage] = React.useState<Message | null>(() => {
    const text = errorFromAddress();
    return text ? { tone: "bad", text } : null;
  });

  React.useEffect(() => {
    if (!client) return;
    void client.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = client.auth.onAuthStateChange((event: AuthChangeEvent, next) => {
      setSession(next);
      if (event === "PASSWORD_RECOVERY") setRecovering(true);
    });
    return () => data.subscription.unsubscribe();
  }, [client]);

  React.useEffect(() => {
    if (wait <= 0) return;
    const timer = window.setTimeout(() => setWait((seconds) => seconds - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [wait]);

  const touch = (field: keyof typeof touched) => setTouched((current) => ({ ...current, [field]: true }));
  const emailError = checkEmail(email);
  const passwordError = mode === "up" ? checkPassword(password) : null;
  const repeatError = mode === "up" ? checkRepeat(password, repeat) : null;
  const problem =
    mode === "up"
      ? signUpProblem(email, password, repeat)
      : mode === "forgot"
        ? emailError
        : (emailError ?? (password ? null : "Enter your password."));

  const fail = (error: Parameters<typeof describeAuthError>[0]) =>
    setMessage({ tone: "bad", text: describeAuthError(error) });

  const submit = async () => {
    if (!client) return;
    setTouched({ email: true, password: true, repeat: true });
    if (problem) return;
    setBusy(true);
    setMessage(null);
    const result =
      mode === "in"
        ? await client.auth.signInWithPassword({ email: email.trim(), password })
        : await client.auth.signUp({
            email: email.trim(),
            password,
            options: { emailRedirectTo: `${window.location.origin}/account` },
          });
    setBusy(false);
    if (result.error) return fail(result.error);
    if (mode === "up" && !result.data.session) {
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
    setMessage({ tone: "good", text: "Sent again." });
  };

  const switchMode = (next: Mode) => {
    setMode(next);
    setMessage(null);
    setSent(null);
    setTouched({ email: false, password: false, repeat: false });
    setRepeat("");
  };

  const google = async () => {
    if (!client) return;
    setBusy(true);
    setMessage(null);
    const { error } = await client.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/account` },
    });
    // On success the browser leaves for Google; only a failure comes back here.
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
    // The same words whether or not the address has an account: the form must not tell who is registered.
    setSent({ kind: "reset", email: email.trim() });
    setWait(RESEND_SECONDS);
  };

  /** Files first (Supabase does not remove them with the account), then the account, which takes photos and votes along. */
  const deleteAccount = async () => {
    if (!client || !session) return;
    setBusy(true);
    setMessage(null);
    try {
      const folder = session.user.id;
      for (;;) {
        const listed = await client.storage.from("photos").list(folder, { limit: 100 });
        if (listed.error) throw listed.error;
        const names = (listed.data ?? []).map((f) => `${folder}/${f.name}`);
        if (names.length === 0) break;
        const gone = await client.storage.from("photos").remove(names);
        if (gone.error) throw gone.error;
      }
      const { error } = await client.rpc("delete_my_account");
      if (error) throw error;
      await client.auth.signOut();
      setDeleting(false);
      setConfirmEmail("");
      setMessage({ tone: "good", text: "Your account and everything stored in the cloud were deleted." });
    } catch (e) {
      setMessage({
        tone: "bad",
        text: `Could not delete the account: ${describeAuthError(e as { message?: string })}. Nothing else was changed.`,
      });
    } finally {
      setBusy(false);
    }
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
    setMessage({ tone: "good", text: "Password changed." });
  };

  return (
    <Page width="form">
      <h1 className="sr-only">Account</h1>
      <Panel className="p-4">
        <PanelHeader title="Account" subtitle="Needed only for the cloud features. The app works without it." />
        {!cloudConfig.ok ? (
          <Callout tone="warn">{CLOUD_PROBLEM[cloudConfig.reason]}</Callout>
        ) : session && recovering ? (
          <form
            className="flex max-w-sm flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void saveNewPassword();
            }}
          >
            <p className="text-md text-muted">Choose a new password for {session.user.email}.</p>
            <Field label="New password" hint={`At least ${MIN_PASSWORD} characters.`} htmlFor="account-new-password">
              <Input
                id="account-new-password"
                type="password"
                autoComplete="new-password"
                minLength={MIN_PASSWORD}
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                required
              />
            </Field>
            {message && <Callout tone={message.tone}>{message.text}</Callout>}
            <div>
              <Button type="submit" disabled={busy || newPassword.length < MIN_PASSWORD}>
                Save new password
              </Button>
            </div>
          </form>
        ) : session ? (
          <div className="flex flex-col gap-3">
            <p className="text-md text-muted">
              Signed in as <span className="text-ink">{session.user.email}</span>
              {session.user.app_metadata?.provider === "google" ? " (Google)" : ""}
            </p>
            {message && <Callout tone={message.tone}>{message.text}</Callout>}
            <p className="text-base text-faint">
              With an account you can{" "}
              <Link to="/rate" className="text-accent hover:underline">
                rate faces
              </Link>{" "}
              with friends. Photographs you add are private unless you choose to show them, and only with the consent of
              the person shown.
            </p>
            <div>
              <Button variant="secondary" onClick={() => void client?.auth.signOut()}>
                Sign out
              </Button>
            </div>
            <div className="border-t border-line pt-3">
              {deleting ? (
                <div className="flex max-w-sm flex-col gap-2">
                  <p className="text-sm text-muted">
                    This deletes your account, every photograph you added and all your votes in the cloud. It cannot be
                    undone. Analyses saved in this browser are not touched. Type your e-mail to confirm.
                  </p>
                  <Input
                    value={confirmEmail}
                    onChange={(e) => setConfirmEmail(e.target.value)}
                    placeholder={session.user.email ?? ""}
                    aria-label="Type your e-mail to confirm"
                    autoComplete="off"
                  />
                  <div className="flex gap-2">
                    <Button
                      variant="danger"
                      disabled={busy || confirmEmail.trim().toLowerCase() !== (session.user.email ?? "").toLowerCase()}
                      onClick={() => void deleteAccount()}
                    >
                      Delete my account
                    </Button>
                    <Button variant="ghost" onClick={() => setDeleting(false)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <Button variant="ghost" onClick={() => setDeleting(true)}>
                  Delete account…
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div className="flex max-w-sm flex-col gap-4">
            {sent ? (
              <div className="flex flex-col gap-3" role="status">
                <h2 className="text-lg font-medium text-ink">Check your inbox</h2>
                <p className="text-md text-muted">
                  {sent.kind === "signup"
                    ? "We sent a confirmation link to "
                    : "If that address has an account, a link to set a new password is on its way to "}
                  <span className="text-ink">{sent.email}</span>. Open it on this device to finish.
                </p>
                <p className="text-base text-faint">
                  Nothing there after a minute? Look in spam or promotions. The sender may show as “Supabase Auth”.
                </p>
                {message && <Callout tone={message.tone}>{message.text}</Callout>}
                <div className="flex flex-wrap items-center gap-3">
                  <Button variant="secondary" disabled={busy || wait > 0} onClick={() => void resend()}>
                    {wait > 0 ? `Send again in ${wait}s` : "Send again"}
                  </Button>
                  <button
                    type="button"
                    className="focusring rounded text-base text-accent hover:underline"
                    onClick={() => switchMode("in")}
                  >
                    Back to sign in
                  </button>
                </div>
              </div>
            ) : (
              <>
                {mode === "forgot" ? (
                  <div>
                    <h2 className="text-lg font-medium text-ink">Reset your password</h2>
                    <p className="text-base text-muted">We will send a link to set a new one.</p>
                  </div>
                ) : (
                  <SegmentedControl
                    value={mode}
                    onChange={switchMode}
                    options={[
                      { value: "in", label: "Sign in" },
                      { value: "up", label: "Create account" },
                    ]}
                    fullWidth
                  />
                )}
                {googleEnabled && mode !== "forgot" && (
                  <>
                    <Button type="button" variant="outline" disabled={busy} onClick={() => void google()}>
                      <GoogleMark />
                      Continue with Google
                    </Button>
                    <div className="flex items-center gap-3 text-sm text-faint" aria-hidden>
                      <span className="h-px flex-1 bg-line" />
                      or with e-mail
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
                  <Field label="E-mail" htmlFor="account-email" error={touched.email ? emailError : null}>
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
                      label="Password"
                      value={password}
                      onChange={setPassword}
                      autoComplete={mode === "in" ? "current-password" : "new-password"}
                      error={mode === "up" && touched.password ? passwordError : null}
                      hint={
                        mode === "up" ? `At least ${MIN_PASSWORD} characters. A longer phrase is better.` : undefined
                      }
                      meter={mode === "up"}
                    />
                  )}
                  {mode === "up" && (
                    <PasswordField
                      id="account-repeat"
                      label="Repeat password"
                      value={repeat}
                      onChange={setRepeat}
                      autoComplete="new-password"
                      error={touched.repeat ? repeatError : null}
                    />
                  )}
                  {message && (
                    <Callout tone={message.tone}>
                      <span role={message.tone === "bad" ? "alert" : "status"}>{message.text}</span>
                    </Callout>
                  )}
                  <div className="flex flex-wrap items-center gap-3">
                    <Button type="submit" disabled={busy || Boolean(problem)} title={problem ?? undefined}>
                      {mode === "in" ? "Sign in" : mode === "up" ? "Create account" : "Send reset link"}
                    </Button>
                    {mode === "in" && (
                      <button
                        type="button"
                        className="focusring rounded text-base text-accent hover:underline"
                        disabled={busy}
                        onClick={() => switchMode("forgot")}
                      >
                        Forgot password?
                      </button>
                    )}
                    {mode === "forgot" && (
                      <button
                        type="button"
                        className="focusring rounded text-base text-accent hover:underline"
                        onClick={() => switchMode("in")}
                      >
                        Back to sign in
                      </button>
                    )}
                  </div>
                  {problem && (touched.email || touched.password || touched.repeat) && (
                    <p className="text-sm text-faint">{problem}</p>
                  )}
                </form>
              </>
            )}
          </div>
        )}
      </Panel>
    </Page>
  );
}
