import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import * as React from "react";
import { MemoryRouter } from "react-router";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import {
  INVITE_CODE_ALPHABET,
  castGroupVote,
  createGroup,
  createInviteExpiresAt,
  describeSharedSetError,
  generateInviteCode,
  isSharedSetsSchemaMissing,
  joinGroupByCode,
  leaveGroup,
  loadFullPhotoUrls,
  normalizeInviteCode,
  rankSetPhotos,
  revokeObjectUrls,
  sharePhotoToGroup,
  signThumbUrls,
} from "@/lib/sharedSets";
import GroupsPage from "@/pages/Groups";

const normalizeHtml = (html: string): string =>
  html
    .replace(/<!--.*?-->/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'");

describe("sharedSets pure helpers", () => {
  it("detects missing shared_sets schema errors accurately without false positives on check constraints", () => {
    expect(isSharedSetsSchemaMissing({ code: "42P01" })).toBe(true);
    expect(isSharedSetsSchemaMissing({ code: "42883" })).toBe(true);
    expect(isSharedSetsSchemaMissing({ code: "PGRST205" })).toBe(true);
    expect(isSharedSetsSchemaMissing({ code: "PGRST202" })).toBe(true);
    expect(isSharedSetsSchemaMissing({ message: 'relation "public.rating_sets" does not exist' })).toBe(true);
    expect(
      isSharedSetsSchemaMissing({ message: "Could not find the table 'public.rating_sets' in the schema cache" }),
    ).toBe(true);
    expect(isSharedSetsSchemaMissing({ details: "function public.join_rating_set(text) does not exist" })).toBe(true);

    expect(isSharedSetsSchemaMissing(null)).toBe(false);
    expect(isSharedSetsSchemaMissing(undefined)).toBe(false);
    expect(isSharedSetsSchemaMissing({ code: "P0002", message: "invite is invalid or expired" })).toBe(false);
    expect(
      isSharedSetsSchemaMissing({
        code: "23514",
        message: 'new row for relation "rating_sets" violates check constraint "rating_sets_name_check"',
      }),
    ).toBe(false);
  });

  it("normalizes invite codes by trimming, stripping spaces/hyphens, and uppercasing", () => {
    expect(normalizeInviteCode("  ab-12 cd 34  ")).toBe("AB12CD34");
    expect(normalizeInviteCode("x9k2-m4p7")).toBe("X9K2M4P7");
    expect(normalizeInviteCode("   ")).toBe("");
  });

  it("generates unambiguous invite codes using the safe alphabet", () => {
    const code = generateInviteCode();
    expect(code).toHaveLength(8);
    for (const ch of code) {
      expect(INVITE_CODE_ALPHABET).toContain(ch);
      expect(["0", "1", "I", "O"]).not.toContain(ch);
    }

    const custom = generateInviteCode(12);
    expect(custom).toHaveLength(12);
  });

  it("computes ISO expiry timestamps cleanly", () => {
    const base = Date.parse("2026-12-01T00:00:00.000Z");
    const expires = createInviteExpiresAt(7, base);
    expect(expires).toBe("2026-12-08T00:00:00.000Z");
  });

  it("describes shared-set errors clearly in both EN and PL", () => {
    expect(describeSharedSetError(null, "en")).toBe("");
    expect(describeSharedSetError({ code: "P0002", message: "invalid_or_expired_code" }, "en")).toMatch(
      /invalid, expired/i,
    );
    expect(describeSharedSetError({ code: "P0002", message: "invalid_or_expired_code" }, "pl")).toMatch(
      /nieprawidłowy, wygasł/i,
    );

    expect(describeSharedSetError({ message: "set_full" }, "en")).toMatch(/member limit/i);
    expect(describeSharedSetError({ message: "set_full" }, "pl")).toMatch(/maksymalną liczbę członków/i);

    expect(describeSharedSetError({ code: "23505", message: "duplicate key" }, "en")).toMatch(/already a member/i);
    expect(describeSharedSetError({ code: "23505", message: "duplicate key" }, "pl")).toMatch(/Należysz już/i);

    expect(describeSharedSetError({ message: "consent_to_set check failed" }, "en")).toMatch(/consent/i);
    expect(describeSharedSetError({ message: "consent_to_set check failed" }, "pl")).toMatch(/zgodę/i);

    expect(describeSharedSetError({ code: "PGRST205" }, "en")).toMatch(/20261206000000_shared_sets\.sql/);
    expect(describeSharedSetError({ code: "42P01" }, "pl")).toMatch(/20261206000000_shared_sets\.sql/);
  });

  it("ranks set photos via Bradley-Terry separately by sex and ignores cross-sex votes", () => {
    const photos = [
      { id: "m1", sex: "male" as const },
      { id: "m2", sex: "male" as const },
      { id: "f1", sex: "female" as const },
      { id: "f2", sex: "female" as const },
      { id: "m-uncompared", sex: "male" as const },
    ];
    const comparisons = [
      { winner_id: "m1", loser_id: "m2" },
      { winner_id: "m1", loser_id: "m2" },
      { winner_id: "f2", loser_id: "f1" },
      // Cross-sex noise that must be ignored
      { winner_id: "f1", loser_id: "m1" },
    ];

    const ranked = rankSetPhotos(photos, comparisons);
    const female = ranked.filter((r) => r.sex === "female");
    const male = ranked.filter((r) => r.sex === "male");

    expect(female.map((r) => [r.photoId, r.rank, r.wins, r.losses])).toEqual([
      ["f2", 1, 1, 0],
      ["f1", 2, 0, 1],
    ]);
    expect(male.map((r) => [r.photoId, r.rank, r.wins, r.losses])).toEqual([
      ["m1", 1, 2, 0],
      ["m2", 2, 0, 2],
    ]);
    expect(male[0]!.strength).toBeGreaterThan(male[1]!.strength);
    expect(female[0]!.strength).toBeGreaterThan(female[1]!.strength);
    expect(ranked.find((r) => r.photoId === "m-uncompared")).toBeUndefined();
  });

  it("calls expected tables/RPCs and enforces client-side consent/self-vote invariants", async () => {
    const calls: Array<{ kind: string; target: string; payload?: unknown }> = [];

    const mockClient = {
      from: (table: string) => ({
        insert: (payload: unknown) => {
          calls.push({ kind: "insert", target: table, payload });
          return {
            select: () => ({
              single: async () => ({
                data:
                  table === "rating_sets"
                    ? { id: "set-1", owner_id: "u1", name: "Crew", created_at: "2026-12-06T00:00:00Z" }
                    : table === "set_photos"
                      ? {
                          set_id: "set-1",
                          photo_id: "p1",
                          added_by: "u1",
                          consent_to_set: true,
                          consent_at: "2026-12-06T00:00:00Z",
                        }
                      : {
                          id: "c1",
                          rater_id: "u1",
                          winner_id: "p2",
                          loser_id: "p3",
                          set_id: "set-1",
                          created_at: "2026-12-06T00:00:00Z",
                        },
                error: null,
              }),
            }),
          };
        },
        delete: () => ({
          eq: () => ({
            eq: () => ({
              select: async () => {
                calls.push({ kind: "delete", target: table });
                return { data: [], error: null };
              },
            }),
          }),
        }),
      }),
      rpc: async (fn: string, args: unknown) => {
        calls.push({ kind: "rpc", target: fn, payload: args });
        return { data: "set-joined", error: null };
      },
    } as unknown as SupabaseClient;

    await createGroup(mockClient, "  Crew  ");
    expect(calls[0]).toEqual({ kind: "insert", target: "rating_sets", payload: { name: "Crew" } });

    const joined = await joinGroupByCode(mockClient, " ab-12 cd34 ");
    expect(joined).toBe("set-joined");
    expect(calls[1]).toEqual({ kind: "rpc", target: "join_rating_set", payload: { p_code: "AB12CD34" } });

    await expect(sharePhotoToGroup(mockClient, { setId: "set-1", photoId: "p1", consentToSet: false })).rejects.toThrow(
      "consent_required",
    );

    await sharePhotoToGroup(mockClient, { setId: "set-1", photoId: "p1", consentToSet: true });
    expect(calls[2]).toEqual({
      kind: "insert",
      target: "set_photos",
      payload: { set_id: "set-1", photo_id: "p1", consent_to_set: true },
    });

    await expect(castGroupVote(mockClient, { setId: "set-1", winnerId: "p1", loserId: "p1" })).rejects.toThrow();

    await castGroupVote(mockClient, { setId: "set-1", winnerId: "p2", loserId: "p3" });
    expect(calls[3]).toEqual({
      kind: "insert",
      target: "comparisons",
      payload: { set_id: "set-1", winner_id: "p2", loser_id: "p3" },
    });

    await expect(leaveGroup(mockClient, "set-1", "u1")).rejects.toThrow("owner_cannot_leave");
  });

  it("downloads group photos via RLS-checked storage.download (thumb -> full fallback), never createSignedUrls, and revokes blob URLs", async () => {
    const downloadedPaths: string[] = [];
    const createSignedUrlsSpy = vi.fn();
    const createSignedUrlSpy = vi.fn();

    const storageClient = {
      storage: {
        from: (bucket: string) => {
          expect(bucket).toBe("photos");
          return {
            createSignedUrls: createSignedUrlsSpy,
            createSignedUrl: createSignedUrlSpy,
            download: async (path: string) => {
              downloadedPaths.push(path);
              if (path === "u1/no-thumb.thumb.jpg") {
                return { data: null, error: { message: "Object not found" } };
              }
              return { data: new Blob([`bytes:${path}`], { type: "image/jpeg" }), error: null };
            },
          };
        },
      },
    } as unknown as SupabaseClient;

    const createSpy = vi.spyOn(URL, "createObjectURL");
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL");
    try {
      const thumbUrls = await signThumbUrls(storageClient, [
        { id: "p1", storage_path: "u1/has-thumb.jpg" },
        { id: "p2", storage_path: "u1/no-thumb.jpg" },
      ]);

      expect(createSignedUrlsSpy).not.toHaveBeenCalled();
      expect(createSignedUrlSpy).not.toHaveBeenCalled();
      expect(downloadedPaths).toEqual(["u1/has-thumb.thumb.jpg", "u1/no-thumb.thumb.jpg", "u1/no-thumb.jpg"]);
      expect(thumbUrls.p1).toMatch(/^blob:/);
      expect(thumbUrls.p2).toMatch(/^blob:/);

      const fullUrls = await loadFullPhotoUrls(storageClient, [{ id: "p1", storage_path: "u1/has-thumb.jpg" }]);
      expect(createSignedUrlsSpy).not.toHaveBeenCalled();
      expect(createSignedUrlSpy).not.toHaveBeenCalled();
      expect(downloadedPaths).toContain("u1/has-thumb.jpg");
      expect(fullUrls.p1).toMatch(/^blob:/);
      expect(createSpy).toHaveBeenCalledTimes(3);

      revokeObjectUrls({
        a: thumbUrls.p1!,
        b: thumbUrls.p2!,
        c: fullUrls.p1!,
        external: "https://example.com/not-a-blob.jpg",
      });
      revokeObjectUrls(null);
      revokeObjectUrls(undefined);

      expect(revokeSpy).toHaveBeenCalledTimes(3);
      expect(revokeSpy).toHaveBeenCalledWith(thumbUrls.p1);
      expect(revokeSpy).toHaveBeenCalledWith(thumbUrls.p2);
      expect(revokeSpy).toHaveBeenCalledWith(fullUrls.p1);
      expect(revokeSpy).not.toHaveBeenCalledWith("https://example.com/not-a-blob.jpg");
    } finally {
      createSpy.mockRestore();
      revokeSpy.mockRestore();
    }
  });
});

describe("GroupsPage SSR", () => {
  it("renders default zero-prop mount cleanly via renderToString without crashing", () => {
    const html = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/groups"]}>
          <GroupsPage />
        </MemoryRouter>,
      ),
    );
    expect(html).toContain("Friend groups");
  });

  it("renders cloud-disabled state cleanly via renderToString with /settings#privacy link", () => {
    const html = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/groups"]}>
          <GroupsPage cloud={{ ok: false, reason: "not-configured" }} />
        </MemoryRouter>,
      ),
    );
    expect(html).toContain('data-testid="groups-cloud-disabled"');
    expect(html).toContain('href="/settings#privacy"');
    expect(html).toContain("Friend groups");
  });

  it("renders signed-out state cleanly with /account link and privacy model details", () => {
    const html = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/groups"]}>
          <GroupsPage
            cloud={{ ok: true, url: "https://example.supabase.co", key: "sb_publishable_test" }}
            clientOverride={null}
            initialSession={null}
          />
        </MemoryRouter>,
      ),
    );
    expect(html).toContain('data-testid="groups-signed-out"');
    expect(html).toContain('href="/account"');
    expect(html).toContain("Invite-only access");
    expect(html).toContain("Explicit per-photo consent");
    expect(html).toContain("Leave anytime");
  });

  it("renders a plain-language setup notice without raw SQL instructions when schema is missing", () => {
    const fakeSession = {
      user: { id: "user-1", email: "friend@example.com" },
    } as Session;

    const html = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/groups"]}>
          <GroupsPage
            cloud={{ ok: true, url: "https://example.supabase.co", key: "sb_publishable_test" }}
            clientOverride={null}
            initialSession={fakeSession}
            initialSchemaMissing={true}
          />
        </MemoryRouter>,
      ),
    );
    expect(html).toContain('data-testid="groups-schema-missing"');
    expect(html).toContain("Friend Groups is still being set up");
    expect(html).not.toContain("SQL Editor");
    expect(html).not.toContain("supabase/migrations/");
  });

  it("renders signed-in group workspace for owner and member (invites, share photo consent, ranking, leave)", () => {
    const ownerSession = { user: { id: "user-1", email: "owner@example.com" } } as Session;
    const memberSession = { user: { id: "user-2", email: "member@example.com" } } as Session;
    const set = {
      id: "set-1",
      owner_id: "user-1",
      name: "Gym Circle",
      created_at: "2026-12-06T12:00:00Z",
    };
    const sharedPhoto = {
      set_id: "set-1",
      photo_id: "p2",
      added_by: "user-2",
      consent_to_set: true,
      consent_at: "2026-12-06T12:00:00Z",
      id: "p2",
      owner_id: "user-2",
      sex: "male" as const,
      storage_path: "user-2/p2.jpg",
      created_at: "2026-12-06T12:00:00Z",
    };
    const sharedPhoto2 = {
      set_id: "set-1",
      photo_id: "p3",
      added_by: "user-3",
      consent_to_set: true,
      consent_at: "2026-12-06T12:05:00Z",
      id: "p3",
      owner_id: "user-3",
      sex: "male" as const,
      storage_path: "user-3/p3.jpg",
      created_at: "2026-12-06T12:05:00Z",
    };

    const ownerHtml = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/groups"]}>
          <GroupsPage
            cloud={{ ok: true, url: "https://example.supabase.co", key: "sb_publishable_test" }}
            clientOverride={null}
            initialSession={ownerSession}
            initialGroups={[{ set, memberCount: 3, isOwner: true }]}
            initialDetails={{
              set,
              members: [
                { set_id: "set-1", user_id: "user-1", joined_at: "2026-12-06T12:00:00Z" },
                { set_id: "set-1", user_id: "user-2", joined_at: "2026-12-06T12:01:00Z" },
                { set_id: "set-1", user_id: "user-3", joined_at: "2026-12-06T12:02:00Z" },
              ],
              invites: [
                {
                  code: "A7K9M2P4",
                  set_id: "set-1",
                  created_by: "user-1",
                  expires_at: "2026-12-13T12:00:00Z",
                  max_uses: 10,
                  uses: 2,
                  created_at: "2026-12-06T12:00:00Z",
                },
              ],
              photos: [sharedPhoto, sharedPhoto2],
              myPhotos: [
                {
                  id: "p1",
                  owner_id: "user-1",
                  sex: "male",
                  storage_path: "user-1/p1.jpg",
                  created_at: "2026-12-05T12:00:00Z",
                },
              ],
              comparisons: [
                {
                  id: "c1",
                  rater_id: "user-1",
                  winner_id: "p2",
                  loser_id: "p3",
                  set_id: "set-1",
                  created_at: "2026-12-06T12:10:00Z",
                },
              ],
              urls: { p2: "https://signed/p2", p3: "https://signed/p3" },
              isOwner: true,
            }}
          />
        </MemoryRouter>,
      ),
    );

    expect(ownerHtml).toContain('data-testid="group-workspace"');
    expect(ownerHtml).toContain("Gym Circle");
    expect(ownerHtml).toContain("Create 7-day invite code");
    expect(ownerHtml).toContain("A7K9M2P4");
    expect(ownerHtml).toContain('data-testid="share-invite-A7K9M2P4"');
    expect(ownerHtml).toContain('data-testid="group-members-panel"');
    expect(ownerHtml).toContain('data-testid="kick-member-user-2"');
    expect(ownerHtml).not.toContain('data-testid="kick-member-user-1"');
    expect(ownerHtml).toContain("Share photo to group");
    expect(ownerHtml).toContain("Ranking");
    expect(ownerHtml).toContain("Delete group");

    const memberHtml = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/groups"]}>
          <GroupsPage
            cloud={{ ok: true, url: "https://example.supabase.co", key: "sb_publishable_test" }}
            clientOverride={null}
            initialSession={memberSession}
            initialGroups={[{ set, memberCount: 3, isOwner: false }]}
            initialDetails={{
              set,
              members: [
                { set_id: "set-1", user_id: "user-1", joined_at: "2026-12-06T12:00:00Z" },
                { set_id: "set-1", user_id: "user-2", joined_at: "2026-12-06T12:01:00Z" },
              ],
              invites: [],
              photos: [sharedPhoto],
              myPhotos: [],
              comparisons: [],
              urls: { p2: "https://signed/p2" },
              isOwner: false,
            }}
          />
        </MemoryRouter>,
      ),
    );
    expect(memberHtml).toContain("Leave group");
    expect(memberHtml).toContain('data-testid="group-members-panel"');
    expect(memberHtml).not.toContain("Create 7-day invite code");
    expect(memberHtml).not.toContain('data-testid="kick-member-user-1"');
  });
});
