import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { createApp } from "../src/app";
import { assertSafeConfig, readConfig } from "../src/config";

const PASSWORD = "correct horse battery";
let app: NestExpressApplication;
let vaultDir: string;

beforeAll(async () => {
  vaultDir = mkdtempSync(path.join(tmpdir(), "facelab-vault-"));
  process.env.FACELAB_VAULT_DIR = vaultDir;
  app = await createApp({ host: "127.0.0.1", port: 0, password: PASSWORD });
  await app.init();
});

afterAll(async () => {
  await app.close();
  delete process.env.FACELAB_VAULT_DIR;
  rmSync(vaultDir, { recursive: true, force: true });
});

describe("password on /api/ai/*", () => {
  it("refuses a request without a password, in the shape the web client reads", async () => {
    const response = await request(app.getHttpServer()).get("/api/ai/providers");
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ ok: false, error: expect.stringMatching(/needs a password/) });
  });

  it("refuses a wrong password", async () => {
    const response = await request(app.getHttpServer())
      .get("/api/ai/providers")
      .set("authorization", "Bearer wrong password!!");
    expect(response.status).toBe(401);
    expect(response.body.error).toMatch(/Wrong API password/);
  });

  it("lets the right password through", async () => {
    const response = await request(app.getHttpServer())
      .get("/api/ai/providers")
      .set("authorization", `Bearer ${PASSWORD}`);
    expect(response.status).toBe(200);
    expect(response.body.ok).toBe(true);
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("guards every AI route, not only the listing", async () => {
    for (const [method, url] of [
      ["post", "/api/ai/chat"],
      ["post", "/api/ai/interpret"],
      ["post", "/api/ai/features"],
      ["post", "/api/ai/keys"],
      ["delete", "/api/ai/keys?providerId=openai"],
      ["post", "/api/ai/models"],
      ["post", "/api/ai/providers"],
    ] as const) {
      const response = await request(app.getHttpServer())[method](url).send({});
      expect(response.status, `${method} ${url}`).toBe(401);
    }
  });

  it("keeps the health check open and says a password is needed", async () => {
    const response = await request(app.getHttpServer()).get("/api/health");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true, service: "facelab-api", passwordRequired: true });
  });

  it("answers malformed JSON with 400, not 500", async () => {
    const response = await request(app.getHttpServer())
      .post("/api/ai/models")
      .set("authorization", `Bearer ${PASSWORD}`)
      .set("content-type", "application/json")
      .send("{not json");
    expect(response.status).toBe(400);
    expect(response.body.ok).toBe(false);
  });
});

describe("saving a provider address", () => {
  const save = (baseUrl: string) =>
    request(app.getHttpServer())
      .post("/api/ai/keys")
      .set("authorization", `Bearer ${PASSWORD}`)
      .send({ providerId: "openai-compatible", baseUrl });

  it("accepts the local machine", async () => {
    const response = await save("http://127.0.0.1:1234/v1");
    expect(response.status).toBe(200);
    expect(response.body.providers.find((p: { id: string }) => p.id === "openai-compatible").baseUrl).toBe(
      "http://127.0.0.1:1234/v1",
    );
  });

  it("refuses a host that is not on the list", async () => {
    const response = await save("http://169.254.169.254/latest");
    expect(response.status).toBe(403);
    expect(response.body.error).toMatch(/not on the server's list/);
  });
});

describe("configuration", () => {
  it("defaults to loopback without a password", () => {
    const config = readConfig({});
    expect(config).toMatchObject({ host: "127.0.0.1", port: 3001, password: "" });
    expect(() => assertSafeConfig(config)).not.toThrow();
  });

  it("refuses to listen on a public interface without a password", () => {
    expect(() => assertSafeConfig(readConfig({ FACELAB_API_HOST: "0.0.0.0" }))).toThrow(/FACELAB_API_PASSWORD/);
    expect(() =>
      assertSafeConfig(readConfig({ FACELAB_API_HOST: "0.0.0.0", FACELAB_API_PASSWORD: "long enough pw" })),
    ).not.toThrow();
  });

  it("refuses a short password", () => {
    expect(() => assertSafeConfig(readConfig({ FACELAB_API_PASSWORD: "short" }))).toThrow(/12 characters/);
  });
});
