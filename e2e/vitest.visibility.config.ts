/**
 * `npm run exp:visibility`: the experiments of `e2e/visibility/` on synthetic renders — the mesh
 * visibility test and the pose calibration. Not a test suite. One of them alone: append its path.
 */
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["e2e/visibility/**/*.exp.ts"],
    fileParallelism: false,
    testTimeout: 1_800_000,
    hookTimeout: 900_000,
    retry: 0,
  },
});
