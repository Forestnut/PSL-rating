/**
 * Zero-dependency WebGL2 renderer for FaceLab's 3D Face Studio.
 *
 * Uses the canonical 468-vertex / 852-triangle MediaPipe topology from `@facelab/domain`
 * (`CANONICAL_FACE_TRIANGLES`), smooth area-weighted vertex normals, and 3D bilateral
 * symmetry heatmap deviations. Its clip-space projection matches `rotateAndProject` in
 * `@facelab/domain/geometry/mesh3d` identically so 2D HUD overlays (landmarks, contours,
 * proportion callouts) align pixel-for-pixel with the WebGL2 surface.
 *
 * Strictly SSR-safe: returns `null` when WebGL2 is unavailable so callers seamlessly fall
 * back to the Canvas2D renderer.
 */
import type { Camera3D, Vec3 } from "@facelab/domain/geometry/mesh3d";
import { CANONICAL_FACE_TRIANGLES, CANONICAL_VERTEX_COUNT } from "@facelab/domain/geometry/mesh3dTopology";
import { clamp, toRad } from "@facelab/domain/geometry/point";

export type WebGL3DRenderMode = "textured" | "clay" | "heatmap" | "wireframe";

const CAMERA_DISTANCE = 3.8;
const VIEWPORT_FIT = 0.36;

/** Flat triangle index buffer (852 * 3 = 2556 indices) built once at module load. */
export const CANONICAL_TRIANGLE_INDICES: Uint16Array = (() => {
  const out = new Uint16Array(CANONICAL_FACE_TRIANGLES.length * 3);
  let offset = 0;
  for (const [a, b, c] of CANONICAL_FACE_TRIANGLES) {
    out[offset++] = a;
    out[offset++] = b;
    out[offset++] = c;
  }
  return out;
})();

/** Unique undirected edge pairs extracted from the 852 canonical triangles for wireframe lines. */
export const CANONICAL_WIREFRAME_INDICES: Uint16Array = (() => {
  const seen = new Set<number>();
  const edges: number[] = [];
  const pushEdge = (u: number, v: number) => {
    const a = u < v ? u : v;
    const b = u < v ? v : u;
    const key = a * 512 + b;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push(a, b);
  };
  for (const [a, b, c] of CANONICAL_FACE_TRIANGLES) {
    pushEdge(a, b);
    pushEdge(b, c);
    pushEdge(c, a);
  }
  return new Uint16Array(edges);
})();

/** Shared color ramp for 3D bilateral symmetry deviation (`0` = symmetric emerald, `1` = high deviation rose). */
export const asymmetryColorRgb = (t: number): [number, number, number] => {
  const x = clamp(t, 0, 1);
  if (x < 0.35) {
    const k = x / 0.35;
    // Emerald (#10b981) -> Teal-sky (#2dd4bf)
    return [Math.round(16 + (45 - 16) * k), Math.round(185 + (212 - 185) * k), Math.round(129 + (191 - 129) * k)];
  }
  if (x < 0.7) {
    const k = (x - 0.35) / 0.35;
    // Teal-sky (#2dd4bf) -> Amber (#f59e0b)
    return [Math.round(45 + (245 - 45) * k), Math.round(212 + (158 - 212) * k), Math.round(191 + (11 - 191) * k)];
  }
  const k = (x - 0.7) / 0.3;
  // Amber (#f59e0b) -> Rose (#f43f5e)
  return [Math.round(245 + (244 - 245) * k), Math.round(158 + (63 - 158) * k), Math.round(11 + (94 - 11) * k)];
};

const SURFACE_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in float a_asym;

uniform vec2 u_yawCS;    // (cos(yaw), sin(yaw))
uniform vec2 u_pitchCS;  // (cos(pitch), sin(pitch))
uniform float u_zoom;
uniform vec2 u_scale;    // (2 * scalePx / width, 2 * scalePx / height)

out vec3 v_normal;
out vec2 v_uv;
out float v_asym;
out float v_depth;

vec3 rotateView(vec3 p) {
  float rx = p.x * u_yawCS.x + p.z * u_yawCS.y;
  float ry = p.y;
  float rz = -p.x * u_yawCS.y + p.z * u_yawCS.x;
  float px = rx;
  float py = ry * u_pitchCS.x - rz * u_pitchCS.y;
  float pz = ry * u_pitchCS.y + rz * u_pitchCS.x;
  return vec3(px, py, pz);
}

void main() {
  vec3 vp = rotateView(a_pos);
  vec3 vn = normalize(rotateView(a_normal));
  float denom = max(0.5, 3.8 - vp.z);
  float cx = vp.x * 3.8 * u_zoom * u_scale.x;
  float cy = -vp.y * 3.8 * u_zoom * u_scale.y;
  float cz = (-vp.z / 3.0) * denom;
  gl_Position = vec4(cx, cy, cz, denom);
  v_normal = vn;
  v_uv = a_uv;
  v_asym = a_asym;
  v_depth = vp.z;
}
`;

const SURFACE_FS = `#version 300 es
precision highp float;

in vec3 v_normal;
in vec2 v_uv;
in float v_asym;
in float v_depth;

uniform int u_mode; // 0 = textured, 1 = clay, 2 = heatmap, 3 = wirebase
uniform int u_hasTex;
uniform sampler2D u_tex;

out vec4 outColor;

vec3 symmetryRamp(float t) {
  float x = clamp(t, 0.0, 1.0);
  vec3 c0 = vec3(0.063, 0.725, 0.506); // emerald
  vec3 c1 = vec3(0.176, 0.831, 0.749); // teal
  vec3 c2 = vec3(0.961, 0.620, 0.043); // amber
  vec3 c3 = vec3(0.957, 0.247, 0.369); // rose
  if (x < 0.35) return mix(c0, c1, x / 0.35);
  if (x < 0.70) return mix(c1, c2, (x - 0.35) / 0.35);
  return mix(c2, c3, (x - 0.70) / 0.30);
}

void main() {
  vec3 N = normalize(v_normal);
  if (!gl_FrontFacing) N = -N;

  // View direction is +Z in our rotated camera space (+x right, +y down, +z toward viewer).
  vec3 V = vec3(0.0, 0.0, 1.0);
  vec3 Lkey = normalize(vec3(0.42, -0.45, 0.78));
  vec3 Lfill = normalize(vec3(-0.55, 0.15, 0.60));

  float ndlKey = max(dot(N, Lkey), 0.0);
  float ndlFill = max(dot(N, Lfill), 0.0);
  float ndv = max(dot(N, V), 0.0);
  float rim = pow(1.0 - ndv, 2.6);

  if (u_mode == 3) {
    // Subtle dark sculpted silhouette behind wireframe edges so depth reads cleanly.
    float shade = 0.08 + 0.10 * ndlKey + 0.05 * rim;
    outColor = vec4(vec3(0.06, 0.09, 0.14) + vec3(shade * 0.45, shade * 0.58, shade * 0.72), 0.86);
    return;
  }

  if (u_mode == 0 && u_hasTex == 1) {
    vec3 albedo = texture(u_tex, clamp(v_uv, vec2(0.001), vec2(0.999))).rgb;
    float light = 0.74 + 0.28 * ndlKey + 0.10 * ndlFill;
    vec3 lit = albedo * light + vec3(0.07, 0.10, 0.14) * rim * 0.45;
    outColor = vec4(clamp(lit, 0.0, 1.0), 1.0);
    return;
  }

  if (u_mode == 2) {
    vec3 base = symmetryRamp(v_asym);
    float light = 0.46 + 0.48 * ndlKey + 0.18 * ndlFill;
    vec3 H = normalize(Lkey + V);
    float spec = pow(max(dot(N, H), 0.0), 28.0) * 0.16;
    vec3 col = base * light + vec3(spec) + vec3(0.14, 0.22, 0.28) * rim * 0.35;
    outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    return;
  }

  // Studio Clay (mode 1 or textured fallback without texture)
  vec3 clayBase = vec3(0.76, 0.74, 0.71);
  vec3 warmKey = vec3(1.00, 0.97, 0.93) * ndlKey * 0.68;
  vec3 coolFill = vec3(0.68, 0.78, 0.92) * ndlFill * 0.26;
  vec3 ambient = vec3(0.24, 0.26, 0.30);
  vec3 H = normalize(Lkey + V);
  float spec = pow(max(dot(N, H), 0.0), 32.0) * 0.18;
  vec3 rimCol = vec3(0.50, 0.72, 0.92) * rim * 0.24;
  vec3 col = clayBase * (ambient + warmKey + coolFill) + vec3(spec) + rimCol;
  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

const WIRE_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_pos;

uniform vec2 u_yawCS;
uniform vec2 u_pitchCS;
uniform float u_zoom;
uniform vec2 u_scale;

out float v_depth;

void main() {
  float rx = a_pos.x * u_yawCS.x + a_pos.z * u_yawCS.y;
  float ry = a_pos.y;
  float rz = -a_pos.x * u_yawCS.y + a_pos.z * u_yawCS.x;
  float px = rx;
  float py = ry * u_pitchCS.x - rz * u_pitchCS.y;
  float pz = ry * u_pitchCS.y + rz * u_pitchCS.x;

  float denom = max(0.5, 3.8 - pz);
  float cx = px * 3.8 * u_zoom * u_scale.x;
  float cy = -py * 3.8 * u_zoom * u_scale.y;
  float cz = (-pz / 3.0) * denom - 0.002 * denom;
  gl_Position = vec4(cx, cy, cz, denom);
  v_depth = pz;
}
`;

const WIRE_FS = `#version 300 es
precision highp float;

in float v_depth;
out vec4 outColor;

void main() {
  float alpha = clamp(0.18 + ((v_depth + 1.0) * 0.5) * 0.44, 0.14, 0.68);
  vec3 col = mix(vec3(0.48, 0.62, 0.78), vec3(0.49, 0.83, 0.98), clamp((v_depth + 0.6) * 0.8, 0.0, 1.0));
  outColor = vec4(col * alpha, alpha);
}
`;

const compileShader = (gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null => {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
};

const createProgram = (gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram | null => {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
};

export interface WebGL2FaceRenderer {
  updateGeometry: (
    vertices: readonly Vec3[],
    normals: readonly Vec3[],
    uvs: readonly [number, number][],
    asymmetry: readonly number[],
  ) => void;
  updateTexture: (image: HTMLImageElement | null) => void;
  render: (params: {
    width: number;
    height: number;
    dpr: number;
    camera: Camera3D;
    mode: WebGL3DRenderMode;
    hasTexture: boolean;
  }) => void;
  isContextLost: () => boolean;
  dispose: () => void;
}

export const createWebGL2FaceRenderer = (
  canvas: HTMLCanvasElement,
  onContextLost?: () => void,
): WebGL2FaceRenderer | null => {
  if (typeof window === "undefined" || typeof WebGL2RenderingContext === "undefined") {
    return null;
  }
  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = canvas.getContext("webgl2", {
      antialias: true,
      alpha: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
  } catch {
    return null;
  }
  if (!gl) return null;

  const surfaceProg = createProgram(gl, SURFACE_VS, SURFACE_FS);
  const wireProg = createProgram(gl, WIRE_VS, WIRE_FS);
  if (!surfaceProg || !wireProg) {
    if (surfaceProg) gl.deleteProgram(surfaceProg);
    if (wireProg) gl.deleteProgram(wireProg);
    return null;
  }

  const surfaceVao = gl.createVertexArray();
  const wireVao = gl.createVertexArray();
  const posBuf = gl.createBuffer();
  const normBuf = gl.createBuffer();
  const uvBuf = gl.createBuffer();
  const asymBuf = gl.createBuffer();
  const triIdxBuf = gl.createBuffer();
  const wireIdxBuf = gl.createBuffer();
  const texture = gl.createTexture();

  if (!surfaceVao || !wireVao || !posBuf || !normBuf || !uvBuf || !asymBuf || !triIdxBuf || !wireIdxBuf || !texture) {
    gl.deleteVertexArray(surfaceVao);
    gl.deleteVertexArray(wireVao);
    gl.deleteBuffer(posBuf);
    gl.deleteBuffer(normBuf);
    gl.deleteBuffer(uvBuf);
    gl.deleteBuffer(asymBuf);
    gl.deleteBuffer(triIdxBuf);
    gl.deleteBuffer(wireIdxBuf);
    gl.deleteTexture(texture);
    gl.deleteProgram(surfaceProg);
    gl.deleteProgram(wireProg);
    return null;
  }

  // Surface VAO setup
  gl.bindVertexArray(surfaceVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

  gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

  gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);

  gl.bindBuffer(gl.ARRAY_BUFFER, asymBuf);
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 0, 0);

  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, triIdxBuf);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, CANONICAL_TRIANGLE_INDICES, gl.STATIC_DRAW);

  // Wireframe VAO setup
  gl.bindVertexArray(wireVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, wireIdxBuf);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, CANONICAL_WIREFRAME_INDICES, gl.STATIC_DRAW);

  gl.bindVertexArray(null);

  // Texture defaults
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([180, 175, 170, 255]));
  gl.bindTexture(gl.TEXTURE_2D, null);

  const sLoc = {
    yawCS: gl.getUniformLocation(surfaceProg, "u_yawCS"),
    pitchCS: gl.getUniformLocation(surfaceProg, "u_pitchCS"),
    zoom: gl.getUniformLocation(surfaceProg, "u_zoom"),
    scale: gl.getUniformLocation(surfaceProg, "u_scale"),
    mode: gl.getUniformLocation(surfaceProg, "u_mode"),
    hasTex: gl.getUniformLocation(surfaceProg, "u_hasTex"),
    tex: gl.getUniformLocation(surfaceProg, "u_tex"),
  };

  const wLoc = {
    yawCS: gl.getUniformLocation(wireProg, "u_yawCS"),
    pitchCS: gl.getUniformLocation(wireProg, "u_pitchCS"),
    zoom: gl.getUniformLocation(wireProg, "u_zoom"),
    scale: gl.getUniformLocation(wireProg, "u_scale"),
  };

  const posArray = new Float32Array(CANONICAL_VERTEX_COUNT * 3);
  const normArray = new Float32Array(CANONICAL_VERTEX_COUNT * 3);
  const uvArray = new Float32Array(CANONICAL_VERTEX_COUNT * 2);
  const asymArray = new Float32Array(CANONICAL_VERTEX_COUNT);

  let disposed = false;
  let contextLost = false;
  let hasGeometry = false;
  let textureReady = false;

  const handleContextLost = (e: Event) => {
    e.preventDefault();
    contextLost = true;
    onContextLost?.();
  };
  canvas.addEventListener("webglcontextlost", handleContextLost);

  return {
    updateGeometry(vertices, normals, uvs, asymmetry) {
      if (disposed || contextLost || vertices.length < CANONICAL_VERTEX_COUNT) {
        hasGeometry = false;
        return;
      }
      for (let i = 0; i < CANONICAL_VERTEX_COUNT; i++) {
        const v = vertices[i]!;
        const n = normals[i] ?? { x: 0, y: 0, z: 1 };
        const uv = uvs[i] ?? [0.5, 0.5];
        posArray[i * 3] = v.x;
        posArray[i * 3 + 1] = v.y;
        posArray[i * 3 + 2] = v.z;
        normArray[i * 3] = n.x;
        normArray[i * 3 + 1] = n.y;
        normArray[i * 3 + 2] = n.z;
        uvArray[i * 2] = uv[0];
        uvArray[i * 2 + 1] = uv[1];
        asymArray[i] = asymmetry[i] ?? 0;
      }

      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, posArray, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
      gl.bufferData(gl.ARRAY_BUFFER, normArray, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
      gl.bufferData(gl.ARRAY_BUFFER, uvArray, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, asymBuf);
      gl.bufferData(gl.ARRAY_BUFFER, asymArray, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      hasGeometry = true;
    },

    updateTexture(image) {
      if (disposed || contextLost) return;
      if (!image || image.naturalWidth <= 0 || image.naturalHeight <= 0) {
        textureReady = false;
        return;
      }
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        textureReady = true;
      } catch {
        textureReady = false;
      }
      gl.bindTexture(gl.TEXTURE_2D, null);
    },

    render({ width, height, dpr, camera, mode, hasTexture }) {
      if (disposed || contextLost || !hasGeometry) return;
      const w = Math.max(200, Math.round(width));
      const h = Math.max(200, Math.round(height));
      const targetW = Math.round(w * dpr);
      const targetH = Math.round(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      gl.viewport(0, 0, targetW, targetH);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.CULL_FACE);

      const yaw = toRad(clamp(camera.yawDeg, -85, 85));
      const pitch = toRad(clamp(camera.pitchDeg, -60, 60));
      const zoom = clamp(camera.zoom, 0.5, 2.5);
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const cosP = Math.cos(pitch);
      const sinP = Math.sin(pitch);

      const minDim = Math.min(w, h);
      const scalePx = minDim * VIEWPORT_FIT;
      const scaleX = (2 * scalePx) / w;
      const scaleY = (2 * scalePx) / h;

      const modeInt = mode === "textured" ? 0 : mode === "clay" ? 1 : mode === "heatmap" ? 2 : 3;

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      // Draw surface pass (in wireframe mode, draw subtle depth-buffered dark silhouette first).
      if (mode === "wireframe") {
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(1.0, 1.0);
      } else {
        gl.disable(gl.POLYGON_OFFSET_FILL);
      }

      gl.useProgram(surfaceProg);
      gl.bindVertexArray(surfaceVao);
      gl.uniform2f(sLoc.yawCS, cosY, sinY);
      gl.uniform2f(sLoc.pitchCS, cosP, sinP);
      gl.uniform1f(sLoc.zoom, zoom);
      gl.uniform2f(sLoc.scale, scaleX, scaleY);
      gl.uniform1i(sLoc.mode, modeInt);
      gl.uniform1i(sLoc.hasTex, hasTexture && textureReady ? 1 : 0);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(sLoc.tex, 0);

      gl.drawElements(gl.TRIANGLES, CANONICAL_TRIANGLE_INDICES.length, gl.UNSIGNED_SHORT, 0);

      if (mode === "wireframe") {
        gl.disable(gl.POLYGON_OFFSET_FILL);
        gl.useProgram(wireProg);
        gl.bindVertexArray(wireVao);
        gl.uniform2f(wLoc.yawCS, cosY, sinY);
        gl.uniform2f(wLoc.pitchCS, cosP, sinP);
        gl.uniform1f(wLoc.zoom, zoom);
        gl.uniform2f(wLoc.scale, scaleX, scaleY);
        gl.drawElements(gl.LINES, CANONICAL_WIREFRAME_INDICES.length, gl.UNSIGNED_SHORT, 0);
      }

      gl.bindVertexArray(null);
    },

    isContextLost() {
      return contextLost || gl.isContextLost();
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      try {
        gl.deleteVertexArray(surfaceVao);
        gl.deleteVertexArray(wireVao);
        gl.deleteBuffer(posBuf);
        gl.deleteBuffer(normBuf);
        gl.deleteBuffer(uvBuf);
        gl.deleteBuffer(asymBuf);
        gl.deleteBuffer(triIdxBuf);
        gl.deleteBuffer(wireIdxBuf);
        gl.deleteTexture(texture);
        gl.deleteProgram(surfaceProg);
        gl.deleteProgram(wireProg);
      } catch {
        // Ignore teardown errors when context was already lost.
      }
    },
  };
};

export { CAMERA_DISTANCE, VIEWPORT_FIT };
