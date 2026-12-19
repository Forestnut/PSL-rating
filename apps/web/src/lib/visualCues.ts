import { computeVisualCues, type LabSample, type RoiLabSamples } from "@facelab/domain/analysis/visualCues";
import type { LandmarkSet } from "@facelab/domain/landmarks/types";
import { drawToCanvas, fitDimensions } from "@/lib/image";

const MAX_EDGE = 512;

const srgbLinear = (value: number) => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

const labPivot = (value: number) => (value > 0.008856 ? Math.cbrt(value) : 7.787 * value + 16 / 116);

/** Convert one sRGB pixel to CIE L*a*b* using the D65 reference white. */
export const rgbToLab = (r: number, g: number, b: number): LabSample => {
  const red = srgbLinear(r);
  const green = srgbLinear(g);
  const blue = srgbLinear(b);
  const x = labPivot((red * 0.4124564 + green * 0.3575761 + blue * 0.1804375) / 0.95047);
  const y = labPivot(red * 0.2126729 + green * 0.7151522 + blue * 0.072175) / 1;
  const z = labPivot((red * 0.0193339 + green * 0.119192 + blue * 0.9503041) / 1.08883);
  return { L: 116 * y - 16, a: 500 * (x - y), b: 200 * (y - z) };
};

interface Point {
  x: number;
  y: number;
}

interface Ellipse {
  center: Point;
  rx: number;
  ry: number;
}

const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Pure ROI sampler, accepting image-space landmarks and RGBA bytes from a downscaled canvas. */
export function extractVisualCueSamples(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  points: Readonly<Record<string, Point>>,
): RoiLabSamples {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) return {};
  const get = (id: string) => points[id];
  const trichion = get("trichion");
  const menton = get("menton");
  const zygionL = get("zygion.l");
  const zygionR = get("zygion.r");
  const eyeInnerL = get("endocanthion.l");
  const eyeOuterL = get("exocanthion.l");
  const eyeInnerR = get("endocanthion.r");
  const eyeOuterR = get("exocanthion.r");
  const faceWidth = zygionL && zygionR ? Math.abs(zygionR.x - zygionL.x) : 0;
  const faceHeight = trichion && menton ? Math.abs(menton.y - trichion.y) : 0;
  if (faceWidth < 8 || faceHeight < 8) return {};

  const regions: Record<string, Ellipse[]> = {};
  const addPair = (name: string, a: Point | undefined, b: Point | undefined, rx: number, ry: number) => {
    if (a && b) regions[name] = [a, b].map((center) => ({ center, rx, ry }));
  };
  addPair("cheek", get("malar.l"), get("malar.r"), faceWidth * 0.075, faceHeight * 0.07);
  if (get("glabella") && trichion) {
    const center = midpoint(get("glabella")!, trichion);
    regions.forehead = [{ center, rx: faceWidth * 0.12, ry: faceHeight * 0.045 }];
  }
  const eyeHeight =
    eyeInnerL && eyeOuterL && eyeInnerR && eyeOuterR
      ? (Math.abs(eyeOuterL.x - eyeInnerL.x) + Math.abs(eyeOuterR.x - eyeInnerR.x)) / 2
      : faceWidth * 0.2;
  addPair(
    "underEye",
    eyeInnerL && eyeOuterL
      ? { x: (eyeInnerL.x + eyeOuterL.x) / 2, y: (eyeInnerL.y + eyeOuterL.y) / 2 + eyeHeight * 0.72 }
      : undefined,
    eyeInnerR && eyeOuterR
      ? { x: (eyeInnerR.x + eyeOuterR.x) / 2, y: (eyeInnerR.y + eyeOuterR.y) / 2 + eyeHeight * 0.72 }
      : undefined,
    eyeHeight * 0.18,
    faceHeight * 0.025,
  );
  const mouthL = get("chelion.l");
  const mouthR = get("chelion.r");
  if (mouthL && mouthR) {
    const center = midpoint(mouthL, mouthR);
    regions.lips = [{ center, rx: Math.abs(mouthR.x - mouthL.x) * 0.38, ry: faceHeight * 0.035 }];
  }
  addPair(
    "eyes",
    eyeInnerL && eyeOuterL ? midpoint(eyeInnerL, eyeOuterL) : undefined,
    eyeInnerR && eyeOuterR ? midpoint(eyeInnerR, eyeOuterR) : undefined,
    eyeHeight * 0.18,
    faceHeight * 0.025,
  );
  if (trichion)
    regions.hair = [
      { center: { x: trichion.x, y: trichion.y - faceHeight * 0.045 }, rx: faceWidth * 0.07, ry: faceHeight * 0.025 },
    ];

  const sample = (ellipses: readonly Ellipse[] | undefined): LabSample[] => {
    if (!ellipses) return [];
    const out: LabSample[] = [];
    for (const ellipse of ellipses) {
      const step = Math.max(2, Math.floor(Math.min(ellipse.rx, ellipse.ry) / 5));
      for (
        let y = Math.max(0, Math.floor(ellipse.center.y - ellipse.ry));
        y < Math.min(height, ellipse.center.y + ellipse.ry);
        y += step
      ) {
        for (
          let x = Math.max(0, Math.floor(ellipse.center.x - ellipse.rx));
          x < Math.min(width, ellipse.center.x + ellipse.rx);
          x += step
        ) {
          const dx = (x - ellipse.center.x) / ellipse.rx;
          const dy = (y - ellipse.center.y) / ellipse.ry;
          if (dx * dx + dy * dy > 1) continue;
          const index = (y * width + x) * 4;
          if (rgba[index + 3] < 230) continue;
          out.push(rgbToLab(rgba[index], rgba[index + 1], rgba[index + 2]));
        }
      }
    }
    return out;
  };

  const cheek = sample(regions.cheek);
  const forehead = sample(regions.forehead);
  const texture: number[] = [];
  for (const ellipse of regions.cheek ?? []) {
    const step = Math.max(2, Math.floor(Math.min(ellipse.rx, ellipse.ry) / 5));
    for (
      let y = Math.max(0, Math.floor(ellipse.center.y - ellipse.ry));
      y < Math.min(height, ellipse.center.y + ellipse.ry);
      y += step
    ) {
      for (
        let x = Math.max(0, Math.floor(ellipse.center.x - ellipse.rx));
        x + step < Math.min(width, ellipse.center.x + ellipse.rx);
        x += step
      ) {
        const dx = (x - ellipse.center.x) / ellipse.rx;
        const dy = (y - ellipse.center.y) / ellipse.ry;
        const nx = (x + step - ellipse.center.x) / ellipse.rx;
        if (dx * dx + dy * dy > 1 || nx * nx + dy * dy > 1) continue;
        const left = (y * width + x) * 4;
        const right = (y * width + x + step) * 4;
        if (rgba[left + 3] < 230 || rgba[right + 3] < 230) continue;
        const l1 = rgbToLab(rgba[left], rgba[left + 1], rgba[left + 2]).L;
        const l2 = rgbToLab(rgba[right], rgba[right + 1], rgba[right + 2]).L;
        texture.push(Math.abs(l2 - l1));
      }
    }
  }
  return {
    cheek,
    forehead,
    underEye: sample(regions.underEye),
    lips: sample(regions.lips),
    eyes: sample(regions.eyes),
    hair: sample(regions.hair),
    skinTexture: texture,
  };
}

/** Extract low-resolution facial ROI cues in the browser; all pixel work remains local. */
export function extractVisualCuesFromImage(bitmap: ImageBitmap, landmarks: LandmarkSet) {
  if (landmarks.view === "side") return computeVisualCues({});
  const { width, height } = fitDimensions(bitmap.width, bitmap.height, MAX_EDGE);
  const canvas = drawToCanvas(bitmap, width, height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Canvas 2D context is unavailable for appearance cues");
  const scaleX = width / bitmap.width;
  const scaleY = height / bitmap.height;
  const points = Object.fromEntries(
    Object.entries(landmarks.points).map(([id, point]) => [id, { x: point.x * scaleX, y: point.y * scaleY }]),
  );
  const pixels = context.getImageData(0, 0, width, height).data;
  const samples = extractVisualCueSamples(pixels, width, height, points);
  return computeVisualCues(samples);
}
