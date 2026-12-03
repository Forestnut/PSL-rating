# Where information about a hidden landmark could come from

**Status (2026-11-22): analysis only. Nothing is implemented, and nothing here should be without a decision.**
No `pose.ts`, no `visibility.ts`, no landmark marked visible or hidden, no change to scoring or to stored points. No
dataset or model was downloaded for this document.

It follows two results that closed the first route:

- [`../mesh-visibility-experiment.md`](../research/mesh-visibility-experiment.md): reading visibility off the detector's own
  mesh missed the acceptance check of the design — "no hidden point reported visible" — under every one of 25 rules
  tried, on renders of one head.
- [`../real-photo-evaluation.md`](../research/real-photo-evaluation.md): on MUCT, every one of the 1420 points the annotators
  marked as hidden by the nose or the side of the face was returned by the detector as an ordinary landmark, at head
  turns of only about 10° and 20°.

## 1. What is established

**A landmark returned by MediaPipe is not evidence that it was visible.** The face landmarker fits a mesh of fixed
topology and returns all of it, whatever the camera sees. It has no per-landmark visibility or presence value that
means anything (checked in iteration 3). What the app stores as "confidence" for a detected point is a constant
from a table by landmark group and view (`mapMeshToLandmarks`; [`scoring-decisions.md`](./scoring-decisions.md) §3) —
it does not depend on the photograph.

So "is this point visible?" has no answer in the data the app has today. The question is which additional source
could give one, how good it would be, and how that would be found out before anything is shown to a user.

Two kinds of hidden have to be kept apart, because no single source covers both:

| | Cause | Example | Where the true point is |
| --- | --- | --- | --- |
| **Self-occlusion** | the head itself, by its pose | the far eye corner behind the nose at 30°, the far gonion at 45° | behind another part of the face; a person cannot place it either |
| **External occlusion** | something in front of the face | hair over the forehead or ear, glasses, a hand, a hat, a beard over the jaw line | under the object; a person can often estimate it |

## 2. The candidates

For each: what it would observe, what it cannot, whether it can be had under terms this project could accept, and
what it would cost at run time. "Terms" are quoted from the sources named; they are not legal advice.

### 2.1 The person

The editor already lets a person **remove** a landmark, keeps it removed through later detection, and restores it on
request (iteration 4). A person looking at the photograph is the only source available today that actually
observes visibility.

- *Tells:* both kinds, for the points the person looks at.
- *Cannot:* scale — 45 detected landmarks per photograph; and a person does not know which ones to look at.
- *Terms and cost:* none.
- *What would make it usable:* the app pointing at the candidates ("at this turn the far-side points are usually
  not visible — check these seven") instead of asking about all of them. That needs a pose estimate (2.2), used only
  to *ask*, never to decide. A wrong question costs a glance; a wrong decision costs a wrong score.
- *What it would not need:* any claim by the app that a point is visible.

### 2.2 Head pose, as a prior for self-occlusion

MediaPipe returns a facial transformation matrix; `poseFromMatrix` exists in `src/lib/detection.ts` and the MUCT
harness uses it. A table "from this yaw on, this landmark is usually behind the face" is the design's pose table
(`landmark-visibility.md` §5.1).

- *Tells:* self-occlusion, statistically — by angle, not by looking at the image.
- *Cannot:* external occlusion at all. And it is a rule about heads in general: nose size, face width and pitch
  move the angle at which a given point disappears. In the experiment, the pose table **given the true turn** and
  combined with the mesh test still called 3 to 12 hidden landmark readings visible and withheld 9 to 12 % of the
  visible ones; with an estimated turn it can only do worse.
- *Accuracy of the pose itself:* not measured on photographs. MUCT has camera positions, not measured head angles.
- *Terms and cost:* already in the dependency; no model to add.
- *Fit:* as the trigger for a question to the person (2.1), or for a warning on a photograph ("turned about 25°:
  left–right comparisons are unreliable"). Not as the thing that hides or scores a point.

### 2.3 The mesh itself

Tested and rejected as a decision rule (see above). It could still rank candidates for 2.1. Nothing new to add.

### 2.4 A segmentation of the photograph

A model that labels every pixel. If the pixel under a landmark is "hair" or "accessory" and not "face skin", the
landmark is probably covered.

| Model | Classes | Terms | Size | Notes |
| --- | --- | --- | --- | --- |
| MediaPipe Image Segmenter, *selfie multiclass* 256 × 256 | background, hair, body-skin, face-skin, clothes, others (accessories) | Apache-2.0, stated in Google's model card | 16.4 MB | same library the app already ships (`@mediapipe/tasks-vision`), runs in the browser, no upload |
| MediaPipe *hair segmenter* | background, hair | Apache-2.0 | 0.8 MB | hair only |
| BiSeNet face parsing (`face-parsing.PyTorch`) | 19 face parts incl. hair, hat, eyeglasses, ears | code MIT; trained on CelebAMask-HQ, which is for non-commercial research | ~50 MB, PyTorch | would need conversion; the training data's terms follow the weights |
| Face-occlusion segmentation (Voo et al., CVPRW 2022) | face / occluder | repository states no licence; built on CelebAMask-HQ | — | not usable as it stands |

- *Tells:* external occlusion by hair, and by whatever "others" catches (glasses frames, hats, held objects) —
  the kind of hidden the pose table knows nothing about.
- *Cannot:* self-occlusion (the far cheek is still "face skin"). Transparent occluders: a spectacle lens over an
  eye corner is seen through. Fine structures: a mask of 256 × 256 pixels is not exact at hair strands and
  fingers, and a landmark sits *on* an edge — hairline, jaw line, eyelid — exactly where a mask is least certain.
  Eyebrows, eyelashes and beards are hair on the face: whether "hair" there means occlusion is a definition, not a
  measurement.
- *Terms:* the selfie multiclass model is the only candidate with terms as clear as the landmarker's. It could not be
  fetched from this sandbox (the host is not reachable), so nothing about its behaviour here is measured.
- *Cost:* a second model download (16 MB, cached), one more inference per photograph, and the same hosting question
  as the landmarker's model file (self-hosted, no third-party request at run time).
- *Fit:* a *signal* for external occlusion — "the pixel under this landmark is labelled hair" — whose error rate is
  unknown until it is measured against COFW (§3).

### 2.5 A landmark model that estimates visibility

Research models predict a visibility value with each landmark: RCPR (Burgos-Artizzu et al., ICCV 2013, the COFW
paper), LUVLi (Kumar et al., CVPR 2020, trained on MERL-RAV with its three-way labels).

- *Tells:* in principle both kinds, learned from labelled photographs.
- *How well:* RCPR reports about 80 % precision at 40 % recall for occlusion on COFW — six of ten occluded points
  missed. LUVLi reports its predicted visibility on MERL-RAV at 0.13 on average for self-occluded points against
  0.98 for visible ones, and treats externally occluded points as visible by design.
- *Terms:* LUVLi's code is distributed by MERL "by agreeing to all terms and conditions" on its site, the GitHub
  re-host states no licence; MERL-RAV is labels only, with no licence stated, on AFLW images, which are for
  non-commercial research and by request. None of this is usable for a project that may become commercial without
  asking the owners.
- *Cost:* a second landmark model with another landmark set (68 points), in PyTorch; a port to the browser is a
  project of its own.
- *Fit:* not now. Worth knowing as the measure of what dedicated research achieves: visibility is a hard problem,
  and a first attempt here should not be expected to beat it.

### 2.6 A small classifier of the image around each landmark, trained for this app

"Does the patch at this point look like the thing that should be there?" — trained on COFW's occlusion flags.

- *Tells:* external occlusion, per landmark, from the pixels.
- *Data:* COFW's training part is 1345 faces × 29 points — 845 of the faces taken over from LFPW, 500 new. The
  23 % of flagged points is the figure for COFW's own faces, so the occluded examples number a few thousand. Enough
  to try a small model; not much.
- *Terms:* COFW is CC-BY 4.0 (§3); a model trained on it carries the attribution.
- *Cost:* training, validation and upkeep of a model of the project's own. The largest effort of all candidates,
  and it only makes sense if 2.4 is shown to be too coarse.

### 2.7 A second photograph

A point hidden in the three-quarter view may be visible in the frontal one. That helps measurement (use the view
where the point can be seen) — it says nothing about whether it *is* hidden in the first. Not a source of visibility.

### Summary

| Source | Self-occlusion | External occlusion | Terms clear? | Available now | Decides or suggests? |
| --- | --- | --- | --- | --- | --- |
| The person (2.1) | yes | yes | — | yes | **decides** |
| Head pose (2.2) | statistically | no | yes | yes | suggests |
| Mesh test (2.3) | partly; failed acceptance | no | yes | yes | suggests at most |
| Segmentation, MediaPipe multiclass (2.4) | no | hair, accessories; not lenses | yes (Apache-2.0) | model not yet obtained | suggests, until measured |
| Visibility-predicting landmark models (2.5) | yes | partly | **no** | no | — |
| Own patch classifier (2.6) | no | yes | yes (CC-BY data) | would have to be built | — |

No candidate is a reliable basis for the app to *declare* a point visible or hidden. Two are cheap, clearly
licensed and complementary — pose for self-occlusion, segmentation for external occlusion — and both are honest only
as suggestions to the person, who decides.

## 3. How any of it would be validated before use

The order matters: the measure and the limit are fixed first, then the method is run, then it is judged. The mesh
experiment added rules after seeing results and had to say so; this plan is written so that is not needed.

### 3.1 Reference data

| Purpose | Data | Why this | Terms |
| --- | --- | --- | --- |
| External occlusion on real photographs | **COFW** test set: 507 faces, 29 hand-placed points, each flagged occluded or not, about 23 % flagged — roughly 3400 occluded and 11 300 visible points | the only dataset with per-point occlusion flags and a clearly open licence | CC-BY 4.0, CaltechDATA, DOI 10.22002/D1.20099 — see `real-photo-evaluation.md` §6 for what that does and does not settle |
| Self-occlusion at a known pose | renders of the harness's head scan, where the truth is computed from the 3D surface (the mesh experiment's method) | exact truth, any angle, already licensed (CC BY 3.0 scan) | in the repository's harness |
| Self-occlusion on real photographs | MUCT's "unavailable" marks (1420 points at about 10° and 20°) | already measured against | **not to be used further while its terms are unresolved** (`real-photo-evaluation.md` §1) |
| Self-occlusion on real photographs, wide range | MERL-RAV (three-way label) | exactly the distinction needed | not usable without the owners' permission |

Consequences, stated before any run:

- COFW flags do not say *why* a point is hidden; most of its occlusion is external. A method validated on COFW is
  validated for external occlusion.
- The renders are one bald head with closed eyes. A self-occlusion method validated on them is validated on that
  head. Until a licensed photographic set with self-occlusion labels is available, **no self-occlusion method can be
  called validated on photographs** — and the plan must say so in whatever it produces.
- COFW's 29 points are not FaceLab's landmarks. Only the points with a FaceLab counterpart are scored, by a written
  correspondence (as `e2e/datasets/muct.ts` does for MUCT), and the report names the landmarks that have none.

### 3.2 Measures

For each method, each kind of occlusion and each landmark group, on points the reference labels:

- **Missed hidden points** (false-visible): of the points the reference calls hidden, the share the method calls
  visible. This is the error that puts an invented point into a score.
- **Withheld visible points** (false-hidden): of the points the reference calls visible, the share the method calls
  hidden. This is the error that takes a good point away.
- Both with a 95 % interval (Wilson), and both by face — the share of faces with at least one missed hidden point —
  because points on one face are not independent.
- For a method that only *suggests*: of the hidden points, the share that appear among the suggestions, and how many
  suggestions a person has to look at per face.

### 3.3 Limits, fixed now

The design's check — zero missed hidden points — is not achievable by any method known here (2.5). The limits below
are for a method used as a *suggestion to the person*; a method that would decide on its own is not planned.

| Use | Limit | If it is not met |
| --- | --- | --- |
| Suggest "check these points" | at least 80 % of the reference's hidden points are among the suggestions, with at most 8 suggestions per face on average | not shown; the person is asked nothing |
| Warn about a photograph ("something covers part of the face") | of faces with at least 5 flagged points, at least 90 % warned; of faces with none, at most 10 % warned | no warning is shown |
| Mark a point hidden without asking | **not planned.** Would need missed hidden points under 2 % *and* withheld visible points under 5 % on photographs, for both kinds of occlusion, on data with terms that allow it | — |

These numbers are judgement, not measurement — they say what would be worth a person's attention. They are written
down so they cannot be chosen after the result.

### 3.4 Steps

Each ends with a report and a decision; none changes the app.

1. **Obtain COFW** on a machine that can reach CaltechDATA, after the owner has accepted §6 of
   `real-photo-evaluation.md`. Outside the repository, like MUCT.
2. **Detection on COFW**, with the existing arithmetic (`e2e/datasets/evaluation.ts`): error on visible and on
   flagged points separately, and how often a flagged point is returned. This is useful by itself — it is the first
   measure of detection under real occlusion — and needs no visibility method.
3. **Segmentation as a signal** (2.4): for every COFW point with a FaceLab counterpart, the class of the pixel
   under the *reference* position, then under the *detected* position; the measures of 3.2 against the flags.
4. **Pose as a signal** (2.2) on the renders: the mesh experiment's harness, with the pose estimated instead of
   given — the experiment only ever tested the table with the true turn.
5. **Judge against 3.3.** Only a method that meets a limit is proposed for the editor, as a design with its own
   review.

### 3.5 What stays true whatever the result

- A detected landmark is not called visible.
- No landmark is hidden, moved or filled in by symmetry without a person's action.
- Scores do not depend on any of this until a scoring rule for it is separately proposed and approved
  (`scoring-semantics.md` §7, decision D4).

## 4. What is asked of the owner

1. Whether the direction — **the person decides, the app only suggests where to look** — is the one to pursue. It
   gives up the automatic `estimated` / `unavailable` states of the earlier design as something the app assigns.
2. Whether COFW may be obtained and used for steps 1 to 3, given what its licence does and does not cover.
3. Nothing else is needed to keep the current state: no visibility information is shown or used anywhere.
