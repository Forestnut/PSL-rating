/**
 * Browser-direct AI transport, local key vault, and fixed Chrome Built-in AI (`LanguageModel`) runner.
 *
 * Allows FaceLab to run real AI chat & interpretations directly from static Vercel deployments ($0,
 * zero external proxy needed) while never hitting `/api/ai/providers` when no API server is wired.
 */
import {
  FREE_BYOK_PRESET_BY_ID,
  PROVIDER_BY_ID,
  PROVIDERS,
  type ModelInfo,
  type ProviderStatus,
} from "@facelab/ai/catalog";
import type { MetricPromptPayload } from "@facelab/ai/contracts";

export const BROWSER_KEYS_STORAGE_KEY = "facelab.ai.browserKeys.v1";

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface BrowserProviderKeyEntry {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  updatedAt: number;
}

export type BrowserKeysMap = Record<string, BrowserProviderKeyEntry>;

export interface BrowserDirectPreset {
  id: string;
  providerId: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  suggestedModels: readonly string[];
  requiresKey: boolean;
  local: boolean;
  keyHintUrl: string;
  freeTier: boolean;
}

export const CONSUMER_DIRECT_PRESETS: readonly BrowserDirectPreset[] = [
  {
    id: "gemini-free",
    providerId: "gemini-free",
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-2.5-flash",
    suggestedModels: ["gemini-2.5-flash", "gemini-2.0-flash"],
    requiresKey: true,
    local: false,
    keyHintUrl: "https://aistudio.google.com/apikey",
    freeTier: true,
  },
  {
    id: "groq-free",
    providerId: "groq-free",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
    suggestedModels: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
    requiresKey: true,
    local: false,
    keyHintUrl: "https://console.groq.com/keys",
    freeTier: true,
  },
  {
    id: "openrouter-free",
    providerId: "openrouter-free",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "meta-llama/llama-3.3-70b-instruct:free",
    suggestedModels: ["meta-llama/llama-3.3-70b-instruct:free", "google/gemma-3-27b-it:free"],
    requiresKey: true,
    local: false,
    keyHintUrl: "https://openrouter.ai/keys",
    freeTier: true,
  },
  {
    id: "openai",
    providerId: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    suggestedModels: ["gpt-4o-mini", "gpt-4.1-mini", "gpt-4o"],
    requiresKey: true,
    local: false,
    keyHintUrl: "https://platform.openai.com/api-keys",
    freeTier: false,
  },
  {
    id: "anthropic",
    providerId: "anthropic",
    label: "Anthropic Claude",
    baseUrl: "https://api.anthropic.com",
    defaultModel: "claude-haiku-4-5",
    suggestedModels: ["claude-haiku-4-5", "claude-sonnet-4-5"],
    requiresKey: true,
    local: false,
    keyHintUrl: "https://console.anthropic.com/settings/keys",
    freeTier: false,
  },
  {
    id: "mistral",
    providerId: "mistral",
    label: "Mistral",
    baseUrl: "https://api.mistral.ai/v1",
    defaultModel: "mistral-small-latest",
    suggestedModels: ["mistral-small-latest", "pixtral-12b-2409"],
    requiresKey: true,
    local: false,
    keyHintUrl: "https://console.mistral.ai/api-keys",
    freeTier: true,
  },
  {
    id: "ollama",
    providerId: "ollama",
    label: "Ollama (local)",
    baseUrl: "http://127.0.0.1:11434",
    defaultModel: "llama3.2",
    suggestedModels: ["llama3.2", "qwen2.5:7b", "gemma3:4b"],
    requiresKey: false,
    local: true,
    keyHintUrl: "https://ollama.com/library",
    freeTier: true,
  },
];

export const DIRECT_PRESET_BY_ID: Readonly<Record<string, BrowserDirectPreset>> = Object.freeze(
  Object.fromEntries(CONSUMER_DIRECT_PRESETS.map((p) => [p.id, p])),
);

export type AiEnvLike = Record<string, string | boolean | undefined>;

const readImportMetaEnv = (): AiEnvLike | undefined => (import.meta as ImportMeta & { env?: AiEnvLike }).env;

/** Returns the configured backend AI API origin without a trailing slash, or `""` on static builds. */
export function getAiServerBaseUrl(envOverride?: AiEnvLike): string {
  const env = envOverride ?? readImportMetaEnv();
  const configuredUrl = typeof env?.VITE_FACELAB_API_URL === "string" ? env.VITE_FACELAB_API_URL.trim() : "";
  return configuredUrl.replace(/\/+$/, "");
}

/**
 * Returns `true` only when an explicit backend API URL is configured or during local Vite dev.
 * On static production builds (e.g. Vercel without `VITE_FACELAB_API_URL`), returns `false` so
 * the browser never fires `/api/ai/providers` requests that result in HTTP 404 console errors.
 */
export function isAiServerConfigured(envOverride?: AiEnvLike): boolean {
  const env = envOverride ?? readImportMetaEnv();
  if (getAiServerBaseUrl(env).length > 0) return true;
  if (env?.DEV === true) return true;
  return false;
}

const getStorage = (override?: StorageLike | null): StorageLike | null => {
  if (override !== undefined) return override;
  try {
    return typeof window !== "undefined" ? (window.localStorage ?? null) : null;
  } catch {
    return null;
  }
};

export const maskKeyHint = (key: string | undefined): string | undefined => {
  const trimmed = key?.trim();
  if (!trimmed) return undefined;
  if (trimmed.length <= 8) return "••••";
  return `${trimmed.slice(0, 3)}…${trimmed.slice(-4)}`;
};

export function readBrowserKeys(store?: StorageLike | null): BrowserKeysMap {
  const storage = getStorage(store);
  if (!storage) return {};
  try {
    const raw = storage.getItem(BROWSER_KEYS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: BrowserKeysMap = {};
    for (const [id, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (!entry || typeof entry !== "object") continue;
      const obj = entry as Partial<BrowserProviderKeyEntry>;
      out[id] = {
        ...(typeof obj.apiKey === "string" && obj.apiKey.trim() ? { apiKey: obj.apiKey.trim() } : {}),
        ...(typeof obj.baseUrl === "string" && obj.baseUrl.trim() ? { baseUrl: obj.baseUrl.trim() } : {}),
        ...(typeof obj.model === "string" && obj.model.trim() ? { model: obj.model.trim() } : {}),
        updatedAt: typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt) ? obj.updatedAt : Date.now(),
      };
    }
    return out;
  } catch {
    return {};
  }
}

const writeBrowserKeys = (keys: BrowserKeysMap, store?: StorageLike | null): void => {
  const storage = getStorage(store);
  if (!storage) return;
  try {
    storage.setItem(BROWSER_KEYS_STORAGE_KEY, JSON.stringify(keys));
  } catch {
    // Private browsing or quota full.
  }
};

export function getBrowserKeyEntry(providerId: string, store?: StorageLike | null): BrowserProviderKeyEntry | null {
  const keys = readBrowserKeys(store);
  return keys[providerId] ?? null;
}

export function hasAnyBrowserKey(store?: StorageLike | null): boolean {
  const keys = readBrowserKeys(store);
  return Object.values(keys).some((entry) => Boolean(entry.apiKey?.trim()));
}

export function saveBrowserProviderKey(
  input: { providerId: string; apiKey?: string | null; baseUrl?: string | null; model?: string | null },
  store?: StorageLike | null,
): ProviderStatus[] {
  const keys = readBrowserKeys(store);
  const existing = keys[input.providerId];
  const nextApiKey = input.apiKey === null ? undefined : input.apiKey?.trim() ? input.apiKey.trim() : existing?.apiKey;
  const nextBaseUrl =
    input.baseUrl === null ? undefined : input.baseUrl?.trim() ? input.baseUrl.trim() : existing?.baseUrl;
  const nextModel = input.model === null ? undefined : input.model?.trim() ? input.model.trim() : existing?.model;

  if (!nextApiKey && !nextBaseUrl && !nextModel) {
    delete keys[input.providerId];
  } else {
    keys[input.providerId] = {
      ...(nextApiKey ? { apiKey: nextApiKey } : {}),
      ...(nextBaseUrl ? { baseUrl: nextBaseUrl } : {}),
      ...(nextModel ? { model: nextModel } : {}),
      updatedAt: Date.now(),
    };
  }
  writeBrowserKeys(keys, store);
  return listBrowserProviderStatuses(store);
}

export function clearBrowserProviderKey(providerId: string, store?: StorageLike | null): ProviderStatus[] {
  const keys = readBrowserKeys(store);
  delete keys[providerId];
  writeBrowserKeys(keys, store);
  return listBrowserProviderStatuses(store);
}

export function resolveProviderEndpoint(
  providerId: string,
  overrideBaseUrl?: string | null,
  store?: StorageLike | null,
): { baseUrl: string; defaultModel: string; apiKey?: string; isAnthropic: boolean; isOllama: boolean } {
  const entry = getBrowserKeyEntry(providerId, store);
  const directPreset = DIRECT_PRESET_BY_ID[providerId];
  const freePreset = FREE_BYOK_PRESET_BY_ID[providerId];
  const def = PROVIDER_BY_ID[providerId];

  const baseUrl = (
    overrideBaseUrl?.trim() ||
    entry?.baseUrl?.trim() ||
    directPreset?.baseUrl ||
    freePreset?.baseUrl ||
    def?.defaultBaseUrl ||
    ""
  ).replace(/\/+$/, "");

  const defaultModel =
    entry?.model?.trim() ||
    directPreset?.defaultModel ||
    freePreset?.suggestedModels[0] ||
    def?.suggestedModels[0] ||
    "";

  const isAnthropic = providerId === "anthropic" || /api\.anthropic\.com/i.test(baseUrl);
  const isOllama = providerId === "ollama" || providerId === "ollama-local" || def?.kind === "ollama";
  return { baseUrl, defaultModel, apiKey: entry?.apiKey, isAnthropic, isOllama };
}

export interface ProviderCatalogMeta {
  id: string;
  label: string;
  local: boolean;
  requiresKey: boolean;
  suggestedModels: readonly string[];
}

/** Resolves display and capability metadata across both server `PROVIDERS` and browser-direct presets. */
export function getProviderCatalogMeta(providerId: string): ProviderCatalogMeta | null {
  const direct = DIRECT_PRESET_BY_ID[providerId];
  const def = PROVIDER_BY_ID[providerId];
  if (direct) {
    return {
      id: direct.id,
      label: direct.label,
      local: direct.local,
      requiresKey: direct.requiresKey,
      suggestedModels: direct.suggestedModels,
    };
  }
  if (def) {
    return {
      id: def.id,
      label: def.label,
      local: def.local,
      requiresKey: def.requiresKey,
      suggestedModels: def.suggestedModels,
    };
  }
  return null;
}

/**
 * Returns the preferred browser-direct provider if it has a saved key (or explicit local Ollama config),
 * otherwise the first configured browser-direct provider, or `null`.
 */
export function getActiveBrowserByokProvider(
  preferredId?: string | null,
  store?: StorageLike | null,
): { providerId: string; label: string; model: string; hasKey: boolean } | null {
  const keys = readBrowserKeys(store);
  const checkCandidate = (id: string): { providerId: string; label: string; model: string; hasKey: boolean } | null => {
    const entry = keys[id];
    if (!entry) return null;
    const meta = getProviderCatalogMeta(id);
    if (!meta) return null;
    const hasKey = Boolean(entry.apiKey?.trim());
    const localConfigured = !meta.requiresKey && Boolean(entry.baseUrl?.trim() || entry.model?.trim());
    if (!hasKey && !localConfigured) return null;
    const resolved = resolveProviderEndpoint(id, undefined, store);
    return { providerId: id, label: meta.label, model: resolved.defaultModel, hasKey };
  };

  if (preferredId) {
    const preferred = checkCandidate(preferredId);
    if (preferred) return preferred;
    // Allow matching "ollama-local" preset alias to stored "ollama" entry.
    if (preferredId === "ollama-local") {
      const ollama = checkCandidate("ollama");
      if (ollama) return ollama;
    }
  }

  for (const preset of CONSUMER_DIRECT_PRESETS) {
    const hit = checkCandidate(preset.id);
    if (hit) return hit;
  }
  for (const id of Object.keys(keys)) {
    const hit = checkCandidate(id);
    if (hit) return hit;
  }
  return null;
}

export function listBrowserProviderStatuses(store?: StorageLike | null): ProviderStatus[] {
  const keys = readBrowserKeys(store);
  const seen = new Set<string>();
  const statuses: ProviderStatus[] = PROVIDERS.map((definition) => {
    seen.add(definition.id);
    const entry = keys[definition.id];
    const hasKey = Boolean(entry?.apiKey);
    const isDemo = definition.id === "demo";
    return {
      id: definition.id,
      providerId: definition.id,
      kind: definition.kind,
      baseUrl: entry?.baseUrl ?? definition.defaultBaseUrl,
      configured: isDemo || hasKey || (!definition.requiresKey && Boolean(entry?.baseUrl || entry?.model)),
      hasKey,
      keyHint: maskKeyHint(entry?.apiKey),
      source: hasKey ? "vault" : "none",
      ...(entry?.updatedAt ? { updatedAt: entry.updatedAt } : {}),
    };
  });

  for (const preset of CONSUMER_DIRECT_PRESETS) {
    if (seen.has(preset.id)) continue;
    seen.add(preset.id);
    const entry = keys[preset.id];
    const hasKey = Boolean(entry?.apiKey);
    statuses.push({
      id: preset.id,
      providerId: preset.id,
      kind: "openai-compatible",
      baseUrl: entry?.baseUrl ?? preset.baseUrl,
      configured: hasKey || (!preset.requiresKey && Boolean(entry?.baseUrl || entry?.model)),
      hasKey,
      keyHint: maskKeyHint(entry?.apiKey),
      source: hasKey ? "vault" : "none",
      ...(entry?.updatedAt ? { updatedAt: entry.updatedAt } : {}),
    });
  }
  return statuses;
}

// ------------------------------------------------------------------ Chrome Built-in AI (fixed)

export const CHROME_SUPPORTED_OUTPUT_LANGS = ["en", "es", "ja", "de", "fr"] as const;
export type ChromeOutputLang = (typeof CHROME_SUPPORTED_OUTPUT_LANGS)[number];

/** Maps app locale to a language code officially supported by Chrome's `LanguageModel` API. */
export function resolveChromeOutputLanguage(locale: "en" | "pl"): {
  lang: ChromeOutputLang;
  translatedFallback: boolean;
} {
  if (locale === "pl") {
    // Chrome Prompt API rejects/warns on missing or unsupported output languages like `pl`.
    return { lang: "en", translatedFallback: true };
  }
  return { lang: "en", translatedFallback: false };
}

interface ChromeLanguageModelSession {
  prompt: (input: string) => Promise<string>;
  destroy?: () => void;
}

interface ChromeLanguageModelApi {
  availability?: (options?: Record<string, unknown>) => Promise<string>;
  create?: (options?: Record<string, unknown>) => Promise<ChromeLanguageModelSession>;
}

const getChromeLanguageModelApi = (): ChromeLanguageModelApi | null => {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    LanguageModel?: ChromeLanguageModelApi;
    ai?: { languageModel?: ChromeLanguageModelApi };
  };
  return win.LanguageModel ?? win.ai?.languageModel ?? null;
};

export interface ChromeAIResult {
  text: string;
  lang: ChromeOutputLang;
  translatedFallback: boolean;
}

/**
 * Calls Chrome's on-device Prompt API (`LanguageModel`) with mandatory `expectedOutputs` language
 * declaration so Chrome never emits the "No output language was specified" warning or error.
 */
export async function callChromeBuiltinAI(input: {
  systemPrompt: string;
  question: string;
  locale: "en" | "pl";
}): Promise<ChromeAIResult | null> {
  const api = getChromeLanguageModelApi();
  if (!api?.create) return null;

  const { lang, translatedFallback } = resolveChromeOutputLanguage(input.locale);
  const expectedOutputs = [{ type: "text" as const, languages: [lang] }];

  if (typeof api.availability === "function") {
    try {
      const state = await api.availability({ expectedOutputs });
      if (state === "unavailable" || state === "no") return null;
    } catch {
      // Proceed to create() check below if availability signature differs across Chrome versions.
    }
  }

  let session: ChromeLanguageModelSession | null = null;
  try {
    try {
      session = await api.create({
        expectedOutputs,
        initialPrompts: [{ role: "system", content: input.systemPrompt }],
      });
      const text = await session.prompt(input.question);
      return typeof text === "string" && text.trim() ? { text: text.trim(), lang, translatedFallback } : null;
    } catch {
      session?.destroy?.();
      session = await api.create({ expectedOutputs });
      const text = await session.prompt(`${input.systemPrompt}\n\nUser question: ${input.question}`);
      return typeof text === "string" && text.trim() ? { text: text.trim(), lang, translatedFallback } : null;
    }
  } catch {
    return null;
  } finally {
    session?.destroy?.();
  }
}

// ------------------------------------------------------------------ Direct Browser BYOK Calls

export interface DirectChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface DirectChatInput {
  providerId: string;
  model?: string;
  messages: DirectChatMessage[];
  grounding: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  apiKey?: string;
  baseUrl?: string;
}

export interface DirectChatResult {
  text: string;
  providerId: string;
  model: string;
  durationMs: number;
  at: number;
}

const buildChatUrl = (baseUrl: string, isAnthropic: boolean, isOllama: boolean): string => {
  const clean = baseUrl.replace(/\/+$/, "");
  if (isAnthropic) return clean.endsWith("/v1") ? `${clean}/messages` : `${clean}/v1/messages`;
  if (isOllama && !clean.endsWith("/v1")) return `${clean}/api/chat`;
  return clean.endsWith("/chat/completions") ? clean : `${clean}/chat/completions`;
};

const formatUpstreamError = (status: number, raw: string, providerLabel: string): string => {
  let detail = raw.slice(0, 260);
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string } | string; message?: string };
    if (typeof parsed?.error === "string") detail = parsed.error;
    else if (parsed?.error?.message) detail = parsed.error.message;
    else if (parsed?.message) detail = parsed.message;
  } catch {
    // Plain-text upstream body.
  }
  if (status === 401 || status === 403) {
    return `${providerLabel} rejected the API key (${status}). Check your key and try again.`;
  }
  if (status === 429) {
    return `${providerLabel} rate limit reached (429). Wait a moment or switch provider.`;
  }
  return `${providerLabel} request failed (${status}): ${detail}`;
};

const withTimeoutSignal = (timeoutMs: number): { signal: AbortSignal; clear: () => void } => {
  const controller = new AbortController();
  const ms = Math.max(5_000, Math.min(180_000, Number.isFinite(timeoutMs) ? timeoutMs : 60_000));
  const timer = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
};

export async function chatDirectBrowser(input: DirectChatInput, store?: StorageLike | null): Promise<DirectChatResult> {
  const startedAt = Date.now();
  const resolved = resolveProviderEndpoint(input.providerId, input.baseUrl, store);
  const model = input.model?.trim() || resolved.defaultModel;
  const apiKey = input.apiKey?.trim() || resolved.apiKey;
  const label =
    DIRECT_PRESET_BY_ID[input.providerId]?.label ?? PROVIDER_BY_ID[input.providerId]?.label ?? input.providerId;
  const requiresKey =
    DIRECT_PRESET_BY_ID[input.providerId]?.requiresKey ??
    PROVIDER_BY_ID[input.providerId]?.requiresKey ??
    !resolved.isOllama;

  if (!resolved.baseUrl) {
    throw new Error(`No API endpoint is configured for ${label}.`);
  }
  if (requiresKey && !apiKey) {
    throw new Error(`Add your ${label} API key first to send messages directly from this browser.`);
  }

  const systemPrompt = [
    "You are FaceLab AI, a helpful facial-geometry and appearance-planning assistant.",
    "Use only the measurements and summary provided below. Never invent missing numbers or give medical diagnoses.",
    "",
    input.grounding,
  ].join("\n");

  const url = buildChatUrl(resolved.baseUrl, resolved.isAnthropic, resolved.isOllama);
  const { signal, clear } = withTimeoutSignal(input.timeoutMs ?? 60_000);

  try {
    let response: Response;
    if (resolved.isAnthropic) {
      response = await fetch(url, {
        method: "POST",
        signal,
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey ?? "",
          "anthropic-version": "2023-06-01",
          "anthropic-dangerous-direct-browser-access": "true",
        },
        body: JSON.stringify({
          model,
          max_tokens: input.maxTokens ?? 1000,
          temperature: input.temperature ?? 0.4,
          system: systemPrompt,
          messages: input.messages.map((m) => ({ role: m.role, content: m.content })),
        }),
      });
    } else if (resolved.isOllama && !resolved.baseUrl.endsWith("/v1")) {
      response = await fetch(url, {
        method: "POST",
        signal,
        headers: {
          "content-type": "application/json",
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          model,
          stream: false,
          options: { temperature: input.temperature ?? 0.4, num_predict: input.maxTokens ?? 1000 },
          messages: [{ role: "system", content: systemPrompt }, ...input.messages],
        }),
      });
    } else {
      const headers: Record<string, string> = {
        "content-type": "application/json",
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      };
      if (/openrouter\.ai/i.test(resolved.baseUrl)) {
        headers["HTTP-Referer"] = typeof window !== "undefined" ? window.location.origin : "https://facelab.local";
        headers["X-Title"] = "FaceLab";
      }
      response = await fetch(url, {
        method: "POST",
        signal,
        headers,
        body: JSON.stringify({
          model,
          temperature: input.temperature ?? 0.4,
          max_tokens: input.maxTokens ?? 1000,
          messages: [{ role: "system", content: systemPrompt }, ...input.messages],
        }),
      });
    }

    const rawText = await response.text();
    if (!response.ok) {
      throw new Error(formatUpstreamError(response.status, rawText, label));
    }

    const json = JSON.parse(rawText) as {
      choices?: { message?: { content?: string } }[];
      content?: { type?: string; text?: string }[];
      message?: { content?: string };
    };

    let text = "";
    if (resolved.isAnthropic) {
      text =
        json.content
          ?.filter((block) => block.type === "text" && typeof block.text === "string")
          .map((block) => block.text)
          .join("\n")
          .trim() ?? "";
    } else if (resolved.isOllama && !resolved.baseUrl.endsWith("/v1")) {
      text = json.message?.content?.trim() ?? "";
    } else {
      text = json.choices?.[0]?.message?.content?.trim() ?? "";
    }

    if (!text) {
      throw new Error(`${label} returned an empty response.`);
    }

    return {
      text,
      providerId: input.providerId,
      model,
      durationMs: Date.now() - startedAt,
      at: Date.now(),
    };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(`${label} timed out. Try a faster model or increase timeout.`, { cause: error });
    }
    throw error;
  } finally {
    clear();
  }
}

export async function fetchDirectBrowserModels(
  providerId: string,
  store?: StorageLike | null,
): Promise<{ models: ModelInfo[]; source: "api" | "catalogue"; detail?: string }> {
  const direct = DIRECT_PRESET_BY_ID[providerId];
  const freePreset = FREE_BYOK_PRESET_BY_ID[providerId];
  const def = PROVIDER_BY_ID[providerId];
  const suggested = (direct?.suggestedModels ?? freePreset?.suggestedModels ?? def?.suggestedModels ?? []).map(
    (id) => ({
      id,
      label: id,
    }),
  );

  const resolved = resolveProviderEndpoint(providerId, undefined, store);
  if (!resolved.baseUrl) {
    return { models: suggested, source: "catalogue" };
  }
  if (resolved.isAnthropic || (!resolved.apiKey && (direct?.requiresKey ?? def?.requiresKey))) {
    return { models: suggested, source: "catalogue" };
  }

  const modelsUrl =
    resolved.isOllama && !resolved.baseUrl.endsWith("/v1")
      ? `${resolved.baseUrl}/api/tags`
      : `${resolved.baseUrl}/models`;

  const { signal, clear } = withTimeoutSignal(12_000);
  try {
    const response = await fetch(modelsUrl, {
      signal,
      headers: resolved.apiKey ? { authorization: `Bearer ${resolved.apiKey}` } : {},
    });
    if (!response.ok) return { models: suggested, source: "catalogue", detail: `HTTP ${response.status}` };
    const json = (await response.json()) as {
      data?: { id: string }[];
      models?: { name?: string; id?: string }[];
    };
    const items: ModelInfo[] = Array.isArray(json.data)
      ? json.data.slice(0, 40).map((m) => ({ id: m.id, label: m.id }))
      : Array.isArray(json.models)
        ? json.models.slice(0, 40).map((m) => {
            const id = m.id ?? m.name ?? "";
            return { id, label: id };
          })
        : [];
    const filtered = items.filter((m) => Boolean(m.id));
    return filtered.length > 0 ? { models: filtered, source: "api" } : { models: suggested, source: "catalogue" };
  } catch (error) {
    return {
      models: suggested,
      source: "catalogue",
      detail: error instanceof Error ? error.message : "Could not list models directly",
    };
  } finally {
    clear();
  }
}

export async function probeDirectBrowser(
  providerId: string,
  store?: StorageLike | null,
): Promise<{ reachable: boolean; modelCount: number; modelSource: string; detail?: string; baseUrl?: string }> {
  const resolved = resolveProviderEndpoint(providerId, undefined, store);
  if (!resolved.baseUrl) {
    return { reachable: true, modelCount: 1, modelSource: "catalogue", baseUrl: "" };
  }
  if (resolved.isAnthropic) {
    if (!resolved.apiKey) {
      return {
        reachable: false,
        modelCount: 0,
        modelSource: "catalogue",
        detail: "Add an API key first.",
        baseUrl: resolved.baseUrl,
      };
    }
    return {
      reachable: true,
      modelCount: DIRECT_PRESET_BY_ID.anthropic?.suggestedModels.length ?? 2,
      modelSource: "catalogue",
      detail: "Key saved locally for direct browser access.",
      baseUrl: resolved.baseUrl,
    };
  }

  const list = await fetchDirectBrowserModels(providerId, store);
  return {
    reachable: list.source === "api" || list.models.length > 0,
    modelCount: list.models.length,
    modelSource: list.source,
    ...(list.detail ? { detail: list.detail } : {}),
    baseUrl: resolved.baseUrl,
  };
}

export async function interpretDirectBrowser(
  input: {
    providerId: string;
    model?: string;
    metric: MetricPromptPayload;
    temperature?: number;
    timeoutMs?: number;
  },
  store?: StorageLike | null,
): Promise<DirectChatResult & { fingerprint: string }> {
  const grounding = [
    `Metric: ${input.metric.label} (${input.metric.metricId})`,
    `Value: ${input.metric.formatted ?? String(input.metric.value ?? "n/a")}`,
    `Score: ${input.metric.score ?? "n/a"}/100`,
    input.metric.reference ? `Reference: ${JSON.stringify(input.metric.reference)}` : "",
    input.metric.reference?.note ? `Reference note: ${input.metric.reference.note}` : "",
    input.metric.interpretation?.typical ? `Typical range note: ${input.metric.interpretation.typical}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const result = await chatDirectBrowser(
    {
      providerId: input.providerId,
      model: input.model,
      grounding,
      temperature: input.temperature,
      timeoutMs: input.timeoutMs,
      messages: [
        {
          role: "user",
          content:
            "Explain concisely in plain language what this measured value means, how it compares to the reference range, and any realistic grooming or photo-capture context.",
        },
      ],
    },
    store,
  );
  return { ...result, fingerprint: `direct-${input.providerId}-${result.at}` };
}
