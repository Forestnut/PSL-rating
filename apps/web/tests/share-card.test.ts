import { describe, expect, it } from "vitest";
import { escapeXml, shareCardSvg } from "@/lib/shareCard";
import type { ScoreReport } from "@facelab/domain/scoring/types";

const report = (over: Partial<ScoreReport> = {}): ScoreReport =>
  ({
    scale: { min: 0, max: 10, decimals: 2, label: "PSL" },
    display: 6.5,
    tier: "High",
    partial: false,
    pillars: [
      { id: "a", label: "Front <harmony>", score: 80, weight: 1 },
      { id: "b", label: "Symmetry", score: 92, weight: 1 },
      { id: "c", label: "Unscored", score: null, weight: 1 },
    ],
    ...over,
  }) as unknown as ScoreReport;

describe("share card", () => {
  it("holds numbers and words, never a photograph", () => {
    const svg = shareCardSvg(report(), { name: "Jakub" });
    expect(svg).not.toMatch(/<image|href=|data:image/i);
    expect(svg).toContain("6.50");
  });
  it("leaves the name out unless asked", () => {
    expect(shareCardSvg(report())).not.toContain("Jakub");
    expect(shareCardSvg(report(), { name: "Jakub" })).toContain("Jakub");
  });
  it("escapes text, orders pillars strongest first and skips unscored ones", () => {
    const svg = shareCardSvg(report());
    expect(svg).toContain("Front &lt;harmony&gt;");
    expect(svg).not.toContain("Unscored");
    expect(svg.indexOf("Symmetry")).toBeLessThan(svg.indexOf("Front"));
    expect(escapeXml(`<a href="x">&'`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&apos;");
  });
  it("draws a card for a result without a score", () => {
    const svg = shareCardSvg(report({ display: null, tier: "Incomplete", pillars: [] }));
    expect(svg).toContain("—");
  });
});
