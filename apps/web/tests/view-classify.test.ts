import { describe, expect, it } from "vitest";
import { classifyViewFromPose } from "../src/lib/viewClassify";

describe("classifyViewFromPose", () => {
  it("classifies detected frontal poses with |yaw| <= 22 as front", () => {
    expect(
      classifyViewFromPose({
        pose: { yaw: 0, pitch: 0, roll: 0 },
        detected: true,
        usedRoles: [],
        fallback: "side",
      }),
    ).toBe("front");

    expect(
      classifyViewFromPose({
        pose: { yaw: -22, pitch: 3, roll: -1 },
        detected: true,
        usedRoles: [],
        fallback: "threeQuarter",
      }),
    ).toBe("front");
  });

  it("classifies detected oblique poses with 22 < |yaw| <= 55 as threeQuarter", () => {
    expect(
      classifyViewFromPose({
        pose: { yaw: 22.5, pitch: 0, roll: 0 },
        detected: true,
        usedRoles: [],
        fallback: "front",
      }),
    ).toBe("threeQuarter");

    expect(
      classifyViewFromPose({
        pose: { yaw: -55, pitch: 0, roll: 0 },
        detected: true,
        usedRoles: ["front"],
        fallback: "side",
      }),
    ).toBe("threeQuarter");
  });

  it("classifies detected steep profile poses with |yaw| > 55 as side", () => {
    expect(
      classifyViewFromPose({
        pose: { yaw: 56, pitch: 0, roll: 0 },
        detected: true,
        usedRoles: ["front"],
        fallback: "threeQuarter",
      }),
    ).toBe("side");

    expect(
      classifyViewFromPose({
        pose: { yaw: -78, pitch: 0, roll: 0 },
        detected: true,
        usedRoles: [],
        fallback: "front",
      }),
    ).toBe("side");
  });

  it("avoids duplicate roles when the pose-preferred role is already taken", () => {
    expect(
      classifyViewFromPose({
        pose: { yaw: 4, pitch: 0, roll: 0 },
        detected: true,
        usedRoles: ["front"],
        fallback: "threeQuarter",
      }),
    ).toBe("threeQuarter");

    expect(
      classifyViewFromPose({
        pose: { yaw: 34, pitch: 0, roll: 0 },
        detected: true,
        usedRoles: ["front", "threeQuarter"],
        fallback: "side",
      }),
    ).toBe("side");
  });

  it("prefers side when no face is detected and front is used or fallback is side", () => {
    expect(
      classifyViewFromPose({
        pose: null,
        detected: false,
        usedRoles: ["front"],
        fallback: "threeQuarter",
      }),
    ).toBe("side");

    expect(
      classifyViewFromPose({
        pose: null,
        detected: false,
        usedRoles: [],
        fallback: "side",
      }),
    ).toBe("side");
  });

  it("falls back cleanly without duplicates when undetected and side/front slots are filled", () => {
    expect(
      classifyViewFromPose({
        pose: null,
        detected: false,
        usedRoles: [],
        fallback: "front",
      }),
    ).toBe("front");

    expect(
      classifyViewFromPose({
        pose: null,
        detected: false,
        usedRoles: ["front", "side"],
        fallback: "threeQuarter",
      }),
    ).toBe("threeQuarter");

    expect(
      classifyViewFromPose({
        pose: null,
        detected: false,
        usedRoles: ["side"],
        fallback: "side",
      }),
    ).toBe("front");
  });

  it("handles detected faces without a pose matrix or with non-finite yaw", () => {
    expect(
      classifyViewFromPose({
        pose: null,
        detected: true,
        usedRoles: [],
        fallback: "front",
      }),
    ).toBe("front");

    expect(
      classifyViewFromPose({
        pose: { yaw: Number.NaN, pitch: 0, roll: 0 },
        detected: true,
        usedRoles: ["front"],
        fallback: "threeQuarter",
      }),
    ).toBe("threeQuarter");
  });
});
