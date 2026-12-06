import { describe, expect, it } from "vitest";
import { frontResolver, sideResolver } from "@facelab/domain/testing/fixtures";
import { KEY_PROFILE_METRICS, overviewFor } from "@/components/results/model";
import { METRIC_COLLECTIONS } from "@facelab/domain/metrics/registry";

describe("the profile overview on the results stage", () => {
  it("draws the key profile constructions together, all quiet", () => {
    const overview = overviewFor("side", sideResolver());
    expect(overview).not.toBeNull();
    expect(overview!.primitives.length).toBeGreaterThan(8);
    expect(overview!.primitives.every((primitive) => primitive.kind === "label" || primitive.tone === "muted")).toBe(
      true,
    );
  });

  it("exists for the profile only, and not without a resolver", () => {
    expect(overviewFor("front", frontResolver())).toBeNull();
    expect(overviewFor("angularity", sideResolver())).toBeNull();
    expect(overviewFor("side", undefined)).toBeNull();
  });

  it("names only metrics that exist, and the ones the product promises for a profile", () => {
    const side = new Set([...METRIC_COLLECTIONS["harmony.side"].metricIds, ...METRIC_COLLECTIONS.angularity.metricIds]);
    for (const id of KEY_PROFILE_METRICS) expect(side.has(id), id).toBe(true);
    for (const id of ["profile.nasofrontal", "profile.nasolabial", "profile.eLineUpper", "profile.cervicomentalAngle"])
      expect(KEY_PROFILE_METRICS).toContain(id);
  });
});
