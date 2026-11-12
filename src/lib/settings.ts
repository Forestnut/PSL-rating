/**
 * Client settings.
 *
 * Contains preferences only. API keys are never stored here: they live in the server-side vault
 * (see `src/server/vault.ts`) and the browser only ever learns whether a provider is configured.
 */
import type { AITask } from "../ai/catalog";
import { DEFAULT_PROFILE_ID } from "../domain/scoring/profiles";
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
    showConfidence: boolean;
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
    storeImages: boolean;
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
  };
  ui: {
    density: "comfortable" | "compact";
    showOverlays: boolean;
    showLandmarkLabels: boolean;
    reduceMotion: boolean;
  };
  onboardingDismissed: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  version: 2,
  analysis: {
    defaultProfileId: DEFAULT_PROFILE_ID,
    targetSex: null,
    referenceSex: null,
    showConfidence: true,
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
    storeImages: true,
    retentionDays: null,
    rememberChats: true,
  },
  detection: {
    modelUrls: [],
    delegate: "CPU",
    autoRunOnOpen: false,
  },
  ui: {
    density: "comfortable",
    showOverlays: true,
    showLandmarkLabels: false,
    reduceMotion: false,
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
    analysis: { ...base.analysis, ...(input.analysis ?? {}) },
    ai: {
      ...base.ai,
      ...(input.ai ?? {}),
      taskBindings: { ...base.ai.taskBindings, ...(input.ai?.taskBindings ?? {}) },
    },
    privacy: { ...base.privacy, ...(input.privacy ?? {}) },
    detection: mergeDetectionSettings(base.detection, input.detection),
    ui: { ...base.ui, ...(input.ui ?? {}) },
  };
};

/**
 * A stored delegate counts only when it was chosen (`delegateChosen`) and is a value the detector
 * knows. Anything else — the pre-2026-11-12 default `GPU`, a damaged value — reads as the default.
 */
const mergeDetectionSettings = (base: AppSettings["detection"], input: Partial<AppSettings["detection"]> | undefined): AppSettings["detection"] => {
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
  available: { providerId: string; hasKey: boolean; kind: string }[]
): TaskBinding | null => {
  const explicit = settings.ai.taskBindings[task];
  if (explicit) {
    const provider = available.find((p) => p.providerId === explicit.providerId);
    if (provider && (provider.hasKey || provider.kind === "ollama" || provider.kind === "demo" || provider.kind === "openai-compatible")) {
      return explicit;
    }
  }
  const fallback = available.find(
    (p) => p.hasKey || p.kind === "ollama" || p.kind === "demo" || p.kind === "openai-compatible"
  );
  if (!fallback) return null;
  return { providerId: fallback.providerId, model: "" };
};
