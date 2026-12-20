import * as React from "react";
import { Link } from "react-router";
import { ArrowBigDown, ArrowBigUp, CheckCircle2, Lock, MessageSquare, Pin, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Field, Input, Select, Textarea } from "@/components/ui/Controls";
import { Badge } from "@/components/ui/Indicators";
import { Callout, EmptyState, Panel } from "@/components/ui/Surfaces";
import { pickLocale, useLocale } from "@/lib/i18n";
import { describeSocialError, isSocialSchemaMissing } from "@/lib/social/errors";
import {
  MAX_THREAD_BODY_LENGTH,
  MAX_THREAD_TITLE_LENGTH,
  createForumThread,
  listForumThreads,
  voteForumTarget,
} from "@/lib/social/forum";
import {
  FORUM_CATEGORIES,
  createSandboxThread,
  createSeedForumSandbox,
  readForumSandbox,
  searchForumThreads,
  voteSandboxForumTarget,
  writeForumSandbox,
  type ForumSandboxState,
  type SandboxForumThread,
} from "@/lib/social/forumGuidesSandbox";
import type { ForumCategory, ForumVoteValue, PublicProfileSummary } from "@/lib/social/types";
import { supabase } from "@/lib/supabase";
import { useAppCapabilities, useAuthStore } from "@/store/auth";
import { cn } from "@/lib/utils";

type ForumSort = "recent" | "votes" | "solved";

export function ForumTab() {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });

  const capabilities = useAppCapabilities();
  const user = useAuthStore((s) => s.user);

  const [sandbox, setSandbox] = React.useState<ForumSandboxState>(() => createSeedForumSandbox());
  const [cloudThreads, setCloudThreads] = React.useState<SandboxForumThread[] | null>(null);
  const [cloudVotes, setCloudVotes] = React.useState<Record<string, ForumVoteValue>>({});
  const [usingCloud, setUsingCloud] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);

  const [category, setCategory] = React.useState<ForumCategory | "all">("all");
  const [query, setQuery] = React.useState("");
  const [sort, setSort] = React.useState<ForumSort>("recent");

  const [showComposer, setShowComposer] = React.useState(false);
  const [title, setTitle] = React.useState("");
  const [body, setBody] = React.useState("");
  const [newCategory, setNewCategory] = React.useState<ForumCategory>("general");
  const [tagsInput, setTagsInput] = React.useState("");
  const [creating, setCreating] = React.useState(false);

  React.useEffect(() => {
    setSandbox(readForumSandbox());
  }, []);

  const loadCloudThreads = React.useCallback(async () => {
    const client = capabilities.readSocial ? supabase() : null;
    if (!client) {
      setUsingCloud(false);
      setCloudThreads(null);
      return;
    }

    setLoading(true);
    setNotice(null);
    try {
      const rows = await listForumThreads(client, { limit: 40 });
      const authorIds = Array.from(new Set(rows.map((r) => r.author_id)));
      const [profilesRes, votesRes] = await Promise.all([
        authorIds.length > 0
          ? client.from("profiles").select("id,username,display_name,avatar_url").in("id", authorIds)
          : Promise.resolve({ data: [], error: null }),
        user
          ? client.from("forum_votes").select("target_id,value").eq("user_id", user.id).eq("target_type", "thread")
          : Promise.resolve({ data: [], error: null }),
      ]);

      const profileMap = new Map<string, PublicProfileSummary>();
      for (const p of (profilesRes.data ?? []) as PublicProfileSummary[]) {
        profileMap.set(p.id, p);
      }

      const voteMap: Record<string, ForumVoteValue> = {};
      for (const v of (votesRes.data ?? []) as { target_id: string; value: ForumVoteValue }[]) {
        voteMap[`thread:${v.target_id}`] = v.value;
      }

      setCloudThreads(
        rows.map((row) => ({
          ...row,
          author: profileMap.get(row.author_id) ?? {
            id: row.author_id,
            username: `member_${row.author_id.slice(0, 6)}`,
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
        setCloudThreads(null);
      } else {
        setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
        setUsingCloud(false);
      }
    } finally {
      setLoading(false);
    }
  }, [capabilities.readSocial, locale, user]);

  React.useEffect(() => {
    void loadCloudThreads();
  }, [loadCloudThreads]);

  const updateSandbox = React.useCallback((updater: (prev: ForumSandboxState) => ForumSandboxState) => {
    setSandbox((prev) => {
      const next = updater(prev);
      writeForumSandbox(next);
      return next;
    });
  }, []);

  const threads = usingCloud && cloudThreads ? cloudThreads : sandbox.threads;
  const votes = usingCloud ? cloudVotes : sandbox.votes;

  const filteredThreads = React.useMemo(
    () => searchForumThreads(threads, { category, query, sort }),
    [threads, category, query, sort],
  );

  const categoryLabelMap = React.useMemo(() => {
    const map = new Map<ForumCategory, string>();
    for (const c of FORUM_CATEGORIES) {
      map.set(c.id, pickLocale(locale, { en: c.en, pl: c.pl }));
    }
    return map;
  }, [locale]);

  const handleCreateThread = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const tags = tagsInput
      .split(/[\s,]+/)
      .map((t) => t.trim())
      .filter(Boolean);

    setCreating(true);
    try {
      if (usingCloud && capabilities.writeSocial && user) {
        const client = supabase();
        if (!client) throw new Error("Cloud client unavailable.");
        await createForumThread(client, {
          authorId: user.id,
          title,
          body,
          category: newCategory,
          tags,
        });
        await loadCloudThreads();
      } else {
        updateSandbox((prev) => createSandboxThread(prev, { title, body, category: newCategory, tags }).state);
      }
      setTitle("");
      setBody("");
      setTagsInput("");
      setShowComposer(false);
    } catch (err) {
      setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
    } finally {
      setCreating(false);
    }
  };

  const handleVote = async (threadId: string, value: ForumVoteValue) => {
    const key = `thread:${threadId}`;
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
      setCloudThreads((prev) =>
        prev ? prev.map((t) => (t.id === threadId ? { ...t, vote_score: t.vote_score + delta } : t)) : prev,
      );
      try {
        await voteForumTarget(client, { userId: user.id, targetType: "thread", targetId: threadId, value: nextVote });
      } catch (err) {
        setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
        await loadCloudThreads();
      }
    } else {
      updateSandbox((prev) => voteSandboxForumTarget(prev, "thread", threadId, value));
    }
  };

  return (
    <div className="space-y-4" data-testid="community-forum-tab">
      {notice ? (
        <Callout tone="warn" title={L("Notice", "Informacja")}>
          {notice}
        </Callout>
      ) : null}

      {/* Search, sort & new thread */}
      <Panel className="space-y-3 p-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="relative flex-1 md:max-w-md">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
              aria-hidden
            />
            <Input
              data-testid="forum-search"
              type="search"
              className="pl-9"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={L("Search forum threads, tags, or topics…", "Szukaj wątków, tagów lub tematów…")}
              aria-label={L("Search forum", "Szukaj na forum")}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label={L("Sort threads", "Sortuj wątki")}
              value={sort}
              onChange={(e) => setSort(e.target.value as ForumSort)}
            >
              <option value="recent">{L("Newest", "Najnowsze")}</option>
              <option value="votes">{L("Top voted", "Najwyżej oceniane")}</option>
              <option value="solved">{L("Solved only", "Tylko rozwiązane")}</option>
            </Select>

            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => setShowComposer((v) => !v)}
              leadingIcon={<Plus className="h-3.5 w-3.5" aria-hidden />}
            >
              {showComposer ? L("Close form", "Zamknij") : L("New thread", "Nowy wątek")}
            </Button>
          </div>
        </div>

        {/* 7 Category chips */}
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label={L("Forum categories", "Kategorie forum")}
          data-testid="forum-categories"
        >
          <Button
            type="button"
            size="xs"
            variant={category === "all" ? "primary" : "outline"}
            onClick={() => setCategory("all")}
          >
            {L("All (7)", "Wszystkie (7)")}
          </Button>
          {FORUM_CATEGORIES.map((cat) => (
            <Button
              key={cat.id}
              type="button"
              size="xs"
              variant={category === cat.id ? "primary" : "outline"}
              onClick={() => setCategory(cat.id)}
            >
              {L(cat.en, cat.pl)}
            </Button>
          ))}
        </div>
      </Panel>

      {/* New thread composer */}
      {showComposer ? (
        <div data-testid="forum-composer">
          <Panel className="space-y-3 p-4 sm:p-5">
            <h2 className="text-sm font-semibold text-ink">
              {L("Start a discussion thread", "Rozpocznij nowy wątek")}
            </h2>
            <form onSubmit={(e) => void handleCreateThread(e)} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <Field label={L("Title", "Tytuł")}>
                    <Input
                      required
                      minLength={3}
                      maxLength={MAX_THREAD_TITLE_LENGTH}
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder={L("Ask a clear, specific question…", "Zadaj jasne, konkretne pytanie…")}
                    />
                  </Field>
                </div>
                <Field label={L("Category", "Kategoria")}>
                  <Select
                    aria-label={L("Thread category", "Kategoria wątku")}
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value as ForumCategory)}
                  >
                    {FORUM_CATEGORIES.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {L(cat.en, cat.pl)}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>

              <Field label={L("Details", "Treść")}>
                <Textarea
                  required
                  rows={4}
                  maxLength={MAX_THREAD_BODY_LENGTH}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder={L(
                    "Share context (routine, lighting setup, or goal) so answers are practical…",
                    "Podaj kontekst (rutyna, oświetlenie lub cel), aby odpowiedzi były konkretne…",
                  )}
                />
              </Field>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <Input
                  className="max-w-xs"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder={L("Tags: spf, haircut, posture", "Tagi: spf, fryzura, postawa")}
                  aria-label={L("Thread tags", "Tagi wątku")}
                />
                <Button type="submit" variant="primary" size="sm" loading={creating}>
                  {L("Publish thread", "Opublikuj wątek")}
                </Button>
              </div>
            </form>
          </Panel>
        </div>
      ) : null}

      {/* Threads list */}
      {loading ? (
        <Panel className="p-6 text-center text-sm text-muted">
          {L("Loading forum threads…", "Ładowanie wątków forum…")}
        </Panel>
      ) : filteredThreads.length === 0 ? (
        <EmptyState
          title={L("No threads match your search", "Brak pasujących wątków")}
          description={L(
            "Try another category or start a new discussion thread above.",
            "Wybierz inną kategorię lub rozpocznij nowy wątek powyżej.",
          )}
        />
      ) : (
        <div className="space-y-3" data-testid="forum-thread-list">
          {filteredThreads.map((thread) => {
            const myVote = votes[`thread:${thread.id}`] ?? 0;
            return (
              <article key={thread.id} data-testid={`forum-thread-${thread.id}`}>
                <Panel className="flex gap-3 p-4">
                  {/* Vote column */}
                  <div className="flex flex-col items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleVote(thread.id, 1)}
                      aria-label={L("Upvote thread", "Głosuj w górę")}
                      aria-pressed={myVote === 1}
                      className={cn("rounded p-1 hover:bg-raised", myVote === 1 ? "text-accent" : "text-muted")}
                    >
                      <ArrowBigUp className="h-5 w-5" aria-hidden />
                    </button>
                    <span className="font-mono text-xs font-semibold text-ink">{thread.vote_score}</span>
                    <button
                      type="button"
                      onClick={() => void handleVote(thread.id, -1)}
                      aria-label={L("Downvote thread", "Głosuj w dół")}
                      aria-pressed={myVote === -1}
                      className={cn("rounded p-1 hover:bg-raised", myVote === -1 ? "text-bad" : "text-muted")}
                    >
                      <ArrowBigDown className="h-5 w-5" aria-hidden />
                    </button>
                  </div>

                  {/* Content */}
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone="neutral">{categoryLabelMap.get(thread.category) ?? thread.category}</Badge>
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

                    <Link
                      to={`/forum/${encodeURIComponent(thread.id)}`}
                      className="block text-base font-semibold text-ink hover:text-accent"
                    >
                      {thread.title}
                    </Link>

                    <p className="line-clamp-2 text-xs leading-relaxed text-muted">{thread.body}</p>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-faint">
                      <span>
                        {thread.author.display_name || `@${thread.author.username}`} · @{thread.author.username}
                      </span>
                      <div className="flex items-center gap-3">
                        {thread.tags.slice(0, 3).map((tag) => (
                          <span key={tag} className="text-accent">
                            #{tag}
                          </span>
                        ))}
                        <Link
                          to={`/forum/${encodeURIComponent(thread.id)}`}
                          className="inline-flex items-center gap-1 font-medium text-muted hover:text-ink"
                        >
                          <MessageSquare className="h-3.5 w-3.5" aria-hidden />
                          {thread.reply_count}
                        </Link>
                      </div>
                    </div>
                  </div>
                </Panel>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
