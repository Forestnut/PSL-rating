import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { emptyAnalysis } from "@facelab/domain/analysis/types";
import { BUILT_IN_PROFILES, cloneProfile } from "@facelab/domain/scoring/profiles";
import { frontSet } from "@facelab/domain/testing/fixtures";
import { AIOffCard } from "../src/components/analysis/AIOffCard";
import { AdvancedSection } from "../src/components/analysis/AdvancedSection";
import { AIStudioPanel } from "../src/components/ai/AIStudioPanel";
import {
  FreeAITiersBar,
  detectChromeBuiltinAI,
  readSavedAITier,
  writeSavedAITier,
} from "../src/components/ai/FreeAITiersBar";

const render = (node: React.ReactElement) => renderToString(<MemoryRouter>{node}</MemoryRouter>);

const sampleAnalysis = () => {
  const analysis = emptyAnalysis("ai-studio-test", cloneProfile(BUILT_IN_PROFILES[0]));
  analysis.name = "Studio test";
  analysis.landmarkSets = { front: frontSet() };
  return analysis;
};

describe("AI is off card", () => {
  it("says AI is off and that score, plan and report still work", () => {
    const html = render(<AIOffCard id="a1" unreachable={false} />);
    expect(html).toContain("AI is off");
    expect(html).toContain("score, your plan and your report");
    expect(html).toContain("/analysis/a1/report");
    expect(html).toContain("/settings#ai");
  });

  it("explains an unreachable service without technical wording", () => {
    const html = render(<AIOffCard id="a1" unreachable />);
    expect(html).toContain("not reachable");
    expect(html).not.toMatch(/FACELAB_|bearer|base URL/i);
  });

  it("links back to analyses when rendered without an analysis id", () => {
    const html = render(<AIOffCard unreachable />);
    expect(html).toContain("AI is off");
    expect(html).toContain('href="/"');
    expect(html).toContain('href="/settings#ai"');
    expect(html).not.toMatch(/FACELAB_|bearer|base URL/i);
  });
});

describe("AdvancedSection", () => {
  it("is folded by default and keeps its content in the document", () => {
    const html = render(
      <AdvancedSection title="Details">
        <p>inner</p>
      </AdvancedSection>,
    );
    expect(html).toContain("<details");
    expect(html).not.toContain(" open");
    expect(html).toContain("inner");
  });
});

describe("Consumer & Advanced AI Studio SSR", () => {
  it("renders clean consumer AIStudioPanel without technical tier jargon", () => {
    const html = render(<AIStudioPanel analysis={sampleAnalysis()} defaultTab="assistant" />);
    expect(html).toContain('data-testid="ai-studio-panel"');
    expect(html).toContain('data-testid="free-ai-tiers"');
    expect(html).toContain('data-testid="ai-mode-free"');
    expect(html).toContain('data-testid="ai-mode-byok"');
    expect(html).toContain('data-testid="analysis-assistant-tab"');
    expect(html).toContain('data-testid="pinned-scan-card"');
    expect(html).toContain('data-testid="ai-action-steps"');
    expect(html).toContain('data-testid="add-step-to-routine"');
    expect(html).toContain('data-testid="ai-chat-composer"');
    expect(html).toContain("FaceLab Assistant (Free)");
    expect(html).toContain("Own key / Pro");
    expect(html).toContain("Face shape");
    expect(html).toContain("What would you like to know about your face?");
    expect(html).toContain("Add to routine");
    expect(html).not.toContain("Tier 0");
    expect(html).not.toContain("Local loopback");
    expect(html).not.toMatch(/FACELAB_|bearer|base URL/i);
  });

  it("renders full 3-tier AI Studio controls when advanced mode is enabled", () => {
    const html = render(<AIStudioPanel analysis={sampleAnalysis()} defaultTab="assistant" advanced />);
    expect(html).toContain("Tier 0");
    expect(html).toContain("$0 free");
    expect(html).not.toMatch(/FACELAB_|bearer|base URL/i);
  });

  it("renders Appearance Coach tab with 60s intake, 7 pillars, color palette, and 30/60/90-day roadmap", () => {
    const html = render(<AIStudioPanel analysis={sampleAnalysis()} defaultTab="coach" />);
    expect(html).toContain('data-testid="appearance-coach-tab"');
    expect(html).toContain('data-testid="coach-color-palette"');
    expect(html).toContain('data-testid="coach-pillars"');
    expect(html).toContain('data-testid="coach-roadmap"');
    expect(html).toContain("60-second glow-up intake");
    expect(html).toContain("30 / 60 / 90-day roadmap");
    expect(html).not.toMatch(/FACELAB_|bearer|base URL/i);
  });

  it("renders Tier 1 Chrome Built-in AI SSR fallback and Tier 2 FREE_BYOK_PRESETS in advanced mode", () => {
    expect(detectChromeBuiltinAI().available).toBe(false);

    const tier1Html = render(<FreeAITiersBar activeTier="tier1-local" onSelectTier={() => {}} locale="en" advanced />);
    expect(tier1Html).toContain('data-testid="ai-tier1-panel"');
    expect(tier1Html).toContain("/settings#ai");

    const tier2Html = render(
      <FreeAITiersBar
        activeTier="tier2-free-byok"
        activePresetId="groq-free"
        onSelectTier={() => {}}
        locale="en"
        advanced
      />,
    );
    expect(tier2Html).toContain('data-testid="ai-tier2-presets"');
    expect(tier2Html).toContain('data-testid="ai-preset-groq-free"');
    expect(tier2Html).toContain('data-testid="ai-byok-inline"');
    expect(tier2Html).toContain("Google Gemini");
    expect(tier2Html).toContain("Groq");
    expect(tier2Html).toContain("OpenRouter");
    expect(tier2Html).not.toMatch(/FACELAB_|bearer|base URL/i);
  });

  it("persists and validates active AI tier and preset safely", () => {
    const data = new Map<string, string>();
    const fakeStore = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => {
        data.set(k, v);
      },
    };
    expect(readSavedAITier(fakeStore)).toEqual({ tier: "tier0-builtin", presetId: null });
    writeSavedAITier({ tier: "tier2-free-byok", presetId: "gemini-free" }, fakeStore);
    expect(readSavedAITier(fakeStore)).toEqual({ tier: "tier2-free-byok", presetId: "gemini-free" });
    fakeStore.setItem("facelab.ai.tier.v1", '{"tier":"invalid"}');
    expect(readSavedAITier(fakeStore)).toEqual({ tier: "tier0-builtin", presetId: null });
  });
});
