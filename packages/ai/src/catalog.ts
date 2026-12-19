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
  /** True when the provider offers a $0 local or documented free tier. */
  freeTier?: boolean;
  tier?: "tier0" | "tier1-local" | "tier2-byok" | "paid-byok";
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
    freeTier: true,
    tier: "tier1-local",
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
    freeTier: false,
    tier: "paid-byok",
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
    freeTier: false,
    tier: "paid-byok",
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
    freeTier: true,
    tier: "tier2-byok",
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
    freeTier: true,
    tier: "tier1-local",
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
    freeTier: true,
    tier: "tier0",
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

export type AITierId = "tier0-builtin" | "tier1-local" | "tier2-free-byok";

export interface AITierSummary {
  id: AITierId;
  label: string;
  costLabel: "$0";
  privacyLabel: string;
  requiresKey: boolean;
  requiresNetwork: boolean;
  description: string;
}

/** Zero-cost three-tier AI architecture exposed across the FaceLab AI Studio. */
export const AI_TIERS: readonly AITierSummary[] = [
  {
    id: "tier0-builtin",
    label: "Tier 0 — Built-in deterministic coach",
    costLabel: "$0",
    privacyLabel: "100% on-device (zero network)",
    requiresKey: false,
    requiresNetwork: false,
    description:
      "Instant EN/PL face-shape classification, halo/failo simulation, lighting-aware visual cues summary, and 7-pillar glow-up plans without any account or key.",
  },
  {
    id: "tier1-local",
    label: "Tier 1 — Local model (Ollama / LM Studio)",
    costLabel: "$0",
    privacyLabel: "Local loopback only",
    requiresKey: false,
    requiresNetwork: false,
    description:
      "Connect your own local runtime exposing Ollama or OpenAI-compatible endpoints so photographs and notes never leave your machine.",
  },
  {
    id: "tier2-free-byok",
    label: "Tier 2 — Free-tier BYOK endpoints",
    costLabel: "$0",
    privacyLabel: "External API (explicit opt-in)",
    requiresKey: true,
    requiresNetwork: true,
    description:
      "Optional presets for providers offering free API quotas (keys stay server-side or in your own local configuration; never bundled in FaceLab).",
  },
];

export interface FreeByokPreset {
  id: string;
  label: string;
  targetProviderId: "ollama" | "mistral" | "openai-compatible";
  baseUrl: string;
  requiresKey: boolean;
  local: boolean;
  freeQuotaNote: string;
  suggestedModels: readonly string[];
  visionModels: readonly string[];
  docsUrl: string;
}

/** Curated $0 presets reusing existing server-side transport kinds without embedding secrets. */
export const FREE_BYOK_PRESETS: readonly FreeByokPreset[] = [
  {
    id: "ollama-local",
    label: "Ollama (local)",
    targetProviderId: "ollama",
    baseUrl: "http://127.0.0.1:11434",
    requiresKey: false,
    local: true,
    freeQuotaNote: "Unlimited local inference bounded only by your hardware.",
    suggestedModels: ["llama3.2", "qwen2.5:7b", "gemma3:4b", "llava:latest"],
    visionModels: ["llava", "llama3.2-vision", "qwen2.5-vl", "gemma3"],
    docsUrl: "https://ollama.com/library",
  },
  {
    id: "gemini-free",
    label: "Google Gemini (AI Studio free tier)",
    targetProviderId: "openai-compatible",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    requiresKey: true,
    local: false,
    freeQuotaNote: "Rate-limited free quota via Google AI Studio API key (verify current limits before heavy use).",
    suggestedModels: ["gemini-2.5-flash", "gemini-2.0-flash"],
    visionModels: ["gemini-2.5-flash", "gemini-2.0-flash"],
    docsUrl: "https://ai.google.dev/gemini-api/docs/openai",
  },
  {
    id: "groq-free",
    label: "Groq (free developer tier)",
    targetProviderId: "openai-compatible",
    baseUrl: "https://api.groq.com/openai/v1",
    requiresKey: true,
    local: false,
    freeQuotaNote: "Fast rate-limited free developer quota for open-weight models.",
    suggestedModels: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
    visionModels: ["llama-4-scout", "llama-3.2-11b-vision"],
    docsUrl: "https://console.groq.com/docs/openai",
  },
  {
    id: "openrouter-free",
    label: "OpenRouter (:free models)",
    targetProviderId: "openai-compatible",
    baseUrl: "https://openrouter.ai/api/v1",
    requiresKey: true,
    local: false,
    freeQuotaNote: "Select `:free` model IDs only to keep usage at $0 within daily request caps.",
    suggestedModels: ["meta-llama/llama-3.3-70b-instruct:free", "google/gemma-3-27b-it:free"],
    visionModels: ["google/gemma-3-27b-it:free", "qwen/qwen2.5-vl"],
    docsUrl: "https://openrouter.ai/docs/quickstart",
  },
  {
    id: "mistral-free",
    label: "Mistral (free experiment tier)",
    targetProviderId: "mistral",
    baseUrl: "https://api.mistral.ai/v1",
    requiresKey: true,
    local: false,
    freeQuotaNote: "Rate-limited Experiment plan key from La Plateforme.",
    suggestedModels: ["mistral-small-latest", "pixtral-12b-2409"],
    visionModels: ["pixtral", "mistral-small-3"],
    docsUrl: "https://docs.mistral.ai/api/",
  },
];

export const FREE_BYOK_PRESET_BY_ID: Readonly<Record<string, FreeByokPreset>> = Object.freeze(
  Object.fromEntries(FREE_BYOK_PRESETS.map((preset) => [preset.id, preset])),
);

export const presetSupportsVision = (presetId: string, model: string): boolean => {
  const preset = FREE_BYOK_PRESET_BY_ID[presetId];
  if (!preset) return false;
  const normalized = model.toLowerCase();
  return preset.visionModels.some((prefix) => normalized.includes(prefix.toLowerCase()));
};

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
