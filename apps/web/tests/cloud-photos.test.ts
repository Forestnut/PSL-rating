import { describe, expect, it } from "vitest";
import { describeUsage, filesOfPhoto, olderThan, thumbPathOf } from "../src/lib/cloudPhotos";
import { UPLOAD_FULL_EDGE, UPLOAD_THUMB_EDGE, fitDimensions } from "../src/lib/image";

describe("cloud photographs", () => {
  it("names the preview next to the picture, whatever the original extension", () => {
    expect(thumbPathOf("u/abc.jpg")).toBe("u/abc.thumb.jpg");
    expect(thumbPathOf("u/abc.png")).toBe("u/abc.thumb.jpg");
    expect(filesOfPhoto("u/abc.webp")).toEqual(["u/abc.webp", "u/abc.thumb.jpg"]);
  });

  it("bounds the longest edge for upload and keeps the aspect ratio", () => {
    expect(fitDimensions(4000, 3000, UPLOAD_FULL_EDGE)).toEqual({ width: 1280, height: 960 });
    expect(fitDimensions(3000, 4000, UPLOAD_THUMB_EDGE)).toEqual({ width: 360, height: 480 });
    expect(fitDimensions(800, 600, UPLOAD_FULL_EDGE)).toEqual({ width: 800, height: 600 });
  });

  it("selects only photographs older than the chosen age", () => {
    const now = Date.parse("2026-12-07T00:00:00Z");
    const rows = [
      { id: "old", created_at: "2026-10-01T00:00:00Z" },
      { id: "new", created_at: "2026-12-01T00:00:00Z" },
    ];
    expect(olderThan(rows, 30, now).map((r) => r.id)).toEqual(["old"]);
  });

  it("says how much is used", () => {
    expect(describeUsage({ count: 12, limit: 60, bytes: 3_000_000 })).toBe(
      "You use 12 of 60 photographs · about 3.0 MB",
    );
  });
});
