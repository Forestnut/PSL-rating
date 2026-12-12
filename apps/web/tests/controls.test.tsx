/** Pickers are drawn by our own components (plan P0): no raw file input or select outside Controls. */
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import * as React from "react";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { FileInput, Select } from "../src/components/ui/Controls";

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : path.endsWith(".tsx") ? [path] : [];
  });

describe("styled controls", () => {
  it("has no raw file input or select outside Controls.tsx", () => {
    const offenders = walk(join(__dirname, "../src"))
      .filter((path) => !path.endsWith("components/ui/Controls.tsx"))
      .filter((path) => /<select[\s>]|type="file"/.test(readFileSync(path, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("FileInput shows a button, keeps accept and multiple, and hides the native input", () => {
    const html = renderToString(<FileInput accept="image/png" multiple label="Choose photo" onFiles={() => {}} />);
    expect(html).toContain("Choose photo");
    expect(html).toContain('accept="image/png"');
    expect(html).toContain("multiple");
    expect(html).toContain('class="hidden"');
  });

  it("FileInput shows the chosen name and an error", () => {
    const html = renderToString(<FileInput fileName="me.jpg" error="Too big" onFiles={() => {}} />);
    expect(html).toContain("me.jpg");
    expect(html).toContain('role="alert"');
  });

  it("FileInput 'hidden' renders only the input", () => {
    const html = renderToString(<FileInput variant="hidden" onFiles={() => {}} />);
    expect(html).not.toContain("<button");
  });

  it("Select keeps a native select, draws an SVG chevron and is 44 px on touch", () => {
    const html = renderToString(
      <Select aria-label="Sort" defaultValue="a">
        <option value="a">A</option>
      </Select>,
    );
    expect(html).toContain("<select");
    expect(html).toContain("<svg");
    expect(html).not.toContain("▼");
    expect(html).toContain("pointer:coarse)]:h-11");
  });
});
