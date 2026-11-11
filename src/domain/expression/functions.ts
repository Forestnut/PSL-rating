/**
 * Built-in function library for custom metric expressions.
 *
 * Every function is pure, typed and has a fixed arity. There is no access to the host environment:
 * users compose these primitives, they never execute JavaScript.
 */
import { angleAt, distance, midpoint, projectPointOnLine, type Point, mirrorPoint, centroid } from "../geometry";
import type { ScalarType } from "./ast";

export type RuntimeValue =
  | { type: "number"; value: number }
  | { type: "point"; value: Point }
  | { type: "boolean"; value: boolean };

export interface FunctionSpec {
  name: string;
  args: ScalarType[];
  /** `...` suffix marks a variadic tail with a minimum arity. */
  variadic?: { type: ScalarType; min: number };
  returns: ScalarType;
  description: string;
  impl: (args: RuntimeValue[]) => RuntimeValue;
  example: string;
}

const n = (value: number): RuntimeValue => ({ type: "number", value: Number.isFinite(value) ? value : NaN });
const p = (value: Point): RuntimeValue => ({ type: "point", value });
const b = (value: boolean): RuntimeValue => ({ type: "boolean", value });

const num = (v: RuntimeValue): number => (v.type === "number" ? v.value : v.type === "boolean" ? (v.value ? 1 : 0) : NaN);
const pt = (v: RuntimeValue): Point => (v.type === "point" ? v.value : { x: NaN, y: NaN });

const vector = (a: Point, c: Point): Point => ({ x: c.x - a.x, y: c.y - a.y });

export const FUNCTIONS: FunctionSpec[] = [
  {
    name: "dist",
    args: ["point", "point"],
    returns: "number",
    description: "Euclidean distance between two landmarks, in pixels.",
    impl: ([a, c]) => n(distance(pt(a), pt(c))),
    example: "dist(zygion.l, zygion.r)",
  },
  {
    name: "dx",
    args: ["point", "point"],
    returns: "number",
    description: "Horizontal difference (b.x − a.x) in pixels.",
    impl: ([a, c]) => n(pt(c).x - pt(a).x),
    example: "dx(pupil.l, pupil.r)",
  },
  {
    name: "dy",
    args: ["point", "point"],
    returns: "number",
    description: "Vertical difference (b.y − a.y) in pixels.",
    impl: ([a, c]) => n(pt(c).y - pt(a).y),
    example: "dy(stomion, menton)",
  },
  {
    name: "angle",
    args: ["point", "point", "point"],
    returns: "number",
    description: "Interior angle at the second point, in degrees (0–180).",
    impl: ([a, v, c]) => n(angleAt(pt(a), pt(v), pt(c))),
    example: "angle(glabella, subnasale, pogonion)",
  },
  {
    name: "slope",
    args: ["point", "point"],
    returns: "number",
    description: "Slope of the line through two points, in degrees, normalised to (−90, 90].",
    impl: ([a, c]) => {
      const d = vector(pt(a), pt(c));
      let ang = (Math.atan2(d.y, d.x) * 180) / Math.PI;
      while (ang > 90) ang -= 180;
      while (ang <= -90) ang += 180;
      return n(ang);
    },
    example: "slope(chelion.l, chelion.r)",
  },
  {
    name: "mid",
    args: ["point", "point"],
    returns: "point",
    description: "Midpoint of two landmarks.",
    impl: ([a, c]) => p(midpoint(pt(a), pt(c))),
    example: "mid(exocanthion.l, endocanthion.l)",
  },
  {
    name: "centroid",
    args: [],
    variadic: { type: "point", min: 2 },
    returns: "point",
    description: "Centroid of two or more landmarks.",
    impl: (args) => p(centroid(args.map(pt)) ?? { x: NaN, y: NaN }),
    example: "centroid(exocanthion.l, exocanthion.r, chelion.l, chelion.r)",
  },
  {
    name: "lerp",
    args: ["point", "point", "number"],
    returns: "point",
    description: "Point a fraction t along the segment a→b (t may exceed 0–1).",
    impl: ([a, c, t]) => {
      const k = num(t);
      const pa = pt(a);
      const pc = pt(c);
      return p({ x: pa.x + (pc.x - pa.x) * k, y: pa.y + (pc.y - pa.y) * k });
    },
    example: "lerp(zygion.l, zygion.r, 0.5)",
  },
  {
    name: "project",
    args: ["point", "point", "point"],
    returns: "point",
    description: "Orthogonal projection of a point onto the infinite line a→b.",
    impl: ([x, a, c]) => p(projectPointOnLine(pt(x), { a: pt(a), b: pt(c) }).point),
    example: "project(pronasale, nasion, subnasale)",
  },
  {
    name: "perp",
    args: ["point", "point", "point"],
    returns: "number",
    description: "Perpendicular distance from a point to the line a→b.",
    impl: ([x, a, c]) => n(projectPointOnLine(pt(x), { a: pt(a), b: pt(c) }).distance),
    example: "perp(labrale.superius, pronasale, pogonion)",
  },
  {
    name: "reflect",
    args: ["point", "point", "point"],
    returns: "point",
    description: "Mirror a point across the axis a→b (used for symmetry formulas).",
    impl: ([x, a, c]) => p(mirrorPoint(pt(x), { a: pt(a), b: pt(c) })),
    example: "reflect(exocanthion.l, glabella, menton)",
  },
  {
    name: "x",
    args: ["point"],
    returns: "number",
    description: "X coordinate of a point, in pixels.",
    impl: ([a]) => n(pt(a).x),
    example: "x(menton)",
  },
  {
    name: "y",
    args: ["point"],
    returns: "number",
    description: "Y coordinate of a point, in pixels.",
    impl: ([a]) => n(pt(a).y),
    example: "y(menton)",
  },
  {
    name: "abs",
    args: ["number"],
    returns: "number",
    description: "Absolute value.",
    impl: ([v]) => n(Math.abs(num(v))),
    example: "abs(dx(menton, subnasale))",
  },
  {
    name: "sqrt",
    args: ["number"],
    returns: "number",
    description: "Square root. Negative inputs produce no value.",
    impl: ([v]) => n(Math.sqrt(num(v))),
    example: "sqrt(4)",
  },
  {
    name: "min",
    args: [],
    variadic: { type: "number", min: 1 },
    returns: "number",
    description: "Smallest of the arguments.",
    impl: (args) => n(Math.min(...args.map(num))),
    example: "min(dist(chelion.l, chelion.r), dist(alare.l, alare.r))",
  },
  {
    name: "max",
    args: [],
    variadic: { type: "number", min: 1 },
    returns: "number",
    description: "Largest of the arguments.",
    impl: (args) => n(Math.max(...args.map(num))),
    example: "max(1, 2)",
  },
  {
    name: "avg",
    args: [],
    variadic: { type: "number", min: 1 },
    returns: "number",
    description: "Arithmetic mean of the arguments.",
    impl: (args) => {
      const values = args.map(num);
      return n(values.reduce((a, c) => a + c, 0) / values.length);
    },
    example: "avg(dist(exocanthion.l, endocanthion.l), dist(exocanthion.r, endocanthion.r))",
  },
  {
    name: "ratio",
    args: ["number", "number"],
    returns: "number",
    description: "Division guarded against a zero denominator (returns no value instead of Infinity).",
    impl: ([a, c]) => {
      const denom = num(c);
      return n(Math.abs(denom) < 1e-9 ? NaN : num(a) / denom);
    },
    example: "ratio(dist(chelion.l, chelion.r), dist(alare.l, alare.r))",
  },
  {
    name: "round",
    args: ["number", "number"],
    returns: "number",
    description: "Round a value to a number of decimals.",
    impl: ([v, d]) => {
      const f = 10 ** Math.round(num(d));
      return n(Math.round(num(v) * f) / f);
    },
    example: "round(1.2345, 2)",
  },
  {
    name: "if",
    args: ["boolean", "number", "number"],
    returns: "number",
    description: "Conditional: evaluates to the second argument when the condition is true.",
    impl: ([cond, a, c]) => n(cond.type === "boolean" && cond.value ? num(a) : num(c)),
    example: "if(dist(alare.l, alare.r) > 0, 1, 0)",
  },
];

export const FUNCTION_BY_NAME: Readonly<Record<string, FunctionSpec>> = Object.freeze(
  Object.fromEntries(FUNCTIONS.map((f) => [f.name, f]))
);

export const CONSTANTS: Readonly<Record<string, number>> = Object.freeze({
  pi: Math.PI,
  e: Math.E,
});
