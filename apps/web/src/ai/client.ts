"use client";

/**
 * Browser transport for the AI routes.
 *
 * The client never holds a key: it asks the server which providers exist, then sends requests that the
 * server authenticates. Failures keep their HTTP status and upstream detail so the UI can explain what
 * actually went wrong instead of silently degrading.
 */
import type { AITask, ModelInfo, ProviderStatus } from "@facelab/ai/catalog";
import type { MetricPromptPayload } from "@facelab/ai/contracts";
import { apiAuthHeaders } from "./apiPassword";

export class AIError extends Error {
  readonly status: number;
  readonly detail?: string;
  readonly providerId?: string;

  constructor(message: string, status = 0, detail?: string, providerId?: string) {
    super(message);
    this.name = "AIError";
    this.status = status;
    this.detail = detail;
    this.providerId = providerId;
  }
}

const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: { "content-type": "application/json", ...apiAuthHeaders(), ...(init?.headers ?? {}) },
    });
  } catch (error) {
    throw new AIError(`Network request to ${path} failed: ${error instanceof Error ? error.message : "unknown"}`);
  }
  const text = await response.text();
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    throw new AIError(
      `The server returned a non-JSON response (${response.status}).`,
      response.status,
      text.slice(0, 300),
    );
  }
  const payload = json as { ok?: boolean; error?: string; detail?: string } | null;
  if (!response.ok || payload?.ok === false) {
    throw new AIError(payload?.error ?? `Request failed with ${response.status}`, response.status, payload?.detail);
  }
  return payload as T;
};

export const fetchProviders = async (): Promise<ProviderStatus[]> => {
  const response = await request<{ providers: ProviderStatus[] }>("/api/ai/providers", { cache: "no-store" });
  return response.providers ?? [];
};

export const saveProviderCredentials = async (input: {
  providerId: string;
  apiKey?: string | null;
  baseUrl?: string | null;
}): Promise<ProviderStatus[]> => {
  const response = await request<{ providers: ProviderStatus[] }>("/api/ai/keys", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return response.providers ?? [];
};

export const clearProviderKey = async (providerId: string): Promise<ProviderStatus[]> => {
  const response = await request<{ providers: ProviderStatus[] }>(
    `/api/ai/keys?providerId=${encodeURIComponent(providerId)}`,
    {
      method: "DELETE",
    },
  );
  return response.providers ?? [];
};

export const probeProvider = async (providerId: string) =>
  request<{ reachable: boolean; modelCount: number; modelSource: string; detail?: string; baseUrl?: string }>(
    "/api/ai/providers",
    { method: "POST", body: JSON.stringify({ providerId }) },
  );

export const fetchModels = async (providerId: string) =>
  request<{ models: ModelInfo[]; source: "api" | "catalogue"; detail?: string }>("/api/ai/models", {
    method: "POST",
    body: JSON.stringify({ providerId }),
  });

export interface ChatResponse {
  text: string;
  providerId: string;
  model: string;
  durationMs: number;
  usage?: { inputTokens?: number; outputTokens?: number };
  at: number;
}

export const chatWithFaceGPT = async (input: {
  providerId: string;
  model: string;
  messages: { role: "user" | "assistant"; content: string }[];
  grounding: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<ChatResponse> =>
  request<ChatResponse>("/api/ai/chat", {
    method: "POST",
    body: JSON.stringify({
      providerId: input.providerId,
      model: input.model,
      messages: input.messages,
      grounding: input.grounding,
      temperature: input.temperature,
      maxTokens: input.maxTokens,
      timeoutMs: input.timeoutMs,
    }),
  });

export interface InterpretationResponse extends ChatResponse {
  fingerprint: string;
}

export const interpretMetric = async (input: {
  providerId: string;
  model: string;
  metric: MetricPromptPayload;
  temperature?: number;
  /** Written by the server into the result; shown beside the explanation. */
  timeoutMs?: number;
  /**
   * Only sent when the person asked for it on this run (`Settings → AI → Include image`, or the
   * checkbox in the interpretation panel) and the provider can read images. Without it the request
   * is text-only, exactly as before.
   */
  image?: { mimeType: string; base64: string };
  /** Required by the server before an image may leave the machine for a remote provider. */
  consentExternalImages?: boolean;
}): Promise<InterpretationResponse> =>
  request<InterpretationResponse>("/api/ai/interpret", {
    method: "POST",
    body: JSON.stringify({ ...input, temperature: input.temperature }),
  });

export interface FeatureAssessmentResponse extends ChatResponse {
  ratings: { featureId: string; value: number; confidence: number; rationale: string }[];
  imageNotes?: string;
}

export const assessFeatures = async (input: {
  providerId: string;
  model: string;
  view: string;
  featureIds: string[];
  image: { mimeType: string; base64: string };
  consentExternalImages: boolean;
}): Promise<FeatureAssessmentResponse> =>
  request<FeatureAssessmentResponse>("/api/ai/features", {
    method: "POST",
    body: JSON.stringify(input),
  });

export type { AITask, MetricPromptPayload };
