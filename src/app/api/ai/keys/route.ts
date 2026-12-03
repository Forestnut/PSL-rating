import { NextResponse } from "next/server";
import { isVaultProvider, providerStatuses, setCredentials } from "@/server/vault";
import { jsonError, NO_STORE, providerErrorResponse, readJson } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Store or clear a provider credential. The key is written to the server-side vault and is never
 * echoed back: the response contains masked status only.
 */
export async function POST(request: Request) {
  try {
    const body = await readJson<{ providerId?: string; apiKey?: string | null; baseUrl?: string | null }>(request);
    if (!body.providerId || !isVaultProvider(body.providerId)) return jsonError("Unknown provider id", 400);
    if (body.apiKey && body.apiKey.length > 4096) return jsonError("API key is implausibly long", 400);
    if (body.baseUrl && !/^https?:\/\//i.test(body.baseUrl))
      return jsonError("Base URL must start with http:// or https://", 400);

    await setCredentials(body.providerId, { apiKey: body.apiKey, baseUrl: body.baseUrl });
    const providers = await providerStatuses();
    return NextResponse.json({ ok: true, providers }, { headers: NO_STORE });
  } catch (error) {
    return providerErrorResponse(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const url = new URL(request.url);
    const providerId = url.searchParams.get("providerId");
    if (!providerId || !isVaultProvider(providerId)) return jsonError("Unknown provider id", 400);
    await setCredentials(providerId, { apiKey: null });
    const providers = await providerStatuses();
    return NextResponse.json({ ok: true, providers }, { headers: NO_STORE });
  } catch (error) {
    return providerErrorResponse(error);
  }
}

export async function GET() {
  try {
    const providers = await providerStatuses();
    return NextResponse.json({ ok: true, providers }, { headers: NO_STORE });
  } catch (error) {
    return providerErrorResponse(error);
  }
}
