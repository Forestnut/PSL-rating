import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import * as React from "react";
import { MemoryRouter, type RouteObject } from "react-router";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { AuthState, ProfileRow } from "@/store/auth";

const mockState = vi.hoisted(() => ({
  user: null as User | null,
  profile: null as ProfileRow | null,
  locale: "en" as "en" | "pl",
}));

vi.mock("@/store/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/store/auth")>();
  const mockUseAuthStore = <T,>(selector: (state: AuthState) => T): T =>
    selector({
      ...actual.useAuthStore.getState(),
      user: mockState.user,
      profile: mockState.profile,
    });
  return {
    ...actual,
    useAuthStore: Object.assign(mockUseAuthStore, {
      getState: () => ({
        ...actual.useAuthStore.getState(),
        user: mockState.user,
        profile: mockState.profile,
      }),
    }),
    useIsStaff: () => actual.isStaffProfile(mockState.profile),
    useIsAdmin: () => actual.isAdminProfile(mockState.profile),
  };
});

vi.mock("@/lib/i18n", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/i18n")>();
  return {
    ...actual,
    useLocale: () => mockState.locale,
  };
});

import { listAdminAuditLogs } from "@/lib/social/moderation";
import AccountPage from "@/pages/Account";
import AdminPage from "@/pages/Admin";
import { routes } from "@/router";

const normalizeHtml = (html: string): string =>
  html
    .replace(/<!--.*?-->/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'");

const collectPaths = (list: readonly RouteObject[], prefix = ""): string[] => {
  const out: string[] = [];
  for (const route of list) {
    const next = route.path ? `${prefix}/${route.path}`.replace(/\/+/g, "/") : prefix;
    if (route.path) out.push(next);
    if (route.children) out.push(...collectPaths(route.children, next));
  }
  return out;
};

const fakeUser = (id = "u-1", email = "alex@example.com"): User =>
  ({
    id,
    email,
    app_metadata: { provider: "email" },
    user_metadata: {},
    aud: "authenticated",
    created_at: "2026-01-01T00:00:00.000Z",
  }) as User;

const fakeProfile = (overrides: Partial<ProfileRow> = {}): ProfileRow => ({
  id: "u-1",
  username: "alex_dev",
  display_name: "Alex Rivera",
  avatar_url: null,
  bio: "Testing FaceLab",
  role: "user",
  status: "active",
  status_reason: null,
  suspended_until: null,
  locale: "en",
  goals: [],
  age_confirmed_18_plus: true,
  onboarding_completed: true,
  is_public: true,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

const renderAt = (node: React.ReactElement, entry: string) =>
  normalizeHtml(renderToString(<MemoryRouter initialEntries={[entry]}>{node}</MemoryRouter>));

describe("AccountPage & AdminPage M4", () => {
  beforeEach(() => {
    mockState.user = null;
    mockState.profile = null;
    mockState.locale = "en";
  });

  afterEach(() => {
    mockState.user = null;
    mockState.profile = null;
    mockState.locale = "en";
  });

  it("renders local-only AccountPage when signed out with no admin link", () => {
    const html = renderAt(<AccountPage />, "/account");
    expect(html).toContain('data-testid="account-local-card"');
    expect(html).toContain("Local offline mode");
    expect(html).not.toContain('data-testid="account-admin-link"');
    expect(html).not.toContain('data-testid="account-profile"');
  });

  it("renders ProfileHub on /account for signed-in regular user without admin link", () => {
    mockState.user = fakeUser();
    mockState.profile = fakeProfile({ role: "user" });
    const hub = renderAt(<AccountPage />, "/account");
    expect(hub).toContain('data-testid="account-hub"');
    expect(hub).toContain("@alex_dev");
    expect(hub).toContain('data-testid="hub-sign-out"');
    expect(hub).not.toContain('data-testid="hub-admin"');

    const edit = renderAt(<AccountPage />, "/account?view=edit");
    expect(edit).toContain('data-testid="account-profile"');
    expect(edit).toContain("@alex_dev");
    expect(edit).toContain('data-testid="account-consents"');
    expect(edit).toContain("Biometric privacy consents");
    expect(edit).not.toContain('data-testid="account-admin-link"');
  });

  it("renders /admin shortcut on AccountPage for active admin", () => {
    mockState.user = fakeUser();
    mockState.profile = fakeProfile({ role: "admin", age_confirmed_18_plus: true, status: "active" });
    const hub = renderAt(<AccountPage />, "/account");
    expect(hub).toContain('data-testid="hub-admin"');
    expect(hub).toContain('href="/admin"');

    const edit = renderAt(<AccountPage />, "/account?view=edit");
    expect(edit).toContain('data-testid="account-admin-link"');
    expect(edit).toContain('href="/admin"');
  });

  it("localizes AccountPage to Polish when locale is pl", () => {
    mockState.locale = "pl";
    mockState.user = fakeUser();
    mockState.profile = fakeProfile({ role: "user" });
    const hub = renderAt(<AccountPage />, "/account");
    expect(hub).toContain("Wyloguj się");
    expect(hub).toContain("Moje skany 3D");

    const edit = renderAt(<AccountPage />, "/account?view=edit");
    expect(edit).toContain("Konto");
    expect(edit).toContain("Zgody prywatności biometrycznej");
    expect(edit).toContain("Profil publiczny");
  });

  it("blocks AdminPage when signed out, regular user, unconfirmed staff, or suspended staff", () => {
    expect(renderAt(<AdminPage />, "/admin")).toContain('data-testid="admin-access-denied"');

    mockState.user = fakeUser();
    mockState.profile = fakeProfile({ role: "user" });
    expect(renderAt(<AdminPage />, "/admin")).toContain('data-testid="admin-access-denied"');

    mockState.user = fakeUser();
    mockState.profile = fakeProfile({ role: "admin", age_confirmed_18_plus: false });
    const unconfirmed = renderAt(<AdminPage />, "/admin");
    expect(unconfirmed).toContain('data-testid="admin-access-denied"');
    expect(unconfirmed).not.toContain('data-testid="admin-console"');

    mockState.user = fakeUser();
    mockState.profile = fakeProfile({ role: "moderator", status: "suspended", suspended_until: null });
    expect(renderAt(<AdminPage />, "/admin")).toContain('data-testid="admin-access-denied"');
  });

  it("renders AdminPage console for active admin and active moderator", () => {
    mockState.user = fakeUser();
    mockState.profile = fakeProfile({ role: "admin", age_confirmed_18_plus: true, status: "active" });
    const adminHtml = renderAt(<AdminPage />, "/admin");
    expect(adminHtml).toContain('data-testid="admin-console"');
    expect(adminHtml).toContain('data-testid="admin-kpi-strip"');
    expect(adminHtml).toContain('data-testid="admin-reports-tab"');

    mockState.user = fakeUser();
    mockState.profile = fakeProfile({ role: "moderator", age_confirmed_18_plus: true, status: "active" });
    expect(renderAt(<AdminPage />, "/admin")).toContain('data-testid="admin-console"');
  });

  it("mounts /admin in router.tsx", () => {
    const paths = new Set(collectPaths(routes));
    expect(paths.has("/admin")).toBe(true);
  });
});

describe("listAdminAuditLogs", () => {
  const mockClient = (rows: unknown[] = []) => {
    const limit = vi.fn().mockResolvedValue({ data: rows, error: null });
    const order = vi.fn().mockReturnValue({ limit });
    const select = vi.fn().mockReturnValue({ order });
    const from = vi.fn().mockReturnValue({ select });
    return {
      client: { from } as unknown as SupabaseClient,
      from,
      select,
      order,
      limit,
    };
  };

  it("queries admin_audit_logs ordered descending with clamped limit", async () => {
    const sample = [
      {
        id: "log-1",
        actor_id: "u-admin",
        action: "set_role",
        target_type: "user",
        target_id: "u-2",
        reason: "Promoted",
        metadata: { from: "user", to: "moderator" },
        created_at: "2026-12-01T12:00:00Z",
      },
    ];
    const m = mockClient(sample);
    const out = await listAdminAuditLogs(m.client);
    expect(out).toEqual(sample);
    expect(m.from).toHaveBeenCalledWith("admin_audit_logs");
    expect(m.order).toHaveBeenCalledWith("created_at", { ascending: false });
    expect(m.limit).toHaveBeenCalledWith(50);

    await listAdminAuditLogs(m.client, { limit: 0 });
    expect(m.limit).toHaveBeenLastCalledWith(1);

    await listAdminAuditLogs(m.client, { limit: 999 });
    expect(m.limit).toHaveBeenLastCalledWith(200);
  });
});
