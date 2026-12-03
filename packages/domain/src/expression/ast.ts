/** Typed AST for the custom-metric expression language. */
export type ScalarType = "number" | "point" | "boolean";

export type BinaryOperator = "+" | "-" | "*" | "/" | "%" | "^" | "<" | ">" | "<=" | ">=" | "==" | "!=";

export type Node =
  | { kind: "number"; value: number }
  | { kind: "identifier"; name: string }
  | { kind: "unary"; operator: "-" | "+"; operand: Node }
  | { kind: "binary"; operator: BinaryOperator; left: Node; right: Node }
  | { kind: "call"; name: string; args: Node[] };

export interface FormulaError {
  message: string;
  position?: number;
  hint?: string;
}

export interface CompiledFormula {
  source: string;
  ast: Node;
  /** Landmark ids the formula reads. Used for dependency graphs and missing-data messages. */
  landmarkIds: string[];
  /** Functions used, for documentation and diagnostics. */
  functions: string[];
  resultType: ScalarType;
  /** Normalised formula with consistent spacing, shown in the UI. */
  pretty: string;
}

export const prettyPrint = (node: Node): string => {
  switch (node.kind) {
    case "number":
      return String(node.value);
    case "identifier":
      return node.name;
    case "unary":
      return `${node.operator}${prettyPrint(node.operand)}`;
    case "binary":
      return `(${prettyPrint(node.left)} ${node.operator} ${prettyPrint(node.right)})`;
    case "call":
      return `${node.name}(${node.args.map(prettyPrint).join(", ")})`;
  }
};
