import * as React from "react";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { Link } from "react-router";
import {
  ArrowRight,
  Check,
  Copy,
  ImagePlus,
  KeyRound,
  LogOut,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Trophy,
  UserMinus,
  UserPlus,
  Users,
} from "lucide-react";
import { nextPair } from "@facelab/domain/scoring/pairing";
import { Page } from "@/components/layout/Page";
import { InviteShareModal } from "@/components/social/InviteShareModal";
import { Button } from "@/components/ui/Button";
import { Checkbox, Field, Input, Select } from "@/components/ui/Controls";
import { Glass } from "@/components/ui/Glass";
import { Badge } from "@/components/ui/Indicators";
import { Callout, EmptyState, Panel, PanelHeader } from "@/components/ui/Surfaces";
import { copyText } from "@/lib/clipboard";
import { CLOUD_PROBLEM, type CloudConfig } from "@/lib/cloud";
import { pickLocale, useLocale } from "@/lib/i18n";
import {
  buildInviteUrl,
  castGroupVote,
  createGroup,
  createGroupInvite,
  deleteGroup,
  describeSharedSetError,
  isSharedSetsSchemaMissing,
  joinGroupByCode,
  leaveGroup,
  listMyGroups,
  loadFullPhotoUrls,
  loadGroupDetails,
  rankSetPhotos,
  revokeGroupInvite,
  revokeObjectUrls,
  sharePhotoToGroup,
  toSharedError,
  unsharePhotoFromGroup,
  type GroupDetails,
  type GroupSummary,
} from "@/lib/sharedSets";
import type { PublicProfileSummary } from "@/lib/social/types";
import { cloudConfig, supabase } from "@/lib/supabase";
import { toast } from "@/store/ui";

const formatShortDate = (iso: string, locale: "en" | "pl"): string => {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  return new Date(ts).toLocaleDateString(locale === "pl" ? "pl-PL" : "en-US");
};

export interface GroupsPageProps {
  cloud?: CloudConfig;
  clientOverride?: SupabaseClient | null;
  initialSession?: Session | null;
  initialSchemaMissing?: boolean;
  initialGroups?: GroupSummary[];
  initialDetails?: GroupDetails | null;
}

export default function GroupsPage({
  cloud = cloudConfig,
  clientOverride,
  initialSession,
  initialSchemaMissing = false,
  initialGroups = [],
  initialDetails = null,
}: GroupsPageProps = {}) {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });

  const client = React.useMemo(
    () => (clientOverride !== undefined ? clientOverride : cloud.ok ? supabase() : null),
    [clientOverride, cloud.ok],
  );

  const [session, setSession] = React.useState<Session | null | undefined>(() =>
    initialSession !== undefined ? initialSession : client ? undefined : null,
  );
  const [schemaMissing, setSchemaMissing] = React.useState(initialSchemaMissing);
  const [groups, setGroups] = React.useState<GroupSummary[]>(initialGroups);
  const [selectedSetId, setSelectedSetId] = React.useState<string | null>(
    () => initialDetails?.set.id ?? initialGroups[0]?.set.id ?? null,
  );
  const [details, setDetails] = React.useState<GroupDetails | null>(initialDetails);
  const [fullUrls, setFullUrls] = React.useState<Record<string, string>>({});
  const [pair, setPair] = React.useState<[string, string] | null>(null);

  const mountedRef = React.useRef(true);
  const detailsReqRef = React.useRef(0);
  const detailsUrlsRef = React.useRef<Record<string, string> | null>(initialDetails?.urls ?? null);

  const [newGroupName, setNewGroupName] = React.useState("");
  const [inviteInput, setInviteInput] = React.useState("");
  const [sharePhotoId, setSharePhotoId] = React.useState("");
  const [shareConsent, setShareConsent] = React.useState(false);
  const [copiedCode, setCopiedCode] = React.useState<string | null>(null);
  const [manualCopyCode, setManualCopyCode] = React.useState<string | null>(null);
  const [shareModalCode, setShareModalCode] = React.useState<string | null>(null);
  const [memberProfiles, setMemberProfiles] = React.useState<Record<string, PublicProfileSummary>>({});
  const [confirmLeave, setConfirmLeave] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [loadingGroups, setLoadingGroups] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      detailsReqRef.current += 1;
      revokeObjectUrls(detailsUrlsRef.current);
      detailsUrlsRef.current = null;
    };
  }, []);

  React.useEffect(() => {
    const prev = detailsUrlsRef.current;
    const next = details?.urls ?? null;
    if (prev && prev !== next) {
      revokeObjectUrls(prev);
    }
    detailsUrlsRef.current = next;
  }, [details?.urls]);

  React.useEffect(() => {
    if (!client) return;
    let active = true;
    void client.auth.getSession().then(({ data }) => {
      if (active) setSession(data.session);
    });
    const { data } = client.auth.onAuthStateChange((_event, next) => {
      setSession(next);
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, [client]);

  const handleFailure = React.useCallback(
    (err: unknown) => {
      const normalized = toSharedError(err);
      if (isSharedSetsSchemaMissing(normalized)) {
        setSchemaMissing(true);
        setError(null);
        return;
      }
      setError(describeSharedSetError(normalized, locale));
    },
    [locale],
  );

  const loadDetailsFor = React.useCallback(
    async (setId: string, uid: string) => {
      if (!client) return;
      const reqId = ++detailsReqRef.current;
      const loaded = await loadGroupDetails(client, setId, uid);
      if (!mountedRef.current || reqId !== detailsReqRef.current) {
        revokeObjectUrls(loaded.urls);
        return;
      }
      setDetails(loaded);
      setSchemaMissing(false);
    },
    [client],
  );

  const refreshGroups = React.useCallback(
    async (preferredSetId?: string | null) => {
      if (!client || !session?.user.id) return;
      setLoadingGroups(true);
      setError(null);
      try {
        const list = await listMyGroups(client, session.user.id);
        if (!mountedRef.current) return;
        setSchemaMissing(false);
        setGroups(list);
        const targetId =
          preferredSetId && list.some((item) => item.set.id === preferredSetId)
            ? preferredSetId
            : selectedSetId && list.some((item) => item.set.id === selectedSetId)
              ? selectedSetId
              : (list[0]?.set.id ?? null);
        setSelectedSetId(targetId);
        if (targetId) {
          await loadDetailsFor(targetId, session.user.id);
        } else {
          setDetails(null);
        }
      } catch (err) {
        handleFailure(err);
      } finally {
        if (mountedRef.current) setLoadingGroups(false);
      }
    },
    [client, session?.user.id, selectedSetId, loadDetailsFor, handleFailure],
  );

  React.useEffect(() => {
    if (session?.user.id && client) {
      void refreshGroups();
    } else if (session === null) {
      setGroups([]);
      setSelectedSetId(null);
      setDetails(null);
    }
    // Intentionally triggers on sign-in/sign-out transitions only; actions call refreshGroups directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user.id, client]);

  React.useEffect(() => {
    if (!client || !session?.user.id || !selectedSetId) {
      if (!selectedSetId) setDetails(null);
      return;
    }
    if (details?.set.id === selectedSetId) return;
    setError(null);
    setConfirmLeave(false);
    setConfirmDelete(false);
    setShareConsent(false);
    void loadDetailsFor(selectedSetId, session.user.id).catch(handleFailure);
  }, [client, session?.user.id, selectedSetId, details?.set.id, loadDetailsFor, handleFailure]);

  const availableToShare = React.useMemo(() => {
    if (!details) return [];
    const sharedIds = new Set(details.photos.map((p) => p.id));
    return details.myPhotos.filter((p) => !sharedIds.has(p.id));
  }, [details]);

  React.useEffect(() => {
    if (availableToShare.length === 0) {
      setSharePhotoId("");
      return;
    }
    if (!availableToShare.some((p) => p.id === sharePhotoId)) {
      setSharePhotoId(availableToShare[0]!.id);
    }
  }, [availableToShare, sharePhotoId]);

  const votablePhotos = React.useMemo(() => {
    if (!details || !session?.user.id) return [];
    return details.photos.filter((p) => p.owner_id !== session.user.id);
  }, [details, session?.user.id]);

  const myGroupComparisons = React.useMemo(() => {
    if (!details || !session?.user.id) return [];
    return details.comparisons
      .filter((c) => c.rater_id === session.user.id)
      .map((c) => ({ winner: c.winner_id, loser: c.loser_id }));
  }, [details, session?.user.id]);

  React.useEffect(() => {
    setPair(nextPair(votablePhotos, myGroupComparisons, Math.random));
  }, [votablePhotos, myGroupComparisons]);

  React.useEffect(() => {
    setFullUrls((prev) => (Object.keys(prev).length === 0 ? prev : {}));
    if (!client || !pair || !details) return;
    const wanted = pair
      .map((id) => details.photos.find((p) => p.id === id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));
    let active = true;
    let created: Record<string, string> | null = null;
    void loadFullPhotoUrls(client, wanted)
      .then((next) => {
        if (!active || !mountedRef.current) {
          revokeObjectUrls(next);
          return;
        }
        created = next;
        setFullUrls(next);
      })
      .catch(() => {
        if (active && mountedRef.current) setFullUrls({});
      });
    return () => {
      active = false;
      if (created) {
        revokeObjectUrls(created);
        created = null;
      }
    };
  }, [client, pair, details]);

  const rankings = React.useMemo(() => {
    if (!details) return [];
    return rankSetPhotos(details.photos, details.comparisons);
  }, [details]);

  const guard = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      handleFailure(err);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateGroup = (event: React.FormEvent) => {
    event.preventDefault();
    if (!client || !session) return;
    void guard(async () => {
      const created = await createGroup(client, newGroupName);
      setNewGroupName("");
      toast.success(L("Group created", "Utworzono grupę"), created.name);
      await refreshGroups(created.id);
    });
  };

  const handleJoinGroup = (event: React.FormEvent) => {
    event.preventDefault();
    if (!client || !session) return;
    void guard(async () => {
      const joinedId = await joinGroupByCode(client, inviteInput);
      setInviteInput("");
      toast.success(L("Joined group", "Dołączono do grupy"));
      await refreshGroups(joinedId);
    });
  };

  const handleCreateInvite = () => {
    if (!client || !details || !session) return;
    void guard(async () => {
      const invite = await createGroupInvite(client, details.set.id, { days: 7, maxUses: 10 });
      toast.success(L("Invite code created", "Utworzono kod zaproszenia"), invite.code);
      await loadDetailsFor(details.set.id, session.user.id);
    });
  };

  const handleRevokeInvite = (code: string) => {
    if (!client || !details || !session) return;
    void guard(async () => {
      await revokeGroupInvite(client, code);
      await loadDetailsFor(details.set.id, session.user.id);
    });
  };

  React.useEffect(() => {
    if (!client || !details || details.members.length === 0) return;
    const ids = Array.from(new Set(details.members.map((m) => m.user_id)));
    let active = true;
    void client
      .from("profiles")
      .select("id,username,display_name,avatar_url")
      .in("id", ids)
      .then((res) => {
        if (!active || res.error || !res.data) return;
        const map: Record<string, PublicProfileSummary> = {};
        for (const p of res.data as PublicProfileSummary[]) {
          map[p.id] = p;
        }
        setMemberProfiles(map);
      });
    return () => {
      active = false;
    };
  }, [client, details]);

  const handleCopyInvite = async (code: string) => {
    const shareUrl = buildInviteUrl(code);
    const result = await copyText(shareUrl);
    if (result.ok) {
      setCopiedCode(code);
      setManualCopyCode(null);
      toast.success(L("Copied invite link", "Skopiowano link zaproszenia"), shareUrl);
      if (typeof window !== "undefined") {
        window.setTimeout(() => setCopiedCode((curr) => (curr === code ? null : curr)), 2000);
      }
      return;
    }
    setManualCopyCode(shareUrl);
  };

  const handleKickMember = (memberUserId: string) => {
    if (!client || !details || !session || !details.isOwner || memberUserId === details.set.owner_id) return;
    void guard(async () => {
      const res = await client
        .from("rating_set_members")
        .delete()
        .eq("set_id", details.set.id)
        .eq("user_id", memberUserId);
      if (res.error) throw res.error;
      toast.success(L("Member removed from group", "Usunięto członka z grupy"));
      await loadDetailsFor(details.set.id, session.user.id);
    });
  };

  const handleSharePhoto = (event: React.FormEvent) => {
    event.preventDefault();
    if (!client || !details || !session || !sharePhotoId || !shareConsent) return;
    void guard(async () => {
      await sharePhotoToGroup(client, {
        setId: details.set.id,
        photoId: sharePhotoId,
        consentToSet: true,
      });
      setShareConsent(false);
      toast.success(L("Photo shared with group", "Zdjęcie udostępnione grupie"));
      await loadDetailsFor(details.set.id, session.user.id);
    });
  };

  const handleUnsharePhoto = (photoId: string) => {
    if (!client || !details || !session) return;
    void guard(async () => {
      await unsharePhotoFromGroup(client, details.set.id, photoId);
      await loadDetailsFor(details.set.id, session.user.id);
    });
  };

  const handleVote = (winnerId: string, loserId: string) => {
    if (!client || !details || !session) return;
    void guard(async () => {
      await castGroupVote(client, { setId: details.set.id, winnerId, loserId });
      await loadDetailsFor(details.set.id, session.user.id);
    });
  };

  const handleLeaveGroup = () => {
    if (!client || !details || !session) return;
    void guard(async () => {
      await leaveGroup(client, details.set.id, session.user.id);
      setConfirmLeave(false);
      toast.info(L("Left group", "Opuszczono grupę"), details.set.name);
      await refreshGroups(null);
    });
  };

  const handleDeleteGroup = () => {
    if (!client || !details) return;
    void guard(async () => {
      await deleteGroup(client, details.set.id);
      setConfirmDelete(false);
      toast.info(L("Group deleted", "Usunięto grupę"), details.set.name);
      await refreshGroups(null);
    });
  };

  const pageHeader = (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <div className="micro-label">{L("Private circles", "Prywatne kręgi")}</div>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-ink">{L("Friend groups", "Grupy znajomych")}</h1>
        <p className="mt-1 max-w-2xl text-md leading-relaxed text-muted">
          {L(
            "Invite friends with a temporary code, explicitly pick which photos to share, and compare photos fairly — never voting on your own.",
            "Zaproś znajomych kodem tymczasowym, wybierz które zdjęcia chcesz pokazać i głosuj uczciwie w parach — nigdy na własne zdjęcie.",
          )}
        </p>
      </div>
      <Link to="/rate">
        <Button variant="secondary" size="sm" trailingIcon={<ArrowRight className="h-3.5 w-3.5" />}>
          {L("My Rate photos", "Moje zdjęcia w Ocenie")}
        </Button>
      </Link>
    </div>
  );

  if (!cloud.ok) {
    return (
      <Page width="form">
        {pageHeader}
        <div data-testid="groups-cloud-disabled" className="space-y-4">
          <Callout
            tone="warn"
            icon={<Users className="h-4 w-4" />}
            title={L("Friend groups require optional cloud setup", "Grupy znajomych wymagają konfiguracji chmury")}
          >
            <p>
              {L(
                "Core face geometry, landmarks, and local scores run 100% in your browser without an account. To create invite-only Friend Groups with friends across devices, configure the optional cloud connection first.",
                "Analiza geometrii twarzy, punkty orientacyjne i wyniki działają w 100% lokalnie w przeglądarce bez konta. Aby tworzyć prywatne Grupy znajomych między urządzeniami, skonfiguruj opcjonalną chmurę.",
              )}
            </p>
            <p className="mt-2 text-sm text-faint">
              {L(CLOUD_PROBLEM[cloud.reason], "Brak połączenia z projektem Supabase w konfiguracji tej aplikacji.")}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link to="/settings#privacy">
                <Button size="sm" variant="primary">
                  {L("Privacy & cloud settings", "Prywatność i ustawienia")}
                </Button>
              </Link>
              <Link to="/new">
                <Button size="sm" variant="secondary">
                  {L("Start local analysis", "Nowa analiza lokalna")}
                </Button>
              </Link>
            </div>
          </Callout>
        </div>
      </Page>
    );
  }

  if (session === undefined) {
    return (
      <Page width="form">
        {pageHeader}
        <div data-testid="groups-loading">
          <Panel className="p-5">
            <p className="text-base text-muted">{L("Checking your account session…", "Sprawdzanie sesji konta…")}</p>
          </Panel>
        </div>
      </Page>
    );
  }

  if (session === null) {
    return (
      <Page width="form">
        {pageHeader}
        <div data-testid="groups-signed-out" className="space-y-4">
          <Callout
            tone="neutral"
            icon={<ShieldCheck className="h-4 w-4" />}
            title={L("Sign in to join or create a Friend Group", "Zaloguj się, aby tworzyć lub dołączać do grup")}
          >
            <p>
              {L(
                "Friend Groups keep every photo locked behind row-level permissions and explicit consent.",
                "Grupy znajomych chronią każde zdjęcie ścisłymi uprawnieniami i wyraźną zgodą.",
              )}
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted">
              <li>
                {L(
                  "Invite-only access: only people with a 7-day code from the group owner can join.",
                  "Tylko na zaproszenie: dołączyć mogą wyłącznie osoby z 7-dniowym kodem od założyciela.",
                )}
              </li>
              <li>
                {L(
                  "Explicit per-photo consent: you pick photo by photo what appears inside a specific group.",
                  "Zgoda dla każdego zdjęcia osobno: samodzielnie wskazujesz, które zdjęcia z Oceny trafiają do grupy.",
                )}
              </li>
              <li>
                {L(
                  "Leave anytime: leaving automatically withdraws your shared photos from that group.",
                  "Wyjście w każdej chwili: opuszczenie grupy automatycznie usuwa z niej Twoje zdjęcia.",
                )}
              </li>
            </ul>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link to="/account">
                <Button size="sm" variant="primary">
                  {L("Sign in or create account", "Zaloguj się lub utwórz konto")}
                </Button>
              </Link>
              <Link to="/settings#privacy">
                <Button size="sm" variant="secondary">
                  {L("Privacy controls", "Ustawienia prywatności")}
                </Button>
              </Link>
            </div>
          </Callout>
        </div>
      </Page>
    );
  }

  if (schemaMissing) {
    return (
      <Page width="form">
        {pageHeader}
        <div data-testid="groups-schema-missing" className="space-y-4">
          <Callout
            tone="warn"
            icon={<KeyRound className="h-4 w-4" />}
            title={L("Friend Groups is still being set up", "Grupy znajomych są w trakcie konfiguracji")}
          >
            <p>
              {L(
                "Cloud sync is connected, but Friend Groups has not been enabled on this workspace yet. Try again shortly, or continue using local face analysis offline on this device.",
                "Połączenie z chmurą działa, ale moduł Grup znajomych nie został jeszcze aktywowany w tej przestrzeni. Spróbuj ponownie za chwilę lub korzystaj z lokalnej analizy offline.",
              )}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="primary"
                disabled={loadingGroups}
                leadingIcon={<RefreshCw className="h-3.5 w-3.5" />}
                onClick={() => void refreshGroups()}
              >
                {L("Check again", "Sprawdź ponownie")}
              </Button>
              <Link to="/rate">
                <Button size="sm" variant="secondary">
                  {L("Back to Rate", "Wróć do Oceny")}
                </Button>
              </Link>
            </div>
          </Callout>
        </div>
      </Page>
    );
  }

  const sexLabel = (sex: "male" | "female") => (sex === "female" ? L("Female", "Kobiety") : L("Male", "Mężczyźni"));

  const img = (id: string) =>
    details?.urls[id] ? (
      <img src={details.urls[id]} alt="" loading="lazy" className="h-36 w-full rounded-md object-cover" />
    ) : (
      <div className="flex h-36 w-full items-center justify-center rounded-md border border-line bg-raised text-xs text-faint">
        {L("Loading photo…", "Ładowanie zdjęcia…")}
      </div>
    );

  const pairImg = (id: string) => {
    const url = fullUrls[id] ?? details?.urls[id];
    return url ? (
      <img src={url} alt="" className="h-64 w-full rounded-md object-cover" />
    ) : (
      <div className="flex h-64 w-full items-center justify-center rounded-md border border-line bg-raised text-xs text-faint">
        {L("Loading photo…", "Ładowanie zdjęcia…")}
      </div>
    );
  };

  return (
    <Page width="form">
      {pageHeader}

      {error && (
        <Callout tone="bad">
          <span role="alert">{error}</span>
        </Callout>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Panel>
          <PanelHeader
            title={L("Create a group", "Utwórz grupę")}
            subtitle={L(
              "You become the owner and can invite up to 10 friends per code.",
              "Zostajesz założycielem i możesz zaprosić znajomych kodem.",
            )}
            dense
          />
          <form onSubmit={handleCreateGroup} className="flex flex-col gap-3 p-4">
            <Field label={L("Group name", "Nazwa grupy")} htmlFor="group-create-name">
              <Input
                id="group-create-name"
                value={newGroupName}
                maxLength={80}
                placeholder={L("e.g. Friday Gym Crew", "np. Ekipa z siłowni")}
                onChange={(event) => setNewGroupName(event.target.value)}
              />
            </Field>
            <div>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={busy || newGroupName.trim().length === 0}
                leadingIcon={<Users className="h-3.5 w-3.5" />}
              >
                {L("Create group", "Utwórz grupę")}
              </Button>
            </div>
          </form>
        </Panel>

        <Panel>
          <PanelHeader
            title={L("Join with invite code", "Dołącz kodem zaproszenia")}
            subtitle={L("Paste the code shared by the group owner.", "Wklej kod otrzymany od założyciela grupy.")}
            dense
          />
          <form onSubmit={handleJoinGroup} className="flex flex-col gap-3 p-4">
            <Field label={L("Invite code", "Kod zaproszenia")} htmlFor="group-join-code">
              <Input
                id="group-join-code"
                value={inviteInput}
                placeholder={L("e.g. A7K9M2P4", "np. A7K9M2P4")}
                onChange={(event) => setInviteInput(event.target.value)}
              />
            </Field>
            <div>
              <Button
                type="submit"
                variant="secondary"
                size="sm"
                disabled={busy || inviteInput.trim().length === 0}
                leadingIcon={<UserPlus className="h-3.5 w-3.5" />}
              >
                {L("Join group", "Dołącz do grupy")}
              </Button>
            </div>
          </form>
        </Panel>
      </div>

      <Panel>
        <PanelHeader
          title={L("Your groups", "Twoje grupy")}
          subtitle={L(
            "Select a group to vote, inspect rankings, or manage invites.",
            "Wybierz grupę, aby głosować, sprawdzić ranking lub zarządzać zaproszeniami.",
          )}
          action={
            <Button
              size="xs"
              variant="ghost"
              disabled={loadingGroups || busy}
              leadingIcon={<RefreshCw className="h-3 w-3" />}
              onClick={() => void refreshGroups()}
            >
              {L("Refresh", "Odśwież")}
            </Button>
          }
          dense
        />
        {groups.length === 0 ? (
          <EmptyState
            icon={<Users className="h-5 w-5" />}
            title={L("No friend groups yet", "Nie należysz jeszcze do żadnej grupy")}
            description={L(
              "Create a private group above or join one with an invite code from a friend.",
              "Utwórz prywatną grupę powyżej albo dołącz do grupy znajomego za pomocą kodu zaproszenia.",
            )}
          />
        ) : (
          <div className="grid gap-2.5 p-4 sm:grid-cols-2">
            {groups.map((item) => {
              const active = item.set.id === selectedSetId;
              return (
                <button
                  key={item.set.id}
                  type="button"
                  onClick={() => setSelectedSetId(item.set.id)}
                  className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors focusring ${
                    active ? "border-accent/60 bg-accent/10" : "border-line bg-panel/60 hover:border-faint/60"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate text-md font-medium text-ink">{item.set.name}</div>
                    <div className="mt-0.5 text-sm text-muted">
                      {item.memberCount} {item.memberCount === 1 ? L("member", "członek") : L("members", "członków")}
                    </div>
                  </div>
                  <Badge tone={item.isOwner ? "accent" : "neutral"}>
                    {item.isOwner ? L("Owner", "Założyciel") : L("Member", "Członek")}
                  </Badge>
                </button>
              );
            })}
          </div>
        )}
      </Panel>

      {details && (
        <div className="space-y-4" data-testid="group-workspace">
          <Glass className="p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-semibold text-ink">{details.set.name}</h2>
                  <Badge tone={details.isOwner ? "accent" : "neutral"}>
                    {details.isOwner ? L("Owner", "Założyciel") : L("Member", "Członek")}
                  </Badge>
                  <Badge tone="neutral">
                    {details.members.length}{" "}
                    {details.members.length === 1 ? L("member", "członek") : L("members", "członków")}
                  </Badge>
                </div>
                <p className="mt-1 text-sm text-muted">
                  {L(
                    "Only members of this group can view photos shared here. Leaving hides your photos right away.",
                    "Zdjęcia widzą wyłącznie członkowie tej grupy. Wyjście natychmiast usuwa z niej Twoje zdjęcia.",
                  )}
                </p>
              </div>

              {details.isOwner ? (
                confirmDelete ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm text-muted">{L("Delete group & votes?", "Usunąć grupę i głosy?")}</span>
                    <Button size="xs" variant="danger" disabled={busy} onClick={handleDeleteGroup}>
                      {L("Yes, delete", "Tak, usuń")}
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => setConfirmDelete(false)}>
                      {L("Cancel", "Anuluj")}
                    </Button>
                  </div>
                ) : (
                  <Button
                    size="xs"
                    variant="danger"
                    disabled={busy}
                    leadingIcon={<Trash2 className="h-3.5 w-3.5" />}
                    onClick={() => setConfirmDelete(true)}
                  >
                    {L("Delete group", "Usuń grupę")}
                  </Button>
                )
              ) : confirmLeave ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm text-muted">
                    {L("Leave and withdraw your photos?", "Wyjść i usunąć swoje zdjęcia z grupy?")}
                  </span>
                  <Button size="xs" variant="danger" disabled={busy} onClick={handleLeaveGroup}>
                    {L("Yes, leave", "Tak, wyjdź")}
                  </Button>
                  <Button size="xs" variant="ghost" onClick={() => setConfirmLeave(false)}>
                    {L("Cancel", "Anuluj")}
                  </Button>
                </div>
              ) : (
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={busy}
                  leadingIcon={<LogOut className="h-3.5 w-3.5" />}
                  onClick={() => setConfirmLeave(true)}
                >
                  {L("Leave group", "Opuść grupę")}
                </Button>
              )}
            </div>
          </Glass>

          <Panel>
            <PanelHeader
              title={L("Pairwise voting", "Głosowanie w parach")}
              subtitle={L(
                "Pick who looks better. You never vote on your own photos, and only same-sex photos are compared.",
                "Wybierz korzystniejsze zdjęcie. Nigdy nie głosujesz na siebie, porównywane są wyłącznie zdjęcia tej samej płci.",
              )}
              dense
            />
            <div className="p-4">
              {pair ? (
                <div className="grid grid-cols-2 gap-3">
                  {pair.map((id, idx) => (
                    <button
                      key={id}
                      type="button"
                      disabled={busy}
                      onClick={() => handleVote(id, pair[1 - idx]!)}
                      className="rounded-lg border border-line p-1.5 text-left transition-colors hover:border-accent/60 focus:outline-none focus:ring-1 focus:ring-accent/40"
                    >
                      {pairImg(id)}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-base text-muted">
                  {L(
                    "Need at least two shared photos of the same sex from other members before you can vote here.",
                    "Aby głosować, potrzeba co najmniej dwóch zdjęć tej samej płci udostępnionych przez innych członków.",
                  )}
                </p>
              )}
              <p className="mt-2 text-sm text-faint">
                {details.comparisons.length} {L("group votes total", "głosów w grupie")} · {myGroupComparisons.length}{" "}
                {L("from you", "od Ciebie")}
              </p>
            </div>
          </Panel>

          {(["female", "male"] as const).map((sex) => {
            const groupRanks = rankings.filter((entry) => entry.sex === sex);
            if (groupRanks.length === 0) return null;
            return (
              <Panel key={sex}>
                <PanelHeader
                  title={
                    <span className="inline-flex items-center gap-2">
                      <Trophy className="h-4 w-4 text-accent" aria-hidden />
                      <span>
                        {L("Ranking", "Ranking")}: {sexLabel(sex)}
                      </span>
                    </span>
                  }
                  subtitle={L(
                    "Bradley–Terry strength calculated from all members' group votes, separately by sex.",
                    "Siła Bradley–Terry z głosów członków grupy, liczona oddzielnie dla każdej płci.",
                  )}
                  dense
                />
                <ol className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-4">
                  {groupRanks.map((entry) => (
                    <li key={entry.photoId} className="space-y-1.5 rounded-lg border border-line bg-panel/60 p-2">
                      {img(entry.photoId)}
                      <div className="flex items-center justify-between gap-1 text-sm">
                        <span className="font-medium text-ink">#{entry.rank}</span>
                        <span className="numeric text-muted">{entry.strength.toFixed(2)}</span>
                      </div>
                      <div className="flex items-center justify-between text-xs text-faint">
                        <span>
                          {entry.wins}W–{entry.losses}L
                        </span>
                        {entry.photo?.owner_id === session.user.id && (
                          <Badge tone="accent">{L("Yours", "Twoje")}</Badge>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              </Panel>
            );
          })}

          <div className="grid gap-4 md:grid-cols-2">
            <Panel>
              <PanelHeader
                title={L("Invite friends", "Zaproś znajomych")}
                subtitle={L(
                  "Only the group owner can create or revoke 7-day invite codes.",
                  "Tylko założyciel może tworzyć i unieważniać 7-dniowe kody zaproszeń.",
                )}
                dense
              />
              <div className="space-y-3 p-4">
                {details.isOwner ? (
                  <>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={busy}
                      leadingIcon={<KeyRound className="h-3.5 w-3.5" />}
                      onClick={handleCreateInvite}
                    >
                      {L("Create 7-day invite code", "Utwórz 7-dniowy kod zaproszenia")}
                    </Button>
                    {details.invites.length === 0 ? (
                      <p className="text-sm text-muted">
                        {L("No active invite codes yet.", "Brak aktywnych kodów zaproszeń.")}
                      </p>
                    ) : (
                      <ul className="space-y-2">
                        {details.invites.map((inv) => (
                          <li
                            key={inv.code}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-canvas/60 px-3 py-2"
                          >
                            <div className="min-w-0">
                              <code className="font-mono text-sm font-semibold text-ink">{inv.code}</code>
                              <div className="text-xs text-faint">
                                {inv.uses}/{inv.max_uses} {L("uses", "użyć")} ·{" "}
                                {formatShortDate(inv.expires_at, locale)}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <Button
                                size="xs"
                                variant="secondary"
                                leadingIcon={
                                  copiedCode === inv.code ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />
                                }
                                onClick={() => void handleCopyInvite(inv.code)}
                              >
                                {copiedCode === inv.code ? L("Copied", "Skopiowano") : L("Copy link", "Kopiuj link")}
                              </Button>
                              <Button
                                size="xs"
                                variant="outline"
                                data-testid={`share-invite-${inv.code}`}
                                leadingIcon={<QrCode className="h-3 w-3" />}
                                onClick={() => setShareModalCode(inv.code)}
                              >
                                {L("QR & Share", "QR i Link")}
                              </Button>
                              <Button
                                size="xs"
                                variant="ghost"
                                disabled={busy}
                                onClick={() => handleRevokeInvite(inv.code)}
                              >
                                {L("Revoke", "Unieważnij")}
                              </Button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                    {manualCopyCode && (
                      <Callout tone="neutral">
                        {L("Clipboard blocked — copy manually:", "Schowek zablokowany — skopiuj ręcznie:")}{" "}
                        <code className="font-mono font-semibold text-ink">{manualCopyCode}</code>
                      </Callout>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-muted">
                    {L(
                      "Ask the group owner if another friend needs an invite code.",
                      "Poproś założyciela grupy o kod, jeśli chcesz zaprosić kolejną osobę.",
                    )}
                  </p>
                )}
              </div>
            </Panel>

            <Panel>
              <PanelHeader
                title={L("Share one of your photos", "Udostępnij swoje zdjęcie")}
                subtitle={L(
                  "Choose from photographs you already uploaded on Rate.",
                  "Wybierz spośród zdjęć przesłanych wcześniej w zakładce Ocena.",
                )}
                dense
              />
              <div className="space-y-3 p-4">
                {details.myPhotos.length === 0 ? (
                  <div className="space-y-2">
                    <p className="text-sm text-muted">
                      {L(
                        "You have no uploaded Rate photos yet. Add one on Rate first, then choose here whether to show it to this group.",
                        "Nie masz jeszcze zdjęć w zakładce Ocena. Dodaj je najpierw tam, a tutaj zdecydujesz, czy pokazać je tej grupie.",
                      )}
                    </p>
                    <Link to="/rate">
                      <Button size="sm" variant="secondary" leadingIcon={<ImagePlus className="h-3.5 w-3.5" />}>
                        {L("Go to Rate to upload", "Przejdź do Oceny, aby dodać zdjęcie")}
                      </Button>
                    </Link>
                  </div>
                ) : availableToShare.length === 0 ? (
                  <p className="text-sm text-muted">
                    {L(
                      "All of your uploaded Rate photos are already shared in this group.",
                      "Wszystkie Twoje zdjęcia z Oceny są już udostępnione w tej grupie.",
                    )}
                  </p>
                ) : (
                  <form onSubmit={handleSharePhoto} className="space-y-3">
                    <Field label={L("Choose uploaded photo", "Wybierz zdjęcie")} htmlFor="group-share-photo">
                      <Select
                        id="group-share-photo"
                        value={sharePhotoId}
                        onChange={(event) => setSharePhotoId(event.target.value)}
                      >
                        {availableToShare.map((photo, index) => (
                          <option key={photo.id} value={photo.id}>
                            {sexLabel(photo.sex)} #{index + 1} · {formatShortDate(photo.created_at, locale)}
                          </option>
                        ))}
                      </Select>
                    </Field>

                    <Checkbox
                      checked={shareConsent}
                      onChange={setShareConsent}
                      label={L(
                        "The person shown agrees to display this photo to members of this group.",
                        "Osoba na zdjęciu zgadza się na pokazanie go członkom tej grupy.",
                      )}
                      description={L(
                        "Removing the photo or leaving the group hides it immediately.",
                        "Usunięcie zdjęcia lub wyjście z grupy natychmiast je ukrywa.",
                      )}
                    />

                    <Button
                      type="submit"
                      size="sm"
                      variant="primary"
                      disabled={busy || !sharePhotoId || !shareConsent}
                      leadingIcon={<ImagePlus className="h-3.5 w-3.5" />}
                    >
                      {L("Share photo to group", "Udostępnij zdjęcie grupie")}
                    </Button>
                  </form>
                )}
              </div>
            </Panel>
          </div>

          <div data-testid="group-members-panel">
            <Panel>
              <PanelHeader
                title={L(`Members (${details.members.length})`, `Członkowie (${details.members.length})`)}
                subtitle={L(
                  "Member usernames and roles in this private group.",
                  "Nazwy użytkowników i role w tej prywatnej grupie.",
                )}
                dense
              />
              <ul className="divide-y divide-line p-4">
                {details.members.map((member) => {
                  const prof = memberProfiles[member.user_id];
                  const isGroupOwner = member.user_id === details.set.owner_id;
                  const isYou = member.user_id === session.user.id;
                  const label =
                    prof?.display_name || (prof?.username ? `@${prof.username}` : member.user_id.slice(0, 8));
                  const initial = label.replace(/^@/, "").slice(0, 1).toUpperCase() || "M";
                  return (
                    <li
                      key={member.user_id}
                      className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        {prof?.avatar_url ? (
                          <img
                            src={prof.avatar_url}
                            alt={label}
                            className="h-8 w-8 shrink-0 rounded-full border border-line object-cover"
                          />
                        ) : (
                          <div
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-raised text-xs font-semibold text-ink"
                            aria-hidden
                          >
                            {initial}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-sm font-medium text-ink">{label}</span>
                            {prof?.username ? <span className="text-xs text-muted">@{prof.username}</span> : null}
                            {isGroupOwner ? <Badge tone="accent">{L("Owner", "Założyciel")}</Badge> : null}
                            {isYou ? <Badge tone="neutral">{L("You", "Ty")}</Badge> : null}
                          </div>
                          <p className="text-xs text-faint">
                            {L("Joined", "Dołączył(a)")} {formatShortDate(member.joined_at, locale)}
                          </p>
                        </div>
                      </div>

                      {details.isOwner && !isGroupOwner ? (
                        <Button
                          size="xs"
                          variant="ghost"
                          disabled={busy}
                          data-testid={`kick-member-${member.user_id}`}
                          leadingIcon={<UserMinus className="h-3.5 w-3.5 text-bad" aria-hidden />}
                          onClick={() => handleKickMember(member.user_id)}
                        >
                          {L("Remove", "Usuń")}
                        </Button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </Panel>
          </div>

          <Panel>
            <PanelHeader
              title={L("Photos in this group", "Zdjęcia w tej grupie")}
              subtitle={L(
                "Each member can remove their own shared photo anytime; the owner can remove any photo from the group.",
                "Każdy członek może usunąć swoje zdjęcie w dowolnej chwili; założyciel może usunąć dowolne zdjęcie z grupy.",
              )}
              dense
            />
            {details.photos.length === 0 ? (
              <p className="p-4 text-sm text-muted">
                {L("No photos shared in this group yet.", "W tej grupie nie udostępniono jeszcze żadnych zdjęć.")}
              </p>
            ) : (
              <ul className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-4">
                {details.photos.map((photo) => {
                  const canRemove = photo.owner_id === session.user.id || details.isOwner;
                  return (
                    <li key={photo.id} className="space-y-2 rounded-lg border border-line bg-panel/60 p-2">
                      {img(photo.id)}
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <Badge tone="neutral">{sexLabel(photo.sex)}</Badge>
                        {photo.owner_id === session.user.id && <Badge tone="accent">{L("Yours", "Twoje")}</Badge>}
                      </div>
                      {canRemove && (
                        <Button
                          size="xs"
                          variant="secondary"
                          disabled={busy}
                          onClick={() => handleUnsharePhoto(photo.id)}
                        >
                          {L("Remove", "Usuń z grupy")}
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        </div>
      )}
      {shareModalCode ? (
        <InviteShareModal
          open={Boolean(shareModalCode)}
          onClose={() => setShareModalCode(null)}
          code={shareModalCode}
          groupName={details?.set.name}
        />
      ) : null}
    </Page>
  );
}
