import * as React from "react";
import { Link, useParams } from "react-router";
import { ArrowLeft, CornerDownRight, Flag, MessageSquare, Send, Trash2 } from "lucide-react";
import { Page } from "@/components/layout/Page";
import { PostCard } from "@/components/social/PostCard";
import { ReportModal } from "@/components/social/ReportModal";
import { Button } from "@/components/ui/Button";
import { Textarea } from "@/components/ui/Controls";
import { Callout, EmptyState, Panel } from "@/components/ui/Surfaces";
import { pickLocale, useLocale, useLocaleStore } from "@/lib/i18n";
import { describeSocialError, isSocialSchemaMissing } from "@/lib/social/errors";
import {
  MAX_COMMENT_BODY_LENGTH,
  addPostComment,
  deletePostComment,
  getPublicSocialMediaUrl,
  listPostComments,
  setFollowUser,
  setPostBookmark,
  setPostLike,
} from "@/lib/social/feed";
import { fileModerationReport } from "@/lib/social/moderation";
import {
  LOCAL_USER_ID,
  addSandboxComment,
  createSeedSocialSandbox,
  deleteSandboxComment,
  fileSandboxReport,
  hydrateCloudPost,
  readSocialSandbox,
  toggleSandboxBookmark,
  toggleSandboxFollow,
  toggleSandboxLike,
  writeSocialSandbox,
  type SandboxComment,
  type SandboxPost,
  type SocialSandboxState,
} from "@/lib/social/sandbox";
import type { PublicProfileSummary, ReportReason, ReportTargetType, SocialPostRow } from "@/lib/social/types";
import { supabase } from "@/lib/supabase";
import { useAppCapabilities, useAuthStore } from "@/store/auth";

export interface PostDetailPageProps {
  postIdOverride?: string;
}

export default function PostDetailPage({ postIdOverride }: PostDetailPageProps = {}) {
  const params = useParams();
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });

  const postId = postIdOverride ?? params.postId ?? "";
  const capabilities = useAppCapabilities();
  const user = useAuthStore((s) => s.user);

  const [sandbox, setSandbox] = React.useState<SocialSandboxState>(() => createSeedSocialSandbox());
  const [cloudPost, setCloudPost] = React.useState<SandboxPost | null>(null);
  const [cloudComments, setCloudComments] = React.useState<SandboxComment[]>([]);
  const [cloudLiked, setCloudLiked] = React.useState(false);
  const [cloudBookmarked, setCloudBookmarked] = React.useState(false);
  const [cloudFollowing, setCloudFollowing] = React.useState(false);
  const [usingCloud, setUsingCloud] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);

  const [commentBody, setCommentBody] = React.useState("");
  const [replyToId, setReplyToId] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [reportTarget, setReportTarget] = React.useState<{ type: ReportTargetType; id: string } | null>(null);

  React.useEffect(() => {
    useLocaleStore.getState().hydrate();
    setSandbox(readSocialSandbox());
  }, []);

  const loadCloudPost = React.useCallback(async () => {
    const client = capabilities.readSocial ? supabase() : null;
    if (!client || !postId || postId.startsWith("seed-") || postId.startsWith("local-")) {
      setUsingCloud(false);
      setCloudPost(null);
      return;
    }

    setLoading(true);
    setNotice(null);
    try {
      const postRes = await client
        .from("social_posts")
        .select(
          "id,author_id,kind,body,media_path,media_type,hashtags,like_count,comment_count,is_hidden,hidden_reason,created_at,updated_at",
        )
        .eq("id", postId)
        .maybeSingle();

      if (postRes.error) throw postRes.error;
      if (!postRes.data) {
        setCloudPost(null);
        setUsingCloud(true);
        return;
      }

      const row = postRes.data as SocialPostRow;
      const [rawComments, likeRes, bookmarkRes, followRes] = await Promise.all([
        listPostComments(client, postId),
        user
          ? client.from("social_likes").select("post_id").eq("post_id", postId).eq("user_id", user.id).maybeSingle()
          : Promise.resolve({ data: null, error: null }),
        user
          ? client.from("social_bookmarks").select("post_id").eq("post_id", postId).eq("user_id", user.id).maybeSingle()
          : Promise.resolve({ data: null, error: null }),
        user
          ? client
              .from("user_follows")
              .select("followee_id")
              .eq("follower_id", user.id)
              .eq("followee_id", row.author_id)
              .maybeSingle()
          : Promise.resolve({ data: null, error: null }),
      ]);

      const authorIds = Array.from(new Set([row.author_id, ...rawComments.map((c) => c.author_id)]));
      const profilesRes =
        authorIds.length > 0
          ? await client.from("profiles").select("id,username,display_name,avatar_url").in("id", authorIds)
          : { data: [] };

      const profileMap = new Map<string, PublicProfileSummary>();
      for (const p of (profilesRes.data ?? []) as PublicProfileSummary[]) {
        profileMap.set(p.id, p);
      }

      setCloudPost(hydrateCloudPost(row, profileMap));
      setCloudComments(
        rawComments.map((c) => ({
          ...c,
          author: profileMap.get(c.author_id) ?? {
            id: c.author_id,
            username: `member_${c.author_id.slice(0, 6)}`,
            display_name: null,
            avatar_url: null,
          },
        })),
      );
      setCloudLiked(Boolean(likeRes.data));
      setCloudBookmarked(Boolean(bookmarkRes.data));
      setCloudFollowing(Boolean(followRes.data));
      setUsingCloud(true);
    } catch (err) {
      if (isSocialSchemaMissing(err as { code?: string; message?: string })) {
        setUsingCloud(false);
        setCloudPost(null);
      } else {
        setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
        setUsingCloud(false);
      }
    } finally {
      setLoading(false);
    }
  }, [capabilities.readSocial, locale, postId, user]);

  React.useEffect(() => {
    void loadCloudPost();
  }, [loadCloudPost]);

  const updateSandbox = React.useCallback((updater: (prev: SocialSandboxState) => SocialSandboxState) => {
    setSandbox((prev) => {
      const next = updater(prev);
      writeSocialSandbox(next);
      return next;
    });
  }, []);

  const post = usingCloud ? cloudPost : (sandbox.posts.find((p) => p.id === postId) ?? null);
  const comments = usingCloud ? cloudComments : sandbox.comments.filter((c) => c.post_id === postId);
  const currentUserId = usingCloud && user ? user.id : LOCAL_USER_ID;
  const liked = usingCloud ? cloudLiked : sandbox.likedPostIds.includes(postId);
  const bookmarked = usingCloud ? cloudBookmarked : sandbox.bookmarkedPostIds.includes(postId);
  const following = post ? (usingCloud ? cloudFollowing : sandbox.followingUserIds.includes(post.author_id)) : false;

  const rootComments = React.useMemo(() => comments.filter((c) => !c.parent_id), [comments]);
  const repliesByParent = React.useMemo(() => {
    const map = new Map<string, SandboxComment[]>();
    for (const comment of comments) {
      if (!comment.parent_id) continue;
      const list = map.get(comment.parent_id) ?? [];
      list.push(comment);
      map.set(comment.parent_id, list);
    }
    return map;
  }, [comments]);

  const handleToggleLike = async () => {
    if (!post) return;
    if (usingCloud && capabilities.writeSocial && user) {
      const client = supabase();
      if (!client) return;
      const next = !cloudLiked;
      setCloudLiked(next);
      setCloudPost((prev) => (prev ? { ...prev, like_count: Math.max(0, prev.like_count + (next ? 1 : -1)) } : prev));
      try {
        await setPostLike(client, post.id, user.id, next);
      } catch (err) {
        setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
        await loadCloudPost();
      }
    } else {
      updateSandbox((prev) => toggleSandboxLike(prev, post.id));
    }
  };

  const handleToggleBookmark = async () => {
    if (!post) return;
    if (usingCloud && capabilities.writeSocial && user) {
      const client = supabase();
      if (!client) return;
      const next = !cloudBookmarked;
      setCloudBookmarked(next);
      try {
        await setPostBookmark(client, post.id, user.id, next);
      } catch (err) {
        setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
        await loadCloudPost();
      }
    } else {
      updateSandbox((prev) => toggleSandboxBookmark(prev, post.id));
    }
  };

  const handleToggleFollow = async (authorId: string) => {
    if (authorId === currentUserId) return;
    if (usingCloud && capabilities.writeSocial && user) {
      const client = supabase();
      if (!client) return;
      const next = !cloudFollowing;
      setCloudFollowing(next);
      try {
        await setFollowUser(client, user.id, authorId, next);
      } catch (err) {
        setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
        await loadCloudPost();
      }
    } else {
      updateSandbox((prev) => toggleSandboxFollow(prev, authorId));
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!post || !commentBody.trim()) return;
    setNotice(null);
    setSubmitting(true);
    try {
      if (usingCloud && capabilities.writeSocial && user) {
        const client = supabase();
        if (!client) throw new Error("Cloud client unavailable.");
        await addPostComment(client, {
          postId: post.id,
          authorId: user.id,
          body: commentBody.trim(),
          parentId: replyToId,
        });
        await loadCloudPost();
      } else {
        updateSandbox(
          (prev) =>
            addSandboxComment(prev, {
              postId: post.id,
              body: commentBody.trim(),
              parentId: replyToId,
            }).state,
        );
      }
      setCommentBody("");
      setReplyToId(null);
    } catch (err) {
      setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    if (usingCloud && capabilities.writeSocial && user) {
      const client = supabase();
      if (!client) return;
      try {
        await deletePostComment(client, commentId);
        await loadCloudPost();
      } catch (err) {
        setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
      }
    } else {
      updateSandbox((prev) => deleteSandboxComment(prev, commentId));
    }
  };

  const handleReportSubmit = async (payload: {
    targetType: ReportTargetType;
    targetId: string;
    reason: ReportReason;
    details: string;
  }) => {
    if (usingCloud && capabilities.writeSocial && user) {
      const client = supabase();
      if (!client) throw new Error("Cloud client unavailable.");
      await fileModerationReport(client, {
        reporterId: user.id,
        targetType: payload.targetType,
        targetId: payload.targetId,
        reason: payload.reason,
        details: payload.details,
      });
    } else {
      updateSandbox((prev) => fileSandboxReport(prev, payload));
    }
  };

  const client = usingCloud ? supabase() : null;

  return (
    <Page width="report" data-testid="post-detail-page">
      <div className="flex items-center justify-between gap-3">
        <Link
          to="/community?tab=feed"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          {L("Back to Community Feed", "Wróć do tablicy społeczności")}
        </Link>
      </div>

      {notice ? (
        <Callout tone="warn" title={L("Notice", "Informacja")}>
          {notice}
        </Callout>
      ) : null}

      {loading ? (
        <Panel className="p-6 text-center text-sm text-muted">{L("Loading post…", "Ładowanie posta…")}</Panel>
      ) : !post ? (
        <EmptyState
          title={L("Post not found", "Nie znaleziono posta")}
          description={L(
            "This post may have been deleted or only exists in another device's Local Sandbox.",
            "Ten post mógł zostać usunięty lub istnieje tylko w Lokalnym Sandboxie innego urządzenia.",
          )}
          action={
            <Link to="/community?tab=feed">
              <Button variant="primary">{L("Return to feed", "Wróć do tablicy")}</Button>
            </Link>
          }
        />
      ) : (
        <div className="space-y-5">
          <PostCard
            post={post}
            currentUserId={currentUserId}
            liked={liked}
            bookmarked={bookmarked}
            following={following}
            mediaUrl={client && post.media_path ? getPublicSocialMediaUrl(client, post.media_path) : null}
            onToggleLike={() => void handleToggleLike()}
            onToggleBookmark={() => void handleToggleBookmark()}
            onToggleFollow={(authorId) => void handleToggleFollow(authorId)}
            onReport={(id) => setReportTarget({ type: "post", id })}
            showDetailLink={false}
          />

          {/* Comment composer */}
          <div data-testid="comment-composer">
            <Panel className="space-y-3 p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
                  <MessageSquare className="h-4 w-4 text-accent" aria-hidden />
                  {L(`Comments (${comments.length})`, `Komentarze (${comments.length})`)}
                </h2>
                {replyToId ? (
                  <Button type="button" size="xs" variant="ghost" onClick={() => setReplyToId(null)}>
                    {L("Cancel reply", "Anuluj odpowiedź")}
                  </Button>
                ) : null}
              </div>

              <form onSubmit={(e) => void handleAddComment(e)} className="space-y-2.5">
                <Textarea
                  rows={2}
                  maxLength={MAX_COMMENT_BODY_LENGTH}
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                  placeholder={
                    replyToId
                      ? L("Write a reply…", "Napisz odpowiedź…")
                      : L("Add a constructive comment…", "Dodaj konstruktywny komentarz…")
                  }
                  aria-label={L("Comment body", "Treść komentarza")}
                />
                <div className="flex justify-end">
                  <Button
                    type="submit"
                    size="sm"
                    variant="primary"
                    loading={submitting}
                    disabled={!commentBody.trim()}
                    leadingIcon={<Send className="h-3.5 w-3.5" aria-hidden />}
                  >
                    {replyToId ? L("Post reply", "Wyślij odpowiedź") : L("Post comment", "Dodaj komentarz")}
                  </Button>
                </div>
              </form>
            </Panel>
          </div>

          {/* Threaded comments */}
          <div className="space-y-3" data-testid="post-comments-list">
            {rootComments.length === 0 ? (
              <Panel className="p-5 text-center text-sm text-muted">
                {L("No comments yet. Start the discussion above.", "Brak komentarzy. Rozpocznij dyskusję powyżej.")}
              </Panel>
            ) : (
              rootComments.map((comment) => {
                const replies = repliesByParent.get(comment.id) ?? [];
                return (
                  <Panel key={comment.id} className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="text-sm font-semibold text-ink">
                          {comment.author.display_name || `@${comment.author.username}`}
                        </span>
                        <span className="ml-2 text-xs text-muted">@{comment.author.username}</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => setReplyToId(comment.id)}
                          leadingIcon={<CornerDownRight className="h-3 w-3" aria-hidden />}
                        >
                          {L("Reply", "Odpowiedz")}
                        </Button>
                        {comment.author_id === currentUserId ? (
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            onClick={() => void handleDeleteComment(comment.id)}
                            aria-label={L("Delete comment", "Usuń komentarz")}
                            leadingIcon={<Trash2 className="h-3 w-3 text-bad" aria-hidden />}
                          />
                        ) : (
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            onClick={() => setReportTarget({ type: "comment", id: comment.id })}
                            aria-label={L("Report comment", "Zgłoś komentarz")}
                            leadingIcon={<Flag className="h-3 w-3 text-muted" aria-hidden />}
                          />
                        )}
                      </div>
                    </div>

                    <p className="text-sm leading-relaxed text-ink">{comment.body}</p>

                    {replies.length > 0 ? (
                      <div className="space-y-2 border-l-2 border-line pl-4">
                        {replies.map((reply) => (
                          <div key={reply.id} className="rounded-lg bg-raised p-3">
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                <span className="text-xs font-semibold text-ink">
                                  {reply.author.display_name || `@${reply.author.username}`}
                                </span>
                                <span className="ml-1.5 text-xs text-muted">@{reply.author.username}</span>
                              </div>
                              {reply.author_id === currentUserId ? (
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="ghost"
                                  onClick={() => void handleDeleteComment(reply.id)}
                                  aria-label={L("Delete reply", "Usuń odpowiedź")}
                                  leadingIcon={<Trash2 className="h-3 w-3 text-bad" aria-hidden />}
                                />
                              ) : null}
                            </div>
                            <p className="mt-1 text-xs leading-relaxed text-ink">{reply.body}</p>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </Panel>
                );
              })
            )}
          </div>
        </div>
      )}

      <ReportModal
        open={Boolean(reportTarget)}
        onClose={() => setReportTarget(null)}
        targetType={reportTarget?.type ?? "post"}
        targetId={reportTarget?.id ?? ""}
        onSubmit={handleReportSubmit}
      />
    </Page>
  );
}
