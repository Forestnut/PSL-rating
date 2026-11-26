/**
 * The arithmetic of the pose calibration (`e2e/support/pose-calibration.ts`) on inputs whose answer
 * is known exactly. This says the *code* computes what the protocol in `docs/pose-calibration.md`
 * describes; what the detector's readings are is measured by `e2e/visibility/pose-calibration.exp.ts`
 * and held in the record, which the second half of this file recomputes.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { poseFromMatrix } from "@/lib/detection";
import {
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
  fitAndTest,
  fitTable,
  fixed,
  followedAngles,
  formatTables,
  handedness,
  harnessRotation,
  largestErrors,
  markdownTable,
  matrixOfRotation,
  multiply,
  onClamp,
  onSide,
  poseKey,
  poseLabel,
  protocolPoses,
  quantile,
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
const apply = (rotation: Rotation, [x, y, z]: number[]): number[] => [0, 1, 2].map((row) => rotation[row * 3] * x + rotation[row * 3 + 1] * y + rotation[row * 3 + 2] * z);
const expectClose = (actual: readonly number[], expected: readonly number[], digits = 10) => actual.forEach((value, index) => expect(value).toBeCloseTo(expected[index], digits));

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
    expect(Math.abs(multiply(rotationX(20), rotationY(35))[2] - multiply(rotationY(35), rotationX(20))[2])).toBeGreaterThan(0.01);
  });

  it("builds the harness rotation as three.js does for the order ZXY", () => {
    // Matrix4.makeRotationFromEuler, branch 'ZXY', written out: a, b = cos, sin of x; c, d of y; e, f of z.
    const three = (x: number, y: number, z: number): number[] => {
      const [a, b, c, d, e, f] = [Math.cos(rad(x)), Math.sin(rad(x)), Math.cos(rad(y)), Math.sin(rad(y)), Math.cos(rad(z)), Math.sin(rad(z))];
      const [ce, cf, de, df] = [c * e, c * f, d * e, d * f];
      return [ce - df * b, -a * f, de + cf * b, cf + de * b, a * e, df - ce * b, -a * d, b, a * c];
    };
    for (const pose of [FRONT, { yaw: 40, pitch: 0, roll: 0 }, { yaw: -60, pitch: 20, roll: 0 }, { yaw: 30, pitch: -10, roll: 20 }, { yaw: 0, pitch: 0, roll: 180 }]) {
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
    for (const angles of [FRONT, { yaw: 35, pitch: 0, roll: 0 }, { yaw: 0, pitch: -25, roll: 0 }, { yaw: 0, pitch: 0, roll: 70 }, { yaw: -50, pitch: 20, roll: -15 }, { yaw: 80, pitch: 50, roll: 85 }]) {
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
    for (const pose of [{ yaw: 40, pitch: 0, roll: 0 }, { yaw: 0, pitch: -20, roll: 0 }, { yaw: 0, pitch: 0, roll: 25 }]) {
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
    const followed = followedAngles({ yaw: 0, pitch: 17, roll: 0 }, FRONT, appOrderRotation({ yaw: 0, pitch: 4, roll: 0 }), BASE);
    expect(followed.pitch).toBeCloseTo(21, 9);
    expect(followed.yaw).toBeCloseTo(0, 9);
    expect(followed.roll).toBeCloseTo(0, 9);
  });

  it("for a pure turn it is a rotation about an axis tilted by the base pitch — not the turn itself", () => {
    // Rx(b) · Ry(θ) · Rx(−b) turns by θ about (0, cos b, sin b). Its yaw in the app's order:
    const expected = (turn: number): number => deg(Math.atan2(Math.sin(rad(turn)) * Math.cos(rad(BASE)), Math.cos(rad(turn)) * Math.cos(rad(BASE)) ** 2 + Math.sin(rad(BASE)) ** 2));
    for (const turn of [10, 30, 60, -45]) expect(followedAngles({ yaw: turn, pitch: 0, roll: 0 }, FRONT, IDENTITY, BASE).yaw).toBeCloseTo(expected(turn), 9);
    expect(followedAngles({ yaw: 60, pitch: 0, roll: 0 }, FRONT, IDENTITY, BASE).yaw).toBeCloseTo(58.87, 2);
    // Without a base pitch the turn comes back as it was applied.
    expect(followedAngles({ yaw: 60, pitch: 0, roll: 0 }, FRONT, IDENTITY, 0).yaw).toBeCloseTo(60, 9);
  });

  it("gives a detector that follows the rotation exactly an error of zero at every pose of the protocol", () => {
    const frontReading = appOrderRotation({ yaw: -0.8, pitch: 7, roll: 0.6 });
    const frontHarness = harnessRotation(FRONT, BASE);
    let largest = 0;
    for (const pose of protocolPoses()) {
      const reported = poseFromMatrix(matrixOfRotation(multiply(harnessRotation(pose, BASE), multiply(transpose(frontHarness), frontReading))))!;
      const followed = followedAngles(pose, FRONT, frontReading, BASE);
      largest = Math.max(largest, Math.abs(reported.yaw - followed.yaw), Math.abs(reported.pitch - followed.pitch), Math.abs(reported.roll - followed.roll));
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
    expect(summarize([{ label: "x", truth: 70, reading: null }])).toMatchObject({ n: 0, withoutFace: 1, medianSigned: null, medianAbsolute: null, p90Absolute: null, maxAbsolute: null, worst: null });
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
    expect([0, 15, 16, 35, 36, 55, 56, 90].map((turn) => bandOf(YAW_BANDS, turn))).toEqual(["0–15°", "0–15°", "16–35°", "16–35°", "36–55°", "36–55°", "56° and more", "56° and more"]);
    expect(bandOf(YAW_BANDS, -40)).toBe("36–55°");
    expect(bandOf(YAW_BANDS, 15.5)).toBe("16–35°");
  });

  it("leaves the frontal picture and anything past 30° out of the pitch and roll bands", () => {
    expect([0, 1, 10, 11, 20, 21, 30, 31, 45].map((angle) => bandOf(TILT_BANDS, angle))).toEqual([null, "1–10°", "1–10°", "11–20°", "11–20°", "21–30°", "21–30°", null, null]);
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
    for (const [plus, minus, flipped] of [[46.4, -43, -45], [10, -10, -10], [7.5, -9, -9.2], [30, -30, -28]]) {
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
    expect(IN_MIRROR).toEqual({ "yaw.matrix": "negated", "yaw.canthal": "negated", "yaw.fissure": "negated", "pitch.matrix": "unchanged", "roll.eyeLine": "negated", "roll.matrix": "negated" });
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
    expect(sorted(inSweep("B").map((pose) => pose.pitch))).toEqual(Array.from({ length: 61 }, (_, index) => index - 30));
    expect(inSweep("B").every((pose) => pose.yaw === 0 && pose.roll === 0)).toBe(true);
    expect(sorted(inSweep("C").map((pose) => pose.roll))).toEqual(Array.from({ length: 61 }, (_, index) => index - 30));
    expect(inSweep("C").every((pose) => pose.yaw === 0 && pose.pitch === 0)).toBe(true);
    expect(inSweep("C′").map((pose) => pose.roll).sort((a, b) => a - b)).toEqual([-90, -60, -45, 45, 60, 90, 180]);
    expect(inSweep("D")).toHaveLength(64);
    expect(inSweep("D").every((pose) => [15, 30, 45, 60].includes(Math.abs(pose.yaw)) && (pose.pitch === 0) !== (pose.roll === 0))).toBe(true);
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
  options: { frontal?: Angles; flipped?: (pose: ProtocolPose, exact: Readings) => Partial<Readings> | "no face" } = {}
): PoseRow[] => {
  const frontReading = appOrderRotation(options.frontal ?? FRONT);
  const none = Object.fromEntries(READINGS.map((reading) => [reading, null])) as Readings;
  return protocolPoses().map((pose) => {
    const followed = followedAngles(pose, FRONT, frontReading, BASE);
    // The eye line of a made-up head: the app counts it clockwise, the harness anticlockwise.
    const eyeLine = -pose.roll;
    const truth = { "yaw.applied": pose.yaw, "yaw.followed": followed.yaw, "pitch.followed": followed.pitch, "roll.followed": followed.roll, "roll.eyeLine": eyeLine };
    const exact: Readings = { "yaw.matrix": followed.yaw, "yaw.canthal": pose.yaw, "yaw.fissure": pose.yaw, "pitch.matrix": followed.pitch, "roll.eyeLine": eyeLine, "roll.matrix": followed.roll };
    const mirrored: Readings = { "yaw.matrix": -followed.yaw, "yaw.canthal": -pose.yaw, "yaw.fissure": -pose.yaw, "pitch.matrix": followed.pitch, "roll.eyeLine": -eyeLine, "roll.matrix": -followed.roll };
    const answer = read(pose, exact);
    const row: PoseRow = { ...pose, face: answer !== "no face", matrix: null, readings: answer === "no face" ? none : { ...exact, ...answer }, truth };
    if (pose.sweeps.includes("A")) {
      const other = options.flipped ? options.flipped(pose, mirrored) : answer === "no face" ? "no face" : {};
      row.flipped = { face: other !== "no face", matrix: null, readings: other === "no face" ? none : { ...mirrored, ...other } };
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
    for (const row of analysis.combined.filter((entry) => !(entry.reading === "yaw.matrix" && entry.truth === "yaw.applied"))) expect(row.maxAbsolute, `${row.reading} ${row.added}`).toBeCloseTo(0, 9);
  });

  it("still differs from the yaw applied by the share of the angle order — which is not an error of the detector", () => {
    // A pure turn θ, seen with the base pitch b, reads atan2(sin θ · cos b, cos θ · cos² b + sin² b) in the app's order.
    const inAppOrder = (turn: number): number => deg(Math.atan2(Math.sin(rad(turn)) * Math.cos(rad(BASE)), Math.cos(rad(turn)) * Math.cos(rad(BASE)) ** 2 + Math.sin(rad(BASE)) ** 2));
    const all = analysis.yaw.find((row) => row.reading === "yaw.matrix" && row.range === "all" && row.side === "both")!;
    expect(all.maxAbsolute).toBeCloseTo(62 - inAppOrder(62), 9);
    expect(all.maxAbsolute!).toBeGreaterThan(1);
    expect(all.maxAbsolute!).toBeLessThan(1.3);
    // With pitch added to the turn the two orders drift further apart.
    const added = analysis.combined.find((row) => row.reading === "yaw.matrix" && row.truth === "yaw.applied" && row.added === "pitch ±20°")!;
    expect(added.maxAbsolute!).toBeGreaterThan(1.3);
  });

  it("counts the poses of every yaw range, with and without a face", () => {
    const row = (range: string, side: string) => analysis.yaw.find((entry) => entry.reading === "yaw.matrix" && entry.range === range && entry.side === side)!;
    expect([row("0–15°", "both").n, row("0–15°", "negative").n, row("0–15°", "positive").n]).toEqual([31, 15, 15]);
    expect([row("16–35°", "both").n, row("36–55°", "both").n]).toEqual([40, 40]);
    // 56…62 on each side have a face, 63…90 do not.
    expect([row("56° and more", "positive").n, row("56° and more", "positive").withoutFace]).toEqual([7, 28]);
    expect([row("all", "both").n, row("all", "both").withoutFace]).toEqual([125, 56]);
  });

  it("counts the poses of every pitch and roll range", () => {
    const pitch = (range: string, side: string) => analysis.pitch.find((entry) => entry.range === range && entry.side === side)!;
    expect([pitch("1–10°", "both").n, pitch("11–20°", "negative").n, pitch("21–30°", "positive").n, pitch("all", "both").n]).toEqual([20, 10, 10, 60]);
    expect(analysis.roll.filter((entry) => entry.range === "all" && entry.side === "both").map((entry) => entry.n)).toEqual([60, 60]);
  });

  it("finds where the face is lost, on each side", () => {
    expect(analysis.limits).toEqual({ negative: { lastWithFace: -62, foundAgain: [] }, positive: { lastWithFace: 62, foundAgain: [] } });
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
    for (const step of analysis.steps) expect(step).toMatchObject({ from: -62, to: 62, result: { pairs: 124, notRising: 0, largestFall: 0 } });
  });

  it("fits tables that return the turn — exactly for a reading that is the turn", () => {
    expect(analysis.tables.tables.map((table) => [table.reading, table.form, table.given, table.knots.length])).toEqual([
      ["yaw.matrix", "per side", 13, 13],
      ["yaw.matrix", "symmetric", 7, 7],
      ["yaw.canthal", "per side", 13, 13],
      ["yaw.canthal", "symmetric", 7, 7],
    ]);
    const canthal = (list: typeof analysis.tables.heldOut) => list.filter((row) => row.reading === "yaw.canthal");
    for (const row of [...canthal(analysis.tables.heldOut), ...canthal(analysis.tables.beyond), ...canthal(analysis.tables.combined)]) if (row.n) expect(row.maxAbsolute).toBeCloseTo(0, 9);
    for (const row of analysis.tables.halfWidth.filter((entry) => entry.reading === "yaw.canthal")) expect([row.heldOut, row.beyond, row.combined].every((value) => value !== null && value < 1e-9)).toBe(true);
  });

  it("a table fitted on pure turns takes the angle order out of pure turns, and not out of combined poses", () => {
    const matrix = analysis.tables.halfWidth.find((entry) => entry.reading === "yaw.matrix" && entry.form === "per side")!;
    // Between two knots the curve of the app-order yaw is almost straight: hundredths of a degree are left.
    expect(matrix.heldOut!).toBeLessThan(0.02);
    // With pitch or roll added the same reading belongs to another turn: the table is off by degrees, for an exact detector.
    expect(matrix.combined!).toBeGreaterThan(1.5);
  });

  it("tests the tables on the poses they were not fitted to, and only those", () => {
    const all = analysis.tables.heldOut.find((row) => row.reading === "yaw.matrix" && row.form === "per side" && row.tested === "all" && row.side === "both")!;
    // 119 turns strictly inside ±60°, 11 of them knots.
    expect(all.n).toBe(108);
    const beyond = analysis.tables.beyond.find((row) => row.reading === "yaw.matrix" && row.form === "per side" && row.side === "both")!;
    expect([beyond.n, beyond.withoutFace]).toEqual([4, 56]);
    expect(analysis.tables.combined.filter((row) => row.reading === "yaw.matrix" && row.form === "per side").map((row) => row.n)).toEqual([16, 16, 16, 16]);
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
    const ranges = summarizeRanges(rows.filter((row) => row.sweeps.includes("A")), (row) => row.yaw, YAW_BANDS, "yaw.matrix", "yaw.applied");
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
      "yaw.matrix"
    ).find((row) => row.range === "all")!;
    expect([handed.sidesMedian, handed.detectorMedian, handed.headMedian].map((value) => Number(value!.toFixed(9)))).toEqual([4, 4, 0]);

    // Even-handed detector, uneven head: negative turns read 3° closer to the frontal than positive ones.
    const uneven = summarizeSides(
      rowsOf((pose) => ({ "yaw.matrix": pose.yaw < 0 ? pose.yaw + 3 : pose.yaw }), { flipped: (pose) => ({ "yaw.matrix": pose.yaw < 0 ? -(pose.yaw + 3) : -pose.yaw }) }),
      "yaw.matrix"
    ).find((row) => row.range === "all")!;
    expect([uneven.sidesMedian, uneven.detectorMedian, uneven.headMedian].map((value) => Number(value!.toFixed(9)))).toEqual([3, 0, 3]);
    expect(uneven.n).toBe(90);
  });

  it("treats the pitch as the angle a mirror leaves alone", () => {
    const rows = rowsOf((pose, exact) => ({ "pitch.matrix": exact["pitch.matrix"]! + (pose.yaw > 0 ? 1.5 : 0) }), { flipped: (_pose, mirrored) => ({ "pitch.matrix": mirrored["pitch.matrix"]! }) });
    const pitch = summarizeSides(rows, "pitch.matrix").find((row) => row.range === "all")!;
    // The +θ picture reads 1.5° more than its own mirror image: the detector's. The two real sides differ by the same.
    expect([pitch.sidesMedian, pitch.detectorMedian, pitch.headMedian].map((value) => Number(value!.toFixed(9)))).toEqual([1.5, 1.5, 0]);
  });

  it("finds a face that comes back beyond the limit", () => {
    const rows = rowsOf((pose) => (Math.abs(pose.yaw) > 60 && pose.yaw !== 70 && pose.yaw !== 71 ? "no face" : {}));
    expect(detectionLimit(rows, "positive")).toEqual({ lastWithFace: 60, foundAgain: [70, 71] });
    expect(detectionLimit(rows, "negative")).toEqual({ lastWithFace: -60, foundAgain: [] });
  });

  it("sees a yaw reading that stops rising, and the table that then cannot tell the turns apart", () => {
    // Saturates: above 50° the reading stays at 40°.
    const rows = rowsOf((pose) => (Math.abs(pose.yaw) > 60 ? "no face" : { "yaw.matrix": Math.sign(pose.yaw) * Math.min(0.8 * Math.abs(pose.yaw), 40) }));
    const analysis = analyse(rows);
    const step = analysis.steps.find((entry) => entry.reading === "yaw.matrix")!;
    // 50 → 51 … 59 → 60 on each side: ten plateau steps a side.
    expect(step.result).toMatchObject({ pairs: 120, notRising: 20, largestFall: 0 });
    const table = analysis.tables.tables.find((entry) => entry.reading === "yaw.matrix" && entry.form === "per side")!;
    // The knots at ±50° and ±60° read the same and are pooled: 13 given, 11 left.
    expect([table.given, table.knots.length]).toEqual([13, 11]);
    expect(table.knots[table.knots.length - 1]).toEqual({ reading: 40, turn: 55 });
    // Every turn from 50° to 60° now comes back as 55°: the residual at 59° is −4°.
    const outer = analysis.tables.heldOut.find((row) => row.reading === "yaw.matrix" && row.form === "per side" && row.tested === "56° and more" && row.side === "positive")!;
    expect(outer.maxAbsolute).toBeCloseTo(4, 9);
    expect(outer.worst).toBe("yaw +59°");
  });

  it("lists the largest errors first, with what they were held against", () => {
    const rows = rowsOf((pose) => ({ "yaw.canthal": pose.yaw === 37 && pose.pitch === 0 && pose.roll === 0 ? 20 : pose.yaw === -12 && pose.pitch === 0 && pose.roll === 0 ? -5.5 : pose.yaw }));
    const largest = largestErrors(rows, "yaw.canthal", 3);
    expect(largest.map((entry) => [entry.pose, entry.value, entry.held, entry.error])).toEqual([
      ["yaw +37°", 20, 37, -17],
      ["yaw −12°", -5.5, -12, 6.5],
      [largest[2].pose, largest[2].value, largest[2].held, 0],
    ]);
    expect(largest[0].truth).toBe(TRUTH_OF["yaw.canthal"]);
  });

  it("flags a reading that sits on a clamp of poseFromMatrix, and only where a face was found", () => {
    const rows = rowsOf((pose) => (pose.roll === 90 ? "no face" : pose.yaw === 44 ? { "yaw.matrix": 90 } : pose.pitch === -30 ? { "pitch.matrix": -60 } : pose.yaw === 45 ? { "yaw.matrix": 89.99 } : {}));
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
    const rows = rowsOf((pose, exact) => ({ "yaw.matrix": followedAngles(pose, FRONT, appOrderRotation(frontal), BASE).yaw, "pitch.matrix": exact["pitch.matrix"] }), { frontal });
    const analysis = analyse(rows);
    // Against the same rotation in the app's order: nothing.
    for (const row of analysis.yawFollowed) if (row.n) expect(row.maxAbsolute).toBeCloseTo(0, 9);
    // Against the yaw applied: the frontal offset, plus the share of the angle order.
    expect(analysis.frontal["yaw.matrix"]).toBeCloseTo(-0.8, 9);
    const first = analysis.yaw.find((row) => row.reading === "yaw.matrix" && row.range === "0–15°" && row.side === "both")!;
    expect(first.medianSigned!).toBeLessThan(-0.5);
    expect(first.maxAbsolute!).toBeLessThan(1.5);
  });

  it("refuses to analyse rows whose frontal picture has no face", () => {
    expect(() => analyse(rowsOf((pose) => (pose.yaw === 0 && pose.pitch === 0 && pose.roll === 0 ? "no face" : {})))).toThrow(/frontal picture/);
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
    const symmetric = outcome.heldOut.find((row) => row.form === "symmetric" && row.tested === "all" && row.side === "both")!;
    expect(symmetric.maxAbsolute).toBeCloseTo(all.maxAbsolute!, 9);
    expect(outcome.halfWidth.find((row) => row.form === "per side")!.heldOut).toBeCloseTo(all.maxAbsolute!, 12);
  });

  it("a symmetric table cannot follow a detector that reads the two sides differently", () => {
    const rows = rowsOf((pose) => (Math.abs(pose.yaw) > 60 ? "no face" : { "yaw.matrix": pose.yaw > 0 ? 0.8 * pose.yaw : 0.7 * pose.yaw }));
    const outcome = fitAndTest(rows, ["yaw.matrix"]);
    const perSide = outcome.heldOut.find((row) => row.form === "per side" && row.tested === "all" && row.side === "both")!;
    const symmetric = outcome.heldOut.find((row) => row.form === "symmetric" && row.tested === "all" && row.side === "both")!;
    expect(perSide.maxAbsolute).toBeCloseTo(0, 9);
    // The symmetric table divides by 0.75: a reading of 0.8 · 59 comes back as 62.9°.
    expect(symmetric.maxAbsolute).toBeCloseTo((0.8 / 0.75) * 59 - 59, 9);
    // …and one of 0.7 · 59 as 55.1°: the same distance on the other side.
    expect(symmetric.worst).toMatch(/^yaw [+−]59°$/);
    const bySide = (side: string) => outcome.heldOut.find((row) => row.form === "symmetric" && row.tested === "all" && row.side === side)!;
    expect(bySide("positive").medianSigned!).toBeGreaterThan(0);
    expect(bySide("negative").medianSigned!).toBeGreaterThan(0);
  });
});

// ------------------------------------------------------------------------------------ the record

describe("a fresh run against the record (P11)", () => {
  const recorded = rowsOf((pose) => (Math.abs(pose.yaw) > 60 ? "no face" : { "yaw.matrix": 0.8 * pose.yaw }));
  const copy = (): PoseRow[] => JSON.parse(JSON.stringify(recorded)) as PoseRow[];
  const find = (rows: PoseRow[], yaw: number): PoseRow => rows.find((row) => row.yaw === yaw && row.pitch === 0 && row.roll === 0)!;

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
    expect(markdownTable(["a", "b"], [[1, "x"], [2, "y"]])).toBe("| a | b |\n| --- | --- |\n| 1 | x |\n| 2 | y |");
  });

  it("names every table the report and the documentation use", () => {
    const tables = formatTables(rowsOf((pose) => (Math.abs(pose.yaw) > 60 ? "no face" : { "yaw.matrix": 0.8 * pose.yaw })));
    expect(Object.keys(tables).sort()).toEqual(
      [
        "clamped",
        "combined",
        "curve",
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
        "tilt over yaw",
        "yaw.canthal",
        "yaw.fissure",
        "yaw.matrix",
        "yaw.matrix, app order",
      ].sort()
    );
    expect(tables.limits).toContain("| − | −60°; not found again up to 90° |");
    expect(tables.limits).toContain("| + | 60°; not found again up to 90° |");
    expect(tables.clamped.split("\n").slice(2)).toEqual(["| `roll.matrix` | roll −90° | −90.0° |", "| `roll.matrix` | roll +90° | 90.0° |", "| `roll.matrix` | roll +180° | 90.0° |"]);
    expect(formatTables(rowsOf((pose) => (Math.abs(pose.roll) >= 90 ? "no face" : {}))).clamped).toBe("No reading sits on a clamp.");
    // The curve every 5° stops one step after the last turn with a face.
    expect(tables.curve.split("\n").filter((line) => line.startsWith("| ±")).map((line) => line.split(" | ")[0])).toEqual(["| ±5°", "| ±10°", "| ±15°", "| ±20°", "| ±25°", "| ±30°", "| ±35°", "| ±40°", "| ±45°", "| ±50°", "| ±55°", "| ±60°", "| ±65°"]);
    expect(tables.curve).toContain("| ±40° |");
    expect(tables.curve.split("\n").find((line) => line.startsWith("| ±40°"))).toContain("32.0° / −32.0°");
    expect(tables.curve.split("\n").find((line) => line.startsWith("| ±65°"))).toContain("— / —");
    expect(tables.signs.split("\n").find((line) => line.includes("`roll.eyeLine`"))).toBe("| `roll.eyeLine` | −10.0° | 10.0° |");
  });
});

// --------------------------------------------------------------------- the readings of record
//
// The second half: the committed record of the run (`e2e/visibility/pose-calibration.record.json`).
// Added with the results; see the end of this file.

export const RECORD_PATH = path.join(__dirname, "..", "e2e", "visibility", "pose-calibration.record.json");
export const readRecord = (): RecordFile => JSON.parse(readFileSync(RECORD_PATH, "utf8")) as RecordFile;
