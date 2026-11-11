import { describe, expect, it } from "vitest";
import { compileFormula } from "../src/domain/expression/parser";
import { evaluateFormula } from "../src/domain/expression/evaluate";
import type { Point } from "../src/domain/geometry";

const landmarks: Record<string, Point> = {
  "zygion.l": { x: 100, y: 0 },
  "zygion.r": { x: 0, y: 0 },
  trichion: { x: 50, y: 0 },
  menton: { x: 50, y: 100 },
};

const lookup = (id: string) => landmarks[id] ?? null;
const compile = (source: string, set = true) =>
  compileFormula(source, set ? { landmarks: new Set(Object.keys(landmarks)) } : {});

describe("compiler", () => {
  it("compiles a landmark ratio", () => {
    const result = compile("dist(zygion.l, zygion.r) / dist(trichion, menton)");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(evaluateFormula(result.formula, lookup)).toBeCloseTo(1);
    expect(result.formula.landmarkIds).toEqual(["menton", "trichion", "zygion.l", "zygion.r"]);
  });

  it("respects operator precedence", () => {
    const result = compile("1 + 2 * 3");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(evaluateFormula(result.formula, lookup)).toBe(7);
  });

  it("evaluates powers and unary minus", () => {
    const result = compile("2 ^ 3 ^ 2 - -1");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(evaluateFormula(result.formula, lookup)).toBe(513);
  });

  it("supports comparisons through if()", () => {
    const result = compile("if(dist(zygion.l, zygion.r) > 50, 1, 0)");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(evaluateFormula(result.formula, lookup)).toBe(1);
  });

  it("short-circuits if() so the unused branch cannot break evaluation", () => {
    const result = compile("if(1 > 0, 5, dist(unknown.landmark, trichion))", false);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(evaluateFormula(result.formula, lookup)).toBe(5);
  });

  it("accepts functions with variadic arguments", () => {
    const result = compile("avg(dist(zygion.l, zygion.r), dist(trichion, menton))");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(evaluateFormula(result.formula, lookup)).toBeCloseTo(100);
  });

  it("supports point construction and projection", () => {
    const result = compile("dy(project(menton, trichion, zygion.l), menton)");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(evaluateFormula(result.formula, lookup)).toBeCloseTo(100);
  });
});

describe("validation", () => {
  it("rejects unknown landmarks", () => {
    const result = compile("dist(zygion.l, nosuchpoint)");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain("Unknown landmark");
  });

  it("rejects unknown functions", () => {
    const result = compile("explode(1, 2)");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain("Unknown function");
  });

  it("rejects type mismatches", () => {
    const result = compile("dist(zygion.l, zygion.r) * trichion");
    expect(result.ok).toBe(false);
  });

  it("rejects a non-numeric result", () => {
    const result = compile("mid(zygion.l, zygion.r)");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toMatch(/must return a number/);
  });

  it("rejects wrong arity", () => {
    expect(compile("dist(zygion.l)").ok).toBe(false);
    expect(compile("sqrt(1, 2)").ok).toBe(false);
  });

  it("rejects unbalanced parentheses", () => {
    expect(compile("dist(zygion.l, zygion.r").ok).toBe(false);
    expect(compile("(1 + 2").ok).toBe(false);
  });

  it("rejects arbitrary JavaScript", () => {
    const attempts = [
      "fetch('https://example.com')",
      "globalThis",
      "process.exit(1)",
      "(() => 1)()",
      "zygion; zygion",
    ];
    for (const attempt of attempts) {
      expect(compile(attempt).ok, attempt).toBe(false);
    }
  });

  it("rejects empty formulas", () => {
    expect(compile("   ").ok).toBe(false);
  });
});

describe("runtime safety", () => {
  it("returns null when a landmark is missing", () => {
    const result = compile("dist(zygion.l, zygion.r)", false);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(evaluateFormula(result.formula, () => null)).toBeNull();
  });

  it("returns null instead of Infinity for division by zero", () => {
    const result = compile("dist(zygion.l, zygion.r) / 0");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(evaluateFormula(result.formula, lookup)).toBeNull();
  });

  it("returns null for a square root of a negative number", () => {
    const result = compile("sqrt(-4)");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(evaluateFormula(result.formula, lookup)).toBeNull();
  });
});
