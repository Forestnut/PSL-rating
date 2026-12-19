import type { Session, SupabaseClient, User } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CloudConfig } from "../src/lib/cloud";
import {
  isAdminProfile,
  isProfileActive,
  isStaffProfile,
  sanitizeProfileUpdate,
  useAuthStore,
  type ProfileRow,
} from "../src/store/auth";

const configuredCloud: CloudConfig = {
  ok: true,
  url: "https://example.supabase.co",
  key: "sb_publishable_test_key",
};

const unconfiguredCloud: CloudConfig = { ok: false, reason: "not-configured" };

function makeProfile(overrides: Partial<ProfileRow> = {}): ProfileRow {
  return {
    id: "user-1",
    username: "alice_1",
    display_name: "Alice",
    avatar_url: null,
    bio: null,
    role: "user",
    status: "active",
    status_reason: null,
    suspended_until: null,
    locale: "en",
    goals: ["skincare"],
    age_confirmed_18_plus: true,
    onboarding_completed: true,
    is_public: true,
    created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeSession(userId = "user-1"): Session {
  const user = { id: userId, email: "alice@example.com" } as User;
  return {
    access_token: "token",
    refresh_token: "refresh",
    expires_in: 3600,
    token_type: "bearer",
    user,
  };
}

function makeMockClient(options: {
  session?: Session | null;
  profile?: ProfileRow | null;
  updatedProfile?: ProfileRow;
}) {
  const unsubscribe = vi.fn();
  const updateCalls: unknown[] = [];

  const client = {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: options.session ?? null }, error: null }),
      onAuthStateChange: vi.fn().mockReturnValue({ data: { subscription: { unsubscribe } } }),
      signOut: vi.fn().mockResolvedValue({ error: null }),
    },
    from: vi.fn((table: string) => {
      if (table === "profiles") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({ data: options.profile ?? null, error: null }),
            }),
          }),
          update: vi.fn((payload: unknown) => {
            updateCalls.push(payload);
            return {
              eq: vi.fn().mockReturnValue({
                select: vi.fn().mockReturnValue({
                  single: vi.fn().mockResolvedValue({
                    data: options.updatedProfile ?? options.profile ?? null,
                    error: null,
                  }),
                }),
              }),
            };
          }),
        };
      }
      if (table === "biometric_consents") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              order: vi.fn().mockResolvedValue({ data: [], error: null }),
            }),
          }),
          insert: vi.fn().mockReturnValue({
            select: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({
                data: {
                  id: "consent-1",
                  user_id: "user-1",
                  purpose: "face_scan",
                  policy_version: "2026-12-14",
                  granted_at: "2026-12-14T00:00:00.000Z",
                  revoked_at: null,
                },
                error: null,
              }),
            }),
          }),
          update: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({ error: null }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    }),
  };

  return { client: client as unknown as SupabaseClient, unsubscribe, updateCalls };
}

describe("RBAC profile helpers", () => {
  const now = Date.parse("2026-12-19T12:00:00.000Z");

  it("mirrors private.is_active() for 18+ confirmation, active status, bans, and suspensions", () => {
    expect(isProfileActive(null, now)).toBe(false);
    expect(isProfileActive(makeProfile({ age_confirmed_18_plus: false }), now)).toBe(false);
    expect(isProfileActive(makeProfile({ status: "active" }), now)).toBe(true);
    expect(isProfileActive(makeProfile({ status: "banned" }), now)).toBe(false);
    expect(isProfileActive(makeProfile({ status: "suspended", suspended_until: null }), now)).toBe(false);
    expect(
      isProfileActive(makeProfile({ status: "suspended", suspended_until: "2026-12-20T00:00:00.000Z" }), now),
    ).toBe(false);
    expect(
      isProfileActive(makeProfile({ status: "suspended", suspended_until: "2026-12-18T00:00:00.000Z" }), now),
    ).toBe(true);
  });

  it("enforces active status for moderator and admin checks", () => {
    expect(isStaffProfile(makeProfile({ role: "user" }), now)).toBe(false);
    expect(isStaffProfile(makeProfile({ role: "moderator" }), now)).toBe(true);
    expect(isStaffProfile(makeProfile({ role: "admin" }), now)).toBe(true);
    expect(isStaffProfile(makeProfile({ role: "moderator", status: "banned" }), now)).toBe(false);
    expect(isStaffProfile(makeProfile({ role: "admin", age_confirmed_18_plus: false }), now)).toBe(false);

    expect(isAdminProfile(makeProfile({ role: "moderator" }), now)).toBe(false);
    expect(isAdminProfile(makeProfile({ role: "admin" }), now)).toBe(true);
    expect(isAdminProfile(makeProfile({ role: "admin", status: "suspended", suspended_until: null }), now)).toBe(false);
  });

  it("strips privileged columns and caps goals at 12 in sanitizeProfileUpdate", () => {
    const dirty = {
      id: "attacker",
      role: "admin",
      status: "active",
      status_reason: null,
      suspended_until: null,
      created_at: "1999-01-01",
      display_name: "Alice",
      goals: Array.from({ length: 15 }, (_, i) => `goal-${i}`),
    } as unknown as Parameters<typeof sanitizeProfileUpdate>[0];

    const clean = sanitizeProfileUpdate(dirty);
    expect(clean).toEqual({
      display_name: "Alice",
      goals: Array.from({ length: 12 }, (_, i) => `goal-${i}`),
    });
    expect("role" in clean).toBe(false);
    expect("status" in clean).toBe(false);
    expect("id" in clean).toBe(false);
  });
});

describe("useAuthStore", () => {
  afterEach(() => {
    useAuthStore.getState().reset({
      getClient: () => null,
      getCloudConfig: () => unconfiguredCloud,
      getOnline: () => true,
    });
  });

  it("initializes cleanly in local mode when cloud is not configured", async () => {
    const cleanup = await useAuthStore.getState().initialize({
      getClient: () => null,
      getCloudConfig: () => unconfiguredCloud,
      getOnline: () => true,
    });

    const state = useAuthStore.getState();
    expect(state.initialized).toBe(true);
    expect(state.appMode.mode).toBe("local");
    expect(state.capabilities.localAnalysis).toBe(true);
    expect(state.capabilities.writeSocial).toBe(false);
    expect(state.user).toBeNull();
    expect(state.profile).toBeNull();
    cleanup();
  });

  it("hydrates session, profile, and RBAC capabilities in cloud mode and cleans up on signOut", async () => {
    const session = makeSession("user-1");
    const profile = makeProfile({ role: "moderator", age_confirmed_18_plus: true });
    const { client, unsubscribe, updateCalls } = makeMockClient({ session, profile });
    const deps = {
      getClient: () => client,
      getCloudConfig: () => configuredCloud,
      getOnline: () => true,
    };

    const cleanup = await useAuthStore.getState().initialize(deps);
    let state = useAuthStore.getState();
    expect(state.initialized).toBe(true);
    expect(state.appMode.mode).toBe("cloud");
    expect(state.user?.id).toBe("user-1");
    expect(state.profile?.role).toBe("moderator");
    expect(state.capabilities.writeSocial).toBe(true);

    await state.updateProfile({ display_name: "Alice B" }, deps);
    expect(updateCalls).toEqual([{ display_name: "Alice B" }]);

    await state.recordConsent("face_scan", "2026-12-14", deps);
    expect(useAuthStore.getState().consents).toHaveLength(1);
    await state.revokeConsent("consent-1", deps);
    expect(useAuthStore.getState().consents[0]?.revoked_at).not.toBeNull();

    await state.signOut(deps);
    state = useAuthStore.getState();
    expect(state.session).toBeNull();
    expect(state.user).toBeNull();
    expect(state.profile).toBeNull();
    expect(state.consents).toEqual([]);
    expect(state.appMode.mode).toBe("local");

    cleanup();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("drops back to local mode immediately when going offline or forcing local mode", async () => {
    const session = makeSession("user-1");
    const profile = makeProfile({ role: "user", age_confirmed_18_plus: true });
    const { client } = makeMockClient({ session, profile });
    const deps = {
      getClient: () => client,
      getCloudConfig: () => configuredCloud,
      getOnline: () => true,
    };

    const cleanup = await useAuthStore.getState().initialize(deps);
    expect(useAuthStore.getState().appMode.mode).toBe("cloud");

    useAuthStore.getState().setOnline(false, deps);
    expect(useAuthStore.getState().appMode.mode).toBe("local");
    expect(useAuthStore.getState().appMode.reason).toBe("offline");
    expect(useAuthStore.getState().capabilities.localAnalysis).toBe(true);
    expect(useAuthStore.getState().capabilities.writeSocial).toBe(false);

    useAuthStore.getState().setOnline(true, deps);
    expect(useAuthStore.getState().appMode.mode).toBe("cloud");

    useAuthStore.getState().setPreferLocal(true, deps);
    expect(useAuthStore.getState().appMode.mode).toBe("local");
    expect(useAuthStore.getState().appMode.reason).toBe("user-forced-local");

    cleanup();
  });
});
