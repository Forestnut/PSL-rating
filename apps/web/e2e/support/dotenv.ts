/**
 * Reads `FACELAB_*` settings of the browser harness from `.env.local` (then `.env`) in the repository
 * root, so nothing has to be set for the whole computer. A variable that is already set in the shell wins.
 * Works the same in PowerShell, cmd and bash.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");

/** `KEY=value` lines; `#` comments, optional quotes, no interpolation. Only `FACELAB_` keys are returned. */
export const parseEnvFile = (text: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const raw of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?(FACELAB_[A-Z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2]!.trim();
    const quote = value[0];
    if ((quote === '"' || quote === "'") && value.lastIndexOf(quote) > 0)
      value = value.slice(1, value.lastIndexOf(quote));
    else value = value.replace(/\s+#.*$/, "");
    out[match[1]!] = value;
  }
  return out;
};

export const loadHarnessEnv = (root: string = REPO_ROOT_DIR): Record<string, string> => {
  const loaded: Record<string, string> = {};
  // `.env.local` first, so it wins over `.env`.
  for (const name of [".env.local", ".env"]) {
    const file = path.join(root, name);
    if (!existsSync(file)) continue;
    for (const [key, value] of Object.entries(parseEnvFile(readFileSync(file, "utf8"))))
      if (!(key in loaded)) loaded[key] = value;
  }
  // A shell value wins, and what is returned is what the run will see (Vitest's `test.env` is applied on top of the inherited environment).
  const effective: Record<string, string> = {};
  for (const [key, value] of Object.entries(loaded)) {
    if (process.env[key] === undefined) process.env[key] = value;
    effective[key] = process.env[key]!;
  }
  return effective;
};
