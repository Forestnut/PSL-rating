/**
 * Two things the eighth pass made visible instead of silent: the retention window deleting whole
 * analyses at start-up, and `save()` reporting whether the change actually reached storage.
 *
 * Both run the real store over a fake IndexedDB, so the assertions are about behaviour, not about a
 * mock's opinion.
 */
import "fake-indexeddb/auto";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const memoryStorage = () => {
  const data = new Map<string, string>();
  return {
    data,
    get length() {
      return data.size;
    },
    key: (index: number) => [...data.keys()][index] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
  };
};

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 26, 12, 0, 0);

describe("retention and save reporting", () => {
  let storage: ReturnType<typeof memoryStorage>;

  const page = async () => {
    vi.resetModules();
    const [{ useAnalysisStore }, persistence] = await Promise.all([
      import("../src/store/analysis"),
      import("../src/lib/persistence"),
    ]);
    const store = () => useAnalysisStore.getState();
    await store().hydrate();
    return { store, persistence };
  };

  beforeEach(() => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    (globalThis as unknown as { IDBKeyRange: typeof IDBKeyRange }).IDBKeyRange = IDBKeyRange;
    storage = memoryStorage();
    (globalThis as unknown as { localStorage: unknown }).localStorage = storage;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
    delete (globalThis as unknown as { localStorage?: unknown }).localStorage;
  });

  it("names every analysis the retention window removed, so the deletion is not silent", async () => {
    const { store, persistence } = await page();
    const fresh = await store().createAnalysis({ name: "Recent" });
    await store().save();

    // An analysis last touched 40 days ago, written straight to storage: the store must find it at
    // start-up the way it finds any analysis left by an earlier session.
    const old = await persistence.loadAnalysis(fresh);
    const stale = { ...structuredClone(old!), id: "analysis-old", name: "Old one", updatedAt: NOW - 40 * DAY };
    await persistence.saveAnalysis(stale);

    // Turn the retention window on, then load the page again.
    const settings = await import("../src/lib/settings");
    const current = settings.readSettings();
    settings.writeSettings({ ...current, privacy: { ...current.privacy, retentionDays: 30 } });

    const next = await page();
    expect(next.store().pruned).toEqual([{ id: "analysis-old", name: "Old one" }]);
    expect(next.store().library.some((analysis) => analysis.id === "analysis-old")).toBe(false);
    // The recent one is untouched.
    expect(next.store().library.some((analysis) => analysis.id === fresh)).toBe(true);
    // …and the removal is real, not only a filtered list.
    expect(await persistence.loadAnalysis("analysis-old")).toBeFalsy();
  });

  it("says nothing when the window removed nothing", async () => {
    const { store } = await page();
    await store().createAnalysis({ name: "Recent" });
    await store().save();

    const settings = await import("../src/lib/settings");
    const current = settings.readSettings();
    settings.writeSettings({ ...current, privacy: { ...current.privacy, retentionDays: 30 } });

    const next = await page();
    expect(next.store().pruned).toEqual([]);
  });

  it("reports a stored change as stored", async () => {
    const { store } = await page();
    await store().createAnalysis({ name: "Reported" });
    expect(await store().save()).toEqual({ ok: true, reason: "stored", message: null });
  });

  it("does not report success when the write failed", async () => {
    const { store, persistence } = await page();
    await store().createAnalysis({ name: "Will fail" });
    await store().save();

    // Storage refuses every write from here on.
    const spy = vi.spyOn(persistence, "saveAnalysis").mockRejectedValue(new Error("QuotaExceededError"));
    try {
      store().patch((draft) => void (draft.name = "Edited"));
      const outcome = await store().save();
      expect(outcome.ok).toBe(false);
      expect(outcome.reason).toBe("error");
      expect(outcome.message).toMatch(/QuotaExceeded/);
    } finally {
      spy.mockRestore();
    }
    // The change is still queued: a failed save never discards it.
    expect(store().dirty).toBe(true);
  });
});
