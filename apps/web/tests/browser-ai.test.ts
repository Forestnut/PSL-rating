import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BROWSER_KEYS_STORAGE_KEY,
  callChromeBuiltinAI,
  chatDirectBrowser,
  clearBrowserProviderKey,
  getActiveBrowserByokProvider,
  getAiServerBaseUrl,
  isAiServerConfigured,
  listBrowserProviderStatuses,
  maskKeyHint,
  resolveChromeOutputLanguage,
  saveBrowserProviderKey,
  type StorageLike,
} from "../src/ai/browserDirect";

const createMemoryStorage = (): StorageLike & { store: Map<string, string> } => {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => void store.set(key, value),
    removeItem: (key) => void store.delete(key),
  };
};

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("browser-direct AI server detection", () => {
  it("treats static production builds without VITE_FACELAB_API_URL as browser-direct mode", () => {
    expect(isAiServerConfigured({ DEV: false, VITE_FACELAB_API_URL: "" })).toBe(false);
    expect(isAiServerConfigured({ DEV: false, VITE_FACELAB_API_URL: "   " })).toBe(false);
    expect(isAiServerConfigured({ DEV: false })).toBe(false);
    expect(isAiServerConfigured({ DEV: false, VITE_FACELAB_API_URL: "https://api.example.com/" })).toBe(true);
    expect(getAiServerBaseUrl({ VITE_FACELAB_API_URL: "https://api.example.com///" })).toBe("https://api.example.com");
    expect(isAiServerConfigured({ DEV: true })).toBe(true);
  });
});

describe("local browser key vault", () => {
  it("saves, masks, resolves active BYOK provider, and clears entries without touching server", () => {
    const store = createMemoryStorage();
    expect(getActiveBrowserByokProvider(null, store)).toBeNull();
    expect(maskKeyHint("sk-1234567890abcdef")).toBe("sk-…cdef");
    expect(maskKeyHint("short")).toBe("••••");

    const afterSave = saveBrowserProviderKey(
      { providerId: "gemini-free", apiKey: "AIzaSyTestKey1234", model: "gemini-2.5-flash" },
      store,
    );
    expect(store.store.has(BROWSER_KEYS_STORAGE_KEY)).toBe(true);
    const geminiStatus = afterSave.find((p) => p.id === "gemini-free");
    expect(geminiStatus?.hasKey).toBe(true);
    expect(geminiStatus?.configured).toBe(true);
    expect(geminiStatus?.keyHint).toBe("AIz…1234");
    expect(afterSave.find((p) => p.id === "ollama")?.configured).toBe(false);

    const active = getActiveBrowserByokProvider("gemini-free", store);
    expect(active?.providerId).toBe("gemini-free");
    expect(active?.model).toBe("gemini-2.5-flash");
    expect(active?.hasKey).toBe(true);

    const afterClear = clearBrowserProviderKey("gemini-free", store);
    expect(afterClear.find((p) => p.id === "gemini-free")?.hasKey).toBe(false);
    expect(listBrowserProviderStatuses(store).find((p) => p.id === "groq-free")?.configured).toBe(false);
    expect(getActiveBrowserByokProvider(null, store)).toBeNull();
  });
});

describe("Chrome Built-in AI language declaration fix", () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, "window", { value: originalWindow, configurable: true });
    }
  });

  it("maps Polish to supported English output language with fallback flag", () => {
    expect(resolveChromeOutputLanguage("pl")).toEqual({ lang: "en", translatedFallback: true });
    expect(resolveChromeOutputLanguage("en")).toEqual({ lang: "en", translatedFallback: false });
  });

  it("always passes expectedOutputs languages on availability() and create()", async () => {
    const availability = vi.fn().mockResolvedValue("available");
    const prompt = vi.fn().mockResolvedValue("Concise Chrome AI reply");
    const destroy = vi.fn();
    const create = vi.fn().mockResolvedValue({ prompt, destroy });

    Object.defineProperty(globalThis, "window", {
      value: { LanguageModel: { availability, create } },
      configurable: true,
    });

    const result = await callChromeBuiltinAI({
      systemPrompt: "You are FaceLab AI.",
      question: "How balanced are my thirds?",
      locale: "pl",
    });

    expect(availability).toHaveBeenCalledWith({
      expectedOutputs: [{ type: "text", languages: ["en"] }],
    });
    expect(create).toHaveBeenCalledWith({
      expectedOutputs: [{ type: "text", languages: ["en"] }],
      initialPrompts: [{ role: "system", content: "You are FaceLab AI." }],
    });
    expect(result).toEqual({
      text: "Concise Chrome AI reply",
      lang: "en",
      translatedFallback: true,
    });
    expect(destroy).toHaveBeenCalledOnce();
  });
});

describe("direct browser BYOK chat transport", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ["gemini-free", "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", "gemini-2.5-flash"],
    ["groq-free", "https://api.groq.com/openai/v1/chat/completions", "llama-3.3-70b-versatile"],
    ["openrouter-free", "https://openrouter.ai/api/v1/chat/completions", "meta-llama/llama-3.3-70b-instruct:free"],
    ["openai", "https://api.openai.com/v1/chat/completions", "gpt-4o-mini"],
  ])("formats OpenAI-compatible request for %s", async (providerId, expectedUrl, expectedModel) => {
    const store = createMemoryStorage();
    saveBrowserProviderKey({ providerId, apiKey: "test-secret-key", model: expectedModel }, store);

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ choices: [{ message: { content: `ok:${providerId}` } }] }));

    const result = await chatDirectBrowser(
      {
        providerId,
        model: expectedModel,
        grounding: "Summary: balanced",
        messages: [{ role: "user", content: "Hello" }],
      },
      store,
    );

    expect(result.text).toBe(`ok:${providerId}`);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(expectedUrl);
    const headers = init.headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer test-secret-key");
    if (providerId === "openrouter-free") {
      expect(headers["X-Title"]).toBe("FaceLab");
      expect(headers["HTTP-Referer"]).toBeTruthy();
    }
  });

  it("sets anthropic-dangerous-direct-browser-access header for Anthropic", async () => {
    const store = createMemoryStorage();
    saveBrowserProviderKey({ providerId: "anthropic", apiKey: "sk-ant-test", model: "claude-haiku-4-5" }, store);

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ content: [{ type: "text", text: "Claude reply" }] }));

    const result = await chatDirectBrowser(
      {
        providerId: "anthropic",
        grounding: "Summary: balanced",
        messages: [{ role: "user", content: "Hi" }],
      },
      store,
    );

    expect(result.text).toBe("Claude reply");
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    const headers = init.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("sk-ant-test");
    expect(headers["anthropic-version"]).toBe("2023-06-01");
    expect(headers["anthropic-dangerous-direct-browser-access"]).toBe("true");
  });

  it("targets /api/chat with stream:false for local Ollama", async () => {
    const store = createMemoryStorage();
    saveBrowserProviderKey({ providerId: "ollama", baseUrl: "http://127.0.0.1:11434", model: "llama3.2" }, store);

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ message: { content: "Ollama reply" } }));

    const result = await chatDirectBrowser(
      {
        providerId: "ollama",
        grounding: "Summary: balanced",
        messages: [{ role: "user", content: "Hi" }],
      },
      store,
    );

    expect(result.text).toBe("Ollama reply");
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:11434/api/chat");
    const body = JSON.parse(String(init.body)) as { stream: boolean; model: string };
    expect(body.stream).toBe(false);
    expect(body.model).toBe("llama3.2");
  });
});
