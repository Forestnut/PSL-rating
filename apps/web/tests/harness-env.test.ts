import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadHarnessEnv, parseEnvFile } from "../e2e/support/dotenv";

describe("harness .env.local", () => {
  it("reads FACELAB_ keys in the forms PowerShell users write", () => {
    const text = [
      "\uFEFF# comment",
      "FACELAB_LONDON_DIR=C:\\Users\\Rog Asus\\Desktop\\PSL-rating\\datasets\\london",
      'FACELAB_A="with # hash"',
      "FACELAB_B='single' ",
      "export FACELAB_C=plain # trailing",
      "OTHER=ignored",
      "",
    ].join("\r\n");
    expect(parseEnvFile(text)).toEqual({
      FACELAB_LONDON_DIR: "C:\\Users\\Rog Asus\\Desktop\\PSL-rating\\datasets\\london",
      FACELAB_A: "with # hash",
      FACELAB_B: "single",
      FACELAB_C: "plain",
    });
  });

  it("lets a value set in the shell win, and returns what the run will see", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "facelab-env-"));
    writeFileSync(path.join(root, ".env.local"), "FACELAB_TEST_A=file\nFACELAB_TEST_B=file\n");
    writeFileSync(path.join(root, ".env"), "FACELAB_TEST_B=dotenv\nFACELAB_TEST_C=dotenv\n");
    process.env.FACELAB_TEST_A = "shell";
    try {
      expect(loadHarnessEnv(root)).toEqual({
        FACELAB_TEST_A: "shell",
        FACELAB_TEST_B: "file",
        FACELAB_TEST_C: "dotenv",
      });
      expect(process.env.FACELAB_TEST_A).toBe("shell");
    } finally {
      for (const key of ["FACELAB_TEST_A", "FACELAB_TEST_B", "FACELAB_TEST_C"]) delete process.env[key];
    }
  });
});
