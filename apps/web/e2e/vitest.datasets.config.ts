/** `npm run eval:muct`: detection against hand-placed landmarks of a public dataset. An evaluation, not a test suite. */
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // The app's own mesh-to-landmark mapping is imported from `src/`, which uses the `@/` alias.
  resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
  test: {
    environment: "node",
    include: ["e2e/datasets/muct.exp.ts"],
    fileParallelism: false,
    testTimeout: 14_400_000,
    hookTimeout: 900_000,
    retry: 0,
  },
});
