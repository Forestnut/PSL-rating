import * as React from "react";
import type { Session } from "@supabase/supabase-js";
import { Link } from "react-router";
import { fitBradleyTerry } from "@facelab/domain/scoring/bradley-terry";
import { nextPair } from "@facelab/domain/scoring/pairing";
import { Page } from "@/components/layout/Page";
import { Button } from "@/components/ui/Button";
import { Callout, Panel, PanelHeader } from "@/components/ui/Surfaces";
import { Checkbox, Field, SegmentedControl, Select } from "@/components/ui/Controls";
import { SharedSets } from "@/components/rate/SharedSets";
import { CLOUD_PROBLEM } from "@/lib/cloud";
import { cloudConfig, supabase } from "@/lib/supabase";
import { decodeFile, prepareStorageBlob } from "@/lib/image";

interface PhotoRow {
  id: string;
  sex: "male" | "female";
  storage_path: string;
}
interface ChoiceRow {
  winner_id: string;
  loser_id: string;
}

const BUCKET = "photos";

export default function RatePage() {
  const client = supabase();
  const [session, setSession] = React.useState<Session | null | undefined>(undefined);
  const [photos, setPhotos] = React.useState<PhotoRow[]>([]);
  const [choices, setChoices] = React.useState<ChoiceRow[]>([]);
  const [urls, setUrls] = React.useState<Record<string, string>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [sex, setSex] = React.useState<"male" | "female">("female");
  const [consent, setConsent] = React.useState(false);
  const [pair, setPair] = React.useState<[string, string] | null>(null);
  const [tab, setTab] = React.useState<"mine" | "sets">("mine");

  const refresh = React.useCallback(async () => {
    if (!client) return;
    // Once shared sets are on, the database also returns what other people showed in a set (photographs)
    // and every vote cast in a set. This tab is the private library: only my own photographs and my
    // votes outside any set.
    const userId = session?.user.id;
    const mine = client.from("photos").select("id,sex,storage_path").order("created_at");
    const [p, privateVotes] = await Promise.all([
      userId ? mine.eq("owner_id", userId) : mine,
      client.from("comparisons").select("winner_id,loser_id").is("set_id", null),
    ]);
    // Before the shared-sets migration `comparisons` has no set_id column: the plain query is the same thing then.
    const c = privateVotes.error ? await client.from("comparisons").select("winner_id,loser_id") : privateVotes;
    if (p.error || c.error) {
      setError((p.error ?? c.error)!.message);
      return;
    }
    const rows = (p.data ?? []) as PhotoRow[];
    setPhotos(rows);
    setChoices((c.data ?? []) as ChoiceRow[]);
    if (rows.length) {
      const signed = await client.storage.from(BUCKET).createSignedUrls(
        rows.map((r) => r.storage_path),
        3600,
      );
      const next: Record<string, string> = {};
      signed.data?.forEach((s, i) => {
        if (s.signedUrl) next[rows[i]!.id] = s.signedUrl;
      });
      setUrls(next);
    }
  }, [client, session]);

  React.useEffect(() => {
    if (!client) return;
    void client.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = client.auth.onAuthStateChange((_e, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, [client]);

  React.useEffect(() => {
    if (session) void refresh();
  }, [session, refresh]);

  const comparisons = React.useMemo(() => choices.map((c) => ({ winner: c.winner_id, loser: c.loser_id })), [choices]);
  React.useEffect(() => {
    setPair(nextPair(photos, comparisons, Math.random));
    // A new pair only when the data changes, not on every render.
  }, [photos, comparisons]);

  const guard = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const addPhoto = (file: File) =>
    guard(async () => {
      if (!client || !session || !consent) return;
      const decoded = await decodeFile(file);
      const { blob } = await prepareStorageBlob(decoded);
      const ext = blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg";
      const path = `${session.user.id}/${crypto.randomUUID()}.${ext}`;
      const up = await client.storage.from(BUCKET).upload(path, blob, { contentType: blob.type });
      if (up.error) throw up.error;
      const ins = await client.from("photos").insert({ storage_path: path, sex, consent_given: true });
      if (ins.error) {
        await client.storage.from(BUCKET).remove([path]);
        throw ins.error;
      }
    });

  const removePhoto = (photo: PhotoRow) =>
    guard(async () => {
      if (!client) return;
      const gone = await client.storage.from(BUCKET).remove([photo.storage_path]);
      if (gone.error) throw gone.error;
      const del = await client.from("photos").delete().eq("id", photo.id);
      if (del.error) throw del.error;
    });

  const vote = (winner: string, loser: string) =>
    guard(async () => {
      const ins = await client!.from("comparisons").insert({ winner_id: winner, loser_id: loser });
      if (ins.error) throw ins.error;
    });

  // Photographs of different sexes are never compared with each other, so each sex is ranked on its own.
  const rankings = React.useMemo(
    () =>
      (["female", "male"] as const).map((group) => {
        const ids = new Set(photos.filter((p) => p.sex === group).map((p) => p.id));
        const strength = fitBradleyTerry(comparisons.filter((c) => ids.has(c.winner) && ids.has(c.loser))).strength;
        const ranked = photos
          .filter((p) => p.sex === group && p.id in strength)
          .map((p) => ({ photo: p, value: strength[p.id]! }))
          .sort((x, y) => y.value - x.value);
        return { group, ranked };
      }),
    [photos, comparisons],
  );

  if (!cloudConfig.ok) {
    return (
      <Page width="form">
        <h1 className="sr-only">Rate faces</h1>
        <Callout tone="warn">{CLOUD_PROBLEM[cloudConfig.reason]}</Callout>
      </Page>
    );
  }
  if (session === null) {
    return (
      <Page width="form">
        <h1 className="sr-only">Rate faces</h1>
        <Callout tone="neutral">
          Comparing faces needs a cloud account.{" "}
          <Link to="/account" className="text-accent hover:underline">
            Sign in
          </Link>
          .
        </Callout>
      </Page>
    );
  }

  const img = (id: string) =>
    urls[id] ? <img src={urls[id]} alt="" className="h-64 w-full rounded-md object-cover" /> : null;

  return (
    <Page width="form">
      <h1 className="sr-only">Rate faces</h1>
      {error && <Callout tone="bad">{error}</Callout>}

      <SegmentedControl
        value={tab}
        onChange={setTab}
        options={[
          { value: "mine", label: "My photographs" },
          { value: "sets", label: "Shared sets" },
        ]}
      />

      {tab === "sets" && client && session && (
        <SharedSets client={client} userId={session.user.id} ownPhotos={photos} ownUrls={urls} />
      )}

      {tab === "mine" && (
        <>
          <Panel className="p-4">
            <PanelHeader
              title="Which looks better?"
              subtitle="Pick one in each pair. Only photographs of the same sex are compared."
            />
            {pair ? (
              <div className="grid grid-cols-2 gap-3">
                {pair.map((id, i) => (
                  <button
                    key={id}
                    type="button"
                    disabled={busy}
                    onClick={() => void vote(id, pair[1 - i]!)}
                    className="rounded-lg border border-line p-1.5 text-left transition-colors hover:border-accent/60 focus:outline-none focus:ring-1 focus:ring-accent/40"
                  >
                    {img(id)}
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-md text-muted">Add at least two photographs of the same sex to start comparing.</p>
            )}
            <p className="mt-2 text-sm text-faint">{choices.length} choices so far.</p>
          </Panel>

          <Panel className="p-4">
            <PanelHeader title="Add a photograph" subtitle="Only with the consent of the person shown." />
            <div className="flex max-w-sm flex-col gap-3">
              <Field label="Sex" htmlFor="rate-sex">
                <Select id="rate-sex" value={sex} onChange={(e) => setSex(e.target.value as "male" | "female")}>
                  <option value="female">Female</option>
                  <option value="male">Male</option>
                </Select>
              </Field>
              <Checkbox
                checked={consent}
                onChange={setConsent}
                label="This person agreed to have their photograph used for this."
                description="You can delete it any time; the photograph is private to your account."
              />
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={!consent || busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void addPhoto(file);
                }}
              />
            </div>
          </Panel>

          {rankings
            .filter((r) => r.ranked.length > 0)
            .map(({ group, ranked }) => (
              <Panel key={group} className="p-4">
                <PanelHeader
                  title={`Ranking so far: ${group}`}
                  subtitle="Strength from the choices; higher is chosen more often. Compared only within this group."
                />
                <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {ranked.map(({ photo, value }) => (
                    <li key={photo.id} className="space-y-1">
                      {img(photo.id)}
                      <div className="numeric text-sm text-muted">{value.toFixed(2)}</div>
                    </li>
                  ))}
                </ol>
              </Panel>
            ))}

          {photos.length > 0 && (
            <Panel className="p-4">
              <PanelHeader title="Your photographs" />
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {photos.map((photo) => (
                  <li key={photo.id} className="space-y-1.5">
                    {img(photo.id)}
                    <Button size="xs" variant="secondary" disabled={busy} onClick={() => void removePhoto(photo)}>
                      Delete
                    </Button>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </>
      )}
    </Page>
  );
}
