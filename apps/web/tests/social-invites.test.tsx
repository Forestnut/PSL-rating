import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { InviteQrSvg, buildInviteQrMatrix } from "../src/components/social/InviteShareModal";
import InvitePage from "../src/pages/Invite";
import type { CloudConfig } from "../src/lib/cloud";

const configuredCloud: CloudConfig = {
  ok: true,
  url: "https://example.supabase.co",
  key: "sb_publishable_test_key",
};

const unconfiguredCloud: CloudConfig = { ok: false, reason: "not-configured" };

describe("/invite/:token page", () => {
  it("renders a graceful local-mode notice when cloud is not configured", () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={["/invite/ABCD2345"]}>
        <InvitePage cloud={unconfiguredCloud} clientOverride={null} tokenOverride="ABCD2345" />
      </MemoryRouter>,
    );
    expect(html).toContain("Cloud mode is not configured");
    expect(html).toContain("Back to FaceLab (local mode)");
  });

  it("renders privacy-safe group preview metadata, QR trigger, and post-login ?next= redirect for signed-out visitors", () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={["/invite/ABCD2345"]}>
        <InvitePage
          cloud={configuredCloud}
          clientOverride={null}
          initialSession={null}
          tokenOverride="ABCD2345"
          initialPreview={{
            valid: true,
            set_id: "set-1",
            set_name: "Weekend Crew",
            owner_username: "alice",
            owner_display_name: "Alice",
            owner_avatar_url: null,
            member_count: 5,
            expires_at: "2026-12-26T00:00:00.000Z",
            uses_remaining: 3,
            already_member: false,
          }}
        />
      </MemoryRouter>,
    );
    expect(html).toContain("Weekend Crew");
    expect(html).toContain("@alice");
    expect(html).toContain("5 members");
    expect(html).toContain("3 uses left");
    expect(html).toContain("Sign in to join");
    expect(html).toContain("/account?next=%2Finvite%2FABCD2345");
    expect(html).toContain('data-testid="invite-share-open"');
    expect(html).toContain("never shown before you sign in and join");
  });

  it("renders an expired/invalid callout when preview returns valid=false", () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={["/invite/BADCODE1"]}>
        <InvitePage
          cloud={configuredCloud}
          clientOverride={null}
          initialSession={null}
          tokenOverride="BADCODE1"
          initialPreview={{ valid: false }}
        />
      </MemoryRouter>,
    );
    expect(html).toContain("Invite expired or invalid");
  });

  it("generates a deterministic 21x21 inline SVG QR matrix with zero external dependencies", () => {
    const a = buildInviteQrMatrix("https://facelab.app/invite/ABCD2345");
    const b = buildInviteQrMatrix("https://facelab.app/invite/ABCD2345");
    expect(a).toHaveLength(21);
    expect(a[0]).toHaveLength(21);
    expect(a).toEqual(b);

    const svgHtml = renderToStaticMarkup(<InviteQrSvg value="https://facelab.app/invite/ABCD2345" label="Invite QR" />);
    expect(svgHtml).toContain('data-testid="invite-qr-svg"');
    expect(svgHtml).toContain("<rect");
  });
});
