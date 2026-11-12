# Scoring semantics: what counts, what is missing, and why

**Status: proposal. No formula, weight or profile has been changed.** Each item below is a scoring rule and waits for
the owner's decision. Companion: [`landmark-visibility.md`](./landmark-visibility.md).

Numbers quoted for "today" come from the unit fixtures (`tests/fixtures.ts`: synthetic, near-ideal geometry) with
the built-in PSL profile. They show how the engine behaves, not how any face scores.

---

## 1. Five things the engine does today that it does not say

| # | Behaviour today | Where | Why it matters |
| --- | --- | --- | --- |
| 1 | A metric whose view was never imported is **not part of its pillar** — neither present nor missing. The same metric *is* counted as missing by a region that names it. | `engine.ts`: pillars are built from `results`; `compute.ts` creates no result for a metric without a view | With only a front photograph, 30 side metrics have no view: 9 are listed as missing (regions name them), **21 appear nowhere**, and the "Side harmony" pillar is empty with coverage 0 while four other pillars report 100 %. The `penalize` policy ignores all 30. |
| 2 | Overall coverage keeps **one weight per input**, and the last place that uses the input wins. | `engine.ts`: `unique.set(kind:id, contribution)` over pillars then regions | The figure depends on iteration order: 0.610 on the front-only fixture, 0.567 if the first place won; 0.740 against 0.704 with the side view added. |
| 3 | Under `renormalize`, missing inputs leave the score untouched. | `aggregate.ts` | The front-only fixture scores **9.35 / 10 from 61 % of the model**; with the side view added it scores 8.07 from 74 %. Fewer inputs, higher headline. |
| 4 | **Custom metrics are computed, shown, and never scored.** | `metricContribution` returns `null` for an id that is not in the registry; a `custom` category label exists | The UI lists them next to scored metrics without saying they cannot move anything. |
| 5 | A value measured on a three-quarter image is **relabelled as a front-view value**. | `compute.ts`: `cloneForView` | The view a number came from is provenance, and it is erased. |

And two about landmarks:

| # | Behaviour today | Effect |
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
better photo, place a point — and today all three are either "Missing landmarks" or silence.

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

What the headline does with it — **decision D1**, three options:

| Option | Front-only fixture (9.35 at 61 %) would show | Cost |
| --- | --- | --- |
| A. Score plus a visible "partial model" state below a threshold (say 80 % model coverage) | "9.35 — partial: 61 % of the model, no side view" | display only; no score changes |
| B. Score as a range: what it would be if every missing input scored at the profile's floor and at its ceiling | "9.35 (range if the missing 39 % were known: computed, not shown here)" | one more computation; honest about what is unknown |
| C. No headline below a minimum coverage | "Not enough of the model yet (61 %). Pillar scores below." | a rule that withholds a number |

Recommendation: A now (it changes no number), B when the sensitivity work on the roadmap is done. C is the strict
choice; it is defensible, and it is the one that most changes what users see.

## 5. Custom metrics

| Option | Behaviour | Note |
| --- | --- | --- |
| A. Keep them out, say so | every custom metric carries "not scored"; the Scoring page lists them in their own block | status quo made honest; no score changes |
| **B. Opt-in per metric** | a custom metric with a reference band and `scored: true` enters the `custom` pillar; the pillar's weight lives in the profile and defaults to 0 | a metric without a band cannot produce a score and stays `not-scored`; old analyses are unchanged until someone opts in |
| C. Always scored when a band exists | adding a formula changes the score | surprising; not recommended |

Recommendation: A immediately (a label), B as the feature. The engine change for B is small — let a contribution be
built from a custom result — but it is a scoring rule, and the snapshot must store the formula it was computed with
(snapshots already clone the profile; the custom definitions would have to travel too).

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

## 9. Worked examples

"Today" is the engine at 0.5.1. "Proposed" assumes the recommendations above (D1-A, D2 exempt, custom A, adjusted = 1,
estimates display-only).

**1. Front photograph only, all points placed** (the front-only fixture)

| | Today | Proposed |
| --- | --- | --- |
| Score | 9.35 / 10 | 9.35 / 10 — unchanged |
| Coverage | "61 %" (57 % had the other weight of each input been taken) | model coverage lower than today's figure, because all 30 side metrics count; photo coverage: the 32 unrated features are what is left to do |
| Pillars | "Side harmony": empty, coverage 0; the other metric pillars 100 % | "Side harmony": 19 inputs, all `no-view`; angularity and dimorphism show their side metrics as `no-view` too |
| What the user reads | "41 inputs missing": 32 features and 9 of the 30 side metrics, the latter as "Missing landmarks" | "partial model — 30 inputs need a side photograph, 32 features are not rated" |

**2. Front and side; gonion not placed on the side image**

| | Today | Proposed |
| --- | --- | --- |
| Gonial angle | missing, "Missing landmarks" | `missing-landmark`: "needs gonion on the side image" |
| Every other side metric | measured | measured |
| Coverage | one figure | model and photo coverage both just below full — the gap is one point, and it says which |

**3. Front photograph, head turned 14°**

| | Today | Proposed |
| --- | --- | --- |
| Symmetry metrics | computed and scored; values inflated by the turn | `out-of-range`: "needs a turn below 5°; this image is at 14°" |
| Bizygomatic / bigonial ratios | computed from an extrapolated far side, scored at full weight | `estimated` (inside the 20° warning band), shown, not scored |
| Thirds and other vertical ratios | measured | measured — unchanged |
| Score | includes pose artefacts | from the inputs the image supports; lower coverage; "re-shoot facing the camera" |

**4. Three-quarter photograph only**

| | Today | Proposed |
| --- | --- | --- |
| The 44 "front + three-quarter" metrics | computed as if frontal (× 0.79 reliability), labelled as front-view values, scored | mostly `out-of-range`; a few vertical ratios `measured` |
| Headline | a full-looking score | a score from a handful of inputs with a "partial model" state — or none under D1-C |

**5. A custom metric "jaw width / mouth width"**

| | Today | Proposed (A, then B) |
| --- | --- | --- |
| Without a reference band | value shown among scored metrics | value shown, labelled `not-scored` |
| With a band and `scored: true` | value and a score shown; the score goes nowhere | enters the `custom` pillar with the pillar's profile weight |

## 10. What would change numerically, per decision

| Decision | Recommended | Changes a score? | Changes coverage? |
| --- | --- | --- | --- |
| D1 headline under partial coverage | A: visible "partial" state | no | no (displays two figures instead of one) |
| D2 `penalize` and missing photographs | exempt by default | only for profiles using `penalize`: unchanged from today | pillar coverage falls where a view is missing |
| D3 custom metrics | A now, B later | A: no. B: only after opting in | B: yes, for the `custom` pillar |
| D4 estimated inputs | display-only | yes — inputs that rest on extrapolated points stop counting | yes |
| D5 `adjusted` confidence = 1 | yes | second decimal | no |
| D6 keep the source view on a result | yes | no | no |
| D7 pillars enumerate the profile's inputs | yes | no under `renormalize` | yes |

## 11. Compatibility

- Engine version 0.6.0 when any rule that moves a number is adopted; display-only items can ship under 0.5.x.
- Snapshots are not rewritten; they keep the engine version and the report shape they were made with.
- New profile fields (`penalizeMissingViews`, `trustWeights.estimated`, a weight for the `custom` pillar) default to
  today's behaviour, so an existing profile scores the same until someone changes it.
- The AI grounding and the exports use the same states and sentences as the UI, so no channel can describe an input
  differently from another.

## 12. Order of work, once decided

1. States and reasons (`no-view`, `missing-landmark`, `unrated`, `not-scored`) in `ScoreReport`; pillars enumerate the
   profile's inputs; two coverage figures per layer. No score changes under `renormalize`. Tests: every fixture's
   scores identical to 0.5.1.
2. "Partial model" state in the headline (D1-A); custom metrics labelled `not-scored`; source view kept.
3. `adjusted` confidence (D5). Engine 0.6.0.
4. With the visibility work: `estimated` and `out-of-range`, `trustWeights.estimated` (D4).
5. Custom metrics opt-in (D3-B).
