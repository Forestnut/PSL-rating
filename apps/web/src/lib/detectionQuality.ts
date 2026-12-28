/**
 * Plain-language checks on what the detector returned, so a bad input is called out instead of silently
 * producing bad points. Pure functions, no detector or DOM needed.
 */
export interface MeshPoint {
  x: number;
  y: number;
}

export interface MeshBox {
  /** Share of the image width/height the face covers, 0–1. */
  width: number;
  height: number;
  /** Share of the image area covered by the face box, 0–1. */
  area: number;
  /** True when the box touches or crosses the image edge. */
  clipped: boolean;
}

export const FACE_MIN_AREA = 0.04;
export const FACE_MIN_SIDE_PX = 160;
export const FACE_MAX_AREA = 0.9;
export const POSE_WARN_YAW = 25;
export const POSE_WARN_PITCH = 20;

/** Bounding box of a normalised mesh (coordinates 0–1). */
export const meshBox = (mesh: readonly MeshPoint[]): MeshBox => {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of mesh) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const width = Math.max(0, maxX - minX);
  const height = Math.max(0, maxY - minY);
  const edge = 0.005;
  return {
    width,
    height,
    area: width * height,
    clipped: minX < edge || minY < edge || maxX > 1 - edge || maxY > 1 - edge,
  };
};

/** Index of the largest face, or -1 for an empty list. */
export const largestFaceIndex = (meshes: readonly (readonly MeshPoint[])[]): number => {
  let best = -1;
  let bestArea = -1;
  meshes.forEach((mesh, index) => {
    const { area } = meshBox(mesh);
    if (area > bestArea) {
      bestArea = area;
      best = index;
    }
  });
  return best;
};

/**
 * Index of the primary subject face when multiple people appear in frame.
 * Prefers the largest/closest face weighted by proximity to the frame center `(0.5, 0.5)`.
 */
export const selectPrimaryFaceIndex = (meshes: readonly (readonly MeshPoint[])[]): number => {
  if (meshes.length === 0) return -1;
  if (meshes.length === 1) return 0;

  let best = -1;
  let bestScore = -1;
  meshes.forEach((mesh, index) => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of mesh) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const width = Math.max(0, maxX - minX);
    const height = Math.max(0, maxY - minY);
    const area = width * height;
    const centerX = (minX + maxX) * 0.5;
    const centerY = (minY + maxY) * 0.5;
    const centerWeight = Math.max(0.25, 1 - 0.85 * Math.hypot(centerX - 0.5, centerY - 0.5));
    const score = area * centerWeight;
    if (score > bestScore) {
      bestScore = score;
      best = index;
    }
  });
  return best;
};

export interface QualityInput {
  mesh: readonly MeshPoint[];
  faceCount: number;
  /** Original image size in pixels. */
  imageWidth: number;
  imageHeight: number;
  pose: { yaw: number; pitch: number } | null;
}

/** Warnings in plain language; empty means the photo looks fine for detection. */
export const assessDetectionQuality = (input: QualityInput): string[] => {
  const warnings: string[] = [];
  const box = meshBox(input.mesh);
  const facePx = Math.min(box.width * input.imageWidth, box.height * input.imageHeight);

  if (input.faceCount > 1) {
    warnings.push(
      `There are ${input.faceCount} faces in this photo. The largest one was used; crop to a single face for a reliable result.`,
    );
  }
  if (box.area < FACE_MIN_AREA || facePx < FACE_MIN_SIDE_PX) {
    warnings.push("The face is small in this photo, so the points will be less precise. Use a closer or larger photo.");
  }
  if (box.area > FACE_MAX_AREA) {
    warnings.push("The face fills almost the whole photo. Leave a little room around the head.");
  }
  if (box.clipped) {
    warnings.push("Part of the face touches the edge of the photo. Make sure the whole head is visible.");
  }
  if (input.pose) {
    if (Math.abs(input.pose.yaw) > POSE_WARN_YAW) {
      warnings.push(
        "The head is turned to the side, so the left and right sides will not compare fairly. Face the camera.",
      );
    }
    if (Math.abs(input.pose.pitch) > POSE_WARN_PITCH) {
      warnings.push("The head is tilted up or down, which distorts vertical proportions. Keep the chin level.");
    }
  }
  return warnings;
};
