/**
 * Provider-independent chat transport.
 *
 * Every supported backend is normalised to one request/response shape, so task bindings, provenance
 * and capability checks are written once. Transport errors are surfaced verbatim (truncated) instead
 * of being swallowed, because a silent fallback makes the whole analysis untrustworthy.
 */
import { PROVIDER_BY_ID, type ModelInfo } from "@facelab/ai/catalog";
import { isAllowedProviderUrl } from "./allowlist";
import { resolveCredentials, type VaultProviderId } from "./vault";

export interface AIImage {
  mimeType: string;
  /** Base64 without the data-URL prefix. */
  base64: string;
}

export interface AIMessage {
  role: "system" | "user" | "assistant";
  content: string;
  images?: AIImage[];
}

export interface ChatOptions {
  model: string;
  messages: AIMessage[];
  temperature?: number;
  maxTokens?: number;
  /** Ask the backend for strict JSON when it supports it. */
  json?: boolean;
  timeoutMs?: number;
}

export interface ChatUsage {
  inputTokens?: number;
  outputTokens?: number;
}

export interface ChatResult {
  text: string;
  model: string;
  providerId: string;
  durationMs: number;
  usage?: ChatUsage;
  finishReason?: string;
}

export class ProviderError extends Error {
  readonly status: number;
  readonly providerId: string;
  readonly detail?: string;

  constructor(providerId: string, message: string, status = 502, detail?: string) {
    super(message);
    this.name = "ProviderError";
    this.providerId = providerId;
    this.status = status;
    this.detail = detail;
  }
}

const dataUrl = (image: AIImage) => `data:${image.mimeType};base64,${image.base64}`;

const truncate = (value: string, length = 400) => (value.length > length ? `${value.slice(0, length)}…` : value);

const request = async (url: string, init: RequestInit, providerId: string, timeoutMs: number, trustedUrl = false) => {
  if (!trustedUrl && !isAllowedProviderUrl(url)) {
    throw new ProviderError(
      providerId,
      `The address ${new URL(url).host} is not on the server's list of allowed provider hosts. Set FACELAB_ALLOWED_PROVIDER_HOSTS on the server to allow it.`,
      403,
    );
  }
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const aborted = message.toLowerCase().includes("abort") || message.toLowerCase().includes("timeout");
    throw new ProviderError(
      providerId,
      aborted
        ? `The ${providerId} endpoint did not respond within ${Math.round(timeoutMs / 1000)} s.`
        : `Could not reach ${providerId}: ${message}`,
      aborted ? 504 : 503,
    );
  }
  if (!response.ok) {
    const body = truncate(await response.text().catch(() => ""));
    throw new ProviderError(
      providerId,
      `${providerId} returned ${response.status}`,
      response.status,
      body || undefined,
    );
  }
  return response;
};

const mergeSystem = (messages: AIMessage[]) => {
  const system = messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");
  return { system, rest: messages.filter((m) => m.role !== "system") };
};

// --------------------------------------------------------------------------------------------- ollama
const chatOllama = async (
  creds: Awaited<ReturnType<typeof resolveCredentials>>,
  options: ChatOptions,
  timeoutMs: number,
) => {
  const started = performance.now();
  const body = {
    model: options.model,
    stream: false,
    messages: options.messages.map((message) => ({
      role: message.role,
      content: message.content,
      ...(message.images?.length ? { images: message.images.map((image) => image.base64) } : {}),
    })),
    ...(options.json ? { format: "json" } : {}),
    options: {
      temperature: options.temperature ?? 0.4,
      num_predict: options.maxTokens ?? 1200,
    },
  };
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (creds.apiKey) headers.authorization = `Bearer ${creds.apiKey}`;
  const response = await request(
    `${creds.baseUrl}/api/chat`,
    { method: "POST", headers, body: JSON.stringify(body) },
    creds.providerId,
    timeoutMs,
    creds.baseUrlFromEnvironment,
  );
  const json = (await response.json()) as {
    message?: { content?: string };
    prompt_eval_count?: number;
    eval_count?: number;
    done_reason?: string;
  };
  return {
    text: json.message?.content?.trim() ?? "",
    model: options.model,
    providerId: creds.providerId,
    durationMs: Math.round(performance.now() - started),
    usage: { inputTokens: json.prompt_eval_count, outputTokens: json.eval_count },
    finishReason: json.done_reason,
  } satisfies ChatResult;
};

// ------------------------------------------------------------------------- openai / mistral / compatible
const chatOpenAICompatible = async (
  creds: Awaited<ReturnType<typeof resolveCredentials>>,
  options: ChatOptions,
  timeoutMs: number,
) => {
  const started = performance.now();
  const { system, rest } = mergeSystem(options.messages);
  const messages = [
    ...(system ? [{ role: "system", content: system }] : []),
    ...rest.map((message) => ({
      role: message.role,
      content: message.images?.length
        ? [
            { type: "text", text: message.content },
            ...message.images.map((image) => ({ type: "image_url", image_url: { url: dataUrl(image) } })),
          ]
        : message.content,
    })),
  ];
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (creds.apiKey) headers.authorization = `Bearer ${creds.apiKey}`;
  const response = await request(
    `${creds.baseUrl}/chat/completions`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: options.model,
        messages,
        temperature: options.temperature ?? 0.4,
        max_tokens: options.maxTokens ?? 1200,
        stream: false,
        ...(options.json ? { response_format: { type: "json_object" } } : {}),
      }),
    },
    creds.providerId,
    timeoutMs,
    creds.baseUrlFromEnvironment,
  );
  const json = (await response.json()) as {
    choices?: { message?: { content?: string }; finish_reason?: string }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
    model?: string;
  };
  return {
    text: json.choices?.[0]?.message?.content?.trim() ?? "",
    model: json.model ?? options.model,
    providerId: creds.providerId,
    durationMs: Math.round(performance.now() - started),
    usage: { inputTokens: json.usage?.prompt_tokens, outputTokens: json.usage?.completion_tokens },
    finishReason: json.choices?.[0]?.finish_reason,
  } satisfies ChatResult;
};

// -------------------------------------------------------------------------------------------- anthropic
const chatAnthropic = async (
  creds: Awaited<ReturnType<typeof resolveCredentials>>,
  options: ChatOptions,
  timeoutMs: number,
) => {
  const started = performance.now();
  if (!creds.apiKey) throw new ProviderError("anthropic", "No Anthropic API key is configured on the server.", 400);
  const { system, rest } = mergeSystem(options.messages);
  const response = await request(
    `${creds.baseUrl}/v1/messages`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": creds.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: options.model,
        max_tokens: options.maxTokens ?? 1200,
        temperature: options.temperature ?? 0.4,
        ...(system ? { system } : {}),
        messages: rest.map((message) => ({
          role: message.role,
          content: [
            ...(message.images ?? []).map((image) => ({
              type: "image",
              source: { type: "base64", media_type: image.mimeType, data: image.base64 },
            })),
            { type: "text", text: message.content },
          ],
        })),
      }),
    },
    creds.providerId,
    timeoutMs,
    creds.baseUrlFromEnvironment,
  );
  const json = (await response.json()) as {
    content?: { type: string; text?: string }[];
    usage?: { input_tokens?: number; output_tokens?: number };
    stop_reason?: string;
    model?: string;
  };
  return {
    text: (json.content ?? [])
      .filter((block) => block.type === "text")
      .map((block) => block.text ?? "")
      .join("\n")
      .trim(),
    model: json.model ?? options.model,
    providerId: creds.providerId,
    durationMs: Math.round(performance.now() - started),
    usage: { inputTokens: json.usage?.input_tokens, outputTokens: json.usage?.output_tokens },
    finishReason: json.stop_reason,
  } satisfies ChatResult;
};

// ------------------------------------------------------------------------------------------------- demo
/**
 * Offline provider. It never claims to have seen an image and its output is always labelled as a
 * demonstration in the UI. It exists so the interface is explorable without sending anything anywhere.
 */
const chatDemo = async (options: ChatOptions): Promise<ChatResult> => {
  const started = performance.now();
  const lastUser = [...options.messages].reverse().find((m) => m.role === "user")?.content ?? "";
  const hasNumbers = /\d/.test(lastUser);
  const text = [
    "**Offline demonstration — no model was called.**",
    "",
    "This response is generated locally by FaceLab to show the layout of an answer, not to analyse anything. It has no vision, no training data and no opinion about your face.",
    "",
    "What a real model would receive here:",
    `- your question: “${truncate(lastUser.replace(/\s+/g, " "), 180)}”`,
    `- ${hasNumbers ? "the numeric summary of your measured metrics, which is included in the prompt" : "a numeric summary of your measured metrics (none were detected in your question)"}`,
    "- explicit instructions that geometry is computed deterministically and must not be recomputed or invented",
    "",
    "Configure a provider in **Settings → AI** to replace this placeholder with real model output. Your measurements and scores are already complete without it.",
  ].join("\n");
  return {
    text,
    model: options.model || "facelab-offline-1",
    providerId: "demo",
    durationMs: Math.round(performance.now() - started),
  };
};

export const chat = async (providerId: string, options: ChatOptions): Promise<ChatResult> => {
  if (providerId === "demo") return chatDemo(options);
  const definition = PROVIDER_BY_ID[providerId];
  if (!definition) throw new ProviderError(providerId, `Unknown provider “${providerId}”.`, 400);
  const creds = await resolveCredentials(providerId as VaultProviderId);
  if (definition.requiresKey && !creds.apiKey) {
    throw new ProviderError(
      providerId,
      `${definition.label} needs an API key. Add it in Settings → AI; it is stored on the server only.`,
      400,
    );
  }
  const timeoutMs = options.timeoutMs ?? 120_000;
  switch (definition.kind) {
    case "ollama":
      return chatOllama(creds, options, timeoutMs);
    case "anthropic":
      return chatAnthropic(creds, options, timeoutMs);
    case "openai":
    case "mistral":
    case "openai-compatible":
      return chatOpenAICompatible(creds, options, timeoutMs);
    default:
      throw new ProviderError(providerId, `Provider “${providerId}” cannot answer chat requests.`, 400);
  }
};

export interface ModelListResult {
  models: ModelInfo[];
  source: "api" | "catalogue";
  detail?: string;
}

export const listModels = async (providerId: string): Promise<ModelListResult> => {
  const definition = PROVIDER_BY_ID[providerId];
  if (!definition) throw new ProviderError(providerId, "Unknown provider", 400);
  const catalogue: ModelListResult = {
    models: definition.suggestedModels.map((id) => ({
      id,
      label: id,
      vision: definition.visionModels.some((v) => id.includes(v)),
    })),
    source: "catalogue",
  };
  if (providerId === "demo") return catalogue;
  const creds = await resolveCredentials(providerId as VaultProviderId);
  const headers: Record<string, string> = {};
  if (creds.apiKey) headers.authorization = `Bearer ${creds.apiKey}`;

  try {
    if (definition.kind === "ollama") {
      const response = await request(
        `${creds.baseUrl}/api/tags`,
        { headers },
        providerId,
        8000,
        creds.baseUrlFromEnvironment,
      );
      const json = (await response.json()) as {
        models?: { name: string; size?: number; details?: { parameter_size?: string } }[];
      };
      const models = (json.models ?? []).map((model) => ({
        id: model.name,
        label: model.name,
        vision: /llava|vision|moondream|minicpm|pixtral|gemma3|qwen2\.5-vl|internvl/i.test(model.name),
        size: model.details?.parameter_size ?? (model.size ? `${Math.round(model.size / 1e9)} GB` : undefined),
      }));
      if (models.length === 0)
        return {
          models: catalogue.models,
          source: "catalogue",
          detail: "Ollama is reachable but has no models pulled yet.",
        };
      return { models, source: "api" };
    }
    if (definition.kind === "anthropic") {
      // The Messages API exposes no stable model-list endpoint for keys of all tiers.
      const response = await request(
        `${creds.baseUrl}/v1/models`,
        { headers: { ...headers, "x-api-key": creds.apiKey ?? "", "anthropic-version": "2023-06-01" } },
        providerId,
        8000,
        creds.baseUrlFromEnvironment,
      );
      const json = (await response.json()) as { data?: { id: string; display_name?: string }[] };
      return {
        models: (json.data ?? []).map((model) => ({ id: model.id, label: model.display_name ?? model.id })),
        source: "api",
      };
    }
    const response = await request(
      `${creds.baseUrl}/models`,
      { headers },
      providerId,
      8000,
      creds.baseUrlFromEnvironment,
    );
    const json = (await response.json()) as { data?: { id: string }[]; models?: { name: string }[] };
    const ids = json.data?.map((model) => model.id) ?? json.models?.map((model) => model.name) ?? [];
    if (ids.length === 0) return catalogue;
    return {
      models: ids.map((id) => ({
        id,
        label: id,
        vision: definition.visionModels.some((prefix) => id.toLowerCase().includes(prefix.toLowerCase())),
      })),
      source: "api",
    };
  } catch (error) {
    if (providerId === "demo") return catalogue;
    return {
      models: catalogue.models,
      source: "catalogue",
      detail:
        error instanceof ProviderError ? error.message : "Could not reach the endpoint; showing suggested models.",
    };
  }
};
