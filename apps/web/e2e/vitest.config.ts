/**
 * Browser suite on synthetic images. `npm run test:e2e` builds the app and runs this.
 * The unit suite (`npm test`) does not include it and needs no browser.
 */
import { defineConfig } from "vitest/config";

export const browserSuite = (include: string[]) =>
  defineConfig({
    test: {
      environment: "node",
      include,
      globalSetup: ["e2e/global-setup.ts"],
      // One Chrome at a time: detection is CPU-bound, and parallel files would distort every timing.
      fileParallelism: false,
      testTimeout: 180_000,
      hookTimeout: 180_000,
      // A flaky browser test is a defect to understand, not to retry away.
      retry: 0,
    },
  });

export default browserSuite(["e2e/synthetic/**/*.e2e.ts"]);
