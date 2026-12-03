import { NextResponse } from "next/server";
import { chat } from "@/server/providers";
import { buildFeaturePrompt, featuresSystem, parseFeatureResponse } from "@/server/prompts";
import { FEATURE_BY_ID } from "@facelab/domain/features/catalog";
import { providerIsLocal } from "@/ai/catalog";
import { assertBodySize, jsonError, NO_STORE, providerErrorResponse, readJson } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface FeaturesBody {
  providerId?: string;
  model?: string;
  view?: string;
  featureIds?: string[];
  image?: { mimeType?: string; base64?: string };
  consentExternalImages?: boolean;
  temperature?: number;
}

/**
 * Vision assessment of observable features.
 *
 * Only feature definitions from the catalogue are ever placed in the prompt (the client cannot inject
 * arbitrary instructions), and remote providers require explicit consent because a photograph leaves
 * the device. Results stay labelled with provider and model provenance.
 */
export async function POST(request: Request) {
  try {
    await assertBodySize(request, 10_000_000);
    const body = await readJson<FeaturesBody>(request);
    if (!body.providerId || !body.model) return jsonError("providerId and model are required", 400);
    if (!body.image?.base64 || !body.image.mimeType) return jsonError("image is required for a vision assessment", 400);
    if (!/^image\/(jpeg|png|webp)$/.test(body.image.mimeType)) return jsonError("Unsupported image type", 400);

    if (!providerIsLocal(body.providerId) && !body.consentExternalImages) {
      return jsonError(
        "This provider is remote, so the photograph would leave your device. Enable image consent in Settings → AI or pick a local provider.",
        403,
      );
    }

    const requested = (body.featureIds ?? []).filter((id) => FEATURE_BY_ID[id]);
    if (requested.length === 0) return jsonError("No known feature ids supplied", 400);
    if (requested.length > 24) return jsonError("Too many features in one request (max 24)", 400);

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

    const result = await chat(body.providerId, {
      model: body.model,
      messages: [
        { role: "system", content: featuresSystem },
        {
          role: "user",
          content: buildFeaturePrompt(features, body.view ?? "front"),
          images: [{ mimeType: body.image.mimeType, base64: body.image.base64 }],
        },
      ],
      temperature: body.temperature ?? 0.2,
      maxTokens: 1600,
      json: true,
    });

    const parsed = parseFeatureResponse(result.text, new Set(requested));
    if (parsed.error) {
      return NextResponse.json(
        {
          ok: false,
          error: parsed.error,
          raw: result.text.slice(0, 600),
          providerId: result.providerId,
          model: result.model,
        },
        { status: 422, headers: NO_STORE },
      );
    }

    return NextResponse.json(
      {
        ok: true,
        ratings: parsed.ratings,
        imageNotes: parsed.imageNotes,
        providerId: result.providerId,
        model: result.model,
        durationMs: result.durationMs,
        usage: result.usage,
        at: Date.now(),
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    return providerErrorResponse(error);
  }
}
