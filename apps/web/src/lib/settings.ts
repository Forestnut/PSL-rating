/**
 * Client settings.
 *
 * Contains preferences only. API keys are never stored here: they live in the server-side vault
 * (see `src/server/vault.ts`) and the browser only ever learns whether a provider is configured.
 */
import type { AITask } from "@facelab/ai/catalog";
import { DEFAULT_PROFILE_ID } from "@facelab/domain/scoring/profiles";
import type { SettingRecord } from "./persistence/types";

export interface TaskBinding {
  providerId: string;
  model: string;
}

export interface AppSettings {
  /** Schema version for migrations. */
  version: 2;
  analysis: {
    defaultProfileId: string;
    targetSex: "male" | "female" | null;
    referenceSex: "male" | "female" | null;
    autoDetectOnUpload: boolean;
    autoSnapshotOnSave: boolean;
  };
  ai: {
    taskBindings: Record<AITask, TaskBinding | null>;
    temperature: number;
    maxTokens: number;
    /** Explicit consent gate for sending an image to a non-local provider. */
    consentExternalImages: boolean;
    /** Never true for local providers, which are exempt. */
    requestTimeoutMs: number;
    includeImageInInterpretation: boolean;
  };
  privacy: {
    retentionDays: number | null;
    rememberChats: boolean;
  };
  detection: {
    modelUrls: string[];
    /** `CPU` by default: repeatable on every device. `GPU` is an explicit choice. */
    delegate: "GPU" | "CPU";
    /**
     * True once the delegate was picked in Settings → Detection.
     *
     * Until 2026-11-12 the default was `GPU`, and the whole blob is written whenever any preference
     * changes — so a stored `GPU` without this marker is the old default, not a choice, and is read
     * as the current default. See `mergeSettings`.
     */
    delegateChosen?: boolean;
    autoRunOnOpen: boolean;
    /** Optional remote 3D reconstruction HTTP endpoint (expert mode override; falls back to VITE_RECON3D_URL). */
    recon3dUrl?: string;
  };
  ui: {
    /**
     * Draw landmark guides and metric constructions on photographs outside the editor.
     *
     * `density` was removed in the eighth pass (2026-11-26): nothing read it, so the control in
     * Settings changed a value that no screen used. A stored `density` is ignored by
     * `mergeSettings` and dropped on the next write; see `LEGACY_UI_KEYS`.
     */
    showOverlays: boolean;
    showLandmarkLabels: boolean;
    reduceMotion: boolean;
    /** Show technical diagnostics, formulas, raw exports, and advanced scoring profile tools. */
    expertMode: boolean;
  };
  onboardingDismissed: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  version: 2,
  analysis: {
    defaultProfileId: DEFAULT_PROFILE_ID,
    targetSex: null,
    referenceSex: null,
    autoDetectOnUpload: true,
    autoSnapshotOnSave: true,
  },
  ai: {
    taskBindings: {
      vision: null,
      interpretation: null,
      facegpt: null,
      recommendation: null,
      landmark: null,
    },
    temperature: 0.4,
    maxTokens: 1200,
    consentExternalImages: false,
    requestTimeoutMs: 120_000,
    includeImageInInterpretation: false,
  },
  privacy: {
    retentionDays: null,
    rememberChats: true,
  },
  detection: {
    modelUrls: [],
    delegate: "CPU",
    autoRunOnOpen: false,
  },
  ui: {
    showOverlays: true,
    showLandmarkLabels: false,
    reduceMotion: false,
    expertMode: false,
  },
  onboardingDismissed: false,
};

export const mergeSettings = (partial: unknown): AppSettings => {
  const base = structuredClone(DEFAULT_SETTINGS);
  if (!partial || typeof partial !== "object") return base;
  const input = partial as Partial<AppSettings>;
  return {
    ...base,
    ...input,
    analysis: mergeAnalysisSettings(base.analysis, input.analysis),
    ai: {
      ...base.ai,
      ...(input.ai ?? {}),
      taskBindings: { ...base.ai.taskBindings, ...(input.ai?.taskBindings ?? {}) },
      requestTimeoutMs: clampTimeoutMs(input.ai?.requestTimeoutMs),
    },
    privacy: mergePrivacySettings(base.privacy, input.privacy),
    detection: mergeDetectionSettings(base.detection, input.detection),
    ui: mergeUiSettings(base.ui, input.ui),
  };
};

/**
 * Keys that older builds wrote into settings and that nothing reads any more. They are dropped on
 * merge so a restored backup, a stored blob and an exported file all converge on the current shape
 * instead of carrying values that would silently do nothing.
 */
export const LEGACY_UI_KEYS = ["density"] as const;
export const LEGACY_ANALYSIS_KEYS = ["showConfidence"] as const;
export const LEGACY_PRIVACY_KEYS = ["storeImages"] as const;

const mergeAnalysisSettings = (base: AppSettings["analysis"], input: unknown): AppSettings["analysis"] => {
  const merged = { ...base };
  if (!input || typeof input !== "object") return merged;
  const source = input as Record<string, unknown>;
  if (typeof source.defaultProfileId === "string" && source.defaultProfileId.length > 0) {
    merged.defaultProfileId = source.defaultProfileId;
  }
  if (source.targetSex === null || source.targetSex === "male" || source.targetSex === "female") {
    merged.targetSex = source.targetSex;
  }
  if (source.referenceSex === null || source.referenceSex === "male" || source.referenceSex === "female") {
    merged.referenceSex = source.referenceSex;
  }
  if (typeof source.autoDetectOnUpload === "boolean") merged.autoDetectOnUpload = source.autoDetectOnUpload;
  if (typeof source.autoSnapshotOnSave === "boolean") merged.autoSnapshotOnSave = source.autoSnapshotOnSave;
  return merged;
};

const mergePrivacySettings = (base: AppSettings["privacy"], input: unknown): AppSettings["privacy"] => {
  const merged = { ...base };
  if (!input || typeof input !== "object") return merged;
  const source = input as Record<string, unknown>;
  if (
    source.retentionDays === null ||
    (typeof source.retentionDays === "number" && Number.isFinite(source.retentionDays))
  ) {
    merged.retentionDays = source.retentionDays;
  }
  if (typeof source.rememberChats === "boolean") merged.rememberChats = source.rememberChats;
  return merged;
};

/**
 * Merges the `ui` block, taking only keys the current schema knows. Anything else — including the
 * removed `density` — is ignored rather than copied through, and an unknown value for a known key
 * falls back to the default instead of reaching a component.
 */
const mergeUiSettings = (base: AppSettings["ui"], input: unknown): AppSettings["ui"] => {
  const merged = { ...base };
  if (!input || typeof input !== "object") return merged;
  const source = input as Record<string, unknown>;
  if (typeof source.showOverlays === "boolean") merged.showOverlays = source.showOverlays;
  if (typeof source.showLandmarkLabels === "boolean") merged.showLandmarkLabels = source.showLandmarkLabels;
  if (typeof source.reduceMotion === "boolean") merged.reduceMotion = source.reduceMotion;
  if (typeof source.expertMode === "boolean") merged.expertMode = source.expertMode;
  return merged;
};

/**
 * A stored delegate counts only when it was chosen (`delegateChosen`) and is a value the detector
 * knows. Anything else — the pre-2026-11-12 default `GPU`, a damaged value — reads as the default.
 */
const mergeDetectionSettings = (
  base: AppSettings["detection"],
  input: Partial<AppSettings["detection"]> | undefined,
): AppSettings["detection"] => {
  const merged = { ...base, ...(input ?? {}) };
  const chosen = input?.delegateChosen === true && (input.delegate === "GPU" || input.delegate === "CPU");
  if (!chosen) {
    merged.delegate = base.delegate;
    delete merged.delegateChosen;
  }
  return merged;
};

const STORAGE_KEY = "facelab.settings.v2";

/**
 * Backup key for the installation settings blob.
 *
 * Settings are read synchronously during hydration, so they live in `localStorage` rather than the
 * IndexedDB settings store (which is reserved for scoped, user-specific preferences). The portable
 * backup carries them explicitly through the helpers below — a restore that silently forgot the
 * user's provider bindings, detection config and privacy toggles would not be a restore.
 */
export const SETTINGS_BACKUP_KEY = "app.settings";

/**
 * Bounds for the request timeout slider, shared by the settings screen and by the AI client so a
 * stored value can never turn into an unbounded wait (or an instant failure) after a restore from a
 * hand-edited backup.
 */
export const TIMEOUT_SECONDS = { min: 15, max: 300, step: 5 } as const;

export const clampTimeoutMs = (value: unknown): number => {
  const fallback = DEFAULT_SETTINGS.ai.requestTimeoutMs;
  const ms = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  const minMs = TIMEOUT_SECONDS.min * 1000;
  const maxMs = TIMEOUT_SECONDS.max * 1000;
  return Math.min(maxMs, Math.max(minMs, Math.round(ms / 1000) * 1000));
};

export const settingsToRecords = (settings: AppSettings): SettingRecord[] => [
  {
    key: SETTINGS_BACKUP_KEY,
    value: structuredClone(settings),
    scope: "app",
    ownerId: null,
    updatedAt: Date.now(),
  },
];

/** Returns null when the backup carries no settings, so a caller never overwrites with defaults. */
export const settingsFromRecords = (records: readonly SettingRecord[]): AppSettings | null => {
  const record = records.find((item) => item.key === SETTINGS_BACKUP_KEY);
  if (!record) return null;
  return mergeSettings(record.value);
};

export const readSettings = (): AppSettings => {
  if (typeof localStorage === "undefined") return structuredClone(DEFAULT_SETTINGS);
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    return mergeSettings(JSON.parse(raw));
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
};

export const writeSettings = (settings: AppSettings) => {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* storage full or blocked — settings simply will not persist */
  }
};

/** Resolve which provider/model to use for a task, falling back to any configured binding. */
export const resolveTaskBinding = (
  settings: AppSettings,
  task: AITask,
  available: { providerId: string; hasKey: boolean; kind: string }[],
): TaskBinding | null => {
  const explicit = settings.ai.taskBindings[task];
  if (explicit) {
    const provider = available.find((p) => p.providerId === explicit.providerId);
    if (
      provider &&
      (provider.hasKey ||
        provider.kind === "ollama" ||
        provider.kind === "demo" ||
        provider.kind === "openai-compatible")
    ) {
      return explicit;
    }
  }
  const fallback = available.find(
    (p) => p.hasKey || p.kind === "ollama" || p.kind === "demo" || p.kind === "openai-compatible",
  );
  if (!fallback) return null;
  return { providerId: fallback.providerId, model: "" };
};
