import { describe, expect, it } from "vitest";
import { CORE_PROFILE_LANDMARKS } from "@facelab/domain/landmarks/catalog";
import { hasProfileGuide } from "@/components/editor/ProfileGuide";

describe("the profile drawing in guided placement", () => {
  it("knows where every core profile landmark sits", () => {
    for (const id of CORE_PROFILE_LANDMARKS) expect(hasProfileGuide(id), id).toBe(true);
  });
});
