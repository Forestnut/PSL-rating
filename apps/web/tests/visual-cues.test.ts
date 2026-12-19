import { describe, expect, it } from "vitest";
import { extractVisualCueSamples, rgbToLab } from "../src/lib/visualCues";

const fillSolid = (rgba: Uint8ClampedArray, r: number, g: number, b: number, a = 255) => {
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = a;
  }
};

const basePoints = {
  trichion: { x: 100, y: 30 },
  glabella: { x: 100, y: 65 },
  menton: { x: 100, y: 230 },
  "zygion.r": { x: 25, y: 120 },
  "zygion.l": { x: 175, y: 120 },
  "malar.r": { x: 50, y: 130 },
  "malar.l": { x: 150, y: 130 },
  "alare.r": { x: 84, y: 136 },
  "alare.l": { x: 116, y: 136 },
  "exocanthion.r": { x: 50, y: 95 },
  "endocanthion.r": { x: 80, y: 95 },
  "endocanthion.l": { x: 120, y: 95 },
  "exocanthion.l": { x: 150, y: 95 },
  "eyelid.lower.r": { x: 65, y: 100 },
  "eyelid.lower.l": { x: 135, y: 100 },
  "pupil.r": { x: 65, y: 95 },
  "pupil.l": { x: 135, y: 95 },
  "chelion.r": { x: 72, y: 172 },
  "chelion.l": { x: 128, y: 172 },
  "labrale.superius": { x: 100, y: 164 },
  "labrale.inferius": { x: 100, y: 182 },
};

const rotatePoint = (p: { x: number; y: number }, cx: number, cy: number, deg: number) => {
  const rad = (deg * Math.PI) / 180;
  const dx = p.x - cx;
  const dy = p.y - cy;
  return {
    x: cx + dx * Math.cos(rad) - dy * Math.sin(rad),
    y: cy + dx * Math.sin(rad) + dy * Math.cos(rad),
  };
};

describe("browser visual cue pixel processing", () => {
  it("converts sRGB colors to D65 CIE L*a*b* values and clamps out-of-range inputs", () => {
    const red = rgbToLab(255, 0, 0);
    expect(red.L).toBeCloseTo(53.24, 1);
    expect(red.a).toBeCloseTo(80.09, 1);
    expect(red.b).toBeCloseTo(67.2, 1);

    const white = rgbToLab(255, 255, 255);
    expect(white.L).toBeCloseTo(100, 1);
    expect(white.a).toBeCloseTo(0, 1);
    expect(white.b).toBeCloseTo(0, 1);

    expect(rgbToLab(0, 0, 0)).toMatchObject({ L: 0, a: 0, b: 0 });
    expect(rgbToLab(320, -20, 0)).toEqual(rgbToLab(255, 0, 0));
  });

  it("samples all landmark-centered ROIs including split cheeks from local RGBA pixels", () => {
    const width = 200;
    const height = 260;
    const rgba = new Uint8ClampedArray(width * height * 4);
    fillSolid(rgba, 185, 136, 108);

    const samples = extractVisualCueSamples(rgba, width, height, basePoints);
    expect(samples.cheekLeft?.length).toBeGreaterThan(0);
    expect(samples.cheekRight?.length).toBeGreaterThan(0);
    expect(samples.cheek?.length).toBe((samples.cheekLeft?.length ?? 0) + (samples.cheekRight?.length ?? 0));
    expect(samples.forehead?.length).toBeGreaterThan(0);
    expect(samples.underEye?.length).toBeGreaterThan(0);
    expect(samples.lips?.length).toBeGreaterThan(0);
    expect(samples.eyes?.length).toBeGreaterThan(0);
    expect(samples.hair?.length).toBeGreaterThan(0);
    expect(samples.skinTexture?.length).toBeGreaterThan(0);
    expect(samples.skinTexture?.every((value) => value === 0)).toBe(true);
  });

  it("shifts cheek ROIs medially away from dark edge strips near zygion", () => {
    const width = 200;
    const height = 260;
    const rgba = new Uint8ClampedArray(width * height * 4);
    fillSolid(rgba, 190, 140, 110);
    // Paint dark hair/background strips near zygion/outer malar boundaries.
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (x < 46 || x > 154) {
          const i = (y * width + x) * 4;
          rgba[i] = 10;
          rgba[i + 1] = 10;
          rgba[i + 2] = 10;
        }
      }
    }
    const samples = extractVisualCueSamples(rgba, width, height, basePoints);
    expect(samples.cheekLeft?.length).toBeGreaterThan(0);
    expect(samples.cheekRight?.length).toBeGreaterThan(0);
    const allCheek = [...(samples.cheekLeft ?? []), ...(samples.cheekRight ?? [])];
    expect(allCheek.every((s) => s.L > 50)).toBe(true);
  });

  it("samples the infraorbital band right below eyelid.lower instead of dropping onto the cheek", () => {
    const width = 200;
    const height = 260;
    const rgba = new Uint8ClampedArray(width * height * 4);
    fillSolid(rgba, 190, 140, 110);
    // Paint dark under-eye strip at y in [103, 111] (right beneath eyelid.lower at y = 100).
    for (let y = 103; y <= 111; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        rgba[i] = 90;
        rgba[i + 1] = 65;
        rgba[i + 2] = 55;
      }
    }
    const samples = extractVisualCueSamples(rgba, width, height, basePoints);
    expect(samples.underEye?.length).toBeGreaterThan(0);
    const meanUnderEyeL = samples.underEye!.reduce((sum, s) => sum + s.L, 0) / samples.underEye!.length;
    const meanCheekL = samples.cheek!.reduce((sum, s) => sum + s.L, 0) / samples.cheek!.length;
    expect(meanUnderEyeL).toBeLessThan(meanCheekL - 20);
  });

  it("uses a 2D Laplacian that ignores smooth lighting ramps and detects local cheek texture", () => {
    const width = 200;
    const height = 260;
    const rampRgba = new Uint8ClampedArray(width * height * 4);
    const spottedRgba = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        // Smooth linear L*-like gradient across the whole face.
        const rampR = 140 + Math.round((x / width) * 60);
        const rampG = 100 + Math.round((x / width) * 40);
        const rampB = 80 + Math.round((x / width) * 30);
        rampRgba[i] = rampR;
        rampRgba[i + 1] = rampG;
        rampRgba[i + 2] = rampB;
        rampRgba[i + 3] = 255;

        // High-frequency checkerboard blemishes.
        const delta = (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0 ? -30 : 30;
        spottedRgba[i] = Math.max(0, Math.min(255, 180 + delta));
        spottedRgba[i + 1] = Math.max(0, Math.min(255, 130 + delta));
        spottedRgba[i + 2] = Math.max(0, Math.min(255, 100 + delta));
        spottedRgba[i + 3] = 255;
      }
    }
    const ramp = extractVisualCueSamples(rampRgba, width, height, basePoints);
    const spotted = extractVisualCueSamples(spottedRgba, width, height, basePoints);
    const rampMean = ramp.skinTexture!.reduce((sum, v) => sum + v, 0) / ramp.skinTexture!.length;
    const spottedMean = spotted.skinTexture!.reduce((sum, v) => sum + v, 0) / spotted.skinTexture!.length;
    expect(rampMean).toBeLessThan(0.5);
    expect(spottedMean).toBeGreaterThan(5);
  });

  it("samples rotated faces consistently with a roll-invariant facial basis", () => {
    const width = 260;
    const height = 260;
    const rgba = new Uint8ClampedArray(width * height * 4);
    fillSolid(rgba, 185, 136, 108);
    const rotated = Object.fromEntries(
      Object.entries(basePoints).map(([id, p]) => [id, rotatePoint({ x: p.x + 30, y: p.y }, 130, 130, 20)]),
    );
    const samples = extractVisualCueSamples(rgba, width, height, rotated);
    expect(samples.cheekLeft?.length).toBeGreaterThan(0);
    expect(samples.cheekRight?.length).toBeGreaterThan(0);
    expect(samples.forehead?.length).toBeGreaterThan(0);
    expect(samples.underEye?.length).toBeGreaterThan(0);
    expect(samples.lips?.length).toBeGreaterThan(0);
  });

  it("returns no samples when key facial bounds are absent or the face is too small", () => {
    expect(extractVisualCueSamples(new Uint8ClampedArray(4), 1, 1, {})).toEqual({});
    const rgba = new Uint8ClampedArray(40 * 40 * 4);
    fillSolid(rgba, 180, 130, 100);
    expect(
      extractVisualCueSamples(rgba, 40, 40, {
        trichion: { x: 20, y: 10 },
        menton: { x: 20, y: 15 },
        "zygion.r": { x: 18, y: 12 },
        "zygion.l": { x: 22, y: 12 },
      }),
    ).toEqual({});
  });
});
