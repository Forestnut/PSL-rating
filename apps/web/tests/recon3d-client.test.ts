import { describe, expect, it, vi } from "vitest";
import {
  checkRecon3dHealth,
  normalizeRecon3dEndpoint,
  reconstructFace3d,
  resolveRecon3dEndpoint,
} from "../src/lib/recon3dClient";

describe("recon3dClient", () => {
  it("normalizes valid http/https endpoints and rejects invalid ones", () => {
    expect(normalizeRecon3dEndpoint("https://recon.example.com///")).toBe("https://recon.example.com");
    expect(normalizeRecon3dEndpoint("http://localhost:8000/api/")).toBe("http://localhost:8000/api");
    expect(normalizeRecon3dEndpoint("ftp://bad.example.com")).toBeNull();
    expect(normalizeRecon3dEndpoint("not-a-url")).toBeNull();
    expect(normalizeRecon3dEndpoint("")).toBeNull();
    expect(resolveRecon3dEndpoint("https://override.example.com/")).toBe("https://override.example.com");
  });

  it("falls back cleanly when no endpoint is configured", async () => {
    const res = await reconstructFace3d([new Blob(["png"], { type: "image/png" })], { endpoint: "" });
    expect(res.status).toBe("fallback");
    if (res.status === "fallback") {
      expect(res.reason).toBe("not-configured");
    }
  });

  it("falls back cleanly when /health fails or network throws", async () => {
    const unhealthyFetch = vi.fn(async () => new Response("down", { status: 503 }));
    expect(await checkRecon3dHealth({ endpoint: "https://recon.example.com", fetchImpl: unhealthyFetch })).toBe(false);
    const res1 = await reconstructFace3d([new Blob(["png"], { type: "image/png" })], {
      endpoint: "https://recon.example.com",
      fetchImpl: unhealthyFetch,
    });
    expect(res1.status).toBe("fallback");
    if (res1.status === "fallback") expect(res1.reason).toBe("unhealthy");

    const throwingFetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/health")) return new Response("ok", { status: 200 });
      throw new TypeError("Failed to fetch");
    });
    const res2 = await reconstructFace3d([new Blob(["png"], { type: "image/png" })], {
      endpoint: "https://recon.example.com",
      fetchImpl: throwingFetch,
    });
    expect(res2.status).toBe("fallback");
    if (res2.status === "fallback") expect(res2.reason).toBe("network-error");
  });

  it("uploads multipart views and parses binary PLY response with telemetry headers", async () => {
    const payload = new TextEncoder().encode("ply\nformat ascii 1.0\nend_header\n").buffer;
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/health")) return new Response("ok", { status: 200 });
      expect(init?.method).toBe("POST");
      expect(init?.body).toBeInstanceOf(FormData);
      const form = init?.body as FormData;
      expect(form.getAll("views")).toHaveLength(2);
      return new Response(payload, {
        status: 200,
        headers: {
          "content-type": "application/octet-stream",
          "x-recon-engine": "UVFaceFusion",
          "x-recon-time-ms": "4320",
          "x-recon-peak-vram-mb": "9120",
        },
      });
    });

    const views = [new Blob(["a"], { type: "image/png" }), new Blob(["b"], { type: "image/png" })];
    const res = await reconstructFace3d(views, {
      endpoint: "https://recon.example.com",
      fetchImpl: mockFetch,
    });
    expect(res.status).toBe("ok");
    if (res.status === "ok") {
      expect(res.metadata.engine).toBe("UVFaceFusion");
      expect(res.metadata.format).toBe("ply");
      expect(res.metadata.durationMs).toBe(4320);
      expect(res.metadata.peakVramMb).toBe(9120);
      expect(res.buffer.byteLength).toBe(payload.byteLength);
    }
  });
});
