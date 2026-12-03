import { NextResponse } from "next/server";
import { providerStatuses, resolveCredentials, isVaultProvider } from "@/server/vault";
import { listModels } from "@/server/providers";
import { jsonError, NO_STORE, providerErrorResponse, readJson } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Provider status. Never returns key material — only a masked hint and where it came from. */
export async function GET() {
  try {
    const providers = await providerStatuses();
    return NextResponse.json({ ok: true, providers }, { headers: NO_STORE });
  } catch (error) {
    return providerErrorResponse(error);
  }
}

/** Reachability probe used by the settings screen. */
export async function POST(request: Request) {
  try {
    const body = await readJson<{ providerId?: string }>(request);
    if (!body.providerId) return jsonError("Unknown provider id", 400);
    if (body.providerId === "demo") {
      return NextResponse.json(
        { ok: true, reachable: true, models: 1, detail: "Offline provider, always available." },
        { headers: NO_STORE },
      );
    }
    if (!isVaultProvider(body.providerId)) return jsonError("Unknown provider id", 400);
    const [creds, models] = await Promise.all([resolveCredentials(body.providerId), listModels(body.providerId)]);
    return NextResponse.json(
      {
        ok: true,
        reachable: models.source === "api",
        baseUrl: creds.baseUrl,
        modelCount: models.models.length,
        modelSource: models.source,
        detail: models.detail,
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    return providerErrorResponse(error);
  }
}
