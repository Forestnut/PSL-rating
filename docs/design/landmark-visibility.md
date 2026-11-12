# Landmark visibility: `detected` / `estimated` / `unavailable`

**Status: proposal. Nothing in this document is implemented.** It changes which inputs exist and therefore scores, so
it waits for the owner's decision. Companion: [`scoring-semantics.md`](./scoring-semantics.md).

What is measured below was measured on **renders of one 3D head scan** (35 poses, see `docs/audit.md`, notes of
2026-11-11). Thresholds derived from that are starting values to be calibrated, not findings about faces in general.

---

## 1. The problem

MediaPipe Face Landmarker always returns all 478 mesh vertices. For a turned head it still returns the far side —
extrapolated from its face prior, not seen. FaceLab writes every one of them as `detected` with the confidence of a
visible point.

| Observation (one head, rendered) | Value |
| --- | --- |
| Visibility information in the model output | none: `visibility` is 0 for all vertices, `presence` is absent |
| Face found | yaw 0…±60°, +70°; not at −70°, +75°, ±80°, ±90° |
| Yaw from the transformation matrix (true 10 / 20 / 30 / 40 / 50 / 60 / 70°) | 7.8 / 16.3 / 24.9 / 31.9 / 35.8 / 42.8 / 55.0° |
| Yaw from the outer-canthi 3D vector (same poses) | 8.7 / 18.4 / 27.6 / 36.4 / 42.1 / 53.4 / 67.1° |
| Error of points that are visible (mean, % of interocular distance) | 1.5 at 10° → 3.5 at 30° → 6.4 at 60° → 9.0 at 70° |
| Points behind the head, still written as `detected` | 4 from 10°, 11 of 44 at 40–50°, 14 at 60°, 18 at 70° |
| Their error at 60° | mean 17 %, max 49 % of interocular distance |
| Symmetry read-out, same head | 0.24 % frontal, 12.79 % at 40° |

In the code: `mapMeshToLandmarks` maps every landmark that has mesh vertices; confidence depends only on the *role*
the user gave the image; metrics for the side view always take the left landmark of a pair; a metric declared for
"front + three-quarter" treats a three-quarter image as a slightly less reliable frontal one (× 0.9 × 0.88), whatever
its angle; and the result is then relabelled as a front-view value (`cloneForView`).

## 2. Principles

1. **Nothing is invented.** A point the camera cannot see is not a measurement. It is either withheld or carried with
   a label that keeps it out of anything presented as measured.
2. **Not symmetry alone.** Mirroring the near side onto the far side would manufacture symmetry, which is one of the
   things FaceLab measures. Mirroring is never a source of a landmark.
3. **Two questions, two fields.** *Who placed the point* (provenance) and *was it observed* (visibility) are
   independent. A person can place a point on the hidden side; a detector can place one on the visible side.
4. **The measured pose decides, not the label on the photograph.** The role chosen at import says which metrics the
   user wants; the pose says which of them the image can support.
5. **Explainable and local.** A rule the user can read ("far-side gonion: not visible beyond 35°") is preferred to a
   score from another model. No service, no upload, no paid component.
6. **Uncertainty widens the cautious state.** When pose or visibility is unsure, the point is `estimated`, never
   `detected`.

## 3. Vocabulary

Per landmark and view, FaceLab would store two things:

| Field | Values | Meaning |
| --- | --- | --- |
| `source` (exists today) | `detected`, `adjusted`, `manual`, `custom` | who put the coordinates there |
| `visibility` (new) | `visible`, `uncertain`, `occluded` | whether the surface point faces the camera in this image |

The three states the owner asked for are what the user sees. They follow from the two fields:

| State | Stored position | When | Used by metrics |
| --- | --- | --- | --- |
| **detected** | yes | `source: detected`, `visibility: visible` | yes |
| **estimated** | yes | the detector produced a position, `visibility` is `uncertain` or `occluded` but a visible proxy exists (a silhouette edge standing in for the far gonion) | only by metrics that say they accept it; never presented as measured |
| **unavailable** | **no** | hidden with no proxy, outside the detector's range, or a landmark the mesh cannot produce | no — the metric reports a missing input with the reason |

A point placed or corrected by a person keeps its human provenance (`manual` / `adjusted`) and is shown as such. If
the person placed it where the pose says the surface is hidden, the point carries `visibility: occluded` as well and
is listed as "placed on a hidden surface": allowed, visible, and excluded from metrics that require observation.

## 4. Pose

### 4.1 Sources

| Source | Range | Problem |
| --- | --- | --- |
| Transformation matrix (`poseFromMatrix`, used today) | where a face is found | under-reads by 20–30 % beyond 20° |
| Outer-canthi 3D vector (mesh vertices 33 → 263) | same | under-reads by 5–12 %; needs both canthi, i.e. the far one, which is itself extrapolated at large angles |
| Nose-bridge to face-centre offset (2D, pronasale relative to the canthal midpoint, scaled by face width) | same | sensitive to nose shape; useful as an independent check |
| No face found | — | on the scan this meant \|yaw\| ≳ 70°; it is also what a non-face image returns |

### 4.2 Proposal

- `estimatePose(mesh, matrix)` — a pure function returning `{ yaw, pitch, roll, yawRange: [low, high], side, basis }`.
- **Yaw** is the canthal-vector angle passed through a monotone piecewise-linear calibration, cross-checked with the
  matrix angle through its own calibration. Where the two calibrated values differ by more than a tolerance, the range
  widens to cover both.
- **`yawRange`, not a number, drives every decision.** A threshold is crossed only when the whole range is beyond it;
  while the range straddles a threshold the cautious state applies (principle 6).
- **`side`** is the sign of the yaw once `|yaw|` exceeds a dead band (about 6°): `left` or `right` anatomical side
  towards the camera; inside the band, `frontal`.
- **Roll** is taken as is (it was accurate) and removed before symmetry metrics, as today.
- **Pitch** is reported; no calibration data exists for it yet, so its range is wide and metrics that depend on it
  say so.
- **No face found:** the pose is `unknown`. The view the user declared stands, every mesh landmark is `unavailable`
  and the editor goes to manual placement — which is the correct flow for a true profile today.

### 4.3 Calibration

1. *Synthetic, repeatable:* the harness renders the scan at known yaw (0…70° in 5° steps, both directions, a few
   pitches) and fits the map. This is what the numbers in §1 come from; it becomes a test with the fitted table as a
   fixture.
2. *Real, necessary:* one head is not a population. The owner's photographs with a known or bracketed turn
   (`e2e/real`: "about 0 / 25 / 45 / 90°") check whether the map transfers. If it does not, the fallback is coarser
   bins — frontal, slight, oblique, steep — which is all the decisions below need.
3. The calibration table is data with a version, stored next to the code and stamped into the analysis, so a later
   re-calibration does not silently change old results.

## 5. Visibility

Two independent tests; both must agree for `visible`.

### 5.1 Pose table (the readable rule)

Each landmark gets two angles for the case that it lies on the far side: from `estimatedFrom` it is no longer
observed directly, from `unavailableFrom` no proxy is left. Near-side and midline points have their own limits.
Starting values from the scan, to be calibrated:

| Landmarks (when on the far side) | `estimated` from | `unavailable` from | Basis in the sweep |
| --- | ---: | ---: | --- |
| tragion | 8° | 20° | hidden from 10° |
| zygion, gonion, malar | 10° | 35° | hidden from 10°; the silhouette still marks the width for a while |
| alare, mid-jaw | 20° | 45° | hidden from 20° |
| subalare, chelion | 30° | 55° | hidden from 30° |
| lateral brow, exocanthion | 40° | 60° | hidden at 40–50° |
| endocanthion, pupil, eyelids, medial brow, brow peak | 50° | 65° | far eye region collapses at 50–60° |
| midline (glabella, nasion, pronasale, subnasale, lips, menton) | 60° | no face | error 6 % at 60°, 9 % at 70° |
| near-side points | — | no face | visible throughout the detection range |

### 5.2 Mesh test (the per-image check)

The detector returns a 3D mesh and its triangulation is fixed and public. For the mesh *of this image*, a vertex
faces the camera when the triangles around it do (normal towards the viewer) and no other triangle lies in front of
it (a depth comparison on a coarse raster). This is geometry of the regressed mesh — no symmetry assumption, no extra
model, a few hundred lines of pure code, exact unit tests on synthetic meshes.

It cannot be trusted alone: the far side of the mesh is itself extrapolated, and the mesh has no ears or skull. It is
therefore used only to **downgrade**: `visible` requires both tests; one "hidden" is enough for `estimated`.

Whether the regressed depth is good enough for this is **not yet shown**. It is the first experiment of the plan
(§11): compare the mesh test with the known occlusion of the rendered scan at every pose.

### 5.3 Examples (starting thresholds, right side towards the camera)

| Calibrated yaw | detected | estimated | unavailable |
| --- | --- | --- | --- |
| 0–6° | everything the mesh maps | — | profile-only landmarks |
| 12° | midline, near side, far eyes, brows, nose, mouth | far tragion, zygion, gonion, malar | profile-only |
| 25° | midline, near side, far eyes, brows, far subalare, far chelion | far zygion, gonion, malar, alare, mid-jaw | far tragion; profile-only |
| 40° | midline, near side, far inner eye | far alare, mid-jaw, subalare, chelion, lateral brow, exocanthion | far tragion, zygion, gonion, malar |
| 60° | near side | midline, far inner eye region | every other far-side point |
| ≥ ~70° / no face | — | — | all mesh landmarks: place by hand |

## 6. Near side and far side

- The resolver gains two aliases per pair: `gonion.near` and `gonion.far`, resolved through the view's `side`.
  Metrics for oblique and profile views are written against `.near`; the hard-coded "left" disappears.
- A landmark set records `side` (`left`, `right`, `frontal`, `unknown`). For a detected view it comes from the pose.
  For a profile placed by hand it is asked once ("which way does the face look?") or inferred from the first two
  points placed (nose tip relative to tragion); the user can change it.
- In a frontal view (`side: frontal`) the aliases are undefined on purpose: a frontal metric must name both sides.

## 7. Confidence and provenance

| State / source | Confidence today | Proposed |
| --- | --- | --- |
| detected, frontal | 0.92 | 0.92 |
| detected, turned | 0.92 (role "front") or 0.87 (role "three-quarter"), any angle | falls with the measured yaw; the sweep suggests about 0.92 at 0° → 0.75 at 30° → 0.55 at 60° |
| hairline (trichion), iris-less pupils | 0.70, 0.55 | unchanged; already honest estimates |
| estimated | — (did not exist) | capped at 0.4, and excluded from scoring unless a profile opts in |
| unavailable | — | no point, no confidence |
| adjusted / manual / custom | 0.92 / 1 / 1 | see `scoring-semantics.md` §6 |

Confidence stays what it is today — a weight for reliability, not a probability. The curve is a table fitted to the
measured error and versioned with the calibration.

## 8. What a metric must declare

Today a metric declares `views` and `sources`. Proposed additions, all with defaults that reproduce today's behaviour
for a true frontal image:

| Declaration | Meaning | Example |
| --- | --- | --- |
| `pose: { maxYaw, maxPitch }` per view | the pose range in which the construction is geometrically valid | symmetry: 5°; width ratios: 12° |
| `tolerates: "estimated"` per source | the metric may use an `estimated` point; its result is then tagged `estimated` | bizygomatic width up to its `maxYaw` |
| `.near` / `.far` sources | side-agnostic constructions | gonial angle in a three-quarter or profile view |

Why a pose range, not just a reliability discount: a horizontal distance between two points in a frontal plane
shrinks with `cos(yaw)`.

| Yaw | 5° | 10° | 12° | 15° | 20° | 30° | 40° |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Width shrinks by | 0.4 % | 1.5 % | 2.2 % | 3.4 % | 6.0 % | 13.4 % | 23.4 % |

A ratio of two widths in the same plane cancels most of it; a ratio of a width to a height does not; a left–right
comparison is destroyed first. Proposed starting ranges:

| Metric family | Valid up to | Shown with a warning up to | Beyond |
| --- | ---: | ---: | --- |
| Symmetry (left vs right) | 5° | 8° | not applicable in this image |
| Width / width | 12° | 20° | not applicable |
| Width / height | 10° | 15° | not applicable |
| Height / height (thirds) | 25° yaw, 10° pitch | 35° | not applicable |
| Profile angles | true profile only (declared by the user, \|yaw\| ≥ ~80°) | — | not applicable from a three-quarter image |

A metric outcome becomes one of: `measured`, `estimated` (valid pose, at least one estimated input, tolerated),
`out of range` (pose outside the metric's range), `missing input` (a required point is unavailable or not placed).
The last two carry a sentence the UI shows as is.

## 9. Consequences for results and scoring

- **A frontal photograph within about 6°:** nothing changes.
- **A "frontal" photograph turned 8–15°** — common with a phone at arm's length: far-side contour points become
  `estimated`. Width metrics that tolerate estimates keep their value but are tagged and down-weighted; symmetry
  metrics report `out of range` beyond 8°. Coverage falls slightly; the score moves by the weight of what dropped out.
  The user is told to re-shoot or to accept the reduced model.
- **A three-quarter image as the only image:** most of the 44 metrics declared "front + three-quarter" become
  `out of range`. Today they are computed and scored as if frontal. The headline score for such an analysis would
  shrink to what an oblique image supports, with low coverage — which is the honest answer.
- **A three-quarter image next to a frontal one:** scoring already prefers the frontal view; nothing changes there.
  The three-quarter view stops producing misleading read-outs (the 12.79 % "asymmetry").
- **Profile:** unchanged — manual today, manual after. Side metrics use the near side instead of always "left",
  which fixes right-facing profiles.
- **Stored analyses:** snapshots are immutable and keep their engine version. A live analysis is recomputed with the
  new engine version; the Scoring page says which inputs changed state and why.
- How much scores move on real photographs is **unknown** until the owner's photographs are run through
  `npm run test:photos` before and after.

## 10. Editor and manual placement

- **Three looks:** detected — filled marker; estimated — hollow, dashed, with a "≈"; unavailable — no marker, a row
  in the landmark list with the reason ("far side, not visible at 40°").
- **Guided placement skips what cannot be seen.** "Place missing" walks through landmarks that are `unavailable`
  because the detector could not produce them *and* are visible in this image (profile landmarks on a profile). It
  does not ask for a far-side gonion on a three-quarter image.
- **A person may still place anything.** Placing a point on a hidden surface asks once for confirmation and stores
  `visibility: occluded`; the point is drawn, listed as "placed on a hidden surface", and kept out of metrics that
  require observation.
- **Confirming an estimate.** Dragging or confirming an `estimated` point makes it `adjusted`; whether it then counts
  as observed depends on the pose table, not on the click.
- **Re-running detection** replaces `detected` and `estimated` points only; `manual`, `adjusted` and `custom` points
  stay, and the editor says how many were kept. **This is not today's behaviour:** `toLandmarkSet` keeps custom
  landmarks only, so pressing *Detect* again discards every hand-placed and hand-corrected point of that view
  (one undo step while the page is open, gone after a reload). Worth fixing on its own, before anything else here.
- **The Quality tab** shows the calibrated yaw as a range, the side towards the camera, and how many points are in
  each state. When the role chosen at import contradicts the measured pose, it says so and offers to change the role.
- **Undo** treats a state change like a move: one step.

## 11. Options compared

| Option | What it adds | Cost | Assessment |
| --- | --- | --- | --- |
| **A. Extend the current pipeline** — calibrated pose, pose table, mesh test, `.near`/`.far`, metric pose ranges | visibility for everything the mesh maps; honest three-quarter views | no download, no dependency; pure code and tables | **recommended**; does not help beyond ~60–70° |
| **B. Pose Landmarker from the same package** (`@mediapipe/tasks-vision`, 33 body landmarks; nose, eyes, ears and mouth corners carry a trained `visibility`) | an independent answer to "which side faces the camera" and anchor points when no face is found | a second model file (several MB, Apache-2.0); no new library | **worth one experiment**: unknown whether it works on head-and-shoulders crops |
| **C. A head-pose network** (6DRepNet, WHENet, …) through ONNX Runtime Web | accurate yaw to ±90° and beyond | a new runtime and a model of tens of MB; needs a face box at angles where today's detector finds none | only if automatic profile handling becomes a goal |
| **D. A second landmark model for large poses** (3DDFA_V2, FAN-style 68 points) | landmarks on profiles, visibility from a fitted 3D model | new runtime, model, a second landmark vocabulary to map and validate | large; duplicates what exists for frontal views |
| **E. A small visibility classifier trained on renders** | learned per-point visibility | training data, training code, a model to maintain | not now; A's mesh test answers the same question without training |

Licences, sizes and maintenance state of B–D are stated from memory of those projects' documentation; **they must be
verified before any of them is adopted**. None is a paid service, all run locally.

## 12. Validation and acceptance

| Check | Where | Passes when |
| --- | --- | --- |
| Calibration table reproduces the known angles | synthetic sweep in the harness | error within the stated `yawRange` at every pose |
| Mesh test agrees with the true occlusion of the scan | synthetic sweep | no hidden point reported `visible`; false "hidden" rate reported |
| No point the scan hides is ever `detected` | synthetic sweep | zero, at every pose |
| A frontal image is untouched | unit test on a frontal mesh | every landmark and metric identical to today |
| The pose map transfers to real faces | `npm run test:photos`, photographs with a bracketed turn | calibrated yaw inside the bracket; otherwise fall back to coarse bins |
| Scores before / after | owner's photographs | reviewed by the owner — a judgement, not a threshold |

## 13. Plan, in steps that can each be reviewed

1. **Experiment, no product change:** mesh test and pose calibration against the rendered scan, in the harness.
   Decides whether §5.2 holds. *Changes nothing for users.*
2. `domain/landmarks/pose.ts` and `visibility.ts`: pure functions, tables, tests. *Changes nothing for users.*
3. Store `visibility` and `side`; show the three states in the editor; metrics unchanged. *Display only.*
4. `.near` / `.far` in the resolver; side metrics use them. *Changes right-facing profiles.*
5. Metric pose ranges and `tolerates`; `out of range` and `estimated` outcomes. *Changes scores — engine 0.6.0.*
6. Optional: the Pose Landmarker experiment (option B).

Steps 1–3 are safe to start on a go-ahead for the design; step 5 needs the scoring decisions in
`scoring-semantics.md`.

## 14. Questions for the owner

1. Is `estimated` allowed to feed any metric at all (tagged, down-weighted), or should estimates be display-only?
2. Should a three-quarter image keep producing metrics, or become a visual reference until oblique metrics exist?
3. Starting thresholds in §5.1 and §8: adopt as provisional, or wait for the calibration on your photographs?
4. May a person place a point on a hidden surface (flagged), or should the editor refuse?
5. Run the Pose Landmarker experiment (option B)?
