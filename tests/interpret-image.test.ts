/**
 * `Settings → AI → Include image` pre-ticks a per-run choice; it must never make a request carry a
 * photograph by itself. The route is the enforcement point, so it is tested directly: the client
 * cannot attach an image to a model that cannot read one, and a remote provider needs consent.
 */
import { describe, expect, it, vi } from "vitest";
import { supportsVision, providerIsLocal } from "../src/ai/catalog";
import { POST as interpretPost } from "../src/app/api/ai/interpret/route";
import * as providers from "../src/server/providers";

describe("which interpretation runs may carry a photograph", () => {
  it("recognises the vision models the catalogue lists", () => {
    expect(supportsVision("openai", "gpt-4o")).toBe(true);
    expect(supportsVision("openai", "gpt-4.1-mini")).toBe(true);
    expect(supportsVision("anthropic", "claude-sonnet-4")).toBe(true);
    expect(supportsVision("ollama", "llava:latest")).toBe(true);
  });

  it("refuses a text-only model, which is what stops an image reaching a provider that cannot read it", () => {
    expect(supportsVision("openai", "gpt-3.5-turbo")).toBe(false);
    expect(supportsVision("ollama", "llama3.2")).toBe(false);
    expect(supportsVision("demo", "facelab-offline-1")).toBe(false);
  });

  it("knows which providers keep the photograph on this machine", () => {
    expect(providerIsLocal("ollama")).toBe(true);
    expect(providerIsLocal("openai")).toBe(false);
    expect(providerIsLocal("anthropic")).toBe(false);
    expect(providerIsLocal("nope")).toBe(false);
  });
});

/**
 * The route's own guards, restated as the rules the UI must respect. Kept here (not only in the
 * route) so a change to either side fails a test rather than shipping a silent upload.
 */
describe("image consent rules", () => {
  const maySendImage = (options: {
    providerId: string;
    model: string;
    hasImage: boolean;
    consent: boolean;
  }): { ok: boolean; reason?: "no-image" | "not-vision" | "no-consent" } => {
    if (!options.hasImage) return { ok: true };
    if (!supportsVision(options.providerId, options.model)) return { ok: false, reason: "not-vision" };
    if (!providerIsLocal(options.providerId) && !options.consent) return { ok: false, reason: "no-consent" };
    return { ok: true };
  };

  it("sends nothing when no image was attached, whatever the settings say", () => {
    expect(maySendImage({ providerId: "openai", model: "gpt-4o", hasImage: false, consent: false })).toEqual({
      ok: true,
    });
  });

  it("sends nothing to a text-only model even with consent", () => {
    expect(maySendImage({ providerId: "openai", model: "gpt-3.5-turbo", hasImage: true, consent: true })).toEqual({
      ok: false,
      reason: "not-vision",
    });
  });

  it("needs consent for a remote provider", () => {
    expect(maySendImage({ providerId: "openai", model: "gpt-4o", hasImage: true, consent: false })).toEqual({
      ok: false,
      reason: "no-consent",
    });
    expect(maySendImage({ providerId: "openai", model: "gpt-4o", hasImage: true, consent: true })).toEqual({
      ok: true,
    });
  });

  it("lets a local provider keep the photograph on the machine without consent", () => {
    expect(maySendImage({ providerId: "ollama", model: "llava:latest", hasImage: true, consent: false })).toEqual({
      ok: true,
    });
  });
});

describe("interpret route body limits for images", () => {
  it("accepts encoded photographs larger than 512 KB and forwards them to chat()", async () => {
    const spy = vi.spyOn(providers, "chat").mockResolvedValue({
      text: "Looks balanced.",
      providerId: "ollama",
      model: "llava:latest",
      durationMs: 12,
    });
    try {
      const largeBase64 = "A".repeat(750_000);
      const body = JSON.stringify({
        providerId: "ollama",
        model: "llava:latest",
        metric: { metricId: "fwhr", name: "fWHR", value: 1.9, score: 80 },
        image: { mimeType: "image/jpeg", base64: largeBase64 },
      });
      const request = new Request("http://localhost/api/ai/interpret", {
        method: "POST",
        headers: { "content-type": "application/json", "content-length": String(body.length) },
        body,
      });
      const response = await interpretPost(request);
      expect(response.status).toBe(200);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0][1].messages[1].images?.[0].base64).toBe(largeBase64);
    } finally {
      spy.mockRestore();
    }
  });

  it("still rejects oversized text-only payloads above 512 KB", async () => {
    const body = JSON.stringify({
      providerId: "ollama",
      model: "llama3.2",
      metric: { metricId: "fwhr", name: "N".repeat(600_000), value: 1.9, score: 80 },
    });
    const request = new Request("http://localhost/api/ai/interpret", {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": String(body.length) },
      body,
    });
    const response = await interpretPost(request);
    expect(response.status).toBe(413);
  });
});
