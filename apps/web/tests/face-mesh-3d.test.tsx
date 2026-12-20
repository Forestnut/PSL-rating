import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import type { LandmarkSet } from "@facelab/domain/landmarks/types";
import { FaceMesh3D } from "../src/components/results/FaceMesh3D";
import { FaceStage } from "../src/components/results/FaceStage";
import {
  CANONICAL_TRIANGLE_INDICES,
  CANONICAL_WIREFRAME_INDICES,
  asymmetryColorRgb,
  createWebGL2FaceRenderer,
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
});
