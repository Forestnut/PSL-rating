import { createHash, timingSafeEqual } from "node:crypto";
import { type CanActivate, type ExecutionContext, Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import type { Request } from "express";
import { API_CONFIG, type ApiConfig } from "./config";

const digest = (value: string) => createHash("sha256").update(value).digest();

/**
 * Password check for the AI routes: `Authorization: Bearer <FACELAB_API_PASSWORD>`.
 *
 * Without a configured password the server only listens on the loopback interface (see `assertSafeConfig`),
 * so the guard lets requests through. Comparison is constant-time.
 */
@Injectable()
export class PasswordGuard implements CanActivate {
  constructor(@Inject(API_CONFIG) private readonly config: ApiConfig) {}

  canActivate(context: ExecutionContext): boolean {
    if (!this.config.password) return true;
    const request = context.switchToHttp().getRequest<Request>();
    const header = request.headers.authorization ?? "";
    const supplied = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
    if (supplied && timingSafeEqual(digest(supplied), digest(this.config.password))) return true;
    throw new UnauthorizedException(
      supplied
        ? "Wrong API password. Check it in Settings → AI."
        : "The AI server needs a password. Enter it in Settings → AI.",
    );
  }
}
