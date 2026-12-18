import { defineConfig } from "vitest/config";

/**
 * Requirement-driven, opaque-box E2E suite (tiers 1-4). `pnpm test:e2e:suite` runs it against the
 * built app (`dist/`) or against FACELAB_BASE_URL. It is not part of `pnpm test`.
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["e2e/suite/**/*.suite.ts"],
    globalSetup: ["e2e/suite/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
    retry: 0,
  },
});
