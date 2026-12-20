import * as React from "react";
import { Link, useParams } from "react-router";
import { ArrowBigDown, ArrowBigUp, ArrowLeft, CheckCircle2, Flag, Lock, MessageSquare, Pin, Send } from "lucide-react";
import { Page } from "@/components/layout/Page";
import { ReportModal } from "@/components/social/ReportModal";
import { Button } from "@/components/ui/Button";
import { Textarea } from "@/components/ui/Controls";
import { Badge } from "@/components/ui/Indicators";
import { Callout, EmptyState, Panel } from "@/components/ui/Surfaces";
import { pickLocale, useLocale, useLocaleStore } from "@/lib/i18n";
import { describeSocialError, isSocialSchemaMissing } from "@/lib/social/errors";
import {
  MAX_REPLY_BODY_LENGTH,
  addForumReply,
  listForumReplies,
  markForumSolution,
  voteForumTarget,
} from "@/lib/social/forum";
import {
  FORUM_CATEGORIES,
  addSandboxReply,
  createSeedForumSandbox,
  markSandboxForumSolution,
  readForumSandbox,
  voteSandboxForumTarget,
  writeForumSandbox,
  type ForumSandboxState,
  type SandboxForumReply,
  type SandboxForumThread,
} from "@/lib/social/forumGuidesSandbox";
import { fileModerationReport } from "@/lib/social/moderation";
import { LOCAL_USER_ID, fileSandboxReport, readSocialSandbox, writeSocialSandbox } from "@/lib/social/sandbox";
import type {
  ForumThreadRow,
  ForumVoteTarget,
  ForumVoteValue,
  PublicProfileSummary,
  ReportReason,
  ReportTargetType,
} from "@/lib/social/types";
import { supabase } from "@/lib/supabase";
import { useAppCapabilities, useAuthStore, useIsStaff } from "@/store/auth";
import { cn } from "@/lib/utils";

export interface ForumThreadPageProps {
  threadIdOverride?: string;
}

export default function ForumThreadPage({ threadIdOverride }: ForumThreadPageProps = {}) {
  const params = useParams();
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });

  const threadId = threadIdOverride ?? params.threadId ?? "";
  const capabilities = useAppCapabilities();
  const user = useAuthStore((s) => s.user);
  const isStaff = useIsStaff();

  const [sandbox, setSandbox] = React.useState<ForumSandboxState>(() => createSeedForumSandbox());
  const [cloudThread, setCloudThread] = React.useState<SandboxForumThread | null>(null);
  const [cloudReplies, setCloudReplies] = React.useState<SandboxForumReply[]>([]);
  const [cloudVotes, setCloudVotes] = React.useState<Record<string, ForumVoteValue>>({});
  const [usingCloud, setUsingCloud] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);

  const [replyBody, setReplyBody] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [reportTarget, setReportTarget] = React.useState<{ type: ReportTargetType; id: string } | null>(null);

  React.useEffect(() => {
    useLocaleStore.getState().hydrate();
    setSandbox(readForumSandbox());
  }, []);

  const loadCloudThread = React.useCallback(async () => {
    const client = capabilities.readSocial ? supabase() : null;
    if (!client || !threadId || threadId.startsWith("seed-") || threadId.startsWith("local-")) {
      setUsingCloud(false);
      setCloudThread(null);
      return;
    }

    setLoading(true);
    setNotice(null);
    try {
      const threadRes = await client
        .from("forum_threads")
        .select(
          "id,author_id,title,body,category,tags,is_solved,solution_reply_id,is_locked,is_pinned,is_hidden,hidden_reason,reply_count,vote_score,created_at,updated_at",
        )
        .eq("id", threadId)
        .maybeSingle();

      if (threadRes.error) throw threadRes.error;
      if (!threadRes.data) {
        setCloudThread(null);
        setUsingCloud(true);
        return;
      }

      const row = threadRes.data as ForumThreadRow;
      const [rawReplies, votesRes] = await Promise.all([
        listForumReplies(client, threadId),
        user
          ? client.from("forum_votes").select("target_type,target_id,value").eq("user_id", user.id)
          : Promise.resolve({ data: [], error: null }),
      ]);

      const authorIds = Array.from(new Set([row.author_id, ...rawReplies.map((r) => r.author_id)]));
      const profilesRes =
        authorIds.length > 0
          ? await client.from("profiles").select("id,username,display_name,avatar_url").in("id", authorIds)
          : { data: [] };

      const profileMap = new Map<string, PublicProfileSummary>();
      for (const p of (profilesRes.data ?? []) as PublicProfileSummary[]) {
        profileMap.set(p.id, p);
      }

      const voteMap: Record<string, ForumVoteValue> = {};
      for (const v of (votesRes.data ?? []) as {
        target_type: ForumVoteTarget;
        target_id: string;
        value: ForumVoteValue;
      }[]) {
        voteMap[`${v.target_type}:${v.target_id}`] = v.value;
      }

      setCloudThread({
        ...row,
        author: profileMap.get(row.author_id) ?? {
          id: row.author_id,
          username: `member_${row.author_id.slice(0, 6)}`,
          display_name: null,
          avatar_url: null,
        },
      });
      setCloudReplies(
        rawReplies.map((r) => ({
          ...r,
          author: profileMap.get(r.author_id) ?? {
            id: r.author_id,
            username: `member_${r.author_id.slice(0, 6)}`,
            display_name: null,
            avatar_url: null,
          },
        })),
      );
      setCloudVotes(voteMap);
      setUsingCloud(true);
    } catch (err) {
      if (isSocialSchemaMissing(err as { code?: string; message?: string })) {
        setUsingCloud(false);
        setCloudThread(null);
      } else {
        setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
        setUsingCloud(false);
      }
    } finally {
      setLoading(false);
    }
  }, [capabilities.readSocial, locale, threadId, user]);

  React.useEffect(() => {
    void loadCloudThread();
  }, [loadCloudThread]);

  const updateSandbox = React.useCallback((updater: (prev: ForumSandboxState) => ForumSandboxState) => {
    setSandbox((prev) => {
      const next = updater(prev);
      writeForumSandbox(next);
      return next;
    });
  }, []);

  const thread = usingCloud ? cloudThread : (sandbox.threads.find((t) => t.id === threadId) ?? null);
  const replies = usingCloud ? cloudReplies : sandbox.replies.filter((r) => r.thread_id === threadId);
  const votes = usingCloud ? cloudVotes : sandbox.votes;
  const currentUserId = usingCloud && user ? user.id : LOCAL_USER_ID;
  const canMarkSolution = Boolean(thread && (!usingCloud || thread.author_id === currentUserId || isStaff));

  const categoryLabel = React.useMemo(() => {
    if (!thread) return "";
    const match = FORUM_CATEGORIES.find((c) => c.id === thread.category);
    return match ? pickLocale(locale, { en: match.en, pl: match.pl }) : thread.category;
  }, [thread, locale]);

  const handleVote = async (targetType: ForumVoteTarget, targetId: string, value: ForumVoteValue) => {
    const key = `${targetType}:${targetId}`;
    const prevVote = votes[key] ?? 0;
    const nextVote: ForumVoteValue | 0 = prevVote === value ? 0 : value;
    const delta = nextVote - prevVote;

    if (usingCloud && capabilities.writeSocial && user) {
      const client = supabase();
      if (!client) return;
      setCloudVotes((prev) => {
        const copy = { ...prev };
        if (nextVote === 0) delete copy[key];
        else copy[key] = nextVote;
        return copy;
      });
      if (targetType === "thread") {
        setCloudThread((prev) => (prev ? { ...prev, vote_score: prev.vote_score + delta } : prev));
      } else {
        setCloudReplies((prev) =>
          prev.map((r) => (r.id === targetId ? { ...r, vote_score: r.vote_score + delta } : r)),
        );
      }
      try {
        await voteForumTarget(client, { userId: user.id, targetType, targetId, value: nextVote });
      } catch (err) {
        setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
        await loadCloudThread();
      }
    } else {
      updateSandbox((prev) => voteSandboxForumTarget(prev, targetType, targetId, value));
    }
  };

  const handleMarkSolution = async (replyId: string) => {
    if (!thread) return;
    const nextSolutionId = thread.solution_reply_id === replyId ? null : replyId;
    if (usingCloud && capabilities.writeSocial && user) {
      const client = supabase();
      if (!client) return;
      try {
        await markForumSolution(client, thread.id, nextSolutionId);
        await loadCloudThread();
      } catch (err) {
        setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
      }
    } else {
      updateSandbox((prev) => markSandboxForumSolution(prev, thread.id, nextSolutionId));
    }
  };

  const handleAddReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!thread || !replyBody.trim() || thread.is_locked) return;
    setNotice(null);
    setSubmitting(true);
    try {
      if (usingCloud && capabilities.writeSocial && user) {
        const client = supabase();
        if (!client) throw new Error("Cloud client unavailable.");
        await addForumReply(client, { threadId: thread.id, authorId: user.id, body: replyBody.trim() });
        await loadCloudThread();
      } else {
        updateSandbox((prev) => addSandboxReply(prev, { threadId: thread.id, body: replyBody.trim() }).state);
      }
      setReplyBody("");
    } catch (err) {
      setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
    } finally {
      setSubmitting(false);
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
      const next = fileSandboxReport(readSocialSandbox(), payload);
      writeSocialSandbox(next);
    }
  };

  const threadVote = thread ? (votes[`thread:${thread.id}`] ?? 0) : 0;

  return (
    <Page width="report" data-testid="forum-thread-page">
      <div className="flex items-center justify-between gap-3">
        <Link
          to="/community?tab=forum"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          {L("Back to Forum", "Wróć do Forum")}
        </Link>
      </div>

      {notice ? (
        <Callout tone="warn" title={L("Notice", "Informacja")}>
          {notice}
        </Callout>
      ) : null}

      {loading ? (
        <Panel className="p-6 text-center text-sm text-muted">{L("Loading thread…", "Ładowanie wątku…")}</Panel>
      ) : !thread ? (
        <EmptyState
          title={L("Thread not found", "Nie znaleziono wątku")}
          description={L(
            "This thread may have been removed or exists only in another device's Local Sandbox.",
            "Ten wątek mógł zostać usunięty lub istnieje tylko na innym urządzeniu.",
          )}
          action={
            <Link to="/community?tab=forum">
              <Button variant="primary">{L("Return to Forum", "Wróć do Forum")}</Button>
            </Link>
          }
        />
      ) : (
        <div className="space-y-5">
          <article data-testid="forum-thread-header">
            <Panel className="flex gap-4 p-5">
              <div className="flex flex-col items-center gap-1">
                <button
                  type="button"
                  onClick={() => void handleVote("thread", thread.id, 1)}
                  aria-label={L("Upvote thread", "Głosuj w górę")}
                  aria-pressed={threadVote === 1}
                  className={cn("rounded p-1 hover:bg-raised", threadVote === 1 ? "text-accent" : "text-muted")}
                >
                  <ArrowBigUp className="h-5 w-5" aria-hidden />
                </button>
                <span className="font-mono text-sm font-semibold text-ink">{thread.vote_score}</span>
                <button
                  type="button"
                  onClick={() => void handleVote("thread", thread.id, -1)}
                  aria-label={L("Downvote thread", "Głosuj w dół")}
                  aria-pressed={threadVote === -1}
                  className={cn("rounded p-1 hover:bg-raised", threadVote === -1 ? "text-bad" : "text-muted")}
                >
                  <ArrowBigDown className="h-5 w-5" aria-hidden />
                </button>
              </div>

              <div className="min-w-0 flex-1 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone="neutral">{categoryLabel}</Badge>
                    {thread.is_pinned ? (
                      <Badge tone="accent">
                        <Pin className="h-3 w-3" aria-hidden />
                        {L("Pinned", "Przypięty")}
                      </Badge>
                    ) : null}
                    {thread.is_solved ? (
                      <Badge tone="good">
                        <CheckCircle2 className="h-3 w-3" aria-hidden />
                        {L("Solved", "Rozwiązany")}
                      </Badge>
                    ) : null}
                    {thread.is_locked ? (
                      <Badge tone="warn">
                        <Lock className="h-3 w-3" aria-hidden />
                        {L("Locked", "Zamknięty")}
                      </Badge>
                    ) : null}
                  </div>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => setReportTarget({ type: "thread", id: thread.id })}
                    leadingIcon={<Flag className="h-3.5 w-3.5 text-muted" aria-hidden />}
                  >
                    {L("Report", "Zgłoś")}
                  </Button>
                </div>

                <h1 className="text-xl font-semibold text-ink">{thread.title}</h1>
                <p className="text-xs text-faint">
                  {thread.author.display_name || `@${thread.author.username}`} · @{thread.author.username}
                </p>
                <p className="whitespace-pre-line text-sm leading-relaxed text-ink">{thread.body}</p>

                {thread.tags.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {thread.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-md border border-line bg-raised px-2 py-0.5 text-xs font-medium text-accent"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            </Panel>
          </article>

          {/* Replies */}
          <div className="space-y-3" data-testid="forum-replies-list">
            <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
              <MessageSquare className="h-4 w-4 text-accent" aria-hidden />
              {L(`Replies (${replies.length})`, `Odpowiedzi (${replies.length})`)}
            </h2>

            {replies.length === 0 ? (
              <Panel className="p-5 text-center text-sm text-muted">
                {L("No replies yet. Be the first to help.", "Brak odpowiedzi. Pomóż jako pierwszy.")}
              </Panel>
            ) : (
              replies.map((reply) => {
                const isSolution = thread.solution_reply_id === reply.id;
                const myVote = votes[`reply:${reply.id}`] ?? 0;
                return (
                  <article key={reply.id} data-testid={`forum-reply-${reply.id}`}>
                    <Panel className={cn("flex gap-3 p-4", isSolution && "border-good")}>
                      <div className="flex flex-col items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleVote("reply", reply.id, 1)}
                          aria-label={L("Upvote reply", "Głosuj w górę")}
                          aria-pressed={myVote === 1}
                          className={cn("rounded p-1 hover:bg-raised", myVote === 1 ? "text-accent" : "text-muted")}
                        >
                          <ArrowBigUp className="h-4 w-4" aria-hidden />
                        </button>
                        <span className="font-mono text-xs font-semibold text-ink">{reply.vote_score}</span>
                        <button
                          type="button"
                          onClick={() => void handleVote("reply", reply.id, -1)}
                          aria-label={L("Downvote reply", "Głosuj w dół")}
                          aria-pressed={myVote === -1}
                          className={cn("rounded p-1 hover:bg-raised", myVote === -1 ? "text-bad" : "text-muted")}
                        >
                          <ArrowBigDown className="h-4 w-4" aria-hidden />
                        </button>
                      </div>

                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-ink">
                              {reply.author.display_name || `@${reply.author.username}`}
                            </span>
                            <span className="text-xs text-muted">@{reply.author.username}</span>
                            {isSolution ? (
                              <Badge tone="good">
                                <CheckCircle2 className="h-3 w-3" aria-hidden />
                                {L("Accepted solution", "Zaakceptowane rozwiązanie")}
                              </Badge>
                            ) : null}
                          </div>

                          <div className="flex items-center gap-1.5">
                            {canMarkSolution ? (
                              <Button
                                type="button"
                                size="xs"
                                variant={isSolution ? "secondary" : "outline"}
                                onClick={() => void handleMarkSolution(reply.id)}
                                data-testid={`mark-solution-${reply.id}`}
                                leadingIcon={<CheckCircle2 className="h-3.5 w-3.5 text-good" aria-hidden />}
                              >
                                {isSolution
                                  ? L("Unmark solution", "Cofnij rozwiązanie")
                                  : L("Mark solution", "Oznacz rozwiązanie")}
                              </Button>
                            ) : null}
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              onClick={() => setReportTarget({ type: "reply", id: reply.id })}
                              aria-label={L("Report reply", "Zgłoś odpowiedź")}
                              leadingIcon={<Flag className="h-3 w-3 text-muted" aria-hidden />}
                            />
                          </div>
                        </div>

                        <p className="whitespace-pre-line text-sm leading-relaxed text-ink">{reply.body}</p>
                      </div>
                    </Panel>
                  </article>
                );
              })
            )}
          </div>

          {/* Reply composer */}
          {!thread.is_locked ? (
            <div data-testid="forum-reply-composer">
              <Panel className="space-y-3 p-4 sm:p-5">
                <h3 className="text-sm font-semibold text-ink">{L("Write a reply", "Napisz odpowiedź")}</h3>
                <form onSubmit={(e) => void handleAddReply(e)} className="space-y-2.5">
                  <Textarea
                    rows={3}
                    maxLength={MAX_REPLY_BODY_LENGTH}
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                    placeholder={L(
                      "Share practical, respectful advice grounded in consistent measurements…",
                      "Podziel się konkretną, życzliwą wskazówką…",
                    )}
                    aria-label={L("Reply body", "Treść odpowiedzi")}
                  />
                  <div className="flex justify-end">
                    <Button
                      type="submit"
                      size="sm"
                      variant="primary"
                      loading={submitting}
                      disabled={!replyBody.trim()}
                      leadingIcon={<Send className="h-3.5 w-3.5" aria-hidden />}
                    >
                      {L("Post reply", "Wyślij odpowiedź")}
                    </Button>
                  </div>
                </form>
              </Panel>
            </div>
          ) : (
            <Callout tone="warn" title={L("Thread locked", "Wątek zamknięty")}>
              {L("Moderators locked this thread. New replies are disabled.", "Moderatorzy zamknęli ten wątek.")}
            </Callout>
          )}
        </div>
      )}

      <ReportModal
        open={Boolean(reportTarget)}
        onClose={() => setReportTarget(null)}
        targetType={reportTarget?.type ?? "thread"}
        targetId={reportTarget?.id ?? ""}
        onSubmit={handleReportSubmit}
      />
    </Page>
  );
}
