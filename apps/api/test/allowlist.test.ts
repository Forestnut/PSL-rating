import { afterEach, describe, expect, it } from "vitest";
import { isAllowedProviderUrl } from "../src/ai/allowlist";

afterEach(() => {
  delete process.env.FACELAB_ALLOWED_PROVIDER_HOSTS;
});

describe("provider host allowlist", () => {
  it("allows the built-in providers and the local machine", () => {
    expect(isAllowedProviderUrl("https://api.openai.com/v1/models")).toBe(true);
    expect(isAllowedProviderUrl("https://api.anthropic.com/v1/messages")).toBe(true);
    expect(isAllowedProviderUrl("https://api.mistral.ai/v1/models")).toBe(true);
    expect(isAllowedProviderUrl("http://127.0.0.1:11434/api/tags")).toBe(true);
    expect(isAllowedProviderUrl("http://localhost:8080/v1")).toBe(true);
  });

  it("refuses anything else, including cloud metadata and credentials in the URL", () => {
    expect(isAllowedProviderUrl("http://169.254.169.254/latest/meta-data")).toBe(false);
    expect(isAllowedProviderUrl("https://evil.example/v1")).toBe(false);
    expect(isAllowedProviderUrl("https://api.openai.com.evil.example/v1")).toBe(false);
    expect(isAllowedProviderUrl("https://user:pass@api.openai.com/v1")).toBe(false);
    expect(isAllowedProviderUrl("file:///etc/passwd")).toBe(false);
    expect(isAllowedProviderUrl("not a url")).toBe(false);
  });

  it("adds hosts from FACELAB_ALLOWED_PROVIDER_HOSTS, with or without a port", () => {
    process.env.FACELAB_ALLOWED_PROVIDER_HOSTS = "gpu-box.local:11434, openrouter.ai";
    expect(isAllowedProviderUrl("http://gpu-box.local:11434/api/tags")).toBe(true);
    expect(isAllowedProviderUrl("http://gpu-box.local:9999/api/tags")).toBe(false);
    expect(isAllowedProviderUrl("https://openrouter.ai/api/v1")).toBe(true);
  });
});
