import * as React from "react";
import { Link } from "react-router";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { Page } from "@/components/layout/Page";
import { Button } from "@/components/ui/Button";
import { Callout, Panel, PanelHeader } from "@/components/ui/Surfaces";
import { Field, Input, SegmentedControl } from "@/components/ui/Controls";
import { CLOUD_PROBLEM, describeAuthError } from "@/lib/cloud";
import { cloudConfig, googleEnabled, supabase } from "@/lib/supabase";

type Mode = "in" | "up";
type Message = { tone: "bad" | "good"; text: string };

const MIN_PASSWORD = 6;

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

export default function AccountPage() {
  const client = supabase();
  const [session, setSession] = React.useState<Session | null>(null);
  const [recovering, setRecovering] = React.useState(false);
  const [mode, setMode] = React.useState<Mode>("in");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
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

  const fail = (error: Parameters<typeof describeAuthError>[0]) =>
    setMessage({ tone: "bad", text: describeAuthError(error) });

  const submit = async () => {
    if (!client) return;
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
    if (mode === "up" && !result.data.session)
      setMessage({ tone: "good", text: "Check your e-mail and open the link to confirm the address. Then sign in." });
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
    if (!email.trim())
      return setMessage({ tone: "bad", text: "Type your e-mail above first, then press “Forgot password”." });
    setBusy(true);
    setMessage(null);
    const { error } = await client.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/account`,
    });
    setBusy(false);
    if (error) return fail(error);
    // The same words whether or not the address has an account: the form must not tell who is registered.
    setMessage({ tone: "good", text: "If that address has an account, a link to set a new password is on its way." });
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
            <Field label="New password" hint={`At least ${MIN_PASSWORD} characters.`}>
              <Input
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
            <SegmentedControl
              value={mode}
              onChange={(next) => {
                setMode(next);
                setMessage(null);
              }}
              options={[
                { value: "in", label: "Sign in" },
                { value: "up", label: "Create account" },
              ]}
              fullWidth
            />
            {googleEnabled && (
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
              onSubmit={(event) => {
                event.preventDefault();
                void submit();
              }}
            >
              <Field label="E-mail" htmlFor="account-email">
                <Input
                  id="account-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                />
              </Field>
              <Field label="Password" htmlFor="account-password" hint={`At least ${MIN_PASSWORD} characters.`}>
                <Input
                  id="account-password"
                  type="password"
                  autoComplete={mode === "in" ? "current-password" : "new-password"}
                  minLength={MIN_PASSWORD}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
              </Field>
              {message && (
                <Callout tone={message.tone}>
                  <span role={message.tone === "bad" ? "alert" : "status"}>{message.text}</span>
                </Callout>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <Button type="submit" disabled={busy}>
                  {mode === "in" ? "Sign in" : "Create account"}
                </Button>
                {mode === "in" && (
                  <button
                    type="button"
                    className="focusring rounded text-base text-accent hover:underline"
                    disabled={busy}
                    onClick={() => void forgot()}
                  >
                    Forgot password
                  </button>
                )}
              </div>
            </form>
          </div>
        )}
      </Panel>
    </Page>
  );
}
