/**
 * Provider catalogue shared by the client and the server.
 *
 * Nothing secret lives here: the catalogue describes *how* a provider is spoken to. API keys are
 * stored server-side in an encrypted vault and are never sent to the browser.
 */
export type ProviderKind = "openai" | "anthropic" | "mistral" | "ollama" | "openai-compatible" | "demo";

export type AITask = "vision" | "interpretation" | "facegpt" | "recommendation" | "landmark";

export const AI_TASK_LABEL: Record<AITask, string> = {
  vision: "Vision analysis",
  interpretation: "Metric interpretation",
  facegpt: "FaceGPT conversation",
  recommendation: "Recommendations",
  landmark: "Landmark assistance",
};

export const AI_TASK_DESCRIPTION: Record<AITask, string> = {
  vision: "Reads the photograph to rate visible features. Requires a vision-capable model and explicit consent.",
  interpretation: "Explains measured values and contextualises them. Text-only, so it can run on a small local model.",
  facegpt: "Answers questions grounded in your stored measurements.",
  recommendation: "Turns findings into a prioritised improvement plan.",
  landmark: "Suggests landmark corrections from an annotated image. Requires vision.",
};

export interface ProviderDefinition {
  id: string;
  label: string;
  kind: ProviderKind;
  defaultBaseUrl: string;
  requiresKey: boolean;
  /** Local providers run on the user's machine, so no image is sent to a third party. */
  local: boolean;
  /** Model families we know support images; unknown models are probed conservatively. */
  visionModels: string[];
  suggestedModels: string[];
  docsUrl: string;
  notes: string;
}

export const PROVIDERS: readonly ProviderDefinition[] = [
  {
    id: "ollama",
    label: "Ollama (local)",
    kind: "ollama",
    defaultBaseUrl: "http://127.0.0.1:11434",
    requiresKey: false,
    local: true,
    visionModels: [
      "llava",
      "bakllava",
      "llama3.2-vision",
      "llama3.1-vision",
      "qwen2.5-vl",
      "minicpm-v",
      "gemma3",
      "moondream",
    ],
    suggestedModels: ["llama3.2", "qwen2.5:7b", "llava:latest"],
    docsUrl: "https://ollama.com/library",
    notes:
      "Runs entirely on your machine. The server must be able to reach the Ollama port — if FaceLab runs in a container, point the base URL at the host.",
  },
  {
    id: "openai",
    label: "OpenAI",
    kind: "openai",
    defaultBaseUrl: "https://api.openai.com/v1",
    requiresKey: true,
    local: false,
    visionModels: ["gpt-4o", "gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini", "o4-mini", "gpt-5"],
    suggestedModels: ["gpt-4o-mini", "gpt-4.1-mini", "gpt-4o"],
    docsUrl: "https://platform.openai.com/docs/api-reference",
    notes: "Images are resized and sent only when you confirm the request.",
  },
  {
    id: "anthropic",
    label: "Anthropic Claude",
    kind: "anthropic",
    defaultBaseUrl: "https://api.anthropic.com",
    requiresKey: true,
    local: false,
    visionModels: ["claude-3", "claude-3-5", "claude-3-7", "claude-4", "claude-sonnet-4", "claude-opus-4"],
    suggestedModels: ["claude-sonnet-4-5", "claude-haiku-4-5"],
    docsUrl: "https://docs.anthropic.com/en/api/messages",
    notes: "Uses the Messages API with base64 image blocks.",
  },
  {
    id: "mistral",
    label: "Mistral",
    kind: "mistral",
    defaultBaseUrl: "https://api.mistral.ai/v1",
    requiresKey: true,
    local: false,
    visionModels: ["pixtral", "mistral-small-3", "mistral-medium-3", "magistral"],
    suggestedModels: ["mistral-small-latest", "pixtral-12b-2409"],
    docsUrl: "https://docs.mistral.ai/api/",
    notes: "OpenAI-compatible chat completions with image URLs or base64 data.",
  },
  {
    id: "openai-compatible",
    label: "OpenAI-compatible endpoint",
    kind: "openai-compatible",
    defaultBaseUrl: "http://127.0.0.1:8080/v1",
    requiresKey: false,
    local: true,
    visionModels: ["llava", "qwen", "pixtral", "gemma3", "internvl"],
    suggestedModels: ["local-model"],
    docsUrl: "https://platform.openai.com/docs/api-reference/chat",
    notes: "Any server exposing /chat/completions: LM Studio, vLLM, llama.cpp server, LocalAI, OpenRouter…",
  },
  {
    id: "demo",
    label: "Offline demonstration",
    kind: "demo",
    defaultBaseUrl: "",
    requiresKey: false,
    local: true,
    visionModels: [],
    suggestedModels: ["facelab-offline-1"],
    docsUrl: "",
    notes:
      "A deterministic local provider that explains your data without any network call. Useful for exploring FaceGPT and the report layout. Its output is labelled as a demonstration, never as a model assessment.",
  },
];

export const PROVIDER_BY_ID: Readonly<Record<string, ProviderDefinition>> = Object.freeze(
  Object.fromEntries(PROVIDERS.map((p) => [p.id, p])),
);

export const supportsVision = (providerId: string, model: string): boolean => {
  const provider = PROVIDER_BY_ID[providerId];
  if (!provider) return false;
  if (provider.id === "demo") return false;
  const m = model.toLowerCase();
  return provider.visionModels.some((prefix) => m.includes(prefix.toLowerCase()));
};

export const providerIsLocal = (providerId: string): boolean => !!PROVIDER_BY_ID[providerId]?.local;

export interface ProviderStatus {
  id: string;
  providerId: string;
  kind: ProviderKind;
  baseUrl: string;
  configured: boolean;
  hasKey: boolean;
  keyHint?: string;
  source: "vault" | "environment" | "none";
  updatedAt?: number;
  reachable?: boolean;
  detail?: string;
}

export interface ModelInfo {
  id: string;
  label?: string;
  vision?: boolean;
  size?: string;
}
