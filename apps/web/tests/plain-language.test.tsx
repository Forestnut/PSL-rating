/** The default Settings and Library views carry no developer vocabulary (docs/plan-final.md, P4a). */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import * as React from "react";
import { MemoryRouter } from "react-router";
import SettingsPage from "../src/pages/Settings";
import LibraryPage from "../src/pages/Library";

const FORBIDDEN = [
  /\benv\b/i,
  /FACELAB_/,
  /base url/i,
  /\btoken/i,
  /landmark id/i,
  /expression (language|syntax)/i,
  /formula/i,
];

const text = (node: React.ReactElement) =>
  renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

describe("plain-language defaults", () => {
  it.each([
    ["Settings", <SettingsPage key="s" />],
    ["Library", <LibraryPage key="l" />],
  ])("%s shows nothing technical before Advanced is opened", (_name, page) => {
    const rendered = text(page);
    for (const pattern of FORBIDDEN) expect(rendered).not.toMatch(pattern);
  });
});
