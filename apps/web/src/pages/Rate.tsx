import * as React from "react";
import type { Session } from "@supabase/supabase-js";
import { Link } from "react-router";
import { fitBradleyTerry } from "@facelab/domain/scoring/bradley-terry";
import { nextPair } from "@facelab/domain/scoring/pairing";
import { Page } from "@/components/layout/Page";
import { Button } from "@/components/ui/Button";
import { Callout, Panel, PanelHeader } from "@/components/ui/Surfaces";
import { Checkbox, Field, FileInput, Select } from "@/components/ui/Controls";
import { PhotoPrep } from "@/components/analysis/PhotoPrep";
import { CLOUD_PROBLEM } from "@/lib/cloud";
import { cloudConfig, supabase } from "@/lib/supabase";
import { decodeBlobImage, decodeFile, prepareUploadBlobs, type DecodedImage } from "@/lib/image";
import { PHOTO_LIMIT, describeUsage, filesOfPhoto, olderThan, thumbPathOf, type PhotoUsage } from "@/lib/cloudPhotos";

interface PhotoRow {
  id: string;
  sex: "male" | "female";
  storage_path: string;
  created_at: string;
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
  /** Small previews for lists; the full picture only for the pair being voted on. */
  const [urls, setUrls] = React.useState<Record<string, string>>({});
  const [fullUrls, setFullUrls] = React.useState<Record<string, string>>({});
  const [usage, setUsage] = React.useState<PhotoUsage | null>(null);
  const [cleanupDays, setCleanupDays] = React.useState("90");
  const [confirmVotes, setConfirmVotes] = React.useState(false);
  const [confirmOld, setConfirmOld] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  // Asked for every photograph: the answer is never carried over silently, only offered as a hint.
  const [sex, setSex] = React.useState<"male" | "female" | null>(null);
  const [lastSex, setLastSex] = React.useState<"male" | "female" | null>(null);
  const [pending, setPending] = React.useState<DecodedImage | null>(null);
  const [consent, setConsent] = React.useState(false);
  const [pair, setPair] = React.useState<[string, string] | null>(null);

  const refresh = React.useCallback(async () => {
    if (!client) return;
    const [p, c] = await Promise.all([
      client.from("photos").select("id,sex,storage_path,created_at").order("created_at"),
      client.from("comparisons").select("winner_id,loser_id"),
    ]);
    if (p.error || c.error) {
      setError((p.error ?? c.error)!.message);
      return;
    }
    const rows = (p.data ?? []) as PhotoRow[];
    setPhotos(rows);
    setChoices((c.data ?? []) as ChoiceRow[]);
    if (rows.length) {
      // Previews first. A photograph added before previews existed has none and shows its full file.
      const thumbs = await client.storage.from(BUCKET).createSignedUrls(
        rows.map((r) => thumbPathOf(r.storage_path)),
        3600,
      );
      const next: Record<string, string> = {};
      const missing: PhotoRow[] = [];
      rows.forEach((row, i) => {
        const url = thumbs.data?.[i]?.signedUrl;
        if (url && !thumbs.data?.[i]?.error) next[row.id] = url;
        else missing.push(row);
      });
      if (missing.length) {
        const fulls = await client.storage.from(BUCKET).createSignedUrls(
          missing.map((r) => r.storage_path),
          3600,
        );
        fulls.data?.forEach((f, i) => {
          if (f.signedUrl) next[missing[i]!.id] = f.signedUrl;
        });
      }
      setUrls(next);
    } else {
      setUrls({});
    }
    const uid = (await client.auth.getUser()).data.user?.id;
    if (uid) {
      const listed = await client.storage.from(BUCKET).list(uid, { limit: 1000 });
      const bytes = (listed.data ?? []).reduce((sum, f) => sum + Number(f.metadata?.size ?? 0), 0);
      setUsage({ count: rows.length, limit: PHOTO_LIMIT, bytes });
    }
  }, [client]);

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

  React.useEffect(() => {
    if (!client || !pair) return;
    const wanted = pair.map((id) => photos.find((p) => p.id === id)).filter((p): p is PhotoRow => !!p);
    void client.storage
      .from(BUCKET)
      .createSignedUrls(
        wanted.map((p) => p.storage_path),
        3600,
      )
      .then(({ data }) => {
        const next: Record<string, string> = {};
        data?.forEach((f, i) => {
          if (f.signedUrl) next[wanted[i]!.id] = f.signedUrl;
        });
        setFullUrls(next);
      });
  }, [client, pair, photos]);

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

  const chooseFile = (file: File) =>
    guard(async () => {
      if (!consent) return;
      setSex(null);
      setPending(await decodeFile(file));
    });

  const closePrep = () => {
    if (pending) {
      pending.bitmap.close?.();
      URL.revokeObjectURL(pending.objectUrl);
    }
    setPending(null);
  };

  const addPhoto = (cropped: Blob, chosenSex: "male" | "female") =>
    guard(async () => {
      if (!client || !session || !consent) return;
      if (photos.length >= PHOTO_LIMIT)
        throw new Error(`You can keep up to ${PHOTO_LIMIT} photographs. Delete some to add more.`);
      const decoded = await decodeBlobImage(cropped, pending?.fileName);
      let full: Blob;
      let thumb: Blob;
      try {
        // Resized and re-encoded in the browser first: about 150 kB instead of several MB, plus a 480 px preview.
        ({ full, thumb } = await prepareUploadBlobs(decoded));
      } finally {
        decoded.bitmap.close?.();
        URL.revokeObjectURL(decoded.objectUrl);
      }
      const path = `${session.user.id}/${crypto.randomUUID()}.jpg`;
      const up = await client.storage.from(BUCKET).upload(path, full, { contentType: "image/jpeg" });
      if (up.error) throw up.error;
      const upThumb = await client.storage.from(BUCKET).upload(thumbPathOf(path), thumb, { contentType: "image/jpeg" });
      if (upThumb.error) {
        await client.storage.from(BUCKET).remove(filesOfPhoto(path));
        throw upThumb.error;
      }
      const ins = await client.from("photos").insert({ storage_path: path, sex: chosenSex, consent_given: true });
      if (ins.error) {
        await client.storage.from(BUCKET).remove(filesOfPhoto(path));
        throw ins.error;
      }
      setLastSex(chosenSex);
      closePrep();
    });

  /** Deletes the files first (picture and preview), then the rows; votes on a photograph go with it. */
  const removePhotos = (list: PhotoRow[]) =>
    guard(async () => {
      if (!client || list.length === 0) return;
      const gone = await client.storage.from(BUCKET).remove(list.flatMap((p) => filesOfPhoto(p.storage_path)));
      if (gone.error) throw gone.error;
      const del = await client
        .from("photos")
        .delete()
        .in(
          "id",
          list.map((p) => p.id),
        );
      if (del.error) throw del.error;
    });
  const removePhoto = (photo: PhotoRow) => removePhotos([photo]);

  const deleteMyVotes = () =>
    guard(async () => {
      if (!client || !session) return;
      const del = await client.from("comparisons").delete().eq("rater_id", session.user.id);
      if (del.error) throw del.error;
      setConfirmVotes(false);
    });

  const oldPhotos = React.useMemo(
    () => olderThan(photos, Number(cleanupDays), Date.now()),
    // `photos` changes whenever the list is reloaded, which is when the answer can change.
    [photos, cleanupDays],
  );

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
    urls[id] ? <img src={urls[id]} alt="" loading="lazy" className="h-40 w-full rounded-md object-cover" /> : null;
  const pairImg = (id: string) => {
    const url = fullUrls[id] ?? urls[id];
    return url ? <img src={url} alt="" className="h-64 w-full rounded-md object-cover" /> : null;
  };

  return (
    <Page width="form">
      <h1 className="sr-only">Rate faces</h1>
      {error && <Callout tone="bad">{error}</Callout>}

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
                {pairImg(id)}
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
        {usage && <p className="mb-2 text-sm text-faint">{describeUsage(usage)}</p>}
        <div className="flex max-w-sm flex-col gap-3">
          <Checkbox
            checked={consent}
            onChange={setConsent}
            label="This person agreed to have their photograph used for this."
            description="You can delete it any time; the photograph is private to your account."
          />
          <FileInput
            variant="drop"
            accept="image/jpeg,image/png,image/webp"
            disabled={!consent || busy || photos.length >= PHOTO_LIMIT}
            label="Choose photo"
            hint={consent ? "or drop it here" : "Confirm the consent above first"}
            onFiles={([file]) => void chooseFile(file)}
          />
        </div>
        <PhotoPrep
          open={pending !== null}
          image={pending}
          title="Add a photograph"
          confirmLabel="Add photo"
          requireFace
          sex={{ value: sex, onChange: setSex, required: true, suggested: lastSex }}
          onCancel={closePrep}
          onConfirm={({ blob }) => (sex ? addPhoto(blob, sex) : undefined)}
        />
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
          <PanelHeader title="Your photographs" subtitle="Photographs are stored resized, so they take little space." />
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
      {(photos.length > 0 || choices.length > 0) && (
        <Panel className="p-4">
          <PanelHeader title="Clean up" subtitle="Keeps your cloud space small. Deleting cannot be undone." />
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Photographs older than" htmlFor="rate-age">
                <Select id="rate-age" value={cleanupDays} onChange={(e) => setCleanupDays(e.target.value)}>
                  <option value="30">30 days</option>
                  <option value="90">90 days</option>
                  <option value="180">180 days</option>
                </Select>
              </Field>
              {confirmOld ? (
                <div className="flex items-center gap-2">
                  <span className="text-sm text-muted">Delete {oldPhotos.length} photographs and their votes?</span>
                  <Button
                    size="xs"
                    variant="danger"
                    disabled={busy}
                    onClick={() => {
                      setConfirmOld(false);
                      void removePhotos(oldPhotos);
                    }}
                  >
                    Yes, delete
                  </Button>
                  <Button size="xs" variant="ghost" onClick={() => setConfirmOld(false)}>
                    Cancel
                  </Button>
                </div>
              ) : (
                <Button
                  variant="secondary"
                  disabled={busy || oldPhotos.length === 0}
                  onClick={() => setConfirmOld(true)}
                >
                  Delete {oldPhotos.length} old
                </Button>
              )}
            </div>
            <div>
              {confirmVotes ? (
                <div className="flex items-center gap-2">
                  <span className="text-sm text-muted">Delete all {choices.length} of your votes?</span>
                  <Button size="xs" variant="danger" disabled={busy} onClick={() => void deleteMyVotes()}>
                    Yes, delete
                  </Button>
                  <Button size="xs" variant="ghost" onClick={() => setConfirmVotes(false)}>
                    Cancel
                  </Button>
                </div>
              ) : (
                <Button
                  variant="secondary"
                  disabled={busy || choices.length === 0}
                  onClick={() => setConfirmVotes(true)}
                >
                  Delete my votes
                </Button>
              )}
            </div>
          </div>
        </Panel>
      )}
    </Page>
  );
}
