/**
 * Invariance of measurement values.
 *
 * The editor's viewport is a display transform: zoom and pan never touch landmark coordinates, so a
 * measurement cannot depend on them. The strongest way to pin that without a browser is to show that
 * the value is invariant under a *coordinate* transform (uniform scale + translation) that is exactly
 * what a viewport does, and that the scale-sensitive units behave as documented.
 */
import { describe, expect, it } from "vitest";
import { LandmarkResolver } from "../src/domain/landmarks/resolver";
import { evaluateMeasurement, measurementOverlay } from "../src/domain/analysis/measurements";
import type { Measurement, MeasurementKind } from "../src/domain/analysis/types";
import { frontSet } from "./fixtures";

const measurement = (kind: MeasurementKind, landmarkIds: string[], extra: Partial<Measurement> = {}): Measurement => ({
  id: `m-${kind}`,
  name: kind,
  kind,
  landmarkIds,
  view: "front",
  visible: true,
  createdAt: 0,
  updatedAt: 0,
  ...extra,
});

/** Uniform scale + translation, i.e. what "zoom and pan the picture" means for coordinates. */
const transformedResolver = (scale: number, dx: number, dy: number) => {
  const set = frontSet();
  const points = Object.fromEntries(
    Object.entries(set.points).map(([id, point]) => [
      id,
      { ...point, x: point.x * scale + dx, y: point.y * scale + dy },
    ]),
  );
  return new LandmarkResolver({ ...set, points }, { width: 1000 * scale, height: 1200 * scale });
};

describe("measurement invariance", () => {
  const base = new LandmarkResolver(frontSet(), { width: 1000, height: 1200 });
  const zoomed = transformedResolver(3.7, 240, -130);

  it("keeps angles identical under scaling and translation", () => {
    const angle = measurement("angle", ["exocanthion.l", "nasion", "exocanthion.r"]);
    const before = evaluateMeasurement(angle, base);
    const after = evaluateMeasurement(angle, zoomed);
    expect(before.value).not.toBeNull();
    expect(after.value).toBeCloseTo(before.value!, 9);
    expect(after.formatted).toBe(before.formatted);
  });

  it("keeps ratios identical under scaling and translation", () => {
    const ratio = measurement("ratio", ["endocanthion.l", "endocanthion.r"], {
      secondaryIds: ["exocanthion.l", "exocanthion.r"],
    });
    const before = evaluateMeasurement(ratio, base);
    const after = evaluateMeasurement(ratio, zoomed);
    expect(before.value).toBeCloseTo(after.value!, 9);
  });

  it("scales pixel distances exactly, which is why px values are never presented as absolute units", () => {
    const distance = measurement("distance", ["nasion", "menton"]);
    const before = evaluateMeasurement(distance, base);
    const after = evaluateMeasurement(distance, zoomed);
    expect(after.value! / before.value!).toBeCloseTo(3.7, 6);
    expect(before.unit).toBe("px");
  });

  it("produces identical overlay geometry for identical coordinates (deterministic)", () => {
    const distance = measurement("distance", ["nasion", "menton"]);
    const first = measurementOverlay(evaluateMeasurement(distance, base));
    const second = measurementOverlay(evaluateMeasurement(distance, base));
    expect(second).toEqual(first);
  });
});

describe("angle construction", () => {
  const resolver = new LandmarkResolver(frontSet(), { width: 1000, height: 1200 });

  it("draws an arc at the vertex with both endpoints on the rays", () => {
    const angle = measurement("angle", ["exocanthion.l", "nasion", "exocanthion.r"]);
    const result = evaluateMeasurement(angle, resolver);
    const arc = measurementOverlay(result).find((primitive) => primitive.kind === "arc");
    expect(arc).toBeTruthy();
    if (arc?.kind !== "arc") throw new Error("expected an arc");

    expect(arc.vertex).toEqual({ x: 500, y: 460 });
    // The renderer derives the radius from the shorter side, so both endpoints are equidistant from
    // the vertex — this is the property that makes the drawn arc represent the drawn angle.
    const r1 = Math.hypot(arc.from.x - arc.vertex.x, arc.from.y - arc.vertex.y);
    const r2 = Math.hypot(arc.to.x - arc.vertex.x, arc.to.y - arc.vertex.y);
    expect(r1 / r2).toBeCloseTo(1, 6);
    expect(arc.label).toBe(result.formatted);
  });

  it("reports the interior (minor) angle, never the reflex one", () => {
    // Deliberately obtuse: exocanthion.l → menton as vertex → exocanthion.r would be > 90°.
    const angle = measurement("angle", ["exocanthion.l", "menton", "exocanthion.r"]);
    const result = evaluateMeasurement(angle, resolver);
    expect(result.value).toBeGreaterThan(0);
    expect(result.value).toBeLessThanOrEqual(180);
  });

  it("emits one chip per construction, so labels cannot overlap each other", () => {
    const kinds: MeasurementKind[] = ["distance", "angle", "ratio", "midpoint", "symmetry", "line"];
    for (const kind of kinds) {
      const ids =
        kind === "angle"
          ? ["exocanthion.l", "nasion", "exocanthion.r"]
          : kind === "ratio"
            ? ["endocanthion.l", "endocanthion.r"]
            : ["nasion", "menton"];
      const result = evaluateMeasurement(
        measurement(kind, ids, kind === "ratio" ? { secondaryIds: ["exocanthion.l", "exocanthion.r"] } : {}),
        resolver,
      );
      const labelled = measurementOverlay(result).filter(
        (primitive) => "label" in primitive && primitive.label !== undefined,
      );
      expect(labelled.length).toBeLessThanOrEqual(1);
      expect(labelled.length).toBeGreaterThanOrEqual(kind === "midpoint" || kind === "symmetry" ? 0 : 1);
    }
  });
});

describe("missing inputs", () => {
  const resolver = new LandmarkResolver(frontSet(["nasion"]), { width: 1000, height: 1200 });

  it("never fabricates a value or a point for a missing landmark", () => {
    const distance = measurement("distance", ["nasion", "menton"]);
    const result = evaluateMeasurement(distance, resolver);
    expect(result.value).toBeNull();
    expect(result.unit).toBe("none");
    expect(result.formatted).toBe("—");
    expect(result.error).toContain("menton");
    expect(result.points).toHaveLength(1);
    expect(measurementOverlay(result)).toEqual([]);
  });

  it("reports every missing id, not just the first", () => {
    const angle = measurement("angle", ["exocanthion.l", "nasion", "menton"]);
    const result = evaluateMeasurement(angle, resolver);
    expect(result.error).toContain("exocanthion.l");
    expect(result.error).toContain("menton");
    expect(result.error).not.toContain("nasion");
  });
});
