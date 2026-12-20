import type {
  ModerationReportRow,
  PublicProfileSummary,
  ReportReason,
  ReportTargetType,
  SocialCommentRow,
  SocialPostRow,
} from "./types";
import { MAX_COMMENT_BODY_LENGTH, MAX_POST_BODY_LENGTH, normalizeHashtags } from "./feed";

export const SOCIAL_SANDBOX_KEY = "facelab.social.sandbox.v1";
export const LOCAL_USER_ID = "local-you";

export type ReelProvider = "youtube" | "vimeo" | "tiktok" | "direct";

export interface ParsedReelMedia {
  provider: ReelProvider;
  embedUrl: string | null;
  videoUrl: string | null;
  sourceUrl: string;
  label: string;
}

export interface ScanShareCardData {
  profileName: string;
  overallScore: number;
  harmonyScore?: number;
  angularityScore?: number;
  dimorphismScore?: number;
  metricCount?: number;
}

export interface BeforeAfterMeta {
  timeframe: string;
  beforeNote: string;
  afterNote: string;
  beforeImage?: string | null;
  afterImage?: string | null;
  beforeScanId?: string | null;
  afterScanId?: string | null;
  beforeScore?: number | null;
  afterScore?: number | null;
  scoreScale?: string | null;
}

export interface SandboxPost extends SocialPostRow {
  author: PublicProfileSummary;
  /** Optional rich attachment for before/after routine check-ins (no raw photo required). */
  beforeAfter?: BeforeAfterMeta | null;
  /** Optional zero-photo scan score summary card. */
  scanShare?: ScanShareCardData | null;
  /** Optional external embed URL for embed-first Reels (YouTube Shorts, TikTok, Vimeo, direct MP4/WebM). */
  embedUrl?: string | null;
}

export interface SandboxComment extends SocialCommentRow {
  author: PublicProfileSummary;
}

export interface SocialSandboxState {
  posts: SandboxPost[];
  comments: SandboxComment[];
  likedPostIds: string[];
  bookmarkedPostIds: string[];
  followingUserIds: string[];
  reports: ModerationReportRow[];
}

export const LOCAL_PROFILE: PublicProfileSummary = {
  id: LOCAL_USER_ID,
  username: "you",
  display_name: "You (Local)",
  avatar_url: null,
};

const SEED_PROFILES: Record<string, PublicProfileSummary> = {
  "seed-maya": {
    id: "seed-maya",
    username: "maya_derma",
    display_name: "Maya K.",
    avatar_url: null,
  },
  "seed-alex": {
    id: "seed-alex",
    username: "alex_metrics",
    display_name: "Alex R.",
    avatar_url: null,
  },
  "seed-tomasz": {
    id: "seed-tomasz",
    username: "tomasz_studio",
    display_name: "Tomasz W.",
    avatar_url: null,
  },
  "seed-nina": {
    id: "seed-nina",
    username: "nina_frame",
    display_name: "Nina S.",
    avatar_url: null,
  },
};

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const VIMEO_ID_RE = /^\d{4,15}$/;
const TIKTOK_ID_RE = /^\d{8,24}$/;
const DIRECT_VIDEO_RE = /\.(mp4|webm|mov)(\?.*)?$/i;
const HASHTAG_RE = /#([a-zA-Z0-9_]{2,32})/g;

/** Extracts normalized hashtags from free-form post text and optional tag input. */
export function extractHashtagsFromText(body: string, extra?: readonly string[]): string[] {
  const found: string[] = [];
  for (const match of body.matchAll(HASHTAG_RE)) {
    if (match[1]) found.push(match[1]);
  }
  if (extra) found.push(...extra);
  return normalizeHashtags(found);
}

/**
 * Parses a user-supplied video URL into a safe, embed-first descriptor.
 * Rejects non-HTTP(S) schemes so untrusted URLs can never execute scripts.
 */
export function parseReelMedia(rawUrl: string | null | undefined): ParsedReelMedia | null {
  const trimmed = (rawUrl ?? "").trim();
  if (!trimmed) return null;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return null;
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, "");

  if (host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be") {
    let videoId: string;
    if (host === "youtu.be") {
      videoId = url.pathname.replace(/^\/+/, "").split("/")[0] ?? "";
    } else if (url.pathname.startsWith("/shorts/")) {
      videoId = url.pathname.slice("/shorts/".length).split("/")[0] ?? "";
    } else if (url.pathname.startsWith("/embed/")) {
      videoId = url.pathname.slice("/embed/".length).split("/")[0] ?? "";
    } else {
      videoId = url.searchParams.get("v") ?? "";
    }
    if (YOUTUBE_ID_RE.test(videoId)) {
      return {
        provider: "youtube",
        embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}`,
        videoUrl: null,
        sourceUrl: url.toString(),
        label: url.pathname.startsWith("/shorts/") ? "YouTube Shorts" : "YouTube",
      };
    }
  }

  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const parts = url.pathname.split("/").filter(Boolean);
    const candidate = parts[parts.length - 1] ?? "";
    if (VIMEO_ID_RE.test(candidate)) {
      return {
        provider: "vimeo",
        embedUrl: `https://player.vimeo.com/video/${candidate}`,
        videoUrl: null,
        sourceUrl: url.toString(),
        label: "Vimeo",
      };
    }
  }

  if (host === "tiktok.com" || host === "m.tiktok.com") {
    const match = url.pathname.match(/\/video\/(\d+)/);
    const id = match?.[1] ?? "";
    if (TIKTOK_ID_RE.test(id)) {
      return {
        provider: "tiktok",
        embedUrl: `https://www.tiktok.com/embed/v2/${id}`,
        videoUrl: null,
        sourceUrl: url.toString(),
        label: "TikTok",
      };
    }
  }

  if (DIRECT_VIDEO_RE.test(url.pathname)) {
    return {
      provider: "direct",
      embedUrl: null,
      videoUrl: url.toString(),
      sourceUrl: url.toString(),
      label: "Direct video",
    };
  }

  return null;
}

/** Finds the first embeddable reel URL inside a post's body text. */
export function findReelUrlInBody(body: string): ParsedReelMedia | null {
  const matches = body.match(/https?:\/\/[^\s<>()]+/g);
  if (!matches) return null;
  for (const candidate of matches) {
    const parsed = parseReelMedia(candidate);
    if (parsed) return parsed;
  }
  return null;
}

export function createSeedSocialSandbox(): SocialSandboxState {
  const posts: SandboxPost[] = [
    {
      id: "seed-post-before-after",
      author_id: "seed-maya",
      author: SEED_PROFILES["seed-maya"],
      kind: "post",
      body: "12-week barrier repair + daily SPF 50 check-in. Same 2m window lighting, neutral lens, zero filter. Even texture and under-eye puffiness improved way more than chasing aggressive actives. #skincare #beforeafter #softmaxing",
      media_path: null,
      media_type: null,
      hashtags: ["skincare", "beforeafter", "softmaxing"],
      like_count: 42,
      comment_count: 2,
      is_hidden: false,
      hidden_reason: null,
      created_at: "2026-12-18T14:20:00.000Z",
      updated_at: "2026-12-18T14:20:00.000Z",
      beforeAfter: {
        timeframe: "12 weeks",
        beforeNote: "Dryness around nasolabial area, uneven morning redness, inconsistent SPF.",
        afterNote: "Calmer skin tone, smoother cheek texture, steady 2m diffused daylight baseline.",
        beforeScore: 6.4,
        afterScore: 7.0,
        scoreScale: "PSL",
      },
      scanShare: null,
      embedUrl: null,
    },
    {
      id: "seed-post-scan-share",
      author_id: "seed-alex",
      author: SEED_PROFILES["seed-alex"],
      kind: "post",
      body: "Sharing my zero-photo FaceLab summary after switching from a 24mm selfie cam to a 2m back-camera capture. Notice how much camera distortion was skewing midface ratios before. #scanshare #photocraft #harmony",
      media_path: null,
      media_type: null,
      hashtags: ["scanshare", "photocraft", "harmony"],
      like_count: 31,
      comment_count: 1,
      is_hidden: false,
      hidden_reason: null,
      created_at: "2026-12-17T18:05:00.000Z",
      updated_at: "2026-12-17T18:05:00.000Z",
      beforeAfter: null,
      scanShare: {
        profileName: "Balanced Reference",
        overallScore: 7.4,
        harmonyScore: 76,
        angularityScore: 71,
        dimorphismScore: 74,
        metricCount: 38,
      },
      embedUrl: null,
    },
    {
      id: "seed-post-grooming",
      author_id: "seed-tomasz",
      author: SEED_PROFILES["seed-tomasz"],
      kind: "post",
      body: "Small grooming lever that paid off immediately: cleaned up stray brow tail hairs without over-thinning and dropped hair sides from a #3 to a tapered #1.5 to balance temple width. #grooming #haircut #softmaxing",
      media_path: null,
      media_type: null,
      hashtags: ["grooming", "haircut", "softmaxing"],
      like_count: 19,
      comment_count: 0,
      is_hidden: false,
      hidden_reason: null,
      created_at: "2026-12-16T09:40:00.000Z",
      updated_at: "2026-12-16T09:40:00.000Z",
      beforeAfter: null,
      scanShare: null,
      embedUrl: null,
    },
    {
      id: "seed-reel-lens-distortion",
      author_id: "seed-nina",
      author: SEED_PROFILES["seed-nina"],
      kind: "reel",
      body: "Why 30cm front-camera selfies widen the nose by 20-30% and how to shoot a repeatable 2m FaceLab baseline in 30 seconds. #reel #photocraft #lighting",
      media_path: null,
      media_type: null,
      hashtags: ["reel", "photocraft", "lighting"],
      like_count: 64,
      comment_count: 1,
      is_hidden: false,
      hidden_reason: null,
      created_at: "2026-12-18T11:00:00.000Z",
      updated_at: "2026-12-18T11:00:00.000Z",
      beforeAfter: null,
      scanShare: null,
      embedUrl: "https://www.youtube.com/shorts/dQw4w9WgXcQ",
    },
    {
      id: "seed-reel-posture-reset",
      author_id: "seed-tomasz",
      author: SEED_PROFILES["seed-tomasz"],
      kind: "reel",
      body: "2-minute cervical posture & chin-tuck drill before side-profile photos so forward head posture stops hiding your submental line. #reel #posture #fitness",
      media_path: null,
      media_type: null,
      hashtags: ["reel", "posture", "fitness"],
      like_count: 51,
      comment_count: 0,
      is_hidden: false,
      hidden_reason: null,
      created_at: "2026-12-15T16:30:00.000Z",
      updated_at: "2026-12-15T16:30:00.000Z",
      beforeAfter: null,
      scanShare: null,
      embedUrl: "https://vimeo.com/76979871",
    },
  ];

  const comments: SandboxComment[] = [
    {
      id: "seed-comment-1",
      post_id: "seed-post-before-after",
      author_id: "seed-alex",
      author: SEED_PROFILES["seed-alex"],
      parent_id: null,
      body: "Keeping lighting identical is huge. Most people think a routine failed when it was just harsh overhead bathroom LEDs.",
      is_hidden: false,
      hidden_reason: null,
      created_at: "2026-12-18T15:02:00.000Z",
    },
    {
      id: "seed-comment-2",
      post_id: "seed-post-before-after",
      author_id: "seed-maya",
      author: SEED_PROFILES["seed-maya"],
      parent_id: "seed-comment-1",
      body: "100%! I put a tiny strip of tape on the floor so distance never changes between monthly check-ins.",
      is_hidden: false,
      hidden_reason: null,
      created_at: "2026-12-18T15:18:00.000Z",
    },
    {
      id: "seed-comment-3",
      post_id: "seed-post-scan-share",
      author_id: "seed-nina",
      author: SEED_PROFILES["seed-nina"],
      parent_id: null,
      body: "Switching to 2x back camera at 2m fixed my side-profile consistency immediately.",
      is_hidden: false,
      hidden_reason: null,
      created_at: "2026-12-17T19:12:00.000Z",
    },
    {
      id: "seed-comment-4",
      post_id: "seed-reel-lens-distortion",
      author_id: "seed-tomasz",
      author: SEED_PROFILES["seed-tomasz"],
      parent_id: null,
      body: "Pinned this for our friend group so everyone submits comparable angles.",
      is_hidden: false,
      hidden_reason: null,
      created_at: "2026-12-18T12:10:00.000Z",
    },
  ];

  return {
    posts,
    comments,
    likedPostIds: ["seed-post-before-after"],
    bookmarkedPostIds: ["seed-post-scan-share"],
    followingUserIds: ["seed-maya"],
    reports: [],
  };
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function getBrowserStorage(): StorageLike | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readSocialSandbox(store: StorageLike | null = getBrowserStorage()): SocialSandboxState {
  if (!store) return createSeedSocialSandbox();
  try {
    const raw = store.getItem(SOCIAL_SANDBOX_KEY);
    if (!raw) return createSeedSocialSandbox();
    const parsed = JSON.parse(raw) as Partial<SocialSandboxState> | null;
    if (!parsed || !Array.isArray(parsed.posts)) return createSeedSocialSandbox();
    return {
      posts: parsed.posts,
      comments: Array.isArray(parsed.comments) ? parsed.comments : [],
      likedPostIds: Array.isArray(parsed.likedPostIds) ? parsed.likedPostIds : [],
      bookmarkedPostIds: Array.isArray(parsed.bookmarkedPostIds) ? parsed.bookmarkedPostIds : [],
      followingUserIds: Array.isArray(parsed.followingUserIds) ? parsed.followingUserIds : [],
      reports: Array.isArray(parsed.reports) ? parsed.reports : [],
    };
  } catch {
    return createSeedSocialSandbox();
  }
}

export function writeSocialSandbox(state: SocialSandboxState, store: StorageLike | null = getBrowserStorage()): void {
  if (!store) return;
  try {
    store.setItem(SOCIAL_SANDBOX_KEY, JSON.stringify(state));
  } catch {
    // Ignore private-mode or quota errors cleanly.
  }
}

export function createSandboxPost(
  state: SocialSandboxState,
  input: {
    kind: "post" | "reel";
    body: string;
    hashtags?: readonly string[];
    beforeAfter?: BeforeAfterMeta | null;
    scanShare?: ScanShareCardData | null;
    embedUrl?: string | null;
    author?: PublicProfileSummary;
  },
): { state: SocialSandboxState; post: SandboxPost } {
  const body = input.body.trim();
  if (body.length > MAX_POST_BODY_LENGTH) {
    throw new Error(`Post body must be at most ${MAX_POST_BODY_LENGTH} characters.`);
  }
  const embedUrl = input.embedUrl?.trim() || null;
  if (input.kind === "reel" && !parseReelMedia(embedUrl)) {
    throw new Error("Reels require a valid YouTube, Vimeo, TikTok, or direct video URL.");
  }
  if (input.kind === "post" && !body && !input.beforeAfter && !input.scanShare) {
    throw new Error("Posts require text or an attached card.");
  }

  const now = new Date().toISOString();
  const id = `local-post-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const author = input.author ?? LOCAL_PROFILE;
  const tags = extractHashtagsFromText(body, [
    ...(input.hashtags ?? []),
    ...(input.kind === "reel" ? ["reel"] : []),
    ...(input.beforeAfter ? ["beforeafter"] : []),
    ...(input.scanShare ? ["scanshare"] : []),
  ]);

  const post: SandboxPost = {
    id,
    author_id: author.id,
    author,
    kind: input.kind,
    body,
    media_path: null,
    media_type: null,
    hashtags: tags,
    like_count: 0,
    comment_count: 0,
    is_hidden: false,
    hidden_reason: null,
    created_at: now,
    updated_at: now,
    beforeAfter: input.beforeAfter ?? null,
    scanShare: input.scanShare ?? null,
    embedUrl,
  };

  return {
    post,
    state: {
      ...state,
      posts: [post, ...state.posts],
    },
  };
}

export function deleteSandboxPost(state: SocialSandboxState, postId: string): SocialSandboxState {
  return {
    ...state,
    posts: state.posts.filter((p) => p.id !== postId),
    comments: state.comments.filter((c) => c.post_id !== postId),
    likedPostIds: state.likedPostIds.filter((id) => id !== postId),
    bookmarkedPostIds: state.bookmarkedPostIds.filter((id) => id !== postId),
  };
}

export function toggleSandboxLike(state: SocialSandboxState, postId: string): SocialSandboxState {
  const liked = state.likedPostIds.includes(postId);
  return {
    ...state,
    likedPostIds: liked ? state.likedPostIds.filter((id) => id !== postId) : [...state.likedPostIds, postId],
    posts: state.posts.map((p) =>
      p.id === postId ? { ...p, like_count: Math.max(0, p.like_count + (liked ? -1 : 1)) } : p,
    ),
  };
}

export function toggleSandboxBookmark(state: SocialSandboxState, postId: string): SocialSandboxState {
  const saved = state.bookmarkedPostIds.includes(postId);
  return {
    ...state,
    bookmarkedPostIds: saved
      ? state.bookmarkedPostIds.filter((id) => id !== postId)
      : [...state.bookmarkedPostIds, postId],
  };
}

export function toggleSandboxFollow(state: SocialSandboxState, userId: string): SocialSandboxState {
  if (!userId || userId === LOCAL_USER_ID) return state;
  const following = state.followingUserIds.includes(userId);
  return {
    ...state,
    followingUserIds: following
      ? state.followingUserIds.filter((id) => id !== userId)
      : [...state.followingUserIds, userId],
  };
}

export function addSandboxComment(
  state: SocialSandboxState,
  input: { postId: string; body: string; parentId?: string | null; author?: PublicProfileSummary },
): { state: SocialSandboxState; comment: SandboxComment } {
  const body = input.body.trim();
  if (!body || body.length > MAX_COMMENT_BODY_LENGTH) {
    throw new Error(`Comment must be between 1 and ${MAX_COMMENT_BODY_LENGTH} characters.`);
  }
  const author = input.author ?? LOCAL_PROFILE;
  const comment: SandboxComment = {
    id: `local-comment-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    post_id: input.postId,
    author_id: author.id,
    author,
    parent_id: input.parentId ?? null,
    body,
    is_hidden: false,
    hidden_reason: null,
    created_at: new Date().toISOString(),
  };
  return {
    comment,
    state: {
      ...state,
      comments: [...state.comments, comment],
      posts: state.posts.map((p) => (p.id === input.postId ? { ...p, comment_count: p.comment_count + 1 } : p)),
    },
  };
}

export function deleteSandboxComment(state: SocialSandboxState, commentId: string): SocialSandboxState {
  const target = state.comments.find((c) => c.id === commentId);
  if (!target) return state;
  return {
    ...state,
    comments: state.comments.filter((c) => c.id !== commentId),
    posts: state.posts.map((p) =>
      p.id === target.post_id ? { ...p, comment_count: Math.max(0, p.comment_count - 1) } : p,
    ),
  };
}

export function fileSandboxReport(
  state: SocialSandboxState,
  input: { targetType: ReportTargetType; targetId: string; reason: ReportReason; details?: string | null },
): SocialSandboxState {
  const report: ModerationReportRow = {
    id: `local-report-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    reporter_id: LOCAL_USER_ID,
    target_type: input.targetType,
    target_id: input.targetId,
    reason: input.reason,
    details: input.details?.trim() || null,
    status: "open",
    resolved_by: null,
    resolution_note: null,
    created_at: new Date().toISOString(),
    resolved_at: null,
  };
  return {
    ...state,
    reports: [report, ...state.reports],
  };
}

/** Converts a Cloud SocialPostRow into a displayable SandboxPost using optional profile lookup. */
export function hydrateCloudPost(
  row: SocialPostRow,
  profilesById: ReadonlyMap<string, PublicProfileSummary>,
): SandboxPost {
  const author = profilesById.get(row.author_id) ?? {
    id: row.author_id,
    username: `member_${row.author_id.slice(0, 6)}`,
    display_name: null,
    avatar_url: null,
  };
  const parsedEmbed = findReelUrlInBody(row.body);
  return {
    ...row,
    author,
    embedUrl: parsedEmbed?.sourceUrl ?? null,
  };
}
