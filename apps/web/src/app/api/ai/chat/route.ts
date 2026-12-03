import { NextResponse } from "next/server";
import { chat, ProviderError } from "@/server/providers";
import { facegptSystem } from "@/server/prompts";
import { providerIsLocal } from "@/ai/catalog";
import { assertBodySize, jsonError, NO_STORE, providerErrorResponse, readJson } from "@/server/http";
import type { AIImage } from "@/server/providers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

export async function POST(request: Request) {
  try {
    await assertBodySize(request, 12_000_000);
    const body = await readJson<ChatBody>(request);
    if (!body.providerId || !body.model) return jsonError("providerId and model are required", 400);
    if (!Array.isArray(body.messages) || body.messages.length === 0) return jsonError("messages are required", 400);
    const messages = body.messages.filter((m) => m.content?.trim()).slice(-24);
    if (messages.length === 0) return jsonError("No message content", 400);

    if (body.images?.length && !providerIsLocal(body.providerId) && !body.consentExternalImages) {
      return jsonError(
        "Sending an image to a remote provider needs explicit consent. Enable it in Settings → AI, or use a local provider.",
        403,
      );
    }

    const result = await chat(body.providerId, {
      model: body.model,
      messages: [
        { role: "system", content: facegptSystem(body.grounding?.slice(0, 24_000) ?? "No analysis is loaded.") },
        ...messages.map((message) => ({ role: message.role, content: message.content })),
      ],
      temperature: body.temperature,
      maxTokens: body.maxTokens,
      timeoutMs: body.timeoutMs,
      json: false,
    });

    return NextResponse.json({ ok: true, ...result, at: Date.now() }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ProviderError) return providerErrorResponse(error);
    return providerErrorResponse(error);
  }
}
