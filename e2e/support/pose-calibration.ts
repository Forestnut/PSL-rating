/**
 * Arithmetic of the pose calibration — protocol and results in `docs/research/pose-calibration.md`.
 *
 * Question: how far are the head angles FaceLab reads from the detector from the rotation the
 * harness applied to the head? `e2e/visibility/pose-calibration.exp.ts` collects one row per
 * picture; everything that is then computed from the rows is in this file, so that the published
 * figures can be recomputed from the committed record without a browser
 * (`tests/pose-calibration.test.ts`).
 *
 * NOT part of the product. Nothing under `src/` imports this file and it decides nothing a user
 * sees: no pose logic, no threshold. The only thing it takes from the app is `poseFromMatrix`, the
 * function whose output is being calibrated — the truth is read with it too, so that its angle
 * order and its clamps apply to both sides of every comparison.
 *
 * Pure functions.
 */
import { poseFromMatrix } from "../../src/lib/detection";

// ----------------------------------------------------------------------------------- rotations

export interface Angles {
  yaw: number;
  pitch: number;
  roll: number;
}

/** A 3 × 3 rotation, row by row. Axes as in the renderer and in MediaPipe's camera space: x right, y up, z towards the camera. */
export type Rotation = readonly number[];

const radians = (degrees: number): number => (degrees * Math.PI) / 180;

export const IDENTITY: Rotation = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** Tips the head forward for a positive angle: the nose goes down. */
export const rotationX = (degrees: number): Rotation => {
  const c = Math.cos(radians(degrees));
  const s = Math.sin(radians(degrees));
  return [1, 0, 0, 0, c, -s, 0, s, c];
};

/** Turns the nose towards the right of the picture for a positive angle. */
export const rotationY = (degrees: number): Rotation => {
  const c = Math.cos(radians(degrees));
  const s = Math.sin(radians(degrees));
  return [c, 0, s, 0, 1, 0, -s, 0, c];
};

/** Rotates the picture's content anticlockwise for a positive angle. */
export const rotationZ = (degrees: number): Rotation => {
  const c = Math.cos(radians(degrees));
  const s = Math.sin(radians(degrees));
  return [c, -s, 0, s, c, 0, 0, 0, 1];
};

export const multiply = (a: Rotation, b: Rotation): Rotation => {
  const product: number[] = [];
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      product.push(a[row * 3] * b[column] + a[row * 3 + 1] * b[3 + column] + a[row * 3 + 2] * b[6 + column]);
    }
  }
  return product;
};

export const transpose = (a: Rotation): Rotation => [a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]];

/**
 * The rotation the harness gives the head for a pose: `head.rotation.order = "ZXY"` in
 * `e2e/support/render/render.html`, which is roll · pitch · yaw — the head is turned about its own
 * vertical axis first, then tipped about the camera's horizontal axis, then rotated about the line
 * of sight. `basePitch` is the pitch every picture carries (`RENDER.pitch`).
 */
export const harnessRotation = (pose: Angles, basePitch: number): Rotation =>
  multiply(rotationZ(pose.roll), multiply(rotationX(basePitch + pose.pitch), rotationY(pose.yaw)));

/**
 * The rotation that `poseFromMatrix` reads back as these three angles: yaw · pitch · roll. Not the
 * harness's order; the two agree only when a single angle is not zero.
 */
export const appOrderRotation = (angles: Angles): Rotation =>
  multiply(rotationY(angles.yaw), multiply(rotationX(angles.pitch), rotationZ(angles.roll)));

/** A column-major 4 × 4 matrix, as MediaPipe returns it, with this rotation and nothing else. */
export const matrixOfRotation = (rotation: Rotation): number[] => [
  rotation[0],
  rotation[3],
  rotation[6],
  0,
  rotation[1],
  rotation[4],
  rotation[7],
  0,
  rotation[2],
  rotation[5],
  rotation[8],
  0,
  0,
  0,
  0,
  1,
];

export interface MatrixRotation {
  /** The three columns of the upper-left block, each scaled to length 1. */
  rotation: Rotation;
  /** Their lengths before that. `poseFromMatrix` reads the pitch from one entry as it is, which is only right when these are 1. */
  scale: [number, number, number];
  /** Largest cosine between two of the columns: 0 when they are perpendicular. */
  skew: number;
}

/** The rotation part of a column-major 4 × 4 matrix. Null when the matrix is too short or has an empty column. */
export const rotationOfMatrix = (data: readonly number[] | null | undefined): MatrixRotation | null => {
  if (!data || data.length < 16) return null;
  const columns = [0, 4, 8].map((start) => [data[start], data[start + 1], data[start + 2]]);
  const lengths = columns.map((column) => Math.hypot(column[0], column[1], column[2]));
  if (lengths.some((length) => !(length > 0))) return null;
  const unit = columns.map((column, index) => column.map((value) => value / lengths[index]));
  const dot = (a: number[], b: number[]): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return {
    rotation: [
      unit[0][0],
      unit[1][0],
      unit[2][0],
      unit[0][1],
      unit[1][1],
      unit[2][1],
      unit[0][2],
      unit[1][2],
      unit[2][2],
    ],
    scale: [lengths[0], lengths[1], lengths[2]],
    skew: Math.max(Math.abs(dot(unit[0], unit[1])), Math.abs(dot(unit[0], unit[2])), Math.abs(dot(unit[1], unit[2]))),
  };
};

/** The three angles of a rotation as the app reads them — by the app's own function. */
export const anglesInAppOrder = (rotation: Rotation): Angles => {
  const pose = poseFromMatrix(matrixOfRotation(rotation));
  if (!pose) throw new Error("poseFromMatrix returned nothing for a 16-number matrix.");
  return pose;
};

/**
 * The second truth of the protocol (P4): what the detector would report for `pose` if, starting
 * from its own reading of the frontal picture, it followed the applied rotation exactly —
 * `R(pose) · R(front)⁻¹ · M(front)` read in the app's order. At the frontal pose it returns the
 * frontal reading itself, so the error there is zero by construction.
 */
export const followedAngles = (pose: Angles, front: Angles, frontReading: Rotation, basePitch: number): Angles =>
  anglesInAppOrder(
    multiply(harnessRotation(pose, basePitch), multiply(transpose(harnessRotation(front, basePitch)), frontReading)),
  );

// ---------------------------------------------------------------------------------- statistics

/**
 * The value at rank `q · (n − 1)` of the sorted values, interpolated linearly between its two
 * neighbours. Null for an empty list.
 */
export const quantile = (values: readonly number[], q: number): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(Math.max(q, 0), 1) * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  return sorted[low] + (sorted[high] - sorted[low]) * (rank - low);
};

export interface Observation {
  /** Names the pose in a table. */
  label: string;
  truth: number;
  /** Null: no face was found, so there is nothing to compare. */
  reading: number | null;
}

export interface ErrorSummary {
  /** Poses with a reading. */
  n: number;
  /** Poses without one. Counted, never scored as an error. */
  withoutFace: number;
  /** Median of reading − truth: the direction of the bias. */
  medianSigned: number | null;
  medianAbsolute: number | null;
  p90Absolute: number | null;
  maxAbsolute: number | null;
  /** Label of the pose with the largest absolute error. */
  worst: string | null;
  /** Median of reading ÷ truth over the poses whose truth is at least `RATIO_FROM` degrees from zero. */
  medianRatio: number | null;
  ratioN: number;
}

/** Below this a ratio of two angles says nothing: it divides by almost zero. */
export const RATIO_FROM = 10;

export const summarize = (observations: readonly Observation[]): ErrorSummary => {
  const read = observations.filter(
    (observation): observation is Observation & { reading: number } => observation.reading !== null,
  );
  const errors = read.map((observation) => observation.reading - observation.truth);
  const absolute = errors.map(Math.abs);
  let worst: string | null = null;
  let largest = -1;
  read.forEach((observation, index) => {
    if (absolute[index] > largest) {
      largest = absolute[index];
      worst = observation.label;
    }
  });
  const ratios = read
    .filter((observation) => Math.abs(observation.truth) >= RATIO_FROM)
    .map((observation) => observation.reading / observation.truth);
  return {
    n: read.length,
    withoutFace: observations.length - read.length,
    medianSigned: quantile(errors, 0.5),
    medianAbsolute: quantile(absolute, 0.5),
    p90Absolute: quantile(absolute, 0.9),
    maxAbsolute: absolute.length ? Math.max(...absolute) : null,
    worst,
    medianRatio: quantile(ratios, 0.5),
    ratioN: ratios.length,
  };
};

// -------------------------------------------------------------------------------------- ranges

export interface Band {
  label: string;
  /** The band holds the angles whose magnitude is above `over` and at most `upTo`. */
  over: number;
  upTo: number;
}

/** P7 — the bands of the visibility experiment (`yawBand` there), written for steps of 1°. The frontal picture belongs to the first. */
export const YAW_BANDS: readonly Band[] = [
  { label: "0–15°", over: -1, upTo: 15 },
  { label: "16–35°", over: 15, upTo: 35 },
  { label: "36–55°", over: 35, upTo: 55 },
  { label: "56° and more", over: 55, upTo: Infinity },
];

/** P7 — for the pitch and the roll sweep. The frontal picture belongs to none: its error is zero by construction. */
export const TILT_BANDS: readonly Band[] = [
  { label: "1–10°", over: 0, upTo: 10 },
  { label: "11–20°", over: 10, upTo: 20 },
  { label: "21–30°", over: 20, upTo: 30 },
];

export const bandOf = (bands: readonly Band[], angle: number): string | null => {
  const magnitude = Math.abs(angle);
  return bands.find((band) => magnitude > band.over && magnitude <= band.upTo)?.label ?? null;
};

export type Side = "negative" | "positive" | "both";
export const SIDES: readonly Side[] = ["negative", "positive", "both"];
/** The frontal picture is on neither side; it is part of "both". */
export const onSide = (angle: number, side: Side): boolean =>
  side === "both" ? true : side === "negative" ? angle < 0 : angle > 0;

// ------------------------------------------------------------------------------ both directions

/**
 * What an even-handed estimator makes zero (P8). A flipped picture of the head at +θ shows a
 * mirror-image head at −θ: an angle that changes sign in a mirror (yaw, roll) must come back
 * negated, one that does not (pitch) unchanged.
 */
export const handedness = (reading: number, flipped: number, inMirror: "negated" | "unchanged"): number =>
  inMirror === "negated" ? reading + flipped : reading - flipped;

/**
 * For a turn θ > 0 of the yaw sweep: how much the two sides differ, and how that splits into the
 * estimator's own handedness and what the head and the light contribute.
 *
 *   sides = reading(+θ) + reading(−θ)            — zero when the two sides mirror each other
 *   detector = reading(+θ) + flipped(+θ)         — zero for an even-handed estimator
 *   head = reading(−θ) − flipped(+θ)             — zero when the head at −θ looks like the mirror image of the head at +θ
 *
 * `sides = detector + head`, exactly.
 */
export const splitSides = (
  plus: number,
  minus: number,
  flippedPlus: number,
): { sides: number; detector: number; head: number } => ({
  sides: plus + minus,
  detector: plus + flippedPlus,
  head: minus - flippedPlus,
});

// ---------------------------------------------------------------------------------- monotonicity

export interface StepsBack {
  /** Neighbouring pairs that both have a reading. */
  pairs: number;
  /** Of those, the pairs at which the reading does not rise. */
  notRising: number;
  /** The largest fall between two neighbours, in degrees (0 when there is none). */
  largestFall: number;
  /** Index of the first pose of that pair. */
  at: number | null;
}

/** `readings` in the order of the true angle, rising. A table from reading to angle needs a reading that rises. */
export const stepsBack = (readings: readonly (number | null)[]): StepsBack => {
  const result: StepsBack = { pairs: 0, notRising: 0, largestFall: 0, at: null };
  for (let index = 0; index + 1 < readings.length; index += 1) {
    const here = readings[index];
    const next = readings[index + 1];
    if (here === null || next === null) continue;
    result.pairs += 1;
    if (next <= here) {
      result.notRising += 1;
      if (result.at === null || here - next > result.largestFall) {
        result.largestFall = here - next;
        result.at = index;
      }
    }
  }
  return result;
};

// ---------------------------------------------------------------------------------- fitted table

export interface Knot {
  reading: number;
  turn: number;
}

/**
 * A monotone piecewise-linear table from reading to turn through the knots (P10). Where a reading
 * does not rise with the turn, the neighbours are pooled into one knot at their means — the table
 * cannot tell those turns apart, and says so by having fewer knots than it was given.
 */
export const fitTable = (knots: readonly Knot[]): Knot[] => {
  const blocks = [...knots]
    .sort((a, b) => a.turn - b.turn)
    .map((knot) => ({ reading: knot.reading, turn: knot.turn, count: 1 }));
  for (let index = 1; index < blocks.length;) {
    if (index > 0 && blocks[index].reading <= blocks[index - 1].reading) {
      const a = blocks[index - 1];
      const b = blocks[index];
      const count = a.count + b.count;
      blocks.splice(index - 1, 2, {
        reading: (a.reading * a.count + b.reading * b.count) / count,
        turn: (a.turn * a.count + b.turn * b.count) / count,
        count,
      });
      index = Math.max(index - 1, 1);
    } else {
      index += 1;
    }
  }
  return blocks.map(({ reading, turn }) => ({ reading, turn }));
};

/** The turn the table gives for a reading. Outside the outermost knots the last segment is continued. Null for a table of fewer than two knots. */
export const readTable = (table: readonly Knot[], reading: number): number | null => {
  if (table.length < 2) return null;
  let index = 0;
  while (index < table.length - 2 && reading > table[index + 1].reading) index += 1;
  const a = table[index];
  const b = table[index + 1];
  return a.turn + ((reading - a.reading) / (b.reading - a.reading)) * (b.turn - a.turn);
};

/**
 * One table for both sides: for every turn θ > 0 that was measured on both sides, the mean
 * magnitude of the two readings; and 0 at 0. Applied to the magnitude of a reading.
 */
export const symmetricKnots = (knots: readonly Knot[]): Knot[] => {
  const byTurn = new Map(knots.map((knot) => [knot.turn, knot.reading]));
  const result: Knot[] = [{ reading: 0, turn: 0 }];
  for (const [turn, reading] of byTurn) {
    const other = byTurn.get(-turn);
    if (turn > 0 && other !== undefined) result.push({ reading: (reading - other) / 2, turn });
  }
  return result;
};

export const readSymmetricTable = (table: readonly Knot[], reading: number): number | null => {
  const magnitude = readTable(table, Math.abs(reading));
  return magnitude === null ? null : Math.sign(reading) * magnitude;
};

// ------------------------------------------------------------------------------------ the poses

export type Sweep = "A" | "B" | "C" | "C′" | "D";

export interface ProtocolPose extends Angles {
  sweeps: Sweep[];
}

const range = (from: number, to: number, step = 1): number[] =>
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, index) => from + index * step);

export const EXTREME_ROLLS = [-90, -60, -45, 45, 60, 90, 180];
export const COMBINED_YAWS = [-60, -45, -30, -15, 15, 30, 45, 60];
export const COMBINED_ADDED = [-20, -10, 10, 20];
/** The poses the tables are fitted on: the multiples of 10° whose readings were published before the protocol was written. */
export const KNOT_TURNS = range(-60, 60, 10);

/** P5: every picture of the protocol, once, with the sweeps it belongs to. */
export const protocolPoses = (): ProtocolPose[] => {
  const poses = new Map<string, ProtocolPose>();
  const add = (sweep: Sweep, yaw: number, pitch: number, roll: number) => {
    const key = poseKey({ yaw, pitch, roll });
    const existing = poses.get(key);
    if (existing) existing.sweeps.push(sweep);
    else poses.set(key, { yaw, pitch, roll, sweeps: [sweep] });
  };
  for (const yaw of range(-90, 90)) add("A", yaw, 0, 0);
  for (const pitch of range(-30, 30)) add("B", 0, pitch, 0);
  for (const roll of range(-30, 30)) add("C", 0, 0, roll);
  for (const roll of EXTREME_ROLLS) add("C′", 0, 0, roll);
  for (const yaw of COMBINED_YAWS) {
    for (const pitch of COMBINED_ADDED) add("D", yaw, pitch, 0);
    for (const roll of COMBINED_ADDED) add("D", yaw, 0, roll);
  }
  return [...poses.values()];
};

/** The name of a pose in a table and in the record — and of its picture in the harness cache (`poseKey` in `fixtures.ts`). */
export const poseKey = (pose: Angles): string => `y${pose.yaw}_p${pose.pitch}_r${pose.roll}`;

const signed = (value: number): string => (value > 0 ? `+${value}` : value < 0 ? `−${Math.abs(value)}` : "0");
/** A pose in words: `yaw +40°`, `yaw −30°, pitch +10°`, `frontal`. */
export const poseLabel = (pose: Angles): string => {
  const parts = [
    pose.yaw !== 0 ? `yaw ${signed(pose.yaw)}°` : "",
    pose.pitch !== 0 ? `pitch ${signed(pose.pitch)}°` : "",
    pose.roll !== 0 ? `roll ${signed(pose.roll)}°` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "frontal";
};

// ------------------------------------------------------------------------------------- the rows

export type ReadingId = "yaw.matrix" | "yaw.canthal" | "yaw.fissure" | "pitch.matrix" | "roll.eyeLine" | "roll.matrix";
export const READINGS: readonly ReadingId[] = [
  "yaw.matrix",
  "yaw.canthal",
  "yaw.fissure",
  "pitch.matrix",
  "roll.eyeLine",
  "roll.matrix",
];
export const YAW_READINGS: readonly ReadingId[] = ["yaw.matrix", "yaw.canthal", "yaw.fissure"];

export type TruthId = "yaw.applied" | "yaw.followed" | "pitch.followed" | "roll.followed" | "roll.eyeLine";

/** P4: the truth each reading is held against. `yaw.matrix` is held against `yaw.followed` as well, as a second column. */
export const TRUTH_OF: Record<ReadingId, TruthId> = {
  "yaw.matrix": "yaw.applied",
  "yaw.canthal": "yaw.applied",
  "yaw.fissure": "yaw.applied",
  "pitch.matrix": "pitch.followed",
  "roll.eyeLine": "roll.eyeLine",
  "roll.matrix": "roll.followed",
};

/** P8: what a mirror does to each reading. */
export const IN_MIRROR: Record<ReadingId, "negated" | "unchanged"> = {
  "yaw.matrix": "negated",
  "yaw.canthal": "negated",
  "yaw.fissure": "negated",
  "pitch.matrix": "unchanged",
  "roll.eyeLine": "negated",
  "roll.matrix": "negated",
};

export type Readings = Record<ReadingId, number | null>;

/** One picture of the protocol: what was applied, what the detector returned, what it is held against. */
export interface PoseRow extends ProtocolPose {
  face: boolean;
  /** The sixteen numbers of the detector's matrix, column by column. */
  matrix: number[] | null;
  readings: Readings;
  truth: Record<TruthId, number>;
  /** Sweep E: the same picture flipped left to right. Only the pictures of sweep A have it. */
  flipped?: { face: boolean; matrix: number[] | null; readings: Readings };
}

const inSweep = (rows: readonly PoseRow[], sweep: Sweep): PoseRow[] => rows.filter((row) => row.sweeps.includes(sweep));
const observe = (row: PoseRow, reading: ReadingId, truth: TruthId): Observation => ({
  label: poseLabel(row),
  truth: row.truth[truth],
  reading: row.face ? row.readings[reading] : null,
});

// ----------------------------------------------------------------------------------- the analysis

export interface RangeRow extends ErrorSummary {
  reading: ReadingId;
  truth: TruthId;
  range: string;
  side: Side;
}

/** P6 and P7 for one reading over one sweep: every band, every side, and all bands together. */
export const summarizeRanges = (
  rows: readonly PoseRow[],
  angle: (row: PoseRow) => number,
  bands: readonly Band[],
  reading: ReadingId,
  truth: TruthId,
): RangeRow[] => {
  const result: RangeRow[] = [];
  for (const band of [...bands.map((entry) => entry.label), "all"]) {
    for (const side of SIDES) {
      const chosen = rows.filter(
        (row) =>
          (band === "all" ? bandOf(bands, angle(row)) !== null : bandOf(bands, angle(row)) === band) &&
          onSide(angle(row), side),
      );
      result.push({
        reading,
        truth,
        range: band,
        side,
        ...summarize(chosen.map((row) => observe(row, reading, truth))),
      });
    }
  }
  return result;
};

export interface SidesRow {
  reading: ReadingId;
  range: string;
  /** Turns θ > 0 with a reading on both sides and for the flipped picture. */
  n: number;
  /** Median and largest magnitude of reading(+θ) + reading(−θ). */
  sidesMedian: number | null;
  sidesMax: number | null;
  /** The same for the estimator's own handedness, reading + flipped reading. */
  detectorMedian: number | null;
  detectorMax: number | null;
  /** The same for what is left: the head and the light. */
  headMedian: number | null;
  headMax: number | null;
}

const largestMagnitude = (values: readonly number[]): number | null =>
  values.length ? Math.max(...values.map(Math.abs)) : null;

/** P8 over the yaw sweep, for one reading. For a reading a mirror leaves unchanged the "sides" are a difference instead of a sum. */
export const summarizeSides = (rows: readonly PoseRow[], reading: ReadingId): SidesRow[] => {
  const sweep = inSweep(rows, "A");
  const byYaw = new Map(sweep.map((row) => [row.yaw, row]));
  const mirror = IN_MIRROR[reading];
  const result: SidesRow[] = [];
  for (const band of [...YAW_BANDS.map((entry) => entry.label), "all"]) {
    const splits: { sides: number; detector: number; head: number }[] = [];
    for (const plus of sweep) {
      if (plus.yaw <= 0 || (band !== "all" && bandOf(YAW_BANDS, plus.yaw) !== band)) continue;
      const minus = byYaw.get(-plus.yaw);
      const a = plus.face ? plus.readings[reading] : null;
      const b = minus?.face ? minus.readings[reading] : null;
      const f = plus.flipped?.face ? plus.flipped.readings[reading] : null;
      if (a === null || b === null || b === undefined || f === null || f === undefined) continue;
      splits.push(mirror === "negated" ? splitSides(a, b, f) : { sides: a - b, detector: a - f, head: f - b });
    }
    result.push({
      reading,
      range: band,
      n: splits.length,
      sidesMedian: quantile(
        splits.map((split) => split.sides),
        0.5,
      ),
      sidesMax: largestMagnitude(splits.map((split) => split.sides)),
      detectorMedian: quantile(
        splits.map((split) => split.detector),
        0.5,
      ),
      detectorMax: largestMagnitude(splits.map((split) => split.detector)),
      headMedian: quantile(
        splits.map((split) => split.head),
        0.5,
      ),
      headMax: largestMagnitude(splits.map((split) => split.head)),
    });
  }
  return result;
};

export interface DetectionLimit {
  /** The largest turn on this side with a face, walking outwards from the frontal picture until the first pose without one. */
  lastWithFace: number | null;
  /** Turns beyond that at which a face is found again. */
  foundAgain: number[];
}

/**
 * P9: where the yaw sweep loses the face on one side. With `flipped` the same question is put to
 * the pictures of that side after they were flipped left to right (the side is still the side the
 * head was turned to, not the side the flipped picture appears to show).
 */
export const detectionLimit = (
  rows: readonly PoseRow[],
  side: "negative" | "positive",
  flipped = false,
): DetectionLimit => {
  const direction = side === "positive" ? 1 : -1;
  const sweep = inSweep(rows, "A")
    .filter((row) => row.yaw * direction > 0)
    .sort((a, b) => (a.yaw - b.yaw) * direction);
  let lastWithFace: number | null = null;
  let lost = false;
  const foundAgain: number[] = [];
  for (const row of sweep) {
    const face = flipped ? row.flipped?.face === true : row.face;
    if (!lost && face) lastWithFace = row.yaw;
    else if (!face) lost = true;
    else foundAgain.push(row.yaw);
  }
  return { lastWithFace, foundAgain };
};

/** The limits `composeQuality` applies to a pose today. Restated here; `tests/pose-calibration.test.ts` holds them to the app. */
export const APP_LIMITS = {
  yaw: { warning: 12, error: 25 },
  roll: { warning: 4, error: 8 },
  pitch: { warning: 10 },
} as const;

export interface Reached {
  /** Walking outwards from the frontal picture on this side: the first applied angle at which the magnitude of the reading is above the limit. */
  first: number | null;
  /** Angles further out, with a face, at which it is not above it. */
  notAbove: number[];
  /** Poses of this side with a face. */
  n: number;
}

/**
 * Not part of the protocol — added after the first run, see `docs/research/pose-calibration.md`. Where along
 * a sweep a reading passes a limit the app applies to it. `angle` is the angle the sweep varies.
 * The app compares with `>`, and so does this.
 */
export const reachedAlong = (
  rows: readonly PoseRow[],
  angle: (row: PoseRow) => number,
  reading: ReadingId,
  limit: number,
  side: "negative" | "positive",
): Reached => {
  const direction = side === "positive" ? 1 : -1;
  const ordered = rows
    .filter((row) => angle(row) * direction > 0 && row.face && row.readings[reading] !== null)
    .sort((a, b) => (angle(a) - angle(b)) * direction);
  const reached: Reached = { first: null, notAbove: [], n: ordered.length };
  for (const row of ordered) {
    const above = Math.abs(row.readings[reading] as number) > limit;
    if (reached.first === null) {
      if (above) reached.first = angle(row);
    } else if (!above) reached.notAbove.push(angle(row));
  }
  return reached;
};

export interface LimitRow {
  reading: ReadingId;
  /** The sweep walked, and the angle it varies. */
  sweep: "A" | "B" | "C";
  along: "yaw" | "pitch" | "roll";
  limit: number;
  severity: "warning" | "error";
  /** What the reading says on the frontal picture. */
  frontal: number | null;
  negative: Reached;
  positive: Reached;
}

/** Not part of the protocol — added after the first run. The limits of the app against the readings of the sweeps. */
export const limitsReached = (rows: readonly PoseRow[]): LimitRow[] => {
  const front = rows.find((row) => row.yaw === 0 && row.pitch === 0 && row.roll === 0);
  const sweeps = {
    A: { rows: inSweep(rows, "A"), along: "yaw", angle: (row: PoseRow) => row.yaw },
    B: { rows: inSweep(rows, "B"), along: "pitch", angle: (row: PoseRow) => row.pitch },
    C: { rows: inSweep(rows, "C"), along: "roll", angle: (row: PoseRow) => row.roll },
  } as const;
  const one = (reading: ReadingId, sweep: "A" | "B" | "C", limit: number, severity: "warning" | "error"): LimitRow => ({
    reading,
    sweep,
    along: sweeps[sweep].along,
    limit,
    severity,
    frontal: front?.face ? front.readings[reading] : null,
    negative: reachedAlong(sweeps[sweep].rows, sweeps[sweep].angle, reading, limit, "negative"),
    positive: reachedAlong(sweeps[sweep].rows, sweeps[sweep].angle, reading, limit, "positive"),
  });
  return [
    one("yaw.matrix", "A", APP_LIMITS.yaw.warning, "warning"),
    one("yaw.matrix", "A", APP_LIMITS.yaw.error, "error"),
    one("yaw.fissure", "A", APP_LIMITS.yaw.warning, "warning"),
    one("yaw.fissure", "A", APP_LIMITS.yaw.error, "error"),
    one("roll.eyeLine", "C", APP_LIMITS.roll.warning, "warning"),
    one("roll.eyeLine", "C", APP_LIMITS.roll.error, "error"),
    one("roll.eyeLine", "A", APP_LIMITS.roll.warning, "warning"),
    one("roll.eyeLine", "A", APP_LIMITS.roll.error, "error"),
    one("pitch.matrix", "B", APP_LIMITS.pitch.warning, "warning"),
  ];
};

export interface LargeError {
  reading: ReadingId;
  truth: TruthId;
  pose: string;
  sweeps: Sweep[];
  value: number;
  held: number;
  error: number;
}

/** P9: the largest absolute errors of one reading over every picture of the protocol. */
export const largestErrors = (rows: readonly PoseRow[], reading: ReadingId, count = 5): LargeError[] => {
  const truth = TRUTH_OF[reading];
  return rows
    .filter((row) => row.face && row.readings[reading] !== null)
    .map((row) => ({
      reading,
      truth,
      pose: poseLabel(row),
      sweeps: row.sweeps,
      value: row.readings[reading] as number,
      held: row.truth[truth],
      error: (row.readings[reading] as number) - row.truth[truth],
    }))
    .sort((a, b) => Math.abs(b.error) - Math.abs(a.error))
    .slice(0, count);
};

/** The limits `poseFromMatrix` clamps to. A reading on one of them is a clamp, not a measurement. */
export const CLAMPS: Partial<Record<ReadingId, number>> = { "yaw.matrix": 90, "pitch.matrix": 60, "roll.matrix": 90 };

export const onClamp = (rows: readonly PoseRow[]): { reading: ReadingId; pose: string; value: number }[] =>
  rows.flatMap((row) =>
    (Object.entries(CLAMPS) as [ReadingId, number][])
      .filter(
        ([reading, limit]) =>
          row.face && row.readings[reading] !== null && Math.abs(row.readings[reading] as number) >= limit,
      )
      .map(([reading]) => ({ reading, pose: poseLabel(row), value: row.readings[reading] as number })),
  );

export interface CombinedRow extends ErrorSummary {
  reading: ReadingId;
  truth: TruthId;
  /** What was added to the yaw: `pitch ±10°`, `roll ±20°`, … */
  added: string;
  /** For a yaw reading: by how much its error differs from the same yaw without the added angle — median and largest magnitude. */
  changeMedian: number | null;
  changeMax: number | null;
}

export const COMBINED_CONDITIONS: { label: string; chosen: (row: PoseRow) => boolean }[] = [
  { label: "pitch ±10°", chosen: (row) => Math.abs(row.pitch) === 10 && row.roll === 0 },
  { label: "pitch ±20°", chosen: (row) => Math.abs(row.pitch) === 20 && row.roll === 0 },
  { label: "roll ±10°", chosen: (row) => Math.abs(row.roll) === 10 && row.pitch === 0 },
  { label: "roll ±20°", chosen: (row) => Math.abs(row.roll) === 20 && row.pitch === 0 },
];

/** P7 for sweep D: one reading, by what was added to the yaw. */
export const summarizeCombined = (rows: readonly PoseRow[], reading: ReadingId, truth: TruthId): CombinedRow[] => {
  const pure = new Map(inSweep(rows, "A").map((row) => [row.yaw, row]));
  return COMBINED_CONDITIONS.map((condition) => {
    const chosen = inSweep(rows, "D").filter(condition.chosen);
    const changes: number[] = [];
    for (const row of chosen) {
      const base = pure.get(row.yaw);
      const here = row.face ? row.readings[reading] : null;
      const there = base?.face ? base.readings[reading] : null;
      if (!base || here === null || there === null || there === undefined) continue;
      changes.push(here - row.truth[truth] - (there - base.truth[truth]));
    }
    return {
      reading,
      truth,
      added: condition.label,
      ...summarize(chosen.map((row) => observe(row, reading, truth))),
      changeMedian: quantile(changes, 0.5),
      changeMax: largestMagnitude(changes),
    };
  });
};

export type TableForm = "per side" | "symmetric";

export interface FittedTable {
  reading: ReadingId;
  form: TableForm;
  /** Knots it was given, and the knots that are left after pooling. */
  given: number;
  knots: Knot[];
}

export interface ResidualRow extends ErrorSummary {
  reading: ReadingId;
  form: TableForm;
  /** Which poses: a band of sweep A, or a condition of sweep D. */
  tested: string;
  side: Side;
}

export interface TableOutcome {
  tables: FittedTable[];
  /** Sweep A, the poses that are not knots, inside the fitted range (|yaw| < 60°). */
  heldOut: ResidualRow[];
  /** Sweep A beyond the outermost knots: the last segment continued. */
  beyond: ResidualRow[];
  /** Sweep D: pitch or roll added. */
  combined: ResidualRow[];
  /** P10: the half-width a range around the table's answer would have needed to hold the true turn at every tested pose. */
  halfWidth: {
    reading: ReadingId;
    form: TableForm;
    heldOut: number | null;
    beyond: number | null;
    combined: number | null;
  }[];
}

/** P10: tables fitted on the knot poses of sweep A, and their residuals on poses they were not fitted to. */
export const fitAndTest = (
  rows: readonly PoseRow[],
  readings: readonly ReadingId[] = ["yaw.matrix", "yaw.canthal"],
): TableOutcome => {
  const sweep = inSweep(rows, "A");
  const outcome: TableOutcome = { tables: [], heldOut: [], beyond: [], combined: [], halfWidth: [] };
  const outermost = Math.max(...KNOT_TURNS);
  for (const reading of readings) {
    const given: Knot[] = sweep
      .filter((row) => KNOT_TURNS.includes(row.yaw) && row.face && row.readings[reading] !== null)
      .map((row) => ({ reading: row.readings[reading] as number, turn: row.yaw }));
    const forms: { form: TableForm; knots: Knot[]; read: (value: number) => number | null }[] = [];
    const perSide = fitTable(given);
    forms.push({ form: "per side", knots: perSide, read: (value) => readTable(perSide, value) });
    const symmetric = fitTable(symmetricKnots(given));
    forms.push({ form: "symmetric", knots: symmetric, read: (value) => readSymmetricTable(symmetric, value) });

    for (const { form, knots, read } of forms) {
      outcome.tables.push({
        reading,
        form,
        given: form === "per side" ? given.length : symmetricKnots(given).length,
        knots,
      });
      const residual = (row: PoseRow): Observation => {
        const value = row.face ? row.readings[reading] : null;
        return { label: poseLabel(row), truth: row.yaw, reading: value === null ? null : read(value) };
      };
      const notKnots = sweep.filter((row) => !KNOT_TURNS.includes(row.yaw));
      const rowsFor = (chosen: PoseRow[], tested: string, side: Side): ResidualRow => ({
        reading,
        form,
        tested,
        side,
        ...summarize(chosen.map(residual)),
      });
      for (const band of [...YAW_BANDS.map((entry) => entry.label), "all"]) {
        for (const side of SIDES) {
          const inside = notKnots.filter(
            (row) =>
              Math.abs(row.yaw) < outermost &&
              (band === "all" || bandOf(YAW_BANDS, row.yaw) === band) &&
              onSide(row.yaw, side),
          );
          if (inside.length) outcome.heldOut.push(rowsFor(inside, band, side));
        }
      }
      for (const side of SIDES)
        outcome.beyond.push(
          rowsFor(
            notKnots.filter((row) => Math.abs(row.yaw) > outermost && onSide(row.yaw, side)),
            `beyond ±${outermost}°`,
            side,
          ),
        );
      for (const condition of COMBINED_CONDITIONS)
        outcome.combined.push(rowsFor(inSweep(rows, "D").filter(condition.chosen), condition.label, "both"));

      const largest = (list: ResidualRow[]): number | null => {
        const values = list
          .filter(
            (row) => row.reading === reading && row.form === form && row.side === "both" && row.maxAbsolute !== null,
          )
          .map((row) => row.maxAbsolute as number);
        return values.length ? Math.max(...values) : null;
      };
      outcome.halfWidth.push({
        reading,
        form,
        heldOut: largest(outcome.heldOut.filter((row) => row.tested === "all")),
        beyond: largest(outcome.beyond),
        combined: largest(outcome.combined),
      });
    }
  }
  return outcome;
};

export interface Analysis {
  pictures: number;
  detections: number;
  withFace: number;
  /** What each estimator reads on the frontal picture. */
  frontal: Readings;
  /** Lengths of the three columns of the matrix over every detection with a face: smallest and largest. */
  scale: { min: number; max: number; skew: number } | null;
  /** Sweep A: how far the yaw in the app's order is from the yaw applied once the frontal reading is taken off — the share of the angle order. */
  orderShare: { max: number; at: string } | null;
  yaw: RangeRow[];
  /** `yaw.matrix` against the second truth. */
  yawFollowed: RangeRow[];
  /** Pitch and roll readings over the yaw sweep, where the harness adds neither. */
  tiltOverYaw: RangeRow[];
  pitch: RangeRow[];
  roll: RangeRow[];
  /** The readings that should not move in a sweep: yaw during the pitch and the roll sweep, and so on. */
  crossTalk: { sweep: Sweep; rows: RangeRow[] }[];
  combined: CombinedRow[];
  sides: SidesRow[];
  limits: { negative: DetectionLimit; positive: DetectionLimit };
  /** The same for the pictures of each side flipped left to right. Added after the first run. */
  limitsFlipped: { negative: DetectionLimit; positive: DetectionLimit };
  /** Pictures outside the yaw sweep in which no face was found. */
  withoutFaceElsewhere: string[];
  /** The app's limits against the sweeps. Added after the first run. */
  appLimits: LimitRow[];
  steps: { reading: ReadingId; from: number; to: number; result: StepsBack; at: string | null }[];
  largest: LargeError[];
  clamped: { reading: ReadingId; pose: string; value: number }[];
  tables: TableOutcome;
}

const scaleOver = (rows: readonly PoseRow[]): Analysis["scale"] => {
  const parts = rows
    .flatMap((row) => [row.matrix, row.flipped?.matrix ?? null])
    .map(rotationOfMatrix)
    .filter((part): part is MatrixRotation => part !== null);
  if (!parts.length) return null;
  const lengths = parts.flatMap((part) => part.scale);
  return { min: Math.min(...lengths), max: Math.max(...lengths), skew: Math.max(...parts.map((part) => part.skew)) };
};

/** Everything the report and the documentation state, computed from the rows. */
export const analyse = (rows: readonly PoseRow[]): Analysis => {
  const front = rows.find((row) => row.yaw === 0 && row.pitch === 0 && row.roll === 0);
  if (!front || !front.face) throw new Error("The frontal picture has no face: nothing can be anchored.");
  const sweepA = inSweep(rows, "A").sort((a, b) => a.yaw - b.yaw);
  const sweepB = inSweep(rows, "B");
  const sweepC = inSweep(rows, "C");
  const byYaw = (row: PoseRow): number => row.yaw;
  const byPitch = (row: PoseRow): number => row.pitch;
  const byRoll = (row: PoseRow): number => row.roll;

  let orderShare: Analysis["orderShare"] = null;
  for (const row of sweepA) {
    const share = Math.abs(row.truth["yaw.followed"] - front.truth["yaw.followed"] - row.yaw);
    if (!orderShare || share > orderShare.max) orderShare = { max: share, at: poseLabel(row) };
  }

  const steps = YAW_READINGS.map((reading) => {
    const withFace = sweepA.filter((row) => row.face);
    const from = withFace.length ? withFace[0].yaw : 0;
    const to = withFace.length ? withFace[withFace.length - 1].yaw : 0;
    const within = sweepA.filter((row) => row.yaw >= from && row.yaw <= to);
    const result = stepsBack(within.map((row) => (row.face ? row.readings[reading] : null)));
    return { reading, from, to, result, at: result.at === null ? null : poseLabel(within[result.at]) };
  });

  return {
    pictures: rows.length,
    detections: rows.length + rows.filter((row) => row.flipped).length,
    withFace: rows.filter((row) => row.face).length,
    frontal: front.readings,
    scale: scaleOver(rows),
    orderShare,
    yaw: YAW_READINGS.flatMap((reading) => summarizeRanges(sweepA, byYaw, YAW_BANDS, reading, "yaw.applied")),
    yawFollowed: summarizeRanges(
      sweepA.filter((row) => row !== front),
      byYaw,
      YAW_BANDS,
      "yaw.matrix",
      "yaw.followed",
    ),
    tiltOverYaw: (["pitch.matrix", "roll.eyeLine", "roll.matrix"] as ReadingId[]).flatMap((reading) =>
      summarizeRanges(
        sweepA.filter((row) => row !== front),
        byYaw,
        YAW_BANDS,
        reading,
        TRUTH_OF[reading],
      ),
    ),
    pitch: summarizeRanges(sweepB, byPitch, TILT_BANDS, "pitch.matrix", "pitch.followed"),
    roll: (["roll.eyeLine", "roll.matrix"] as ReadingId[]).flatMap((reading) =>
      summarizeRanges(sweepC, byRoll, TILT_BANDS, reading, TRUTH_OF[reading]),
    ),
    crossTalk: [
      {
        sweep: "B",
        rows: [
          ...YAW_READINGS.flatMap((reading) => summarizeRanges(sweepB, byPitch, TILT_BANDS, reading, "yaw.applied")),
          ...summarizeRanges(sweepB, byPitch, TILT_BANDS, "yaw.matrix", "yaw.followed"),
          ...(["roll.eyeLine", "roll.matrix"] as ReadingId[]).flatMap((reading) =>
            summarizeRanges(sweepB, byPitch, TILT_BANDS, reading, TRUTH_OF[reading]),
          ),
        ],
      },
      {
        sweep: "C",
        rows: [
          ...YAW_READINGS.flatMap((reading) => summarizeRanges(sweepC, byRoll, TILT_BANDS, reading, "yaw.applied")),
          ...summarizeRanges(sweepC, byRoll, TILT_BANDS, "yaw.matrix", "yaw.followed"),
          ...summarizeRanges(sweepC, byRoll, TILT_BANDS, "pitch.matrix", "pitch.followed"),
        ],
      },
    ],
    combined: [
      ...READINGS.flatMap((reading) => summarizeCombined(rows, reading, TRUTH_OF[reading])),
      ...summarizeCombined(rows, "yaw.matrix", "yaw.followed"),
    ],
    sides: READINGS.flatMap((reading) => summarizeSides(rows, reading)),
    limits: { negative: detectionLimit(rows, "negative"), positive: detectionLimit(rows, "positive") },
    limitsFlipped: {
      negative: detectionLimit(rows, "negative", true),
      positive: detectionLimit(rows, "positive", true),
    },
    withoutFaceElsewhere: rows.filter((row) => !row.face && !row.sweeps.includes("A")).map(poseLabel),
    appLimits: limitsReached(rows),
    steps,
    largest: READINGS.flatMap((reading) => largestErrors(rows, reading)),
    clamped: onClamp(rows),
    tables: fitAndTest(rows),
  };
};

// ------------------------------------------------------------------------------------ the record

export interface RecordFile {
  /** What the readings were made with. A fresh run is held to the record only when these match (P11). */
  libraryVersion: string;
  /** SHA-256 of the model file. */
  model: string;
  delegate: string;
  renderRevision: string;
  basePitch: number;
  recordedAt: string;
  rows: PoseRow[];
}

export interface Drift {
  /** Largest difference of each reading, over the poses that are compared strictly and over all. */
  strict: Record<ReadingId, number | null>;
  all: Record<ReadingId, number | null>;
  /** Pictures at which one run found a face and the other did not; `strict` marks those the tolerance applies to. */
  faceDiffers: { pose: string; strict: boolean }[];
  /** The readings beyond the tolerance among the strictly compared poses. */
  beyond: { pose: string; reading: ReadingId; recorded: number; fresh: number }[];
}

/** P11: the tolerance, and the turn up to which it is enforced. */
export const DRIFT_TOLERANCE = 0.5;
export const DRIFT_STRICT_UP_TO = 55;

/** Compares a fresh run with the record, picture by picture (flipped pictures included). */
export const driftFrom = (recorded: readonly PoseRow[], fresh: readonly PoseRow[]): Drift => {
  const drift: Drift = {
    strict: Object.fromEntries(READINGS.map((reading) => [reading, null])) as Drift["strict"],
    all: Object.fromEntries(READINGS.map((reading) => [reading, null])) as Drift["all"],
    faceDiffers: [],
    beyond: [],
  };
  const byKey = new Map(fresh.map((row) => [poseKey(row), row]));
  const compare = (
    label: string,
    strict: boolean,
    a: { face: boolean; readings: Readings },
    b: { face: boolean; readings: Readings } | undefined,
  ) => {
    if (!b) return;
    if (a.face !== b.face) {
      drift.faceDiffers.push({ pose: label, strict });
      return;
    }
    if (!a.face) return;
    for (const reading of READINGS) {
      const x = a.readings[reading];
      const y = b.readings[reading];
      if (x === null || y === null) continue;
      const difference = Math.abs(x - y);
      drift.all[reading] = Math.max(drift.all[reading] ?? 0, difference);
      if (!strict) continue;
      drift.strict[reading] = Math.max(drift.strict[reading] ?? 0, difference);
      if (difference > DRIFT_TOLERANCE) drift.beyond.push({ pose: label, reading, recorded: x, fresh: y });
    }
  };
  for (const row of recorded) {
    const other = byKey.get(poseKey(row));
    const strict = Math.abs(row.yaw) <= DRIFT_STRICT_UP_TO;
    compare(poseLabel(row), strict, row, other);
    if (row.flipped) compare(`${poseLabel(row)}, flipped`, strict, row.flipped, other?.flipped);
  }
  return drift;
};

// ------------------------------------------------------------------------------------ the tables

const MINUS = "−";
/** A number for a table: fixed digits, a real minus sign, never "−0.0". */
export const fixed = (value: number | null | undefined, digits = 1): string => {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const text = Math.abs(value).toFixed(digits);
  return value < 0 && Number(text) !== 0 ? `${MINUS}${text}` : text;
};
const degrees = (value: number | null | undefined, digits = 1): string =>
  value === null || value === undefined ? "—" : `${fixed(value, digits)}°`;
const sideLabel = (side: Side): string => (side === "negative" ? MINUS : side === "positive" ? "+" : "both");

export const markdownTable = (header: readonly string[], body: readonly (string | number)[][]): string =>
  [
    `| ${header.join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`,
    ...body.map((row) => `| ${row.join(" | ")} |`),
  ].join("\n");

const RANGE_HEADER = [
  "Range",
  "Side",
  "Poses with a face",
  "Without",
  "Median error",
  "Median \\|error\\|",
  "p90 \\|error\\|",
  "Max \\|error\\|",
  "Worst at",
];
const RATIO_HEADER = "Reading ÷ truth";
const rangeCells = (row: ErrorSummary): (string | number)[] => [
  row.n,
  row.withoutFace,
  degrees(row.medianSigned),
  degrees(row.medianAbsolute),
  degrees(row.p90Absolute),
  degrees(row.maxAbsolute),
  row.worst ?? "—",
];
const ratioCell = (row: ErrorSummary): string => (row.medianRatio === null ? "—" : fixed(row.medianRatio, 2));
/** One reading over the ranges of a sweep. The ratio is a column for a yaw held against a yaw, and for nothing else (P6). */
const rangeTable = (rows: readonly RangeRow[], withRatio: boolean, sides: readonly Side[] = SIDES): string =>
  markdownTable(
    withRatio ? [...RANGE_HEADER, RATIO_HEADER] : RANGE_HEADER,
    rows
      .filter((row) => sides.includes(row.side))
      .map((row) => [row.range, sideLabel(row.side), ...rangeCells(row), ...(withRatio ? [ratioCell(row)] : [])]),
  );
const readingRangeTable = (rows: readonly RangeRow[], sides: readonly Side[] = SIDES): string =>
  markdownTable(
    ["Reading", "Held against", ...RANGE_HEADER],
    rows
      .filter((row) => sides.includes(row.side))
      .map((row) => [`\`${row.reading}\``, `\`${row.truth}\``, row.range, sideLabel(row.side), ...rangeCells(row)]),
  );

/**
 * Every table of the report, by name, as Markdown. The documentation quotes them verbatim and a
 * unit test holds it to that, so a published figure cannot drift away from the record.
 */
export const formatTables = (rows: readonly PoseRow[], analysis: Analysis = analyse(rows)): Record<string, string> => {
  const sweepA = inSweep(rows, "A").sort((a, b) => a.yaw - b.yaw);
  const byYaw = new Map(sweepA.map((row) => [row.yaw, row]));
  const front = byYaw.get(0) as PoseRow;
  const value = (row: PoseRow | undefined, reading: ReadingId): string =>
    row?.face ? degrees(row.readings[reading]) : "—";
  const tables: Record<string, string> = {};

  tables.frontal = markdownTable(
    ["Reading", "On the frontal picture"],
    READINGS.map((reading) => [`\`${reading}\``, degrees(analysis.frontal[reading], 2)]),
  );

  // What each reading says for +10° and −10° of its own angle: the direction it counts in.
  const find = (pose: Angles): PoseRow | undefined =>
    rows.find((row) => row.yaw === pose.yaw && row.pitch === pose.pitch && row.roll === pose.roll);
  const own = (reading: ReadingId, angle: number): Angles =>
    reading.startsWith("yaw")
      ? { yaw: angle, pitch: 0, roll: 0 }
      : reading.startsWith("pitch")
        ? { yaw: 0, pitch: angle, roll: 0 }
        : { yaw: 0, pitch: 0, roll: angle };
  tables.signs = markdownTable(
    ["Reading", "Applied +10°", "Applied −10°"],
    READINGS.map((reading) => [
      `\`${reading}\``,
      value(find(own(reading, 10)), reading),
      value(find(own(reading, -10)), reading),
    ]),
  );

  // Every reading on its own sweep, both sides together: the digest of the tables that follow.
  const digest: { sweep: string; rows: RangeRow[] }[] = [
    { sweep: "A — yaw", rows: analysis.yaw },
    { sweep: "B — pitch", rows: analysis.pitch },
    { sweep: "C — roll", rows: analysis.roll },
  ];
  tables.summary = markdownTable(
    ["Reading", "Held against", "Sweep", ...RANGE_HEADER.filter((title) => title !== "Side"), RATIO_HEADER],
    digest.flatMap(({ sweep, rows: list }) =>
      list
        .filter((row) => row.side === "both" && row.range !== "all")
        .map((row) => [
          `\`${row.reading}\``,
          `\`${row.truth}\``,
          sweep,
          row.range,
          ...rangeCells(row),
          row.truth === "yaw.applied" ? ratioCell(row) : "",
        ]),
    ),
  );

  for (const reading of YAW_READINGS)
    tables[reading] = rangeTable(
      analysis.yaw.filter((row) => row.reading === reading),
      true,
    );
  tables["yaw.matrix, app order"] = rangeTable(analysis.yawFollowed, true);

  // The curve every 5°, as far as either side still has a face.
  const outer = Math.max(
    Math.abs(analysis.limits.negative.lastWithFace ?? 0),
    Math.abs(analysis.limits.positive.lastWithFace ?? 0),
  );
  const curveTurns = range(0, 90, 5).filter((turn) => turn <= outer + 5);
  tables.curve = markdownTable(
    [
      "Turn applied",
      "In the app's angle order, frontal reading taken off",
      "`yaw.matrix` (+ / −)",
      "`yaw.canthal` (+ / −)",
      "`yaw.fissure` (+ / −)",
    ],
    curveTurns.map((turn) => {
      const plus = byYaw.get(turn);
      const minus = byYaw.get(-turn);
      const cell = (reading: ReadingId): string =>
        turn === 0 ? value(plus, reading) : `${value(plus, reading)} / ${value(minus, reading)}`;
      const order = (row: PoseRow | undefined): string =>
        row ? degrees(row.truth["yaw.followed"] - front.truth["yaw.followed"]) : "—";
      return [
        turn === 0 ? "0°" : `±${turn}°`,
        turn === 0 ? order(plus) : `${order(plus)} / ${order(minus)}`,
        cell("yaw.matrix"),
        cell("yaw.canthal"),
        cell("yaw.fissure"),
      ];
    }),
  );

  tables.sides = markdownTable(
    [
      "Reading",
      "Range",
      "Turns compared",
      "Two sides: median",
      "largest",
      "Detector's handedness: median",
      "largest",
      "Head and light: median",
      "largest",
    ],
    analysis.sides.map((row) => [
      `\`${row.reading}\``,
      row.range,
      row.n,
      degrees(row.sidesMedian),
      degrees(row.sidesMax),
      degrees(row.detectorMedian),
      degrees(row.detectorMax),
      degrees(row.headMedian),
      degrees(row.headMax),
    ]),
  );

  const limitText = (limit: DetectionLimit): string =>
    `${limit.lastWithFace === null ? "none" : `${fixed(limit.lastWithFace, 0)}°`}${limit.foundAgain.length ? `; found again at ${limit.foundAgain.map((turn) => `${fixed(turn, 0)}°`).join(", ")}` : "; not found again up to 90°"}`;
  tables.limits = markdownTable(
    [
      "Side the head is turned to",
      "Last turn with a face, walking outwards",
      "The same pictures flipped left to right",
    ],
    [
      [MINUS, limitText(analysis.limits.negative), limitText(analysis.limitsFlipped.negative)],
      ["+", limitText(analysis.limits.positive), limitText(analysis.limitsFlipped.positive)],
    ],
  );
  tables["without a face elsewhere"] = analysis.withoutFaceElsewhere.length
    ? `Outside the yaw sweep no face was found at: ${analysis.withoutFaceElsewhere.join("; ")}.`
    : "Outside the yaw sweep a face was found in every picture.";

  // Added after the first run: the app's limits against the sweeps.
  const reachedText = (reached: Reached): string =>
    reached.first === null
      ? `never (${reached.n} poses with a face)`
      : `${fixed(reached.first, 0)}°${reached.notAbove.length ? `; not above it again at ${reached.notAbove.map((angle) => `${fixed(angle, 0)}°`).join(", ")}` : ""}`;
  tables["app limits"] = markdownTable(
    ["Reading", "Limit of the app", "Sweep", "On the frontal picture", "First above the limit, − side", "+ side"],
    analysis.appLimits.map((row) => [
      `\`${row.reading}\``,
      `${row.limit}° (${row.severity})`,
      `${row.sweep} — ${row.along}`,
      degrees(row.frontal),
      reachedText(row.negative),
      reachedText(row.positive),
    ]),
  );
  // P9: the three outermost poses with a face on each side — which, where the face comes back after a gap, are not three neighbours.
  const outermost = (side: "negative" | "positive"): PoseRow[] => {
    const withFace = sweepA.filter((row) => row.face && onSide(row.yaw, side));
    return side === "negative" ? withFace.slice(0, 3) : withFace.slice(-3);
  };
  tables.outermost = markdownTable(
    ["Turn applied", ...READINGS.map((reading) => `\`${reading}\``)],
    [...outermost("negative"), ...outermost("positive")].map((row) => [
      `${fixed(row.yaw, 0)}°`,
      ...READINGS.map((reading) => value(row, reading)),
    ]),
  );

  tables.steps = markdownTable(
    ["Reading", "Between", "Neighbouring pairs", "Not rising", "Largest fall", "at"],
    analysis.steps.map((step) => [
      `\`${step.reading}\``,
      `${fixed(step.from, 0)}° and ${fixed(step.to, 0)}°`,
      step.result.pairs,
      step.result.notRising,
      degrees(step.result.largestFall, 2),
      step.at ?? "—",
    ]),
  );

  tables.largest = markdownTable(
    ["Reading", "Pose", "Sweep", "Read", "Held against", "Error"],
    analysis.largest.map((entry) => [
      `\`${entry.reading}\``,
      entry.pose,
      entry.sweeps.join(", "),
      degrees(entry.value),
      degrees(entry.held),
      degrees(entry.error),
    ]),
  );

  tables.clamped = analysis.clamped.length
    ? markdownTable(
        ["Reading", "Pose", "Read"],
        analysis.clamped.map((entry) => [`\`${entry.reading}\``, entry.pose, degrees(entry.value)]),
      )
    : "No reading sits on a clamp.";

  tables["tilt over yaw"] = readingRangeTable(analysis.tiltOverYaw, ["both"]);
  tables.pitch = rangeTable(analysis.pitch, false);
  tables["roll.eyeLine"] = rangeTable(
    analysis.roll.filter((row) => row.reading === "roll.eyeLine"),
    false,
  );
  tables["roll.matrix"] = rangeTable(
    analysis.roll.filter((row) => row.reading === "roll.matrix"),
    false,
  );

  // P9: the ends of the pitch and of the roll sweep, every reading with what it is held against.
  const held = (row: PoseRow | undefined, reading: ReadingId): string =>
    row?.face ? `${degrees(row.readings[reading])} (${degrees(row.truth[TRUTH_OF[reading]])})` : "—";
  tables.ends = markdownTable(
    ["Pose", "Face", ...READINGS.map((reading) => `\`${reading}\``)],
    [
      { yaw: 0, pitch: -30, roll: 0 },
      { yaw: 0, pitch: 30, roll: 0 },
      { yaw: 0, pitch: 0, roll: -30 },
      { yaw: 0, pitch: 0, roll: 30 },
    ].map((pose) => {
      const row = find(pose);
      return [poseLabel(pose), row?.face ? "yes" : "**no**", ...READINGS.map((reading) => held(row, reading))];
    }),
  );

  tables["roll, extreme"] = markdownTable(
    [
      "Roll applied",
      "Face",
      "`roll.eyeLine`",
      "held against",
      "`roll.matrix`",
      "held against",
      "`yaw.matrix`",
      "`pitch.matrix`",
    ],
    inSweep(rows, "C′")
      .sort((a, b) => a.roll - b.roll)
      .map((row) => [
        `${fixed(row.roll, 0)}°`,
        row.face ? "yes" : "**no**",
        value(row, "roll.eyeLine"),
        degrees(row.truth["roll.eyeLine"]),
        value(row, "roll.matrix"),
        degrees(row.truth["roll.followed"]),
        value(row, "yaw.matrix"),
        value(row, "pitch.matrix"),
      ]),
  );

  for (const part of analysis.crossTalk) {
    tables[`other readings, sweep ${part.sweep}`] = readingRangeTable(
      part.rows.filter((row) => row.range === "all"),
      ["both"],
    );
  }

  tables.combined = markdownTable(
    [
      "Reading",
      "Held against",
      "Added to the yaw",
      "Poses with a face",
      "Without",
      "Median error",
      "Median \\|error\\|",
      "p90 \\|error\\|",
      "Max \\|error\\|",
      "Worst at",
      "Change against the same yaw alone: median",
      "largest",
    ],
    analysis.combined.map((row) => [
      `\`${row.reading}\``,
      `\`${row.truth}\``,
      row.added,
      row.n,
      row.withoutFace,
      degrees(row.medianSigned),
      degrees(row.medianAbsolute),
      degrees(row.p90Absolute),
      degrees(row.maxAbsolute),
      row.worst ?? "—",
      degrees(row.changeMedian),
      degrees(row.changeMax),
    ]),
  );

  tables.knots = markdownTable(
    ["Reading", "Table", "Knots given", "Knots left", "reading → turn"],
    analysis.tables.tables.map((table) => [
      `\`${table.reading}\``,
      table.form,
      table.given,
      table.knots.length,
      table.knots.map((knot) => `${fixed(knot.reading)} → ${fixed(knot.turn, 0)}`).join(", "),
    ]),
  );
  const residualTable = (list: readonly ResidualRow[], sides: readonly Side[]): string =>
    markdownTable(
      [
        "Reading",
        "Table",
        "Tested on",
        "Side",
        "Poses with a face",
        "Without",
        "Median residual",
        "Median \\|residual\\|",
        "p90 \\|residual\\|",
        "Max \\|residual\\|",
        "Worst at",
      ],
      list
        .filter((row) => sides.includes(row.side))
        .map((row) => [
          `\`${row.reading}\``,
          row.form,
          row.tested,
          sideLabel(row.side),
          row.n,
          row.withoutFace,
          degrees(row.medianSigned),
          degrees(row.medianAbsolute),
          degrees(row.p90Absolute),
          degrees(row.maxAbsolute),
          row.worst ?? "—",
        ]),
    );
  tables["residuals, held out"] = residualTable(analysis.tables.heldOut, ["both"]);
  tables["residuals, held out, by side"] = residualTable(
    analysis.tables.heldOut.filter((row) => row.tested === "all"),
    ["negative", "positive"],
  );
  tables["residuals, beyond"] = residualTable(analysis.tables.beyond, SIDES);
  tables["residuals, combined"] = residualTable(analysis.tables.combined, ["both"]);
  tables["half-width"] = markdownTable(
    ["Reading", "Table", "Other turns of the yaw sweep, inside ±60°", "Beyond ±60°", "Pitch or roll added"],
    analysis.tables.halfWidth.map((row) => [
      `\`${row.reading}\``,
      row.form,
      degrees(row.heldOut),
      degrees(row.beyond),
      degrees(row.combined),
    ]),
  );

  return tables;
};

// ------------------------------------------------------------------- the tables in the documentation
//
// `docs/research/pose-calibration.md` quotes tables between two comment lines:
//
//     <!-- table: yaw.matrix -->
//     | Range | Side | …
//     <!-- /table -->
//
// The experiment fills those blocks when it writes the record, and `tests/pose-calibration.test.ts`
// checks that each block is the table computed from the committed record.

const TABLE_BLOCK = /<!-- table: ([^>]+?) -->\n([\s\S]*?)\n?<!-- \/table -->/g;

/** The table blocks of a document, by name, in the order they appear. A name may appear once. */
export const tablesIn = (document: string): Record<string, string> => {
  const found: Record<string, string> = {};
  for (const match of document.matchAll(TABLE_BLOCK)) {
    if (match[1] in found) throw new Error(`The table "${match[1]}" is quoted twice.`);
    found[match[1]] = match[2];
  }
  return found;
};

/** The document with every table block replaced by the table of that name. A block that names no table is an error. */
export const fillTables = (document: string, tables: Record<string, string>): string =>
  document.replace(TABLE_BLOCK, (_whole, name: string) => {
    if (!(name in tables)) throw new Error(`The document quotes a table "${name}" that the analysis does not produce.`);
    return `<!-- table: ${name} -->\n${tables[name]}\n<!-- /table -->`;
  });
