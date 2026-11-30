/**
 * The keyboard map, in one place.
 *
 * The editor's handler reads `TOOLS` for tool keys; this module describes that set for the help
 * sheet and adds the keys that are not tools (nudge, centre, undo, cancel). `tests/shortcuts.test.tsx`
 * holds the tool entries and `TOOLS` together in both directions, so the list cannot promise a key
 * that is not bound, nor omit one that is.
 */
export interface Shortcut {
  keys: string[];
  label: string;
  where: "global" | "editor";
  /**
   * `tool`: a key that selects an editor tool (must exist in `TOOLS`).
   * `command`: a key the editor handles itself (nudge, centre, undo, cancel, tool-agnostic).
   */
  kind: "tool" | "command";
}

export const GLOBAL_SHORTCUTS: Shortcut[] = [
  { keys: ["Ctrl", "K"], label: "Open the command palette", where: "global", kind: "command" },
  { keys: ["?"], label: "Show this list", where: "global", kind: "command" },
];

/** Tool keys, one row each: a range would claim binds it does not prove. */
export const editorToolShortcuts = (
  tools: readonly { id: string; label: string; hotkey?: string }[]
): Shortcut[] =>
  tools
    .filter((tool) => tool.hotkey)
    .map((tool) => ({
      keys: [tool.hotkey as string],
      label: tool.label,
      where: "editor" as const,
      kind: "tool" as const,
    }));

export const EDITOR_COMMAND_SHORTCUTS: Shortcut[] = [
  { keys: ["←", "→", "↑", "↓"], label: "Nudge the selected landmark by one pixel", where: "editor", kind: "command" },
  { keys: ["Shift", "arrows"], label: "Nudge the selected landmark by ten pixels", where: "editor", kind: "command" },
  { keys: ["F"], label: "Centre the view on the selected landmark", where: "editor", kind: "command" },
  { keys: ["Ctrl", "Z"], label: "Undo", where: "editor", kind: "command" },
  { keys: ["Ctrl", "Shift", "Z"], label: "Redo", where: "editor", kind: "command" },
  { keys: ["Esc"], label: "Cancel the current tool, picks or guided placement", where: "editor", kind: "command" },
];
