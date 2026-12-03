"use client";

import * as React from "react";
import { Keyboard } from "lucide-react";
import { Modal } from "@/components/ui/Overlay";
import { Kbd } from "@/components/ui/Indicators";
import { EDITOR_COMMAND_SHORTCUTS, GLOBAL_SHORTCUTS, editorToolShortcuts } from "@/lib/shortcuts";
import { TOOLS } from "@/components/editor/tools";

/**
 * The shortcut list, opened with `?` anywhere or from the command palette.
 *
 * It is generated from `src/lib/shortcuts.ts`, the same module the editor's key handler reads, so the
 * two cannot drift apart.
 */
export const ShortcutSheet = ({ open, onClose }: { open: boolean; onClose: () => void }) => {
  const groups = [
    { title: "Anywhere", entries: GLOBAL_SHORTCUTS },
    { title: "Landmark editor — tools", entries: editorToolShortcuts(TOOLS) },
    { title: "Landmark editor — keys", entries: EDITOR_COMMAND_SHORTCUTS },
  ];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Keyboard shortcuts"
      size="lg"
      description="Everything below works without a mouse. Esc closes this list."
    >
      <div className="space-y-4" data-testid="shortcut-sheet">
        {groups.map((group) => (
          <div key={group.title}>
            <div className="micro-label mb-1.5">{group.title}</div>
            <div className="divide-y divide-line/60 rounded-md border border-line/70">
              {group.entries.map((shortcut) => (
                <div key={shortcut.label} className="flex items-start justify-between gap-3 px-2.5 py-1.5">
                  <span className="min-w-0 text-sm leading-snug text-muted">{shortcut.label}</span>
                  <span className="flex shrink-0 items-center gap-1">
                    {shortcut.keys.map((key) => (
                      <Kbd key={key}>{key}</Kbd>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ))}
        <p className="flex items-start gap-1.5 text-xs leading-relaxed text-faint">
          <Keyboard className="mt-0.5 h-3 w-3 shrink-0" />
          On a Mac, Ctrl means ⌘. Shortcuts do nothing while a text field has focus, so typing never moves a landmark.
        </p>
      </div>
    </Modal>
  );
};
