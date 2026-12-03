import { type DynamicModule, Module } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { AiController } from "./ai/ai.controller";
import { PasswordGuard } from "./auth.guard";
import { API_CONFIG, type ApiConfig } from "./config";
import { ApiErrorFilter } from "./errors.filter";
import { HealthController } from "./health.controller";

@Module({})
export class AppModule {
  static forRoot(config: ApiConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, AiController],
      providers: [
        { provide: API_CONFIG, useValue: config },
        { provide: APP_FILTER, useClass: ApiErrorFilter },
        PasswordGuard,
      ],
    };
  }
}
