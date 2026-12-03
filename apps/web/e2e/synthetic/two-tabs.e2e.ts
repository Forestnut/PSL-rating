/**
 * The same analysis open in two tabs, in a real browser: real IndexedDB, real `BroadcastChannel`.
 *
 * Before: each tab stored what it held and the tab that saved last won. The other tab's edit was
 * gone, nothing said so, and the tab that had lost went on showing "Saved locally".
 *
 * Now the second save is refused, both versions stay where they are, and the tab that was refused
 * asks which to keep. A tab with nothing unsaved simply follows what the other stored.
 *
 * Two things about the browser these tests run in:
 *  - It reports every tab as visible all the time, so this is the hard case — two windows side by
 *    side. With ordinary tab switching the app has it easier: a tab that is hidden stores at once
 *    and a tab that is shown again compares itself with storage (unit suite, `two-tabs.test.ts`).
 *  - Which tab saves first is a race. One test lets it run and checks what must hold whoever wins;
 *    the others arrange the order by holding one tab's incoming notices back (`controlTabNotices`).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { keepEvidenceOnFailure, openSession, type Session, type Tab } from "../support/context";
import {
  analysisUnavailable,
  controlTabNotices,
  createAnalysis,
  deleteAnalysis,
  dragLandmark,
  history,
  holdTabNotices,
  journalEntries,
  journalKeys,
  landmark,
  openEditor,
  releaseTabNotices,
  saveConflicts,
  saveState,
  settleConflict,
  sleep,
  stageImages,
  storedAnalyses,
  storedAnalysis,
  undo,
  waitForConflict,
  waitForDetection,
  waitForLandmarkAt,
  waitForLandmarks,
  waitForNoConflict,
  waitForPhotographShown,
  waitForSaved,
  waitForSettled,
  withoutTabNotices,
} from "../support/app";

type Point = { x: number; y: number };
const at = (point: Point): Point => ({ x: point.x, y: point.y });

describe("two tabs on one analysis (synthetic render)", () => {
  let session: Session;
  /** Two ordinary tabs. `b` can be made to hear late; nothing else about it differs. */
  let a: Tab;
  let b: Tab;
  let id: string;
  let last: Tab | undefined;

  const shows = async (tab: Tab, landmarkId: string): Promise<Point> => at(await landmark(tab.page, landmarkId));
  const stored = async (landmarkId: string): Promise<Point> =>
    at((await storedAnalysis(a.page, id))!.landmarks.front[landmarkId]);
  const revision = async (): Promise<number | null> => (await storedAnalysis(a.page, id))?.revision ?? null;
  const drag = async (tab: Tab, landmarkId: string, dx: number, dy: number) => {
    last = tab;
    const { before, after } = await dragLandmark(tab.page, landmarkId, dx, dy);
    expect(at(after), "the drag itself must have been applied").not.toEqual(at(before));
    return { before: at(before), after: at(after) };
  };
  const openSecondTab = async (prepare?: (tab: Tab) => Promise<void>): Promise<Tab> => {
    const tab = await session.newTab();
    await prepare?.(tab);
    await openEditor(tab.page, session.baseUrl, id, "front");
    await waitForLandmarks(tab.page, 30);
    await waitForSaved(tab.page);
    return tab;
  };
  /** Tab `b` edits on a version that tab `a` has replaced meanwhile, without having heard of it. */
  const editOnAStaleVersion = async (theirs: [string, number, number], mine: [string, number, number]) => {
    await holdTabNotices(b.page);
    const other = await drag(a, ...theirs);
    await waitForSaved(a.page);
    const own = await drag(b, ...mine);
    const conflict = await waitForConflict(b.page, id);
    return { other, own, conflict };
  };

  beforeAll(async () => {
    session = await openSession();
    a = await session.newTab();
    await stageImages(a.page, session.baseUrl, [session.renders.front.file]);
    id = await createAnalysis(a.page);
    expect(await waitForDetection(a.page, 0)).toBe("ok");
    await waitForLandmarks(a.page, 30);
    await waitForSaved(a.page);
    b = await openSecondTab((tab) => controlTabNotices(tab.page));
  });
  afterAll(() => session?.close());
  keepEvidenceOnFailure(() => last);

  // --------------------------------------------------------------------------- nothing unsaved

  it("a tab with nothing unsaved follows what the other tab stored, without a reload and without writing", async () => {
    const first = await drag(a, "menton", 14, 9);
    await waitForSaved(a.page);
    const afterA = await revision();
    await waitForLandmarkAt(b.page, "menton", first.after); // tab B was not touched
    expect(await saveConflicts(b.page)).toEqual([]);
    expect(await saveState(b.page)).toBe("saved");
    expect(await revision(), "following reads; it must not store anything").toBe(afterA);

    // And the other way round, on top of what it followed.
    const second = await drag(b, "pronasale", 11, 8);
    await waitForSaved(b.page);
    await waitForLandmarkAt(a.page, "pronasale", second.after);
    expect(await stored("menton")).toEqual(first.after);
    expect(await stored("pronasale")).toEqual(second.after);
    expect(await revision()).toBe(afterA! + 1);
    expect([await saveConflicts(a.page), await saveConflicts(b.page)]).toEqual([[], []]);
  });

  it("…and lets go of its undo steps, which are landmark sets of the version it showed before", async () => {
    await drag(b, "glabella", -10, 7);
    await waitForSaved(b.page);
    expect((await history(b.page)).canUndo).toBe(true);

    const theirs = await drag(a, "subnasale", 9, 6);
    await waitForSaved(a.page);
    await waitForLandmarkAt(b.page, "subnasale", theirs.after);
    // Undo in tab B would put back B's earlier set — and with it the subnasale tab A has just moved.
    expect(await history(b.page)).toEqual({ canUndo: false, canRedo: false });
    const before = await revision();
    await undo(b.page);
    await sleep(700); // longer than the quiet period: an edit would have been stored by now
    expect(await shows(b, "subnasale")).toEqual(theirs.after);
    expect(await stored("subnasale")).toEqual(theirs.after);
    expect(await revision()).toBe(before);
    // Steps made after following belong to the version on screen and stay.
    expect((await history(a.page)).canUndo).toBe(true);
  });

  // ------------------------------------------------------------------------------------ the race

  it("both tabs edit at almost the same moment: whoever is first, no edit disappears without a word", async () => {
    const outcomes: string[] = [];
    for (let round = 0; round < 3; round += 1) {
      const sign = round % 2 ? -1 : 1;
      // Neither save is waited for: the second edit is made inside the first one's quiet period.
      const first = await drag(a, "menton", 12 * sign, 7);
      const second = await drag(b, "pronasale", 10, -8 * sign);

      const picture = await vi.waitFor(
        async () => {
          const record = (await storedAnalysis(a.page, id))!.landmarks.front;
          const now = {
            stored: { menton: at(record.menton), pronasale: at(record.pronasale) },
            a: {
              state: await saveState(a.page),
              conflicts: await saveConflicts(a.page),
              menton: await shows(a, "menton"),
              pronasale: await shows(a, "pronasale"),
            },
            b: {
              state: await saveState(b.page),
              conflicts: await saveConflicts(b.page),
              menton: await shows(b, "menton"),
              pronasale: await shows(b, "pronasale"),
            },
          };
          // Settled: nothing is on its way, and a tab that reports no conflict shows what is stored.
          for (const tab of [now.a, now.b]) {
            expect(["saved", "conflict"]).toContain(tab.state);
            if (tab.conflicts.length === 0)
              expect({ menton: tab.menton, pronasale: tab.pronasale }).toEqual(now.stored);
          }
          return now;
        },
        { timeout: 20_000, interval: 200 },
      );

      const refused = [picture.a, picture.b].filter((tab) => tab.conflicts.length > 0);
      expect(refused.length, "one of the two saves must have gone through").toBeLessThanOrEqual(1);
      // Each tab still shows its own edit …
      expect(picture.a.menton, `round ${round + 1}`).toEqual(first.after);
      expect(picture.b.pronasale, `round ${round + 1}`).toEqual(second.after);
      // … and storage holds the edit of every tab that does not say otherwise. With "last save wins"
      // this is where it broke: both tabs said "saved" and one of the two edits was not there.
      expect(picture.stored.menton, `round ${round + 1}`).toEqual(
        picture.a.conflicts.length === 0 ? first.after : first.before,
      );
      expect(picture.stored.pronasale, `round ${round + 1}`).toEqual(
        picture.b.conflicts.length === 0 ? second.after : second.before,
      );

      const loser = picture.a.conflicts.length > 0 ? a : picture.b.conflicts.length > 0 ? b : null;
      outcomes.push(
        loser
          ? `tab ${loser === a ? "A" : "B"} refused (${(loser === a ? picture.a : picture.b).conflicts[0].source})`
          : "second edit made on top of the first",
      );
      if (loser) {
        expect((await settleConflict(loser.page, id, "take-theirs"))?.button).toBe("Drop my change");
        await waitForNoConflict(loser.page);
        await waitForLandmarkAt(loser.page, "menton", picture.stored.menton);
        await waitForLandmarkAt(loser.page, "pronasale", picture.stored.pronasale);
      }
      expect([await waitForSettled(a.page), await waitForSettled(b.page)]).toEqual(["saved", "saved"]);
    }
    console.log(`  two tabs, three rounds of near-simultaneous edits: ${outcomes.join("; ")}`);
  });

  // ---------------------------------------------------------------------- the save that is refused

  let conflictAt: {
    other: { before: Point; after: Point };
    own: { before: Point; after: Point };
    revision: number | null;
  };

  it("a tab that edits on a version the other tab has replaced is refused: nothing is overwritten and it says so", async () => {
    const { other, own, conflict } = await editOnAStaleVersion(["glabella", 9, -6], ["subnasale", -8, 7]);
    conflictAt = { other, own, revision: await revision() };

    expect(conflict).toMatchObject({ kind: "changed", source: "write" });
    expect(conflict.headline).toMatch(/^“.+” was changed in another tab$/);
    expect(conflict.explanation).toContain("is not saved");
    expect(conflict.explanation).toContain("Neither has been overwritten");
    expect(conflict.choices.map((choice) => choice.label)).toEqual([
      "Keep both",
      "Use the other version",
      "Overwrite with mine",
    ]);
    expect(conflict.choices.every((choice) => choice.consequence.length > 20)).toBe(true);
    expect(await saveState(b.page)).toBe("conflict"); // not "Saved locally"

    // Storage: tab A's version, untouched by tab B.
    expect(await stored("glabella")).toEqual(other.after);
    expect(await stored("subnasale")).toEqual(own.before);
    // Tab B: its own edit, still on screen.
    expect(await shows(b, "subnasale")).toEqual(own.after);
    expect(await shows(b, "glabella")).toEqual(other.before);
    // Tab A has nothing to decide.
    expect(await saveConflicts(a.page)).toEqual([]);
    expect(await saveState(a.page)).toBe("saved");
  });

  it("stays refused until somebody chooses: more edits, time, and the late notice change nothing in storage", async () => {
    const more = await drag(b, "menton", 6, 6);
    await sleep(2500); // past the quiet period and the two-second limit of the save queue
    expect(await revision()).toBe(conflictAt.revision);
    expect(await stored("menton")).toEqual(more.before);
    expect(await shows(b, "menton")).toEqual(more.after); // editing goes on, and is kept

    // "Back" at the confirmation is not a decision.
    const asked = await settleConflict(b.page, id, "keep-mine", { confirm: false });
    expect(asked).toEqual({
      question: expect.stringContaining("What the other tab saved cannot be brought back"),
      button: "Overwrite",
    });
    expect(await revision()).toBe(conflictAt.revision);

    // The notice tab B had not heard arrives now: still one notice about the same thing.
    expect(await releaseTabNotices(b.page)).toBeGreaterThan(0);
    await sleep(500);
    const shown = await saveConflicts(b.page);
    expect(shown.map((conflict) => [conflict.id, conflict.kind, conflict.source])).toEqual([[id, "changed", "write"]]);
    expect(shown[0].choices).toHaveLength(3); // the row is back to its choices
    expect(await revision()).toBe(conflictAt.revision);
  });

  it("the refused change survives a reload of its tab and is offered again", async () => {
    const mine = { subnasale: await shows(b, "subnasale"), menton: await shows(b, "menton") };
    await b.page.reload({ waitUntil: "domcontentloaded" });
    const conflict = await waitForConflict(b.page, id);
    expect(conflict).toMatchObject({ kind: "changed", source: "recovery" });
    expect(conflict.headline).toMatch(/^An unsaved change to “.+” was found, and the analysis has been changed since$/);
    expect(conflict.choices.map((choice) => choice.choice)).toEqual(["keep-both", "take-theirs", "keep-mine"]);
    // The editor shows the change that is waiting, not the stored version it stands against.
    await waitForLandmarkAt(b.page, "subnasale", mine.subnasale);
    await waitForLandmarkAt(b.page, "menton", mine.menton);
    // The only copy that outlives the page: one entry, of this analysis, in the slot of the page that was reloaded.
    const kept = await journalEntries(b.page);
    expect(kept.map((entry) => entry.id)).toEqual([id]);
    expect(kept[0].key).toBe(`facelab.unsaved.v2:${id}~${kept[0].session}`);
    expect(kept[0].landmarks.front.subnasale).toMatchObject(mine.subnasale);
    expect(await revision()).toBe(conflictAt.revision);
    expect(await stored("subnasale")).toEqual(conflictAt.own.before);
  });

  it("“Use the other version” asks once more, then shows what is stored and writes nothing", async () => {
    const asked = await settleConflict(b.page, id, "take-theirs");
    expect(asked).toEqual({ question: expect.stringContaining("is dropped"), button: "Drop my change" });
    await waitForNoConflict(b.page);
    await waitForLandmarkAt(b.page, "subnasale", conflictAt.own.before);
    await waitForLandmarkAt(b.page, "glabella", conflictAt.other.after);
    expect(await waitForSettled(b.page)).toBe("saved");
    expect(await journalKeys(b.page)).toEqual([]);
    expect(await revision()).toBe(conflictAt.revision);

    // The tab goes on from the stored version: its next edit is an ordinary save.
    const next = await drag(b, "subnasale", 5, 5);
    await waitForSaved(b.page);
    expect(await stored("subnasale")).toEqual(next.after);
    await waitForLandmarkAt(a.page, "subnasale", next.after);
    expect(await saveConflicts(b.page)).toEqual([]);
  });

  it("“Overwrite with mine” asks once more, then stores this tab's version — and the other tab follows it", async () => {
    const { other, own } = await editOnAStaleVersion(["menton", -11, 6], ["pronasale", -9, 8]);
    const before = await revision();

    const asked = await settleConflict(b.page, id, "keep-mine");
    expect(asked?.button).toBe("Overwrite");
    await waitForNoConflict(b.page);
    expect(await waitForSettled(b.page)).toBe("saved");

    expect(await revision()).toBe(before! + 1);
    expect(await stored("pronasale")).toEqual(own.after);
    expect(await stored("menton"), "what the other tab saved is what was overwritten").toEqual(other.before);
    // Tab A had nothing unsaved, so it shows the version that is stored now.
    await waitForLandmarkAt(a.page, "pronasale", own.after);
    await waitForLandmarkAt(a.page, "menton", other.before);
    expect(await saveConflicts(a.page)).toEqual([]);
    expect(await journalKeys(b.page)).toEqual([]);
    await releaseTabNotices(b.page);
    await sleep(300);
    expect(await saveConflicts(b.page)).toEqual([]); // the late notice is about a version this tab has replaced knowingly
  });

  it("“Keep both” asks nothing: this tab's version becomes a second analysis with its own photograph", async () => {
    const { other, own } = await editOnAStaleVersion(["glabella", -9, 6], ["subnasale", 8, -7]);
    const original = (await storedAnalysis(a.page, id))!;

    expect(await settleConflict(b.page, id, "keep-both")).toBeNull();
    await waitForNoConflict(b.page);
    await b.page.waitForFunction(() => document.body.innerText.includes("Both versions kept"), { timeout: 10_000 });

    const copy = (await storedAnalyses(b.page)).find((analysis) => analysis.id !== id)!;
    expect(copy.name).toBe(`${original.name} (my version)`);
    expect(at(copy.landmarks.front.subnasale)).toEqual(own.after);
    expect(at(copy.landmarks.front.glabella)).toEqual(other.before);
    // Its own stored photograph: deleting either analysis must not take the other's picture with it.
    expect(copy.images).toHaveLength(1);
    expect(copy.images[0].blobStored).toBe(true);
    expect(copy.images[0].blobId).not.toBe(original.images[0].blobId);

    // The original is exactly what tab A stored, and it is what this tab shows now.
    const after = (await storedAnalysis(b.page, id))!;
    expect([after.revision, after.writeId]).toEqual([original.revision, original.writeId]);
    await waitForLandmarkAt(b.page, "subnasale", own.before);
    await waitForLandmarkAt(b.page, "glabella", other.after);
    expect(await waitForSettled(b.page)).toBe("saved");

    // The copy opens like any analysis, photograph included.
    await openEditor(b.page, session.baseUrl, copy.id, "front");
    await waitForPhotographShown(b.page);
    await waitForLandmarkAt(b.page, "subnasale", own.after);
    await openEditor(b.page, session.baseUrl, id, "front");
    await waitForLandmarks(b.page, 30);
    await waitForSaved(b.page);
  });

  it("“Keep both” while the editor is still being used: nothing typed meanwhile is lost", async () => {
    const { own } = await editOnAStaleVersion(["glabella", -9, 6], ["subnasale", 8, -7]);
    await waitForConflict(b.page, id);

    // The decision and an edit at the same moment — the case in which the copy used to be made from
    // the version the notice described, and the edit that came after it disappeared with the reset.
    const settled = settleConflict(b.page, id, "keep-both");
    const during = await drag(b, "menton", 6, -4);
    await settled;
    await waitForNoConflict(b.page);

    const copy = (await storedAnalyses(b.page)).find((analysis) => analysis.id !== id)!;
    expect(copy.name).toMatch(/ \(my version\)$/);
    expect(at(copy.landmarks.front.menton)).toEqual(during.after); // the edit is in the copy
    expect(copy.images[0].blobStored).toBe(true);
    expect(copy.images[0].blobId).not.toBe((await storedAnalysis(b.page, id))!.images[0].blobId);

    // The analysis itself shows what tab A stored, keeps editing normally, and holds no journal entry.
    await waitForLandmarkAt(b.page, "subnasale", own.before);
    expect(await waitForSettled(b.page)).toBe("saved");
    await drag(b, "pogonion", 3, 2);
    await waitForSaved(b.page);
    expect(await journalEntries(b.page)).toEqual([]);
    expect(at((await storedAnalysis(b.page, id))!.landmarks.front.pogonion)).not.toEqual(own.before);
    await openEditor(b.page, session.baseUrl, copy.id, "front");
    await waitForPhotographShown(b.page);
  });

  // --------------------------------------------------------------------- without a channel at all

  it("a browser without BroadcastChannel is stopped at the write just the same", async () => {
    const plain = await openSecondTab((tab) => withoutTabNotices(tab.page));
    try {
      expect(await plain.page.evaluate(() => typeof BroadcastChannel)).toBe("undefined");
      const theirs = await drag(a, "menton", 10, -6);
      await waitForSaved(a.page);
      const mine = await drag(plain, "pronasale", 9, 7);
      const conflict = await waitForConflict(plain.page, id);
      expect(conflict).toMatchObject({ kind: "changed", source: "write" });
      expect(await stored("menton")).toEqual(theirs.after);
      expect(await stored("pronasale")).toEqual(mine.before);

      await settleConflict(plain.page, id, "take-theirs");
      await waitForNoConflict(plain.page);
      await waitForLandmarkAt(plain.page, "menton", theirs.after);
      expect(await waitForSettled(plain.page)).toBe("saved");
    } finally {
      await plain.page.close();
    }
  });

  // ----------------------------------------------------------------------------------- deleted

  it("deleted in the other tab: an idle tab says so, a tab with an unsaved change does not write it back", async () => {
    const late = await openSecondTab((tab) => controlTabNotices(tab.page));
    await holdTabNotices(late.page);
    await deleteAnalysis(a.page, session.baseUrl, id);
    expect(await storedAnalysis(a.page, id)).toBeNull();

    // Tab B had nothing unsaved: it lets go of the analysis and says why.
    last = b;
    await b.page.waitForSelector('[data-testid="analysis-unavailable"]', { timeout: 30_000 });
    expect(await analysisUnavailable(b.page)).toContain("This analysis was deleted in another tab.");
    expect(await saveConflicts(b.page)).toEqual([]);

    // The late tab edits without having heard. Its save used to bring the record back, without photographs.
    await drag(late, "menton", 8, 8);
    const conflict = await waitForConflict(late.page, id);
    expect(conflict).toMatchObject({ kind: "deleted", source: "write" });
    expect(conflict.headline).toMatch(/^“.+” was deleted in another tab$/);
    expect(conflict.explanation).toContain("nothing has been written back");
    expect(conflict.choices.map((choice) => choice.label)).toEqual(["Discard my change", "Restore my version"]);
    expect(conflict.choices[1].consequence).toContain("photographs were deleted with it and are not restored");
    expect(await storedAnalysis(a.page, id)).toBeNull();

    const asked = await settleConflict(late.page, id, "take-theirs");
    expect(asked?.button).toBe("Discard");
    await late.page.waitForSelector('[data-testid="analysis-unavailable"]', { timeout: 30_000 });
    expect(await analysisUnavailable(late.page)).toContain("This analysis was deleted in another tab.");
    expect(await saveConflicts(late.page)).toEqual([]);
    expect(await storedAnalysis(a.page, id)).toBeNull();
    await late.page.close();
  });

  it("leaves no journal entry behind once everything is settled", async () => {
    await sleep(500);
    expect(await journalKeys(a.page)).toEqual([]);
  });
});
