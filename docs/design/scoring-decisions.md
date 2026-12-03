# Scoring: three decisions that are still open, with what each choice would do to a score

**Status (2026-12-03): decided; D2 and D1-A are built in engine 0.6.0, D5 follows.** The owner chose D2 variant C
as the default, with variant B as a per-profile switch (`ScoringProfile.penalizeMissingViews: false`); D1-A is replaced
by counted inputs (P1, "from 61 of 123 inputs · …", on every screen) and the two ends of the score (P2, Scoring page
only). D5 is variant F: a corrected landmark's confidence becomes at least 0.92 when it is next corrected. The text
below is the analysis as it stood on 2026-11-22; the figures describe the 0.5 rule and the variants, and
`tests/scoring-decisions.test.ts` still asserts them. `tests/score-golden.test.ts` holds what 0.5.1 produced
(unchanged except where D2 moves a `penalize` score) and `tests/score-golden-0.6.0.test.ts` what 0.6.0 produces.

It continues [`scoring-semantics.md`](./scoring-semantics.md) for three of its open items:

| Item | Question | Section |
| --- | --- | --- |
| D2 | Under the `penalize` policy, is a photograph that was never added penalised? Today a region says yes and a pillar says no. | §2 |
| D5 | What confidence does a landmark carry after a person has corrected it? Today: the value the detector's table gave it. | §3 |
| D1-A | A score is labelled "partial" below 80 % model coverage. The 80 is nobody's measurement. | §4 |

## 1. Where the numbers come from

Every figure below is asserted by `tests/scoring-decisions.test.ts` (26 tests), so this document cannot drift from the
engine: a figure that stops being true fails there.

- **Nothing is computed by a changed engine.** D2 and the score range are a second aggregation of the inputs the
  engine reports (`ScoreReport.pillars[].contributions`, `regions[].contributions`), done with the engine's own
  `aggregateScores` in `tests/scoring-variants.ts`. Before any variant is trusted, the same code is run with
  today's rule and compared with the engine: 180 cases (three built-in profiles × `renormalize`, `penalize` 40,
  `penalize` 0 × two faces × ten situations), every pillar, region, layer and overall score equal to nine decimals.
  D5 needs no second aggregation: a variant is the same analysis with other confidence values on the corrected
  points, run through the unmodified engine.
- **Two faces, both synthetic.** *Ideal* is the unit fixture of `tests/fixtures.ts` — the one the scoring design
  quotes (9.35 with a front photograph, 8.07 with a side one added). *Uneven* is the same fixture with every landmark
  moved by up to 14 px each way (image 1000 × 1200), from a fixed seed. Their metric scores are spread out — of 90
  scored metrics at least 25 are under 50 and at least 50 are at 100 — so a change of weights has something to move.
  They show how the engine behaves. They are not faces, and no figure here says how a face scores.
- **Scales.** PSL Assessment is shown on 1–10 with two decimals; Proportion Analysis and Angularity Focus on 0–100
  with one. "Raw" is the engine's internal 0–100.
- **Default settings**, as in the scoring design: no reference sex chosen. (The golden record of
  `score-golden.test.ts` uses `male`; its front-only fixture reads 9.17.)

### The four sets of photographs are two

The brief asks for: front only; front + side; front + three-quarter; the full set. For every score these are two
cases, not four:

| Set | Scores as |
| --- | --- |
| front | — |
| front + three-quarter | **front** — identical score, coverage and missing inputs |
| front + side | — |
| front + three-quarter + side | **front + side** — identical |

No metric has the three-quarter view as its own. 44 metrics *can* be read from a three-quarter image
(`views: ["front", "threeQuarter"]`), 17 only from a front one, 30 only from a side one; when a front photograph
exists, `computeAnalysis` takes the front result for all 44. So a three-quarter photograph beside a frontal one
changes no score, no coverage figure and no missing input — tested under three profiles and three policies, on both
faces. It counts only when there is no front photograph (9.28 on the fixture, `scoring-semantics.md` §9).

That is not an open decision, but it is something a person adding a third photograph would want to know, and no
page says it.

## 2. D2 — `penalize` and a photograph that was never added

### What happens today

`penalize` is a profile setting ("penalise missing", with a penalty score, default 40). No built-in profile uses it;
it applies to a profile somebody has edited. The Scoring page then says "Missing inputs: 62 — penalised at 40".
That sentence is not true of every one of the 62:

| An input that has no score because… | In a pillar | In a region |
| --- | --- | --- |
| a landmark is not placed on a photograph that has landmarks (`missing-landmark`) | penalised | penalised |
| the photograph exists and nobody has marked it (`missing-landmark`, "No landmarks on the side photograph yet") | **not penalised** | penalised |
| the photograph was never added (`no-view`) | **not penalised** | penalised |
| a feature is not rated (`unrated`) | penalised | penalised |

The cause is mechanical, not a rule anybody chose: a pillar aggregates the metrics that were *evaluated*, and a
metric of a view without landmarks is never evaluated; a region aggregates the inputs it names. Engine 0.5.2 kept
this on purpose, because either way of making it consistent moves scores (`scoring-semantics.md` §3).

Two consequences:

1. **One profile, two answers.** With a front photograph only, PSL under `penalize` 40: the pillar layer is 83.02
   (the 30 side inputs exempt, "Side harmony" has no score and drops out), the region layer 69.20 (the same inputs,
   where a region names them, at 40).
2. **A profile without regions never penalises a missing photograph.** Proportion Analysis and Angularity Focus
   have a pillar layer only. Proportion with a front photograph scores 91.7 under `renormalize`, under `penalize` 40
   and under `penalize` 0 alike — the policy has no effect at all, although 25 of its inputs are missing.

### The variants

| | Rule | In words |
| --- | --- | --- |
| **A** | today | a region penalises a missing photograph, a pillar does not; an unmarked photograph likewise |
| **B** | exempt in both layers | `penalize` is about the photographs that were supplied: a view that was never added costs nothing anywhere; everything absent on a photograph that exists — unmarked ones included — is penalised everywhere |
| **C** | penalise in both layers | `penalize` means what the page says: every input the profile asks for and that has no score counts as the penalty score |
| **D** | a switch on the profile (`penalizeMissingViews`) | B or C per profile; the numbers are those of B or C |

Under `renormalize` — every built-in profile — all four are the same number: no variant touches a score there
(tested on every profile, face and set of photographs).

### What each would do

PSL Assessment, **`penalize` with penalty 40**, 1–10 scale. "As shipped" is the same analysis under `renormalize`,
for orientation.

| Photographs | As shipped | A — today | B — exempt | C — penalise |
| --- | ---: | ---: | ---: | ---: |
| *Ideal face* | | | | |
| front | 9.35 | 7.66 | 7.92 | 7.14 |
| front + three-quarter | 9.35 | 7.66 | 7.92 | 7.14 |
| front + side | 8.07 | 7.07 | 7.07 | 7.07 |
| front + three-quarter + side | 8.07 | 7.07 | 7.07 | 7.07 |
| front, and a side photograph nobody has marked | 9.35 | 7.66 | **7.14** | 7.14 |
| *Uneven face* | | | | |
| front | 9.00 | 7.47 | 7.70 | 6.94 |
| front + side | 7.64 | 6.78 | 6.78 | 6.78 |

The same with **penalty 0**, the bottom of the scale:

| Photographs | As shipped | A — today | B — exempt | C — penalise |
| --- | ---: | ---: | ---: | ---: |
| *Ideal face* — front | 9.35 | 6.45 | 6.88 | 5.52 |
| *Ideal face* — front + side | 8.07 | 6.15 | 6.15 | 6.15 |
| *Uneven face* — front | 9.00 | 6.25 | 6.67 | 5.32 |
| *Uneven face* — front + side | 7.64 | 5.85 | 5.85 | 5.85 |

Where the difference sits, for the ideal face with a front photograph and penalty 40 (raw 0–100):

| | Pillar layer | Region layer |
| --- | ---: | ---: |
| A — today | 83.02 | 69.20 |
| B — exempt | 83.02 | 73.61 |
| C — penalise | 66.44 | 69.20 |

Under C the "Side harmony" pillar, which has nothing but the 30 absent inputs, scores exactly the penalty (40) and
counts with its full weight; under A and B it has no score and leaves the layer.

The profiles without regions, ideal face, front photograph, 0–100 scale:

| Profile | As shipped | A = B, penalty 40 | C, penalty 40 | A = B, penalty 0 | C, penalty 0 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Proportion Analysis | 91.7 | 91.7 | 72.0 | 91.7 | 56.4 |
| Angularity Focus | 91.3 | 88.4 | 63.9 | 86.1 | 42.5 |

(Angularity Focus asks for four features; unrated, they are penalised under every variant, which is the 91.3 → 88.4.)

Against today's score, then: for PSL with a front photograph, B raises it by 0.26 and C lowers it by 0.52 at
penalty 40 (by 0.43 and 0.93 at penalty 0). For a profile without regions B changes nothing and C lowers the score
by 20 to 25 of 100 at penalty 40 and by 35 to 44 at penalty 0 — today the policy does not reach those profiles at
all.

### What the numbers say

- With a side photograph in place the three variants are one number. D2 is only about analyses that lack a view,
  and only under `penalize`.
- **Today's rule is not a compromise between B and C; it is B in one layer and C in the other.** For PSL it lands
  between them (7.66 between 7.92 and 7.14). For a profile without regions it *is* B, whatever the penalty.
- **The unmarked photograph is part of the decision.** Today, adding a side photograph and not marking it changes
  nothing (7.66). Under B it costs as much as C (7.14), because the photograph now exists and the work on it is
  missing — the same reasoning that makes it lower photo coverage. If B is chosen, importing a photograph lowers the
  score until it is marked; that is consistent and should be said on the page.
- Under C with penalty 0, adding the side photograph raises the score (5.52 → 6.15): the penalty was worse than what
  the photograph showed. Under A and B, and under C with penalty 40, adding it lowers the score (to 7.07) — that is
  averaging, not the penalty: the fixture's side metrics score lower than its front ones, as they do under
  `renormalize` (9.35 → 8.07).

### What is asked of the owner

Choose B, C or D. A is not defensible as a rule — it exists because of how two loops were written.

A recommendation, with its reason: **C as the meaning of `penalize`, B available per profile (variant D with C as
the default).** The page already tells the user "Missing inputs: 62 — penalised at 40", and the setting is called
"penalise missing"; C makes that sentence true in both layers and for every profile, and it is the only variant in
which the policy does anything for a profile without regions. The earlier recommendation of `scoring-semantics.md`
(exempt by default) was made before these numbers existed; it rested on comparability between front-only analyses,
which `renormalize` — the default everywhere — already gives.

Whichever is chosen: it moves scores for every profile that uses `penalize`, so it is engine 0.6.0, with a golden
record of its own next to `scores-0.5.1.json`; snapshots keep the scores of the engine that made them; the new
profile field defaults so that a profile nobody touches is treated by the rule that was chosen, not silently by
today's.

## 3. D5 — the confidence of a landmark a person corrected

### How a confidence reaches a score

```
landmark confidence c (0–1)
   → a metric takes the mean c of the landmarks it reads that are placed
   → reliability = (0.25 + 0.75 · c) × view factor (three-quarter 0.9, otherwise 1) × 0.88 if read off its own view
   → weight of the metric × (0.35 + 0.65 · reliability)        — only with "reliability weighting" on (the default)
   → the weighted mean of its pillar, and of each region that names it
```

| c | reliability (own view) | weight × |
| ---: | ---: | ---: |
| 1.00 | 1.000 | 1.000 |
| 0.92 | 0.940 | 0.961 |
| 0.70 | 0.775 | 0.854 |
| 0.60 | 0.700 | 0.805 |
| 0.45 | 0.588 | 0.732 |

Three things follow, each of them tested:

1. **A confidence never changes a metric's own score** — only how much that score counts beside others. With every
   front landmark at 0.92 and again at 0.45, every metric has the same score; its weight is × 0.732 / 0.961.
2. **The same confidence on every input cancels out.** With a front photograph only, the overall score is identical
   to nine decimals whether every detected point is at 0.3, 0.45, 0.7, 0.92 or 1. Only *differences* between inputs
   move a score. With a side photograph the hand-placed profile points (confidence 1) stand beside the detected
   ones, and the two extremes are 8.02 (all detected points at 0.3) and 8.07 (at 1): half a point of 100.
3. So raising the confidence of a corrected point does not mean a higher score. It means the metrics that read that
   point count for more — and the score moves towards *their* scores, up or down.

### What "the detector's confidence" is

It is not a measurement. MediaPipe's landmarker returns no usable per-landmark confidence; `mapMeshToLandmarks`
assigns one from a table, the same for every photograph:

| Point | Front | Three-quarter | Side |
| --- | ---: | ---: | ---: |
| an ordinary mesh landmark | 0.92 | 0.874 | 0.92 |
| hairline (trichion) — "estimate from the mesh boundary" | 0.70 | 0.70 | 0.70 |
| eye and brow landmarks | 0.92 | 0.874 | 0.45 |
| ear (tragion) | 0.92 | 0.874 | 0.60 |
| pupil estimated from the eye corners (a mesh without iris vertices) | 0.55 | 0.55 | 0.55 |
| placed by a person from scratch (`manual`, `custom`) | 1 | 1 | 1 |

The test holds this table against `mapMeshToLandmarks` for every landmark and view, with two different meshes. Two
side notes it turned up:

- `LandmarkDef.hiddenInProfile` — "not observable on a true profile; side-view detection must not invent it" — is
  read by the detector and **set on no landmark**. The profile discount applies to the eye and brow groups only.
- **The pages' "low confidence" mark cannot appear.** Overview, the section headers, the metric tables and the
  explorer flag a metric whose reliability is under 0.55. The lowest reliability the table allows is 0.5875 on a
  metric's own view (all its landmarks at 0.45) and 0.614 on a three-quarter image. With landmarks as detection
  leaves them, the lowest values on the fixtures are 0.885 (front), 0.683 (three-quarter), 0.856 (side). So
  "Low confidence: 0 — All values well-supported" is what every analysis shows, whatever its photographs. That
  line says something about the table, not about the analysis.

### What happens today when a point is corrected

Dragging or nudging a detected point makes it `adjusted` and leaves its confidence alone — the nudge code has a
ternary with two identical branches where a decision was evidently meant to go. So:

- A corrected hairline still reads "confidence 70 %" in the landmark panel: the 0.7 that described the mesh's guess
  now labels a point a person placed.
- The same position reached the other way — delete the point, place it by hand — is `manual` with confidence 1.
  Two ways of doing one thing give two confidences.
- Correcting a point changes no score at all (tested: every profile, face and set of photographs, three patterns of
  correction — identical to the uncorrected analysis).

### The variants

| | Corrected point carries | What it claims | What is wrong with it |
| --- | --- | --- | --- |
| **K** — keep (today) | the table's value for the point it replaced | nothing: the correction is recorded as a source, and ignored as information | the value shown as "confidence" describes a guess that is gone; inconsistent with delete-and-place |
| **O** — one | 1, like a point placed from scratch | "a person put it there" | a person is not exact: two careful people differ by pixels. And a person cannot see what is not visible: a point behind hair or on the far side of the face moved by hand is still a guess — this would raise a 0.45 guess to 1 on the strength of a drag, including an accidental one |
| **F** — floor | at least 0.92: the value of an ordinary detected point, never less than it had | "a person has looked at it; it is no worse than a point the detector is trusted on" | 0.92 is the table's constant, not a measurement of people; it does remove the anomaly without claiming exactness |
| **U** — the person says | 1 when the person marks the point "visible, placed exactly"; the table's value (or F) otherwise | what the person stated | one more control in the editor; most people will not use it |
| **S** — separate the two things | confidence stays what the detector's table said and is labelled so; a corrected point's weight comes from a profile setting (`trustWeights.adjusted`) the user can see and change | provenance and trust are different columns | a new profile field; numerically it is K, O or F depending on its default |

The brief's warning applies to O: a correction is not evidence of visibility (see
[`landmark-visibility-sources.md`](./landmark-visibility-sources.md)).

### What each would do

Three patterns of correction: **all** — every detected point was moved; **uncertain** — only those the table gives
0.7 or less (the hairline everywhere, the ears on a profile); **hairline** — the trichion alone. The landmarks are
as detection leaves them: table values on mesh landmarks, 1 on the profile points no mesh supplies. "Side by hand" is
the usual profile: the detector found no face on it (it finds none at ±65° and beyond on the harness renders) and a
person placed every point.

PSL Assessment, 1–10 scale; in brackets the movement in raw points of 100, K → O and K → F.

| Photographs, face | Corrected | K — keep | O — one | F — at least 0.92 |
| --- | --- | ---: | ---: | ---: |
| front, ideal | all | 9.34 | 9.35 (+0.023) | 9.35 (+0.023) |
| front + three-quarter, ideal | all | 9.34 | 9.35 (+0.023) | 9.35 (+0.023) |
| front + side, ideal | all | 8.07 | 8.07 (−0.066) | 8.06 (−0.109) |
| front + three-quarter + side, ideal | all | 8.07 | 8.07 (−0.066) | 8.06 (−0.109) |
| front + side by hand, ideal | all | 8.04 | 8.07 (+0.290) | 8.05 (+0.054) |
| front, ideal | hairline | 9.34 | 9.35 (+0.031) | 9.35 (+0.023) |
| front + side, ideal | hairline | 8.07 | 8.08 (+0.072) | 8.08 (+0.053) |
| front + side, ideal | uncertain | 8.07 | 8.06 (−0.130) | 8.06 (−0.109) |
| front, uneven | all | 9.00 | 9.00 (+0.020) | 9.00 (+0.020) |
| front + side, uneven | all | 7.64 | 7.64 (−0.028) | 7.63 (−0.084) |
| front + side by hand, uneven | all | 7.61 | 7.64 (+0.304) | 7.61 (+0.055) |

(9.34, not 9.35, in the first column: the fixture gives every point 0.95, the detector's table 0.92 and 0.7.)

Across the three built-in profiles, both faces, every set of photographs with the side detected or placed by hand,
and the three patterns — 216 comparisons — **the largest movement is 0.507 of 100** (Angularity Focus, uneven face,
side by hand, all corrected, K → O), and it goes **both ways**: more than 40 of the comparisons move up and more
than 40 move down. On the PSL scale that is at most 0.03.

### What the numbers say

- On the headline score, D5 is a question of hundredths. The earlier text ("scores move in the second decimal at
  most") holds for the built-in profiles on these faces; a hand-written profile with a few heavily weighted metrics
  can do more, and the formula above gives the bound: a metric's weight changes by at most × 1.37 (0.45 → 1).
- So the decision should be made on what the value *means and shows*, not on the score: the "confidence" bar next
  to a corrected point, the inconsistency with delete-and-place, and whether a drag may turn a guess into a
  certainty.
- O is the only variant that asserts something the app cannot know. F and S assert less.

### What is asked of the owner

Choose K, O, F, U or S. A recommendation, with its reason: **F now, S when profiles are next touched.** F removes
the two visible defects (a corrected point labelled with the mesh's uncertainty; two confidences for one action)
without saying a corrected point is exact or visible, and it cannot lower any confidence. It moves scores by
hundredths, so it is still a rule and belongs to engine 0.6.0 with its own golden record; stored points are not
rewritten — the rule applies when a point is next corrected, or, if the owner prefers, to every `adjusted` point at
computation time (which changes existing analyses on recomputation; snapshots keep their scores).

Separately, and without any decision on D5: the "Low confidence: 0 — All values well-supported" line cannot say
anything else. Either the mark gets a threshold the table can reach, or the line is removed. That is a display
change and also waits for a decision.

## 4. The 80 % "partial" label

### What it does today

`ScoreReport.partial` is true when there is a score and model coverage is under `PARTIAL_MODEL_THRESHOLD = 0.8`.
Below it the headline carries "partial · 55 % of the model" and a sentence that names what is missing — "Partial
model: 55% of it was evaluated — 30 inputs need a side photograph, 32 features are not rated." At or above it the
sentence is not shown, only the percentage, rounded to a whole number. No score depends on it. The 0.8 is the
scoring design's own "say 80 %" — never measured, never approved.

### What is wrong with it

Three cases from the fixtures, in the app's own words (`describeCoverage`), all tested:

**1. It disappears while a whole view is missing.** A front photograph, all 32 features rated (at 70):

| | Score | Inputs with a score | Model coverage | The headline says |
| --- | ---: | ---: | ---: | --- |
| no feature rated | 9.35 | 61 of 123 | 55.1 % | "Partial model: 55% of it was evaluated — 30 inputs need a side photograph, 32 features are not rated." |
| all 32 rated | 8.70 | 93 of 123 | **80.5 %** | "81% of the model" |

The second analysis has no side photograph. 30 inputs wait for one; the "Side harmony" pillar has no score and
coverage 0. The headline no longer says so, because 80.5 is more than 80.

**2. One rating flips it — and both print "80%".** Front and side photographs:

| | Score | Inputs with a score | Model coverage | The headline says |
| --- | ---: | ---: | ---: | --- |
| 6 features rated | 8.01 | 96 of 123 | 79.5 % | "Partial model: **80%** of it was evaluated — 1 input is missing landmarks, 26 features are not rated." |
| 7 features rated | 8.01 | 97 of 123 | 80.3 % | "**80%** of the model" |

Same score, one input apart, the same printed percentage, opposite labels.

**3. "100%" with an input missing.** Front and side, all features rated: 122 of 123 inputs, coverage 99.7 %, printed
as "100% of the model".

A percentage of weights is also hard to check: "55%" cannot be counted on the page, and it is not 61 / 123.

### Proposals

All three are display only; no score changes.

| | The headline says | A threshold? |
| --- | --- | --- |
| **P1 — the basis, counted** | how many inputs the score rests on, of how many the profile asks for, and what is missing — by what would supply it. "Complete" only when nothing is missing. | none |
| **P2 — P1 plus the two ends** | in addition, what the score would be if every missing input scored 0, and if every one scored 100 | none |
| **P3 — a label from structure** | "partial" whenever a view the profile uses has no photograph, or a pillar or region has no input at all | none numeric; the rule is "something is entirely absent" |

P1 uses only what `ScoreReport` already holds (`gaps`, the contributions). The percentage stays available as a
detail — "55 % of the model's weight" — next to the count it belongs to.

P2's two ends are a bound, not an interval of confidence: the score is a weighted mean, a missing input can score
anything from 0 to 100, so the score with everything known lies between the two. (A missing input is counted at its
full weight there; had it arrived with a lower reliability it would weigh less, so the true bound is slightly
narrower.) Tested: the two ends hold the score between them and close as inputs arrive, on every built-in profile
and both faces.

### Before and after

Ideal face, PSL Assessment. "Now" is what `describeCoverage` gives the headline today; P1 and P2 are what it would
carry.

| Photographs, ratings | Score | Now | P1 | P2 adds |
| --- | ---: | --- | --- | --- |
| front; no ratings | 9.35 | Partial model: 55% of it was evaluated — 30 inputs need a side photograph, 32 features are not rated. | from 61 of 123 inputs · 30 need a side photograph · 32 features not rated | between 5.52 and 9.57 |
| front + three-quarter; no ratings | 9.35 | the same | the same — the third photograph adds no input (§1) | between 5.52 and 9.57 |
| front + side; no ratings | 8.07 | Partial model: 74% of it was evaluated — 1 input is missing landmarks, 32 features are not rated. | from 90 of 123 inputs · 1 is missing a landmark · 32 features not rated | between 6.15 and 8.47 |
| full set; no ratings | 8.07 | the same | the same | between 6.15 and 8.47 |
| front; all 32 rated | 8.70 | 81% of the model | from 93 of 123 inputs · 30 need a side photograph | between 7.13 and 8.88 |
| front + side; 6 rated | 8.01 | Partial model: 80% of it was evaluated — 1 input is missing landmarks, 26 features are not rated. | from 96 of 123 inputs · 1 is missing a landmark · 26 features not rated | between 6.48 and 8.32 |
| front + side; 7 rated | 8.01 | 80% of the model | from 97 of 123 inputs · 1 is missing a landmark · 25 features not rated | between 6.53 and 8.30 |
| front + side; all 32 rated | 7.76 | 100% of the model | from 122 of 123 inputs · 1 is missing a landmark | between 7.75 and 7.78 |

The sentence that names what is missing already exists; the threshold only decides whether it is shown. P1 shows it
always, and counts instead of rounding. The fifth row is the point: today it reads as a finished score; under P1 it
says a side photograph is missing, and under P2 that the score could be anywhere from 7.13 to 8.88 once it is there.
The last row shows the two ends doing what a threshold cannot: 122 of 123 inputs, and the range is three hundredths
wide.

### What is asked of the owner

Choose P1, P2 or P3 — or keep the label and choose its number. A recommendation: **P1, with P2's two ends on the
Scoring page** (where there is room to explain them) rather than on every dial. It changes what several pages and
the exports say, so it is a visible change and waits for consent. `ScoreReport.partial` would stay in the type for
snapshots that carry it and stop being read for new reports; nothing stored is rewritten.

## 5. Summary of what needs a decision

| | Options | Moves a score? | Recommended | Why it waits |
| --- | --- | --- | --- | --- |
| D2 | B exempt · C penalise · D per profile | only under `penalize`, only without a side photograph: PSL +0.26 (B) or −0.52 (C) at penalty 40; a profile without regions −20 to −44 of 100 under C | D with C as the default | changes scores of edited profiles; engine 0.6.0 |
| D5 | K keep · O one · F at least 0.92 · U the person says · S separate trust from confidence | by hundredths: at most 0.51 of 100 on the cases measured, either direction | F, then S | a scoring rule, however small; and a statement about what a correction means |
| "Low confidence" mark | give it a reachable threshold · remove the line | no | — | display; the line is always "0 — all values well-supported" today |
| "partial" label | P1 counted basis · P2 plus the two ends · P3 structural label | no | P1, with P2 on the Scoring page | changes what the headline and the exports say |
| A third photograph | say on the import and overview pages that a three-quarter image adds nothing beside a frontal one | no | say it | display |

Nothing of this is in the code. The helpers that computed it live under `tests/` and are not shipped.
