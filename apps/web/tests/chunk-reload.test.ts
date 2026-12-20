import { beforeEach, describe, expect, it, vi } from "vitest";
import { isChunkLoadError, reloadOnceForNewDeploy } from "@/lib/chunkReload";

const makeWindow = () => {
  const store = new Map<string, string>();
  const reload = vi.fn();
  vi.stubGlobal("window", {
    sessionStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    },
    location: { reload },
  });
  return { reload };
};

describe("chunk reload recovery", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("recognises stale-chunk errors", () => {
    expect(isChunkLoadError(new TypeError("error loading dynamically imported module: /assets/Rate-abc.js"))).toBe(
      true,
    );
    expect(isChunkLoadError(new Error("Failed to fetch dynamically imported module"))).toBe(true);
    expect(isChunkLoadError(new Error("something else"))).toBe(false);
  });

  it("reloads exactly once, then stops (no reload loop)", () => {
    const { reload } = makeWindow();
    expect(reloadOnceForNewDeploy()).toBe(true);
    expect(reloadOnceForNewDeploy()).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
