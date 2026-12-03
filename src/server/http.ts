import { NextResponse } from "next/server";
import { ProviderError } from "./providers";

export const jsonError = (message: string, status = 400, extra?: Record<string, unknown>) =>
  NextResponse.json({ ok: false, error: message, ...extra }, { status });

export const providerErrorResponse = (error: unknown) => {
  if (error instanceof ProviderError) {
    return NextResponse.json(
      {
        ok: false,
        error: error.message,
        status: error.status,
        providerId: error.providerId,
        detail: error.detail,
      },
      { status: error.status >= 400 && error.status < 600 ? error.status : 502 },
    );
  }
  const message = error instanceof Error ? error.message : "Unexpected server error";
  return NextResponse.json({ ok: false, error: message }, { status: 500 });
};

/** Guard against oversized payloads (base64 images) before parsing. */
export const assertBodySize = async (request: Request, maxBytes: number) => {
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > maxBytes) {
    throw new ProviderError("upload", `Request body is larger than ${Math.round(maxBytes / 1e6)} MB.`, 413);
  }
};

export const readJson = async <T>(request: Request): Promise<T> => {
  try {
    return (await request.json()) as T;
  } catch {
    throw new ProviderError("request", "Request body must be valid JSON.", 400);
  }
};

export const NO_STORE = { "cache-control": "no-store" } as const;
