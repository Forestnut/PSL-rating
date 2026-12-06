/**
 * Shared rating sets (supabase/migrations/20261206000000_shared_sets.sql): several accounts vote on
 * the same photographs. Every function takes the client, throws on a database error and returns plain
 * data, so the screen decides how to show a problem. Row level security does the real work; the
 * checks here only keep a person from sending what the database would refuse anyway.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export interface RatingSet {
  id: string;
  name: string;
  ownerId: string;
}

export interface SetPhoto {
  id: string;
  sex: "male" | "female";
  storagePath: string;
  ownerId: string;
}

export interface SetVote {
  winner: string;
  loser: string;
  raterId: string;
}

export interface Invite {
  code: string;
  expiresAt: string;
  maxUses: number;
  uses: number;
}

interface DbError {
  message: string;
  code?: string;
}

/** True when the database has no shared-set tables yet, that is, the migration has not been applied. */
export const isSetsSchemaMissing = (error: DbError | null | undefined): boolean => {
  if (!error) return false;
  return (
    error.code === "PGRST205" ||
    error.code === "42P01" ||
    /rating_sets|schema cache|does not exist/i.test(error.message)
  );
};

/** Database errors in words a person can act on. */
export const describeSetsError = (error: DbError): string => {
  if (isSetsSchemaMissing(error)) return "Shared sets are not switched on for this project yet.";
  if (error.code === "P0002" || /invite is invalid or expired/i.test(error.message))
    return "That invite code is not valid, has expired or has been used up. Ask for a new one.";
  if (error.code === "28000" || /sign in first/i.test(error.message)) return "Sign in first.";
  if (error.code === "42501" || /row-level security|permission denied/i.test(error.message))
    return "The database refused that. You can only vote on faces of other people in the set, and only in sets you belong to.";
  if (error.code === "23505") return "That is already done.";
  return error.message;
};

const fail = (error: DbError | null): void => {
  if (error) throw Object.assign(new Error(describeSetsError(error)), { schemaMissing: isSetsSchemaMissing(error) });
};

export const listSets = async (client: SupabaseClient): Promise<RatingSet[]> => {
  const { data, error } = await client.from("rating_sets").select("id,name,owner_id").order("created_at");
  fail(error);
  return (data ?? []).map((row) => ({
    id: row.id as string,
    name: row.name as string,
    ownerId: row.owner_id as string,
  }));
};

export const createSet = async (client: SupabaseClient, name: string): Promise<string> => {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Give the set a name.");
  const { data, error } = await client
    .from("rating_sets")
    .insert({ name: trimmed.slice(0, 80) })
    .select("id")
    .single();
  fail(error);
  return data!.id as string;
};

export const deleteSet = async (client: SupabaseClient, setId: string): Promise<void> => {
  fail((await client.from("rating_sets").delete().eq("id", setId)).error);
};

export const joinSet = async (client: SupabaseClient, code: string): Promise<string> => {
  const trimmed = code.trim();
  if (!trimmed) throw new Error("Paste the invite code first.");
  const { data, error } = await client.rpc("join_rating_set", { p_code: trimmed });
  fail(error);
  return data as string;
};

/** Leaving also takes this person's photographs out of the set (a database trigger). */
export const leaveSet = async (client: SupabaseClient, setId: string, userId: string): Promise<void> => {
  fail((await client.from("rating_set_members").delete().eq("set_id", setId).eq("user_id", userId)).error);
};

export const countMembers = async (client: SupabaseClient, setId: string): Promise<number> => {
  const { count, error } = await client
    .from("rating_set_members")
    .select("user_id", { count: "exact", head: true })
    .eq("set_id", setId);
  fail(error);
  return count ?? 0;
};

export const createInvite = async (client: SupabaseClient, setId: string): Promise<Invite> => {
  const { data, error } = await client
    .from("rating_set_invites")
    .insert({ set_id: setId })
    .select("code,expires_at,max_uses,uses")
    .single();
  fail(error);
  return { code: data!.code, expiresAt: data!.expires_at, maxUses: data!.max_uses, uses: data!.uses };
};

/** Photographs shown in a set, with their owners, and the ids of the ones that are this person's own. */
export const listSetPhotos = async (client: SupabaseClient, setId: string): Promise<SetPhoto[]> => {
  const shown = await client.from("set_photos").select("photo_id").eq("set_id", setId);
  fail(shown.error);
  const ids = (shown.data ?? []).map((row) => row.photo_id as string);
  if (ids.length === 0) return [];
  const photos = await client.from("photos").select("id,sex,storage_path,owner_id").in("id", ids).order("created_at");
  fail(photos.error);
  return (photos.data ?? []).map((row) => ({
    id: row.id as string,
    sex: row.sex as "male" | "female",
    storagePath: row.storage_path as string,
    ownerId: row.owner_id as string,
  }));
};

/** Showing a photograph in a set is the owner's consent to show that face to this set's members. */
export const addPhotoToSet = async (client: SupabaseClient, setId: string, photoId: string): Promise<void> => {
  fail((await client.from("set_photos").insert({ set_id: setId, photo_id: photoId, consent_to_set: true })).error);
};

export const removePhotoFromSet = async (client: SupabaseClient, setId: string, photoId: string): Promise<void> => {
  fail((await client.from("set_photos").delete().eq("set_id", setId).eq("photo_id", photoId)).error);
};

export const listSetVotes = async (client: SupabaseClient, setId: string): Promise<SetVote[]> => {
  const { data, error } = await client.from("comparisons").select("winner_id,loser_id,rater_id").eq("set_id", setId);
  fail(error);
  return (data ?? []).map((row) => ({
    winner: row.winner_id as string,
    loser: row.loser_id as string,
    raterId: row.rater_id as string,
  }));
};

export const voteInSet = async (
  client: SupabaseClient,
  setId: string,
  winner: string,
  loser: string,
): Promise<void> => {
  fail((await client.from("comparisons").insert({ set_id: setId, winner_id: winner, loser_id: loser })).error);
};
