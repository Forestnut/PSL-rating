import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module";
import type { ApiConfig } from "./config";

/** Builds the Nest application (shared by `main.ts` and the tests). */
export const createApp = async (config: ApiConfig): Promise<NestExpressApplication> => {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(config), {
    bodyParser: false,
    logger: process.env.VITEST ? false : ["error", "warn", "log"],
  });
  // Photographs travel as base64 in JSON; the routes enforce their own, smaller limits.
  app.useBodyParser("json", { limit: "12mb" });
  app.disable("x-powered-by");
  app.use((_request: unknown, response: { setHeader: (name: string, value: string) => void }, next: () => void) => {
    response.setHeader("cache-control", "no-store");
    next();
  });
  if (config.webOrigin) {
    app.enableCors({ origin: config.webOrigin, allowedHeaders: ["content-type", "authorization"] });
  }
  return app;
};
