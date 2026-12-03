/**
 * The notice a tab shows while a change made in it is not stored because another tab changed or
 * deleted the same analysis: what it says and which choices it offers.
 *
 * Rendered on the server, like `render.test.tsx` — there is no DOM in the unit suite. Clicking
 * through a choice, the confirmation step included, is exercised in a browser
 * (`e2e/synthetic/two-tabs.e2e.ts`); what a choice then does to storage, in `two-tabs.test.ts`.
 */
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import * as React from "react";
import {
  SaveConflictList,
  conflictExplanation,
  conflictHeadline,
  conflictOptions,
} from "../src/components/layout/SaveConflictNotice";
import type { SaveConflict } from "../src/store/analysis";
import { formatDate } from "../src/lib/utils";

const MINE = Date.UTC(2026, 10, 12, 14, 3, 7);
const THEIRS = Date.UTC(2026, 10, 12, 14, 2, 41);
const when = (timestamp: number) => formatDate(timestamp, { dateStyle: "medium", timeStyle: "medium" });

const changed: SaveConflict = {
  id: "analysis-1",
  name: "Front study",
  mineUpdatedAt: MINE,
  stored: { name: "Front study (renamed there)", updatedAt: THEIRS },
  source: "write",
  detectedAt: MINE + 500,
};
const deleted: SaveConflict = { ...changed, id: "analysis-2", name: "Profile study", stored: null, source: "storage" };
const recovered: SaveConflict = { ...changed, id: "analysis-3", name: "Old session", source: "recovery" };

const resolve = async () => undefined;
const render = (conflicts: SaveConflict[]) =>
  renderToString(<SaveConflictList conflicts={conflicts} onResolve={resolve} />);
/** The opening tags of the buttons in `html`, in order. */
const buttons = (html: string): string[] => html.match(/<button[^>]*>/g) ?? [];
const attribute = (tag: string, name: string): string | null => tag.match(new RegExp(`${name}="([^"]*)"`))?.[1] ?? null;
/** Text as a reader gets it: tags and React's text separators removed, entities decoded. */
const text = (html: string): string =>
  html
    .replace(/<!--.*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

describe("save conflict notice", () => {
  it("renders nothing while there is no conflict", () => {
    expect(render([])).toBe("");
  });

  it("says what happened to a changed analysis, when, and that nothing was overwritten", () => {
    const html = render([changed]);
    expect(html).toContain('role="alert"');
    expect(html).toContain('data-testid="save-conflict"');
    expect(html).toContain('data-analysis-id="analysis-1"');
    expect(html).toContain('data-kind="changed"');
    expect(html).toContain('data-source="write"');
    const shown = text(html);
    expect(shown).toContain("“Front study” was changed in another tab");
    expect(shown).toContain(`Your change from ${when(MINE)} is not saved.`);
    expect(shown).toContain(`The stored version is from ${when(THEIRS)}.`);
    expect(shown).toContain("Neither has been overwritten");
  });

  it("offers three choices for a changed analysis, each with its consequence, and none of them preselected", () => {
    const tags = buttons(render([changed]));
    expect(tags.map((tag) => attribute(tag, "data-choice"))).toEqual(["keep-both", "take-theirs", "keep-mine"]);
    expect(text(render([changed]))).toMatch(/Keep both\s+Use the other version\s+Overwrite with mine/);
    // The consequence is on every button before it is pressed.
    expect(attribute(tags[0], "title")).toContain("“Front study (my version)”");
    expect(attribute(tags[1], "title")).toContain("cannot be brought back");
    expect(attribute(tags[2], "title")).toContain("What the other tab saved cannot be brought back");
    // No confirmation is showing, and nothing is disabled or in progress.
    expect(render([changed])).not.toContain("data-confirm");
    expect(tags.every((tag) => !/\sdisabled(=|\s|>)/.test(tag))).toBe(true);
  });

  it("asks once more before either choice that discards a version — and not before the one that keeps both", () => {
    const options = conflictOptions(changed);
    expect(options.map((option) => [option.choice, option.confirm ?? null])).toEqual([
      ["keep-both", null],
      ["take-theirs", "Drop my change"],
      ["keep-mine", "Overwrite"],
    ]);
    for (const option of options) expect(option.effect.length).toBeGreaterThan(20);
  });

  it("offers no copy of a deleted analysis, and says that restoring it does not bring its photographs back", () => {
    const html = render([deleted]);
    expect(html).toContain('data-kind="deleted"');
    const shown = text(html);
    expect(shown).toContain("“Profile study” was deleted in another tab");
    expect(shown).toContain("nothing has been written back");
    expect(buttons(html).map((tag) => attribute(tag, "data-choice"))).toEqual(["take-theirs", "keep-mine"]);

    const options = conflictOptions(deleted);
    expect(options.map((option) => [option.label, option.confirm])).toEqual([
      ["Discard my change", "Discard"],
      ["Restore my version", "Restore"],
    ]);
    expect(options[1].effect).toContain("photographs were deleted with it and are not restored");
  });

  it("words a change found in the journal at start-up as found, not as made just now", () => {
    expect(conflictHeadline(recovered)).toBe(
      "An unsaved change to “Old session” was found, and the analysis has been changed since",
    );
    expect(conflictExplanation(recovered)).toContain("never reached storage before its page closed");
    expect(conflictExplanation(recovered)).toContain(when(THEIRS));
    expect(render([recovered])).toContain('data-source="recovery"');
    // Same three choices as for a change made in this session.
    expect(conflictOptions(recovered).map((option) => option.choice)).toEqual([
      "keep-both",
      "take-theirs",
      "keep-mine",
    ]);
  });

  it("shows one row per analysis", () => {
    const html = render([changed, deleted, recovered]);
    expect(html.match(/data-testid="save-conflict"/g)).toHaveLength(3);
    expect(html.match(/data-testid="save-conflicts"/g)).toHaveLength(1);
    expect(buttons(html)).toHaveLength(8);
  });

  it("shows a name as text, whatever it contains", () => {
    const html = render([{ ...changed, name: '<img src=x onerror="alert(1)">' }]);
    expect(html).not.toContain("<img");
    expect(text(html)).toContain("was changed in another tab");
  });
});
