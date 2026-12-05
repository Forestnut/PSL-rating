import { describe, expect, it } from "vitest";
import { focusOf, frameFor, needsAttention } from "../src/components/results/model";
import type { MetricOverlay } from "@facelab/domain/metrics/overlay";
import type { MetricResult } from "@facelab/domain/metrics/types";

const overlay = (primitives: MetricOverlay["primitives"], focus?: MetricOverlay["focus"]): MetricOverlay => ({
  primitives,
  focus,
});

describe("results screen framing", () => {
  it("frames the points a metric draws, not the lines that run to the edge of the picture", () => {
    const focus = focusOf(
      overlay([
        { kind: "point", at: { x: 300, y: 400 } },
        { kind: "segment", from: { x: 300, y: 400 }, to: { x: 500, y: 400 } },
        { kind: "line", through: { a: { x: 0, y: 410 }, b: { x: 800, y: 410 } } },
      ]),
      800,
      1000,
    );
    expect(focus.center).toEqual({ x: 400, y: 405 });
  });

  it("uses the focus a metric declares", () => {
    const declared = { center: { x: 10, y: 20 }, radius: 5 };
    expect(focusOf(overlay([], declared), 800, 1000)).toBe(declared);
  });

  it("looks at the whole picture when there is nothing to draw", () => {
    expect(focusOf(null, 800, 1000).center).toEqual({ x: 400, y: 500 });
    expect(frameFor(focusOf(null, 800, 1000), 800, 1000).scale).toBe(1);
  });

  it("never zooms past the edge of the photograph", () => {
    for (const [x, y] of [
      [20, 20],
      [780, 980],
      [400, 500],
    ]) {
      const frame = frameFor({ center: { x, y }, radius: 40 }, 800, 1000);
      expect(frame.scale).toBeLessThanOrEqual(2.1);
      expect(frame.x).toBeLessThanOrEqual(0);
      expect(frame.x).toBeGreaterThanOrEqual(1 - frame.scale);
      expect(frame.y).toBeLessThanOrEqual(0);
      expect(frame.y).toBeGreaterThanOrEqual(1 - frame.scale);
    }
  });

  it("calls a score under 70 a measurement that needs attention", () => {
    const at = (score: number | null) => needsAttention({ score } as MetricResult);
    expect([at(69), at(70), at(null)]).toEqual([true, false, false]);
  });
});
