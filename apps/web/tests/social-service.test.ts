import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import {
  addPostComment,
  adminModerateContent,
  adminSetUserRole,
  adminSetUserStatus,
  buildInvitePath,
  buildInviteUrl,
  createForumThread,
  createSocialPost,
  describeSocialError,
  isPlausibleInviteToken,
  isSocialSchemaMissing,
  isValidAuthorMediaPath,
  markForumSolution,
  normalizeHashtags,
  normalizeInviteToken,
  previewRatingSetInvite,
  setFollowUser,
  submitProductReview,
  voteForumTarget,
} from "../src/lib/social";

describe("social feed helpers & validation", () => {
  it("normalizes hashtags, strips leading hashes, deduplicates, and caps at 10", () => {
    const tags = normalizeHashtags([
      "#Skincare",
      "skincare",
      "  #jawline!! ",
      "!!!",
      ...Array.from({ length: 15 }, (_, i) => `tag_${i}`),
    ]);
    expect(tags).toHaveLength(10);
    expect(tags[0]).toBe("skincare");
    expect(tags[1]).toBe("jawline");
  });

  it("enforces author-scoped media paths to match storage RLS", () => {
    expect(isValidAuthorMediaPath("user-1/photo.jpg", "user-1")).toBe(true);
    expect(isValidAuthorMediaPath("user-1/sub/clip.mp4", "user-1")).toBe(true);
    expect(isValidAuthorMediaPath("user-2/photo.jpg", "user-1")).toBe(false);
    expect(isValidAuthorMediaPath("user-1/../user-2/photo.jpg", "user-1")).toBe(false);
    expect(isValidAuthorMediaPath("/user-1/photo.jpg", "user-1")).toBe(false);
    expect(isValidAuthorMediaPath("photo.jpg", "user-1")).toBe(false);
  });

  it("validates post and reel invariants before sending to Supabase", async () => {
    const client = { from: vi.fn() } as unknown as SupabaseClient;

    await expect(createSocialPost(client, { authorId: "u1", kind: "post", body: "   " })).rejects.toThrow(
      "Posts require text or media",
    );
    await expect(createSocialPost(client, { authorId: "u1", kind: "reel", body: "hi" })).rejects.toThrow(
      "Reels require a video attachment",
    );
    await expect(
      createSocialPost(client, {
        authorId: "u1",
        kind: "post",
        mediaPath: "u2/pic.jpg",
        mediaType: "image",
      }),
    ).rejects.toThrow("own account folder");
    await expect(addPostComment(client, { postId: "p1", authorId: "u1", body: "   " })).rejects.toThrow(
      "between 1 and 1000",
    );
    await expect(setFollowUser(client, "u1", "u1", true)).rejects.toThrow("cannot follow yourself");
    expect(client.from).not.toHaveBeenCalled();
  });
});

describe("forum, guides, and moderation contracts", () => {
  it("validates forum thread inputs and avoids UPDATE on forum_votes (RLS compliance)", async () => {
    const calls: string[] = [];
    const client = {
      from: vi.fn((table: string) => {
        if (table === "forum_votes") {
          return {
            delete: () => {
              calls.push("delete");
              return {
                eq: () => ({
                  eq: () => ({
                    eq: async () => ({ error: null }),
                  }),
                }),
              };
            },
            insert: async () => {
              calls.push("insert");
              return { error: null };
            },
            upsert: () => {
              calls.push("upsert");
              throw new Error("upsert must not be called because UPDATE is revoked on forum_votes");
            },
          };
        }
        throw new Error(`Unexpected table ${table}`);
      }),
      rpc: vi.fn().mockResolvedValue({ error: null }),
    } as unknown as SupabaseClient;

    await expect(createForumThread(client, { authorId: "u1", title: "hi", body: "valid body" })).rejects.toThrow(
      "between 3 and 140",
    );

    await voteForumTarget(client, { userId: "u1", targetType: "thread", targetId: "t1", value: 1 });
    expect(calls).toEqual(["delete", "insert"]);

    await voteForumTarget(client, { userId: "u1", targetType: "thread", targetId: "t1", value: 0 });
    expect(calls).toEqual(["delete", "insert", "delete"]);

    await markForumSolution(client, "t1", "r1");
    expect(client.rpc).toHaveBeenCalledWith("mark_forum_solution", { p_thread_id: "t1", p_reply_id: "r1" });
  });

  it("validates product review rating bounds and moderation RPC parameters", async () => {
    const rpc = vi.fn().mockResolvedValue({ error: null });
    const client = { from: vi.fn(), rpc } as unknown as SupabaseClient;

    await expect(submitProductReview(client, { productId: "p1", authorId: "u1", rating: 6 })).rejects.toThrow(
      "between 1 and 5",
    );
    await expect(adminSetUserStatus(client, { targetUserId: "u2", status: "suspended", reason: "  " })).rejects.toThrow(
      "reason is required",
    );
    await expect(
      adminSetUserStatus(client, { targetUserId: "u2", status: "suspended", reason: "spam" }),
    ).rejects.toThrow("end date in the future");

    await adminSetUserRole(client, "u2", "moderator", "Trusted helper");
    expect(rpc).toHaveBeenCalledWith("admin_set_user_role", {
      p_target_user: "u2",
      p_role: "moderator",
      p_reason: "Trusted helper",
    });

    await adminModerateContent(client, { targetType: "post", targetId: "post-1", action: "hide", reason: "spam" });
    expect(rpc).toHaveBeenCalledWith("admin_moderate_content", {
      p_target_type: "post",
      p_target_id: "post-1",
      p_action: "hide",
      p_reason: "spam",
    });
  });

  it("maps missing-schema and RLS errors in both English and Polish", () => {
    expect(isSocialSchemaMissing({ code: "42P01" })).toBe(true);
    expect(isSocialSchemaMissing({ message: "relation does not exist" })).toBe(true);
    expect(isSocialSchemaMissing({ code: "42501" })).toBe(false);

    expect(describeSocialError({ code: "42501" }, "en")).toContain("18+");
    expect(describeSocialError({ code: "42501" }, "pl")).toContain("18+");
    expect(describeSocialError({ code: "42P01" }, "pl")).toContain("M1");
  });
});

describe("invite token parsing & preview RPC", () => {
  it("extracts and normalizes tokens from raw codes, paths, and full URLs", () => {
    expect(normalizeInviteToken(" abcd-2345 ")).toBe("ABCD2345");
    expect(normalizeInviteToken("/invite/abcd2345")).toBe("ABCD2345");
    expect(normalizeInviteToken("https://facelab.app/invite/efgh-6789?ref=dm")).toBe("EFGH6789");
    expect(isPlausibleInviteToken("ABCD2345")).toBe(true);
    expect(isPlausibleInviteToken("!")).toBe(false);
    expect(buildInvitePath("abcd-2345")).toBe("/invite/ABCD2345");
    expect(buildInviteUrl("abcd2345", "https://facelab.app/")).toBe("https://facelab.app/invite/ABCD2345");
  });

  it("short-circuits invalid tokens and calls preview_rating_set_invite for valid codes", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: {
        valid: true,
        set_id: "set-1",
        set_name: "Gym Crew",
        owner_username: "alice",
        owner_display_name: "Alice",
        owner_avatar_url: null,
        member_count: 4,
        expires_at: "2026-12-26T00:00:00.000Z",
        uses_remaining: 6,
        already_member: false,
      },
      error: null,
    });
    const client = { rpc } as unknown as SupabaseClient;

    expect(await previewRatingSetInvite(client, "!")).toEqual({ valid: false });
    expect(rpc).not.toHaveBeenCalled();

    const result = await previewRatingSetInvite(client, "https://facelab.app/invite/abcd-2345");
    expect(rpc).toHaveBeenCalledWith("preview_rating_set_invite", { p_code: "ABCD2345" });
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.set_name).toBe("Gym Crew");
      expect(result.member_count).toBe(4);
    }
  });
});
