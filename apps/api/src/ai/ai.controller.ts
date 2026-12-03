/**
 * `/api/ai/*` — the AI routes the web app calls. Ported from the former Next.js route handlers with
 * the same request and response shapes; what is new is the password guard and the host allowlist.
 *
 * AI is optional: nothing in the app needs these routes to compute a score.
 */
import { Body, Controller, Delete, Get, HttpCode, HttpException, Post, Query, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { FEATURE_BY_ID } from "@facelab/domain/features/catalog";
import { providerIsLocal, supportsVision } from "@facelab/ai/catalog";
import { PasswordGuard } from "../auth.guard";
import { isAllowedProviderUrl } from "./allowlist";
import {
  buildFeaturePrompt,
  buildMetricPrompt,
  facegptSystem,
  featuresSystem,
  interpretationSystem,
  parseFeatureResponse,
  type MetricPromptPayload,
} from "./prompts";
import { chat, listModels, type AIImage } from "./providers";
import { isVaultProvider, providerStatuses, resolveCredentials, setCredentials } from "./vault";

/** A 4xx answer in the `{ ok: false, error }` shape. */
const fail = (message: string, status = 400, extra?: Record<string, unknown>): never => {
  throw new HttpException({ message, extra }, status);
};

const assertBodySize = (request: Request, maxBytes: number) => {
  if (Number(request.headers["content-length"] ?? 0) > maxBytes) {
    fail(
      `Request body is larger than ${maxBytes >= 1e6 ? `${Math.round(maxBytes / 1e6)} MB` : `${maxBytes / 1000} KB`}.`,
      413,
    );
  }
};

const IMAGE_TYPE = /^image\/(jpeg|png|webp)$/;
const TIMEOUT_BOUNDS_MS = { min: 15_000, max: 300_000 } as const;

const boundedTimeout = (value: unknown): number | undefined => {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.min(TIMEOUT_BOUNDS_MS.max, Math.max(TIMEOUT_BOUNDS_MS.min, Math.round(value)));
};

/** Cheap, stable fingerprint so the UI can flag an interpretation written for older numbers. */
const fingerprint = (parts: (string | number | null | undefined)[]): string => {
  let hash = 2166136261;
  for (const part of parts) {
    const text = String(part ?? "");
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
  }
  return (hash >>> 0).toString(36);
};

interface ChatBody {
  providerId?: string;
  model?: string;
  messages?: { role: "user" | "assistant" | "system"; content: string }[];
  grounding?: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  images?: AIImage[];
  consentExternalImages?: boolean;
}

interface FeaturesBody {
  providerId?: string;
  model?: string;
  view?: string;
  featureIds?: string[];
  image?: { mimeType?: string; base64?: string };
  consentExternalImages?: boolean;
  temperature?: number;
}

interface InterpretBody {
  providerId?: string;
  model?: string;
  metric?: MetricPromptPayload;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  /** Present only when the person attached the photograph to this run. */
  image?: { mimeType?: string; base64?: string };
  consentExternalImages?: boolean;
}

interface KeysBody {
  providerId?: string;
  apiKey?: string | null;
  baseUrl?: string | null;
}

@Controller("api/ai")
@UseGuards(PasswordGuard)
export class AiController {
  /** Provider status. Never returns key material — only a masked hint and where it came from. */
  @Get("providers")
  async providers() {
    return { ok: true, providers: await providerStatuses() };
  }

  /** Reachability probe used by the settings screen. */
  @Post("providers")
  @HttpCode(200)
  async probe(@Body() body: { providerId?: string }) {
    if (!body?.providerId) fail("Unknown provider id");
    if (body.providerId === "demo") {
      return { ok: true, reachable: true, models: 1, detail: "Offline provider, always available." };
    }
    if (!isVaultProvider(body.providerId)) fail("Unknown provider id");
    const providerId = body.providerId as Parameters<typeof resolveCredentials>[0];
    const [creds, models] = await Promise.all([resolveCredentials(providerId), listModels(providerId)]);
    return {
      ok: true,
      reachable: models.source === "api",
      baseUrl: creds.baseUrl,
      modelCount: models.models.length,
      modelSource: models.source,
      detail: models.detail,
    };
  }

  @Post("models")
  @HttpCode(200)
  async models(@Body() body: { providerId?: string }) {
    if (!body?.providerId) fail("providerId is required");
    return { ok: true, ...(await listModels(body.providerId!)) };
  }

  @Get("keys")
  async keyStatus() {
    return { ok: true, providers: await providerStatuses() };
  }

  /**
   * Store or clear a provider credential. The key is written to the server-side vault and is never
   * echoed back: the response contains masked status only.
   */
  @Post("keys")
  @HttpCode(200)
  async saveKey(@Body() body: KeysBody) {
    if (!body?.providerId || !isVaultProvider(body.providerId)) fail("Unknown provider id");
    if (body.apiKey && body.apiKey.length > 4096) fail("API key is implausibly long");
    if (body.baseUrl && !/^https?:\/\//i.test(body.baseUrl)) fail("Base URL must start with http:// or https://");
    if (body.baseUrl && !isAllowedProviderUrl(body.baseUrl)) {
      fail(
        `The address ${new URL(body.baseUrl).host} is not on the server's list of allowed provider hosts. Set FACELAB_ALLOWED_PROVIDER_HOSTS on the server to allow it.`,
        403,
      );
    }
    await setCredentials(body.providerId as Parameters<typeof setCredentials>[0], {
      apiKey: body.apiKey,
      baseUrl: body.baseUrl,
    });
    return { ok: true, providers: await providerStatuses() };
  }

  @Delete("keys")
  async deleteKey(@Query("providerId") providerId?: string) {
    if (!providerId || !isVaultProvider(providerId)) fail("Unknown provider id");
    await setCredentials(providerId as Parameters<typeof setCredentials>[0], { apiKey: null });
    return { ok: true, providers: await providerStatuses() };
  }

  @Post("chat")
  @HttpCode(200)
  async chat(@Req() request: Request, @Body() body: ChatBody) {
    assertBodySize(request, 12_000_000);
    if (!body?.providerId || !body.model) fail("providerId and model are required");
    if (!Array.isArray(body.messages) || body.messages.length === 0) fail("messages are required");
    const messages = body.messages!.filter((m) => m.content?.trim()).slice(-24);
    if (messages.length === 0) fail("No message content");

    if (body.images?.length && !providerIsLocal(body.providerId!) && !body.consentExternalImages) {
      fail(
        "Sending an image to a remote provider needs explicit consent. Enable it in Settings → AI, or use a local provider.",
        403,
      );
    }

    const result = await chat(body.providerId!, {
      model: body.model!,
      messages: [
        { role: "system", content: facegptSystem(body.grounding?.slice(0, 24_000) ?? "No analysis is loaded.") },
        ...messages.map((message) => ({ role: message.role, content: message.content })),
      ],
      temperature: body.temperature,
      maxTokens: body.maxTokens,
      timeoutMs: body.timeoutMs,
      json: false,
    });
    return { ok: true, ...result, at: Date.now() };
  }

  /**
   * Vision assessment of observable features.
   *
   * Only feature definitions from the catalogue are ever placed in the prompt (the client cannot inject
   * arbitrary instructions), and remote providers require explicit consent because a photograph leaves
   * the device. Results stay labelled with provider and model provenance.
   */
  @Post("features")
  @HttpCode(200)
  async features(@Req() request: Request, @Body() body: FeaturesBody) {
    assertBodySize(request, 10_000_000);
    if (!body?.providerId || !body.model) fail("providerId and model are required");
    if (!body.image?.base64 || !body.image.mimeType) fail("image is required for a vision assessment");
    if (!IMAGE_TYPE.test(body.image!.mimeType!)) fail("Unsupported image type");

    if (!providerIsLocal(body.providerId!) && !body.consentExternalImages) {
      fail(
        "This provider is remote, so the photograph would leave your device. Enable image consent in Settings → AI or pick a local provider.",
        403,
      );
    }

    const requested = (body.featureIds ?? []).filter((id) => FEATURE_BY_ID[id]);
    if (requested.length === 0) fail("No known feature ids supplied");
    if (requested.length > 24) fail("Too many features in one request (max 24)");

    const features = requested.map((id) => {
      const def = FEATURE_BY_ID[id];
      return {
        featureId: def.id,
        label: def.label,
        description: def.description,
        lookFor: def.lookFor,
        anchors: def.anchors,
        aiHint: def.aiHint,
      };
    });

    const result = await chat(body.providerId!, {
      model: body.model!,
      messages: [
        { role: "system", content: featuresSystem },
        {
          role: "user",
          content: buildFeaturePrompt(features, body.view ?? "front"),
          images: [{ mimeType: body.image!.mimeType!, base64: body.image!.base64! }],
        },
      ],
      temperature: body.temperature ?? 0.2,
      maxTokens: 1600,
      json: true,
    });

    const parsed = parseFeatureResponse(result.text, new Set(requested));
    if (parsed.error) {
      fail(parsed.error, 422, { raw: result.text.slice(0, 600), providerId: result.providerId, model: result.model });
    }
    return {
      ok: true,
      ratings: parsed.ratings,
      imageNotes: parsed.imageNotes,
      providerId: result.providerId,
      model: result.model,
      durationMs: result.durationMs,
      usage: result.usage,
      at: Date.now(),
    };
  }

  @Post("interpret")
  @HttpCode(200)
  async interpret(@Req() request: Request, @Body() body: InterpretBody) {
    // Base64 vision images up to 10 MB (as `/features`); text-only requests stay under 512 KB.
    assertBodySize(request, 10_000_000);
    if (!body?.providerId || !body.model) fail("providerId and model are required");
    if (!body.metric?.metricId) fail("metric payload is required");

    // A photograph is attached only when the request carries one: the client decides what is sent,
    // and this route never adds an image of its own. A remote provider additionally needs consent,
    // and the model has to be one the catalogue lists as vision-capable.
    const wantsImage = !!body.image?.base64 && !!body.image.mimeType;
    if (!wantsImage) assertBodySize(request, 512_000);
    if (wantsImage) {
      const mimeType = body.image!.mimeType!;
      if (!IMAGE_TYPE.test(mimeType)) fail("Unsupported image type");
      if (!supportsVision(body.providerId!, body.model!)) {
        fail(
          `${body.model} is not listed as a vision-capable model for this provider, so the photograph was not sent. Remove the image or pick a vision model.`,
        );
      }
      if (!providerIsLocal(body.providerId!) && !body.consentExternalImages) {
        fail(
          "This provider is remote, so the photograph would leave your device. Enable image consent in Settings → AI or pick a local provider.",
          403,
        );
      }
    }

    const metric = body.metric!;
    const result = await chat(body.providerId!, {
      model: body.model!,
      messages: [
        { role: "system", content: interpretationSystem(metric.scaleLabel ?? "0–100 score") },
        {
          role: "user",
          content: buildMetricPrompt(metric),
          ...(wantsImage ? { images: [{ mimeType: body.image!.mimeType!, base64: body.image!.base64! }] } : {}),
        },
      ],
      temperature: body.temperature ?? 0.3,
      maxTokens: body.maxTokens ?? 600,
      timeoutMs: boundedTimeout(body.timeoutMs),
    });

    return {
      ok: true,
      text: result.text,
      providerId: result.providerId,
      model: result.model,
      durationMs: result.durationMs,
      usage: result.usage,
      at: Date.now(),
      fingerprint: fingerprint([metric.metricId, metric.value, metric.score, result.model]),
      /** What the run actually sent, so the panel can say so without guessing. */
      imageSent: wantsImage,
    };
  }
}
