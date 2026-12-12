import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { AIOffCard } from "../src/components/analysis/AIOffCard";
import { AdvancedSection } from "../src/components/analysis/AdvancedSection";

const render = (node: React.ReactElement) => renderToString(<MemoryRouter>{node}</MemoryRouter>);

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
