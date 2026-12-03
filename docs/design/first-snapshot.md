# The first automatic snapshot

**Status (2026-12-03): decided and built — variant "D with B" (engine 0.6.0).** No snapshot exists before a score does; the baseline is taken after detection (origin `detection`) or when one view's core landmarks are complete by hand; the ten-minute rule counts from the newest scored snapshot; old empty snapshots stay stored, shown as "Created — no landmarks yet", and are never a baseline. Original analysis below. Every way out changes what History and
the dashboard show, so the variants below wait for the owner's decision. No stored snapshot is touched by any of
them. *2026-11-26: still waiting. Only the wording of the Settings label was corrected (§2, item 4).*

Evidence: `tests/first-snapshot.test.ts` runs the real store over IndexedDB through the steps the "New analysis"
page takes and holds what happens today, defect included (5 tests; a sixth, added on 2026-11-26, holds the wording
of the Settings label against the rule's interval).

## 1. What happens

A snapshot is a frozen record of an analysis: the scores, every metric result, the profile, the feature ratings. It
is made by hand ("Snapshot", "Take snapshot") or automatically. The automatic rule (`considerAutoSnapshot` in
`src/store/analysis.ts`) runs after every stored write of the open analysis:

```
if   Settings → "Auto-snapshot on save" is on                           (the default)
and  the analysis has at least one landmark set                         ← asks for a set, not for a point
and  the newest snapshot is more than ten minutes old, or there is none
then take a snapshot
```

The "New analysis" page creates the analysis, adds each photograph together with an **empty landmark set** for its
view, saves once, and only then opens the editor, where detection starts. So the first save already satisfies the
rule:

| Moment | What is stored | Snapshots |
| --- | --- | --- |
| "Create" pressed; the page saves | photographs, empty landmark sets | **1 — no score, coverage 0 %, every metric without a value** |
| a few seconds later: detection returns, the editor saves | landmarks, a score | 1 — the rule's ten minutes have just begun |
| the next nine minutes of corrections, each saved | corrected landmarks | 1 |
| the first save after the tenth minute | whatever the landmarks are by then | 2 — the first one with a score |

The test asserts each row with a controlled clock.

## 2. What a person sees because of it

1. **History** lists, for every new analysis, a snapshot with no score and 0 % coverage, made at the moment of
   creation. "Change since first" is "—": the first has nothing to subtract from.
2. **The dashboard shows no score for a new analysis.** The "Latest analysis" panel and every analysis card read
   the newest stored snapshot, not a live computation ("Each card reads the newest stored snapshot — never a live
   recomputation"). For at least ten minutes after creation — longer if no save falls after the tenth minute, and
   indefinitely if the person stops working before it — that snapshot is the empty one. The analysis has landmarks
   and a score; its card has neither.
3. **What the detector returned is never recorded.** The first snapshot with a score is taken at the first save
   after ten minutes, of the landmarks as they are then — after the person's corrections. There is no record of the
   detected state to compare the corrected one with, although "before and after my corrections" is the comparison
   Compare and History exist for.
4. The Settings label said "Freeze a snapshot each time you save". It is at most one in ten minutes.
   *Corrected on 2026-11-26, text only:* "Freeze a snapshot when changes are saved — at most one every 10 minutes".
   The rule is unchanged, and so is everything else in this document.

Not affected: a snapshot taken by hand (not held back by the empty one — tested); analyses created without a
photograph (no landmark set, no snapshot — tested); the switch in Settings (off means none — tested).

## 3. The questions the brief asks

| Question | Answer, with the reason |
| --- | --- |
| Is the empty snapshot a meaningful "initial state"? | No. It records nothing a person did or the app measured: no landmark, no value, no score. The time of creation is already `Analysis.createdAt`. |
| Should the first snapshot wait for the first successful detection? | It should wait for the first state that has a score. Detection is one way to get there; placing points by hand is another. Tying it to detection alone leaves the manual path without one. |
| What if detection fails? | Then there is no score, and nothing to snapshot. The first snapshot comes when hand-placed landmarks first give one — see the next row for when exactly. |
| What if the person places points by hand straight away? | The first save that has a score comes after very few points — one metric can have a value after two or three. A snapshot there would record "a score from one input". This is the case that separates the variants below. |

## 4. Variants

In every variant: **no stored snapshot is deleted or rewritten**, `AnalysisSnapshot` gains at most optional fields,
and an analysis made before the change opens and displays as it did (except where a variant says how an existing
empty snapshot is *shown*).

### A — take the first automatic snapshot when a score first exists

Change the rule's second line from "has a landmark set" to "has a score". Nothing else.

- New analysis with detection: no snapshot at creation; the save after detection makes the first one. It holds what
  the detector returned — effect 3 is cured, and effects 1 and 2 with it.
- Detection fails, or the person works by hand: the first snapshot is taken at the first save with any score,
  possibly from one or two inputs, and the ten minutes then hold back a better one. Effect 2 improves (the card
  shows a score, of a nearly empty state); the record itself is poor.
- Smallest change. One line and its tests.

### B — an explicit baseline after detection, and the timed rule only for states worth recording

Two rules instead of one:

1. When a detection run on an analysis **that has no snapshot yet** ends successfully and is stored, take one
   snapshot — the baseline, marked `origin: "detection"`.
2. The timed rule stays, with "has a score" in place of "has a landmark set", and additionally not before the
   analysis has a minimum to record. The honest candidates for that minimum are not a percentage: "every core
   landmark of at least one view is placed" (the editor already tracks this as *Core landmarks 23/23*), or simply
   "the person pressed Save or left the editor".

- With detection: the baseline is exactly the detected state, deliberately.
- By hand: no snapshot of three points; the first is taken when a view's core set is complete (or at the first
  explicit Save).
- Detection fails: as by hand.
- More to build and test than A; one optional field on the snapshot.

### C — keep making the empty snapshot, and say what it is

Leave the rule. Mark a snapshot that has no score as what it is and keep it out of the comparisons:

- History shows "Created — no landmarks yet" for it, without a score or coverage column; "Change since first" uses
  the first snapshot **that has a score**.
- The dashboard cards and "Latest analysis" read the newest snapshot that has a score, and fall back to "no score
  yet" only when there is none.
- Does nothing for effect 3: the detected state is still not recorded, and the ten minutes still start at creation.
- A display-only change; data and rule untouched. The least risk, and the least cured.

### D — A or B for new analyses, plus C's display rule for the empty snapshots that already exist

Analyses created before the change keep their empty first snapshot whichever rule is adopted. C's display rule is
what makes those read correctly; A or B is what stops new ones from being made. This is the combination that
addresses all four effects.

### Comparison

| | Effect 1: empty row in History | Effect 2: no score on the dashboard | Effect 3: detected state not recorded | Manual placement | Existing analyses | Size |
| --- | --- | --- | --- | --- | --- | --- |
| today | yes | yes, ≥ 10 min | yes | empty snapshot at creation | — | — |
| A | no new ones | cured | cured when detection ran | first snapshot may hold one input | old empty rows stay as they are | one condition |
| B | no new ones | cured | cured, explicitly | first snapshot at a complete core set | old empty rows stay as they are | two rules, one optional field |
| C | relabelled, kept | cured by reading the newest scored snapshot | **not cured** | unchanged | relabelled too | display only |
| D = B + C's display | no new ones; old ones relabelled | cured | cured | as B | read correctly | B + display |

### Recommendation

**D with B** — or D with A if the smaller change is preferred and the manual-placement weakness is accepted. Two
things in it are for the owner, not for me:

1. *What a snapshot is for.* If History is "the states I chose to keep", the baseline after detection is an addition
   nobody asked for; if it is "how this analysis developed", it is the missing first entry. B assumes the second.
2. *Whether an existing empty snapshot may be shown differently.* Relabelling it changes what History displays for
   analyses that already exist, without changing what is stored.

The Settings label ("each time you save") should say what the rule does in any case: "at most every ten minutes".
*Done on 2026-11-26* — the one part of this document that needed no decision, because it changes no behaviour.

## 5. Compatibility

- **Nothing is deleted.** No variant removes or rewrites a stored snapshot, and none adds a migration. The cap of 40
  snapshots per analysis is unchanged; an empty first snapshot keeps occupying one of the 40 until it ages out by
  the existing rule.
- **Old analyses.** Their empty first snapshot stays in `snapshots`. Under A and B alone it is displayed as today;
  under C or D it is displayed as "created, no landmarks yet" and skipped as a baseline. It is recognised by what it
  holds — `scores.raw === null` — not by a new field, so analyses and backups from any earlier version are covered.
- **`origin`** (variant B): optional, `"detection" | "auto" | "manual"`. A snapshot without it — every one stored so
  far — is shown without the distinction. Export and import carry it like any other field; an older build that
  imports a backup with it ignores it.
- **Compare** already takes any two snapshots; an empty one compares as "no value" throughout, as today.
- **The ten-minute interval** and the Settings switch are unchanged in every variant.

## 6. Tests for whichever variant is adopted

`tests/first-snapshot.test.ts` holds today's behaviour in tests named "today: …". They are replaced, not deleted
quietly: each line below says which of them it replaces.

Unit level (the real store over IndexedDB, controlled clock — the set-up of that file):

| # | Test | Variants | Replaces |
| --- | --- | --- | --- |
| 1 | creating an analysis as the "New analysis" page does stores **no** snapshot | A, B | "today: the save that creates the analysis makes a snapshot" |
| 2 | the first save after detection stores exactly one snapshot; its scores equal a computation of the detected landmarks; `origin` is `detection` (B) | A, B | "today: the detected state that follows is not recorded" |
| 3 | corrections saved within ten minutes add none; the first save after ten minutes adds one | A, B | second half of the same |
| 4 | detection fails (no landmarks stored): no snapshot, however many saves and however long | A, B | — |
| 5 | points placed by hand, one at a time, each saved: no snapshot until the stated minimum (A: first score; B: a complete core set or an explicit Save), then exactly one | A, B | — |
| 6 | a second detection on an analysis that already has a snapshot does not add a baseline | B | — |
| 7 | a snapshot by hand is taken at any time and does not reset or get blocked by the rule | all | "a snapshot taken by hand is not held back" (kept) |
| 8 | with the Settings switch off there is none | all | kept |
| 9 | an analysis stored with an empty first snapshot (a record written by the current build, kept as a fixture) loads with the same number of snapshots, in the same order, each deep-equal to what was stored | all | — |
| 10 | export → import → export of such an analysis is identical | all | — |
| 11 | the first-with-a-score rule: "change since first", the trend and the dashboard card use the newest / first snapshot that has a score; an analysis whose only snapshot is empty shows "no score yet" | C, D | — |
| 12 | two tabs on one analysis: detection finishing in one does not produce two baselines (the write that carries the snapshot is conditional like every other; the existing two-tab set-up of `tests/two-tabs.test.ts`) | B | — |

Browser level (`e2e/synthetic/`):

| # | Test | Variants |
| --- | --- | --- |
| 13 | import a photograph, wait for detection: History has one row for the analysis, with a score; the dashboard card shows that score at once | A, B, D |
| 14 | import with the model unavailable (the existing missing-model set-up): no History row; the card says there is no score yet | A, B, D |
| 15 | an analysis put into the store with an empty first snapshot (as today's build makes it): History labels the row, "change since first" has a value once a second snapshot exists | C, D |
| 16 | reload after the first snapshot: it is still one | all |

## 7. What was not done, and why

No rule was changed and no page was relabelled. The brief asks for variants and consent whenever the meaning of
History or what a person sees changes — and every variant changes one or the other.
