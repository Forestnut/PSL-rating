/**
 * Zero-dependency WebGL2 renderer for FaceLab's 3D Face Studio.
 *
 * Uses the canonical 468-vertex / 852-triangle MediaPipe topology from `@facelab/domain`
 * (`CANONICAL_FACE_TRIANGLES`), smooth area-weighted vertex normals, normal-weighted multi-angle
 * texture blending (front + left/right 3/4 views), boundary edge feathering, local ambient
 * occlusion, and 3D bilateral symmetry heatmap deviations. Its clip-space projection matches
 * `rotateAndProject` in `@facelab/domain/geometry/mesh3d` identically so 2D HUD overlays align
 * pixel-for-pixel with the WebGL2 surface.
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

/** Adjacency list per canonical vertex (built once at module load). */
const CANONICAL_NEIGHBORS: readonly (readonly number[])[] = (() => {
  const sets = Array.from({ length: CANONICAL_VERTEX_COUNT }, () => new Set<number>());
  for (const [a, b, c] of CANONICAL_FACE_TRIANGLES) {
    sets[a]!.add(b);
    sets[a]!.add(c);
    sets[b]!.add(a);
    sets[b]!.add(c);
    sets[c]!.add(a);
    sets[c]!.add(b);
  }
  return sets.map((s) => Array.from(s));
})();

/**
 * Smooth boundary-distance mask (`0.0` on outer silhouette boundary -> `1.0` inside face)
 * computed from manifold boundary edges of `CANONICAL_FACE_TRIANGLES`. Used to feather the outer
 * 3D face mask cleanly and inset grazing silhouette UVs away from background/hair bleed.
 */
export const CANONICAL_EDGE_MASK: Float32Array = (() => {
  const edgeCounts = new Map<number, number>();
  const countEdge = (u: number, v: number) => {
    const a = u < v ? u : v;
    const b = u < v ? v : u;
    const key = a * 512 + b;
    edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
  };
  for (const [a, b, c] of CANONICAL_FACE_TRIANGLES) {
    countEdge(a, b);
    countEdge(b, c);
    countEdge(c, a);
  }

  const dist = new Int8Array(CANONICAL_VERTEX_COUNT).fill(-1);
  const queue: number[] = [];
  for (const [key, count] of edgeCounts.entries()) {
    if (count !== 1) continue;
    const a = Math.floor(key / 512);
    const b = key % 512;
    if (dist[a] === -1) {
      dist[a] = 0;
      queue.push(a);
    }
    if (dist[b] === -1) {
      dist[b] = 0;
      queue.push(b);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const u = queue[head++]!;
    const d = dist[u]!;
    if (d >= 3) continue;
    for (const v of CANONICAL_NEIGHBORS[u]!) {
      if (dist[v] === -1) {
        dist[v] = d + 1;
        queue.push(v);
      }
    }
  }

  const mask = new Float32Array(CANONICAL_VERTEX_COUNT);
  for (let i = 0; i < CANONICAL_VERTEX_COUNT; i++) {
    const d = dist[i]!;
    mask[i] = d === 0 ? 0.0 : d === 1 ? 0.62 : d === 2 ? 0.9 : 1.0;
  }
  return mask;
})();

/**
 * Slightly pulls outermost silhouette UVs toward the face centroid so background or hair pixels
 * adjacent to MediaPipe's outer oval do not stretch along the cheeks and jawline when orbited.
 */
export const insetBoundaryUvs = (uvs: readonly [number, number][], insetAmount = 0.016): [number, number][] => {
  if (uvs.length === 0) return [];
  let cx = 0;
  let cy = 0;
  let count = 0;
  for (let i = 0; i < uvs.length; i++) {
    const uv = uvs[i];
    if (!uv || !Number.isFinite(uv[0]) || !Number.isFinite(uv[1])) continue;
    cx += uv[0];
    cy += uv[1];
    count += 1;
  }
  if (count === 0) return uvs.map(([u, v]) => [u, v]);
  cx /= count;
  cy /= count;

  return uvs.map((uv, idx) => {
    const edge = idx < CANONICAL_EDGE_MASK.length ? CANONICAL_EDGE_MASK[idx]! : 1;
    const pull = edge < 0.95 ? insetAmount * (1 - edge) : 0;
    if (pull <= 0) return [uv[0], uv[1]];
    return [clamp(uv[0] + (cx - uv[0]) * pull, 0.001, 0.999), clamp(uv[1] + (cy - uv[1]) * pull, 0.001, 0.999)];
  });
};

/**
 * Computes subtle per-vertex local ambient occlusion (`0.72..1.0`) from mesh concavity relative to
 * each vertex's 1-ring neighborhood so orbital hollows, nasal creases, and jaw contours read crisply.
 */
export const computeVertexAmbientOcclusion = (vertices: readonly Vec3[]): Float32Array => {
  const ao = new Float32Array(CANONICAL_VERTEX_COUNT).fill(1);
  if (vertices.length < CANONICAL_VERTEX_COUNT) return ao;

  for (let i = 0; i < CANONICAL_VERTEX_COUNT; i++) {
    const v = vertices[i]!;
    const neighbors = CANONICAL_NEIGHBORS[i]!;
    if (neighbors.length === 0) continue;
    let avgZ = 0;
    for (const nIdx of neighbors) {
      avgZ += vertices[nIdx]!.z;
    }
    avgZ /= neighbors.length;
    // Positive delta when vertex sits recessed behind its local neighborhood.
    const concavity = Math.max(0, avgZ - v.z);
    ao[i] = clamp(1 - concavity * 4.5, 0.72, 1);
  }
  return ao;
};

/**
 * Mirror-invariant classifier determining which cheek side (`"left"` = `-x` model side, `"right"` =
 * `+x` model side) a 3/4 capture faces directly, by comparing nose-tip (`1`) distance to cheek edges
 * (`234` vs `454`) in that capture's own normalized 468-pt mesh coordinates.
 */
export const detectAngleTextureSide = (
  mesh3d: readonly (readonly [number, number, number])[] | readonly [number, number][] | undefined,
): "left" | "right" | null => {
  if (!mesh3d || mesh3d.length < 455) return null;
  const nose = mesh3d[1];
  const negCheek = mesh3d[234];
  const posCheek = mesh3d[454];
  if (!nose || !negCheek || !posCheek) return null;
  const negSpan = Math.abs(nose[0] - negCheek[0]);
  const posSpan = Math.abs(posCheek[0] - nose[0]);
  if (!Number.isFinite(negSpan) || !Number.isFinite(posSpan)) return null;
  if (negSpan > posSpan * 1.15 && negSpan > 0.04) return "left";
  if (posSpan > negSpan * 1.15 && posSpan > 0.04) return "right";
  return null;
};

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Pure TypeScript reference for the WebGL2 fragment shader's normal-based multi-angle texture blend
 * weights `[wFront, wLeft, wRight]` summing to `1.0`.
 */
export const computeNormalBlendWeights = (
  nx: number,
  ny: number,
  nz: number,
  hasLeft: boolean,
  hasRight: boolean,
): [number, number, number] => {
  const len = Math.hypot(nx, ny, nz) || 1;
  const mx = nx / len;
  const mz = nz / len;

  const wFront = Math.pow(Math.max(mz, 0), 1.45) + 0.04;
  const wLeft = hasLeft ? Math.pow(Math.max(-mx, 0), 1.3) * smoothstep(0.08, 0.44, -mx) * 1.85 : 0;
  const wRight = hasRight ? Math.pow(Math.max(mx, 0), 1.3) * smoothstep(0.08, 0.44, mx) * 1.85 : 0;
  const sum = Math.max(wFront + wLeft + wRight, 1e-4);
  return [wFront / sum, wLeft / sum, wRight / sum];
};

const CHEEK_SAMPLE_INDICES: Record<"left" | "right", readonly number[]> = {
  left: [50, 101, 118, 119, 123, 147, 187, 205, 207, 213, 192, 138, 135, 169],
  right: [280, 330, 347, 348, 352, 376, 411, 425, 427, 433, 416, 367, 364, 394],
};

/**
 * Computes per-channel RGB gain `[r, g, b]` to match a 3/4 side photograph's exposure & white
 * balance to the front photograph across shared mid-cheek vertices so multi-angle blends are seamless.
 */
export const computeExposureGain = (
  frontImage: HTMLImageElement | null,
  frontUvs: readonly [number, number][],
  sideImage: HTMLImageElement | null,
  sideUvs: readonly [number, number][],
  side: "left" | "right",
): [number, number, number] => {
  if (
    typeof document === "undefined" ||
    !frontImage ||
    !sideImage ||
    frontImage.naturalWidth <= 0 ||
    sideImage.naturalWidth <= 0 ||
    frontUvs.length < 468 ||
    sideUvs.length < 468
  ) {
    return [1, 1, 1];
  }
  try {
    const sampleMean = (img: HTMLImageElement, uvs: readonly [number, number][]) => {
      const size = 128;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, size, size);
      const data = ctx.getImageData(0, 0, size, size).data;
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (const idx of CHEEK_SAMPLE_INDICES[side]) {
        const uv = uvs[idx];
        if (!uv) continue;
        const x = clamp(Math.round(uv[0] * (size - 1)), 0, size - 1);
        const y = clamp(Math.round(uv[1] * (size - 1)), 0, size - 1);
        const off = (y * size + x) * 4;
        r += data[off]!;
        g += data[off + 1]!;
        b += data[off + 2]!;
        n += 1;
      }
      return n > 0 ? [r / n, g / n, b / n] : null;
    };

    const frontMean = sampleMean(frontImage, frontUvs);
    const sideMean = sampleMean(sideImage, sideUvs);
    if (!frontMean || !sideMean) return [1, 1, 1];

    return [
      clamp(frontMean[0]! / Math.max(20, sideMean[0]!), 0.78, 1.28),
      clamp(frontMean[1]! / Math.max(20, sideMean[1]!), 0.78, 1.28),
      clamp(frontMean[2]! / Math.max(20, sideMean[2]!), 0.78, 1.28),
    ];
  } catch {
    return [1, 1, 1];
  }
};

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
layout(location = 4) in vec2 a_uvLeft;
layout(location = 5) in vec2 a_uvRight;
layout(location = 6) in float a_edgeMask;
layout(location = 7) in float a_ao;

uniform vec2 u_yawCS;    // (cos(yaw), sin(yaw))
uniform vec2 u_pitchCS;  // (cos(pitch), sin(pitch))
uniform float u_zoom;
uniform vec2 u_scale;    // (2 * scalePx / width, 2 * scalePx / height)

out vec3 v_normal;
out vec3 v_modelNormal;
out vec2 v_uv;
out vec2 v_uvLeft;
out vec2 v_uvRight;
out float v_asym;
out float v_edgeMask;
out float v_ao;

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
  v_modelNormal = normalize(a_normal);
  v_uv = a_uv;
  v_uvLeft = a_uvLeft;
  v_uvRight = a_uvRight;
  v_asym = a_asym;
  v_edgeMask = a_edgeMask;
  v_ao = a_ao;
}
`;

const SURFACE_FS = `#version 300 es
precision highp float;

in vec3 v_normal;
in vec3 v_modelNormal;
in vec2 v_uv;
in vec2 v_uvLeft;
in vec2 v_uvRight;
in float v_asym;
in float v_edgeMask;
in float v_ao;

uniform int u_mode; // 0 = textured, 1 = clay, 2 = heatmap, 3 = wirebase
uniform int u_hasTex;
uniform int u_hasTexLeft;
uniform int u_hasTexRight;
uniform vec3 u_gainLeft;
uniform vec3 u_gainRight;
uniform sampler2D u_tex;
uniform sampler2D u_texLeft;
uniform sampler2D u_texRight;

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
  vec3 M = normalize(v_modelNormal);

  // Studio 3-point lighting in rotated camera space (+x right, +y down, +z toward viewer).
  vec3 V = vec3(0.0, 0.0, 1.0);
  vec3 Lkey = normalize(vec3(0.38, -0.44, 0.81));
  vec3 Lfill = normalize(vec3(-0.58, 0.14, 0.58));
  vec3 Lkick = normalize(vec3(0.52, -0.22, -0.42));

  float ndlKey = max(dot(N, Lkey), 0.0);
  float ndlFill = max(dot(N, Lfill), 0.0);
  float ndlKick = max(dot(N, Lkick), 0.0);
  float ndv = max(dot(N, V), 0.0);
  float rim = pow(1.0 - ndv, 2.7);
  float ao = mix(0.80, 1.0, clamp(v_ao, 0.0, 1.0));
  vec3 hemi = mix(vec3(0.88, 0.91, 0.96), vec3(1.00, 0.98, 0.95), clamp(-N.y * 0.5 + 0.5, 0.0, 1.0));

  if (u_mode == 3) {
    float edgeAlpha = smoothstep(0.0, 0.32, v_edgeMask) * 0.86;
    float shade = 0.08 + 0.11 * ndlKey + 0.05 * rim;
    vec3 col = vec3(0.06, 0.09, 0.14) + vec3(shade * 0.45, shade * 0.58, shade * 0.72);
    outColor = vec4(col * edgeAlpha, edgeAlpha);
    return;
  }

  if (u_mode == 0 && u_hasTex == 1) {
    vec3 colFront = texture(u_tex, clamp(v_uv, vec2(0.002), vec2(0.998))).rgb;
    float wFront = pow(max(M.z, 0.0), 1.45) + 0.04;
    float wLeft = 0.0;
    float wRight = 0.0;
    vec3 colLeft = colFront;
    vec3 colRight = colFront;

    if (u_hasTexLeft == 1) {
      wLeft = pow(max(-M.x, 0.0), 1.30) * smoothstep(0.08, 0.44, -M.x) * 1.85;
      colLeft = clamp(texture(u_texLeft, clamp(v_uvLeft, vec2(0.002), vec2(0.998))).rgb * u_gainLeft, 0.0, 1.0);
    }
    if (u_hasTexRight == 1) {
      wRight = pow(max(M.x, 0.0), 1.30) * smoothstep(0.08, 0.44, M.x) * 1.85;
      colRight = clamp(texture(u_texRight, clamp(v_uvRight, vec2(0.002), vec2(0.998))).rgb * u_gainRight, 0.0, 1.0);
    }

    float wSum = max(wFront + wLeft + wRight, 0.0001);
    vec3 albedo = (colFront * wFront + colLeft * wLeft + colRight * wRight) / wSum;

    // Gentle grazing-angle shadow rolloff on sides without a dedicated 3/4 capture so stretched
    // silhouette pixels softly recede instead of looking harsh.
    float missingSideGraze = 0.0;
    if (u_hasTexLeft == 0 && M.x < -0.35) {
      missingSideGraze = smoothstep(0.35, 0.88, -M.x);
    } else if (u_hasTexRight == 0 && M.x > 0.35) {
      missingSideGraze = smoothstep(0.35, 0.88, M.x);
    }
    float grazeAtten = 1.0 - missingSideGraze * 0.16;

    // Balanced studio softbox lighting that preserves true skin tone while giving sculptural form.
    vec3 studioLight = hemi * (0.74 + 0.24 * ndlKey + 0.09 * ndlFill) * mix(0.88, 1.0, ao) * grazeAtten;
    vec3 H = normalize(Lkey + V);
    float spec = pow(max(dot(N, H), 0.0), 42.0) * 0.055 * ao;
    vec3 rimCol = vec3(0.68, 0.80, 0.94) * (rim * 0.12 + ndlKick * 0.04);

    vec3 lit = clamp(albedo * studioLight + vec3(spec) + rimCol, 0.0, 1.0);
    float edgeAlpha = smoothstep(0.0, 0.48, v_edgeMask);
    outColor = vec4(lit * edgeAlpha, edgeAlpha);
    return;
  }

  if (u_mode == 2) {
    vec3 base = symmetryRamp(v_asym);
    float light = (0.48 + 0.46 * ndlKey + 0.18 * ndlFill) * ao;
    vec3 H = normalize(Lkey + V);
    float spec = pow(max(dot(N, H), 0.0), 28.0) * 0.16;
    vec3 col = clamp(base * light + vec3(spec) + vec3(0.14, 0.22, 0.28) * rim * 0.32, 0.0, 1.0);
    float edgeAlpha = smoothstep(0.0, 0.36, v_edgeMask);
    outColor = vec4(col * edgeAlpha, edgeAlpha);
    return;
  }

  // Studio Clay (mode 1 or textured fallback without texture)
  vec3 clayBase = vec3(0.79, 0.77, 0.74);
  vec3 warmKey = vec3(1.00, 0.97, 0.93) * ndlKey * 0.66;
  vec3 coolFill = vec3(0.70, 0.80, 0.94) * ndlFill * 0.28;
  vec3 ambient = hemi * 0.27;
  vec3 H = normalize(Lkey + V);
  float spec = pow(max(dot(N, H), 0.0), 34.0) * 0.16 * ao;
  vec3 rimCol = vec3(0.56, 0.76, 0.94) * (rim * 0.24 + ndlKick * 0.08);
  vec3 col = clamp(clayBase * (ambient + warmKey + coolFill) * ao + vec3(spec) + rimCol, 0.0, 1.0);
  float edgeAlpha = smoothstep(0.0, 0.36, v_edgeMask);
  outColor = vec4(col * edgeAlpha, edgeAlpha);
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

const initTextureSlot = (gl: WebGL2RenderingContext, tex: WebGLTexture) => {
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([180, 175, 170, 255]));
  gl.bindTexture(gl.TEXTURE_2D, null);
};

export interface AuxiliaryTextureSlot {
  image: HTMLImageElement | null;
  gain?: [number, number, number];
}

export interface WebGL2FaceRenderer {
  updateGeometry: (
    vertices: readonly Vec3[],
    normals: readonly Vec3[],
    uvs: readonly [number, number][],
    asymmetry: readonly number[],
    uvsLeft?: readonly [number, number][],
    uvsRight?: readonly [number, number][],
  ) => void;
  updateTexture: (image: HTMLImageElement | null) => void;
  updateAuxiliaryTextures: (slots: { left?: AuxiliaryTextureSlot; right?: AuxiliaryTextureSlot }) => void;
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
  const uvLeftBuf = gl.createBuffer();
  const uvRightBuf = gl.createBuffer();
  const asymBuf = gl.createBuffer();
  const edgeMaskBuf = gl.createBuffer();
  const aoBuf = gl.createBuffer();
  const triIdxBuf = gl.createBuffer();
  const wireIdxBuf = gl.createBuffer();
  const textureFront = gl.createTexture();
  const textureLeft = gl.createTexture();
  const textureRight = gl.createTexture();

  if (
    !surfaceVao ||
    !wireVao ||
    !posBuf ||
    !normBuf ||
    !uvBuf ||
    !uvLeftBuf ||
    !uvRightBuf ||
    !asymBuf ||
    !edgeMaskBuf ||
    !aoBuf ||
    !triIdxBuf ||
    !wireIdxBuf ||
    !textureFront ||
    !textureLeft ||
    !textureRight
  ) {
    gl.deleteVertexArray(surfaceVao);
    gl.deleteVertexArray(wireVao);
    gl.deleteBuffer(posBuf);
    gl.deleteBuffer(normBuf);
    gl.deleteBuffer(uvBuf);
    gl.deleteBuffer(uvLeftBuf);
    gl.deleteBuffer(uvRightBuf);
    gl.deleteBuffer(asymBuf);
    gl.deleteBuffer(edgeMaskBuf);
    gl.deleteBuffer(aoBuf);
    gl.deleteBuffer(triIdxBuf);
    gl.deleteBuffer(wireIdxBuf);
    gl.deleteTexture(textureFront);
    gl.deleteTexture(textureLeft);
    gl.deleteTexture(textureRight);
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

  gl.bindBuffer(gl.ARRAY_BUFFER, uvLeftBuf);
  gl.enableVertexAttribArray(4);
  gl.vertexAttribPointer(4, 2, gl.FLOAT, false, 0, 0);

  gl.bindBuffer(gl.ARRAY_BUFFER, uvRightBuf);
  gl.enableVertexAttribArray(5);
  gl.vertexAttribPointer(5, 2, gl.FLOAT, false, 0, 0);

  gl.bindBuffer(gl.ARRAY_BUFFER, edgeMaskBuf);
  gl.bufferData(gl.ARRAY_BUFFER, CANONICAL_EDGE_MASK, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(6);
  gl.vertexAttribPointer(6, 1, gl.FLOAT, false, 0, 0);

  gl.bindBuffer(gl.ARRAY_BUFFER, aoBuf);
  gl.enableVertexAttribArray(7);
  gl.vertexAttribPointer(7, 1, gl.FLOAT, false, 0, 0);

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

  initTextureSlot(gl, textureFront);
  initTextureSlot(gl, textureLeft);
  initTextureSlot(gl, textureRight);

  const sLoc = {
    yawCS: gl.getUniformLocation(surfaceProg, "u_yawCS"),
    pitchCS: gl.getUniformLocation(surfaceProg, "u_pitchCS"),
    zoom: gl.getUniformLocation(surfaceProg, "u_zoom"),
    scale: gl.getUniformLocation(surfaceProg, "u_scale"),
    mode: gl.getUniformLocation(surfaceProg, "u_mode"),
    hasTex: gl.getUniformLocation(surfaceProg, "u_hasTex"),
    hasTexLeft: gl.getUniformLocation(surfaceProg, "u_hasTexLeft"),
    hasTexRight: gl.getUniformLocation(surfaceProg, "u_hasTexRight"),
    gainLeft: gl.getUniformLocation(surfaceProg, "u_gainLeft"),
    gainRight: gl.getUniformLocation(surfaceProg, "u_gainRight"),
    tex: gl.getUniformLocation(surfaceProg, "u_tex"),
    texLeft: gl.getUniformLocation(surfaceProg, "u_texLeft"),
    texRight: gl.getUniformLocation(surfaceProg, "u_texRight"),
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
  const uvLeftArray = new Float32Array(CANONICAL_VERTEX_COUNT * 2);
  const uvRightArray = new Float32Array(CANONICAL_VERTEX_COUNT * 2);
  const asymArray = new Float32Array(CANONICAL_VERTEX_COUNT);

  let disposed = false;
  let contextLost = false;
  let hasGeometry = false;
  let textureReady = false;
  let textureLeftReady = false;
  let textureRightReady = false;
  let hasUvsLeft = false;
  let hasUvsRight = false;
  let gainLeft: [number, number, number] = [1, 1, 1];
  let gainRight: [number, number, number] = [1, 1, 1];

  const uploadImageToTexture = (tex: WebGLTexture, image: HTMLImageElement | null): boolean => {
    if (!image || image.naturalWidth <= 0 || image.naturalHeight <= 0) return false;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      gl.bindTexture(gl.TEXTURE_2D, null);
      return true;
    } catch {
      gl.bindTexture(gl.TEXTURE_2D, null);
      return false;
    }
  };

  const handleContextLost = (e: Event) => {
    e.preventDefault();
    contextLost = true;
    onContextLost?.();
  };
  canvas.addEventListener("webglcontextlost", handleContextLost);

  return {
    updateGeometry(vertices, normals, uvs, asymmetry, uvsLeft, uvsRight) {
      if (disposed || contextLost || vertices.length < CANONICAL_VERTEX_COUNT) {
        hasGeometry = false;
        return;
      }
      const cleanFrontUvs = insetBoundaryUvs(uvs, 0.016);
      const cleanLeftUvs =
        uvsLeft && uvsLeft.length >= CANONICAL_VERTEX_COUNT ? insetBoundaryUvs(uvsLeft, 0.012) : null;
      const cleanRightUvs =
        uvsRight && uvsRight.length >= CANONICAL_VERTEX_COUNT ? insetBoundaryUvs(uvsRight, 0.012) : null;
      const aoArray = computeVertexAmbientOcclusion(vertices);

      hasUvsLeft = cleanLeftUvs !== null;
      hasUvsRight = cleanRightUvs !== null;

      for (let i = 0; i < CANONICAL_VERTEX_COUNT; i++) {
        const v = vertices[i]!;
        const n = normals[i] ?? { x: 0, y: 0, z: 1 };
        const uv = cleanFrontUvs[i] ?? [0.5, 0.5];
        const uvl = cleanLeftUvs?.[i] ?? uv;
        const uvr = cleanRightUvs?.[i] ?? uv;
        posArray[i * 3] = v.x;
        posArray[i * 3 + 1] = v.y;
        posArray[i * 3 + 2] = v.z;
        normArray[i * 3] = n.x;
        normArray[i * 3 + 1] = n.y;
        normArray[i * 3 + 2] = n.z;
        uvArray[i * 2] = uv[0];
        uvArray[i * 2 + 1] = uv[1];
        uvLeftArray[i * 2] = uvl[0];
        uvLeftArray[i * 2 + 1] = uvl[1];
        uvRightArray[i * 2] = uvr[0];
        uvRightArray[i * 2 + 1] = uvr[1];
        asymArray[i] = asymmetry[i] ?? 0;
      }

      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, posArray, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
      gl.bufferData(gl.ARRAY_BUFFER, normArray, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
      gl.bufferData(gl.ARRAY_BUFFER, uvArray, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, uvLeftBuf);
      gl.bufferData(gl.ARRAY_BUFFER, uvLeftArray, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, uvRightBuf);
      gl.bufferData(gl.ARRAY_BUFFER, uvRightArray, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, asymBuf);
      gl.bufferData(gl.ARRAY_BUFFER, asymArray, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, aoBuf);
      gl.bufferData(gl.ARRAY_BUFFER, aoArray, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      hasGeometry = true;
    },

    updateTexture(image) {
      if (disposed || contextLost) return;
      textureReady = uploadImageToTexture(textureFront, image);
    },

    updateAuxiliaryTextures({ left, right }) {
      if (disposed || contextLost) return;
      textureLeftReady = uploadImageToTexture(textureLeft, left?.image ?? null);
      textureRightReady = uploadImageToTexture(textureRight, right?.image ?? null);
      gainLeft = left?.gain ?? [1, 1, 1];
      gainRight = right?.gain ?? [1, 1, 1];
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
      gl.uniform1i(sLoc.hasTexLeft, hasTexture && textureLeftReady && hasUvsLeft ? 1 : 0);
      gl.uniform1i(sLoc.hasTexRight, hasTexture && textureRightReady && hasUvsRight ? 1 : 0);
      gl.uniform3f(sLoc.gainLeft, gainLeft[0], gainLeft[1], gainLeft[2]);
      gl.uniform3f(sLoc.gainRight, gainRight[0], gainRight[1], gainRight[2]);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, textureFront);
      gl.uniform1i(sLoc.tex, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, textureLeft);
      gl.uniform1i(sLoc.texLeft, 1);

      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, textureRight);
      gl.uniform1i(sLoc.texRight, 2);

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
        gl.deleteBuffer(uvLeftBuf);
        gl.deleteBuffer(uvRightBuf);
        gl.deleteBuffer(asymBuf);
        gl.deleteBuffer(edgeMaskBuf);
        gl.deleteBuffer(aoBuf);
        gl.deleteBuffer(triIdxBuf);
        gl.deleteBuffer(wireIdxBuf);
        gl.deleteTexture(textureFront);
        gl.deleteTexture(textureLeft);
        gl.deleteTexture(textureRight);
        gl.deleteProgram(surfaceProg);
        gl.deleteProgram(wireProg);
      } catch {
        // Ignore teardown errors when context was already lost.
      }
    },
  };
};

export { CAMERA_DISTANCE, VIEWPORT_FIT };
