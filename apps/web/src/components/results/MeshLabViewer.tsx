/**
 * Studio-grade WebGL2 viewer for reconstructed `.ply` (ASCII/binary_LE) and `.glb` (glTF 2.0) face meshes.
 *
 * Uses zero extra runtime dependencies: pairs our pure TypeScript `meshModelLoader` with a lightweight
 * WebGL2 3-point studio lighting shader supporting Vertex Colors / Textured, Studio Clay, and Wireframe.
 */
import * as React from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Maximize2, Minimize2, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { pickLocale, useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { parseMeshModel, type LoadedMeshModel, type MeshModelFormat } from "./meshModelLoader";

export type MeshLabRenderMode = "textured" | "clay" | "wireframe" | "normals" | "matcap";

export interface MeshLabCamera {
  yaw: number;
  pitch: number;
  zoom: number;
}

export interface MeshLabViewerHandle {
  capturePng: (options?: { background?: "studio" | "transparent" }) => string | null;
  resetCamera: () => void;
}

export interface MeshLabViewerProps {
  buffer: ArrayBuffer;
  format?: MeshModelFormat;
  preparsedModel?: LoadedMeshModel | null;
  engineLabel?: string;
  durationMs?: number | null;
  peakVramMb?: number | null;
  showDiagnostics?: boolean;
  mode?: MeshLabRenderMode;
  onModeChange?: (mode: MeshLabRenderMode) => void;
  availableModes?: readonly MeshLabRenderMode[];
  camera?: MeshLabCamera;
  onCameraChange?: (camera: MeshLabCamera) => void;
  hideFooterToolbar?: boolean;
  onBack?: () => void;
  onSwitchToCanonical?: () => void;
  className?: string;
}

const DEFAULT_CAMERA: MeshLabCamera = { yaw: 0, pitch: 0, zoom: 1 };
const DEFAULT_MODES: readonly MeshLabRenderMode[] = ["textured", "clay", "wireframe"];

function clampCamera(next: MeshLabCamera): MeshLabCamera {
  const yaw = Number.isFinite(next.yaw) ? next.yaw : 0;
  const pitch = Math.min(80, Math.max(-80, Number.isFinite(next.pitch) ? next.pitch : 0));
  const zoom = Math.min(3.5, Math.max(0.55, Number.isFinite(next.zoom) ? next.zoom : 1));
  return { yaw, pitch, zoom };
}

function renderModeToUniform(mode: MeshLabRenderMode): number {
  switch (mode) {
    case "textured":
      return 0;
    case "clay":
      return 1;
    case "wireframe":
      return 2;
    case "normals":
      return 3;
    case "matcap":
      return 4;
  }
}

const VERT_SRC = `#version 300 es
precision highp float;
in vec3 aPosition;
in vec3 aNormal;
in vec3 aColor;
uniform float uYaw;
uniform float uPitch;
uniform float uZoom;
uniform float uAspect;
out vec3 vNormal;
out vec3 vColor;
out vec3 vViewPos;

void main() {
  float cy = cos(uYaw);
  float sy = sin(uYaw);
  float cp = cos(uPitch);
  float sp = sin(uPitch);

  vec3 p1 = vec3(cy * aPosition.x + sy * aPosition.z, aPosition.y, -sy * aPosition.x + cy * aPosition.z);
  vec3 p2 = vec3(p1.x, cp * p1.y - sp * p1.z, sp * p1.y + cp * p1.z);

  vec3 n1 = vec3(cy * aNormal.x + sy * aNormal.z, aNormal.y, -sy * aNormal.x + cy * aNormal.z);
  vec3 n2 = normalize(vec3(n1.x, cp * n1.y - sp * n1.z, sp * n1.y + cp * n1.z));

  float dist = 3.2 / max(0.35, uZoom);
  vec3 viewPos = vec3(p2.x, p2.y, p2.z - dist);
  float fov = 1.65;
  gl_Position = vec4(viewPos.x * fov / max(0.3, uAspect), viewPos.y * fov, -viewPos.z * 0.25 - 0.5, -viewPos.z);
  vNormal = n2;
  vColor = aColor;
  vViewPos = viewPos;
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec3 vColor;
in vec3 vViewPos;
uniform int uMode;
uniform int uHasColor;
out vec4 fragColor;

void main() {
  vec3 n = normalize(gl_FrontFacing ? vNormal : -vNormal);
  vec3 v = normalize(-vViewPos);

  if (uMode == 2) {
    fragColor = vec4(0.16, 0.46, 0.94, 0.92);
    return;
  }

  if (uMode == 3) {
    fragColor = vec4(clamp(n * 0.5 + 0.5, 0.0, 1.0), 1.0);
    return;
  }

  if (uMode == 4) {
    // Procedural porcelain studio matcap driven purely by view-space normal
    vec2 muv = n.xy * 0.5 + 0.5;
    float baseDome = clamp(n.z * 0.55 + 0.45, 0.0, 1.0);
    vec3 ceramic = mix(vec3(0.32, 0.36, 0.44), vec3(0.92, 0.90, 0.87), pow(baseDome, 0.85));
    float softboxTop = smoothstep(0.45, 0.05, length((muv - vec2(0.36, 0.76)) * vec2(1.15, 1.75)));
    float softboxSide = smoothstep(0.42, 0.06, length((muv - vec2(0.76, 0.56)) * vec2(1.8, 1.15)));
    float catchlight = smoothstep(0.16, 0.02, length(muv - vec2(0.38, 0.72)));
    float fresnel = pow(1.0 - max(dot(n, v), 0.0), 3.0);
    vec3 col = ceramic
      + vec3(0.98, 0.97, 0.95) * (softboxTop * 0.36 + catchlight * 0.42)
      + vec3(0.76, 0.86, 1.0) * (softboxSide * 0.22 + fresnel * 0.32);
    fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    return;
  }

  // 3-point studio lighting (key, fill, rim)
  vec3 keyDir = normalize(vec3(0.55, 0.72, 0.82));
  vec3 fillDir = normalize(vec3(-0.78, 0.18, 0.45));
  vec3 rimDir = normalize(vec3(0.0, 0.48, -0.88));

  float key = max(dot(n, keyDir), 0.0);
  float fill = max(dot(n, fillDir), 0.0);
  float rim = pow(max(dot(n, rimDir), 0.0), 2.4);
  vec3 halfVec = normalize(keyDir + v);
  float spec = pow(max(dot(n, halfVec), 0.0), 36.0);

  vec3 base = (uMode == 0 && uHasColor == 1) ? vColor : vec3(0.84, 0.81, 0.78);
  vec3 lit;
  if (uMode == 0 && uHasColor == 1) {
    // Balanced softbox illumination that preserves true photographed / baked vertex RGB colors.
    vec3 ambient = base * 0.68;
    lit = ambient + base * (key * 0.28 + fill * 0.12) + vec3(0.98, 0.98, 1.0) * (rim * 0.08 + spec * 0.05);
  } else {
    // Sculptural matte studio clay with strong 3-point relief for inspecting pure geometry.
    vec3 ambient = base * 0.26;
    lit = ambient + base * (key * 0.76 + fill * 0.32) + vec3(0.95, 0.97, 1.0) * (rim * 0.28 + spec * 0.18);
  }
  fragColor = vec4(clamp(lit, 0.0, 1.0), 1.0);
}
`;

function buildWireframeIndices(indices: Uint32Array): Uint32Array {
  const out = new Uint32Array(indices.length * 2);
  let cursor = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]!;
    const b = indices[i + 1]!;
    const c = indices[i + 2]!;
    out[cursor++] = a;
    out[cursor++] = b;
    out[cursor++] = b;
    out[cursor++] = c;
    out[cursor++] = c;
    out[cursor++] = a;
  }
  return out;
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("Failed to create shader.");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? "shader error";
    gl.deleteShader(shader);
    throw new Error(log);
  }
  return shader;
}

export const MeshLabViewer = React.forwardRef<MeshLabViewerHandle, MeshLabViewerProps>(function MeshLabViewer(
  {
    buffer,
    format,
    preparsedModel,
    engineLabel = "UVFaceFusion",
    durationMs,
    peakVramMb,
    showDiagnostics = false,
    mode: controlledMode,
    onModeChange,
    availableModes = DEFAULT_MODES,
    camera: controlledCamera,
    onCameraChange,
    hideFooterToolbar = false,
    onBack,
    onSwitchToCanonical,
    className,
  },
  ref,
) {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });

  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const dragRef = React.useRef<{ id: number; x: number; y: number; yaw: number; pitch: number } | null>(null);
  const pointersRef = React.useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = React.useRef<{ dist: number; zoom: number } | null>(null);

  const [uncontrolledCamera, setUncontrolledCamera] = React.useState<MeshLabCamera>(DEFAULT_CAMERA);
  const [uncontrolledMode, setUncontrolledMode] = React.useState<MeshLabRenderMode>("textured");
  const [expanded, setExpanded] = React.useState(false);
  const [webglError, setWebglError] = React.useState<string | null>(null);

  const activeCamera = React.useMemo(
    () => clampCamera(controlledCamera ?? uncontrolledCamera),
    [controlledCamera, uncontrolledCamera],
  );
  const activeMode = controlledMode ?? uncontrolledMode;

  const cameraRef = React.useRef<MeshLabCamera>(activeCamera);
  cameraRef.current = activeCamera;

  const modeRef = React.useRef<MeshLabRenderMode>(activeMode);
  modeRef.current = activeMode;

  const updateCamera = React.useCallback(
    (nextOrUpdater: MeshLabCamera | ((prev: MeshLabCamera) => MeshLabCamera)) => {
      const prev = cameraRef.current;
      const next = clampCamera(typeof nextOrUpdater === "function" ? nextOrUpdater(prev) : nextOrUpdater);
      cameraRef.current = next;
      if (controlledCamera === undefined) {
        setUncontrolledCamera(next);
      }
      onCameraChange?.(next);
    },
    [controlledCamera, onCameraChange],
  );

  const updateMode = React.useCallback(
    (next: MeshLabRenderMode) => {
      modeRef.current = next;
      if (controlledMode === undefined) {
        setUncontrolledMode(next);
      }
      onModeChange?.(next);
    },
    [controlledMode, onModeChange],
  );

  const resetCamera = React.useCallback(() => {
    updateCamera(DEFAULT_CAMERA);
  }, [updateCamera]);

  const parsed = React.useMemo<{ model: LoadedMeshModel | null; error: string | null }>(() => {
    if (preparsedModel) {
      return { model: preparsedModel, error: null };
    }
    try {
      return { model: parseMeshModel(buffer, format), error: null };
    } catch (err) {
      return {
        model: null,
        error: err instanceof Error ? err.message : "Could not parse 3D model.",
      };
    }
  }, [buffer, format, preparsedModel]);

  const model = parsed.model;

  React.useEffect(() => {
    if (!expanded || typeof document === "undefined") return;
    const prevOverflow = document.body.style.overflow;
    const prevOverscroll = document.body.style.overscrollBehavior;
    document.body.style.overflow = "hidden";
    document.body.style.overscrollBehavior = "contain";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExpanded(false);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.body.style.overscrollBehavior = prevOverscroll;
      document.removeEventListener("keydown", onKey);
    };
  }, [expanded]);

  const drawRef = React.useRef<(() => void) | null>(null);

  React.useImperativeHandle(
    ref,
    () => ({
      capturePng: (options) => {
        const canvas = canvasRef.current;
        if (!canvas || !model || parsed.error || webglError) return null;
        try {
          drawRef.current?.();
          if (options?.background === "transparent") {
            return canvas.toDataURL("image/png");
          }
          if (typeof document === "undefined") return canvas.toDataURL("image/png");
          const out = document.createElement("canvas");
          out.width = canvas.width;
          out.height = canvas.height;
          const ctx = out.getContext("2d");
          if (!ctx) return canvas.toDataURL("image/png");
          const grad = ctx.createRadialGradient(
            out.width * 0.5,
            out.height * 0.3,
            out.width * 0.04,
            out.width * 0.5,
            out.height * 0.5,
            Math.max(out.width, out.height) * 0.72,
          );
          grad.addColorStop(0, "#f8fafc");
          grad.addColorStop(1, "#dce3ec");
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, out.width, out.height);
          ctx.drawImage(canvas, 0, 0);
          return out.toDataURL("image/png");
        } catch {
          return null;
        }
      },
      resetCamera,
    }),
    [model, parsed.error, webglError, resetCamera],
  );

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !model) return;
    const gl = canvas.getContext("webgl2", {
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    });
    if (!gl) {
      setWebglError(
        pickLocale(locale, {
          en: "WebGL2 is unavailable on this device.",
          pl: "WebGL2 jest niedostępny na tym urządzeniu.",
        }),
      );
      return;
    }
    setWebglError(null);

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    const bindAttr = (name: string, data: Float32Array, size: number) => {
      const loc = gl.getAttribLocation(program, name);
      if (loc === -1) return null;
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      return buf;
    };

    const posBuf = bindAttr("aPosition", model.positions, 3);
    const normBuf = bindAttr("aNormal", model.normals, 3);
    const colorData = model.colors ?? new Float32Array(model.positions.length).fill(0.86);
    const colorBuf = bindAttr("aColor", colorData, 3);

    const triBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, triBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, model.indices, gl.STATIC_DRAW);

    const wireIndices = model.indices.length > 0 ? buildWireframeIndices(model.indices) : new Uint32Array(0);
    const wireBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, wireBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, wireIndices, gl.STATIC_DRAW);

    const uYaw = gl.getUniformLocation(program, "uYaw");
    const uPitch = gl.getUniformLocation(program, "uPitch");
    const uZoom = gl.getUniformLocation(program, "uZoom");
    const uAspect = gl.getUniformLocation(program, "uAspect");
    const uMode = gl.getUniformLocation(program, "uMode");
    const uHasColor = gl.getUniformLocation(program, "uHasColor");

    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(rect.width * dpr));
      const h = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);

      gl.useProgram(program);
      gl.bindVertexArray(vao);
      const cam = cameraRef.current;
      const curMode = modeRef.current;
      gl.uniform1f(uYaw, (cam.yaw * Math.PI) / 180);
      gl.uniform1f(uPitch, (cam.pitch * Math.PI) / 180);
      gl.uniform1f(uZoom, cam.zoom);
      gl.uniform1f(uAspect, w / h);
      gl.uniform1i(uMode, renderModeToUniform(curMode));
      gl.uniform1i(uHasColor, model.colors ? 1 : 0);

      if (model.indices.length === 0) {
        gl.drawArrays(gl.POINTS, 0, model.vertexCount);
      } else if (curMode === "wireframe") {
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, wireBuf);
        gl.drawElements(gl.LINES, wireIndices.length, gl.UNSIGNED_INT, 0);
      } else {
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, triBuf);
        gl.drawElements(gl.TRIANGLES, model.indices.length, gl.UNSIGNED_INT, 0);
      }
    };

    drawRef.current = draw;
    draw();

    const ro = new ResizeObserver(() => draw());
    ro.observe(canvas);

    return () => {
      ro.disconnect();
      drawRef.current = null;
      if (posBuf) gl.deleteBuffer(posBuf);
      if (normBuf) gl.deleteBuffer(normBuf);
      if (colorBuf) gl.deleteBuffer(colorBuf);
      gl.deleteBuffer(triBuf);
      gl.deleteBuffer(wireBuf);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
    };
  }, [model, locale]);

  React.useEffect(() => {
    drawRef.current?.();
  }, [activeCamera.yaw, activeCamera.pitch, activeCamera.zoom, activeMode, expanded]);

  const modeLabel = (item: MeshLabRenderMode): string => {
    switch (item) {
      case "textured":
        return L("Full (Color)", "Pełny (Kolor)");
      case "clay":
        return L("Clay", "Glina");
      case "normals":
        return L("Normals", "Normalne");
      case "matcap":
        return L("Matcap", "Matcap");
      case "wireframe":
        return L("Wireframe", "Siatka");
    }
  };

  const content = (
    <div
      ref={wrapRef}
      data-testid="mesh-lab-viewer"
      className={cn(
        "relative flex flex-col overflow-hidden rounded-2xl border border-white/60 bg-gradient-to-b from-panel/95 to-canvas/95 shadow-sm backdrop-blur-xl",
        expanded && "fixed inset-0 z-50 rounded-none border-0 p-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]",
        className,
      )}
    >
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/60 px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {onBack && !expanded && (
            <button
              type="button"
              onClick={onBack}
              className="focusring inline-flex h-8 items-center gap-1 rounded-full border border-line/70 bg-panel px-2.5 text-xs font-medium text-ink hover:bg-raised"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
              <span>{L("2D", "2D")}</span>
            </button>
          )}
          <span className="truncate rounded-full bg-accent/12 px-2.5 py-1 text-xs font-semibold text-accent">
            {engineLabel}
          </span>
          {onSwitchToCanonical && (
            <button
              type="button"
              onClick={onSwitchToCanonical}
              className="focusring rounded-full border border-line/70 bg-panel px-2.5 py-1 text-xs font-medium text-muted hover:text-ink"
            >
              {L("Compare MediaPipe", "Porównaj MediaPipe")}
            </button>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label={L("Reset view", "Resetuj widok")}
            onClick={resetCamera}
            className="focusring flex h-8 w-8 items-center justify-center rounded-full border border-line/70 bg-panel text-ink hover:bg-raised"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden />
          </button>
          <button
            type="button"
            aria-label={expanded ? L("Exit fullscreen", "Zamknij pełny ekran") : L("Fullscreen", "Pełny ekran")}
            onClick={() => setExpanded((v) => !v)}
            className="focusring flex h-8 w-8 items-center justify-center rounded-full border border-line/70 bg-panel text-ink hover:bg-raised"
          >
            {expanded ? (
              <Minimize2 className="h-3.5 w-3.5" aria-hidden />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" aria-hidden />
            )}
          </button>
        </div>
      </div>

      {/* Viewport */}
      <div
        className={cn(
          "relative w-full select-none bg-[radial-gradient(circle_at_50%_30%,rgba(255,255,255,0.85),rgba(226,232,240,0.45))]",
          expanded ? "flex-1" : "h-[360px] sm:h-[420px]",
        )}
        style={{ touchAction: "none", overscrollBehavior: "contain" }}
      >
        {parsed.error || webglError ? (
          <div className="flex h-full items-center justify-center p-6 text-center text-sm text-bad">
            {parsed.error ?? webglError}
          </div>
        ) : (
          <canvas
            ref={canvasRef}
            tabIndex={0}
            aria-label={L(
              "Interactive 3D mesh viewport. Drag or use arrow keys to rotate, plus or minus to zoom, zero to reset.",
              "Interaktywny podgląd siatki 3D. Przeciągnij lub użyj strzałek, aby obracać, plus/minus do powiększenia, zero do resetu.",
            )}
            className="focusring h-full w-full cursor-grab active:cursor-grabbing"
            style={{ touchAction: "none" }}
            onKeyDown={(event) => {
              const step = event.shiftKey ? 15 : 6;
              if (event.key === "ArrowLeft") {
                event.preventDefault();
                updateCamera((cam) => ({ ...cam, yaw: cam.yaw - step }));
              } else if (event.key === "ArrowRight") {
                event.preventDefault();
                updateCamera((cam) => ({ ...cam, yaw: cam.yaw + step }));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                updateCamera((cam) => ({ ...cam, pitch: cam.pitch - step }));
              } else if (event.key === "ArrowDown") {
                event.preventDefault();
                updateCamera((cam) => ({ ...cam, pitch: cam.pitch + step }));
              } else if (event.key === "+" || event.key === "=") {
                event.preventDefault();
                updateCamera((cam) => ({ ...cam, zoom: cam.zoom + 0.2 }));
              } else if (event.key === "-" || event.key === "_") {
                event.preventDefault();
                updateCamera((cam) => ({ ...cam, zoom: cam.zoom - 0.2 }));
              } else if (event.key === "0") {
                event.preventDefault();
                resetCamera();
              }
            }}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture?.(event.pointerId);
              pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
              if (pointersRef.current.size === 1) {
                const cam = cameraRef.current;
                dragRef.current = {
                  id: event.pointerId,
                  x: event.clientX,
                  y: event.clientY,
                  yaw: cam.yaw,
                  pitch: cam.pitch,
                };
                pinchRef.current = null;
              } else if (pointersRef.current.size === 2) {
                const pts = Array.from(pointersRef.current.values());
                pinchRef.current = {
                  dist: Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y),
                  zoom: cameraRef.current.zoom,
                };
                dragRef.current = null;
              }
            }}
            onPointerMove={(event) => {
              if (!pointersRef.current.has(event.pointerId)) return;
              pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
              if (pointersRef.current.size === 2 && pinchRef.current) {
                const pts = Array.from(pointersRef.current.values());
                const dist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
                if (pinchRef.current.dist > 1) {
                  const nextZoom = pinchRef.current.zoom * (dist / pinchRef.current.dist);
                  updateCamera((cam) => ({ ...cam, zoom: nextZoom }));
                }
                return;
              }
              const drag = dragRef.current;
              if (!drag || drag.id !== event.pointerId) return;
              updateCamera((cam) => ({
                ...cam,
                yaw: drag.yaw + (event.clientX - drag.x) * 0.42,
                pitch: drag.pitch + (event.clientY - drag.y) * 0.36,
              }));
            }}
            onPointerUp={(event) => {
              pointersRef.current.delete(event.pointerId);
              if (dragRef.current?.id === event.pointerId) dragRef.current = null;
              if (pointersRef.current.size < 2) pinchRef.current = null;
            }}
            onPointerCancel={() => {
              pointersRef.current.clear();
              dragRef.current = null;
              pinchRef.current = null;
            }}
            onWheel={(event) => {
              event.preventDefault();
              updateCamera((cam) => ({ ...cam, zoom: cam.zoom + (event.deltaY < 0 ? 0.14 : -0.14) }));
            }}
          />
        )}

        {showDiagnostics && model && (
          <div className="pointer-events-none absolute left-2.5 top-2.5 flex flex-wrap gap-1.5 text-[11px] font-medium text-ink">
            <span className="rounded-full bg-panel/85 px-2.5 py-0.5 backdrop-blur-md">
              {model.format.toUpperCase()} · {model.vertexCount.toLocaleString()} v /{" "}
              {model.triangleCount.toLocaleString()} t
            </span>
            {durationMs != null && (
              <span className="rounded-full bg-panel/85 px-2.5 py-0.5 backdrop-blur-md">
                {(durationMs / 1000).toFixed(1)}s
              </span>
            )}
            {peakVramMb != null && (
              <span className="rounded-full bg-panel/85 px-2.5 py-0.5 backdrop-blur-md">
                {Math.round(peakVramMb)} MB VRAM
              </span>
            )}
          </div>
        )}
      </div>

      {/* Bottom Toolbar */}
      {!hideFooterToolbar && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/60 bg-panel/75 px-3 py-2 backdrop-blur-xl">
          <div
            className="inline-flex flex-wrap items-center gap-1 rounded-full border border-line/70 bg-canvas/70 p-0.5"
            role="group"
            aria-label={L("Render mode", "Tryb renderowania")}
          >
            {availableModes.map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={activeMode === item}
                onClick={() => updateMode(item)}
                className={cn(
                  "focusring rounded-full px-3 py-1 text-xs font-medium transition-colors",
                  activeMode === item ? "bg-ink text-canvas shadow-sm" : "text-muted hover:text-ink",
                )}
              >
                {modeLabel(item)}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              aria-label={L("Zoom out", "Pomniejsz")}
              onClick={() => updateCamera((cam) => ({ ...cam, zoom: cam.zoom - 0.25 }))}
              className="focusring flex h-8 w-8 items-center justify-center rounded-full border border-line/70 bg-panel text-ink hover:bg-raised"
            >
              <ZoomOut className="h-3.5 w-3.5" aria-hidden />
            </button>
            <button
              type="button"
              aria-label={L("Zoom in", "Powiększ")}
              onClick={() => updateCamera((cam) => ({ ...cam, zoom: cam.zoom + 0.25 }))}
              className="focusring flex h-8 w-8 items-center justify-center rounded-full border border-line/70 bg-panel text-ink hover:bg-raised"
            >
              <ZoomIn className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
        </div>
      )}
    </div>
  );

  if (expanded && typeof document !== "undefined") {
    return createPortal(content, document.body);
  }
  return content;
});

MeshLabViewer.displayName = "MeshLabViewer";
