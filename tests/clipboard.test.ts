import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText } from "../src/lib/clipboard";

/**
 * Clipboard access is blocked in a lot of real browser contexts (permissions policy, iframes,
 * unfocused documents). These tests pin the contract: `copyText` always resolves, reports failure
 * instead of throwing, and falls back to the legacy path when the async API rejects.
 */
describe("copyText", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("uses the async Clipboard API when it works", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const result = await copyText("endocanthion.l");
    expect(result).toEqual({ ok: true, method: "clipboard" });
    expect(writeText).toHaveBeenCalledWith("endocanthion.l");
  });

  it("resolves with a reason instead of rejecting when clipboard access is blocked", async () => {
    const writeText = vi.fn().mockRejectedValue(new DOMException("Write permission denied.", "NotAllowedError"));
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    // No document in the node environment, so the legacy path is unavailable too.
    const result = await copyText("value");
    expect(result.ok).toBe(false);
    expect(result.method).toBeNull();
    expect(result.error).toContain("NotAllowedError");
    expect(result.error).toContain("unavailable");
  });

  it("falls back to execCommand when the async API is missing", async () => {
    const execCommand = vi.fn().mockReturnValue(true);
    const element = {
      value: "",
      style: {} as Record<string, string>,
      setAttribute: vi.fn(),
      focus: vi.fn(),
      select: vi.fn(),
      setSelectionRange: vi.fn(),
      remove: vi.fn(),
    };
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("document", {
      createElement: () => element,
      body: { appendChild: vi.fn() },
      execCommand,
    });
    const result = await copyText("harmony.thirds.upper");
    expect(result).toEqual({ ok: true, method: "execCommand" });
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(element.value).toBe("harmony.thirds.upper");
  });

  it("reports a failed legacy copy without throwing", async () => {
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("document", {
      createElement: () => ({
        value: "",
        style: {},
        setAttribute: vi.fn(),
        focus: vi.fn(),
        select: vi.fn(),
        setSelectionRange: vi.fn(),
        remove: vi.fn(),
      }),
      body: { appendChild: vi.fn() },
      execCommand: () => false,
    });
    const result = await copyText("x");
    expect(result.ok).toBe(false);
    expect(result.error).toContain("rejected");
  });

  it("survives a navigator whose clipboard getter throws", async () => {
    vi.stubGlobal("navigator", {
      get clipboard(): Clipboard {
        throw new DOMException("Blocked by permissions policy", "SecurityError");
      },
    });
    const result = await copyText("value");
    expect(result.ok).toBe(false);
    expect(result.method).toBeNull();
  });

  it("survives writeText throwing synchronously", async () => {
    const writeText = vi.fn(() => {
      throw new TypeError("Illegal invocation");
    });
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const result = await copyText("value");
    expect(result.ok).toBe(false);
    expect(result.error).toContain("Illegal invocation");
  });

  it("reports a throwing execCommand instead of propagating it", async () => {
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("document", {
      execCommand: () => {
        throw new Error("execCommand is not supported");
      },
      createElement: () => ({
        value: "",
        style: {},
        setAttribute: () => undefined,
        focus: () => undefined,
        select: () => undefined,
        setSelectionRange: () => undefined,
        remove: () => undefined,
      }),
      body: { appendChild: () => undefined },
    });
    const result = await copyText("value");
    expect(result.ok).toBe(false);
    expect(result.method).toBeNull();
    expect(result.error).toContain("execCommand is not supported");
  });
});
