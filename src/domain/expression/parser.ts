/**
 * Tokenizer, Pratt-style parser and static type checker for custom metric formulas.
 *
 * The language is intentionally tiny: numbers, landmark identifiers, arithmetic, comparisons and a
 * fixed function library. Compilation happens in the browser and in tests; nothing is ever passed to
 * `eval` or `new Function`, so a malformed or hostile formula can only produce a compile error.
 */
import {
  prettyPrint,
  type BinaryOperator,
  type CompiledFormula,
  type FormulaError,
  type Node,
  type ScalarType,
} from "./ast";
import { CONSTANTS, FUNCTION_BY_NAME } from "./functions";

type TokenType = "number" | "identifier" | "operator" | "lparen" | "rparen" | "comma" | "eof";

interface Token {
  type: TokenType;
  value: string;
  position: number;
}

const OPERATORS = ["<=", ">=", "==", "!=", "<", ">", "+", "-", "*", "/", "%", "^"] as const;

const tokenize = (source: string): { tokens: Token[]; error?: FormulaError } => {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "(") {
      tokens.push({ type: "lparen", value: ch, position: i++ });
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "rparen", value: ch, position: i++ });
      continue;
    }
    if (ch === ",") {
      tokens.push({ type: "comma", value: ch, position: i++ });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(source[i + 1] ?? ""))) {
      const start = i;
      while (i < source.length && /[0-9]/.test(source[i])) i++;
      if (source[i] === ".") {
        i++;
        while (i < source.length && /[0-9]/.test(source[i])) i++;
      }
      if (source[i] === "e" || source[i] === "E") {
        const save = i;
        i++;
        if (source[i] === "+" || source[i] === "-") i++;
        if (/[0-9]/.test(source[i] ?? "")) {
          while (i < source.length && /[0-9]/.test(source[i])) i++;
        } else {
          i = save;
        }
      }
      tokens.push({ type: "number", value: source.slice(start, i), position: start });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      while (i < source.length && /[A-Za-z0-9_.]/.test(source[i])) i++;
      const value = source.slice(start, i);
      if (value.endsWith(".")) {
        return { tokens, error: { message: `Identifier "${value}" may not end with a dot`, position: start } };
      }
      tokens.push({ type: "identifier", value, position: start });
      continue;
    }
    const op = OPERATORS.find((o) => source.startsWith(o, i));
    if (op) {
      tokens.push({ type: "operator", value: op, position: i });
      i += op.length;
      continue;
    }
    return {
      tokens,
      error: {
        message: `Unexpected character "${ch}"`,
        position: i,
        hint: "Only numbers, landmark names, operators and function calls are allowed.",
      },
    };
  }
  tokens.push({ type: "eof", value: "", position: source.length });
  return { tokens };
};

const BINARY_PRECEDENCE: Record<string, number> = {
  "<": 1,
  ">": 1,
  "<=": 1,
  ">=": 1,
  "==": 1,
  "!=": 1,
  "+": 2,
  "-": 2,
  "*": 3,
  "/": 3,
  "%": 3,
  "^": 4,
};

class ParseFailure extends Error {
  constructor(readonly detail: FormulaError) {
    super(detail.message);
  }
}

const parseExpression = (tokens: Token[], pos: { i: number }, minPrecedence = 0): Node => {
  let left = parseUnary(tokens, pos);
  for (;;) {
    const token = tokens[pos.i];
    if (token.type !== "operator") break;
    const precedence = BINARY_PRECEDENCE[token.value];
    if (precedence === undefined || precedence < minPrecedence) break;
    pos.i++;
    const rightAssociative = token.value === "^";
    const right = parseExpression(tokens, pos, rightAssociative ? precedence : precedence + 1);
    left = { kind: "binary", operator: token.value as BinaryOperator, left, right };
  }
  return left;
};

const parseUnary = (tokens: Token[], pos: { i: number }): Node => {
  const token = tokens[pos.i];
  if (token.type === "operator" && (token.value === "-" || token.value === "+")) {
    pos.i++;
    return { kind: "unary", operator: token.value, operand: parseUnary(tokens, pos) };
  }
  return parsePrimary(tokens, pos);
};

const parsePrimary = (tokens: Token[], pos: { i: number }): Node => {
  const token = tokens[pos.i];
  if (token.type === "number") {
    pos.i++;
    const value = Number(token.value);
    if (!Number.isFinite(value))
      throw new ParseFailure({ message: `Invalid number "${token.value}"`, position: token.position });
    return { kind: "number", value };
  }
  if (token.type === "identifier") {
    pos.i++;
    if (tokens[pos.i]?.type === "lparen") {
      pos.i++;
      const args: Node[] = [];
      if (tokens[pos.i]?.type !== "rparen") {
        for (;;) {
          args.push(parseExpression(tokens, pos, 0));
          if (tokens[pos.i]?.type === "comma") {
            pos.i++;
            continue;
          }
          break;
        }
      }
      if (tokens[pos.i]?.type !== "rparen") {
        throw new ParseFailure({
          message: `Missing ")" after ${token.value}(…)`,
          position: tokens[pos.i]?.position ?? token.position,
        });
      }
      pos.i++;
      return { kind: "call", name: token.value, args };
    }
    return { kind: "identifier", name: token.value };
  }
  if (token.type === "lparen") {
    pos.i++;
    const inner = parseExpression(tokens, pos, 0);
    if (tokens[pos.i]?.type !== "rparen") {
      throw new ParseFailure({ message: 'Missing closing ")"', position: token.position });
    }
    pos.i++;
    return inner;
  }
  throw new ParseFailure({
    message: token.type === "eof" ? "Unexpected end of formula" : `Unexpected token "${token.value}"`,
    position: token.position,
  });
};

export interface CompileOptions {
  /** Known landmark ids. When omitted, identifier validation is skipped. */
  landmarks?: ReadonlySet<string>;
}

interface InferResult {
  type: ScalarType;
  landmarks: string[];
  functions: string[];
}

const infer = (node: Node, options: CompileOptions, acc: InferResult): ScalarType => {
  switch (node.kind) {
    case "number":
      return "number";
    case "identifier": {
      if (node.name in CONSTANTS) return "number";
      if (options.landmarks && !options.landmarks.has(node.name)) {
        throw new ParseFailure({
          message: `Unknown landmark "${node.name}"`,
          hint: "Use the exact landmark id, e.g. zygion.l or gonion.r, or add it in the Landmark Editor first.",
        });
      }
      acc.landmarks.push(node.name);
      return "point";
    }
    case "unary": {
      const t = infer(node.operand, options, acc);
      if (t !== "number")
        throw new ParseFailure({ message: `Unary "${node.operator}" expects a number, received ${t}` });
      return "number";
    }
    case "binary": {
      const lt = infer(node.left, options, acc);
      const rt = infer(node.right, options, acc);
      const isComparison = ["<", ">", "<=", ">=", "==", "!="].includes(node.operator);
      if (isComparison) {
        if (lt !== rt) throw new ParseFailure({ message: `Cannot compare ${lt} with ${rt}` });
        return "boolean";
      }
      // Point arithmetic: allow point - point and point + point, but not multiplication.
      if (lt === "point" || rt === "point") {
        if (lt !== "point" || rt !== "point") {
          throw new ParseFailure({
            message: `Cannot apply "${node.operator}" to a point and a number`,
            hint: "Use dx(), dy() or dist() to extract numbers from points.",
          });
        }
        if (node.operator !== "+" && node.operator !== "-") {
          throw new ParseFailure({ message: `Operator "${node.operator}" is not defined for points` });
        }
        return "point";
      }
      if (lt === "boolean" || rt === "boolean") {
        throw new ParseFailure({
          message: `Operator "${node.operator}" expects numbers, received boolean`,
          hint: "Comparisons produce 1/0 through if().",
        });
      }
      return "number";
    }
    case "call": {
      const spec = FUNCTION_BY_NAME[node.name];
      if (!spec) {
        throw new ParseFailure({
          message: `Unknown function "${node.name}"`,
          hint: `Available functions: ${Object.keys(FUNCTION_BY_NAME).sort().join(", ")}`,
        });
      }
      acc.functions.push(node.name);
      if (spec.variadic) {
        if (node.args.length < spec.variadic.min) {
          throw new ParseFailure({ message: `${node.name}() expects at least ${spec.variadic.min} arguments` });
        }
        node.args.forEach((arg, index) => {
          const t = infer(arg, options, acc);
          const expected = spec.args[index] ?? spec.variadic!.type;
          if (t !== expected) {
            throw new ParseFailure({
              message: `${node.name}() argument ${index + 1} expects ${expected}, received ${t}`,
            });
          }
        });
      } else {
        if (node.args.length !== spec.args.length) {
          throw new ParseFailure({
            message: `${node.name}() expects ${spec.args.length} arguments, received ${node.args.length}`,
          });
        }
        node.args.forEach((arg, index) => {
          const t = infer(arg, options, acc);
          const expected = spec.args[index];
          if (t !== expected) {
            throw new ParseFailure({
              message: `${node.name}() argument ${index + 1} expects ${expected}, received ${t}`,
              hint: `Example: ${spec.example}`,
            });
          }
        });
      }
      // `if` returns number regardless of branch types (already enforced as number by the spec).
      return spec.returns;
    }
    default:
      return "number";
  }
};

export const compileFormula = (
  source: string,
  options: CompileOptions = {},
): { ok: true; formula: CompiledFormula } | { ok: false; error: FormulaError } => {
  const trimmed = source.trim();
  if (!trimmed)
    return {
      ok: false,
      error: { message: "Formula is empty", hint: "Example: dist(zygion.l, zygion.r) / dist(trichion, menton)" },
    };
  if (trimmed.length > 400) return { ok: false, error: { message: "Formula is too long (max 400 characters)" } };

  const { tokens, error } = tokenize(trimmed);
  if (error) return { ok: false, error };

  try {
    const pos = { i: 0 };
    const ast = parseExpression(tokens, pos);
    if (tokens[pos.i].type !== "eof") {
      return {
        ok: false,
        error: { message: `Unexpected trailing input "${tokens[pos.i].value}"`, position: tokens[pos.i].position },
      };
    }
    const acc: InferResult = { type: "number", landmarks: [], functions: [] };
    const resultType = infer(ast, options, acc);
    if (resultType !== "number") {
      return {
        ok: false,
        error: {
          message: `The formula returns a ${resultType}, but a metric must return a number`,
          hint: "Wrap points in dx(), dy() or dist(); wrap comparisons in if().",
        },
      };
    }
    return {
      ok: true,
      formula: {
        source: trimmed,
        ast,
        landmarkIds: [...new Set(acc.landmarks)].sort(),
        functions: [...new Set(acc.functions)].sort(),
        resultType,
        pretty: prettyPrint(ast),
      },
    };
  } catch (err) {
    if (err instanceof ParseFailure) return { ok: false, error: err.detail };
    return { ok: false, error: { message: err instanceof Error ? err.message : "Could not parse formula" } };
  }
};
