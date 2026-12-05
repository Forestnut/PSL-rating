import { describe, expect, it } from "vitest";
import { readCloudConfig } from "../src/lib/cloud";

const URL_OK = "https://mvykxkozrvbpammlubxj.supabase.co";
const jwt = (role: string) => `h.${btoa(JSON.stringify({ role })).replace(/=+$/, "")}.s`;

describe("readCloudConfig", () => {
  it("accepts a project URL with a publishable key", () => {
    const c = readCloudConfig({ FACELAB_SUPABASE_URL: URL_OK, FACELAB_SUPABASE_ANON_KEY: "sb_publishable_abc" });
    expect(c).toEqual({ ok: true, url: URL_OK, key: "sb_publishable_abc" });
  });

  it("accepts the older anon JWT key", () => {
    expect(readCloudConfig({ FACELAB_SUPABASE_URL: URL_OK, FACELAB_SUPABASE_ANON_KEY: jwt("anon") }).ok).toBe(true);
  });

  it("reports missing values as not configured, not as an error", () => {
    expect(readCloudConfig({})).toEqual({ ok: false, reason: "not-configured" });
    expect(readCloudConfig({ FACELAB_SUPABASE_URL: URL_OK })).toEqual({ ok: false, reason: "not-configured" });
  });

  it("refuses a secret or service_role key so it can never reach the browser", () => {
    const secret = readCloudConfig({ FACELAB_SUPABASE_URL: URL_OK, FACELAB_SUPABASE_ANON_KEY: "sb_secret_abc" });
    expect(secret).toMatchObject({ ok: false, reason: "secret-key" });
    const service = readCloudConfig({ FACELAB_SUPABASE_URL: URL_OK, FACELAB_SUPABASE_ANON_KEY: jwt("service_role") });
    expect(service).toMatchObject({ ok: false, reason: "secret-key" });
  });

  it("strips a trailing /rest/v1/ and slashes, and rejects non-https or foreign hosts", () => {
    const c = readCloudConfig({
      FACELAB_SUPABASE_URL: `${URL_OK}/rest/v1/`,
      FACELAB_SUPABASE_ANON_KEY: "sb_publishable_abc",
    });
    expect(c).toMatchObject({ ok: true, url: URL_OK });
    expect(
      readCloudConfig({ FACELAB_SUPABASE_URL: "http://x.supabase.co", FACELAB_SUPABASE_ANON_KEY: "sb_publishable_a" }),
    ).toMatchObject({ ok: false, reason: "bad-url" });
    expect(
      readCloudConfig({
        FACELAB_SUPABASE_URL: "https://evil.example.com",
        FACELAB_SUPABASE_ANON_KEY: "sb_publishable_a",
      }),
    ).toMatchObject({ ok: false, reason: "bad-url" });
  });
});

import { pickCloudEnv } from "../src/lib/cloud";

describe("pickCloudEnv", () => {
  it("keeps only the two public values, never any other matching variable", () => {
    const picked = pickCloudEnv({
      FACELAB_SUPABASE_URL: "https://x.supabase.co",
      FACELAB_SUPABASE_ANON_KEY: "sb_publishable_a",
      FACELAB_SUPABASE_SERVICE_ROLE_KEY: "very-secret",
      FACELAB_SUPABASE_ANYTHING: "else",
      OTHER: "nope",
    });
    expect(picked).toEqual({
      FACELAB_SUPABASE_URL: "https://x.supabase.co",
      FACELAB_SUPABASE_ANON_KEY: "sb_publishable_a",
    });
    expect(JSON.stringify(picked)).not.toContain("secret");
  });
});
