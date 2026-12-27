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
import { routes } from "../src/router";

function collectPaths(list: readonly RouteObject[], out = new Set<string>()): Set<string> {
  for (const r of list) {
    if (r.path) out.add(r.path);
    if (r.children) collectPaths(r.children, out);
  }
  return out;
}

describe("Capture16Studio & Capture16PreviewPage (SSR)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    mockLocaleState.locale = "en";
  });

  it("renders autonomous Face ID scanner with collapsed Advanced/Debug panel, 16 slots, and export controls in English", () => {
    const html = renderToString(
      <MemoryRouter initialEntries={["/preview/capture-16"]}>
        <Capture16PreviewPage />
      </MemoryRouter>,
    );

    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).toContain("Dev / Preview");
    expect(html).toContain("Isolated from /new");
    expect(html).toContain('data-testid="capture16-studio"');
    expect(html).toContain('data-testid="capture16-yaw-arc"');
    expect(html).toContain('data-testid="capture16-start-camera"');
    expect(html).toContain("Start scan");
    expect(html).toContain('data-testid="capture16-advanced-panel"');
    expect(html).toContain("Advanced / Debug options");
    expect(html).toContain('data-testid="capture16-manual-shutter"');
    expect(html).toContain('data-testid="capture16-file-import"');
    expect(html).toContain('data-testid="capture16-export-zip"');
    expect(html).toContain('data-testid="capture16-prepare-blobs"');
    expect(html).toContain('data-testid="capture16-mode-auto"');
    expect(html).toContain('data-testid="capture16-mode-step"');
    expect(html).toContain('data-testid="capture16-mode-sweep"');
    expect(html).toContain('data-testid="capture16-preset-standard"');
    expect(html).toContain('data-testid="capture16-preset-wide"');
    expect(html).toContain("Standard ±48°");
    expect(html).toContain("Wide ±58°");
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("1. Left profile");
    expect(html).toContain("2. Front");
    expect(html).toContain("3. Right profile");
    expect(html).toContain("Export for future 3D worker");
    expect(html).toContain('href="/new"');
    // Closed by default (<details ...> without open attribute)
    expect(html).toMatch(/<details[^>]*data-testid="capture16-advanced-panel"[^>]*>/);
    expect(html).not.toMatch(/<details[^>]*open=""[^>]*data-testid="capture16-advanced-panel"/);

    for (let i = 0; i < 16; i++) {
      expect(html).toContain(`data-testid="capture16-slot-${i}"`);
    }
  });

  it("renders Polish labels cleanly when locale is pl", () => {
    mockLocaleState.locale = "pl";
    const html = renderToString(
      <MemoryRouter>
        <Capture16Studio />
      </MemoryRouter>,
    );
    expect(html).toContain("Rozpocznij skan");
    expect(html).toContain("Opcje zaawansowane / Debug");
    expect(html).toContain("1. Lewy profil");
    expect(html).toContain("2. Przód");
    expect(html).toContain("3. Prawy profil");
    expect(html).toContain("Płynny obrót (Guided Sweep)");
    expect(html).toContain("Standard ±48°");
    expect(html).toContain("Szeroki ±58°");
    expect(html).toContain("Importuj zdjęcia (test)");
    expect(html).toContain("Eksport pod przyszły worker 3D");
  });

  it("mounts /preview/capture-16 and /dev/capture-16 in router.tsx without changing WORKSPACE_NAV", () => {
    const paths = collectPaths(routes);
    expect(paths.has("preview/capture-16")).toBe(true);
    expect(paths.has("dev/capture-16")).toBe(true);
    expect(WORKSPACE_NAV).toHaveLength(5);
  });
});
