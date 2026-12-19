import type { SupabaseClient } from "@supabase/supabase-js";
import type { InvitePreview } from "./types";

const INVITE_CODE_RE = /^[A-Z0-9]{4,32}$/;

/** Normalizes a raw invite token or code entered by a user or read from `/invite/:token`. */
export function normalizeInviteToken(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";

  let candidate = trimmed;
  try {
    const parsed = new URL(trimmed);
    const match = parsed.pathname.match(/\/invite\/([^/]+)/i);
    if (match?.[1]) {
      candidate = decodeURIComponent(match[1]);
    }
  } catch {
    const match = trimmed.match(/\/invite\/([^/?#]+)/i);
    if (match?.[1]) {
      try {
        candidate = decodeURIComponent(match[1]);
      } catch {
        candidate = match[1];
      }
    }
  }

  return candidate
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "");
}

export function isPlausibleInviteToken(raw: string): boolean {
  return INVITE_CODE_RE.test(normalizeInviteToken(raw));
}

export function buildInvitePath(code: string): string {
  const normalized = normalizeInviteToken(code);
  return `/invite/${encodeURIComponent(normalized)}`;
}

export function buildInviteUrl(code: string, origin?: string): string {
  const path = buildInvitePath(code);
  if (origin) return `${origin.replace(/\/+$/, "")}${path}`;
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}${path}`;
  }
  return path;
}

/**
 * Calls `public.preview_rating_set_invite(p_code)` which is open to `anon` and `authenticated`.
 * Privacy contract: reveals only set name, owner public profile, member count, expiry, and remaining uses —
 * never member identities or photographs.
 */
export async function previewRatingSetInvite(client: SupabaseClient, rawToken: string): Promise<InvitePreview> {
  const code = normalizeInviteToken(rawToken);
  if (!isPlausibleInviteToken(code)) {
    return { valid: false };
  }

  const res = await client.rpc("preview_rating_set_invite", { p_code: code });
  if (res.error) throw res.error;
  const data = res.data as Partial<InvitePreview> | null | undefined;
  if (!data || data.valid !== true) {
    return { valid: false };
  }
  return data as InvitePreview;
}
