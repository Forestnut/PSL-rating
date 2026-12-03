/**
 * Arithmetic of a dataset evaluation: how far a detected landmark is from a hand-placed one, how
 * such distances are summarised, and what a deliberate change to a photograph does to the
 * reference points. Pure functions; unit-tested in `tests/dataset-evaluation.test.ts`.
 */
import type { Point } from "../support/landmark-error";

// ------------------------------------------------------------------------------------ geometry

/** Shortest distance from a point to an open polyline. A single point counts as a line of length zero. */
export const distanceToPolyline = (point: Point, line: readonly Point[]): number | null => {
  if (line.length === 0) return null;
  let best = Math.hypot(point.x - line[0].x, point.y - line[0].y);
  for (let index = 1; index < line.length; index += 1) {
    const a = line[index - 1];
    const b = line[index];
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const length2 = abx * abx + aby * aby;
    const t = length2 > 0 ? Math.max(0, Math.min(1, ((point.x - a.x) * abx + (point.y - a.y) * aby) / length2)) : 0;
    best = Math.min(best, Math.hypot(point.x - (a.x + t * abx), point.y - (a.y + t * aby)));
  }
  return best;
};

/** `exocanthion.r` ↔ `exocanthion.l`; a midline landmark keeps its name. */
export const otherSide = (id: string): string =>
  id.endsWith(".r") ? `${id.slice(0, -2)}.l` : id.endsWith(".l") ? `${id.slice(0, -2)}.r` : id;

// ------------------------------------------------------------------------------------ conditions

export interface CoverBox {
  x: number;
  y: number;
  width: number;
  height: number;
  colour: string;
}

/** What `e2e/support/detector/detect.html` accepts as `transform`; see there for the order of application. */
export interface PictureTransform {
  mirror?: boolean;
  cover?: CoverBox[];
  blur?: number;
  brightness?: number;
  contrast?: number;
  rotate?: number;
  scale?: number;
  canvas?: { width: number; height: number; colour?: string };
  jpeg?: number;
}

export interface Size {
  width: number;
  height: number;
}

/**
 * Where a point of the original photograph ends up after `transform`, and how long one original
 * pixel is afterwards. Mirrors the page's order: mirror, (cover, blur, exposure: no movement),
 * rotate, scale, canvas, (JPEG: no movement).
 */
export const transformGeometry = (
  transform: PictureTransform,
  size: Size,
): { map: (point: Point) => Point; size: Size; scale: number } => {
  const steps: ((point: Point) => Point)[] = [];
  let width = size.width;
  let height = size.height;
  let scale = 1;
  if (transform.mirror) {
    const w = width;
    steps.push(({ x, y }) => ({ x: w - x, y }));
  }
  if (transform.rotate) {
    const radians = (transform.rotate * Math.PI) / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const w = width;
    const h = height;
    // The page rounds the canvas to whole pixels and centres the picture on it.
    const rotatedWidth = Math.max(1, Math.round(w * Math.abs(cos) + h * Math.abs(sin)));
    const rotatedHeight = Math.max(1, Math.round(w * Math.abs(sin) + h * Math.abs(cos)));
    steps.push(({ x, y }) => {
      const dx = x - w / 2;
      const dy = y - h / 2;
      return { x: rotatedWidth / 2 + dx * cos - dy * sin, y: rotatedHeight / 2 + dx * sin + dy * cos };
    });
    width = rotatedWidth;
    height = rotatedHeight;
  }
  if (transform.scale && transform.scale !== 1) {
    const scaledWidth = Math.max(1, Math.round(width * transform.scale));
    const scaledHeight = Math.max(1, Math.round(height * transform.scale));
    const sx = scaledWidth / width;
    const sy = scaledHeight / height;
    steps.push(({ x, y }) => ({ x: x * sx, y: y * sy }));
    width = scaledWidth;
    height = scaledHeight;
    scale *= transform.scale;
  }
  if (transform.canvas) {
    const offsetX = Math.round((transform.canvas.width - width) / 2);
    const offsetY = Math.round((transform.canvas.height - height) / 2);
    steps.push(({ x, y }) => ({ x: x + offsetX, y: y + offsetY }));
    width = transform.canvas.width;
    height = transform.canvas.height;
  }
  return { map: (point) => steps.reduce((current, step) => step(current), point), size: { width, height }, scale };
};

/** True when a point of the original photograph lies under one of the covering rectangles. */
export const isCovered = (point: Point, boxes: readonly CoverBox[] | undefined): boolean =>
  (boxes ?? []).some(
    (box) => point.x >= box.x && point.x <= box.x + box.width && point.y >= box.y && point.y <= box.y + box.height,
  );

// ------------------------------------------------------------------------------------ statistics

export interface Summary {
  n: number;
  mean: number;
  median: number;
  p90: number;
  p95: number;
  max: number;
}

/** Nearest-rank percentile of a sorted list; `fraction` in 0…1. */
export const percentile = (sorted: readonly number[], fraction: number): number => {
  if (sorted.length === 0) return Number.NaN;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1))];
};

export const summarise = (values: readonly number[]): Summary | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return {
    n: sorted.length,
    mean: sorted.reduce((sum, value) => sum + value, 0) / sorted.length,
    median: percentile(sorted, 0.5),
    p90: percentile(sorted, 0.9),
    p95: percentile(sorted, 0.95),
    max: sorted[sorted.length - 1],
  };
};

/** Share of values above a limit, 0…1; `null` for an empty list. */
export const shareAbove = (values: readonly number[], limit: number): number | null =>
  values.length ? values.filter((value) => value > limit).length / values.length : null;

export interface Offset {
  dx: number;
  dy: number;
}

/**
 * Splits a cloud of offsets (detected − reference) into the part that is the same every time and the
 * part that is not. `bias` is the length of the mean offset; `scatter` is the root-mean-square
 * distance from that mean. A large bias with a small scatter means the detector — or the two
 * definitions of the landmark — is consistently somewhere else; the reverse means it is unsure.
 */
export const biasAndScatter = (
  offsets: readonly Offset[],
): { n: number; biasX: number; biasY: number; bias: number; scatter: number; rms: number } | null => {
  if (offsets.length === 0) return null;
  const n = offsets.length;
  const biasX = offsets.reduce((sum, offset) => sum + offset.dx, 0) / n;
  const biasY = offsets.reduce((sum, offset) => sum + offset.dy, 0) / n;
  const scatter = Math.sqrt(
    offsets.reduce((sum, offset) => sum + (offset.dx - biasX) ** 2 + (offset.dy - biasY) ** 2, 0) / n,
  );
  const rms = Math.sqrt(offsets.reduce((sum, offset) => sum + offset.dx ** 2 + offset.dy ** 2, 0) / n);
  return { n, biasX, biasY, bias: Math.hypot(biasX, biasY), scatter, rms };
};
