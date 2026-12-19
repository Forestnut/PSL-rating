import { describe, expect, it } from "vitest";
import { extractVisualCueSamples, rgbToLab } from "../src/lib/visualCues";

describe("browser visual cue pixel processing", () => {
  it("converts sRGB colors to D65 Lab values", () => {
    expect(rgbToLab(255, 0, 0).L).toBeCloseTo(53.24, 1);
    expect(rgbToLab(255, 0, 0).a).toBeCloseTo(80.09, 1);
    expect(rgbToLab(255, 0, 0).b).toBeCloseTo(67.2, 1);
    expect(rgbToLab(0, 0, 0)).toMatchObject({ L: 0, a: 0, b: 0 });
  });

  it("samples landmark-centered ROIs from local RGBA pixels", () => {
    const width = 120;
    const height = 180;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = 180;
      rgba[i + 1] = 130;
      rgba[i + 2] = 100;
      rgba[i + 3] = 255;
    }
    const points = {
      trichion: { x: 60, y: 20 },
      menton: { x: 60, y: 150 },
      "zygion.l": { x: 10, y: 80 },
      "zygion.r": { x: 110, y: 80 },
      "malar.l": { x: 32, y: 80 },
      "malar.r": { x: 88, y: 80 },
      glabella: { x: 60, y: 40 },
      "endocanthion.l": { x: 44, y: 60 },
      "exocanthion.l": { x: 26, y: 60 },
      "endocanthion.r": { x: 76, y: 60 },
      "exocanthion.r": { x: 94, y: 60 },
      "chelion.l": { x: 42, y: 105 },
      "chelion.r": { x: 78, y: 105 },
    };
    const samples = extractVisualCueSamples(rgba, width, height, points);
    expect(samples.cheek?.length).toBeGreaterThan(0);
    expect(samples.forehead?.length).toBeGreaterThan(0);
    expect(samples.underEye?.length).toBeGreaterThan(0);
    expect(samples.lips?.length).toBeGreaterThan(0);
    expect(samples.eyes?.length).toBeGreaterThan(0);
    expect(samples.hair?.length).toBeGreaterThan(0);
    expect(samples.skinTexture?.every((value) => value === 0)).toBe(true);
  });

  it("returns no samples when key facial bounds are absent", () => {
    expect(extractVisualCueSamples(new Uint8ClampedArray(4), 1, 1, {})).toEqual({});
  });

  it("measures local cheek texture without treating the gap between cheeks as texture", () => {
    const width = 120;
    const height = 180;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = (y * width + x) * 4;
        rgba[index] = x < 60 ? 170 + (x % 3) * 25 : 245;
        rgba[index + 1] = 130;
        rgba[index + 2] = 100;
        rgba[index + 3] = 255;
      }
    }
    const points = {
      trichion: { x: 60, y: 20 },
      menton: { x: 60, y: 150 },
      "zygion.l": { x: 10, y: 80 },
      "zygion.r": { x: 110, y: 80 },
      "malar.l": { x: 32, y: 80 },
      "malar.r": { x: 88, y: 80 },
    };
    const sampled = extractVisualCueSamples(rgba, width, height, points);
    expect(sampled.skinTexture?.length).toBeGreaterThan(0);
    expect(Math.max(...sampled.skinTexture!)).toBeGreaterThan(0);
  });
});
