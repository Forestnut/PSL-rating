import type { SupabaseClient } from "@supabase/supabase-js";
import type { MediaType, PostKind, SocialCommentRow, SocialPostRow } from "./types";

export const AVATARS_BUCKET = "avatars";
export const SOCIAL_MEDIA_BUCKET = "social-media";
export const AVATAR_MAX_BYTES = 307_200;
export const SOCIAL_MEDIA_MAX_BYTES = 8_388_608;
export const MAX_POST_BODY_LENGTH = 2000;
export const MAX_COMMENT_BODY_LENGTH = 1000;
export const MAX_HASHTAGS = 10;

const POST_SELECT =
  "id,author_id,kind,body,media_path,media_type,hashtags,like_count,comment_count,is_hidden,hidden_reason,created_at,updated_at";
const COMMENT_SELECT = "id,post_id,author_id,parent_id,body,is_hidden,hidden_reason,created_at";

export function normalizeHashtags(raw: readonly string[] | undefined): string[] {
  if (!raw || raw.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of raw) {
    const cleaned = tag
      .trim()
      .replace(/^#+/, "")
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, "");
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= MAX_HASHTAGS) break;
  }
  return out;
}

/**
 * Ensures uploaded media paths are scoped to the author's folder (`<uid>/...`)
 * matching the storage RLS policy and `social_posts` CHECK constraint.
 */
export function isValidAuthorMediaPath(path: string, authorId: string): boolean {
  const trimmed = path.trim();
  if (!trimmed || !authorId) return false;
  if (trimmed.includes("..") || trimmed.startsWith("/")) return false;
  const parts = trimmed.split("/");
  return parts.length >= 2 && parts[0] === authorId && parts.every((part) => part.length > 0);
}

export function getPublicSocialMediaUrl(client: SupabaseClient, mediaPath: string): string {
  return client.storage.from(SOCIAL_MEDIA_BUCKET).getPublicUrl(mediaPath).data.publicUrl;
}

export function getPublicAvatarUrl(client: SupabaseClient, avatarPath: string): string {
  return client.storage.from(AVATARS_BUCKET).getPublicUrl(avatarPath).data.publicUrl;
}

export interface ListPostsOptions {
  kind?: PostKind;
  authorId?: string;
  hashtag?: string;
  limit?: number;
  offset?: number;
}

export async function listSocialPosts(
  client: SupabaseClient,
  options: ListPostsOptions = {},
): Promise<SocialPostRow[]> {
  const limit = Math.min(Math.max(Math.round(options.limit ?? 20), 1), 50);
  const offset = Math.max(Math.round(options.offset ?? 0), 0);

  let query = client
    .from("social_posts")
    .select(POST_SELECT)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (options.kind) query = query.eq("kind", options.kind);
  if (options.authorId) query = query.eq("author_id", options.authorId);
  if (options.hashtag) {
    const [normalized] = normalizeHashtags([options.hashtag]);
    if (normalized) query = query.contains("hashtags", [normalized]);
  }

  const res = await query;
  if (res.error) throw res.error;
  return (res.data ?? []) as SocialPostRow[];
}

export interface CreatePostInput {
  authorId: string;
  kind?: PostKind;
  body?: string;
  mediaPath?: string | null;
  mediaType?: MediaType | null;
  hashtags?: readonly string[];
}

export async function createSocialPost(client: SupabaseClient, input: CreatePostInput): Promise<SocialPostRow> {
  const kind: PostKind = input.kind ?? "post";
  const body = (input.body ?? "").trim();
  const mediaPath = input.mediaPath?.trim() || null;
  const mediaType = input.mediaType ?? null;

  if (body.length > MAX_POST_BODY_LENGTH) {
    throw new Error(`Post body must be at most ${MAX_POST_BODY_LENGTH} characters.`);
  }
  if ((mediaPath === null) !== (mediaType === null)) {
    throw new Error("mediaPath and mediaType must both be provided or both omitted.");
  }
  if (mediaPath && !isValidAuthorMediaPath(mediaPath, input.authorId)) {
    throw new Error("Media path must be stored inside your own account folder.");
  }
  if (kind === "reel" && (mediaPath === null || mediaType !== "video")) {
    throw new Error("Reels require a video attachment.");
  }
  if (kind === "post" && !body && !mediaPath) {
    throw new Error("Posts require text or media.");
  }

  const res = await client
    .from("social_posts")
    .insert({
      author_id: input.authorId,
      kind,
      body,
      media_path: mediaPath,
      media_type: mediaType,
      hashtags: normalizeHashtags(input.hashtags),
    })
    .select(POST_SELECT)
    .single();

  if (res.error) throw res.error;
  return res.data as SocialPostRow;
}

export async function updateSocialPost(
  client: SupabaseClient,
  postId: string,
  patch: { body?: string; hashtags?: readonly string[] },
): Promise<SocialPostRow> {
  const payload: Record<string, unknown> = {};
  if (patch.body !== undefined) {
    const trimmed = patch.body.trim();
    if (trimmed.length > MAX_POST_BODY_LENGTH) {
      throw new Error(`Post body must be at most ${MAX_POST_BODY_LENGTH} characters.`);
    }
    payload.body = trimmed;
  }
  if (patch.hashtags !== undefined) {
    payload.hashtags = normalizeHashtags(patch.hashtags);
  }

  const res = await client.from("social_posts").update(payload).eq("id", postId).select(POST_SELECT).single();
  if (res.error) throw res.error;
  return res.data as SocialPostRow;
}

export async function deleteSocialPost(client: SupabaseClient, postId: string): Promise<void> {
  const res = await client.from("social_posts").delete().eq("id", postId);
  if (res.error) throw res.error;
}

export async function listPostComments(client: SupabaseClient, postId: string): Promise<SocialCommentRow[]> {
  const res = await client
    .from("social_comments")
    .select(COMMENT_SELECT)
    .eq("post_id", postId)
    .order("created_at", { ascending: true });

  if (res.error) throw res.error;
  return (res.data ?? []) as SocialCommentRow[];
}

export async function addPostComment(
  client: SupabaseClient,
  input: { postId: string; authorId: string; body: string; parentId?: string | null },
): Promise<SocialCommentRow> {
  const body = input.body.trim();
  if (!body || body.length > MAX_COMMENT_BODY_LENGTH) {
    throw new Error(`Comment must be between 1 and ${MAX_COMMENT_BODY_LENGTH} characters.`);
  }

  const res = await client
    .from("social_comments")
    .insert({
      post_id: input.postId,
      author_id: input.authorId,
      parent_id: input.parentId ?? null,
      body,
    })
    .select(COMMENT_SELECT)
    .single();

  if (res.error) throw res.error;
  return res.data as SocialCommentRow;
}

export async function deletePostComment(client: SupabaseClient, commentId: string): Promise<void> {
  const res = await client.from("social_comments").delete().eq("id", commentId);
  if (res.error) throw res.error;
}

export async function setPostLike(
  client: SupabaseClient,
  postId: string,
  userId: string,
  liked: boolean,
): Promise<void> {
  const res = liked
    ? await client.from("social_likes").insert({ post_id: postId, user_id: userId })
    : await client.from("social_likes").delete().eq("post_id", postId).eq("user_id", userId);
  if (res.error) throw res.error;
}

export async function setPostBookmark(
  client: SupabaseClient,
  postId: string,
  userId: string,
  bookmarked: boolean,
): Promise<void> {
  const res = bookmarked
    ? await client.from("social_bookmarks").insert({ post_id: postId, user_id: userId })
    : await client.from("social_bookmarks").delete().eq("post_id", postId).eq("user_id", userId);
  if (res.error) throw res.error;
}

export async function setFollowUser(
  client: SupabaseClient,
  followerId: string,
  followeeId: string,
  following: boolean,
): Promise<void> {
  if (!followerId || !followeeId || followerId === followeeId) {
    throw new Error("You cannot follow yourself.");
  }
  const res = following
    ? await client.from("user_follows").insert({ follower_id: followerId, followee_id: followeeId })
    : await client.from("user_follows").delete().eq("follower_id", followerId).eq("followee_id", followeeId);
  if (res.error) throw res.error;
}
