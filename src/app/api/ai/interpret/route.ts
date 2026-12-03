import { NextResponse } from "next/server";
import { chat } from "@/server/providers";
import { buildMetricPrompt, interpretationSystem, type MetricPromptPayload } from "@/server/prompts";
import { assertBodySize, jsonError, NO_STORE, providerErrorResponse, readJson } from "@/server/http";
import { providerIsLocal, supportsVision } from "@/ai/catalog";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

export async function POST(request: Request) {
  try {
    // Allow base64-encoded vision images up to 10 MB (matching `/api/ai/features`), while keeping
    // text-only interpretation requests bounded to 512 KB below.
    await assertBodySize(request, 10_000_000);
    const body = await readJson<InterpretBody>(request);
    if (!body.providerId || !body.model) return jsonError("providerId and model are required", 400);
    if (!body.metric?.metricId) return jsonError("metric payload is required", 400);

    // A photograph is attached only when the request carries one: the setting on the client decides
    // what is sent, and this route never adds an image of its own. A remote provider additionally
    // needs consent, and the model has to be one the catalogue lists as vision-capable.
    const wantsImage = !!body.image?.base64 && !!body.image.mimeType;
    if (!wantsImage && Number(request.headers.get("content-length") ?? 0) > 512_000) {
      return jsonError("Request body is larger than 512 KB.", 413);
    }
    if (wantsImage) {
      const mimeType = body.image!.mimeType!;
      if (!/^image\/(jpeg|png|webp)$/.test(mimeType)) return jsonError("Unsupported image type", 400);
      if (!supportsVision(body.providerId, body.model)) {
        return jsonError(
          `${body.model} is not listed as a vision-capable model for this provider, so the photograph was not sent. Remove the image or pick a vision model.`,
          400,
        );
      }
      if (!providerIsLocal(body.providerId) && !body.consentExternalImages) {
        return jsonError(
          "This provider is remote, so the photograph would leave your device. Enable image consent in Settings → AI or pick a local provider.",
          403,
        );
      }
    }

    const result = await chat(body.providerId, {
      model: body.model,
      messages: [
        {
          role: "system",
          content: interpretationSystem(body.metric.scaleLabel ?? "0–100 score"),
        },
        {
          role: "user",
          content: buildMetricPrompt(body.metric),
          ...(wantsImage ? { images: [{ mimeType: body.image!.mimeType!, base64: body.image!.base64! }] } : {}),
        },
      ],
      temperature: body.temperature ?? 0.3,
      maxTokens: body.maxTokens ?? 600,
      timeoutMs: boundedTimeout(body.timeoutMs),
    });

    return NextResponse.json(
      {
        ok: true,
        text: result.text,
        providerId: result.providerId,
        model: result.model,
        durationMs: result.durationMs,
        usage: result.usage,
        at: Date.now(),
        fingerprint: fingerprint([body.metric.metricId, body.metric.value, body.metric.score, result.model]),
        /** What the run actually sent, so the panel can say so without guessing. */
        imageSent: wantsImage,
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    return providerErrorResponse(error);
  }
}
