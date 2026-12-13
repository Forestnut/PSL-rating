import * as React from "react";
import { RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Indicators";
import { cn } from "@/lib/utils";
import { LANDMARK_BY_ID } from "@facelab/domain/landmarks/catalog";
import type { LandmarkSet } from "@facelab/domain/landmarks/types";
import { clamp } from "@facelab/domain/geometry/point";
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
} from "@facelab/domain/geometry/mesh3d";

export interface FaceMesh3DProps {
  landmarkSet: LandmarkSet;
  imageWidth?: number;
  imageHeight?: number;
  selectedLandmarkIds?: readonly string[];
  onBack?: () => void;
  className?: string;
}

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

export const FaceMesh3D = ({
  landmarkSet,
  imageWidth,
  imageHeight,
  selectedLandmarkIds = EMPTY_IDS,
  onBack,
  className,
}: FaceMesh3DProps) => {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const dragRef = React.useRef<{ pointerId: number; x: number; y: number; yaw: number; pitch: number } | null>(null);

  const [camera, setCamera] = React.useState<Camera3D>(DEFAULT_CAMERA);
  const [size, setSize] = React.useState({ width: 420, height: 420 });
  const [showContours, setShowContours] = React.useState(true);
  const [showLandmarks, setShowLandmarks] = React.useState(true);
  const [showProportions, setShowProportions] = React.useState(true);

  const hasDense = (landmarkSet.mesh3d?.length ?? 0) >= 468;
  const aspect = imageWidth && imageHeight && imageWidth > 0 && imageHeight > 0 ? imageWidth / imageHeight : 1;

  const vertices = React.useMemo(
    () =>
      hasDense
        ? normalizeMesh3d(landmarkSet.mesh3d!, aspect)
        : fallbackMeshFromLandmarks(landmarkSet, { width: imageWidth, height: imageHeight }),
    [hasDense, landmarkSet, aspect, imageWidth, imageHeight],
  );

  const landmarks = React.useMemo(
    () =>
      landmarksTo3d(landmarkSet, {
        width: imageWidth,
        height: imageHeight,
        labelFor: (id) => LANDMARK_BY_ID[id]?.abbr ?? id,
      }),
    [landmarkSet, imageWidth, imageHeight],
  );

  const landmarkById = React.useMemo(() => new Map(landmarks.map((l) => [l.id, l])), [landmarks]);
  const selectedSet = React.useMemo(() => new Set(selectedLandmarkIds), [selectedLandmarkIds]);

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
  }, []);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    const width = Math.max(200, size.width);
    const height = Math.max(200, size.height);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Subtle radial backdrop so bright mesh contours pop clearly.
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

    const viewport = { width, height, padding: 0.36 };
    const projectedMesh = vertices.map((v) => rotateAndProject(v, camera, viewport));

    // Faint reference orbital ring to reinforce 3D spatial orientation.
    ctx.strokeStyle = "rgba(148, 163, 184, 0.12)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(width / 2, height * 0.86, width * 0.24 * camera.zoom, height * 0.04 * camera.zoom, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Dense point cloud when MediaPipe 468 mesh is present.
    if (hasDense) {
      for (const p of projectedMesh) {
        ctx.fillStyle = `rgba(148, 163, 184, ${depthAlpha(p.z, 0.14, 0.46).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 1.15, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const strokeChain = (points: readonly ProjectedPoint[], closed: boolean, baseColor: string, lineWidth = 1.25) => {
      if (points.length < 2) return;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      const total = closed ? points.length : points.length - 1;
      for (let i = 0; i < total; i++) {
        const a = points[i]!;
        const b = points[(i + 1) % points.length]!;
        const alpha = depthAlpha((a.z + b.z) / 2, 0.22, 0.86);
        ctx.strokeStyle = baseColor.replace("__A__", alpha.toFixed(2));
        ctx.lineWidth = lineWidth;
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
        const active = selectedSet.has(link.from) || selectedSet.has(link.to);
        ctx.strokeStyle = active ? "rgba(245, 158, 11, 0.9)" : "rgba(45, 212, 191, 0.65)";
        ctx.lineWidth = active ? 2 : 1.3;
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();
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
          ctx.fillStyle = active ? "#fcd34d" : "rgba(226, 232, 240, 0.82)";
          ctx.fillText(lm.label, proj.x + radius + 4, proj.y + 3);
        }
      }
    }
  }, [
    camera,
    size,
    vertices,
    hasDense,
    landmarks,
    landmarkById,
    selectedSet,
    showContours,
    showLandmarks,
    showProportions,
  ]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    switch (e.key) {
      case "ArrowLeft":
        e.preventDefault();
        setCamera((c) => ({ ...c, yawDeg: clamp(c.yawDeg - 8, -75, 75) }));
        break;
      case "ArrowRight":
        e.preventDefault();
        setCamera((c) => ({ ...c, yawDeg: clamp(c.yawDeg + 8, -75, 75) }));
        break;
      case "ArrowUp":
        e.preventDefault();
        setCamera((c) => ({ ...c, pitchDeg: clamp(c.pitchDeg + 6, -40, 40) }));
        break;
      case "ArrowDown":
        e.preventDefault();
        setCamera((c) => ({ ...c, pitchDeg: clamp(c.pitchDeg - 6, -40, 40) }));
        break;
      case "+":
      case "=":
        e.preventDefault();
        setCamera((c) => ({ ...c, zoom: clamp(Math.round((c.zoom + 0.15) * 100) / 100, 0.75, 1.8) }));
        break;
      case "-":
        e.preventDefault();
        setCamera((c) => ({ ...c, zoom: clamp(Math.round((c.zoom - 0.15) * 100) / 100, 0.75, 1.8) }));
        break;
      case "0":
      case "r":
      case "R":
        e.preventDefault();
        setCamera(DEFAULT_CAMERA);
        break;
    }
  };

  return (
    <div className={cn("flex flex-col gap-2", className)} data-testid="face-mesh-3d">
      <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-canvas">
        <div
          ref={containerRef}
          tabIndex={0}
          role="application"
          aria-label="Interactive 3D face mesh preview. Drag or use arrow keys to rotate."
          onKeyDown={handleKeyDown}
          onPointerDown={(e) => {
            dragRef.current = {
              pointerId: e.pointerId,
              x: e.clientX,
              y: e.clientY,
              yaw: camera.yawDeg,
              pitch: camera.pitchDeg,
            };
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }}
          onPointerMove={(e) => {
            const drag = dragRef.current;
            if (!drag || drag.pointerId !== e.pointerId) return;
            setCamera((c) => ({
              ...c,
              yawDeg: clamp(drag.yaw + (e.clientX - drag.x) * 0.45, -75, 75),
              pitchDeg: clamp(drag.pitch - (e.clientY - drag.y) * 0.35, -40, 40),
            }));
          }}
          onPointerUp={(e) => {
            if (dragRef.current?.pointerId === e.pointerId) dragRef.current = null;
          }}
          onPointerCancel={() => {
            dragRef.current = null;
          }}
          style={{ touchAction: "none" }}
          className="h-full w-full cursor-grab rounded-xl focusring active:cursor-grabbing"
        >
          <canvas ref={canvasRef} className="block h-full w-full" />
        </div>
        <div className="pointer-events-none absolute left-2.5 top-2.5 flex items-center gap-1.5">
          <Badge tone={hasDense ? "measured" : "neutral"}>{hasDense ? "468-pt mesh" : "Landmark depth"}</Badge>
          <span className="rounded bg-canvas/80 px-1.5 py-0.5 text-xs text-muted">
            {Math.round(camera.yawDeg)}° · {Math.round(camera.pitchDeg)}°
          </span>
        </div>
        {onBack && (
          <div
            className="absolute right-2.5 top-2.5 z-10"
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
          >
            <Button
              type="button"
              size="xs"
              variant="secondary"
              onClick={(e) => {
                e.stopPropagation();
                onBack();
              }}
            >
              2D photo
            </Button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-1.5 px-1">
        <div className="flex flex-wrap items-center gap-1">
          {CAMERA_PRESETS.map((preset) => {
            const active =
              Math.abs(camera.yawDeg - preset.camera.yawDeg) < 2 &&
              Math.abs(camera.pitchDeg - preset.camera.pitchDeg) < 2;
            return (
              <Button
                key={preset.id}
                size="xs"
                variant={active ? "primary" : "secondary"}
                onClick={() => setCamera((c) => ({ ...preset.camera, zoom: c.zoom }))}
              >
                {preset.label}
              </Button>
            );
          })}
          <Button
            size="xs"
            variant="ghost"
            aria-label="Zoom out 3D preview"
            leadingIcon={<ZoomOut className="h-3.5 w-3.5" />}
            onClick={() =>
              setCamera((c) => ({ ...c, zoom: clamp(Math.round((c.zoom - 0.15) * 100) / 100, 0.75, 1.8) }))
            }
          />
          <Button
            size="xs"
            variant="ghost"
            aria-label="Zoom in 3D preview"
            leadingIcon={<ZoomIn className="h-3.5 w-3.5" />}
            onClick={() =>
              setCamera((c) => ({ ...c, zoom: clamp(Math.round((c.zoom + 0.15) * 100) / 100, 0.75, 1.8) }))
            }
          />
          <Button
            size="xs"
            variant="ghost"
            aria-label="Reset 3D angle"
            leadingIcon={<RotateCcw className="h-3.5 w-3.5" />}
            onClick={() => setCamera(DEFAULT_CAMERA)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            size="xs"
            variant={showContours ? "primary" : "outline"}
            aria-pressed={showContours}
            onClick={() => setShowContours((v) => !v)}
          >
            Contours
          </Button>
          <Button
            size="xs"
            variant={showLandmarks ? "primary" : "outline"}
            aria-pressed={showLandmarks}
            onClick={() => setShowLandmarks((v) => !v)}
          >
            Landmarks
          </Button>
          <Button
            size="xs"
            variant={showProportions ? "primary" : "outline"}
            aria-pressed={showProportions}
            onClick={() => setShowProportions((v) => !v)}
          >
            Proportions
          </Button>
        </div>
      </div>

      <p className="px-1 text-xs leading-snug text-muted" data-testid="mesh-3d-disclaimer">
        3D preview · visual only, not used for measurements. Drag or use arrow keys to orbit.
      </p>
    </div>
  );
};
