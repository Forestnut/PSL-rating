/**
 * Server configuration, read from the environment (`apps/api/.env` in development).
 */
export interface ApiConfig {
  host: string;
  port: number;
  /** Shared password for every `/api/ai/*` route. Empty means: no password, loopback only. */
  password: string;
  /** Origin of the web app when it is served from another host (enables CORS for that origin only). */
  webOrigin?: string;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1"]);

export const isLoopback = (host: string): boolean => LOOPBACK.has(host);

export const readConfig = (env: NodeJS.ProcessEnv = process.env): ApiConfig => ({
  host: env.FACELAB_API_HOST || "127.0.0.1",
  port: Number(env.FACELAB_API_PORT || env.PORT || 3001),
  password: env.FACELAB_API_PASSWORD ?? "",
  webOrigin: env.FACELAB_WEB_ORIGIN || undefined,
});

/** A server reachable from other machines must have a password. */
export const assertSafeConfig = (config: ApiConfig): void => {
  if (!config.password && !isLoopback(config.host)) {
    throw new Error(
      `FACELAB_API_HOST is ${config.host}, but FACELAB_API_PASSWORD is empty. Set a password before exposing the API, or bind to 127.0.0.1.`,
    );
  }
  if (config.password && config.password.length < 12) {
    throw new Error("FACELAB_API_PASSWORD must be at least 12 characters long.");
  }
};

export const API_CONFIG = Symbol("API_CONFIG");
