/** Landmark domain types. Shared by detection, the editor, metrics and export. */

export type ViewType = "front" | "threeQuarter" | "side";

export type LandmarkGroup = "cranium" | "brow" | "eye" | "nose" | "mouth" | "jaw" | "ear" | "profile" | "custom";

export type LandmarkSide = "midline" | "left" | "right";

export const VIEW_LABEL: Record<ViewType, string> = {
  front: "Front",
  threeQuarter: "Three-quarter",
  side: "Side",
};

export const GROUP_LABEL: Record<LandmarkGroup, string> = {
  cranium: "Cranium & midline",
  brow: "Brows",
  eye: "Eyes",
  nose: "Nose",
  mouth: "Mouth",
  jaw: "Jaw & chin",
  ear: "Ears",
  profile: "Profile only",
  custom: "Custom",
};

export interface LandmarkDef {
  /** Stable identifier, e.g. `gonion.l`. Never renamed once shipped. */
  id: string;
  name: string;
  abbr: string;
  group: LandmarkGroup;
  side: LandmarkSide;
  /** Anatomical description used in tooltips, the metric detail panel and prompts. */
  description: string;
  views: ViewType[];
  /**
   * MediaPipe Face Landmarker mesh vertex indices. When several indices are supplied the
   * landmark is the centroid of those vertices (used to stabilise soft-tissue landmarks).
   * Absent for landmarks that no frontal mesh model can observe.
   */
  mesh?: number[];
  /** Manual placement is required — no automatic detector provides this point. */
  manualOnly?: boolean;
  /** Used by metrics that cannot be evaluated without it. */
  core?: boolean;
  mirrorOf?: string;
}

export type LandmarkSource = "detected" | "manual" | "adjusted" | "custom" | "template";

export interface LandmarkPoint {
  x: number;
  y: number;
  /** 0–1. Detector confidence, or 1 for hand-placed points. */
  confidence: number;
  source: LandmarkSource;
  /** Detector depth estimate when available (MediaPipe z, normalised). Profile metrics use it. */
  z?: number;
}

export interface CustomLandmarkDef {
  id: string;
  name: string;
  group: LandmarkGroup;
  description?: string;
  /** Optional pairing with an existing landmark for symmetry analysis. */
  mirrorOf?: string;
  createdAt: number;
  color?: string;
}

/**
 * A landmark a person took away on purpose. It is what tells "nobody has placed this yet" apart from
 * "somebody decided this point should not be here": a detector run fills the first and leaves the
 * second alone.
 */
export interface RemovedLandmark {
  /** When it was removed (epoch ms). */
  at: number;
  /**
   * The point as it was at that moment — position, confidence and source. Kept so that removing a
   * point loses nothing about where it came from, and so that it can be put back exactly.
   */
  point: LandmarkPoint;
}

export interface Mesh3dAngleTexture {
  /** Stored blob id in IndexedDB for this angle's reference frame. */
  blobId: string;
  /** Quantized 468-pt MediaPipe UV coordinates (`[u, v]` in 0..1) in this angle's image space. */
  uvs: [number, number][];
  /** Optional head yaw in degrees when captured. */
  yawDeg?: number;
}

export interface LandmarkSet {
  view: ViewType;
  points: Record<string, LandmarkPoint>;
  customDefs: CustomLandmarkDef[];
  /**
   * Landmarks a person removed, by id. An id is listed here *or* has a point, never both. Optional
   * and additive: sets written before 2026-11-22 have none, and a missing field means "nothing was
   * removed". See `src/domain/landmarks/removal.ts`.
   */
  removed?: Record<string, RemovedLandmark>;
  /** Head pose reported by the detector, when available. */
  pose?: { yaw: number; pitch: number; roll: number };
  /** Optional detector blendshapes (expression coefficients) for occlusion/expression hints. */
  blendshapes?: Record<string, number>;
  /**
   * Optional quantized MediaPipe FaceMesh vertices (`[x, y, z]` normalized coordinates) captured at
   * detection time for visual-only 3D preview. Never used in 2D metric or score calculations.
   */
  mesh3d?: [number, number, number][];
  /**
   * Optional auxiliary 3/4 angle textures captured during a live 3D sweep for visual-only
   * multi-angle texture blending on the 3D face mesh. Never used in 2D metric or score calculations.
   */
  mesh3dAngles?: Partial<Record<"left" | "right", Mesh3dAngleTexture>>;
  /** Detector provenance for reproducibility. */
  detection?: {
    provider: "mediapipe" | "manual" | "template" | "imported";
    model?: string;
    at: number;
    runtimeMs?: number;
    /**
     * Delegate that produced the detector's points. The CPU returns the same result on every device;
     * the GPU differs from it by a few pixels and between GPUs, so comparing two analyses needs this.
     * Absent on records written before 2026-11-12.
     */
    delegate?: "CPU" | "GPU";
    /** Delegate that was asked for. Differs from `delegate` when the GPU failed and the CPU answered. */
    requestedDelegate?: "CPU" | "GPU";
  };
}

export const emptyLandmarkSet = (view: ViewType): LandmarkSet => ({ view, points: {}, customDefs: [] });
