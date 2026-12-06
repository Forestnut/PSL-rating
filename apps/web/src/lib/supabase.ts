import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { googleSignInEnabled, readCloudConfig, type CloudConfig } from "./cloud";

export const cloudConfig: CloudConfig = readCloudConfig(__FACELAB_CLOUD__);

/** The Google button is shown only when the project owner has switched Google on (see docs/cloud-setup.md). */
export const googleEnabled = googleSignInEnabled(__FACELAB_CLOUD__);

let client: SupabaseClient | null = null;

/** The browser client, created on first use; null when the cloud is not configured. */
export function supabase(): SupabaseClient | null {
  if (!cloudConfig.ok) return null;
  client ??= createClient(cloudConfig.url, cloudConfig.key);
  return client;
}
