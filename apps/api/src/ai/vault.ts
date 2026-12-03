/**
 * Server-only credential vault.
 *
 * Rules that must not be broken:
 *  1. Keys never leave the server. The browser only ever receives a masked hint and a source label.
 *  2. Environment credentials win over file credentials, so a deployment can inject secrets without
 *     ever writing them to disk.
 *  3. The file lives outside the repository tree (`.facelab/`, gitignored) with 0600 permissions.
 *
 * Environment variables are read on every call, so tests and a restarted process see the same rules.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { PROVIDER_BY_ID, type ProviderStatus } from "@facelab/ai/catalog";

export type VaultProviderId = "openai" | "anthropic" | "mistral" | "ollama" | "openai-compatible";

export interface VaultEntry {
  apiKey?: string;
  baseUrl?: string;
  updatedAt?: number;
}

type VaultFile = { version: 1; providers: Partial<Record<VaultProviderId, VaultEntry>> };

const vaultPath = () => path.join(process.env.FACELAB_VAULT_DIR ?? path.join(process.cwd(), ".facelab"), "keys.json");

const envKey = (id: VaultProviderId): string | undefined =>
  ({
    openai: process.env.FACELAB_OPENAI_KEY ?? process.env.OPENAI_API_KEY,
    anthropic: process.env.FACELAB_ANTHROPIC_KEY ?? process.env.ANTHROPIC_API_KEY,
    mistral: process.env.FACELAB_MISTRAL_KEY ?? process.env.MISTRAL_API_KEY,
    ollama: process.env.FACELAB_OLLAMA_KEY,
    "openai-compatible": process.env.FACELAB_COMPATIBLE_KEY,
  })[id] || undefined;

/** Base URLs set by whoever runs the server. They are trusted; URLs saved through the API are not. */
export const envBaseUrl = (id: VaultProviderId): string | undefined =>
  ({
    openai: process.env.FACELAB_OPENAI_BASE_URL,
    anthropic: process.env.FACELAB_ANTHROPIC_BASE_URL,
    mistral: process.env.FACELAB_MISTRAL_BASE_URL,
    ollama: process.env.FACELAB_OLLAMA_URL,
    "openai-compatible": process.env.FACELAB_COMPATIBLE_URL,
  })[id] || undefined;

const emptyVault = (): VaultFile => ({ version: 1, providers: {} });

export const readVault = async (): Promise<VaultFile> => {
  try {
    const raw = await fs.readFile(vaultPath(), "utf8");
    const parsed = JSON.parse(raw) as VaultFile;
    if (parsed?.version !== 1 || typeof parsed.providers !== "object") return emptyVault();
    return parsed;
  } catch {
    return emptyVault();
  }
};

export const writeVault = async (vault: VaultFile): Promise<void> => {
  const file = vaultPath();
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(vault, null, 2), { mode: 0o600 });
  await fs.rename(tmp, file);
  await fs.chmod(file, 0o600).catch(() => undefined);
};

const mask = (key: string): string => {
  if (key.length <= 8) return "••••";
  return `${key.slice(0, 3)}…${key.slice(-4)}`;
};

export interface ResolvedCredentials {
  providerId: VaultProviderId;
  apiKey?: string;
  baseUrl: string;
  source: "vault" | "environment" | "none";
  /** True when the base URL comes from the server environment (trusted), not from the vault. */
  baseUrlFromEnvironment: boolean;
}

/** Merge file + environment credentials for one provider. */
export const resolveCredentials = async (providerId: VaultProviderId): Promise<ResolvedCredentials> => {
  const definition = PROVIDER_BY_ID[providerId];
  const vault = await readVault();
  const entry = vault.providers[providerId];
  const fromEnv = envKey(providerId);
  const envBase = envBaseUrl(providerId);
  const apiKey = fromEnv ?? entry?.apiKey;
  const baseUrl = (envBase ?? entry?.baseUrl ?? definition?.defaultBaseUrl ?? "").replace(/\/+$/, "");
  return {
    providerId,
    apiKey,
    baseUrl,
    source: fromEnv ? "environment" : entry?.apiKey ? "vault" : "none",
    baseUrlFromEnvironment: !!envBase,
  };
};

/** Public status for the settings screen. Never contains key material. */
export const providerStatuses = async (): Promise<ProviderStatus[]> => {
  const vault = await readVault();
  const ids: VaultProviderId[] = ["ollama", "openai", "anthropic", "mistral", "openai-compatible"];
  return ids.map((id) => {
    const definition = PROVIDER_BY_ID[id];
    const entry = vault.providers[id];
    const fromEnv = envKey(id);
    const envBase = envBaseUrl(id);
    const key = fromEnv ?? entry?.apiKey;
    const baseUrl = (envBase ?? entry?.baseUrl ?? definition?.defaultBaseUrl ?? "").replace(/\/+$/, "");
    return {
      id,
      providerId: id,
      kind: definition?.kind ?? "openai-compatible",
      baseUrl,
      configured: !!key || !definition?.requiresKey,
      hasKey: !!key,
      keyHint: key ? mask(key) : undefined,
      source: fromEnv ? ("environment" as const) : entry?.apiKey ? ("vault" as const) : ("none" as const),
      updatedAt: entry?.updatedAt,
    };
  });
};

export const setCredentials = async (
  providerId: VaultProviderId,
  credentials: { apiKey?: string | null; baseUrl?: string | null },
): Promise<void> => {
  const vault = await readVault();
  const current = vault.providers[providerId] ?? {};
  const next: VaultEntry = { ...current, updatedAt: Date.now() };
  if (credentials.apiKey !== undefined) {
    if (credentials.apiKey === null || credentials.apiKey === "") delete next.apiKey;
    else next.apiKey = credentials.apiKey.trim();
  }
  if (credentials.baseUrl !== undefined) {
    if (credentials.baseUrl === null || credentials.baseUrl === "") delete next.baseUrl;
    else next.baseUrl = credentials.baseUrl.trim().replace(/\/+$/, "");
  }
  if (!next.apiKey && !next.baseUrl) delete vault.providers[providerId];
  else vault.providers[providerId] = next;
  await writeVault(vault);
};

export const isVaultProvider = (value: unknown): value is VaultProviderId =>
  value === "openai" ||
  value === "anthropic" ||
  value === "mistral" ||
  value === "ollama" ||
  value === "openai-compatible";
