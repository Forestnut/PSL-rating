import { describe, expect, it } from "vitest";
import { SMOOTH_EDGE_SCORE, scoreValue, smoothScore, type ReferenceRange } from "../src/metrics/reference";

const band: ReferenceRange = { kind: "band", min: 0.8, max: 1.2, evidence: "heuristic" };
const smooth = (value: number, ref: ReferenceRange = band) => scoreValue(value, ref, { kind: "smooth" });

describe("smooth curve", () => {
  it("is 100 at the centre and SMOOTH_EDGE_SCORE at the edges", () => {
    expect(smooth(1)).toBe(100);
    expect(smooth(0.8)).toBeCloseTo(SMOOTH_EDGE_SCORE, 1);
    expect(smooth(1.2)).toBeCloseTo(SMOOTH_EDGE_SCORE, 1);
  });
  it("has no plateau: it strictly falls from the centre outwards", () => {
    const values = [1, 1.05, 1.1, 1.2, 1.25, 1.35, 1.6].map((v) => smooth(v));
    for (let i = 1; i < values.length; i++) expect(values[i]!).toBeLessThan(values[i - 1]!);
  });
  it("is symmetric around the centre", () => {
    expect(smooth(1.13)).toBeCloseTo(smooth(0.87), 6);
  });
  it("has no kink at the edge (slope on both sides agrees)", () => {
    const h = 1e-4;
    const sigma = 0.1;
    const slope = (a: number, b: number) =>
      (Math.log(smoothScore(b, band, sigma)) - Math.log(smoothScore(a, band, sigma))) / (b - a);
    const inside = slope(1.2 - 2 * h, 1.2 - h);
    const outside = slope(1.2 + h, 1.2 + 2 * h);
    expect(Math.abs(inside - outside)).toBeLessThan(0.05 * Math.abs(inside));
  });
  it("never rises above the plateau curve and stays within 0–100", () => {
    for (let v = 0; v <= 2; v += 0.05) {
      expect(smooth(v)).toBeLessThanOrEqual(scoreValue(v, band, { kind: "gaussian" }));
      expect(smooth(v)).toBeGreaterThanOrEqual(0);
    }
  });
  it("a target is best at the target", () => {
    const target: ReferenceRange = { kind: "target", target: 1.6, min: 1.5, max: 1.7, evidence: "heuristic" };
    expect(smooth(1.6, target)).toBe(100);
    expect(smooth(1.5, target)).toBeCloseTo(SMOOTH_EDGE_SCORE, 1);
  });
  it("one-sided references keep the plateau (no centre to aim at)", () => {
    const min: ReferenceRange = { kind: "minimum", min: 10, evidence: "heuristic" };
    expect(smooth(50, min)).toBe(100);
    expect(smooth(9, min)).toBeLessThan(100);
    expect(smooth(9, min)).toBe(scoreValue(9, min, { kind: "gaussian" }));
  });
  it("the plateau curve is unchanged", () => {
    expect(scoreValue(0.9, band, { kind: "gaussian" })).toBe(100);
  });
});
