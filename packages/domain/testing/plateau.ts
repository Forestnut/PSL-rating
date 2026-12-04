import type { ScoringProfile } from "../src/scoring/types";

/**
 * Pins a profile to the plateau curve that every built-in profile used up to engine 0.6.0. Tests whose
 * expected numbers were worked out under that curve use it; the 0.7.0 record and `smooth-curve.test.ts`
 * cover the curve the profiles ship now.
 */
export const plateau = <T extends ScoringProfile>(profile: T): T => {
  profile.curve = { kind: "gaussian", sigmaScale: profile.curve.sigmaScale };
  return profile;
};
