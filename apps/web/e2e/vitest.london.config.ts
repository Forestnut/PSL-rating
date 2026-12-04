/** `pnpm eval:london`: engine features of the London Set faces next to their ratings. An evaluation, not a test suite. */
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { loadHarnessEnv } from "./support/dotenv.ts";

// FACELAB_* settings from `.env.local` in the repository root (see `.env.example`).
const env = loadHarnessEnv();

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
  test: {
    environment: "node",
    include: ["e2e/datasets/london.exp.ts"],
    env,
    fileParallelism: false,
    testTimeout: 3_600_000,
    hookTimeout: 900_000,
    retry: 0,
  },
});
