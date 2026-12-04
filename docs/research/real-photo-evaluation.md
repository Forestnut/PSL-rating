# Detection against hand-placed landmarks on real photographs

Status: measured on one dataset (MUCT), 2026-11-22. This is the first time FaceLab's detection has been compared
with points that people placed on real photographs. Everything before it — the synthetic renders, the comparison of
two MediaPipe versions with each other — said whether detection is *stable*, not whether it is *right*.

What this document is not: a statement that detection is accurate. It gives errors for the conditions one dataset
covers, names the conditions it does not cover, and says what would be needed to cover them. The figures describe
3755 studio photographs of 276 people taken in one room with five webcams; they are not evidence about any other
kind of photograph, and they must not be quoted as "the accuracy of FaceLab".

**Decision (2026-12-04, see `docs/decisions-before-release.md` §6): the MUCT figures stay in this document as a
historical measurement. The run is not repeated or extended, nothing is tuned against it, and its figures are not
used to make a claim to users unless the authors permit it. COFW (§6) may be obtained.**

Nothing of the dataset is in this repository: no photograph, no coordinate, no per-photograph result. The figures
below are aggregates over hundreds of photographs.

## 1. Which datasets were considered

Checked on 2026-11-22 against the authors' own pages where they could be read: what each dataset contains, how it
was annotated, its terms, and whether it could be obtained from the development sandbox (which reaches GitHub and
the npm and PyPI registries and nothing else). The terms are quoted or paraphrased closely; they are not legal
advice, and whoever downloads a dataset has to read them again.

| Dataset | Faces | Reference landmarks | Conditions it covers | Terms, as the authors state them | Obtainable here | Verdict |
| --- | ---: | --- | --- | --- | --- | --- |
| **MUCT** (Milborrow, Morkel, Nicolls; PRASA 2010) | 3755 of 276 people | 76, placed by hand; points hidden by the nose or the side of the face are marked *unavailable* instead of guessed | five cameras at once (frontal, two to one side, above, below), ten lighting set-ups, 18 % with glasses, 51 % women; indoors, 480 × 640 | "freely available for academic use" (the paper); "DO NOT REPRODUCE the MUCT images in any publically available document (especially web pages)" (the README); eight named subjects may be shown in academic papers, not on web pages; no licence file | yes (GitHub) | **used once (2026-11-22); whether that use is covered by the terms is unresolved — no further use until it is** |
| 300-W (Helen, LFPW, AFW, IBUG re-annotated) | about 4000 | 68, semi-automatic, then corrected | in-the-wild photographs, moderate pose | "for research purposes only", commercial use not allowed | no (host unreachable) | usable later by somebody who accepts the terms |
| Menpo 2D | thousands | 68 on near-frontal faces, 39 on profiles | in the wild, includes true profiles | "non-commercial research purposes only"; images from FDDB and AFLW | no | the public set with profile annotations |
| AFLW | about 25 000 | up to 21, visible points only | in the wild (Flickr), large pose range | "non-commercial research purposes only"; access by request form; use of the images is to be negotiated with their owners | no | the images behind MERL-RAV |
| AFLW2000-3D | 2000 | 68 taken from a fitted 3D face model — **not** placed by hand | yaw up to 90° (1306 at 0–30°, 462 at 30–60°, 232 at 60–90°) | as AFLW for the images | no | a model's output is not ground truth for this purpose; at most a weak check at large yaw |
| WFLW | 10 000 | 98, by hand, with attributes: pose, expression, illumination, make-up, occlusion, blur | in the wild — the conditions the brief names | the authors' page states no licence; the images come from WIDER Face; mirrors carry labels (Apache-2.0, MIT) set by whoever uploaded them | no | the best fit by content; the terms have to be clarified first |
| COFW | 1007 (507 of them the usual test set) | 29, by hand, **each with an occlusion flag**; 23 % of the points occluded on average | real occlusion: hands, hair, hats, sunglasses, objects | **CC-BY 4.0** (CaltechDATA, DOI 10.22002/D1.20099) | no (host unreachable) | the one clearly open licence; the first choice for real occlusion once it can be downloaded |
| MERL-RAV | more than 19 000 (AFLW images) | 68, by hand, each classed unoccluded, self-occluded or externally occluded; a self-occluded point has no position | full range of head poses, real occlusion | labels only, no licence stated; the images are AFLW's, under AFLW's terms | no | the natural reference for any landmark-visibility method (see `docs/research/mesh-visibility-experiment.md`) |
| COCO-WholeBody | — | 68 face points on people in everyday scenes | small faces, uncontrolled | "ONLY for research and non-commercial use"; annotations CC-BY 4.0; images under COCO's per-image Flickr licences | no | faces mostly too small for this purpose |

None of these annotates the landmarks that matter most for FaceLab's side view — the ear (tragion), the hairline
(trichion), the soft-tissue profile (sellion, pogonion, gnathion, cervicale, submental). No public dataset with
hand-placed points for them was found; see §6.

**On the MUCT terms — unresolved.** What the authors say, in full: the paper — "The database is freely available
for academic use"; the README shipped with the files — "Please respect the privacy of the people who volunteered to
have their faces photographed and DO NOT REPRODUCE the MUCT images in any publically available document (especially
web pages). However, the following subjects have agreed to allow their faces to be reproduced in academic papers:
000, 001, 002, 200, 201, 400, 401, 402." The repository has no licence file, and GitHub reports none.

What that settles and what it does not:

| Question | Answer |
| --- | --- |
| May the photographs be shown anywhere public? | **No.** Stated outright. |
| May the eight named people be shown? | Only "in academic papers". This project writes none. |
| Is measuring a detector for this project "academic use"? | **Not settled.** FaceLab is not an academic work, and its own state document names a professional, commercial platform as the long-term ambition (`PROJECT_STATE.md` §1). "Freely available for academic use" grants academic use; it grants nothing else, and it does not say that anything else is forbidden. The earlier wording of this paragraph called the tool "personal, non-commercial" and the run "inside what they plainly allow" — both were assumptions, and are withdrawn. |
| Who can settle it? | The authors (Stephen Milborrow, milbo.org/muct), by answering a request that names the use; or the owner, with legal advice. Not this document. |

What follows, until it is settled:

- **No further use.** `npm run eval:muct` is not run again; no new condition, landmark or analysis is added to it;
  nothing is tuned against its figures; MUCT is not used as reference data for the visibility work
  (`design/landmark-visibility-sources.md`).
- **No picture of a MUCT photograph, for anybody.** Until 2026-11-22 the run wrote overlay pictures of the eight
  named people to the artifacts directory, for looking at on the machine that made them. That is not an academic
  paper either. The code that drew them is removed, and `tests/dataset-evaluation.test.ts` holds the run to writing
  two text files and no image.
- **The figures already in this document stay, labelled as what they are**: aggregates over hundreds of photographs,
  from one run, of a dataset whose terms for this use are unresolved. Nothing of the dataset is or was in the
  repository — no photograph, no coordinate, no per-photograph result; the harness reads it from a directory
  outside the repository (`FACELAB_MUCT_DIR`) and writes under `e2e/.artifacts/`, which git ignores.
- **If the answer is no:** §3 and §4 of this document, the MUCT sentences in `README.md` and `docs/archive/audit.md`, and
  `e2e/datasets/muct*.ts` are removed in one commit, and the local copy of the dataset is deleted. The arithmetic
  (`e2e/datasets/evaluation.ts`) is the project's own and stays.
- **If the answer is yes:** the conditions of the answer are recorded here, word for word.

## 2. How the comparison was made

**The detector under test is the app's.** `@mediapipe/tasks-vision` 0.10.35, the CPU delegate (the app's default),
the options the app passes, and the app's own mapping from mesh to landmarks (`mapMeshToLandmarks` in
`src/lib/detection.ts`) — imported, not re-implemented. A cross-check ran ten of the photographs (all five
cameras) through the app itself (`npm run test:photos`) and through this harness: 259 landmark errors compared,
the largest difference 0.05 px.

**The unit is percent of the interpupillary distance** — of the *frontal* photograph taken at the same instant
(MUCT's five cameras fire together). A turned head therefore is not measured with a foreshortened ruler. The
frontal interpupillary distance in this dataset is 89.1 px in the median (74.2 – 109.9). Figures normalised by the
distance between the outer eye corners, as some papers use, are these divided by 1.37.

As a rough aid only: an adult interpupillary distance is about 63 mm, so 1 % is about 0.6 mm and the frontal
median of 3.6 % about 2.3 mm. This assumes an average face and is not a measurement.

**Which landmarks.** Of the 51 landmarks in FaceLab's catalogue, 45 come from the detector. MUCT has a
corresponding hand-placed point for 26 of them, compared point to point. For 8 more it has no point but a line the
landmark must lie on — the outline of the face, or the upper edge of an eyebrow — and the distance to that line is
reported separately; it says the landmark is on the outline, not where along it. The remaining 11 detectable
landmarks have no reference in MUCT and are **not evaluated**: trichion, glabella, nasion, sellion, mentolabial,
pogonion, gnathion, malar l/r, tragion l/r. Nor are the six landmarks the detector never produces (cervicale,
submental, orbitale, the side-view cheekbone and forehead points, condylion).

| Match | Landmarks |
| --- | --- |
| same anatomical definition (12) | exocanthion l/r, endocanthion l/r, pupil l/r, pronasale, subnasale, chelion l/r, labrale superius, labrale inferius |
| close — MUCT's point and FaceLab's landmark are near each other but not defined identically (14) | upper and lower eyelid l/r, lateral and medial brow end l/r, alare l/r, subalare l/r, stomion, menton |
| on an annotated line (8) | zygion l/r, gonion l/r, mid-jaw l/r, brow peak l/r |

For a *close* landmark a constant offset between detector and reference can be a difference of definition rather
than an error. The tables therefore give, per landmark, the mean displacement (*offset*) and the spread around it
(*scatter*). A large offset with a small scatter is a consistent difference; which of the two definitions is
"right" cannot be decided from this data.

**Points the annotators could not place.** In the two turned views MUCT marks a point as unavailable when the
nose or the side of the face hides it. Such a point has no error. What is counted instead is whether FaceLab
returned the landmark anyway.

**One position per point.** MUCT publishes a single hand-placed position for each point. How much two people would
disagree on the same point is not known for this dataset, so the share of the measured error that is annotation
scatter cannot be separated out.

**Made-up conditions.** MUCT has no small faces, no blur, no extreme exposure and no occlusion except glasses. To
probe these, the 276 frontal photographs of the first lighting set per person were altered — and nothing else
changed — and run again: scaled down, re-compressed, blurred, darkened, brightened, flattened, placed small in a
wide or tall frame, rotated, partly covered with a dark rectangle. These are real faces under an artificial
degradation: a probe, not a substitute for photographs that are dark, small or covered to begin with.

## 3. Results

Run of 2026-11-22: 3755 photographs, HeadlessChrome 153 with software rendering, 917 s; detection took 47 ms per
photograph in the median. A face was found in **3755 of 3755** unaltered photographs.

### 3.1 By camera

All 26 point-to-point landmarks pooled. *Pose read* is the median of what the app derives from the detector's
matrix, not a measurement of where the camera stood.

| Camera | Photographs | Median | Mean | 90th pct | 95th pct | Points off by > 10 % | Pose read: yaw | pitch |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| a — frontal | 751 | 3.6 | 4.6 | 9.6 | 11.3 | 8.7 % | 2.2° | −2.4° |
| b — to the subject's right, slight | 751 | 3.8 | 5.2 | 11.5 | 13.5 | 14.9 % | 11.1° | −2.9° |
| c — to the subject's right, more | 751 | 4.1 | 5.5 | 12.2 | 14.5 | 17.0 % | 21.3° | −3.0° |
| d — from above | 751 | 3.6 | 4.7 | 9.9 | 11.6 | 9.7 % | 3.9° | −13.6° |
| e — from below | 751 | 3.6 | 4.5 | 9.1 | 11.0 | 7.4 % | 1.9° | 6.9° |
| all five | 3755 | 3.7 | 4.9 | 10.5 | 12.5 | 11.5 % | | |

No photograph had a mean error above 10 %. The largest mean error of a single photograph was 9.9 %.

### 3.2 By part of the face and camera

Median / 90th percentile.

| Part | a — frontal | b | c | d — above | e — below |
| --- | ---: | ---: | ---: | ---: | ---: |
| eye corners | 3.3 / 6.2 | 3.4 / 6.5 | 3.5 / 6.7 | 3.0 / 6.0 | 3.5 / 6.4 |
| pupils | 1.6 / 3.2 | 1.4 / 2.9 | 1.7 / 3.4 | 1.7 / 3.2 | 1.6 / 3.3 |
| eyelids | 2.6 / 4.7 | 2.6 / 4.6 | 2.6 / 4.8 | 2.9 / 5.0 | 2.9 / 5.2 |
| eyebrow ends | 7.9 / 12.8 | 8.6 / 13.8 | 10.2 / 15.1 | 7.9 / 12.7 | 7.7 / 12.6 |
| nose | 6.0 / 11.0 | 8.1 / 14.2 | 8.9 / 15.6 | 6.3 / 11.5 | 5.7 / 10.6 |
| mouth | 2.5 / 4.9 | 2.6 / 5.0 | 3.1 / 6.0 | 2.5 / 5.1 | 2.6 / 5.0 |
| chin | 5.1 / 10.2 | 6.8 / 12.9 | 7.3 / 14.0 | 6.0 / 12.0 | 3.3 / 6.4 |

### 3.3 By landmark, frontal camera

Offset: x to the picture's right, y down. 751 photographs each.

| Landmark | Match | Median | 90th pct | Max | Offset x | Offset y | Offset length | Scatter |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| exocanthion.r | same | 2.4 | 4.4 | 11.2 | 0.1 | −1.2 | 1.2 | 2.7 |
| endocanthion.r | same | 5.1 | 7.4 | 12.3 | 4.7 | 0.8 | 4.8 | 2.4 |
| exocanthion.l | same | 2.4 | 4.3 | 10.7 | 1.0 | −1.2 | 1.6 | 2.5 |
| endocanthion.l | same | 3.8 | 6.2 | 10.0 | −3.2 | 1.3 | 3.5 | 2.3 |
| pupil.r | same | 1.5 | 2.9 | 8.4 | 0.5 | 0.0 | 0.5 | 2.0 |
| pupil.l | same | 1.7 | 3.3 | 11.3 | 0.8 | 0.0 | 0.8 | 2.1 |
| eyelid.upper.r | close | 2.1 | 3.9 | 7.1 | −0.2 | 1.3 | 1.4 | 2.2 |
| eyelid.lower.r | close | 3.2 | 5.2 | 8.7 | 1.2 | −2.7 | 2.9 | 2.2 |
| eyelid.upper.l | close | 2.7 | 5.0 | 9.4 | 2.0 | 1.2 | 2.3 | 2.3 |
| eyelid.lower.l | close | 2.6 | 4.3 | 15.7 | −0.3 | −2.0 | 2.0 | 2.2 |
| brow.lateral.r | close | 5.5 | 9.3 | 14.6 | 2.5 | 1.8 | 3.0 | 5.5 |
| brow.medial.r | close | 10.3 | 13.4 | 29.7 | −0.5 | −9.6 | 9.7 | 4.5 |
| brow.lateral.l | close | 4.6 | 8.2 | 22.7 | −0.8 | 2.5 | 2.6 | 5.0 |
| brow.medial.l | close | 10.2 | 14.6 | 19.9 | 1.7 | −9.8 | 9.9 | 4.7 |
| pronasale | same | 4.1 | 7.2 | 14.9 | 1.4 | −2.7 | 3.0 | 3.8 |
| subnasale | same | 3.9 | 6.4 | 11.5 | 0.9 | −3.2 | 3.4 | 2.8 |
| alare.r | close | 7.6 | 11.5 | 17.2 | 6.5 | 3.0 | 7.2 | 4.2 |
| alare.l | close | 4.6 | 8.5 | 14.8 | −2.6 | 2.0 | 3.2 | 4.5 |
| subalare.r | close | 8.3 | 11.6 | 17.5 | −1.7 | −7.5 | 7.7 | 4.0 |
| subalare.l | close | 9.1 | 13.2 | 19.6 | 3.9 | −7.8 | 8.7 | 4.2 |
| chelion.r | same | 2.7 | 5.1 | 12.9 | −0.4 | −1.5 | 1.6 | 3.1 |
| chelion.l | same | 2.9 | 5.4 | 9.9 | 1.3 | −0.8 | 1.5 | 3.2 |
| labrale.superius | same | 2.4 | 4.6 | 9.6 | 0.7 | 0.7 | 1.0 | 2.8 |
| labrale.inferius | same | 2.8 | 5.7 | 12.1 | 0.5 | 1.1 | 1.2 | 3.4 |
| stomion | close | 1.9 | 3.7 | 9.3 | 0.5 | −0.1 | 0.5 | 2.4 |
| menton | close | 5.1 | 10.2 | 17.9 | 2.1 | −3.9 | 4.4 | 4.7 |

### 3.4 By landmark and camera

Median error. In brackets: photographs in which the annotators marked the point unavailable.

| Landmark | a | b | c | d | e |
| --- | ---: | ---: | ---: | ---: | ---: |
| exocanthion.r | 2.4 | 2.4 | 3.3 | 2.3 | 2.6 |
| endocanthion.r | 5.1 | 4.9 | 4.8 | 4.9 | 5.1 |
| exocanthion.l | 2.4 | 2.2 | 2.2 | 2.3 | 2.7 |
| endocanthion.l | 3.8 | 4.5 | 3.9 | 3.0 | 4.1 |
| pupil.r | 1.5 | 1.3 | 1.7 | 1.7 | 1.5 |
| pupil.l | 1.7 | 1.4 | 1.7 | 1.7 | 1.7 |
| eyelid.upper.r | 2.1 | 2.6 | 2.5 | 2.8 | 2.2 |
| eyelid.lower.r | 3.2 | 3.0 | 2.8 | 3.3 | 3.5 |
| eyelid.upper.l | 2.7 | 2.7 | 2.8 | 3.1 | 2.9 |
| eyelid.lower.l | 2.6 | 2.3 | 2.2 | 2.3 | 2.8 |
| brow.lateral.r | 5.5 | 6.6 | 6.9 | 6.1 | 5.6 |
| brow.medial.r | 10.3 | 10.6 | 10.4 | 9.7 | 9.8 |
| brow.lateral.l | 4.6 | 4.2 (84) | 5.1 (608) | 4.9 | 5.0 |
| brow.medial.l | 10.2 | 11.3 | 12.6 | 10.5 | 10.3 |
| pronasale | 4.1 | 4.5 | 6.5 | 3.9 | 3.9 |
| subnasale | 3.9 | 3.4 | 4.0 | 3.3 | 3.4 |
| alare.r | 7.6 | 12.5 (1) | 14.8 | 7.6 | 8.5 |
| alare.l | 4.6 | 11.4 (38) | 11.5 (391) | 4.8 | 6.0 |
| subalare.r | 8.3 | 8.6 | 9.7 | 9.4 | 6.5 |
| subalare.l | 9.1 | 9.1 (43) | 9.7 (255) | 9.7 | 7.0 |
| chelion.r | 2.7 | 2.5 | 2.6 | 2.5 | 3.2 |
| chelion.l | 2.9 | 2.5 | 2.7 | 2.9 | 2.8 |
| labrale.superius | 2.4 | 2.8 | 3.3 | 2.3 | 2.4 |
| labrale.inferius | 2.8 | 2.8 | 3.5 | 2.9 | 2.9 |
| stomion | 1.9 | 2.3 | 3.4 | 2.0 | 1.9 |
| menton | 5.1 | 6.8 | 7.3 | 6.0 | 3.3 |

### 3.5 Points people could not place — and what the detector does with them

Only the landmarks FaceLab shares with MUCT are counted.

| Camera | Reference points marked unavailable | …that FaceLab returned as detected | By landmark |
| --- | ---: | ---: | --- |
| a, d, e | 0 | — | — |
| b — slight turn | 166 | 166 (100 %) | brow.lateral.l 84, subalare.l 43, alare.l 38, alare.r 1 |
| c — more turn | 1254 | 1254 (100 %) | brow.lateral.l 608, alare.l 391, subalare.l 255 |

**Every one of the 1420 points that a person judged hidden was returned by FaceLab as a detected landmark**, with
the detector's usual confidence. This is the behaviour `docs/design/landmark-visibility.md` describes — measured
here for the first time on real photographs, and at a turn of only about 11° and 21°.

### 3.6 Landmarks that must lie on an annotated line

Distance to the outline of the face or to the upper edge of the eyebrow. Median / 90th percentile.

| Landmark | a | b | c | d | e |
| --- | ---: | ---: | ---: | ---: | ---: |
| zygion.r | 1.7 / 5.0 | 1.9 / 5.7 | 3.2 / 9.4 | 1.6 / 4.5 | 1.5 / 4.5 |
| zygion.l | 1.9 / 4.9 | 5.0 / 10.1 | 14.8 / 20.4 | 1.7 / 4.2 | 1.8 / 4.6 |
| gonion.r | 2.6 / 5.1 | 3.1 / 7.1 | 4.9 / 11.9 | 2.7 / 6.0 | 1.9 / 4.4 |
| gonion.l | 1.8 / 4.5 | 3.5 / 6.7 | 9.3 / 14.5 | 2.0 / 5.4 | 1.5 / 4.2 |
| jaw.mid.r | 1.9 / 5.5 | 2.7 / 7.1 | 3.0 / 8.9 | 3.8 / 8.5 | 1.7 / 4.8 |
| jaw.mid.l | 1.4 / 4.1 | 1.2 / 3.5 | 1.9 / 5.3 | 2.3 / 6.8 | 1.3 / 4.0 |
| brow.peak.r | 1.4 / 3.5 | 1.3 / 3.5 | 1.4 / 3.9 | 1.3 / 3.4 | 1.7 / 4.0 |
| brow.peak.l | 1.2 / 3.2 | 1.4 / 3.9 | 2.9 / 7.0 | 1.2 / 2.9 | 1.4 / 3.5 |

In cameras b and c the subject's left side is the far side. At a read yaw of 21° the far zygion lies 14.8 % of the
interpupillary distance away from the outline people drew, and the far gonion 9.3 %: the detector's contour of
the far side leaves the visible edge of the face.

### 3.7 Lighting, glasses, sex

Ten lighting set-ups (mean brightness of the face region from 54 to 141 on a 0–255 scale; the brighter half of the
face over the darker from 1.05 to 1.44): frontal median 3.4 – 3.7, 90th percentile 9.3 – 9.9. No set-up stands out.

| Group (all five cameras) | Photographs | All landmarks: median | 90th pct | Eye region: median | 90th pct |
| --- | ---: | ---: | ---: | ---: | ---: |
| no glasses | 3075 | 3.6 | 10.3 | 2.5 | 5.2 |
| glasses | 680 | 4.2 | 11.0 | 3.2 | 6.4 |
| women | 1910 | 3.8 | 10.2 | 2.7 | 5.4 |
| men | 1845 | 3.7 | 10.7 | 2.6 | 5.4 |

### 3.8 Conditions made from the photographs

276 frontal photographs unless stated.

| Condition | Face found | Median | Mean | 90th pct | Points off by > 10 % |
| --- | ---: | ---: | ---: | ---: | ---: |
| unchanged | 276 | 3.6 | 4.5 | 9.6 | 8.7 % |
| mirrored left to right (all 3755) | 3755 | 3.7 | 4.9 | 10.5 | 11.7 % |
| half the size (pupils ≈ 45 px apart) | 276 | 3.7 | 4.6 | 9.8 | 9.1 % |
| a quarter (≈ 22 px) | 276 | 4.4 | 5.4 | 11.1 | 13.1 % |
| an eighth (≈ 11 px) | 276 | 7.7 | 8.5 | 14.8 | 30.8 % |
| JPEG at quality 10 % | 276 | 3.7 | 4.8 | 10.0 | 9.9 % |
| blurred, σ = 2 px | 276 | 3.7 | 4.7 | 9.9 | 9.8 % |
| blurred, σ = 5 px | 276 | 4.9 | 5.8 | 11.4 | 14.9 % |
| brightness × 0.25 | 276 | 3.6 | 4.6 | 9.6 | 8.6 % |
| brightness × 0.08 | 276 | 3.9 | 4.9 | 10.1 | 10.3 % |
| brightness × 2.2 | 276 | 3.6 | 4.6 | 9.8 | 9.3 % |
| contrast × 0.3 | 276 | 3.5 | 4.5 | 9.6 | 8.5 % |
| centred in a 1920 × 1080 frame | **250** (90.6 %) | 4.6 | 6.4 | 12.3 | 16.4 % |
| centred in a 1080 × 1920 frame | **252** (91.3 %) | 4.5 | 6.0 | 12.0 | 16.1 % |
| rotated 20° | 276 | 3.6 | 4.5 | 9.5 | 8.3 % |
| rotated 45° | 276 | 4.0 | 5.1 | 9.9 | 9.8 % |
| rotated 90° | 272 | 3.8 | 5.1 | 9.6 | 8.6 % |
| dark bar over both eyes | 276 | 5.6 | 6.3 | 11.7 | 16.9 % |
| face covered from under the nose down | 276 | 4.6 | 6.4 | 12.6 | 17.9 % |
| one half of the face covered | 273 | 5.8 | 7.3 | 14.1 | 23.7 % |

Covered and uncovered landmarks separately (a landmark counts as covered when its reference point lies under the
rectangle). Median / 90th percentile; in brackets the same landmarks in the unchanged photograph.

| Condition | Covered landmarks | Uncovered landmarks |
| --- | ---: | ---: |
| bar over the eyes | 6.7 / 12.4 (3.1 / 9.1) | 4.5 / 10.4 (4.2 / 9.8) |
| lower face covered | 8.5 / 24.5 (2.7 / 6.3) | 3.9 / 10.3 (3.9 / 10.2) |
| half of the face covered | 8.6 / 17.9 (3.9 / 10.0) | 4.3 / 10.5 (3.4 / 9.1) |

Covered landmarks are still returned as detected. Their error is two to three times what it is on the uncovered
photograph, and in the lower-face case one in ten is off by a quarter of the interpupillary distance or more.

Mirroring every photograph swaps the per-landmark errors between left and right and flips the sign of the read
yaw, as it should; the pooled error is unchanged (3.7 / 10.5).

## 4. What these figures support, and what they do not

Supported, for adults photographed indoors, face filling about a fifth of the frame width or more, head turned up
to about 20°:

- A face is found, always (3755 of 3755).
- Pupils, eye corners, eyelids, mouth corners and lip midpoints are placed within about 2–3 % of the
  interpupillary distance in the median, and within 5–6 % nine times out of ten.
- The tip and base of the nose are placed within about 4 % in the median.
- Lighting between dim and bright, uneven up to a ratio of 1.4, glasses, and the sex of the subject change these
  figures little. Glasses raise the eye-region error from 2.5 % to 3.2 %.
- Heavy JPEG compression, moderate blur, and a head rolled by up to 90° change them little.

Not supported — measured as weak:

- **Inner eyebrow ends, alar base, alare.** 8–10 % in the median, frontal. Most of it is a constant offset (the
  inner brow end sits 9.7 % higher than MUCT's point, with a scatter of 4.6 %). This is a *close* match, so the
  offset may be a difference of definition — but until that is settled against FaceLab's own definition, metrics
  that use these landmarks rest on points that are 6 mm away from where one group of people put them.
- **Chin (menton).** 5.1 % frontal, 6–7 % in the turned and the from-above views, with the largest scatter of
  the lower face.
- **The nose under a turn.** Alare reaches 11.5 – 14.8 % at a read yaw of 21°.
- **The far side of the face under a turn.** The far zygion is 14.8 % off the drawn outline at 21°. Widths
  measured across the face (bizygomatic, bigonial) in a photograph that is not frontal inherit this.
- **Hidden points.** All 1420 were returned as detected.
- **Covered points.** Returned as detected, with two to three times the error.
- **Small faces.** With the pupils 11 px apart the median error doubles; a face that is small inside a large
  frame is not found in one photograph out of ten.

Not measured at all — the dataset cannot say:

- turns beyond about 21°, and profiles;
- real occlusion by hands, hair, masks, objects;
- photographs taken outdoors, with a phone, with motion blur, in mixed light;
- differences by age or skin tone: the photographs were taken around one university campus, and the dataset
  records sex and glasses only, so no such breakdown can be made from it — and none of the figures above may be
  read as holding equally for every group of people;
- 11 of FaceLab's 45 detectable landmarks (trichion, glabella, nasion, sellion, mentolabial, pogonion, gnathion,
  malar, tragion), and with them every landmark that only the side view uses;
- how much of any error above is disagreement between annotators.

`npm run test:photos` is a different thing and does not answer any of this: it runs the app on photographs the
user supplies and compares with reference points *if the user supplies them*. It is the tool for a private
evaluation, not evidence.

## 5. Running it

```
# 1. Get the dataset (not part of this repository, not to be added to it):
#    https://github.com/StephenMilborrow/muct — muct-{a,b,c,d,e}-jpg-v1.tar.gz and muct-landmarks-v1.tar.gz,
#    extracted so that <dir>/jpg/*.jpg and <dir>/muct-landmarks/muct76-opencv.csv exist.
# 2. Run. The app does not have to be built or running; a browser and the model file are found as for the
#    browser suite (e2e/README.md), or named with FACELAB_CHROME and FACELAB_MODEL_PATH.
FACELAB_MUCT_DIR=<dir> npm run eval:muct
```

About 15 minutes on the test machine (no GPU). `FACELAB_EVAL_LIMIT=12` runs twelve photographs per camera
as a smoke test; `FACELAB_EVAL_DELEGATE=GPU` uses the GPU delegate; `FACELAB_EVAL_CONDITIONS=a,b` restricts the
made-up conditions. The report and the raw results — two text files, no picture — are written to
`e2e/.artifacts/dataset-eval/muct-<delegate>/`, which git ignores. Neither belongs in the repository or on a web
page.

**Not to be run while the terms are unresolved (§1).** The command is described so that the figures above can be
traced, and so that it can be run if the authors allow it.

The pieces: `e2e/datasets/muct.ts` (the file format and the point correspondence), `e2e/datasets/evaluation.ts`
(the arithmetic: distances, percentiles, offset and scatter, the geometry of the made-up conditions),
`e2e/datasets/muct.exp.ts` (the run and the report), `e2e/support/detector/detect.html` (the page that runs the
detector), `tests/dataset-evaluation.test.ts` (20 unit tests of the first two, part of `npm test`).

## 6. The next evaluation: COFW first

In order of what it would settle. Each step names the data, what its terms do and do not cover, and what has to be
true before its result is used. **Nothing below has been downloaded or run.**

### 6.1 COFW — real occlusion, on a dataset with an open licence

**What it is.** Caltech Occluded Faces in the Wild (Burgos-Artizzu, Perona, Dollár; ICCV 2013). 1007 faces of its
own, 29 landmarks placed by hand, each flagged occluded or not; on average 23 % of the points are flagged. The usual
split is 1345 faces for training (845 taken over from LFPW, 500 new) and 507 for testing. Occlusion by hands, hair,
hats, sunglasses, food, microphones — the conditions MUCT has none of.

**Terms, as checked on 2026-11-22.** The dataset is published by its authors on CaltechDATA
(https://data.caltech.edu/records/bc0bf-nc666, DOI 10.22002/D1.20099, version 1.0 of 2022-04-12; files `COFW.zip`
178.0 MB, `COFW_color.zip` 503.3 MB, `documentation.zip` 1.1 MB). The record's rights block names the licence
**Creative Commons Attribution 4.0 International**. The record page was read directly for everything except the
rights block, which was read from a search engine's copy of the same page; whoever downloads the files reads the
block and `documentation.zip` again.

| Question | Answer |
| --- | --- |
| May it be used for something that is not academic, including something commercial? | **Yes**, under CC-BY 4.0: any purpose, with attribution. |
| What does attribution require? | Naming the creators, the title, the source and the licence, and saying if the material was changed. Proposed text, wherever a COFW figure appears: *"Caltech Occluded Faces in the Wild (COFW), X. P. Burgos-Artizzu, P. Perona, P. Dollár, CaltechDATA, doi:10.22002/D1.20099, CC BY 4.0."* |
| Does the licence cover the photographs themselves? | **Only as far as the licensors hold the rights.** The faces were collected from the web. CC-BY licenses what the licensor may license and gives no warranty; whether every photograph was the authors' to license is not something the record states. |
| Does it cover the people in the photographs? | **No.** CC licences do not license privacy or personality rights. A photograph of an identifiable face is personal data wherever data-protection law applies, whatever the copyright licence says. |
| So what use is proposed? | The same narrow one as for MUCT, with the copyright side now clear: measurement on one machine, **nothing of the dataset in the repository or in any document — no photograph, no coordinate, no per-photograph result, no picture drawn on a photograph** — and only aggregates published, with the attribution. That use does not redistribute or display anybody's face. Whether it is acceptable given the last two rows is the owner's decision, not this document's. |

**Verdict.** The licence is clear where MUCT's is not, and the proposed use stays well inside it. It is the first
choice. It is not obtained until the owner has read the table above and agreed.

**What would be measured.** With the existing arithmetic (`e2e/datasets/evaluation.ts`), a reader for the `.mat`
annotation (`e2e/datasets/cofw.ts`, beside `muct.ts`) and a written correspondence between COFW's 29 points and
FaceLab's landmarks:

1. Detection rate: of 507 test faces, how many give a face at all — by how much of the face is flagged.
2. Error on points flagged visible and on points flagged occluded, separately, per landmark group, as a share of
   the interocular distance (median, 90th percentile).
3. How often a point flagged occluded is returned as an ordinary landmark. On MUCT that was every one of 1420;
   COFW says whether the same holds under external occlusion.
4. The signals of `design/landmark-visibility-sources.md` §3 against the flags — only after 1 to 3, and only as
   measurement.

**What it will not say.** COFW's 29 points do not include the ear, the hairline or the profile points; its faces are
small web photographs, mostly near-frontal; its flags do not say why a point is hidden. 507 faces give about 3400
flagged points — enough for rates with intervals of a few percentage points per landmark group, not per landmark.
It is one dataset more, not a general proof either.

**Where it runs.** CaltechDATA is not reachable from the development sandbox. The run needs a machine that can
download 0.7 GB, with the dataset kept outside the repository (`FACELAB_COFW_DIR`), as MUCT was.

### 6.2 After COFW

2. **Large turns and profiles: Menpo 2D (profile subset), then MERL-RAV.** Both under research-only terms that
   forbid redistribution; MERL-RAV's labels state no licence and its images are AFLW's, by request and for
   non-commercial research. Neither is usable for this project without the owners' permission. MERL-RAV's three-way
   label (unoccluded, self-occluded, externally occluded) is exactly the distinction FaceLab lacks.
   AFLW2000-3D is not a substitute: its landmarks come from a fitted model.
3. **In-the-wild quality: WFLW or 300-W.** WFLW's attributes (blur, illumination, make-up, expression) match the
   brief; its licence has to be clarified with the authors first. 300-W is research-only.
4. **Landmarks no dataset has: an annotation of FaceLab's own.** Trichion, glabella, nasion, tragion, the
   side-view profile points, and the *close* landmarks whose definition differs from MUCT's. Requirements: at least
   100 photographs with consent for this use (frontal, three-quarter, profile; a third with glasses, fringe or
   beard); two people placing every landmark independently by FaceLab's written definitions, blind to the
   detector's output; the disagreement between the two reported next to the detector's error, since an error below
   it means nothing. The photographs stay outside the repository; `e2e/real/` already runs such a private set.
   This is the only route that depends on nobody else's terms.
5. **The offset of the *close* landmarks.** The inner-brow, alare and subalare points differ from the reference by
   a steady offset (§3). Deciding whether FaceLab's definition or the mesh vertex chosen in
   `src/domain/landmarks/catalog.ts` should change needs the two looked at side by side on photographs — on the
   set of step 4. (An earlier version of this step proposed looking at eight MUCT faces. Withdrawn: §1.)

Until steps 6.1 to 3 are done, anything FaceLab says about a turned, covered or outdoor photograph is not backed by
a measurement.
