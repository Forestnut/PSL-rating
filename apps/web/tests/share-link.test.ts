import { describe, expect, it } from "vitest";
import {
  SHARE_THEMES,
  buildShareUrl,
  decodeSharePayload,
  encodeSharePayload,
  scoreReportToSharePayload,
  type ShareCardPayload,
} from "@/lib/shareLink";
import type { ScoreReport } from "@facelab/domain/scoring/types";

const sampleReport = (over: Partial<ScoreReport> = {}): ScoreReport =>
  ({
    profileId: "psl",
    profileName: "PSL Assessment",
    profileVersion: 2,
    scale: { min: 0, max: 10, decimals: 2, label: "PSL" },
    raw: 65,
    display: 6.5,
    displayLabel: "6.50",
    tier: "High",
    coverage: 0.72,
    partial: true,
    provenanceMix: {},
    pillars: [
      {
        id: "harmony.front.balance",
        label: "Front harmony",
        score: 82.4,
        weight: 1,
        coverage: 1,
        aggregation: "mean",
        contributions: [],
      },
      {
        id: "symmetry",
        label: "Symmetry",
        score: 91.2,
        weight: 1,
        coverage: 1,
        aggregation: "mean",
        contributions: [],
      },
      {
        id: "angularity",
        label: "Angularity",
        score: 74,
        weight: 1,
        coverage: 1,
        aggregation: "mean",
        contributions: [],
      },
      {
        id: "proportion",
        label: "Proportions",
        score: 68.5,
        weight: 1,
        coverage: 1,
        aggregation: "mean",
        contributions: [],
      },
      {
        id: "dimorphism",
        label: "Dimorphism",
        score: 79,
        weight: 1,
        coverage: 1,
        aggregation: "mean",
        contributions: [],
      },
      {
        id: "harmony.front.window",
        label: "Front harmony — window",
        score: 86,
        weight: 1,
        coverage: 1,
        aggregation: "mean",
        contributions: [],
      },
      { id: "features", label: "Features", score: 88, weight: 1, coverage: 1, aggregation: "mean", contributions: [] },
      {
        id: "unscored",
        label: "Unscored",
        score: null,
        weight: 1,
        coverage: 0,
        aggregation: "mean",
        contributions: [],
      },
      {
        id: "zeroWeight",
        label: "Zero weight",
        score: 99,
        weight: 0,
        coverage: 1,
        aggregation: "mean",
        contributions: [],
      },
    ],
    regions: [],
    layerScores: { pillars: 78, regions: null },
    missing: [],
    explanation: [],
    generatedAt: 1_700_000_000_000,
    ...over,
  }) as unknown as ScoreReport;

const rawEncodeJson = (value: unknown): string => {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
};

describe("shareLink", () => {
  it("builds a ShareCardPayload from ScoreReport, filtering unscored/zero-weight pillars and sorting strongest first", () => {
    const payload = scoreReportToSharePayload(sampleReport(), { createdAt: 1_700_000_000_123 });

    expect(payload.v).toBe(1);
    expect(payload.scaleLabel).toBe("PSL");
    expect(payload.display).toBe(6.5);
    expect(payload.tier).toBe("High");
    expect(payload.partial).toBe(true);
    expect(payload.theme).toBe("glass");
    expect(payload.name).toBeUndefined();
    expect(payload.note).toBeUndefined();
    expect(payload.createdAt).toBe(1_700_000_000_123);
    expect(payload.pillars).toHaveLength(6);
    expect(payload.pillars.map((p) => p.id)).toEqual([
      "symmetry",
      "features",
      "harmony.front.window",
      "harmony.front.balance",
      "dimorphism",
      "angularity",
    ]);
  });

  it("handles display: null and scale suffix cleanly", () => {
    const payload = scoreReportToSharePayload(
      sampleReport({
        display: null,
        tier: "Incomplete",
        partial: false,
        scale: { min: 0, max: 100, decimals: 0, label: "Score", suffix: "/ 100" },
        pillars: [],
      }),
    );

    expect(payload.display).toBeNull();
    expect(payload.scaleLabel).toBe("Score / 100");
    expect(payload.scaleMax).toBe(100);
    expect(payload.decimals).toBe(0);
    expect(payload.pillars).toEqual([]);
  });

  it("round-trips payloads with Polish diacritics via raw token, #token, and full URL hash", () => {
    for (const theme of SHARE_THEMES) {
      const payload = scoreReportToSharePayload(sampleReport(), {
        theme,
        name: "Łukasz Żółć-Ćma",
        note: "Progres 8 tygodni: ą ć ę ł ń ó ś ź ż Ą Ć Ę Ł Ń Ó Ś Ź Ż",
        createdAt: 1_700_000_000_555,
      });

      const token = encodeSharePayload(payload);
      expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(token).not.toContain("=");
      expect(token).not.toContain("+");
      expect(token).not.toContain("/");

      expect(decodeSharePayload(token)).toEqual(payload);
      expect(decodeSharePayload(`#${token}`)).toEqual(payload);
      expect(decodeSharePayload(buildShareUrl(payload, "https://facelab.example/"))).toEqual(payload);
      expect(buildShareUrl(payload, "https://facelab.example/")).toBe(`https://facelab.example/share#${token}`);
    }
  });

  it("clamps oversized name, note, and pillar lists and strips control chars and image/URL schemes", () => {
    const oversized: ShareCardPayload = {
      v: 1,
      scaleLabel: "PSL",
      scaleMin: 0,
      scaleMax: 10,
      decimals: 2,
      display: 7.12,
      tier: "Strong",
      partial: false,
      name: `  A\u0000\u0007${"x".repeat(80)}  `,
      note: `8 weeks\nprogress\t${"y".repeat(160)} https://evil.example/track data:image/png;base64,iVBORw0KGgoAAAANS`,
      theme: "obsidian",
      pillars: Array.from({ length: 9 }, (_, i) => ({
        id: `pillar-${i}`,
        label: `Pillar ${i}`,
        score: 60 + i,
      })),
      createdAt: 1_700_000_000_000,
    };

    const token = encodeSharePayload(oversized);
    const decoded = decodeSharePayload(token);

    expect(decoded).not.toBeNull();
    expect(decoded!.name!.length).toBeLessThanOrEqual(48);
    expect(Array.from(decoded!.name!).some((ch) => ch.charCodeAt(0) <= 0x1f)).toBe(false);
    expect(decoded!.note!.length).toBeLessThanOrEqual(120);
    expect(decoded!.note).not.toContain("https://");
    expect(decoded!.note).not.toContain("data:image");
    expect(decoded!.pillars).toHaveLength(6);

    const decodedRawText = new TextDecoder().decode(
      Uint8Array.from(atob(token.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)),
    );
    expect(decodedRawText).not.toMatch(/data:image|https:\/\/|javascript:|<image/i);

    const imageOnlyNote = encodeSharePayload({
      ...oversized,
      name: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
      note: "javascript:alert(1)",
    });
    const decodedClean = decodeSharePayload(imageOnlyNote);
    expect(decodedClean?.name).toBeUndefined();
    expect(decodedClean?.note).toBeUndefined();
  });

  it("returns null on invalid, corrupt, out-of-range, or tampered tokens without throwing", () => {
    const valid = scoreReportToSharePayload(sampleReport(), { createdAt: 100 });

    const invalidInputs = [
      "",
      "   ",
      "#",
      "https://facelab.example/share",
      "https://facelab.example/share#",
      "#not-valid-base64!",
      "abc=def",
      rawEncodeJson("not-an-object"),
      rawEncodeJson([]),
      rawEncodeJson({ ...valid, v: 2 }),
      rawEncodeJson({ ...valid, scaleMin: "0" }),
      rawEncodeJson({ ...valid, scaleMax: valid.scaleMin }),
      rawEncodeJson({ ...valid, decimals: -1 }),
      rawEncodeJson({ ...valid, decimals: 1.5 }),
      rawEncodeJson({ ...valid, display: "7.0" }),
      rawEncodeJson({ ...valid, partial: "yes" }),
      rawEncodeJson({ ...valid, theme: "neon" }),
      rawEncodeJson({ ...valid, createdAt: -10 }),
      rawEncodeJson({ ...valid, pillars: [{ id: "a", label: "A", score: 101 }] }),
      rawEncodeJson({ ...valid, pillars: [{ id: "a", label: "A", score: -1 }] }),
      rawEncodeJson({
        ...valid,
        pillars: Array.from({ length: 7 }, (_, i) => ({ id: `p${i}`, label: `P${i}`, score: 75 })),
      }),
      rawEncodeJson({ ...valid, note: "data:image/png;base64,AAAA" }),
      rawEncodeJson({ ...valid, name: "https://phish.example/x" }),
    ];

    for (const input of invalidInputs) {
      expect(decodeSharePayload(input)).toBeNull();
    }
  });
});
