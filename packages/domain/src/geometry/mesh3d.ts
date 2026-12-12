/**
 * Pure 3D projection and contour topology for visual-only FaceMesh previews.
 *
 * The 468-point MediaPipe FaceMesh stores depth (`z`) using roughly the same normalized scale as
 * `x`, with *negative* values closer to the camera. Before rotating or projecting, this module
 * converts vertices into an isotropic, face-centred space (`Vec3`, values inside `[-1, 1]`) where
 * `+x` points right on screen, `+y` points down, and `+z` points *toward* the viewer.
 *
 * Nothing in this module feeds into `metrics` or `scoring` — it exists solely for interactive
 * visualization in the browser.
 */
import type { LandmarkPoint, LandmarkSet, LandmarkSource } from "../landmarks/types";
import { clamp, toRad } from "./point";

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface Camera3D {
  /** Horizontal turn in degrees (`-75` = 3/4 left, `+75` = 3/4 right). */
  readonly yawDeg: number;
  /** Vertical tilt in degrees (`+` tilts head up, `-` tilts head down). */
  readonly pitchDeg: number;
  /** Uniform zoom factor (`1` = default fit). */
  readonly zoom: number;
}

export interface ProjectedPoint {
  readonly x: number;
  readonly y: number;
  /** Depth in rotated camera space (`+` = closer to viewer, `-` = further). */
  readonly z: number;
  /** Perspective magnification factor (> 0). */
  readonly scale: number;
}

export interface MeshContour {
  readonly id: string;
  readonly label: string;
  readonly closed: boolean;
  readonly indices: readonly number[];
}

export interface Landmark3D {
  readonly id: string;
  readonly label: string;
  readonly source: LandmarkSource;
  readonly point: Vec3;
}

export interface ProportionLink {
  readonly id: string;
  readonly label: string;
  readonly from: string;
  readonly to: string;
}

interface MeshFrame {
  readonly aspect: number;
  readonly center: Vec3;
  readonly halfExtent: number;
}

const CAMERA_DISTANCE = 3.8;

const round4 = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10_000) / 10_000;
};

/** Canonical MediaPipe 468-point contours (all indices strictly in `0..467`). */
export const MESH_CONTOURS: readonly MeshContour[] = [
  {
    id: "face-oval",
    label: "Face oval",
    closed: true,
    indices: [
      10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150,
      136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
    ],
  },
  {
    id: "right-eyebrow",
    label: "Right eyebrow",
    closed: true,
    indices: [70, 63, 105, 66, 107, 55, 65, 52, 53, 46],
  },
  {
    id: "left-eyebrow",
    label: "Left eyebrow",
    closed: true,
    indices: [300, 293, 334, 296, 336, 285, 295, 282, 283, 276],
  },
  {
    id: "right-eye",
    label: "Right eye",
    closed: true,
    indices: [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246],
  },
  {
    id: "left-eye",
    label: "Left eye",
    closed: true,
    indices: [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466],
  },
  {
    id: "nose-bridge",
    label: "Nose bridge",
    closed: false,
    indices: [10, 151, 9, 8, 168, 6, 197, 195, 5, 4, 1, 19, 94, 2],
  },
  {
    id: "nose-base",
    label: "Nose base",
    closed: false,
    indices: [129, 98, 97, 2, 326, 327, 358],
  },
  {
    id: "lips-outer",
    label: "Outer lips",
    closed: true,
    indices: [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185],
  },
  {
    id: "lips-inner",
    label: "Inner lips",
    closed: true,
    indices: [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191],
  },
  {
    id: "lower-midline",
    label: "Lower midline",
    closed: false,
    indices: [2, 164, 0, 17, 18, 200, 199, 175, 152],
  },
];

/** Reference anatomical segments overlayable inside the 3D preview. */
export const PROPORTION_LINKS: readonly ProportionLink[] = [
  { id: "bizygomatic", label: "Bizygomatic width", from: "zygion.r", to: "zygion.l" },
  { id: "bigonial", label: "Bigonial jaw width", from: "gonion.r", to: "gonion.l" },
  { id: "interpupillary", label: "Interpupillary line", from: "pupil.r", to: "pupil.l" },
  { id: "midline-upper", label: "Upper facial third", from: "trichion", to: "nasion" },
  { id: "midline-mid", label: "Middle facial third", from: "nasion", to: "subnasale" },
  { id: "midline-lower", label: "Lower facial third", from: "subnasale", to: "menton" },
  { id: "mouth-width", label: "Mouth width", from: "chelion.r", to: "chelion.l" },
  { id: "nose-width", label: "Nasal width", from: "alare.r", to: "alare.l" },
];

/** Landmark chains used as a sparse wireframe when an older set has z-coordinates without `mesh3d`. */
export const FALLBACK_CONTOUR_IDS: readonly { id: string; closed: boolean; landmarkIds: readonly string[] }[] = [
  {
    id: "jaw-contour",
    closed: false,
    landmarkIds: ["zygion.r", "gonion.r", "menton", "gonion.l", "zygion.l"],
  },
  {
    id: "brow-and-forehead",
    closed: false,
    landmarkIds: ["exocanthion.r", "endocanthion.r", "glabella", "endocanthion.l", "exocanthion.l"],
  },
  {
    id: "midline",
    closed: false,
    landmarkIds: ["trichion", "glabella", "nasion", "pronasale", "subnasale", "labrale.superius", "stomion", "menton"],
  },
  {
    id: "nose-alar",
    closed: false,
    landmarkIds: ["alare.r", "pronasale", "alare.l"],
  },
  {
    id: "mouth-line",
    closed: false,
    landmarkIds: ["chelion.r", "labrale.superius", "chelion.l", "labrale.inferius", "chelion.r"],
  },
];

/** Round and slice up to 468 normalized MediaPipe vertices so storage size remains bounded (~8 KB). */
export const quantizeMesh3d = (mesh: readonly { x: number; y: number; z: number }[]): [number, number, number][] =>
  mesh.slice(0, 468).map((v) => [round4(v.x), round4(v.y), round4(v.z)]);

const isFinitePointWithZ = (p: LandmarkPoint): p is LandmarkPoint & { z: number } =>
  Number.isFinite(p.x) && Number.isFinite(p.y) && typeof p.z === "number" && Number.isFinite(p.z);

/** Whether a landmark set has enough 3D geometry (dense mesh or >= 6 z-bearing landmarks) for a 3D preview. */
export const has3dPreview = (set: LandmarkSet | null | undefined): boolean => {
  if (!set) return false;
  if (set.mesh3d && set.mesh3d.length >= 468) return true;
  let zCount = 0;
  for (const p of Object.values(set.points)) {
    if (isFinitePointWithZ(p)) {
      zCount += 1;
      if (zCount >= 6) return true;
    }
  }
  return false;
};

const safeAspectRatio = (aspect: number): number => (Number.isFinite(aspect) && aspect > 0 ? aspect : 1);

const frameFromVec3 = (vectors: readonly Vec3[], aspect = 1): MeshFrame => {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (const v of vectors) {
    if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) continue;
    minX = Math.min(minX, v.x);
    minY = Math.min(minY, v.y);
    minZ = Math.min(minZ, v.z);
    maxX = Math.max(maxX, v.x);
    maxY = Math.max(maxY, v.y);
    maxZ = Math.max(maxZ, v.z);
  }

  if (!Number.isFinite(minX)) {
    return { aspect, center: { x: 0, y: 0, z: 0 }, halfExtent: 1 };
  }

  const center: Vec3 = {
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2,
    z: (minZ + maxZ) / 2,
  };
  const halfExtent = Math.max((maxX - minX) / 2, (maxY - minY) / 2, (maxZ - minZ) / 2);
  return {
    aspect,
    center,
    halfExtent: halfExtent > 1e-6 ? halfExtent : 1,
  };
};

const applyFrame = (v: Vec3, frame: MeshFrame): Vec3 => ({
  x: (v.x - frame.center.x) / frame.halfExtent,
  y: (v.y - frame.center.y) / frame.halfExtent,
  z: (v.z - frame.center.z) / frame.halfExtent,
});

const rawMeshToVec3 = (mesh3d: readonly (readonly [number, number, number])[], aspect = 1): Vec3[] => {
  const safeAspect = safeAspectRatio(aspect);
  return mesh3d.map(([x, y, z]) => ({
    x: (Number.isFinite(x) ? x : 0) * safeAspect,
    y: Number.isFinite(y) ? y : 0,
    z: -(Number.isFinite(z) ? z : 0) * safeAspect,
  }));
};

/**
 * Center and isotropically scale quantized MediaPipe `[x, y, z]` vertices into `[-1, 1]` model space.
 * Passing `aspect = imageWidth / imageHeight` keeps vertical and horizontal proportions true on
 * non-square photographs.
 */
export const normalizeMesh3d = (mesh3d: readonly (readonly [number, number, number])[], aspect = 1): Vec3[] => {
  if (mesh3d.length === 0) return [];
  const raw = rawMeshToVec3(mesh3d, aspect);
  const frame = frameFromVec3(raw, safeAspectRatio(aspect));
  return raw.map((v) => applyFrame(v, frame));
};

const nearestMeshZ = (mesh3d: readonly (readonly [number, number, number])[], nx: number, ny: number): number => {
  let bestDistSq = Infinity;
  let bestZ = 0;
  for (const [mx, my, mz] of mesh3d) {
    if (!Number.isFinite(mx) || !Number.isFinite(my) || !Number.isFinite(mz)) continue;
    const dx = mx - nx;
    const dy = my - ny;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestZ = mz;
    }
  }
  return bestZ;
};

/**
 * Map a `LandmarkSet`'s named landmarks into the same centered `[-1, 1]` 3D frame as `normalizeMesh3d`.
 * Manual/custom landmarks without a native `z` snap to the nearest dense-mesh vertex depth when
 * `mesh3d` is available so they stay anchored on the facial surface.
 */
export const landmarksTo3d = (
  set: LandmarkSet,
  options?: { width?: number; height?: number; labelFor?: (id: string) => string },
): Landmark3D[] => {
  const entries = Object.entries(set.points).filter(([, p]) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (entries.length === 0) return [];

  const customLabels = new Map(set.customDefs.map((d) => [d.id, d.name]));
  const labelOf = (id: string) => options?.labelFor?.(id) ?? customLabels.get(id) ?? id;

  const hasDims =
    typeof options?.width === "number" &&
    Number.isFinite(options.width) &&
    options.width > 0 &&
    typeof options?.height === "number" &&
    Number.isFinite(options.height) &&
    options.height > 0;
  const width = hasDims ? options!.width! : 1;
  const height = hasDims ? options!.height! : 1;
  const aspect = hasDims ? width / height : 1;

  if (set.mesh3d && set.mesh3d.length > 0 && hasDims) {
    const rawMesh = rawMeshToVec3(set.mesh3d, aspect);
    const frame = frameFromVec3(rawMesh, aspect);
    return entries.map(([id, p]) => {
      const nx = p.x / width;
      const ny = p.y / height;
      const nz =
        typeof p.z === "number" && Number.isFinite(p.z)
          ? Math.abs(p.z) > 2
            ? p.z / width
            : p.z
          : nearestMeshZ(set.mesh3d!, nx, ny);
      return {
        id,
        label: labelOf(id),
        source: p.source,
        point: applyFrame({ x: nx * aspect, y: ny, z: -nz * aspect }, frame),
      };
    });
  }

  // Fallback without dense mesh (or without explicit image dimensions): infer isotropic frame from landmarks.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [, p] of entries) {
    const sx = hasDims ? p.x / width : p.x;
    const sy = hasDims ? p.y / height : p.y;
    minX = Math.min(minX, sx);
    maxX = Math.max(maxX, sx);
    minY = Math.min(minY, sy);
    maxY = Math.max(maxY, sy);
  }
  const span = Math.max(maxX - minX, maxY - minY, 1e-6);

  const rawPoints = entries.map(([id, p]) => {
    const sx = hasDims ? (p.x / width) * aspect : p.x;
    const sy = hasDims ? p.y / height : p.y;
    let sz = 0;
    if (typeof p.z === "number" && Number.isFinite(p.z)) {
      if (hasDims) {
        sz = -(Math.abs(p.z) > 2 ? p.z / width : p.z) * aspect;
      } else {
        // Without image dimensions, `point.z` from detection is normalized (~[-0.1, 0.1]) while
        // `x`/`y` may be in pixel units (~100..900). Scale small normalized `z` to match span.
        sz = -(span > 2 && Math.abs(p.z) <= 2 ? p.z * span : p.z);
      }
    }
    return { id, source: p.source, raw: { x: sx, y: sy, z: sz } };
  });

  const frame = frameFromVec3(
    rawPoints.map((entry) => entry.raw),
    aspect,
  );
  return rawPoints.map((entry) => ({
    id: entry.id,
    label: labelOf(entry.id),
    source: entry.source,
    point: applyFrame(entry.raw, frame),
  }));
};

/** Extract centered 3D vertices from landmarks alone when dense `mesh3d` is unavailable. */
export const fallbackMeshFromLandmarks = (set: LandmarkSet, options?: { width?: number; height?: number }): Vec3[] =>
  landmarksTo3d(set, options).map((entry) => entry.point);

/**
 * Rotate a model-space point by `camera.yawDeg` / `camera.pitchDeg` and apply gentle perspective.
 * When `viewport` is omitted, returns centered projected coordinates (`scale`-adjusted around 0).
 */
export const rotateAndProject = (
  point: Vec3,
  camera: Camera3D,
  viewport?: { width: number; height: number; padding?: number },
): ProjectedPoint => {
  const yaw = toRad(clamp(camera.yawDeg, -85, 85));
  const pitch = toRad(clamp(camera.pitchDeg, -60, 60));
  const zoom = clamp(camera.zoom, 0.5, 2.5);

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const rx = point.x * cosY + point.z * sinY;
  const ry = point.y;
  const rz = -point.x * sinY + point.z * cosY;

  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);
  const px = rx;
  const py = ry * cosP - rz * sinP;
  const pz = ry * sinP + rz * cosP;

  const denom = Math.max(0.5, CAMERA_DISTANCE - pz);
  const scale = (CAMERA_DISTANCE / denom) * zoom;
  const nx = px * scale;
  const ny = py * scale;

  if (!viewport) {
    return { x: nx, y: ny, z: pz, scale };
  }

  const minDim = Math.min(viewport.width, viewport.height);
  const fit = viewport.padding ?? 0.36;
  const scalePx = minDim * fit;
  return {
    x: viewport.width / 2 + nx * scalePx,
    y: viewport.height / 2 + ny * scalePx,
    z: pz,
    scale,
  };
};
