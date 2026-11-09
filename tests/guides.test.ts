import { describe, expect, it } from "vitest";
import { GUIDE_BY_ID, GUIDES, buildGuides, guidesForView } from "../src/domain/analysis/guides";
import { evaluateMeasurement, measurementOverlay } from "../src/domain/analysis/measurements";
import type { Measurement, MeasurementKind } from "../src/domain/analysis/types";
import type { OverlayPrimitive } from "../src/domain/metrics/overlay";
import { frontResolver, sideResolver } from "./fixtures";

const frontContext = () => ({ resolver: frontResolver(), width: 1000, height: 1200 });
const sideContext = () => ({ resolver: sideResolver(), width: 1000, height: 1200 });

const labelTexts = (primitives: readonly OverlayPrimitive[]): string[] =>
  primitives.flatMap((primitive) => (primitive.kind === "label" ? [primitive.text] : []));

const segmentLabels = (primitives: readonly OverlayPrimitive[]): string[] =>
  primitives.flatMap((primitive) =>
    primitive.kind === "segment" && primitive.label ? [primitive.label] : []
  );

describe("facial thirds guide", () => {
  it("recovers equal thirds on the synthetic face", () => {
    const result = GUIDE_BY_ID.thirds.build(frontContext());
    expect(result.missing).toEqual([]);
    expect(result.primitives.filter((p) => p.kind === "segment").length).toBe(4);
    expect(labelTexts(result.primitives)).toEqual(expect.arrayContaining(["33.3%"]));
    expect(result.caption).toContain("33.3 / 33.3 / 33.3");
    expect(result.caption).toContain("max deviation");
    expect(result.values.map((value) => value.label)).toEqual([
      "Upper third",
      "Middle third",
      "Lower third",
      "Deviation",
    ]);
  });

  it("names the missing landmark instead of drawing a partial construction", () => {
    const result = GUIDE_BY_ID.thirds.build({
      resolver: frontResolver(["trichion", "glabella", "subnasale"]),
      width: 1000,
      height: 1200,
    });
    expect(result.primitives).toEqual([]);
    expect(result.missing).toEqual(["menton"]);
    expect(result.caption).toBeNull();
  });
});

describe("facial fifths guide", () => {
  it("divides bizygomatic width into five equal bands", () => {
    const result = GUIDE_BY_ID.fifths.build(frontContext());
    // Four internal boundary rules plus the intercanthal comparison rule.
    expect(result.primitives.filter((p) => p.kind === "segment").length).toBe(5);
    expect(labelTexts(result.primitives)).toEqual(expect.arrayContaining(["1/5", "2/5", "3/5", "4/5"]));
    expect(result.caption).toContain("96");
    expect(result.values).toEqual(
      expect.arrayContaining([{ label: "One fifth", value: "96 px" }])
    );
  });

  it("compares the measured intercanthal span with the canonical fifth", () => {
    const result = GUIDE_BY_ID.fifths.build(frontContext());
    // Fixture: ICD 110 px over bizygomatic 480 px = 22.9 %.
    expect(result.caption).toContain("22.9%");
    expect(result.values.map((value) => value.label)).toContain("Intercanthal span");
  });

  it("refuses to build without zygion", () => {
    const result = GUIDE_BY_ID.fifths.build({
      resolver: frontResolver(["trichion", "glabella", "subnasale", "menton"]),
      width: 1000,
      height: 1200,
    });
    expect(result.missing).toEqual(["zygion.l", "zygion.r"]);
    expect(result.primitives).toEqual([]);
  });
});

describe("symmetry axis guide", () => {
  it("shows a zero mean asymmetry on a perfectly symmetric fixture", () => {
    const result = GUIDE_BY_ID.midline.build(frontContext());
    expect(result.primitives.some((p) => p.kind === "line")).toBe(true);
    expect(result.caption).toContain("0.00%");
    expect(result.values[0]).toEqual({
      label: "Mean asymmetry",
      value: "0.00%",
      hint: "mean |dL + dR| / 2 ÷ face width",
    });
  });

  it("detects an injected asymmetry and labels the pair", () => {
    const set = frontResolver().set;
    set.points["gonion.l"] = { ...set.points["gonion.l"], x: 700 };
    const resolver = new (frontResolver().constructor as typeof import("../src/domain/landmarks/resolver").LandmarkResolver)(
      set,
      { width: 1000, height: 1200 }
    );
    const result = GUIDE_BY_ID.midline.build({ resolver, width: 1000, height: 1200 });
    expect(segmentLabels(result.primitives).some((label) => label.endsWith("%"))).toBe(true);
    expect(result.caption).not.toContain("0.00%");
  });
});

describe("interpupillary line guide", () => {
  it("reports a level eye line with IPD and face-width share", () => {
    const result = GUIDE_BY_ID.eyeLine.build(frontContext());
    const lineLabels = result.primitives.flatMap((primitive) =>
      primitive.kind === "line" && primitive.label ? [primitive.label] : []
    );
    expect(lineLabels).toEqual(expect.arrayContaining(["level"]));
    expect(segmentLabels(result.primitives)[0]).toContain("220 px");
    expect(result.values).toEqual(
      expect.arrayContaining([
        { label: "Interpupillary distance", value: "220 px" },
        { label: "Tilt", value: "0.0°" },
      ])
    );
  });
});

describe("profile planes guide", () => {
  it("draws Frankfurt, facial and mandibular planes with their angles", () => {
    const result = GUIDE_BY_ID.profilePlanes.build(sideContext());
    expect(result.missing).toEqual([]);
    const lines = result.primitives.filter((p) => p.kind === "line");
    expect(lines.length).toBe(3);
    expect(result.values.map((value) => value.label)).toEqual(
      expect.arrayContaining(["Facial plane to FH", "Mandibular plane"])
    );
    expect(result.primitives.some((p) => p.kind === "arc")).toBe(true);
    expect(result.caption).toContain("mandibular plane");
  });

  it("does not appear on front views", () => {
    expect(guidesForView("front").map((guide) => guide.id)).not.toContain("profilePlanes");
    expect(buildGuides(["thirds", "profilePlanes"], frontContext()).map((item) => item.id)).toEqual(["thirds"]);
  });
});

describe("annotation placement", () => {
  it("keeps guide labels and drawn segments inside the image frame", () => {
    for (const guide of GUIDES) {
      const context = guide.views.includes("side") ? sideContext() : frontContext();
      const result = guide.build(context);
      for (const primitive of result.primitives) {
        if (primitive.kind === "label" || primitive.kind === "point") {
          expect(primitive.at.x, `${guide.id} label x`).toBeGreaterThanOrEqual(0);
          expect(primitive.at.x, `${guide.id} label x`).toBeLessThanOrEqual(1000);
          expect(primitive.at.y, `${guide.id} label y`).toBeGreaterThanOrEqual(0);
          expect(primitive.at.y, `${guide.id} label y`).toBeLessThanOrEqual(1200);
        }
        if (primitive.kind === "segment") {
          for (const point of [primitive.from, primitive.to]) {
            expect(point.x, `${guide.id} segment x`).toBeGreaterThanOrEqual(0);
            expect(point.x, `${guide.id} segment x`).toBeLessThanOrEqual(1000);
            expect(point.y, `${guide.id} segment y`).toBeGreaterThanOrEqual(0);
            expect(point.y, `${guide.id} segment y`).toBeLessThanOrEqual(1200);
          }
        }
      }
    }
  });

  it("labels the symmetry axis at the frame edge instead of on the face", () => {
    const result = GUIDE_BY_ID.midline.build(frontContext());
    const axisLabel = result.primitives.find(
      (primitive) => primitive.kind === "label" && primitive.text === "symmetry axis"
    );
    expect(axisLabel).toBeDefined();
    if (axisLabel && axisLabel.kind === "label") {
      expect(axisLabel.at.y).toBeLessThan(1200 * 0.2);
    }
  });
});

describe("guide determinism", () => {
  it("returns identical primitives for identical input", () => {
    for (const guide of GUIDES) {
      const context = guide.views.includes("side") ? sideContext() : frontContext();
      const first = guide.build(context);
      const second = guide.build(context);
      expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    }
  });
});

describe("annotated measurement overlays", () => {
  const makeMeasurement = (kind: MeasurementKind, landmarkIds: string[], secondaryIds?: string[]): Measurement => ({
    id: "m-test",
    name: "Test measurement",
    kind,
    landmarkIds,
    secondaryIds,
    view: "front",
    visible: true,
    createdAt: 1,
    updatedAt: 1,
  });

  const overlayFor = (measurement: Measurement, resolver = frontResolver()) =>
    measurementOverlay(evaluateMeasurement(measurement, resolver));

  it("labels a distance with its value", () => {
    const primitives = overlayFor(makeMeasurement("distance", ["pupil.l", "pupil.r"]));
    expect(primitives[0]).toMatchObject({ kind: "segment", label: "220.0 px", arrow: "both" });
  });

  it("draws an arc for an angle measurement", () => {
    const primitives = overlayFor(makeMeasurement("angle", ["exocanthion.l", "pupil.l", "endocanthion.l"]));
    const arc = primitives.find((primitive) => primitive.kind === "arc");
    expect(arc).toBeDefined();
    expect((arc as OverlayPrimitive & { label: string }).label).toMatch(/°$/);
  });

  it("uses a single chip for a reference line so labels cannot overlap", () => {
    const primitives = overlayFor(makeMeasurement("line", ["glabella", "menton"]));
    const chipPrimitives = primitives.filter((primitive) => primitive.kind === "label");
    expect(chipPrimitives).toEqual([]);
    const line = primitives.find((primitive) => primitive.kind === "line");
    expect(line).toMatchObject({ label: expect.stringContaining("Test measurement") });
  });

  it("labels the numerator of a ratio and keeps the denominator muted", () => {
    const primitives = overlayFor(
      makeMeasurement("ratio", ["endocanthion.l", "endocanthion.r"], ["pupil.l", "pupil.r"])
    );
    const segments = primitives.filter((primitive) => primitive.kind === "segment");
    expect(segments.length).toBe(2);
    expect(segments[0]).toMatchObject({ label: "0.500" });
    expect(segments[1]).toMatchObject({ tone: "muted", dashed: true });
  });

  it("marks the constructed midpoint", () => {
    const primitives = overlayFor(makeMeasurement("midpoint", ["endocanthion.l", "endocanthion.r"]));
    expect(primitives.some((primitive) => primitive.kind === "point")).toBe(true);
    expect(labelTexts(primitives)).toContain("Test measurement");
  });

  it("returns no geometry when landmarks are missing", () => {
    const resolver = frontResolver(["endocanthion.l"]);
    expect(overlayFor(makeMeasurement("distance", ["endocanthion.l", "endocanthion.r"]), resolver)).toEqual([]);
  });
});
