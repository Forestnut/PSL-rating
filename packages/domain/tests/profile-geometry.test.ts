/**
 * Profile geometry: "in front of" means the way the face looks (the Frankfurt horizontal), whichever
 * way the photograph faces and however the head is rolled. Before engine 0.7.1 it was a vertical.
 */
import { describe, expect, it } from "vitest";
import { LandmarkResolver } from "../src/landmarks/resolver";
import { METRIC_BY_ID } from "../src/metrics/registry";
import { anteriorDir, frankfurtVertical } from "../src/metrics/util";
import type { LandmarkSet } from "../src/landmarks/types";

/** A level profile facing right: tragion → orbitale along y = 500. */
const BASE: Record<string, [number, number]> = {
  tragion: [300, 500],
  orbitale: [400, 500],
  glabella: [452, 400],
  nasion: [450, 450],
  pronasale: [500, 560],
  subnasale: [470, 590],
  "labrale.superius": [474, 615],
  "labrale.inferius": [470, 650],
  stomion: [470, 630],
  mentolabial: [462, 668],
  pogonion: [460, 700], // 10 px behind the subnasale vertical
  menton: [455, 720],
  submental: [420, 725],
  cervicale: [400, 790],
};

const resolverFor = (
  options: { mirror?: boolean; roll?: number; override?: Record<string, [number, number]> } = {},
) => {
  const { mirror = false, roll = 0, override = {} } = options;
  const c = Math.cos(roll);
  const s = Math.sin(roll);
  const points: LandmarkSet["points"] = {};
  for (const [id, [x0, y0]] of Object.entries({ ...BASE, ...override })) {
    const x = (mirror ? 1000 - x0 : x0) - 500;
    const y = y0 - 600;
    const p = { x: 500 + x * c - y * s, y: 600 + x * s + y * c, confidence: 1, source: "manual" as const };
    points[id] = p;
    if (id === "tragion") points["tragion.l"] = p;
  }
  return new LandmarkResolver({ view: "side", points, customDefs: [] }, { width: 1000, height: 1200 });
};

const value = (id: string, options?: Parameters<typeof resolverFor>[0]) =>
  METRIC_BY_ID[id].compute(resolverFor(options));

describe("anterior direction", () => {
  it("is the way the face looks, not a vertical", () => {
    const d = anteriorDir(resolverFor())!;
    expect(d.x).toBeCloseTo(1, 6);
    expect(d.y).toBeCloseTo(0, 6);
    const mirrored = anteriorDir(resolverFor({ mirror: true }))!;
    expect(mirrored.x).toBeCloseTo(-1, 6);
  });

  it("has a vertical that points up the screen, facing either way", () => {
    for (const mirror of [false, true]) {
      const up = frankfurtVertical(resolverFor({ mirror }))!;
      expect(up.y).toBeCloseTo(-1, 6);
      expect(up.x).toBeCloseTo(0, 6);
    }
  });
});

describe("profile metrics read the same however the photograph is turned", () => {
  const ids = [
    "profile.chinProjection",
    "profile.eLineUpper",
    "profile.eLineLower",
    "profile.facialPlaneAngle",
    "profile.noseHeightShare",
    "profile.upperLipShareSide",
    "profile.chinHeightShareSide",
    "profile.submentalShare",
    "profile.nasolabial",
    "profile.hAngle",
    "profile.zAngle",
  ];
  for (const id of ids) {
    it(`${id}: mirrored and rolled 15° give the same value`, () => {
      const base = value(id)!;
      expect(base).not.toBeNull();
      expect(value(id, { mirror: true })!).toBeCloseTo(base, 6);
      expect(value(id, { roll: 0.26 })!).toBeCloseTo(base, 6);
      expect(value(id, { mirror: true, roll: -0.26 })!).toBeCloseTo(base, 6);
    });
  }
});

describe("profile metrics on a hand-built profile", () => {
  it("chin projection: pogonion 10 px behind the subnasale vertical, lower face 130 px", () => {
    expect(value("profile.chinProjection")).toBeCloseTo(-10 / 130, 6);
  });

  it("E-line: lips measured against the nose tip → pogonion line, as a share of its length", () => {
    // Line (500,560) → (460,700), length ≈ 145.6. Upper lip (474,615) lies behind it (negative).
    const upper = value("profile.eLineUpper")!;
    const lower = value("profile.eLineLower")!;
    expect(upper).toBeLessThan(0);
    expect(lower).toBeLessThan(0);
    const len = Math.hypot(40, 140);
    const offset = ((474 - 500) * 140 - (615 - 560) * -40) / len; // signed distance from the line
    expect(Math.abs(upper)).toBeCloseTo(Math.abs(offset) / len, 6);
  });

  it("facial plane angle: pogonion 10 px in front of the nasion over 250 px leans forward (negative)", () => {
    expect(value("profile.facialPlaneAngle")).toBeCloseTo(-(Math.atan2(10, 250) * 180) / Math.PI, 6);
  });
});

describe("Holdaway H angle and Merrifield Z angle", () => {
  it("H angle: the upper lip 14 px in front of the facial plane's line reads as a positive angle", () => {
    const h = value("profile.hAngle")!;
    expect(h).toBeGreaterThan(5);
    expect(h).toBeLessThan(20);
    // angle at pogonion between (nasion − pogonion) and (labrale superius − pogonion)
    const a = [-10, -250];
    const b = [14, -85];
    const cos = (a[0] * b[0] + a[1] * b[1]) / (Math.hypot(a[0], a[1]) * Math.hypot(b[0], b[1]));
    expect(h).toBeCloseTo((Math.acos(cos) * 180) / Math.PI, 6);
  });

  it("H angle is negative when the lip is behind the facial plane", () => {
    const behind = resolverFor({ override: { "labrale.superius": [440, 615] } });
    expect(METRIC_BY_ID["profile.hAngle"].compute(behind)!).toBeLessThan(0);
  });

  it("Z angle: the profile line from the chin to the more prominent lip against the Frankfurt horizontal", () => {
    expect(value("profile.zAngle")).toBeCloseTo((Math.acos(14 / Math.hypot(14, 85)) * 180) / Math.PI, 6);
  });
});

describe("the profile contract", () => {
  it("lists each paired point once and includes the orbitale, which the Frankfurt plane needs", async () => {
    const { CORE_PROFILE_LANDMARKS, isCorePlaced, missingCoreLandmarks, landmarkNameForView } =
      await import("../src/landmarks/catalog");
    expect(CORE_PROFILE_LANDMARKS).toContain("orbitale");
    expect(CORE_PROFILE_LANDMARKS.filter((id) => id.endsWith(".r"))).toEqual([]);
    expect(new Set(CORE_PROFILE_LANDMARKS).size).toBe(CORE_PROFILE_LANDMARKS.length);
    // Either half of a pair stands for the point on a side view, and only there.
    expect(isCorePlaced("side", { "gonion.r": {} }, "gonion.l")).toBe(true);
    expect(isCorePlaced("front", { "gonion.r": {} }, "gonion.l")).toBe(false);
    expect(missingCoreLandmarks("side", { "gonion.r": {}, "tragion.r": {} })).not.toContain("gonion.l");
    expect(missingCoreLandmarks("side", undefined)).toEqual([...CORE_PROFILE_LANDMARKS]);
    expect(landmarkNameForView("gonion.l", "side")).toBe("Gonion");
    expect(landmarkNameForView("gonion.l", "front")).toBe("Left gonion");
  });
});
