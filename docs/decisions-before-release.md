# Decisions that were waiting for the owner

> **Approved 2026-12-03.** The owner approved the recommendations: **D2** → D, with C as the default; **D5** → F now,
> S when profiles are next touched; **headline** → P1 everywhere and P2's two ends on the Scoring page, and the
> "Low confidence" line gets a threshold the table can reach; **first snapshot** → D with B; **visibility** → the
> person decides and the app only suggests (no automatic mesh test; effort goes to a profile landmark model, roadmap
> stage 3); **datasets** → MUCT figures stay labelled as a historical measurement and are not used further unless the
> authors permit it; COFW may be obtained. **Implemented in stage 0** of [`roadmap.md`](./roadmap.md): scoring engine 0.6.0 with its own golden record,
> the first-snapshot rule and the low-confidence threshold; the dataset decisions are documentation only. The sections below are kept as the
> reasoning behind each answer.

**2026-11-26. Six decisions. None is implemented, and none will be without the owner's word.** Each has been
analysed before; this page gathers them, says exactly what each answer would do, and what stays as it is while there
is no answer. The analyses, with their tests, are linked per decision — the figures below are theirs.

Two things first:

- **None of them stands in the way of reviewing or merging this branch.** The branch changes nothing any of them is
  about. They stand in the way of the *next* piece of work in their area, and — the last column of the table — some
  of them leave something on the screen that a user would be misled by.
- A recommendation is given where an earlier analysis gave one. It is a recommendation. Where the pose calibration
  of 2026-11-26 bears on one, that is said.

| # | Decision | Moves a score? | Touches stored data? | Blocks | While undecided, a user sees |
| --- | --- | --- | --- | --- | --- |
| 1 | **D2** — is a photograph that was never added penalised under `penalize`? | Yes, for profiles somebody set to `penalize`; no built-in profile is | No | engine 0.6.0; a true sentence on the Scoring page | "Missing inputs: 62 — penalised at 40", which is true of some of the 62 |
| 2 | **D5** — what confidence a corrected landmark carries | By hundredths (at most 0.03 on the 1–10 scale) | No, unless the owner wants existing points re-read | engine 0.6.0; what the confidence bar means | a hairline put right by hand, still labelled "confidence 70 %" |
| 3 | **"partial" and "Low confidence"** — what the headline says about what a score rests on | No | No | the wording of the headline, several pages and the exports | "81% of the model" over a score with a whole view missing; "Low confidence: 0" on every analysis |
| 4 | **The first snapshot** — when the first automatic snapshot is taken | No | Adds at most one optional field; deletes nothing | History, the dashboard cards, Compare's "before my corrections" | an empty first row in History; no score on the dashboard for the first ten minutes or longer |
| 5 | **Visibility** — who says that a landmark is hidden | Not by itself; D4 would, later | Not by itself | everything about three-quarter and side photographs; D4; `hiddenInProfile` | hidden points drawn and measured as if seen; a symmetry of 12.79 % for a head that reads 0.24 % from the front |
| 6 | **Datasets** — may MUCT's figures stay; may COFW be fetched | No | No | every further measurement on photographs | nothing — and nothing the app says about a turned or covered face is backed by a measurement |

---

## 1. D2 — `penalize` and a photograph that was never added

Analysis: [`design/scoring-decisions.md`](./design/scoring-decisions.md) §2; figures held by
`tests/scoring-decisions.test.ts`.

**The question.** A profile can be set to count a missing input as a fixed low score ("penalise missing", default
40). Today a missing *photograph* is penalised where a region names its inputs and not where a pillar does — an
accident of two loops, not a rule. Which is meant?

| Answer | What `penalize` then means | PSL, front photograph only, penalty 40 (today 7.66) | A profile without regions, front only (today: no effect at all) |
| --- | --- | ---: | --- |
| **B — exempt** | "about the photographs you supplied": a view never added costs nothing | **7.92** (+0.26) | still no effect: 91.7 stays 91.7 |
| **C — penalise** | what the page says: every input the profile asks for and that has no score | **7.14** (−0.52) | **−20 to −25 of 100** (Proportion 91.7 → 72.0, Angularity 88.4 → 63.9) |
| **D — per profile** | a switch on the profile, B or C | as B or C | as B or C |

At penalty 0 the same choice is worth +0.43 (B) or −0.93 (C) for PSL, and −35 to −44 of 100 for a profile without
regions under C.

**What follows from any answer.** Scores move for every profile that uses `penalize` and for nothing else: under
`renormalize`, which every built-in profile uses, all variants give the same number (tested). It is engine 0.6.0,
with a golden record of its own beside `scores-0.5.1.json`. Snapshots keep the scores of the engine that made them.
With a side photograph in place the three answers are one number: this is only about analyses that lack a view.

**One consequence of B that is easy to miss.** A side photograph that was added and not yet marked costs as much as
under C (7.14 instead of today's 7.66) — the photograph now exists and the work on it is missing. Importing a
photograph would lower the score until it is marked, and the page would have to say so.

**While undecided.** One profile gives two answers (the pillar layer 83.02, the region layer 69.20 of 100, for the
same missing inputs), and a profile without regions is never penalised for a missing photograph whatever it is set
to.

**Recommended earlier, unchanged:** D with C as the default.

---

## 2. D5 — the confidence of a landmark a person corrected

Analysis: the same document, §3.

**The question.** A detected point carries a "confidence" that is a constant from a table (0.92; 0.874 on a
three-quarter image; 0.70 for the hairline; 0.45 for eyes and brows and 0.60 for the ear under the side role). When
a person drags the point, it keeps that number. Deleting it and placing it by hand gives 1. What should a corrected
point carry?

| Answer | A corrected point carries | What it claims | What it costs |
| --- | --- | --- | --- |
| **K — keep** (today) | the table's value for the point it replaced | nothing | the bar shows the uncertainty of a guess that is gone; two ways of doing one thing give two numbers |
| **O — one** | 1 | "a person put it there, exactly" | a drag — also an accidental one — turns a 0.45 guess about a point behind the face into a certainty |
| **F — at least 0.92** | never less than an ordinary detected point | "a person has looked at it" | 0.92 is the table's constant, not a measurement of people |
| **U — the person says** | 1 when marked "visible, placed exactly", otherwise as F | what the person stated | one more control; most people will not use it |
| **S — separate the two** | the table's value, labelled as the detector's; the weight of a corrected point comes from a visible profile setting | provenance and trust are two columns | a new profile field |

**What follows.** On the score, almost nothing: over 216 comparisons (three built-in profiles, two faces, every set
of photographs, three patterns of correction) the largest movement is **0.507 of 100 — at most 0.03 on the 1–10
scale — and it goes both ways.** A hand-written profile with a few heavy metrics can do more; the bound is a factor
of 1.37 on one metric's weight. So this is a decision about what the number *means and shows*, not about scores. It
is still a scoring rule: engine 0.6.0, its own golden record. Stored points are not rewritten unless the owner asks
for the rule to apply to every `adjusted` point at computation time — that would change existing analyses when they
are recomputed (snapshots keep their scores).

**While undecided.** A corrected hairline reads "confidence 70 %"; correcting a point changes no score at all.

**Recommended earlier, unchanged:** F now, S when profiles are next touched. O is the one answer that asserts
something the app cannot know — a correction is not evidence that a point is visible.

---

## 3. "partial" and "Low confidence"

Analysis: the same document, §4 and the end of §3. Display only: no answer moves a score.

**The question.** The headline is labelled "partial" when under 80 % of the model's weight was evaluated. The 80 is
nobody's measurement, and the label misleads:

| What happens today | In the app's own words |
| --- | --- |
| A front photograph, every feature rated: 93 of 123 inputs, a whole pillar without a score | "81% of the model" — no label, no mention of the missing side photograph |
| 96 and 97 of 123 inputs, the same score | both print "80%"; one is "partial", the other is not |
| 122 of 123 inputs | "100% of the model" |
| Any analysis whatever | "Low confidence: 0 — all values well-supported": the mark is reliability under 0.55, and the lowest value the detector's table allows is 0.5875 |

| Answer | The headline says | A threshold? |
| --- | --- | --- |
| **P1 — the basis, counted** | "from 93 of 123 inputs · 30 need a side photograph" — always; "complete" only when nothing is missing | none |
| **P2 — P1 and the two ends** | in addition "between 7.13 and 8.88": the score if every missing input scored 0, and 100 | none |
| **P3 — a label from structure** | "partial" whenever a view the profile uses has no photograph, or a pillar or region has no input | none numeric |
| keep the label | as today, with a number the owner chooses | yes |

For "Low confidence": give the mark a threshold the table can reach, or remove the line.

**What follows.** The wording of the score headline changes on every page that shows it, and in the exports — a
visible change. `ScoreReport.partial` stays in the type for snapshots that carry it and stops being read for new reports;
nothing stored is rewritten. The same analysis also found that a three-quarter photograph beside a frontal one adds
no input to any score, and no page says so — one sentence on the import and overview pages would.

**While undecided.** The four rows of the first table.

**Recommended earlier, unchanged:** P1 everywhere, P2's two ends on the Scoring page.

---

## 4. The first snapshot

Analysis: [`design/first-snapshot.md`](./design/first-snapshot.md); today's behaviour held by
`tests/first-snapshot.test.ts`.

**The question.** The first automatic snapshot of a new analysis is taken at the save that creates it — before
detection has delivered a point. It has no score, and the next automatic one is ten minutes away. When should the
first one be taken, and how should the empty ones that already exist be shown?

| Answer | New analyses | The detected state | Placing by hand | Existing empty snapshots | Size |
| --- | --- | --- | --- | --- | --- |
| **A** — first snapshot when a score first exists | no empty one | recorded, when detection ran | the first snapshot may hold a score from one or two inputs, and ten minutes then hold back a better one | shown as today | one condition |
| **B** — a baseline after the first successful detection; the timed rule only for states worth recording | no empty one | recorded, deliberately, marked as such | first snapshot when a view's core landmarks are complete, or at an explicit Save | shown as today | two rules; one optional field `origin` |
| **C** — keep the rule, relabel the empty one | still made, shown as "Created — no landmarks yet", skipped as a baseline; cards read the newest snapshot that has a score | **still not recorded** | unchanged | relabelled too | display only |
| **D** — A or B, plus C's display for the old ones | no empty one | recorded | as A or B | read correctly | A or B, plus display |

**What follows from any answer.** No stored snapshot is deleted or rewritten, and there is no migration; an empty
snapshot is recognised by what it holds (no score), so analyses and backups of every earlier version are covered. The
ten-minute interval, the cap of 40 and the Settings switch stay. Two things in it are the owner's to say: whether
History is "the states I chose to keep" (then B's baseline is an entry nobody asked for) or "how this analysis
developed" (then it is the missing first entry); and whether an existing empty snapshot may be *shown* differently
from how it was stored.

**While undecided.** Every new analysis has an empty first row in History. Its card on the dashboard shows no score
for at least ten minutes — for good, if the person stops working before the tenth minute. What the detector returned
is never recorded, so "before and after my corrections" cannot be compared.

**Done without a decision, 2026-11-26:** the Settings label now says what the rule does ("at most one every 10
minutes"). Text only.

**Recommended earlier, unchanged:** D with B.

---

## 5. Visibility — who says that a landmark is hidden

Analyses: [`design/landmark-visibility.md`](./design/landmark-visibility.md) (the design, and question 6 of its
§14), [`design/landmark-visibility-sources.md`](./design/landmark-visibility-sources.md) (the sources, §4),
[`mesh-visibility-experiment.md`](./research/mesh-visibility-experiment.md), [`pose-calibration.md`](./research/pose-calibration.md).

**The question.** The detector returns every point of its mesh whatever the camera sees. A point behind the nose or
on the far side of the face is stored as `detected`, with the ordinary confidence, and measured. Which direction is
taken?

| Answer | What it means | What is known about it |
| --- | --- | --- |
| **The person decides; the app only suggests where to look** | a landmark is hidden when a person says so; the app may point at candidates | the only source that covers both a face turned away and something in front of the face. Gives up `estimated` / `unavailable` as states the app assigns by itself |
| **The app decides, from the mesh and the pose** (the earlier design) | automatic `visible` / `estimated` / `unavailable` | **its own acceptance check — no hidden point reported visible — failed** on the scan. With the rule as designed, 2 % to 11 % of the hidden landmark readings pass as visible, depending on how strictly the truth is read; with the pose table added and given the true turn, 3 to 12 readings still pass. None of the 25 rules tried keeps every hidden mesh point back, and the one that lets no hidden landmark through withholds about half of the visible ones. It would need "zero" replaced by an accepted rate |
| **A pose table alone** | hidden by angle | given the *true* turn it calls 10 of 187 hidden readings visible. And the app does not have the true turn — see below |
| **Another source first** (segmentation for hair and objects; a model that predicts visibility) | measure before building | segmentation: licence clear, not obtained, covers objects in front of the face and not a face turned away; visibility-predicting models: terms not clear |
| **Nothing** | as today | — |

**What the calibration of 2026-11-26 adds — measured on one rendered head.** The yaw the app stores is 0.83 of the
turn up to 35° and 0.74 beyond 55°; its error grows from a median of 1.1° to 15.1°. A table fitted to correct it holds
for a pure turn (within 4.0°) and not once the head is also pitched or rolled by 10° to 20° (off by up to 18.1°). So
any rule "hidden beyond N degrees" would rest on an angle known to about ±10° in an ordinary photograph — good enough
to *suggest*, not to *decide*. And a good pose reading is not evidence of visibility in the first place.

**What follows from the first answer.** Next comes a measurement, not a feature: the signals (pose, segmentation)
against data with occlusion flags, to limits that are already written down (`landmark-visibility-sources.md` §3.3:
at least 80 % of the hidden points among the suggestions with at most 8 suggestions per face; otherwise nothing is
shown). That needs decision 6. Whatever the answer, three things stay: a detected landmark is not called visible; no
landmark is hidden, moved or filled in without a person's action; scores do not depend on any of it until a scoring
rule (D4: `estimated`, `out-of-range`) is separately proposed and approved.

**While undecided.** Nothing about visibility is shown or used. On MUCT every one of 1420 points the annotators
marked as hidden was returned as an ordinary landmark, at turns of only 11° and 21°; the symmetry read-out of a 40°
render is 12.79 % for a head that reads 0.24 % frontally. The warning the app gives for a turned head starts when
the *stored* yaw passes 12°, which on the scan is a true turn of 14° to 16°. `LandmarkDef.hiddenInProfile` stays
declared and unset (`audit.md`, 2026-11-26): it should go when this is decided, whichever way.

**Recommended earlier, unchanged — and supported by the calibration:** the person decides, the app suggests.

---

## 6. Datasets — MUCT and COFW

Analysis: [`real-photo-evaluation.md`](./research/real-photo-evaluation.md) §1 and §6. Nothing here is legal advice.

### MUCT — may its figures stay?

**Decided (2026-12-04):** the figures stay, labelled as a historical measurement; the run is not repeated and nothing is tuned against it unless the authors permit it. The options below are kept as the record of what was weighed.

The only measurement of detection on photographs so far was made on MUCT. Its authors make it "freely available for
academic use"; FaceLab is not an academic work. Whether that run was a permitted use is **not settled**, and only the
authors or the owner (with advice) can settle it.

| Answer | What follows |
| --- | --- |
| **Ask the authors** (Stephen Milborrow, milbo.org/muct), naming the use | until they answer: as "undecided" below. Their answer and its conditions are recorded word for word |
| **Treat it as not permitted** | one commit removes §3 and §4 of `real-photo-evaluation.md`, the MUCT sentences in `README.md` and `audit.md`, and `e2e/datasets/muct*.ts`; the local copy of the dataset is deleted. The arithmetic (`e2e/datasets/evaluation.ts`) is the project's own and stays. **The project then has no measurement on photographs at all** |
| **Treat it as permitted** | the owner's decision and its basis are recorded; `npm run eval:muct` may be run again |

**While undecided.** `npm run eval:muct` is not run; nothing is added to it or tuned against its figures; the figures
stay in the documents, labelled as coming from a dataset whose terms for this use are unresolved; they are not shown
to users. No MUCT photograph, coordinate or per-photograph figure is or ever was in the repository.

### COFW — may it be fetched?

**Decided (2026-12-04):** yes, it may be obtained (CC-BY 4.0, attribution as proposed in `real-photo-evaluation.md` §6.1). Nothing has been downloaded yet; that is a stage 3 task.

Caltech Occluded Faces in the Wild: 1007 faces, 29 hand-placed landmarks each flagged occluded or not. Published by
its authors under **CC-BY 4.0** — any purpose, with attribution. It was **not downloaded**.

| What the licence does | What it does not |
| --- | --- |
| allows use for something that is not academic, including something commercial, with attribution | warrant that every photograph — they were collected from the web — was the authors' to license |
| | license anything about the people shown: a photograph of an identifiable face is personal data wherever data-protection law applies |

| Answer | What follows |
| --- | --- |
| **Yes, for measurement only** | 0.7 GB fetched on a machine that can reach CaltechDATA (the development sandbox cannot), kept outside the repository; nothing of the dataset in the repository or in any document — no photograph, no coordinate, no per-photograph result; only aggregates, with the attribution. It gives the first measure of detection under real occlusion, and the reference the visibility work (decision 5) needs. It does not cover the ear, the hairline or the profile points, and its faces are small and mostly near-frontal |
| **No** | the only route left that depends on nobody else's terms is an annotation of the project's own: at least 100 photographs with consent for this use, each landmark placed independently by two people. Work for people, not for a script |

**While undecided.** Anything FaceLab says about a covered, turned or outdoor photograph is not backed by a
measurement, and decision 5 has no data to be validated on.

---

## Not on this list

Found or confirmed on 2026-11-26, written down, and not blocking anything above: settings, profiles and
conversations are not protected against a second tab ([`saving-limits.md`](./saving-limits.md), L10, with what
changing it would take); the app never asks the browser for persistent storage (L6); a phone lying on its side shows
the photograph small ([`phone-test-checklist.md`](./phone-test-checklist.md), section H); nobody has held the app on
a real phone.
