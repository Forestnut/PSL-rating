# Saving: what is kept, and what is not

**2026-11-26. One list of every known limit of autosave, recovery and saving from several tabs.** Until now they
were spread over `PROJECT_STATE.md` §7, `e2e/README.md`, the follow-ups in `audit.md` and comments in the code. Each
was checked against the code again. Four are written down here for the first time: **L6** (the browser may delete
what is stored), **L10** (only analyses are protected), **L14** (a comment in the code until now) and **L16**
(recovery happens at page start only). L10 and L16 got tests, which hold what happens today:
`tests/save-scope.test.ts` (5) and one in `tests/two-tabs.test.ts`. Nothing in the app was changed for this list.

Where a limit is held by a test, the test is named. "Not examined" means exactly that: nobody looked.

---

## What is protected, in one paragraph

A change to an analysis is copied to `localStorage` before the edit handler returns (the *journal*), written to
IndexedDB after a quiet period of 450 ms — two seconds at the latest — and at once when the page is hidden. A page
that dies without warning (closed, crashed, killed, discarded) leaves the journal copy, and the next page start
stores it. A write goes through only while the stored record is still a state the writing tab's copy was made from;
otherwise nothing is written and the tab asks which version to keep. Guarantees and their tests:
`src/lib/autosave.ts` (header), `tests/autosave.test.ts`, `tests/two-tabs.test.ts`, `tests/presence.test.ts`,
`e2e/synthetic/autosave.e2e.ts`, `e2e/synthetic/two-tabs.e2e.ts`.

**All of that is about analyses.** See L10.

---

## A. A change can still be lost

| # | Limit | When it bites | Held by |
| --- | --- | --- | --- |
| L1 | **The browser or the machine goes down before `localStorage` reaches the disk.** `setItem` hands the value to the browser; the browser writes it out in its own time. No web API closes that window. | A browser crash or a power cut in the moment after an edit. Not a crashed or closed *tab* — that is covered. | stated in `journal.ts` and `autosave.ts`; cannot be tested from a page |
| L2 | **No journal when `localStorage` is blocked or full.** The store write is then issued at once instead of after the quiet period, but there is no second copy: a page that dies before IndexedDB confirms loses that change. | Storage blocked by a browser setting, or the quota used up. | `tests/autosave.test.ts` — "issues the store write at once when the journal cannot take the copy", "never throws when storage is blocked or full" |
| L3 | **A snapshot taken in the last moments before a page died is not restored.** The journal carries an analysis without its snapshot history (a snapshot is about 100 kB, up to 40 are kept). The state the snapshot was taken *of* is restored. | Snapshot, then the page dies before the store write lands. | `tests/autosave.test.ts` — "stores the analysis without its snapshot history…", "applies a journaled change … and keeps the stored snapshot history" |
| L4 | **A photograph whose import was in progress is not restored.** Images live in IndexedDB only and never enter the journal. | The page dies while a photograph is being imported. | `journal.ts` (header) |
| L5 | **A failed store write is not retried on a timer.** The state stays queued, the status shows the error, and the next attempt is the next change, the next *Save*, or the page being hidden. The journal holds the change meanwhile. | The store rejects a write (quota, a broken database) and the person then does nothing. | `tests/autosave.test.ts` — "keeps the state when a write fails, reports the error and writes the newest state on the retry" |
| L6 | **(Partly addressed 2026-12-07: Settings → Privacy & data → "Ask the browser to keep my data" calls `navigator.storage.persist()`; the browser may still refuse.)** **Everything is in one browser profile, and the browser may delete it.** There is no server copy, and FaceLab does not ask for persistent storage (`navigator.storage.persist()` is never called), so what it stores is the browser's "best effort" storage: clearing site data removes it, and a browser may evict it when space runs short or by its own rules. The only copy outside the browser is an export the person makes. | Clearing browsing data; a private window being closed; eviction. Which browsers evict when: **not examined.** | by inspection: the only storage call is `navigator.storage.estimate()` (Settings, `indexeddb.ts`) |

---

## B. Two tabs on the same analysis

| # | Limit | What a person sees | Held by |
| --- | --- | --- | --- |
| L7 | **Detected, not merged.** The second save is refused and the tab offers three choices for the whole analysis: keep mine, take the other, keep both (mine becomes a new analysis with its own copies of the photographs). There is no merge of single landmarks or fields. Since the seventh pass, "keep both" also holds everything edited *while it runs*: the copy is rewritten with the newest queued state and the decision closes only when nothing queued is missing from it (see the "keep both" rows in section B). | The conflict notice; a person has to choose. | `tests/two-tabs.test.ts`, `tests/keep-both.test.ts`, `e2e/synthetic/two-tabs.e2e.ts` |
| L8 | **"Keep mine" for an analysis the other tab deleted brings it back without its photographs.** They were deleted with it. | The analysis is there again; its images are missing. | `src/store/analysis.ts`, `resolveConflict` (comment at the write) |
| L8a | **"Keep both" while the editor is still being used** is no longer a loss (seventh pass): an edit made while the photographs are copied, or while the copy is written, is in the copy as well — the copy is rewritten with the newest queued state, and the analysis is only reset once nothing queued is missing from the copy. What remains: the copy's name is `“<newest name> (my version)”`, i.e. the name at the moment the copy was last written, not the name the notice showed. | The copy carries the last thing typed, whichever moment it was typed in. | `tests/keep-both.test.ts`, `tests/autosave.test.ts` (`dropCurrent`) |
| L8b | **"Keep both" when storage refuses a write while the copy is being made:** the copy that was already stored stays (with the state it could be written with), the newest edit stays queued and on screen, and the question stays open with an error message. Deciding again rewrites that same copy (its id is remembered) rather than leaving a second one. | An error message; the analysis still shows this tab's version; deciding again completes the decision. | `tests/keep-both.test.ts` — "a later write of the copy fails", "a failed write of the copy" |
| L9 | **Taking another tab's version clears the editor's undo and redo steps and the queue of guided placement.** They were made from the version that was on screen before; applying one would put that version back over the other tab's work. | Undo is empty after the tab followed what the other stored. | `editor/page.tsx` (the effect on `replacedFromStorage`); `e2e/synthetic/two-tabs.e2e.ts` |
| L10 | **Only analyses are protected. Settings, scoring profiles and FaceGPT conversations are written as they come — the tab that writes last wins, nobody is asked and nobody is told.** Settings are written as one object: a tab that changes one setting puts every other setting back to what it remembered when it was loaded. None of them has a journal entry (settings are in `localStorage` themselves; a profile or a conversation is one IndexedDB write with no second copy). A tab also goes on showing its own copy of each until it is loaded again. (Saved prompts are only ever created and deleted, so there is nothing to overwrite; the list in another tab is merely old.) | Automatic snapshots switched off in one tab are on again after another tab, opened earlier, changes any other setting. A profile renamed in one tab is overwritten by an older copy saved from another. Two tabs on one conversation: each save replaces the other's messages. | `tests/save-scope.test.ts` (5 tests, new) |
| L11 | **Without `BroadcastChannel` a tab finds out late** — at its next write, or when it becomes visible again. The check at write time still refuses the write; only the notice is later. | The conflict appears at the next edit instead of at once. | `tests/two-tabs.test.ts`, `e2e/synthetic/two-tabs.e2e.ts` (`withoutTabNotices`) |
| L12 | **A tab still running a build from before 2026-11-17 writes unconditionally** and can overwrite. A newer tab then notices and asks. | Only with a tab left open across that update. | `tests/autosave.test.ts` — "notices a write by a build without write ids…" |
| L13 | **While a tab has an unsaved change it holds a Web Lock and listens for `beforeunload`,** so for that time it is kept out of the back/forward cache and is not frozen in the background. Released when the change is stored. | Nothing visible; a cost, not a loss. | `presence.ts` (header), `autosave.ts` (`onPageLeaving`) |
| L14 | **A tab remembers at most 512 of its own unconfirmed states per analysis.** They accumulate only while the store confirms nothing; beyond 512 the oldest are forgotten, and if one of those is what another tab's start-up stored from the journal, this tab's next write is refused as a conflict with its own earlier state. | A conflict notice about one's own change, after a long stretch of editing with a store that does not answer. Not observed. | `src/store/analysis.ts`, `KNOWN_WRITES_LIMIT` |

---

## C. Recovery after a page died

| # | Limit | What a person sees | Held by |
| --- | --- | --- | --- |
| L15 | **Telling a live tab from a dead one rests on Web Locks.** Where the API is missing (plain HTTP from another machine, an old browser) a starting page waits up to 2.5 s for a sign of life, and a living tab whose store keeps failing is then still announced as "restored". | A start-up up to 2.5 s slower; in the second case a notice about a change nobody had lost. The stored data is right either way. | `tests/presence.test.ts`, `tests/two-tabs.test.ts`; `journal.ts` (`OWNER_SETTLE_MS`) |
| L16 | **Recovery runs when a page starts, not while one is open.** A tab that stays open does not pick up what a crashed tab left behind; the change is stored by the next page that is loaded — a new tab or a reload. Until then it exists only in the journal. | After one of two tabs crashes, the other goes on showing the stored state without the crashed tab's last change. | `tests/two-tabs.test.ts` — "today: a tab that stays open does not store what a dead tab left — the next page that starts does" (new) |
| L17 | **Two dead tabs that each left a change to the same analysis:** the newer is applied, the older is kept and offered as a conflict — one decision per page start. | A conflict notice at start-up, and possibly another at the next. | `tests/two-tabs.test.ts`; `hydrate` (comment) |
| L18 | **A journal entry from a build before 2026-11-17 carries no record of where it came from** and is applied by age: the newer `updatedAt` wins. | Only with an entry left behind by such a build. | `tests/autosave.test.ts` — "recovery at start-up", the tests that pass no guard |
| L19 | **Deleting an analysis is final for its journal too:** a journaled change to an analysis that no longer exists is dropped, never written back. | A change made in a tab that died, to an analysis deleted meanwhile in another, is gone. Intended. | `tests/autosave.test.ts` — "never brings a deleted analysis back, guard or not" |

---

## D. What the tests can and cannot say

| # | Limit |
| --- | --- |
| L20 | **Chromium only.** Firefox and Safari have their own IndexedDB, page-lifecycle and storage rules. None was run. |
| L21 | **The test browser reports every tab as visible all the time.** What the app does when a tab is hidden or shown again (store at once; compare with storage) is covered by the unit suite with a made-up page lifecycle, not in a browser. |
| L22 | **In the unit suite a "tab" is the modules loaded twice** over one fake IndexedDB, one `localStorage` and a hand-delivered channel. The browser suite uses real ones, for the cases it has. |
| L23 | **No real phone.** A phone's system commonly ends a background tab without telling it, and `beforeunload` is not delivered there. The journal copy made at the change is what is meant to cover that; it has only been exercised by crashing a desktop renderer (`e2e/synthetic/autosave.e2e.ts`). [`phone-test-checklist.md`](./phone-test-checklist.md) has steps for it (section G, steps G3 to G7). |
| L24 | **A system crash or power cut has not been tried** and cannot be from the harness (L1). |

---

## What changing L10 would take — not proposed, only sized

It is the one limit above that a person can run into in ordinary use without anything failing.

- *Settings.* Read–modify–write of the one changed key instead of writing the remembered object, and a `storage`
  event listener so an open tab follows. No stored format changes. Behaviour changes: a tab's Settings page would
  update under the person's eyes.
- *Profiles, conversations.* Either the conditional write analyses have (a stamp on the record, a conflict notice —
  a change to two stored types), or the lighter "reload before save and warn if it changed". Both are product
  decisions about what a person should be asked.

Neither is started. Both wait for the owner.
