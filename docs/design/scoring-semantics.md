# Scoring semantics: what counts, what is missing, and why

**Status (2026-11-17): the part that moves no score is built — engine 0.5.2. Everything that moves a score is still a
proposal and waits for the owner's decision.** Companion: [`landmark-visibility.md`](./landmark-visibility.md).

**2026-11-22:** D2, D5 and the 80 % "partial" label were worked through with numbers in
[`scoring-decisions.md`](./scoring-decisions.md) — what each choice does to a score on four sets of photographs,
asserted by `tests/scoring-decisions.test.ts`. Still nothing built. Where that document and this one differ, that
one is the later: it withdraws this document's recommendation of confidence 1 for a corrected landmark (§6) and of
"exempt by default" for a missing photograph (§3), and it shows two cases in which the 80 % label misleads (§4).

| Decision | Status | Where |
| --- | --- | --- |
| D7 — a pillar lists every input the profile asks for | **built in 0.5.2** | §3 |
| D1-A — "partial model" next to the score | **built in 0.5.2** (threshold 0.8, a label only) | §4 |
| Two coverage figures, computed per layer | **built in 0.5.2** — `ScoreReport.coverage` changed meaning and value | §4 |
| D3-A — custom metrics labelled "not scored" | **built in 0.5.2** | §5 |
| D6 — the photograph a value was measured on is kept | **built in 0.5.2** | §8 |
| D2 — `penalize` and a missing photograph | **built only as far as no score moves**; the rule itself is open — variants with numbers: `scoring-decisions.md` §2 | §3 |
| D5 — the confidence of a corrected landmark | **not built** — moves scores (by hundredths, measured); five variants with numbers: `scoring-decisions.md` §3 | §6 |
| D4, `estimated`, `out-of-range` | **not built** — depend on the visibility work, which is not approved | §7 |
| D1-B / D1-C, D3-B | not built | §4, §5 |

The evidence that 0.5.2 moved no score is `tests/score-golden.test.ts`: 216 scenarios (three built-in profiles × six
policies × ten landmark situations, plus rated features, overrides and custom metrics) compared bit for bit with a
record made by engine 0.5.1 (`tests/golden/scores-0.5.1.json`, recorded from commit `a820473`). Compared are the
overall score with its display value, label and tier, both layer scores, every pillar and region score with its
weight, the provenance mix, every input that has a score (weight, score, reliability), every input of a region, and
every absent pillar input that 0.5.1 could penalise. It is evidence for these scenarios — the built-in profiles and
the policies a profile can set — not a proof for every profile someone could write.

Numbers quoted below come from the unit fixtures (`tests/fixtures.ts`: synthetic, near-ideal geometry) with the
built-in PSL profile and default settings. They show how the engine behaves, not how any face scores.

---

## 1. Five things engine 0.5.1 did without saying so

"0.5.1" is the engine before this work; the last column says what 0.5.2 does about each.

| # | Behaviour in 0.5.1 | Where | Why it matters | In 0.5.2 |
| --- | --- | --- | --- | --- |
| 1 | A metric whose view was never imported is **not part of its pillar** — neither present nor missing. The same metric *is* counted as missing by a region that names it. | `engine.ts`: pillars are built from `results`; `compute.ts` creates no result for a metric without a view | With only a front photograph, 30 side metrics have no view: 9 are listed as missing (regions name them), **21 appear nowhere**, and the "Side harmony" pillar is empty with coverage 0 while four other pillars report 100 %. The `penalize` policy ignores all 30. | **Listed**: all 30 appear in their pillars and in *Missing inputs* as `no-view`. Still not penalised (§3). |
| 2 | Overall coverage keeps **one weight per input**, and the last place that uses the input wins. | `engine.ts`: `unique.set(kind:id, contribution)` over pillars then regions | The figure depends on iteration order: 0.610 on the front-only fixture, 0.567 if the first place won. | **Replaced** by coverage per layer, blended like the score (§4). |
| 3 | Under `renormalize`, missing inputs leave the score untouched. | `aggregate.ts` | The front-only fixture scores **9.35 / 10**; with the side view added it scores 8.07. Fewer inputs, higher headline. | **Unchanged, and now said**: the 9.35 is shown as "partial — 55 % of the model" (§4). |
| 4 | **Custom metrics are computed, shown, and never scored.** | `metricContribution` returns `null` for an id that is not in the registry; a `custom` category label exists | The UI lists them next to scored metrics without saying they cannot move anything. | **Labelled** "not scored" wherever they are shown (§5). |
| 5 | A value measured on a three-quarter image is **relabelled as a front-view value**. | `compute.ts`: `cloneForView` | The view a number came from is provenance, and it is erased. | **Kept**: `MetricResult.sourceView` (§8). |

And two about landmarks, both unchanged in 0.5.2:

| # | Behaviour | Effect |
| --- | --- | --- |
| 6 | A detected point corrected by a person becomes `adjusted` and keeps the detector's confidence (0.92). A point placed from scratch gets 1. | Reliability factor 0.94 instead of 1.0; under reliability weighting the metric's weight is × 0.961 instead of × 1. Small, but it says a human correction is worth less than a human placement. |
| 7 | There is no state between "present" and "missing". | An extrapolated far-side point counts exactly like a measured one (see the visibility proposal). |

## 2. One vocabulary for the state of an input

An *input* is one metric or one feature rating that a profile gives weight to. Proposed: every input is in exactly one
state, the same in pillars, regions, coverage, the missing list, the AI grounding and exports.

| State | Meaning | Can the user fix it in this analysis? | Example reason shown |
| --- | --- | --- | --- |
| `measured` | value from landmarks that were observed (detected or placed by a person) | — | — |
| `estimated` | value computed, but at least one landmark is `estimated` and the metric tolerates that | re-shoot, or place the point where it is visible | "uses the far-side gonion, which is not directly visible at 12°" |
| `rated` / `overridden` | feature rating, or a manual override of a value or score | — | — |
| `missing-landmark` | the view exists and suits the metric, a required point is not placed | **yes**: place the point | "needs menton" |
| `out-of-range` | the view exists, but its pose is outside what the metric's construction allows | re-shoot | "left–right comparison needs a head turn below 5°; this image is at 14°" |
| `no-view` | the photograph this metric needs was never imported | **yes**: add the photograph | "needs a side photograph" |
| `unrated` | feature without a rating | **yes**: rate it | "not rated" |
| `not-scored` | computed, but the profile gives it no way into the score | change the profile | "custom metric without a reference band" |

`no-view`, `out-of-range` and `missing-landmark` are three different sentences to the user — add a photo, take a
better photo, place a point — and in 0.5.1 all three were either "Missing landmarks" or silence.

**Status (0.5.2).** Built: `measured`, `overridden`, `rated`, `missing-landmark`, `no-view`, `unrated`, `not-scored`
(`InputState` in `src/domain/scoring/types.ts`). Every contribution, every row of *Missing inputs*, the AI grounding and
the exports carry the state and one sentence. **Not produced**: `estimated` and `out-of-range` — they belong to the
visibility work.

The sentences, as the engine writes them:

| State | Sentence |
| --- | --- |
| `no-view` | "Needs a side photograph." / "Needs a front or three-quarter photograph." |
| `missing-landmark`, the photograph has landmarks | "Not placed on the side image: Gonion." — the landmarks are named, three at most, then "and 2 more" |
| `missing-landmark`, the photograph has none yet | "No landmarks on the side photograph yet." |
| `unrated` | "Not rated." |
| `not-scored` | "Custom metrics are shown for reference. No profile gives them weight, so they cannot change a score." |

On a profile only one side of the face is in view, and every side metric reads whichever of a left/right pair is
placed. So there a pair is one landmark — "Gonion", not "Left gonion, Right gonion" — and the absent half is not
asked for when the other is placed. A test holds that for every side metric in the registry.

## 3. Missing photograph versus missing point

Proposal: **a pillar enumerates the inputs the profile asks for**, not the results that happen to exist. Then:

| | Missing point on an existing photograph (`missing-landmark`) | No photograph for that view (`no-view`) |
| --- | --- | --- |
| Listed in the pillar and in *Missing inputs* | yes (today: yes) | yes (today: only through regions) |
| Counted in model coverage (§4) | yes | yes |
| `renormalize` policy | dropped from the average (as today) | dropped from the average (as today) |
| `penalize` policy | penalised (as today) | **decision D2**: penalised too, or exempt |
| Suggested action in the UI | "place menton" | "add a side photograph" |

Why D2 is a real choice: penalising an absent photograph makes a front-only analysis score low until the profile
image is added — arguably right for a model that claims to judge a profile; exempting it keeps a front-only analysis
comparable with other front-only analyses. Recommendation: exempt by default, and let coverage (§4) carry the
message. A profile can opt in with `penalizeMissingViews`.

Numerically, for the fixtures under `renormalize`, nothing changes in the score; the pillar coverage figures drop,
because side-only metrics start to count as missing in their pillars.

**Status (0.5.2).** D7 is built: a pillar lists every metric of its category. D2 is built **only as far as no score
moves**, which leaves 0.5.1's behaviour in place and makes it visible:

| Where | A metric that was not evaluated on any view (no photograph, or a photograph with no landmark set) | A metric that was evaluated and has no value (a point is not placed) |
| --- | --- | --- |
| Pillar | listed, counted in coverage, **never aggregated** — so `penalize` does not penalise it (0.5.1: not in the pillar at all) | aggregated; `penalize` penalises it (as 0.5.1) |
| Region | aggregated; **`penalize` penalises it**, a missing photograph included (as 0.5.1) | aggregated; `penalize` penalises it (as 0.5.1) |

So under `penalize` a pillar exempts a missing photograph and a region does not. That is not a decision; it is what
0.5.1 did, kept because either way of making it consistent changes scores for profiles that use `penalize`. The
decision D2 is still open, and no `penalizeMissingViews` field exists. The built-in profiles use `renormalize`, where
the question does not arise.

## 4. Coverage: two questions, two numbers

Today one figure answers two questions badly. Proposed:

| Number | Question | Definition |
| --- | --- | --- |
| **Model coverage** | "How much of this scoring model was evaluated at all?" | weight of `measured` + `rated` inputs ÷ weight of every input the profile asks for |
| **Photo coverage** | "How complete is the work on the photographs I supplied?" | the same, but leaving `no-view` inputs out of the denominator |

Both are computed **per layer** — pillars with pillar weights, regions with region weights — and blended with the
profile's `layerBlend`, exactly as the score itself is. That removes the "last place wins" ambiguity (item 2): an
input is weighed where it is used, with the weight it has there. `estimated` inputs are a third bucket, shown as such
and counted in neither numerator unless the profile trusts estimates.

**Status (0.5.2): built as defined above**, except the `estimated` bucket. `ScoreReport.coverage` is model coverage;
`ScoreReport.photoCoverage` is new; pillars and regions carry both. A view counts as supplied when the analysis holds
a photograph in that role or landmarks for it — so a side photograph nobody has marked lowers photo coverage, because
that work is left to do.

| Fixture (PSL, default settings) | Score | Coverage 0.5.1 | Model coverage 0.5.2 | Photo coverage 0.5.2 | Missing inputs 0.5.1 → 0.5.2 |
| --- | --- | --- | --- | --- | --- |
| Front only | 9.35 | 61.0 % | **55.1 %** | 71.2 % | 41 → 62 (30 need a side photograph, 32 features unrated) |
| Front and side | 8.07 | 74.0 % | 74.2 % | 74.2 % | 33 → 33 |
| Front, and a side photograph nobody has marked | 9.35 | — | 55.1 % | 55.1 % | 62 (30 missing landmarks, 32 unrated) |
| Three-quarter only | 9.28 | — | 41.8 % | 65.2 % | 79 (30 need a side photograph, 17 a front one, 32 unrated) |
| No landmarks | none | 0 % | 0 % | 0 % | 73 → 123 |

**`ScoreReport.coverage` therefore has a new definition and other values than in 0.5.1.** A snapshot keeps the figure
its engine computed; the two cannot be compared or averaged. The app tells them apart by the presence of
`photoCoverage` (`hasModelCoverage`), marks the older ones "older count" on the History and Scoring pages, and leaves
them out of the dashboard's mean.

What the headline does with it — **decision D1**, three options:

| Option | Front-only fixture (9.35 at 61 %) would show | Cost |
| --- | --- | --- |
| A. Score plus a visible "partial model" state below a threshold (say 80 % model coverage) | "9.35 — partial: 61 % of the model, no side view" | display only; no score changes |
| B. Score as a range: what it would be if every missing input scored at the profile's floor and at its ceiling | "9.35 (range if the missing 39 % were known: computed, not shown here)" | one more computation; honest about what is unknown |
| C. No headline below a minimum coverage | "Not enough of the model yet (61 %). Pillar scores below." | a rule that withholds a number |

Recommendation: A now (it changes no number), B when the sensitivity work on the roadmap is done. C is the strict
choice; it is defensible, and it is the one that most changes what users see.

**Status (0.5.2): A is built.** `ScoreReport.partial` is true when there is a score and model coverage is below
`PARTIAL_MODEL_THRESHOLD` = 0.8. It is a label: no number depends on it and nothing is withheld. The Scoring page
shows a notice with what would supply the rest ("Add a side photograph: 30 inputs need one."); the dial, the
overview, the printed report, the comparison, the dashboard, the AI grounding and the Markdown export carry the same
words. Two things to know about the threshold:

- 0.8 is this document's "say 80 %", not a measured value. `scoring-decisions.md` §4 shows what it costs: a
  front-only analysis with every feature rated reads 80.5 % and loses the label with no side photograph at all; two
  analyses one rating apart both print "80%", one labelled partial and one not. A replacement without a threshold is
  proposed there.
- The front-and-side fixture is partial too (74 %): the 32 features are unrated, and the PSL profile gives them weight.
  With the built-in profiles a score stops being partial only once most features are rated.

## 5. Custom metrics

| Option | Behaviour | Note |
| --- | --- | --- |
| A. Keep them out, say so | every custom metric carries "not scored"; the Scoring page lists them in their own block | status quo made honest; no score changes |
| **B. Opt-in per metric** | a custom metric with a reference band and `scored: true` enters the `custom` pillar; the pillar's weight lives in the profile and defaults to 0 | a metric without a band cannot produce a score and stays `not-scored`; old analyses are unchanged until someone opts in |
| C. Always scored when a band exists | adding a formula changes the score | surprising; not recommended |

Recommendation: A immediately (a label), B as the feature. The engine change for B is small — let a contribution be
built from a custom result — but it is a scoring rule, and the snapshot must store the formula it was computed with
(snapshots already clone the profile; the custom definitions would have to travel too).

**Status (0.5.2): A is built.** `ScoreReport.notScored` lists every custom metric with its value. The Scoring page
shows them in a block of their own ("Computed, not scored"), metric tables and the metric detail carry a "not scored"
label, and the metric library, the AI grounding and the exports say the same. A custom metric with a reference band
still shows a score of its own; that score goes nowhere, and the label says so. B is not built.

## 6. Confidence of landmarks a person corrected

| Source | Today | Proposed |
| --- | --- | --- |
| `manual` (placed from scratch) | 1 | 1 |
| `custom` | 1 | 1 |
| `adjusted` (detected, then moved by a person) | the detector's value, e.g. 0.92 | **1** — a person looked at it and put it there |
| `detected` | 0.92 / 0.87 / lower for a few groups | by measured pose (visibility proposal §7) |

`source` stays `adjusted`, so provenance still says "detected, then corrected". The nudge code's ternary with two
identical branches is where this was evidently meant to happen and did not.

A caveat that belongs here rather than in a footnote: confidence 1 means "placed by a person", not "exact". Two
careful people disagree by a pixel or more. That uncertainty is the sensitivity analysis on the roadmap (perturb each
landmark, report the interval), not something to hide inside the confidence value.

Effect if adopted: a metric built only from adjusted points gains 6 % reliability (0.94 → 1.0) and, under reliability
weighting, 4 % weight. Scores move in the second decimal at most; they do move, so it is a rule.

**Status: not built — and "1" is no longer the recommendation.** `scoring-decisions.md` §3 measured the effect (at
most 0.51 of 100 on the cases tried, in either direction) and sets "1" beside four other rules: a drag is not
evidence that a point is exact, or that it was visible. It also found that the detector's value is a constant from a
table, not a measurement, and that the pages' "low confidence" mark can never appear with it. What follows is the
text as it stood.

It moves scores, so it is outside 0.5.2. It needs a plan of its own before any code: which
stored analyses change and by how much (a numeric-impact test over the scenario set of `tests/score-scenarios.ts`,
with adjusted points added), an engine version that says so (0.6.0), and what a snapshot made before it shows.

## 7. Estimated and unavailable landmarks

Follows the visibility proposal; stated here because it is scoring.

| Landmarks of a metric | Metric state | In the score |
| --- | --- | --- |
| all observed, pose inside the metric's range | `measured` | yes |
| at least one `estimated`, metric tolerates it, pose inside the range | `estimated` | **decision D4**: no (default), or with `trustWeights.estimated` < 1 |
| at least one `estimated`, metric does not tolerate it | `missing-landmark` — "not visible in this image" | no |
| any `unavailable` | `missing-landmark`, or `out-of-range` when the pose is the cause | no |
| pose outside the metric's range | `out-of-range` | no |

The provenance mix gains an `estimated` share next to measured / manual / AI, so the explanation trail can say
"12 % of the score's weight rests on estimated points" — or, with the default, "0 %; 9 inputs are estimated and left
out".

Recommendation for D4: default 0 (display-only). An estimate that silently carries weight is the defect this whole
proposal exists to remove; a profile that wants estimates can say so in one visible field.

## 8. The view a value came from

Keep two fields on a result: `view` — the photograph it was measured on — and the metric's canonical view, used only
for grouping. The UI then says "measured on the three-quarter image" where that is the case. With the visibility
proposal most such values become `out-of-range` anyway; until then, the label at least stops claiming a front view.

**Status (0.5.2): built, with the fields the other way round.** `MetricResult.view` stays the view a result is filed
under — changing its meaning would have broken every reader of stored results — and the new optional
`MetricResult.sourceView` holds the photograph the value was measured on when that differs. 44 metrics can be read
from a three-quarter image; tables, the metric detail, the AI grounding and the CSV (`measured_on`) say so. Results
stored before 0.5.2 have no `sourceView` and cannot be told apart after the fact.

## 9. Worked examples

"0.5.1" is the engine before this work. "0.5.2" is what the engine does now, computed from the fixtures. "Proposed"
marks what still depends on a decision that has not been taken.

**1. Front photograph only, all points placed** (the front-only fixture)

| | 0.5.1 | 0.5.2 |
| --- | --- | --- |
| Score | 9.35 / 10 | 9.35 / 10 — unchanged, shown as "partial · 55 % of the model" |
| Coverage | "61 %" (57 % had the other weight of each input been taken) | model coverage 55.1 %, photo coverage 71.2 % — the 32 unrated features are what is left to do on the photograph supplied |
| Pillars | "Side harmony": empty, coverage 0; the other metric pillars 100 % | "Side harmony": 0 of 19, all `no-view`; angularity 7 of 13 (48 %), dimorphism 5 of 10 (46 %) — their side metrics are listed as `no-view` |
| What the user reads | "41 inputs missing": 32 features and 9 of the 30 side metrics, the latter as "Missing landmarks" | "Partial model: 55% of it was evaluated — 30 inputs need a side photograph, 32 features are not rated." |

**2. Front and side; gonion not placed on the side image**

| | 0.5.1 | 0.5.2 |
| --- | --- | --- |
| Gonial angle | missing, "Missing landmarks" | `missing-landmark`: "Not placed on the side image: Gonion." |
| The other metrics that read the gonion | missing, "Missing landmarks" | the same sentence — 8 inputs in all (the gonial angle is scored twice, for angularity and for dimorphism), each with the pillars and regions that wait for it |
| Every other side metric | measured | measured |
| Coverage | one figure | model and photo coverage both 68.9 %; the action reads "Place the missing landmarks: 9 inputs have no value yet." (8 read the gonion; the fixture also lacks one point of cheek depth) |
| Score | 8.44 | 8.44 — unchanged. It is *higher* than with the gonion placed (8.07): item 3 of §1, which a label does not cure |

**3. Front photograph, head turned 14°** — not built; depends on the visibility work

| | Today (0.5.2, as 0.5.1) | Proposed |
| --- | --- | --- |
| Symmetry metrics | computed and scored; values inflated by the turn | `out-of-range`: "needs a turn below 5°; this image is at 14°" |
| Bizygomatic / bigonial ratios | computed from an extrapolated far side, scored at full weight | `estimated` (inside the 20° warning band), shown, not scored |
| Thirds and other vertical ratios | measured | measured — unchanged |
| Score | includes pose artefacts | from the inputs the image supports; lower coverage; "re-shoot facing the camera" |

**4. Three-quarter photograph only**

| | 0.5.1 | 0.5.2 | Proposed, with the visibility work |
| --- | --- | --- | --- |
| The 44 "front + three-quarter" metrics | computed as if frontal (reliability × 0.79), labelled as front-view values, scored | computed and scored exactly as before; **labelled "measured on the three-quarter image"** | mostly `out-of-range`; a few vertical ratios `measured` |
| The other 47 metrics | 17 front-only metrics appear nowhere; side metrics as in example 1 | `no-view`: "Add a side photograph: 30 inputs need one." and "Add a front photograph: 17 inputs need one." | the same |
| Headline | 9.28, a full-looking score | 9.28 — "partial · 42 % of the model"; photo coverage 65 % | a score from a handful of inputs — or none under D1-C |

**5. A custom metric "jaw width / mouth width"**

| | 0.5.1 | 0.5.2 (D3-A) | Proposed (D3-B) |
| --- | --- | --- | --- |
| Without a reference band | value shown among scored metrics | value shown, labelled "not scored", listed under "Computed, not scored" | the same |
| With a reference band | value and a score shown; the score goes nowhere | value and its own score shown, labelled "not scored"; the overall score is the same with or without it | with `scored: true`, enters the `custom` pillar with the pillar's profile weight |

## 10. What would change numerically, per decision

| Decision | Recommended | Changes a score? | Changes coverage? | Status |
| --- | --- | --- | --- | --- |
| D1 headline under partial coverage | A: visible "partial" state | no | no (displays two figures instead of one) | **A built (0.5.2)** |
| D2 `penalize` and missing photographs | exempt by default | only for profiles using `penalize`: unchanged from today | pillar coverage falls where a view is missing | **partly**: pillars exempt, regions penalise, as 0.5.1 did; the rule is open (§3) |
| D3 custom metrics | A now, B later | A: no. B: only after opting in | B: yes, for the `custom` pillar | **A built (0.5.2)**; B open |
| D4 estimated inputs | display-only | yes — inputs that rest on extrapolated points stop counting | yes | open; needs the visibility work |
| D5 `adjusted` confidence = 1 | yes | second decimal | no | open; needs a plan with numeric-impact tests |
| D6 keep the source view on a result | yes | no | no | **built (0.5.2)** as `sourceView` |
| D7 pillars enumerate the profile's inputs | yes | no under `renormalize` | yes | **built (0.5.2)**; no score moved under any policy tested |

## 11. Compatibility

- Engine version 0.6.0 when any rule that moves a number is adopted; display-only items ship under 0.5.x — **0.5.2 is
  that release**.
- Snapshots are not rewritten; they keep the engine version and the report shape they were made with. A snapshot made
  by 0.5.1 has one coverage figure, counted the old way, no states and no `sourceView`; the app shows what it has and
  marks its coverage "older count". Nothing is reconstructed.
- Everything 0.5.2 added to `ScoreReport`, `Contribution`, `MissingInput`, `MetricResult` and the snapshot summary is
  an optional field, so a stored 0.5.1 report still type-checks and renders. One field changed meaning without changing
  name: `coverage`.
- The CSV export gained two columns at the end, `measured_on` and `state`. A reader that addresses columns by position
  is unaffected; one that expects an exact header row is not.
- New profile fields (`penalizeMissingViews`, `trustWeights.estimated`, a weight for the `custom` pillar) default to
  today's behaviour, so an existing profile scores the same until someone changes it.
- The AI grounding and the exports use the same states and sentences as the UI, so no channel can describe an input
  differently from another.

## 12. Order of work, once decided

1. **Done (0.5.2).** States and reasons (`no-view`, `missing-landmark`, `unrated`, `not-scored`) in `ScoreReport`;
   pillars enumerate the profile's inputs; two coverage figures per layer. No score changes under any policy. Tests:
   216 scenarios identical to 0.5.1.
2. **Done (0.5.2).** "Partial model" state in the headline (D1-A); custom metrics labelled `not-scored`; source view
   kept.
3. `adjusted` confidence (D5). Engine 0.6.0. **Needs its own plan first** (§6).
4. With the visibility work: `estimated` and `out-of-range`, `trustWeights.estimated` (D4).
5. Custom metrics opt-in (D3-B).
