import type { Config } from "tailwindcss";

/**
 * Design system tokens. Colors are semantic, not decorative: each provenance and status
 * channel has a fixed hue so users can distinguish measured / manual / AI data at a glance.
 */
const config: Config = {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      // `coarse:` — the primary pointer is a finger. Used where a control has to be laid out
      // differently to be hit, not merely made taller (that is done once, in globals.css).
      screens: { coarse: { raw: "(pointer: coarse)" } },
      colors: {
        canvas: "rgb(var(--canvas) / <alpha-value>)",
        panel: "rgb(var(--panel) / <alpha-value>)",
        raised: "rgb(var(--raised) / <alpha-value>)",
        ink: "rgb(var(--ink) / <alpha-value>)",
        muted: "rgb(var(--muted) / <alpha-value>)",
        faint: "rgb(var(--faint) / <alpha-value>)",
        line: "rgb(var(--line) / <alpha-value>)",
        accent: "rgb(var(--accent) / <alpha-value>)",
        measured: "rgb(var(--measured) / <alpha-value>)",
        manual: "rgb(var(--manual) / <alpha-value>)",
        ai: "rgb(var(--ai) / <alpha-value>)",
        good: "rgb(var(--good) / <alpha-value>)",
        warn: "rgb(var(--warn) / <alpha-value>)",
        bad: "rgb(var(--bad) / <alpha-value>)",
      },
      fontFamily: {
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      /**
       * One type scale. Before this the UI used seventeen ad-hoc `text-[Npx]` sizes; the utilities
       * below map each of those buckets to the same pixel value, so call sites read as a scale
       * (`text-3xs` … `text-lg`) while the rendered size is the size each one had when the scale was introduced; raised one step (below) because the dense screens were hard to read.
       */
      fontSize: {
        "3xs": ["9px", { lineHeight: "1.15" }],
        "2xs": ["10px", { lineHeight: "1.25" }],
        xs: ["11px", { lineHeight: "1.35" }],
        sm: ["12px", { lineHeight: "1.45" }],
        base: ["13px", { lineHeight: "1.5" }],
        md: ["14px", { lineHeight: "1.55" }],
        lg: ["19px", { lineHeight: "1.3" }],
        section: ["17px", { lineHeight: "1.35" }],
        // Display sizes: a page title, a headline figure, and the two largest numbers the app shows.
        xl: ["22px", { lineHeight: "1.25" }],
        "2xl": ["26px", { lineHeight: "1.2" }],
        "3xl": ["30px", { lineHeight: "1.15" }],
        "4xl": ["34px", { lineHeight: "1.1" }],
      },
      borderRadius: { card: "0.75rem" },
      boxShadow: {
        panel: "var(--shadow-panel)",
        pop: "var(--shadow-pop)",
      },
      keyframes: {
        "fade-in": { from: { opacity: "0", transform: "translateY(4px)" }, to: { opacity: "1", transform: "none" } },
        "slide-in": { from: { opacity: "0", transform: "translateX(12px)" }, to: { opacity: "1", transform: "none" } },
        sweep: { "0%": { transform: "translateX(-100%)" }, "100%": { transform: "translateX(100%)" } },
      },
      animation: {
        "fade-in": "fade-in 180ms ease-out both",
        "slide-in": "slide-in 220ms cubic-bezier(0.2,0.8,0.2,1) both",
        sweep: "sweep 1.6s ease-in-out infinite",
      },
    },
  },
  plugins: [],
};
export default config;
