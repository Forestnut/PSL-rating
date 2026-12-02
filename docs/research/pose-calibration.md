# Pose calibration

**Status: run on 2026-11-26.** The protocol below was written and committed (`17a5804`) before the experiment was
run on the poses it lists, and the code that analyses a run, with its unit tests, was committed (`095d405`) before the
first run. The results follow the protocol. What was corrected, added or done differently after a result had been seen
is listed under [After the first run](#after-the-first-run), and nowhere else.

It is the second half of step 1 of the plan in [`design/landmark-visibility.md`](../design/landmark-visibility.md)
(§13): the first half, the mesh test, is [`mesh-visibility-experiment.md`](./mesh-visibility-experiment.md).

**Nothing under `src/` is changed by this work.** No pose logic is added to the app, no threshold of the app or of
the design is moved, and detection, scoring and the data model stay as they are. Everything lives in `e2e/`, `tests/`
and `docs/`.

Contents: [Findings](#findings) · [Protocol](#protocol--fixed-before-the-run) · [Results](#results) ·
[After the first run](#after-the-first-run) · [Regression](#regression) · [Reproducing](#reproducing)

---

## Findings

One rendered head scan — bald, eyes closed, one lens, one light — in 372 pictures; the project's build of MediaPipe
(0.10.35) on the CPU delegate, which is the app's default. *Error* is reading − truth, in degrees. Every figure in this
list is recomputed from the committed record by `tests/pose-calibration.test.ts`, except those of finding 12.

1. **The yaw the app stores reads too little, on both sides.** The yaw from the matrix is 0.83 of the turn up to
   35°, 0.79 at 36–55° and 0.74 beyond (median of reading ÷ turn). Its median absolute error is 1.1° at 0–15°, 4.8° at
   16–35°, 9.5° at 36–55° and 15.1° from 56°; p90 2.9° / 6.0° / 13.3° / 16.8°; largest 3.3° / 6.8° / 14.8° / 17.9°. The
   order in which the app reads the angles is not the cause: over the whole sweep it accounts for at most 0.84°.
2. **The two sides differ by about a degree, and the detector is not what makes them differ.** The positive side reads
   a median of 1.3° less than the negative one (largest difference 5.1°). The mirror check puts a median of 0.1° of that
   on the detector (largest 1.7°) and 1.2° on the head and the light (largest 4.6°). Held against a truth that starts
   from the detector's own frontal reading, the two sides agree in every range up to 55°: 0.83 and 0.82, 0.81 and
   0.81, 0.79 and 0.79 of the turn.
3. **The yaw from the outer canthi — the design's candidate, not used by the app — is closer, and one-sided here.**
   It is 0.94 / 0.93 / 0.93 / 0.94 of the turn with both sides together; 1.04 … 0.96 on the negative side, 0.85 … 0.93
   on the positive one. Median absolute error 1.2° / 1.5° / 3.2° / 3.7°, largest 2.3° / 3.5° / 6.6° / 5.9°. It is an
   angle in the axes of the picture: with the head rolled by −90° and +90° and not turned it reads −36.5° and −120.5°.
4. **The fallback, `yawFromLandmarks`, does not measure the turn of this head.** It reads −11.7° on the frontal
   picture and 19.0° and −22.2° at ±5°. Median reading ÷ turn 2.31 / 1.68 / 1.38 / 1.20, median absolute error 16.2° /
   17.3° / 16.6° / 11.8°. The formula is the arc cosine of the ratio of two lengths, which is steep where the lengths
   are nearly equal: two fissures that differ by 2 % read 11.5°.
5. **A face is found up to about 60°, and the edge is ragged.** Walking outwards in steps of 1°, the face is lost
   after −58° (found again at −60° and −61°) and after +63°. The same pictures flipped left to right: after −65° and
   after +64° (found again at +66°). In the combined poses one picture has no face: yaw −60° with pitch −20°.
6. **Pitch: only the change can be checked, and the reading follows part of it.** The frontal picture reads 6.87°.
   ±10° of pitch move the reading by +7.3° and −6.8°, ±30° by +21.8° and −26.8°. Median absolute error against the
   truth that follows the applied rotation: 1.3° at 1–10°, 3.4° at 11–20°, 4.3° at 21–30°; p90 2.8° / 4.4° / 8.1°;
   largest 8.4°.
7. **Roll is accurate while the head is not turned.** Over ±30° the roll from the eye line — the one the app stores —
   has a median absolute error of 0.5° and a largest of 1.3°; the roll from the matrix 0.2° and 0.6°. At ±45°, ±60° and
   ±90° both stay within 1°. The two count in opposite directions: +10° applied reads −10.4° from the eye line and
   +10.1° from the matrix.
8. **On a turned head the eye line is not the roll of the head.** Every picture of the harness carries 10° of pitch.
   With it, the line through the pupils of the scan is tilted in the picture by −9.9° and +7.7° when the head is turned
   by +40° and −40°, and by −20.2° and +16.9° at ±60° — with no roll applied. The reading follows that line: median
   absolute error 0.5° / 1.3° / 2.5° / 3.1° by yaw range, largest 7.0°.
9. **A picture turned upside down reads as a frontal, level face.** At a roll of 180° a face is found, and the
   readings are yaw 3.8°, pitch −7.3°, roll 0.7° from the matrix and 1.1° from the eye line. The matrix is that of an
   upright head and the canthi lie as on an upright face.
10. **Pitch or roll added to a turn moves the yaw readings.** Against the same turn alone, ±20° of pitch change the
    yaw from the matrix by up to 7.3° and the yaw from the canthi by up to 11.1°; ±20° of roll by up to 9.0° and 9.1°.
    The largest error of the yaw from the matrix in the whole protocol is −20.9°, at yaw +60° with pitch +20°.
11. **A fitted table works on pure turns and does not carry to combined poses.** Fitted on 13 turns and tested on
    the 107 other turns inside ±60° that have a face, one table per side leaves a median absolute residual of 0.4°, a
    p90 of 1.8° and a largest of 4.0° for the matrix, and 0.4° / 1.4° / 2.4° for the canthi. With 10° or 20° of pitch or
    roll added, the same tables are off by up to 18.1° (matrix, per side), 10.4° (matrix, symmetric), 9.3° and 9.6°
    (canthi). The readings also do not rise with every degree: 7 of 122 neighbouring steps of the matrix yaw go back,
    by up to 0.55°.
12. **The readings repeat exactly on the CPU delegate and differ on the GPU delegate.** Five CPU runs gave the same
    number at every pose, to the last recorded digit. One run on the GPU delegate (software WebGL in this environment)
    differs from the record by up to 1.9° in the yaw from the matrix, 3.2° in the yaw from the canthi, 1.5° in pitch
    and 2.5° in the roll from the eye line where the yaw applied is within ±55°, and loses the face after −60° and +64°
    instead of −58° and +63°. Measured once, on 2026-11-26; not held by a test.

### What the findings do not show

- **Nothing about visibility.** A pose estimate, however good, says where the head points. Whether a landmark lies on
  a surface the camera sees is a different question, and the true turn does not answer it either: given the true turn,
  the pose table of the design still called 10 of 187 hidden landmark readings visible in the clear cases and 28 of 218
  by majority (`mesh-visibility-experiment.md` §4.4).
- **Nothing about faces in general.** One scan. The 372 pictures are 1° apart along three curves on that scan; they
  are not 372 observations of a population, and a p90 over them is a point on a curve, not a confidence limit.
- **Nothing about the absolute pitch.** The harness makes its frontal picture with 10° of pitch and has no reference
  for where "pitch 0" of this head is; the detector reads 6.87° there. Which is nearer the truth is not known.
- **No threshold is changed or proposed.** The limits of the app (12°, 25°, 4°, 8°, 10°) and the starting values of
  the design are as they were.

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

---

## Results

The tables in this part are quoted from the analysis of the committed record,
`e2e/visibility/pose-calibration.record.json`. They sit between `<!-- table: … -->` comments; the experiment rewrites
them when it rewrites the record, and a unit test fails if one of them is not the table the record gives.

### R1. The run

| | |
| --- | --- |
| Date | 2026-11-26 |
| Library, model | `@mediapipe/tasks-vision` 0.10.35, `face_landmarker.task` (the pinned file) |
| Delegate of record | CPU |
| Browser | HeadlessChrome 153 (`@sparticuz/chromium`), software rendering |
| Pictures | 372, 1024 × 1024 px, render revision 1; 341 of them rendered for this experiment, 31 already in the harness's cache |
| Detections | 553: every picture once, the 181 of the yaw sweep a second time flipped left to right |
| A face found | in 314 of the 372 pictures |
| Duration | about two minutes with the pictures to render, about one minute afterwards |

### R2. Checks on the method

Before a reading is compared with anything, the run checks that the truth describes the picture. It fails, and
measures nothing, if one of these does not hold.

| Check | Result |
| --- | --- |
| The rotation of the head in the scene against `Rz(roll) · Rx(10° + pitch) · Ry(yaw)`, largest difference of a matrix entry over the 372 poses | 3.3 · 10⁻¹⁶ |
| The rotation from the frontal picture to each pose, taken from the scan as it is drawn, against the same arithmetic | 3.3 · 10⁻¹⁶ |
| The camera's rotation against none | 0 |
| The two spots under the frontal pupils, traced back into the frontal picture | within 0.001 px of the pupils |
| Length of the three columns of the rotation part of the matrix, over every detection with a face | 0.999998 … 1.000002, the columns perpendicular to 10⁻⁶ |

The last line is the scale that P9 asks about: `poseFromMatrix` takes the pitch from one entry without normalising,
and here that is right.

**Signs.** The axes of the detector's matrix were an assumption when the truth was written. What each reading says
for +10° and −10° of its own angle:

<!-- table: signs -->
| Reading | Applied +10° | Applied −10° |
| --- | --- | --- |
| `yaw.matrix` | 7.5° | −9.0° |
| `yaw.canthal` | 8.1° | −10.6° |
| `yaw.fissure` | 25.4° | −27.7° |
| `pitch.matrix` | 14.1° | 0.1° |
| `roll.eyeLine` | −10.4° | 9.3° |
| `roll.matrix` | 10.1° | −9.7° |
<!-- /table -->

The three angles of the matrix and the yaw from the canthi count in the direction of the harness. The roll from the
eye line counts the other way; its truth is computed by the same formula from the traced spots, so the two agree by
construction. Along each pure sweep the truth and the reading move in the same direction, and **no sign of the truth
had to be corrected after the run.**

**The order of the angles.** For a pure turn, the yaw in the app's order differs from the yaw applied by at most
0.84° over the sweep, once the frontal reading is taken off (second column of the table in R4). The two truths for the
yaw from the matrix therefore tell the same story; both are given.

### R3. The frontal picture

<!-- table: frontal -->
| Reading | On the frontal picture |
| --- | --- |
| `yaw.matrix` | −0.84° |
| `yaw.canthal` | −1.37° |
| `yaw.fissure` | −11.72° |
| `pitch.matrix` | 6.87° |
| `roll.eyeLine` | −0.83° |
| `roll.matrix` | 0.34° |
<!-- /table -->

These are offsets, not errors: P4 anchors the second and third truth at this picture. For the yaw readings, which are
held against the yaw applied, the offset is part of the error — and part of the reason why the two sides differ in
the tables of R4 that are held against the yaw applied.

### R4. Yaw

Every reading on its own sweep, both sides together. The tables per side follow.

<!-- table: summary -->
| Reading | Held against | Sweep | Range | Poses with a face | Without | Median error | Median \|error\| | p90 \|error\| | Max \|error\| | Worst at | Reading ÷ truth |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `yaw.matrix` | `yaw.applied` | A — yaw | 0–15° | 31 | 0 | −0.8° | 1.1° | 2.9° | 3.3° | yaw +15° | 0.83 |
| `yaw.matrix` | `yaw.applied` | A — yaw | 16–35° | 40 | 0 | −0.6° | 4.8° | 6.0° | 6.8° | yaw +34° | 0.83 |
| `yaw.matrix` | `yaw.applied` | A — yaw | 36–55° | 40 | 0 | −0.3° | 9.5° | 13.3° | 14.8° | yaw +54° | 0.79 |
| `yaw.matrix` | `yaw.applied` | A — yaw | 56° and more | 13 | 57 | −13.6° | 15.1° | 16.8° | 17.9° | yaw −61° | 0.74 |
| `yaw.canthal` | `yaw.applied` | A — yaw | 0–15° | 31 | 0 | −1.2° | 1.2° | 1.9° | 2.3° | yaw +11° | 0.94 |
| `yaw.canthal` | `yaw.applied` | A — yaw | 16–35° | 40 | 0 | −1.0° | 1.5° | 3.4° | 3.5° | yaw +27° | 0.93 |
| `yaw.canthal` | `yaw.applied` | A — yaw | 36–55° | 40 | 0 | −0.8° | 3.2° | 6.1° | 6.6° | yaw +52° | 0.93 |
| `yaw.canthal` | `yaw.applied` | A — yaw | 56° and more | 13 | 57 | −2.7° | 3.7° | 5.6° | 5.9° | yaw +56° | 0.94 |
| `yaw.fissure` | `yaw.applied` | A — yaw | 0–15° | 31 | 0 | −11.7° | 16.2° | 18.4° | 19.5° | yaw −15° | 2.31 |
| `yaw.fissure` | `yaw.applied` | A — yaw | 16–35° | 40 | 0 | −0.9° | 17.3° | 18.3° | 19.0° | yaw −23° | 1.68 |
| `yaw.fissure` | `yaw.applied` | A — yaw | 36–55° | 40 | 0 | 0.0° | 16.6° | 19.4° | 21.2° | yaw −38° | 1.38 |
| `yaw.fissure` | `yaw.applied` | A — yaw | 56° and more | 13 | 57 | 9.2° | 11.8° | 14.9° | 16.3° | yaw −56° | 1.20 |
| `pitch.matrix` | `pitch.followed` | B — pitch | 1–10° | 20 | 0 | −0.2° | 1.3° | 2.8° | 3.2° | pitch −10° |  |
| `pitch.matrix` | `pitch.followed` | B — pitch | 11–20° | 20 | 0 | 0.4° | 3.4° | 4.4° | 4.8° | pitch −15° |  |
| `pitch.matrix` | `pitch.followed` | B — pitch | 21–30° | 20 | 0 | −0.4° | 4.3° | 8.1° | 8.4° | pitch +29° |  |
| `roll.eyeLine` | `roll.eyeLine` | C — roll | 1–10° | 20 | 0 | 0.4° | 0.4° | 1.1° | 1.2° | roll +8° |  |
| `roll.eyeLine` | `roll.eyeLine` | C — roll | 11–20° | 20 | 0 | 0.5° | 0.5° | 1.0° | 1.3° | roll −14° |  |
| `roll.eyeLine` | `roll.eyeLine` | C — roll | 21–30° | 20 | 0 | 0.6° | 0.6° | 1.0° | 1.1° | roll −22° |  |
| `roll.matrix` | `roll.followed` | C — roll | 1–10° | 20 | 0 | −0.1° | 0.1° | 0.4° | 0.5° | roll +8° |  |
| `roll.matrix` | `roll.followed` | C — roll | 11–20° | 20 | 0 | −0.3° | 0.3° | 0.5° | 0.6° | roll −17° |  |
| `roll.matrix` | `roll.followed` | C — roll | 21–30° | 20 | 0 | −0.3° | 0.3° | 0.5° | 0.5° | roll −22° |  |
<!-- /table -->

The curve, every 5°:

<!-- table: curve -->
| Turn applied | In the app's angle order, frontal reading taken off | `yaw.matrix` (+ / −) | `yaw.canthal` (+ / −) | `yaw.fissure` (+ / −) |
| --- | --- | --- | --- | --- |
| 0° | 0.0° | −0.8° | −1.4° | −11.7° |
| ±5° | 5.0° / −5.0° | 3.8° / −5.2° | 3.8° / −6.2° | 19.0° / −22.2° |
| ±10° | 10.1° / −10.1° | 7.5° / −9.0° | 8.1° / −10.6° | 25.4° / −27.7° |
| ±15° | 15.1° / −15.1° | 11.7° / −13.2° | 13.1° / −15.1° | 31.3° / −34.5° |
| ±20° | 20.1° / −20.1° | 15.6° / −16.7° | 17.4° / −19.0° | 38.2° / −37.6° |
| ±25° | 25.1° / −25.1° | 19.3° / −21.0° | 21.6° / −24.4° | 41.7° / −42.5° |
| ±30° | 30.1° / −30.1° | 24.2° / −25.1° | 26.6° / −29.2° | 45.1° / −47.6° |
| ±35° | 35.1° / −35.1° | 28.3° / −29.3° | 31.8° / −34.5° | 50.6° / −52.0° |
| ±40° | 40.1° / −40.1° | 32.4° / −33.6° | 36.5° / −38.6° | 57.5° / −59.1° |
| ±45° | 45.1° / −45.0° | 35.0° / −36.7° | 39.8° / −43.2° | 60.3° / −64.4° |
| ±50° | 50.0° / −50.0° | 37.4° / −38.0° | 44.1° / −46.3° | 65.8° / −64.8° |
| ±55° | 55.0° / −54.9° | 40.4° / −41.9° | 48.9° / −53.6° | 68.1° / −70.4° |
| ±60° | 59.9° / −59.9° | 46.4° / −43.0° | 57.3° / −56.3° | 69.4° / −71.3° |
| ±65° | 64.9° / −64.8° | — / — | — / — | — / — |
<!-- /table -->

The thirteen turns at multiples of 10° are the readings published on 2026-11-22; they come out the same.

**`yaw.matrix` against the yaw applied** — the yaw the app stores:

<!-- table: yaw.matrix -->
| Range | Side | Poses with a face | Without | Median error | Median \|error\| | p90 \|error\| | Max \|error\| | Worst at | Reading ÷ truth |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0–15° | − | 15 | 0 | 0.4° | 0.8° | 1.5° | 1.8° | yaw −15° | 0.90 |
| 0–15° | + | 15 | 0 | −1.9° | 1.9° | 3.1° | 3.3° | yaw +15° | 0.77 |
| 0–15° | both | 31 | 0 | −0.8° | 1.1° | 2.9° | 3.3° | yaw +15° | 0.83 |
| 16–35° | − | 20 | 0 | 4.0° | 4.0° | 5.6° | 5.8° | yaw −34° | 0.84 |
| 16–35° | + | 20 | 0 | −5.7° | 5.7° | 6.3° | 6.8° | yaw +34° | 0.78 |
| 16–35° | both | 40 | 0 | −0.6° | 4.8° | 6.0° | 6.8° | yaw +34° | 0.83 |
| 36–55° | − | 20 | 0 | 8.8° | 8.8° | 13.1° | 13.2° | yaw −54° | 0.81 |
| 36–55° | + | 20 | 0 | −10.1° | 10.1° | 14.0° | 14.8° | yaw +54° | 0.78 |
| 36–55° | both | 40 | 0 | −0.3° | 9.5° | 13.3° | 14.8° | yaw +54° | 0.79 |
| 56° and more | − | 5 | 30 | 15.2° | 15.2° | 17.5° | 17.9° | yaw −61° | 0.73 |
| 56° and more | + | 8 | 27 | −15.1° | 15.1° | 15.9° | 16.2° | yaw +59° | 0.74 |
| 56° and more | both | 13 | 57 | −13.6° | 15.1° | 16.8° | 17.9° | yaw −61° | 0.74 |
| all | − | 60 | 30 | 4.9° | 4.9° | 13.1° | 17.9° | yaw −61° | 0.84 |
| all | + | 63 | 27 | −6.1° | 6.1° | 14.6° | 16.2° | yaw +59° | 0.78 |
| all | both | 124 | 57 | −0.9° | 5.7° | 14.0° | 17.9° | yaw −61° | 0.80 |
<!-- /table -->

**`yaw.matrix` against the same rotation in the app's angle order.** The frontal picture is left out: its error is
zero by construction.

<!-- table: yaw.matrix, app order -->
| Range | Side | Poses with a face | Without | Median error | Median \|error\| | p90 \|error\| | Max \|error\| | Worst at | Reading ÷ truth |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0–15° | − | 15 | 0 | 1.3° | 1.3° | 2.5° | 2.7° | yaw −15° | 0.83 |
| 0–15° | + | 15 | 0 | −1.1° | 1.1° | 2.3° | 2.5° | yaw +15° | 0.82 |
| 0–15° | both | 30 | 0 | 0.1° | 1.2° | 2.4° | 2.7° | yaw −15° | 0.83 |
| 16–35° | − | 20 | 0 | 5.0° | 5.0° | 6.5° | 6.8° | yaw −34° | 0.81 |
| 16–35° | + | 20 | 0 | −5.0° | 5.0° | 5.6° | 6.1° | yaw +34° | 0.81 |
| 16–35° | both | 40 | 0 | 0.2° | 5.0° | 6.1° | 6.8° | yaw −34° | 0.81 |
| 36–55° | − | 20 | 0 | 9.7° | 9.7° | 13.9° | 14.0° | yaw −54° | 0.79 |
| 36–55° | + | 20 | 0 | −9.3° | 9.3° | 13.2° | 13.9° | yaw +54° | 0.79 |
| 36–55° | both | 40 | 0 | 0.5° | 9.3° | 13.8° | 14.0° | yaw −54° | 0.79 |
| 56° and more | − | 5 | 30 | 15.9° | 15.9° | 18.3° | 18.6° | yaw −61° | 0.72 |
| 56° and more | + | 8 | 27 | −14.2° | 14.2° | 15.0° | 15.3° | yaw +59° | 0.76 |
| 56° and more | both | 13 | 57 | −12.7° | 14.7° | 17.4° | 18.6° | yaw −61° | 0.75 |
| all | − | 60 | 30 | 5.8° | 5.8° | 13.9° | 18.6° | yaw −61° | 0.81 |
| all | + | 63 | 27 | −5.4° | 5.4° | 13.7° | 15.3° | yaw +59° | 0.80 |
| all | both | 123 | 57 | −0.1° | 5.6° | 13.9° | 18.6° | yaw −61° | 0.81 |
<!-- /table -->

**`yaw.canthal` against the yaw applied** — the design's candidate:

<!-- table: yaw.canthal -->
| Range | Side | Poses with a face | Without | Median error | Median \|error\| | p90 \|error\| | Max \|error\| | Worst at | Reading ÷ truth |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0–15° | − | 15 | 0 | −0.9° | 0.9° | 1.5° | 1.6° | yaw −4° | 1.04 |
| 0–15° | + | 15 | 0 | −1.6° | 1.6° | 2.0° | 2.3° | yaw +11° | 0.85 |
| 0–15° | both | 31 | 0 | −1.2° | 1.2° | 1.9° | 2.3° | yaw +11° | 0.94 |
| 16–35° | − | 20 | 0 | 0.7° | 0.7° | 1.0° | 1.0° | yaw −24° | 0.97 |
| 16–35° | + | 20 | 0 | −3.1° | 3.1° | 3.4° | 3.5° | yaw +27° | 0.88 |
| 16–35° | both | 40 | 0 | −1.0° | 1.5° | 3.4° | 3.5° | yaw +27° | 0.93 |
| 36–55° | − | 20 | 0 | 1.7° | 1.7° | 3.8° | 4.4° | yaw −51° | 0.96 |
| 36–55° | + | 20 | 0 | −4.8° | 4.8° | 6.4° | 6.6° | yaw +52° | 0.90 |
| 36–55° | both | 40 | 0 | −0.8° | 3.2° | 6.1° | 6.6° | yaw +52° | 0.93 |
| 56° and more | − | 5 | 30 | 2.4° | 2.4° | 4.1° | 4.5° | yaw −61° | 0.96 |
| 56° and more | + | 8 | 27 | −4.5° | 4.5° | 5.7° | 5.9° | yaw +56° | 0.93 |
| 56° and more | both | 13 | 57 | −2.7° | 3.7° | 5.6° | 5.9° | yaw +56° | 0.94 |
| all | − | 60 | 30 | 0.8° | 1.0° | 3.1° | 4.5° | yaw −61° | 0.97 |
| all | + | 63 | 27 | −3.2° | 3.2° | 5.8° | 6.6° | yaw +52° | 0.89 |
| all | both | 124 | 57 | −1.3° | 1.9° | 5.1° | 6.6° | yaw +52° | 0.93 |
<!-- /table -->

**`yaw.fissure` against the yaw applied** — `yawFromLandmarks`, the app's fallback for a set without a stored pose:

<!-- table: yaw.fissure -->
| Range | Side | Poses with a face | Without | Median error | Median \|error\| | p90 \|error\| | Max \|error\| | Worst at | Reading ÷ truth |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0–15° | − | 15 | 0 | −17.6° | 17.6° | 19.4° | 19.5° | yaw −15° | 2.52 |
| 0–15° | + | 15 | 0 | 15.2° | 15.2° | 16.0° | 16.3° | yaw +15° | 2.16 |
| 0–15° | both | 31 | 0 | −11.7° | 16.2° | 18.4° | 19.5° | yaw −15° | 2.31 |
| 16–35° | − | 20 | 0 | −17.6° | 17.6° | 18.6° | 19.0° | yaw −23° | 1.70 |
| 16–35° | + | 20 | 0 | 16.5° | 16.5° | 17.9° | 18.3° | yaw +19° | 1.65 |
| 16–35° | both | 40 | 0 | −0.9° | 17.3° | 18.3° | 19.0° | yaw −23° | 1.68 |
| 36–55° | − | 20 | 0 | −18.4° | 18.4° | 20.0° | 21.2° | yaw −38° | 1.42 |
| 36–55° | + | 20 | 0 | 16.3° | 16.3° | 18.5° | 18.9° | yaw +38° | 1.35 |
| 36–55° | both | 40 | 0 | 0.0° | 16.6° | 19.4° | 21.2° | yaw −38° | 1.38 |
| 56° and more | − | 5 | 30 | −13.3° | 13.3° | 15.9° | 16.3° | yaw −56° | 1.22 |
| 56° and more | + | 8 | 27 | 11.4° | 11.4° | 12.2° | 12.3° | yaw +61° | 1.19 |
| 56° and more | both | 13 | 57 | 9.2° | 11.8° | 14.9° | 16.3° | yaw −56° | 1.20 |
| all | − | 60 | 30 | −17.6° | 17.6° | 19.4° | 21.2° | yaw −38° | 1.54 |
| all | + | 63 | 27 | 15.6° | 15.6° | 18.0° | 18.9° | yaw +38° | 1.46 |
| all | both | 124 | 57 | −3.1° | 16.5° | 18.8° | 21.2° | yaw −38° | 1.49 |
<!-- /table -->

### R5. Both directions

For every turn θ with a face on both sides and in the flipped picture. *Two sides* is reading(+θ) + reading(−θ) for
the readings a mirror negates, and reading(+θ) − reading(−θ) for the pitch. *Detector's handedness* is the same sum or
difference between the picture at +θ and its own mirror image. *Head and light* is what is left.

<!-- table: sides -->
| Reading | Range | Turns compared | Two sides: median | largest | Detector's handedness: median | largest | Head and light: median | largest |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `yaw.matrix` | 0–15° | 15 | −1.6° | 1.9° | −0.1° | 0.6° | −1.4° | 1.8° |
| `yaw.matrix` | 16–35° | 20 | −1.3° | 1.9° | −0.1° | 0.8° | −1.1° | 1.9° |
| `yaw.matrix` | 36–55° | 20 | −0.9° | 1.9° | −0.1° | 1.1° | −0.9° | 2.4° |
| `yaw.matrix` | 56° and more | 5 | 0.0° | 5.1° | 0.5° | 1.7° | 1.7° | 4.6° |
| `yaw.matrix` | all | 60 | −1.3° | 5.1° | −0.1° | 1.7° | −1.2° | 4.6° |
| `yaw.canthal` | 0–15° | 15 | −2.5° | 2.8° | −0.3° | 0.7° | −2.2° | 2.7° |
| `yaw.canthal` | 16–35° | 20 | −2.2° | 3.1° | −0.6° | 1.7° | −1.6° | 2.5° |
| `yaw.canthal` | 36–55° | 20 | −2.1° | 4.6° | −0.8° | 2.6° | −1.4° | 4.3° |
| `yaw.canthal` | 56° and more | 5 | −3.1° | 4.7° | −0.3° | 2.8° | −0.4° | 4.4° |
| `yaw.canthal` | all | 60 | −2.3° | 4.7° | −0.5° | 2.8° | −1.8° | 4.4° |
| `yaw.fissure` | 0–15° | 15 | −3.2° | 23.0° | 0.0° | 15.0° | −4.2° | 8.0° |
| `yaw.fissure` | 16–35° | 20 | −1.3° | 4.0° | 1.6° | 3.3° | −2.3° | 4.5° |
| `yaw.fissure` | 36–55° | 20 | −1.8° | 4.1° | 1.1° | 2.9° | −2.2° | 5.2° |
| `yaw.fissure` | 56° and more | 5 | −1.8° | 4.1° | −3.6° | 6.4° | 1.9° | 4.5° |
| `yaw.fissure` | all | 60 | −2.0° | 23.0° | 0.6° | 15.0° | −2.3° | 8.0° |
| `pitch.matrix` | 0–15° | 15 | 0.3° | 1.4° | −0.1° | 1.2° | 0.2° | 0.7° |
| `pitch.matrix` | 16–35° | 20 | −0.1° | 1.2° | 1.2° | 2.4° | −1.4° | 2.9° |
| `pitch.matrix` | 36–55° | 20 | −3.1° | 4.6° | −1.2° | 2.8° | −2.0° | 2.8° |
| `pitch.matrix` | 56° and more | 5 | −4.6° | 6.2° | −2.1° | 4.4° | −2.6° | 3.4° |
| `pitch.matrix` | all | 60 | −0.8° | 6.2° | 0.1° | 4.4° | −1.6° | 3.4° |
| `roll.eyeLine` | 0–15° | 15 | −1.1° | 2.2° | −0.2° | 2.3° | −0.8° | 2.0° |
| `roll.eyeLine` | 16–35° | 20 | 0.8° | 3.7° | 1.4° | 3.0° | −0.3° | 2.4° |
| `roll.eyeLine` | 36–55° | 20 | 2.9° | 4.8° | 0.4° | 3.0° | 2.3° | 6.1° |
| `roll.eyeLine` | 56° and more | 5 | 1.9° | 5.4° | −2.0° | 2.6° | 3.9° | 4.4° |
| `roll.eyeLine` | all | 60 | 1.3° | 5.4° | 0.5° | 3.0° | 0.2° | 6.1° |
| `roll.matrix` | 0–15° | 15 | 0.1° | 0.9° | −0.6° | 1.3° | 0.8° | 1.2° |
| `roll.matrix` | 16–35° | 20 | −0.9° | 2.6° | −1.1° | 2.0° | 0.1° | 1.5° |
| `roll.matrix` | 36–55° | 20 | −4.3° | 5.4° | −2.7° | 5.2° | −1.0° | 3.0° |
| `roll.matrix` | 56° and more | 5 | −6.3° | 8.1° | −4.2° | 5.6° | −2.0° | 3.2° |
| `roll.matrix` | all | 60 | −1.3° | 8.1° | −1.2° | 5.6° | 0.0° | 3.2° |
<!-- /table -->

Read by the rule fixed in P8: for the yaw from the matrix and from the canthi the mirror check shows a median of a few
tenths of a degree, and the sides differ by more — the difference belongs to the head and the light, not to the
detector. The scan is not symmetric and the key light stands to one side; which of the two it is, the experiment
cannot say. The first row of `yaw.fissure` is dominated by one turn, ±1°, where the reading has the same sign on both
sides (−9.4° and −13.6°).

### R6. Extremes

**Where the face is lost.**

<!-- table: limits -->
| Side the head is turned to | Last turn with a face, walking outwards | The same pictures flipped left to right |
| --- | --- | --- |
| − | −58°; found again at −60°, −61° | −65°; not found again up to 90° |
| + | 63°; not found again up to 90° | 64°; found again at 66° |
<!-- /table -->

<!-- table: without a face elsewhere -->
Outside the yaw sweep no face was found at: yaw −60°, pitch −20°.
<!-- /table -->

Every reading at the three outermost poses with a face on each side:

<!-- table: outermost -->
| Turn applied | `yaw.matrix` | `yaw.canthal` | `yaw.fissure` | `pitch.matrix` | `roll.eyeLine` | `roll.matrix` |
| --- | --- | --- | --- | --- | --- | --- |
| −61° | −43.1° | −56.5° | −74.3° | 5.2° | 21.6° | −12.4° |
| −60° | −43.0° | −56.3° | −71.3° | 5.8° | 19.8° | −11.8° |
| −58° | −44.0° | −56.2° | −70.3° | 5.9° | 20.4° | −10.7° |
| 61° | 48.2° | 59.0° | 73.3° | 1.4° | −16.3° | 4.3° |
| 62° | 47.6° | 58.7° | 71.2° | 0.4° | −18.0° | 5.1° |
| 63° | 47.2° | 59.1° | 70.2° | −0.4° | −19.8° | 5.0° |
<!-- /table -->

**Does a yaw reading rise with the turn?** Neighbouring poses of the yaw sweep, 1° apart, between the outermost poses
with a face. A pair across a pose without a face is not counted.

<!-- table: steps -->
| Reading | Between | Neighbouring pairs | Not rising | Largest fall | at |
| --- | --- | --- | --- | --- | --- |
| `yaw.matrix` | −61° and 63° | 122 | 7 | 0.55° | yaw +61° |
| `yaw.canthal` | −61° and 63° | 122 | 8 | 0.92° | yaw −48° |
| `yaw.fissure` | −61° and 63° | 122 | 22 | 2.15° | yaw +61° |
<!-- /table -->

**The five largest errors of every reading**, over all 372 pictures:

<!-- table: largest -->
| Reading | Pose | Sweep | Read | Held against | Error |
| --- | --- | --- | --- | --- | --- |
| `yaw.matrix` | yaw +60°, pitch +20° | D | 39.1° | 60.0° | −20.9° |
| `yaw.matrix` | yaw +60°, roll −10° | D | 41.9° | 60.0° | −18.1° |
| `yaw.matrix` | yaw −61° | A | −43.1° | −61.0° | 17.9° |
| `yaw.matrix` | yaw −60° | A | −43.0° | −60.0° | 17.0° |
| `yaw.matrix` | yaw +60°, pitch +10° | D | 43.0° | 60.0° | −17.0° |
| `yaw.canthal` | roll +90° | C′ | −120.5° | 0.0° | −120.5° |
| `yaw.canthal` | roll −90° | C′ | −36.5° | 0.0° | −36.5° |
| `yaw.canthal` | yaw +60°, pitch +20° | D | 46.2° | 60.0° | −13.8° |
| `yaw.canthal` | yaw +30°, pitch +20° | D | 20.9° | 30.0° | −9.1° |
| `yaw.canthal` | yaw +45°, pitch +20° | D | 36.4° | 45.0° | −8.6° |
| `yaw.fissure` | roll +180° | C′ | 24.9° | 0.0° | 24.9° |
| `yaw.fissure` | yaw −45°, roll −20° | D | −67.5° | −45.0° | −22.5° |
| `yaw.fissure` | yaw −45°, roll +20° | D | −66.3° | −45.0° | −21.3° |
| `yaw.fissure` | yaw −15°, pitch +20° | D | −36.3° | −15.0° | −21.3° |
| `yaw.fissure` | yaw −38° | A | −59.2° | −38.0° | −21.2° |
| `pitch.matrix` | pitch +29° | B | 27.5° | 35.9° | −8.4° |
| `pitch.matrix` | pitch +30° | B | 28.6° | 36.9° | −8.2° |
| `pitch.matrix` | pitch +28° | B | 26.8° | 34.9° | −8.1° |
| `pitch.matrix` | pitch +27° | B | 26.4° | 33.9° | −7.5° |
| `pitch.matrix` | pitch +25° | B | 24.7° | 31.9° | −7.2° |
| `roll.eyeLine` | yaw −60°, pitch +20° | D | 24.9° | 43.3° | −18.4° |
| `roll.eyeLine` | yaw −60°, pitch −10° | D | 15.0° | −2.4° | 17.4° |
| `roll.eyeLine` | yaw +60°, pitch +20° | D | −27.9° | −44.9° | 16.9° |
| `roll.eyeLine` | yaw +60°, pitch −20° | D | 1.8° | 17.8° | −16.0° |
| `roll.eyeLine` | yaw −45°, pitch −20° | D | −0.7° | −12.3° | 11.5° |
| `roll.matrix` | roll +180° | C′ | 0.7° | −90.0° | 90.7° |
| `roll.matrix` | yaw +60°, pitch +20° | D | 15.2° | 26.5° | −11.4° |
| `roll.matrix` | yaw −60°, pitch +20° | D | −15.5° | −26.0° | 10.5° |
| `roll.matrix` | yaw −60°, pitch −10° | D | −8.7° | 0.5° | −9.2° |
| `roll.matrix` | yaw −45°, pitch +20° | D | −13.3° | −21.6° | 8.3° |
<!-- /table -->

Two rows need a remark. `roll.matrix` at a roll of 180°: the truth is read by `poseFromMatrix` like the estimate, and
its clamp turns 180° into −90°; the head is upside down and the reading says 0.7°, so the error is larger than the
90.7° the table can show. `yaw.canthal` at a roll of ±90°: the canthi stand above one another and `atan2(Δz, Δx)` has
no meaning; at ±45° and ±60° of roll it reads within 2° of its frontal value.

**Readings on a clamp of `poseFromMatrix`:**

<!-- table: clamped -->
| Reading | Pose | Read |
| --- | --- | --- |
| `roll.matrix` | roll +90° | 90.0° |
<!-- /table -->

**The ends of the pitch and of the roll sweep.** Each cell: the reading, and in brackets what it is held against.

<!-- table: ends -->
| Pose | Face | `yaw.matrix` | `yaw.canthal` | `yaw.fissure` | `pitch.matrix` | `roll.eyeLine` | `roll.matrix` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pitch −30° | yes | −1.2° (0.0°) | −1.6° (0.0°) | 13.9° (0.0°) | −19.9° (−23.1°) | −0.5° (−0.8°) | 0.5° (0.8°) |
| pitch +30° | yes | −0.6° (0.0°) | −1.7° (0.0°) | 4.1° (0.0°) | 28.6° (36.9°) | 0.4° (−0.6°) | 0.7° (−0.2°) |
| roll −30° | yes | −4.1° (0.0°) | −0.7° (0.0°) | −6.1° (0.0°) | 6.6° (5.5°) | 30.1° (29.2°) | −30.2° (−29.8°) |
| roll +30° | yes | 2.6° (0.0°) | −1.9° (0.0°) | −14.2° (0.0°) | 6.6° (6.4°) | −30.1° (−30.8°) | 30.4° (30.5°) |
<!-- /table -->

**Roll beyond the sweep** (C′):

<!-- table: roll, extreme -->
| Roll applied | Face | `roll.eyeLine` | held against | `roll.matrix` | held against | `yaw.matrix` | `pitch.matrix` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| −90° | yes | 88.6° | 89.2° | −89.8° | −89.6° | −8.7° | −0.4° |
| −60° | yes | 60.0° | 59.2° | −59.8° | −59.8° | −6.1° | 3.1° |
| −45° | yes | 45.1° | 44.2° | −45.3° | −44.8° | −5.8° | 5.0° |
| 45° | yes | −45.8° | −45.8° | 45.6° | 45.6° | 4.1° | 5.6° |
| 60° | yes | −60.0° | −60.8° | 60.3° | 60.6° | 5.4° | 4.3° |
| 90° | yes | 89.2° | 89.2° | 90.0° | 90.0° | 7.3° | 0.5° |
| 180° | yes | 1.1° | −0.8° | 0.7° | −90.0° | 3.8° | −7.3° |
<!-- /table -->

At +90° the roll from the eye line reads +89.2° where the sweep leads to −90°: `rollFromLandmarks` folds the angle
into (−90°, 90°], because the line through two pupils has no direction. The truth is folded the same way. At 180° a
face is found and every reading describes an upright, frontal head (finding 9).

### R7. Pitch

Against `pitch.followed`. The truth is anchored at the frontal reading, so the table says how well a *change* of pitch
is followed and nothing about the absolute value.

<!-- table: pitch -->
| Range | Side | Poses with a face | Without | Median error | Median \|error\| | p90 \|error\| | Max \|error\| | Worst at |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1–10° | − | 10 | 0 | 1.6° | 1.6° | 3.0° | 3.2° | pitch −10° |
| 1–10° | + | 10 | 0 | −1.3° | 1.3° | 2.1° | 2.7° | pitch +10° |
| 1–10° | both | 20 | 0 | −0.2° | 1.3° | 2.8° | 3.2° | pitch −10° |
| 11–20° | − | 10 | 0 | 4.1° | 4.1° | 4.7° | 4.8° | pitch −15° |
| 11–20° | + | 10 | 0 | −3.1° | 3.1° | 4.0° | 4.1° | pitch +19° |
| 11–20° | both | 20 | 0 | 0.4° | 3.4° | 4.4° | 4.8° | pitch −15° |
| 21–30° | − | 10 | 0 | 4.0° | 4.0° | 4.4° | 4.4° | pitch −27° |
| 21–30° | + | 10 | 0 | −7.1° | 7.1° | 8.3° | 8.4° | pitch +29° |
| 21–30° | both | 20 | 0 | −0.4° | 4.3° | 8.1° | 8.4° | pitch +29° |
| all | − | 30 | 0 | 3.7° | 3.7° | 4.4° | 4.8° | pitch −15° |
| all | + | 30 | 0 | −3.1° | 3.1° | 7.5° | 8.4° | pitch +29° |
| all | both | 60 | 0 | −0.2° | 3.3° | 5.8° | 8.4° | pitch +29° |
<!-- /table -->

On the negative side the error is positive and on the positive side negative: the reading moves less than the head.
The other readings over the pitch sweep, where they should not move:

<!-- table: other readings, sweep B -->
| Reading | Held against | Range | Side | Poses with a face | Without | Median error | Median \|error\| | p90 \|error\| | Max \|error\| | Worst at |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `yaw.matrix` | `yaw.applied` | all | both | 60 | 0 | −1.0° | 1.0° | 1.4° | 1.7° | pitch −11° |
| `yaw.canthal` | `yaw.applied` | all | both | 60 | 0 | −1.4° | 1.4° | 1.9° | 2.3° | pitch −11° |
| `yaw.fissure` | `yaw.applied` | all | both | 60 | 0 | −8.8° | 10.9° | 14.1° | 17.3° | pitch +17° |
| `yaw.matrix` | `yaw.followed` | all | both | 60 | 0 | −0.1° | 0.4° | 0.8° | 0.9° | pitch +20° |
| `roll.eyeLine` | `roll.eyeLine` | all | both | 60 | 0 | 0.5° | 0.6° | 1.7° | 3.1° | pitch +28° |
| `roll.matrix` | `roll.followed` | all | both | 60 | 0 | −0.2° | 0.3° | 0.5° | 0.8° | pitch +30° |
<!-- /table -->

### R8. Roll

`roll.eyeLine` against the line through the two traced spots — the roll the app stores:

<!-- table: roll.eyeLine -->
| Range | Side | Poses with a face | Without | Median error | Median \|error\| | p90 \|error\| | Max \|error\| | Worst at |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1–10° | − | 10 | 0 | 0.3° | 0.3° | 0.8° | 1.1° | roll −6° |
| 1–10° | + | 10 | 0 | 0.4° | 0.4° | 1.1° | 1.2° | roll +8° |
| 1–10° | both | 20 | 0 | 0.4° | 0.4° | 1.1° | 1.2° | roll +8° |
| 11–20° | − | 10 | 0 | 0.9° | 0.9° | 1.1° | 1.3° | roll −14° |
| 11–20° | + | 10 | 0 | 0.1° | 0.2° | 0.5° | 0.7° | roll +11° |
| 11–20° | both | 20 | 0 | 0.5° | 0.5° | 1.0° | 1.3° | roll −14° |
| 21–30° | − | 10 | 0 | 0.8° | 0.8° | 1.0° | 1.1° | roll −22° |
| 21–30° | + | 10 | 0 | 0.6° | 0.6° | 0.7° | 0.8° | roll +30° |
| 21–30° | both | 20 | 0 | 0.6° | 0.6° | 1.0° | 1.1° | roll −22° |
| all | − | 30 | 0 | 0.7° | 0.7° | 1.1° | 1.3° | roll −14° |
| all | + | 30 | 0 | 0.4° | 0.4° | 0.8° | 1.2° | roll +8° |
| all | both | 60 | 0 | 0.5° | 0.5° | 1.0° | 1.3° | roll −14° |
<!-- /table -->

`roll.matrix` against `roll.followed`:

<!-- table: roll.matrix -->
| Range | Side | Poses with a face | Without | Median error | Median \|error\| | p90 \|error\| | Max \|error\| | Worst at |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1–10° | − | 10 | 0 | −0.1° | 0.1° | 0.4° | 0.5° | roll −6° |
| 1–10° | + | 10 | 0 | −0.2° | 0.2° | 0.4° | 0.5° | roll +8° |
| 1–10° | both | 20 | 0 | −0.1° | 0.1° | 0.4° | 0.5° | roll +8° |
| 11–20° | − | 10 | 0 | −0.5° | 0.5° | 0.6° | 0.6° | roll −17° |
| 11–20° | + | 10 | 0 | −0.1° | 0.1° | 0.2° | 0.3° | roll +11° |
| 11–20° | both | 20 | 0 | −0.3° | 0.3° | 0.5° | 0.6° | roll −17° |
| 21–30° | − | 10 | 0 | −0.4° | 0.4° | 0.5° | 0.5° | roll −22° |
| 21–30° | + | 10 | 0 | −0.1° | 0.1° | 0.2° | 0.2° | roll +27° |
| 21–30° | both | 20 | 0 | −0.3° | 0.3° | 0.5° | 0.5° | roll −22° |
| all | − | 30 | 0 | −0.4° | 0.4° | 0.5° | 0.6° | roll −17° |
| all | + | 30 | 0 | −0.1° | 0.1° | 0.3° | 0.5° | roll +8° |
| all | both | 60 | 0 | −0.2° | 0.2° | 0.5° | 0.6° | roll −17° |
<!-- /table -->

The other readings over the roll sweep:

<!-- table: other readings, sweep C -->
| Reading | Held against | Range | Side | Poses with a face | Without | Median error | Median \|error\| | p90 \|error\| | Max \|error\| | Worst at |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `yaw.matrix` | `yaw.applied` | all | both | 60 | 0 | −0.9° | 1.9° | 3.0° | 4.1° | roll −30° |
| `yaw.canthal` | `yaw.applied` | all | both | 60 | 0 | −1.2° | 1.2° | 1.8° | 2.0° | roll +18° |
| `yaw.fissure` | `yaw.applied` | all | both | 60 | 0 | −10.2° | 10.2° | 14.2° | 16.0° | roll +26° |
| `yaw.matrix` | `yaw.followed` | all | both | 60 | 0 | 0.1° | 0.2° | 0.5° | 0.7° | roll −22° |
| `pitch.matrix` | `pitch.followed` | all | both | 60 | 0 | 0.1° | 0.3° | 0.6° | 1.1° | roll −30° |
<!-- /table -->

**Pitch and roll readings over the yaw sweep**, where the harness adds neither. The truths still move: the 10° of
pitch in every picture make the line through the pupils of a turned head slant (finding 8), and in the app's angle
order a turn about a tilted axis has a pitch and a roll of its own.

<!-- table: tilt over yaw -->
| Reading | Held against | Range | Side | Poses with a face | Without | Median error | Median \|error\| | p90 \|error\| | Max \|error\| | Worst at |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `pitch.matrix` | `pitch.followed` | 0–15° | both | 30 | 0 | −0.2° | 0.3° | 0.8° | 1.2° | yaw +7° |
| `pitch.matrix` | `pitch.followed` | 16–35° | both | 40 | 0 | −0.3° | 0.5° | 1.2° | 1.4° | yaw −17° |
| `pitch.matrix` | `pitch.followed` | 36–55° | both | 40 | 0 | 1.9° | 1.9° | 3.9° | 4.8° | yaw −49° |
| `pitch.matrix` | `pitch.followed` | 56° and more | both | 13 | 57 | −0.9° | 2.0° | 4.0° | 4.0° | yaw −56° |
| `pitch.matrix` | `pitch.followed` | all | both | 123 | 57 | 0.0° | 0.7° | 3.6° | 4.8° | yaw −49° |
| `roll.eyeLine` | `roll.eyeLine` | 0–15° | both | 30 | 0 | 0.4° | 0.5° | 1.2° | 1.6° | yaw +12° |
| `roll.eyeLine` | `roll.eyeLine` | 16–35° | both | 40 | 0 | 1.3° | 1.3° | 3.0° | 3.4° | yaw −32° |
| `roll.eyeLine` | `roll.eyeLine` | 36–55° | both | 40 | 0 | 1.4° | 2.5° | 6.5° | 7.0° | yaw −52° |
| `roll.eyeLine` | `roll.eyeLine` | 56° and more | both | 13 | 57 | 3.1° | 3.1° | 5.1° | 5.8° | yaw −57° |
| `roll.eyeLine` | `roll.eyeLine` | all | both | 123 | 57 | 1.0° | 1.2° | 5.8° | 7.0° | yaw −52° |
| `roll.matrix` | `roll.followed` | 0–15° | both | 30 | 0 | −0.2° | 0.2° | 0.6° | 0.8° | yaw +15° |
| `roll.matrix` | `roll.followed` | 16–35° | both | 40 | 0 | −0.8° | 0.8° | 1.3° | 2.2° | yaw +34° |
| `roll.matrix` | `roll.followed` | 36–55° | both | 40 | 0 | −2.0° | 2.0° | 3.9° | 4.5° | yaw −49° |
| `roll.matrix` | `roll.followed` | 56° and more | both | 13 | 57 | −3.7° | 3.7° | 4.7° | 4.8° | yaw +61° |
| `roll.matrix` | `roll.followed` | all | both | 123 | 57 | −1.1° | 1.1° | 3.7° | 4.8° | yaw +61° |
<!-- /table -->

### R9. Combined poses

Sweep D: yaw ±15°, ±30°, ±45°, ±60°, each with pitch or roll of ±10° or ±20°. Sixteen pictures per row. The last two
columns compare each error with the error at the same yaw alone.

<!-- table: combined -->
| Reading | Held against | Added to the yaw | Poses with a face | Without | Median error | Median \|error\| | p90 \|error\| | Max \|error\| | Worst at | Change against the same yaw alone: median | largest |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `yaw.matrix` | `yaw.applied` | pitch ±10° | 16 | 0 | −0.7° | 7.5° | 16.3° | 17.0° | yaw +60°, pitch +10° | −0.1° | 3.4° |
| `yaw.matrix` | `yaw.applied` | pitch ±20° | 15 | 1 | −2.4° | 6.8° | 13.9° | 20.9° | yaw +60°, pitch +20° | −0.6° | 7.3° |
| `yaw.matrix` | `yaw.applied` | roll ±10° | 16 | 0 | −0.5° | 7.8° | 14.2° | 18.1° | yaw +60°, roll −10° | −0.3° | 5.4° |
| `yaw.matrix` | `yaw.applied` | roll ±20° | 16 | 0 | −0.4° | 7.7° | 15.1° | 16.6° | yaw −60°, roll −20° | −0.7° | 9.0° |
| `yaw.canthal` | `yaw.applied` | pitch ±10° | 16 | 0 | −1.2° | 2.0° | 6.1° | 7.8° | yaw +60°, pitch +10° | 0.0° | 5.2° |
| `yaw.canthal` | `yaw.applied` | pitch ±20° | 15 | 1 | −1.4° | 3.4° | 8.9° | 13.8° | yaw +60°, pitch +20° | 0.6° | 11.1° |
| `yaw.canthal` | `yaw.applied` | roll ±10° | 16 | 0 | −1.2° | 1.4° | 4.2° | 8.4° | yaw +60°, roll −10° | −0.2° | 5.7° |
| `yaw.canthal` | `yaw.applied` | roll ±20° | 16 | 0 | −1.1° | 1.1° | 5.5° | 6.8° | yaw +60°, roll −20° | −0.6° | 9.1° |
| `yaw.fissure` | `yaw.applied` | pitch ±10° | 16 | 0 | 0.5° | 15.9° | 18.5° | 20.1° | yaw −15°, pitch +10° | 0.8° | 6.8° |
| `yaw.fissure` | `yaw.applied` | pitch ±20° | 15 | 1 | 4.3° | 15.7° | 20.5° | 21.3° | yaw −15°, pitch +20° | 1.9° | 6.3° |
| `yaw.fissure` | `yaw.applied` | roll ±10° | 16 | 0 | −0.1° | 16.6° | 18.2° | 18.7° | yaw +45°, roll +10° | 1.3° | 3.8° |
| `yaw.fissure` | `yaw.applied` | roll ±20° | 16 | 0 | 0.1° | 16.2° | 20.6° | 22.5° | yaw −45°, roll −20° | 0.7° | 5.2° |
| `pitch.matrix` | `pitch.followed` | pitch ±10° | 16 | 0 | 0.2° | 2.0° | 4.4° | 5.9° | yaw −45°, pitch −10° | 0.4° | 3.7° |
| `pitch.matrix` | `pitch.followed` | pitch ±20° | 15 | 1 | −1.7° | 3.8° | 5.3° | 6.9° | yaw −45°, pitch −20° | −2.8° | 7.2° |
| `pitch.matrix` | `pitch.followed` | roll ±10° | 16 | 0 | 0.0° | 0.7° | 4.0° | 5.6° | yaw −45°, roll −10° | 0.1° | 4.6° |
| `pitch.matrix` | `pitch.followed` | roll ±20° | 16 | 0 | 0.3° | 1.7° | 5.6° | 6.0° | yaw −45°, roll −20° | 0.6° | 6.6° |
| `roll.eyeLine` | `roll.eyeLine` | pitch ±10° | 16 | 0 | 0.8° | 1.3° | 8.3° | 17.4° | yaw −60°, pitch −10° | −0.5° | 14.5° |
| `roll.eyeLine` | `roll.eyeLine` | pitch ±20° | 15 | 1 | 0.6° | 3.1° | 16.6° | 18.4° | yaw −60°, pitch +20° | −0.3° | 21.3° |
| `roll.eyeLine` | `roll.eyeLine` | roll ±10° | 16 | 0 | 1.6° | 1.6° | 3.6° | 5.0° | yaw −60°, roll −10° | −0.1° | 3.9° |
| `roll.eyeLine` | `roll.eyeLine` | roll ±20° | 16 | 0 | 1.0° | 1.7° | 4.3° | 5.2° | yaw −45°, roll −20° | −0.5° | 6.3° |
| `roll.matrix` | `roll.followed` | pitch ±10° | 16 | 0 | −0.8° | 1.2° | 6.5° | 9.2° | yaw −60°, pitch −10° | 0.0° | 5.9° |
| `roll.matrix` | `roll.followed` | pitch ±20° | 15 | 1 | 0.0° | 4.0° | 9.6° | 11.4° | yaw +60°, pitch +20° | 0.8° | 14.0° |
| `roll.matrix` | `roll.followed` | roll ±10° | 16 | 0 | −0.8° | 0.8° | 3.8° | 4.4° | yaw +60°, roll −10° | 0.2° | 3.4° |
| `roll.matrix` | `roll.followed` | roll ±20° | 16 | 0 | −0.3° | 1.1° | 5.4° | 7.3° | yaw +60°, roll −20° | 0.5° | 6.0° |
| `yaw.matrix` | `yaw.followed` | pitch ±10° | 16 | 0 | 0.1° | 7.2° | 17.0° | 17.5° | yaw −60°, pitch +10° | −0.3° | 4.1° |
| `yaw.matrix` | `yaw.followed` | pitch ±20° | 15 | 1 | −1.9° | 8.0° | 16.6° | 22.1° | yaw +60°, pitch +20° | 0.6° | 9.4° |
| `yaw.matrix` | `yaw.followed` | roll ±10° | 16 | 0 | 0.4° | 6.8° | 13.9° | 16.6° | yaw +60°, roll −10° | −0.2° | 5.9° |
| `yaw.matrix` | `yaw.followed` | roll ±20° | 16 | 0 | 0.0° | 5.4° | 12.6° | 16.1° | yaw −60°, roll −20° | 0.1° | 10.8° |
<!-- /table -->

### R10. A fitted table, tested on poses it was not fitted to

The knots, reading → turn. No neighbours had to be pooled: at steps of 10° both readings rise.

<!-- table: knots -->
| Reading | Table | Knots given | Knots left | reading → turn |
| --- | --- | --- | --- | --- |
| `yaw.matrix` | per side | 13 | 13 | −43.0 → −60, −38.0 → −50, −33.6 → −40, −25.1 → −30, −16.7 → −20, −9.0 → −10, −0.8 → 0, 7.5 → 10, 15.6 → 20, 24.2 → 30, 32.4 → 40, 37.4 → 50, 46.4 → 60 |
| `yaw.matrix` | symmetric | 7 | 7 | 0.0 → 0, 8.3 → 10, 16.2 → 20, 24.6 → 30, 33.0 → 40, 37.7 → 50, 44.7 → 60 |
| `yaw.canthal` | per side | 13 | 13 | −56.3 → −60, −46.3 → −50, −38.6 → −40, −29.2 → −30, −19.0 → −20, −10.6 → −10, −1.4 → 0, 8.1 → 10, 17.4 → 20, 26.6 → 30, 36.5 → 40, 44.1 → 50, 57.3 → 60 |
| `yaw.canthal` | symmetric | 7 | 7 | 0.0 → 0, 9.3 → 10, 18.2 → 20, 27.9 → 30, 37.5 → 40, 45.2 → 50, 56.8 → 60 |
<!-- /table -->

*Residual* = table(reading) − yaw applied. On the other turns of the yaw sweep inside ±60°:

<!-- table: residuals, held out -->
| Reading | Table | Tested on | Side | Poses with a face | Without | Median residual | Median \|residual\| | p90 \|residual\| | Max \|residual\| | Worst at |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `yaw.matrix` | per side | 0–15° | both | 28 | 0 | −0.1° | 0.3° | 0.6° | 0.8° | yaw −4° |
| `yaw.matrix` | per side | 16–35° | both | 36 | 0 | −0.2° | 0.2° | 0.7° | 0.8° | yaw +25° |
| `yaw.matrix` | per side | 36–55° | both | 36 | 0 | −0.3° | 0.9° | 1.9° | 2.8° | yaw −44° |
| `yaw.matrix` | per side | 56° and more | both | 7 | 1 | −2.1° | 2.1° | 3.4° | 4.0° | yaw −58° |
| `yaw.matrix` | per side | all | both | 107 | 1 | −0.2° | 0.4° | 1.8° | 4.0° | yaw −58° |
| `yaw.matrix` | symmetric | 0–15° | both | 28 | 0 | −1.0° | 1.0° | 1.4° | 1.7° | yaw −4° |
| `yaw.matrix` | symmetric | 16–35° | both | 36 | 0 | −0.8° | 0.8° | 1.2° | 1.3° | yaw +25° |
| `yaw.matrix` | symmetric | 36–55° | both | 36 | 0 | −0.7° | 0.7° | 2.3° | 3.6° | yaw −44° |
| `yaw.matrix` | symmetric | 56° and more | both | 7 | 1 | −0.9° | 1.1° | 1.5° | 1.7° | yaw +59° |
| `yaw.matrix` | symmetric | all | both | 107 | 1 | −0.8° | 0.8° | 1.6° | 3.6° | yaw −44° |
| `yaw.canthal` | per side | 0–15° | both | 28 | 0 | 0.0° | 0.3° | 0.5° | 0.6° | yaw +4° |
| `yaw.canthal` | per side | 16–35° | both | 36 | 0 | −0.1° | 0.2° | 0.4° | 0.8° | yaw +32° |
| `yaw.canthal` | per side | 36–55° | both | 36 | 0 | −0.3° | 0.7° | 1.5° | 2.2° | yaw −55° |
| `yaw.canthal` | per side | 56° and more | both | 7 | 1 | −1.5° | 1.5° | 2.1° | 2.4° | yaw −56° |
| `yaw.canthal` | per side | all | both | 107 | 1 | −0.2° | 0.4° | 1.4° | 2.4° | yaw −56° |
| `yaw.canthal` | symmetric | 0–15° | both | 28 | 0 | −1.3° | 1.3° | 1.8° | 1.9° | yaw −4° |
| `yaw.canthal` | symmetric | 16–35° | both | 36 | 0 | −1.2° | 1.2° | 1.5° | 1.8° | yaw −35° |
| `yaw.canthal` | symmetric | 36–55° | both | 36 | 0 | −1.5° | 1.5° | 2.3° | 3.1° | yaw −42° |
| `yaw.canthal` | symmetric | 56° and more | both | 7 | 1 | −1.7° | 1.7° | 2.0° | 2.2° | yaw −56° |
| `yaw.canthal` | symmetric | all | both | 107 | 1 | −1.3° | 1.3° | 1.9° | 3.1° | yaw −42° |
<!-- /table -->

<!-- table: residuals, held out, by side -->
| Reading | Table | Tested on | Side | Poses with a face | Without | Median residual | Median \|residual\| | p90 \|residual\| | Max \|residual\| | Worst at |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `yaw.matrix` | per side | all | − | 53 | 1 | −0.3° | 0.4° | 1.8° | 4.0° | yaw −58° |
| `yaw.matrix` | per side | all | + | 54 | 0 | 0.1° | 0.4° | 1.7° | 3.0° | yaw +59° |
| `yaw.matrix` | symmetric | all | − | 53 | 1 | −1.0° | 1.0° | 1.8° | 3.6° | yaw −44° |
| `yaw.matrix` | symmetric | all | + | 54 | 0 | −0.6° | 0.6° | 1.3° | 1.9° | yaw +54° |
| `yaw.canthal` | per side | all | − | 53 | 1 | −0.3° | 0.4° | 1.2° | 2.4° | yaw −56° |
| `yaw.canthal` | per side | all | + | 54 | 0 | 0.1° | 0.4° | 1.4° | 1.9° | yaw +59° |
| `yaw.canthal` | symmetric | all | − | 53 | 1 | −1.5° | 1.5° | 2.1° | 3.1° | yaw −42° |
| `yaw.canthal` | symmetric | all | + | 54 | 0 | −1.1° | 1.1° | 1.8° | 2.0° | yaw +45° |
<!-- /table -->

Beyond the outermost knots, with the last segment continued — four pictures with a face:

<!-- table: residuals, beyond -->
| Reading | Table | Tested on | Side | Poses with a face | Without | Median residual | Median \|residual\| | p90 \|residual\| | Max \|residual\| | Worst at |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `yaw.matrix` | per side | beyond ±60° | − | 1 | 29 | 0.8° | 0.8° | 0.8° | 0.8° | yaw −61° |
| `yaw.matrix` | per side | beyond ±60° | + | 3 | 27 | −0.6° | 1.0° | 1.9° | 2.1° | yaw +63° |
| `yaw.matrix` | per side | beyond ±60° | both | 4 | 56 | 0.1° | 0.9° | 1.8° | 2.1° | yaw +63° |
| `yaw.matrix` | symmetric | beyond ±60° | − | 1 | 29 | 3.3° | 3.3° | 3.3° | 3.3° | yaw −61° |
| `yaw.matrix` | symmetric | beyond ±60° | + | 3 | 27 | 2.2° | 2.2° | 3.7° | 4.0° | yaw +61° |
| `yaw.matrix` | symmetric | beyond ±60° | both | 4 | 56 | 2.8° | 2.8° | 3.8° | 4.0° | yaw +61° |
| `yaw.canthal` | per side | beyond ±60° | − | 1 | 29 | 0.8° | 0.8° | 0.8° | 0.8° | yaw −61° |
| `yaw.canthal` | per side | beyond ±60° | + | 3 | 27 | −1.0° | 1.0° | 1.5° | 1.7° | yaw +63° |
| `yaw.canthal` | per side | beyond ±60° | both | 4 | 56 | −0.3° | 0.9° | 1.5° | 1.7° | yaw +63° |
| `yaw.canthal` | symmetric | beyond ±60° | − | 1 | 29 | 1.3° | 1.3° | 1.3° | 1.3° | yaw −61° |
| `yaw.canthal` | symmetric | beyond ±60° | + | 3 | 27 | −0.4° | 0.9° | 1.0° | 1.1° | yaw +63° |
| `yaw.canthal` | symmetric | beyond ±60° | both | 4 | 56 | 0.2° | 1.0° | 1.2° | 1.3° | yaw −61° |
<!-- /table -->

With pitch or roll added:

<!-- table: residuals, combined -->
| Reading | Table | Tested on | Side | Poses with a face | Without | Median residual | Median \|residual\| | p90 \|residual\| | Max \|residual\| | Worst at |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `yaw.matrix` | per side | pitch ±10° | both | 16 | 0 | −0.6° | 1.2° | 3.4° | 4.5° | yaw +45°, pitch −10° |
| `yaw.matrix` | per side | pitch ±20° | both | 15 | 1 | −0.7° | 2.0° | 5.5° | 8.1° | yaw +60°, pitch +20° |
| `yaw.matrix` | per side | roll ±10° | both | 16 | 0 | −0.7° | 1.2° | 5.3° | 10.8° | yaw −60°, roll +10° |
| `yaw.matrix` | per side | roll ±20° | both | 16 | 0 | −1.1° | 2.5° | 6.2° | 18.1° | yaw −60°, roll +20° |
| `yaw.matrix` | symmetric | pitch ±10° | both | 16 | 0 | −0.9° | 1.7° | 3.7° | 5.7° | yaw +60°, pitch −10° |
| `yaw.matrix` | symmetric | pitch ±20° | both | 15 | 1 | −1.2° | 2.3° | 5.9° | 8.0° | yaw +60°, pitch +20° |
| `yaw.matrix` | symmetric | roll ±10° | both | 16 | 0 | −1.5° | 1.6° | 3.7° | 5.2° | yaw −60°, roll +10° |
| `yaw.matrix` | symmetric | roll ±20° | both | 16 | 0 | −1.7° | 2.3° | 5.7° | 10.4° | yaw −60°, roll +20° |
| `yaw.canthal` | per side | pitch ±10° | both | 16 | 0 | 0.2° | 2.3° | 4.2° | 4.7° | yaw −30°, pitch −10° |
| `yaw.canthal` | per side | pitch ±20° | both | 15 | 1 | 1.0° | 4.2° | 6.2° | 8.4° | yaw +60°, pitch +20° |
| `yaw.canthal` | per side | roll ±10° | both | 16 | 0 | −0.4° | 1.2° | 3.6° | 4.3° | yaw +60°, roll −10° |
| `yaw.canthal` | per side | roll ±20° | both | 16 | 0 | −1.1° | 3.2° | 7.4° | 9.3° | yaw −45°, roll −20° |
| `yaw.canthal` | symmetric | pitch ±10° | both | 16 | 0 | −1.0° | 2.1° | 4.3° | 5.9° | yaw −30°, pitch −10° |
| `yaw.canthal` | symmetric | pitch ±20° | both | 15 | 1 | −0.1° | 3.9° | 7.1° | 9.1° | yaw +60°, pitch +20° |
| `yaw.canthal` | symmetric | roll ±10° | both | 16 | 0 | −1.7° | 1.7° | 3.2° | 4.5° | yaw +60°, roll −10° |
| `yaw.canthal` | symmetric | roll ±20° | both | 16 | 0 | −2.2° | 2.8° | 6.4° | 9.6° | yaw −45°, roll −20° |
<!-- /table -->

The half-width a range around the table's answer would have needed to hold the true turn at every tested pose:

<!-- table: half-width -->
| Reading | Table | Other turns of the yaw sweep, inside ±60° | Beyond ±60° | Pitch or roll added |
| --- | --- | --- | --- | --- |
| `yaw.matrix` | per side | 4.0° | 2.1° | 18.1° |
| `yaw.matrix` | symmetric | 3.6° | 4.0° | 10.4° |
| `yaw.canthal` | per side | 2.4° | 1.7° | 9.3° |
| `yaw.canthal` | symmetric | 3.1° | 1.3° | 9.6° |
<!-- /table -->

This answers the first row of §12 of the design for this head: a calibration table reproduces the known angles of
pure turns to within 4.0° (matrix) and 2.4° (canthi), and misses combined poses by up to 18.1° and 9.3°. The largest
miss comes from continuing a flat last segment — on the negative side the matrix reading gains 5° between the knots at
−50° and −60° — so a reading a few degrees beyond the last knot is carried far. **No table and no width is adopted.**
The knots above are data of this experiment; they are not stored under `src/` and the app does not use them.

### R11. Repeatability and the GPU delegate

- **CPU, five runs.** The first run; the run that first wrote the record; a run compared against it; a run once the
  report had its final form; and the run that wrote the record as it is committed, made with `npm run exp:visibility`
  together with the mesh experiment. Identical in every reading, every matrix entry and every face found or not
  found.
- **The app.** The browser suite imports the harness's frontal and 40° pictures into FaceLab and reads back what it
  stored. On 2026-11-26 the stored pose was the record's reading to the fourth decimal — yaw −0.8365° and 32.4236°,
  pitch 6.8718° and 6.3148°, roll −0.8267° and −9.3704° — so the calibration describes what the app does with these
  pictures, not only what the harness's detector page does. The suite holds it to the 0.5° of P11.
- **GPU delegate, one run** (software WebGL in this environment). Largest difference from the record:

  | Reading | Where the yaw applied is within ±55° | Every pose |
  | --- | --- | --- |
  | `yaw.matrix` | 1.9° | 2.4° |
  | `yaw.canthal` | 3.2° | 3.2° |
  | `yaw.fissure` | 21.7° | 21.7° |
  | `pitch.matrix` | 1.5° | 2.1° |
  | `roll.eyeLine` | 2.5° | 4.3° |
  | `roll.matrix` | 1.4° | 2.6° |

  The face is lost after −60° (found again at −62°) and after +64°; in the combined poses three pictures have no face
  instead of one. Its flipped pictures keep a face further out than anything on the CPU: to −65° on one side, and on
  the other to +65°, again at +67° to +70° and once more at +74°. The shape of the result is the same: the yaw from the matrix is 0.83 / 0.83 / 0.79 / 0.75 of the
  turn by range. These figures are a measurement of 2026-11-26 and are not held by a test; the record is the CPU run,
  and the tolerance of P11 applies to the CPU delegate only.

---

## After the first run

Everything that was decided, corrected or added once a result had been seen. Nothing here changes a pose, a truth, a
range, a measure or the tolerance of the protocol, and no threshold was set from a result.

**Corrections that bring the report to the protocol.**

1. *Reading ÷ truth.* The first report printed it for pitch and roll too. P6 defines it for yaw, and for pitch it
   would mislead, because the truth carries the frontal reading. It is now a column of the yaw tables only.
2. *The ends of the pitch and of the roll sweep* (P9) were in the first report only as part of the range tables. They
   have their own table now.
3. *The three outermost poses with a face* (P9). The first report took the last pose before the first gap and its two
   inner neighbours: −58°, −57°, −56°. The face comes back at −60° and −61°, so the three outermost are −61°, −60° and
   −58°, and that is what the table shows now.
4. *Layout only:* a table header of the report that contained an unescaped `|`; the list of differing readings, which
   ran to 822 entries against another delegate, is cut to the ten largest; a digest table was added in front of the
   yaw tables, whose rows are rows of the tables that follow it; and the tables are written into this document by the
   experiment instead of by hand.

**Additions that are not in the protocol.**

5. *The edge of detection for the flipped pictures* — the mirror check of P8 applied to "face or no face". Added
   because the two sides lost the face 5° apart and the protocol had no way of saying whose difference that is. It
   does not settle it: flipping moves the edge outwards on both sides.
6. *The pictures without a face outside the yaw sweep* are named, not only counted.
7. *The limits of the app against the sweeps* — next section.

**Done differently from the protocol as written.**

8. *The difference between the two sides* (P8). The protocol writes |reading(+θ)| − |reading(−θ)|. The analysis, which
   was committed before the run, computes reading(+θ) + reading(−θ). The two are the same number wherever each reading
   has the sign of its turn, and the sum is what splits exactly into the two parts of the mirror check. They differ at
   one turn, ±1°, for two readings: `yaw.canthal` reads −0.04° and −2.37° there (sum −2.4°, difference of magnitudes
   −2.3°) and `yaw.fissure` −9.4° and −13.6° (sum −23.0°, difference of magnitudes −4.2°). The 23.0° in the first row
   of `yaw.fissure` in R5 is that turn.
9. *The poses a table is tested on* (P10) are reported in two groups: inside ±60°, and beyond the outermost knots
   where the last segment is continued. Both are columns of the half-width table.
10. *The record* (P11) keeps the readings to four decimals and the matrix entries to six. The analysis is made from
    the rounded rows, so the record reproduces every table exactly. It also names the model file by its SHA-256, and a
    fresh run is held to the record only when that matches too — P11 lists the library version, the delegate and the
    render revision, and the model belongs with them.
11. *Runs* (P11): five on the CPU instead of two — the report was corrected between the first and the second, its
    final form was run once more, and the record was written a last time when the model's checksum was added to it.

### Not in the protocol: the limits of the app against the sweeps

Asked after the first run, because the bias of finding 1 has a consequence the measures of the protocol do not spell
out: the app compares these readings with fixed limits. The table reads those limits against the sweeps — the first
applied angle, walking outwards, at which the magnitude of the reading is above the limit. **It changes no limit and
proposes none**, it is a reading of one head, and for pitch it is relative to a frontal picture whose own pitch is
not known.

<!-- table: app limits -->
| Reading | Limit of the app | Sweep | On the frontal picture | First above the limit, − side | + side |
| --- | --- | --- | --- | --- | --- |
| `yaw.matrix` | 12° (warning) | A — yaw | −0.8° | −14° | 16° |
| `yaw.matrix` | 25° (error) | A — yaw | −0.8° | −30° | 32° |
| `yaw.fissure` | 12° (warning) | A — yaw | −11.7° | −1° | 4° |
| `yaw.fissure` | 25° (error) | A — yaw | −11.7° | −8° | 10°; not above it again at 11° |
| `roll.eyeLine` | 4° (warning) | C — roll | −0.8° | −5° | 4° |
| `roll.eyeLine` | 8° (error) | C — roll | −0.8° | −9° | 9° |
| `roll.eyeLine` | 4° (warning) | A — yaw | −0.8° | −21° | 24° |
| `roll.eyeLine` | 8° (error) | A — yaw | −0.8° | −31°; not above it again at −36° | 36°; not above it again at 37° |
| `pitch.matrix` | 10° (warning) | B — pitch | 6.9° | −21° | 5° |
<!-- /table -->

- With the yaw from the matrix the warning for a turned head appears at a turn of 14° to 16° and the error at 30° to
  32°, where a reading that equalled the turn would give 13° and 26°.
- With the fallback the frontal picture is 0.3° below the warning, and a turn of 1° to 4° passes it.
- The roll limits are reached where the roll says, to within a degree. Over the yaw sweep, where no roll was applied,
  the eye line passes the 4° limit at a turn of 21° to 24° and the 8° limit at 31° to 36°: in a three-quarter picture
  that carries 10° of pitch the app reports a tilted head, and the picture does show a slanted eye line.
- The pitch warning appears at 5° of added pitch on one side and at 21° on the other, because the frontal picture
  already reads 6.9°.

---

## Regression

| What | Where | Holds |
| --- | --- | --- |
| The arithmetic of the protocol | `tests/pose-calibration.test.ts`, first half | rotations and the two angle orders, the truth that follows a rotation, quantiles and the measures, ranges, the mirror split, steps back, the fitted table, the poses of the protocol, the comparison with a record — each on a made-up detector whose answer is known |
| The record | `tests/pose-calibration.test.ts`, second half | the record holds the 372 poses of the protocol; `poseFromMatrix` reads every recorded matrix as recorded; the truths in the app's angle order are recomputed from the frontal matrix; every table in this document is the table the record gives; every figure of the findings is recomputed |
| The limits of the app | the same file | 12°, 25°, 4°, 8° and 10° are what `composeQuality` applies, and a set without a stored pose is judged by `yawFromLandmarks` and `rollFromLandmarks` |
| A fresh run against the record | `e2e/visibility/pose-calibration.exp.ts` | on the same library version, model file, delegate and render revision every reading at a pose whose yaw is within ±55° is within 0.5° of the record, and a face is found in the same pictures; elsewhere the differences are reported |
| The app against the record | `e2e/synthetic/import-detect.e2e.ts` | the pose the app stores for the harness's frontal and 40° pictures is the record's reading for those poses within 0.5° |

The record is replaced on purpose only: `FACELAB_POSE_RECORD=write`. What notices a change:

- *The same library version, model file, delegate and render revision, and a reading within ±55° moved by more than
  0.5°, or a face appeared or disappeared there:* the experiment fails.
- *Another library version, model file or render revision:* the unit test that ties the record to the pinned version,
  the pinned model and the render revision fails until the record is made again. The experiment then reports the
  differences without failing, as P11 says.
- *The pose the app stores for the two pictures of the browser suite moved by more than 0.5°:* the browser suite
  fails, whatever the cause.

## Reproducing

```bash
# this experiment alone; about two minutes the first time, one minute once the pictures are cached
npm run exp:visibility -- e2e/visibility/pose-calibration.exp.ts

# both experiments of the visibility work; about four and a half minutes
npm run exp:visibility

# the other delegate; compared with the record, never enforced
FACELAB_VIS_DELEGATE=GPU npm run exp:visibility -- e2e/visibility/pose-calibration.exp.ts

# replace the record and the tables this document quotes from it — review the diff, re-read the prose
FACELAB_POSE_RECORD=write npm run exp:visibility -- e2e/visibility/pose-calibration.exp.ts

# the unit tests on the arithmetic and on the record; no browser
npx vitest run tests/pose-calibration.test.ts
```

Requirements are those of the harness (`e2e/README.md`, "What it needs"): Chrome or Chromium — the installed one, or
`FACELAB_E2E_INSTALL_CHROMIUM=1` to have one installed into `e2e/.cache` — and the model file and the head scan,
which are downloaded on first use and refused unless their SHA-256 is the pinned one (`FACELAB_MODEL_PATH` where the
download cannot be reached). The app does not have to be built or running. Output:
`e2e/.artifacts/pose-calibration/<delegate>/report.md` and `results.json` — numbers only, no picture. The timings
are from a sandbox with software WebGL; the GPU delegate took about three and a half minutes there.

| File | Role |
| --- | --- |
| `e2e/visibility/pose-calibration.exp.ts` | renders, detects, checks the method, collects one row per picture, compares with the record |
| `e2e/support/pose-calibration.ts` | everything computed from the rows: truths, measures, ranges, sides, extremes, the fitted table, the tables |
| `e2e/visibility/pose-calibration.record.json` | the readings of record: per picture the pose, face or no face, the matrix, six readings, five truths |
| `e2e/support/render/render.html` | gained `sceneRotations`, a read-only function the method check uses |
| `tests/pose-calibration.test.ts` | the unit tests |
