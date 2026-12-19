import {
  computeVisualCues,
  type LabSample,
  type RoiLabSamples,
  type Sex,
  type VisualCueReport,
} from "@facelab/domain/analysis/visualCues";
import type { LandmarkSet } from "@facelab/domain/landmarks/types";
import { drawToCanvas, fitDimensions } from "@/lib/image";

const MAX_EDGE = 512;
const MIN_ALPHA = 230;

const clampChannel = (value: number): number => (Number.isFinite(value) ? Math.max(0, Math.min(255, value)) : 0);

const srgbLinear = (value: number): number => {
  const c = clampChannel(value) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

const labPivot = (value: number): number => (value > 0.008856 ? Math.cbrt(value) : 7.787 * value + 16 / 116);

/** Convert one sRGB pixel to CIE L*a*b* using the D65 reference white. */
export const rgbToLab = (r: number, g: number, b: number): LabSample => {
  const red = srgbLinear(r);
  const green = srgbLinear(g);
  const blue = srgbLinear(b);
  const x = labPivot((red * 0.4124564 + green * 0.3575761 + blue * 0.1804375) / 0.95047);
  const y = labPivot(red * 0.2126729 + green * 0.7151522 + blue * 0.072175);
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

const lerp = (a: Point, b: Point, t: number): Point => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});

const isFinitePoint = (p: Point | undefined): p is Point => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);

/**
 * Pure ROI sampler operating on image-space landmarks and RGBA bytes from a local downscaled canvas.
 * All regions are aligned to a roll-invariant facial basis derived from zygion and menton anchors.
 */
export function extractVisualCueSamples(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  points: Readonly<Record<string, Point>>,
): RoiLabSamples {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) return {};

  const get = (id: string): Point | undefined => {
    const p = points[id];
    return isFinitePoint(p) ? p : undefined;
  };

  const zygionL = get("zygion.l");
  const zygionR = get("zygion.r");
  const menton = get("menton");
  const trichion = get("trichion");
  const glabella = get("glabella");
  const topAnchor = trichion ?? glabella;
  if (!zygionL || !zygionR || !menton || !topAnchor) return {};

  const zyDx = zygionL.x - zygionR.x;
  const zyDy = zygionL.y - zygionR.y;
  const faceWidth = Math.hypot(zyDx, zyDy);
  const rawHeight = Math.hypot(menton.x - topAnchor.x, menton.y - topAnchor.y);
  const faceHeight = trichion ? rawHeight : rawHeight * 1.45;
  if (faceWidth < 8 || faceHeight < 8) return {};

  let rightVec: Point = { x: zyDx / faceWidth, y: zyDy / faceWidth };
  if (rightVec.x < 0) rightVec = { x: -rightVec.x, y: -rightVec.y };

  let downVec: Point = { x: -rightVec.y, y: rightVec.x };
  const vertDot = (menton.x - topAnchor.x) * downVec.x + (menton.y - topAnchor.y) * downVec.y;
  if (vertDot < 0) downVec = { x: -downVec.x, y: -downVec.y };

  const offsetPoint = (origin: Point, rightPx: number, downPx: number): Point => ({
    x: origin.x + rightVec.x * rightPx + downVec.x * downPx,
    y: origin.y + rightVec.y * rightPx + downVec.y * downPx,
  });

  const insideEllipse = (x: number, y: number, ellipse: Ellipse): boolean => {
    if (ellipse.rx <= 0 || ellipse.ry <= 0) return false;
    const dx = x - ellipse.center.x;
    const dy = y - ellipse.center.y;
    const u = dx * rightVec.x + dy * rightVec.y;
    const v = dx * downVec.x + dy * downVec.y;
    return (u / ellipse.rx) ** 2 + (v / ellipse.ry) ** 2 <= 1;
  };

  const ellipseBounds = (ellipse: Ellipse) => {
    const halfW = Math.hypot(ellipse.rx * rightVec.x, ellipse.ry * downVec.x);
    const halfH = Math.hypot(ellipse.rx * rightVec.y, ellipse.ry * downVec.y);
    return {
      minX: Math.max(0, Math.floor(ellipse.center.x - halfW)),
      maxX: Math.min(width - 1, Math.ceil(ellipse.center.x + halfW)),
      minY: Math.max(0, Math.floor(ellipse.center.y - halfH)),
      maxY: Math.min(height - 1, Math.ceil(ellipse.center.y + halfH)),
    };
  };

  const sampleEllipses = (ellipses: readonly Ellipse[]): LabSample[] => {
    const out: LabSample[] = [];
    for (const ellipse of ellipses) {
      if (ellipse.rx < 1 || ellipse.ry < 1) continue;
      const step = Math.max(1, Math.floor(Math.min(ellipse.rx, ellipse.ry) / 4));
      const { minX, maxX, minY, maxY } = ellipseBounds(ellipse);
      for (let y = minY; y <= maxY; y += step) {
        for (let x = minX; x <= maxX; x += step) {
          if (!insideEllipse(x, y, ellipse)) continue;
          const index = (y * width + x) * 4;
          if (rgba[index + 3] < MIN_ALPHA) continue;
          out.push(rgbToLab(rgba[index], rgba[index + 1], rgba[index + 2]));
        }
      }
    }
    return out;
  };

  const faceMid = midpoint(zygionL, zygionR);

  // Medially shift cheek ROIs onto the mid-cheek apple to avoid sampling edge hair or background.
  const buildCheekEllipse = (side: "l" | "r"): Ellipse | null => {
    const malar = get(`malar.${side}`);
    if (!malar) return null;
    const alare = get(`alare.${side}`);
    let center: Point;
    if (alare) {
      center = lerp(malar, alare, 0.38);
    } else {
      const lateralOffset = (malar.x - faceMid.x) * rightVec.x + (malar.y - faceMid.y) * rightVec.y;
      center = {
        x: malar.x - rightVec.x * lateralOffset * 0.22,
        y: malar.y - rightVec.y * lateralOffset * 0.22,
      };
    }
    return { center, rx: faceWidth * 0.065, ry: faceHeight * 0.055 };
  };

  const cheekLeftEllipse = buildCheekEllipse("l");
  const cheekRightEllipse = buildCheekEllipse("r");
  const cheekLeft = cheekLeftEllipse ? sampleEllipses([cheekLeftEllipse]) : [];
  const cheekRight = cheekRightEllipse ? sampleEllipses([cheekRightEllipse]) : [];

  const foreheadEllipses: Ellipse[] = [];
  if (glabella && trichion) {
    foreheadEllipses.push({
      center: lerp(glabella, trichion, 0.45),
      rx: faceWidth * 0.11,
      ry: faceHeight * 0.04,
    });
  }

  const eyeInnerL = get("endocanthion.l");
  const eyeOuterL = get("exocanthion.l");
  const eyeInnerR = get("endocanthion.r");
  const eyeOuterR = get("exocanthion.r");
  const eyeWidths: number[] = [];
  if (eyeInnerL && eyeOuterL) eyeWidths.push(Math.hypot(eyeOuterL.x - eyeInnerL.x, eyeOuterL.y - eyeInnerL.y));
  if (eyeInnerR && eyeOuterR) eyeWidths.push(Math.hypot(eyeOuterR.x - eyeInnerR.x, eyeOuterR.y - eyeInnerR.y));
  const eyeWidth = eyeWidths.length > 0 ? eyeWidths.reduce((sum, w) => sum + w, 0) / eyeWidths.length : faceWidth * 0.2;

  const underEyeEllipses: Ellipse[] = [];
  const eyeEllipses: Ellipse[] = [];
  for (const [side, en, ex] of [
    ["l", eyeInnerL, eyeOuterL],
    ["r", eyeInnerR, eyeOuterR],
  ] as const) {
    const lowerLid = get(`eyelid.lower.${side}`);
    if (lowerLid) {
      underEyeEllipses.push({
        center: offsetPoint(lowerLid, 0, eyeWidth * 0.22),
        rx: eyeWidth * 0.24,
        ry: eyeWidth * 0.1,
      });
    } else if (en && ex) {
      underEyeEllipses.push({
        center: offsetPoint(midpoint(en, ex), 0, eyeWidth * 0.36),
        rx: eyeWidth * 0.24,
        ry: eyeWidth * 0.1,
      });
    }
    if (en && ex) {
      eyeEllipses.push({
        center: get(`pupil.${side}`) ?? midpoint(en, ex),
        rx: eyeWidth * 0.22,
        ry: eyeWidth * 0.1,
      });
    }
  }

  const mouthL = get("chelion.l");
  const mouthR = get("chelion.r");
  const lipEllipses: Ellipse[] = [];
  if (mouthL && mouthR) {
    const mouthWidth = Math.hypot(mouthR.x - mouthL.x, mouthR.y - mouthL.y);
    const ls = get("labrale.superius");
    const li = get("labrale.inferius");
    const center = ls && li ? midpoint(ls, li) : midpoint(mouthL, mouthR);
    const ry = ls && li ? Math.max(2, Math.hypot(li.x - ls.x, li.y - ls.y) * 0.32) : faceHeight * 0.024;
    lipEllipses.push({ center, rx: mouthWidth * 0.34, ry });
  }

  const hairEllipses: Ellipse[] = [];
  if (trichion) {
    const hairCenter = offsetPoint(trichion, 0, -faceHeight * 0.06);
    if (hairCenter.x >= 2 && hairCenter.x <= width - 2 && hairCenter.y >= 2 && hairCenter.y <= height - 2) {
      hairEllipses.push({
        center: hairCenter,
        rx: faceWidth * 0.07,
        ry: faceHeight * 0.022,
      });
    }
  }

  // Discrete 2D lightness Laplacian on cheek ROIs suppresses linear lighting gradients.
  const lapStep = Math.max(1, Math.round(faceWidth / 70));
  const skinTexture: number[] = [];
  const sampleLabL = (x: number, y: number): number | null => {
    if (x < 0 || x >= width || y < 0 || y >= height) return null;
    const index = (y * width + x) * 4;
    if (rgba[index + 3] < MIN_ALPHA) return null;
    return rgbToLab(rgba[index], rgba[index + 1], rgba[index + 2]).L;
  };

  for (const ellipse of [cheekLeftEllipse, cheekRightEllipse]) {
    if (!ellipse || ellipse.rx < 1 || ellipse.ry < 1) continue;
    const sampleStep = Math.max(1, Math.floor(Math.min(ellipse.rx, ellipse.ry) / 4));
    const { minX, maxX, minY, maxY } = ellipseBounds(ellipse);
    for (let y = minY; y <= maxY; y += sampleStep) {
      for (let x = minX; x <= maxX; x += sampleStep) {
        if (
          !insideEllipse(x, y, ellipse) ||
          !insideEllipse(x - lapStep, y, ellipse) ||
          !insideEllipse(x + lapStep, y, ellipse) ||
          !insideEllipse(x, y - lapStep, ellipse) ||
          !insideEllipse(x, y + lapStep, ellipse)
        ) {
          continue;
        }
        const centerL = sampleLabL(x, y);
        const leftL = sampleLabL(x - lapStep, y);
        const rightL = sampleLabL(x + lapStep, y);
        const upL = sampleLabL(x, y - lapStep);
        const downL = sampleLabL(x, y + lapStep);
        if (centerL === null || leftL === null || rightL === null || upL === null || downL === null) continue;
        skinTexture.push(Math.abs(centerL - 0.25 * (leftL + rightL + upL + downL)));
      }
    }
  }

  return {
    cheek: [...cheekLeft, ...cheekRight],
    cheekLeft,
    cheekRight,
    forehead: sampleEllipses(foreheadEllipses),
    underEye: sampleEllipses(underEyeEllipses),
    lips: sampleEllipses(lipEllipses),
    eyes: sampleEllipses(eyeEllipses),
    hair: sampleEllipses(hairEllipses),
    skinTexture,
  };
}

/** Extract low-resolution facial ROI cues strictly in the browser; no pixel data leaves the device. */
export function extractVisualCuesFromImage(bitmap: ImageBitmap, landmarks: LandmarkSet, sex?: Sex): VisualCueReport {
  if (landmarks.view === "side" || bitmap.width <= 0 || bitmap.height <= 0) {
    return computeVisualCues({}, sex);
  }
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
  return computeVisualCues(samples, sex);
}
