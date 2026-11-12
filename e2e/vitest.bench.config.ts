/** `npm run bench:mediapipe`: compares builds of @mediapipe/tasks-vision. Not a test suite. */
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["e2e/bench/**/*.bench.ts"],
    fileParallelism: false,
    testTimeout: 3_600_000,
    hookTimeout: 600_000,
    retry: 0,
  },
});
