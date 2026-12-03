/** Editor tool registry. Adding a tool is a matter of adding one entry plus its evaluation branch. */
import type { MeasurementKind } from "@facelab/domain/analysis/types";

export type ToolId =
  | "select"
  | "add"
  | "delete"
  | "distance"
  | "angle"
  | "ratio"
  | "line"
  | "parallel"
  | "perpendicular"
  | "midpoint"
  | "symmetry";

export interface ToolDef {
  id: ToolId;
  label: string;
  short: string;
  group: "edit" | "measure";
  measurementKind?: MeasurementKind;
  /** Landmark picks needed in total. */
  picks: number;
  hint: string;
  hotkey?: string;
}

export const TOOLS: readonly ToolDef[] = [
  {
    id: "select",
    label: "Select & move",
    short: "Select",
    group: "edit",
    picks: 0,
    hint: "Drag landmarks to correct their position. Drag the background to pan. Arrow keys nudge the selected point.",
    hotkey: "V",
  },
  {
    id: "add",
    label: "Add custom landmark",
    short: "Add point",
    group: "edit",
    picks: 0,
    hint: "Click anywhere on the image to place a new custom landmark. Give it a name and it becomes available to custom metrics.",
    hotkey: "A",
  },
  {
    id: "delete",
    label: "Delete landmark",
    short: "Delete point",
    group: "edit",
    picks: 0,
    hint: "Click a custom landmark to remove it. Detected landmarks can be deleted too — they will show as missing.",
    hotkey: "X",
  },
  {
    id: "distance",
    label: "Distance",
    short: "Distance",
    group: "measure",
    measurementKind: "distance",
    picks: 2,
    hint: "Pick two landmarks to measure the distance between them.",
    hotkey: "1",
  },
  {
    id: "angle",
    label: "Angle",
    short: "Angle",
    group: "measure",
    measurementKind: "angle",
    picks: 3,
    hint: "Pick three landmarks; the angle is measured at the second one.",
    hotkey: "2",
  },
  {
    id: "ratio",
    label: "Ratio",
    short: "Ratio",
    group: "measure",
    measurementKind: "ratio",
    picks: 4,
    hint: "Pick a numerator pair, then a denominator pair.",
    hotkey: "3",
  },
  {
    id: "line",
    label: "Reference line",
    short: "Line",
    group: "measure",
    measurementKind: "line",
    picks: 2,
    hint: "Pick two landmarks to create a named reference line.",
    hotkey: "4",
  },
  {
    id: "parallel",
    label: "Parallel check",
    short: "Parallel",
    group: "measure",
    measurementKind: "parallel",
    picks: 4,
    hint: "Pick two landmarks for each line; the result is the angle between them.",
    hotkey: "5",
  },
  {
    id: "perpendicular",
    label: "Perpendicular check",
    short: "Perpendicular",
    group: "measure",
    measurementKind: "perpendicular",
    picks: 4,
    hint: "Pick two landmarks per line; the result is the deviation from 90°.",
    hotkey: "6",
  },
  {
    id: "midpoint",
    label: "Midpoint",
    short: "Midpoint",
    group: "measure",
    measurementKind: "midpoint",
    picks: 2,
    hint: "Pick two landmarks to construct and display their midpoint.",
    hotkey: "7",
  },
  {
    id: "symmetry",
    label: "Symmetry offset",
    short: "Symmetry",
    group: "measure",
    measurementKind: "symmetry",
    picks: 2,
    hint: "Pick a homologous left/right pair to measure how far it deviates from the estimated midline.",
    hotkey: "8",
  },
];

export const TOOL_BY_ID: Readonly<Record<ToolId, ToolDef>> = Object.freeze(
  Object.fromEntries(TOOLS.map((tool) => [tool.id, tool])) as Record<ToolId, ToolDef>,
);

export const EDIT_TOOLS = TOOLS.filter((t) => t.group === "edit");
export const MEASURE_TOOLS = TOOLS.filter((t) => t.group === "measure");
