/**
 * Settings are read synchronously during hydration and therefore live in `localStorage`, but a backup
 * that forgot them would not be a restore. These tests pin the adapter that carries them through the
 * portable format.
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  SETTINGS_BACKUP_KEY,
  mergeSettings,
  settingsFromRecords,
  settingsToRecords,
} from "../src/lib/settings";

describe("settings in backups", () => {
  it("round-trips the user's configuration", () => {
    const settings = structuredClone(DEFAULT_SETTINGS);
    // A delegate picked in Settings carries the marker that makes it a choice.
    settings.detection.delegate = "GPU";
    settings.detection.delegateChosen = true;
    settings.ai.taskBindings.facegpt = { providerId: "ollama", model: "llama3" };
    settings.privacy.retentionDays = 30;

    const [record] = settingsToRecords(settings);
    expect(record.key).toBe(SETTINGS_BACKUP_KEY);
    expect(record.scope).toBe("app");

    const restored = settingsFromRecords([record]);
    expect(restored?.detection.delegate).toBe("GPU");
    expect(restored?.detection.delegateChosen).toBe(true);
    expect(restored?.ai.taskBindings.facegpt).toEqual({ providerId: "ollama", model: "llama3" });
    expect(restored?.privacy.retentionDays).toBe(30);
  });

  it("returns null when the file carries no settings, so defaults never overwrite a workspace", () => {
    expect(settingsFromRecords([])).toBeNull();
  });

  it("tolerates a partial or older settings blob", () => {
    const restored = settingsFromRecords([
      {
        key: SETTINGS_BACKUP_KEY,
        value: { version: 1, ai: { temperature: 0.9 } },
        scope: "app",
        ownerId: null,
        updatedAt: 1,
      },
    ]);
    expect(restored?.ai.temperature).toBe(0.9);
    // Fields the file does not know about fall back to defaults instead of becoming undefined.
    expect(restored?.detection.delegate).toBe(DEFAULT_SETTINGS.detection.delegate);
    expect(restored?.privacy.rememberChats).toBe(DEFAULT_SETTINGS.privacy.rememberChats);
    expect(restored?.privacy.retentionDays).toBe(DEFAULT_SETTINGS.privacy.retentionDays);
  });

  it("keeps unknown keys out of the way rather than crashing on them", () => {
    expect(() => mergeSettings({ somethingNew: true })).not.toThrow();
    expect(mergeSettings(null).version).toBe(DEFAULT_SETTINGS.version);
  });
});

/**
 * The default delegate changed from GPU to CPU on 2026-11-12, for repeatable measurements. The whole
 * settings blob is written whenever any preference changes, so nearly every existing installation has
 * `delegate: "GPU"` stored without anybody having chosen it. Reading that as a choice would leave the
 * new default without effect; overriding a real choice later would be wrong. The marker
 * `delegateChosen` — set by the control in Settings → Detection — tells the two apart.
 */
describe("detection delegate default", () => {
  it("is the CPU", () => {
    expect(DEFAULT_SETTINGS.detection.delegate).toBe("CPU");
    expect(DEFAULT_SETTINGS.detection.delegateChosen).toBeUndefined();
    expect(mergeSettings(null).detection.delegate).toBe("CPU");
    expect(mergeSettings({}).detection.delegate).toBe("CPU");
  });

  it("reads a stored GPU without the marker as the old default, not as a choice", () => {
    const stored = {
      version: 2,
      detection: { modelUrls: ["/m/a.task"], delegate: "GPU", autoRunOnOpen: true },
      onboardingDismissed: true,
    };
    const merged = mergeSettings(stored);
    expect(merged.detection.delegate).toBe("CPU");
    expect(merged.detection.delegateChosen).toBeUndefined();
    // Nothing else in the blob is touched.
    expect(merged.detection.modelUrls).toEqual(["/m/a.task"]);
    expect(merged.detection.autoRunOnOpen).toBe(true);
    expect(merged.onboardingDismissed).toBe(true);
  });

  it("keeps a GPU that was chosen", () => {
    const merged = mergeSettings({ detection: { delegate: "GPU", delegateChosen: true } });
    expect(merged.detection.delegate).toBe("GPU");
    expect(merged.detection.delegateChosen).toBe(true);
    // …and it stays chosen through another read, as after a reload.
    expect(mergeSettings(JSON.parse(JSON.stringify(merged))).detection.delegate).toBe("GPU");
  });

  it("keeps a CPU that was chosen, so a later change of the default cannot move it", () => {
    const merged = mergeSettings({ detection: { delegate: "CPU", delegateChosen: true } });
    expect(merged.detection.delegate).toBe("CPU");
    expect(merged.detection.delegateChosen).toBe(true);
  });

  it("falls back to the default for a value the detector does not know, marker or not", () => {
    for (const detection of [
      { delegate: "NPU", delegateChosen: true },
      { delegate: 1, delegateChosen: true },
      { delegateChosen: true },
      { delegate: "GPU", delegateChosen: "yes" },
    ]) {
      const merged = mergeSettings({ detection });
      expect(merged.detection.delegate).toBe("CPU");
      expect(merged.detection.delegateChosen).toBeUndefined();
    }
  });

  it("applies the same rule to a backup made before the change", () => {
    const restored = settingsFromRecords([
      {
        key: SETTINGS_BACKUP_KEY,
        value: { version: 2, detection: { modelUrls: [], delegate: "GPU", autoRunOnOpen: false } },
        scope: "app",
        ownerId: null,
        updatedAt: 1,
      },
    ]);
    expect(restored?.detection.delegate).toBe("CPU");
  });

  it("does not modify the object it is given", () => {
    const stored = { detection: { delegate: "GPU" } };
    mergeSettings(stored);
    expect(stored).toEqual({ detection: { delegate: "GPU" } });
  });
});
