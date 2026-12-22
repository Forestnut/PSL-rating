import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import * as React from "react";
import { MemoryRouter, type RouteObject } from "react-router";
import { MoreMenu } from "@/components/layout/MoreMenu";
import { TopNav } from "@/components/layout/TopNav";
import { NAV_ICONS } from "@/components/layout/navIcons";
import {
  CONFIG_NAV,
  WORKSPACE_NAV,
  analysisNav,
  analysisSecondaryNav,
  localizedNavLabel,
} from "@/components/layout/navigation";
import PrivacyPage from "@/pages/Privacy";
import TermsPage from "@/pages/Terms";
import WelcomePage from "@/pages/Welcome";
import { AppearanceSettings } from "@/pages/settings/AppearanceSettings";
import { routes } from "@/router";

const normalizeHtml = (html: string): string =>
  html
    .replace(/<!--.*?-->/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'");

const visibleText = (html: string): string =>
  normalizeHtml(html)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const FORBIDDEN_PLAIN_LANGUAGE = [
  /\benv\b/i,
  /FACELAB_/,
  /base url/i,
  /\btoken/i,
  /landmark id/i,
  /expression (language|syntax)/i,
  /formula/i,
];

const collectPaths = (list: readonly RouteObject[], prefix = ""): string[] => {
  const out: string[] = [];
  for (const route of list) {
    const next = route.path ? `${prefix}/${route.path}`.replace(/\/+/g, "/") : prefix;
    if (route.path) out.push(next);
    if (route.children) out.push(...collectPaths(route.children, next));
  }
  return out;
};

describe("Wave 5 commercial landing, legal pages, navigation & i18n wiring", () => {
  it("renders WelcomePage with IllustratedFace, 3 PROBES, CTAs, feature showcase, plans table, and footer", () => {
    const html = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/welcome"]}>
          <WelcomePage />
        </MemoryRouter>,
      ),
    );
    const text = visibleText(html);

    expect(html).toContain('data-testid="locale-toggle"');
    expect(html).toContain('role="img"');
    expect(text).toContain("Facial thirds");
    expect(text).toContain("Eye spacing");
    expect(text).toContain("Jaw angle");
    expect(text).toContain("Start free analysis");
    expect(text).toContain("Explore guides");
    expect(text).toContain("See interactive example");
    expect(html).toContain('href="/new"');
    expect(html).toContain('href="/guides"');
    expect(html).toContain('href="#interactive-demo"');
    expect(text).toContain("Deterministic 51+ landmarks");
    expect(text).toContain("Textured 3D face preview");
    expect(text).toContain("Comparison & Consistency");
    expect(text).toContain("Friend groups & Share card");
    expect(html).toContain('data-testid="welcome-plans"');
    expect(text).toContain("Free Forever");
    expect(text).toContain("Cloud Pro (Planned)");
    expect(text).toContain("No checkout yet");
    expect(html).toContain('href="/privacy"');
    expect(html).toContain('href="/terms"');
    expect(html).toContain('href="/account"');
  });

  it("renders PrivacyPage with RODO Art. 9, local IndexedDB vs Supabase, retention, export & erasure", () => {
    const html = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/privacy"]}>
          <PrivacyPage />
        </MemoryRouter>,
      ),
    );
    const text = visibleText(html);

    expect(html).toContain('data-testid="privacy-page"');
    expect(text).toContain("Privacy & RODO Notice");
    expect(text).toContain("Article 9 GDPR/RODO");
    expect(text).toContain("IndexedDB");
    expect(text).toContain("Supabase");
    expect(text).toContain("shared_sets");
    expect(text).toContain("retention");
    expect(text).toContain("JSON");
    expect(text).toContain("delete_my_account");
    expect(text).toContain("Zero third-party telemetry");
    expect(html).toContain('href="/settings#privacy"');
    expect(html).toContain('href="/account"');
    expect(html).toContain('href="/terms"');
  });

  it("renders TermsPage with 18+ requirement, non-medical notice, image consent, and privacy link", () => {
    const html = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/terms"]}>
          <TermsPage />
        </MemoryRouter>,
      ),
    );
    const text = visibleText(html);

    expect(html).toContain('data-testid="terms-page"');
    expect(text).toContain("Terms of Service");
    expect(text).toContain("18+");
    expect(text).toContain("18 years old");
    expect(text).toContain("NOT a medical device");
    expect(text).toContain("Image consent & copyright rules");
    expect(text).toContain("non-commercial");
    expect(html).toContain('href="/privacy"');
  });

  it("mounts /welcome, /app, /ai, /auth, /share, /guides, /groups, /privacy, and /terms in router.tsx", () => {
    const paths = new Set(collectPaths(routes));
    for (const expected of ["/welcome", "/app", "/ai", "/auth", "/share", "/guides", "/groups", "/privacy", "/terms"]) {
      expect(paths.has(expected), `Missing route in router.tsx: ${expected}`).toBe(true);
    }
  });

  it("keeps WORKSPACE_NAV at 5 items, moves secondary tools to CONFIG_NAV, and registers all NAV_ICONS", () => {
    expect(WORKSPACE_NAV).toHaveLength(5);
    expect(WORKSPACE_NAV.map((item) => item.label)).toEqual(["Discover", "Scan", "AI", "Community", "Profile"]);

    const configHrefs = CONFIG_NAV.map((item) => item.href);
    expect(configHrefs).toContain("/guides");
    expect(configHrefs).toContain("/groups");
    expect(configHrefs).toContain("/history");
    expect(configHrefs).toContain("/compare");
    expect(configHrefs).toContain("/progress");
    expect(configHrefs).toContain("/settings");

    for (const requiredIcon of ["BookOpen", "Users", "Shield", "Globe", "TrendingUp", "Flame"]) {
      expect(Object.prototype.hasOwnProperty.call(NAV_ICONS, requiredIcon), `Missing NAV_ICONS.${requiredIcon}`).toBe(
        true,
      );
    }

    for (const item of [...WORKSPACE_NAV, ...CONFIG_NAV, ...analysisNav("a1"), ...analysisSecondaryNav("a1")]) {
      expect(Object.prototype.hasOwnProperty.call(NAV_ICONS, item.icon), `Missing NAV_ICONS.${item.icon}`).toBe(true);
    }

    expect(localizedNavLabel("/guides", "Guides", "en")).toBe("Guides");
    expect(localizedNavLabel("/guides", "Guides", "pl")).not.toBe("");
    expect(localizedNavLabel("/groups", "Friend groups", "pl")).not.toBe("");
  });

  it("renders TopNav locale toggle, MoreMenu legal links, and clean English AppearanceSettings", () => {
    const topNavHtml = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/"]}>
          <TopNav />
        </MemoryRouter>,
      ),
    );
    expect(topNavHtml).toContain('data-testid="locale-toggle"');
    expect(topNavHtml).toContain('aria-label="Switch language"');
    expect(topNavHtml).toContain("EN");

    const moreMenuHtml = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/"]}>
          <MoreMenu variant="popover" open onClose={() => undefined} />
        </MemoryRouter>,
      ),
    );
    expect(moreMenuHtml).toContain('data-testid="more-menu-legal-links"');
    expect(moreMenuHtml).toContain('href="/welcome"');
    expect(moreMenuHtml).toContain('href="/privacy"');
    expect(moreMenuHtml).toContain('href="/terms"');

    const appearanceHtml = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/settings"]}>
          <AppearanceSettings />
        </MemoryRouter>,
      ),
    );
    const appearanceText = visibleText(appearanceHtml);
    expect(appearanceHtml).toContain('data-testid="settings-language-select"');
    expect(appearanceText).toContain("Language");
    expect(appearanceText).toContain("English");
    expect(appearanceText).toContain("Polski");
    for (const pattern of FORBIDDEN_PLAIN_LANGUAGE) {
      expect(appearanceText).not.toMatch(pattern);
    }
  });
});
