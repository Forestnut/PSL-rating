import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildInvitePath,
  castGroupVote,
  describeSharedSetError,
  isValidPrivatePhotoPath,
  loadFullPhotoUrls,
  normalizeInviteCode,
  releaseObjectUrl,
  revokeObjectUrls,
  sharePhotoToGroup,
  signThumbUrls,
} from "../src/lib/sharedSets";

describe("sharedSets privacy & storage.download() contracts", () => {
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    vi.restoreAllMocks();
  });

  it("validates private photo paths and rejects traversal", () => {
    expect(isValidPrivatePhotoPath("user-1/photo.jpg")).toBe(true);
    expect(isValidPrivatePhotoPath("user-1/photo.thumb.jpg")).toBe(true);
    expect(isValidPrivatePhotoPath("")).toBe(false);
    expect(isValidPrivatePhotoPath("photo.jpg")).toBe(false);
    expect(isValidPrivatePhotoPath("/user-1/photo.jpg")).toBe(false);
    expect(isValidPrivatePhotoPath("user-1/../user-2/photo.jpg")).toBe(false);
  });

  it("downloads private thumbnails strictly via storage.download() and never signed/public URLs", async () => {
    const blob = new Blob(["img"], { type: "image/jpeg" });
    URL.createObjectURL = vi.fn().mockReturnValue("blob:mock-thumb-1");
    URL.revokeObjectURL = vi.fn();

    const download = vi.fn().mockResolvedValue({ data: blob, error: null });
    const createSignedUrl = vi.fn().mockRejectedValue(new Error("must never use signed URLs"));
    const getPublicUrl = vi.fn().mockImplementation(() => {
      throw new Error("must never use public URLs");
    });

    const client = {
      storage: {
        from: vi.fn().mockReturnValue({ download, createSignedUrl, getPublicUrl }),
      },
    } as unknown as SupabaseClient;

    const urls = await signThumbUrls(client, [
      { id: "p1", storage_path: "user-1/p1.jpg" },
      { id: "p-bad", storage_path: "user-1/../user-2/secret.jpg" },
    ]);

    expect(urls).toEqual({ p1: "blob:mock-thumb-1" });
    expect(download).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenCalledWith("user-1/p1.thumb.jpg");
    expect(createSignedUrl).not.toHaveBeenCalled();
    expect(getPublicUrl).not.toHaveBeenCalled();

    revokeObjectUrls({ ...urls, external: "https://example.com/not-a-blob" });
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock-thumb-1");

    releaseObjectUrl("blob:single");
    releaseObjectUrl("https://example.com/ignore");
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  });

  it("loads full private photos via storage.download() only", async () => {
    const blob = new Blob(["full"], { type: "image/jpeg" });
    URL.createObjectURL = vi.fn().mockReturnValue("blob:mock-full-1");
    URL.revokeObjectURL = vi.fn();

    const download = vi.fn().mockResolvedValue({ data: blob, error: null });
    const client = {
      storage: { from: vi.fn().mockReturnValue({ download }) },
    } as unknown as SupabaseClient;

    const urls = await loadFullPhotoUrls(client, [{ id: "p1", storage_path: "user-1/p1.jpg" }]);
    expect(urls).toEqual({ p1: "blob:mock-full-1" });
    expect(download).toHaveBeenCalledWith("user-1/p1.jpg");
  });

  it("enforces explicit consent and blocks self-comparisons before touching Supabase", async () => {
    const from = vi.fn();
    const client = { from } as unknown as SupabaseClient;

    await expect(sharePhotoToGroup(client, { setId: "s1", photoId: "p1", consentToSet: false })).rejects.toThrow(
      "consent_required",
    );
    await expect(castGroupVote(client, { setId: "s1", winnerId: "p1", loserId: "p1" })).rejects.toThrow(
      "compare a photo with itself",
    );
    expect(from).not.toHaveBeenCalled();
  });

  it("normalizes invite codes from full /invite/:token URLs and maps 18+ RLS photo errors", () => {
    expect(normalizeInviteCode("https://facelab.app/invite/abcd-2345")).toBe("ABCD2345");
    expect(buildInvitePath("abcd-2345")).toBe("/invite/ABCD2345");
    expect(
      describeSharedSetError({ code: "42501", message: "row-level security policy for table photos" }, "en"),
    ).toContain("18+");
    expect(
      describeSharedSetError({ code: "42501", message: "row-level security policy for table photos" }, "pl"),
    ).toContain("18+");
  });
});
