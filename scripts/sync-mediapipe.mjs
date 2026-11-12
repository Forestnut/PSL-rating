/**
 * Copies the MediaPipe vision WASM runtime out of node_modules into /public so the browser
 * can load it from our own origin (no third-party CDN required for the runtime itself).
 * The .task model file is NOT vendored: it is resolved at runtime (local file or CDN) and the
 * UI always degrades gracefully to manual landmark placement when it is unavailable.
 */
import { cp, mkdir, access, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules/@mediapipe/tasks-vision/wasm");
const dest = join(root, "public/mediapipe/wasm");

try {
  await access(src);
} catch {
  console.warn("[sync-mediapipe] @mediapipe/tasks-vision not installed, skipping");
  process.exit(0);
}
// Start from an empty folder: files of a previously installed version must not survive a version
// change (0.10.x ships `nosimd` builds that 1.2.x does not), or the browser could load a WASM binary
// that does not belong to the installed JavaScript.
await rm(dest, { recursive: true, force: true });
await mkdir(dest, { recursive: true });
await cp(src, dest, { recursive: true });
console.log("[sync-mediapipe] runtime copied to public/mediapipe/wasm");
