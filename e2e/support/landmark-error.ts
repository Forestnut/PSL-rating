/**
 * Comparing detected landmarks with hand-placed reference landmarks. Pure functions, unit-tested in
 * `tests/landmark-error.test.ts`; the browser suite in `e2e/real` only feeds them.
 *
 * Errors are reported in pixels and as a percentage of a face-size length, so photographs of
 * different resolution and framing can be compared.
 */
export interface Point {
  x: number;
  y: number;
}

export type ReferenceView = "front" | "side" | "threeQuarter";

export interface ReferencePhoto {
  /** File name inside the photographs folder. */
  file: string;
  view: ReferenceView;
  /** Pixel size of the file, so reference coordinates can be mapped onto the stored (possibly downscaled) image. */
  width: number;
  height: number;
  /** Hand-placed positions in pixels of the file, keyed by FaceLab landmark id. */
  landmarks: Record<string, [number, number]>;
  /** What detection is expected to answer. Default `ok`. */
  expect?: "ok" | "no-face";
  /** Optional gate: the test fails when the mean error exceeds this percentage of the face-size length. */
  maxMeanErrorPercent?: number;
}

export interface ReferenceManifest {
  /** Free text: who placed the reference points, how, and with what consent the photographs are used. */
  description?: string;
  photos: ReferencePhoto[];
}

const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** Validates a manifest and returns it typed; throws with the position of the first problem. */
export const parseManifest = (raw: unknown): ReferenceManifest => {
  if (typeof raw !== "object" || raw === null || !Array.isArray((raw as { photos?: unknown }).photos)) {
    throw new Error('The manifest must be an object with a "photos" array.');
  }
  const source = raw as { description?: unknown; photos: unknown[] };
  const photos = source.photos.map((entry, index) => {
    const at = `photos[${index}]`;
    if (typeof entry !== "object" || entry === null) throw new Error(`${at} is not an object.`);
    const photo = entry as Record<string, unknown>;
    if (typeof photo.file !== "string" || !photo.file) throw new Error(`${at}.file is missing.`);
    if (photo.file.includes("/") || photo.file.includes("\\"))
      throw new Error(`${at}.file must be a file name inside the folder, not a path.`);
    if (photo.view !== "front" && photo.view !== "side" && photo.view !== "threeQuarter")
      throw new Error(`${at}.view must be front, side or threeQuarter.`);
    if (!isFiniteNumber(photo.width) || !isFiniteNumber(photo.height) || photo.width <= 0 || photo.height <= 0)
      throw new Error(`${at} needs the pixel width and height of the file.`);
    if (typeof photo.landmarks !== "object" || photo.landmarks === null) throw new Error(`${at}.landmarks is missing.`);
    const landmarks: Record<string, [number, number]> = {};
    for (const [id, value] of Object.entries(photo.landmarks as Record<string, unknown>)) {
      if (!Array.isArray(value) || value.length !== 2 || !isFiniteNumber(value[0]) || !isFiniteNumber(value[1])) {
        throw new Error(`${at}.landmarks.${id} must be [x, y] in pixels.`);
      }
      landmarks[id] = [value[0], value[1]];
    }
    if (photo.expect !== undefined && photo.expect !== "ok" && photo.expect !== "no-face")
      throw new Error(`${at}.expect must be "ok" or "no-face".`);
    if (photo.maxMeanErrorPercent !== undefined && !isFiniteNumber(photo.maxMeanErrorPercent))
      throw new Error(`${at}.maxMeanErrorPercent must be a number.`);
    return {
      file: photo.file,
      view: photo.view,
      width: photo.width,
      height: photo.height,
      landmarks,
      expect: photo.expect as ReferencePhoto["expect"],
      maxMeanErrorPercent: photo.maxMeanErrorPercent as number | undefined,
    } satisfies ReferencePhoto;
  });
  return { description: typeof source.description === "string" ? source.description : undefined, photos };
};

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * The length errors are expressed against, taken from the *reference* points so that a bad detection
 * cannot flatter itself: the distance between the pupils, else between the outer canthi, else — for
 * profiles, where neither pair exists — from nasion to menton.
 */
export const faceSizeLength = (reference: Record<string, Point>): { length: number; basis: string } | null => {
  const pairs: [string, string, string][] = [
    ["pupil.r", "pupil.l", "interpupillary distance"],
    ["exocanthion.r", "exocanthion.l", "outer-canthal distance"],
    ["nasion", "menton", "nasion–menton height"],
  ];
  for (const [a, b, basis] of pairs) {
    if (reference[a] && reference[b]) {
      const length = distance(reference[a], reference[b]);
      if (length > 0) return { length, basis };
    }
  }
  return null;
};

export interface LandmarkError {
  id: string;
  errorPx: number;
  /** Percent of the face-size length; null when the reference has no pair to derive one from. */
  errorPercent: number | null;
}

export interface Comparison {
  rows: LandmarkError[];
  /** Reference landmarks the detector did not place. */
  notDetected: string[];
  /** Detected landmarks the reference does not cover; they are not judged. */
  notInReference: string[];
  basis: string | null;
  meanPx: number | null;
  meanPercent: number | null;
  medianPercent: number | null;
  maxPercent: number | null;
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** Both sets must be in the same pixel space; use `scaleReference` first when the stored image was resized. */
export const compareLandmarks = (detected: Record<string, Point>, reference: Record<string, Point>): Comparison => {
  const size = faceSizeLength(reference);
  const rows: LandmarkError[] = [];
  const notDetected: string[] = [];
  for (const [id, point] of Object.entries(reference)) {
    const found = detected[id];
    if (!found) {
      notDetected.push(id);
      continue;
    }
    const errorPx = distance(found, point);
    rows.push({ id, errorPx, errorPercent: size ? (errorPx / size.length) * 100 : null });
  }
  rows.sort((a, b) => b.errorPx - a.errorPx);
  const percents = rows.map((row) => row.errorPercent).filter((value): value is number => value !== null);
  return {
    rows,
    notDetected,
    notInReference: Object.keys(detected).filter((id) => !reference[id]),
    basis: size?.basis ?? null,
    meanPx: rows.length ? rows.reduce((sum, row) => sum + row.errorPx, 0) / rows.length : null,
    meanPercent: percents.length ? percents.reduce((sum, value) => sum + value, 0) / percents.length : null,
    medianPercent: percents.length ? median(percents) : null,
    maxPercent: percents.length ? Math.max(...percents) : null,
  };
};

/** Maps reference coordinates from the file's pixels onto the stored image (uniform scale). */
export const scaleReference = (
  photo: Pick<ReferencePhoto, "width" | "landmarks">,
  storedWidth: number,
): Record<string, Point> => {
  const factor = storedWidth / photo.width;
  return Object.fromEntries(
    Object.entries(photo.landmarks).map(([id, [x, y]]) => [id, { x: x * factor, y: y * factor }]),
  );
};

const fixed = (value: number | null, digits = 1): string => (value === null ? "—" : value.toFixed(digits));

export const comparisonToMarkdown = (title: string, outcome: string, comparison: Comparison | null): string => {
  const lines = [`### ${title}`, "", `Detection: **${outcome}**`];
  if (!comparison) return [...lines, ""].join("\n");
  lines.push(
    `Judged landmarks: ${comparison.rows.length} · not detected: ${comparison.notDetected.length} · detected but not in the reference: ${comparison.notInReference.length}`,
    `Error: mean ${fixed(comparison.meanPercent)} %, median ${fixed(comparison.medianPercent)} %, max ${fixed(comparison.maxPercent)} % of the ${comparison.basis ?? "face size (no basis in the reference)"}; mean ${fixed(comparison.meanPx)} px`,
    "",
    "| Landmark | Error (px) | Error (%) |",
    "| --- | ---: | ---: |",
    ...comparison.rows.map((row) => `| ${row.id} | ${row.errorPx.toFixed(1)} | ${fixed(row.errorPercent)} |`),
  );
  if (comparison.notDetected.length) lines.push("", `Not detected: ${comparison.notDetected.join(", ")}`);
  return [...lines, ""].join("\n");
};
