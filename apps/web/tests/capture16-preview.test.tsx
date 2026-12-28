import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { MemoryRouter, type RouteObject } from "react-router";

const mockLocaleState = vi.hoisted(() => ({
  locale: "en" as "en" | "pl",
}));

vi.mock("@/lib/i18n", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/i18n")>();
  return {
    ...actual,
    useLocale: () => mockLocaleState.locale,
  };
});

import { Capture16Studio } from "../src/components/capture16/Capture16Studio";
import { WORKSPACE_NAV } from "../src/components/layout/navigation";
import Capture16PreviewPage from "../src/pages/Capture16Preview";
import NewAnalysisPage from "../src/pages/NewAnalysis";
import { routes } from "../src/router";

function collectPaths(list: readonly RouteObject[], out = new Set<string>()): Set<string> {
  for (const r of list) {
    if (r.path) out.add(r.path);
    if (r.children) collectPaths(r.children, out);
  }
  return out;
}

describe("Capture16Studio fullscreen Face ID UI & NewAnalysis banner (SSR)", () => {
  afterEach(() => {
    mockLocaleState.locale = "en";
    vi.restoreAllMocks();
  });

  it("renders a clean fullscreen 100dvh Face ID view with AR canvas, 16-segment ring, and zero dev clutter", () => {
    const html = renderToString(
      <MemoryRouter initialEntries={["/preview/capture-16"]}>
        <Capture16PreviewPage />
      </MemoryRouter>,
    );

    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).toContain("fixed inset-0");
    expect(html).toContain("h-[100dvh]");
    expect(html).toContain('data-testid="capture16-studio"');
    expect(html).toContain('data-testid="capture16-ar-canvas"');
    expect(html).toContain('data-testid="capture16-faceid-ring"');
    expect(html).toContain('data-testid="capture16-close"');
    expect(html).toContain('href="/new"');
    expect(html).toContain('data-testid="capture16-switch-camera"');
    expect(html).toContain('data-testid="capture16-toggle-mute"');
    expect(html).toContain('data-testid="capture16-open-drawer"');
    expect(html).toContain('data-testid="capture16-live-prompt"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('data-testid="capture16-start-scan"');
    expect(html).toContain("Start scan");

    // 16 distinct segments around the Face ID ring
    for (let i = 0; i < 16; i++) {
      expect(html).toContain(`data-slot="${i}"`);
    }

    // Zero developer chips, 4x4 grid, or ZIP controls on main scanning screen
    expect(html).not.toContain('data-testid="capture16-debug-drawer"');
    expect(html).not.toContain('data-testid="capture16-slot-0"');
    expect(html).not.toContain('data-testid="capture16-export-zip"');
    expect(html).not.toContain("FACE OK");
    expect(html).not.toContain("TWARZ OK");
    expect(html).not.toContain("OSTRY");
  });

  it("renders all 16 slots, FileInput import, worker URL/token inputs, and exports inside the debug drawer", () => {
    const html = renderToString(
      <MemoryRouter>
        <Capture16Studio initialDrawerOpen />
      </MemoryRouter>,
    );

    expect(html).toContain('data-testid="capture16-debug-drawer"');
    expect(html).toContain('data-testid="capture16-file-import"');
    expect(html).toContain('data-testid="capture16-manual-shutter"');
    expect(html).toContain('data-testid="capture16-export-zip"');
    expect(html).toContain('data-testid="capture16-prepare-blobs"');
    expect(html).toContain('data-testid="capture16-preset-standard"');
    expect(html).toContain('data-testid="capture16-preset-wide"');
    expect(html).toContain("Standard ±45°");
    expect(html).toContain("Wide ±54°");
    expect(html).toContain('id="capture16-worker-url"');
    expect(html).toContain('id="capture16-worker-token"');

    for (let i = 0; i < 16; i++) {
      expect(html).toContain(`data-testid="capture16-slot-${i}"`);
    }
  });

  it("renders Polish Face ID scanner labels cleanly when locale is pl", () => {
    mockLocaleState.locale = "pl";
    const html = renderToString(
      <MemoryRouter>
        <Capture16Studio initialDrawerOpen />
      </MemoryRouter>,
    );

    expect(html).toContain("Rozpocznij skan");
    expect(html).toContain("Ustaw twarz w owalu");
    expect(html).toContain("Standard ±45°");
    expect(html).toContain("Szeroki ±54°");
    expect(html).toContain("Importuj zdjęcia (test)");
    expect(html).toContain("Worker GPU 3D");
  });

  it("renders a compact Beta banner on /new linking to /preview/capture-16 while preserving legacy scanner", () => {
    mockLocaleState.locale = "pl";
    const htmlPl = renderToString(
      <MemoryRouter initialEntries={["/new"]}>
        <NewAnalysisPage />
      </MemoryRouter>,
    );
    expect(htmlPl).toContain('data-testid="new-capture16-beta-banner"');
    expect(htmlPl).toContain('href="/preview/capture-16"');
    expect(htmlPl).toContain("Wypróbuj nowy Skaner 3D (Beta)");
    expect(htmlPl).toContain('data-testid="start-live-scan"');

    mockLocaleState.locale = "en";
    const htmlEn = renderToString(
      <MemoryRouter initialEntries={["/new"]}>
        <NewAnalysisPage />
      </MemoryRouter>,
    );
    expect(htmlEn).toContain("Try the new 3D Scanner (Beta)");
    expect(htmlEn).toContain('data-testid="start-live-scan"');
  });

  it("mounts /preview/capture-16 and /dev/capture-16 under RootLayout (outside AppShell) without changing WORKSPACE_NAV", () => {
    const paths = collectPaths(routes);
    expect(paths.has("preview/capture-16")).toBe(true);
    expect(paths.has("dev/capture-16")).toBe(true);
    expect(WORKSPACE_NAV).toHaveLength(5);

    const rootChildren = routes[0]?.children ?? [];
    const directPaths = new Set(rootChildren.map((r) => r.path).filter(Boolean));
    expect(directPaths.has("preview/capture-16")).toBe(true);
    expect(directPaths.has("dev/capture-16")).toBe(true);
  });
});
