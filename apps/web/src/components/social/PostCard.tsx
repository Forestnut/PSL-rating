import * as React from "react";
import { Link } from "react-router";
import {
  Bookmark,
  ExternalLink,
  Flag,
  GitCompareArrows,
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

  const isOwn = post.author_id === currentUserId;
  const authorLabel = post.author.display_name || `@${post.author.username}`;
  const reelMedia = React.useMemo(() => parseReelMedia(post.embedUrl), [post.embedUrl]);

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
    <article data-testid={`social-post-${post.id}`}>
      <Panel className="space-y-4 p-4 sm:p-5">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <AuthorAvatar name={authorLabel} avatarUrl={post.author.avatar_url} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-sm font-semibold text-ink">{authorLabel}</span>
                <span className="text-xs text-muted">@{post.author.username}</span>
                {post.kind === "reel" ? <Badge tone="accent">{L("Reel", "Rolka")}</Badge> : null}
                {post.beforeAfter ? <Badge tone="good">{L("Before / After", "Przed / Po")}</Badge> : null}
                {post.scanShare ? <Badge tone="measured">{L("Scan Share", "Udostępniony skan")}</Badge> : null}
              </div>
              <p className="text-xs text-faint">{formatShortDate(post.created_at, locale)}</p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {!isOwn ? (
              <Button
                type="button"
                size="xs"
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
                onClick={() => onDelete(post.id)}
                aria-label={L("Delete post", "Usuń post")}
                leadingIcon={<Trash2 className="h-3.5 w-3.5 text-bad" aria-hidden />}
              >
                {L("Delete", "Usuń")}
              </Button>
            ) : null}
          </div>
        </div>

        {/* Body */}
        {post.body ? <p className="whitespace-pre-line text-sm leading-relaxed text-ink">{post.body}</p> : null}

        {/* Before / After structured card */}
        {post.beforeAfter ? (
          <div className="rounded-xl border border-line bg-raised p-3.5" data-testid={`before-after-${post.id}`}>
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                <GitCompareArrows className="h-3.5 w-3.5 text-good" aria-hidden />
                {L("Lighting-matched check-in", "Porównanie w spójnym świetle")}
              </span>
              <Badge tone="neutral">{post.beforeAfter.timeframe}</Badge>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-line bg-panel p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">{L("Before", "Przed")}</p>
                <p className="mt-1 text-xs leading-relaxed text-ink">{post.beforeAfter.beforeNote}</p>
              </div>
              <div className="rounded-lg border border-line bg-panel p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-good">{L("After", "Po")}</p>
                <p className="mt-1 text-xs leading-relaxed text-ink">{post.beforeAfter.afterNote}</p>
              </div>
            </div>
          </div>
        ) : null}

        {/* Zero-photo Scan Share card */}
        {post.scanShare ? (
          <div className="rounded-xl border border-line bg-raised p-3.5" data-testid={`scan-share-${post.id}`}>
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                <Sparkles className="h-3.5 w-3.5 text-measured" aria-hidden />
                {L("Zero-photo FaceLab Scan Summary", "Podsumowanie skanu FaceLab (bez zdjęcia)")}
              </span>
              <Badge tone="measured">{post.scanShare.profileName}</Badge>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-lg border border-line bg-panel px-3 py-2">
                <p className="text-xs text-muted">{L("Overall", "Ogólny")}</p>
                <p className="font-mono text-base font-semibold text-ink">
                  {post.scanShare.overallScore.toFixed(1)}/10
                </p>
              </div>
              {post.scanShare.harmonyScore !== undefined ? (
                <div className="rounded-lg border border-line bg-panel px-3 py-2">
                  <p className="text-xs text-muted">{L("Harmony", "Harmonia")}</p>
                  <p className="font-mono text-base font-semibold text-ink">
                    {Math.round(post.scanShare.harmonyScore)}
                  </p>
                </div>
              ) : null}
              {post.scanShare.angularityScore !== undefined ? (
                <div className="rounded-lg border border-line bg-panel px-3 py-2">
                  <p className="text-xs text-muted">{L("Angularity", "Kątowość")}</p>
                  <p className="font-mono text-base font-semibold text-ink">
                    {Math.round(post.scanShare.angularityScore)}
                  </p>
                </div>
              ) : null}
              {post.scanShare.dimorphismScore !== undefined ? (
                <div className="rounded-lg border border-line bg-panel px-3 py-2">
                  <p className="text-xs text-muted">{L("Dimorphism", "Dymorfizm")}</p>
                  <p className="font-mono text-base font-semibold text-ink">
                    {Math.round(post.scanShare.dimorphismScore)}
                  </p>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Uploaded Cloud media */}
        {mediaUrl && post.media_type === "image" ? (
          <div className="overflow-hidden rounded-xl border border-line bg-raised">
            <img
              src={mediaUrl}
              alt={L("Post attachment", "Załącznik do posta")}
              className="max-h-96 w-full object-cover"
              loading="lazy"
            />
          </div>
        ) : null}

        {mediaUrl && post.media_type === "video" ? (
          <div className="overflow-hidden rounded-xl border border-line bg-canvas">
            <video controls playsInline preload="metadata" className="max-h-[460px] w-full" src={mediaUrl} />
          </div>
        ) : null}

        {/* Embed-first Reel player */}
        {reelMedia ? (
          <div
            className="overflow-hidden rounded-xl border border-line bg-raised"
            data-testid={`reel-player-${post.id}`}
          >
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
                    onClick={() => setEmbedActive(true)}
                    leadingIcon={<Play className="h-3.5 w-3.5" aria-hidden />}
                  >
                    {L("Play embed", "Odtwórz")}
                  </Button>
                  <a
                    href={reelMedia.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-line px-2.5 text-xs font-medium text-ink hover:bg-panel"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                    {L("Source", "Źródło")}
                  </a>
                </div>
              </div>
            )}
          </div>
        ) : null}

        {/* Hashtags */}
        {post.hashtags.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {post.hashtags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => onSelectHashtag?.(tag)}
                className="rounded-md border border-line bg-raised px-2 py-0.5 text-xs font-medium text-accent hover:border-accent"
              >
                #{tag}
              </button>
            ))}
          </div>
        ) : null}

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              variant={liked ? "secondary" : "ghost"}
              onClick={() => onToggleLike(post.id)}
              aria-pressed={liked}
              data-testid={`like-post-${post.id}`}
              leadingIcon={<Heart className={cn("h-3.5 w-3.5", liked ? "fill-bad text-bad" : "")} aria-hidden />}
            >
              {post.like_count}
            </Button>

            {showDetailLink ? (
              <Link
                to={`/post/${encodeURIComponent(post.id)}`}
                className="inline-flex h-6 items-center gap-1 rounded-lg px-2 text-sm font-medium text-muted hover:bg-raised hover:text-ink"
                data-testid={`open-post-${post.id}`}
              >
                <MessageSquare className="h-3.5 w-3.5" aria-hidden />
                <span>{post.comment_count}</span>
              </Link>
            ) : (
              <span className="inline-flex h-6 items-center gap-1 px-2 text-sm text-muted">
                <MessageSquare className="h-3.5 w-3.5" aria-hidden />
                <span>{post.comment_count}</span>
              </span>
            )}

            <Button
              type="button"
              size="xs"
              variant={bookmarked ? "secondary" : "ghost"}
              onClick={() => onToggleBookmark(post.id)}
              aria-pressed={bookmarked}
              data-testid={`bookmark-post-${post.id}`}
              leadingIcon={
                <Bookmark className={cn("h-3.5 w-3.5", bookmarked ? "fill-accent text-accent" : "")} aria-hidden />
              }
            >
              {bookmarked ? L("Saved", "Zapisano") : L("Save", "Zapisz")}
            </Button>

            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => void handleCopyLink()}
              leadingIcon={<Share2 className="h-3.5 w-3.5" aria-hidden />}
            >
              {copied ? L("Copied", "Skopiowano") : L("Share", "Udostępnij")}
            </Button>
          </div>

          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => onReport(post.id)}
            aria-label={L("Report post", "Zgłoś post")}
            leadingIcon={<Flag className="h-3.5 w-3.5 text-muted" aria-hidden />}
          >
            {L("Report", "Zgłoś")}
          </Button>
        </div>
      </Panel>
    </article>
  );
}
