import type { SupabaseClient } from "@supabase/supabase-js";
import type { ForumCategory, ForumReplyRow, ForumThreadRow, ForumVoteTarget, ForumVoteValue } from "./types";

export const MAX_THREAD_TITLE_LENGTH = 140;
export const MAX_THREAD_BODY_LENGTH = 5000;
export const MAX_REPLY_BODY_LENGTH = 3000;
export const MAX_THREAD_TAGS = 6;

const THREAD_SELECT =
  "id,author_id,title,body,category,tags,is_solved,solution_reply_id,is_locked,is_pinned,is_hidden,hidden_reason,reply_count,vote_score,created_at,updated_at";
const REPLY_SELECT = "id,thread_id,author_id,body,is_hidden,hidden_reason,vote_score,created_at";

function normalizeTags(raw: readonly string[] | undefined): string[] {
  if (!raw || raw.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of raw) {
    const cleaned = tag.trim().toLowerCase();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= MAX_THREAD_TAGS) break;
  }
  return out;
}

export async function listForumThreads(
  client: SupabaseClient,
  options: { category?: ForumCategory; limit?: number; offset?: number } = {},
): Promise<ForumThreadRow[]> {
  const limit = Math.min(Math.max(Math.round(options.limit ?? 25), 1), 50);
  const offset = Math.max(Math.round(options.offset ?? 0), 0);

  let query = client
    .from("forum_threads")
    .select(THREAD_SELECT)
    .order("is_pinned", { ascending: false })
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (options.category) query = query.eq("category", options.category);

  const res = await query;
  if (res.error) throw res.error;
  return (res.data ?? []) as ForumThreadRow[];
}

export async function createForumThread(
  client: SupabaseClient,
  input: {
    authorId: string;
    title: string;
    body: string;
    category?: ForumCategory;
    tags?: readonly string[];
  },
): Promise<ForumThreadRow> {
  const title = input.title.trim();
  const body = input.body.trim();
  if (title.length < 3 || title.length > MAX_THREAD_TITLE_LENGTH) {
    throw new Error(`Thread title must be between 3 and ${MAX_THREAD_TITLE_LENGTH} characters.`);
  }
  if (body.length < 1 || body.length > MAX_THREAD_BODY_LENGTH) {
    throw new Error(`Thread body must be between 1 and ${MAX_THREAD_BODY_LENGTH} characters.`);
  }

  const res = await client
    .from("forum_threads")
    .insert({
      author_id: input.authorId,
      title,
      body,
      category: input.category ?? "general",
      tags: normalizeTags(input.tags),
    })
    .select(THREAD_SELECT)
    .single();

  if (res.error) throw res.error;
  return res.data as ForumThreadRow;
}

export async function listForumReplies(client: SupabaseClient, threadId: string): Promise<ForumReplyRow[]> {
  const res = await client
    .from("forum_replies")
    .select(REPLY_SELECT)
    .eq("thread_id", threadId)
    .order("created_at", { ascending: true });

  if (res.error) throw res.error;
  return (res.data ?? []) as ForumReplyRow[];
}

export async function addForumReply(
  client: SupabaseClient,
  input: { threadId: string; authorId: string; body: string },
): Promise<ForumReplyRow> {
  const body = input.body.trim();
  if (body.length < 1 || body.length > MAX_REPLY_BODY_LENGTH) {
    throw new Error(`Reply must be between 1 and ${MAX_REPLY_BODY_LENGTH} characters.`);
  }

  const res = await client
    .from("forum_replies")
    .insert({
      thread_id: input.threadId,
      author_id: input.authorId,
      body,
    })
    .select(REPLY_SELECT)
    .single();

  if (res.error) throw res.error;
  return res.data as ForumReplyRow;
}

export async function voteForumTarget(
  client: SupabaseClient,
  input: { userId: string; targetType: ForumVoteTarget; targetId: string; value: ForumVoteValue | 0 },
): Promise<void> {
  const delRes = await client
    .from("forum_votes")
    .delete()
    .eq("user_id", input.userId)
    .eq("target_type", input.targetType)
    .eq("target_id", input.targetId);
  if (delRes.error) throw delRes.error;

  if (input.value === 0) return;

  const insRes = await client.from("forum_votes").insert({
    user_id: input.userId,
    target_type: input.targetType,
    target_id: input.targetId,
    value: input.value,
  });
  if (insRes.error) throw insRes.error;
}

export async function markForumSolution(
  client: SupabaseClient,
  threadId: string,
  replyId: string | null,
): Promise<void> {
  const res = await client.rpc("mark_forum_solution", {
    p_thread_id: threadId,
    p_reply_id: replyId,
  });
  if (res.error) throw res.error;
}
