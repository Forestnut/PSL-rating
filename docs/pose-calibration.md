# Pose calibration

**Status: protocol only.** This file was written and committed before the experiment was run on the poses it lists.
The results follow in a later commit, below the protocol, and anything that was chosen after a result had been seen
is listed under its own heading.

It is the second half of step 1 of the plan in [`design/landmark-visibility.md`](./design/landmark-visibility.md)
(§13): the first half, the mesh test, is [`mesh-visibility-experiment.md`](./mesh-visibility-experiment.md).

**Nothing under `src/` is changed by this work.** No pose logic is added to the app, no threshold of the app or of
the design is moved, and detection, scoring and the data model stay as they are. Everything lives in `e2e/`, `tests/`
and `docs/`.

---

## Protocol — fixed before the run

### P1. Question

How far are the head angles FaceLab reads from the detector from the rotation the harness applied to the head — for
yaw, and for pitch and roll as far as the harness can say what the true value is?

### P2. What was already known when this was written

Published on 2026-11-22 (`mesh-visibility-experiment.md` §3), from 31 pure turns in steps of 5°: the yaw read from
the matrix is 7.5 / 15.6 / 24.2 / 32.4 / 37.4 / 46.4° at a true 10 … 60°, the yaw read from the outer canthi
8.1 / 17.4 / 26.6 / 36.5 / 44.1 / 57.3°; a face is found up to ±60° and not at ±65°. The choices below were made
knowing these twelve pairs and their mirror images, and nothing else: no reading of pitch or roll, none of
`yawFromLandmarks`, none of a combined pose, none between the 5° steps had been looked at.

### P3. The readings that are compared

| Reading | How it is computed | Where the app uses it today |
| --- | --- | --- |
| `yaw.matrix` | `poseFromMatrix(matrix).yaw` | stored as the pose of a landmark set; decides the yaw warning (> 12°, error > 25°), the suitability figures and the suggested view |
| `yaw.canthal` | angle of the 3D vector between mesh vertices 33 and 263, `atan2(Δz, Δx)` | not used — it is the design's candidate (§4.1 there) |
| `yaw.fissure` | `yawFromLandmarks(set)`: the ratio of the two palpebral fissure lengths | the fallback when a landmark set carries no pose |
| `pitch.matrix` | `poseFromMatrix(matrix).pitch` | stored; warning above 10° |
| `roll.eyeLine` | `rollFromLandmarks(set)`: the angle of the line through the two pupils — the formula `detectLandmarks` uses | stored as the roll of the pose, replacing the matrix roll; warning above 4°, error above 8° |
| `roll.matrix` | `poseFromMatrix(matrix).roll` | computed, then replaced by the eye line |

Each is computed by the app's own exported function where one exists. The landmark set is the app's mapping of the
mesh (`mapMeshToLandmarks`); the positions it gives do not depend on the view an image is filed under. No other
estimator is added, tried or compared.

### P4. What counts as the truth

The harness places the head with three numbers. In the order it applies them: the head is turned by **yaw** about
its own vertical axis, then tipped by **pitch** about the camera's horizontal axis, then rotated by **roll** about
the line of sight. Every picture carries a further 10° of pitch that the harness adds to make the frontal picture
(`RENDER.pitch`). Writing `R(pose) = Rz(roll) · Rx(10° + pitch) · Ry(yaw)`, the frontal picture is `R(front) = Rx(10°)`.

`poseFromMatrix` reads a matrix in another order (roll about the head's front-to-back axis first, then pitch, then
yaw). For a rotation about one axis the two orders give the same three numbers; for a combined pose they do not —
and every turned picture is a combined pose, because of the 10°. A difference that comes from the order of the
angles is not an error of the detector and must not be counted as one. So:

- **Yaw** (`yaw.matrix`, `yaw.canthal`, `yaw.fissure`): the truth is the yaw the harness applied. Positive means
  the subject's left half is turned away from the camera. Next to it the same pose is given *in the app's angle
  order* (below), so that the size of the difference between the two can be seen.
- **Angles from the matrix in the app's order** (`pitch.matrix`, `roll.matrix`, and the second column for
  `yaw.matrix`): `poseFromMatrix` applied to `R(pose) · R(front)⁻¹ · M(front)`, where `M(front)` is the rotation the
  detector reports for the frontal picture. In words: what the detector would report if, starting from its own
  reading of the frontal picture, it followed the applied rotation exactly. The same function reads the truth and
  the estimate, so its clamps and its order apply to both.
- **Roll from the eye line** (`roll.eyeLine`): the two spots of the scan that lie under the pupils of the frontal
  detection are followed into every pose by the renderer; the truth is the angle of the line through them in that
  picture, by the app's own formula.

Consequences that follow from these definitions and are not findings:

- The second and third truth are **anchored at the frontal picture**: there the error is zero by construction, and
  an offset that is the same in every picture cannot be seen. The harness has no independent knowledge of where
  "pitch 0" of this head is: the 10° make its frontal picture, and no reference for that value is recorded.
- For pitch, therefore, only the *change* can be checked, not the absolute value.
- The frontal reading of each estimator is reported on its own, as an offset.

### P5. Poses

All with the harness's camera and picture (1024 × 1024, 14° field of view, the scan of `e2e/support/env.ts`).

| Sweep | Poses | Pictures |
| --- | --- | ---: |
| A — yaw | yaw −90° … +90° in steps of 1°; pitch and roll as in the frontal picture | 181 |
| B — pitch | pitch −30° … +30° in steps of 1° relative to the frontal picture; yaw 0, roll 0 | 60 more |
| C — roll | roll −30° … +30° in steps of 1°; yaw 0, no added pitch | 60 more |
| C′ — roll, extreme | roll ±45°, ±60°, ±90°, 180° | 7 |
| D — combined | yaw ±15°, ±30°, ±45°, ±60°, each with pitch −20°, −10°, +10°, +20° and each with roll −20°, −10°, +10°, +20° | 64 |
| E — mirrored | every picture of A flipped left to right before detection | (no new picture) |

372 pictures, 553 detections. Neighbouring poses of a sweep are 1° apart and are not independent observations: the
figures describe a curve on one head, not a population.

### P6. Measures

For a reading and a set of poses with a face: *error* = reading − truth, in degrees.

- **n** — poses with a face; and separately the number of poses in the set without one. A pose without a face has
  no reading; it is counted, never scored as an error.
- **median of the signed error** — the direction of the bias.
- **median, p90 and maximum of the absolute error.** p90 is the value at rank 0.9 · (n − 1) of the sorted absolute
  errors, interpolated linearly between its two neighbours. It is always computed and n is printed with it; with
  fewer than ten poses it is practically the maximum.
- For yaw, where |truth| ≥ 10°: the **median of reading ÷ truth**, which is how the design states the bias
  ("under-reads by …").
- The pose at which the maximum occurs.

### P7. Ranges

- Yaw (sweep A), by |applied yaw|: **0–15°, 16–35°, 36–55°, 56° and more** — the bands of the visibility experiment,
  which were set on 2026-11-22 before its first run.
- Pitch (sweep B), by |added pitch|: **1–10°, 11–20°, 21–30°**.
- Roll (sweep C), by |applied roll|: **1–10°, 11–20°, 21–30°**; the poses of C′ are reported one by one.
- Sweep D: by what was added — pitch ±10°, pitch ±20°, roll ±10°, roll ±20° — and, for each yaw reading, the change
  of its error against the same yaw without the added angle.

### P8. Both directions

Every range is reported for the negative side, the positive side and both together. In addition:

- for every turn θ of sweep A, the difference between the two sides, |reading(+θ)| − |reading(−θ)|;
- **the mirror check (sweep E).** A flipped picture of the head at +θ is a picture of a mirror-image head at −θ, so
  an even-handed estimator returns the negated yaw and roll and the same pitch. The sum reading(picture) +
  reading(flipped picture) for yaw and roll, and the difference for pitch, is the estimator's own handedness.
  How it will be read was fixed here: where the two sides of sweep A differ by about as much as the mirror check
  shows, the difference is the detector's; where the mirror check shows nothing and the sides still differ, it is
  the head or the light (the scan is not symmetric and the key light stands to one side).

### P9. Extremes

- The largest turn on each side at which a face is found, in steps of 1°, and whether a face is found again beyond
  it up to ±90°. Every reading at the three outermost poses with a face on each side.
- The ends of the pitch and the roll sweep, and the seven poses of C′.
- Any reading that sits on a clamp of `poseFromMatrix` (yaw ±90°, pitch ±60°, roll ±90°).
- The five largest absolute errors of every reading, with their poses.
- Along sweep A: the number of neighbouring pairs at which a yaw reading does not rise with the turn, and the
  largest such step back. A table from reading to turn needs a reading that rises.
- The scale of the rotation part of the matrix: `poseFromMatrix` takes the pitch from one entry without
  normalising, which is only right when that scale is 1.

### P10. A fitted table, tested on poses it was not fitted to

The design proposes a monotone piecewise-linear table from reading to turn (§4.2) and asks that it reproduce the
known angles (§12, first row). Whether such a table can do that on this head is tested as follows.

- **Fitted** for `yaw.matrix` and for `yaw.canthal`, on the poses of sweep A at multiples of 10° from −60° to +60° —
  the thirteen poses whose readings were already published. Made monotone by pooling neighbours that step back.
  Outside the outermost knots the last segment is continued.
- **Two forms:** one table per side as measured, and one symmetric table (the mean of the two sides, applied to the
  magnitude of the reading).
- **Tested** on (i) the other poses of sweep A — the same condition at other angles — and (ii) sweep D — pitch or
  roll added. *Residual* = table(reading) − applied yaw, with the measures of P6 and the ranges of P7.
- The design's check reads "error within the stated `yawRange` at every pose" and states no width. The experiment
  reports the half-width that would have been needed here: the largest residual, per condition. That is a
  measurement on one head. It is not a proposed width, and no width is adopted.
- The table is data of this experiment. It is not stored under `src/` and not used by the app.

### P11. Repeatability, the record, regression

- The CPU delegate is the run of record (it is the app's default). It is run twice; the largest difference between
  the two runs is reported. The GPU delegate (software WebGL here) is run once and the largest difference from the
  CPU run is reported.
- The readings of record are committed as numbers — per pose: the angles applied, whether a face was found, the
  sixteen numbers of the matrix, the six readings and their truths. No picture and no mesh.
- Unit tests recompute every published figure from that record and check that `poseFromMatrix` still reads the
  recorded matrices as recorded.
- The experiment compares a fresh run with the record. **Tolerance, fixed here: 0.5°** for every reading at
  |yaw| ≤ 55° on the same library version, delegate and render revision — an order of magnitude below the smallest
  bias already published, and far above rounding. Beyond 55° and in any other environment the differences are
  reported and do not fail the run.
- The browser suite checks that the pose the *app* stores for its frontal and its 40° render is the record's reading
  for that pose within the same 0.5°, so that the calibration is about what the app does and not only about the
  harness's detector page.

### P12. What a result will not be taken to mean

- **A good pose estimate is not evidence that a landmark is visible.** Given the *true* turn, the pose table of the
  design still called 10 of 187 hidden landmark readings visible in the clear cases and 28 of 218 by majority
  (`mesh-visibility-experiment.md` §4.4). A calibrated estimate can at best equal the true turn.
- One head — bald, eyes closed, one lens, one light, rendered. A table fitted here describes this scan. Whether it
  describes a face is a question for photographs with a known turn (`npm run test:photos`), which do not exist yet.
- No threshold of the app (12°, 25°, 4°, 8°, 10°) is changed, whatever the readings turn out to be.
