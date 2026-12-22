import * as React from "react";
import { createPortal } from "react-dom";
import { Maximize2, Minimize2, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Indicators";
import { useExpertMode } from "@/hooks/useExpertMode";
import { pickLocale, useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { LANDMARK_BY_ID } from "@facelab/domain/landmarks/catalog";
import type { LandmarkSet } from "@facelab/domain/landmarks/types";
import { clamp, toRad } from "@facelab/domain/geometry/point";
import {
  FALLBACK_CONTOUR_IDS,
  MESH_CONTOURS,
  PROPORTION_LINKS,
  fallbackMeshFromLandmarks,
  landmarksTo3d,
  normalizeMesh3d,
  rotateAndProject,
  type Camera3D,
  type ProjectedPoint,
  type Vec3,
} from "@facelab/domain/geometry/mesh3d";
import {
  CANONICAL_FACE_TRIANGLES,
  CANONICAL_FACE_TRIANGLE_OBJECTS,
  CANONICAL_VERTEX_COUNT,
  computeCanonicalVertexNormals,
  computeMesh3dSymmetryHeatmap,
} from "@facelab/domain/geometry/mesh3dTopology";
import { computeAffineTransform, projectTexturedMesh, type UVPoint } from "@facelab/domain/geometry/mesh3dTriangles";
import {
  CANONICAL_WIREFRAME_INDICES,
  asymmetryColorRgb,
  computeExposureGain,
  createWebGL2FaceRenderer,
  type WebGL2FaceRenderer,
  type WebGL3DRenderMode,
} from "./mesh3dWebgl";

export interface FaceMesh3DAuxiliaryAngle {
  imageUrl: string;
  uvs: readonly [number, number][];
}

export interface FaceMesh3DProps {
  landmarkSet: LandmarkSet;
  imageWidth?: number;
  imageHeight?: number;
  imageUrl?: string | null;
  imageRotation?: number;
  /** Optional 3/4 left (`-x`) and right (`+x`) textures for seamless multi-angle WebGL2 blending. */
  auxiliaryTextures?: {
    left?: FaceMesh3DAuxiliaryAngle | null;
    right?: FaceMesh3DAuxiliaryAngle | null;
  };
  selectedLandmarkIds?: readonly string[];
  /** Optional controlled camera for synced multi-view orbit (e.g. Compare). */
  camera?: Camera3D;
  onCameraChange?: (camera: Camera3D) => void;
  onBack?: () => void;
  /** Override visibility of technical diagnostics badges (mesh count, renderer/tris, yaw/pitch). */
  showDiagnostics?: boolean;
  className?: string;
}

export type Mesh3DRenderMode = WebGL3DRenderMode;

const EMPTY_IDS: readonly string[] = [];

const DEFAULT_CAMERA: Camera3D = { yawDeg: 0, pitchDeg: 0, zoom: 1 };

const CAMERA_PRESETS: readonly { id: string; label: string; camera: Camera3D }[] = [
  { id: "front", label: "Front", camera: { yawDeg: 0, pitchDeg: 0, zoom: 1 } },
  { id: "q-left", label: "3/4 L", camera: { yawDeg: -36, pitchDeg: 4, zoom: 1 } },
  { id: "q-right", label: "3/4 R", camera: { yawDeg: 36, pitchDeg: 4, zoom: 1 } },
  { id: "profile", label: "Profile", camera: { yawDeg: 72, pitchDeg: 0, zoom: 1 } },
];

const KEY_LABELS = new Set(["pronasale", "menton", "nasion", "zygion.l", "zygion.r", "gonion.l", "gonion.r"]);

const depthAlpha = (z: number, min: number, max: number): number => clamp(min + ((z + 1) / 2) * (max - min), min, max);

const rotateModelZ = (point: Vec3, deg: number): Vec3 => {
  const norm = ((deg % 360) + 360) % 360;
  if (norm === 0) return point;
  const rad = toRad(norm);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: point.x * cos - point.y * sin,
    y: point.x * sin + point.y * cos,
    z: point.z,
  };
};

const expandTriangleVertex = (p: ProjectedPoint, cx: number, cy: number, px = 0.45): UVPoint => {
  const dx = p.x - cx;
  const dy = p.y - cy;
  const len = Math.hypot(dx, dy);
  if (len < 1e-4) return { x: p.x, y: p.y };
  const scale = px / len;
  return { x: p.x + dx * scale, y: p.y + dy * scale };
};

export const FaceMesh3D = ({
  landmarkSet,
  imageWidth,
  imageHeight,
  imageUrl,
  imageRotation = 0,
  auxiliaryTextures,
  selectedLandmarkIds = EMPTY_IDS,
  camera: controlledCamera,
  onCameraChange,
  onBack,
  showDiagnostics,
  className,
}: FaceMesh3DProps) => {
  const expertMode = useExpertMode();
  const diagnosticsVisible = showDiagnostics ?? expertMode;
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });
  const containerRef = React.useRef<HTMLDivElement>(null);
  const glCanvasRef = React.useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = React.useRef<HTMLCanvasElement>(null);
  const rendererRef = React.useRef<WebGL2FaceRenderer | null>(null);
  const pointersRef = React.useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragRef = React.useRef<{ pointerId: number; x: number; y: number; yaw: number; pitch: number } | null>(null);
  const pinchRef = React.useRef<{ dist: number; zoom: number } | null>(null);

  const hasDense = (landmarkSet.mesh3d?.length ?? 0) >= CANONICAL_VERTEX_COUNT;
  const canTextured = Boolean(imageUrl && hasDense);
  const rotationDeg = typeof imageRotation === "number" && Number.isFinite(imageRotation) ? imageRotation : 0;

  const [internalCamera, setInternalCamera] = React.useState<Camera3D>(DEFAULT_CAMERA);
  const camera = controlledCamera ?? internalCamera;
  const cameraRef = React.useRef<Camera3D>(camera);
  cameraRef.current = camera;

  const updateCamera = React.useCallback(
    (updater: Camera3D | ((prev: Camera3D) => Camera3D)) => {
      const next = typeof updater === "function" ? updater(cameraRef.current) : updater;
      if (controlledCamera === undefined) {
        setInternalCamera(next);
      }
      onCameraChange?.(next);
    },
    [controlledCamera, onCameraChange],
  );

  const [size, setSize] = React.useState({ width: 420, height: 420 });
  const [renderMode, setRenderMode] = React.useState<Mesh3DRenderMode>(() => (canTextured ? "textured" : "wireframe"));
  const [loadedImage, setLoadedImage] = React.useState<{ url: string; img: HTMLImageElement } | null>(null);
  const [loadedLeft, setLoadedLeft] = React.useState<{ url: string; img: HTMLImageElement } | null>(null);
  const [loadedRight, setLoadedRight] = React.useState<{ url: string; img: HTMLImageElement } | null>(null);
  const [webglActive, setWebglActive] = React.useState(false);
  const [showContours, setShowContours] = React.useState(true);
  const [showLandmarks, setShowLandmarks] = React.useState(true);
  const [showProportions, setShowProportions] = React.useState(true);
  const [activeProportionId, setActiveProportionId] = React.useState<string | null>(null);
  const [expanded, setExpanded] = React.useState(false);
  const [rendererEpoch, setRendererEpoch] = React.useState(0);

  React.useEffect(() => {
    if (!expanded || typeof document === "undefined") return;
    const prevOverflow = document.body.style.overflow;
    const prevOverscroll = document.body.style.overscrollBehavior;
    document.body.style.overflow = "hidden";
    document.body.style.overscrollBehavior = "contain";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setExpanded(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.body.style.overscrollBehavior = prevOverscroll;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [expanded]);

  const prevCanTexturedRef = React.useRef(canTextured);
  React.useEffect(() => {
    const prev = prevCanTexturedRef.current;
    prevCanTexturedRef.current = canTextured;
    if (!canTextured && renderMode === "textured") {
      setRenderMode("wireframe");
    } else if (!prev && canTextured) {
      setRenderMode("textured");
    }
  }, [canTextured, renderMode]);

  React.useEffect(() => {
    if (!hasDense && (renderMode === "clay" || renderMode === "heatmap")) {
      setRenderMode("wireframe");
    }
  }, [hasDense, renderMode]);

  React.useEffect(() => {
    if (typeof Image === "undefined" || !imageUrl) {
      setLoadedImage(null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    const handleLoad = () => {
      if (cancelled) return;
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        setLoadedImage({ url: imageUrl, img });
      }
    };
    const handleError = () => {
      if (!cancelled) setLoadedImage(null);
    };
    img.addEventListener("load", handleLoad);
    img.addEventListener("error", handleError);
    img.src = imageUrl;
    if (img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
      handleLoad();
    }
    return () => {
      cancelled = true;
      img.removeEventListener("load", handleLoad);
      img.removeEventListener("error", handleError);
    };
  }, [imageUrl]);

  const leftAuxUrl = auxiliaryTextures?.left?.imageUrl ?? null;
  const rightAuxUrl = auxiliaryTextures?.right?.imageUrl ?? null;

  React.useEffect(() => {
    if (typeof Image === "undefined" || !leftAuxUrl) {
      setLoadedLeft(null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    const handleLoad = () => {
      if (!cancelled && img.naturalWidth > 0 && img.naturalHeight > 0) {
        setLoadedLeft({ url: leftAuxUrl, img });
      }
    };
    const handleError = () => {
      if (!cancelled) setLoadedLeft(null);
    };
    img.addEventListener("load", handleLoad);
    img.addEventListener("error", handleError);
    img.src = leftAuxUrl;
    if (img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) handleLoad();
    return () => {
      cancelled = true;
      img.removeEventListener("load", handleLoad);
      img.removeEventListener("error", handleError);
    };
  }, [leftAuxUrl]);

  React.useEffect(() => {
    if (typeof Image === "undefined" || !rightAuxUrl) {
      setLoadedRight(null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    const handleLoad = () => {
      if (!cancelled && img.naturalWidth > 0 && img.naturalHeight > 0) {
        setLoadedRight({ url: rightAuxUrl, img });
      }
    };
    const handleError = () => {
      if (!cancelled) setLoadedRight(null);
    };
    img.addEventListener("load", handleLoad);
    img.addEventListener("error", handleError);
    img.src = rightAuxUrl;
    if (img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) handleLoad();
    return () => {
      cancelled = true;
      img.removeEventListener("load", handleLoad);
      img.removeEventListener("error", handleError);
    };
  }, [rightAuxUrl]);

  const activePhoto = loadedImage && imageUrl && loadedImage.url === imageUrl ? loadedImage.img : null;
  const activeLeftPhoto = loadedLeft && leftAuxUrl && loadedLeft.url === leftAuxUrl ? loadedLeft.img : null;
  const activeRightPhoto = loadedRight && rightAuxUrl && loadedRight.url === rightAuxUrl ? loadedRight.img : null;

  const aspect = imageWidth && imageHeight && imageWidth > 0 && imageHeight > 0 ? imageWidth / imageHeight : 1;

  const vertices = React.useMemo(() => {
    const base = hasDense
      ? normalizeMesh3d(landmarkSet.mesh3d!, aspect)
      : fallbackMeshFromLandmarks(landmarkSet, { width: imageWidth, height: imageHeight });
    return rotationDeg % 360 === 0 ? base : base.map((v) => rotateModelZ(v, rotationDeg));
  }, [hasDense, landmarkSet, aspect, imageWidth, imageHeight, rotationDeg]);

  const normals = React.useMemo(
    () => (hasDense ? computeCanonicalVertexNormals(vertices, CANONICAL_FACE_TRIANGLES) : []),
    [hasDense, vertices],
  );

  const symmetryHeatmap = React.useMemo(
    () => (hasDense ? computeMesh3dSymmetryHeatmap(vertices) : null),
    [hasDense, vertices],
  );

  const meshUvs = React.useMemo<[number, number][]>(() => {
    if (!hasDense || !landmarkSet.mesh3d) return [];
    const out: [number, number][] = new Array(CANONICAL_VERTEX_COUNT);
    for (let i = 0; i < CANONICAL_VERTEX_COUNT; i++) {
      const p = landmarkSet.mesh3d[i];
      out[i] = p ? [p[0], p[1]] : [0.5, 0.5];
    }
    return out;
  }, [hasDense, landmarkSet.mesh3d]);

  const landmarks = React.useMemo(() => {
    const mapped = landmarksTo3d(landmarkSet, {
      width: imageWidth,
      height: imageHeight,
      labelFor: (id) => LANDMARK_BY_ID[id]?.abbr ?? id,
    });
    return rotationDeg % 360 === 0 ? mapped : mapped.map((l) => ({ ...l, point: rotateModelZ(l.point, rotationDeg) }));
  }, [landmarkSet, imageWidth, imageHeight, rotationDeg]);

  const landmarkById = React.useMemo(() => new Map(landmarks.map((l) => [l.id, l])), [landmarks]);
  const selectedSet = React.useMemo(() => new Set(selectedLandmarkIds), [selectedLandmarkIds]);

  // Measure container responsively.
  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        setSize({ width: el.clientWidth, height: el.clientHeight });
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [expanded]);

  // Initialize and cleanly dispose WebGL2 renderer when dense 468-pt mesh is available.
  React.useEffect(() => {
    const glCanvas = glCanvasRef.current;
    if (!glCanvas || !hasDense) {
      rendererRef.current?.dispose();
      rendererRef.current = null;
      setWebglActive(false);
      return;
    }
    const renderer = createWebGL2FaceRenderer(glCanvas, () => {
      setWebglActive(false);
    });
    rendererRef.current = renderer;
    setWebglActive(renderer !== null);
    if (renderer) {
      setRendererEpoch((n) => n + 1);
    }
    return () => {
      renderer?.dispose();
      if (rendererRef.current === renderer) {
        rendererRef.current = null;
      }
    };
  }, [hasDense, expanded]);

  const leftUvs = auxiliaryTextures?.left?.uvs;
  const rightUvs = auxiliaryTextures?.right?.uvs;

  // Upload geometry buffers whenever vertices, normals, UVs, symmetry, or WebGL2 context change.
  React.useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer || !webglActive || !hasDense) return;
    renderer.updateGeometry(vertices, normals, meshUvs, symmetryHeatmap?.perVertexDeviation ?? [], leftUvs, rightUvs);
  }, [webglActive, rendererEpoch, hasDense, vertices, normals, meshUvs, symmetryHeatmap, leftUvs, rightUvs]);

  // Upload photo texture when loaded or when WebGL2 context is recreated.
  React.useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer || !webglActive) return;
    renderer.updateTexture(activePhoto);
  }, [webglActive, rendererEpoch, activePhoto]);

  // Upload optional 3/4 left and right textures with automatic exposure equalization against front.
  React.useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer || !webglActive) return;
    const leftGain =
      activeLeftPhoto && leftUvs
        ? computeExposureGain(activePhoto, meshUvs, activeLeftPhoto, leftUvs, "left")
        : ([1, 1, 1] as [number, number, number]);
    const rightGain =
      activeRightPhoto && rightUvs
        ? computeExposureGain(activePhoto, meshUvs, activeRightPhoto, rightUvs, "right")
        : ([1, 1, 1] as [number, number, number]);
    renderer.updateAuxiliaryTextures({
      left: activeLeftPhoto ? { image: activeLeftPhoto, gain: leftGain } : undefined,
      right: activeRightPhoto ? { image: activeRightPhoto, gain: rightGain } : undefined,
    });
  }, [webglActive, rendererEpoch, activePhoto, meshUvs, activeLeftPhoto, leftUvs, activeRightPhoto, rightUvs]);

  // Wheel zoom (desktop).
  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY === 0) return;
      event.preventDefault();
      const delta = event.deltaY < 0 ? 0.1 : -0.1;
      updateCamera((c) => ({ ...c, zoom: clamp(Math.round((c.zoom + delta) * 100) / 100, 0.75, 1.8) }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [updateCamera, expanded]);

  // Render WebGL2 surface + 2D HUD overlay (or full Canvas2D fallback when WebGL2 is unavailable).
  React.useEffect(() => {
    const overlayCanvas = overlayCanvasRef.current;
    if (!overlayCanvas) return;
    const ctx = overlayCanvas.getContext("2d");
    if (!ctx) return;

    const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    const width = Math.max(200, size.width);
    const height = Math.max(200, size.height);
    overlayCanvas.width = Math.round(width * dpr);
    overlayCanvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const renderer = rendererRef.current;
    const useWebgl = Boolean(renderer && webglActive && hasDense && !renderer.isContextLost());

    if (useWebgl && renderer) {
      renderer.render({
        width,
        height,
        dpr,
        camera,
        mode: renderMode,
        hasTexture: activePhoto !== null,
      });
      ctx.clearRect(0, 0, width, height);
    } else {
      // Studio radial backdrop on Canvas2D fallback.
      const bg = ctx.createRadialGradient(
        width / 2,
        height * 0.45,
        20,
        width / 2,
        height / 2,
        Math.max(width, height) * 0.7,
      );
      bg.addColorStop(0, "#192130");
      bg.addColorStop(1, "#0b0f17");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);
    }

    const viewport = { width, height, padding: 0.36 };
    const projectedMesh = vertices.map((v) => rotateAndProject(v, camera, viewport));

    // Faint reference orbital ring to reinforce 3D spatial orientation.
    ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(width / 2, height * 0.86, width * 0.24 * camera.zoom, height * 0.04 * camera.zoom, 0, 0, Math.PI * 2);
    ctx.stroke();

    const meshRaw = landmarkSet.mesh3d;
    const isSurfaceMode =
      hasDense &&
      (renderMode === "clay" ||
        renderMode === "heatmap" ||
        (renderMode === "textured" && activePhoto !== null && meshRaw !== undefined));

    // Canvas2D fallback rendering for all 4 modes using the 852 canonical triangles.
    if (!useWebgl && hasDense) {
      if (renderMode === "textured" && activePhoto !== null && meshRaw !== undefined) {
        const imgW = activePhoto.naturalWidth;
        const imgH = activePhoto.naturalHeight;
        const projectedTris = projectTexturedMesh(vertices, CANONICAL_FACE_TRIANGLE_OBJECTS, camera, viewport);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";

        for (const { tri, p0, p1, p2, shade } of projectedTris) {
          const uv0 = meshRaw[tri.a];
          const uv1 = meshRaw[tri.b];
          const uv2 = meshRaw[tri.c];
          if (!uv0 || !uv1 || !uv2) continue;

          const src: [UVPoint, UVPoint, UVPoint] = [
            { x: uv0[0] * imgW, y: uv0[1] * imgH },
            { x: uv1[0] * imgW, y: uv1[1] * imgH },
            { x: uv2[0] * imgW, y: uv2[1] * imgH },
          ];
          const xform = computeAffineTransform(src, [p0, p1, p2]);
          if (!xform) continue;

          const cx = (p0.x + p1.x + p2.x) / 3;
          const cy = (p0.y + p1.y + p2.y) / 3;
          const e0 = expandTriangleVertex(p0, cx, cy, 0.45);
          const e1 = expandTriangleVertex(p1, cx, cy, 0.45);
          const e2 = expandTriangleVertex(p2, cx, cy, 0.45);

          ctx.save();
          ctx.beginPath();
          ctx.moveTo(e0.x, e0.y);
          ctx.lineTo(e1.x, e1.y);
          ctx.lineTo(e2.x, e2.y);
          ctx.closePath();
          ctx.clip();

          ctx.save();
          ctx.transform(xform[0], xform[1], xform[2], xform[3], xform[4], xform[5]);
          const minU = Math.max(0, Math.floor(Math.min(src[0].x, src[1].x, src[2].x) - 4));
          const minV = Math.max(0, Math.floor(Math.min(src[0].y, src[1].y, src[2].y) - 4));
          const maxU = Math.min(imgW, Math.ceil(Math.max(src[0].x, src[1].x, src[2].x) + 4));
          const maxV = Math.min(imgH, Math.ceil(Math.max(src[0].y, src[1].y, src[2].y) + 4));
          const sw = maxU - minU;
          const sh = maxV - minV;
          if (sw >= 1 && sh >= 1) {
            ctx.drawImage(activePhoto, minU, minV, sw, sh, minU, minV, sw, sh);
          } else {
            ctx.drawImage(activePhoto, 0, 0);
          }
          ctx.restore();

          const shadeAlpha = (1 - shade) * 0.45;
          if (shadeAlpha > 0.004) {
            ctx.fillStyle = `rgba(8, 12, 20, ${shadeAlpha.toFixed(3)})`;
            ctx.fillRect(0, 0, width, height);
          }
          ctx.restore();
        }
      } else if (renderMode === "clay" || renderMode === "heatmap") {
        const projectedTris = projectTexturedMesh(vertices, CANONICAL_FACE_TRIANGLE_OBJECTS, camera, viewport);
        const devs = symmetryHeatmap?.perVertexDeviation;
        for (const { tri, p0, p1, p2, shade } of projectedTris) {
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.closePath();
          if (renderMode === "heatmap" && devs) {
            const avgDev = ((devs[tri.a] ?? 0) + (devs[tri.b] ?? 0) + (devs[tri.c] ?? 0)) / 3;
            const [r, g, b] = asymmetryColorRgb(avgDev);
            const lit = 0.55 + shade * 0.45;
            ctx.fillStyle = `rgb(${Math.round(r * lit)}, ${Math.round(g * lit)}, ${Math.round(b * lit)})`;
          } else {
            const v = Math.round(112 + shade * 92);
            ctx.fillStyle = `rgb(${v}, ${Math.round(v * 0.98)}, ${Math.round(v * 0.95)})`;
          }
          ctx.fill();
        }
      } else {
        // Canonical wireframe edges in Canvas2D fallback.
        ctx.lineWidth = 0.65;
        for (let i = 0; i < CANONICAL_WIREFRAME_INDICES.length; i += 2) {
          const a = projectedMesh[CANONICAL_WIREFRAME_INDICES[i]!];
          const b = projectedMesh[CANONICAL_WIREFRAME_INDICES[i + 1]!];
          if (!a || !b) continue;
          const alpha = depthAlpha((a.z + b.z) / 2, 0.1, 0.42);
          ctx.strokeStyle = `rgba(125, 211, 252, ${alpha.toFixed(2)})`;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
    }

    // Symmetry midline axis indicator when in Symmetry Heatmap mode.
    if (renderMode === "heatmap" && hasDense && vertices[10] && vertices[152]) {
      const top = rotateAndProject(vertices[10]!, camera, viewport);
      const bot = rotateAndProject(vertices[152]!, camera, viewport);
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = "rgba(248, 250, 252, 0.65)";
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(top.x, top.y - 10);
      ctx.lineTo(bot.x, bot.y + 10);
      ctx.stroke();
      ctx.restore();
    }

    const strokeChain = (points: readonly ProjectedPoint[], closed: boolean, baseColor: string, lineWidth = 1.25) => {
      if (points.length < 2) return;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      const total = closed ? points.length : points.length - 1;
      const alphaScale = isSurfaceMode ? 0.56 : 1;
      for (let i = 0; i < total; i++) {
        const a = points[i]!;
        const b = points[(i + 1) % points.length]!;
        const alpha = depthAlpha((a.z + b.z) / 2, 0.22, 0.86) * alphaScale;
        ctx.strokeStyle = baseColor.replace("__A__", alpha.toFixed(2));
        ctx.lineWidth = isSurfaceMode ? lineWidth * 0.85 : lineWidth;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    };

    if (showContours) {
      if (hasDense) {
        for (const contour of MESH_CONTOURS) {
          const pts = contour.indices
            .map((idx) => projectedMesh[idx])
            .filter((pt): pt is ProjectedPoint => Boolean(pt));
          const color =
            contour.id.includes("eye") || contour.id.includes("lips")
              ? "rgba(125, 211, 252, __A__)"
              : "rgba(203, 213, 225, __A__)";
          strokeChain(pts, contour.closed, color, contour.id === "face-oval" ? 1.5 : 1.15);
        }
      } else {
        for (const chain of FALLBACK_CONTOUR_IDS) {
          const pts = chain.landmarkIds
            .map((id) => landmarkById.get(id))
            .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
            .map((entry) => rotateAndProject(entry.point, camera, viewport));
          strokeChain(pts, chain.closed, "rgba(186, 230, 253, __A__)", 1.35);
        }
      }
    }

    if (showProportions) {
      ctx.save();
      ctx.setLineDash([4, 4]);
      for (const link of PROPORTION_LINKS) {
        const a = landmarkById.get(link.from);
        const b = landmarkById.get(link.to);
        if (!a || !b) continue;
        const pa = rotateAndProject(a.point, camera, viewport);
        const pb = rotateAndProject(b.point, camera, viewport);
        const active = activeProportionId === link.id || selectedSet.has(link.from) || selectedSet.has(link.to);
        ctx.strokeStyle = active ? "rgba(245, 158, 11, 0.95)" : "rgba(45, 212, 191, 0.68)";
        ctx.lineWidth = active ? 2.2 : 1.3;
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();

        if (activeProportionId === link.id) {
          const mx = (pa.x + pb.x) / 2;
          const my = (pa.y + pb.y) / 2;
          ctx.save();
          ctx.setLineDash([]);
          ctx.font = "600 10px ui-sans-serif, system-ui, sans-serif";
          const labelW = ctx.measureText(link.label).width + 10;
          ctx.fillStyle = "rgba(9, 13, 22, 0.88)";
          ctx.fillRect(mx - labelW / 2, my - 10, labelW, 16);
          ctx.fillStyle = "#fcd34d";
          ctx.textAlign = "center";
          ctx.fillText(link.label, mx, my + 1);
          ctx.restore();
        }
      }
      ctx.restore();
    }

    if (showLandmarks) {
      const projectedLandmarks = landmarks
        .map((lm) => ({ lm, proj: rotateAndProject(lm.point, camera, viewport) }))
        .sort((a, b) => a.proj.z - b.proj.z);

      for (const { lm, proj } of projectedLandmarks) {
        const active = selectedSet.has(lm.id);
        const manual = lm.source !== "detected";
        const alpha = depthAlpha(proj.z, 0.45, 1);
        const radius = active ? 5 : manual ? 4 : 3.2;

        if (active) {
          ctx.fillStyle = "rgba(245, 158, 11, 0.28)";
          ctx.beginPath();
          ctx.arc(proj.x, proj.y, radius + 4, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.fillStyle = active
          ? "#f59e0b"
          : manual
            ? `rgba(139, 92, 246, ${alpha.toFixed(2)})`
            : `rgba(14, 165, 233, ${alpha.toFixed(2)})`;
        ctx.strokeStyle = "#090d16";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(proj.x, proj.y, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        if (active || (KEY_LABELS.has(lm.id) && proj.z > -0.25)) {
          ctx.font = "600 10px ui-sans-serif, system-ui, sans-serif";
          ctx.fillStyle = active ? "#fcd34d" : "rgba(226, 232, 240, 0.85)";
          ctx.fillText(lm.label, proj.x + radius + 4, proj.y + 3);
        }
      }
    }
  }, [
    camera,
    size,
    vertices,
    hasDense,
    webglActive,
    rendererEpoch,
    renderMode,
    activePhoto,
    symmetryHeatmap,
    landmarkSet.mesh3d,
    landmarks,
    landmarkById,
    selectedSet,
    showContours,
    showLandmarks,
    showProportions,
    activeProportionId,
  ]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    switch (e.key) {
      case "ArrowLeft":
        e.preventDefault();
        updateCamera((c) => ({ ...c, yawDeg: clamp(c.yawDeg - 8, -75, 75) }));
        break;
      case "ArrowRight":
        e.preventDefault();
        updateCamera((c) => ({ ...c, yawDeg: clamp(c.yawDeg + 8, -75, 75) }));
        break;
      case "ArrowUp":
        e.preventDefault();
        updateCamera((c) => ({ ...c, pitchDeg: clamp(c.pitchDeg + 6, -40, 40) }));
        break;
      case "ArrowDown":
        e.preventDefault();
        updateCamera((c) => ({ ...c, pitchDeg: clamp(c.pitchDeg - 6, -40, 40) }));
        break;
      case "+":
      case "=":
        e.preventDefault();
        updateCamera((c) => ({ ...c, zoom: clamp(Math.round((c.zoom + 0.15) * 100) / 100, 0.75, 1.8) }));
        break;
      case "-":
        e.preventDefault();
        updateCamera((c) => ({ ...c, zoom: clamp(Math.round((c.zoom - 0.15) * 100) / 100, 0.75, 1.8) }));
        break;
      case "0":
      case "r":
      case "R":
        e.preventDefault();
        updateCamera(DEFAULT_CAMERA);
        break;
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture?.(e.pointerId);

    if (pointersRef.current.size === 2) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      if (p1 && p2) {
        pinchRef.current = {
          dist: Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
          zoom: cameraRef.current.zoom,
        };
      }
      dragRef.current = null;
      return;
    }

    if (pointersRef.current.size === 1) {
      dragRef.current = {
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        yaw: cameraRef.current.yawDeg,
        pitch: cameraRef.current.pitchDeg,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2 && pinchRef.current) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      if (p1 && p2) {
        const dist = Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y));
        const ratio = dist / pinchRef.current.dist;
        const nextZoom = clamp(Math.round(pinchRef.current.zoom * ratio * 100) / 100, 0.75, 1.8);
        updateCamera((c) => ({ ...c, zoom: nextZoom }));
      }
      return;
    }

    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    updateCamera((c) => ({
      ...c,
      yawDeg: clamp(drag.yaw + (e.clientX - drag.x) * 0.45, -75, 75),
      pitchDeg: clamp(drag.pitch - (e.clientY - drag.y) * 0.35, -40, 40),
    }));
  };

  const handlePointerRelease = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchRef.current = null;
    }
    if (dragRef.current?.pointerId === e.pointerId) {
      dragRef.current = null;
    }
  };

  const meanAsymPct = symmetryHeatmap ? (symmetryHeatmap.meanAsymmetry * 100).toFixed(1) : null;
  const maxAsymPct = symmetryHeatmap ? (symmetryHeatmap.maxAsymmetry * 100).toFixed(1) : null;

  const viewer = (
    <div
      className={cn(expanded ? "flex min-h-0 flex-1 flex-col gap-2.5" : "flex flex-col gap-2", !expanded && className)}
      data-testid="face-mesh-3d"
    >
      <div
        className={
          expanded
            ? "relative min-h-0 w-full flex-1 overflow-hidden rounded-2xl"
            : "relative aspect-[4/5] min-h-[52svh] w-full overflow-hidden rounded-xl sm:aspect-square sm:min-h-[400px]"
        }
        style={{
          background: "radial-gradient(circle at 50% 45%, #192130 0%, #0b0f17 100%)",
          touchAction: "none",
          overscrollBehavior: "contain",
        }}
        data-testid="mesh-3d-stage"
      >
        <div
          ref={containerRef}
          tabIndex={0}
          role="application"
          aria-label="Interactive 3D face mesh preview. Drag or use arrow keys to rotate."
          onKeyDown={handleKeyDown}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerRelease}
          onPointerCancel={handlePointerRelease}
          style={{ touchAction: "none", overscrollBehavior: "contain" }}
          className="relative h-full w-full cursor-grab touch-none overscroll-contain rounded-xl focusring active:cursor-grabbing"
        >
          <canvas ref={glCanvasRef} className="pointer-events-none absolute inset-0 block h-full w-full touch-none" />
          <canvas
            ref={overlayCanvasRef}
            className="pointer-events-none absolute inset-0 block h-full w-full touch-none"
          />
        </div>
        {diagnosticsVisible && (
          <div className="pointer-events-none absolute left-2.5 top-2.5 flex max-w-[calc(100%-10rem)] flex-wrap items-center gap-1.5">
            <Badge tone={hasDense ? "measured" : "neutral"}>{hasDense ? "468-pt mesh" : "Landmark depth"}</Badge>
            {hasDense && (
              <span
                className="rounded bg-canvas/85 px-1.5 py-0.5 text-xs text-ink"
                data-testid="mesh-3d-renderer-badge"
              >
                {webglActive ? "WebGL2 · 852 tris" : "2D · 852 tris"}
              </span>
            )}
            <span className="rounded bg-canvas/85 px-1.5 py-0.5 text-xs text-muted">
              {`${Math.round(camera.yawDeg)}° · ${Math.round(camera.pitchDeg)}°`}
            </span>
          </div>
        )}
        <div
          className="absolute right-2.5 top-2.5 z-10 flex items-center gap-1.5"
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
        >
          <Button
            type="button"
            size="xs"
            variant="secondary"
            className="min-h-[38px] min-w-[38px] rounded-full px-2.5 shadow-sm sm:min-h-0 sm:min-w-0"
            data-testid="mesh-3d-fullscreen-toggle"
            aria-expanded={expanded}
            aria-label={expanded ? L("Exit full screen", "Zamknij pełny ekran") : L("Expand 3D view", "Pełny ekran 3D")}
            title={expanded ? L("Exit full screen", "Zamknij pełny ekran") : L("Expand 3D view", "Pełny ekran 3D")}
            leadingIcon={expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            onClick={(e) => {
              e.stopPropagation();
              setExpanded((prev) => !prev);
            }}
          />
          {onBack && (
            <Button
              type="button"
              size="xs"
              variant="secondary"
              className="min-h-[38px] rounded-full px-3 shadow-sm sm:min-h-0"
              data-testid="stage-2d-toggle"
              onClick={(e) => {
                e.stopPropagation();
                setExpanded(false);
                onBack();
              }}
            >
              {L("2D photo", "Zdjęcie 2D")}
            </Button>
          )}
        </div>
      </div>

      {/* Clearly separated, wrapping control groups below the 3D model (never covered by BottomNav). */}
      <div
        className={cn(
          "space-y-2.5 rounded-xl border border-line/60 bg-panel/80 p-2.5",
          expanded && "max-h-[38dvh] shrink-0 overflow-y-auto overscroll-contain",
        )}
        data-testid="mesh-3d-toolbar"
      >
        <div className="space-y-1.5">
          <div className="px-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted">{L("Mode", "Tryb")}</div>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={L("3D render mode", "Tryb 3D")}>
            <Button
              type="button"
              size="xs"
              className="min-h-[38px] whitespace-nowrap rounded-full px-3 sm:min-h-0"
              variant={renderMode === "textured" ? "primary" : "outline"}
              aria-pressed={renderMode === "textured"}
              disabled={!canTextured}
              title={
                canTextured
                  ? "Render your photograph onto the 3D face mesh"
                  : !hasDense
                    ? "Face 3D texture requires a 468-point mesh"
                    : "Face 3D texture requires the front photograph"
              }
              data-testid="mesh-3d-mode-textured"
              onClick={() => {
                if (canTextured) setRenderMode("textured");
              }}
            >
              Face 3D
            </Button>
            <Button
              type="button"
              size="xs"
              className="min-h-[38px] whitespace-nowrap rounded-full px-3 sm:min-h-0"
              variant={renderMode === "clay" ? "primary" : "outline"}
              aria-pressed={renderMode === "clay"}
              disabled={!hasDense}
              title={
                hasDense ? "Sculpted matte clay shader with smooth normals" : "Studio Clay requires a 468-point mesh"
              }
              data-testid="mesh-3d-mode-clay"
              onClick={() => {
                if (hasDense) setRenderMode("clay");
              }}
            >
              Studio Clay
            </Button>
            <Button
              type="button"
              size="xs"
              className="min-h-[38px] whitespace-nowrap rounded-full px-3 sm:min-h-0"
              variant={renderMode === "heatmap" ? "primary" : "outline"}
              aria-pressed={renderMode === "heatmap"}
              disabled={!hasDense}
              title={
                hasDense
                  ? "Visual 3D bilateral symmetry heatmap across 468 vertices"
                  : "Symmetry heatmap requires a 468-point mesh"
              }
              data-testid="mesh-3d-mode-heatmap"
              onClick={() => {
                if (hasDense) setRenderMode("heatmap");
              }}
            >
              Symmetry
            </Button>
            <Button
              type="button"
              size="xs"
              className="min-h-[38px] whitespace-nowrap rounded-full px-3 sm:min-h-0"
              variant={renderMode === "wireframe" ? "primary" : "outline"}
              aria-pressed={renderMode === "wireframe"}
              data-testid="mesh-3d-mode-wireframe"
              onClick={() => setRenderMode("wireframe")}
            >
              Wireframe
            </Button>
          </div>
        </div>

        <div className="space-y-1.5 border-t border-line/50 pt-2">
          <div className="px-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
            {L("View", "Widok")}
          </div>
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label={L("3D camera presets and zoom", "Ujęcia i przybliżenie 3D")}
          >
            {CAMERA_PRESETS.map((preset) => {
              const active =
                Math.abs(camera.yawDeg - preset.camera.yawDeg) < 2 &&
                Math.abs(camera.pitchDeg - preset.camera.pitchDeg) < 2;
              return (
                <Button
                  type="button"
                  key={preset.id}
                  size="xs"
                  className="min-h-[38px] whitespace-nowrap rounded-full px-3 sm:min-h-0"
                  variant={active ? "primary" : "secondary"}
                  onClick={() => updateCamera((c) => ({ ...preset.camera, zoom: c.zoom }))}
                >
                  {preset.label}
                </Button>
              );
            })}
            <div className="ml-auto flex items-center gap-1">
              <Button
                type="button"
                size="xs"
                className="min-h-[38px] min-w-[38px] rounded-full sm:min-h-0 sm:min-w-0"
                variant="ghost"
                aria-label="Zoom out 3D preview"
                leadingIcon={<ZoomOut className="h-3.5 w-3.5" />}
                onClick={() =>
                  updateCamera((c) => ({ ...c, zoom: clamp(Math.round((c.zoom - 0.15) * 100) / 100, 0.75, 1.8) }))
                }
              />
              <Button
                type="button"
                size="xs"
                className="min-h-[38px] min-w-[38px] rounded-full sm:min-h-0 sm:min-w-0"
                variant="ghost"
                aria-label="Zoom in 3D preview"
                leadingIcon={<ZoomIn className="h-3.5 w-3.5" />}
                onClick={() =>
                  updateCamera((c) => ({ ...c, zoom: clamp(Math.round((c.zoom + 0.15) * 100) / 100, 0.75, 1.8) }))
                }
              />
              <Button
                type="button"
                size="xs"
                className="min-h-[38px] min-w-[38px] rounded-full sm:min-h-0 sm:min-w-0"
                variant="ghost"
                aria-label="Reset 3D angle"
                leadingIcon={<RotateCcw className="h-3.5 w-3.5" />}
                onClick={() => updateCamera(DEFAULT_CAMERA)}
              />
            </div>
          </div>
        </div>

        <div className="space-y-1.5 border-t border-line/50 pt-2">
          <div className="px-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
            {L("Layers", "Warstwy")}
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={L("3D overlays", "Warstwy 3D")}>
            <Button
              type="button"
              size="xs"
              className="min-h-[38px] whitespace-nowrap rounded-full px-3 sm:min-h-0"
              variant={showContours ? "primary" : "outline"}
              aria-pressed={showContours}
              onClick={() => setShowContours((v) => !v)}
            >
              {L("Contours", "Kontury")}
            </Button>
            <Button
              type="button"
              size="xs"
              className="min-h-[38px] whitespace-nowrap rounded-full px-3 sm:min-h-0"
              variant={showLandmarks ? "primary" : "outline"}
              aria-pressed={showLandmarks}
              onClick={() => setShowLandmarks((v) => !v)}
            >
              {L("Landmarks", "Punkty")}
            </Button>
            <Button
              type="button"
              size="xs"
              className="min-h-[38px] whitespace-nowrap rounded-full px-3 sm:min-h-0"
              variant={showProportions ? "primary" : "outline"}
              aria-pressed={showProportions}
              onClick={() => {
                setShowProportions((v) => {
                  if (v) setActiveProportionId(null);
                  return !v;
                });
              }}
            >
              {L("Proportions", "Proporcje")}
            </Button>
          </div>
          {showProportions && PROPORTION_LINKS.length > 0 && (
            <div
              className="no-scrollbar flex flex-nowrap items-center gap-1 overflow-x-auto pt-1 sm:flex-wrap"
              role="group"
              aria-label="Highlight 3D proportion plane"
            >
              {PROPORTION_LINKS.map((link) => {
                const active = activeProportionId === link.id;
                return (
                  <button
                    key={link.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setActiveProportionId((curr) => (curr === link.id ? null : link.id))}
                    className={cn(
                      "min-h-[34px] shrink-0 whitespace-nowrap rounded-full border px-3 py-1 text-xs transition-colors focusring sm:min-h-0 sm:px-2.5 sm:py-0.5",
                      active
                        ? "border-accent bg-accent/15 font-medium text-ink"
                        : "border-border bg-panel text-muted hover:text-ink",
                    )}
                  >
                    {link.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {renderMode === "heatmap" && symmetryHeatmap && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-panel px-2.5 py-1.5 text-xs"
          data-testid="mesh-3d-symmetry-legend"
        >
          <div className="flex items-center gap-2">
            <span className="font-medium text-ink">3D Symmetry</span>
            <span
              className="inline-block h-2 w-20 rounded-full"
              style={{ background: "linear-gradient(90deg, #10b981 0%, #2dd4bf 35%, #f59e0b 70%, #f43f5e 100%)" }}
              aria-hidden="true"
            />
            <span className="text-muted">Low → High deviation</span>
          </div>
          <span className="text-muted">
            Mean {meanAsymPct}% · Peak {maxAsymPct}%
          </span>
        </div>
      )}

      {!canTextured && (
        <p className="px-1 text-xs leading-snug text-muted" data-testid="mesh-3d-mode-hint">
          {!hasDense
            ? L(
                "Wireframe active — Face 3D texture requires a dense 468-point mesh.",
                "Tryb szkieletu — tekstura Face 3D wymaga gęstej siatki 468 punktów.",
              )
            : L(
                "Wireframe active — Face 3D texture requires a front photograph.",
                "Tryb szkieletu — tekstura Face 3D wymaga zdjęcia z przodu.",
              )}
        </p>
      )}

      <p className="px-1 text-xs leading-snug text-muted" data-testid="mesh-3d-disclaimer">
        {L(
          "3D preview · visual only, not used for measurements. Drag, pinch, scroll, or use arrow keys to orbit.",
          "Podgląd 3D · wyłącznie wizualny, nie wpływa na pomiary. Przeciągnij, powiększ lub użyj strzałek, aby obrócić.",
        )}
      </p>
    </div>
  );

  if (expanded && typeof document !== "undefined") {
    return createPortal(
      <div
        data-testid="mesh-3d-fullscreen-modal"
        role="dialog"
        aria-modal="true"
        aria-label={L("3D face preview", "Podgląd twarzy 3D")}
        className="fixed inset-0 z-50 flex h-[100dvh] flex-col gap-2.5 overflow-hidden overscroll-contain bg-canvas/95 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-xl"
        style={{ overscrollBehavior: "contain" }}
      >
        {viewer}
      </div>,
      document.body,
    );
  }

  return viewer;
};
