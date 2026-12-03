/** The maths behind the real-photograph validation (`e2e/real`): no browser involved. */
import { describe, expect, it } from "vitest";
import {
  compareLandmarks,
  comparisonToMarkdown,
  faceSizeLength,
  parseManifest,
  scaleReference,
} from "../e2e/support/landmark-error";

const reference = {
  "pupil.r": { x: 100, y: 100 },
  "pupil.l": { x: 200, y: 100 },
  nasion: { x: 150, y: 95 },
  menton: { x: 150, y: 300 },
};

describe("face-size length", () => {
  it("prefers the pupils, then the outer canthi, then nasion–menton", () => {
    expect(faceSizeLength(reference)).toEqual({ length: 100, basis: "interpupillary distance" });
    expect(faceSizeLength({ "exocanthion.r": { x: 0, y: 0 }, "exocanthion.l": { x: 30, y: 40 } })).toEqual({
      length: 50,
      basis: "outer-canthal distance",
    });
    expect(faceSizeLength({ nasion: { x: 0, y: 0 }, menton: { x: 0, y: 80 } })).toEqual({
      length: 80,
      basis: "nasion–menton height",
    });
  });

  it("is unknown without any of those pairs", () => {
    expect(faceSizeLength({ menton: { x: 1, y: 1 } })).toBeNull();
  });
});

describe("comparison with a reference", () => {
  it("reports errors in pixels and as a percentage of the reference's own face size", () => {
    const detected = {
      ...reference,
      menton: { x: 153, y: 304 },
      "pupil.l": { x: 200, y: 110 },
      "gonion.l": { x: 1, y: 1 },
    };
    const result = compareLandmarks(detected, reference);
    expect(result.basis).toBe("interpupillary distance");
    expect(result.rows.map((row) => row.id)).toEqual(["pupil.l", "menton", "pupil.r", "nasion"]); // worst first
    expect(result.rows[0]).toEqual({ id: "pupil.l", errorPx: 10, errorPercent: 10 });
    expect(result.rows[1]).toEqual({ id: "menton", errorPx: 5, errorPercent: 5 });
    expect(result.meanPercent).toBeCloseTo(3.75);
    expect(result.medianPercent).toBeCloseTo(2.5);
    expect(result.maxPercent).toBe(10);
    expect(result.notInReference).toEqual(["gonion.l"]); // detected, not judged
  });

  it("lists reference landmarks the detector did not place instead of scoring them as perfect", () => {
    const result = compareLandmarks({ nasion: { x: 150, y: 95 } }, reference);
    expect(result.rows).toHaveLength(1);
    expect(result.notDetected.sort()).toEqual(["menton", "pupil.l", "pupil.r"]);
  });

  it("uses the reference, not the detection, as the yardstick", () => {
    // Detected pupils twice as far apart: the percentage must still be relative to the reference's 100 px.
    const result = compareLandmarks({ "pupil.r": { x: 50, y: 100 }, "pupil.l": { x: 250, y: 100 } }, reference);
    expect(result.rows.every((row) => row.errorPercent === 50)).toBe(true);
  });

  it("gives pixels only when the reference has no face-size pair", () => {
    const result = compareLandmarks({ menton: { x: 3, y: 4 } }, { menton: { x: 0, y: 0 } });
    expect(result.rows).toEqual([{ id: "menton", errorPx: 5, errorPercent: null }]);
    expect(result.meanPercent).toBeNull();
    expect(result.meanPx).toBe(5);
  });

  it("maps reference coordinates onto a downscaled stored image", () => {
    expect(scaleReference({ width: 4000, landmarks: { menton: [2000, 3000] } }, 1000)).toEqual({
      menton: { x: 500, y: 750 },
    });
  });

  it("writes a table that names what was not detected", () => {
    const text = comparisonToMarkdown(
      "a.jpg (front)",
      "ok",
      compareLandmarks({ nasion: { x: 150, y: 100 } }, reference),
    );
    expect(text).toContain("| nasion | 5.0 | 5.0 |");
    expect(text).toContain("Not detected: ");
    expect(comparisonToMarkdown("b.jpg (side)", "no-face", null)).toContain("Detection: **no-face**");
  });
});

describe("manifest", () => {
  const photo = { file: "a.jpg", view: "front", width: 100, height: 100, landmarks: { menton: [1, 2] } };

  it("accepts a valid manifest", () => {
    expect(parseManifest({ description: "d", photos: [photo] }).photos[0].landmarks.menton).toEqual([1, 2]);
  });

  it("rejects paths, unknown views and malformed points with the position of the problem", () => {
    expect(() => parseManifest({})).toThrow(/photos/);
    expect(() => parseManifest({ photos: [{ ...photo, file: "../a.jpg" }] })).toThrow(/photos\[0\]\.file/);
    expect(() => parseManifest({ photos: [{ ...photo, view: "top" }] })).toThrow(/view/);
    expect(() => parseManifest({ photos: [{ ...photo, width: 0 }] })).toThrow(/width and height/);
    expect(() => parseManifest({ photos: [{ ...photo, landmarks: { menton: [1] } }] })).toThrow(/landmarks\.menton/);
    expect(() => parseManifest({ photos: [{ ...photo, expect: "maybe" }] })).toThrow(/expect/);
  });
});
