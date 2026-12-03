> **Archived 2026-12-02.** This document records the first development passes (November 2026) and is kept for
> history. It is no longer maintained; the current direction is [`docs/roadmap.md`](../roadmap.md) and the map of all
> documents is [`docs/README.md`](../README.md).

# Development log

Concise, factual record of what changed, why, and what was actually verified. Newest entries first.

---

## 2026-11-26 (eighth pass) — the product pass: dead settings, photographs of an existing analysis, and a look that holds together

A pass over the things a person meets while using the app rather than the things the engine computes.
Scoring, detection, the landmark model, the stored record shape and the dependencies are untouched;
nothing merged, no pull request opened.

**What a user sees differently, in one list.** Six settings that wrote a value nothing read now do
something; a measurement can be photographed again without starting a second analysis; a photograph
can be added to an analysis that is missing a view; the interface is readable at WCAG AA in both
themes and has one type scale and one page width; a modal keeps keyboard focus; a phone can switch
analyses and open the shortcut list; destructive actions ask first and a failed save says so.

### 1. Settings that were only writing a value

`Settings → Analysis` and `→ Privacy` offered switches whose value nothing read back. Each is now
wired to the behaviour it names, or was removed:

- **Motion** (`ui.reduceMotion`) — applied to the document as `data-reduce-motion="true"`, which
  shortens every transition and animation at once; the operating system's own reduce-motion setting
  is honoured regardless, so the switch adds to it rather than replacing it.
- **Overlays** (`ui.showOverlays`) — now read by the screens that draw a construction over a
  photograph (`OverlayPreview`, `MetricDetail`), which say when overlays are switched off instead of
  drawing them anyway.
- **Landmark labels** (`ui.showLandmarkLabels`) — the editor's label toggle starts from it.
- **Auto-run detection** (`analysis.autoDetectOnUpload`) — decides whether the editor starts detection
  when an analysis is created: the new-analysis screen already passed `?autodetect=1` and the editor
  used to detect on arrival, so with the setting off the flag is no longer set.
- **Include image** (`ai.includeImageInInterpretation`) — decides the *initial* state of the attach
  switch, and the switch exists only when the chosen provider and model are declared as reading
  images (`canAttachImage`). Attaching is still a separate, explicit act in the AI screen; nothing is
  uploaded as a side effect of the setting.
- **Request timeout** (`ai.requestTimeoutMs`) — passed to the interpretation request and surfaced in
  the failure message when it expires.
- **`ui.density`, `analysis.showConfidence`, and `privacy.storeImages` removed from Settings and `AppSettings`.**
  None of the three had a reader in the UI; keeping a switch for `showConfidence` or unused schema keys would have
  promised behaviour that is not built. They are dropped from `AppSettings`, ignored when found in an older record or
  in an imported backup (`LEGACY_UI_KEYS`, `LEGACY_ANALYSIS_KEYS`, `LEGACY_PRIVACY_KEYS` in `src/lib/settings.ts`),
  and `tests/settings-migration.test.ts` holds both directions. `Analysis.settings.showConfidence` stays on stored
  analysis records so existing analyses and exports remain unchanged.

### 2. Photographs of an analysis that already exists (B11)

A view could only be chosen while an analysis was being created, so a missing profile meant a second
analysis that could never be measured together with the first, and replacing a bad photograph meant
starting over.

- **In place.** The three view cards on the analysis overview now add, replace and remove a
  photograph; the "profile metrics are waiting for a side view" notice carries the button that ends
  it (`src/components/analysis/ImageActions.tsx`).
- **The consequence is the design.** A landmark on a different face silently moves every metric that
  uses it, so a new photograph clears that view's landmark set (with the custom lines drawn on it),
  the measurements that use any of those landmarks, and the interpretations written about them. The
  rule lives once, in `src/lib/imageChange.ts`, and both the confirmation dialog and the store use
  it — so the counts a person agrees to are the counts acted on.
- **Undo restores rather than rebuilds.** The displaced blob is kept until the undo can no longer be
  reached (another image change, or closing the analysis), then deleted. The undo puts back the
  photograph *and* the landmarks and measurements, read from the old blob rather than recomputed.
- **Recovery.** The undo offer lives in memory, so the blobs it holds are listed in `sessionStorage`;
  a start-up in that tab takes back any blob that no stored record points at. A reload cannot leave
  quota occupied for an offer nobody can see.
- **Failure.** The new blob is written before anything in memory changes, and the old one is deleted
  only after the write is stored; a refused write leaves the earlier photograph in place.
- **Tests.** `tests/image-management.test.ts` (10, real store over fake IndexedDB: add, replace,
  remove, undo, closed undo, blob cleanup, refused write, missing blob, one blob under two views,
  reload cleanup) and `tests/image-change.test.ts` (8, the shared rule).
- **Conflict behaviour** is the existing one, unchanged: an edit made here while another tab holds the
  record lands in `conflicts` and waits for a person.

### 3. Contrast to WCAG AA (C3), and the look of the app

- **Contrast.** `--faint` measured 3.56:1 on the canvas (3.40 on a panel) against the 4.5:1 the level
  asks for, and it is the colour of labels, hints and metadata — read, not decorative. It is now
  124 134 148: **5.37 / 5.13 / 4.83** on canvas / panel / raised. `--muted` moved slightly so the three
  text levels stay apart (ink 17.17, muted 7.59, faint 5.37). Every `text-faint/80`, `/70`, `/60`
  (13 places) became solid `text-faint`: alpha on a text colour is what took those under.
- **Disabled.** Controls were dimmed with `opacity-50`/`40` — about 2.6:1, in the state where knowing
  what is unavailable matters most. Each variant now names a disabled colour pair above AA; inputs and
  the switch keep their colour and only lose the pointer.
- **Type scale.** Seventeen ad-hoc `text-[Npx]` sizes (548 uses) became a seven-step scale plus a
  section size and four display sizes, each utility holding the pixel value it replaced. Then a
  correction: `text-xs/sm/lg/xl` already existed before the scale and the scale *redefined* them, so
  the handful that set an element's own size (button labels, callout, panel subtitle, `Stat`'s
  hierarchy, empty states) were put back to what they were.
- **One page frame.** `mx-auto max-w-[1240px]` (and 1000/1180/1100) with three different paddings
  became `Page` with three deliberate widths; fourteen screens use it, including the eight analysis
  sub-pages. The editor keeps its full-height layout on purpose.
- **`tests/contrast.test.ts` (14)** reads the palette out of `globals.css` and fails under AA; it was
  proved by temporarily restoring the old value, where it fails as intended. It also refuses alpha on
  a text colour and `disabled:opacity` on a button, so the two regressions that caused this cannot
  come back unnoticed.

### 4. Keyboard, touch, and actions that go somewhere

- `Modal`, `Sheet` and the mobile drawer now trap Tab, move focus in on open and give it back to the
  element that opened them (`useModalFocus` in `src/components/ui/Overlay.tsx`).
- A phone can switch analyses (the switcher in the drawer) and open the shortcut list (`?`, or
  *Actions → Keyboard shortcuts*), which is generated from the editor's tool list so it cannot list a
  key nothing binds (`tests/shortcuts.test.tsx`).
- The command palette offered destinations only; it now also offers a new analysis, a manual save of
  the open one (reported the same way the editor's button reports it), its report, and the shortcut
  list.

### What was verified, and how

| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npx vitest run` | **970 tests in 44 files, all passing** (40 files / 933 tests before this pass, plus `contrast` 14, `image-management` 10, `image-change` 8, `shortcuts` 5) |
| `npm run build` | compiled successfully |
| Every route served by `next dev` | **all 17 routes** (`/`, `/history`, `/library`, `/profiles`, `/settings`, `/new`, `/compare`, `/facegpt` and the nine analysis screens including the editor) return 200, plus `/nie-ma-takiej-strony` returning the 404 page; no runtime error in the HTML or the server log. Note: `next dev` was restarted once with an empty `.next` after its RSC manifest went stale mid-edit (a bare `__webpack_modules__[moduleId] is not a function` on `/`); the clean build and this sweep are after that restart |
| Clicked through in a browser | **not done.** No Chromium is available in this environment and network access is limited to the package registries, so the browser harness (`e2e/`, 121 cases) could not run. The behaviours above are held by unit tests over the real store, not by a person clicking |

**Not verified, and named so it is not mistaken for done:** the drag-and-drop of image replacement, the
visual result of the type-scale correction at each breakpoint, focus trapping with a screen reader, the
`sessionStorage` cleanup surviving a real reload, and every e2e case.

---

## 2026-11-26 (seventh pass) — stability, data integrity, review before merge

A pass with one reported defect at its centre (a data-loss race in "Keep both"), then an audit of the
critical paths and a regression review. **What a user sees differently:** nothing in the interface
changed, except that a failed backup import of the "Keep both" kind now says why, and an export says
when a change of the last few seconds is not in the file. Scoring, detection, the landmark model,
stored formats and dependencies are untouched. **Nothing was merged and no pull request was opened**
during the pass.

### The reported defect: "Keep both" lost edits made while it ran

Reported from a review of `src/store/analysis.ts`: *"If the user continues editing this analysis while
Keep both awaits image cloning and saving, copy contains only the state captured here. The method later
discards the original analysis's queued edits and replaces the active state with the stored version,
silently losing those newer edits."*

- **Reproduced first, as a test.** `tests/keep-both.test.ts`, first case: two tabs, a conflict, a
  `resolveConflict(id, "keep-both")` started, one `rename` in the same task, then the promise awaited.
  Before the fix the copy was named `edited in tab B (my version)` — the earlier name — the analysis
  showed the stored version, `dirty` was `false` and the journal slot was empty: the later edit existed
  nowhere. The test failed on exactly that assertion.
- **Why it happened.** The copy was built from `saveQueue.unsavedState(id)` at the moment the choice was
  clicked (`mine`), the photographs were cloned (several IndexedDB round trips), the copy was stored, and
  only then was the analysis reset — through `saveQueue.discard(id)`, which drops whatever the queue holds
  at *that* moment, including anything edited after `mine` was read.
- **The fix (`src/store/analysis.ts`, `resolveConflict`).**
  - The copy's content is the newest state the queue holds, re-read after the photographs are cloned and
    again after the copy is written. Anything newer is copied into the same record (same id).
  - The decision is closed only when nothing the queue holds is missing from the copy. Removing that
    state from the queue and showing the stored version happen in **one task, with no `await` between**
    them, so no edit can slip in between and be replaced (`dropCurrent`, new in `src/lib/autosave.ts`).
  - `dropCurrent(id, state)` removes a state only when it *is* the queued one and no write is in flight;
    otherwise it answers `false` and nothing is dropped. When it answers `false` the loop copies the newer
    state (or waits for the write in flight to land) and tries again.
  - A failed write of the copy takes back the blobs it wrote for itself and leaves the question open
    (the change stays queued and journaled). A copy that could not be finished keeps its id in
    `pendingCopies`, so deciding again rewrites that record instead of leaving a second copy.
  - "Use the other version", "Overwrite with mine" and the second half of "Keep both" are unchanged:
    they still drop this tab's change, which is what those words mean and what the confirmation says.
- **Tests** — `tests/keep-both.test.ts` (20 cases; below), six queue tests in `tests/autosave.test.ts`
  for `dropCurrent`, and one browser case in `e2e/synthetic/two-tabs.e2e.ts` (written, **not run** here).

### Integrity audit — what else was found

Each item was found by reading the code and, where possible, held by a test. Classification is the one
asked for: Critical (possible loss or corruption), High, Medium, Low.

1. **Critical — the "Keep both" race above.** Fixed.
2. **High — an export could leave out the last changes without a word.** "Export everything" reads
   storage directly; a change still waiting for its quiet period, or held because a write failed, was not
   in the file and nothing said so. Fixed: `beforeExport` (new store action) writes pending changes first
   and returns the names of the analyses whose newest change could not be written; Settings warns with
   those names. A conflict is not written by the export either (it is another tab's record), so it is
   named in the same warning. Held by three tests.
3. **Medium — orphaned blobs when a copy fails.** `cloneImages` writes the new blobs one by one; if a
   later one threw, the earlier ones stayed behind with nothing referring to them. `createAnalysis`
   (from an analysis), `duplicateAnalysis` and "Keep both" also left the blobs of a copy that could not
   be stored. Fixed: `cloneImages` and `discardClones` take back what a failed copy wrote. Held by one
   test.
4. **Suspect, then checked and sound — a detection run that lands after the page changed view or analysis.**
   The run's result and its quality report are both guarded by `detectionStillApplies` before either is
   written, and the report is written into the image the run was started on (found by its id), not into the
   view on screen. A view switch within one analysis therefore writes the right photograph's figures, and a
   switch of analysis discards the run. No defect.
5. **Examined — a delete-all while another tab has an unsaved change.** `wipeLocalData` waits for its own
   writes and clears the journal after them, and a waiting tab then finds an empty journal. No reachable
   loss was found; nothing was changed.
6. **Low — "Keep mine" on a deleted analysis** (L8) still brings the record back without photographs, and
   the confirmation says so. Unchanged. Not a defect: the person has been told.

What was checked and found sound (beyond items 4 and 5): the import transaction (validated and decoded before a single write,
one readwrite transaction, an explicit abort that leaves nothing half-written, `skip` as the default);
snapshots (frozen copies inside the record, read by History from the library, kept by recovery); the
two-tab follow path (`followOnce`: the read is the only await, and from the answer to the update there is
none); undo/redo (dropped when the open analysis is replaced from storage — `replacedFromStorage`);
the editor's merged detection; `removeAnalysis` waiting for a write in flight before deleting.

### Regression review

No defect was found in these, and none of them was changed: landmark removal through Detect, manual
points kept by a detection run, the editor and measurements, scoring and coverage, import and view roles,
history and snapshots, the responsive layout and touch handling. The suites that hold them all pass
unchanged (`tests/detection-merge.test.ts`, `tests/landmark-removal.test.ts`, `tests/score-*.test.ts`,
`tests/metrics.test.ts`, `tests/touch.test.ts`, `tests/viewport.test.ts`).

### Verification

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` | clean |
| `npx vitest run` | **917 tests / 37 files passed** (891 / 36 at the start of the pass) |
| `npm run build` | compiled successfully |
| `npm run test:e2e` | **not run.** This sandbox has no Chrome/Chromium/Edge, and the harness also needs `face_landmarker.task`, which it downloads from `storage.googleapis.com` — unreachable here. The new browser case compiles and is listed by `vitest list`. |
| Manual browser check | **not done** (no browser in the sandbox) |

Commit: `aca7172` (code, tests, one browser case).

## 2026-11-26 (sixth pass) — validation before review: pose calibration, a phone checklist, three small questions, the decisions on one page

A pass that measures and writes down. **What a user sees differently: one label in Settings.** Nothing was added to
the app's logic — no pose code, no visibility code — and scoring, detection, the landmark model, stored data,
migrations, export, dependencies and configuration are untouched. `git diff 741bdc7..HEAD -- src` is that label and
one comment. No pull request was opened during the pass and nothing was merged; pull request #2 was opened after
it, at the owner's request.

### Pose calibration (`npm run exp:visibility`, second experiment)

- **What was asked:** the yaw the app estimates against the real turn of the head in the harness; pitch and roll
  where the data allow an honest comparison; median, p90 and maximum per range; both directions and the extremes;
  regression tests and a document. Not to tune thresholds after seeing results without saying so; not to take a
  good pose for evidence of visibility; nothing in the app.
- **Order of work, because the order is the point.** `17a5804` — the protocol alone: 372 poses (yaw −90° … +90° in
  steps of 1°; pitch and roll ±30° in steps of 1°; roll ±45°, ±60°, ±90°, 180°; 64 combinations of a turn with pitch
  or roll; the yaw sweep flipped left to right), the six readings, five truths, the ranges (0–15 / 16–35 / 36–55 /
  56°+), the measures, the mirror check, the fitted table and its held-out test, the tolerance for a later run
  (0.5° inside ±55°). `095d405` — the arithmetic, 84 unit tests of it on a made-up detector, and the experiment.
  Only then the first run. The protocol block of the document is byte-identical to `17a5804` and a test holds its
  hash.
- **What the truth is.** The harness knows the rotation it applied. For the yaw readings the truth is the turn
  applied (beside it, the same pose read in the app's angle order). For the angles taken from the matrix it is what
  the detector would report if it followed the applied rotation exactly from its own reading of the frontal
  picture — so for pitch only the *change* is checked: the frontal render carries 10° of pitch and nothing says
  where "pitch 0" of the scan is. For the roll from the eye line it is the line through the two spots of the scan
  that lie under the frontal pupils, followed into every pose. Before anything is measured the run checks that the truth
  describes the picture, and fails if it does not: the rotation of the head in the scene and of the scan as it is
  drawn against the arithmetic (they agree to 10⁻¹⁵; `sceneRotations`, a read-only addition to `render.html` — the
  standard renders are byte-identical after it), no rotation of the camera, the traced pupil spots on the pupils,
  the detector's matrix a rotation. No sign of the truth had to be corrected after the run.
- **Results** — `docs/research/pose-calibration.md`; one rendered scan, 372 pictures, 553 detections, a face in 314; CPU
  delegate, library 0.10.35. Median / p90 / largest absolute error by range:

  | Reading | 0–15° | 16–35° | 36–55° | 56° and more | Reading ÷ turn |
  | --- | --- | --- | --- | --- | --- |
  | yaw from the matrix — what the app stores | 1.1 / 2.9 / 3.3 | 4.8 / 6.0 / 6.8 | 9.5 / 13.3 / 14.8 | 15.1 / 16.8 / 17.9 | 0.83 / 0.83 / 0.79 / 0.74 |
  | yaw from the outer canthi — the design's candidate | 1.2 / 1.9 / 2.3 | 1.5 / 3.4 / 3.5 | 3.2 / 6.1 / 6.6 | 3.7 / 5.6 / 5.9 | 0.94 / 0.93 / 0.93 / 0.94 |
  | `yawFromLandmarks` — the fallback without a stored pose | 16.2 / 18.4 / 19.5 | 17.3 / 18.3 / 19.0 | 16.6 / 19.4 / 21.2 | 11.8 / 14.9 / 16.3 | 2.31 / 1.68 / 1.38 / 1.20 |

  Both directions: the positive side of the matrix yaw reads a median of 1.3° less (largest 5.1°); the mirror check
  puts 0.1° of that on the detector and 1.2° on the head and the light. Extremes: the face is lost after −58°
  (found again at −60°, −61°) and after +63°; flipped, after −65° and +64°. Pitch (change only), by 1–10° / 11–20° /
  21–30° of added pitch: median 1.3° / 3.4° / 4.3°, p90 2.8° / 4.4° / 8.1°, largest 8.4°. Roll on a head that is not
  turned: the eye line (stored by the app) median 0.5°, largest 1.3°; the matrix 0.2° and 0.6°; both within 1° at
  ±45°, ±60°, ±90°; the two count in opposite directions. On a turned head the eye line is tilted without any roll
  (by −9.9° / +7.7° at ±40°, −20.2° / +16.9° at ±60°, with the harness's 10° of pitch) and the reading follows it.
  Roll 180°: a face is found and reads upright. Combined poses: ±20° of pitch or roll move the yaw readings by up to
  7.3° to 11.1°; the largest error of the matrix yaw in the whole protocol is −20.9°.
- **A fitted table** (13 knots, tested on the 107 other turns inside ±60°): residual median 0.4°, p90 1.8°, largest
  4.0° for the matrix; 0.4° / 1.4° / 2.4° for the canthi. With pitch or roll added it is off by up to 18.1° (matrix,
  per side), 10.4° (matrix, symmetric), 9.3° and 9.6° (canthi). **No table and no width was adopted**; the knots are
  data of the experiment and nothing under `src/` reads them.
- **After the first run** — all eleven items are listed in the document under that heading. The first report
  departed from the protocol in three places (reading ÷ truth printed for pitch and roll; the wrong three outermost
  poses; no table for the ends of the pitch and roll sweeps) and was corrected to it. Added, and marked as not in
  the protocol: the edge of detection for the flipped pictures, the names of the pictures without a face, and a
  reading of the app's own limits against the sweeps (the yaw warning appears at a true turn of 14° to 16°, the
  error at 30° to 32°). One thing is done differently from the protocol as written and is said so (the side
  difference as a sum). **No pose, truth, range, measure or tolerance was changed, and no threshold was set from a
  result.**
- **Regression.** `e2e/visibility/pose-calibration.record.json` — the readings of record, with the library version,
  the model's SHA-256, the delegate and the render revision. The experiment fails when a fresh run in that setting
  differs by more than 0.5° inside ±55° of yaw, or finds a face in other pictures there. `tests/pose-calibration.test.ts`
  (125): the arithmetic; the record against the pinned version, model and render revision; `poseFromMatrix` on every
  recorded matrix; every table of the document and every figure of the findings recomputed from the record; the
  protocol's hash. `e2e/synthetic/import-detect.e2e.ts` (+1): the pose the *app* stores for the frontal and the 40°
  picture is the record's, within 0.5° — on the day, to the fourth decimal (yaw −0.8365 / 32.4236, pitch 6.8718 /
  6.3148, roll −0.8267 / −9.3704).
- **Runs.** Five on the CPU (a sixth at the end of the pass, under Verification), identical to the last recorded
  digit: 117.9 s the first time (341 pictures to render),
  63 to 66 s afterwards. One on the GPU delegate (software WebGL): 209 s; differs from the record by up to 1.9° in
  the matrix yaw inside ±55° and loses the face after −60° / +64° — reported, never enforced. Both experiments
  together: 271.9 s; the mesh experiment alone: 208.2 s, its figures identical to the published ones before and
  after.
- **Mutation checks.** Eleven deliberate defects in `e2e/support/pose-calibration.ts`, one at a time: each fails at
  least one unit test. Seven in the committed record and in the document: each fails at least one. (Both were made
  before the record carried the model's checksum; that field has its own assertion and was not mutated.) One in the
  browser check — the canthal yaw compared in place of the matrix yaw: fails, 0.53° against a tolerance of 0.5°.
  Every file was restored afterwards.
- **What it does not show:** anything about visibility; anything about faces in general (one scan — 372 pictures
  along three curves, not 372 faces); the absolute pitch. The design's own text is unchanged; what was measured is
  marked *Measured, 2026-11-26* in `docs/design/landmark-visibility.md` (§4.1–4.3, §12, §13) and in
  `docs/research/mesh-visibility-experiment.md`.

### A phone checklist — written, not run

- `docs/phone-test-checklist.md`, for the owner: A getting in, B selecting and moving, C two-finger zoom, D adding
  and removing, E measurements, F scrolling, G saving / reload / recovery, H upright and on its side; how to serve
  the app to a phone (and what plain HTTP from another machine changes); what to send back. Each step carries what
  the emulated suite asserts about it: ✓, part, or nothing.
- **No step is marked as passed. There is no phone here.**
- While writing it, one look at landscape in the emulation (Chromium, 568 × 320, 667 × 375, 844 × 390, 932 × 430,
  touch; a scratch script, not kept): all 17 views as wide as the screen, nothing beyond the edge, no control under
  finger size. In the editor the photograph's box is 240 to 301 px high and the face 71 to 90 px from the bridge of
  the nose to the chin (91 px at 320 × 568 and 113 px at 390 × 844 upright); with the hint line under the top bar
  the box ends at 324 to 385 px and the bar with the zoom buttons at 373 to 434 px on screens 320 to 430 px high;
  9 px beside the photograph. The landmark-name dialog is 291 px high and fitted; it has no Enter-to-confirm.
  Nothing was changed; the findings are in the checklist and in `PROJECT_STATE.md` §7.

### Three small questions

- **`hiddenInProfile`.** Read at each of the 13 commits of pull request #1 (through the GitHub API; the clone is
  shallow) and searched over this branch: declared in the first commit, read by `mapMeshToLandmarks` since the same
  day, set by no catalogue entry ever. Conclusion in `docs/archive/audit.md`: an unfinished marker; leave it unset; remove
  it with its reader when visibility is decided. The counts behind the conclusion are a test
  (`tests/scoring-decisions.test.ts`): the 30 side metrics read ten midline mesh points, the ear pair and the gonion
  pair; no side metric reads an eye or brow landmark, so the discount the flag sits beside moves no score; 14 paired
  landmarks keep 0.92 under the side role. The rest of the conclusion is read from the code, not tested. The flag
  was set on each gonion in turn and taken off again: six tests of that file fail either way, and with `gonion.l`
  the score of the front-and-profile fixture moves from 8.07 to 8.09 — it is a scoring change, which is why it was
  not made. Changed: the comment on the field.
- **The Settings label.** "Freeze a snapshot each time you save" → "Freeze a snapshot when changes are saved — at
  most one every 10 minutes". Text only; the switch's accessible name is its label and changed with it. A unit test
  ties the words to the interval of the rule; a browser test holds that the switch is on by default and sets and
  clears `analysis.autoSnapshotOnSave` as before. With the switch wired to the setting next to it, that test fails
  and the other 20 of its file pass; with the old words the unit test fails. Looked at once at 320 px and 1280 px:
  three lines and two, nothing cut.
- **Autosave and two tabs.** `docs/saving-limits.md`: 24 limits in four groups (a change can still be lost; two tabs
  on one analysis; recovery after a page died; what the tests can and cannot say), each checked against the code
  and named with its test. Four for the first time — L6 no persistent storage is requested; L10 only analyses are
  protected, and settings are written whole; L14 a tab remembers 512 of its own unconfirmed states; L16 recovery
  runs at page start only. Tests of what happens today: `tests/save-scope.test.ts` (5) and one in
  `tests/two-tabs.test.ts`. A mutant that makes the settings store read storage before writing fails the first of
  them. The test of L16 was not checked that way: its first half says that something does not happen, and the
  defect that would make it fail is a feature nobody has written. Nothing in the app was changed.

### The decisions, on one page

- `docs/decisions-before-release.md`: D2, D5, the "partial" label with the "Low confidence" mark, the first
  snapshot, the direction of visibility handling, MUCT and COFW — options, what each does to a score, to stored
  data and to the screen, and what stays while there is no answer. The figures are those of the fifth pass's
  analyses. The calibration bears on one of them: an angle known to about ±10° in an ordinary photograph can
  suggest where to look and cannot decide what is hidden.
- Not implemented, any of it. COFW was not downloaded. `npm run eval:muct` was not run.

### Verification

- `tsc --noEmit` clean. Unit: **891 tests in 36 files** (758 / 34 before: +125 pose calibration, +5 save scope, +1
  each in two-tabs, first-snapshot and scoring-decisions). Production build green. Browser: **202 tests in 11
  files**, 746 s, against that build (200 before: +1 import-detect, +1 routes). After that run one of the two new
  browser tests lost a fixed half-second pause it did not need (the Settings test); its file was run three more
  times against a fresh build of the same sources: 21 of 21 each time. **Then everything once more on the sources
  as they are committed** — every file under `src/`, `e2e/` and `tests/` as in the commit that carries this entry:
  type check clean, 891 unit tests, a fresh production build, **202 of 202 browser tests in 11 files, 737 s**.
- `npm run exp:visibility`: exit 0, 272 s, both experiments; `npm run exp:visibility --
  e2e/visibility/mesh-visibility.exp.ts`: exit 0, 208 s — the two commands the documents give. Both experiments
  again on the final sources: exit 0, 267 s; the pose readings differ from the record by 0.0000° inside ±55°, and
  the mesh experiment prints the same four rates as before the pass (114 / 1881 and 402 / 10848 vertices, 3 / 187
  and 46 / 1010 landmark readings).
- **Every script of `package.json` against its instructions** — fourteen. Thirteen were described somewhere
  (README's table, `e2e/README.md`, `PROJECT_STATE.md` §10); `test:watch` was not and is in the README's table now.
  No script was added in this pass: the calibration runs under the existing `exp:visibility`, and how to run it
  alone is in three places (`e2e/README.md`, `docs/research/pose-calibration.md` "Reproducing", `PROJECT_STATE.md` §10).
  Run in this pass: `typecheck`, `test`, `exp:visibility` and `postinstall` (through `npm ci`) as scripts; `build`,
  `start` and `test:e2e:run` by the script's own command. Not run in this pass: `dev`, `test:watch`, `test:photos`
  (there are no photographs), `bench:mediapipe` (nothing it compares changed), `eval:muct` (not to be run).
  **One does not run at all, and never has on this branch: `npm run lint`.** It is `next lint`; there is no ESLint
  configuration and ESLint is not installed, so it stops at a set-up question with exit 1; the build skips linting
  (`eslint.ignoreDuringBuilds`). `main` has the same script and the same absence. Not changed — a linter is new
  dependencies and a rule set — and now said in the README's table, `PROJECT_GUIDELINES.md` §15 and
  `PROJECT_STATE.md` §7.
- **Documents.** Brought in line with the code: the counts (README, `e2e/README.md`, roadmap); the roadmap's items
  on pinch zoom, the journal slot of a dead tab and the pose calibration, which were done and still listed as open,
  and on a deleted landmark coming back with *Detect*, which stopped being true in the fourth pass; "a true profile
  is not detected at about ±80–90°" (the face is lost at about 60°); `PROJECT_GUIDELINES.md` §15, which still said
  that phone widths under 390 px are not laid out, that there is no pinch zoom, that a killed tab loses up to the
  quiet period and that accuracy on photographs is unmeasured; and its §11, which now names the one thing an
  experiment may fail on (not reproducing its own record) and the one result file that is committed.
- `git diff 741bdc7..HEAD` on `package.json`, `package-lock.json` and every configuration file: nothing but the
  comment at the top of `e2e/vitest.visibility.config.ts`. On `src/`: the label and one comment. No fixture and no
  golden record changed; the one data file added is the calibration record (211 kB of numbers, no picture).
- **Not verified:** anything on a real phone; landscape beyond the one look above; the GPU delegate on a real GPU;
  the calibration on any head but the one scan, and on no photograph.

---

## 2026-11-22 (fifth pass) — phones, a false "restored" notice, and four decisions prepared

Seven points of the brief. **Implemented:** every view on a phone with touch in the editor; the recovery notice.
**Checked:** the removal model. **Analysed, nothing built:** scoring decisions D2 / D5 / the "partial" label; the
first automatic snapshot; sources of visibility information; MUCT's terms and the COFW plan. No scoring formula,
weight or aggregation changed; no visibility system was started; no dataset was downloaded.

### Every view on a phone

- **Before** (build of `346fcad`; 17 routes × 320 / 360 / 375 / 390 / 430 px, measured as a phone — `isMobile`, so
  a page too wide is zoomed out, which `scrollWidth` alone does not show):

  | Route | 320 | 360 | 375 | 390 | 430 |
  | --- | ---: | ---: | ---: | ---: | ---: |
  | report | 353 | fits | fits | fits | fits |
  | dimorphism | 337 | fits | fits | fits | fits |
  | AI analysis | 394 | 394 | 394 | 394 | fits |
  | compare | 367 | 366 | fits | fits | fits |
  | profiles | 403 | 402 | 391 | 401 | fits |

  The other twelve fitted and were not usable: metric tables scrolled sideways and dropped reference, reliability
  and source; the report printed `0.33999999999999997–0.88`; the analysis name sat in a field 10 px wide; panel
  titles in a column of single words; chart labels under 4 px or cut; the save status hidden below `md`; buttons
  24 px high, selects 28, switches 20, sliders 4; FaceGPT's saved conversations not in the page at all.
- **After:** all 17 routes at all five widths exactly as wide as the screen, zoom 1, coarse pointer matched.
- **How, without hiding anything:** a metric table and Compare are one block per metric below `md`, carrying
  everything the wide table shows; grids get explicit single columns; names wrap instead of being cut; a `coarse:`
  Tailwind variant and `@media (pointer: coarse)` rules give every control 40 px and draw what used to appear on
  hover; charts keep readable text instead of scaling it with the SVG.
- **Editor:** below `lg` the canvas is as tall as the photograph, with its controls and read-out in a bar under it
  and the hint above it. Touch rules in `src/domain/geometry/touch.ts` (pure, 15 unit tests): a tap selects the
  nearest landmark within 22 px; a drag moves the selected landmark, and pans otherwise; a finger drag never snaps;
  two fingers zoom about their midpoint; `pointercancel` commits nothing. The page does not scroll under the canvas.
- **Two defects the tests found.** (1) With "Add point" on a touch screen the click the browser adds after a tap
  went to the name dialog the tap had opened — it closed, or one of its buttons was pressed, depending on where the
  photograph was tapped. Fixed by cancelling `touchend` for touches that begin on the photograph. (2) `shrink-0` on
  the top bar's save status, right for a phone, pushed "New analysis" past the edge between 768 and about 1100 px on
  every analysis page. Not caught by any phone test; caught by the comparison below. Fixed (`md:shrink`).
- **Desktop not redesigned — checked, not assumed.** The build of `346fcad` and the new one were run side by side
  and all 17 routes shot at 768, 1024, 1280 and 1440 px. 36 of 68 screenshots are identical pixel for pixel. The
  others differ where something was unreadable: trend charts and radar labels, the dial's label cut on both sides,
  the reference numbers, the profile description in a one-line field; and below `lg` the editor's photograph takes
  the width (it sat small in a fixed box), Compare's pillar rows have room for their track, FaceGPT shows the
  conversations it used to drop there too.
- **Tests:** `e2e/synthetic/responsive.e2e.ts`, 99 tests — 19 at each phone width (five on what was recorded for the
  17 routes: emulation, fit, controls, text, purpose; five flows and nine editor gestures by finger) and one at each
  of 600, 768, 1024, 1280 px. Checks seen to fail on what they are for: the wider-width test on the build with the
  top-bar defect (768 and 1024 fail, 600 and 1280 pass); `cutPlaceholders` on a squeezed textarea and input.
- **Not verified:** nothing was tried on a real phone. Chromium emulation; no Safari, no on-screen keyboard, no
  landscape.

### A change another tab is about to save

- **Defect:** a tab started while another tab was waiting to save took that tab's journal entry, stored it and
  showed "Unsaved change restored". The data was right; the notice was false.
- **Fix:** `src/lib/persistence/presence.ts` — a Web Lock `facelab.unsaved-session:<session>` held only while a
  session has a journal entry; a pending request counts as alive. `replayJournalAtStartup` sorts entries into
  `restored` (toast), `alreadyStored` (nothing), `openElsewhere` (nothing, left to the living tab), `conflicts` (the
  existing notice), `failed` (kept). It looks twice, 300 ms apart, before taking an entry; without Web Locks it
  waits up to 2.5 s for the slot to be rewritten.
- **The journal does not grow:** 30 page sessions dying in a row leave at most one slot, none after the next start.
- **Verified:** `tests/presence.test.ts` (7), `tests/two-tabs.test.ts` (80), three new browser tests in
  `autosave.e2e.ts` (11). Mutants, counted over the 155 tests of two-tabs and autosave: every entry taken for
  abandoned — 10 fail; no second look — 2; lock never asked for — 6; never released — 2; no waiting without Web
  Locks — 4; conflict judged from the newest entry — 1; a rewritten slot not counted as a sign of life — 1; the
  watch never gives up — 1; a pending request not counted — 1 of the 7 presence tests.
- **Not promised:** a system crash or a power cut. A journal entry is a `localStorage` write the browser may not
  have flushed.

### The removal model, checked

- Ten tests added to `tests/landmark-removal.test.ts` (71): no redo after a new edit; undo across put-back and move;
  300 random histories of 30 steps (undo and redo exact, no earlier state altered, no landmark both placed and
  removed); export / import of every state of a removal, twice round; a backup without `removed`. A mutant `restore`
  that changes its input fails five. **No defect found; no source changed.** The browser side is the committed
  `removal.e2e.ts` (12), green in the full run.

### Scoring decisions — analysis

- `docs/design/scoring-decisions.md`, figures asserted by `tests/scoring-decisions.test.ts` (26) through
  `tests/scoring-variants.ts`: a second aggregation of the inputs the engine reports, shown to reproduce the engine
  in 180 cases before any variant is computed. **The engine is untouched.**
- D2 (PSL, `penalize` 40, fixture): front only 7.66 today, 7.92 if a missing photograph is exempt everywhere, 7.14
  if penalised everywhere; with a side photograph all three are 7.07. A profile without regions is never penalised
  today: Proportion 91.7 under every policy, 72.0 / 56.4 if penalised at 40 / 0.
- D5: the detector's confidence is a table by group and view; a confidence scales weight, never score; equal
  confidence cancels exactly. Five rules for a corrected point; the headline moves by at most 0.51 of 100 across 216
  comparisons, both ways.
- The label: 80.5 % without a side photograph is not "partial"; 96 and 97 of 123 inputs both print "80%"; 122 of 123
  prints "100%". Proposed: counted inputs and what is missing, always; and the two ends of the score.
- By-products: a three-quarter photograph beside a frontal one changes nothing; the "low confidence" mark cannot
  appear; `hiddenInProfile` is set nowhere.

### The first automatic snapshot — analysis

- Root cause in `considerAutoSnapshot`: "has a landmark set", and the "New analysis" page stores an empty one before
  its first save. `tests/first-snapshot.test.ts` (5) reproduces it with the real store and a controlled clock: one
  snapshot without a score at creation, none for the detected state, the first scored one at the first save after
  ten minutes. `docs/design/first-snapshot.md`: four variants, compatibility, sixteen tests.

### Visibility — analysis

- `docs/design/landmark-visibility-sources.md`. Checked for it on 2026-11-22: MediaPipe's selfie multiclass
  segmenter (six classes, Apache-2.0 per its model card, 16.4 MB) is the one extra model with terms as clear as the
  landmarker's; LUVLi and MERL-RAV state no licence on GitHub and sit on AFLW images; the face-parsing models found
  were trained on CelebAMask-HQ (non-commercial). Nothing downloaded, nothing run.

### MUCT and COFW

- The MUCT paragraph of `docs/research/real-photo-evaluation.md` assumed a "personal, non-commercial" tool. Rewritten as
  unresolved, with what follows from that. The run's overlay pictures of eight people are removed (`muct.exp.ts`),
  held by two tests in `tests/dataset-evaluation.test.ts` (22).
- COFW's record on CaltechDATA (DOI 10.22002/D1.20099) names CC-BY 4.0. §6 of the same document says what that
  covers and what it does not, and what would be measured. Not obtained.

### Verification

- `tsc --noEmit` clean. Unit: **758 tests in 34 files**. Production build green. Browser: **200 tests in 11 files**
  against that build, 691 s — responsive 99, routes 20, redetect 12, removal 12, two-tabs 12, autosave 11, scoring
  11, editor 8, import-detect 7, detection-failure 5, third-party 3.
- The first commit of the pass (the recovery notice) was also checked alone in a clean worktree: type check clean,
  its unit tests green.

---

## 2026-11-22 (fourth pass) — detection measured on real photographs, a removed landmark stays removed, a change survives a page that dies without warning

Three topics, in the order of the brief. **The remaining points of the brief (4 to 8) were not started in this
pass**; nothing below touches them.

### Detection against hand-placed landmarks on real photographs

- **Why:** until now every figure about detection came from renders of one head scan, or from comparing two builds
  of the detector with each other. Neither says whether a landmark is where a person would put it.
- **Datasets considered** (contents, annotation, terms as the authors state them, whether obtainable from the
  sandbox): MUCT, 300-W, Menpo 2D, AFLW, AFLW2000-3D, WFLW, COFW, MERL-RAV, COCO-WholeBody — table in
  `docs/research/real-photo-evaluation.md` §1. Only MUCT could be downloaded (GitHub); every other host is unreachable from
  here. COFW is the one with a clearly open licence (CC-BY 4.0) and real occlusion, and is first on the list for a
  machine that can reach it.
- **MUCT:** 3755 photographs of 276 people, 76 hand-placed landmarks, five cameras at once, ten lighting set-ups.
  Terms: "freely available for academic use"; the images must not be reproduced in any public document. Nothing of
  it is in the repository — no image, no coordinate, no per-photograph result. Whether this use falls under
  "academic" is the owner's call; the document says so.
- **Harness:** `e2e/datasets/muct.ts` (format, and which of FaceLab's landmarks corresponds to which MUCT point:
  26 point to point — 12 with the same definition, 14 close — and 8 against a line), `e2e/datasets/evaluation.ts`
  (distances, percentiles, offset and scatter, geometry of the made-up conditions), `e2e/datasets/muct.exp.ts` (the
  run, 20 conditions, the report), `npm run eval:muct`. The detector page moved from `e2e/visibility/` to
  `e2e/support/detector/detect.html` so both experiments share it. What runs is the app's build of MediaPipe with
  the app's options and the app's `mapMeshToLandmarks`, imported.
- **Result** (CPU delegate, 917 s): a face found in 3755 of 3755. Error in percent of the frontal interpupillary
  distance, all 26 landmarks: frontal median 3.6, 90th percentile 9.6; about 21° of yaw: 4.1 / 12.2. Pupils 1.6,
  eye corners 3.3, mouth 2.5, nose 6.0, inner brow ends about 10 (mostly a constant offset — possibly a difference
  of definition), chin 5.1. **All 1420 points the annotators marked as hidden were returned as detected.** The far
  zygion is 14.8 % off the drawn face outline at 21°. Small faces: with pupils 11 px apart the median doubles (7.7);
  a face small in a 1920 × 1080 frame is not found in 9 % of photographs. Covered landmarks are still returned, with
  two to three times the error.
- **Verified:** `tests/dataset-evaluation.test.ts` (20) for the arithmetic and the parser; a cross-check of ten
  photographs through the app itself (`npm run test:photos`) against the harness path — 259 landmark errors, largest
  difference 0.05 px; the mirrored run of all 3755 gives the same pooled error with left and right swapped; the
  mesh-visibility experiment re-run after the detector page moved reports the same four headline figures as before.
- **Not established:** anything beyond about 21° of yaw; real occlusion; photographs taken outside a studio;
  differences by age or skin tone (the dataset records neither); 11 of the 45 detectable landmarks; how much of the
  error is disagreement between annotators (one annotation per point). `docs/research/real-photo-evaluation.md` §4 and §6.

### A landmark a person removed stays removed

- **Defect:** the editor deleted the point and nothing else. To the next *Detect* the landmark was simply missing,
  so the detector put it back. `redetect.e2e.ts` even asserted it ("brings back the one that was removed").
- **Rule** (`src/domain/landmarks/removal.ts`): removing a catalogue landmark writes `LandmarkSet.removed[id] =
  { at, point }` — the point as it was. `mergeDetection` leaves every recorded landmark out and reports them
  (`withheld`); the toast says "N you removed was / were left out". Only a person ends a removal: placing the
  landmark, *Put back* (the point returns exactly as removed, also a corrected one), *Place by hand* (one click on
  the photograph for this landmark only), *Allow detection* (the record is dropped; the next run may fill it), or
  undoing the removal. A custom landmark is deleted with its definition and records nothing.
- The record is a field of the set, optional and additive — no schema version changed. Undo / redo (whole sets),
  saving, the journal, snapshots, duplicates and backups therefore carry it with no code of their own. It changes no
  measurement and no score. A record that is not of the expected shape (a hand-edited backup) is dropped when the
  analysis is read, entry by entry.
- **In the list** a landmark is `placed`, `removed` or `absent` (`data-state`); a removed one has its own card with
  the three actions. Automatic detection on first opening does not run on a view with removals.
- **Tests that changed because they described the defect:** `redetect.e2e.ts` (the removed point now stays away; a
  second removed point, for which detection is allowed again, comes back) and one test of
  `tests/detection-merge.test.ts`, renamed to what it actually sets up — a landmark that is absent with no record,
  which is still filled.
- **Verified:** `tests/landmark-removal.test.ts` (61: every source, the merge, undo / redo, IndexedDB, the journal's
  JSON form, backup export and import, the store's `removeLandmark` / `moveLandmark`, damaged records, scores
  unchanged); `removal.e2e.ts` (12, Chromium, production build): removed → Detect → reload → Detect → leave and
  reopen → Detect; undo and redo, also across a run; a corrected point removed and put back; placed by hand;
  exported, the browser's data deleted, imported — still removed; allowed again → detected again.

### A change survives a page that dies without warning

- **Gap:** the journal copy was made when the page was hidden. A page is not always told that it is going away — a
  crashed or killed renderer, a tab discarded to free memory get no `visibilitychange`, no `pagehide`, no
  `beforeunload`. Whatever had been edited inside the quiet period (450 ms, up to 2 s under continuous editing) or
  while a write was failing was then lost.
- **Now** (`lib/autosave.ts`, guarantee 10): every tracked state is copied to the journal **before `track` returns**.
  The quiet period only delays the IndexedDB write. If the journal refuses the copy (storage blocked or full) the
  store write is issued at once. The page-hide and `beforeunload` handlers stay, to bring the store write forward.
- **One journal slot per analysis and page session** (`facelab.unsaved.v2:<analysis>~<session>`). This became
  necessary with journaling on change: `localStorage` is shared by all tabs, so with one slot per analysis the other
  tab's edit replaced this tab's copy and its confirmed save removed it — three existing two-tab tests failed on
  exactly that. A session writes and clears only its own slot; start-up reads all slots, newest change first, and
  still reads and removes the single-slot entries of earlier builds. Two dead tabs with a change each of the same
  analysis: the newer is restored, the older is kept and offered as a conflict (one shared slot silently kept one).
- **A starting tab can meet the slot of a tab that is alive.** It stores that state under the write id its tab gave
  it; the store registers every journaled state as its tab's own, so that tab's own write is not a conflict, nor is
  its next edit. The start-up notice no longer claims that a page closed.
- **Cost, measured** (headless Chromium, the test machine): one copy is about 13 000 characters and takes 0.24 to
  0.30 ms (mean of 200, two runs). It is made once per committed change — a finished drag, not every pointer move.
- **Before / after:** the same two browser tests against a build that journals only when the page is hidden: the
  journal is empty after the crash and the edit is gone (both fail at that assertion). With the change: restored at
  the next start, stored once, not restored a second time.
- **Verified:** `tests/autosave.test.ts` (75; 10 new for journaling on change — the copy exists before `track`
  returns, an edit during a write, two records, a failed write, a held record, a refused copy, discard — and the
  journal's slots); `tests/two-tabs.test.ts` (61; 17 new — a page that dies inside the quiet period, after a burst
  of edits, with a write on its way, between two of its own writes, after switching between analyses while storage
  fails, with storage still down at the next start, after deleting the analysis, with another tab deleting it,
  deleting all data or importing a backup over it, both tabs dying, a conflict taken over and edited further; and a
  tab that starts while another has a change on its way). `autosave.e2e.ts` (3 new, Chromium): the renderer process is crashed
  (`Page.crash`) about 40 ms after a drag — store unchanged, journal has the drag, the next start restores it; the store
  rejects every write with the page alive and in front — the journal has the change, the next start stores it.
- **Mutation checks** (`tests/two-tabs.test.ts` unless stated): journaling only when hidden — 15 tests fail, and
  2 browser tests; journaled states not registered as the tab's own — 3 fail; a taken-over entry kept beside the
  tab's own slot — 1 fails; one shared slot per analysis — 6 fail.
- **Not promised, and said so in the code:** a browser that crashes, or a machine that loses power, before the
  browser has written to disk what `localStorage.setItem` accepted. No web API closes that window. Also not
  recovered: a snapshot taken in the last moments before the page died (the journal carries the state, not the
  snapshot history), and a photograph being imported when the page died (images are never journaled).
- **Known rough edge:** a tab opened while another tab is inside its quiet period stores that tab's change and
  shows "Unsaved change restored" although nothing was at risk. Harmless for the data (tested); telling a live
  session from a dead one would need the Web Locks API, held only while something is unsaved so as not to keep the
  page out of the back/forward cache. Not built.

---

## 2026-11-12 … 22 (third pass) — MediaPipe pinned, pointer input on the photograph, CPU by default, Detect keeps a person's points, two tabs detected, scoring says what it rests on, mesh-visibility experiment

What was asked for after the second pass: pin MediaPipe to 0.10.35; make the CPU the default delegate and record the
delegate with every run; make *Detect* keep what a person placed; detect two tabs editing one analysis, with race
tests. Then, separately: the part of the scoring proposal that changes what is shown and not what is scored, and a
landmark-visibility experiment that stays inside the harness. Each has its own section below, in the order the work
was done.

### MediaPipe pinned to exactly 0.10.35 (`ba676dc`)

- `package.json` names `"@mediapipe/tasks-vision": "0.10.35"` — a version, not a range; the lockfile's integrity hash
  equals the registry's. `postinstall` runs `scripts/sync-mediapipe.mjs`, which refills the git-ignored
  `public/mediapipe/wasm` (six files; 1.2.2 shipped four). The `.task` model is untouched.
- **Verified:** `tests/dependency-pin.test.ts` (exact version, lockfile, served runtime); `third-party.e2e.ts` saw no
  foreign request during import and detection, for 80 s with a detector loaded, or after leaving the page. The host
  the 1.x usage logger reports to does not occur in the code files of 0.10.35 and occurs once in the 1.2.2 bundle.
  This is evidence for the paths that were exercised, not a proof about every path of a closed binary.

### The photograph takes pointer input again (`15e1422`) — found on the way, not asked for

- The first run of the new *Detect* spec failed 7 of 10 tests: "Place missing" did nothing. The SVG over the
  photograph had been `pointer-events: none` since `9306ba8`, so the add tool, guided placement, panning by the
  background and click-to-deselect were all dead. Markers kept working, which is why dragging had hidden it.
- Fixed in `ImageWithOverlay.tsx` / `EditorCanvas.tsx`: the overlay takes pointer input where a surface handler
  listens (the editor) and nowhere else. Covered by `tests/render.test.tsx`, three new tests in `editor.e2e.ts` and
  the whole of `redetect.e2e.ts`.

### Delegate: CPU unless somebody chose otherwise, and recorded (`b1c4415`)

- Why: for the same image, CPU and software-GPU landmarks differ by a mean of 1.2–3.0 px and up to 8.9 px for yaw
  ≤ 45° on 1024 px renders (19.1 px at −60°); CPU results repeat within 0.01 px (`docs/research/mediapipe-benchmark.md` §4).
  A measuring tool should not give two answers for one photograph depending on the machine.
- `DEFAULT_DELEGATE = "CPU"`. A stored `GPU` counts only together with `detection.delegateChosen`, which is set when
  the delegate is picked in Settings → Detection; a `GPU` left over from the time it was the default therefore reads
  as CPU, and a deliberate GPU choice has to be made once more. With the CPU default nothing falls back to the GPU.
- Every run records `LandmarkSet.detection.delegate` and `.requestedDelegate`; the Quality tab shows them. Sets stored
  earlier say "delegate not recorded". All three fields are optional and additive: no schema version changed.
- The README no longer says the GPU is faster. On real hardware it has not been measured.

### Detect keeps what a person placed (`b1c4415`)

- **Reproduced first** with `toLandmarkSet` as it was: a second *Detect* replaced hand-placed and hand-corrected
  points of the view; only custom landmarks survived.
- **Rule** (`mergeDetection`): a run replaces points whose `source` is `detected` and that are not filed under a
  custom definition. `manual`, `adjusted`, `custom`, `template` — and any source the code does not know — are kept
  exactly: position, confidence, source. Detector points the new run no longer produces are removed. The toast says
  how many points were kept.
- **A result that arrives too late is not written.** Inference takes seconds. If the analysis or the view's image
  changed meanwhile, the result is discarded and a toast says so (`detectionStillApplies`); if only the view on screen
  changed, the result goes to the view it was started on and files no undo step under the other one.
- One undo step restores exactly the set from before the run; redo brings the merged set back.
- **Verified:** `tests/detection-merge.test.ts` (42), `tests/detection-runtime.test.ts` (25),
  `tests/settings-backup.test.ts` (11); `redetect.e2e.ts` (12) in Chromium — corrected, hand-placed and custom points
  keep position and provenance through *Detect*, through a reload and through another *Detect*; a removed detector
  point comes back; the delegate rules above; the two late-result cases. Mutation check: with the two late-result
  guards removed, both of their tests fail.
- **Limits:** a landmark cannot be placed exactly on top of another one's marker (the click selects the marker);
  touch input, real GPUs and other engines are untested.

### Two tabs on one analysis: detected — not merged, and never decided by the app

- **Reproduced first**, in Chromium on the build of `b1c4415`: the same analysis in two tabs, one drag in each within
  the same second, three rounds. Every time both tabs said "Saved locally", storage held tab B's landmark and not tab
  A's, and tab A went on showing an edit that was not stored. After tab A deleted the analysis, an edit in tab B
  wrote the record back — without its photograph, which had been deleted with it.
- **Cause:** each tab stored the whole record it held; nothing compared it with what was stored. The journal had the
  same hole one step later: at start-up an entry was applied when it was *newer by the clock*, also over a record
  another tab had written since.
- **Now a write is conditional.** Every stored write carries an id (`Analysis.writeId`) and a count
  (`Analysis.revision`); id and edit time together name one stored state. A tab remembers the states its copy was made
  from — the record it read, then its own writes. `save(analysis, { expect, writeId })` reads, checks and puts in one
  readwrite transaction and answers `saved` or `conflict` (with the stored record, or `null` when it was deleted).
  Readwrite transactions on one store run one after the other, also across tabs, so two tabs cannot both pass.
  No clock is compared anywhere.
- **A refused change is kept.** It stays in its tab, counts as unsaved, is journaled when the page is hidden, and is
  never retried by the app. A notice under the top bar says what happened and offers: *Keep both* (this tab's version
  becomes a new analysis, "… (my version)", with its own copies of the photographs), *Use the other version*, or
  *Overwrite with mine*. The two that discard a version ask once more and say what will be lost. For an analysis
  deleted in the other tab the choices are *Discard my change* and *Restore my version* — restored without
  photographs, and the notice says so before the click.
- **A tab with nothing unsaved follows.** Tabs tell each other about stored writes over a `BroadcastChannel`
  (`lib/tab-notices.ts`; ids and tokens only, never an analysis). A tab that has nothing to lose shows the stored
  version; a tab with an unsaved change raises the conflict without sending its write at all. The same comparison
  runs whenever a tab becomes visible again. A notice is a hint: it may be late or missing, and the decision is made
  in the write transaction either way.
- **The editor drops its undo steps when it follows.** They are whole landmark sets of the version shown before;
  applying one would silently put that version back over the other tab's work (`replacedFromStorage`).
- **The journal carries the same guard.** An entry holds the states its change expects and the id its tab gave it.
  At start-up: already stored, or the same session stored something later → dropped; the stored record is one of the
  expected states → applied, under the tab's own id, so a tab that is still alive recognises the record as its own;
  anything else → nothing is written, the entry is kept, and the change is offered as a conflict ("An unsaved change
  … was found"). Entries from before this change have no guard and are applied by age as they always were.
- **What it did to the write on page hide.** A conditional write has to read before it puts, and in Chromium a write
  issued while the page is being hidden then does not complete: 0 of 24 landed (the unconditional put landed 23 of
  24). All 24 edits came back through the journal — which is what the journal is for, but every reload would have
  shown "Unsaved change restored". So while something is unsaved the write is issued already at `beforeunload`.
  With that, 8 rounds each: reload — 8 kept, none through the journal; navigation — 8 kept, 1 through the journal;
  closing the tab — 8 kept, all through the journal (closing fires no `beforeunload`). Nothing was lost in any round.
  The listener exists only while something is unsaved; a permanent one keeps a page out of the back/forward cache.
- **Also changed:** a backup import is refused while a change is left that is not stored — an unsettled conflict or a
  failed write — because the import would drop it unasked; a change recovered from the journal is announced to the
  other tabs; start-up installs the page guards before it reads storage.
- **A defect in the save queue found on the way:** after two overlapping writes on page hide, a failed older state
  could be put back over a newer one. The queue now puts a failed state back only if nothing newer was stored or is
  waiting.
- **Storage contract:** `Analysis.revision` and `Analysis.writeId` are optional and additive — no schema version
  changed, records and backups from before read as before, and a record without stamps is still protected (its edit
  time stands in for the id). `AnalysisRepository.save` now returns an outcome and takes `{ expect, writeId }`;
  without `expect` it writes unconditionally, which is right only for a new id. `recover` takes the guard and can
  answer `conflict`.
- **Verified, unit level** (458 tests in 24 files, type check clean): `tests/two-tabs.test.ts` (44) stands two copies
  of the store over one IndexedDB, one `localStorage` and one channel whose notices are delivered when the test says
  so — both tabs saving at the same moment in either order; a notice arriving before, during and after an edit; page
  hide against the other tab's save and the journal at the next start; start-up recovery against a tab that is still
  alive; every choice; deletion; import; records without stamps; a tab running the old build.
  `tests/autosave.test.ts` (63) adds the conditional write, guarded recovery and the queue; `tests/write-stamp.test.ts`
  (8); `tests/save-conflict-notice.test.tsx` (8). Sixteen mutants of the store and the adapter — the write made
  unconditional, the journal applied by age, the check moved outside the transaction, a deleted record written back,
  and twelve more — each fail at least one test.
- **Verified, in Chromium** on the production build: `e2e/synthetic/two-tabs.e2e.ts` (12) — following without a
  reload and without a write; undo steps dropped; three rounds of near-simultaneous edits, asserting what must hold
  whoever wins; a refused save with the notice, the status and storage checked; no retry over time; the reload; all
  three choices; a browser without `BroadcastChannel`; deletion. Whole browser suite: 75 of 75.
  Against a build without the conditional write and without the undo reset, 9 of the 12 fail; against the build of
  `b1c4415` the near-simultaneous test fails.
- **Limits.** Chromium only. The browser used for the suite reports every tab as visible, so "hidden" and "visible
  again" are covered by the unit suite only. In the three rounds of the near-simultaneous test the losing tab was
  stopped by the notice each time, before its write was sent; the check in the write transaction is pinned by the
  tests that hold the notice back, not by that one. Nothing is merged field by field: one whole version wins, and
  *Overwrite with mine* also replaces snapshots the other tab took meanwhile. A tab that still runs a build from
  before this change writes unconditionally and can overwrite; a newer tab then notices and asks. Without
  `BroadcastChannel` a tab finds out at its next write or when it becomes visible again. A crash or a killed tab
  still loses up to the quiet period, as before.

### Scoring: engine 0.5.2 — what a score rests on. No score moved.

Scope, as asked: the part of `docs/design/scoring-semantics.md` that changes what is *shown*. Nothing that changes
what is *scored*. The design's status table says which decision is built and which is not.

- **The claim "no score moved" and what it rests on.** `tests/score-scenarios.ts` builds 216 scenarios: the three
  built-in profiles × six missing-data / aggregation / trust-weight policies × ten landmark situations (none, front,
  side, three-quarter, combinations, half of the points placed, a side set without gonion, a side photograph nobody
  marked, mixed confidences), plus rated features, overrides and custom metrics. Each was run through engine 0.5.1
  in a clean checkout of `a820473` and recorded (`tests/golden/scores-0.5.1.json`). `tests/score-golden.test.ts`
  compares 0.5.2 with that record **bit for bit**: the overall score with display value, label and tier, both layer
  scores, every pillar and region score with its weight, the provenance mix, every input that has a score (weight,
  score, reliability), every input of a region, and every absent pillar input 0.5.1 could penalise. That is evidence
  for these scenarios, not a proof for every profile somebody could write. The record must never be regenerated from
  a modified engine; `PROJECT_GUIDELINES.md` §11 says how scenarios are added.
- **One state per input** (`InputState`): `measured`, `overridden`, `rated`, `missing-landmark`, `no-view`, `unrated`,
  `not-scored`. Every contribution, every row of *Missing inputs*, the AI grounding, the Markdown report and the CSV
  carry it. `estimated` and `out-of-range` exist in the design and are **not produced**: they belong to the
  visibility work, which is not approved.
- **One sentence per missing input**, saying what to do: "Needs a side photograph.", "Not placed on the side image:
  Gonion.", "Not rated." A left/right pair on a side photograph is named once, and the half that cannot be seen is
  not asked for when the other half is placed (all 13 paired side metrics are checked).
- **A pillar lists every metric of its category** (D7). In 0.5.1 a metric whose photograph was never imported was not
  part of its pillar at all, so "side harmony" simply was absent. Now it is listed and counted — and not aggregated,
  which is why no pillar score moved.
- **Two coverage figures**, computed per pillar and per region, weighted and blended the way scores are. *Model
  coverage*: how much of the scoring model was evaluated at all. *Photo coverage*: how much of what the supplied
  photographs allow (inputs waiting for a photograph are left out).
- **"Partial model"** (D1-A): a score that exists with model coverage below 0.8 is labelled, with the percentage and
  the actions that would supply the rest. A label only — the score is neither changed nor withheld. The threshold is
  one constant (`PARTIAL_MODEL_THRESHOLD`) and is the owner's to set.
- **Custom metrics say "not scored"** (D3-A) wherever they are listed, with the reason. They never had a way into a
  score; the UI used to list them next to scored metrics without saying so.
- **The photograph a value was measured on is kept** (D6): `MetricResult.sourceView`. A front metric read from a
  three-quarter image says so in the metric table, the detail panel, the grounding and the CSV.
- **`penalize` and a missing photograph (D2): built only as far as no score moves.** A pillar does not penalise the
  inputs it now lists; a region penalises every absent input it names. Both are what 0.5.1 did. The rule itself is
  undecided.

Figures, PSL profile, default settings, unit fixtures (synthetic near-ideal geometry — they show how the engine
behaves, not how a face scores):

| Landmarks | Score (internal / shown) | Coverage 0.5.1 | Model coverage 0.5.2 | Photo coverage | Missing 0.5.1 → 0.5.2 |
| --- | --- | --- | --- | --- | --- |
| front | 92.73 / 9.35 | 61.0 % | 55.1 % | 71.2 % | 41 → 62 |
| front + side | 78.54 / 8.07 | 74.0 % | 74.2 % | 74.2 % | 33 → 33 |
| none | — | 0 | 0 | 0 | 73 → 123 |

The first row is the reason for the work: fewer photographs, higher score. That is unchanged — and now labelled
"Partial model: 55% of it was evaluated — 30 inputs need a side photograph, 32 features are not rated.", with "Add a
side photograph: 30 inputs need one." and "Rate the features: 32 features are not rated." under it. Front + side, at
74 %, is labelled partial as well, because no feature is rated.

**What changed for somebody who reads the data, not the screen:**

- `ScoreReport.coverage` **has a new definition and other values.** It is not comparable with the figure in a
  snapshot made by an earlier engine. Such snapshots are recognised (`hasModelCoverage`), marked "older count" in
  History and on the Scoring page, and left out of the dashboard mean. They are not recomputed.
- `ScoreReport.missing` is longer and its reasons are sentences. Anything that parsed the old reasons will not match.
- `ENGINE_VERSION` is `0.5.2`. New optional fields on the report (`photoCoverage`, `partial`, `gaps`, `notScored`,
  per-layer coverage), on contributions (`state`) and on results (`sourceView`). No stored record needs migrating.
- The CSV export gained two columns at the end, `measured_on` and `state`; the columns before them kept their
  positions.

**Found on the way.**

- *Fixed:* the Scoring page was wider than a phone screen — 422 px at a 390 px viewport on `a820473`, and 631 px with
  this step's longer sentences before the fix. Cause: rows in a grid without a column definition, and a header row
  that could not wrap. Now 390 px, checked from 320 to 430 px, and no sentence is cut off.
- *Fixed:* the overview said "0 side-view metrics cannot be evaluated" when no side photograph existed (also on
  `a820473`). It says 30.
- *Not changed:* a new analysis gets its first automatic snapshot 32–37 ms after it is created, before detection has
  delivered a point; that snapshot records no score, and the next automatic one comes ten minutes later
  (`considerAutoSnapshot`, earlier behaviour, untouched).
- *Not changed:* three other pages are wider than a small phone — the report 353 px at 320 px, Compare 366 px at 320
  and 360 px, Profiles 390 px at 320 and 360 px.

**Verified.**

- Unit: 537 tests in 27 files, type check clean. New: `tests/score-golden.test.ts` (20), `tests/input-states.test.ts`
  (45), `tests/coverage-summary.test.tsx` (14); `tests/missing-inputs.test.ts` and `tests/scoring.test.ts` adjusted to
  the longer list and the sentences.
- Sixteen mutants of the engine, each failing at least one test: a pillar penalising the inputs it newly lists; the
  reliability constant 0.35 → 0.36; a region not penalising a missing photograph; photo coverage keeping inputs that
  wait for a photograph; layers blended without their weights; pillar weights ignored in coverage; an unmarked
  photograph read as no photograph; the source view dropped; pillars listing only evaluated metrics; listed inputs
  put first; a trust weight applied twice; "partial" without a score; the hidden half of a pair asked for; a pair
  named as two landmarks; an older coverage figure passing as a current one; a pair merged on a front photograph.
  One of them survived the first run (the trust weight) and the scenario set got a policy for it.
- In Chromium on the production build: `e2e/synthetic/scoring.e2e.ts` (11), then the whole browser suite, **83 of 83**
  in 9 files. On the front render — a rendered head scan on the CPU delegate, not a photograph — the Scoring page
  shows 7.38 / 10, "partial · 55 % of the model", photo coverage 71 %, 62 missing inputs; pillars with inputs present
  out of asked: front harmony 43 / 43, side harmony 0 / 19, symmetry 6 / 6, angularity 7 / 13, dimorphism 5 / 10,
  features 0 / 32.

**Limits.**

- The score itself is as it was. A front-only analysis still scores higher than the same face with a side view; the
  label says so, the number does not. Changing that is a scoring rule and undecided.
- D5 — a point corrected by a person keeps the detector's confidence (0.92) while a point placed from scratch gets 1
  — is **not built**. It moves scores; it needs a plan with numeric-impact tests first.
- The occlusion flag, `estimated` and `out-of-range` are not built; they are part of the visibility design.
- The 0.8 threshold is a judgement, not a measurement.
- Layout was checked on the Scoring page only, in Chromium, by page width — not on a phone.

### Mesh visibility experiment — in the harness only. §5.2 of the visibility design does not hold as written.

Asked for: an experiment that stays inside the harness, reports false-visible and false-occluded, and stops. It is
step 1 of the plan in `docs/design/landmark-visibility.md`. **Nothing under `src/` changed; nothing a user sees
changed.** Full account with every table: [`docs/research/mesh-visibility-experiment.md`](../research/mesh-visibility-experiment.md).

**The question.** The design proposes to ask the detector's own 3D mesh which of its points the camera sees (§5.2)
and had left open whether the regressed depth is good enough for that.

**How.** The harness renders the head scan at 35 known rotations (yaw −70° … 70° in steps of 5°, and yaw 0° / ±30°
with ±15° of pitch). The project's MediaPipe build detects each picture. Every mesh vertex and FaceLab landmark of
the *frontal* detection is traced onto the scan; in every other pose the renderer says whether the camera sees that
spot of skin. The mesh test gets only the mesh of each picture. Each point is traced nine times, at its pixel and on
a circle of 2 % of the interpupillary distance, so that a point next to an edge can be told from a clear case.

**Result** — the rule as §5.2 words it, 31 poses with a face, CPU delegate:

| Truth read from | Vertices false-visible | Vertices false-occluded | Landmarks false-visible | Landmarks false-occluded |
| --- | ---: | ---: | ---: | ---: |
| clear cases (all nine traces agree) | 114 / 1881 (6.1 %) | 402 / 10 848 (3.7 %) | 3 / 187 (1.6 %) | 46 / 1010 (4.6 %) |
| majority of the nine | 292 / 2377 (12.3 %) | 777 / 12 069 (6.4 %) | 13 / 218 (6.0 %) | 80 / 1115 (7.2 %) |
| the centre trace | 464 / 2612 (17.8 %) | 714 / 11 834 (6.0 %) | 26 / 235 (11.1 %) | 76 / 1098 (6.9 %) |

- The design's check "no hidden point reported `visible`" is **not met**. Today every hidden point passes as
  detected; the test would stop most of them, not all.
- No threshold repairs it: of 25 rules written down before the first run, none has zero false-visible vertices, and
  the one with zero false-visible landmarks hides 47 % of the visible ones.
- With the pose table of §5.1 next to it, as the design intends, and the table given the true turn: 3 (clear cases)
  to 12 (majority) hidden landmark readings are still called visible; visible ones withheld: 8.9 % to 12.1 %.
- Where it misses: two thirds of the hidden vertices it lets through are around the far eye, one in ten at the
  inner corner of the *near* eye. What it hides wrongly: the mouth (`stomion` in 14 of 24 poses) and `subnasale` (13
  of 29).
- Beside the question: a face is found up to ±60° and not at ±65° or ±70° (the design records +70°); the scan hides
  the far lateral brow, exocanthion and endocanthion 5° to 15° earlier than the design's starting thresholds and the
  near-side endocanthion from 55°, for which the design has no limit.
- The GPU delegate gives the same picture (5.5 % / 4.2 % and 1.6 % / 5.6 %).

**What was built** (all outside `src/`):

- `e2e/support/mesh-visibility.ts` — the test as pure functions: triangles from MediaPipe's connection list, a
  winding check, per-vertex facing and depth, the rule, the tally.
- `tests/mesh-visibility.test.ts` — 26 tests on meshes whose answer is known (a cap turned to six angles, a wall on
  a sheet, the real triangulation). Part of `npm test`.
- `e2e/visibility/mesh-visibility.exp.ts`, `detect.html` (since 2026-11-22 in `e2e/support/detector/`, shared with
  the photograph evaluation), `e2e/vitest.visibility.config.ts`, `npm run
  exp:visibility` — the experiment; about 3½ minutes; report, data and fourteen pictures in
  `e2e/.artifacts/mesh-visibility/<delegate>/` (ignored by git).
- `e2e/support/render/render.html` — the renderer can now say where a spot of the scan lies in a pose and whether
  the camera sees it. `e2e/support/fixtures.ts` — the render options and the renderer page are shared. The five
  standard renders are byte-identical to before (SHA-256 compared).

**Verified.**

- The experiment asserts its own footing: the triangulation is consistently wound; the frontal mesh faces the viewer;
  every traced spot projects back to within 0.05 px and is seen in the frontal picture; at 30° and more, more is
  hidden on the far side than on the near side; every mapped landmark has a row in the pose table.
- Repeated CPU runs gave identical counts. Left and right turns mirror each other.
- Hidden landmarks per pose are close to the earlier sweep, which was made without the scan's geometry.
- Sixteen deliberate defects in the test each fail at least one unit test (facing sign, depth direction, own
  triangles, inside test, interpolation, landmark combination, the two error kinds swapped, the rate's denominator,
  each half of the rule ignored, …).
- With nearer and farther swapped the false-occluded rate of vertices rises from 3.7 % to 14.9 %: the depth is read
  the right way round.
- Unit: 563 tests in 28 files; type check clean. Because the renderer and the fixture helpers were touched, the
  whole browser suite was run again afterwards: 83 of 83 in 9 files.

**Added after the first run, and why it matters.** The list of rules was fixed before any result existed. Added
after the first results were seen: the majority reading of the truth and the summary that puts the three readings
side by side (the clear cases alone flatter the test), the depth-scale check, the comparison with the pose table,
the tables of where the errors are and from which turn the scan hides a landmark. None of them changes the first
run's figures; the first and the third row of the table above are that run.

**Limits.** One head — bald, eyes closed, no hair, glasses or hand in the way; one lens and light; a render, not a
photograph. The truth starts from the detector's own frontal placement. The pose table was given the true turn and
thresholds that were derived from this same scan. Chromium; the GPU figures come from software WebGL.

**Stopped here, as asked.** No pose calibration was fitted — the two yaw readings are listed per pose and nothing
more. `src/domain/landmarks/pose.ts` and `visibility.ts` (step 2 of the plan) were not started. The design document
carries the measurements as dated notes and a sixth question; none of its thresholds or rules was changed.

---

## 2026-11-11 (second pass) — Durable autosave, a browser harness in the repository, MediaPipe benchmark, two design proposals

The owner's answers to the audit: fix autosave; make the browser checks repeatable; measure MediaPipe 1.2.2 against
0.10.35 before deciding anything about the dependency; design — but do not build — the landmark-visibility model and
the scoring semantics. No scoring rule and no production dependency changed in this pass.

### Autosave: the last change survives the page

- **Reproduced in Chromium first.** Drag a landmark, then at once reload, navigate to another URL, or close the tab:
  the change was gone in 12 of 12 trials.
- **Causes, all in `store/analysis.ts`:**
  1. one 450 ms timer and no handler for the page being hidden, so anything edited inside the window was only in memory;
  2. the timer saved "whatever is open when it fires": opening another analysis inside the window saved *that* one
     and dropped the change of the previous one (`openAnalysis` and `createAnalysis` did not flush);
  3. `dirty` was cleared when *a* write finished, even if the analysis had been edited again meanwhile;
  4. `removeAnalysis` and "Delete all local data" did not cancel the pending save, which could then write the record
     back — after the delete, without its photographs;
  5. a backup import left the old analysis in memory; the next edit wrote it over the imported record;
  6. `fetchSnapshot` changed the state without going through `patch` — a second write path;
  7. continuous editing restarted the timer indefinitely.
- **Fix:** `lib/autosave.ts` — a save queue that is the only caller of the repository. It keeps the newest unsaved
  state per analysis, writes one record at a time, stays `unsaved` until the newest state is stored, caps the wait at
  two seconds, and keeps a failed write queued. `discard(id)` waits for a write in flight before a delete proceeds.
- **Page hidden or leaving** (`visibilitychange → hidden`, `pagehide`; no `beforeunload`): the queue issues every
  waiting write in the same task — the adapter now requests the IndexedDB commit explicitly instead of waiting for
  the request's success event — and copies the unsaved analysis to a journal in `localStorage`
  (`lib/persistence/journal.ts`). The entry is about 10 kB: no images, no snapshot history. It is removed when the
  store confirms the write. At the next start `hydrate` applies what is left through `analyses.recover`, one
  transaction that replaces the record only if it still exists and is older, keeping the stored snapshot history.
- **Why both:** the IndexedDB write issued during unload was confirmed in 23 of 24 trials in Chromium; in the 24th
  the edit came back through the journal. Either mechanism alone would have lost data in this small sample or would
  lose it in another engine.
- **UI:** the top bar shows "Not saved" with the reason when a write fails (it used to show "Saving" forever); a toast
  says when a change was restored from the journal.
- **Verified:** `tests/autosave.test.ts`, 33 tests on three layers — the queue with a stand-in writer (timing,
  ordering, failure, discard, page hide), the journal and recovery against `fake-indexeddb`, and the store end to end
  (hide right after an edit; page dies before the write is confirmed → restored at the next start; open another
  analysis; delete; wipe; import). In headless Chromium against the production build: reload, hard navigation and
  closing the tab right after a drag kept the edit in 24 of 24 trials (0 of 12 before).
- **Not covered:** two tabs editing the same analysis still overwrite each other (last save wins) — detecting that
  needs a decision about what a conflict does, so it is documented, not built. A crash or a killed tab fires no event;
  the exposure there is the quiet period (450 ms, two seconds at most). Only Chromium was exercised.
- **Observed on the way, not changed:** a drag that starts and ends within one frame — two pointer events, no render
  in between — is not committed, because the commit uses the last rendered preview. A person cannot drag that fast;
  a script can.

### Browser harness in the repository (`e2e/`)

- The scripts used for the first browser run lived outside the repository, imported a browser package the project
  did not have, hard-coded sandbox paths, found elements by text and class name, and synchronised with fixed sleeps.
  They were rewritten rather than moved.
- **Structure:** `support/` (environment and pinned fixtures, browser discovery, app server, network control, page
  helpers), `synthetic/` (seven spec files, 48 tests), `real/` (validation on photographs), `bench/` (MediaPipe
  comparison). Runner: the vitest already in the project, with a separate config; `npm test` neither includes nor
  needs any of it. One new dev dependency: `puppeteer-core`, which downloads nothing.
- **Portable:** an installed Chrome, Chromium or Edge is used; `FACELAB_CHROME` overrides; on Linux without a browser
  `FACELAB_E2E_INSTALL_CHROMIUM=1` installs a headless build into the cache. The app is built and started on a free
  port, or `FACELAB_BASE_URL` points at a running one.
- **Fixtures:** the model, the head scan and three.js are fetched on demand into `e2e/.cache`, verified against a
  pinned SHA-256, and ignored by git. Nothing private or large is committed — no photograph, model, scan, render or
  report.
- **Selectors:** the app publishes `data-*` attributes for the suite (editor state, detection outcome, landmark ids
  and coordinates, save state, staged images, missing inputs). No fixed sleeps as synchronisation, no retries, one
  browser per spec file, evidence (screenshot, console, requests) written on failure.
- **What the synthetic suite asserts:** roles of a multi-file import; detection in three views including "no face" on
  a profile; runtime notices at their own log level; detector reuse; no CDN request while the local model is served;
  a drag by a known offset, provenance, undo and redo; the photograph inside the window; an edit surviving reload,
  navigation and tab close; each missing input listed once; the missing-model path and recovery; 17 page routes, 404,
  "analysis not found", the AI provider endpoint; and the hosts the app contacts.
- **Real photographs:** `npm run test:photos` reads a folder outside the repository with a manifest of hand-placed
  reference points and reports each landmark's error in pixels and as a percentage of a face-size length taken from
  the reference. The comparison maths is unit-tested (`tests/landmark-error.test.ts`). The plumbing was exercised with
  renders standing in for photographs; **no real photograph has been run**, so there is still no accuracy figure.

### MediaPipe 1.2.2 against 0.10.35

Full account: `docs/research/mediapipe-benchmark.md`. Two complete runs on separate sandbox instances agree.

- Output identical to the last bit on 13 images with a face, both delegates; "no face" at 75° and 90° in both.
- Timing on 2 cores with software WebGL: cold start 353–419 ms against 330–359 ms; steady inference 73–82 ms against
  71–76 ms; first inference and the GPU path equal. No difference a user would notice.
- Memory of the browser process tree: about 20 MB more for 1.2.2. WASM: 13.9 MB against 10.6 MB.
- Network: 1.2.2 sends 38–105 bytes of protobuf to `odml.pa.googleapis.com` a minute after creation and on close —
  library version, task type, counts and timings; no image, no landmarks, no identifier. 0.10.35 sends nothing, and
  its JavaScript contains no such endpoint.
- The source of this repository, unchanged, with 0.10.35 in a scratch copy: typecheck, unit tests, build and all 48
  browser tests pass; the third-party spec there asserts that no usage report is attempted for 80 s.
- Recommendation: pin 0.10.35 exactly. **Not applied** — the owner asked for the measurement first.

### Design proposals (nothing built)

- `docs/design/landmark-visibility.md` — `detected` / `estimated` / `unavailable`; provenance and visibility as two
  fields; yaw from the canthal vector through a calibration, carried as a range; a readable pose table combined with a
  per-image test on the regressed mesh; near/far-side aliases; a pose range per metric family (a width shrinks by
  1.5 % at 10° and 13 % at 30°); effect on results; editor behaviour; five options compared; a six-step plan.
- `docs/design/scoring-semantics.md` — the states of an input and the sentence each one shows; missing photograph
  against missing point; model coverage and photo coverage per layer; custom metrics; confidence of adjusted points;
  estimated inputs; five worked examples; seven decisions with their numerical effect.

### Found on the way

- *Detect* pressed a second time discards hand-placed and hand-corrected points of that view (only custom landmarks
  survive). Not fixed; listed for a decision.
- CPU and GPU delegates give different landmarks for the same image (up to 5.6 px frontal on a 1024 px image).
- With only a front photograph, 21 side metrics are reported nowhere. The front-only fixture scores 9.35 / 10, not
  9.12 as the first audit notes said; corrected where it appeared.
- `npm install <package>` does not run the project's `postinstall`, so the WASM folder kept another version's
  binaries; the sync script now empties the folder first.

### Verified

- `npx tsc --noEmit` clean; `npx vitest run` **306 tests / 19 files** (263 / 17 before this pass: +33 autosave,
  +10 landmark-error maths); `next build` green.
- `npm run test:e2e`: **48 tests / 7 files** against the production build, from an empty cache in a fresh sandbox
  (browser installed, fixtures downloaded and verified, images rendered, app built and started by the harness).
- The same suite against a scratch copy with `@mediapipe/tasks-vision` 0.10.35: 48 / 48.
- Benchmark: two full runs, about 12 minutes each.

### Not verified

- **Accuracy on photographs.** Every image in every browser test and in the benchmark is a render of one head scan.
- Real GPUs, real-hardware timings, touch, Firefox, Safari; the model CDN succeeding; live AI calls.
- Page-level memory (the API for it is unavailable in the headless build); the figures are for the whole browser.
- `@mediapipe/tasks-vision` 1.2.3, published during this pass.

### Waiting for a decision

Which MediaPipe release (recommendation: 0.10.35); the five questions of the visibility design; D1–D7 of the scoring
design; whether *Detect* keeps hand-placed points; what two tabs on one analysis should do; the default delegate.

---

## 2026-11-11 — Audit pass: missing-input list, detection runtime, import roles; first browser-driven run

Audit first, then small fixes, each with a regression test. **No scoring rule changed**: every score, coverage figure
and contribution is identical before and after (asserted by a test). Findings that need a product decision were
written down in `docs/archive/audit.md` and not implemented.

### Scoring: the missing-input list

- **Reported:** duplicated rows under *Missing inputs* and React "two children with the same key" errors for
  `skin.clarity`, `jaw.definition`, `skin.uniformity`, `eyes.aperture`, `hair.density`.
- **Cause:** the engine listed an absent input once per *place* that uses it, keyed the rows by `id` alone and cut the
  list at 25 rows. The PSL profile uses 65 inputs in both a pillar and a region. A front-only analysis produced 65 rows
  for 41 inputs; the 25 rows shown contained 20 distinct ids, and the five ids shown twice were exactly the reported
  ones. The cut also hid 21 inputs that were missing but never listed.
- **Fix:** `collectMissingInputs` (`domain/scoring/engine.ts`) returns one `MissingInput` per `kind:id`. `usedBy` names
  every pillar and region that waits for the input with the weight it has there; `weight` is the largest of those; the
  order is weight, label, id; nothing is truncated. Engine version 0.5.1 — only the shape of `ScoreReport.missing`
  changed. `kind` and `usedBy` are optional in the type because stored snapshots keep the old shape and are never
  rewritten.
- **Consumers:** the Scoring page shows the count, the places that use each input and scrolls instead of growing; the
  overview shows the first ten and links to the rest; the AI grounding states the total and says when it lists only
  part of it (it used to cut at 20 silently). Rows are keyed by `kind:id`.
- **Same name, different input:** nine labels in the catalogue are carried by two inputs (for example *Gonial angle*
  is `profile.gonialAngle` and `dimorphism.gonialAngle`). They are distinct rows, but read as duplicates, so a label
  that occurs more than once in a list is shown with its id (`sharedLabels`).
- **Defects found next to it and fixed:** the explanation trail printed the provenance mix from raw weight sums
  ("measured 5454%") instead of shares; it said "renormalised away" under a `penalize` profile; the feature pillar was
  labelled with its id; a custom metric was pushed twice into a view's results; the engine version was a string
  literal in three places of the UI; the Scoring page tried to expand a pillar id that does not exist.
- **Verified:** `tests/missing-inputs.test.ts` (20 tests: the reported case, `usedBy`, ordering, "no score changes",
  explanation text, label collisions, grounding, custom metric once per view). In the browser, the flow that logged six
  duplicate-key errors now logs none, and the Scoring page renders 62 rows with 62 distinct keys for a
  front + three-quarter analysis.

### Detection: runtime log, delegate fallback, model lookup

- **Reported:** the console error `INFO: Created TensorFlow Lite XNNPACK delegate for CPU.` on detection (the Next.js
  overlay counted it as an issue), and the question whether the GPU → CPU fallback was failing.
- **Cause:** not a failure. The Emscripten glue of the MediaPipe WASM module binds `console.error` as the runtime's
  stderr when it is instantiated (`var err = console.error.bind(console)`), and TensorFlow Lite writes that
  informational line to stderr on the first inference of every model instance — on the GPU delegate as well as on the
  CPU delegate. Every healthy first detection therefore printed an error; one browser session showed it five times.
- **Fix:** `lib/detectionLog.ts` routes the runtime's stderr by the severity prefix the runtime itself wrote: `INFO:`
  and glog `I…` lines go to `console.info`, `WARNING:` / `W…` to `console.warn`, and everything else — including any
  line that is not recognised — stays an error. The router is in place only while a model instance is created and
  around `detect()`; the previous `console.error` is put back afterwards. Nothing is dropped: the last 40 lines are
  attached to failure diagnostics (`nativeLog`) and printed in the copyable report.
- **GPU → CPU:** the chain worked, but after "GPU failed, CPU answered" the next image tried the GPU again — it disposed
  the working CPU instance, failed the same way and loaded the model once more for the CPU, so every detection paid for
  two model loads. That outcome is now remembered per
  detector configuration until the page is reloaded or the detector is reset, and the result carries a warning that
  says which delegate ran and why. "No face" on the CPU after a GPU failure counts as an answer too.
- **Model lookup:** every model URL was probed up front, so the CDN received a request for each detector start even
  when the local model was used. URLs are now tried in order; the next one is contacted only when the previous one is
  missing or fails to load.
- **Verified:** `tests/detection-runtime.test.ts` (17 tests against a stand-in for the runtime: classification,
  routing and restoration of `console.error`, GPU memory, model URL order, failure report). In headless Chromium with
  the real model: the XNNPACK line arrives at info level and detection logs no error; a second detection on the same
  page makes no model request and creates no new instance; no CDN request is made while the local model is served;
  with the model unreachable the editor shows "Detection is not available" with the hint and keeps existing landmarks.
- **Not verified:** a real GPU delegate failure. SwiftShader's WebGL works in the sandbox, so the fallback memory is
  covered by the stand-in tests only. Timings measured there (1024² input; CPU delegate: load 266 ms, first detection
  462 ms, later 161 ms; GPU delegate: first 2046 ms, later about 307 ms) describe software rendering, not real hardware.

### Import roles and editor layout (found while driving the app)

- **Import roles:** `suggestView` ranked the three suitability figures even when no yaw had been measured — which is
  always the case at import, before any landmark exists. The figures are neutral placeholders at that point, and
  ranking them recommended "three-quarter" for every freshly imported photograph. In the browser, three files added one
  after another were filed as front → Three-quarter, side → Front, three-quarter → Side. In addition, a multi-file
  selection computed each file's role from a list of staged images read once per batch (found by reading the code).
- **Fix:** `suggestView` returns `null` when no yaw was measured — no measurement, no recommendation. `assignRole`
  uses a measured suggestion while that role is free and otherwise hands out the first free role in the order front,
  side, three-quarter; it runs inside the state updater, so each file sees the roles given to the files before it.
  When every role is taken it answers "front" and the page's existing duplicate-role warning stays visible.
- **Limit, stated plainly:** at import the role is *not* inferred from the picture. Files receive roles in selection
  order and the user confirms or changes them on the import page.
- **Editor layout:** the editor root was `h-full` inside a `min-h-screen` shell, so it had no height to resolve
  against and grew as tall as the landmark list; the photograph was centred in a canvas far taller than the window and
  sat below the fold. On wide screens the editor now fills the viewport below the 56 px top bar and the side panel
  scrolls on its own (the pattern the FaceGPT page already used). At 1440 × 1000 the image spans 164–893 px.
- **Verified:** `tests/quality.test.ts` (+6 tests). In headless Chromium: one selection of three files is filed as
  Front / Side / Three-quarter, and the image box was measured in the DOM after the layout change.

### Landmarks in non-frontal views (evidence only, no code change)

A head scan was rendered at 35 known poses and run through the detector; the full figures are in `docs/archive/audit.md`.
In short: the mesh has no visibility information; a face is found up to about ±60° of yaw and not at a true profile;
the yaw taken from the transformation matrix under-reads (40° reads 31.9°); error on visible points grows from 1.5 % of
the interocular distance at 10° to 6.4 % at 60°; and points hidden behind the head are still written as `detected`
with normal confidence (11 of 44 at 40–50°, with errors up to 49 % of the interocular distance at 60°). The code has
no notion of a hidden or estimated detected point. A fix changes which inputs exist, so it waits for a decision.

### MediaPipe usage metrics (finding, nothing changed)

While tracing the console error, the network log showed `POST https://odml.pa.googleapis.com/v1/log`.
`@mediapipe/tasks-vision` 1.x creates a usage logger with every task instance and reports to Google every 60 s and on
close; 1.2.2 is installed. No image or landmark data is in the request, and the public API has no switch. It
contradicts `PROJECT_GUIDELINES.md` §8.2, which now records the exception. 0.10.35 is the last release without the
logger; in a scratch copy it passed typecheck, the 263 tests, the production build and the same browser run with no
request to that host. The dependency was **not** changed — it is the owner's call (`docs/archive/audit.md`, item A).

### How the browser run was done

- Headless Chromium through `puppeteer-core` + `@sparticuz/chromium`, installed in a scratch directory outside the
  repository. WebGL is software-rendered (SwiftShader).
- The real `face_landmarker.task` (3,758,596 bytes, sha256 `64184e22…bc9ff`) was taken from an npm package that
  redistributes it — the model CDN is unreachable from the sandbox — and served for `/models/face_landmarker.task` by
  request interception. It was never written into the repository.
- Input images: renders of the three.js example head scan (Lee Perry-Smith, CC BY 3.0) at known yaw angles. A scan of
  one real person, bald, eyes closed. Not committed.
- Requests to `storage.googleapis.com` and `odml.pa.googleapis.com` were blocked and counted.
- The scripts are not in the repository and are not run by `npm test`.

### Verified

- `npx tsc --noEmit` clean; `npx vitest run` **263 tests / 17 files** (was 220 / 15); `next build` green, 24 route
  entries. Each of the three code commits passes typecheck and tests on its own.
- Against the **production build** in headless Chromium, synthetic renders as input:
  - one selection of three files is filed as Front / Side / Three-quarter;
  - front: automatic detection on arrival, 23 / 23 core landmarks, 40 points; three-quarter (40°): 45 points; side
    (90°): "No face detected", nothing placed;
  - runtime lines arrive at their own level (`info` / `warn` / `log`); detection logs no error;
  - a repeated detection on the same page makes no model request; no CDN request while the local model is served;
  - dragging the menton by (30, 40) screen pixels moves it by (43, 56) image pixels (42.1, 56.2 expected), marks it
    `adjusted`, updates the thirds read-out live; undo restores position and `detected`; redo and a reload keep the
    moved position;
  - Scoring: 62 rows, 62 distinct inputs; overview: ten rows and "+52 more";
  - 17 page routes answer 200, an unknown path 404;
  - model unreachable (local 404, CDN offline): "Detection is not available" with the hint, landmarks kept.
- Against the development build: no duplicate-key error and no overlay issue in the same flow.
- The only error-level console lines in the whole run were the browser's own network errors for requests the test
  blocked on purpose (the logging host, the model in the failure case).

### Not verified

- Landmark accuracy on real photographs — no real image was used. Irises, eye aperture and hairline cannot be judged
  on this scan at all.
- A real GPU delegate failure, timings on real hardware, touch input, any browser other than Chromium.
- The CDN fallback succeeding; live AI calls (no keys here).
- Visual quality beyond the screenshots looked at during the run.

### Waiting for a decision

MediaPipe usage metrics (pin / block / disclose); the design for view-aware landmarks; what coverage counts; whether
custom metrics score; confidence of adjusted landmarks; flushing the autosave on page hide. Details and options:
`docs/archive/audit.md`, notes of 2026-11-11.

---

## 2026-11-08 — Iteration 3: data integrity, detection mapping, editor precision

Focus was reliability of the existing foundation plus finishing the Landmark Editor workflow. No new modules, no cloud
work, no new runtime dependency.

### Persistence (the risky part)

- `importAll` no longer writes as it parses. The payload is migrated, validated and its images decoded **before** the
  write transaction opens; the write then runs as one transaction per store with no awaits inside. A failure aborts and
  the UI says "nothing was changed". Tested by forcing a `DataCloneError` mid-write.
- Colliding ids are resolved by an explicit policy chosen in the import dialog: `skip` (default, "keep mine"),
  `replace`, or `copy` (new analysis id + `importedFrom`, copied blobs, remapped chat references). Profiles get
  `${id}-copy-<n>`; settings under `copy` behave as `skip` because two configuration blobs cannot be merged.
- Export reports records it could not read (`skipped`) instead of dropping them, both at record and image level.
- Blob ownership: duplicating an analysis copies its blobs; deleting an analysis deletes a blob only when no other
  analysis references it. Images belonging to a *skipped* import are not written (no orphan blobs).
- Settings now travel in backups (`settingsToRecords`/`settingsFromRecords`) and are restored only by `replace`.
  Documented decision: app settings live in `localStorage` (needed synchronously at hydration); the IndexedDB
  `settings` store stays reserved for scoped preferences.

### Detection

- Extracted the mesh → landmark mapping into a pure `mapMeshToLandmarks`. Reproduced a real bug: every pupil landmark
  was dropped on 468-vertex meshes because the lookups ran in one pass and returned `null` before the canthal fallback
  could use them. The mapping is now two passes; iris-less pupils are labelled as estimates (confidence 0.55) and never
  presented as measured vertices. Missing vertices are skipped, never invented.
- Probes return `{status, httpStatus, contentType, method}`; an HTML page served with 200 is now a failure with an
  explanation, and the load error carries the HTTP status.

### Editor

- 4× loupe (132 px) over the selected or dragged point, rendered as a `background-image` inset so it can never drift
  from the photograph; hidden when the image is rotated, since a rotated sample would misrepresent orientation.
- Snapping (`domain/geometry/snapping.ts`): symmetry-axis and neighbour vertical/horizontal alignment, tolerance in
  screen pixels converted through the live viewport, dashed indicator drawn as a normal primitive, HUD label
  ("snapped · symmetry axis"), Alt disables it. Contexts are derived from committed positions only.
- `F` / crosshair button centres the selection, computed through the screen CTM and extracted as
  `centreOnOffset` so the maths is testable (`viewport.test.ts`).
- `touch-action: none` on the canvas surface; mouse pan and wheel zoom bounded so the image cannot be lost;
  `adjusted` landmarks now share the human-placed tone so provenance is honest.

### Verified

- `npx tsc --noEmit` clean; `npx vitest run` **220 tests / 15 files**; `next build` green; 10 routes return 200.
- New/extended tests: import policies and rollback, skipped-import blobs, settings backup round-trip, mesh mapping
  (iris, no iris, missing vertices), snapping geometry, viewport centring, measurement invariance under zoom/pan and
  after reset.

### Not verified

- Anything requiring a browser: pointer drag, touch, loupe rendering, snap indicator, keyboard shortcuts, real
  MediaPipe inference, clipboard. The sandbox has no browser and the model/CDN hosts are unreachable; manual checklist
  in `docs/archive/PROJECT_STATE.md` §10.

---

## 2026-11-08 — Application layer, AI integration, verification

### Domain foundation (commit `cb96b5f`)
- Pure geometry (`point`, `lines`), landmark catalogue (51 anatomical points with mesh indices, view flags,
  `manualOnly`/`hiddenInProfile` markers), confidence-aware resolver.
- Metric registry: front harmony (thirds, fifths, eye/brow/nose/mouth ratios, canthal tilt, fWHR…), side harmony
  (convexity, nasofrontal/nasolabial/mentolabial angles, E-line, S-line, gonial, cervicomental…), angularity,
  dimorphism and symmetry (62 metrics), each with formula, sources, evidence-tagged band and optional overlay; a later
  pass added 29 more harmony/profile/regional-symmetry metrics (`domain/metrics/extensions.ts`) for 91 total.
- Scoring engine: data-only profiles, Gaussian/linear/step falloff, weighted/geometric/trimmed aggregation, trust
  weights, missing-data policy, region layer, explanation trail.
- Safe expression language: tokenizer → Pratt parser → static type check → evaluation with fixed function library,
  400-char cap, guarded division (returns `null`), dependency extraction.
- Analysis model: images + quality, per-view landmark sets, measurements, custom metrics, feature ratings,
  overrides, cloned profile, interpretations, immutable snapshots.
- Tests: 93 passing (geometry, metrics, expression, scoring, quality).

### Application layer
- Routing shell with code-driven navigation, sidebar, top bar, command palette, metric detail drawer.
- Dashboard (stat tiles, trend, analysis grid, onboarding), import page (staged blobs, roles, quality, profile setup).
- Analysis overview with images, coverage, pillars, radar, highlights, snapshots, delete flow.
- Landmark editor: SVG canvas resolving pointer coordinates through the screen CTM (zoom/pan/rotation safe),
  local drag preview committed once (meaningful undo), tool registry, guided placement, dependency highlighting,
  quality panel with recompute, detection with typed failure messages.
- Harmony / angularity / dimorphism pages (metric explorers, construction overlays, trait positions, reference
  presentation switch), features page (anchors, notes, AI assessment), scoring page (explanation trail, pillar and
  region overrides, snapshots, exports), AI page, report page (print stylesheet + Markdown/CSV/JSON), history,
  compare, library (custom metric DSL editor + catalogue + reference lines + saved prompts), profiles editor,
  settings, FaceGPT chat.
- Server AI layer: credential vault (env → `.facelab/keys.json` 0600), provider transport for Ollama, OpenAI,
  Anthropic, Mistral, OpenAI-compatible and a labelled offline demo, routes for providers/keys/models/chat/interpret/
  features, prompts with house rules and strict JSON parsing for feature ratings.
- Added `pillarOverrides` to the analysis model (was requested by the engine but not stored).
- Added retention pruning at hydrate and optional auto-snapshot on explicit save.

### Verified here
- `npx tsc --noEmit` clean.
- `npx vitest run` → **118 passing** (added AI prompt/parse, grounding, export tests, plus
  server-render smoke tests that exercise the metric table, explorer, charts, indicators, feature card
  and landmark panel with real computed results and with empty/null inputs).
- `npx next build` succeeds; all 17 routes + 6 API routes compile; first-load JS 168–186 kB per route.
- `next dev` served every route with HTTP 200 (dashboard, new, history, compare, library, profiles, settings,
  facegpt, analysis overview, editor, harmony, angularity, dimorphism, features, scoring, ai, report).
- `/api/ai/providers` returns masked status; `/api/ai/models` and `/api/ai/chat` and `/api/ai/interpret` exercised
  against the offline demo provider and returned the labelled demonstration text.

### Not verified (be explicit)
- **No browser automation available** (no Chromium/Playwright in the sandbox): layout, drag interactions, canvas
  pointer mapping under zoom/rotation and print output were not visually verified.
- **MediaPipe detection path untested**: needs the `.task` model and a browser; the fallback and typed error paths
  are what the code guarantees.
- No live call to a hosted provider (no keys here). Request construction follows each documented API, but response
  shapes for edge cases are unverified.
- PDF export is the browser print pipeline, not a generated PDF file.

### Decisions worth remembering
- Server-side prompts and keys; the client never imports `src/server/*` except for types.
- Formula DSL instead of JavaScript for user metrics.
- Snapshots clone the scoring profile so historical scores stay interpretable.
- Profile provides `explanation[]` rather than the UI inventing prose.
- Offline `demo` provider exists so every AI surface can be explored without pretending to be a model.
- `next.config.mjs` (not `.ts`) because the sandbox's TypeScript cannot load the TS config transpiler; TypeScript is
  pinned to 5.9 because Next 15 does not support the TS 7 native compiler.

### Next improvements
- Automated browser tests (Playwright) for the editor and compare flows.
- Migration runner for the IndexedDB schema.
- Recommendation/plan module and simulation previews (explicitly out of scope so far).
- Vendor the MediaPipe model optionally behind a download prompt with a checksum.
- Per-metric interpretation caching keyed by an input fingerprint (the data is already stored).

---

## 2026-11-08 · Phase 1: the geometry instrument layer

### What was built
- **Product & codebase audit** (`docs/archive/audit.md`): every module rated by what a user can do, with the concrete
  evidence for each rating and eight cross-cutting findings. **Development roadmap** (`docs/archive/roadmap-2026-11.md`) with six
  phases, functional/technical/visual axes, status markers and a parking lot.
- **Structural guides** (`src/domain/analysis/guides.ts`): facial thirds (perpendicular to the estimated facial
  axis, with span shares), fifths (equal bands of bizygomatic width plus the measured intercanthal comparison),
  symmetry axis (minor asymmetry connectors with per-pair percentages), interpupillary line (IPD, width share,
  signed tilt) and profile planes (Frankfurt horizontal, facial plane, mandibular plane, arc at the FH/mandibular
  intersection). Each guide returns primitives, the landmarks it is missing, a caption and structured readouts;
  all are deterministic and covered by 16 new tests.
- **Annotated measurements** (`measurementOverlay` in `domain/analysis/measurements.ts`): distance, ratio, angle,
  line, parallel/perpendicular, midpoint and symmetry constructions now carry their values on the image; angles
  get a real arc at the vertex. The editor and `OverlayPreview` share this function, so drawn values cannot drift
  from panel values.
- **Renderer upgrade** (`components/analysis/ImageWithOverlay.tsx`): labels for every primitive kind (chips with
  dark backdrops), arrowhead markers per tone, a corrected minor-arc path with the value at the bisector, marker
  and text sizes compensated by the fitted display scale (constant on-screen size at any image resolution), point
  halos, and a reduced-motion-aware fade when a layer appears. This also makes the 21 metric overlays that already
  declared labels visibly labelled for the first time.
- **Metric focus**: `components/editor/MetricFocusBanner.tsx` plus editor wiring; the selected metric's own
  `overlay()` is built against the live resolver, with value/score/reliability/formula and a link to the detail
  drawer. Metrics without an overlay draw their declared source landmarks, never an invented construction. The
  metric detail drawer now deep-links into the editor (`?view=…&metric=…`).
- **Editor integration**: a Layers bar with per-guide availability (missing landmarks are named in the tooltip),
  guide captions under the canvas, a live `LandmarkResolver` built from the drag preview so guides *and*
  measurement values update while a point is being dragged, measurement isolation (click a row to emphasise one
  construction and mute the rest) and a per-measurement visibility toggle that uses the existing `visible` flag.

### Verified here
- `npx tsc --noEmit` clean.
- `npx vitest run` → **142 passing** (8 files): new `tests/guides.test.ts` (guide geometry, missing-input
  reporting, determinism, annotated measurement overlays) and new render assertions for overlay labels, arcs,
  arrowheads, chips and the measurement panel's isolation state.
- `npx next build` succeeds (after a clean `.next`), 17 pages + 6 API routes; first-load JS unchanged at ~176–186 kB.
- Dev server compiles the editor route with the new layers bar and returns HTTP 200.

### Not verified (be explicit)
- **Still no browser automation**: the visual result of the chips, arcs and guides was checked only through
  server-rendered markup and numeric assertions, not in a real browser. Interaction feel (drag previews, arc
  legibility at low zoom) needs a human pass.
- Guide appearance on real photographs (clutter over hair/background, label collisions on small faces) is not
  tuned yet — this is the next visual refinement task, not a claim of completion.
- Detection and live AI calls remain unverified here, as before.

### Decisions worth remembering
- Guides live in the domain, not in the component: they are pure functions over `LandmarkResolver`, testable with
  the same synthetic fixtures as the metrics, and reusable by any screen.
- One renderer, one primitive vocabulary. Pages must not hand-draw SVG geometry; if a construction needs a new
  visual, extend `OverlayPrimitive`.
- The editor computes a *preview resolver* during drag instead of committing intermediate states, so undo history
  stays one step per gesture while the numbers still update live.
- Measurement focus is an isolate-and-mute interaction (no per-primitive opacity), which keeps the renderer simple
  and the intent obvious.

### Next improvements
- Precise next steps are now sequenced in [`docs/archive/roadmap-2026-11.md`](./roadmap-2026-11.md) Phase 2: loupe, snapping, mirror
  editing, wheel/pinch zoom, fit-to-face, landmark search and placement guidance, then interaction tests.
- A metric-focus mode in the editor (pick any of the 91 metrics and inspect its construction while dragging) is the
  natural Phase 3 opener; the live-resolver plumbing it needs now exists.

---

## 2026-11-08 · Stabilisation: clipboard, detection, geometry UX

### Reported issues and root-cause work

**1. `NotAllowedError: writeText` (clipboard blocked by permissions policy).**
Two call sites used `navigator.clipboard?.writeText(...)` without awaiting or catching, so a blocked write became
an unhandled rejection. Added `src/lib/clipboard.ts` (async API → `execCommand` fallback → resolved failure) and
`src/components/ui/CopyButton.tsx` (toast on success, manual-copy dialog with the value selected on failure). The
library's landmark ids and metric formulas now use it; no component calls the Clipboard API directly.

**2. `Created TensorFlow Lite XNNPACK delegate for CPU`.**
Not an error: it is MediaPipe's informational line emitted when the CPU delegate initialises. It is left visible
(it is useful evidence that inference started) and documented here as such. No code change.

**3. `instance.detect(bitmap)` threw during landmark detection.**
Could not be reproduced in this sandbox (no browser, no model asset). Instead of suppressing it, the pipeline was
rebuilt around the plausible causes and made self-diagnosing:

- input is now a 2D **canvas** at ≤1024 px (ImageBitmap handling differs across browser/WASM builds, and large
  textures are a common GPU-delegate failure), with coordinates mapped back to the original pixel space;
- `detect()` calls are **serialised** — MediaPipe tasks are not re-entrant and overlapping calls (double click,
  auto-detect plus manual click) abort the shared WASM graph;
- a GPU instance that fails **during inference** is disposed and the image retried once on **CPU** (previously
  only creation failures were retried);
- model URLs are **probed** first, so the missing local asset is skipped rather than producing a 404 and a slow
  failure; probe results expire after 30 s;
- the decoded `ImageBitmap` is now closed on **every** path (it leaked whenever detection threw);
- every failure is a typed `DetectionError` (`invalid-input`, `unsupported-environment`, `wasm-load`,
  `model-load`, `inference`, `no-face`) with an actionable hint and a copyable diagnostics snapshot (stage, model,
  delegate, input/prepared size, WASM/SIMD/WebGL2/secure-context/cores/memory, user agent, cause + stack);
- new **Detector diagnostics** in the editor's Quality tab probes WASM, SIMD, WebGL2, the WASM fileset and each
  model URL without running inference, and copies a report.

### Geometry UX refinements
- Cursor-anchored wheel zoom (non-passive listener, page no longer scrolls), double-click reset, drag-to-pan from
  empty canvas with a 3 px click threshold so a click still deselects, cursor feedback.
- Drag listeners now attach once per gesture instead of re-subscribing on every pointermove.
- "Values on/off" toggle hides guide and focus annotations for crowded photographs.
- Measurement values in the side panel now update live during a drag (same preview resolver as the canvas).
- Contextual instruction chip over the canvas ("Distance: pick 2 landmarks", "Placing … — 3 left").
- Landmark tooltips (name + pixel coordinates).
- Reference-line measurements use one chip (`name · value`) instead of two overlapping labels.
- Guide label placement: fifths labels moved inside the frame; the symmetry-axis label sits at the frame edge
  instead of across the nose.

### Verified here
- `npx tsc --noEmit` clean.
- `npx vitest run` → **156 passing** (10 files). New: `tests/clipboard.test.ts` (4 contract tests) and
  `tests/detection.test.ts` (7: typed errors, hint mapping, report contents, URL probing, pose math), plus guide
  frame-bounds/axis-label tests and the single-chip reference-line test.
- `npx next build` succeeds (clean `.next`); all routes 200 on the dev server, including the editor and the
  metric-focus deep link.

### Not verified (be explicit)
- **The reported `detect()` exception was not reproduced.** The fixes address the plausible causes; confirming the
  root cause needs the user's diagnostics report from a real browser session.
- Visual/interaction QA is still manual-only: no headless browser. The new zoom/pan/label behaviour is covered by
  reasoning and unit tests, not by pointer automation.
- Clipboard fallback was exercised in unit tests with mocked `navigator`/`document`, not in the actual preview
  iframe whose permissions policy blocks the async API.

### Next
- Phase 2 precision layer: loupe, snapping (axis/vertical/neighbour) with preview-only transforms, mirror-pair
  editing, landmark search/jump, pinch zoom.

---

## 2026-11-08 · Local-first, cloud-ready data boundary + detection self-test + editor declutter

### Persistence (the main architectural change)

`src/lib/db.ts` became `src/lib/persistence/`: `types.ts` (repository contracts + record types), `indexeddb.ts` (the
only module that touches `indexedDB`, plus the upgrade path), `migrations.ts` (pure, idempotent, shared by the upgrade
and by import), `index.ts` (facade). All call sites (6 pages, the analysis store, the image cache) now import the
boundary instead of a database module.

- **Schema v2** (`meta` store records version, migration time and unreadable rows): analyses gain `schemaVersion`,
  `ownerId` (default `local`), `visibility` (`private` | `shared`) and a `by-owner` index; settings records gain
  `scope`/`ownerId`/`updatedAt` and a `by-scope` index; chats gain `ownerId`. Migration happens in place on open, and
  a row that cannot be migrated is left untouched and reported instead of bricking the workspace.
- **Settings are scoped**: `app` (installation) versus `user` (namespaced `user:<ownerId>:<key>`), so accounts can
  later carry preferences without a data migration.
- **Portable export v2**: `format: "facelab.backup"`, `version`, `schemaVersion`, `engineVersion`, `owner`, `counts`,
  scoped settings, base64 images, and a `skipped` list. Import accepts v1 and v2, migrates per record, preserves
  recorded ownership, and returns a summary the Settings screen now shows (counts, skipped records with reasons,
  foreign owners). Settings also displays the live schema version and record counts.
- Repository contracts cover analyses (with owner filtering), images, profiles, settings, chats, prompts and the
  broader data operations. A cloud adapter would implement `Repositories`; no domain or component change is implied.

Deliberately **not** implemented (no invented semantics): multi-owner merge, re-owning imported analyses, per-analysis
sharing, image namespacing/object storage lifecycle, conflict resolution. These need product decisions.

### Detection

- `detectLandmarks()` now accepts a canvas directly (`DetectionSource`), the input preparation reports a closed
  bitmap as a typed `invalid-input` instead of a DOM exception, and model creation has a 45 s typed timeout that
  disposes a late-arriving instance.
- Model probing distinguishes `missing` (404/410) from `blocked` (reachable but not CORS-readable — MediaPipe cannot
  download it either) and surfaces that in diagnostics.
- **New in-app pipeline self-test** (`runDetectionSelfTest`): draws a synthetic face locally, runs the real detector on
  it, and reports "pipeline works" when inference runs (a drawn face legitimately yields `no-face`), or names the
  failing stage (model, WASM runtime, inference) with a copyable report. It is the one-click way for a real browser
  session to prove — or disprove — the pipeline, without using a personal photograph.
- The editor now classifies detection failures: "no face detected" (neutral), "detection is not available"
  (model/WASM), and "automatic detection failed" (inference). Diagnostics moved behind a disclosure in the Quality
  panel so the normal workflow is not a wall of probes.

### Geometry / editor

- Viewport maths extracted to `domain/geometry/viewport.ts` and tested as properties: the content under the cursor
  does not move while zooming, pan is bounded so the image cannot be lost, scale is clamped, and the default viewport
  is identifiable. The previous implementation mutated pan inside a `setZoom` updater (a side effect React may run
  twice) and animated the transform, which made dragging lag behind the cursor; both are gone.
- Markers, labels and chips are divided by the zoom factor, so a point stays ~5 px on screen at 5× instead of growing
  into a blob; the viewport resets when the photograph changes.
- Toolbar decluttered: editing tools stay on the canvas, the eight measurement tools live in the Measurements panel
  behind a single "Measure" control that also shows the active tool.

### Verified here

- `npx tsc --noEmit` clean.
- `npx vitest run` → **182 tests / 12 files**. New: `tests/persistence.test.ts` (13 — v1 record migration,
  idempotence, missing-profile rejection, v1→v2 backup migration, skipped records, newer-format rejection, **upgrade of
  a real v1 IndexedDB database via fake-indexeddb**, owner filtering, settings scoping, export/import round-trip with
  an image, cascade delete) and `tests/viewport.test.ts` (8 — zoom anchoring across repeated zooms, clamping, pan
  bounds). Extended: `tests/detection.test.ts` (probe `blocked`, self-test without a DOM), `tests/clipboard.test.ts`
  (throwing clipboard getter, synchronous `writeText` throw, throwing `execCommand`).
- `npx next build` green; routes 200 on the dev server.

### Not verified (be explicit)

- **Inference still has not run in this sandbox.** The self-test exists to close that gap in a real session; until a
  report exists, the `detect()` failure is addressed by cause, not confirmed.
- No browser automation: zoom/pan feel, snapping-free dragging, label readability and the new toolbar arrangement were
  reasoned and unit-tested, not observed.
- Clipboard behaviour inside an iframe with a restrictive permissions policy is still only covered by mocked tests.
- The v1→v2 upgrade is covered against fake-indexeddb, not against a browser that already holds a large real database;
  the first real open after this change is worth watching (the `meta` store records what happened).

### Next

Editor precision layer: loupe, snapping with a visible indicator, landmark search/jump, pinch zoom — then confirm
detection in a real browser and reconcile this log with the evidence.
