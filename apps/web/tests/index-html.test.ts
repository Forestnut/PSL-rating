import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

describe("index.html", () => {
  it("lets a person pinch-zoom (WCAG 1.4.4)", () => {
    const viewport = html.match(/<meta name="viewport" content="([^"]*)"/)?.[1] ?? "";
    expect(viewport).toContain("width=device-width");
    expect(viewport).not.toMatch(/maximum-scale|user-scalable\s*=\s*(no|0)/);
  });

  it("has an icon, a manifest and a link preview", () => {
    for (const needle of [
      'rel="icon"',
      'rel="apple-touch-icon"',
      'rel="manifest"',
      'property="og:title"',
      'property="og:image"',
      'name="twitter:card"',
    ]) {
      expect(html).toContain(needle);
    }
  });

  it("points at files that exist", () => {
    for (const file of [
      "favicon.svg",
      "icon-192.png",
      "apple-touch-icon.png",
      "og-image.png",
      "manifest.webmanifest",
    ]) {
      expect(() => readFileSync(new URL(`../public/${file}`, import.meta.url))).not.toThrow();
    }
  });
});
