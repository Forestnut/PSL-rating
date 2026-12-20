import * as React from "react";
import { Film, Send } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Field, FileInput, Input, Textarea } from "@/components/ui/Controls";
import { Callout, EmptyState, Panel } from "@/components/ui/Surfaces";
import { pickLocale, useLocale } from "@/lib/i18n";
import { describeSocialError, isSocialSchemaMissing } from "@/lib/social/errors";
import {
  MAX_POST_BODY_LENGTH,
  SOCIAL_MEDIA_BUCKET,
  SOCIAL_MEDIA_MAX_BYTES,
  createSocialPost,
  deleteSocialPost,
  getPublicSocialMediaUrl,
  listSocialPosts,
  setFollowUser,
  setPostBookmark,
  setPostLike,
} from "@/lib/social/feed";
import { fileModerationReport } from "@/lib/social/moderation";
import {
  LOCAL_USER_ID,
  createSandboxPost,
  createSeedSocialSandbox,
  deleteSandboxPost,
  extractHashtagsFromText,
  fileSandboxReport,
  findReelUrlInBody,
  hydrateCloudPost,
  parseReelMedia,
  readSocialSandbox,
  toggleSandboxBookmark,
  toggleSandboxFollow,
  toggleSandboxLike,
  writeSocialSandbox,
  type SandboxPost,
  type SocialSandboxState,
} from "@/lib/social/sandbox";
import type { PublicProfileSummary, ReportReason, ReportTargetType } from "@/lib/social/types";
import { supabase } from "@/lib/supabase";
import { useAppCapabilities, useAuthStore } from "@/store/auth";
import { PostCard } from "./PostCard";
import { ReportModal } from "./ReportModal";

export function ReelsTab() {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });

  const capabilities = useAppCapabilities();
  const user = useAuthStore((s) => s.user);

  const [sandbox, setSandbox] = React.useState<SocialSandboxState>(() => createSeedSocialSandbox());
  const [cloudReels, setCloudReels] = React.useState<SandboxPost[] | null>(null);
  const [cloudLikedIds, setCloudLikedIds] = React.useState<string[]>([]);
  const [cloudBookmarkedIds, setCloudBookmarkedIds] = React.useState<string[]>([]);
  const [cloudFollowingIds, setCloudFollowingIds] = React.useState<string[]>([]);
  const [usingCloud, setUsingCloud] = React.useState(false);
  const [loadingCloud, setLoadingCloud] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);

  const [embedUrl, setEmbedUrl] = React.useState("");
  const [caption, setCaption] = React.useState("");
  const [videoFile, setVideoFile] = React.useState<File | null>(null);
  const [uploadError, setUploadError] = React.useState<string | null>(null);
  const [posting, setPosting] = React.useState(false);
  const [reportTargetId, setReportTargetId] = React.useState<string | null>(null);

  React.useEffect(() => {
    setSandbox(readSocialSandbox());
  }, []);

  const loadCloudReels = React.useCallback(async () => {
    const client = capabilities.readSocial ? supabase() : null;
    if (!client) {
      setUsingCloud(false);
      setCloudReels(null);
      return;
    }

    setLoadingCloud(true);
    setNotice(null);
    try {
      const [uploadedReels, taggedReels] = await Promise.all([
        listSocialPosts(client, { kind: "reel", limit: 25 }),
        listSocialPosts(client, { kind: "post", hashtag: "reel", limit: 25 }),
      ]);

      const mergedById = new Map<string, (typeof uploadedReels)[number]>();
      for (const row of [...uploadedReels, ...taggedReels]) {
        if (row.kind === "reel" || findReelUrlInBody(row.body)) {
          mergedById.set(row.id, row);
        }
      }
      const rows = Array.from(mergedById.values()).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
      const authorIds = Array.from(new Set(rows.map((r) => r.author_id)));

      const [profilesRes, likesRes, bookmarksRes, followsRes] = await Promise.all([
        authorIds.length > 0
          ? client.from("profiles").select("id,username,display_name,avatar_url").in("id", authorIds)
          : Promise.resolve({ data: [], error: null }),
        user
          ? client.from("social_likes").select("post_id").eq("user_id", user.id)
          : Promise.resolve({ data: [], error: null }),
        user
          ? client.from("social_bookmarks").select("post_id").eq("user_id", user.id)
          : Promise.resolve({ data: [], error: null }),
        user
          ? client.from("user_follows").select("followee_id").eq("follower_id", user.id)
          : Promise.resolve({ data: [], error: null }),
      ]);

      const profileMap = new Map<string, PublicProfileSummary>();
      for (const row of (profilesRes.data ?? []) as PublicProfileSummary[]) {
        profileMap.set(row.id, row);
      }

      setCloudReels(rows.map((row) => hydrateCloudPost(row, profileMap)));
      setCloudLikedIds(((likesRes.data ?? []) as { post_id: string }[]).map((r) => r.post_id));
      setCloudBookmarkedIds(((bookmarksRes.data ?? []) as { post_id: string }[]).map((r) => r.post_id));
      setCloudFollowingIds(((followsRes.data ?? []) as { followee_id: string }[]).map((r) => r.followee_id));
      setUsingCloud(true);
    } catch (err) {
      if (isSocialSchemaMissing(err as { code?: string; message?: string })) {
        setUsingCloud(false);
        setCloudReels(null);
      } else {
        setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
        setUsingCloud(false);
      }
    } finally {
      setLoadingCloud(false);
    }
  }, [capabilities.readSocial, locale, user]);

  React.useEffect(() => {
    void loadCloudReels();
  }, [loadCloudReels]);

  const updateSandbox = React.useCallback((updater: (prev: SocialSandboxState) => SocialSandboxState) => {
    setSandbox((prev) => {
      const next = updater(prev);
      writeSocialSandbox(next);
      return next;
    });
  }, []);

  const currentUserId = usingCloud && user ? user.id : LOCAL_USER_ID;
  const likedSet = React.useMemo(
    () => new Set(usingCloud ? cloudLikedIds : sandbox.likedPostIds),
    [usingCloud, cloudLikedIds, sandbox.likedPostIds],
  );
  const bookmarkedSet = React.useMemo(
    () => new Set(usingCloud ? cloudBookmarkedIds : sandbox.bookmarkedPostIds),
    [usingCloud, cloudBookmarkedIds, sandbox.bookmarkedPostIds],
  );
  const followingSet = React.useMemo(
    () => new Set(usingCloud ? cloudFollowingIds : sandbox.followingUserIds),
    [usingCloud, cloudFollowingIds, sandbox.followingUserIds],
  );

  const reels = React.useMemo(() => {
    if (usingCloud && cloudReels) return cloudReels;
    return sandbox.posts.filter((p) => p.kind === "reel" || Boolean(p.embedUrl));
  }, [usingCloud, cloudReels, sandbox.posts]);

  const parsedPreview = React.useMemo(() => parseReelMedia(embedUrl), [embedUrl]);

  const handleVideoFile = (files: File[]) => {
    setUploadError(null);
    const file = files[0] ?? null;
    if (!file) {
      setVideoFile(null);
      return;
    }
    if (file.size > SOCIAL_MEDIA_MAX_BYTES) {
      setUploadError(L("Short video upload must be 8 MB or smaller.", "Krótkie wideo może mieć maksymalnie 8 MB."));
      setVideoFile(null);
      return;
    }
    setVideoFile(file);
  };

  const handlePublishReel = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);

    if (!videoFile && !parsedPreview) {
      setNotice(
        L(
          "Paste a YouTube Shorts, YouTube, TikTok, Vimeo, or direct MP4/WebM link (or upload a short video in Cloud mode).",
          "Wklej link YouTube Shorts, YouTube, TikTok, Vimeo lub bezpośredni MP4/WebM (albo wgraj krótkie wideo w trybie Chmury).",
        ),
      );
      return;
    }

    setPosting(true);
    try {
      if (usingCloud && capabilities.writeSocial && user) {
        const client = supabase();
        if (!client) throw new Error("Cloud client unavailable.");

        if (videoFile) {
          const ext = (videoFile.name.split(".").pop() || "mp4").toLowerCase().replace(/[^a-z0-9]/g, "");
          const path = `${user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext || "mp4"}`;
          const uploadRes = await client.storage.from(SOCIAL_MEDIA_BUCKET).upload(path, videoFile, {
            contentType: videoFile.type || "video/mp4",
            upsert: false,
          });
          if (uploadRes.error) throw uploadRes.error;

          await createSocialPost(client, {
            authorId: user.id,
            kind: "reel",
            body: caption.trim().slice(0, MAX_POST_BODY_LENGTH),
            mediaPath: path,
            mediaType: "video",
            hashtags: extractHashtagsFromText(caption, ["reel"]),
          });
        } else if (parsedPreview) {
          const composedBody = [caption.trim(), parsedPreview.sourceUrl].filter(Boolean).join("\n");
          await createSocialPost(client, {
            authorId: user.id,
            kind: "post",
            body: composedBody.slice(0, MAX_POST_BODY_LENGTH),
            hashtags: extractHashtagsFromText(caption, ["reel"]),
          });
        }
        await loadCloudReels();
      } else {
        updateSandbox(
          (prev) =>
            createSandboxPost(prev, {
              kind: "reel",
              body: caption.trim() || L("Shared reel clip", "Udostępniona rolka"),
              embedUrl: parsedPreview?.sourceUrl ?? embedUrl.trim(),
              hashtags: ["reel"],
            }).state,
        );
      }

      setEmbedUrl("");
      setCaption("");
      setVideoFile(null);
    } catch (err) {
      setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
    } finally {
      setPosting(false);
    }
  };

  const handleToggleLike = async (postId: string) => {
    const nextLiked = !likedSet.has(postId);
    if (usingCloud && capabilities.writeSocial && user) {
      const client = supabase();
      if (!client) return;
      setCloudLikedIds((prev) => (nextLiked ? [...prev, postId] : prev.filter((id) => id !== postId)));
      setCloudReels((prev) =>
        prev
          ? prev.map((p) =>
              p.id === postId ? { ...p, like_count: Math.max(0, p.like_count + (nextLiked ? 1 : -1)) } : p,
            )
          : prev,
      );
      try {
        await setPostLike(client, postId, user.id, nextLiked);
      } catch (err) {
        setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
        await loadCloudReels();
      }
    } else {
      updateSandbox((prev) => toggleSandboxLike(prev, postId));
    }
  };

  const handleToggleBookmark = async (postId: string) => {
    const nextSaved = !bookmarkedSet.has(postId);
    if (usingCloud && capabilities.writeSocial && user) {
      const client = supabase();
      if (!client) return;
      setCloudBookmarkedIds((prev) => (nextSaved ? [...prev, postId] : prev.filter((id) => id !== postId)));
      try {
        await setPostBookmark(client, postId, user.id, nextSaved);
      } catch (err) {
        setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
        await loadCloudReels();
      }
    } else {
      updateSandbox((prev) => toggleSandboxBookmark(prev, postId));
    }
  };

  const handleToggleFollow = async (authorId: string) => {
    if (authorId === currentUserId) return;
    const nextFollowing = !followingSet.has(authorId);
    if (usingCloud && capabilities.writeSocial && user) {
      const client = supabase();
      if (!client) return;
      setCloudFollowingIds((prev) => (nextFollowing ? [...prev, authorId] : prev.filter((id) => id !== authorId)));
      try {
        await setFollowUser(client, user.id, authorId, nextFollowing);
      } catch (err) {
        setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
        await loadCloudReels();
      }
    } else {
      updateSandbox((prev) => toggleSandboxFollow(prev, authorId));
    }
  };

  const handleDelete = async (postId: string) => {
    if (usingCloud && capabilities.writeSocial && user) {
      const client = supabase();
      if (!client) return;
      try {
        await deleteSocialPost(client, postId);
        setCloudReels((prev) => (prev ? prev.filter((p) => p.id !== postId) : prev));
      } catch (err) {
        setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
      }
    } else {
      updateSandbox((prev) => deleteSandboxPost(prev, postId));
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
    <div className="mx-auto max-w-4xl space-y-4" data-testid="community-reels-tab">
      {notice ? (
        <Callout tone="warn" title={L("Notice", "Informacja")}>
          {notice}
        </Callout>
      ) : null}

      <div data-testid="reels-composer">
        <details className="group rounded-2xl border border-line/85 bg-panel shadow-panel">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-semibold text-ink">
            <span className="flex items-center gap-2">
              <Film className="h-4 w-4 text-accent" aria-hidden />
              {L("Share a Reel (embed-first, $0 hosting)", "Udostępnij Rolkę (embed-first, 0 zł hostingu)")}
            </span>
            <span className="rounded-full bg-raised px-2.5 py-0.5 text-xs font-medium text-muted group-open:bg-ink group-open:text-canvas">
              {L("+ Add clip", "+ Dodaj klip")}
            </span>
          </summary>

          <form onSubmit={(e) => void handlePublishReel(e)} className="space-y-3 border-t border-line/80 p-4 sm:p-5">
            <Field
              label={L(
                "Video URL (YouTube Shorts, TikTok, Vimeo, or MP4/WebM)",
                "Link do wideo (YouTube Shorts, TikTok, Vimeo lub MP4/WebM)",
              )}
              hint={
                parsedPreview
                  ? L(`Detected: ${parsedPreview.label}`, `Wykryto: ${parsedPreview.label}`)
                  : L("External embeds load only on click", "Zewnętrzne osadzenia ładują się dopiero po kliknięciu")
              }
            >
              <Input
                value={embedUrl}
                onChange={(e) => setEmbedUrl(e.target.value)}
                placeholder="https://www.youtube.com/shorts/..."
                aria-label={L("Reel video URL", "Adres URL rolki")}
              />
            </Field>

            <Field label={L("Caption & hashtags", "Opis i hashtagi")}>
              <Textarea
                rows={2}
                maxLength={MAX_POST_BODY_LENGTH}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder={L(
                  "Explain the lighting setup, posture cue, or routine takeaway… #photocraft #posture",
                  "Opisz ustawienie światła, postawę lub wniosek z rutyny… #photocraft #postawa",
                )}
              />
            </Field>

            <div className="flex flex-wrap items-center justify-between gap-3">
              {usingCloud && capabilities.writeSocial ? (
                <FileInput
                  accept="video/mp4,video/webm"
                  label={L("Or upload short clip (≤8 MB)", "Lub wgraj krótki klip (≤8 MB)")}
                  fileName={videoFile?.name}
                  error={uploadError ?? undefined}
                  onFiles={handleVideoFile}
                />
              ) : (
                <p className="text-xs text-muted">
                  {L(
                    "Embed-first links work offline in Local Sandbox; short video uploads require Cloud sign-in.",
                    "Linki embed-first działają offline w Lokalnym Sandboxie; wgrywanie plików wymaga trybu Chmury.",
                  )}
                </p>
              )}

              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={posting}
                leadingIcon={<Send className="h-3.5 w-3.5" aria-hidden />}
              >
                {L("Share reel", "Udostępnij rolkę")}
              </Button>
            </div>
          </form>
        </details>
      </div>

      {loadingCloud ? (
        <Panel className="p-6 text-center text-sm text-muted">{L("Loading reels…", "Ładowanie rolek…")}</Panel>
      ) : reels.length === 0 ? (
        <EmptyState
          title={L("No reels yet", "Brak rolek")}
          description={L(
            "Paste a YouTube Shorts, TikTok, or Vimeo link above to share the first clip.",
            "Wklej link powyżej, aby udostępnić pierwszą rolkę.",
          )}
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {reels.map((reel) => (
            <PostCard
              key={reel.id}
              post={reel}
              currentUserId={currentUserId}
              liked={likedSet.has(reel.id)}
              bookmarked={bookmarkedSet.has(reel.id)}
              following={followingSet.has(reel.author_id)}
              mediaUrl={client && reel.media_path ? getPublicSocialMediaUrl(client, reel.media_path) : null}
              onToggleLike={(id) => void handleToggleLike(id)}
              onToggleBookmark={(id) => void handleToggleBookmark(id)}
              onToggleFollow={(authorId) => void handleToggleFollow(authorId)}
              onDelete={(id) => void handleDelete(id)}
              onReport={(id) => setReportTargetId(id)}
            />
          ))}
        </div>
      )}

      <ReportModal
        open={Boolean(reportTargetId)}
        onClose={() => setReportTargetId(null)}
        targetType="post"
        targetId={reportTargetId ?? ""}
        onSubmit={handleReportSubmit}
      />
    </div>
  );
}
