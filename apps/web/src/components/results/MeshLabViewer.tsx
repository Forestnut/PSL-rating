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

export type MeshLabRenderMode = "textured" | "clay" | "wireframe";

export interface MeshLabViewerProps {
  buffer: ArrayBuffer;
  format?: MeshModelFormat;
  engineLabel?: string;
  durationMs?: number | null;
  peakVramMb?: number | null;
  showDiagnostics?: boolean;
  onBack?: () => void;
  onSwitchToCanonical?: () => void;
  className?: string;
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

  // 3-point studio lighting (key, fill, rim)
  vec3 keyDir = normalize(vec3(0.55, 0.72, 0.82));
  vec3 fillDir = normalize(vec3(-0.78, 0.18, 0.45));
  vec3 rimDir = normalize(vec3(0.0, 0.48, -0.88));

  float key = max(dot(n, keyDir), 0.0);
  float fill = max(dot(n, fillDir), 0.0);
  float rim = pow(max(dot(n, rimDir), 0.0), 2.4);
  vec3 halfVec = normalize(keyDir + v);
  float spec = pow(max(dot(n, halfVec), 0.0), 36.0);

  if (uMode == 2) {
    fragColor = vec4(0.16, 0.46, 0.94, 0.92);
    return;
  }

  vec3 base = (uMode == 0 && uHasColor == 1) ? vColor : vec3(0.87, 0.84, 0.81);
  vec3 ambient = base * 0.28;
  vec3 lit = ambient + base * (key * 0.78 + fill * 0.34) + vec3(0.95, 0.97, 1.0) * (rim * 0.30 + spec * (uMode == 1 ? 0.16 : 0.10));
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

export const MeshLabViewer = ({
  buffer,
  format,
  engineLabel = "UVFaceFusion",
  durationMs,
  peakVramMb,
  showDiagnostics = false,
  onBack,
  onSwitchToCanonical,
  className,
}: MeshLabViewerProps) => {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });

  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const dragRef = React.useRef<{ id: number; x: number; y: number; yaw: number; pitch: number } | null>(null);
  const pointersRef = React.useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = React.useRef<{ dist: number; zoom: number } | null>(null);

  const [yaw, setYaw] = React.useState(0);
  const [pitch, setPitch] = React.useState(0);
  const [zoom, setZoom] = React.useState(1);
  const [mode, setMode] = React.useState<MeshLabRenderMode>("textured");
  const [expanded, setExpanded] = React.useState(false);
  const [webglError, setWebglError] = React.useState<string | null>(null);

  const parsed = React.useMemo<{ model: LoadedMeshModel | null; error: string | null }>(() => {
    try {
      return { model: parseMeshModel(buffer, format), error: null };
    } catch (err) {
      return {
        model: null,
        error: err instanceof Error ? err.message : "Could not parse 3D model.",
      };
    }
  }, [buffer, format]);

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

  const stateRef = React.useRef({ yaw, pitch, zoom, mode });
  stateRef.current = { yaw, pitch, zoom, mode };

  const drawRef = React.useRef<(() => void) | null>(null);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !model) return;
    const gl = canvas.getContext("webgl2", { antialias: true, alpha: true });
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
    if (!program) return;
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
      const cur = stateRef.current;
      gl.uniform1f(uYaw, (cur.yaw * Math.PI) / 180);
      gl.uniform1f(uPitch, (cur.pitch * Math.PI) / 180);
      gl.uniform1f(uZoom, cur.zoom);
      gl.uniform1f(uAspect, w / h);
      gl.uniform1i(uMode, cur.mode === "textured" ? 0 : cur.mode === "clay" ? 1 : 2);
      gl.uniform1i(uHasColor, model.colors ? 1 : 0);

      if (model.indices.length === 0) {
        gl.drawArrays(gl.POINTS, 0, model.vertexCount);
      } else if (cur.mode === "wireframe") {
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
  }, [yaw, pitch, zoom, mode, expanded]);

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
            onClick={() => {
              setYaw(0);
              setPitch(0);
              setZoom(1);
            }}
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
            className="h-full w-full cursor-grab active:cursor-grabbing"
            style={{ touchAction: "none" }}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture?.(event.pointerId);
              pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
              if (pointersRef.current.size === 1) {
                dragRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, yaw, pitch };
                pinchRef.current = null;
              } else if (pointersRef.current.size === 2) {
                const pts = Array.from(pointersRef.current.values());
                pinchRef.current = {
                  dist: Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y),
                  zoom,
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
                  setZoom(Math.min(3.5, Math.max(0.55, pinchRef.current.zoom * (dist / pinchRef.current.dist))));
                }
                return;
              }
              const drag = dragRef.current;
              if (!drag || drag.id !== event.pointerId) return;
              setYaw(drag.yaw + (event.clientX - drag.x) * 0.42);
              setPitch(Math.min(60, Math.max(-60, drag.pitch + (event.clientY - drag.y) * 0.36)));
            }}
            onPointerUp={(event) => {
              pointersRef.current.delete(event.pointerId);
              if (dragRef.current?.id === event.pointerId) dragRef.current = null;
              if (pointersRef.current.size < 2) pinchRef.current = null;
            }}
            onPointerCancel={(event) => {
              pointersRef.current.delete(event.pointerId);
              dragRef.current = null;
              pinchRef.current = null;
            }}
            onWheel={(event) => {
              event.preventDefault();
              setZoom((z) => Math.min(3.5, Math.max(0.55, z + (event.deltaY < 0 ? 0.14 : -0.14))));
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
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/60 bg-panel/75 px-3 py-2 backdrop-blur-xl">
        <div
          className="inline-flex items-center gap-1 rounded-full border border-line/70 bg-canvas/70 p-0.5"
          role="group"
        >
          {(
            [
              { id: "textured", label: L("Color", "Kolor") },
              { id: "clay", label: L("Studio Clay", "Glina") },
              { id: "wireframe", label: L("Wireframe", "Siatka") },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={mode === item.id}
              onClick={() => setMode(item.id)}
              className={cn(
                "focusring rounded-full px-3 py-1 text-xs font-medium transition-colors",
                mode === item.id ? "bg-ink text-canvas shadow-sm" : "text-muted hover:text-ink",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            aria-label={L("Zoom out", "Pomniejsz")}
            onClick={() => setZoom((z) => Math.max(0.55, z - 0.25))}
            className="focusring flex h-8 w-8 items-center justify-center rounded-full border border-line/70 bg-panel text-ink hover:bg-raised"
          >
            <ZoomOut className="h-3.5 w-3.5" aria-hidden />
          </button>
          <button
            type="button"
            aria-label={L("Zoom in", "Powiększ")}
            onClick={() => setZoom((z) => Math.min(3.5, z + 0.25))}
            className="focusring flex h-8 w-8 items-center justify-center rounded-full border border-line/70 bg-panel text-ink hover:bg-raised"
          >
            <ZoomIn className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );

  if (expanded && typeof document !== "undefined") {
    return createPortal(content, document.body);
  }
  return content;
};
