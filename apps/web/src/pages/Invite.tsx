import * as React from "react";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { Link, useNavigate, useParams } from "react-router";
import { ArrowRight, KeyRound, ShieldCheck, Users } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Indicators";
import { Callout, Panel } from "@/components/ui/Surfaces";
import { CLOUD_PROBLEM, type CloudConfig } from "@/lib/cloud";
import { pickLocale, useLocale } from "@/lib/i18n";
import { describeSharedSetError, joinGroupByCode, toSharedError } from "@/lib/sharedSets";
import {
  describeSocialError,
  isPlausibleInviteToken,
  normalizeInviteToken,
  previewRatingSetInvite,
  type InvitePreview,
} from "@/lib/social";
import { cloudConfig, supabase } from "@/lib/supabase";

export interface InvitePageProps {
  cloud?: CloudConfig;
  clientOverride?: SupabaseClient | null;
  initialSession?: Session | null;
  initialPreview?: InvitePreview | null;
  tokenOverride?: string;
}

export default function InvitePage({
  cloud = cloudConfig,
  clientOverride,
  initialSession,
  initialPreview,
  tokenOverride,
}: InvitePageProps = {}) {
  const params = useParams();
  const navigate = useNavigate();
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });

  const rawToken = tokenOverride ?? params.token ?? "";
  const normalizedCode = normalizeInviteToken(rawToken);
  const plausible = isPlausibleInviteToken(normalizedCode);

  const client = React.useMemo(
    () => (clientOverride !== undefined ? clientOverride : cloud.ok ? supabase() : null),
    [clientOverride, cloud.ok],
  );

  const [session, setSession] = React.useState<Session | null>(initialSession ?? null);
  const [preview, setPreview] = React.useState<InvitePreview | null>(initialPreview ?? null);
  const [loading, setLoading] = React.useState(initialPreview === undefined && Boolean(client && plausible));
  const [joining, setJoining] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!client || initialSession !== undefined) return;
    let active = true;
    void client.auth.getSession().then((res) => {
      if (active) setSession(res.data.session);
    });
    return () => {
      active = false;
    };
  }, [client, initialSession]);

  React.useEffect(() => {
    if (initialPreview !== undefined) return;
    if (!client || !plausible) {
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(true);
    setError(null);
    void previewRatingSetInvite(client, normalizedCode)
      .then((next) => {
        if (active) setPreview(next);
      })
      .catch((err) => {
        if (active) setError(describeSocialError(toSharedError(err), locale));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [client, initialPreview, locale, normalizedCode, plausible]);

  const handleJoin = async () => {
    if (!client || !session || !preview?.valid) return;
    setJoining(true);
    setError(null);
    try {
      await joinGroupByCode(client, normalizedCode);
      navigate("/groups");
    } catch (err) {
      setError(describeSharedSetError(toSharedError(err), locale));
    } finally {
      setJoining(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-4 py-12">
      <Panel className="space-y-5 p-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-medium text-ink-2">
            <KeyRound className="h-4 w-4 text-accent" />
            {L("Friend Group Invite", "Zaproszenie do grupy znajomych")}
          </div>
          {plausible && (
            <Badge tone="neutral" className="font-mono text-xs">
              {normalizedCode}
            </Badge>
          )}
        </div>

        {!cloud.ok ? (
          <Callout tone="warn" title={L("Cloud mode is not configured", "Tryb chmury nie jest skonfigurowany")}>
            {CLOUD_PROBLEM[cloud.reason]}
          </Callout>
        ) : !plausible ? (
          <Callout tone="warn" title={L("Invalid invite link", "Nieprawidłowy link zaproszenia")}>
            {L(
              "This invite link does not contain a valid group code.",
              "Ten link zaproszenia nie zawiera poprawnego kodu grupy.",
            )}
          </Callout>
        ) : loading ? (
          <p className="text-sm text-ink-2">{L("Checking invite link…", "Sprawdzanie linku zaproszenia…")}</p>
        ) : error ? (
          <Callout tone="bad" title={L("Could not load invite", "Nie udało się wczytać zaproszenia")}>
            {error}
          </Callout>
        ) : !preview || !preview.valid ? (
          <Callout tone="warn" title={L("Invite expired or invalid", "Zaproszenie wygasło lub jest nieprawidłowe")}>
            {L("Ask the group owner for a fresh invite link.", "Poproś założyciela grupy o nowy link zaproszenia.")}
          </Callout>
        ) : (
          <div className="space-y-4">
            <div>
              <h1 className="text-xl font-semibold text-ink">{preview.set_name}</h1>
              <p className="mt-1 text-sm text-ink-2">
                {L("Hosted by", "Założyciel:")}{" "}
                <span className="font-medium text-ink">
                  {preview.owner_display_name || `@${preview.owner_username}`}
                </span>
              </p>
            </div>

            <div className="flex flex-wrap gap-3 text-xs text-ink-2">
              <span className="inline-flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5" />
                {L(`${preview.member_count} members`, `${preview.member_count} członków`)}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5" />
                {L(`${preview.uses_remaining} uses left`, `Pozostało użyć: ${preview.uses_remaining}`)}
              </span>
            </div>

            <p className="text-xs text-ink-3">
              {L(
                "For privacy, member names and shared photographs are never shown before you sign in and join.",
                "Ze względów prywatności lista członków i zdjęcia nie są widoczne przed zalogowaniem i dołączeniem.",
              )}
            </p>

            {preview.already_member ? (
              <Link to="/groups" className="block">
                <Button className="w-full" variant="primary">
                  {L("Open Friend Groups", "Otwórz Grupy znajomych")}
                  <ArrowRight className="ml-2 h-4 w-4" />
                </Button>
              </Link>
            ) : session ? (
              <Button className="w-full" variant="primary" disabled={joining} onClick={() => void handleJoin()}>
                {joining ? L("Joining…", "Dołączanie…") : L("Join group", "Dołącz do grupy")}
              </Button>
            ) : (
              <Link to="/account" className="block">
                <Button className="w-full" variant="primary">
                  {L("Sign in to join", "Zaloguj się, aby dołączyć")}
                  <ArrowRight className="ml-2 h-4 w-4" />
                </Button>
              </Link>
            )}
          </div>
        )}

        <div className="pt-2 text-center">
          <Link to="/" className="text-xs text-ink-3 hover:text-ink">
            {L("Back to FaceLab (local mode)", "Wróć do FaceLab (tryb lokalny)")}
          </Link>
        </div>
      </Panel>
    </div>
  );
}
