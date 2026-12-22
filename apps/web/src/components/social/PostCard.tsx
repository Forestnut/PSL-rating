import * as React from "react";
import { Link } from "react-router";
import {
  Bookmark,
  ExternalLink,
  Flag,
  Heart,
  MessageSquare,
  Play,
  Share2,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Indicators";
import { Panel } from "@/components/ui/Surfaces";
import { pickLocale, useLocale } from "@/lib/i18n";
import { parseReelMedia, type SandboxPost } from "@/lib/social/sandbox";
import { cn } from "@/lib/utils";
import { BeforeAfterSlider } from "./BeforeAfterSlider";

export interface PostCardProps {
  post: SandboxPost;
  currentUserId: string;
  liked: boolean;
  bookmarked: boolean;
  following: boolean;
  mediaUrl?: string | null;
  onToggleLike: (postId: string) => void;
  onToggleBookmark: (postId: string) => void;
  onToggleFollow: (authorId: string) => void;
  onDelete?: (postId: string) => void;
  onReport: (postId: string) => void;
  onSelectHashtag?: (tag: string) => void;
  showDetailLink?: boolean;
}

function formatShortDate(iso: string, locale: "en" | "pl"): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  try {
    return new Intl.DateTimeFormat(locale === "pl" ? "pl-PL" : "en-US", {
      month: "short",
      day: "numeric",
    }).format(new Date(ts));
  } catch {
    return iso.slice(0, 10);
  }
}

function AuthorAvatar({ name, avatarUrl }: { name: string; avatarUrl: string | null }) {
  const initial = (name.trim()[0] ?? "F").toUpperCase();
  if (avatarUrl) {
    return (
      <img
        src={avatarUrl}
        alt={name}
        className="h-9 w-9 shrink-0 rounded-full border border-line object-cover"
        loading="lazy"
      />
    );
  }
  return (
    <div
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line bg-raised text-sm font-semibold text-ink"
      aria-hidden
    >
      {initial}
    </div>
  );
}

const QUICK_REACTIONS = [
  { id: "fire", emoji: "🔥", labelEn: "Fire", labelPl: "Ogień" },
  { id: "clap", emoji: "👏", labelEn: "Respect", labelPl: "Szacun" },
  { id: "spark", emoji: "✨", labelEn: "Glow-up", labelPl: "Glow-up" },
] as const;

export function PostCard({
  post,
  currentUserId,
  liked,
  bookmarked,
  following,
  mediaUrl,
  onToggleLike,
  onToggleBookmark,
  onToggleFollow,
  onDelete,
  onReport,
  onSelectHashtag,
  showDetailLink = true,
}: PostCardProps) {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });

  const [embedActive, setEmbedActive] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const [myReactions, setMyReactions] = React.useState<Record<string, boolean>>({});

  const isOwn = post.author_id === currentUserId;
  const authorLabel = post.author.display_name || `@${post.author.username}`;
  const reelMedia = React.useMemo(() => parseReelMedia(post.embedUrl), [post.embedUrl]);

  const toggleQuickReaction = (reactionId: string) => {
    setMyReactions((prev) => ({ ...prev, [reactionId]: !prev[reactionId] }));
  };

  const handleCopyLink = async () => {
    const path = `/post/${encodeURIComponent(post.id)}`;
    const url = typeof window !== "undefined" ? `${window.location.origin}${path}` : path;
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(url);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      }
    } catch {
      // Ignore clipboard failures in restricted environments.
    }
  };

  return (
    <article data-testid={`social-post-${post.id}`} className="min-w-0">
      <Panel className="min-w-0 overflow-hidden rounded-[28px] border border-line/70 bg-panel/90 shadow-[0_8px_28px_rgba(15,23,42,0.06)] backdrop-blur-xl">
        {/* Threads/Instagram-style Header */}
        <div className="flex items-center justify-between gap-2.5 px-4 pb-3 pt-4 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <AuthorAvatar name={authorLabel} avatarUrl={post.author.avatar_url} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-sm font-semibold text-ink">{authorLabel}</span>
                {post.kind === "reel" ? <Badge tone="accent">{L("Reel", "Rolka")}</Badge> : null}
                {post.beforeAfter ? <Badge tone="good">{L("Before / After", "Przed / Po")}</Badge> : null}
                {post.scanShare ? <Badge tone="measured">{L("Scan Share", "Skan")}</Badge> : null}
              </div>
              <p className="truncate text-xs text-faint">
                @{post.author.username} · {formatShortDate(post.created_at, locale)}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {!isOwn ? (
              <Button
                type="button"
                size="xs"
                className="rounded-full px-3"
                variant={following ? "secondary" : "outline"}
                onClick={() => onToggleFollow(post.author_id)}
                aria-pressed={following}
                leadingIcon={
                  following ? (
                    <UserCheck className="h-3.5 w-3.5 text-good" aria-hidden />
                  ) : (
                    <UserPlus className="h-3.5 w-3.5" aria-hidden />
                  )
                }
              >
                {following ? L("Following", "Obserwujesz") : L("Follow", "Obserwuj")}
              </Button>
            ) : onDelete ? (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="rounded-full"
                onClick={() => onDelete(post.id)}
                aria-label={L("Delete post", "Usuń post")}
                leadingIcon={<Trash2 className="h-3.5 w-3.5 text-bad" aria-hidden />}
              >
                {L("Delete", "Usuń")}
              </Button>
            ) : null}
          </div>
        </div>

        {/* Large visual showcase first (Before / After interactive slider, Scan card, Media, or Reel) */}
        {post.beforeAfter ? (
          <div className="px-2.5 sm:px-3.5" data-testid={`before-after-${post.id}`}>
            <BeforeAfterSlider
              beforeImage={post.beforeAfter.beforeImage}
              afterImage={post.beforeAfter.afterImage}
              beforeNote={post.beforeAfter.beforeNote}
              afterNote={post.beforeAfter.afterNote}
              timeframe={post.beforeAfter.timeframe}
              beforeScore={post.beforeAfter.beforeScore}
              afterScore={post.beforeAfter.afterScore}
              scoreScale={post.beforeAfter.scoreScale}
            />
          </div>
        ) : null}

        {post.scanShare ? (
          <div className="px-4 sm:px-5" data-testid={`scan-share-${post.id}`}>
            <div className="rounded-2xl border border-line/70 bg-canvas/80 p-3.5">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                  <Sparkles className="h-3.5 w-3.5 text-measured" aria-hidden />
                  {L("Zero-photo FaceLab Scan Summary", "Podsumowanie skanu FaceLab (bez zdjęcia)")}
                </span>
                <Badge tone="measured">{post.scanShare.profileName}</Badge>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-xl border border-line/65 bg-panel px-3 py-2">
                  <p className="text-[11px] text-muted">{L("Overall", "Ogólny")}</p>
                  <p className="font-mono text-base font-semibold text-ink">
                    {post.scanShare.overallScore.toFixed(1)}/10
                  </p>
                </div>
                {post.scanShare.harmonyScore !== undefined ? (
                  <div className="rounded-xl border border-line/65 bg-panel px-3 py-2">
                    <p className="text-[11px] text-muted">{L("Harmony", "Harmonia")}</p>
                    <p className="font-mono text-base font-semibold text-ink">
                      {Math.round(post.scanShare.harmonyScore)}
                    </p>
                  </div>
                ) : null}
                {post.scanShare.angularityScore !== undefined ? (
                  <div className="rounded-xl border border-line/65 bg-panel px-3 py-2">
                    <p className="text-[11px] text-muted">{L("Angularity", "Kątowość")}</p>
                    <p className="font-mono text-base font-semibold text-ink">
                      {Math.round(post.scanShare.angularityScore)}
                    </p>
                  </div>
                ) : null}
                {post.scanShare.dimorphismScore !== undefined ? (
                  <div className="rounded-xl border border-line/65 bg-panel px-3 py-2">
                    <p className="text-[11px] text-muted">{L("Dimorphism", "Dymorfizm")}</p>
                    <p className="font-mono text-base font-semibold text-ink">
                      {Math.round(post.scanShare.dimorphismScore)}
                    </p>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}

        {mediaUrl && post.media_type === "image" ? (
          <div className="px-2.5 sm:px-3.5">
            <div className="overflow-hidden rounded-2xl border border-line/70 bg-raised">
              <img
                src={mediaUrl}
                alt={L("Post attachment", "Załącznik do posta")}
                className="max-h-[460px] w-full object-cover"
                loading="lazy"
              />
            </div>
          </div>
        ) : null}

        {mediaUrl && post.media_type === "video" ? (
          <div className="px-2.5 sm:px-3.5">
            <div className="overflow-hidden rounded-2xl border border-line/70 bg-canvas">
              <video controls playsInline preload="metadata" className="max-h-[460px] w-full" src={mediaUrl} />
            </div>
          </div>
        ) : null}

        {reelMedia ? (
          <div className="px-2.5 sm:px-3.5" data-testid={`reel-player-${post.id}`}>
            <div className="overflow-hidden rounded-2xl border border-line/70 bg-raised">
              {reelMedia.videoUrl ? (
                <video
                  controls
                  playsInline
                  preload="metadata"
                  className="max-h-[460px] w-full"
                  src={reelMedia.videoUrl}
                />
              ) : embedActive && reelMedia.embedUrl ? (
                <div className="aspect-video w-full bg-canvas">
                  <iframe
                    src={reelMedia.embedUrl}
                    title={L("Embedded reel video", "Osadzone wideo rolki")}
                    className="h-full w-full"
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                  />
                </div>
              ) : (
                <div className="flex flex-col items-center justify-between gap-3 p-5 sm:flex-row">
                  <div className="space-y-1 text-center sm:text-left">
                    <Badge tone="accent">{reelMedia.label}</Badge>
                    <p className="text-xs text-muted">
                      {L(
                        "Embed-first player: loads external video only when you click Play.",
                        "Odtwarzacz embed-first: ładuje zewnętrzne wideo dopiero po kliknięciu Odtwórz.",
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      className="rounded-full"
                      onClick={() => setEmbedActive(true)}
                      leadingIcon={<Play className="h-3.5 w-3.5" aria-hidden />}
                    >
                      {L("Play embed", "Odtwórz")}
                    </Button>
                    <a
                      href={reelMedia.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-8 items-center gap-1 rounded-full border border-line px-3 text-xs font-medium text-ink hover:bg-panel"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                      {L("Source", "Źródło")}
                    </a>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : null}

        {/* Caption & Hashtags */}
        <div className="space-y-2.5 px-4 pt-3.5 sm:px-5">
          {post.body ? (
            <p className="whitespace-pre-line break-words text-sm leading-relaxed text-ink">{post.body}</p>
          ) : null}

          {post.hashtags.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {post.hashtags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => onSelectHashtag?.(tag)}
                  className="rounded-full border border-line/70 bg-canvas/80 px-2.5 py-0.5 text-xs font-medium text-accent transition-colors hover:border-accent"
                >
                  #{tag}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {/* Instagram/Threads Actions + Quick Reactions */}
        <div className="mt-3 space-y-2.5 border-t border-line/60 px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              <Button
                type="button"
                size="xs"
                className="min-h-[36px] rounded-full px-3 sm:min-h-0"
                variant={liked ? "secondary" : "ghost"}
                onClick={() => onToggleLike(post.id)}
                aria-pressed={liked}
                data-testid={`like-post-${post.id}`}
                leadingIcon={<Heart className={cn("h-4 w-4", liked ? "fill-bad text-bad" : "")} aria-hidden />}
              >
                {post.like_count}
              </Button>

              {showDetailLink ? (
                <Link
                  to={`/post/${encodeURIComponent(post.id)}`}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3 text-xs font-medium text-muted transition-colors hover:bg-raised hover:text-ink sm:min-h-[28px]"
                  data-testid={`open-post-${post.id}`}
                >
                  <MessageSquare className="h-4 w-4" aria-hidden />
                  <span>{post.comment_count}</span>
                </Link>
              ) : (
                <span className="inline-flex min-h-[36px] items-center gap-1.5 px-3 text-xs text-muted sm:min-h-[28px]">
                  <MessageSquare className="h-4 w-4" aria-hidden />
                  <span>{post.comment_count}</span>
                </span>
              )}

              <Button
                type="button"
                size="xs"
                className="min-h-[36px] rounded-full px-3 sm:min-h-0"
                variant="ghost"
                onClick={() => void handleCopyLink()}
                leadingIcon={<Share2 className="h-4 w-4" aria-hidden />}
              >
                {copied ? L("Copied", "Skopiowano") : L("Share", "Udostępnij")}
              </Button>
            </div>

            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="xs"
                className="min-h-[36px] rounded-full px-2.5 sm:min-h-0"
                variant={bookmarked ? "secondary" : "ghost"}
                onClick={() => onToggleBookmark(post.id)}
                aria-pressed={bookmarked}
                data-testid={`bookmark-post-${post.id}`}
                leadingIcon={
                  <Bookmark className={cn("h-4 w-4", bookmarked ? "fill-accent text-accent" : "")} aria-hidden />
                }
              >
                {bookmarked ? L("Saved", "Zapisano") : L("Save", "Zapisz")}
              </Button>

              <Button
                type="button"
                size="xs"
                className="min-h-[36px] rounded-full px-2 sm:min-h-0"
                variant="ghost"
                onClick={() => onReport(post.id)}
                aria-label={L("Report post", "Zgłoś post")}
                leadingIcon={<Flag className="h-3.5 w-3.5 text-muted" aria-hidden />}
              />
            </div>
          </div>

          {/* Quick Reactions Pill Row */}
          <div
            className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto"
            data-testid={`quick-reactions-${post.id}`}
            role="group"
            aria-label={L("Quick reactions", "Szybkie reakcje")}
          >
            {QUICK_REACTIONS.map((rx) => {
              const active = Boolean(myReactions[rx.id]);
              return (
                <button
                  key={rx.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleQuickReaction(rx.id)}
                  className={cn(
                    "focusring inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium transition-all",
                    active
                      ? "border-accent/50 bg-accent/12 text-ink shadow-sm"
                      : "border-line/70 bg-canvas/75 text-muted hover:border-faint/60 hover:text-ink",
                  )}
                >
                  <span aria-hidden>{rx.emoji}</span>
                  <span>{L(rx.labelEn, rx.labelPl)}</span>
                  {active && <span className="numeric text-[11px] font-semibold text-accent">+1</span>}
                </button>
              );
            })}
          </div>
        </div>
      </Panel>
    </article>
  );
}
