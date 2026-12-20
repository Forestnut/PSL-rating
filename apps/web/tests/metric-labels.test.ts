import { describe, expect, it } from "vitest";
import { ALL_METRICS } from "@facelab/domain/metrics/registry";
import {
  METRIC_GROUP_LABELS_PL,
  METRIC_LABELS_PL,
  localizeMetricGroup,
  localizeMetricLabel,
  localizePillarLabel,
  localizeScoreBand,
} from "@/lib/metricLabels";

describe("Polish metric, group, pillar, and band localization", () => {
  it("provides a non-empty Polish label for every registered domain metric and group", () => {
    expect(ALL_METRICS.length).toBeGreaterThan(60);
    for (const metric of ALL_METRICS) {
      const label = METRIC_LABELS_PL[metric.id];
      expect(label, `Missing Polish label for metric ${metric.id}`).toBeDefined();
      expect(label?.trim().length, `Empty Polish label for metric ${metric.id}`).toBeGreaterThan(0);

      const groupLabel = METRIC_GROUP_LABELS_PL[metric.group];
      expect(groupLabel, `Missing Polish group label for "${metric.group}" (${metric.id})`).toBeDefined();
      expect(groupLabel?.trim().length, `Empty Polish group label for "${metric.group}"`).toBeGreaterThan(0);
    }
  });

  it("uses clean Polish copy for key headline metrics and keeps English fallback intact", () => {
    expect(localizeMetricLabel("harmony.thirds.balance", "Thirds balance", "pl")).toBe("Równowaga tercji twarzy");
    expect(localizeMetricLabel("harmony.lowerThirdProportion", "Lower third: lip / chin split", "pl")).toBe(
      "Dolna tercja: proporcja warg do brody",
    );
    expect(localizeMetricLabel("angularity.jawTaper", "Jaw taper", "pl")).toBe("Zwężenie żuchwy");
    expect(localizeMetricLabel("dimorphism.jawTaper", "Jaw taper", "pl")).toBe("Zwężenie żuchwy");

    expect(localizeMetricLabel("harmony.thirds.balance", "Thirds balance", "en")).toBe("Thirds balance");
    expect(localizeMetricGroup("Facial thirds", "en")).toBe("Facial thirds");
    expect(localizeMetricGroup("Facial thirds", "pl")).toBe("Tercje twarzy");

    expect(localizePillarLabel("harmony.front.balance", "Front harmony", "pl")).toBe("Harmonia przodu");
    expect(localizePillarLabel("Jawline", "Jawline", "pl")).toBe("Linia żuchwy");
    expect(localizePillarLabel("harmony.front.balance", "Front harmony", "en")).toBe("Front harmony");

    expect(localizeScoreBand("optimal", "pl")).toBe("W normie");
    expect(localizeScoreBand("near", "pl")).toBe("Blisko normy");
    expect(localizeScoreBand("off", "pl")).toBe("Poza normą");
    expect(localizeScoreBand("far", "pl")).toBe("Wyraźne odchylenie");
    expect(localizeScoreBand("optimal", "en")).toBe("Within reference");
  });
});
