/**
 * What two tabs can still do to each other — as it is today.
 *
 * The conditional write, the conflict notice and the unsaved-change journal protect **analyses**
 * (`tests/two-tabs.test.ts`, `tests/autosave.test.ts`). Everything else the app stores is written
 * as it comes: settings, scoring profiles, FaceGPT conversations. This file holds what that means,
 * so that `docs/saving-limits.md` states it from evidence and not from reading the code.
 *
 * It asserts present behaviour. Nothing here is a decision; whether any of it should change is the
 * owner's (the document says what each change would take).
 *
 * Two tabs are stood up as in `two-tabs.test.ts`: the modules are loaded twice
 * (`vi.resetModules()`), each copy with its own memory, over one IndexedDB and one `localStorage`.
 */
import "fake-indexeddb/auto";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatRecord } from "../src/lib/persistence";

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

/** A tab: every module loaded afresh, over the shared IndexedDB and `localStorage`. */
const openTab = async () => {
  vi.resetModules();
  const [analysis, settings, persistence, profiles, settingsFile] = await Promise.all([
    import("../src/store/analysis"),
    import("../src/store/settings"),
    import("../src/lib/persistence"),
    import("@facelab/domain/scoring/profiles"),
    import("../src/lib/settings"),
  ]);
  await analysis.useAnalysisStore.getState().hydrate();
  settings.useSettingsStore.getState().hydrate();
  return {
    analyses: () => analysis.useAnalysisStore.getState(),
    settings: () => settings.useSettingsStore.getState(),
    persistence,
    cloneBuiltIn: profiles.cloneBuiltIn,
    builtIn: profiles.BUILT_IN_PROFILES,
    /** What is stored, read past every tab's memory. */
    storedSettings: () => settingsFile.readSettings(),
  };
};

describe("two tabs, as it is today: what the conflict check does not cover", () => {
  beforeEach(() => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    (globalThis as unknown as { IDBKeyRange: typeof IDBKeyRange }).IDBKeyRange = IDBKeyRange;
    (globalThis as unknown as { localStorage: unknown }).localStorage = memoryStorage();
  });

  afterEach(() => {
    delete (globalThis as unknown as { localStorage?: unknown }).localStorage;
  });

  it("settings are written whole: a tab that changes one setting puts back every other setting as it remembers it", async () => {
    const first = await openTab();
    const second = await openTab();
    expect(first.settings().settings.analysis.autoSnapshotOnSave).toBe(true);
    expect(second.settings().settings.analysis.autoSnapshotOnSave).toBe(true);

    // In the first tab: automatic snapshots off.
    first.settings().update((draft) => void (draft.analysis.autoSnapshotOnSave = false));
    expect(first.storedSettings().analysis.autoSnapshotOnSave).toBe(false);

    // In the second tab, which was open before that: another setting.
    const autoDetect = second.settings().settings.analysis.autoDetectOnUpload;
    second.settings().update((draft) => void (draft.analysis.autoDetectOnUpload = !autoDetect));

    // What is stored now: the second tab's change — and automatic snapshots on again.
    const stored = first.storedSettings();
    expect(stored.analysis.autoDetectOnUpload).toBe(!autoDetect);
    expect(stored.analysis.autoSnapshotOnSave).toBe(true);
    // The first tab does not know: it still shows the switch as off.
    expect(first.settings().settings.analysis.autoSnapshotOnSave).toBe(false);
  });

  it("a tab does not see a setting another tab changed until it is loaded again", async () => {
    const first = await openTab();
    const second = await openTab();
    first.settings().update((draft) => void (draft.analysis.autoSnapshotOnSave = false));
    expect(second.settings().settings.analysis.autoSnapshotOnSave).toBe(true);
    // The automatic snapshot rule, though, reads storage each time (`considerAutoSnapshot`), so it follows at once.
    expect(second.storedSettings().analysis.autoSnapshotOnSave).toBe(false);
    const third = await openTab();
    expect(third.settings().settings.analysis.autoSnapshotOnSave).toBe(false);
  });

  it("a scoring profile edited in two tabs: the tab that saves last wins, nobody is asked and nobody is told", async () => {
    const first = await openTab();
    const profile = first.cloneBuiltIn(first.builtIn[0].id, "shared profile");
    await first.analyses().saveProfile(profile);

    const second = await openTab();
    const copyInSecond = second.analyses().profiles.find((candidate) => candidate.id === profile.id);
    expect(copyInSecond?.name).toBe("shared profile");

    await first
      .analyses()
      .saveProfile({ ...profile, name: "renamed in the first tab", updatedAt: profile.updatedAt + 1000 });
    // The second tab saves a copy that is older than what is stored.
    await second
      .analyses()
      .saveProfile({ ...copyInSecond!, name: "renamed in the second tab", updatedAt: profile.updatedAt + 500 });

    const stored = (await first.persistence.listCustomProfiles()).find((candidate) => candidate.id === profile.id);
    expect(stored?.name).toBe("renamed in the second tab");
    expect(stored?.updatedAt).toBe(profile.updatedAt + 500);
    // No conflict was raised in either tab: conflicts exist for analyses only.
    expect(first.analyses().conflicts).toEqual([]);
    expect(second.analyses().conflicts).toEqual([]);
    // And the first tab goes on showing its own version.
    expect(first.analyses().profiles.find((candidate) => candidate.id === profile.id)?.name).toBe(
      "renamed in the first tab",
    );
  });

  it("a conversation stored from two tabs: the later write replaces the earlier one, whichever is newer", async () => {
    const first = await openTab();
    const second = await openTab();
    const chat: ChatRecord = {
      id: "chat-1",
      title: "one conversation",
      createdAt: 1000,
      updatedAt: 1000,
      analysisId: null,
      provider: null,
      model: null,
      messages: [],
    };
    await first.persistence.saveChat(chat);
    await first.persistence.saveChat({
      ...chat,
      updatedAt: 3000,
      messages: [{ id: "m1", role: "user", content: "asked in the first tab", at: 3000 }],
    });
    await second.persistence.saveChat({
      ...chat,
      updatedAt: 2000,
      messages: [{ id: "m2", role: "user", content: "asked in the second tab", at: 2000 }],
    });

    const [stored] = await first.persistence.listChats();
    expect(stored.updatedAt).toBe(2000);
    expect(stored.messages.map((message) => message.content)).toEqual(["asked in the second tab"]);
  });

  it("none of the three leaves a journal entry: there is no second copy of a change to a profile, a conversation or a setting", async () => {
    const first = await openTab();
    const profile = first.cloneBuiltIn(first.builtIn[0].id, "a profile");
    await first.analyses().saveProfile(profile);
    await first.persistence.saveChat({
      id: "chat-2",
      title: "t",
      createdAt: 1,
      updatedAt: 1,
      analysisId: null,
      provider: null,
      model: null,
      messages: [],
    });
    first.settings().update((draft) => void (draft.analysis.autoDetectOnUpload = !draft.analysis.autoDetectOnUpload));
    const storage = (globalThis as unknown as { localStorage: ReturnType<typeof memoryStorage> }).localStorage;
    expect([...storage.data.keys()].filter((key) => key.startsWith("facelab.unsaved."))).toEqual([]);
    // Settings live in `localStorage` themselves, written in the same task as the change.
    expect([...storage.data.keys()]).toContain("facelab.settings.v2");
  });
});
