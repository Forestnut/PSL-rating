/**
 * The last change survives the page.
 *
 * Before the save queue, an edit followed at once by a reload, a navigation or a closed tab was lost
 * every time: the write waited 450 ms and nothing ran when the page was hidden.
 *
 * Since 2026-11-22 the change does not depend on the page being told that it is going away either:
 * it is copied to the journal when it is made. The second half of this spec ends a page without any
 * event — the renderer process is crashed — and makes the store reject writes.
 *
 * The last part is about whose change a starting tab may take. A journal entry can belong to a tab
 * that is open and is about to store it — or cannot, for the moment. A tab that started beside it
 * used to store the entry itself and announce "Unsaved change restored", about a change nobody had
 * lost. It now leaves the entry to its tab for as long as that tab is there.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keepEvidenceOnFailure, openSession, type Session, type Tab } from "../support/context";
import {
  clickButton,
  createAnalysis,
  dragLandmark,
  journalEntries,
  journalKeys,
  landmark,
  landmarks,
  openEditor,
  saveConflicts,
  saveState,
  sleep,
  stageImages,
  storedAnalysis,
  waitForDetection,
  waitForLandmarks,
  waitForSaved,
} from "../support/app";

const ROUNDS = 3;

describe("autosave (synthetic render)", () => {
  let session: Session;
  let tab: Tab;
  let id: string;

  const reopen = async (target: Tab) => {
    await openEditor(target.page, session.baseUrl, id, "front");
    await waitForLandmarks(target.page, 30);
  };

  beforeAll(async () => {
    session = await openSession();
    tab = await session.newTab();
    await stageImages(tab.page, session.baseUrl, [session.renders.front.file]);
    id = await createAnalysis(tab.page);
    expect(await waitForDetection(tab.page, 0)).toBe("ok");
    await waitForLandmarks(tab.page, 30);
    await waitForSaved(tab.page);
  });
  afterAll(() => session?.close());
  keepEvidenceOnFailure(() => tab);

  it("keeps an edit when the page is reloaded at once", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const { before, after } = await dragLandmark(tab.page, "menton", round % 2 ? -14 : 14, 9);
      expect({ x: after.x, y: after.y }, "the drag itself must have been applied").not.toEqual({
        x: before.x,
        y: before.y,
      });
      await tab.page.reload({ waitUntil: "domcontentloaded" }); // no pause: the quiet period has not passed
      await waitForLandmarks(tab.page, 30);
      const stored = await landmark(tab.page, "menton");
      expect({ x: stored.x, y: stored.y }, `round ${round + 1}`).toEqual({ x: after.x, y: after.y });
    }
  });

  it("keeps an edit when the tab navigates to another address at once", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const { after } = await dragLandmark(tab.page, "pronasale", 11, round % 2 ? -8 : 8);
      await tab.page.goto(`${session.baseUrl}/settings`, { waitUntil: "domcontentloaded" });
      await reopen(tab);
      const stored = await landmark(tab.page, "pronasale");
      expect({ x: stored.x, y: stored.y }, `round ${round + 1}`).toEqual({ x: after.x, y: after.y });
    }
  });

  it("keeps an edit when the tab is closed at once", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const { after } = await dragLandmark(tab.page, "glabella", round % 2 ? -10 : 10, 7);
      await tab.page.close();
      tab = await session.newTab();
      await reopen(tab);
      const stored = await landmark(tab.page, "glabella");
      expect({ x: stored.x, y: stored.y }, `round ${round + 1}`).toEqual({ x: after.x, y: after.y });
    }
  });

  it("leaves no journal entry behind once the store has the change", async () => {
    await sleep(500);
    expect(await journalKeys(tab.page)).toEqual([]);
  });

  it("keeps automatic detection when the page is left right after it", async () => {
    // The first observation of the defect: detection finished, the test navigated on, the landmarks were gone.
    await stageImages(tab.page, session.baseUrl, [session.renders.front.file]);
    const fresh = await createAnalysis(tab.page);
    expect(await waitForDetection(tab.page, 0)).toBe("ok");
    await tab.page.goto(`${session.baseUrl}/settings`, { waitUntil: "domcontentloaded" });
    await openEditor(tab.page, session.baseUrl, fresh, "front");
    await waitForLandmarks(tab.page, 30);
    expect((await landmarks(tab.page)).length).toBeGreaterThanOrEqual(30);
  });

  // ------------------------------------------------------------- a page that is not told anything

  /** From here on every write of an analysis fails in this page, as a full or broken store does — until `acceptWrites`. */
  const rejectWrites = (target: Tab) =>
    target.page.evaluate(() => {
      const held = window as unknown as { __put?: IDBObjectStore["put"] };
      held.__put ??= IDBObjectStore.prototype.put;
      const put = held.__put;
      IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore["put"]>) {
        if (this.name === "analyses") throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
        return put.apply(this, args);
      };
    });
  const acceptWrites = (target: Tab) =>
    target.page.evaluate(() => {
      const held = window as unknown as { __put?: IDBObjectStore["put"] };
      if (held.__put) IDBObjectStore.prototype.put = held.__put;
    });
  const notSaved = (target: Tab) =>
    target.page.waitForFunction(
      () => document.querySelector<HTMLElement>('[data-testid="save-status"]')?.dataset.state === "error",
      { timeout: 30_000 },
    );
  const announcesRestore = (target: Tab) =>
    target.page.evaluate(() => document.body.innerText.includes("Unsaved change restored"));
  /** The locks the browser holds for this origin, by name: a page session holds one while it has a journal entry. */
  const heldLocks = (target: Tab) =>
    target.page.evaluate(async () =>
      ((await navigator.locks.query()).held ?? []).map((lock) => lock.name ?? "").sort(),
    );

  /** A page of the same origin that does not run the app: storage can be read without anything acting on it. */
  const bystander = async (): Promise<Tab> => {
    const witness = await session.newTab();
    await witness.page.goto(`${session.baseUrl}/mediapipe/wasm/vision_wasm_internal.js`, {
      waitUntil: "domcontentloaded",
    });
    return witness;
  };

  it("restores an edit when the renderer crashes right after it: no event, no timer, no write", async () => {
    await reopen(tab);
    await waitForSaved(tab.page);
    expect(await journalKeys(tab.page)).toEqual([]);
    const before = await landmark(tab.page, "subnasale");
    const storedBefore = (await storedAnalysis(tab.page, id))!;

    // The drag, and then nothing but the crash: the protocol session exists beforehand, and the
    // position is not read back from the page — that would be time for the quiet period to pass.
    const protocol = await tab.page.createCDPSession();
    const crashed = new Promise<void>((resolve) => tab.page.once("error", () => resolve()));
    await tab.page.mouse.move(before.screenX, before.screenY);
    await tab.page.mouse.down();
    for (let step = 1; step <= 6; step += 1) {
      await tab.page.mouse.move(before.screenX + (16 * step) / 6, before.screenY + (10 * step) / 6);
      await sleep(16);
    }
    await tab.page.mouse.up();
    const dropped = Date.now();
    void protocol.send("Page.crash").catch(() => undefined); // never answered: the process is gone
    await Promise.race([crashed, sleep(10_000)]);
    const crashedWithin = Date.now() - dropped;

    // What is left, read by a page that does nothing with it.
    const witness = await bystander();
    const stored = (await storedAnalysis(witness.page, id))!;
    expect(
      stored.landmarks.front.subnasale,
      `the store must not have the change for this test to say anything (crash confirmed ${crashedWithin} ms after the drop; the quiet period is 450 ms)`,
    ).toEqual(storedBefore.landmarks.front.subnasale);
    expect(stored.revision).toBe(storedBefore.revision);
    const entries = await journalEntries(witness.page);
    expect(entries.map((entry) => entry.id)).toEqual([id]);
    const journaled = entries[0].landmarks.front.subnasale;
    expect(journaled.source).toBe("adjusted");
    expect(journaled.x - storedBefore.landmarks.front.subnasale.x).toBeGreaterThan(1);
    expect(journaled.y - storedBefore.landmarks.front.subnasale.y).toBeGreaterThan(1);
    console.log(`[autosave] renderer crash confirmed ${crashedWithin} ms after the drop`);

    // The next start of the app finds it.
    await tab.page.close().catch(() => undefined);
    tab = witness;
    await tab.page.goto(`${session.baseUrl}/analysis/${id}/editor?view=front`, { waitUntil: "domcontentloaded" });
    await tab.page.waitForFunction(() => document.body.innerText.includes("Unsaved change restored"), {
      timeout: 30_000,
    });
    await waitForLandmarks(tab.page, 30);
    const shown = await landmark(tab.page, "subnasale");
    expect({ x: shown.x, y: shown.y, source: shown.source }).toEqual(journaled);
    await waitForSaved(tab.page);
    const after = (await storedAnalysis(tab.page, id))!;
    expect(after.landmarks.front.subnasale).toEqual(journaled);
    expect(after.revision).toBe(storedBefore.revision! + 1);
    expect(await journalKeys(tab.page)).toEqual([]);
  });

  it("does not restore it a second time, and the restored change is edited on top of like any other", async () => {
    await tab.page.reload({ waitUntil: "domcontentloaded" });
    await waitForLandmarks(tab.page, 30);
    await sleep(500);
    expect(await tab.page.evaluate(() => document.body.innerText.includes("Unsaved change restored"))).toBe(false);
    const { after } = await dragLandmark(tab.page, "subnasale", -6, 4);
    await waitForSaved(tab.page);
    expect((await storedAnalysis(tab.page, id))!.landmarks.front.subnasale).toMatchObject({ x: after.x, y: after.y });
    expect(await journalKeys(tab.page)).toEqual([]);
  });

  it("holds a change in the journal while the store rejects writes — with the page alive and in front — and stores it at the next start", async () => {
    await waitForSaved(tab.page);
    const storedBefore = (await storedAnalysis(tab.page, id))!;
    await rejectWrites(tab);
    const { after } = await dragLandmark(tab.page, "stomion", 12, 7);
    await notSaved(tab);
    expect(await saveState(tab.page)).toBe("error");

    // Never hidden, never asked to unload — and the copy is there.
    const entries = await journalEntries(tab.page);
    expect(entries.map((entry) => entry.id)).toEqual([id]);
    expect(entries[0].landmarks.front.stomion).toMatchObject({ x: after.x, y: after.y, source: "adjusted" });
    expect((await storedAnalysis(tab.page, id))!.landmarks.front.stomion).toEqual(storedBefore.landmarks.front.stomion);

    // What one copy costs, since every edit pays it: serialising the entry and handing it to localStorage.
    const cost = await tab.page.evaluate(() => {
      const key = Object.keys(localStorage).find((candidate) => candidate.startsWith("facelab.unsaved."))!;
      const text = localStorage.getItem(key)!;
      const entry: unknown = JSON.parse(text);
      const rounds = 200;
      const started = performance.now();
      for (let round = 0; round < rounds; round += 1) localStorage.setItem("facelab.e2e.probe", JSON.stringify(entry));
      const each = (performance.now() - started) / rounds;
      localStorage.removeItem("facelab.e2e.probe");
      return { characters: text.length, each };
    });
    console.log(`[autosave] one journal copy: ${cost.characters} characters, ${cost.each.toFixed(3)} ms (mean of 200)`);
    expect(cost.each, "a copy made on every edit has to stay far below a frame").toBeLessThan(50);

    // The fault goes with the page. The next start stores the change.
    await tab.page.reload({ waitUntil: "domcontentloaded" });
    await waitForLandmarks(tab.page, 30);
    const shown = await landmark(tab.page, "stomion");
    expect({ x: shown.x, y: shown.y }).toEqual({ x: after.x, y: after.y });
    await waitForSaved(tab.page);
    expect((await storedAnalysis(tab.page, id))!.landmarks.front.stomion).toMatchObject({ x: after.x, y: after.y });
    expect(await journalKeys(tab.page)).toEqual([]);
  });

  // ------------------------------------------------------------- whose change a starting tab takes

  describe("a tab that starts beside a tab holding an unsaved change", () => {
    let second: Tab;
    let moved: { x: number; y: number };

    afterAll(() => second?.page.close().catch(() => undefined));

    it("neither stores that change nor says it restored anything: the change is not lost, its tab is there", async () => {
      await reopen(tab);
      await waitForSaved(tab.page);
      expect(await journalKeys(tab.page)).toEqual([]);
      expect(await heldLocks(tab)).toEqual([]); // nothing unsaved, nothing held
      const storedBefore = (await storedAnalysis(tab.page, id))!;

      await rejectWrites(tab);
      moved = (await dragLandmark(tab.page, "pronasale", 9, -6)).after;
      await notSaved(tab);
      const entries = await journalEntries(tab.page);
      expect(entries.map((entry) => entry.id)).toEqual([id]);
      expect(entries[0].landmarks.front.pronasale).toMatchObject({ x: moved.x, y: moved.y });
      expect(entries[0].session).toBeTruthy();
      // How the browser can tell that this page is there: it holds a lock named after its session.
      const lock = `facelab.unsaved-session:${entries[0].session}`;
      expect(await heldLocks(tab)).toEqual([lock]);

      second = await session.newTab();
      await reopen(second);
      // Longer than any wait a start-up makes before it decides whose an entry is (2.5 s without Web Locks).
      await sleep(3_200);
      expect(await announcesRestore(second)).toBe(false);
      expect(await saveConflicts(second.page)).toEqual([]);
      expect(await saveState(second.page)).toBe("saved");
      // It shows what is stored — the other tab's change is not stored — and has written nothing.
      const shown = await landmark(second.page, "pronasale");
      expect({ x: shown.x, y: shown.y }).toEqual({
        x: storedBefore.landmarks.front.pronasale.x,
        y: storedBefore.landmarks.front.pronasale.y,
      });
      const stored = (await storedAnalysis(second.page, id))!;
      expect(stored.revision).toBe(storedBefore.revision);
      expect(stored.landmarks.front.pronasale).toEqual(storedBefore.landmarks.front.pronasale);
      // The entry is where its tab put it, untouched, and the lock is still that tab's alone.
      expect(await journalEntries(second.page)).toEqual(entries);
      expect(await heldLocks(second)).toEqual([lock]);
    });

    it("…the tab that made the change stores it once it can; the other tab follows it like any stored change", async () => {
      const storedBefore = (await storedAnalysis(tab.page, id))!;
      await acceptWrites(tab);
      await clickButton(tab.page, "Save"); // "It is retried with the next change, or press Save."
      await waitForSaved(tab.page);
      const stored = (await storedAnalysis(tab.page, id))!;
      expect(stored.landmarks.front.pronasale).toMatchObject({ x: moved.x, y: moved.y, source: "adjusted" });
      expect(stored.revision).toBe(storedBefore.revision! + 1); // stored once, by its own tab
      expect(await journalKeys(tab.page)).toEqual([]);
      expect(await heldLocks(tab)).toEqual([]); // let go with the entry

      await second.page.waitForFunction(
        (x) =>
          Math.abs(Number(document.querySelector<SVGGElement>('[data-point-id="pronasale"]')?.dataset.x) - x) < 0.01,
        { timeout: 15_000 },
        moved.x,
      );
      expect(await announcesRestore(second)).toBe(false);
      expect(await saveConflicts(second.page)).toEqual([]);
      expect(await announcesRestore(tab)).toBe(false);
    });

    it("…and when the tab is gone with a change it could not store, the next start stores it and says so", async () => {
      const storedBefore = (await storedAnalysis(tab.page, id))!;
      await rejectWrites(tab);
      const { after } = await dragLandmark(tab.page, "pronasale", -7, 11);
      await notSaved(tab);
      const entries = await journalEntries(tab.page);
      expect(entries.map((entry) => entry.id)).toEqual([id]);
      const lock = `facelab.unsaved-session:${entries[0].session}`;

      // The other tab is reloaded while the first is open: a start beside it. Nothing is taken.
      await second.page.reload({ waitUntil: "domcontentloaded" });
      await waitForLandmarks(second.page, 30);
      await sleep(3_200);
      expect(await announcesRestore(second)).toBe(false);
      expect((await storedAnalysis(second.page, id))!.revision).toBe(storedBefore.revision);
      expect(await heldLocks(second)).toEqual([lock]);

      // The first tab is closed: no event reaches the page, and the browser lets go of its lock.
      await tab.page.close();
      tab = second;
      const released = Date.now();
      await tab.page.waitForFunction(async () => ((await navigator.locks.query()).held ?? []).length === 0, {
        timeout: 10_000,
        polling: 50,
      });
      console.log(`[autosave] lock of a closed tab released within ${Date.now() - released} ms`);
      expect(await journalEntries(tab.page)).toEqual(entries); // still there: nothing has started since

      await tab.page.reload({ waitUntil: "domcontentloaded" });
      await tab.page.waitForFunction(() => document.body.innerText.includes("Unsaved change restored"), {
        timeout: 30_000,
      });
      await waitForLandmarks(tab.page, 30);
      const shown = await landmark(tab.page, "pronasale");
      expect({ x: shown.x, y: shown.y }).toEqual({ x: after.x, y: after.y });
      await waitForSaved(tab.page);
      const stored = (await storedAnalysis(tab.page, id))!;
      expect(stored.landmarks.front.pronasale).toMatchObject({ x: after.x, y: after.y, source: "adjusted" });
      expect(stored.revision).toBe(storedBefore.revision! + 1);
      expect(await journalKeys(tab.page)).toEqual([]);
      expect(await saveConflicts(tab.page)).toEqual([]);
    });
  });
});
