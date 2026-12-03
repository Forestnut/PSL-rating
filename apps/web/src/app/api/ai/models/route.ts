import { NextResponse } from "next/server";
import { listModels } from "@/server/providers";
import { jsonError, NO_STORE, providerErrorResponse, readJson } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await readJson<{ providerId?: string }>(request);
    if (!body.providerId) return jsonError("providerId is required", 400);
    const result = await listModels(body.providerId);
    return NextResponse.json({ ok: true, ...result }, { headers: NO_STORE });
  } catch (error) {
    return providerErrorResponse(error);
  }
}
