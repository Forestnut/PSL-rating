import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router";
import type { LandmarkSet } from "@facelab/domain/landmarks/types";
import type { AuthState, ProfileRow } from "../src/store/auth";

const mockStoreState = vi.hoisted(() => ({
  expertMode: false,
  profile: null as ProfileRow | null,
}));

vi.mock("@/store/settings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/store/settings")>();
  type SettingsStoreState = ReturnType<typeof actual.useSettingsStore.getState>;
  const mockUseSettingsStore = <T,>(selector: (state: SettingsStoreState) => T): T => {
    const base = actual.useSettingsStore.getState();
    return selector({
      ...base,
      settings: { ...base.settings, ui: { ...base.settings.ui, expertMode: mockStoreState.expertMode } },
    });
  };
  return {
    ...actual,
    useSettingsStore: Object.assign(mockUseSettingsStore, {
      getState: () => {
        const base = actual.useSettingsStore.getState();
        return {
          ...base,
          settings: { ...base.settings, ui: { ...base.settings.ui, expertMode: mockStoreState.expertMode } },
        };
      },
      setState: actual.useSettingsStore.setState,
    }),
  };
});

vi.mock("@/store/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/store/auth")>();
  const mockUseAuthStore = <T,>(selector: (state: AuthState) => T): T =>
    selector({ ...actual.useAuthStore.getState(), profile: mockStoreState.profile });
  return {
    ...actual,
    useAuthStore: Object.assign(mockUseAuthStore, {
      getState: () => ({ ...actual.useAuthStore.getState(), profile: mockStoreState.profile }),
      setState: actual.useAuthStore.setState,
    }),
    useIsStaff: () => actual.isStaffProfile(mockStoreState.profile),
  };
});

import { FaceMesh3D } from "../src/components/results/FaceMesh3D";
import { FaceStage } from "../src/components/results/FaceStage";
import { BottomNav } from "../src/components/layout/BottomNav";
import { TOASTER_CONTAINER_CLASS } from "../src/components/ui/Overlay";
import { useLocaleStore } from "../src/lib/i18n";
import {
  CANONICAL_EDGE_MASK,
  CANONICAL_TRIANGLE_INDICES,
  CANONICAL_WIREFRAME_INDICES,
  asymmetryColorRgb,
  computeNormalBlendWeights,
  computeVertexAmbientOcclusion,
  createWebGL2FaceRenderer,
  detectAngleTextureSide,
  insetBoundaryUvs,
} from "../src/components/results/mesh3dWebgl";

const meshOf = (count = 468): [number, number, number][] =>
  Array.from({ length: count }, (_, i) => [0.3 + ((i % 20) / 20) * 0.4, 0.2 + Math.floor(i / 20) * 0.02, -0.02]);

const setWithMesh = (overrides: Partial<LandmarkSet> = {}): LandmarkSet => ({
  view: "front",
  points: {
    nasion: { x: 500, y: 360, z: -0.03, confidence: 0.9, source: "detected" },
    pronasale: { x: 500, y: 480, z: -0.07, confidence: 0.9, source: "detected" },
    subnasale: { x: 500, y: 540, z: -0.03, confidence: 0.9, source: "detected" },
    menton: { x: 500, y: 740, z: -0.01, confidence: 0.9, source: "detected" },
    "zygion.r": { x: 300, y: 470, z: 0.02, confidence: 0.9, source: "detected" },
    "zygion.l": { x: 700, y: 470, z: 0.02, confidence: 0.9, source: "detected" },
  },
  customDefs: [],
  mesh3d: meshOf(468),
  ...overrides,
});

describe("FaceMesh3D SSR and controls", () => {
  it("hides technical diagnostics badges by default in consumer mode", () => {
    const html = renderToString(
      <FaceMesh3D
        landmarkSet={setWithMesh()}
        imageWidth={1000}
        imageHeight={1200}
        imageUrl="blob:front"
        onBack={() => {}}
      />,
    );

    expect(html).not.toContain("468-pt mesh");
    expect(html).not.toContain("852 tris");
    expect(html).not.toContain("0° · 0°");
    expect(html).toContain("Face 3D");
    expect(html).toContain("2D photo");
  });

  it("renders visual-only disclaimer, angle presets, and layer toggles for dense 468-pt meshes", () => {
    const html = renderToString(
      <FaceMesh3D
        landmarkSet={setWithMesh()}
        imageWidth={1000}
        imageHeight={1200}
        selectedLandmarkIds={["pronasale"]}
        showDiagnostics
        onBack={() => {}}
      />,
    );

    expect(html).toContain('data-testid="face-mesh-3d"');
    expect(html).toContain('data-testid="mesh-3d-disclaimer"');
    expect(html).toContain('aria-label="Interactive 3D face mesh preview. Drag or use arrow keys to rotate."');
    expect(html).toContain("468-pt mesh");
    expect(html).toContain("3D preview · visual only, not used for measurements");
    expect(html).toContain("Front");
    expect(html).toContain("3/4 L");
    expect(html).toContain("3/4 R");
    expect(html).toContain("Profile");
    expect(html).toContain("Contours");
    expect(html).toContain("Landmarks");
    expect(html).toContain("Proportions");
    expect(html).toContain("2D photo");
  });

  it("places the badge overlay and 2D photo button outside the pointer-capturing canvas container", () => {
    const html = renderToString(
      <FaceMesh3D landmarkSet={setWithMesh()} imageWidth={1000} imageHeight={1200} showDiagnostics onBack={() => {}} />,
    );

    const appStart = html.indexOf('role="application"');
    const appEnd = html.indexOf("</div>", appStart);
    expect(appStart).toBeGreaterThan(-1);
    expect(appEnd).toBeGreaterThan(appStart);

    const pointerContainer = html.slice(appStart, appEnd);
    expect(pointerContainer).toContain("<canvas");
    expect(pointerContainer).not.toContain("2D photo");
    expect(pointerContainer).not.toContain("468-pt mesh");
    expect(pointerContainer).not.toContain('data-testid="stage-2d-toggle"');
    expect(html).toContain('data-testid="mesh-3d-stage"');
    expect(html).toContain('data-testid="stage-2d-toggle"');
    expect(html.indexOf("2D photo")).toBeGreaterThan(appEnd);
    expect(html.indexOf('data-testid="stage-2d-toggle"')).toBeGreaterThan(appEnd);
  });

  it("defaults to Face 3D mode when imageUrl and dense mesh3d are present", () => {
    const html = renderToString(
      <FaceMesh3D
        landmarkSet={setWithMesh()}
        imageWidth={1000}
        imageHeight={1200}
        imageUrl="blob:front"
        imageRotation={90}
        showDiagnostics
        onBack={() => {}}
      />,
    );

    expect(html).toContain('data-testid="mesh-3d-mode-textured"');
    expect(html).toContain('data-testid="mesh-3d-mode-clay"');
    expect(html).toContain('data-testid="mesh-3d-mode-heatmap"');
    expect(html).toContain('data-testid="mesh-3d-mode-wireframe"');
    expect(html).toContain('data-testid="mesh-3d-renderer-badge"');
    expect(html).toContain("852 tris");
    expect(html).toContain("Face 3D");
    expect(html).toContain("Studio Clay");
    expect(html).toContain("Symmetry");
    expect(html).toContain("Wireframe");
    expect(html).not.toContain('data-testid="mesh-3d-mode-hint"');

    const texturedMatch = html.match(/<button[^>]*data-testid="mesh-3d-mode-textured"[^>]*>/);
    const clayMatch = html.match(/<button[^>]*data-testid="mesh-3d-mode-clay"[^>]*>/);
    const heatmapMatch = html.match(/<button[^>]*data-testid="mesh-3d-mode-heatmap"[^>]*>/);
    const wireframeMatch = html.match(/<button[^>]*data-testid="mesh-3d-mode-wireframe"[^>]*>/);
    expect(texturedMatch?.[0]).toContain('aria-pressed="true"');
    expect(texturedMatch?.[0]).not.toMatch(/\sdisabled(?:=""|\s|>)/);
    expect(clayMatch?.[0]).not.toMatch(/\sdisabled(?:=""|\s|>)/);
    expect(heatmapMatch?.[0]).not.toMatch(/\sdisabled(?:=""|\s|>)/);
    expect(wireframeMatch?.[0]).toContain('aria-pressed="false"');
  });

  it("falls back to Wireframe and disables Face 3D when imageUrl is absent", () => {
    const html = renderToString(<FaceMesh3D landmarkSet={setWithMesh()} imageWidth={1000} imageHeight={1200} />);

    const texturedMatch = html.match(/<button[^>]*data-testid="mesh-3d-mode-textured"[^>]*>/);
    const wireframeMatch = html.match(/<button[^>]*data-testid="mesh-3d-mode-wireframe"[^>]*>/);
    expect(texturedMatch?.[0]).toMatch(/\sdisabled(?:=""|\s|>)/);
    expect(texturedMatch?.[0]).toContain('aria-pressed="false"');
    expect(wireframeMatch?.[0]).toContain('aria-pressed="true"');
    expect(html).toContain('data-testid="mesh-3d-mode-hint"');
    expect(html).toContain("front photograph");
  });

  it("renders landmark depth fallback badge when dense mesh3d is absent and omits 2D photo without onBack", () => {
    const fallbackSet = setWithMesh({ mesh3d: undefined });
    const html = renderToString(
      <FaceMesh3D
        landmarkSet={fallbackSet}
        imageWidth={1000}
        imageHeight={1200}
        imageUrl="blob:front"
        showDiagnostics
      />,
    );

    expect(html).toContain("Landmark depth");
    expect(html).toContain('data-testid="mesh-3d-disclaimer"');
    expect(html).toContain("3D preview · visual only, not used for measurements");
    expect(html).toContain('data-testid="mesh-3d-mode-hint"');
    expect(html).toContain("468-point mesh");
    const texturedMatch = html.match(/<button[^>]*data-testid="mesh-3d-mode-textured"[^>]*>/);
    const clayMatch = html.match(/<button[^>]*data-testid="mesh-3d-mode-clay"[^>]*>/);
    const heatmapMatch = html.match(/<button[^>]*data-testid="mesh-3d-mode-heatmap"[^>]*>/);
    expect(texturedMatch?.[0]).toMatch(/\sdisabled(?:=""|\s|>)/);
    expect(clayMatch?.[0]).toMatch(/\sdisabled(?:=""|\s|>)/);
    expect(heatmapMatch?.[0]).toMatch(/\sdisabled(?:=""|\s|>)/);
    expect(html).not.toContain("2D photo");
    expect(html).not.toContain('data-testid="stage-2d-toggle"');
  });

  it("respects controlled camera prop for synced 3D orbit", () => {
    const html = renderToString(
      <FaceMesh3D
        landmarkSet={setWithMesh()}
        imageWidth={1000}
        imageHeight={1200}
        showDiagnostics
        camera={{ yawDeg: -36, pitchDeg: 4, zoom: 1.15 }}
      />,
    );
    expect(html).toContain("-36° · 4°");
  });
});

describe("FaceStage 3D toggle integration", () => {
  const image = { width: 1000, height: 1200, rotation: 0 };

  it("shows the 3D toggle button on front view when 3D geometry is available", () => {
    const html = renderToString(
      <FaceStage
        view="front"
        image={image}
        imageUrl="blob:front"
        landmarkSet={setWithMesh()}
        overlay={null}
        selected={null}
        title="Test"
      />,
    );
    expect(html).toContain('data-testid="stage-3d-toggle"');
  });

  it("hides the 3D toggle button on side view or when landmarks lack 3D data", () => {
    const sideHtml = renderToString(
      <FaceStage
        view="side"
        image={image}
        imageUrl="blob:side"
        landmarkSet={setWithMesh({ view: "side" })}
        overlay={null}
        selected={null}
        title="Test"
      />,
    );
    expect(sideHtml).not.toContain('data-testid="stage-3d-toggle"');

    const flatHtml = renderToString(
      <FaceStage
        view="front"
        image={image}
        imageUrl="blob:front"
        landmarkSet={{
          view: "front",
          points: { nasion: { x: 500, y: 360, confidence: 1, source: "manual" } },
          customDefs: [],
        }}
        overlay={null}
        selected={null}
        title="Test"
      />,
    );
    expect(flatHtml).not.toContain('data-testid="stage-3d-toggle"');
  });
});

describe("mesh3dWebgl canonical buffers and SSR safety", () => {
  it("builds valid 852-triangle and unique wireframe index buffers within 0..467", () => {
    expect(CANONICAL_TRIANGLE_INDICES.length).toBe(852 * 3);
    expect(CANONICAL_WIREFRAME_INDICES.length % 2).toBe(0);
    expect(CANONICAL_WIREFRAME_INDICES.length).toBeGreaterThan(2000);
    for (let i = 0; i < CANONICAL_TRIANGLE_INDICES.length; i++) {
      expect(CANONICAL_TRIANGLE_INDICES[i]).toBeGreaterThanOrEqual(0);
      expect(CANONICAL_TRIANGLE_INDICES[i]).toBeLessThan(468);
    }
    for (let i = 0; i < CANONICAL_WIREFRAME_INDICES.length; i++) {
      expect(CANONICAL_WIREFRAME_INDICES[i]).toBeGreaterThanOrEqual(0);
      expect(CANONICAL_WIREFRAME_INDICES[i]).toBeLessThan(468);
    }
  });

  it("maps symmetry deviation smoothly from emerald to rose and returns null in SSR", () => {
    const low = asymmetryColorRgb(0);
    const mid = asymmetryColorRgb(0.5);
    const high = asymmetryColorRgb(1);
    expect(low[1]).toBeGreaterThan(low[0]); // green-dominant for symmetric
    expect(high[0]).toBeGreaterThan(high[1]); // red-dominant for high deviation
    expect(mid.every((c) => c >= 0 && c <= 255)).toBe(true);
    expect(createWebGL2FaceRenderer({} as HTMLCanvasElement)).toBeNull();
  });

  it("computes boundary edge mask, inset UVs, local AO, cheek side detection, and normal-based texture blend weights", () => {
    expect(CANONICAL_EDGE_MASK.length).toBe(468);
    expect(Math.min(...CANONICAL_EDGE_MASK)).toBe(0);
    expect(Math.max(...CANONICAL_EDGE_MASK)).toBe(1);

    const rawUvs: [number, number][] = Array.from({ length: 468 }, (_, i) => [
      0.2 + ((i % 20) / 20) * 0.6,
      0.2 + Math.floor(i / 20) * 0.02,
    ]);
    const inset = insetBoundaryUvs(rawUvs, 0.02);
    expect(inset).toHaveLength(468);
    const boundaryIdx = CANONICAL_EDGE_MASK.findIndex((m) => m === 0);
    const interiorIdx = CANONICAL_EDGE_MASK.findIndex((m) => m === 1);
    expect(inset[interiorIdx]).toEqual(rawUvs[interiorIdx]);
    expect(inset[boundaryIdx]).not.toEqual(rawUvs[boundaryIdx]);

    const verts = Array.from({ length: 468 }, (_, i) => ({ x: (i % 20) * 0.05, y: Math.floor(i / 20) * 0.05, z: 0 }));
    const ao = computeVertexAmbientOcclusion(verts);
    expect(ao).toHaveLength(468);
    expect(ao.every((v) => v >= 0.72 && v <= 1)).toBe(true);

    const leftCheekMesh: [number, number, number][] = Array.from({ length: 468 }, () => [0.5, 0.5, 0]);
    leftCheekMesh[1] = [0.65, 0.5, -0.05];
    leftCheekMesh[234] = [0.22, 0.5, 0.02];
    leftCheekMesh[454] = [0.78, 0.5, 0.02];
    expect(detectAngleTextureSide(leftCheekMesh)).toBe("left");

    const rightCheekMesh: [number, number, number][] = Array.from({ length: 468 }, () => [0.5, 0.5, 0]);
    rightCheekMesh[1] = [0.35, 0.5, -0.05];
    rightCheekMesh[234] = [0.22, 0.5, 0.02];
    rightCheekMesh[454] = [0.78, 0.5, 0.02];
    expect(detectAngleTextureSide(rightCheekMesh)).toBe("right");

    const [wf0, wl0, wr0] = computeNormalBlendWeights(0, 0, 1, true, true);
    expect(wf0).toBeCloseTo(1);
    expect(wl0).toBe(0);
    expect(wr0).toBe(0);

    const [wfL, wlL, wrL] = computeNormalBlendWeights(-0.8, 0, 0.6, true, true);
    expect(wfL + wlL + wrL).toBeCloseTo(1);
    expect(wlL).toBeGreaterThan(wfL);
    expect(wrL).toBe(0);

    const [wfR, wlR, wrR] = computeNormalBlendWeights(0.8, 0, 0.6, true, true);
    expect(wfR + wlR + wrR).toBeCloseTo(1);
    expect(wrR).toBeGreaterThan(wfR);
    expect(wlR).toBe(0);
  });

  it("renders a single scrollable pill toolbar in FaceMesh3D and non-truncating Feed label in BottomNav", () => {
    const html = renderToString(
      <FaceMesh3D landmarkSet={setWithMesh()} imageWidth={1000} imageHeight={1200} imageUrl="blob:front" />,
    );
    expect(html).toContain('data-testid="mesh-3d-toolbar"');
    expect(html).toContain("overflow-x-auto");

    const prevLocale = useLocaleStore.getState().locale;
    useLocaleStore.setState({ locale: "pl" });
    try {
      const navHtml = renderToString(
        <MemoryRouter initialEntries={["/app"]}>
          <BottomNav onMore={() => {}} moreOpen={false} />
        </MemoryRouter>,
      );
      expect(navHtml).toContain("Feed");
      expect(navHtml).not.toContain("Społeczność");
    } finally {
      useLocaleStore.setState({ locale: prevLocale });
    }
  });

  it("renders FaceStage 2D toolbar below face-stage and keeps the photo box clean", () => {
    const html = renderToString(
      <FaceStage
        view="front"
        image={{ width: 1000, height: 1200, rotation: 0 }}
        imageUrl="blob:front"
        landmarkSet={setWithMesh()}
        overlay={null}
        selected={null}
        title="Toolbar layout check"
      />,
    );
    const stageIdx = html.indexOf('data-testid="face-stage"');
    const toolbarIdx = html.indexOf('data-testid="stage-2d-toolbar"');
    expect(stageIdx).toBeGreaterThan(-1);
    expect(toolbarIdx).toBeGreaterThan(stageIdx);
    const toggleIdx = html.indexOf('data-testid="stage-3d-toggle"');
    const cutoutIdx = html.indexOf('data-testid="stage-cutout-toggle"');
    const zoomIdx = html.indexOf('aria-label="Zoom controls"');
    expect(toggleIdx).toBeGreaterThan(toolbarIdx);
    expect(cutoutIdx).toBeGreaterThan(toolbarIdx);
    expect(zoomIdx).toBeGreaterThan(toolbarIdx);
  });

  it("renders larger mobile 3D stage, pull-to-refresh guards, fullscreen toggle outside pointer container, and 3 grouped toolbar sections", () => {
    const html = renderToString(
      <FaceMesh3D
        landmarkSet={setWithMesh()}
        imageWidth={1000}
        imageHeight={1200}
        imageUrl="blob:front"
        onBack={() => {}}
      />,
    );
    expect(html).toContain("aspect-[4/5]");
    expect(html).toContain("min-h-[52svh]");
    expect(html).toContain("touch-action:none");
    expect(html).toContain("overscroll-behavior:contain");
    expect(html).toContain('data-testid="mesh-3d-fullscreen-toggle"');

    const appStart = html.indexOf('role="application"');
    const appEnd = html.indexOf("</div>", appStart);
    expect(html.indexOf('data-testid="mesh-3d-fullscreen-toggle"')).toBeGreaterThan(appEnd);

    const toolbarStart = html.indexOf('data-testid="mesh-3d-toolbar"');
    const toolbarHtml = html.slice(toolbarStart);
    expect(toolbarHtml).toContain("Mode");
    expect(toolbarHtml).toContain("View");
    expect(toolbarHtml).toContain("Layers");
  });

  it("positions mobile toasts safely above BottomNav and keeps desktop bottom-right", () => {
    expect(TOASTER_CONTAINER_CLASS).toContain("bottom-[calc(6rem+env(safe-area-inset-bottom))]");
    expect(TOASTER_CONTAINER_CLASS).toContain("lg:bottom-4");
    expect(TOASTER_CONTAINER_CLASS).toContain("lg:right-4");
  });

  it("hides 3D technical badges even for admin accounts until ui.expertMode is manually enabled", () => {
    const adminProfile: ProfileRow = {
      id: "u-admin",
      username: "admin_user",
      display_name: "Admin",
      avatar_url: null,
      bio: "",
      role: "admin",
      status: "active",
      status_reason: null,
      suspended_until: null,
      locale: "en",
      goals: [],
      age_confirmed_18_plus: true,
      onboarding_completed: true,
      is_public: true,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    };

    try {
      mockStoreState.profile = adminProfile;
      mockStoreState.expertMode = false;

      const hiddenHtml = renderToString(
        <FaceMesh3D
          landmarkSet={setWithMesh()}
          imageWidth={1000}
          imageHeight={1200}
          imageUrl="blob:front"
          onBack={() => {}}
        />,
      );
      expect(hiddenHtml).not.toContain("468-pt mesh");
      expect(hiddenHtml).not.toContain("852 tris");
      expect(hiddenHtml).not.toContain("0° · 0°");

      mockStoreState.expertMode = true;
      const shownHtml = renderToString(
        <FaceMesh3D
          landmarkSet={setWithMesh()}
          imageWidth={1000}
          imageHeight={1200}
          imageUrl="blob:front"
          onBack={() => {}}
        />,
      );
      expect(shownHtml).toContain("468-pt mesh");
      expect(shownHtml).toContain("852 tris");
      expect(shownHtml).toContain("0° · 0°");
    } finally {
      mockStoreState.profile = null;
      mockStoreState.expertMode = false;
    }
  });
});
