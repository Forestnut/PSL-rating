/**
 * The arithmetic and the bookkeeping behind `npm run eval:muct`. No photograph and no coordinate of
 * the dataset is used here: the rows below are made up in the dataset's format.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LANDMARK_CATALOG } from "@facelab/domain/landmarks/catalog";
import {
  biasAndScatter,
  distanceToPolyline,
  isCovered,
  otherSide,
  percentile,
  shareAbove,
  summarise,
  transformGeometry,
} from "../e2e/datasets/evaluation";
import {
  MUCT_OUTLINES,
  MUCT_POINTS,
  MUCT_PUPILS,
  MUCT_TO_FACELAB,
  parseMuctCsv,
  referenceLandmarks,
  referenceOutlines,
  sessionKey,
} from "../e2e/datasets/muct";

const header = [
  "name",
  "tag",
  ...Array.from({ length: MUCT_POINTS }, (_, index) => [
    `x${String(index).padStart(2, "0")}`,
    `y${String(index).padStart(2, "0")}`,
  ]).flat(),
].join(",");
/** A row whose point `i` sits at (100 + i, 200 + 2i), except the listed ones, which are "unavailable". */
const row = (name: string, tag = "0000", unavailable: number[] = []): string =>
  [
    name,
    tag,
    ...Array.from({ length: MUCT_POINTS }, (_, index) =>
      unavailable.includes(index) ? ["0", "0"] : [String(100 + index), String(200 + 2 * index)],
    ).flat(),
  ].join(",");

describe("the MUCT landmark file", () => {
  it("reads name, camera, lighting set, sex and glasses from the file name", () => {
    const [image] = parseMuctCsv([header, row("i012tc-mg")].join("\r\n"));
    expect(image).toMatchObject({
      name: "i012tc-mg",
      file: "i012tc-mg.jpg",
      subject: "012",
      lighting: "t",
      camera: "c",
      sex: "m",
      glasses: true,
    });
    expect(image.points).toHaveLength(76);
    expect(image.points[5]).toEqual({ x: 105, y: 210 });
  });

  it("skips the mirrored copies the file lists next to every photograph", () => {
    const images = parseMuctCsv([header, row("i000qa-fn"), row("ir000qa-fn"), row("i000qb-fn")].join("\n"));
    expect(images.map((image) => image.name)).toEqual(["i000qa-fn", "i000qb-fn"]);
  });

  it("treats 0,0 as a point the annotators could not place, not as a position", () => {
    const [image] = parseMuctCsv([header, row("i000qc-fn", "0000", [15, 43])].join("\n"));
    expect(image.points[15]).toBeNull();
    expect(image.points[43]).toBeNull();
    expect(image.points[14]).not.toBeNull();
    const reference = referenceLandmarks(image);
    expect(reference["brow.lateral.l"]).toBeNull();
    expect(reference["alare.l"]).toBeNull();
    expect(reference["alare.r"]).toEqual({ x: 139, y: 278 });
    // An unavailable point shortens the line it belongs to; it never becomes a vertex at the origin.
    expect(referenceOutlines(image)["brow.peak.l"]).toHaveLength(3);
  });

  it("takes glasses from the attribute bits when the file name carries a digit instead of g or n", () => {
    const images = parseMuctCsv(
      [header, row("i001se-m2", "0002"), row("i003se-f3", "0000"), row("i201ve-m1", "0202")].join("\n"),
    );
    expect(images.map((image) => image.glasses)).toEqual([true, false, true]);
  });

  it("refuses a row that is not a MUCT row instead of guessing", () => {
    expect(() => parseMuctCsv([header, row("photo-17")].join("\n"))).toThrow(/not an image name/);
    expect(() => parseMuctCsv([header, `${row("i000qa-fn")},1,2`].join("\n"))).toThrow(/coordinates/);
  });

  it("gives photographs taken at the same instant the same key", () => {
    const [a, b, other] = parseMuctCsv([header, row("i000qa-fn"), row("i000qc-fn"), row("i000ra-fn")].join("\n"));
    expect(sessionKey(a)).toBe(sessionKey(b));
    expect(sessionKey(a)).not.toBe(sessionKey(other));
  });
});

describe("the correspondence between MUCT points and FaceLab landmarks", () => {
  const ids = new Set(LANDMARK_CATALOG.map((definition) => definition.id));

  it("names only landmarks that exist in the catalogue and that the detector maps", () => {
    for (const id of [...Object.keys(MUCT_TO_FACELAB), ...Object.keys(MUCT_OUTLINES)]) {
      expect(ids.has(id), id).toBe(true);
      expect(LANDMARK_CATALOG.find((definition) => definition.id === id)?.mesh, `${id} has mesh vertices`).toBeTruthy();
    }
  });

  it("uses every MUCT point at most once and stays inside the 76 points", () => {
    const used = Object.values(MUCT_TO_FACELAB).map((entry) => entry.point);
    expect(new Set(used).size).toBe(used.length);
    for (const index of [...used, ...Object.values(MUCT_OUTLINES).flat(), MUCT_PUPILS.left, MUCT_PUPILS.right]) {
      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThan(MUCT_POINTS);
    }
  });

  it("pairs every right landmark with a left one, so a mirrored photograph can be judged", () => {
    for (const id of Object.keys(MUCT_TO_FACELAB))
      expect(MUCT_TO_FACELAB[otherSide(id)], `${id} ↔ ${otherSide(id)}`).toBeDefined();
    for (const id of Object.keys(MUCT_OUTLINES))
      expect(MUCT_OUTLINES[otherSide(id)], `${id} ↔ ${otherSide(id)}`).toBeDefined();
    expect(otherSide("exocanthion.r")).toBe("exocanthion.l");
    expect(otherSide("pupil.l")).toBe("pupil.r");
    expect(otherSide("menton")).toBe("menton");
  });

  it("keeps the subject's right on the picture's left: MUCT's left-hand eye is `.r`", () => {
    // Points 27–31 are the eye on the left of the picture; in a frontal photograph that is the subject's right eye.
    expect(MUCT_TO_FACELAB["exocanthion.r"].point).toBe(27);
    expect(MUCT_TO_FACELAB["pupil.r"].point).toBe(MUCT_PUPILS.right);
    expect(MUCT_TO_FACELAB["pupil.l"].point).toBe(MUCT_PUPILS.left);
  });
});

describe("distances and summaries", () => {
  it("measures the distance to a line, not to its corner points", () => {
    const line = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ];
    expect(distanceToPolyline({ x: 5, y: 3 }, line)).toBeCloseTo(3);
    expect(distanceToPolyline({ x: 12, y: 5 }, line)).toBeCloseTo(2);
    expect(distanceToPolyline({ x: -3, y: -4 }, line)).toBeCloseTo(5); // beyond the end: to the end point
    expect(distanceToPolyline({ x: 3, y: 4 }, [{ x: 0, y: 0 }])).toBeCloseTo(5);
    expect(distanceToPolyline({ x: 1, y: 1 }, [])).toBeNull();
  });

  it("summarises with nearest-rank percentiles", () => {
    const values = [5, 1, 4, 2, 3, 10, 9, 8, 7, 6];
    expect(summarise(values)).toEqual({ n: 10, mean: 5.5, median: 5, p90: 9, p95: 10, max: 10 });
    expect(percentile([1, 2, 3], 0)).toBe(1);
    expect(summarise([])).toBeNull();
    expect(shareAbove(values, 8)).toBeCloseTo(0.2);
    expect(shareAbove([], 8)).toBeNull();
  });

  it("separates a constant offset from the scatter around it", () => {
    // Every point is displaced by (3, −4) exactly: all of the error is offset, none is scatter.
    const constant = biasAndScatter([
      { dx: 3, dy: -4 },
      { dx: 3, dy: -4 },
      { dx: 3, dy: -4 },
    ])!;
    expect(constant.bias).toBeCloseTo(5);
    expect(constant.scatter).toBeCloseTo(0);
    expect(constant.rms).toBeCloseTo(5);
    // Displacements that cancel: no offset, all scatter.
    const noise = biasAndScatter([
      { dx: 2, dy: 0 },
      { dx: -2, dy: 0 },
      { dx: 0, dy: 2 },
      { dx: 0, dy: -2 },
    ])!;
    expect(noise.bias).toBeCloseTo(0);
    expect(noise.scatter).toBeCloseTo(2);
    // The two parts add up in squares.
    const mixed = biasAndScatter([
      { dx: 4, dy: 1 },
      { dx: 2, dy: -1 },
      { dx: 3, dy: 3 },
    ])!;
    expect(mixed.bias ** 2 + mixed.scatter ** 2).toBeCloseTo(mixed.rms ** 2);
    expect(biasAndScatter([])).toBeNull();
  });
});

describe("what a change to the photograph does to the reference points", () => {
  const size = { width: 480, height: 640 };

  it("leaves a point where it is when the picture is only blurred, darkened, covered or re-compressed", () => {
    const geometry = transformGeometry(
      {
        blur: 3,
        brightness: 0.2,
        contrast: 0.5,
        jpeg: 0.1,
        cover: [{ x: 0, y: 0, width: 5, height: 5, colour: "#000" }],
      },
      size,
    );
    expect(geometry.map({ x: 100, y: 200 })).toEqual({ x: 100, y: 200 });
    expect(geometry.size).toEqual(size);
    expect(geometry.scale).toBe(1);
  });

  it("mirrors about the vertical centre line", () => {
    const geometry = transformGeometry({ mirror: true }, size);
    expect(geometry.map({ x: 100, y: 200 })).toEqual({ x: 380, y: 200 });
    expect(geometry.map(geometry.map({ x: 17, y: 5 }))).toEqual({ x: 17, y: 5 });
  });

  it("scales the points and the ruler together", () => {
    const geometry = transformGeometry({ scale: 0.25 }, size);
    expect(geometry.size).toEqual({ width: 120, height: 160 });
    expect(geometry.map({ x: 100, y: 200 })).toEqual({ x: 25, y: 50 });
    expect(geometry.scale).toBe(0.25);
  });

  it("moves the points with the picture into a larger frame, without resizing them", () => {
    const geometry = transformGeometry({ canvas: { width: 1920, height: 1080 } }, size);
    expect(geometry.size).toEqual({ width: 1920, height: 1080 });
    expect(geometry.map({ x: 0, y: 0 })).toEqual({ x: 720, y: 220 });
    expect(geometry.scale).toBe(1);
  });

  it("rotates clockwise about the centre and grows the frame to hold the picture", () => {
    const quarter = transformGeometry({ rotate: 90 }, size);
    expect(quarter.size).toEqual({ width: 640, height: 480 });
    // The top-left corner of an upright picture is the top-right corner once it lies on its side.
    const corner = quarter.map({ x: 0, y: 0 });
    expect(corner.x).toBeCloseTo(640);
    expect(corner.y).toBeCloseTo(0);
    const centre = transformGeometry({ rotate: 20 }, size);
    const middle = centre.map({ x: 240, y: 320 });
    expect(middle.x).toBeCloseTo(centre.size.width / 2);
    expect(middle.y).toBeCloseTo(centre.size.height / 2);
    // A rotation keeps distances.
    const a = centre.map({ x: 100, y: 100 });
    const b = centre.map({ x: 160, y: 180 });
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeCloseTo(100);
  });

  it("applies mirror, rotation, scale and frame in the order the page applies them", () => {
    const geometry = transformGeometry({ mirror: true, scale: 0.5, canvas: { width: 400, height: 400 } }, size);
    // mirror: (100, 200) → (380, 200); scale: (190, 100); frame offset: ((400 − 240) / 2, (400 − 320) / 2) = (80, 40)
    expect(geometry.map({ x: 100, y: 200 })).toEqual({ x: 270, y: 140 });
  });

  it("knows which reference points lie under a covering rectangle", () => {
    const boxes = [{ x: 10, y: 10, width: 20, height: 5, colour: "#000" }];
    expect(isCovered({ x: 15, y: 12 }, boxes)).toBe(true);
    expect(isCovered({ x: 15, y: 16 }, boxes)).toBe(false);
    expect(isCovered({ x: 15, y: 12 }, undefined)).toBe(false);
  });
});

describe("what the MUCT run leaves behind", () => {
  // The dataset's README: "DO NOT REPRODUCE the MUCT images in any publically available document";
  // eight named people may be shown "in academic papers", which this project is not. The run used to
  // write overlay pictures of those eight to the artifacts directory. It writes a report and figures
  // now, and this holds the source to that: a picture needs one of the things looked for here.
  const source = readFileSync(path.join(__dirname, "..", "e2e", "datasets", "muct.exp.ts"), "utf8");
  const code = source
    .split("\n")
    .filter((line) => !line.trim().startsWith("//") && !line.trim().startsWith("*") && !line.trim().startsWith("/*"))
    .join("\n");

  it("writes two files, both text: the report and the raw results", () => {
    const written = [...code.matchAll(/writeFileSync\(\s*path\.join\(OUT, ([^)]+)\)/g)].map((match) => match[1].trim());
    expect(written).toEqual(['"report.md"', '"results.json"']);
    expect(code.match(/writeFileSync\(/g)?.length).toBe(2);
  });

  it("draws no picture of a photograph: no overlay, no screenshot, no canvas export, no image file", () => {
    for (const forbidden of [/\.overlay\(/, /\.screenshot\(/, /toDataURL/, /toBlob/, /\.png\b/, /MAY_BE_SHOWN/])
      expect(code).not.toMatch(forbidden);
  });
});
