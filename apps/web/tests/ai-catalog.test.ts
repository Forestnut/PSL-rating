import { describe, expect, it } from "vitest";
import {
  AI_TIERS,
  FREE_BYOK_PRESET_BY_ID,
  FREE_BYOK_PRESETS,
  presetSupportsVision,
  PROVIDER_BY_ID,
  PROVIDERS,
} from "@facelab/ai/catalog";

describe("AI free-tier catalog and presets", () => {
  it("exposes three $0 AI tiers and keeps existing provider entries valid", () => {
    expect(AI_TIERS.map((t) => t.id)).toEqual(["tier0-builtin", "tier1-local", "tier2-free-byok"]);
    for (const tier of AI_TIERS) {
      expect(tier.costLabel).toBe("$0");
    }
    expect(PROVIDERS.some((p) => p.id === "ollama" && p.freeTier)).toBe(true);
    expect(PROVIDERS.some((p) => p.id === "demo" && p.freeTier)).toBe(true);
    expect(PROVIDERS.some((p) => p.id === "openai" && p.freeTier === false)).toBe(true);
  });

  it("maps every free BYOK preset to a known transport provider with valid HTTPS/local URLs and zero secrets", () => {
    expect(FREE_BYOK_PRESETS.length).toBeGreaterThanOrEqual(5);
    for (const preset of FREE_BYOK_PRESETS) {
      expect(PROVIDER_BY_ID[preset.targetProviderId]).toBeDefined();
      expect(FREE_BYOK_PRESET_BY_ID[preset.id]).toEqual(preset);
      const parsed = new URL(preset.baseUrl);
      expect(["http:", "https:"]).toContain(parsed.protocol);
      expect(parsed.username).toBe("");
      expect(parsed.password).toBe("");
      expect(preset.suggestedModels.length).toBeGreaterThan(0);
    }
    expect(presetSupportsVision("gemini-free", "gemini-2.5-flash")).toBe(true);
    expect(presetSupportsVision("ollama-local", "llama3.2")).toBe(false);
    expect(presetSupportsVision("ollama-local", "llava:latest")).toBe(true);
    expect(presetSupportsVision("unknown", "gpt-4o")).toBe(false);
  });
});
