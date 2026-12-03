/**
 * Which hosts the server may call on behalf of a provider.
 *
 * A base URL can be saved through `POST /api/ai/keys`, so without a list anyone who can reach the API
 * could make the server send requests (with stored keys) to any address. Allowed by default: the hosts
 * of the built-in providers and the local machine (Ollama, LM Studio, llama.cpp). More hosts come from
 * `FACELAB_ALLOWED_PROVIDER_HOSTS` (comma-separated, `host` or `host:port`). Base URLs set in the
 * server's own environment are trusted and not checked here.
 */
import { PROVIDERS } from "@facelab/ai/catalog";

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

const builtInHosts = (): string[] =>
  PROVIDERS.flatMap((provider) => {
    if (!provider.defaultBaseUrl) return [];
    try {
      return [new URL(provider.defaultBaseUrl).hostname];
    } catch {
      return [];
    }
  });

/** Every allowed entry, lower-case: a bare host allows any port, `host:port` only that port. */
export const allowedProviderHosts = (): string[] => {
  const extra = (process.env.FACELAB_ALLOWED_PROVIDER_HOSTS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return [...new Set([...LOCAL_HOSTS, ...builtInHosts(), ...extra])];
};

export const isAllowedProviderUrl = (url: string): boolean => {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase();
  const withPort = parsed.port ? `${host}:${parsed.port}` : host;
  return allowedProviderHosts().some((entry) => entry === host || entry === withPort);
};
