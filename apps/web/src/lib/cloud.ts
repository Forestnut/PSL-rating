/** Cloud (Supabase) configuration, read defensively: a secret key must never be usable in the browser. */
export type CloudConfig =
  { ok: true; url: string; key: string } | { ok: false; reason: "not-configured" | "bad-url" | "secret-key" };

interface CloudEnv {
  FACELAB_SUPABASE_URL?: string;
  FACELAB_SUPABASE_ANON_KEY?: string;
}

function jwtRole(token: string): string | null {
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/"));
    const role = (JSON.parse(json) as { role?: unknown }).role;
    return typeof role === "string" ? role : null;
  } catch {
    return null;
  }
}

/** The only two variables that may reach the browser bundle. Everything else is dropped by name. */
export function pickCloudEnv(env: Record<string, string | undefined>): CloudEnv {
  return {
    FACELAB_SUPABASE_URL: env.FACELAB_SUPABASE_URL,
    FACELAB_SUPABASE_ANON_KEY: env.FACELAB_SUPABASE_ANON_KEY,
  };
}

export function readCloudConfig(env: CloudEnv): CloudConfig {
  const rawUrl = env.FACELAB_SUPABASE_URL?.trim();
  const key = env.FACELAB_SUPABASE_ANON_KEY?.trim();
  if (!rawUrl || !key) return { ok: false, reason: "not-configured" };

  if (key.startsWith("sb_secret_") || jwtRole(key) === "service_role") return { ok: false, reason: "secret-key" };

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "bad-url" };
  }
  if (parsed.protocol !== "https:" || !parsed.hostname.endsWith(".supabase.co")) {
    return { ok: false, reason: "bad-url" };
  }
  return { ok: true, url: `https://${parsed.hostname}`, key };
}

export const CLOUD_PROBLEM: Record<Exclude<CloudConfig, { ok: true }>["reason"], string> = {
  "not-configured": "Cloud is not configured. Add FACELAB_SUPABASE_URL and FACELAB_SUPABASE_ANON_KEY to .env.local.",
  "bad-url": "FACELAB_SUPABASE_URL must look like https://<project-ref>.supabase.co.",
  "secret-key":
    "FACELAB_SUPABASE_ANON_KEY holds a secret key. Use the Publishable key instead and remove the secret one.",
};
