import { describe, expect, it } from "vitest";
import { describeAuthError, describeCloudProblem, googleSignInEnabled, pickCloudEnv } from "../src/lib/cloud";

describe("describeAuthError", () => {
  it("explains wrong credentials and unconfirmed addresses", () => {
    expect(describeAuthError({ code: "invalid_credentials", message: "Invalid login credentials" })).toMatch(
      /Wrong e-mail or password/,
    );
    expect(describeAuthError({ message: "Email not confirmed" })).toMatch(/not confirmed/);
  });

  it("explains an existing account, a weak password and rate limits", () => {
    expect(describeAuthError({ code: "user_already_exists" })).toMatch(/already exists/);
    expect(describeAuthError({ message: "User already registered" })).toMatch(/already exists/);
    expect(describeAuthError({ code: "weak_password", message: "Password should be at least 6 characters" })).toMatch(
      /too weak/,
    );
    expect(describeAuthError({ status: 429, message: "x" })).toMatch(/Too many attempts/);
  });

  it("says plainly when Google is not switched on and when the network is down", () => {
    expect(describeAuthError({ code: "provider_disabled" })).toMatch(/Google sign-in is not set up yet/);
    expect(describeAuthError({ message: "Unsupported provider: provider is not enabled" })).toMatch(/Google sign-in/);
    expect(describeAuthError({ message: "Failed to fetch" })).toMatch(/Cannot reach the server/);
  });

  it("keeps the original text of an error it does not know, and never returns an empty string for one", () => {
    expect(describeAuthError({ message: "Some new thing" })).toBe("Some new thing");
    expect(describeAuthError({})).toBe("Something went wrong. Try again.");
    expect(describeAuthError(null)).toBe("");
  });

  it("returns friendly Polish messages without raw technical fallback text", () => {
    expect(describeAuthError({ code: "invalid_credentials" }, "pl")).toMatch(/Nieprawidłowy e-mail lub hasło/);
    expect(describeAuthError({ message: "PGERR_RAW_TRACE" }, "pl")).not.toMatch(/PGERR_RAW_TRACE/);
    expect(describeCloudProblem("not-configured", "pl")).not.toMatch(/FACELAB_SUPABASE_URL|\.env\.local/);
    expect(describeCloudProblem("not-configured", "en")).not.toMatch(/FACELAB_SUPABASE_URL|\.env\.local/);
  });
});

describe("the Google switch", () => {
  it("is on unless switched off, and only the named variables are picked", () => {
    expect(googleSignInEnabled({})).toBe(true);
    expect(googleSignInEnabled({ FACELAB_AUTH_GOOGLE: " On " })).toBe(true);
    expect(googleSignInEnabled({ FACELAB_AUTH_GOOGLE: "off" })).toBe(false);
    expect(googleSignInEnabled({ FACELAB_AUTH_GOOGLE: " OFF " })).toBe(false);
    const picked = pickCloudEnv({ FACELAB_AUTH_GOOGLE: "on", FACELAB_SUPABASE_URL: "u", SECRET_THING: "no" });
    expect(Object.keys(picked).sort()).toEqual([
      "FACELAB_AUTH_GOOGLE",
      "FACELAB_SUPABASE_ANON_KEY",
      "FACELAB_SUPABASE_URL",
    ]);
  });
});
