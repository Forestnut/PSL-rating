import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException } from "@nestjs/common";
import type { Response } from "express";
import { ProviderError } from "./ai/providers";

/**
 * Every error leaves the API as `{ ok: false, error, ... }` — the shape the web client
 * (`apps/web/src/ai/client.ts`) has always read.
 */
@Catch()
export class ApiErrorFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    response.setHeader("cache-control", "no-store");
    if (error instanceof ProviderError) {
      response.status(error.status >= 400 && error.status < 600 ? error.status : 502).json({
        ok: false,
        error: error.message,
        status: error.status,
        providerId: error.providerId,
        detail: error.detail,
      });
      return;
    }
    if (error instanceof HttpException) {
      const body = error.getResponse();
      const message =
        typeof body === "string"
          ? body
          : Array.isArray((body as { message?: unknown }).message)
            ? ((body as { message: string[] }).message.join("; ") ?? error.message)
            : ((body as { message?: string }).message ?? error.message);
      const extra = typeof body === "object" && body && "extra" in body ? (body as { extra: object }).extra : {};
      response.status(error.getStatus()).json({ ok: false, error: message, ...extra });
      return;
    }
    const type = (error as { type?: string } | null)?.type;
    if (type === "entity.too.large") {
      response.status(413).json({ ok: false, error: "Request body is too large." });
      return;
    }
    if (type === "entity.parse.failed") {
      response.status(400).json({ ok: false, error: "Request body must be valid JSON." });
      return;
    }
    console.error(error);
    response.status(500).json({ ok: false, error: error instanceof Error ? error.message : "Unexpected server error" });
  }
}
