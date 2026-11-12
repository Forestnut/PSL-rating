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
  /** Landmark is not observable on a true profile; side-view detection must not invent it. */
  hiddenInProfile?: boolean;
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

export interface LandmarkSet {
  view: ViewType;
  points: Record<string, LandmarkPoint>;
  customDefs: CustomLandmarkDef[];
  /** Head pose reported by the detector, when available. */
  pose?: { yaw: number; pitch: number; roll: number };
  /** Optional detector blendshapes (expression coefficients) for occlusion/expression hints. */
  blendshapes?: Record<string, number>;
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
