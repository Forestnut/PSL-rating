/** `npm run exp:visibility`: the mesh visibility experiment on synthetic renders. Not a test suite. */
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
