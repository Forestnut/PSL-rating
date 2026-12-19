import { describe, expect, it } from "vitest";
import {
  computeLondonDiagnostics,
  formatLondonSummaryMarkdown,
  pearson,
  spearman,
} from "../e2e/datasets/londonDiagnostics";

describe("londonDiagnostics", () => {
  it("computes Pearson and Spearman safely and returns null for tiny or constant vectors", () => {
    expect(pearson([1, 2], [1, 2])).toBeNull();
    expect(pearson([5, 5, 5, 5], [1, 2, 3, 4])).toBeNull();
    expect(pearson([1, 2, 3, 4], [2, 4, 6, 8])).toBeCloseTo(1, 10);
    expect(pearson([1, 2, 3, 4], [8, 6, 4, 2])).toBeCloseTo(-1, 10);
    expect(spearman([1, 2, 3, 4, 5], [10, 12, 100, 101, 500])).toBeCloseTo(1, 10);
    expect(spearman([1, 1, 1], [1, 2, 3])).toBeNull();
  });

  it("ranks strongest positive and negative metric correlations and formats summary markdown", () => {
    const header = ["sex", "rating_mean", "engine_overall", "region.jaw", "score.good", "score.bad", "score.sparse"];
    const rows: (string | number | null)[][] = [];
    for (let i = 0; i < 12; i++) {
      const sex = i < 6 ? "male" : "female";
      rows.push([
        sex,
        i + 1,
        50 + i * 2,
        60 + i * 1.5,
        10 + i * 3,
        90 - i * 4,
        i < 5 ? i : null, // sparse < minMetricN=10
      ]);
    }
    const report = computeLondonDiagnostics(header, rows, { minMetricN: 10, limit: 3 });
    expect(report.n).toBe(12);
    expect(report.pearsonR).toBeCloseTo(1, 10);
    expect(report.spearmanRho).toBeCloseTo(1, 10);
    expect(report.topCorrelations[0]?.column).toBe("region.jaw");
    expect(report.bottomCorrelations[0]?.column).toBe("score.bad");
    expect(report.topCorrelations.some((c) => c.column === "score.sparse")).toBe(false);

    const md = formatLondonSummaryMarkdown(report, {
      faces: 12,
      skipped: 0,
      delegate: "CPU",
      cropRefined: 3,
      mirrorFused: 11,
    });
    expect(md).toContain("3 crop-refined, 11 mirror-TTA fused");
    expect(md).toContain("## Strongest positive correlations");
    expect(md).toContain("## Weakest / negative correlations");
    expect(md).toContain("score.bad");
  });
});
