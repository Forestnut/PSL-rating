import * as React from "react";
import { GitCompareArrows, Image as ImageIcon, Send, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Field, FileInput, Input, Select, Textarea } from "@/components/ui/Controls";
import { Badge } from "@/components/ui/Indicators";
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
  hydrateCloudPost,
  readSocialSandbox,
  toggleSandboxBookmark,
  toggleSandboxFollow,
  toggleSandboxLike,
  writeSocialSandbox,
  type BeforeAfterMeta,
  type SandboxPost,
  type ScanShareCardData,
  type SocialSandboxState,
} from "@/lib/social/sandbox";
import type { PublicProfileSummary, ReportReason, ReportTargetType } from "@/lib/social/types";
import { getImage } from "@/lib/persistence";
import { supabase } from "@/lib/supabase";
import { useAnalysisLibrary } from "@/store/analysis";
import { useAppCapabilities, useAuthStore } from "@/store/auth";
import { BeforeAfterSlider } from "./BeforeAfterSlider";
import { PostCard } from "./PostCard";
import { ReportModal } from "./ReportModal";

async function downscaleBlobToDataUrl(blob: Blob, maxSide = 480, quality = 0.78): Promise<string | null> {
  if (typeof document === "undefined" || typeof createImageBitmap === "undefined") return null;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, width, height);
    return canvas.toDataURL("image/jpeg", quality);
  } catch {
    return null;
  } finally {
    bitmap?.close?.();
  }
}

type FeedFilter = "all" | "following" | "beforeafter" | "scans" | "saved";
type ComposerMode = "post" | "beforeafter" | "scan";

export function FeedTab() {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });

  const capabilities = useAppCapabilities();
  const user = useAuthStore((s) => s.user);
  const analyses = useAnalysisLibrary();

  const [sandbox, setSandbox] = React.useState<SocialSandboxState>(() => createSeedSocialSandbox());
  const [cloudPosts, setCloudPosts] = React.useState<SandboxPost[] | null>(null);
  const [cloudLikedIds, setCloudLikedIds] = React.useState<string[]>([]);
  const [cloudBookmarkedIds, setCloudBookmarkedIds] = React.useState<string[]>([]);
  const [cloudFollowingIds, setCloudFollowingIds] = React.useState<string[]>([]);
  const [usingCloud, setUsingCloud] = React.useState(false);
  const [loadingCloud, setLoadingCloud] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);

  const [filter, setFilter] = React.useState<FeedFilter>("all");
  const [activeTag, setActiveTag] = React.useState<string | null>(null);
  const [composerOpen, setComposerOpen] = React.useState(false);
  const [composerMode, setComposerMode] = React.useState<ComposerMode>("post");
  const [body, setBody] = React.useState("");
  const [hashtagsInput, setHashtagsInput] = React.useState("");
  const [timeframe, setTimeframe] = React.useState("8 weeks");
  const [beforeNote, setBeforeNote] = React.useState("");
  const [afterNote, setAfterNote] = React.useState("");
  const [beforeScanId, setBeforeScanId] = React.useState("");
  const [afterScanId, setAfterScanId] = React.useState("");
  const [beforeImage, setBeforeImage] = React.useState<string | null>(null);
  const [afterImage, setAfterImage] = React.useState<string | null>(null);
  const [beforeScore, setBeforeScore] = React.useState<number | null>(null);
  const [afterScore, setAfterScore] = React.useState<number | null>(null);
  const [selectedAnalysisId, setSelectedAnalysisId] = React.useState("");
  const [uploadFile, setUploadFile] = React.useState<File | null>(null);
  const [uploadError, setUploadError] = React.useState<string | null>(null);
  const [posting, setPosting] = React.useState(false);
  const [reportTargetId, setReportTargetId] = React.useState<string | null>(null);

  React.useEffect(() => {
    setSandbox(readSocialSandbox());
  }, []);

  const loadCloudFeed = React.useCallback(async () => {
    const client = capabilities.readSocial ? supabase() : null;
    if (!client) {
      setUsingCloud(false);
      setCloudPosts(null);
      return;
    }

    setLoadingCloud(true);
    setNotice(null);
    try {
      const rows = await listSocialPosts(client, { kind: "post", limit: 30 });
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

      const hydrated = rows.filter((r) => !r.hashtags.includes("reel")).map((row) => hydrateCloudPost(row, profileMap));

      setCloudPosts(hydrated);
      setCloudLikedIds(((likesRes.data ?? []) as { post_id: string }[]).map((r) => r.post_id));
      setCloudBookmarkedIds(((bookmarksRes.data ?? []) as { post_id: string }[]).map((r) => r.post_id));
      setCloudFollowingIds(((followsRes.data ?? []) as { followee_id: string }[]).map((r) => r.followee_id));
      setUsingCloud(true);
    } catch (err) {
      if (isSocialSchemaMissing(err as { code?: string; message?: string })) {
        setUsingCloud(false);
        setCloudPosts(null);
      } else {
        setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
        setUsingCloud(false);
      }
    } finally {
      setLoadingCloud(false);
    }
  }, [capabilities.readSocial, locale, user]);

  React.useEffect(() => {
    void loadCloudFeed();
  }, [loadCloudFeed]);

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

  const allFeedPosts = React.useMemo(() => {
    if (usingCloud && cloudPosts) return cloudPosts;
    return sandbox.posts.filter((p) => p.kind === "post");
  }, [usingCloud, cloudPosts, sandbox.posts]);

  const filteredPosts = React.useMemo(() => {
    return allFeedPosts.filter((post) => {
      if (activeTag && !post.hashtags.includes(activeTag)) return false;
      if (filter === "following" && !followingSet.has(post.author_id)) return false;
      if (filter === "beforeafter" && !post.beforeAfter && !post.hashtags.includes("beforeafter")) return false;
      if (filter === "scans" && !post.scanShare && !post.hashtags.includes("scanshare")) return false;
      if (filter === "saved" && !bookmarkedSet.has(post.id)) return false;
      return true;
    });
  }, [allFeedPosts, activeTag, filter, followingSet, bookmarkedSet]);

  const selectedScanSummary = React.useMemo<ScanShareCardData | null>(() => {
    if (composerMode !== "scan") return null;
    const match = analyses.find((a) => a.id === selectedAnalysisId) ?? analyses[0];
    if (!match) return null;
    const summary = match.snapshot?.summary;
    const overall10 = typeof summary?.overall === "number" ? summary.overall / 10 : 7.0;
    const pillars = summary?.pillars;
    return {
      profileName: match.profile?.name || match.name || "FaceLab Scan",
      overallScore: overall10,
      harmonyScore: typeof pillars?.harmony === "number" ? pillars.harmony : undefined,
      angularityScore: typeof pillars?.angularity === "number" ? pillars.angularity : undefined,
      dimorphismScore: typeof pillars?.dimorphism === "number" ? pillars.dimorphism : undefined,
    };
  }, [composerMode, analyses, selectedAnalysisId]);

  const updateSandbox = React.useCallback((updater: (prev: SocialSandboxState) => SocialSandboxState) => {
    setSandbox((prev) => {
      const next = updater(prev);
      writeSocialSandbox(next);
      return next;
    });
  }, []);

  const handleFileChange = (files: File[]) => {
    setUploadError(null);
    const file = files[0] ?? null;
    if (!file) {
      setUploadFile(null);
      return;
    }
    if (file.size > SOCIAL_MEDIA_MAX_BYTES) {
      setUploadError(L("Image must be 8 MB or smaller.", "Zdjęcie może mieć maksymalnie 8 MB."));
      setUploadFile(null);
      return;
    }
    setUploadFile(file);
  };

  const handleSelectBeforeAfterScan = async (side: "before" | "after", id: string) => {
    if (side === "before") setBeforeScanId(id);
    else setAfterScanId(id);

    const match = analyses.find((a) => a.id === id);
    if (!match) {
      if (side === "before") {
        setBeforeImage(null);
        setBeforeScore(null);
      } else {
        setAfterImage(null);
        setAfterScore(null);
      }
      return;
    }

    const overall = match.snapshot?.summary?.overall;
    const score = typeof overall === "number" ? Number((overall / 10).toFixed(1)) : null;
    if (side === "before") setBeforeScore(score);
    else setAfterScore(score);

    const frontImg = match.images.find((im) => im.role === "front") ?? match.images[0];
    if (frontImg) {
      const stored = await getImage(frontImg.blobId).catch(() => null);
      const dataUrl = stored ? await downscaleBlobToDataUrl(stored.blob) : null;
      if (side === "before") setBeforeImage(dataUrl);
      else setAfterImage(dataUrl);
    } else if (side === "before") {
      setBeforeImage(null);
    } else {
      setAfterImage(null);
    }
  };

  const handleCustomBeforeAfterPhoto = async (side: "before" | "after", files: File[]) => {
    const file = files[0];
    if (!file) return;
    if (file.size > SOCIAL_MEDIA_MAX_BYTES) {
      setNotice(L("Image must be 8 MB or smaller.", "Zdjęcie może mieć maksymalnie 8 MB."));
      return;
    }
    const dataUrl = await downscaleBlobToDataUrl(file);
    if (!dataUrl) return;
    if (side === "before") setBeforeImage(dataUrl);
    else setAfterImage(dataUrl);
  };

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);

    const extraTags = hashtagsInput
      .split(/[\s,]+/)
      .map((t) => t.trim())
      .filter(Boolean);

    let beforeAfter: BeforeAfterMeta | null = null;
    if (composerMode === "beforeafter") {
      const hasNotes = Boolean(beforeNote.trim() && afterNote.trim());
      const hasImages = Boolean(beforeImage && afterImage);
      const hasScans = Boolean(beforeScanId && afterScanId);
      if (!hasNotes && !hasImages && !hasScans) {
        setNotice(
          L(
            "Select two scans, upload Before/After photos, or add both notes.",
            "Wybierz dwa skany, wgraj zdjęcia Przed/Po albo uzupełnij oba opisy.",
          ),
        );
        return;
      }
      beforeAfter = {
        timeframe: timeframe.trim() || "8 weeks",
        beforeNote: beforeNote.trim() || L("Baseline check-in", "Skan bazowy"),
        afterNote: afterNote.trim() || L("Follow-up check-in", "Skan kontrolny"),
        beforeImage,
        afterImage,
        beforeScanId: beforeScanId || null,
        afterScanId: afterScanId || null,
        beforeScore,
        afterScore,
        scoreScale: beforeScore !== null && afterScore !== null ? "PSL" : null,
      };
    }

    const scanShare = composerMode === "scan" ? selectedScanSummary : null;
    if (composerMode === "scan" && !scanShare) {
      setNotice(
        L(
          "Run a local face scan first to attach a zero-photo score card.",
          "Wykonaj najpierw lokalny skan, aby dołączyć kartę wyników bez zdjęcia.",
        ),
      );
      return;
    }

    setPosting(true);
    try {
      if (usingCloud && capabilities.writeSocial && user) {
        const client = supabase();
        if (!client) throw new Error("Cloud client unavailable.");

        let mediaPath: string | null = null;
        let mediaType: "image" | null = null;
        if (uploadFile) {
          const ext = (uploadFile.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
          const path = `${user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext || "jpg"}`;
          const uploadRes = await client.storage.from(SOCIAL_MEDIA_BUCKET).upload(path, uploadFile, {
            contentType: uploadFile.type || "image/jpeg",
            upsert: false,
          });
          if (uploadRes.error) throw uploadRes.error;
          mediaPath = path;
          mediaType = "image";
        }

        const composedParts = [body.trim()];
        if (beforeAfter) {
          composedParts.push(
            `[Before/After · ${beforeAfter.timeframe}] Before: ${beforeAfter.beforeNote} | After: ${beforeAfter.afterNote}`,
          );
        }
        if (scanShare) {
          composedParts.push(`[Scan Share · ${scanShare.profileName}] Overall ${scanShare.overallScore.toFixed(1)}/10`);
        }

        await createSocialPost(client, {
          authorId: user.id,
          kind: "post",
          body: composedParts.filter(Boolean).join("\n\n").slice(0, MAX_POST_BODY_LENGTH),
          mediaPath,
          mediaType,
          hashtags: extractHashtagsFromText(body, [
            ...extraTags,
            ...(beforeAfter ? ["beforeafter"] : []),
            ...(scanShare ? ["scanshare"] : []),
          ]),
        });
        await loadCloudFeed();
      } else {
        updateSandbox(
          (prev) =>
            createSandboxPost(prev, {
              kind: "post",
              body,
              hashtags: extraTags,
              beforeAfter,
              scanShare,
            }).state,
        );
      }

      setBody("");
      setHashtagsInput("");
      setBeforeNote("");
      setAfterNote("");
      setBeforeScanId("");
      setAfterScanId("");
      setBeforeImage(null);
      setAfterImage(null);
      setBeforeScore(null);
      setAfterScore(null);
      setUploadFile(null);
      setComposerMode("post");
      setComposerOpen(false);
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
      setCloudPosts((prev) =>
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
        await loadCloudFeed();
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
        await loadCloudFeed();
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
        await loadCloudFeed();
      }
    } else {
      updateSandbox((prev) => toggleSandboxFollow(prev, authorId));
    }
  };

  const handleDeletePost = async (postId: string) => {
    if (usingCloud && capabilities.writeSocial && user) {
      const client = supabase();
      if (!client) return;
      try {
        await deleteSocialPost(client, postId);
        setCloudPosts((prev) => (prev ? prev.filter((p) => p.id !== postId) : prev));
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

  const filterButtons: readonly { id: FeedFilter; label: string }[] = [
    { id: "all", label: L("All posts", "Wszystkie") },
    { id: "following", label: L("Following", "Obserwowani") },
    { id: "beforeafter", label: L("Before / After", "Przed / Po") },
    { id: "scans", label: L("Scan shares", "Skany") },
    { id: "saved", label: L("Saved", "Zapisane") },
  ];

  const openComposerWith = (mode: ComposerMode) => {
    setComposerMode(mode);
    setComposerOpen(true);
  };

  return (
    <div className="mx-auto min-w-0 max-w-xl space-y-4" data-testid="community-feed-tab">
      {notice ? (
        <Callout tone="warn" title={L("Notice", "Informacja")}>
          {notice}
        </Callout>
      ) : null}

      {/* Compact Threads/Instagram-style collapsible composer */}
      <div data-testid="feed-composer">
        <Panel className="overflow-hidden rounded-[26px] border border-line/70 bg-panel/90 p-3.5 shadow-sm backdrop-blur-xl sm:p-4">
          {!composerOpen ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent/12 text-xs font-semibold text-accent"
                >
                  {user?.email?.[0]?.toUpperCase() ?? "F"}
                </span>
                <button
                  type="button"
                  onClick={() => openComposerWith("post")}
                  className="focusring min-h-[40px] min-w-0 flex-1 truncate rounded-full border border-line/75 bg-canvas/85 px-4 text-left text-sm text-muted transition-colors hover:border-accent/40 hover:text-ink"
                >
                  {L("Share a progress update or Before/After…", "Podziel się postępem lub efektem Przed/Po…")}
                </button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/55 pt-2.5">
                <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    className="shrink-0 rounded-full"
                    onClick={() => openComposerWith("beforeafter")}
                    leadingIcon={<GitCompareArrows className="h-3.5 w-3.5 text-good" aria-hidden />}
                  >
                    {L("Before / After", "Przed / Po")}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    className="shrink-0 rounded-full"
                    onClick={() => openComposerWith("scan")}
                    leadingIcon={<Sparkles className="h-3.5 w-3.5 text-measured" aria-hidden />}
                  >
                    {L("Scan share", "Karta skanu")}
                  </Button>
                </div>
                {!usingCloud && (
                  <span className="text-[11px] font-medium text-faint">
                    {L("Local mode · offline", "Tryb lokalny · offline")}
                  </span>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto">
                  <Button
                    type="button"
                    size="xs"
                    className="shrink-0 rounded-full"
                    variant={composerMode === "post" ? "primary" : "outline"}
                    onClick={() => setComposerMode("post")}
                  >
                    {L("Post", "Post")}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    className="shrink-0 rounded-full"
                    variant={composerMode === "beforeafter" ? "primary" : "outline"}
                    onClick={() => setComposerMode("beforeafter")}
                    leadingIcon={<GitCompareArrows className="h-3.5 w-3.5" aria-hidden />}
                  >
                    {L("Before / After", "Przed / Po")}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    className="shrink-0 rounded-full"
                    variant={composerMode === "scan" ? "primary" : "outline"}
                    onClick={() => setComposerMode("scan")}
                    leadingIcon={<Sparkles className="h-3.5 w-3.5" aria-hidden />}
                  >
                    {L("Scan share", "Karta skanu")}
                  </Button>
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="rounded-full"
                  aria-label={L("Close composer", "Zamknij edytor")}
                  onClick={() => setComposerOpen(false)}
                >
                  <X className="h-4 w-4" aria-hidden />
                </Button>
              </div>

              <form onSubmit={(e) => void handleCreatePost(e)} className="space-y-3">
                <Textarea
                  rows={3}
                  maxLength={MAX_POST_BODY_LENGTH}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder={L(
                    "Share a skincare tweak, lighting tip, or measurable progress… (use #tags)",
                    "Podziel się zmianą w rutynie, wskazówką lub postępem… (użyj #tagów)",
                  )}
                  aria-label={L("Post body", "Treść posta")}
                />

                {composerMode === "beforeafter" ? (
                  <div className="space-y-3 rounded-2xl border border-line/75 bg-raised/70 p-3">
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      <Field label={L("Before scan (optional)", "Skan Przed (opcjonalnie)")}>
                        <Select
                          aria-label={L("Before scan", "Skan Przed")}
                          value={beforeScanId}
                          onChange={(e) => void handleSelectBeforeAfterScan("before", e.target.value)}
                        >
                          <option value="">{L("Choose saved scan…", "Wybierz zapisany skan…")}</option>
                          {analyses.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name || a.id}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label={L("After scan (optional)", "Skan Po (opcjonalnie)")}>
                        <Select
                          aria-label={L("After scan", "Skan Po")}
                          value={afterScanId}
                          onChange={(e) => void handleSelectBeforeAfterScan("after", e.target.value)}
                        >
                          <option value="">{L("Choose saved scan…", "Wybierz zapisany skan…")}</option>
                          {analyses.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name || a.id}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <FileInput
                        variant="button"
                        accept="image/jpeg,image/png,image/webp"
                        label={L("Upload Before photo", "Wgraj zdjęcie Przed")}
                        onFiles={(files) => void handleCustomBeforeAfterPhoto("before", files)}
                      />
                      <FileInput
                        variant="button"
                        accept="image/jpeg,image/png,image/webp"
                        label={L("Upload After photo", "Wgraj zdjęcie Po")}
                        onFiles={(files) => void handleCustomBeforeAfterPhoto("after", files)}
                      />
                    </div>

                    <div className="grid gap-2.5 sm:grid-cols-2">
                      <div className="sm:col-span-2">
                        <Field label={L("Timeframe", "Przedział czasu")}>
                          <Input
                            value={timeframe}
                            onChange={(e) => setTimeframe(e.target.value)}
                            placeholder={L("e.g. 12 weeks", "np. 12 tygodni")}
                          />
                        </Field>
                      </div>
                      <Field label={L("Before note", "Opis Przed")}>
                        <Textarea
                          rows={2}
                          value={beforeNote}
                          onChange={(e) => setBeforeNote(e.target.value)}
                          placeholder={L("Lighting, posture, skin baseline…", "Światło, postawa, stan skóry…")}
                        />
                      </Field>
                      <Field label={L("After note", "Opis Po")}>
                        <Textarea
                          rows={2}
                          value={afterNote}
                          onChange={(e) => setAfterNote(e.target.value)}
                          placeholder={L("Changes under the same lighting…", "Zmiany w tym samym świetle…")}
                        />
                      </Field>
                    </div>

                    {(beforeImage || afterImage || beforeNote.trim() || afterNote.trim()) && (
                      <BeforeAfterSlider
                        beforeImage={beforeImage}
                        afterImage={afterImage}
                        beforeNote={beforeNote.trim() || undefined}
                        afterNote={afterNote.trim() || undefined}
                        timeframe={timeframe.trim() || undefined}
                        beforeScore={beforeScore}
                        afterScore={afterScore}
                        scoreScale={beforeScore !== null && afterScore !== null ? "PSL" : null}
                        testId="composer-before-after-preview"
                      />
                    )}
                  </div>
                ) : null}

                {composerMode === "scan" ? (
                  <div className="space-y-2 rounded-2xl border border-line/75 bg-raised/70 p-3">
                    {analyses.length > 0 ? (
                      <Field label={L("Attach zero-photo scan summary", "Dołącz podsumowanie skanu (bez zdjęcia)")}>
                        <Select
                          aria-label={L("Choose analysis", "Wybierz analizę")}
                          value={selectedAnalysisId || analyses[0].id}
                          onChange={(e) => setSelectedAnalysisId(e.target.value)}
                        >
                          {analyses.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name || a.id}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    ) : (
                      <p className="text-xs text-muted">
                        {L(
                          "No local scans saved yet. Run a scan in New Analysis to attach a zero-photo score card.",
                          "Brak zapisanych lokalnych skanów. Wykonaj skan, aby dołączyć kartę wyników.",
                        )}
                      </p>
                    )}
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                    <Input
                      className="min-w-0 flex-1 sm:max-w-[220px]"
                      value={hashtagsInput}
                      onChange={(e) => setHashtagsInput(e.target.value)}
                      placeholder={L("Tags: skincare, posture", "Tagi: skincare, postawa")}
                      aria-label={L("Hashtags", "Hashtagi")}
                    />
                    {usingCloud && capabilities.writeSocial ? (
                      <FileInput
                        accept="image/jpeg,image/png,image/webp"
                        label={L("Attach photo", "Dodaj zdjęcie")}
                        fileName={uploadFile?.name}
                        error={uploadError ?? undefined}
                        onFiles={handleFileChange}
                      />
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs text-muted">
                        <ImageIcon className="h-3.5 w-3.5" aria-hidden />
                        {L("Local offline post", "Wpis lokalny offline")}
                      </span>
                    )}
                  </div>

                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    className="rounded-full px-4"
                    loading={posting}
                    leadingIcon={<Send className="h-3.5 w-3.5" aria-hidden />}
                  >
                    {L("Publish", "Opublikuj")}
                  </Button>
                </div>
              </form>
            </div>
          )}
        </Panel>
      </div>

      {/* Single-row scrollable pill filter bar */}
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div
          className="no-scrollbar flex min-w-0 flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5"
          role="group"
          aria-label={L("Feed filter", "Filtr tablicy")}
        >
          {filterButtons.map((btn) => (
            <Button
              key={btn.id}
              type="button"
              size="xs"
              className="min-h-[34px] shrink-0 whitespace-nowrap rounded-full px-3.5"
              variant={filter === btn.id ? "primary" : "outline"}
              onClick={() => setFilter(btn.id)}
            >
              {btn.label}
            </Button>
          ))}
        </div>

        {activeTag ? (
          <Badge tone="accent" className="shrink-0 gap-1">
            #{activeTag}
            <button
              type="button"
              onClick={() => setActiveTag(null)}
              aria-label={L("Clear hashtag filter", "Wyczyść filtr hashtagu")}
              className="ml-1 inline-flex items-center"
            >
              <X className="h-3 w-3" aria-hidden />
            </button>
          </Badge>
        ) : null}
      </div>

      {/* Feed list */}
      {loadingCloud ? (
        <Panel className="p-6 text-center text-sm text-muted">
          {L("Loading community feed…", "Ładowanie tablicy społeczności…")}
        </Panel>
      ) : filteredPosts.length === 0 ? (
        <EmptyState
          title={L("No posts match this filter", "Brak postów pasujących do filtra")}
          description={L(
            "Publish your first update above or clear active filters to browse community posts.",
            "Opublikuj swój pierwszy wpis powyżej lub wyczyść filtry, aby przeglądać posty.",
          )}
        />
      ) : (
        <div className="space-y-4">
          {filteredPosts.map((post) => (
            <PostCard
              key={post.id}
              post={post}
              currentUserId={currentUserId}
              liked={likedSet.has(post.id)}
              bookmarked={bookmarkedSet.has(post.id)}
              following={followingSet.has(post.author_id)}
              mediaUrl={client && post.media_path ? getPublicSocialMediaUrl(client, post.media_path) : null}
              onToggleLike={(id) => void handleToggleLike(id)}
              onToggleBookmark={(id) => void handleToggleBookmark(id)}
              onToggleFollow={(authorId) => void handleToggleFollow(authorId)}
              onDelete={(id) => void handleDeletePost(id)}
              onReport={(id) => setReportTargetId(id)}
              onSelectHashtag={(tag) => setActiveTag(tag)}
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
