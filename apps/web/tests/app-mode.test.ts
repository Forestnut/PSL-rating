import { afterEach, describe, expect, it } from "vitest";
import {
  getAppCapabilities,
  isCloudMode,
  isLocalMode,
  readPreferLocal,
  resolveAppMode,
  writePreferLocal,
} from "../src/lib/appMode";
import type { CloudConfig } from "../src/lib/cloud";

const configuredCloud: CloudConfig = {
  ok: true,
  url: "https://example.supabase.co",
  key: "sb_publishable_test_key",
};

const unconfiguredCloud: CloudConfig = { ok: false, reason: "not-configured" };
const badCloud: CloudConfig = { ok: false, reason: "secret-key" };

describe("appMode", () => {
  afterEach(() => {
    writePreferLocal(false);
  });

  it("stays in local mode when cloud is not configured", () => {
    const state = resolveAppMode({ cloudConfig: unconfiguredCloud, authenticated: true, online: true });
    expect(state.mode).toBe("local");
    expect(state.reason).toBe("cloud-not-configured");
    expect(state.cloudConfigured).toBe(false);
    expect(state.authenticated).toBe(false);
    expect(isLocalMode(state)).toBe(true);
    expect(isCloudMode(state)).toBe(false);
  });

  it("stays in local mode when cloud config is invalid or contains a secret key", () => {
    const state = resolveAppMode({ cloudConfig: badCloud, authenticated: false, online: true });
    expect(state.mode).toBe("local");
    expect(state.reason).toBe("cloud-bad-config");
    expect(state.cloudConfigured).toBe(false);
  });

  it("stays in local mode when offline even if cloud is configured and user is signed in", () => {
    const state = resolveAppMode({ cloudConfig: configuredCloud, authenticated: true, online: false });
    expect(state.mode).toBe("local");
    expect(state.reason).toBe("offline");
    expect(state.cloudConfigured).toBe(true);
    expect(state.authenticated).toBe(true);
  });

  it("stays in local mode when signed out", () => {
    const state = resolveAppMode({ cloudConfig: configuredCloud, authenticated: false, online: true });
    expect(state.mode).toBe("local");
    expect(state.reason).toBe("cloud-signed-out");
    expect(isLocalMode(state)).toBe(true);
  });

  it("honors explicit user-forced local mode", () => {
    const state = resolveAppMode({
      cloudConfig: configuredCloud,
      authenticated: true,
      online: true,
      preferLocal: true,
    });
    expect(state.mode).toBe("local");
    expect(state.reason).toBe("user-forced-local");
  });

  it("enters cloud mode only when configured, online, signed in, and not forced local", () => {
    const state = resolveAppMode({ cloudConfig: configuredCloud, authenticated: true, online: true });
    expect(state.mode).toBe("cloud");
    expect(state.reason).toBe("signed-in-cloud");
    expect(isCloudMode(state)).toBe(true);
  });

  it("derives safe capabilities in every mode", () => {
    const localUnconfigured = getAppCapabilities(
      resolveAppMode({ cloudConfig: unconfiguredCloud, authenticated: false, online: true }),
    );
    expect(localUnconfigured.localAnalysis).toBe(true);
    expect(localUnconfigured.localProfile).toBe(true);
    expect(localUnconfigured.canSignIn).toBe(false);
    expect(localUnconfigured.cloudSync).toBe(false);
    expect(localUnconfigured.readSocial).toBe(false);
    expect(localUnconfigured.writeSocial).toBe(false);
    expect(localUnconfigured.sharePhotos).toBe(false);
    expect(localUnconfigured.previewInvites).toBe(false);

    const signedOutOnline = getAppCapabilities(
      resolveAppMode({ cloudConfig: configuredCloud, authenticated: false, online: true }),
    );
    expect(signedOutOnline.canSignIn).toBe(true);
    expect(signedOutOnline.readSocial).toBe(true);
    expect(signedOutOnline.previewInvites).toBe(true);
    expect(signedOutOnline.writeSocial).toBe(false);
    expect(signedOutOnline.sharePhotos).toBe(false);

    const cloudInactive = getAppCapabilities(
      resolveAppMode({ cloudConfig: configuredCloud, authenticated: true, online: true }),
      { isAccountActive: false },
    );
    expect(cloudInactive.cloudSync).toBe(true);
    expect(cloudInactive.writeSocial).toBe(false);
    expect(cloudInactive.sharePhotos).toBe(false);

    const cloudActive = getAppCapabilities(
      resolveAppMode({ cloudConfig: configuredCloud, authenticated: true, online: true }),
      { isAccountActive: true },
    );
    expect(cloudActive.cloudSync).toBe(true);
    expect(cloudActive.writeSocial).toBe(true);
    expect(cloudActive.sharePhotos).toBe(true);
  });

  it("handles prefer-local persistence gracefully when localStorage is unavailable", () => {
    expect(readPreferLocal()).toBe(false);
    writePreferLocal(true);
    expect(readPreferLocal()).toBe(false);
  });
});
