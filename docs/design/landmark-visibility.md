# Landmark visibility: `detected` / `estimated` / `unavailable`

**Status: proposal. Nothing in this document is implemented.** It changes which inputs exist and therefore scores, so
it waits for the owner's decision. Companion: [`scoring-semantics.md`](./scoring-semantics.md).

**Step 1 of the plan (§13) has been run — 2026-11-22, [`../mesh-visibility-experiment.md`](../research/mesh-visibility-experiment.md).**
The mesh test of §5.2 does not meet the acceptance check of §12, alone or together with the pose table. What was
measured is marked *Measured* in §1, §5.1, §5.2, §12 and §13, and question 6 was added to §14. The proposal itself is
as it was written: no threshold and no rule below has been changed on the strength of one scan.

**The other half of step 1, the pose calibration, has been run as well — 2026-11-26,
[`../pose-calibration.md`](../research/pose-calibration.md).** 372 pictures of the same scan; every head angle the app reads,
and the canthal angle proposed in §4, against the rotation the harness applied. What was measured is marked
*Measured, 2026-11-26* in §4.1, §4.2, §4.3, §12 and §13. Again nothing below was changed because of it. It says how
far a pose reading is from the turn of one rendered head. It does not say whether a landmark is visible: given the
*true* turn, the pose table of §5.1 still called hidden points visible (§12, third row).

**The mesh route failed acceptance, on the scan and on real faces** (MUCT: all 1420 points marked hidden were
returned as detected). It is not being built. What other sources of occlusion information exist, what each can and
cannot tell, under which terms, and how any of them would be validated before use:
[`landmark-visibility-sources.md`](./landmark-visibility-sources.md) — an analysis, also not implemented. A landmark
returned by MediaPipe is not evidence that it was visible.

What is measured below was measured on **renders of one 3D head scan** (35 poses, see `docs/archive/audit.md`, notes of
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

*Measured, 2026-11-22* — the library pinned to 0.10.35, pictures rendered by the harness, occlusion taken from the
scan itself and not from rotated frontal positions: a face is found up to ±60° and not at ±65° or ±70°, on either
delegate; yaw from the matrix reads 7.5 / 15.6 / 24.2 / 32.4 / 37.4 / 46.4° for 10 … 60°, from the outer canthi
8.1 / 17.4 / 26.6 / 36.5 / 44.1 / 57.3°; the scan hides 3 of 45 mapped landmarks at 10°, 10 at 40°, 15 at 60°.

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

*Measured, 2026-11-26* — [`../pose-calibration.md`](../research/pose-calibration.md): one scan, library 0.10.35, CPU delegate,
turns in steps of 1°. Figures per range of the turn, 0–15° / 16–35° / 36–55° / 56° and more. The table above is the
proposal as written; where a row and a measurement disagree, the measurement is this:

- **Matrix.** The reading is 0.83 / 0.83 / 0.79 / 0.74 of the turn: it reads 17 % too little from the first range on,
  not only beyond 20°, and 21 % and 26 % too little in the last two. Median absolute error 1.1° / 4.8° / 9.5° / 15.1°,
  largest 17.9°. Both sides behave alike.
- **Outer canthi.** 0.94 / 0.93 / 0.93 / 0.94 of the turn with both sides together, median absolute error
  1.2° / 1.5° / 3.2° / 3.7°, largest 6.6°. It is one-sided on this scan — 1.04 … 0.96 of the turn on one side,
  0.85 … 0.93 on the other — and it is an angle in the axes of the picture: on a head rolled by 90° and not turned it
  reads −36.5° or −120.5°.
- **Nose-bridge offset.** Not measured. The calibration compares what the app computes and the canthal angle; no
  further estimator was added.
- **No face found.** Walking outwards in steps of 1° the face is lost after −58° and after +63°, and found again at
  −60° and −61°. The edge is ragged; it moves when the picture is flipped (−65° / +64°) and with the delegate (GPU:
  −60° / +64°). The "≳ 70°" of the table is from the sweep of 2026-11-11, made before the library was pinned; it
  found a face at +70°. Since then the CPU delegate has found none beyond 66°; the GPU delegate found one at 67° to
  70° and at 74°, in pictures flipped left to right.
- **The fallback the app uses when a landmark set carries no pose** (`yawFromLandmarks`, the ratio of the two eye
  openings) is not a source proposed here. On this scan it reads −11.7° on the frontal picture and 2.31 … 1.20 times
  the turn.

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

*Measured, 2026-11-26* — what the calibration found about the points above. None of them is changed here; each is a
question for whoever decides on step 2.

- **A calibration of the yaw alone fits pure turns and does not carry to other poses.** A piecewise-linear table per
  side, fitted on 13 turns and tested on the 107 other turns inside ±60°, leaves a median residual of 0.4°, a p90 of
  1.8° and a largest of 4.0° for the matrix, and 0.4° / 1.4° / 2.4° for the canthi. With 10° or 20° of pitch or roll
  added to the turn the same tables are off by up to 18.1° (matrix, one table per side), 10.4° (matrix, one symmetric
  table), 9.3° and 9.6° (canthi). So the half-width a `yawRange` would have needed to hold the true turn at every
  tested pose is 2.4° to 4.0° for pure turns and 9.3° to 18.1° once pitch or roll is added — a measurement on one
  head, not a proposed width.
- **The readings are not monotone.** 7 of 122 neighbouring 1° steps of the matrix yaw go back, by up to 0.55°. A
  monotone map can be fitted to them; it cannot reproduce them.
- **Roll is accurate only while the head is not turned.** Over ±30° of roll the eye line — the roll the app stores —
  has a median error of 0.5° and a largest of 1.3°, and it stays within 1° at ±45°, ±60° and ±90°. On a turned head
  that also carries pitch, the line through the pupils is tilted in the picture without any roll: with the harness's
  10° of pitch, by −9.9° and +7.7° at a turn of ±40° and by −20.2° and +16.9° at ±60°. The reading follows that line.
  "Taken as is" therefore holds for a frontal picture, not for a three-quarter one.
- **The two rolls have opposite signs.** +10° applied reads −10.4° from the eye line and +10.1° from the matrix. An
  `estimatePose` that returns one of them has to say which.
- **Pitch: the change can be checked, the absolute value cannot.** ±10° of pitch move the reading by +7.3° and −6.8°,
  ±30° by +21.8° and −26.8°; median error 1.3° / 3.4° / 4.3° for a change of 1–10° / 11–20° / 21–30°, largest 8.4°. The
  harness has no reference for where "pitch 0" of the scan is — the frontal picture reads 6.87° — so "its range is
  wide" stands.
- **A picture turned upside down reads as a frontal, level face** (yaw 3.8°, pitch −7.3°, roll about 1°). The pose
  alone does not notice it.

### 4.3 Calibration

1. *Synthetic, repeatable:* the harness renders the scan at known yaw (0…70° in 5° steps, both directions, a few
   pitches) and fits the map. This is what the numbers in §1 come from; it becomes a test with the fitted table as a
   fixture.
2. *Real, necessary:* one head is not a population. The owner's photographs with a known or bracketed turn
   (`e2e/real`: "about 0 / 25 / 45 / 90°") check whether the map transfers. If it does not, the fallback is coarser
   bins — frontal, slight, oblique, steep — which is all the decisions below need.
3. The calibration table is data with a version, stored next to the code and stamped into the analysis, so a later
   re-calibration does not silently change old results.

*Measured, 2026-11-26* — item 1 has been done, more finely than written: yaw from −90° to +90° in steps of 1°, pitch
and roll each over ±30° in steps of 1°, and 64 poses that combine a turn with pitch or roll. A map was fitted and
tested on poses it was not fitted to (§4.2 above). **No table was adopted and none is a fixture.** What is kept as a
fixture is the record of the readings, `e2e/visibility/pose-calibration.record.json`: a test recomputes every
published figure from it, and a fresh run of the experiment has to reproduce it within 0.5°. Item 2 is as open as it
was: no photograph has been used, and the map of one scan is not a map for faces.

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

*Measured, 2026-11-22* (smallest turn at which the scan hides the point, 5° steps; the table above is unchanged):

| Landmarks (when on the far side) | `estimated` from, above | The scan hides it from |
| --- | ---: | ---: |
| tragion; zygion | 8°; 10° | 10° |
| gonion; malar | 10° | 15°; 15–20° |
| alare; mid-jaw | 20° | 20–25°; 10° on one side, 20° on the other |
| subalare | 30° | 25–30° |
| chelion | 30° | 55–60° — later |
| lateral brow; exocanthion | 40° | **30°; 25–35° — earlier** |
| endocanthion | 50° | **40° — earlier** |
| brow peak; lower eyelid; upper eyelid, medial brow, pupil | 50° | 60°; 65–70°; 70° — later |
| midline | 60° | not up to 65°; subnasale, stomion and menton at 70° |
| **near-side** endocanthion | — | **55°** — the last row above does not hold for it |

### 5.2 Mesh test (the per-image check)

The detector returns a 3D mesh and its triangulation is fixed and public. For the mesh *of this image*, a vertex
faces the camera when the triangles around it do (normal towards the viewer) and no other triangle lies in front of
it (a depth comparison on a coarse raster). This is geometry of the regressed mesh — no symmetry assumption, no extra
model, a few hundred lines of pure code, exact unit tests on synthetic meshes.

It cannot be trusted alone: the far side of the mesh is itself extrapolated, and the mesh has no ears or skull. It is
therefore used only to **downgrade**: `visible` requires both tests; one "hidden" is enough for `estimated`.

Whether the regressed depth is good enough for this was the first experiment of the plan (§13): compare the mesh
test with the known occlusion of the rendered scan at every pose.

*Measured, 2026-11-22:* **it is not good enough for the check in §12.** Over the 31 poses with a face, the rule as
worded above

- calls 6 % to 18 % of the hidden mesh vertices and 2 % to 11 % of the hidden landmark readings visible — the range
  is how points close to an edge of what the camera sees are counted;
- hides 4 % to 7 % of the visible ones, among them the centre of a closed mouth in more than half of the poses;
- used only to downgrade, next to the pose table of §5.1 given the *true* turn, still leaves 3 to 12 hidden landmark
  readings `visible` and raises the share of visible landmarks withheld to 9 % to 12 %;
- has no threshold variant, of the 25 tried, that reaches zero at a bearable cost.

The misses are not marginal: two thirds are around the far eye, which the detector lays out facing the camera with
nothing in front of it, where on the scan it lies behind the bridge of the nose or past the edge of the face. That
is the extrapolation named above; a test on the mesh cannot see through it. Compared with today — every hidden point
`detected` — it would still remove most of them. Whether that is worth the visible points it withholds is question 6
in §14.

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

| Check | Where | Passes when | Measured, 2026-11-22 |
| --- | --- | --- | --- |
| Calibration table reproduces the known angles | synthetic sweep in the harness | error within the stated `yawRange` at every pose | *2026-11-22:* not run. *2026-11-26:* **nothing to pass or fail — the design states no width for `yawRange`.** Measured instead, the half-width that would have been needed on this scan: 2.4° to 4.0° on pure turns the table was not fitted to, 9.3° to 18.1° with pitch or roll added (per reading and kind of table: `../pose-calibration.md`, R10). No table and no width was adopted |
| Mesh test agrees with the true occlusion of the scan | synthetic sweep | no hidden point reported `visible`; false "hidden" rate reported | **not met:** 114 of 1881 hidden vertices and 3 of 187 hidden landmark readings reported visible in the clear cases, more when every case is counted; false "hidden" 3.7 % of vertices, 4.6 % of landmarks |
| No point the scan hides is ever `detected` | synthetic sweep | zero, at every pose | **not met** by pose table and mesh test together, the table given the true turn: 3 of 187 (clear cases), 12 of 218 (majority) |
| A frontal image is untouched | unit test on a frontal mesh | every landmark and metric identical to today | the mesh test alone: no landmark hidden at 0° (6 of 466 vertices are); 4 visible landmarks hidden at −5° |
| The pose map transfers to real faces | `npm run test:photos`, photographs with a bracketed turn | calibrated yaw inside the bracket; otherwise fall back to coarse bins | not run: no photographs |
| Scores before / after | owner's photographs | reviewed by the owner — a judgement, not a threshold | not run |

## 13. Plan, in steps that can each be reviewed

1. **Experiment, no product change:** mesh test and pose calibration against the rendered scan, in the harness.
   Decides whether §5.2 holds. *Changes nothing for users.*
   — *Mesh test: run on 2026-11-22; §5.2 does not hold as written. Pose calibration: run on 2026-11-26
   (`../pose-calibration.md`); a map was fitted and tested, and none was adopted — it holds for pure turns and not
   for a turn with pitch or roll.*
2. `domain/landmarks/pose.ts` and `visibility.ts`: pure functions, tables, tests. *Changes nothing for users.*
3. Store `visibility` and `side`; show the three states in the editor; metrics unchanged. *Display only.*
4. `.near` / `.far` in the resolver; side metrics use them. *Changes right-facing profiles.*
5. Metric pose ranges and `tolerates`; `out of range` and `estimated` outcomes. *Changes scores — engine 0.6.0.*
6. Optional: the Pose Landmarker experiment (option B).

Steps 1–3 are safe to start on a go-ahead for the design; step 5 needs the scoring decisions in
`scoring-semantics.md`.

After step 1: step 2 should wait for the answer to question 6 below. `visibility.ts` as described would implement a
rule that is known to miss its own acceptance check.

## 14. Questions for the owner

1. Is `estimated` allowed to feed any metric at all (tagged, down-weighted), or should estimates be display-only?
2. Should a three-quarter image keep producing metrics, or become a visual reference until oblique metrics exist?
3. Starting thresholds in §5.1 and §8: adopt as provisional, or wait for the calibration on your photographs?
4. May a person place a point on a hidden surface (flagged), or should the editor refuse?
5. Run the Pose Landmarker experiment (option B)?
6. *Added after the experiment of 2026-11-22.* Neither test, nor both together, keeps every hidden point from being
   called `visible` on the scan. Which way out?
   - keep the design and replace "zero" in §12 by a measured rate with a stated limit;
   - let `visible` claim less — "not known to be hidden" — and say so wherever it is shown;
   - drop the mesh test and rely on a pose table with new starting values and a near-side limit (§5.1, *Measured*) —
     simpler; with the present values and the true turn the table lets 10 of 187 hidden readings through where the
     mesh test lets 3, and values fitted to this one scan would say little about faces;
   - look for another source of occlusion (options B, D or E in §11) before building anything.
