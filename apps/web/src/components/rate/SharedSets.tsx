import * as React from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fitBradleyTerry } from "@facelab/domain/scoring/bradley-terry";
import { nextPair } from "@facelab/domain/scoring/pairing";
import { Button } from "@/components/ui/Button";
import { CopyButton } from "@/components/ui/CopyButton";
import { Checkbox, Field, Input } from "@/components/ui/Controls";
import { Callout, Panel, PanelHeader } from "@/components/ui/Surfaces";
import {
  addPhotoToSet,
  countMembers,
  createInvite,
  createSet,
  deleteSet,
  joinSet,
  leaveSet,
  listSetPhotos,
  listSets,
  listSetVotes,
  removePhotoFromSet,
  voteInSet,
  type Invite,
  type RatingSet,
  type SetPhoto,
  type SetVote,
} from "@/lib/sets";

export interface OwnPhoto {
  id: string;
  sex: "male" | "female";
}

const BUCKET = "photos";

/**
 * Rate faces together: a set is a small private group. Friends join with a code, each person chooses
 * which of their own photographs to show in it (that click is their consent, for that set only), and
 * everyone votes on the faces of the others. Nobody votes on their own face.
 */
export const SharedSets = ({
  client,
  userId,
  ownPhotos,
  ownUrls,
}: {
  client: SupabaseClient;
  userId: string;
  /** This person's own photographs (private library), to choose from when showing them in a set. */
  ownPhotos: OwnPhoto[];
  ownUrls: Record<string, string>;
}) => {
  const [sets, setSets] = React.useState<RatingSet[] | null>(null);
  const [missing, setMissing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [name, setName] = React.useState("");
  const [code, setCode] = React.useState("");

  const run = React.useCallback(async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (problem) {
      const schemaMissing = (problem as { schemaMissing?: boolean }).schemaMissing === true;
      if (schemaMissing) setMissing(true);
      setError(problem instanceof Error ? problem.message : String(problem));
    } finally {
      setBusy(false);
    }
  }, []);

  const reload = React.useCallback(() => run(async () => setSets(await listSets(client))), [client, run]);
  React.useEffect(() => {
    void reload();
  }, [reload]);

  if (missing)
    return (
      <Panel className="p-4">
        <PanelHeader title="Shared sets" />
        <Callout tone="neutral">
          Shared sets are not switched on for this project yet. The database step is described in docs/cloud-setup.md
          (section “Wspólny zbiór dla kilku kont”).
        </Callout>
      </Panel>
    );

  const open = sets?.find((set) => set.id === openId) ?? null;
  if (open)
    return (
      <SetView
        key={open.id}
        client={client}
        userId={userId}
        set={open}
        ownPhotos={ownPhotos}
        ownUrls={ownUrls}
        onClose={() => setOpenId(null)}
        onGone={() => {
          setOpenId(null);
          void reload();
        }}
      />
    );

  return (
    <div className="flex flex-col gap-4">
      {error && <Callout tone="bad">{error}</Callout>}
      <Panel className="p-4">
        <PanelHeader
          title="Your sets"
          subtitle="A set is a private group of friends who rate each other's photographs."
        />
        {sets === null ? (
          <p className="text-md text-muted">Loading…</p>
        ) : sets.length === 0 ? (
          <p className="text-md text-muted">
            You are not in any set yet. Create one, or join with a code from a friend.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {sets.map((set) => (
              <li key={set.id}>
                <button
                  type="button"
                  onClick={() => setOpenId(set.id)}
                  className="focusring flex w-full items-center justify-between rounded-lg border border-line px-3 py-2.5 text-left hover:border-accent/60"
                >
                  <span className="text-md text-ink">{set.name}</span>
                  <span className="text-sm text-faint">{set.ownerId === userId ? "You own it" : "Member"}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <div className="grid gap-4 md:grid-cols-2">
        <Panel className="p-4">
          <PanelHeader title="Create a set" />
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                const id = await createSet(client, name);
                setName("");
                setSets(await listSets(client));
                setOpenId(id);
              });
            }}
          >
            <Field label="Name" hint="For example “Friends, spring”. Up to 80 characters.">
              <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required />
            </Field>
            <div>
              <Button type="submit" disabled={busy || !name.trim()}>
                Create set
              </Button>
            </div>
          </form>
        </Panel>
        <Panel className="p-4">
          <PanelHeader title="Join with a code" />
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                const id = await joinSet(client, code);
                setCode("");
                setSets(await listSets(client));
                setOpenId(id);
              });
            }}
          >
            <Field label="Invite code" hint="From the person who owns the set. Valid for 7 days.">
              <Input value={code} onChange={(event) => setCode(event.target.value)} autoComplete="off" required />
            </Field>
            <div>
              <Button type="submit" disabled={busy || !code.trim()}>
                Join
              </Button>
            </div>
          </form>
        </Panel>
      </div>
    </div>
  );
};

const SetView = ({
  client,
  userId,
  set,
  ownPhotos,
  ownUrls,
  onClose,
  onGone,
}: {
  client: SupabaseClient;
  userId: string;
  set: RatingSet;
  ownPhotos: OwnPhoto[];
  ownUrls: Record<string, string>;
  onClose: () => void;
  onGone: () => void;
}) => {
  const isOwner = set.ownerId === userId;
  const [photos, setPhotos] = React.useState<SetPhoto[]>([]);
  const [votes, setVotes] = React.useState<SetVote[]>([]);
  const [members, setMembers] = React.useState(0);
  const [urls, setUrls] = React.useState<Record<string, string>>({});
  const [invite, setInvite] = React.useState<Invite | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [confirmLeave, setConfirmLeave] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);

  const refresh = React.useCallback(async () => {
    const [shown, cast, count] = await Promise.all([
      listSetPhotos(client, set.id),
      listSetVotes(client, set.id),
      countMembers(client, set.id),
    ]);
    setPhotos(shown);
    setVotes(cast);
    setMembers(count);
    const others = shown.filter((photo) => photo.ownerId !== userId);
    if (others.length > 0) {
      const signed = await client.storage.from(BUCKET).createSignedUrls(
        others.map((photo) => photo.storagePath),
        3600,
      );
      const next: Record<string, string> = {};
      signed.data?.forEach((entry, index) => {
        if (entry.signedUrl) next[others[index]!.id] = entry.signedUrl;
      });
      setUrls(next);
    }
  }, [client, set.id, userId]);

  const run = React.useCallback(
    async (work: () => Promise<void>, then: "refresh" | "none" = "refresh") => {
      setBusy(true);
      setError(null);
      try {
        await work();
        if (then === "refresh") await refresh();
      } catch (problem) {
        setError(problem instanceof Error ? problem.message : String(problem));
      } finally {
        setBusy(false);
      }
    },
    [refresh],
  );

  React.useEffect(() => {
    void run(async () => undefined);
  }, [run]);

  const mine = React.useMemo(
    () => new Set(photos.filter((photo) => photo.ownerId === userId).map((p) => p.id)),
    [photos, userId],
  );
  const comparisons = React.useMemo(() => votes.map((vote) => ({ winner: vote.winner, loser: vote.loser })), [votes]);
  // A person never votes on their own face, so the pairs come only from other people's photographs.
  const votable = React.useMemo(() => photos.filter((photo) => photo.ownerId !== userId), [photos, userId]);
  const [pair, setPair] = React.useState<[string, string] | null>(null);
  React.useEffect(() => {
    // The pair is drawn again only when the photographs or the votes change.
    setPair(nextPair(votable, comparisons, Math.random));
  }, [votable, comparisons]);

  const rankings = React.useMemo(
    () =>
      (["female", "male"] as const).map((group) => {
        const ids = new Set(photos.filter((photo) => photo.sex === group).map((photo) => photo.id));
        const strength = fitBradleyTerry(comparisons.filter((c) => ids.has(c.winner) && ids.has(c.loser))).strength;
        const ranked = photos
          .filter((photo) => photo.sex === group && photo.id in strength)
          .map((photo) => ({ photo, value: strength[photo.id]! }))
          .sort((a, b) => b.value - a.value);
        return { group, ranked };
      }),
    [photos, comparisons],
  );

  const image = (id: string, own: boolean) => {
    const src = own ? ownUrls[id] : urls[id];
    return src ? <img src={src} alt="" className="h-64 w-full rounded-md object-cover" /> : null;
  };

  return (
    <div className="flex flex-col gap-4">
      {error && <Callout tone="bad">{error}</Callout>}
      <Panel className="p-4">
        <PanelHeader
          title={set.name}
          subtitle={`${members} ${members === 1 ? "member" : "members"} · ${isOwner ? "you own this set" : "you are a member"}`}
          action={
            <Button size="sm" variant="ghost" onClick={onClose}>
              All sets
            </Button>
          }
        />
        <div className="flex flex-wrap items-center gap-2">
          {isOwner && (
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => void run(async () => setInvite(await createInvite(client, set.id)), "none")}
            >
              Create invite code
            </Button>
          )}
          {isOwner && confirmDelete ? (
            <>
              <span className="text-sm text-muted">
                Deletes the set for everyone. Photographs stay in your library.
              </span>
              <Button
                size="sm"
                variant="danger"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await deleteSet(client, set.id);
                    onGone();
                  }, "none")
                }
              >
                Delete for everyone
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>
                Keep
              </Button>
            </>
          ) : isOwner ? (
            <Button size="sm" variant="secondary" onClick={() => setConfirmDelete(true)}>
              Delete set
            </Button>
          ) : confirmLeave ? (
            <>
              <span className="text-sm text-muted">Your photographs leave this set.</span>
              <Button
                size="sm"
                variant="danger"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await leaveSet(client, set.id, userId);
                    onGone();
                  }, "none")
                }
              >
                Leave
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirmLeave(false)}>
                Stay
              </Button>
            </>
          ) : (
            <Button size="sm" variant="secondary" onClick={() => setConfirmLeave(true)}>
              Leave set
            </Button>
          )}
        </div>
        {invite && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-raised/50 px-3 py-2">
            <code className="numeric break-all text-md text-ink" data-testid="invite-code">
              {invite.code}
            </code>
            <CopyButton value={invite.code} label="Copy code" />
            <span className="text-sm text-faint">
              Valid until {new Date(invite.expiresAt).toLocaleDateString()}, up to {invite.maxUses} people. Send it only
              to people you want to see the faces in this set.
            </span>
          </div>
        )}
      </Panel>

      <Panel className="p-4">
        <PanelHeader
          title="Which looks better?"
          subtitle="Pick one in each pair. Only photographs of other people, of the same sex."
        />
        {pair ? (
          <div className="grid grid-cols-2 gap-3">
            {pair.map((id, index) => (
              <button
                key={id}
                type="button"
                disabled={busy}
                aria-label={index === 0 ? "Choose the left photograph" : "Choose the right photograph"}
                onClick={() => void run(() => voteInSet(client, set.id, id, pair[1 - index]!))}
                className="focusring rounded-lg border border-line p-1.5 text-left transition-colors hover:border-accent/60"
              >
                {image(id, false)}
              </button>
            ))}
          </div>
        ) : (
          <p className="text-md text-muted">
            Nothing to compare yet. At least two photographs of the same sex, from other people, have to be shown in
            this set.
          </p>
        )}
        <p className="mt-2 text-sm text-faint">{votes.length} choices in this set so far.</p>
      </Panel>

      <Panel className="p-4">
        <PanelHeader
          title="Your photographs in this set"
          subtitle="Choosing a photograph shows that face to the members of this set, and to nobody else."
        />
        {ownPhotos.length === 0 ? (
          <p className="text-md text-muted">
            Add photographs in “My photographs” first (with the consent of the person shown).
          </p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {ownPhotos.map((photo) => (
              <li key={photo.id} className="space-y-1.5">
                {image(photo.id, true)}
                <Checkbox
                  checked={mine.has(photo.id)}
                  onChange={(checked) =>
                    void run(() =>
                      checked ? addPhotoToSet(client, set.id, photo.id) : removePhotoFromSet(client, set.id, photo.id),
                    )
                  }
                  label="Show in this set"
                  description={
                    mine.has(photo.id) ? "The members can see it." : "I agree the members of this set see it."
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {rankings
        .filter((entry) => entry.ranked.length > 0)
        .map(({ group, ranked }) => (
          <Panel key={group} className="p-4">
            <PanelHeader
              title={`Ranking in this set: ${group}`}
              subtitle="From everyone's choices; higher is chosen more often. Compared only within this group."
            />
            <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {ranked.map(({ photo, value }) => (
                <li key={photo.id} className="space-y-1">
                  {image(photo.id, photo.ownerId === userId)}
                  <div className="numeric text-sm text-muted">
                    {value.toFixed(2)}
                    {photo.ownerId === userId ? " · yours" : ""}
                  </div>
                </li>
              ))}
            </ol>
          </Panel>
        ))}
    </div>
  );
};
