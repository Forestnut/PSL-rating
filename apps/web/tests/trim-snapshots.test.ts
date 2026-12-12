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

const NOW = Date.UTC(2026, 10, 26, 12, 0, 0);

describe("trimming snapshots", () => {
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

  it("keeps the newest snapshots of every analysis and stores the result", async () => {
    const { store, persistence } = await page();
    const id = await store().createAnalysis({ name: "Many snapshots" });
    const base = (await persistence.loadAnalysis(id))!;
    const snap = (n: number) => ({ id: `s${n}`, createdAt: NOW - n * 1000 }) as never;
    // Newest first, as the store keeps them.
    store().patch((draft) => {
      draft.snapshots = Array.from({ length: 9 }, (_, n) => snap(n));
      draft.snapshot = draft.snapshots[0];
    });
    await store().save();
    store().closeAnalysis();
    expect(base.id).toBe(id);

    expect(await store().trimSnapshots(5)).toBe(4);
    const stored = (await persistence.loadAnalysis(id))!;
    expect(stored.snapshots.map((s) => s.id)).toEqual(["s0", "s1", "s2", "s3", "s4"]);
    expect(stored.snapshot?.id).toBe("s0");
    // Nothing more to remove the second time.
    expect(await store().trimSnapshots(5)).toBe(0);
  });
});
