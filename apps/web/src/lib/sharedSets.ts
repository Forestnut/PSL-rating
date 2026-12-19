import type { SupabaseClient } from "@supabase/supabase-js";
import { fitBradleyTerry, type Comparison } from "@facelab/domain/scoring/bradley-terry";
import { thumbPathOf } from "./cloudPhotos";
import { buildInvitePath, buildInviteUrl, normalizeInviteToken, previewRatingSetInvite } from "./social/invites";

export { buildInvitePath, buildInviteUrl, previewRatingSetInvite };

export type PhotoSex = "male" | "female";
export type SharedSetLocale = "en" | "pl";

export const PHOTOS_BUCKET = "photos";
export const INVITE_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const DEFAULT_INVITE_LENGTH = 8;
export const DEFAULT_INVITE_DAYS = 7;
export const DEFAULT_INVITE_MAX_USES = 10;

export interface RatingSetRow {
  id: string;
  owner_id: string;
  name: string;
  created_at: string;
}

export interface RatingSetMemberRow {
  set_id: string;
  user_id: string;
  joined_at: string;
}

export interface RatingSetInviteRow {
  code: string;
  set_id: string;
  created_by: string;
  expires_at: string;
  max_uses: number;
  uses: number;
  created_at: string;
}

export interface SetPhotoRow {
  set_id: string;
  photo_id: string;
  added_by: string;
  consent_to_set: boolean;
  consent_at: string;
}

export interface SharedPhotoRow {
  id: string;
  owner_id: string;
  sex: PhotoSex;
  storage_path: string;
  created_at: string;
}

export interface GroupComparisonRow {
  id: string;
  rater_id: string;
  winner_id: string;
  loser_id: string;
  set_id: string | null;
  created_at: string;
}

export interface GroupSummary {
  set: RatingSetRow;
  memberCount: number;
  isOwner: boolean;
}

export interface GroupPhotoEntry extends SharedPhotoRow {
  set_id: string;
  photo_id: string;
  added_by: string;
  consent_to_set: boolean;
  consent_at: string;
}

export interface GroupDetails {
  set: RatingSetRow;
  members: RatingSetMemberRow[];
  invites: RatingSetInviteRow[];
  photos: GroupPhotoEntry[];
  myPhotos: SharedPhotoRow[];
  comparisons: GroupComparisonRow[];
  urls: Record<string, string>;
  isOwner: boolean;
}

export interface GroupRankingEntry {
  photoId: string;
  sex: PhotoSex;
  strength: number;
  wins: number;
  losses: number;
  comparisons: number;
  rank: number;
  photo?: SharedPhotoRow;
}

export interface SharedSetErrorLike {
  code?: string;
  message?: string;
  details?: string;
  hint?: string;
  status?: number;
}

const SCHEMA_MISSING_CODES = new Set(["42P01", "42883", "PGRST205", "PGRST202"]);

/**
 * Detects Postgres or PostgREST errors indicating `20261206000000_shared_sets.sql` has not been applied yet.
 */
export function isSharedSetsSchemaMissing(error: SharedSetErrorLike | null | undefined): boolean {
  if (!error) return false;
  const code = (error.code ?? "").trim().toUpperCase();
  if (SCHEMA_MISSING_CODES.has(code)) return true;

  const text = `${error.message ?? ""} ${error.details ?? ""} ${error.hint ?? ""}`.toLowerCase();
  if (!text.trim()) return false;

  if (text.includes("does not exist")) return true;
  if (text.includes("could not find the table") || text.includes("could not find the function")) return true;
  if (text.includes("undefined table") || text.includes("undefined function")) return true;
  if (text.includes("relation") && !text.includes("violates")) {
    return (
      text.includes("missing") ||
      text.includes("not found") ||
      text.includes("unknown") ||
      text.includes("schema cache")
    );
  }
  return false;
}

export function normalizeInviteCode(raw: string): string {
  return normalizeInviteToken(raw);
}

export function generateInviteCode(length = DEFAULT_INVITE_LENGTH): string {
  const size = Math.max(1, Math.floor(length));
  const chars = INVITE_CODE_ALPHABET;
  const cryptoObj = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;

  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    const bytes = new Uint8Array(size);
    cryptoObj.getRandomValues(bytes);
    let out = "";
    for (let i = 0; i < size; i += 1) {
      out += chars[bytes[i]! % chars.length];
    }
    return out;
  }

  let out = "";
  for (let i = 0; i < size; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function createInviteExpiresAt(days = DEFAULT_INVITE_DAYS, now = Date.now()): string {
  const safeDays = Number.isFinite(days) && days > 0 ? days : DEFAULT_INVITE_DAYS;
  return new Date(now + safeDays * 24 * 60 * 60 * 1000).toISOString();
}

export function describeSharedSetError(
  error: SharedSetErrorLike | null | undefined,
  locale: SharedSetLocale = "en",
): string {
  if (!error) return "";
  const pl = locale === "pl";
  const code = (error.code ?? "").trim().toUpperCase();
  const text = `${error.message ?? ""} ${error.details ?? ""}`.toLowerCase();

  if (isSharedSetsSchemaMissing(error)) {
    return pl
      ? "Grup znajomych wymaga jeszcze jednorazowej migracji bazy danych (20261206000000_shared_sets.sql)."
      : "Friend Groups requires the shared-sets database migration (20261206000000_shared_sets.sql) to be applied first.";
  }

  if (
    code === "P0002" ||
    text.includes("invalid_or_expired_code") ||
    text.includes("invalid or expired") ||
    text.includes("invite is invalid")
  ) {
    return pl
      ? "Ten kod zaproszenia jest nieprawidłowy, wygasł lub wykorzystał limit użyć."
      : "This invite code is invalid, expired, or has reached its maximum uses.";
  }

  if (
    text.includes("set_full") ||
    text.includes("set is full") ||
    text.includes("group is full") ||
    text.includes("max_uses")
  ) {
    return pl
      ? "Ta grupa znajomych osiągnęła maksymalną liczbę członków."
      : "This friend group has reached its member limit.";
  }

  if (
    code === "23505" ||
    text.includes("duplicate") ||
    text.includes("already a member") ||
    text.includes("already exists")
  ) {
    if (text.includes("set_photos")) {
      return pl ? "To zdjęcie jest już udostępnione w tej grupie." : "This photo is already shared in this group.";
    }
    return pl ? "Należysz już do tej grupy." : "You are already a member of this group.";
  }

  if (text.includes("consent_to_set") || text.includes("consent_required") || text.includes("consent")) {
    return pl
      ? "Zaznacz wyraźną zgodę na udostępnienie tego zdjęcia członkom grupy."
      : "Confirm explicit consent to show this photo to members of this group.";
  }

  if (code === "28000" || text.includes("sign in first") || text.includes("not signed in")) {
    return pl
      ? "Zaloguj się na swoje konto w chmurze, aby korzystać z Grup znajomych."
      : "Sign in to your cloud account to use Friend Groups.";
  }

  if (
    text.includes("rating_sets_name_check") ||
    text.includes("between 1 and 80") ||
    text.includes("group_name_length")
  ) {
    return pl ? "Nazwa grupy musi mieć od 1 do 80 znaków." : "Group name must be between 1 and 80 characters.";
  }

  if (code === "42501" || text.includes("row-level security") || text.includes("permission denied")) {
    if (text.includes("comparisons")) {
      return pl
        ? "Możesz głosować tylko na pary zdjęć innych członków tej grupy."
        : "You can only vote on pairs of group photos shared by other members.";
    }
    if (text.includes("photos")) {
      return pl
        ? "Udostępnianie zdjęć wymaga aktywnego konta i potwierdzenia pełnoletności (18+)."
        : "Sharing photos requires an active account with confirmed 18+ attestation.";
    }
    return pl
      ? "Nie masz uprawnień do wykonania tej operacji w grupie."
      : "You do not have permission for this group action.";
  }

  if (text.includes("owner_cannot_leave")) {
    return pl
      ? "Założyciel nie może opuścić własnej grupy — możesz ją usunąć."
      : "Group owners cannot leave their own group — delete the group instead.";
  }

  if (
    text.includes("failed to fetch") ||
    text.includes("networkerror") ||
    text.includes("network request failed") ||
    text.includes("load failed")
  ) {
    return pl
      ? "Nie można połączyć się z serwerem. Sprawdź internet i spróbuj ponownie."
      : "Cannot reach the server. Check your connection and try again.";
  }

  const raw = error.message?.trim();
  if (raw) return raw;
  return pl ? "Coś poszło nie tak. Spróbuj ponownie." : "Something went wrong. Try again.";
}

type ComparisonInput = Comparison | { winner_id: string; loser_id: string };

const toDomainComparison = (c: ComparisonInput): Comparison =>
  "winner" in c ? { winner: c.winner, loser: c.loser } : { winner: c.winner_id, loser: c.loser_id };

/**
 * Computes Bradley–Terry rankings separately for female and male photographs in a shared group.
 */
export function rankSetPhotos<T extends { id: string; sex: PhotoSex }>(
  photos: readonly T[],
  comparisons: readonly ComparisonInput[],
): GroupRankingEntry[] {
  const normalized = comparisons.map(toDomainComparison).filter((c) => c.winner !== c.loser);
  const out: GroupRankingEntry[] = [];

  for (const sex of ["female", "male"] as const) {
    const groupPhotos = photos.filter((photo) => photo.sex === sex);
    if (groupPhotos.length === 0) continue;

    const photoById = new Map(groupPhotos.map((photo) => [photo.id, photo] as const));
    const sexComparisons = normalized.filter((c) => photoById.has(c.winner) && photoById.has(c.loser));
    if (sexComparisons.length === 0) continue;

    const { strength } = fitBradleyTerry(sexComparisons);
    const wins = new Map<string, number>();
    const losses = new Map<string, number>();

    for (const c of sexComparisons) {
      wins.set(c.winner, (wins.get(c.winner) ?? 0) + 1);
      losses.set(c.loser, (losses.get(c.loser) ?? 0) + 1);
    }

    const ranked = groupPhotos
      .filter((photo) => Object.prototype.hasOwnProperty.call(strength, photo.id))
      .map((photo) => {
        const w = wins.get(photo.id) ?? 0;
        const l = losses.get(photo.id) ?? 0;
        const maybePhoto = photo as unknown as Partial<SharedPhotoRow>;
        const sharedPhoto: SharedPhotoRow | undefined =
          typeof maybePhoto.storage_path === "string" && typeof maybePhoto.owner_id === "string"
            ? {
                id: photo.id,
                owner_id: maybePhoto.owner_id,
                sex: photo.sex,
                storage_path: maybePhoto.storage_path,
                created_at: typeof maybePhoto.created_at === "string" ? maybePhoto.created_at : "",
              }
            : undefined;

        return {
          photoId: photo.id,
          sex,
          strength: strength[photo.id]!,
          wins: w,
          losses: l,
          comparisons: w + l,
          rank: 0,
          ...(sharedPhoto ? { photo: sharedPhoto } : {}),
        };
      })
      .sort((a, b) => b.strength - a.strength || b.wins - a.wins || a.photoId.localeCompare(b.photoId));

    ranked.forEach((entry, idx) => {
      entry.rank = idx + 1;
      out.push(entry);
    });
  }

  return out;
}

function toSharedError(error: unknown): SharedSetErrorLike {
  if (error && typeof error === "object") {
    return error as SharedSetErrorLike;
  }
  return { message: typeof error === "string" ? error : String(error) };
}

async function resolveUserId(client: SupabaseClient, userId?: string): Promise<string | null> {
  if (userId) return userId;
  const res = await client.auth.getUser();
  if (res.error) throw res.error;
  return res.data.user?.id ?? null;
}

function canUseObjectUrls(): boolean {
  return (
    typeof URL !== "undefined" && typeof URL.createObjectURL === "function" && typeof URL.revokeObjectURL === "function"
  );
}

/**
 * Private `photos` bucket paths are always `<owner_id>/<filename>` with no traversal segments.
 * Photos are fetched strictly via RLS-checked `storage.download()` — never via public or signed URLs.
 */
export function isValidPrivatePhotoPath(path: string): boolean {
  const trimmed = path.trim();
  if (!trimmed || trimmed.startsWith("/") || trimmed.includes("..")) return false;
  const parts = trimmed.split("/");
  return parts.length >= 2 && parts.every((part) => part.length > 0);
}

async function downloadObjectUrl(client: SupabaseClient, path: string): Promise<string | null> {
  if (!canUseObjectUrls() || !isValidPrivatePhotoPath(path)) return null;
  const res = await client.storage.from(PHOTOS_BUCKET).download(path);
  if (res.error || !res.data) return null;
  return URL.createObjectURL(res.data);
}

export function releaseObjectUrl(url: string | null | undefined): void {
  if (!url || typeof URL === "undefined" || typeof URL.revokeObjectURL !== "function") return;
  if (url.startsWith("blob:")) {
    URL.revokeObjectURL(url);
  }
}

export function revokeObjectUrls(urls: Record<string, string> | null | undefined): void {
  if (!urls) return;
  for (const url of Object.values(urls)) {
    releaseObjectUrl(url);
  }
}

export async function signThumbUrls(
  client: SupabaseClient,
  rows: readonly Pick<SharedPhotoRow, "id" | "storage_path">[],
): Promise<Record<string, string>> {
  if (rows.length === 0 || !canUseObjectUrls()) return {};
  const uniqueRows = [...new Map(rows.map((row) => [row.id, row] as const)).values()];
  const entries = await Promise.all(
    uniqueRows.map(async (row) => {
      const thumbUrl = await downloadObjectUrl(client, thumbPathOf(row.storage_path));
      if (thumbUrl) return [row.id, thumbUrl] as const;
      const fullUrl = await downloadObjectUrl(client, row.storage_path);
      return fullUrl ? ([row.id, fullUrl] as const) : null;
    }),
  );

  const next: Record<string, string> = {};
  for (const entry of entries) {
    if (entry) next[entry[0]] = entry[1];
  }
  return next;
}

export async function loadFullPhotoUrls(
  client: SupabaseClient,
  rows: readonly Pick<SharedPhotoRow, "id" | "storage_path">[],
): Promise<Record<string, string>> {
  if (rows.length === 0 || !canUseObjectUrls()) return {};
  const uniqueRows = [...new Map(rows.map((row) => [row.id, row] as const)).values()];
  const entries = await Promise.all(
    uniqueRows.map(async (row) => {
      const fullUrl = await downloadObjectUrl(client, row.storage_path);
      return fullUrl ? ([row.id, fullUrl] as const) : null;
    }),
  );

  const next: Record<string, string> = {};
  for (const entry of entries) {
    if (entry) next[entry[0]] = entry[1];
  }
  return next;
}

export async function listMyGroups(client: SupabaseClient, userId?: string): Promise<GroupSummary[]> {
  const uid = await resolveUserId(client, userId);
  if (!uid) return [];

  const setsRes = await client
    .from("rating_sets")
    .select("id,owner_id,name,created_at")
    .order("created_at", { ascending: false });
  if (setsRes.error) throw setsRes.error;

  const sets = (setsRes.data ?? []) as RatingSetRow[];
  if (sets.length === 0) return [];

  const membersRes = await client
    .from("rating_set_members")
    .select("set_id,user_id")
    .in(
      "set_id",
      sets.map((s) => s.id),
    );
  if (membersRes.error) throw membersRes.error;

  const counts = new Map<string, number>();
  for (const row of (membersRes.data ?? []) as Pick<RatingSetMemberRow, "set_id" | "user_id">[]) {
    counts.set(row.set_id, (counts.get(row.set_id) ?? 0) + 1);
  }

  return sets.map((set) => ({
    set,
    memberCount: Math.max(1, counts.get(set.id) ?? 1),
    isOwner: set.owner_id === uid,
  }));
}

export async function createGroup(client: SupabaseClient, name: string): Promise<RatingSetRow> {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > 80) {
    throw new Error("group_name_length");
  }
  const res = await client.from("rating_sets").insert({ name: trimmed }).select("id,owner_id,name,created_at").single();
  if (res.error) throw res.error;
  return res.data as RatingSetRow;
}

export async function createGroupInvite(
  client: SupabaseClient,
  setId: string,
  options?: { days?: number; maxUses?: number },
): Promise<RatingSetInviteRow> {
  const code = generateInviteCode(DEFAULT_INVITE_LENGTH);
  const expires_at = createInviteExpiresAt(options?.days ?? DEFAULT_INVITE_DAYS);
  const max_uses = Math.min(50, Math.max(1, Math.round(options?.maxUses ?? DEFAULT_INVITE_MAX_USES)));

  const res = await client
    .from("rating_set_invites")
    .insert({ set_id: setId, code, expires_at, max_uses })
    .select("code,set_id,created_by,expires_at,max_uses,uses,created_at")
    .single();
  if (res.error) throw res.error;
  return res.data as RatingSetInviteRow;
}

export async function revokeGroupInvite(client: SupabaseClient, code: string): Promise<void> {
  const res = await client.from("rating_set_invites").delete().eq("code", code);
  if (res.error) throw res.error;
}

export async function joinGroupByCode(client: SupabaseClient, rawCode: string): Promise<string> {
  const code = normalizeInviteCode(rawCode);
  if (!code) {
    throw new Error("invalid_or_expired_code");
  }
  const res = await client.rpc("join_rating_set", { p_code: code });
  if (res.error) throw res.error;
  return String(res.data);
}

export async function loadGroupDetails(client: SupabaseClient, setId: string, userId: string): Promise<GroupDetails> {
  const [setRes, membersRes, setPhotosRes, photosRes, comparisonsRes] = await Promise.all([
    client.from("rating_sets").select("id,owner_id,name,created_at").eq("id", setId).single(),
    client.from("rating_set_members").select("set_id,user_id,joined_at").eq("set_id", setId).order("joined_at"),
    client
      .from("set_photos")
      .select("set_id,photo_id,added_by,consent_to_set,consent_at")
      .eq("set_id", setId)
      .order("consent_at"),
    client.from("photos").select("id,owner_id,sex,storage_path,created_at").order("created_at"),
    client
      .from("comparisons")
      .select("id,rater_id,winner_id,loser_id,set_id,created_at")
      .eq("set_id", setId)
      .order("created_at"),
  ]);

  const firstError = setRes.error ?? membersRes.error ?? setPhotosRes.error ?? photosRes.error ?? comparisonsRes.error;
  if (firstError) throw firstError;

  const set = setRes.data as RatingSetRow;
  const isOwner = set.owner_id === userId;
  let invites: RatingSetInviteRow[] = [];
  if (isOwner) {
    const invRes = await client
      .from("rating_set_invites")
      .select("code,set_id,created_by,expires_at,max_uses,uses,created_at")
      .eq("set_id", setId)
      .order("created_at", { ascending: false });
    if (invRes.error) throw invRes.error;
    invites = (invRes.data ?? []) as RatingSetInviteRow[];
  }

  const allVisiblePhotos = (photosRes.data ?? []) as SharedPhotoRow[];
  const photoById = new Map(allVisiblePhotos.map((p) => [p.id, p] as const));
  const myPhotos = allVisiblePhotos.filter((p) => p.owner_id === userId);
  const setPhotos = (setPhotosRes.data ?? []) as SetPhotoRow[];

  const photos: GroupPhotoEntry[] = setPhotos
    .map((sp) => {
      const photo = photoById.get(sp.photo_id);
      if (!photo) return null;
      return {
        ...photo,
        ...sp,
      };
    })
    .filter((item): item is GroupPhotoEntry => item !== null);

  const urls = await signThumbUrls(client, [...photos, ...myPhotos]);

  return {
    set,
    members: (membersRes.data ?? []) as RatingSetMemberRow[],
    invites,
    photos,
    myPhotos,
    comparisons: (comparisonsRes.data ?? []) as GroupComparisonRow[],
    urls,
    isOwner,
  };
}

export async function sharePhotoToGroup(
  client: SupabaseClient,
  params: { setId: string; photoId: string; consentToSet: boolean },
): Promise<SetPhotoRow> {
  if (!params.consentToSet) {
    throw new Error("consent_required");
  }
  const res = await client
    .from("set_photos")
    .insert({
      set_id: params.setId,
      photo_id: params.photoId,
      consent_to_set: true,
    })
    .select("set_id,photo_id,added_by,consent_to_set,consent_at")
    .single();
  if (res.error) throw res.error;
  return res.data as SetPhotoRow;
}

export async function unsharePhotoFromGroup(client: SupabaseClient, setId: string, photoId: string): Promise<void> {
  const res = await client.from("set_photos").delete().eq("set_id", setId).eq("photo_id", photoId);
  if (res.error) throw res.error;
}

export async function castGroupVote(
  client: SupabaseClient,
  params: { setId: string; winnerId: string; loserId: string },
): Promise<GroupComparisonRow> {
  if (!params.winnerId || !params.loserId || params.winnerId === params.loserId) {
    throw new Error("Cannot compare a photo with itself.");
  }
  const res = await client
    .from("comparisons")
    .insert({
      set_id: params.setId,
      winner_id: params.winnerId,
      loser_id: params.loserId,
    })
    .select("id,rater_id,winner_id,loser_id,set_id,created_at")
    .single();
  if (res.error) throw res.error;
  return res.data as GroupComparisonRow;
}

export async function leaveGroup(client: SupabaseClient, setId: string, userId: string): Promise<void> {
  const res = await client
    .from("rating_set_members")
    .delete()
    .eq("set_id", setId)
    .eq("user_id", userId)
    .select("set_id");
  if (res.error) throw res.error;
  if (!res.data || res.data.length === 0) {
    throw new Error("owner_cannot_leave");
  }
}

export async function deleteGroup(client: SupabaseClient, setId: string): Promise<void> {
  const res = await client.from("rating_sets").delete().eq("id", setId);
  if (res.error) throw res.error;
}

export { toSharedError };
