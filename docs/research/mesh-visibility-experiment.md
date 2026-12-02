# Mesh visibility experiment

**2026-11-22. An experiment in the browser harness — nothing under `src/` changed and nothing a user sees changed.**
It is step 1 of the plan in [`design/landmark-visibility.md`](../design/landmark-visibility.md) (§13) and answers the
question §5.2 of that design left open: can the mesh the detector returns tell which of its own points the camera
sees?

Everything below was measured on **renders of one 3D head scan** — bald, eyes closed, one lens, one light. A rate
measured here is a rate on this scan. No photograph was used.

```bash
npm run exp:visibility -- e2e/visibility/mesh-visibility.exp.ts   # about 3½ minutes; report in e2e/.artifacts/mesh-visibility/cpu/report.md
```

Since 2026-11-26 `npm run exp:visibility` without a path also runs the other half of step 1, the pose calibration
([`pose-calibration.md`](./pose-calibration.md)) — about a minute more. What that calibration measured is marked
*Measured, 2026-11-26* in §3 and §7 below; no figure of this experiment changed, and it gave the same figures when
it was run again on that day.

---

## 1. The answer

**§5.2 does not hold as written.** The test finds most hidden points, but not all of them, and the design's
acceptance check — "no hidden point reported `visible`" (§12) — is not met by the mesh test, nor by the mesh test
and the pose table together.

Two words used throughout: **false-visible** — the scan hides the point, the test says visible (an invented point
shown as seen). **False-occluded** — the scan shows the point, the test says hidden (a usable point withheld).

The rule exactly as §5.2 states it, over the 31 poses in which a face was found, CPU delegate:

| How the truth is read (§2) | Mesh vertices false-visible | Mesh vertices false-occluded | FaceLab landmarks false-visible | FaceLab landmarks false-occluded |
| --- | ---: | ---: | ---: | ---: |
| clear cases only — all nine traces agree | 114 of 1881 (6.1 %) | 402 of 10 848 (3.7 %) | 3 of 187 (1.6 %) | 46 of 1010 (4.6 %) |
| every case, by the majority of nine traces | 292 of 2377 (12.3 %) | 777 of 12 069 (6.4 %) | 13 of 218 (6.0 %) | 80 of 1115 (7.2 %) |
| every case, by the one trace at the point itself | 464 of 2612 (17.8 %) | 714 of 11 834 (6.0 %) | 26 of 235 (11.1 %) | 76 of 1098 (6.9 %) |

Read the three rows as a range. The first leaves out every point near the edge of what the camera sees (11.9 % of
all vertex readings, 10.2 % of all landmark readings), which flatters any test; the last counts a point that sits a
fraction of a millimetre behind a fold as fully hidden, which is harsh.

What that means in plain terms:

- Today FaceLab calls every one of these hidden points `detected`. The mesh test would catch between 82 % and 94 % of
  the hidden vertices and between 89 % and 98 % of the hidden landmark readings (a reading is one landmark in one
  pose).
- It would also withhold 4 to 7 of every 100 points that are in plain view.
- **It never reaches zero.** Of the 25 rules tried (§4.3), none has no false-visible vertex; the single rule with no
  false-visible landmark hides about half of the visible ones.
- Combined with the pose table of §5.1 the way the design combines them — `visible` only when both say so — and with
  the table given the *true* turn, 3 hidden landmark readings (clear cases) or 12 (majority) are still called
  visible, and the share of visible landmarks withheld rises to 8.9 % (12.1 %).

Nothing was built on this result. What it leaves to decide is in §7.

---

## 2. Method

1. **Pictures.** The harness renders the scan at a known rotation, 1024 × 1024 px: yaw −70° … +70° in steps of 5°
   (29 poses) and yaw 0° / ±30° with the head pitched ±15° (6 poses).
2. **Detection.** The project's build of `@mediapipe/tasks-vision` (0.10.35, the options the app passes, CPU
   delegate) runs on every picture in Chromium. The raw mesh is kept: 478 vertices, x and y in pixels, z in the same
   unit.
3. **Truth.** In the *frontal* picture every mesh vertex and every FaceLab landmark is traced onto the scan: the ray
   through its pixel meets the skin at one spot. In every other pose the renderer is asked whether that same spot of
   skin is the first thing the camera's ray meets. Because the frontal position is itself only as good as the
   detector, each point is traced nine times — at its pixel and at eight pixels on a circle around it, 2 % of the
   interpupillary distance away (3.6 px). That gives three readings:
   - *clear cases:* seen if all nine are seen, hidden if all nine are hidden, otherwise **borderline** and left out;
   - *majority:* what most of the nine say;
   - *centre:* the trace at the point itself.
4. **The mesh test** (`e2e/support/mesh-visibility.ts`) gets the mesh of one picture and the triangulation MediaPipe
   publishes (852 triangles over 468 vertices). It does not see the scan or the angle. As §5.2 words it: a vertex is
   visible when every triangle around it faces the viewer and no other triangle lies in front of it. No thresholds.
   A landmark built from two vertices is hidden as soon as one of them is.
5. **Comparison** per pose, for all mesh vertices and for the 45 FaceLab landmarks the mesh maps.

Left out, and why:

| What | Why |
| --- | --- |
| yaw ±65°, ±70° (4 poses) | no face was found, on either delegate; there is no mesh to test |
| the two pupils | the iris vertices are not part of the triangulation: the test has no answer for them |
| vertices 288 and 361 | in the frontal picture the detector puts them at the edge of the face, on the background; there is no spot to follow |

That leaves 466 vertices and 43 landmarks in 31 poses: 14 446 vertex readings and 1333 landmark readings.

### Checks on the method itself

- Traced back into the frontal picture, every spot lands within 0.05 px of the pixel it came from and is seen there
  (asserted in the run).
- The number of hidden landmarks per pose is close to that of the earlier sweep, which was made another way — by
  rotating the frontal detection, without the scan (`docs/archive/audit.md`, notes of 2026-11-11): 3 at 10°, 10 at 40°, 10
  to 12 at 50°, 14 to 15 at 60°, 20 at 70° of 45 here; "4 from 10°, 11 of 44 at 40–50°, 14 at 60°, 18 at 70°" there.
- Left and right turns give mirror-image results (§4.1).
- Repeated CPU runs gave identical counts.
- The code of the test is checked on meshes whose visibility is known exactly — a convex cap turned to six angles, a
  sheet with a wall standing on it — in `tests/mesh-visibility.test.ts` (26 tests). Sixteen deliberate defects in it
  each fail at least one of them.
- The depth is used the right way round: with nearer and farther swapped, the share of visible vertices called
  hidden rises from 3.7 % to 14.9 %.

### What was fixed beforehand, and what was added afterwards

Fixed before the first run: the poses, the rule as §5.2 words it, the list of 25 rules, the nine traces, and the
clear-case and centre readings. Added after the first results had been seen: the majority reading and the summary
that puts the three readings side by side (the clear cases alone flatter the test), the depth-scale check, the
comparison with the pose table, the tables of where the errors are and from which turn the scan hides a landmark,
and the runs with another circle and the other delegate. None of these changes a figure of the first run — the
first and the third row of the table in §1 are that run, reproduced exactly by every later one.

---

## 3. What the scan hides, and what the detector does

| True yaw | Face found | Yaw read from the matrix | Yaw read from the outer canthi | Landmarks hidden (of 45) | Placement error of visible vertices |
| ---: | --- | ---: | ---: | ---: | ---: |
| 0° | yes | −0.8° | −1.4° | 0 | — |
| ±10° | yes | 7.5° / −9.0° | 8.1° / −10.6° | 3 / 3 | 1.3 % / 1.4 % |
| ±20° | yes | 15.6° / −16.7° | 17.4° / −19.0° | 6 / 6 | 2.4 % / 2.7 % |
| ±30° | yes | 24.2° / −25.1° | 26.6° / −29.2° | 7 / 9 | 3.4 % / 4.8 % |
| ±40° | yes | 32.4° / −33.6° | 36.5° / −38.6° | 10 / 10 | 5.6 % / 5.7 % |
| ±50° | yes | 37.4° / −38.0° | 44.1° / −46.3° | 12 / 10 | 7.4 % / 8.3 % |
| ±60° | yes | 46.4° / −43.0° | 57.3° / −56.3° | 15 / 14 | 9.2 % / 12.6 % |
| ±65°, ±70° | **no** | — | — | 20 / 20 at ±70° | — |

Each cell: turn to the positive side / to the negative side. *Landmarks hidden* is read from the centre trace.
*Placement error* is the mean distance between a visible vertex as the detector placed it and its spot on the scan,
in percent of the interpupillary distance.

**A face is found up to ±60° and not at ±65° or ±70°,** on either delegate. The design records one at +70°, from the
earlier sweep. That sweep was made before the library was pinned and before the harness rendered the pictures; which
of the two explains the difference was not looked into.

The two yaw readings are the raw material for the calibration the design describes in its §4.3. They are listed
here and nothing is fitted to them: the calibration is the other half of step 1 and was not part of this experiment.

*Measured, 2026-11-26* — the calibration has been run: [`pose-calibration.md`](./pose-calibration.md). It renders the
same scan in steps of 1° and reads the same pictures at the turns above exactly as the table shows them. In steps of
1° the face is lost after −58° and after +63° and is found again at −60° and −61°: "up to ±60°" is what steps of 5°
show of a ragged edge. Over the sweep the yaw from the matrix is 0.83 of the turn up to 35°, 0.79 at 36–55° and 0.74
beyond; the yaw from the outer canthi 0.93 to 0.94.

---

## 4. Results

### 4.1 By size of the turn

Clear cases. "60°" is the two poses at ±60°.

| \|yaw\| | Poses | Vertices false-visible | Vertices false-occluded | Landmarks false-visible | Landmarks false-occluded |
| --- | ---: | ---: | ---: | ---: | ---: |
| 0–15° | 9 | 4 of 32 (12.5 %) | 79 of 3855 (2.0 %) | 0 of 10 | 15 of 341 (4.4 %) |
| 20–35° | 12 | 61 of 582 (10.5 %) | 152 of 4284 (3.5 %) | 1 of 76 (1.3 %) | 15 of 387 (3.9 %) |
| 40–55° | 8 | 25 of 910 (2.7 %) | 150 of 2266 (6.6 %) | 0 of 77 | 13 of 229 (5.7 %) |
| 60° | 2 | 24 of 357 (6.7 %) | 21 of 443 (4.7 %) | 2 of 24 (8.3 %) | 3 of 53 (5.7 %) |

Per pose, a turn to one side and the same turn to the other give close figures — for example at +40° / −40°: 1 of 91
and 2 of 91 vertices false-visible, 22 of 319 and 24 of 329 false-occluded.

**A frontal picture is not left untouched.** At 0° the test hides 6 of 466 vertices that are in plain view (at the
base of the nose) and none of the 43 landmarks; at −5° it hides 4 of 41 visible landmarks.

### 4.2 Where it goes wrong

**Hidden points it calls visible.** These are not all borderline cases:

| The spot lies behind the surface that hides it by… (share of the interpupillary distance) | Hidden vertices | Called visible |
| --- | ---: | ---: |
| under 10 % | 72 | 13 (18.1 %) |
| 10 – 20 % | 225 | 30 (13.3 %) |
| 20 – 50 % | 943 | 57 (6.0 %) |
| over 50 % | 641 | 14 (2.2 %) |

Where they are, by the nearest FaceLab landmark: 74 of the 114 around the **far eye** (its outer corner 26, its
inner corner 26, the lower lid 11, the outer brow 11), 11 at the inner corner of the **near** eye, 8 on the bridge
of the nose, the remaining 21 scattered, most of them on the far side of nose, mouth and jaw.

Of the truly hidden vertices, 67.7 % are found by both halves of the rule, 19.4 % only because a triangle around
them faces away, 6.9 % only because another triangle lies in front, and 6.1 % by neither.

**Visible points it calls hidden.** More than half of the 402 vertex readings are at the mouth and under the nose
(the line between the lips 64, the mouth corners 101, below the nose 49). Of the 46 landmark readings, 42 belong to
six landmarks:

| Landmark | Hidden by the test in | Which half of the rule |
| --- | ---: | --- |
| `stomion` | 14 of 24 poses in which it is seen | another triangle "in front": with the mouth closed the two inner-lip vertices lie on top of each other |
| `subnasale` | 13 of 29 | a triangle around it faces away, at nearly every turn of 30° and more |
| `eyelid.lower.r`, `eyelid.lower.l` | 4 of 30, 4 of 31 | another triangle in front |
| `alare.r` | 4 of 20 | a triangle faces away, already at −5° to −15° |
| `chelion.l` | 3 of 19 | a triangle faces away |
| `gonion.r`, `gonion.l`, `malar.r` | 2, 1, 1 | both |

For vertices the false alarms grow where the skin is seen at a slant: 1.6 % where the scan's surface faces the
camera squarely (cosine ≥ 0.5), 5.5 % between 0.2 and 0.5, 24.2 % below 0.2.

### 4.3 Can a threshold fix it?

Twenty-five rules were written down before the first run; the second row is the proposal, the others loosen or
tighten it. Clear cases, in brackets the majority reading. Choosing the best-looking row afterwards would be a
choice made on this one head.

| A vertex is hidden when… | Vertices false-visible | Vertices false-occluded | Landmarks false-visible | Landmarks false-occluded |
| --- | ---: | ---: | ---: | ---: |
| never (the app today) | 100 % | 0 % | 100 % | 0 % |
| **§5.2 as written** | 6.1 % (12.3 %) | 3.7 % (6.4 %) | 1.6 % (6.0 %) | 4.6 % (7.2 %) |
| as written, but "in front" only counts beyond 5 % of the interpupillary distance | 6.1 % (12.6 %) | 2.5 % (5.0 %) | 1.6 % (6.4 %) | 2.6 % (5.1 %) |
| only the facing half | 12.9 % (18.6 %) | 2.4 % (4.7 %) | 4.8 % (10.1 %) | 2.4 % (4.8 %) |
| only the depth half | 25.5 % (35.7 %) | 1.7 % (2.7 %) | 9.1 % (18.3 %) | 2.6 % (3.5 %) |
| the vertex's own normal faces away, instead of any triangle around it | 30.9 % (38.7 %) | 0.2 % (0.7 %) | 8.0 % (17.9 %) | 0.4 % (0.9 %) |
| a triangle with a facing cosine ≤ 0.2, or more than 2 % behind | 1.5 % (4.2 %) | 16.5 % (21.3 %) | 1.1 % (2.8 %) | 14.9 % (20.0 %) |
| a triangle with a facing cosine ≤ 0.4, or more than 2 % behind | 0.7 % (1.7 %) | 35.8 % (40.4 %) | 1.1 % (1.8 %) | 37.3 % (41.4 %) |
| a triangle with a facing cosine ≤ 0.5 | 0.3 % (0.8 %) | 44.5 % (48.6 %) | 0 % (0 %) | 46.8 % (50.9 %) |

- A small depth tolerance is nearly free: it removes close to half of the false alarms among landmarks (the lips, the
  lower eyelids) and lets no further hidden landmark through in the clear cases, one more by the majority reading.
- Pushing false-visible towards zero costs visible points quickly. From the rule as written to "cosine ≤ 0.2, or
  more than 2 % behind", 85 fewer hidden vertices pass as visible and 1391 more visible ones are withheld — sixteen
  for one. The next step, to 0.4, costs more than a hundred for one.
- A rule with thresholds also depends on a scale MediaPipe only describes as "roughly" that of x. With every z
  multiplied by 0.5 / 1 / 2, the rule "cosine ≤ 0.2, or more than 2 % behind" gives 2.8 % / 1.5 % / 0.7 %
  false-visible and 8.0 % / 16.5 % / 33.9 % false-occluded. The rule as written compares signs only and does not
  move.

### 4.4 Next to the pose table

The design does not let either test decide alone: a landmark is `visible` only when the pose table (§5.1) and the
mesh test agree. Here the table gets its starting thresholds and the **true** turn — its best case; in the app it
would get an estimate. The thresholds were derived from an earlier sweep of this same scan.

| Landmarks | False-visible, clear cases | False-occluded, clear cases | False-visible, majority | False-occluded, majority |
| --- | ---: | ---: | ---: | ---: |
| pose table alone | 10 of 187 (5.3 %) | 49 of 1010 (4.9 %) | 28 of 218 (12.8 %) | 70 of 1115 (6.3 %) |
| mesh test alone | 3 of 187 (1.6 %) | 46 of 1010 (4.6 %) | 13 of 218 (6.0 %) | 80 of 1115 (7.2 %) |
| both must say visible (the design) | 3 of 187 (1.6 %) | 90 of 1010 (8.9 %) | 12 of 218 (5.5 %) | 135 of 1115 (12.1 %) |

Where the table says visible, the mesh test finds 7 (16) hidden landmark readings the table missed, misses 3 (12)
as well, and withholds 41 (65) that are in plain view.

The readings both tests call visible although most traces are hidden: the inner corner of the eye on the **near**
side at 55° and 60° (both sides), the inner and the outer corner of the eye on the far side at 25° to 40°, and a few
single readings at the jaw and the mouth corner.

### 4.5 From which turn the scan hides a landmark

Read from the yaw-only poses, in steps of 5°: the smallest turn at which most of the nine traces are hidden. All 29
poses count here, also the four without a face — the scan is hidden or not whatever the detector does.

| Landmark, on the far side | §5.1 says `estimated` from | The scan hides it from |
| --- | ---: | ---: |
| tragion | 8° | 10° |
| zygion | 10° | 10° |
| gonion | 10° | 15° |
| malar | 10° | 15° – 20° |
| mid-jaw | 20° | 10° (left), 20° (right) |
| alare | 20° | 20° – 25° |
| subalare | 30° | 25° – 30° |
| chelion | 30° | 55° – 60° |
| lateral brow | 40° | **30°** |
| exocanthion | 40° | **25° – 35°** |
| endocanthion | 50° | **40°** |
| brow peak | 50° | 60° |
| medial brow, upper eyelid, pupil | 50° | 70° |
| lower eyelid | 50° | 65° – 70° |
| midline points | 60° | not hidden up to 65°; `subnasale`, `stomion`, `menton` at 70° |
| **near side** | never | **endocanthion from 55°**; right chelion at 60° |

The starting values are too late for the corners of the far eye and the lateral brow, too early for the far mouth
corner, eyelids and medial brow, and they have no limit at all for the near side, where the inner corner of the eye
goes out of sight at a steep turn.

### 4.6 The other delegate, and the width of the circle

| Run | Vertices false-visible | Vertices false-occluded | Landmarks false-visible | Landmarks false-occluded |
| --- | ---: | ---: | ---: | ---: |
| CPU, circle 2 % (the figures above) | 6.1 % | 3.7 % | 1.6 % | 4.6 % |
| GPU delegate (software WebGL), circle 2 % | 5.5 % | 4.2 % | 1.6 % | 5.6 % |
| CPU, circle 1 % (borderline: 8.2 % of vertex readings) | 8.3 % | 4.4 % | 3.0 % | 6.2 % |
| CPU, circle 4 % (borderline: 17.2 %) | 4.1 % | 2.8 % | 0.6 % | 3.1 % |

Clear cases. The wider the band of doubtful points that is left out, the better the test looks — which is why §1
gives three readings and not one.

---

## 5. Why it misses

The detector returns a face of fixed topology, all of it, whatever the camera sees. On the side that is turned away
it does not fold that face the way the real surface folds. The far eye is the clearest case: on the scan its inner
corner goes behind the bridge of the nose and its outer corner past the edge of the face, while in the mesh the eye
is still laid out facing the camera with nothing in front of it. The test then reports — correctly, for that mesh —
a visible vertex. The same happens at the inner corner of the near eye at a steep turn. This is what §5.2 warned
about ("the far side of the mesh is itself extrapolated"); the experiment puts a number on it. A test that looks
only at the mesh cannot do better than the mesh.

The false alarms have two plain causes, both in the wording of the rule. A vertex on a crease or on an outline —
under the nose, at a corner of the mouth — is in plain view while one of the triangles around it faces away, and
"every triangle around it" then hides it. And where two vertices coincide, as the inner lips of a closed mouth do,
each lies "in front of" the other. The second is cured by a tolerance; the first is not, without letting more
hidden points through (§4.3).

---

## 6. What this does not show

- **One head.** Bald, eyes and mouth closed, no hair over the forehead or ears, no glasses, no hand in front of the
  face. Hair alone changes what is hidden.
- **One camera.** A long lens (14° field of view), one light, a plain background, no blur, no noise.
- **A rendered picture.** No photograph has been run through the detector anywhere in this project.
- **The truth leans on the frontal detection.** A vertex the detector misplaces in the frontal picture is followed
  from the wrong spot. The nine traces bound that; they do not remove it.
- **Thresholds and the pose table are judged on the head they came from.** Every figure in §4.3 to §4.5 is
  in-sample.
- **The pose table was given the true turn.** With an estimated turn it can only do worse.
- Chromium only; the GPU figures come from software WebGL, not from a graphics card.
- Pitch was sampled at ±15° in six poses; roll not at all. (The pose calibration of 2026-11-26 samples both, for
  the pose readings only — it says nothing about which points are hidden.)

---

## 7. What is left to decide

Nothing below is built, and none of it should be without a decision. `src/domain/landmarks/pose.ts` and
`visibility.ts` (step 2 of the plan) were not started.

1. **The acceptance check.** "No point the scan hides is ever `detected`: zero, at every pose" (§12) cannot be met
   with these two tests on this scan. Either the check becomes a measured rate with a stated limit, or `visible`
   has to mean less than "seen" — for example "not known to be hidden".
2. **Whether the mesh test is worth its cost.** It catches hidden points the pose table misses (7 to 16 landmark
   readings here) and withholds visible ones (41 to 65). If it is kept, it needs a depth tolerance — as written it
   hides the centre of a closed mouth in more than half of the poses.
3. **The pose table needs new starting values and a near-side limit** (§4.5). The harness can now produce them for
   this scan; whether they hold for a face is a question only photographs answer.
4. **The detection range is ±60° on the pinned library,** not +70° as the design records.
   *Measured, 2026-11-26, in steps of 1°:* lost after −58° and after +63°, found again at −60° and −61°; with the
   picture flipped left to right, after −65° and after +64° (`pose-calibration.md`, R6).
5. **Photographs.** Still the open item: `npm run test:photos` with a handful of photographs at a known or
   bracketed turn.

---

## 8. Reproducing

```bash
# this experiment alone (the path can be left out: both experiments of e2e/visibility/ then run)
npm run exp:visibility -- e2e/visibility/mesh-visibility.exp.ts                              # CPU delegate, circle of 2 %
FACELAB_VIS_DELEGATE=GPU npm run exp:visibility -- e2e/visibility/mesh-visibility.exp.ts     # the other delegate
FACELAB_VIS_RADIUS_PERCENT=4 npm run exp:visibility -- e2e/visibility/mesh-visibility.exp.ts # a wider band of doubtful points
npx vitest run tests/mesh-visibility.test.ts                                                 # the test itself, on meshes with a known answer
```

It needs what the browser suite needs (a browser, the model file; see `e2e/README.md`). Output goes to
`e2e/.artifacts/mesh-visibility/<delegate>/`: `report.md` with every table above and more, `results.json` with every
reading, and fourteen pictures — the truth and the outcome at 0°, ±20°, ±40°, ±60°. The pictures show the scan of a
real person and stay out of the repository, like every render.

| File | What it is |
| --- | --- |
| `e2e/support/mesh-visibility.ts` | the test: pure functions, no browser |
| `tests/mesh-visibility.test.ts` | its unit tests |
| `e2e/visibility/mesh-visibility.exp.ts` | the experiment and the report |
| `e2e/support/detector/detect.html` | runs the detector on a picture and returns the raw mesh (was `e2e/visibility/detect.html` until 2026-11-22; moved so that `e2e/datasets/` can use the same page — the experiment was run again afterwards and reports the same figures) |
| `e2e/support/render/render.html` | the renderer; it now also answers where a spot of the scan is and whether the camera sees it |
| `e2e/visibility/pose-calibration.exp.ts` | the other experiment of the same command, added 2026-11-26: the pose readings against the rotation applied — `docs/research/pose-calibration.md` |
