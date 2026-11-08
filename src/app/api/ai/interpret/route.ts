import { NextResponse } from "next/server";
import { chat } from "@/server/providers";
import { buildMetricPrompt, interpretationSystem, type MetricPromptPayload } from "@/server/prompts";
import { assertBodySize, jsonError, NO_STORE, providerErrorResponse, readJson } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface InterpretBody {
  providerId?: string;
  model?: string;
  metric?: MetricPromptPayload;
  temperature?: number;
  maxTokens?: number;
}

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
    await assertBodySize(request, 512_000);
    const body = await readJson<InterpretBody>(request);
    if (!body.providerId || !body.model) return jsonError("providerId and model are required", 400);
    if (!body.metric?.metricId) return jsonError("metric payload is required", 400);

    const result = await chat(body.providerId, {
      model: body.model,
      messages: [
        {
          role: "system",
          content: interpretationSystem(body.metric.scaleLabel ?? "0–100 score"),
        },
        { role: "user", content: buildMetricPrompt(body.metric) },
      ],
      temperature: body.temperature ?? 0.3,
      maxTokens: body.maxTokens ?? 600,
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
      },
      { headers: NO_STORE }
    );
  } catch (error) {
    return providerErrorResponse(error);
  }
}
