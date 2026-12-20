/**
 * The eighth pass (2026-11-26) removed `ui.density`, which no screen read, and made the request
 * timeout a real bound instead of a number the client never sent. These tests pin the migration: an
 * old blob, an old backup and a hand-edited one all come out in the current shape, and a value the
 * schema does not know never reaches a component.
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  SETTINGS_BACKUP_KEY,
  TIMEOUT_SECONDS,
  clampTimeoutMs,
  mergeSettings,
  settingsFromRecords,
} from "../src/lib/settings";

describe("settings migration after the eighth pass", () => {
  it("ignores a stored density instead of carrying it into the current shape", () => {
    const merged = mergeSettings({ version: 2, ui: { density: "compact", showOverlays: false } });
    expect("density" in merged.ui).toBe(false);
    expect(merged.ui.showOverlays).toBe(false);
    // The other switches keep their defaults because the blob did not name them.
    expect(merged.ui.reduceMotion).toBe(DEFAULT_SETTINGS.ui.reduceMotion);
  });

  it("drops density from a restored backup, so an old file cannot resurrect the dead key", () => {
    const restored = settingsFromRecords([
      {
        key: SETTINGS_BACKUP_KEY,
        value: { version: 1, ui: { density: "compact", reduceMotion: true }, onboardingDismissed: false },
        scope: "app",
        ownerId: null,
        updatedAt: 1,
      },
    ]);
    expect(restored).not.toBeNull();
    expect("density" in restored!.ui).toBe(false);
    expect(restored!.ui.reduceMotion).toBe(true);
  });

  it("takes only boolean values for the switches it keeps", () => {
    const merged = mergeSettings({
      ui: { showOverlays: "yes", showLandmarkLabels: 1, reduceMotion: null, expertMode: "yes" },
    });
    expect(merged.ui.showOverlays).toBe(DEFAULT_SETTINGS.ui.showOverlays);
    expect(merged.ui.showLandmarkLabels).toBe(DEFAULT_SETTINGS.ui.showLandmarkLabels);
    expect(merged.ui.reduceMotion).toBe(DEFAULT_SETTINGS.ui.reduceMotion);
    expect(DEFAULT_SETTINGS.ui.expertMode).toBe(false);
    expect(merged.ui.expertMode).toBe(false);
    expect(mergeSettings({ ui: { expertMode: true } }).ui.expertMode).toBe(true);
  });

  it("drops dead analysis.showConfidence and privacy.storeImages keys from older blobs and backups", () => {
    const merged = mergeSettings({
      version: 2,
      analysis: { showConfidence: false, targetSex: "female", autoDetectOnUpload: false },
      privacy: { storeImages: false, retentionDays: 14, rememberChats: false },
    });
    expect("showConfidence" in merged.analysis).toBe(false);
    expect("storeImages" in merged.privacy).toBe(false);
    expect(merged.analysis.targetSex).toBe("female");
    expect(merged.analysis.autoDetectOnUpload).toBe(false);
    expect(merged.privacy.retentionDays).toBe(14);
    expect(merged.privacy.rememberChats).toBe(false);

    const restored = settingsFromRecords([
      {
        key: SETTINGS_BACKUP_KEY,
        value: {
          version: 1,
          analysis: { showConfidence: false, autoSnapshotOnSave: false },
          privacy: { storeImages: false, rememberChats: false },
        },
        scope: "app",
        ownerId: null,
        updatedAt: 1,
      },
    ]);
    expect(restored).not.toBeNull();
    expect("showConfidence" in restored!.analysis).toBe(false);
    expect("storeImages" in restored!.privacy).toBe(false);
    expect(restored!.analysis.autoSnapshotOnSave).toBe(false);
    expect(restored!.privacy.rememberChats).toBe(false);
  });

  it("keeps a timeout inside the bounds the UI offers", () => {
    expect(clampTimeoutMs(30_000)).toBe(30_000);
    expect(clampTimeoutMs(1_000)).toBe(TIMEOUT_SECONDS.min * 1000);
    expect(clampTimeoutMs(9_999_999)).toBe(TIMEOUT_SECONDS.max * 1000);
    expect(clampTimeoutMs("nonsense")).toBe(DEFAULT_SETTINGS.ai.requestTimeoutMs);
    expect(clampTimeoutMs(Number.NaN)).toBe(DEFAULT_SETTINGS.ai.requestTimeoutMs);
  });

  it("clamps a timeout restored from a hand-edited backup", () => {
    expect(mergeSettings({ ai: { requestTimeoutMs: 5 } }).ai.requestTimeoutMs).toBe(TIMEOUT_SECONDS.min * 1000);
    expect(mergeSettings({ ai: { requestTimeoutMs: 10_000_000 } }).ai.requestTimeoutMs).toBe(
      TIMEOUT_SECONDS.max * 1000,
    );
    // A missing value falls back to the default rather than becoming undefined.
    expect(mergeSettings({ ai: {} }).ai.requestTimeoutMs).toBe(DEFAULT_SETTINGS.ai.requestTimeoutMs);
  });
});
