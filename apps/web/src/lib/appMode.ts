import type { CloudConfig } from "./cloud";

/**
 * FaceLab runs in one of two explicit modes:
 * - `"local"`: fully offline-capable, zero-account, IndexedDB-only mode.
 * - `"cloud"`: Supabase is configured and the user has an authenticated session.
 */
export type AppMode = "local" | "cloud";

export type AppModeReason =
  | "signed-in-cloud"
  | "cloud-not-configured"
  | "cloud-bad-config"
  | "cloud-signed-out"
  | "offline"
  | "user-forced-local";

export interface AppModeState {
  mode: AppMode;
  reason: AppModeReason;
  /** True when the build has a valid public Supabase configuration (anon/publishable key only). */
  cloudConfigured: boolean;
  /** True when the device currently appears online (never blocks local mode). */
  online: boolean;
  /** True when the user has an active Supabase Auth session. */
  authenticated: boolean;
}

export interface AppCapabilities {
  /** Local IndexedDB face analysis, landmarks, scoring, export, and history. */
  localAnalysis: true;
  /** Reading local settings and coach preferences. */
  localProfile: true;
  /** Cloud account sign-in / sign-up UI can be offered. */
  canSignIn: boolean;
  /** Private cloud photo backup and Friend Groups sync. */
  cloudSync: boolean;
  /** Reading public social feed, forum, guides, and product catalogue. */
  readSocial: boolean;
  /** Publishing posts, comments, threads, reviews, likes, or follows. */
  writeSocial: boolean;
  /** Uploading private photos to cloud storage / sharing with Friend Groups. */
  sharePhotos: boolean;
  /** Opening public invite preview pages (`/invite/:token`). */
  previewInvites: boolean;
}

export interface ResolveAppModeInput {
  cloudConfig: CloudConfig;
  authenticated: boolean;
  online?: boolean;
  preferLocal?: boolean;
}

/**
 * Pure resolver separating local-only operation from cloud-connected mode.
 * Local mode is always the safe default when offline, signed out, or unconfigured.
 */
export function resolveAppMode({
  cloudConfig,
  authenticated,
  online = true,
  preferLocal = false,
}: ResolveAppModeInput): AppModeState {
  const cloudConfigured = cloudConfig.ok;

  if (preferLocal) {
    return {
      mode: "local",
      reason: "user-forced-local",
      cloudConfigured,
      online,
      authenticated,
    };
  }

  if (!cloudConfigured) {
    return {
      mode: "local",
      reason: cloudConfig.reason === "not-configured" ? "cloud-not-configured" : "cloud-bad-config",
      cloudConfigured: false,
      online,
      authenticated: false,
    };
  }

  if (!online) {
    return {
      mode: "local",
      reason: "offline",
      cloudConfigured: true,
      online: false,
      authenticated,
    };
  }

  if (!authenticated) {
    return {
      mode: "local",
      reason: "cloud-signed-out",
      cloudConfigured: true,
      online: true,
      authenticated: false,
    };
  }

  return {
    mode: "cloud",
    reason: "signed-in-cloud",
    cloudConfigured: true,
    online: true,
    authenticated: true,
  };
}

/**
 * Derives UI/feature capabilities strictly from app mode + active account status.
 * Note: server-side RLS policies remain the source of truth; these checks only gate client flows.
 */
export function getAppCapabilities(state: AppModeState, options?: { isAccountActive?: boolean }): AppCapabilities {
  const cloudReady = state.mode === "cloud";
  const canWrite = cloudReady && Boolean(options?.isAccountActive);

  return {
    localAnalysis: true,
    localProfile: true,
    canSignIn: state.cloudConfigured && state.online && !state.authenticated,
    cloudSync: cloudReady,
    readSocial: state.cloudConfigured && state.online,
    writeSocial: canWrite,
    sharePhotos: canWrite,
    previewInvites: state.cloudConfigured && state.online,
  };
}

export function isLocalMode(state: Pick<AppModeState, "mode">): boolean {
  return state.mode === "local";
}

export function isCloudMode(state: Pick<AppModeState, "mode">): boolean {
  return state.mode === "cloud";
}

/** Browser-safe online check that defaults to `true` in non-browser runtimes. */
export function readNavigatorOnline(): boolean {
  if (typeof navigator === "undefined" || typeof navigator.onLine !== "boolean") return true;
  return navigator.onLine;
}

const PREFER_LOCAL_KEY = "facelab.app-mode.prefer-local";

export function readPreferLocal(): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(PREFER_LOCAL_KEY) === "1";
  } catch {
    return false;
  }
}

export function writePreferLocal(preferLocal: boolean): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (preferLocal) {
      localStorage.setItem(PREFER_LOCAL_KEY, "1");
    } else {
      localStorage.removeItem(PREFER_LOCAL_KEY);
    }
  } catch {
    // Ignore storage quota or privacy-mode failures.
  }
}
