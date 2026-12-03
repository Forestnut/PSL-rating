import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The MediaPipe runtime is pinned to one exact release.
 *
 * `@mediapipe/tasks-vision` 1.x reports usage metrics to Google from every task instance and offers no
 * switch for it; 0.10.35 is the last release without that logger and returned identical landmarks in
 * the benchmark (`docs/research/mediapipe-benchmark.md`). A caret range would let `npm install` move the
 * project back onto a reporting release without anyone deciding to, so the range itself is tested.
 *
 * These are static checks: no browser, no network. The browser suite watches the real requests
 * (`e2e/synthetic/third-party.e2e.ts`).
 */
const root = path.resolve(__dirname, "..");
const read = (file: string): string => readFileSync(path.join(root, file), "utf8");
const PACKAGE = "@mediapipe/tasks-vision";
const PINNED = "0.10.35";
/** Usage-metrics endpoint of the 1.x releases. */
const TELEMETRY_HOST = "odml.pa.googleapis.com";

describe("MediaPipe runtime pin", () => {
  it("is declared as an exact version, not a range", () => {
    const declared = (JSON.parse(read("package.json")) as { dependencies: Record<string, string> }).dependencies[
      PACKAGE
    ];
    expect(declared).toBe(PINNED);
    expect(declared).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("is what the lockfile resolves, with an integrity hash", () => {
    // pnpm-lock.yaml lives at the repository root (pnpm workspace). Read as text: no YAML parser needed.
    const lock = readFileSync(path.join(root, "../..", "pnpm-lock.yaml"), "utf8");
    const importer = /\n {2}apps\/web:\n([\s\S]*?)(?=\n {2}\S|\n\S)/.exec(lock)?.[1] ?? "";
    expect(importer).toContain(`'${PACKAGE}':\n        specifier: ${PINNED}\n        version: ${PINNED}\n`);
    // Exactly one resolved release of the package, with an integrity hash.
    const releases = [
      ...lock.matchAll(new RegExp(`\\n  '${PACKAGE}@([^']+)':\\n    resolution: \\{integrity: (sha512-[^,}]+)`, "g")),
    ];
    expect(releases.map((match) => match[1])).toEqual([PINNED]);
  });

  const installedDir = path.join(root, "node_modules", PACKAGE);
  const installed = existsSync(path.join(installedDir, "package.json"));

  it.skipIf(!installed)(
    "is the installed release, and neither its scripts nor its WASM binaries name the usage-metrics endpoint",
    () => {
      const manifest = JSON.parse(readFileSync(path.join(installedDir, "package.json"), "utf8")) as { version: string };
      expect(manifest.version).toBe(PINNED);
      const isCode = (file: string) => /\.(mjs|cjs|js|wasm)$/.test(file);
      const code = [
        ...readdirSync(installedDir)
          .filter(isCode)
          .map((file) => path.join(installedDir, file)),
        ...readdirSync(path.join(installedDir, "wasm"))
          .filter(isCode)
          .map((file) => path.join(installedDir, "wasm", file)),
      ];
      // Two bundles, three loaders, three binaries.
      expect(code.length).toBe(8);
      // Absence of the address is evidence, not proof; the browser suite watches the actual requests.
      for (const file of code) expect(readFileSync(file).includes(TELEMETRY_HOST), path.basename(file)).toBe(false);
    },
  );

  const served = path.join(root, "public/mediapipe/wasm");

  it.skipIf(!installed || !existsSync(served))("serves exactly the WASM files of the installed release", () => {
    const shipped = readdirSync(path.join(installedDir, "wasm")).sort();
    expect(readdirSync(served).sort()).toEqual(shipped);
    for (const file of shipped) {
      const a = readFileSync(path.join(installedDir, "wasm", file));
      const b = readFileSync(path.join(served, file));
      expect(a.equals(b), file).toBe(true);
    }
  });
});
