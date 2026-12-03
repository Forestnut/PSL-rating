import { defineConfig } from "tsup";

// One file for production. Workspace packages ship TypeScript sources, so they are bundled in;
// npm dependencies stay external.
export default defineConfig({
  entry: ["src/main.ts"],
  format: ["esm"],
  platform: "node",
  target: "node22",
  noExternal: [/^@facelab\//],
  sourcemap: true,
  clean: true,
});
