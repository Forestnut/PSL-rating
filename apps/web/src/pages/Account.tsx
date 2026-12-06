import * as React from "react";
import type { Session } from "@supabase/supabase-js";
import { Page } from "@/components/layout/Page";
import { Button } from "@/components/ui/Button";
import { Callout, Panel, PanelHeader } from "@/components/ui/Surfaces";
import { Field, Input } from "@/components/ui/Controls";
import { CLOUD_PROBLEM } from "@/lib/cloud";
import { cloudConfig, supabase } from "@/lib/supabase";

export default function AccountPage() {
  const client = supabase();
  const [session, setSession] = React.useState<Session | null>(null);
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<{ tone: "bad" | "good"; text: string } | null>(null);

  React.useEffect(() => {
    if (!client) return;
    void client.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = client.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, [client]);

  const run = async (kind: "in" | "up") => {
    if (!client) return;
    setBusy(true);
    setMessage(null);
    const result =
      kind === "in"
        ? await client.auth.signInWithPassword({ email, password })
        : await client.auth.signUp({ email, password });
    setBusy(false);
    if (result.error) setMessage({ tone: "bad", text: result.error.message });
    else if (kind === "up" && !result.data.session)
      setMessage({ tone: "good", text: "Check your e-mail to confirm the address, then sign in." });
  };

  return (
    <Page width="form">
      <h1 className="sr-only">Account</h1>
      <Panel className="p-4">
        <PanelHeader title="Account" subtitle="Needed only for the cloud features. The app works without it." />
        {!cloudConfig.ok ? (
          <Callout tone="warn">{CLOUD_PROBLEM[cloudConfig.reason]}</Callout>
        ) : session ? (
          <div className="flex flex-col gap-3">
            <p className="text-md text-muted">
              Signed in as <span className="text-ink">{session.user.email}</span>
            </p>
            <div>
              <Button variant="secondary" onClick={() => void client?.auth.signOut()}>
                Sign out
              </Button>
            </div>
          </div>
        ) : (
          <form
            className="flex max-w-sm flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void run("in");
            }}
          >
            <Field label="E-mail" htmlFor="account-email">
              <Input
                id="account-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </Field>
            <Field label="Password" htmlFor="account-password" hint="At least 6 characters.">
              <Input
                id="account-password"
                type="password"
                autoComplete="current-password"
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </Field>
            {message && <Callout tone={message.tone}>{message.text}</Callout>}
            <div className="flex gap-2">
              <Button type="submit" disabled={busy}>
                Sign in
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={busy || !email || password.length < 6}
                onClick={() => void run("up")}
              >
                Create account
              </Button>
            </div>
          </form>
        )}
      </Panel>
    </Page>
  );
}
