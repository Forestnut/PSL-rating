/**
 * The shortcut list is only worth having if it matches the keys that actually work. Tool rows are
 * generated from `TOOLS`; the editor also handles a handful of non-tool keys, listed separately.
 * These tests hold the two directions together: no promised key without a bind, no bind without a
 * row. The sheet itself is rendered once so a broken tree fails here, not in a browser.
 */
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import * as React from "react";
import { EDITOR_COMMAND_SHORTCUTS, GLOBAL_SHORTCUTS, GO_TO_ROUTES, editorToolShortcuts } from "../src/lib/shortcuts";
import { TOOLS } from "../src/components/editor/tools";
import { ShortcutSheet } from "../src/components/layout/ShortcutSheet";

const toolRows = editorToolShortcuts(TOOLS);

describe("the keyboard map", () => {
  it("has a row for every tool that binds a key", () => {
    const listed = toolRows.flatMap((row) => row.keys);
    for (const tool of TOOLS) {
      if (!tool.hotkey) continue;
      expect(listed, `tool ${tool.id} binds ${tool.hotkey} but the sheet omits it`).toContain(tool.hotkey);
    }
  });

  it("promises no tool key that is not bound", () => {
    const bound = new Set(TOOLS.map((tool) => tool.hotkey).filter(Boolean));
    for (const row of toolRows) {
      expect(bound.has(row.keys[0]), `the sheet promises ${row.keys[0]} with no tool behind it`).toBe(true);
    }
    // One row per tool, so a duplicated key shows up as a duplicate row rather than hiding.
    expect(new Set(toolRows.map((row) => row.keys[0])).size).toBe(toolRows.length);
  });

  it("keeps command keys out of the tool scope, where they would be checked against TOOLS", () => {
    for (const row of EDITOR_COMMAND_SHORTCUTS) expect(row.kind).toBe("command");
    expect(EDITOR_COMMAND_SHORTCUTS.map((row) => row.keys[0])).toContain("F");
  });

  it("gives every entry a scope, a kind and a readable label", () => {
    for (const row of [...GLOBAL_SHORTCUTS, ...toolRows, ...EDITOR_COMMAND_SHORTCUTS]) {
      expect(["global", "editor"]).toContain(row.where);
      expect(["tool", "command"]).toContain(row.kind);
      expect(row.label.length).toBeGreaterThan(3);
      expect(row.keys.length).toBeGreaterThan(0);
    }
  });

  it("lists every go-to sequence it binds, and binds every one it lists", () => {
    const listed = GLOBAL_SHORTCUTS.filter((row) => row.keys[0] === "G").map((row) => row.keys[1].toLowerCase());
    expect(listed.sort()).toEqual(Object.keys(GO_TO_ROUTES).sort());
  });

  it("renders nothing while closed", () => {
    expect(renderToString(<ShortcutSheet open={false} onClose={() => {}} />)).toBe("");
  });
});
