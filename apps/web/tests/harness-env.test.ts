import { describe, expect, it } from "vitest";
import { parseEnvFile } from "../e2e/support/dotenv";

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
});
