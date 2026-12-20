import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import * as React from "react";
import { MemoryRouter, type RouteObject } from "react-router";
import { NAV_ICONS } from "@/components/layout/navIcons";
import { CONFIG_NAV, WORKSPACE_NAV, localizedNavDescription, localizedNavLabel } from "@/components/layout/navigation";
import CommunityPage, {
  BOOKMARKS_KEY,
  COMMUNITY_GUIDES,
  CREATOR_PROTOCOLS,
  ROADMAP_LIVE,
  ROADMAP_PLANNED,
  filterCommunityGuides,
  isBookmarked,
  readBookmarks,
  saveBookmarks,
  toggleBookmark,
} from "@/pages/Community";
import ForumThreadPage from "@/pages/ForumThread";
import PostDetailPage from "@/pages/PostDetail";
import {
  FORUM_CATEGORIES,
  SEED_CURATED_PRODUCTS,
  addSandboxProductReview,
  addSandboxReply,
  createSandboxThread,
  createSeedCatalogSandbox,
  createSeedForumSandbox,
  filterCuratedProducts,
  markSandboxForumSolution,
  searchForumThreads,
  toggleSandboxGuideStep,
  voteSandboxForumTarget,
} from "@/lib/social/forumGuidesSandbox";
import {
  addSandboxComment,
  createSandboxPost,
  createSeedSocialSandbox,
  deleteSandboxComment,
  deleteSandboxPost,
  fileSandboxReport,
  parseReelMedia,
  toggleSandboxBookmark,
  toggleSandboxFollow,
  toggleSandboxLike,
} from "@/lib/social/sandbox";
import { routes } from "@/router";

const normalizeHtml = (html: string): string =>
  html
    .replace(/<!--.*?-->/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'");

const visibleText = (html: string): string =>
  normalizeHtml(html)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const memoryStorage = () => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
};

const collectPaths = (list: readonly RouteObject[], prefix = ""): string[] => {
  const out: string[] = [];
  for (const route of list) {
    const next = route.path ? `${prefix}/${route.path}`.replace(/\/+/g, "/") : prefix;
    if (route.path) out.push(next);
    if (route.children) out.push(...collectPaths(route.children, next));
  }
  return out;
};

describe("Community bookmark helpers and catalog", () => {
  it("toggles and persists bookmarks immutably with safe storage fallbacks", () => {
    const initial: readonly string[] = ["skin-barrier-retinoid-spf"];
    const added = toggleBookmark(initial, "posture-neck-alignment");
    expect(added).toEqual(["skin-barrier-retinoid-spf", "posture-neck-alignment"]);
    expect(initial).toEqual(["skin-barrier-retinoid-spf"]);
    expect(isBookmarked(added, "posture-neck-alignment")).toBe(true);
    expect(isBookmarked(initial, "posture-neck-alignment")).toBe(false);

    const removed = toggleBookmark(added, "skin-barrier-retinoid-spf");
    expect(removed).toEqual(["posture-neck-alignment"]);
    expect(added).toEqual(["skin-barrier-retinoid-spf", "posture-neck-alignment"]);
    expect(isBookmarked(removed, "skin-barrier-retinoid-spf")).toBe(false);

    expect(toggleBookmark(removed, "   ")).toEqual(["posture-neck-alignment"]);

    const store = memoryStorage();
    expect(readBookmarks(store)).toEqual([]);
    saveBookmarks(added, store);
    expect(readBookmarks(store)).toEqual(added);

    store.setItem(BOOKMARKS_KEY, '["a", 123, "a", "", "b"]');
    expect(readBookmarks(store)).toEqual(["a", "b"]);

    store.setItem(BOOKMARKS_KEY, "{not-json");
    expect(readBookmarks(store)).toEqual([]);
    expect(readBookmarks(null)).toEqual([]);

    const throwingStore = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("quota");
      },
    };
    expect(readBookmarks(throwingStore)).toEqual([]);
    expect(() => saveBookmarks(["a"], throwingStore)).not.toThrow();
    expect(() => saveBookmarks(["a"], null)).not.toThrow();
  });

  it("includes 8+ bilingual guides across soft-maxing, photo-craft, and structural tags", () => {
    expect(COMMUNITY_GUIDES.length).toBeGreaterThanOrEqual(8);
    const ids = new Set<string>();
    const tags = new Set<string>();

    for (const guide of COMMUNITY_GUIDES) {
      expect(ids.has(guide.id)).toBe(false);
      ids.add(guide.id);
      tags.add(guide.tag);
      expect(guide.title.en.trim().length).toBeGreaterThan(5);
      expect(guide.title.pl.trim().length).toBeGreaterThan(5);
      expect(guide.summary.en.trim().length).toBeGreaterThan(10);
      expect(guide.summary.pl.trim().length).toBeGreaterThan(10);
      expect(guide.honestNote.en.trim().length).toBeGreaterThan(10);
      expect(guide.honestNote.pl.trim().length).toBeGreaterThan(10);
      expect(guide.steps.length).toBeGreaterThanOrEqual(3);
      expect(guide.links.length).toBeGreaterThanOrEqual(1);
    }

    expect(tags.has("soft-maxing")).toBe(true);
    expect(tags.has("photo-craft")).toBe(true);
    expect(tags.has("structural")).toBe(true);

    expect(filterCommunityGuides(COMMUNITY_GUIDES, { filter: "structural" }).every((g) => !g.actionable)).toBe(true);
    expect(
      filterCommunityGuides(COMMUNITY_GUIDES, {
        filter: "saved",
        bookmarkedIds: ["skin-barrier-retinoid-spf"],
      }).map((g) => g.id),
    ).toEqual(["skin-barrier-retinoid-spf"]);
    expect(filterCommunityGuides(COMMUNITY_GUIDES, { query: "retinoid" }).map((g) => g.id)).toContain(
      "skin-barrier-retinoid-spf",
    );

    expect(CREATOR_PROTOCOLS.length).toBe(4);
    expect(ROADMAP_LIVE.length).toBeGreaterThanOrEqual(5);
    expect(ROADMAP_PLANNED.length).toBeGreaterThanOrEqual(3);
  });
});

describe("Wave 6 navigation and router parity", () => {
  it("keeps WORKSPACE_NAV at 5 items and wires Progress and Community into navigation, NAV_ICONS, and router.tsx", () => {
    expect(WORKSPACE_NAV).toHaveLength(5);
    expect(WORKSPACE_NAV.map((item) => item.label)).toEqual(["Home", "Scan", "AI", "Community", "Account"]);

    const progressItem = CONFIG_NAV.find((item) => item.href === "/progress");
    const communityItem = WORKSPACE_NAV.find((item) => item.href === "/community");

    expect(progressItem).toEqual({
      href: "/progress",
      label: "Progress",
      icon: "TrendingUp",
      description: "Glow-up habits, streaks and score trends",
    });
    expect(communityItem).toEqual({
      href: "/community",
      label: "Community",
      icon: "Flame",
      description: "Feed, reels, forum, guides and products",
    });

    expect(Object.prototype.hasOwnProperty.call(NAV_ICONS, "TrendingUp")).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(NAV_ICONS, "Flame")).toBe(true);
    for (const item of [...WORKSPACE_NAV, ...CONFIG_NAV]) {
      expect(Object.prototype.hasOwnProperty.call(NAV_ICONS, item.icon), `Missing NAV_ICONS.${item.icon}`).toBe(true);
    }

    const paths = new Set(collectPaths(routes));
    expect(paths.has("/progress")).toBe(true);
    expect(paths.has("/community")).toBe(true);

    expect(localizedNavLabel("/progress", "Progress", "en")).toBe("Progress");
    expect(localizedNavLabel("/community", "Community", "en")).toBe("Community");
    expect(localizedNavLabel("/progress", "Progress", "pl")).toBe("Postępy");
    expect(localizedNavLabel("/community", "Community", "pl")).toBe("Społeczność");
    expect(localizedNavDescription("/progress", "Glow-up habits, streaks and score trends", "pl")).not.toBe(
      "Glow-up habits, streaks and score trends",
    );
    expect(localizedNavDescription("/community", "Feed, reels, forum, guides and products", "pl")).not.toBe(
      "Feed, reels, forum, guides and products",
    );
  });
});

describe("CommunityPage SSR", () => {
  it("renders community-tabs, Soft-Maxing guides, Creator Protocols, and Forum & Reels Roadmap without throwing", () => {
    const html = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/community"]}>
          <CommunityPage />
        </MemoryRouter>,
      ),
    );
    const text = visibleText(html);

    expect(html).toContain('data-testid="community-tabs"');
    expect(html).toContain('data-testid="community-search"');
    expect(html).toContain('data-testid="bookmark-skin-barrier-retinoid-spf"');
    expect(text).toContain("Soft-Maxing Guides");
    expect(text).toContain("Soft-Maxing (Actionable)");
    expect(text).toContain("Structural (Fixed / Awareness)");
    expect(text).toContain("6–16 weeks");
    expect(html).toContain('href="/guides"');
    expect(html).toContain('href="/progress"');
    expect(html).toContain('href="/new"');

    expect(text).toContain("Creator Protocols");
    expect(text).toContain("9:16 Share Card");
    expect(html).toContain('href="/share');
    expect(text).toContain("Live Landmark Demo");
    expect(html).toContain('href="/welcome#interactive-demo"');
    expect(text).toContain("Before/After Consistency");
    expect(html).toContain('href="/compare"');
    expect(text).toContain("Invite-Only Friend Groups");
    expect(html).toContain('href="/groups"');

    expect(text).toContain("Forum & Reels Roadmap");
    expect(text).toContain("Live today (100% free)");
    expect(text).toContain("Coming in Stage 5+ (after moderation & 18+ safety rollout)");
    expect(html).toContain('href="/rate"');
  });

  it("renders cleanly when opened directly on Creator Protocols or Roadmap tabs", () => {
    const creatorsHtml = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/community"]}>
          <CommunityPage initialTab="creators" />
        </MemoryRouter>,
      ),
    );
    expect(creatorsHtml).toContain('data-testid="creator-protocols-grid"');

    const roadmapHtml = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/community"]}>
          <CommunityPage initialTab="roadmap" />
        </MemoryRouter>,
      ),
    );
    expect(roadmapHtml).toContain('data-testid="roadmap-columns"');
  });

  it("renders Feed, Reels, and /post/:postId detail cleanly in Local Sandbox SSR mode", () => {
    const paths = new Set(collectPaths(routes));
    expect(paths.has("/post/:postId")).toBe(true);

    const html = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/community?tab=feed"]}>
          <CommunityPage />
        </MemoryRouter>,
      ),
    );
    expect(html).toContain('data-testid="community-feed-tab"');
    expect(html).toContain('data-testid="feed-composer"');
    expect(html).toContain('data-testid="before-after-seed-post-before-after"');
    expect(html).toContain('data-testid="before-after-slider"');
    expect(html).toContain("+0.6");
    expect(html).toContain('data-testid="scan-share-seed-post-scan-share"');
    expect(html).toContain('data-testid="community-reels-tab"');
    expect(html).toContain('data-testid="reels-composer"');
    expect(html).toContain('data-testid="reel-player-seed-reel-lens-distortion"');

    const detailHtml = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/post/seed-post-before-after"]}>
          <PostDetailPage postIdOverride="seed-post-before-after" />
        </MemoryRouter>,
      ),
    );
    expect(detailHtml).toContain('data-testid="post-detail-page"');
    expect(detailHtml).toContain('data-testid="comment-composer"');
    expect(detailHtml).toContain('data-testid="post-comments-list"');
    expect(detailHtml).toContain("Keeping lighting identical is huge.");
  });
});

describe("Social Hub sandbox helpers and embed-first reel parser", () => {
  it("parses safe YouTube Shorts, Vimeo, TikTok, and direct video URLs while rejecting unsafe schemes", () => {
    const yt = parseReelMedia("https://www.youtube.com/shorts/dQw4w9WgXcQ");
    expect(yt?.provider).toBe("youtube");
    expect(yt?.embedUrl).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");

    const vimeo = parseReelMedia("https://vimeo.com/76979871");
    expect(vimeo?.provider).toBe("vimeo");
    expect(vimeo?.embedUrl).toBe("https://player.vimeo.com/video/76979871");

    const tiktok = parseReelMedia("https://www.tiktok.com/@creator/video/7312345678901234567");
    expect(tiktok?.provider).toBe("tiktok");
    expect(tiktok?.embedUrl).toBe("https://www.tiktok.com/embed/v2/7312345678901234567");

    const mp4 = parseReelMedia("https://cdn.example.com/clip.mp4");
    expect(mp4?.provider).toBe("direct");
    expect(mp4?.videoUrl).toBe("https://cdn.example.com/clip.mp4");

    expect(parseReelMedia("javascript:alert(1)")).toBeNull();
    expect(parseReelMedia("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(parseReelMedia("not-a-url")).toBeNull();
  });

  it("supports offline post creation, likes, bookmarks, follows, threaded comments, reports, and deletion", () => {
    let state = createSeedSocialSandbox();
    const created = createSandboxPost(state, {
      kind: "post",
      body: "Testing local check-in #skincare",
      beforeAfter: { timeframe: "4 weeks", beforeNote: "Dry", afterNote: "Balanced" },
    });
    state = created.state;
    expect(state.posts[0].id).toBe(created.post.id);
    expect(state.posts[0].hashtags).toContain("skincare");
    expect(state.posts[0].hashtags).toContain("beforeafter");

    state = toggleSandboxLike(state, created.post.id);
    expect(state.likedPostIds).toContain(created.post.id);
    expect(state.posts[0].like_count).toBe(1);

    state = toggleSandboxBookmark(state, created.post.id);
    expect(state.bookmarkedPostIds).toContain(created.post.id);

    state = toggleSandboxFollow(state, "seed-alex");
    expect(state.followingUserIds).toContain("seed-alex");

    const added = addSandboxComment(state, { postId: created.post.id, body: "Great lighting consistency!" });
    state = added.state;
    expect(state.posts[0].comment_count).toBe(1);

    state = fileSandboxReport(state, {
      targetType: "post",
      targetId: created.post.id,
      reason: "spam",
      details: "Test report",
    });
    expect(state.reports).toHaveLength(1);

    state = deleteSandboxComment(state, added.comment.id);
    expect(state.posts[0].comment_count).toBe(0);

    state = deleteSandboxPost(state, created.post.id);
    expect(state.posts.some((p) => p.id === created.post.id)).toBe(false);
  });
});

describe("Forum, Bilingual Guides & Curated Products", () => {
  it("supports all 7 forum categories, search, voting, replies, and mark_forum_solution", () => {
    expect(FORUM_CATEGORIES).toHaveLength(7);

    let state = createSeedForumSandbox();
    const created = createSandboxThread(state, {
      title: "How to standardize lighting for side profile?",
      body: "Using a north-facing window at 2m.",
      category: "feedback",
      tags: ["lighting", "side"],
    });
    state = created.state;
    expect(searchForumThreads(state.threads, { category: "feedback", query: "standardize" })).toHaveLength(1);

    const reply = addSandboxReply(state, { threadId: created.thread.id, body: "Stand 90 degrees to the window." });
    state = reply.state;
    expect(state.threads.find((t) => t.id === created.thread.id)?.reply_count).toBe(1);

    state = voteSandboxForumTarget(state, "reply", reply.reply.id, 1);
    expect(state.replies.find((r) => r.id === reply.reply.id)?.vote_score).toBe(1);

    state = markSandboxForumSolution(state, created.thread.id, reply.reply.id);
    const solved = state.threads.find((t) => t.id === created.thread.id);
    expect(solved?.is_solved).toBe(true);
    expect(solved?.solution_reply_id).toBe(reply.reply.id);
  });

  it("filters curated products by $0 / low / moderate budget and persists reviews and guide checklists", () => {
    const freeItems = filterCuratedProducts(SEED_CURATED_PRODUCTS, { budget: "free" });
    const lowItems = filterCuratedProducts(SEED_CURATED_PRODUCTS, { budget: "low" });
    const moderateItems = filterCuratedProducts(SEED_CURATED_PRODUCTS, { budget: "moderate" });
    expect(freeItems.length).toBeGreaterThanOrEqual(1);
    expect(lowItems.length).toBeGreaterThanOrEqual(2);
    expect(moderateItems.length).toBeGreaterThanOrEqual(2);

    let catalog = createSeedCatalogSandbox();
    const rev = addSandboxProductReview(catalog, {
      productId: lowItems[0].id,
      rating: 5,
      body: "Gentle and effective.",
    });
    catalog = rev.state;
    expect(catalog.reviews[0].rating).toBe(5);

    catalog = toggleSandboxGuideStep(catalog, "guide-spf-barrier", "cleanse", ["cleanse"]);
    expect(catalog.completedGuideIds).toContain("guide-spf-barrier");
  });

  it("renders Forum, Products, and /forum/:threadId SSR cleanly", () => {
    const paths = new Set(collectPaths(routes));
    expect(paths.has("/forum/:threadId")).toBe(true);

    const hubHtml = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/community?tab=forum"]}>
          <CommunityPage />
        </MemoryRouter>,
      ),
    );
    expect(hubHtml).toContain('data-testid="community-forum-tab"');
    expect(hubHtml).toContain('data-testid="forum-categories"');
    expect(hubHtml).toContain('data-testid="community-products-tab"');
    expect(hubHtml).toContain('data-testid="budget-filter-free"');
    expect(hubHtml).toContain('data-testid="budget-filter-low"');
    expect(hubHtml).toContain('data-testid="budget-filter-moderate"');

    const threadHtml = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/forum/seed-thread-lens"]}>
          <ForumThreadPage threadIdOverride="seed-thread-lens" />
        </MemoryRouter>,
      ),
    );
    expect(threadHtml).toContain('data-testid="forum-thread-page"');
    expect(threadHtml).toContain('data-testid="forum-replies-list"');
    expect(threadHtml).toContain('data-testid="mark-solution-seed-reply-lens-1"');
  });
});
