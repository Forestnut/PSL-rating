import { assignRole, ROLE_ORDER } from "@facelab/domain/analysis/quality";
import type { HeadPose, ImageRole } from "@facelab/domain/analysis/types";

/**
 * Classifies the view role (`"front"`, `"threeQuarter"`, or `"side"`) of a staged photo from its
 * detected head pose (or lack of frontal detection), avoiding duplicate roles across `usedRoles`.
 */
export function classifyViewFromPose(params: {
  pose: HeadPose | null;
  detected: boolean;
  usedRoles: readonly ImageRole[];
  fallback: ImageRole;
}): ImageRole {
  const { pose, detected, usedRoles, fallback } = params;

  if (detected && pose && Number.isFinite(pose.yaw)) {
    const absYaw = Math.abs(pose.yaw);
    const preferred: ImageRole = absYaw <= 22 ? "front" : absYaw <= 55 ? "threeQuarter" : "side";
    if (!usedRoles.includes(preferred)) return preferred;
    if (!usedRoles.includes(fallback)) return fallback;
    return ROLE_ORDER.find((role) => !usedRoles.includes(role)) ?? preferred;
  }

  if (detected) {
    return assignRole(usedRoles, fallback);
  }

  // MediaPipe frequently returns no face on true profiles: prefer "side" when a frontal slot is
  // already taken or the fallback already points to side, while avoiding duplicates.
  if (usedRoles.includes("front") || fallback === "side") {
    return assignRole(usedRoles, "side");
  }

  return assignRole(usedRoles, fallback);
}
