/**
 * Settings are read synchronously during hydration and therefore live in `localStorage`, but a backup
 * that forgot them would not be a restore. These tests pin the adapter that carries them through the
 * portable format.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, SETTINGS_BACKUP_KEY, mergeSettings, settingsFromRecords, settingsToRecords } from "../src/lib/settings";

describe("settings in backups", () => {
  it("round-trips the user's configuration", () => {
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.detection.delegate = "CPU";
    settings.ai.taskBindings.facegpt = { providerId: "ollama", model: "llama3" };
    settings.privacy.retentionDays = 30;

    const [record] = settingsToRecords(settings);
    expect(record.key).toBe(SETTINGS_BACKUP_KEY);
    expect(record.scope).toBe("app");

    const restored = settingsFromRecords([record]);
    expect(restored?.detection.delegate).toBe("CPU");
    expect(restored?.ai.taskBindings.facegpt).toEqual({ providerId: "ollama", model: "llama3" });
    expect(restored?.privacy.retentionDays).toBe(30);
  });

  it("returns null when the file carries no settings, so defaults never overwrite a workspace", () => {
    expect(settingsFromRecords([])).toBeNull();
  });

  it("tolerates a partial or older settings blob", () => {
    const restored = settingsFromRecords([
      { key: SETTINGS_BACKUP_KEY, value: { version: 1, ai: { temperature: 0.9 } }, scope: "app", ownerId: null, updatedAt: 1 },
    ]);
    expect(restored?.ai.temperature).toBe(0.9);
    // Fields the file does not know about fall back to defaults instead of becoming undefined.
    expect(restored?.detection.delegate).toBe(DEFAULT_SETTINGS.detection.delegate);
    expect(restored?.privacy.storeImages).toBe(DEFAULT_SETTINGS.privacy.storeImages);
  });

  it("keeps unknown keys out of the way rather than crashing on them", () => {
    expect(() => mergeSettings({ somethingNew: true })).not.toThrow();
    expect(mergeSettings(null).version).toBe(DEFAULT_SETTINGS.version);
  });
});
