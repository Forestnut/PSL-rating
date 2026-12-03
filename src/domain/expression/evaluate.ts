/** Evaluator for compiled custom-metric formulas. Pure, and total on missing landmarks. */
import type { Point } from "../geometry";
import type { CompiledFormula, Node } from "./ast";
import { CONSTANTS, FUNCTION_BY_NAME, type RuntimeValue } from "./functions";

export type PointLookup = (landmarkId: string) => Point | null;

const evalNode = (node: Node, lookup: PointLookup): RuntimeValue | null => {
  switch (node.kind) {
    case "number":
      return { type: "number", value: node.value };
    case "identifier": {
      if (node.name in CONSTANTS) return { type: "number", value: CONSTANTS[node.name] };
      const p = lookup(node.name);
      return p ? { type: "point", value: p } : null;
    }
    case "unary": {
      const v = evalNode(node.operand, lookup);
      if (!v || v.type !== "number") return null;
      return { type: "number", value: node.operator === "-" ? -v.value : v.value };
    }
    case "binary": {
      const left = evalNode(node.left, lookup);
      if (!left) return null;
      const right = evalNode(node.right, lookup);
      if (!right) return null;
      if (left.type === "point" && right.type === "point") {
        if (node.operator === "+")
          return { type: "point", value: { x: left.value.x + right.value.x, y: left.value.y + right.value.y } };
        if (node.operator === "-")
          return { type: "point", value: { x: left.value.x - right.value.x, y: left.value.y - right.value.y } };
        return null;
      }
      const a = left.type === "boolean" ? (left.value ? 1 : 0) : left.type === "number" ? left.value : NaN;
      const b = right.type === "boolean" ? (right.value ? 1 : 0) : right.type === "number" ? right.value : NaN;
      if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
      switch (node.operator) {
        case "+":
          return { type: "number", value: a + b };
        case "-":
          return { type: "number", value: a - b };
        case "*":
          return { type: "number", value: a * b };
        case "/":
          return Math.abs(b) < 1e-12 ? null : { type: "number", value: a / b };
        case "%":
          return Math.abs(b) < 1e-12 ? null : { type: "number", value: a % b };
        case "^":
          return { type: "number", value: a ** b };
        case "<":
          return { type: "boolean", value: a < b };
        case ">":
          return { type: "boolean", value: a > b };
        case "<=":
          return { type: "boolean", value: a <= b };
        case ">=":
          return { type: "boolean", value: a >= b };
        case "==":
          return { type: "boolean", value: Math.abs(a - b) < 1e-9 };
        case "!=":
          return { type: "boolean", value: Math.abs(a - b) >= 1e-9 };
        default:
          return null;
      }
    }
    case "call": {
      const spec = FUNCTION_BY_NAME[node.name];
      if (!spec) return null;
      // `if` must short-circuit so that the unused branch may reference a missing landmark.
      if (node.name === "if") {
        const cond = evalNode(node.args[0], lookup);
        if (!cond) return null;
        const truthy = cond.type === "boolean" ? cond.value : cond.type === "number" ? cond.value !== 0 : true;
        return evalNode(truthy ? node.args[1] : node.args[2], lookup);
      }
      const args: RuntimeValue[] = [];
      for (const argNode of node.args) {
        const value = evalNode(argNode, lookup);
        if (!value) return null;
        args.push(value);
      }
      const result = spec.impl(args);
      if (result.type === "number" && !Number.isFinite(result.value)) return null;
      if (result.type === "point" && (!Number.isFinite(result.value.x) || !Number.isFinite(result.value.y)))
        return null;
      return result;
    }
    default:
      return null;
  }
};

/** Evaluate a compiled formula; returns null when a dependency is missing or a value is undefined. */
export const evaluateFormula = (formula: CompiledFormula, lookup: PointLookup): number | null => {
  const result = evalNode(formula.ast, lookup);
  if (!result || result.type !== "number" || !Number.isFinite(result.value)) return null;
  return result.value;
};

/** Which of the formula's landmarks are currently unavailable. */
export const missingDependencies = (formula: CompiledFormula, lookup: PointLookup): string[] =>
  formula.landmarkIds.filter((id) => !lookup(id));
