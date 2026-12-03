import { Controller, Get, Inject } from "@nestjs/common";
import { API_CONFIG, type ApiConfig } from "./config";

/** Unauthenticated: says whether the API is up and whether it wants a password — nothing else. */
@Controller("api")
export class HealthController {
  constructor(@Inject(API_CONFIG) private readonly config: ApiConfig) {}

  @Get("health")
  health() {
    return { ok: true, service: "facelab-api", passwordRequired: !!this.config.password };
  }
}
