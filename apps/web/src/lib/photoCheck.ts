/** Pure status and warning helpers for pre-flight photo checks in PhotoPrep and NewAnalysis. */
export type FaceStatus = "checking" | "found" | "multiple" | "none" | "unavailable";

export const classifyFaceCheck = (result: {
  points: Record<string, unknown>;
  faceCount?: number;
  warnings?: readonly string[];
}): { status: FaceStatus; warnings: string[] } => {
  if (Object.keys(result.points).length === 0) return { status: "none", warnings: [] };
  const warnings = [...(result.warnings ?? [])];
  if ((result.faceCount ?? 1) > 1) return { status: "multiple", warnings };
  return { status: "found", warnings };
};

export const classifyFaceCheckError = (error: unknown): FaceStatus =>
  error && typeof error === "object" && (error as { code?: unknown }).code === "no-face" ? "none" : "unavailable";

export const faceCheckBlocksConfirm = (status: FaceStatus, requireFace: boolean): boolean =>
  requireFace && (status === "none" || status === "multiple");
