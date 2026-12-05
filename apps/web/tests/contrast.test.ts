/**
 * WCAG AA for the text colours the app actually uses.
 *
 * The palette lives in `src/styles/globals.css` as RGB triplets. This test reads those numbers from the
 * stylesheet (so it cannot drift from what ships), computes contrast the WCAG way, and fails if a
 * text colour falls under 4.5:1 on any surface it is used on. It also guards the two things that
 * used to break AA: alpha on a text colour, and `opacity` on a disabled control.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(path.resolve(__dirname, "../src/styles/globals.css"), "utf8");

let activeTheme: string | null = null;
const themeCss = () => {
  if (!activeTheme) return css;
  const start = css.indexOf(`:root[data-theme="${activeTheme}"]`);
  if (start < 0) throw new Error(`theme ${activeTheme} not found`);
  return css.slice(start, css.indexOf("}", start));
};

const token = (name: string): [number, number, number] => {
  const match = themeCss().match(new RegExp(`--${name}:\\s*(\\d+)\\s+(\\d+)\\s+(\\d+);`));
  if (!match) throw new Error(`token --${name} not found in globals.css`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
};

const channel = (value: number) => {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

const luminance = ([r, g, b]: [number, number, number]) =>
  0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

const contrast = (a: [number, number, number], b: [number, number, number]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const AA = 4.5;
const surfaces = ["canvas", "panel", "raised"] as const;
const textColors = ["ink", "muted", "faint", "accent", "measured", "manual", "ai", "good", "warn", "bad"] as const;

describe("WCAG AA for text", () => {
  it.each(textColors)("text-%s is readable on every surface it can sit on", (name) => {
    const fg = token(name);
    for (const surface of surfaces) {
      const ratio = contrast(fg, token(surface));
      expect(ratio, `${name} on ${surface} is ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA);
    }
  });

  it("keeps the three text levels distinguishable from each other", () => {
    const ink = luminance(token("ink"));
    const muted = luminance(token("muted"));
    const faint = luminance(token("faint"));
    expect(ink).toBeGreaterThan(muted);
    expect(muted).toBeGreaterThan(faint);
  });

  it("does not fade a text colour with alpha — that is what took faint under AA", () => {
    // `text-faint/80` measured ~2.7:1. Alpha is still allowed on borders and backgrounds, which carry
    // no meaning on their own.
    const offenders: string[] = [];
    const walk = (dir: string) => {
      const files = readdirSync(dir, { withFileTypes: true });
      for (const entry of files) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.tsx?$/.test(entry.name)) {
          const text = readFileSync(full, "utf8");
          const match = text.match(/text-(faint|muted)\/\d+/);
          if (match) offenders.push(`${path.relative(path.resolve(__dirname, ".."), full)}: ${match[0]}`);
        }
      }
    };
    walk(path.resolve(__dirname, "../src"));
    expect(offenders).toEqual([]);
  });

  it("does not dim a disabled control with opacity", () => {
    // 50 % of a label is ~2.6:1 — the state where the label matters most.
    expect(css).not.toMatch(/opacity:\s*0?\.\d/);
    const button = readFileSync(path.resolve(__dirname, "../src/components/ui/Button.tsx"), "utf8");
    expect(button).not.toMatch(/disabled:opacity/);
  });

  it("defines a focus ring that is visible against the canvas", () => {
    const focus = css.match(/outline:\s*2px solid rgb\(var\(--accent\)[^)]*\)/);
    expect(focus).not.toBeNull();
    // The ring colour against the surface behind it.
    expect(contrast(token("accent"), token("canvas"))).toBeGreaterThanOrEqual(3);
  });
});

describe.each(["light", "warm"])("WCAG AA for text in the %s theme", (theme) => {
  it.each(textColors)("text-%s is readable on every surface", (name) => {
    activeTheme = theme;
    try {
      const fg = token(name);
      for (const surface of surfaces) {
        const ratio = contrast(fg, token(surface));
        expect(ratio, `${theme}: ${name} on ${surface} is ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA);
      }
    } finally {
      activeTheme = null;
    }
  });
});

describe.each([null, "light", "warm"])("glass surfaces keep text readable (%s theme)", (theme) => {
  const num = (name: string) => {
    const match = themeCss().match(new RegExp(`--${name}:\\s*([\\d.]+);`));
    if (!match) throw new Error(`token --${name} not found`);
    return Number(match[1]);
  };
  const blend = (
    top: [number, number, number],
    bottom: [number, number, number],
    alpha: number,
  ): [number, number, number] =>
    [0, 1, 2].map((i) => top[i]! * alpha + bottom[i]! * (1 - alpha)) as [number, number, number];

  it.each(textColors)("text-%s on a translucent panel over the worst wash", (name) => {
    activeTheme = theme;
    try {
      const alpha = num("glass-alpha");
      for (const wash of ["wash-1", "wash-2", "wash-3"]) {
        // The overlay palette uses the strong variant (+0.18), the plain one is the weaker case.
        const surface = blend(token("panel"), token(wash), alpha);
        const ratio = contrast(token(name), surface);
        expect(
          ratio,
          `${theme ?? "dark"}: ${name} on glass over ${wash} is ${ratio.toFixed(2)}:1`,
        ).toBeGreaterThanOrEqual(AA);
      }
    } finally {
      activeTheme = null;
    }
  });
});
