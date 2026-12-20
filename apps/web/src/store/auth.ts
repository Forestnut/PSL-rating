import type { Session, SupabaseClient, User } from "@supabase/supabase-js";
import { create } from "zustand";
import {
  getAppCapabilities,
  readNavigatorOnline,
  readPreferLocal,
  resolveAppMode,
  writePreferLocal,
  type AppCapabilities,
  type AppModeState,
} from "../lib/appMode";
import { describeAuthError, type CloudConfig } from "../lib/cloud";
import { cloudConfig as defaultCloudConfig, supabase as defaultSupabase } from "../lib/supabase";

/** Mirrors `public.app_role` from `20261214000000_profiles_rbac_admin.sql`. */
export type AppRole = "user" | "moderator" | "admin";

/** Mirrors `public.account_status` from `20261214000000_profiles_rbac_admin.sql`. */
export type AccountStatus = "active" | "suspended" | "banned";

/** Mirrors `public.biometric_consents.purpose`. */
export type BiometricConsentPurpose = "face_scan" | "video_scan" | "photo_sharing";

/** Mirrors `public.profiles`. */
export interface ProfileRow {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  role: AppRole;
  status: AccountStatus;
  status_reason: string | null;
  suspended_until: string | null;
  locale: string;
  goals: string[];
  age_confirmed_18_plus: boolean;
  onboarding_completed: boolean;
  is_public: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * Editable columns granted to `authenticated` on `public.profiles`.
 * Privileged columns (`role`, `status`, `status_reason`, `suspended_until`, `id`, `created_at`)
 * are intentionally excluded to match the database column grants and trigger.
 */
export type ProfileUpdateInput = Partial<
  Pick<
    ProfileRow,
    | "username"
    | "display_name"
    | "avatar_url"
    | "bio"
    | "locale"
    | "goals"
    | "age_confirmed_18_plus"
    | "onboarding_completed"
    | "is_public"
  >
>;

export interface BiometricConsentRow {
  id: string;
  user_id: string;
  purpose: BiometricConsentPurpose;
  policy_version: string;
  granted_at: string;
  revoked_at: string | null;
}

export const PROFILE_SELECT_COLUMNS =
  "id,username,display_name,avatar_url,bio,role,status,status_reason,suspended_until,locale,goals,age_confirmed_18_plus,onboarding_completed,is_public,created_at,updated_at";

const PRIVILEGED_PROFILE_KEYS = new Set(["id", "role", "status", "status_reason", "suspended_until", "created_at"]);

/**
 * Client-side mirror of `private.is_active()` in `20261214000000_profiles_rbac_admin.sql`:
 * true when 18+ self-attestation is confirmed and account is active (or a suspension has expired).
 */
export function isProfileActive(profile: ProfileRow | null | undefined, now = Date.now()): boolean {
  if (!profile) return false;
  if (!profile.age_confirmed_18_plus) return false;
  if (profile.status === "active") return true;
  if (profile.status === "suspended" && profile.suspended_until) {
    const until = Date.parse(profile.suspended_until);
    return Number.isFinite(until) && until <= now;
  }
  return false;
}

/** Client-side mirror of `private.is_staff()`. Always enforced again by RLS on the server. */
export function isStaffProfile(profile: ProfileRow | null | undefined, now = Date.now()): boolean {
  if (!profile) return false;
  return (profile.role === "moderator" || profile.role === "admin") && isProfileActive(profile, now);
}

/** Client-side mirror of `private.is_admin()`. Always enforced again by RLS on the server. */
export function isAdminProfile(profile: ProfileRow | null | undefined, now = Date.now()): boolean {
  if (!profile) return false;
  return profile.role === "admin" && isProfileActive(profile, now);
}

export function sanitizeProfileUpdate(input: ProfileUpdateInput): ProfileUpdateInput {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (PRIVILEGED_PROFILE_KEYS.has(key) || value === undefined) continue;
    clean[key] = value;
  }
  if (Array.isArray(clean.goals)) {
    clean.goals = clean.goals.filter((g): g is string => typeof g === "string").slice(0, 12);
  }
  return clean as ProfileUpdateInput;
}

const PENDING_AGE_KEY = "facelab.pendingAge18";

/** Remembers an 18+ confirmation made at sign-up, to be saved once the account has a session (e-mail confirmation flow). */
export function rememberPendingAgeConfirmation(): void {
  try {
    window.localStorage.setItem(PENDING_AGE_KEY, "1");
  } catch {
    /* storage unavailable */
  }
}
const takePendingAge = (): boolean => {
  try {
    return window.localStorage.getItem(PENDING_AGE_KEY) === "1";
  } catch {
    return false;
  }
};
const clearPendingAge = () => {
  try {
    window.localStorage.removeItem(PENDING_AGE_KEY);
  } catch {
    /* storage unavailable */
  }
};

export interface AuthStoreDeps {
  getClient: () => SupabaseClient | null;
  getCloudConfig: () => CloudConfig;
  getOnline: () => boolean;
}

export interface AuthState {
  initialized: boolean;
  loading: boolean;
  error: string | null;
  online: boolean;
  preferLocal: boolean;
  session: Session | null;
  user: User | null;
  profile: ProfileRow | null;
  consents: BiometricConsentRow[];
  appMode: AppModeState;
  capabilities: AppCapabilities;
  /** Initialize session, subscribe to auth & online changes. Returns an unsubscribe callback. */
  initialize: (deps?: Partial<AuthStoreDeps>) => Promise<() => void>;
  refreshSession: (deps?: Partial<AuthStoreDeps>) => Promise<void>;
  refreshProfile: (deps?: Partial<AuthStoreDeps>) => Promise<ProfileRow | null>;
  updateProfile: (input: ProfileUpdateInput, deps?: Partial<AuthStoreDeps>) => Promise<ProfileRow>;
  loadConsents: (deps?: Partial<AuthStoreDeps>) => Promise<BiometricConsentRow[]>;
  recordConsent: (
    purpose: BiometricConsentPurpose,
    policyVersion: string,
    deps?: Partial<AuthStoreDeps>,
  ) => Promise<BiometricConsentRow>;
  revokeConsent: (consentId: string, deps?: Partial<AuthStoreDeps>) => Promise<void>;
  signOut: (deps?: Partial<AuthStoreDeps>) => Promise<void>;
  setPreferLocal: (preferLocal: boolean, deps?: Partial<AuthStoreDeps>) => void;
  setOnline: (online: boolean, deps?: Partial<AuthStoreDeps>) => void;
  clearError: () => void;
  reset: (deps?: Partial<AuthStoreDeps>) => void;
}

function resolveDeps(override?: Partial<AuthStoreDeps>): AuthStoreDeps {
  return {
    getClient: override?.getClient ?? defaultSupabase,
    getCloudConfig: override?.getCloudConfig ?? (() => defaultCloudConfig),
    getOnline: override?.getOnline ?? readNavigatorOnline,
  };
}

function computeDerived(
  cloudConfig: CloudConfig,
  user: User | null,
  profile: ProfileRow | null,
  online: boolean,
  preferLocal: boolean,
): { appMode: AppModeState; capabilities: AppCapabilities } {
  const appMode = resolveAppMode({
    cloudConfig,
    authenticated: user !== null,
    online,
    preferLocal,
  });
  const capabilities = getAppCapabilities(appMode, {
    isAccountActive: isProfileActive(profile),
  });
  return { appMode, capabilities };
}

let activeUnsubscribe: (() => void) | null = null;

function buildInitialState(deps?: Partial<AuthStoreDeps>) {
  const resolved = resolveDeps(deps);
  const online = resolved.getOnline();
  const preferLocal = readPreferLocal();
  const derived = computeDerived(resolved.getCloudConfig(), null, null, online, preferLocal);
  return {
    initialized: false,
    loading: false,
    error: null as string | null,
    online,
    preferLocal,
    session: null as Session | null,
    user: null as User | null,
    profile: null as ProfileRow | null,
    consents: [] as BiometricConsentRow[],
    ...derived,
  };
}

export const useAuthStore = create<AuthState>((set, get) => ({
  ...buildInitialState(),

  initialize: async (deps) => {
    const resolved = resolveDeps(deps);
    if (activeUnsubscribe) {
      activeUnsubscribe();
      activeUnsubscribe = null;
    }

    const client = resolved.getClient();
    const online = resolved.getOnline();
    const preferLocal = readPreferLocal();
    const cfg = resolved.getCloudConfig();

    if (!client || !cfg.ok) {
      set({
        initialized: true,
        loading: false,
        error: null,
        online,
        preferLocal,
        session: null,
        user: null,
        profile: null,
        consents: [],
        ...computeDerived(cfg, null, null, online, preferLocal),
      });
      return () => {};
    }

    set({ loading: true, error: null, online, preferLocal });

    try {
      const res = await client.auth.getSession();
      if (res.error) throw res.error;
      const session = res.data.session;
      const user = session?.user ?? null;

      set({
        session,
        user,
        ...computeDerived(cfg, user, user ? get().profile : null, online, preferLocal),
      });

      if (user) {
        await get().refreshProfile(deps);
      } else {
        set({ profile: null, consents: [] });
      }
    } catch (error) {
      set({ error: describeAuthError(error as { message?: string; code?: string; status?: number }) });
    } finally {
      set({ initialized: true, loading: false });
    }

    const { data: subscriptionData } = client.auth.onAuthStateChange((_event, nextSession) => {
      const nextUser = nextSession?.user ?? null;
      const currentOnline = resolved.getOnline();
      const currentPreferLocal = get().preferLocal;
      set({
        session: nextSession,
        user: nextUser,
        error: null,
        ...computeDerived(
          resolved.getCloudConfig(),
          nextUser,
          nextUser && nextUser.id === get().profile?.id ? get().profile : null,
          currentOnline,
          currentPreferLocal,
        ),
      });
      if (nextUser) {
        void get().refreshProfile(deps);
      } else {
        set({ profile: null, consents: [] });
      }
    });

    const onOnline = () => get().setOnline(true, deps);
    const onOffline = () => get().setOnline(false, deps);
    if (typeof window !== "undefined") {
      window.addEventListener("online", onOnline);
      window.addEventListener("offline", onOffline);
    }

    const cleanup = () => {
      subscriptionData.subscription.unsubscribe();
      if (typeof window !== "undefined") {
        window.removeEventListener("online", onOnline);
        window.removeEventListener("offline", onOffline);
      }
      if (activeUnsubscribe === cleanup) {
        activeUnsubscribe = null;
      }
    };
    activeUnsubscribe = cleanup;
    return cleanup;
  },

  refreshSession: async (deps) => {
    const resolved = resolveDeps(deps);
    const client = resolved.getClient();
    const cfg = resolved.getCloudConfig();
    const online = resolved.getOnline();

    if (!client || !cfg.ok) {
      set({
        session: null,
        user: null,
        profile: null,
        consents: [],
        online,
        ...computeDerived(cfg, null, null, online, get().preferLocal),
      });
      return;
    }

    set({ loading: true, error: null });
    try {
      const res = await client.auth.getSession();
      if (res.error) throw res.error;
      const session = res.data.session;
      const user = session?.user ?? null;
      set({
        session,
        user,
        online,
        ...computeDerived(cfg, user, user ? get().profile : null, online, get().preferLocal),
      });
      if (user) {
        await get().refreshProfile(deps);
      } else {
        set({ profile: null, consents: [] });
      }
    } catch (error) {
      set({ error: describeAuthError(error as { message?: string; code?: string; status?: number }) });
    } finally {
      set({ loading: false });
    }
  },

  refreshProfile: async (deps) => {
    const resolved = resolveDeps(deps);
    const client = resolved.getClient();
    const user = get().user;
    if (!client || !user) {
      set({
        profile: null,
        ...computeDerived(resolved.getCloudConfig(), user, null, get().online, get().preferLocal),
      });
      return null;
    }

    const res = await client.from("profiles").select(PROFILE_SELECT_COLUMNS).eq("id", user.id).single();
    if (res.error) {
      set({ error: describeAuthError(res.error) });
      return null;
    }

    let profile = res.data as ProfileRow;
    // 18+ ticked while creating the account: save it as soon as the account has a session.
    if (!profile.age_confirmed_18_plus && takePendingAge()) {
      const saved = await client
        .from("profiles")
        .update({ age_confirmed_18_plus: true })
        .eq("id", user.id)
        .select(PROFILE_SELECT_COLUMNS)
        .single();
      if (!saved.error) {
        profile = saved.data as ProfileRow;
        clearPendingAge();
      }
    } else if (profile.age_confirmed_18_plus) {
      clearPendingAge();
    }
    set({
      profile,
      ...computeDerived(resolved.getCloudConfig(), user, profile, get().online, get().preferLocal),
    });
    return profile;
  },

  updateProfile: async (input, deps) => {
    const resolved = resolveDeps(deps);
    const client = resolved.getClient();
    const user = get().user;
    if (!client || !user) {
      throw new Error("Sign in to update your cloud profile.");
    }

    const payload = sanitizeProfileUpdate(input);
    const res = await client.from("profiles").update(payload).eq("id", user.id).select(PROFILE_SELECT_COLUMNS).single();

    if (res.error) throw res.error;
    const profile = res.data as ProfileRow;
    if (
      payload.age_confirmed_18_plus !== undefined &&
      profile.age_confirmed_18_plus !== payload.age_confirmed_18_plus
    ) {
      // The write was accepted but is not what the server now holds: trust the server, never local state.
      await get().refreshProfile(deps);
      throw new Error("The 18+ confirmation could not be saved. Reload the page and try again.");
    }
    set({
      profile,
      error: null,
      ...computeDerived(resolved.getCloudConfig(), user, profile, get().online, get().preferLocal),
    });
    return profile;
  },

  loadConsents: async (deps) => {
    const resolved = resolveDeps(deps);
    const client = resolved.getClient();
    const user = get().user;
    if (!client || !user) {
      set({ consents: [] });
      return [];
    }

    const res = await client
      .from("biometric_consents")
      .select("id,user_id,purpose,policy_version,granted_at,revoked_at")
      .eq("user_id", user.id)
      .order("granted_at", { ascending: false });

    if (res.error) throw res.error;
    const consents = (res.data ?? []) as BiometricConsentRow[];
    set({ consents });
    return consents;
  },

  recordConsent: async (purpose, policyVersion, deps) => {
    const resolved = resolveDeps(deps);
    const client = resolved.getClient();
    const user = get().user;
    if (!client || !user) {
      throw new Error("Sign in to record biometric consent.");
    }

    const version = policyVersion.trim();
    if (!version || version.length > 40) {
      throw new Error("Policy version must be between 1 and 40 characters.");
    }

    const res = await client
      .from("biometric_consents")
      .insert({ purpose, policy_version: version })
      .select("id,user_id,purpose,policy_version,granted_at,revoked_at")
      .single();

    if (res.error) throw res.error;
    const row = res.data as BiometricConsentRow;
    set((state) => ({ consents: [row, ...state.consents.filter((c) => c.id !== row.id)] }));
    return row;
  },

  revokeConsent: async (consentId, deps) => {
    const resolved = resolveDeps(deps);
    const client = resolved.getClient();
    const user = get().user;
    if (!client || !user) {
      throw new Error("Sign in to revoke biometric consent.");
    }

    const revokedAt = new Date().toISOString();
    const res = await client
      .from("biometric_consents")
      .update({ revoked_at: revokedAt })
      .eq("id", consentId)
      .eq("user_id", user.id);

    if (res.error) throw res.error;
    set((state) => ({
      consents: state.consents.map((c) => (c.id === consentId ? { ...c, revoked_at: revokedAt } : c)),
    }));
  },

  signOut: async (deps) => {
    const resolved = resolveDeps(deps);
    const client = resolved.getClient();
    if (client) {
      await client.auth.signOut();
    }
    set({
      session: null,
      user: null,
      profile: null,
      consents: [],
      error: null,
      ...computeDerived(resolved.getCloudConfig(), null, null, get().online, get().preferLocal),
    });
  },

  setPreferLocal: (preferLocal, deps) => {
    const resolved = resolveDeps(deps);
    writePreferLocal(preferLocal);
    set({
      preferLocal,
      ...computeDerived(resolved.getCloudConfig(), get().user, get().profile, get().online, preferLocal),
    });
  },

  setOnline: (online, deps) => {
    const resolved = resolveDeps(deps);
    set({
      online,
      ...computeDerived(resolved.getCloudConfig(), get().user, get().profile, online, get().preferLocal),
    });
  },

  clearError: () => set({ error: null }),

  reset: (deps) => {
    if (activeUnsubscribe) {
      activeUnsubscribe();
      activeUnsubscribe = null;
    }
    set(buildInitialState(deps));
  },
}));

export const useAppMode = () => useAuthStore((s) => s.appMode);
export const useAppCapabilities = () => useAuthStore((s) => s.capabilities);
export const useUserRole = (): AppRole => useAuthStore((s) => s.profile?.role ?? "user");
export const useIsStaff = (): boolean => useAuthStore((s) => isStaffProfile(s.profile));
export const useIsAdmin = (): boolean => useAuthStore((s) => isAdminProfile(s.profile));
