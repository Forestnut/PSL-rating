/**
 * The arithmetic of the pose calibration (`e2e/support/pose-calibration.ts`) on inputs whose answer
 * is known exactly. This says the *code* computes what the protocol in `docs/research/pose-calibration.md`
 * describes; what the detector's readings are is measured by `e2e/visibility/pose-calibration.exp.ts`
 * and held in the record, which the second half of this file recomputes.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { composeQuality, rollFromLandmarks, yawFromLandmarks } from "@facelab/domain/analysis/quality";
import type { LandmarkSet } from "@facelab/domain/landmarks/types";
import { poseFromMatrix } from "@/lib/detection";
import { MODEL, RENDER, RENDER_REVISION } from "../e2e/support/env";
import {
  APP_LIMITS,
  COMBINED_CONDITIONS,
  DRIFT_STRICT_UP_TO,
  DRIFT_TOLERANCE,
  IDENTITY,
  IN_MIRROR,
  KNOT_TURNS,
  READINGS,
  TILT_BANDS,
  TRUTH_OF,
  YAW_BANDS,
  analyse,
  anglesInAppOrder,
  appOrderRotation,
  bandOf,
  detectionLimit,
  driftFrom,
  fillTables,
  fitAndTest,
  fitTable,
  fixed,
  followedAngles,
  formatTables,
  handedness,
  harnessRotation,
  largestErrors,
  limitsReached,
  markdownTable,
  matrixOfRotation,
  multiply,
  onClamp,
  onSide,
  poseKey,
  poseLabel,
  protocolPoses,
  quantile,
  reachedAlong,
  readSymmetricTable,
  readTable,
  rotationOfMatrix,
  rotationX,
  rotationY,
  rotationZ,
  splitSides,
  stepsBack,
  summarize,
  summarizeCombined,
  summarizeRanges,
  summarizeSides,
  symmetricKnots,
  tablesIn,
  transpose,
  type Angles,
  type PoseRow,
  type ProtocolPose,
  type Readings,
  type RecordFile,
  type Rotation,
} from "../e2e/support/pose-calibration";

const rad = (degrees: number): number => (degrees * Math.PI) / 180;
const deg = (radians: number): number => (radians * 180) / Math.PI;
const apply = (rotation: Rotation, [x, y, z]: number[]): number[] =>
  [0, 1, 2].map((row) => rotation[row * 3] * x + rotation[row * 3 + 1] * y + rotation[row * 3 + 2] * z);
const expectClose = (actual: readonly number[], expected: readonly number[], digits = 10) =>
  actual.forEach((value, index) => expect(value).toBeCloseTo(expected[index], digits));

const FRONT: Angles = { yaw: 0, pitch: 0, roll: 0 };
/** The pitch every picture of the harness carries (`RENDER.pitch`). */
const BASE = 10;

// ------------------------------------------------------------------------------------ rotations

describe("rotations: axes and directions", () => {
  it("turns the nose to the right of the picture for a positive yaw, down for a positive pitch", () => {
    const nose = [0, 0, 1];
    expectClose(apply(rotationY(90), nose), [1, 0, 0]);
    expectClose(apply(rotationX(90), nose), [0, -1, 0]);
    // Roll about the line of sight leaves the nose where it is and lifts the subject's left ear (+x).
    expectClose(apply(rotationZ(90), nose), [0, 0, 1]);
    expectClose(apply(rotationZ(90), [1, 0, 0]), [0, 1, 0]);
  });

  it("multiplies and transposes as matrices do", () => {
    const a = multiply(rotationX(20), rotationY(35));
    expectClose(multiply(a, transpose(a)), IDENTITY);
    expectClose(multiply(rotationY(20), rotationY(15)), rotationY(35));
    // Not commutative: the order is the whole point of this file.
    expect(
      Math.abs(multiply(rotationX(20), rotationY(35))[2] - multiply(rotationY(35), rotationX(20))[2]),
    ).toBeGreaterThan(0.01);
  });

  it("builds the harness rotation as three.js does for the order ZXY", () => {
    // Matrix4.makeRotationFromEuler, branch 'ZXY', written out: a, b = cos, sin of x; c, d of y; e, f of z.
    const three = (x: number, y: number, z: number): number[] => {
      const [a, b, c, d, e, f] = [
        Math.cos(rad(x)),
        Math.sin(rad(x)),
        Math.cos(rad(y)),
        Math.sin(rad(y)),
        Math.cos(rad(z)),
        Math.sin(rad(z)),
      ];
      const [ce, cf, de, df] = [c * e, c * f, d * e, d * f];
      return [ce - df * b, -a * f, de + cf * b, cf + de * b, a * e, df - ce * b, -a * d, b, a * c];
    };
    for (const pose of [
      FRONT,
      { yaw: 40, pitch: 0, roll: 0 },
      { yaw: -60, pitch: 20, roll: 0 },
      { yaw: 30, pitch: -10, roll: 20 },
      { yaw: 0, pitch: 0, roll: 180 },
    ]) {
      // render.html: head.rotation.set(pitch, yaw, roll) with the base pitch added to the pitch.
      expectClose(harnessRotation(pose, BASE), three(BASE + pose.pitch, pose.yaw, pose.roll));
    }
  });

  it("puts the base pitch into every pose, the frontal one included", () => {
    expectClose(harnessRotation(FRONT, BASE), rotationX(10));
    expectClose(harnessRotation(FRONT, 0), IDENTITY);
  });
});

describe("the app's angle order against the harness's", () => {
  it("reads back the three angles the app's order was built from", () => {
    for (const angles of [
      FRONT,
      { yaw: 35, pitch: 0, roll: 0 },
      { yaw: 0, pitch: -25, roll: 0 },
      { yaw: 0, pitch: 0, roll: 70 },
      { yaw: -50, pitch: 20, roll: -15 },
      { yaw: 80, pitch: 50, roll: 85 },
    ]) {
      const read = anglesInAppOrder(appOrderRotation(angles));
      expect(read.yaw).toBeCloseTo(angles.yaw, 9);
      expect(read.pitch).toBeCloseTo(angles.pitch, 9);
      expect(read.roll).toBeCloseTo(angles.roll, 9);
    }
  });

  it("uses the app's own function, clamps included", () => {
    const rotation = appOrderRotation({ yaw: 30, pitch: 75, roll: 0 });
    expect(anglesInAppOrder(rotation)).toEqual(poseFromMatrix(matrixOfRotation(rotation)));
    // poseFromMatrix clamps the pitch at 60°.
    expect(anglesInAppOrder(rotation).pitch).toBe(60);
  });

  it("agrees with the harness when one angle is applied and nothing else", () => {
    for (const pose of [
      { yaw: 40, pitch: 0, roll: 0 },
      { yaw: 0, pitch: -20, roll: 0 },
      { yaw: 0, pitch: 0, roll: 25 },
    ]) {
      const read = anglesInAppOrder(harnessRotation(pose, 0));
      expect(read.yaw).toBeCloseTo(pose.yaw, 9);
      expect(read.pitch).toBeCloseTo(pose.pitch, 9);
      expect(read.roll).toBeCloseTo(pose.roll, 9);
    }
  });

  it("does not agree for a combined pose — and every turned picture is one, because of the base pitch", () => {
    // A head turned 60° about its own axis and seen from 10° above: the same pose reads as three other numbers.
    const read = anglesInAppOrder(harnessRotation({ yaw: 60, pitch: 0, roll: 0 }, BASE));
    expect(read.yaw).toBeCloseTo(deg(Math.atan(Math.tan(rad(60)) / Math.cos(rad(10)))), 9);
    expect(read.pitch).toBeCloseTo(deg(Math.asin(Math.sin(rad(10)) * Math.cos(rad(60)))), 9);
    expect(read.roll).toBeCloseTo(deg(Math.atan((Math.sin(rad(10)) * Math.sin(rad(60))) / Math.cos(rad(10)))), 9);
    expect(read.yaw).toBeCloseTo(60.38, 2);
    expect(read.pitch).toBeCloseTo(4.98, 2);
    expect(read.roll).toBeCloseTo(8.68, 2);
  });

  it("a pure roll of the harness reads as some yaw in the app's order when the head is pitched", () => {
    const read = anglesInAppOrder(harnessRotation({ yaw: 0, pitch: 0, roll: 30 }, BASE));
    expect(read.yaw).toBeCloseTo(deg(Math.atan(Math.sin(rad(30)) * Math.tan(rad(10)))), 9);
    expect(read.yaw).toBeCloseTo(5.04, 2);
    expect(read.roll).toBeCloseTo(30.38, 2);
  });
});

describe("the rotation part of a detector matrix", () => {
  it("is read column by column, as poseFromMatrix reads it", () => {
    const rotation = appOrderRotation({ yaw: 25, pitch: -10, roll: 5 });
    const data = matrixOfRotation(rotation);
    expect(data).toHaveLength(16);
    // Entry (row 0, column 2) sits at index 8 in a column-major matrix.
    expect(data[8]).toBeCloseTo(rotation[2], 12);
    expect(data[1]).toBeCloseTo(rotation[3], 12);
    const part = rotationOfMatrix(data)!;
    expectClose(part.rotation, rotation);
    expectClose(part.scale, [1, 1, 1]);
    expect(part.skew).toBeLessThan(1e-12);
  });

  it("recovers the rotation from a scaled matrix and reports the scale", () => {
    const rotation = appOrderRotation({ yaw: -30, pitch: 20, roll: 10 });
    const scaled = matrixOfRotation(rotation).map((value, index) => (index < 12 ? value * 2.5 : value));
    const part = rotationOfMatrix([...scaled.slice(0, 12), 3, -4, -60, 1])!;
    expectClose(part.rotation, rotation);
    expectClose(part.scale, [2.5, 2.5, 2.5]);
  });

  it("shows why the scale matters: poseFromMatrix takes the pitch from one entry as it is", () => {
    const rotation = appOrderRotation({ yaw: 0, pitch: 30, roll: 0 });
    const scaled = matrixOfRotation(rotation).map((value, index) => (index < 12 ? value * 1.2 : value));
    const read = poseFromMatrix(scaled)!;
    // asin(1.2 · sin 30°) instead of 30°; yaw and roll are ratios and survive.
    expect(read.pitch).toBeCloseTo(deg(Math.asin(0.6)), 9);
    expect(read.yaw).toBeCloseTo(0, 9);
    expect(read.roll).toBeCloseTo(0, 9);
  });

  it("returns nothing for a matrix that is too short or has an empty column", () => {
    expect(rotationOfMatrix([1, 2, 3])).toBeNull();
    expect(rotationOfMatrix(null)).toBeNull();
    expect(rotationOfMatrix(new Array(16).fill(0))).toBeNull();
  });

  it("reports columns that are not perpendicular", () => {
    const data = matrixOfRotation(IDENTITY);
    data[4] = 0.5; // the second column leans into the first
    expect(rotationOfMatrix(data)!.skew).toBeCloseTo(0.5 / Math.hypot(0.5, 1), 9);
  });
});

describe("the truth that follows the applied rotation from the frontal reading", () => {
  it("is the frontal reading itself at the frontal pose, whatever that reading is", () => {
    for (const reading of [FRONT, { yaw: -0.8, pitch: 6, roll: 1.2 }, { yaw: 3, pitch: -12, roll: -2 }]) {
      const followed = followedAngles(FRONT, FRONT, appOrderRotation(reading), BASE);
      expect(followed.yaw).toBeCloseTo(reading.yaw, 9);
      expect(followed.pitch).toBeCloseTo(reading.pitch, 9);
      expect(followed.roll).toBeCloseTo(reading.roll, 9);
    }
  });

  it("adds an applied pitch to the frontal pitch, and nothing else, when the frontal reading has no yaw", () => {
    const followed = followedAngles(
      { yaw: 0, pitch: 17, roll: 0 },
      FRONT,
      appOrderRotation({ yaw: 0, pitch: 4, roll: 0 }),
      BASE,
    );
    expect(followed.pitch).toBeCloseTo(21, 9);
    expect(followed.yaw).toBeCloseTo(0, 9);
    expect(followed.roll).toBeCloseTo(0, 9);
  });

  it("for a pure turn it is a rotation about an axis tilted by the base pitch — not the turn itself", () => {
    // Rx(b) · Ry(θ) · Rx(−b) turns by θ about (0, cos b, sin b). Its yaw in the app's order:
    const expected = (turn: number): number =>
      deg(
        Math.atan2(
          Math.sin(rad(turn)) * Math.cos(rad(BASE)),
          Math.cos(rad(turn)) * Math.cos(rad(BASE)) ** 2 + Math.sin(rad(BASE)) ** 2,
        ),
      );
    for (const turn of [10, 30, 60, -45])
      expect(followedAngles({ yaw: turn, pitch: 0, roll: 0 }, FRONT, IDENTITY, BASE).yaw).toBeCloseTo(
        expected(turn),
        9,
      );
    expect(followedAngles({ yaw: 60, pitch: 0, roll: 0 }, FRONT, IDENTITY, BASE).yaw).toBeCloseTo(58.87, 2);
    // Without a base pitch the turn comes back as it was applied.
    expect(followedAngles({ yaw: 60, pitch: 0, roll: 0 }, FRONT, IDENTITY, 0).yaw).toBeCloseTo(60, 9);
  });

  it("gives a detector that follows the rotation exactly an error of zero at every pose of the protocol", () => {
    const frontReading = appOrderRotation({ yaw: -0.8, pitch: 7, roll: 0.6 });
    const frontHarness = harnessRotation(FRONT, BASE);
    let largest = 0;
    for (const pose of protocolPoses()) {
      const reported = poseFromMatrix(
        matrixOfRotation(multiply(harnessRotation(pose, BASE), multiply(transpose(frontHarness), frontReading))),
      )!;
      const followed = followedAngles(pose, FRONT, frontReading, BASE);
      largest = Math.max(
        largest,
        Math.abs(reported.yaw - followed.yaw),
        Math.abs(reported.pitch - followed.pitch),
        Math.abs(reported.roll - followed.roll),
      );
    }
    expect(largest).toBe(0);
  });
});

// ----------------------------------------------------------------------------------- statistics

describe("quantile", () => {
  it("interpolates between the two neighbours of rank q · (n − 1)", () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(quantile([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBe(9);
    expect(quantile([1, 2], 0.9)).toBeCloseTo(1.9, 12);
    expect(quantile([5], 0.9)).toBe(5);
    expect(quantile([3, 1, 2], 0.5)).toBe(2);
  });

  it("with eight values p90 lies between the seventh and the eighth", () => {
    // rank 0.9 · 7 = 6.3: the seventh value plus 0.3 of the way to the eighth.
    expect(quantile([1, 2, 3, 4, 5, 6, 7, 17], 0.9)).toBeCloseTo(7 + 0.3 * 10, 12);
  });

  it("does not reorder what it was given, and has no answer for nothing", () => {
    const values = [3, 1, 2];
    quantile(values, 0.5);
    expect(values).toEqual([3, 1, 2]);
    expect(quantile([], 0.5)).toBeNull();
  });
});

describe("summarize", () => {
  const observations = [
    { label: "a", truth: 10, reading: 8 },
    { label: "b", truth: 20, reading: 15 },
    { label: "c", truth: 30, reading: 21 },
    { label: "d", truth: 40, reading: 44 },
    { label: "no face", truth: 70, reading: null },
  ];

  it("gives the median of the signed error, and median, p90 and maximum of the absolute error", () => {
    const summary = summarize(observations);
    // errors −2, −5, −9, +4
    expect(summary.n).toBe(4);
    expect(summary.medianSigned).toBe(-3.5);
    expect(summary.medianAbsolute).toBe(4.5);
    expect(summary.p90Absolute).toBeCloseTo(5 + 0.7 * 4, 12);
    expect(summary.maxAbsolute).toBe(9);
    expect(summary.worst).toBe("c");
  });

  it("counts a pose without a face and never scores it", () => {
    const summary = summarize(observations);
    expect(summary.withoutFace).toBe(1);
    expect(summarize([{ label: "x", truth: 70, reading: null }])).toMatchObject({
      n: 0,
      withoutFace: 1,
      medianSigned: null,
      medianAbsolute: null,
      p90Absolute: null,
      maxAbsolute: null,
      worst: null,
    });
  });

  it("takes the ratio only where the truth is at least 10° from zero", () => {
    const summary = summarize([
      { label: "frontal", truth: 0, reading: -0.8 },
      { label: "5", truth: 5, reading: 1 },
      { label: "-10", truth: -10, reading: -8 },
      { label: "20", truth: 20, reading: 15 },
      { label: "40", truth: 40, reading: 30 },
    ]);
    expect(summary.ratioN).toBe(3);
    expect(summary.medianRatio).toBe(0.75);
    expect(summary.n).toBe(5);
  });

  it("an estimator that reads 0.8 of every angle has that ratio, and its bias points to the frontal side", () => {
    const turns = [-60, -45, -30, -15, 15, 30, 45, 60];
    const summary = summarize(turns.map((turn) => ({ label: `${turn}`, truth: turn, reading: 0.8 * turn })));
    expect(summary.medianRatio).toBeCloseTo(0.8, 12);
    // Negative turns read too high, positive ones too low: the signed errors cancel, the absolute ones do not.
    expect(summary.medianSigned).toBeCloseTo(0, 12);
    expect(summary.medianAbsolute).toBeCloseTo(0.2 * 37.5, 12);
    expect(summary.maxAbsolute).toBeCloseTo(12, 12);
  });
});

// --------------------------------------------------------------------------------------- ranges

describe("ranges", () => {
  it("keeps the bands of the visibility experiment for the yaw", () => {
    // yawBand there: a ≤ 15, ≤ 35, ≤ 55, more.
    expect([0, 15, 16, 35, 36, 55, 56, 90].map((turn) => bandOf(YAW_BANDS, turn))).toEqual([
      "0–15°",
      "0–15°",
      "16–35°",
      "16–35°",
      "36–55°",
      "36–55°",
      "56° and more",
      "56° and more",
    ]);
    expect(bandOf(YAW_BANDS, -40)).toBe("36–55°");
    expect(bandOf(YAW_BANDS, 15.5)).toBe("16–35°");
  });

  it("leaves the frontal picture and anything past 30° out of the pitch and roll bands", () => {
    expect([0, 1, 10, 11, 20, 21, 30, 31, 45].map((angle) => bandOf(TILT_BANDS, angle))).toEqual([
      null,
      "1–10°",
      "1–10°",
      "11–20°",
      "11–20°",
      "21–30°",
      "21–30°",
      null,
      null,
    ]);
    expect(bandOf(TILT_BANDS, -25)).toBe("21–30°");
  });

  it("puts the frontal picture on neither side and in both", () => {
    expect([onSide(0, "negative"), onSide(0, "positive"), onSide(0, "both")]).toEqual([false, false, true]);
    expect([onSide(-5, "negative"), onSide(-5, "positive"), onSide(5, "positive")]).toEqual([true, false, true]);
  });
});

// ------------------------------------------------------------------------------- both directions

describe("both directions", () => {
  it("handedness is zero when a flipped picture comes back negated — or, for pitch, unchanged", () => {
    expect(handedness(31.5, -31.5, "negated")).toBe(0);
    expect(handedness(31.5, -29, "negated")).toBe(2.5);
    expect(handedness(8, 8, "unchanged")).toBe(0);
    expect(handedness(8, 6.5, "unchanged")).toBe(1.5);
  });

  it("splits the difference between the two sides exactly into the detector's part and the head's", () => {
    for (const [plus, minus, flipped] of [
      [46.4, -43, -45],
      [10, -10, -10],
      [7.5, -9, -9.2],
      [30, -30, -28],
    ]) {
      const split = splitSides(plus, minus, flipped);
      expect(split.detector + split.head).toBeCloseTo(split.sides, 12);
    }
  });

  it("blames the head when an even-handed estimator sees an uneven head", () => {
    // Even-handed: the flipped picture comes back exactly negated. The other side still reads differently.
    expect(splitSides(46, -43, -46)).toEqual({ sides: 3, detector: 0, head: 3 });
  });

  it("blames the detector when a handed estimator sees a head whose two sides mirror each other", () => {
    // The real −θ picture reads what the flipped +θ picture reads: the head is even. The estimator is not.
    expect(splitSides(46, -43, -43)).toEqual({ sides: 3, detector: 3, head: 0 });
  });

  it("knows which readings a mirror negates", () => {
    expect(IN_MIRROR).toEqual({
      "yaw.matrix": "negated",
      "yaw.canthal": "negated",
      "yaw.fissure": "negated",
      "pitch.matrix": "unchanged",
      "roll.eyeLine": "negated",
      "roll.matrix": "negated",
    });
  });
});

// ----------------------------------------------------------------------------------- monotonicity

describe("steps back along a sweep", () => {
  it("finds none in a rising reading", () => {
    expect(stepsBack([1, 2, 3.5, 7])).toEqual({ pairs: 3, notRising: 0, largestFall: 0, at: null });
  });

  it("counts a plateau as not rising, with a fall of zero", () => {
    expect(stepsBack([1, 2, 2, 3])).toEqual({ pairs: 3, notRising: 1, largestFall: 0, at: 1 });
  });

  it("reports the largest fall and where it starts", () => {
    expect(stepsBack([1, 5, 4.5, 6, 3, 7])).toEqual({ pairs: 5, notRising: 2, largestFall: 3, at: 3 });
  });

  it("does not compare across a pose without a reading", () => {
    expect(stepsBack([1, null, 0.5, 2])).toEqual({ pairs: 1, notRising: 0, largestFall: 0, at: null });
  });
});

// ----------------------------------------------------------------------------------- fitted table

describe("a table from reading to turn", () => {
  const knots = [
    { reading: -15, turn: -20 },
    { reading: -8, turn: -10 },
    { reading: 0, turn: 0 },
    { reading: 8, turn: 10 },
    { reading: 15, turn: 20 },
  ];

  it("returns the turn of a knot at its reading and is linear between two knots", () => {
    const table = fitTable(knots);
    expect(table).toHaveLength(5);
    for (const knot of knots) expect(readTable(table, knot.reading)).toBeCloseTo(knot.turn, 12);
    expect(readTable(table, 4)).toBeCloseTo(5, 12);
    expect(readTable(table, 11.5)).toBeCloseTo(15, 12);
  });

  it("continues the last segment beyond the outermost knots", () => {
    const table = fitTable(knots);
    // The last segment gains 10° of turn over 7° of reading.
    expect(readTable(table, 22)).toBeCloseTo(20 + 10, 12);
    expect(readTable(table, -22)).toBeCloseTo(-30, 12);
  });

  it("does not depend on the order the knots are given in", () => {
    expect(fitTable([...knots].reverse())).toEqual(fitTable(knots));
  });

  it("pools neighbours whose reading does not rise, and has fewer knots to show for it", () => {
    const table = fitTable([
      { reading: 0, turn: 0 },
      { reading: 20, turn: 30 },
      { reading: 30, turn: 40 },
      { reading: 29, turn: 50 },
      { reading: 40, turn: 60 },
    ]);
    expect(table).toEqual([
      { reading: 0, turn: 0 },
      { reading: 20, turn: 30 },
      { reading: 29.5, turn: 45 },
      { reading: 40, turn: 60 },
    ]);
    // Between 40° and 50° the reading cannot tell the turns apart: the table answers with their mean.
    expect(readTable(table, 29.5)).toBe(45);
  });

  it("keeps pooling until the reading rises everywhere", () => {
    const table = fitTable([
      { reading: 10, turn: 10 },
      { reading: 30, turn: 20 },
      { reading: 25, turn: 30 },
      { reading: 20, turn: 40 },
      { reading: 50, turn: 50 },
    ]);
    // 30, 25, 20 pool into one knot at 25 → 30°.
    expect(table).toEqual([
      { reading: 10, turn: 10 },
      { reading: 25, turn: 30 },
      { reading: 50, turn: 50 },
    ]);
  });

  it("has no answer with fewer than two knots", () => {
    expect(readTable(fitTable([{ reading: 3, turn: 0 }]), 3)).toBeNull();
    expect(readTable([], 3)).toBeNull();
  });

  it("undoes a reading that is a fixed share of the turn, at turns it was not fitted on", () => {
    const table = fitTable(KNOT_TURNS.map((turn) => ({ reading: 0.8 * turn, turn })));
    for (const turn of [-57, -33, -1, 4, 26, 59]) expect(readTable(table, 0.8 * turn)).toBeCloseTo(turn, 10);
  });

  it("the symmetric form averages the two sides and drops the offset at zero", () => {
    const uneven = [
      { reading: -9, turn: -10 },
      { reading: -0.8, turn: 0 },
      { reading: 7.5, turn: 10 },
      { reading: 15.6, turn: 20 },
      { reading: -16.7, turn: -20 },
      { reading: 24, turn: 30 },
    ];
    // 30° has no partner at −30° and is left out.
    expect(symmetricKnots(uneven)).toEqual([
      { reading: 0, turn: 0 },
      { reading: 8.25, turn: 10 },
      { reading: 16.15, turn: 20 },
    ]);
    const table = fitTable(symmetricKnots(uneven));
    expect(readSymmetricTable(table, 8.25)).toBeCloseTo(10, 12);
    expect(readSymmetricTable(table, -8.25)).toBeCloseTo(-10, 12);
    expect(readSymmetricTable(table, 0)).toBe(0);
  });
});

// ------------------------------------------------------------------------------------- the poses

describe("the poses of the protocol (P5)", () => {
  const poses = protocolPoses();
  const inSweep = (sweep: string) => poses.filter((pose) => (pose.sweeps as string[]).includes(sweep));

  it("are 372 pictures and 553 detections", () => {
    expect(poses).toHaveLength(372);
    expect(new Set(poses.map(poseKey)).size).toBe(372);
    expect(poses.length + inSweep("A").length).toBe(553);
  });

  it("are the sweeps as written", () => {
    const sorted = (values: number[]): number[] => [...values].sort((a, b) => a - b);
    expect(sorted(inSweep("A").map((pose) => pose.yaw))).toEqual(Array.from({ length: 181 }, (_, index) => index - 90));
    expect(inSweep("A").every((pose) => pose.pitch === 0 && pose.roll === 0)).toBe(true);
    expect(sorted(inSweep("B").map((pose) => pose.pitch))).toEqual(
      Array.from({ length: 61 }, (_, index) => index - 30),
    );
    expect(inSweep("B").every((pose) => pose.yaw === 0 && pose.roll === 0)).toBe(true);
    expect(sorted(inSweep("C").map((pose) => pose.roll))).toEqual(Array.from({ length: 61 }, (_, index) => index - 30));
    expect(inSweep("C").every((pose) => pose.yaw === 0 && pose.pitch === 0)).toBe(true);
    expect(
      inSweep("C′")
        .map((pose) => pose.roll)
        .sort((a, b) => a - b),
    ).toEqual([-90, -60, -45, 45, 60, 90, 180]);
    expect(inSweep("D")).toHaveLength(64);
    expect(
      inSweep("D").every(
        (pose) => [15, 30, 45, 60].includes(Math.abs(pose.yaw)) && (pose.pitch === 0) !== (pose.roll === 0),
      ),
    ).toBe(true);
  });

  it("share one frontal picture between the three sweeps", () => {
    expect(poses.find((pose) => poseKey(pose) === "y0_p0_r0")!.sweeps).toEqual(["A", "B", "C"]);
    // 60 more for the pitch sweep, 60 more for the roll sweep.
    expect(inSweep("B").filter((pose) => pose.sweeps.length === 1)).toHaveLength(60);
    expect(inSweep("C").filter((pose) => pose.sweeps.length === 1)).toHaveLength(60);
  });

  it("fit the tables on the thirteen turns that were published before the protocol", () => {
    expect(KNOT_TURNS).toEqual([-60, -50, -40, -30, -20, -10, 0, 10, 20, 30, 40, 50, 60]);
  });

  it("names a pose the way the harness names its picture, and in words", () => {
    expect(poseKey({ yaw: -30, pitch: 10, roll: 0 })).toBe("y-30_p10_r0");
    expect(poseLabel(FRONT)).toBe("frontal");
    expect(poseLabel({ yaw: 40, pitch: 0, roll: 0 })).toBe("yaw +40°");
    expect(poseLabel({ yaw: -30, pitch: 10, roll: 0 })).toBe("yaw −30°, pitch +10°");
    expect(poseLabel({ yaw: 0, pitch: 0, roll: 180 })).toBe("roll +180°");
  });
});

// ------------------------------------------------------------------- the analysis, on made-up rows

/**
 * Rows for a made-up detector. `read` returns what it reports for a pose; whatever it leaves out is
 * what a detector that follows the rotation exactly would report: the matrix angles in the app's
 * order, the two yaw readings taken from landmarks as the yaw applied. The frontal reading is
 * `frontal`.
 */
const rowsOf = (
  read: (pose: ProtocolPose, exact: Readings) => Partial<Readings> | "no face",
  options: { frontal?: Angles; flipped?: (pose: ProtocolPose, exact: Readings) => Partial<Readings> | "no face" } = {},
): PoseRow[] => {
  const frontReading = appOrderRotation(options.frontal ?? FRONT);
  const none = Object.fromEntries(READINGS.map((reading) => [reading, null])) as Readings;
  return protocolPoses().map((pose) => {
    const followed = followedAngles(pose, FRONT, frontReading, BASE);
    // The eye line of a made-up head: the app counts it clockwise, the harness anticlockwise.
    const eyeLine = -pose.roll;
    const truth = {
      "yaw.applied": pose.yaw,
      "yaw.followed": followed.yaw,
      "pitch.followed": followed.pitch,
      "roll.followed": followed.roll,
      "roll.eyeLine": eyeLine,
    };
    const exact: Readings = {
      "yaw.matrix": followed.yaw,
      "yaw.canthal": pose.yaw,
      "yaw.fissure": pose.yaw,
      "pitch.matrix": followed.pitch,
      "roll.eyeLine": eyeLine,
      "roll.matrix": followed.roll,
    };
    const mirrored: Readings = {
      "yaw.matrix": -followed.yaw,
      "yaw.canthal": -pose.yaw,
      "yaw.fissure": -pose.yaw,
      "pitch.matrix": followed.pitch,
      "roll.eyeLine": -eyeLine,
      "roll.matrix": -followed.roll,
    };
    const answer = read(pose, exact);
    const row: PoseRow = {
      ...pose,
      face: answer !== "no face",
      matrix: null,
      readings: answer === "no face" ? none : { ...exact, ...answer },
      truth,
    };
    if (pose.sweeps.includes("A")) {
      const other = options.flipped ? options.flipped(pose, mirrored) : answer === "no face" ? "no face" : {};
      row.flipped = {
        face: other !== "no face",
        matrix: null,
        readings: other === "no face" ? none : { ...mirrored, ...other },
      };
    }
    return row;
  });
};

describe("the analysis of a detector that is exactly right", () => {
  const rows = rowsOf((pose) => (Math.abs(pose.yaw) > 62 ? "no face" : {}));
  const analysis = analyse(rows);

  it("counts pictures, detections and faces", () => {
    expect(analysis.pictures).toBe(372);
    expect(analysis.detections).toBe(553);
    // 181 turns, 125 of them within ±62°; every other picture has a face.
    expect(analysis.withFace).toBe(372 - (181 - 125));
  });

  it("has no error in any range on either side, each reading against its own truth", () => {
    const yaw = analysis.yaw.filter((row) => row.reading !== "yaw.matrix");
    for (const row of [...yaw, ...analysis.yawFollowed, ...analysis.pitch, ...analysis.roll, ...analysis.tiltOverYaw]) {
      if (row.n === 0) continue;
      expect(row.maxAbsolute, `${row.reading} ${row.range} ${row.side}`).toBeCloseTo(0, 9);
    }
    for (const row of analysis.combined.filter(
      (entry) => !(entry.reading === "yaw.matrix" && entry.truth === "yaw.applied"),
    ))
      expect(row.maxAbsolute, `${row.reading} ${row.added}`).toBeCloseTo(0, 9);
  });

  it("still differs from the yaw applied by the share of the angle order — which is not an error of the detector", () => {
    // A pure turn θ, seen with the base pitch b, reads atan2(sin θ · cos b, cos θ · cos² b + sin² b) in the app's order.
    const inAppOrder = (turn: number): number =>
      deg(
        Math.atan2(
          Math.sin(rad(turn)) * Math.cos(rad(BASE)),
          Math.cos(rad(turn)) * Math.cos(rad(BASE)) ** 2 + Math.sin(rad(BASE)) ** 2,
        ),
      );
    const all = analysis.yaw.find((row) => row.reading === "yaw.matrix" && row.range === "all" && row.side === "both")!;
    expect(all.maxAbsolute).toBeCloseTo(62 - inAppOrder(62), 9);
    expect(all.maxAbsolute!).toBeGreaterThan(1);
    expect(all.maxAbsolute!).toBeLessThan(1.3);
    // With pitch added to the turn the two orders drift further apart.
    const added = analysis.combined.find(
      (row) => row.reading === "yaw.matrix" && row.truth === "yaw.applied" && row.added === "pitch ±20°",
    )!;
    expect(added.maxAbsolute!).toBeGreaterThan(1.3);
  });

  it("counts the poses of every yaw range, with and without a face", () => {
    const row = (range: string, side: string) =>
      analysis.yaw.find((entry) => entry.reading === "yaw.matrix" && entry.range === range && entry.side === side)!;
    expect([row("0–15°", "both").n, row("0–15°", "negative").n, row("0–15°", "positive").n]).toEqual([31, 15, 15]);
    expect([row("16–35°", "both").n, row("36–55°", "both").n]).toEqual([40, 40]);
    // 56…62 on each side have a face, 63…90 do not.
    expect([row("56° and more", "positive").n, row("56° and more", "positive").withoutFace]).toEqual([7, 28]);
    expect([row("all", "both").n, row("all", "both").withoutFace]).toEqual([125, 56]);
  });

  it("counts the poses of every pitch and roll range", () => {
    const pitch = (range: string, side: string) =>
      analysis.pitch.find((entry) => entry.range === range && entry.side === side)!;
    expect([
      pitch("1–10°", "both").n,
      pitch("11–20°", "negative").n,
      pitch("21–30°", "positive").n,
      pitch("all", "both").n,
    ]).toEqual([20, 10, 10, 60]);
    expect(
      analysis.roll.filter((entry) => entry.range === "all" && entry.side === "both").map((entry) => entry.n),
    ).toEqual([60, 60]);
  });

  it("finds where the face is lost, on each side", () => {
    expect(analysis.limits).toEqual({
      negative: { lastWithFace: -62, foundAgain: [] },
      positive: { lastWithFace: 62, foundAgain: [] },
    });
  });

  it("sees no difference between the sides and no handedness", () => {
    for (const row of analysis.sides) {
      expect(row.sidesMax, `${row.reading} ${row.range}`).toBeCloseTo(0, 9);
      expect(row.detectorMax).toBeCloseTo(0, 9);
      expect(row.headMax).toBeCloseTo(0, 9);
    }
    expect(analysis.sides.find((row) => row.reading === "yaw.matrix" && row.range === "all")!.n).toBe(62);
  });

  it("sees every yaw reading rise with the turn", () => {
    for (const step of analysis.steps)
      expect(step).toMatchObject({ from: -62, to: 62, result: { pairs: 124, notRising: 0, largestFall: 0 } });
  });

  it("fits tables that return the turn — exactly for a reading that is the turn", () => {
    expect(analysis.tables.tables.map((table) => [table.reading, table.form, table.given, table.knots.length])).toEqual(
      [
        ["yaw.matrix", "per side", 13, 13],
        ["yaw.matrix", "symmetric", 7, 7],
        ["yaw.canthal", "per side", 13, 13],
        ["yaw.canthal", "symmetric", 7, 7],
      ],
    );
    const canthal = (list: typeof analysis.tables.heldOut) => list.filter((row) => row.reading === "yaw.canthal");
    for (const row of [
      ...canthal(analysis.tables.heldOut),
      ...canthal(analysis.tables.beyond),
      ...canthal(analysis.tables.combined),
    ])
      if (row.n) expect(row.maxAbsolute).toBeCloseTo(0, 9);
    for (const row of analysis.tables.halfWidth.filter((entry) => entry.reading === "yaw.canthal"))
      expect([row.heldOut, row.beyond, row.combined].every((value) => value !== null && value < 1e-9)).toBe(true);
  });

  it("a table fitted on pure turns takes the angle order out of pure turns, and not out of combined poses", () => {
    const matrix = analysis.tables.halfWidth.find(
      (entry) => entry.reading === "yaw.matrix" && entry.form === "per side",
    )!;
    // Between two knots the curve of the app-order yaw is almost straight: hundredths of a degree are left.
    expect(matrix.heldOut!).toBeLessThan(0.02);
    // With pitch or roll added the same reading belongs to another turn: the table is off by degrees, for an exact detector.
    expect(matrix.combined!).toBeGreaterThan(1.5);
  });

  it("tests the tables on the poses they were not fitted to, and only those", () => {
    const all = analysis.tables.heldOut.find(
      (row) => row.reading === "yaw.matrix" && row.form === "per side" && row.tested === "all" && row.side === "both",
    )!;
    // 119 turns strictly inside ±60°, 11 of them knots.
    expect(all.n).toBe(108);
    const beyond = analysis.tables.beyond.find(
      (row) => row.reading === "yaw.matrix" && row.form === "per side" && row.side === "both",
    )!;
    expect([beyond.n, beyond.withoutFace]).toEqual([4, 56]);
    expect(
      analysis.tables.combined
        .filter((row) => row.reading === "yaw.matrix" && row.form === "per side")
        .map((row) => row.n),
    ).toEqual([16, 16, 16, 16]);
  });

  it("reports the share of the angle order in the yaw: what a pure turn reads in the app's order", () => {
    // Largest where the face is still found or not — the truth exists for every pose. At 90°: 90 − atan2(cos 10°, sin² 10°).
    expect(analysis.orderShare!.max).toBeCloseTo(90 - deg(Math.atan2(Math.cos(rad(10)), Math.sin(rad(10)) ** 2)), 9);
    expect(analysis.orderShare!.at).toMatch(/^yaw [+−]90°$/);
  });

  it("has a roll on the clamp where the head lies on its side or upside down, and no matrix to take a scale from", () => {
    // poseFromMatrix limits the roll to ±90°: a head rolled by 180° reads 90°. The truth is read by the same function.
    expect(analysis.clamped).toEqual([
      { reading: "roll.matrix", pose: "roll −90°", value: -90 },
      { reading: "roll.matrix", pose: "roll +90°", value: 90 },
      { reading: "roll.matrix", pose: "roll +180°", value: 90 },
    ]);
    expect(analysis.scale).toBeNull();
  });
});

describe("the analysis of a detector with known faults", () => {
  it("reports an under-reading yaw with its ratio, per range and side", () => {
    const rows = rowsOf((pose) => (Math.abs(pose.yaw) > 60 ? "no face" : { "yaw.matrix": 0.8 * pose.yaw }));
    const ranges = summarizeRanges(
      rows.filter((row) => row.sweeps.includes("A")),
      (row) => row.yaw,
      YAW_BANDS,
      "yaw.matrix",
      "yaw.applied",
    );
    const row = (range: string, side: string) => ranges.find((entry) => entry.range === range && entry.side === side)!;
    // 36…55 on the positive side: errors −0.2 · turn; the median turn is 45.5, the largest 55.
    expect(row("36–55°", "positive").medianSigned).toBeCloseTo(-9.1, 9);
    expect(row("36–55°", "positive").medianAbsolute).toBeCloseTo(9.1, 9);
    expect(row("36–55°", "positive").p90Absolute).toBeCloseTo(0.2 * (36 + 0.9 * 19), 9);
    expect(row("36–55°", "positive").maxAbsolute).toBeCloseTo(11, 9);
    expect(row("36–55°", "positive").worst).toBe("yaw +55°");
    expect(row("36–55°", "negative").medianSigned).toBeCloseTo(9.1, 9);
    expect(row("36–55°", "negative").worst).toBe("yaw −55°");
    expect(row("36–55°", "both").medianRatio).toBeCloseTo(0.8, 12);
    // In the first band the ratio is taken from 10° on only: 6 turns on each side.
    expect(row("0–15°", "both").ratioN).toBe(12);
    expect(row("56° and more", "both")).toMatchObject({ n: 10, withoutFace: 60 });
  });

  it("splits a difference between the sides into a handed detector and an uneven head", () => {
    // Handed detector: reads 2° too much on every picture, flipped or not. Even head.
    const handed = summarizeSides(
      rowsOf((pose) => ({ "yaw.matrix": pose.yaw + 2 }), { flipped: (pose) => ({ "yaw.matrix": -pose.yaw + 2 }) }),
      "yaw.matrix",
    ).find((row) => row.range === "all")!;
    expect(
      [handed.sidesMedian, handed.detectorMedian, handed.headMedian].map((value) => Number(value!.toFixed(9))),
    ).toEqual([4, 4, 0]);

    // Even-handed detector, uneven head: negative turns read 3° closer to the frontal than positive ones.
    const uneven = summarizeSides(
      rowsOf((pose) => ({ "yaw.matrix": pose.yaw < 0 ? pose.yaw + 3 : pose.yaw }), {
        flipped: (pose) => ({ "yaw.matrix": pose.yaw < 0 ? -(pose.yaw + 3) : -pose.yaw }),
      }),
      "yaw.matrix",
    ).find((row) => row.range === "all")!;
    expect(
      [uneven.sidesMedian, uneven.detectorMedian, uneven.headMedian].map((value) => Number(value!.toFixed(9))),
    ).toEqual([3, 0, 3]);
    expect(uneven.n).toBe(90);
  });

  it("treats the pitch as the angle a mirror leaves alone", () => {
    const rows = rowsOf((pose, exact) => ({ "pitch.matrix": exact["pitch.matrix"]! + (pose.yaw > 0 ? 1.5 : 0) }), {
      flipped: (_pose, mirrored) => ({ "pitch.matrix": mirrored["pitch.matrix"]! }),
    });
    const pitch = summarizeSides(rows, "pitch.matrix").find((row) => row.range === "all")!;
    // The +θ picture reads 1.5° more than its own mirror image: the detector's. The two real sides differ by the same.
    expect(
      [pitch.sidesMedian, pitch.detectorMedian, pitch.headMedian].map((value) => Number(value!.toFixed(9))),
    ).toEqual([1.5, 1.5, 0]);
  });

  it("finds a face that comes back beyond the limit", () => {
    const rows = rowsOf((pose) => (Math.abs(pose.yaw) > 60 && pose.yaw !== 70 && pose.yaw !== 71 ? "no face" : {}));
    expect(detectionLimit(rows, "positive")).toEqual({ lastWithFace: 60, foundAgain: [70, 71] });
    expect(detectionLimit(rows, "negative")).toEqual({ lastWithFace: -60, foundAgain: [] });
  });

  it("sees a yaw reading that stops rising, and the table that then cannot tell the turns apart", () => {
    // Saturates: above 50° the reading stays at 40°.
    const rows = rowsOf((pose) =>
      Math.abs(pose.yaw) > 60
        ? "no face"
        : { "yaw.matrix": Math.sign(pose.yaw) * Math.min(0.8 * Math.abs(pose.yaw), 40) },
    );
    const analysis = analyse(rows);
    const step = analysis.steps.find((entry) => entry.reading === "yaw.matrix")!;
    // 50 → 51 … 59 → 60 on each side: ten plateau steps a side.
    expect(step.result).toMatchObject({ pairs: 120, notRising: 20, largestFall: 0 });
    const table = analysis.tables.tables.find((entry) => entry.reading === "yaw.matrix" && entry.form === "per side")!;
    // The knots at ±50° and ±60° read the same and are pooled: 13 given, 11 left.
    expect([table.given, table.knots.length]).toEqual([13, 11]);
    expect(table.knots[table.knots.length - 1]).toEqual({ reading: 40, turn: 55 });
    // Every turn from 50° to 60° now comes back as 55°: the residual at 59° is −4°.
    const outer = analysis.tables.heldOut.find(
      (row) =>
        row.reading === "yaw.matrix" &&
        row.form === "per side" &&
        row.tested === "56° and more" &&
        row.side === "positive",
    )!;
    expect(outer.maxAbsolute).toBeCloseTo(4, 9);
    expect(outer.worst).toBe("yaw +59°");
  });

  it("lists the largest errors first, with what they were held against", () => {
    const rows = rowsOf((pose) => ({
      "yaw.canthal":
        pose.yaw === 37 && pose.pitch === 0 && pose.roll === 0
          ? 20
          : pose.yaw === -12 && pose.pitch === 0 && pose.roll === 0
            ? -5.5
            : pose.yaw,
    }));
    const largest = largestErrors(rows, "yaw.canthal", 3);
    expect(largest.map((entry) => [entry.pose, entry.value, entry.held, entry.error])).toEqual([
      ["yaw +37°", 20, 37, -17],
      ["yaw −12°", -5.5, -12, 6.5],
      [largest[2].pose, largest[2].value, largest[2].held, 0],
    ]);
    expect(largest[0].truth).toBe(TRUTH_OF["yaw.canthal"]);
  });

  it("flags a reading that sits on a clamp of poseFromMatrix, and only where a face was found", () => {
    const rows = rowsOf((pose) =>
      pose.roll === 90
        ? "no face"
        : pose.yaw === 44
          ? { "yaw.matrix": 90 }
          : pose.pitch === -30
            ? { "pitch.matrix": -60 }
            : pose.yaw === 45
              ? { "yaw.matrix": 89.99 }
              : {},
    );
    expect(onClamp(rows)).toEqual([
      { reading: "yaw.matrix", pose: "yaw +44°", value: 90 },
      { reading: "pitch.matrix", pose: "pitch −30°", value: -60 },
      { reading: "roll.matrix", pose: "roll −90°", value: -90 },
      { reading: "roll.matrix", pose: "roll +180°", value: 90 },
    ]);
  });

  it("measures what an added pitch does to a yaw reading against the same yaw alone", () => {
    // 1° more yaw error for every 10° of added pitch, in the direction of the pitch.
    const rows = rowsOf((pose) => ({ "yaw.matrix": 0.9 * pose.yaw + pose.pitch / 10 }));
    const combined = summarizeCombined(rows, "yaw.matrix", "yaw.applied");
    expect(combined.map((row) => row.added)).toEqual(COMBINED_CONDITIONS.map((condition) => condition.label));
    const added20 = combined.find((row) => row.added === "pitch ±20°")!;
    expect(added20.n).toBe(16);
    expect(added20.changeMax).toBeCloseTo(2, 9);
    expect(added20.changeMedian).toBeCloseTo(0, 9);
    // Roll adds nothing in this made-up detector.
    expect(combined.find((row) => row.added === "roll ±20°")!.changeMax).toBeCloseTo(0, 9);
  });

  it("takes a constant offset of the frontal reading out of the anchored truths, not out of the applied yaw", () => {
    const frontal = { yaw: -0.8, pitch: 6, roll: 0 };
    const rows = rowsOf(
      (pose, exact) => ({
        "yaw.matrix": followedAngles(pose, FRONT, appOrderRotation(frontal), BASE).yaw,
        "pitch.matrix": exact["pitch.matrix"],
      }),
      { frontal },
    );
    const analysis = analyse(rows);
    // Against the same rotation in the app's order: nothing.
    for (const row of analysis.yawFollowed) if (row.n) expect(row.maxAbsolute).toBeCloseTo(0, 9);
    // Against the yaw applied: the frontal offset, plus the share of the angle order.
    expect(analysis.frontal["yaw.matrix"]).toBeCloseTo(-0.8, 9);
    const first = analysis.yaw.find(
      (row) => row.reading === "yaw.matrix" && row.range === "0–15°" && row.side === "both",
    )!;
    expect(first.medianSigned!).toBeLessThan(-0.5);
    expect(first.maxAbsolute!).toBeLessThan(1.5);
  });

  it("refuses to analyse rows whose frontal picture has no face", () => {
    expect(() =>
      analyse(rowsOf((pose) => (pose.yaw === 0 && pose.pitch === 0 && pose.roll === 0 ? "no face" : {}))),
    ).toThrow(/frontal picture/);
  });
});

describe("tables fitted on the knots, tested elsewhere", () => {
  it("leave the interpolation error of a curved reading as the residual", () => {
    // A reading that bends: 40° · sin(turn) / sin(60°) — steeper near the front, flatter outside.
    const reading = (turn: number): number => (40 * Math.sin(rad(turn))) / Math.sin(rad(60));
    const rows = rowsOf((pose) => (Math.abs(pose.yaw) > 60 ? "no face" : { "yaw.matrix": reading(pose.yaw) }));
    const outcome = fitAndTest(rows, ["yaw.matrix"]);
    const all = outcome.heldOut.find((row) => row.form === "per side" && row.tested === "all" && row.side === "both")!;
    // The chord of a concave curve lies below it: between two knots the table reads a little too far out.
    expect(all.maxAbsolute!).toBeGreaterThan(0.01);
    expect(all.maxAbsolute!).toBeLessThan(0.5);
    // On a curve that is odd in the turn the symmetric table is the same table.
    const symmetric = outcome.heldOut.find(
      (row) => row.form === "symmetric" && row.tested === "all" && row.side === "both",
    )!;
    expect(symmetric.maxAbsolute).toBeCloseTo(all.maxAbsolute!, 9);
    expect(outcome.halfWidth.find((row) => row.form === "per side")!.heldOut).toBeCloseTo(all.maxAbsolute!, 12);
  });

  it("a symmetric table cannot follow a detector that reads the two sides differently", () => {
    const rows = rowsOf((pose) =>
      Math.abs(pose.yaw) > 60 ? "no face" : { "yaw.matrix": pose.yaw > 0 ? 0.8 * pose.yaw : 0.7 * pose.yaw },
    );
    const outcome = fitAndTest(rows, ["yaw.matrix"]);
    const perSide = outcome.heldOut.find(
      (row) => row.form === "per side" && row.tested === "all" && row.side === "both",
    )!;
    const symmetric = outcome.heldOut.find(
      (row) => row.form === "symmetric" && row.tested === "all" && row.side === "both",
    )!;
    expect(perSide.maxAbsolute).toBeCloseTo(0, 9);
    // The symmetric table divides by 0.75: a reading of 0.8 · 59 comes back as 62.9°.
    expect(symmetric.maxAbsolute).toBeCloseTo((0.8 / 0.75) * 59 - 59, 9);
    // …and one of 0.7 · 59 as 55.1°: the same distance on the other side.
    expect(symmetric.worst).toMatch(/^yaw [+−]59°$/);
    const bySide = (side: string) =>
      outcome.heldOut.find((row) => row.form === "symmetric" && row.tested === "all" && row.side === side)!;
    expect(bySide("positive").medianSigned!).toBeGreaterThan(0);
    expect(bySide("negative").medianSigned!).toBeGreaterThan(0);
  });
});

// ------------------------------------------------------------- added after the first run was seen

describe("the limits of the app, as the calibration restates them", () => {
  const issuesFor = (pose: Angles) =>
    composeQuality({ stats: null, set: null, imageWidth: 1000, imageHeight: 1000, pose }).issues;
  const severity = (pose: Angles, id: string): string | null =>
    issuesFor(pose).find((issue) => issue.id === id)?.severity ?? null;

  it("are the limits composeQuality applies to a stored pose, in both directions", () => {
    for (const sign of [1, -1]) {
      expect(severity({ yaw: sign * APP_LIMITS.yaw.warning, pitch: 0, roll: 0 }, "yaw")).toBeNull();
      expect(severity({ yaw: sign * (APP_LIMITS.yaw.warning + 0.01), pitch: 0, roll: 0 }, "yaw")).toBe("warn");
      expect(severity({ yaw: sign * APP_LIMITS.yaw.error, pitch: 0, roll: 0 }, "yaw")).toBe("warn");
      expect(severity({ yaw: sign * (APP_LIMITS.yaw.error + 0.01), pitch: 0, roll: 0 }, "yaw")).toBe("error");
      expect(severity({ yaw: 0, pitch: 0, roll: sign * APP_LIMITS.roll.warning }, "roll")).toBeNull();
      expect(severity({ yaw: 0, pitch: 0, roll: sign * (APP_LIMITS.roll.warning + 0.01) }, "roll")).toBe("warn");
      expect(severity({ yaw: 0, pitch: 0, roll: sign * APP_LIMITS.roll.error }, "roll")).toBe("warn");
      expect(severity({ yaw: 0, pitch: 0, roll: sign * (APP_LIMITS.roll.error + 0.01) }, "roll")).toBe("error");
      expect(severity({ yaw: 0, pitch: sign * APP_LIMITS.pitch.warning, roll: 0 }, "pitch")).toBeNull();
      expect(severity({ yaw: 0, pitch: sign * (APP_LIMITS.pitch.warning + 0.01), roll: 0 }, "pitch")).toBe("warn");
    }
  });

  it("a set without a stored pose is judged by the two readings taken from landmarks, and has no pitch", () => {
    const point = (x: number, y: number) => ({ x, y, confidence: 1, source: "manual" as const });
    // The subject's left fissure 80 px long, the right one 100 px: acos(0.8) = 36.87°, positive.
    // The pupil line rises by 10 px over 200 px towards the subject's left: atan(10 / 200) = 2.86°, negative.
    const set: LandmarkSet = {
      view: "front",
      customDefs: [],
      points: {
        "endocanthion.r": point(400, 500),
        "exocanthion.r": point(300, 500),
        "endocanthion.l": point(480, 500),
        "exocanthion.l": point(560, 500),
        "pupil.r": point(350, 500),
        "pupil.l": point(550, 490),
      },
    };
    expect(yawFromLandmarks(set)).toBeCloseTo(36.8699, 3);
    expect(rollFromLandmarks(set)).toBeCloseTo(-2.8624, 3);
    const report = composeQuality({ stats: null, set, imageWidth: 1000, imageHeight: 1000 });
    expect(report.raw.yaw).toBeCloseTo(36.8699, 3);
    expect(report.raw.roll).toBeCloseTo(-2.8624, 3);
    expect(report.issues.find((issue) => issue.id === "yaw")?.severity).toBe("error");
    expect(report.issues.find((issue) => issue.id === "roll")).toBeUndefined();
    expect(report.issues.find((issue) => issue.id === "pitch")).toBeUndefined();
    // With a stored pose the landmarks are not consulted.
    const stored = composeQuality({
      stats: null,
      set,
      imageWidth: 1000,
      imageHeight: 1000,
      pose: { yaw: 3, pitch: 0, roll: 0 },
    });
    expect(stored.raw.yaw).toBe(3);
    expect(stored.issues.find((issue) => issue.id === "yaw")).toBeUndefined();
  });

  it("the fissure reading cannot be small unless the two fissures are almost equal", () => {
    const point = (x: number, y: number) => ({ x, y, confidence: 1, source: "manual" as const });
    const withLengths = (left: number, right: number): LandmarkSet => ({
      view: "front",
      customDefs: [],
      points: {
        "endocanthion.r": point(400, 500),
        "exocanthion.r": point(400 - right, 500),
        "endocanthion.l": point(480, 500),
        "exocanthion.l": point(480 + left, 500),
      },
    });
    // acos is steep at 1: fissures that differ by 2 % already read 11.5°, and the sign follows the shorter one.
    expect(yawFromLandmarks(withLengths(100, 100))).toBeCloseTo(0, 9);
    expect(yawFromLandmarks(withLengths(98, 100))).toBeCloseTo(11.4783, 3);
    expect(yawFromLandmarks(withLengths(100, 98))).toBeCloseTo(-11.4783, 3);
    expect(yawFromLandmarks(withLengths(99.5, 100))).toBeCloseTo(5.732, 3);
  });
});

describe("where a reading passes a limit along a sweep", () => {
  const sweepA = (rows: PoseRow[]) => rows.filter((row) => row.sweeps.includes("A"));

  it("finds the first angle on each side at which the magnitude is above the limit", () => {
    const rows = rowsOf((pose) => (Math.abs(pose.yaw) > 60 ? "no face" : { "yaw.matrix": 0.8 * pose.yaw }));
    // 0.8 · 15 = 12 is not above 12; 0.8 · 16 = 12.8 is.
    expect(reachedAlong(sweepA(rows), (row) => row.yaw, "yaw.matrix", 12, "positive")).toEqual({
      first: 16,
      notAbove: [],
      n: 60,
    });
    expect(reachedAlong(sweepA(rows), (row) => row.yaw, "yaw.matrix", 12, "negative")).toEqual({
      first: -16,
      notAbove: [],
      n: 60,
    });
    expect(reachedAlong(sweepA(rows), (row) => row.yaw, "yaw.matrix", 25, "positive").first).toBe(32);
  });

  it("says never when the reading stays within the limit, and counts what it looked at", () => {
    const rows = rowsOf((pose) => (Math.abs(pose.yaw) > 60 ? "no face" : { "yaw.matrix": 0.1 * pose.yaw }));
    expect(reachedAlong(sweepA(rows), (row) => row.yaw, "yaw.matrix", 12, "positive")).toEqual({
      first: null,
      notAbove: [],
      n: 60,
    });
  });

  it("lists the poses further out at which the reading is back within the limit", () => {
    const rows = rowsOf((pose) =>
      Math.abs(pose.yaw) > 20 ? "no face" : { "yaw.matrix": pose.yaw === 14 || pose.yaw === 17 ? 3 : pose.yaw },
    );
    expect(reachedAlong(sweepA(rows), (row) => row.yaw, "yaw.matrix", 12, "positive")).toEqual({
      first: 13,
      notAbove: [14, 17],
      n: 20,
    });
  });

  it("skips a pose without a face instead of reading it as within the limit", () => {
    const rows = rowsOf((pose) => (pose.yaw === 13 || pose.yaw === 15 || Math.abs(pose.yaw) > 20 ? "no face" : {}));
    expect(reachedAlong(sweepA(rows), (row) => row.yaw, "yaw.matrix", 12, "positive")).toEqual({
      first: 14,
      notAbove: [],
      n: 18,
    });
  });

  it("walks the sweep each limit belongs to", () => {
    // An exact detector on the made-up head: the eye line reads the roll applied and stays level in the yaw sweep.
    const reached = limitsReached(rowsOf((pose) => (Math.abs(pose.yaw) > 60 ? "no face" : {})));
    expect(reached.map((row) => [row.reading, row.sweep, row.along, row.limit, row.severity])).toEqual([
      ["yaw.matrix", "A", "yaw", 12, "warning"],
      ["yaw.matrix", "A", "yaw", 25, "error"],
      ["yaw.fissure", "A", "yaw", 12, "warning"],
      ["yaw.fissure", "A", "yaw", 25, "error"],
      ["roll.eyeLine", "C", "roll", 4, "warning"],
      ["roll.eyeLine", "C", "roll", 8, "error"],
      ["roll.eyeLine", "A", "yaw", 4, "warning"],
      ["roll.eyeLine", "A", "yaw", 8, "error"],
      ["pitch.matrix", "B", "pitch", 10, "warning"],
    ]);
    const row = (reading: string, sweep: string, limit: number) =>
      reached.find((entry) => entry.reading === reading && entry.sweep === sweep && entry.limit === limit)!;
    expect([row("yaw.fissure", "A", 12).negative.first, row("yaw.fissure", "A", 12).positive.first]).toEqual([-13, 13]);
    expect([row("roll.eyeLine", "C", 4).negative.first, row("roll.eyeLine", "C", 8).positive.first]).toEqual([-5, 9]);
    expect(row("roll.eyeLine", "A", 4).positive).toEqual({ first: null, notAbove: [], n: 60 });
    // The made-up frontal reading has no pitch: the reading is the pitch added.
    expect([row("pitch.matrix", "B", 10).negative.first, row("pitch.matrix", "B", 10).positive.first]).toEqual([
      -11, 11,
    ]);
    expect(row("pitch.matrix", "B", 10).frontal).toBeCloseTo(0, 9);
  });
});

describe("the flipped pictures at the edge of detection", () => {
  it("are walked like the pictures themselves, by the side the head was turned to", () => {
    const rows = rowsOf((pose) => (pose.yaw > 60 || pose.yaw < -55 ? "no face" : {}), {
      flipped: (pose) => (pose.yaw > 58 && pose.yaw !== 62 ? "no face" : pose.yaw < -64 ? "no face" : {}),
    });
    expect(detectionLimit(rows, "positive")).toEqual({ lastWithFace: 60, foundAgain: [] });
    expect(detectionLimit(rows, "positive", true)).toEqual({ lastWithFace: 58, foundAgain: [62] });
    expect(detectionLimit(rows, "negative")).toEqual({ lastWithFace: -55, foundAgain: [] });
    expect(detectionLimit(rows, "negative", true)).toEqual({ lastWithFace: -64, foundAgain: [] });
    const analysis = analyse(rows);
    expect(analysis.limitsFlipped).toEqual({
      negative: { lastWithFace: -64, foundAgain: [] },
      positive: { lastWithFace: 58, foundAgain: [62] },
    });
    expect(formatTables(rows, analysis).limits.split("\n").slice(2)).toEqual([
      "| − | −55°; not found again up to 90° | −64°; not found again up to 90° |",
      "| + | 60°; not found again up to 90° | 58°; found again at 62° |",
    ]);
  });

  it("lists the three outermost poses with a face on each side, across a gap", () => {
    const rows = rowsOf((pose) => (pose.yaw > 63 || pose.yaw < -61 || pose.yaw === -59 ? "no face" : {}));
    const turns = formatTables(rows)
      .outermost.split("\n")
      .slice(2)
      .map((line) => line.split(" | ")[0]);
    expect(turns).toEqual(["| −61°", "| −60°", "| −58°", "| 61°", "| 62°", "| 63°"]);
  });

  it("names the pictures outside the yaw sweep that have no face", () => {
    const rows = rowsOf((pose) => ((pose.yaw === -60 && pose.pitch === -20) || pose.roll === 180 ? "no face" : {}));
    const analysis = analyse(rows);
    expect(analysis.withoutFaceElsewhere).toEqual(["roll +180°", "yaw −60°, pitch −20°"]);
    expect(formatTables(rows, analysis)["without a face elsewhere"]).toBe(
      "Outside the yaw sweep no face was found at: roll +180°; yaw −60°, pitch −20°.",
    );
  });
});

// ------------------------------------------------------------------------------------ the record

describe("a fresh run against the record (P11)", () => {
  const recorded = rowsOf((pose) => (Math.abs(pose.yaw) > 60 ? "no face" : { "yaw.matrix": 0.8 * pose.yaw }));
  const copy = (): PoseRow[] => JSON.parse(JSON.stringify(recorded)) as PoseRow[];
  const find = (rows: PoseRow[], yaw: number): PoseRow =>
    rows.find((row) => row.yaw === yaw && row.pitch === 0 && row.roll === 0)!;

  it("holds the tolerance and the limit the protocol states", () => {
    expect(DRIFT_TOLERANCE).toBe(0.5);
    expect(DRIFT_STRICT_UP_TO).toBe(55);
  });

  it("finds nothing between a run and itself", () => {
    const drift = driftFrom(recorded, copy());
    expect(drift.beyond).toEqual([]);
    expect(drift.faceDiffers).toEqual([]);
    expect(Object.values(drift.strict).every((value) => value === 0)).toBe(true);
  });

  it("reports a reading that moved by more than the tolerance inside ±55°", () => {
    const fresh = copy();
    find(fresh, 40).readings["yaw.matrix"] = 32.6;
    find(fresh, 20).readings["pitch.matrix"]! += 0.4;
    const drift = driftFrom(recorded, fresh);
    expect(drift.beyond).toEqual([{ pose: "yaw +40°", reading: "yaw.matrix", recorded: 32, fresh: 32.6 }]);
    expect(drift.strict["yaw.matrix"]).toBeCloseTo(0.6, 9);
    expect(drift.strict["pitch.matrix"]).toBeCloseTo(0.4, 9);
  });

  it("reports but does not hold a reading beyond 55°", () => {
    const fresh = copy();
    find(fresh, 58).readings["yaw.matrix"]! += 3;
    const drift = driftFrom(recorded, fresh);
    expect(drift.beyond).toEqual([]);
    expect(drift.strict["yaw.matrix"]).toBe(0);
    expect(drift.all["yaw.matrix"]).toBeCloseTo(3, 9);
  });

  it("reports a face found in one run and not in the other, and whether it is held", () => {
    const fresh = copy();
    find(fresh, 30).face = false;
    find(fresh, 61).face = true;
    expect(driftFrom(recorded, fresh).faceDiffers).toEqual([
      { pose: "yaw +30°", strict: true },
      { pose: "yaw +61°", strict: false },
    ]);
  });

  it("compares the flipped pictures as well", () => {
    const fresh = copy();
    find(fresh, -25).flipped!.readings["yaw.canthal"]! += 0.75;
    const drift = driftFrom(recorded, fresh);
    expect(drift.beyond).toEqual([{ pose: "yaw −25°, flipped", reading: "yaw.canthal", recorded: 25, fresh: 25.75 }]);
  });
});

// ------------------------------------------------------------------------------------ the tables

describe("numbers and tables for the report", () => {
  it("writes a real minus sign and never a negative zero", () => {
    expect(fixed(-3.14159)).toBe("−3.1");
    expect(fixed(-0.04)).toBe("0.0");
    expect(fixed(0.05, 2)).toBe("0.05");
    expect(fixed(-12, 0)).toBe("−12");
    expect(fixed(null)).toBe("—");
    expect(fixed(Number.NaN)).toBe("—");
  });

  it("builds a Markdown table", () => {
    expect(
      markdownTable(
        ["a", "b"],
        [
          [1, "x"],
          [2, "y"],
        ],
      ),
    ).toBe("| a | b |\n| --- | --- |\n| 1 | x |\n| 2 | y |");
  });

  it("names every table the report and the documentation use", () => {
    const tables = formatTables(
      rowsOf((pose) => (Math.abs(pose.yaw) > 60 ? "no face" : { "yaw.matrix": 0.8 * pose.yaw })),
    );
    expect(Object.keys(tables).sort()).toEqual(
      [
        "app limits",
        "clamped",
        "combined",
        "curve",
        "ends",
        "frontal",
        "half-width",
        "knots",
        "largest",
        "limits",
        "other readings, sweep B",
        "other readings, sweep C",
        "outermost",
        "pitch",
        "residuals, beyond",
        "residuals, combined",
        "residuals, held out",
        "residuals, held out, by side",
        "roll, extreme",
        "roll.eyeLine",
        "roll.matrix",
        "sides",
        "signs",
        "steps",
        "summary",
        "tilt over yaw",
        "without a face elsewhere",
        "yaw.canthal",
        "yaw.fissure",
        "yaw.matrix",
        "yaw.matrix, app order",
      ].sort(),
    );
    expect(tables.limits).toContain("| − | −60°; not found again up to 90° | −60°; not found again up to 90° |");
    expect(tables.limits).toContain("| + | 60°; not found again up to 90° | 60°; not found again up to 90° |");
    expect(tables["without a face elsewhere"]).toBe("Outside the yaw sweep a face was found in every picture.");
    expect(tables.clamped.split("\n").slice(2)).toEqual([
      "| `roll.matrix` | roll −90° | −90.0° |",
      "| `roll.matrix` | roll +90° | 90.0° |",
      "| `roll.matrix` | roll +180° | 90.0° |",
    ]);
    expect(formatTables(rowsOf((pose) => (Math.abs(pose.roll) >= 90 ? "no face" : {}))).clamped).toBe(
      "No reading sits on a clamp.",
    );
    // The curve every 5° stops one step after the last turn with a face.
    expect(
      tables.curve
        .split("\n")
        .filter((line) => line.startsWith("| ±"))
        .map((line) => line.split(" | ")[0]),
    ).toEqual([
      "| ±5°",
      "| ±10°",
      "| ±15°",
      "| ±20°",
      "| ±25°",
      "| ±30°",
      "| ±35°",
      "| ±40°",
      "| ±45°",
      "| ±50°",
      "| ±55°",
      "| ±60°",
      "| ±65°",
    ]);
    expect(tables.curve).toContain("| ±40° |");
    expect(tables.curve.split("\n").find((line) => line.startsWith("| ±40°"))).toContain("32.0° / −32.0°");
    expect(tables.curve.split("\n").find((line) => line.startsWith("| ±65°"))).toContain("— / —");
    expect(tables.signs.split("\n").find((line) => line.includes("`roll.eyeLine`"))).toBe(
      "| `roll.eyeLine` | −10.0° | 10.0° |",
    );
  });

  it("gives a digest: every reading on its own sweep, by range, both sides together", () => {
    const tables = formatTables(
      rowsOf((pose) => (Math.abs(pose.yaw) > 60 ? "no face" : { "yaw.matrix": 0.8 * pose.yaw })),
    );
    const lines = tables.summary.split("\n");
    expect(lines[0]).toBe(
      "| Reading | Held against | Sweep | Range | Poses with a face | Without | Median error | Median \\|error\\| | p90 \\|error\\| | Max \\|error\\| | Worst at | Reading ÷ truth |",
    );
    expect(lines.slice(2).map((line) => line.split(" | ").slice(0, 4).join(" | "))).toEqual([
      ...["yaw.matrix", "yaw.canthal", "yaw.fissure"].flatMap((reading) =>
        ["0–15°", "16–35°", "36–55°", "56° and more"].map(
          (range) => `| \`${reading}\` | \`yaw.applied\` | A — yaw | ${range}`,
        ),
      ),
      ...["1–10°", "11–20°", "21–30°"].map((range) => `| \`pitch.matrix\` | \`pitch.followed\` | B — pitch | ${range}`),
      ...["1–10°", "11–20°", "21–30°"].map((range) => `| \`roll.eyeLine\` | \`roll.eyeLine\` | C — roll | ${range}`),
      ...["1–10°", "11–20°", "21–30°"].map((range) => `| \`roll.matrix\` | \`roll.followed\` | C — roll | ${range}`),
    ]);
    // The same row as in the table of the reading itself, and the ratio for a yaw only. The errors are
    // 0.2 · turn, each twice: rank 0.9 · 39 = 35.1 lies between 0.2 · 53 and 0.2 · 54.
    expect(lines[4]).toBe(
      "| `yaw.matrix` | `yaw.applied` | A — yaw | 36–55° | 40 | 0 | 0.0° | 9.1° | 10.6° | 11.0° | yaw −55° | 0.80 |",
    );
    expect(tables["yaw.matrix"].split("\n").find((line) => line.startsWith("| 36–55° | both"))).toBe(
      "| 36–55° | both | 40 | 0 | 0.0° | 9.1° | 10.6° | 11.0° | yaw −55° | 0.80 |",
    );
    expect(lines.find((line) => line.includes("`pitch.matrix`"))).toMatch(/\| {2}\|$/);
  });

  it("prints reading ÷ truth for a yaw held against a yaw and for nothing else (P6)", () => {
    const tables = formatTables(
      rowsOf((pose) => (Math.abs(pose.yaw) > 60 ? "no face" : { "yaw.matrix": 0.8 * pose.yaw })),
    );
    const header = (name: string): string => tables[name].split("\n")[0];
    for (const name of ["yaw.matrix", "yaw.canthal", "yaw.fissure", "yaw.matrix, app order"])
      expect(header(name), name).toContain("Reading ÷ truth");
    for (const name of [
      "pitch",
      "roll.eyeLine",
      "roll.matrix",
      "tilt over yaw",
      "other readings, sweep B",
      "other readings, sweep C",
      "combined",
    ])
      expect(header(name), name).not.toContain("÷");
    expect(tables["yaw.matrix"].split("\n").find((line) => line.startsWith("| 36–55° | both"))).toMatch(/\| 0\.80 \|$/);
  });

  it("gives the ends of the pitch and of the roll sweep, each reading with what it is held against (P9)", () => {
    const tables = formatTables(
      rowsOf((pose) => (pose.pitch === 30 ? { "pitch.matrix": 21.5 } : pose.roll === -30 ? "no face" : {})),
    );
    const lines = tables.ends.split("\n");
    expect(lines[0]).toBe(
      "| Pose | Face | `yaw.matrix` | `yaw.canthal` | `yaw.fissure` | `pitch.matrix` | `roll.eyeLine` | `roll.matrix` |",
    );
    expect(lines.slice(2).map((line) => line.split(" | ").slice(0, 2).join(" | "))).toEqual([
      "| pitch −30° | yes",
      "| pitch +30° | yes",
      "| roll −30° | **no**",
      "| roll +30° | yes",
    ]);
    // The made-up frontal reading has no pitch: the truth at +30° is 30°.
    expect(lines[3]).toContain("| 21.5° (30.0°) |");
    expect(lines[4]).toBe("| roll −30° | **no** | — | — | — | — | — | — |");
    expect(lines[5]).toContain("| −30.0° (−30.0°) | 30.0° (30.0°) |");
  });
});

// --------------------------------------------------------------------- the readings of record
//
// The second half: the committed record of the run (`e2e/visibility/pose-calibration.record.json`)
// and the document that reports it (`docs/research/pose-calibration.md`). Nothing here needs a browser.
//
// When the record is replaced on purpose (`FACELAB_POSE_RECORD=write`) the tables of the document
// are rewritten with it and the first group below keeps passing. The second group regenerates
// every sentence of the document that states a figure and fails where a figure moved: that is the
// list of sentences to re-read.

const ROOT = path.join(__dirname, "..");
const record = JSON.parse(
  readFileSync(path.join(ROOT, "e2e", "visibility", "pose-calibration.record.json"), "utf8"),
) as RecordFile;
const document = readFileSync(path.join(ROOT, "..", "..", "docs", "research", "pose-calibration.md"), "utf8");

describe("the record of the run", () => {
  const front = record.rows.find((row) => row.yaw === 0 && row.pitch === 0 && row.roll === 0)!;
  const detections = record.rows.flatMap((row) => [
    { label: poseLabel(row), ...row },
    ...(row.flipped ? [{ label: `${poseLabel(row)}, flipped`, ...row.flipped }] : []),
  ]);

  it("was made in the setting the app and the harness use", () => {
    const pinned = (
      JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as { dependencies: Record<string, string> }
    ).dependencies["@mediapipe/tasks-vision"];
    expect(record.libraryVersion).toBe(pinned);
    expect(record.model).toBe(MODEL.sha256);
    expect(record.delegate).toBe("CPU");
    expect(record.renderRevision).toBe(RENDER_REVISION);
    expect(record.basePitch).toBe(RENDER.pitch);
  });

  it("holds the poses of the protocol, each once and in its order, the yaw sweep with its flipped picture", () => {
    expect(record.rows.map((row) => ({ yaw: row.yaw, pitch: row.pitch, roll: row.roll, sweeps: row.sweeps }))).toEqual(
      protocolPoses(),
    );
    for (const row of record.rows) expect(row.flipped !== undefined, poseLabel(row)).toBe(row.sweeps.includes("A"));
  });

  it("has six readings and a matrix where a face was found, and none where it was not", () => {
    for (const detection of detections) {
      const values = READINGS.map((reading) => detection.readings[reading]);
      if (detection.face) {
        expect(
          values.every((value) => typeof value === "number" && Number.isFinite(value)),
          detection.label,
        ).toBe(true);
        expect(detection.matrix, detection.label).toHaveLength(16);
      } else {
        expect(
          values.every((value) => value === null),
          detection.label,
        ).toBe(true);
        expect(detection.matrix, detection.label).toBeNull();
      }
    }
  });

  it("poseFromMatrix reads every recorded matrix as recorded", () => {
    let compared = 0;
    for (const detection of detections) {
      if (!detection.face) continue;
      const pose = poseFromMatrix(detection.matrix as number[])!;
      // The matrix is kept to six decimals and the readings to four.
      expect(pose.yaw, detection.label).toBeCloseTo(detection.readings["yaw.matrix"] as number, 3);
      expect(pose.pitch, detection.label).toBeCloseTo(detection.readings["pitch.matrix"] as number, 3);
      expect(pose.roll, detection.label).toBeCloseTo(detection.readings["roll.matrix"] as number, 3);
      compared++;
    }
    // 314 pictures and 122 flipped pictures with a face.
    expect(compared).toBe(
      record.rows.filter((row) => row.face).length + record.rows.filter((row) => row.flipped?.face).length,
    );
    expect(compared).toBeGreaterThan(400);
  });

  it("carries truths that follow from the frontal matrix and the pose by arithmetic alone", () => {
    const frontReading = rotationOfMatrix(front.matrix)!.rotation;
    for (const row of record.rows) {
      const followed = followedAngles(row, FRONT, frontReading, record.basePitch);
      expect(row.truth["yaw.applied"], poseLabel(row)).toBe(row.yaw);
      expect(row.truth["yaw.followed"], poseLabel(row)).toBeCloseTo(followed.yaw, 3);
      expect(row.truth["pitch.followed"], poseLabel(row)).toBeCloseTo(followed.pitch, 3);
      expect(row.truth["roll.followed"], poseLabel(row)).toBeCloseTo(followed.roll, 3);
    }
    // Anchored: at the frontal picture each of these truths is the reading itself.
    expect(front.truth["yaw.followed"]).toBe(front.readings["yaw.matrix"]);
    expect(front.truth["pitch.followed"]).toBe(front.readings["pitch.matrix"]);
    expect(front.truth["roll.followed"]).toBe(front.readings["roll.matrix"]);
    expect(front.truth["roll.eyeLine"]).toBe(front.readings["roll.eyeLine"]);
  });

  it("has an eye-line truth that turns with the roll applied while the head is not turned", () => {
    // The line through two spots of a rigid head, seen from the front: a roll of r turns it by −r in the app's direction.
    for (const row of record.rows.filter((entry) => entry.sweeps.includes("C"))) {
      expect(row.truth["roll.eyeLine"], poseLabel(row)).toBeCloseTo(front.truth["roll.eyeLine"] - row.roll, 3);
    }
  });

  it("reproduces the readings published on 2026-11-22 at the thirteen turns the tables are fitted on", () => {
    const at = (reading: "yaw.matrix" | "yaw.canthal") =>
      KNOT_TURNS.map((turn) =>
        fixed(record.rows.find((row) => row.yaw === turn && row.pitch === 0 && row.roll === 0)!.readings[reading]),
      );
    // docs/research/mesh-visibility-experiment.md §3, −60° … +60°.
    expect(at("yaw.matrix")).toEqual([
      "−43.0",
      "−38.0",
      "−33.6",
      "−25.1",
      "−16.7",
      "−9.0",
      "−0.8",
      "7.5",
      "15.6",
      "24.2",
      "32.4",
      "37.4",
      "46.4",
    ]);
    expect(at("yaw.canthal")).toEqual([
      "−56.3",
      "−46.3",
      "−38.6",
      "−29.2",
      "−19.0",
      "−10.6",
      "−1.4",
      "8.1",
      "17.4",
      "26.6",
      "36.5",
      "44.1",
      "57.3",
    ]);
  });

  it("is within the tolerance of itself, and the tolerance would notice half a degree", () => {
    expect(driftFrom(record.rows, record.rows).beyond).toEqual([]);
    const moved = JSON.parse(JSON.stringify(record.rows)) as PoseRow[];
    const row = moved.find((entry) => entry.yaw === 40 && entry.pitch === 0 && entry.roll === 0)!;
    row.readings["yaw.matrix"] = (row.readings["yaw.matrix"] as number) + 0.51;
    expect(driftFrom(record.rows, moved).beyond.map((entry) => [entry.pose, entry.reading])).toEqual([
      ["yaw +40°", "yaw.matrix"],
    ]);
  });
});

describe("docs/research/pose-calibration.md against the record", () => {
  const analysis = analyse(record.rows);
  const tables = formatTables(record.rows, analysis);
  const quoted = tablesIn(document);
  /** The document as running text: a sentence may be wrapped anywhere. */
  const text = document.replace(/\s+/g, " ");
  const says = (sentence: string) => expect(text, `the document should say: ${sentence}`).toContain(sentence);

  const find = (yaw: number, pitch = 0, roll = 0): PoseRow =>
    record.rows.find((row) => row.yaw === yaw && row.pitch === pitch && row.roll === roll)!;
  const front = find(0);
  const deg = (value: number | null | undefined, digits = 1): string => `${fixed(value, digits)}°`;
  const plus = (value: number | null | undefined, digits = 1): string => `+${deg(value, digits)}`;
  const BANDS = ["0–15°", "16–35°", "36–55°", "56° and more"];
  const TILTS = ["1–10°", "11–20°", "21–30°"];
  const yawRow = (reading: string, range: string, side = "both") =>
    analysis.yaw.find((row) => row.reading === reading && row.range === range && row.side === side)!;
  const ratios = (reading: string, side = "both") =>
    BANDS.map((range) => fixed(yawRow(reading, range, side).medianRatio, 2));
  const over = <T>(list: readonly T[], pick: (item: T) => number | null) =>
    list.map((item) => deg(pick(item))).join(" / ");

  it("quotes every table of the analysis, each as the record gives it", () => {
    expect(Object.keys(quoted).sort()).toEqual(Object.keys(tables).sort());
    for (const [name, table] of Object.entries(quoted)) expect(table, `table "${name}"`).toBe(tables[name]);
  });

  it("would be rewritten to itself by the experiment", () => {
    expect(fillTables(document, tables)).toBe(document);
    expect(() => fillTables("<!-- table: no such table -->\n<!-- /table -->", tables)).toThrow(/does not produce/);
    expect(() => tablesIn("<!-- table: a -->\nx\n<!-- /table -->\n<!-- table: a -->\ny\n<!-- /table -->")).toThrow(
      /twice/,
    );
    expect(fillTables("before\n<!-- table: a -->\nold\n<!-- /table -->\nafter", { a: "new" })).toBe(
      "before\n<!-- table: a -->\nnew\n<!-- /table -->\nafter",
    );
    expect(tablesIn("<!-- table: a -->\n<!-- /table -->")).toEqual({ a: "" });
  });

  it("keeps the protocol as it was committed before the run", () => {
    // The text from the heading to the rule before the results is the protocol of commit 17a5804, to the letter:
    //   git show 17a5804:docs/research/pose-calibration.md
    // A protocol that is edited after the results are known is no longer one. A correction belongs under "After the first run".
    const start = document.indexOf("## Protocol — fixed before the run");
    const end = document.indexOf("\n---\n\n## Results");
    const protocol = document.slice(start, end).trimEnd();
    expect(protocol.startsWith("## Protocol — fixed before the run\n\n### P1. Question")).toBe(true);
    expect(
      protocol.endsWith(
        "- No threshold of the app (12°, 25°, 4°, 8°, 10°) is changed, whatever the readings turn out to be.",
      ),
    ).toBe(true);
    expect((protocol.match(/^### P\d+\./gm) ?? []).length).toBe(12);
    expect(createHash("sha256").update(protocol, "utf8").digest("hex")).toBe(
      "c65ee6f63b9e0332f7fc9271b9285b3a7fd095e629ed217ebf9ae3cf2f8a5abc",
    );
  });

  it("states the size of the run", () => {
    expect([analysis.pictures, analysis.detections, analysis.withFace]).toEqual([372, 553, 314]);
    says("in 372 pictures");
    says("| A face found | in 314 of the 372 pictures |");
    says("| Detections | 553: every picture once, the 181 of the yaw sweep a second time flipped left to right |");
  });

  it("finding 1 — the yaw from the matrix", () => {
    const [first, second, third, fourth] = ratios("yaw.matrix");
    expect(first).toBe(second);
    says(`The yaw from the matrix is ${first} of the turn up to 35°, ${third} at 36–55° and ${fourth} beyond`);
    const rows = BANDS.map((range) => yawRow("yaw.matrix", range));
    says(
      `Its median absolute error is ${deg(rows[0].medianAbsolute)} at 0–15°, ${deg(rows[1].medianAbsolute)} at 16–35°, ${deg(rows[2].medianAbsolute)} at 36–55° and ${deg(rows[3].medianAbsolute)} from 56°; p90 ${over(rows, (row) => row.p90Absolute)}; largest ${over(rows, (row) => row.maxAbsolute)}.`,
    );
    says(`over the whole sweep it accounts for at most ${fixed(analysis.orderShare!.max, 2)}°`);
    says(`differs from the yaw applied by at most ${fixed(analysis.orderShare!.max, 2)}° over the sweep`);
  });

  it("finding 2 — the two sides", () => {
    const sides = analysis.sides.find((row) => row.reading === "yaw.matrix" && row.range === "all")!;
    // "less": the sum reading(+θ) + reading(−θ) is negative, in each of its parts.
    expect([sides.sidesMedian! < 0, sides.detectorMedian! < 0, sides.headMedian! < 0]).toEqual([true, true, true]);
    says(
      `The positive side reads a median of ${deg(-sides.sidesMedian!)} less than the negative one (largest difference ${deg(sides.sidesMax)})`,
    );
    says(
      `The mirror check puts a median of ${deg(-sides.detectorMedian!)} of that on the detector (largest ${deg(sides.detectorMax)}) and ${deg(-sides.headMedian!)} on the head and the light (largest ${deg(sides.headMax)})`,
    );
    const followed = (range: string, side: string) =>
      fixed(analysis.yawFollowed.find((row) => row.range === range && row.side === side)!.medianRatio, 2);
    says(
      `the two sides agree in every range up to 55°: ${BANDS.slice(0, 3)
        .map((range) => `${followed(range, "negative")} and ${followed(range, "positive")}`)
        .join(", ")} of the turn`,
    );
  });

  it("finding 3 — the yaw from the canthi", () => {
    const negative = ratios("yaw.canthal", "negative");
    const positive = ratios("yaw.canthal", "positive");
    says(
      `It is ${ratios("yaw.canthal").join(" / ")} of the turn with both sides together; ${negative[0]} … ${negative[3]} on the negative side, ${positive[0]} … ${positive[3]} on the positive one`,
    );
    const rows = BANDS.map((range) => yawRow("yaw.canthal", range));
    says(
      `Median absolute error ${over(rows, (row) => row.medianAbsolute)}, largest ${over(rows, (row) => row.maxAbsolute)}.`,
    );
    says(
      `with the head rolled by −90° and +90° and not turned it reads ${deg(find(0, 0, -90).readings["yaw.canthal"])} and ${deg(find(0, 0, 90).readings["yaw.canthal"])}`,
    );
    // R6: away from ±90° the roll leaves it alone.
    const moved = [-60, -45, 45, 60].map((roll) =>
      Math.abs((find(0, 0, roll).readings["yaw.canthal"] as number) - (front.readings["yaw.canthal"] as number)),
    );
    expect(Math.max(...moved)).toBeLessThan(2);
    says("at ±45° and ±60° of roll it reads within 2° of its frontal value");
  });

  it("finding 4 — the fallback", () => {
    says(
      `It reads ${deg(front.readings["yaw.fissure"])} on the frontal picture and ${deg(find(5).readings["yaw.fissure"])} and ${deg(find(-5).readings["yaw.fissure"])} at ±5°`,
    );
    const rows = BANDS.map((range) => yawRow("yaw.fissure", range));
    says(
      `Median reading ÷ turn ${ratios("yaw.fissure").join(" / ")}, median absolute error ${over(rows, (row) => row.medianAbsolute)}.`,
    );
    says("two fissures that differ by 2 % read 11.5°");
  });

  it("finding 5 — where the face is lost", () => {
    const { negative, positive } = analysis.limits;
    expect(negative.foundAgain).toHaveLength(2);
    expect(positive.foundAgain).toEqual([]);
    says(
      `the face is lost after ${deg(negative.lastWithFace, 0)} (found again at ${deg(negative.foundAgain[0], 0)} and ${deg(negative.foundAgain[1], 0)}) and after ${plus(positive.lastWithFace, 0)}`,
    );
    const flipped = analysis.limitsFlipped;
    expect([flipped.negative.foundAgain, flipped.positive.foundAgain.length]).toEqual([[], 1]);
    says(
      `The same pictures flipped left to right: after ${deg(flipped.negative.lastWithFace, 0)} and after ${plus(flipped.positive.lastWithFace, 0)} (found again at ${plus(flipped.positive.foundAgain[0], 0)})`,
    );
    expect(analysis.withoutFaceElsewhere).toEqual(["yaw −60°, pitch −20°"]);
    says("In the combined poses one picture has no face: yaw −60° with pitch −20°.");
    // "after the first run", item 5.
    expect(Math.abs(positive.lastWithFace!) - Math.abs(negative.lastWithFace!)).toBe(5);
    says("the two sides lost the face 5° apart");
  });

  it("finding 6 — pitch", () => {
    const frontal = front.readings["pitch.matrix"] as number;
    const change = (pitch: number): number => (find(0, pitch).readings["pitch.matrix"] as number) - frontal;
    says(`The frontal picture reads ${fixed(frontal, 2)}°.`);
    says(
      `±10° of pitch move the reading by ${plus(change(10))} and ${deg(change(-10))}, ±30° by ${plus(change(30))} and ${deg(change(-30))}.`,
    );
    const rows = TILTS.map((range) => analysis.pitch.find((row) => row.range === range && row.side === "both")!);
    const all = analysis.pitch.find((row) => row.range === "all" && row.side === "both")!;
    says(
      `${deg(rows[0].medianAbsolute)} at 1–10°, ${deg(rows[1].medianAbsolute)} at 11–20°, ${deg(rows[2].medianAbsolute)} at 21–30°; p90 ${over(rows, (row) => row.p90Absolute)}; largest ${deg(all.maxAbsolute)}.`,
    );
    // R7: "the reading moves less than the head".
    const sideOf = (side: string) =>
      analysis.pitch.find((row) => row.range === "all" && row.side === side)!.medianSigned!;
    expect([sideOf("negative") > 0, sideOf("positive") < 0]).toEqual([true, true]);
  });

  it("finding 7 — roll while the head is not turned", () => {
    const all = (reading: string) =>
      analysis.roll.find((row) => row.reading === reading && row.range === "all" && row.side === "both")!;
    says(
      `has a median absolute error of ${deg(all("roll.eyeLine").medianAbsolute)} and a largest of ${deg(all("roll.eyeLine").maxAbsolute)}; the roll from the matrix ${deg(all("roll.matrix").medianAbsolute)} and ${deg(all("roll.matrix").maxAbsolute)}.`,
    );
    const beyond = [-90, -60, -45, 45, 60, 90].map((roll) => find(0, 0, roll));
    expect(
      Math.max(...beyond.map((row) => Math.abs((row.readings["roll.eyeLine"] as number) - row.truth["roll.eyeLine"]))),
    ).toBeLessThan(1);
    expect(
      Math.max(...beyond.map((row) => Math.abs((row.readings["roll.matrix"] as number) - row.truth["roll.followed"]))),
    ).toBeLessThan(1);
    says("At ±45°, ±60° and ±90° both stay within 1°.");
    says(
      `+10° applied reads ${deg(find(0, 0, 10).readings["roll.eyeLine"])} from the eye line and ${plus(find(0, 0, 10).readings["roll.matrix"])} from the matrix.`,
    );
    // R6: folded at +90°, clamped at ±90°.
    says(
      `At +90° the roll from the eye line reads ${plus(find(0, 0, 90).readings["roll.eyeLine"])} where the sweep leads to −90°`,
    );
    expect(analysis.clamped).toEqual([{ reading: "roll.matrix", pose: "roll +90°", value: 90 }]);
  });

  it("finding 8 — the eye line of a turned head", () => {
    const line = (yaw: number): number => find(yaw).truth["roll.eyeLine"];
    says(
      `tilted in the picture by ${deg(line(40))} and ${plus(line(-40))} when the head is turned by +40° and −40°, and by ${deg(line(60))} and ${plus(line(-60))} at ±60°`,
    );
    const rows = BANDS.map((range) =>
      analysis.tiltOverYaw.find((row) => row.reading === "roll.eyeLine" && row.range === range && row.side === "both")!,
    );
    const all = analysis.tiltOverYaw.find(
      (row) => row.reading === "roll.eyeLine" && row.range === "all" && row.side === "both",
    )!;
    says(
      `median absolute error ${over(rows, (row) => row.medianAbsolute)} by yaw range, largest ${deg(all.maxAbsolute)}.`,
    );
  });

  it("finding 9 — the picture turned upside down", () => {
    const row = find(0, 0, 180);
    expect(row.face).toBe(true);
    says(
      `the readings are yaw ${deg(row.readings["yaw.matrix"])}, pitch ${deg(row.readings["pitch.matrix"])}, roll ${deg(row.readings["roll.matrix"])} from the matrix and ${deg(row.readings["roll.eyeLine"])} from the eye line`,
    );
    // "The matrix is that of an upright head": it carries the head's up to the picture's up, where a head rolled by 180° has it pointing down.
    expect(rotationOfMatrix(row.matrix)!.rotation[4]).toBeGreaterThan(0.95);
    expect(harnessRotation({ yaw: 0, pitch: 0, roll: 180 }, record.basePitch)[4]).toBeLessThan(-0.95);
    // "the canthi lie as on an upright face": atan2(Δz, Δx) within ±90° means the subject's left canthus is on the right.
    expect(Math.abs(row.readings["yaw.canthal"] as number)).toBeLessThan(90);
    // R6: the clamp on the truth hides the size of the error.
    const worst = analysis.largest.find((entry) => entry.reading === "roll.matrix")!;
    expect([worst.pose, worst.held]).toEqual(["roll +180°", -90]);
    says(
      `the reading says ${deg(worst.value)}, so the error is larger than the ${deg(Math.abs(worst.error))} the table can show`,
    );
  });

  it("finding 10 — pitch or roll added to a turn", () => {
    const change = (reading: string, added: string) =>
      deg(
        analysis.combined.find((row) => row.reading === reading && row.truth === "yaw.applied" && row.added === added)!
          .changeMax,
      );
    says(
      `±20° of pitch change the yaw from the matrix by up to ${change("yaw.matrix", "pitch ±20°")} and the yaw from the canthi by up to ${change("yaw.canthal", "pitch ±20°")}; ±20° of roll by up to ${change("yaw.matrix", "roll ±20°")} and ${change("yaw.canthal", "roll ±20°")}.`,
    );
    const worst = largestErrors(record.rows, "yaw.matrix", 1)[0];
    expect(worst.pose).toBe("yaw +60°, pitch +20°");
    says(
      `The largest error of the yaw from the matrix in the whole protocol is ${deg(worst.error)}, at yaw +60° with pitch +20°.`,
    );
  });

  it("finding 11 — the fitted table", () => {
    const heldOut = (reading: string, form: string) =>
      analysis.tables.heldOut.find(
        (row) => row.reading === reading && row.form === form && row.tested === "all" && row.side === "both",
      )!;
    const matrix = heldOut("yaw.matrix", "per side");
    const canthal = heldOut("yaw.canthal", "per side");
    expect(analysis.tables.tables.map((table) => [table.given, table.knots.length])).toEqual([
      [13, 13],
      [7, 7],
      [13, 13],
      [7, 7],
    ]);
    says(`Fitted on 13 turns and tested on the ${matrix.n} other turns inside ±60° that have a face`);
    says(
      `leaves a median absolute residual of ${deg(matrix.medianAbsolute)}, a p90 of ${deg(matrix.p90Absolute)} and a largest of ${deg(matrix.maxAbsolute)} for the matrix, and ${deg(canthal.medianAbsolute)} / ${deg(canthal.p90Absolute)} / ${deg(canthal.maxAbsolute)} for the canthi`,
    );
    const width = (reading: string, form: string) =>
      analysis.tables.halfWidth.find((row) => row.reading === reading && row.form === form)!;
    says(
      `off by up to ${deg(width("yaw.matrix", "per side").combined)} (matrix, per side), ${deg(width("yaw.matrix", "symmetric").combined)} (matrix, symmetric), ${deg(width("yaw.canthal", "per side").combined)} and ${deg(width("yaw.canthal", "symmetric").combined)} (canthi)`,
    );
    const steps = analysis.steps.find((step) => step.reading === "yaw.matrix")!;
    says(
      `${steps.result.notRising} of ${steps.result.pairs} neighbouring steps of the matrix yaw go back, by up to ${fixed(steps.result.largestFall, 2)}°`,
    );
    // R10.
    says(
      `to within ${deg(width("yaw.matrix", "per side").heldOut)} (matrix) and ${deg(width("yaw.canthal", "per side").heldOut)} (canthi), and misses combined poses by up to ${deg(width("yaw.matrix", "per side").combined)} and ${deg(width("yaw.canthal", "per side").combined)}`,
    );
    const knots = analysis.tables.tables.find(
      (table) => table.reading === "yaw.matrix" && table.form === "per side",
    )!.knots;
    expect(knots.slice(0, 2).map((knot) => knot.turn)).toEqual([-60, -50]);
    says(
      `the matrix reading gains ${fixed(knots[1].reading - knots[0].reading, 0)}° between the knots at −50° and −60°`,
    );
    // …and the largest miss is a reading beyond that last knot.
    const worst = analysis.tables.combined
      .filter((row) => row.reading === "yaw.matrix" && row.form === "per side")
      .sort((a, b) => b.maxAbsolute! - a.maxAbsolute!)[0];
    expect(worst.worst).toBe("yaw −60°, roll +20°");
    expect(find(-60, 0, 20).readings["yaw.matrix"] as number).toBeLessThan(knots[0].reading);
  });

  it("what the app stored for the two pictures of the browser suite", () => {
    // R11. The browser suite holds the app to these readings within 0.5°; the sentence quotes them.
    const turned = find(40);
    says(
      `yaw ${fixed(front.readings["yaw.matrix"], 4)}° and ${fixed(turned.readings["yaw.matrix"], 4)}°, pitch ${fixed(front.readings["pitch.matrix"], 4)}° and ${fixed(turned.readings["pitch.matrix"], 4)}°, roll ${fixed(front.readings["roll.eyeLine"], 4)}° and ${fixed(turned.readings["roll.eyeLine"], 4)}°`,
    );
  });

  it("the checks on the method", () => {
    says(
      `| Length of the three columns of the rotation part of the matrix, over every detection with a face | ${analysis.scale!.min.toFixed(6)} … ${analysis.scale!.max.toFixed(6)}, the columns perpendicular to 10⁻⁶ |`,
    );
    expect(analysis.scale!.skew).toBeLessThan(2e-6);
  });

  it("after the first run — where the sum of the two sides is not the difference of their magnitudes", () => {
    // Item 8: only where a yaw reading does not have the sign of its turn.
    const odd: string[] = [];
    for (const reading of ["yaw.matrix", "yaw.canthal", "yaw.fissure"] as const) {
      for (const row of record.rows) {
        if (!row.sweeps.includes("A") || row.yaw === 0 || !row.face) continue;
        if (Math.sign(row.readings[reading] as number) !== Math.sign(row.yaw)) odd.push(`${reading} at ${row.yaw}`);
      }
    }
    expect(odd).toEqual(["yaw.canthal at 1", "yaw.fissure at 1"]);
    const pair = (reading: "yaw.canthal" | "yaw.fissure") => [
      find(1).readings[reading] as number,
      find(-1).readings[reading] as number,
    ];
    const [c1, c2] = pair("yaw.canthal");
    const [f1, f2] = pair("yaw.fissure");
    says(
      `\`yaw.canthal\` reads ${fixed(c1, 2)}° and ${fixed(c2, 2)}° there (sum ${deg(c1 + c2)}, difference of magnitudes ${deg(Math.abs(c1) - Math.abs(c2))})`,
    );
    says(
      `\`yaw.fissure\` ${deg(f1)} and ${deg(f2)} (sum ${deg(f1 + f2)}, difference of magnitudes ${deg(Math.abs(f1) - Math.abs(f2))})`,
    );
    // …which is the first row of `yaw.fissure` in R5.
    expect(fixed(analysis.sides.find((row) => row.reading === "yaw.fissure" && row.range === "0–15°")!.sidesMax)).toBe(
      fixed(Math.abs(f1 + f2)),
    );
    says(`where the reading has the same sign on both sides (${deg(f1)} and ${deg(f2)})`);
  });

  it("after the first run — the limits of the app against the sweeps", () => {
    const limit = (reading: string, sweep: string, value: number) =>
      analysis.appLimits.find((row) => row.reading === reading && row.sweep === sweep && row.limit === value)!;
    const span = (reading: string, sweep: string, value: number): string => {
      const row = limit(reading, sweep, value);
      const [low, high] = [Math.abs(row.negative.first!), Math.abs(row.positive.first!)].sort((a, b) => a - b);
      return `${low}° to ${high}°`;
    };
    says(
      `the warning for a turned head appears at a turn of ${span("yaw.matrix", "A", 12)} and the error at ${span("yaw.matrix", "A", 25)}, where a reading that equalled the turn would give 13° and 26°`,
    );
    says(
      `With the fallback the frontal picture is ${deg(12 - Math.abs(front.readings["yaw.fissure"] as number))} below the warning, and a turn of ${span("yaw.fissure", "A", 12)} passes it.`,
    );
    says(
      `the eye line passes the 4° limit at a turn of ${span("roll.eyeLine", "A", 4)} and the 8° limit at ${span("roll.eyeLine", "A", 8)}`,
    );
    // "The roll limits are reached where the roll says, to within a degree": a roll that read itself would pass them at 5° and 9°.
    for (const [value, ideal] of [
      [4, 5],
      [8, 9],
    ] as const) {
      const row = limit("roll.eyeLine", "C", value);
      expect(Math.abs(Math.abs(row.negative.first!) - ideal)).toBeLessThanOrEqual(1);
      expect(Math.abs(Math.abs(row.positive.first!) - ideal)).toBeLessThanOrEqual(1);
    }
    const pitch = limit("pitch.matrix", "B", 10);
    says(
      `The pitch warning appears at ${pitch.positive.first}° of added pitch on one side and at ${Math.abs(pitch.negative.first!)}° on the other, because the frontal picture already reads ${deg(pitch.frontal)}.`,
    );
  });
});
