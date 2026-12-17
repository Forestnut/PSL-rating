# Survey Explorer 2 — Handoff Report
**Topic:** Face Analysis Engine, London Set Calibration (`eval:london`), Interactive 3D & Camera/Video Scan, and Zero-Cost Dual AI Assistants  
**Agent:** `teamwork_preview_explorer_survey_2` (read-only investigation)  
**Repo HEAD:** `0001d90` (`main`, after PRs #76–#81) · `ENGINE_VERSION = "0.9.0"`

> **Executive Summary:** FaceLab has a remarkably clean, deterministic, local-first geometry core (`@facelab/domain`, 93 metrics, 51 landmarks, 32 features, MediaPipe `0.10.35` WASM), a Canvas2D textured 3D preview (`FaceMesh3D`), and a single-shot polling camera (`GuidedCamera`). However, our line-level audit uncovered **seven concrete root causes** holding London Set correlation at `r = 0.265` (lower than both `male r = 0.294` and `female r = 0.308`): (1) **Simpson's paradox** from zero sex-specific bands on front harmony/angularity metrics against a `r = 0.42` human sex-rating offset; (2) **five severely broken front metrics/mesh mappings** (`cheekbones` mean `24.26`, `midface` mean `30.30` due to `midfaceRatio` using `subnasale` instead of `labrale.superius` + `trichion = mesh[10]` truncation, `symmetry` saturated at `99.61` with zero vertical asymmetry, `browTilt`/`browEyeHeight` mixing upper medial `[107/336]` with lower lateral `[46/276]`, and contradictory duplicate metrics); (3) **harness/calibration drift** (`eval:london` skips PR #77's 2-pass crop-refine + mirror TTA, and `calibration-london.json` is stale from engine `0.7.0`); and (4) **missing zero-cost psychophysical cues** (skin evenness/contrast ROIs, facial adiposity/prototype proximity, blendshape neutrality filtering). Below is the full evidence chain plus concrete, $0-cost engineering designs for Engine `1.0.0`, a 60fps WebGL2 3D Analysis Studio + `VIDEO`-mode multi-angle/video scan pipeline, and a zero-API-cost Dual AI Assistant suite.

---

## 1. Observation

### 1.1 Face Analysis Engine & Landmark Pipeline Map

| Layer | Exact Path | Key Contents / Symbols |
|---|---|---|
| Engine version & types | `packages/domain/src/analysis/types.ts:267` | `ENGINE_VERSION = "0.9.0"`, `Analysis`, `AnalysisSnapshot`, `ImageQualityReport`, `HeadPose` |
| Main compute pipeline | `packages/domain/src/analysis/compute.ts:97-202` | Pure `computeAnalysis(analysis)` → `resolvers`, `resultsByView`, `scoringResults`, `customResults`, `scores`, `measurements` |
| Image quality & consistency | `packages/domain/src/analysis/quality.ts:28-384`, `consistency.ts:127-418` | `analysePixels` (Laplacian sharpness, Rec.709 luma, clipping, contrast), `composeQuality`, `comparePhotoConsistency` (scale, roll, aspect, view parity) |
| Landmark catalog & resolver | `packages/domain/src/landmarks/catalog.ts:14-606`, `resolver.ts:29-212` | **51 landmarks** (45 MediaPipe mesh-mapped + 6 `manualOnly` profile points: `cervicale`, `submental`, `orbitale`, `cheekbone.side`, `condylion`, `forehead.side`); `HOMOLOGOUS_PAIRS` (16 pairs) |
| Metric definitions (**93 total**) | `packages/domain/src/metrics/front.ts` (29), `side.ts` (18), `angularity.ts` (7), `dimorphism.ts` (10), `extensions.ts` (29) | Assembled in `registry.ts:16-22` (`ALL_METRICS`). Shared formulas in `computations.ts:12-180`; axis/Frankfurt helpers in `util.ts:11-150`. **61 front-evaluable**, **32 side-only** |
| Reference curves & evaluator | `packages/domain/src/metrics/reference.ts:146-182`, `evaluate.ts:74-160` | `smoothScore` (100 at centre, `SMOOTH_EDGE_SCORE = 90` at band edges, C¹ Gaussian tail; one-sided `min`/`max` stays flat 100 inside!), `gaussian`/`linear`/`step`; `referenceForSex` (`bySex` overrides) |
| Observable features (**32**) | `packages/domain/src/features/catalog.ts:69-521` | 10 categories: `skin` (5), `underEye` (3), `eyes` (4), `brows` (3), `nose` (3), `lips` (2), `teeth` (3), `hair` (3), `jawline` (4), `symmetry` (2). Manual or Vision AI rated (0–100) |
| Scoring engine & profiles | `packages/domain/src/scoring/engine.ts:142-380`, `aggregate.ts:15-86`, `profiles.ts:16-270` | 3 built-in profiles: `psl` (`v2`, 1–10 scale, `smooth`, `weighted-mean`, `renormalize`, **35% pillars / 65% regions**, 6 pillars, 11 regions), `proportion` (0–100, geometry only), `angularity-focus` (0–100). `TIERS`: Exceptional ≥92, Very high ≥82, High ≥68, Above average ≥52, Average ≥38, Below average ≥24, Low <24 |
| Calibration & pairwise | `packages/domain/src/scoring/calibration.ts:50-68`, `calibration-models.ts:6-32`, `calibration-london.json:1-50`, `bradley-terry.ts:19-64`, `services/ml/fit_calibration.py:28-70` | `LONDON_MODEL` (`id: "london-v1"`, `n=102`, scale 1–7, `cvR: 0.534`, `residualSd: 0.650`, `ridgeAlpha: 31.62`); `applyCalibration` gives `rating`, 80% interval (`±1.2816 * residualSd`), same-sex percentile. Used in `apps/web/src/pages/analysis/Overview.tsx:137-142, 445-463` |
| MediaPipe detection | `apps/web/src/lib/detection.ts:551-560, 795-1151`, `detectionRefine.ts:10-218`, `detectionQuality.ts:20-103` | `@mediapipe/tasks-vision` strictly pinned to **`0.10.35`** (`apps/web/package.json:28`, `apps/web/tests/dependency-pin.test.ts:19-65`; 1.x sends telemetry to `odml.pa.googleapis.com`). `runningMode: "IMAGE"`, `numFaces: 2`, `outputFaceBlendshapes: true`, `outputFacialTransformationMatrixes: true`, confidences `0.4`, `DEFAULT_DELEGATE = "CPU"`, `DETECTION_MAX_EDGE = 1024`. 3-pass inference: Pass 1 full frame → Pass 2 crop-refine (`area < 0.35` & `<520px`) → Pass 3 horizontal-flip mirror TTA (`view === "front"` & `|yaw| <= 18°`) |
| 3D geometry & viewer | `packages/domain/src/geometry/mesh3d.ts:74-419`, `mesh3dTriangles.ts:116-412`, `apps/web/src/components/results/FaceMesh3D.tsx:78-664`, `FaceStage.tsx:106-239` | 468-pt quantized `mesh3d` (~8 KB), Bowyer-Watson 2D Delaunay triangulation, Canvas2D per-triangle `ctx.clip()` + affine `ctx.transform()` + `drawImage()` texture warp + Lambertian shade + depth sort; drag/arrow orbit (`±75°` yaw, `±40°` pitch), zoom, 4 presets, contours/landmarks/proportions toggles |
| Camera & scan intake | `apps/web/src/components/analysis/GuidedCamera.tsx:66-489`, `apps/web/src/lib/guidedCapture.ts:86-194`, `apps/web/src/pages/NewAnalysis.tsx:123-535`, `viewClassify.ts:8-35` | `getUserMedia` with 3-tier constraint fallback + mobile `<input capture>` fallback; polls `detectLandmarks` in `IMAGE` mode every **650 ms** (`GuidedCamera.tsx:316`), auto-captures after 3 stable frames (`front` only; `side` skips face detection). No `VIDEO` mode, no video-file scan, no multi-angle guided sweep |
| Planning, Simulate & AI | `packages/domain/src/planning/{levers,plan,simulate,progress}.ts`, `packages/ai/src/catalog.ts`, `apps/api/src/ai/{providers,prompts,allowlist,vault}.ts`, `apps/web/src/ai/{client,grounding}.ts`, `apps/web/src/pages/{FaceGPT,analysis/AI,analysis/Plan,analysis/Simulate,Guides,Progress}.tsx`, `apps/web/src/lib/routines.ts` | Deterministic `buildPlan` (9 everyday `AreaId`s, separates `adjustable`/`partly`/`fixed`), What-If `simulate` sliders, 6 default habits (`routines.ts`), EN/PL Beginner↔Pro glossary (`data/glossary.ts`). AI chat/vision depends on self-hosted `apps/api` + external/local LLM keys; offline mode on Vercel is currently limited to 3–4 static Q&A tabs + copy-prompt button (`FaceGPT.tsx:67-388`, `analysis/AI.tsx:61-417`) |

### 1.2 Git Evolution & PR #77 (`8f789d6`) Exact Findings

From `git log -n 25 --oneline` and `git show 8f789d6 -- packages/domain/src/metrics/`:
- **Engine progression**: `0.5.1` (deduped missing inputs) → `0.5.2` (input states & layer coverage) → `0.6.0` (penalize parity D2, basis & range bounds) → `0.7.0` (`smooth` curve) → `0.7.1` (fixed inverted side-view `anteriorDir`) → `0.8.0` (Holdaway H & Merrifield Z angles, convexity 160–176°) → **`0.9.0` (PR #77, commit `8f789d6`)**.
- **Exact diff in PR #77 (`8f789d6`)**:
  1. `packages/domain/src/metrics/front.ts:813-820`: `harmony.lipFullness` band changed from `[0.055, 0.085]` (`tolerance: 0.015`, `heuristic`) → **`[0.06, 0.175]` (`tolerance: 0.045`, `established`, Farkas 1994)**.
  2. `packages/domain/src/metrics/dimorphism.ts:244-249`: `dimorphism.lipFullness` changed from `male: [0.05, 0.078], female: [0.058, 0.09], tol: 0.012` → **`male: [0.06, 0.16], female: [0.075, 0.185], tol: 0.045`**.
  3. `apps/web/src/lib/detectionRefine.ts` + `detection.ts:1003-1088`: added Pass 2 crop-refine and Pass 3 mirror TTA in browser detection.
- **London Set benchmark before vs after PR #77** (from `ORIGINAL_REQUEST.md:29-31, 69`):
  - Before (`0.8.0`): `Pearson r = 0.214 · Spearman ρ = 0.203 (male: 0.291, female: 0.268)`
  - After (`0.9.0`): `Pearson r = 0.265 · Spearman ρ = 0.246 (male: 0.294 n=53, female: 0.308 n=49, overall n=102)`
- **Critical Harness Observation**:
  - `datasets/london` does **not** exist in this sandbox (`ls datasets/` → `No such file or directory`); it is gitignored and runs locally on the user's machine (`C:\Users\Rog Asus\Desktop\PSL-rating\datasets\london`).
  - `apps/web/e2e/datasets/london.exp.ts:194-206` calls `window.detector.detect(url)` in `apps/web/e2e/support/detector/detect.html:171-196`, which runs **single-pass** `state.instance.detect(canvas)` (`numFaces: 1`) and passes the raw mesh directly to `mapMeshToLandmarks` — **completely bypassing PR #77's Pass 2 crop-refine and Pass 3 mirror TTA!**

### 1.3 Direct Quantitative Evidence from `calibration-london.json` & Code Inspection

1. **Mean region scores across all 102 London Set adults** (`packages/domain/src/scoring/calibration-london.json:21-31`, computed by engine `0.7.0` per `docs/research/calibration-london.md:3`):
   - `symmetry: 99.61`, `nose: 95.68`, `chin: 84.73`, `eyes: 83.20`, `lips: 76.11` (pre-0.9.0), `jaw: 66.53`, `brows: 59.83`, **`midface: 30.30`**, **`cheekbones: 24.26`**.
2. **Human rating sex gap in London Set** (`docs/research/calibration-london.md:10, 22`; `calibration-london.json:32-45`):
   - Sex alone achieves CV `r = 0.42` (`RMSE 0.70` vs baseline `0.77`); predicted mean rating is `3.315` for females vs `2.757` for males (`sexOffset`: female `+0.154`, male `-0.142`).
3. **Zero `bySex` reference ranges on front harmony/angularity**:
   - `rg -n 'bySex' packages/domain/src/metrics/` returns **ONLY** `dimorphism.ts:39`, `side.ts:140` (`nasolabial`), and `side.ts:263` (`gonialAngle`). **0 of 29** `front.ts` metrics, **0 of 7** `angularity.ts` metrics, and **0 of 29** `extensions.ts` metrics have `bySex` bands!
4. **Exact metric/landmark defects observed in source**:
   - `harmony.midfaceRatio` (`front.ts:260, 271-274, 280-289`): computes `IPD / (pupilLine → subnasale)` against band `[0.95, 1.15]` (tol `0.12`). Even on the synthetic fixture (`packages/domain/testing/fixtures.ts:25,38`, verified by `packages/domain/tests/metrics.test.ts:92`), this yields `220 / 166 = 1.325`!
   - `angularity.malarProjection` (`angularity.ts:134`, `computations.ts:98-113`, `catalog.ts:478,489`): `malar` averages outer-cheek vertices `[93, 116]` / `[323, 345]`, scored against band `[0.012, 0.045]` (`tol: 0.018`).
   - `trichion` (`catalog.ts:25`): mapped to MediaPipe vertex `[10]` (upper forehead mesh boundary, below true hairline), feeding `thirds.upper`, `thirds.middle`, `thirds.lower`, `thirds.balance`, `faceHeightWidth`, `bizygomaticWidth`, `mandibleHeight`, `thirds.upperToMiddle`.
   - `symmetry.overall` (`front.ts:908-930`) & regional `symmetry.*` (`extensions.ts:46-58, 108-114`): computes `mean(|dl + dr| / 2 / width)` (horizontal midpoint offset ONLY; ignores Y/vertical asymmetry!) relative to `symmetryAxis` (`geometry/lines.ts:159-189`) fitted by TLS to those very midpoints, with `kind: "maximum", max: 0.012` (flat 100 score up to 1.2% of face width!).
   - `brow.medial` vs `brow.lateral` (`catalog.ts:72,84,118,129` vs `mesh3d.ts:88,94`): `brow.medial` maps to UPPER brow vertices `[107]`/`[336]` (MUCT measured `-9.6%` / `-9.8%` IPD upward offset in `docs/research/real-photo-evaluation.md:176-178`), whereas `brow.lateral` maps to LOWER brow tail `[46]`/`[276]`. Meanwhile `harmony.browEyeHeight` (`front.ts:637, 650-651`) documents `brow.lower margin → upper lid` yet reads `brow.medial` (upper margin)!
   - Contradictory/duplicate metrics in `harmony.front.balance`:
     - `harmony.chinShare` (`extensions.ts:374`, band `0.50–0.60`) directly contradicts `angularity.chinHeightShare` (`angularity.ts:185`, band `0.60–0.73`) for the **identical formula** `(stomion → menton) / (subnasale → menton)`!
     - Exact duplicates/reciprocals inside `harmony.front.balance`: `eyeSeparation` ≡ `interpupillaryFace`; `eyeWidth` ≡ `eyeWidthFace`; `eyeAspect` ≡ `palpebralHeight`; `mouthNoseWidth` = 1/`noseToMouthWidth`; `faceHeightWidth` = 1/`bizygomaticWidth`; `lowerThirdProportion` / `chinToPhiltrum` / `upperLipShare` / `chinShare` (4 transforms of the same 3 landmarks).
   - Stale calibration guard: `isCalibratedProfile` (`calibration-models.ts:19-32`) only hashes `profile`, NOT `ENGINE_VERSION` — so engine `0.7.0`'s `calibration-london.json` (with old `referenceScore.lips = 76.11`) is still silently applied to engine `0.9.0` scores!
   - Unused detector signals: `detectLandmarks` already returns `blendshapes` (`detection.ts:1096-1098`) and `pose` (`yaw/pitch/roll`, `detection.ts:1061-1062`), and `london.exp.ts:207` extracts `pose`, yet **neither expression blendshapes nor pose-compensation are used anywhere in quality gating or metric computation**.

### 1.4 Existing Unit Test & Determinism Constraints

- **Golden score regression locks**: `packages/domain/tests/score-golden{,-0.6.0,-0.7.0,-0.7.1,-0.8.0,-0.9.0}.test.ts` assert bit-for-bit fingerprints on 246 synthetic scenarios and assert `expect(ENGINE_VERSION).toBe("0.9.0")`; also `apps/web/tests/input-states.test.ts:523,778` and `apps/web/tests/coverage-summary.test.tsx:186` assert `ENGINE_VERSION === "0.9.0"`. **Protocol**: never regenerate past golden JSONs; any scoring/metric change bumps `ENGINE_VERSION` (e.g. `1.0.0`), skips affected scenarios in older golden tests with a dated comment, adds `golden/scores-1.0.0.json` + `score-golden-1.0.0.test.ts`, and updates the version assertions.
- **Calibration test lock**: `packages/domain/tests/calibration.test.ts:55` asserts `expect(m.cvR).toBeLessThan(0.7)` and checks `isCalibratedProfile(psl) === true`.
- **MediaPipe pin lock**: `apps/web/tests/dependency-pin.test.ts` strictly enforces `@mediapipe/tasks-vision === "0.10.35"` and zero references to `odml.pa.googleapis.com` across all 8 runtime/WASM files.
- **UI/Architecture locks**: `plain-language.test.tsx` (forbids `env`, `FACELAB_`, `base url`, `token`, `landmark id`, `expression language/syntax`, `formula` on default Settings/Library views), `index-html.test.ts`, `DEFAULT_LOCALE = "en"`, pure domain (`packages/domain` cannot import React/DOM/fetch), `PROJECT_GUIDELINES.md` §2 (deterministic geometry, visible provenance, no invented data, evidence-tagged bands, privacy by architecture).

---

## 2. Logic Chain

### 2.1 Why Overall London Set `r = 0.265` Is Lower Than Both Male (`0.294`) and Female (`0.308`)

1. **Variance dilution + Simpson's paradox from sex offset**: From Observation 1.3(2), human London Set ratings ($Y$) have a large female advantage ($\mu_{Y,F} - \mu_{Y,M} \approx +0.56$ on 1–7, giving sex-alone $r_s = 0.42$, so $r_s^2 \approx 17.6\%$ of $\text{Var}(Y)$ is between-sex). For pooled Pearson correlation across male ($M$) and female ($F$):
   $$r_{\text{pooled}} = \frac{p_M \text{Cov}_M(X,Y) + p_F \text{Cov}_F(X,Y) + p_M p_F (\mu_{X,F}-\mu_{X,M})(\mu_{Y,F}-\mu_{Y,M})}{\sqrt{\text{Var}(X)\,\text{Var}(Y)}}$$
   - Even if the engine assigns identical mean scores to men and women ($\mu_{X,F} = \mu_{X,M}$), the between-sex variance in $\text{Var}(Y)$ automatically shrinks an average within-sex $r \approx 0.301$ by $\sqrt{1 - 0.42^2} = 0.908\times \rightarrow \mathbf{0.273}$.
   - Because 0 of 65 front/angularity/extension metrics have `bySex` ranges (Obs 1.3(3)) and key front jaw/fWHR/brow bands lean male-typical, `engine_overall` still slightly favors male geometry ($\mu_{X,F} < \mu_{X,M}$), producing a **negative** cross-term $(\mu_{X,F}-\mu_{X,M})(\mu_{Y,F}-\mu_{Y,M}) < 0$ that pushes pooled $r$ further down to **`0.265`**.
   - **Direct proof from PR #77** (Obs 1.2): Recalibrating `lipFullness` lifted `male r` by only `+0.003` (`0.291 → 0.294`) and `female r` by `+0.040` (`0.268 → 0.308`), yet lifted **pooled `r` by `+0.051` (`0.214 → 0.265`)** — because previously, fuller female lips were severely penalized, driving a much larger negative $\mu_{X,F} - \mu_{X,M}$ Simpson's inversion!

### 2.2 Why Within-Sex Correlation Is Only ~`0.30` and Score Spread Is Compressed to `62–73`

1. **Massive signal destruction in 4 of 9 active front regions** (Obs 1.3(1), 1.3(4)):
   - `symmetry` (region weight `0.90` + pillar weight `0.60`) sits at mean **`99.61/100`** → contributes zero variance because it ignores vertical asymmetry and has a flat `<= 0.012` plateau.
   - `cheekbones` (weight `0.80`) sits at mean **`24.26/100`** → crushed near zero by `malarProjection`'s `[0.012, 0.045]` band vs real `[93,116]` vertex offsets (~`0.12–0.16`).
   - `midface` (weight `0.85`) sits at mean **`30.30/100`** → crushed by `midfaceRatio` dividing by `subnasale` (~`1.45`) against an upper-lip band (`[0.95, 1.15]`), plus `trichion = mesh[10]` truncating the forehead.
   - `brows` (weight `0.55`) sits at mean **`59.83/100`** → biased −6° to −10° by pairing upper medial brow `[107/336]` with lower lateral brow `[46/276]`.
   - `nose` (weight `0.70`) sits at mean **`95.68/100`** → near-saturated ceiling.
   - Together, **~55% of region weight is either pinned at a constant ceiling (`96–100`) or crushed near a constant floor (`24–30`)**, which both collapses `engine_overall` into a narrow `62–73` band (`calibration-london.md:32`) and drowns out genuine variation in eyes, lips, and lower face.
2. **Adiposity inversion in `jaw`**: In `calibration-london.json:11`, `regionWeights.jaw = -0.0207` (negative!). On 2D frontal images, fuller cheeks/buccal adiposity push MediaPipe silhouette landmarks (`172/132`, `397/361`) outward, *increasing* `bigonialWidth` and `jawTaper` scores while human raters penalize facial adiposity (Coetzee et al. 2009).
3. **Unrated observable cues**: London Set evaluates 0 of 32 observable features (`skin.*`, `underEye.*`, `jaw.definition`, `hair.*`). Literature (Rhodes 2006; Fink, Grammer & Matts 2006; Russell 2009; Coetzee et al. 2009) shows that **skin homogeneity/clarity, facial luminance/chromatic contrast, facial adiposity contour, true 2D bilateral symmetry, and sex-specific geometric averageness (prototype proximity)** account for a substantial fraction of human attractiveness variance beyond isolated univariate ratios.
4. **Harness/calibration drift**: `eval:london` doesn't even run PR #77's crop-refine + mirror TTA (Obs 1.2), and `LONDON_MODEL` in production is still fitted on engine `0.7.0` despite `0.9.0` changing `lips` scores (Obs 1.3(4)).

### 2.3 Why Current 3D, Camera, and AI Experiences Feel Fragmented / Limited

1. **3D Viewer**: `FaceMesh3D.tsx:228-284` executes ~880 per-triangle Canvas2D `save()/clip()/transform()/drawImage()/restore()` passes on every pointer drag frame (CPU-bound, affine UV distortion on steep yaw, no symmetry heatmap or 3D metric geometry callouts, locked to front view only in `FaceStage.tsx:112`).
2. **Camera & Video**: `GuidedCamera.tsx:316` runs `IMAGE`-mode 3-pass `detectLandmarks` on a `650 ms` timer (~1.5 FPS), discards all intermediate frames (no multi-frame landmark averaging), ignores `blendshapes` (can capture mid-blink/smile), skips side-profile guidance, and has zero uploaded-video frame extraction.
3. **AI Assistants**: On Vercel (`facelab-alpha.vercel.app`), `apps/api` is not deployed and paid LLM APIs violate the strict **$0 cost constraint** (`ORIGINAL_REQUEST.md:64`). Thus `/facegpt` and `/analysis/:id/ai` both show an "AI is off" banner + 3–4 static tabs (`FaceGPT.tsx:740-779`), leaving beginners without interactive metric interpretation or whole-appearance looksmaxing coaching (skincare, hair/beard matched to face shape, posture/physique, wardrobe/color season, routines).

---

## 3. Caveats

1. **No local London Set in sandbox**: `datasets/london` is absent here, so expected correlation gains for Engine `1.0.0` are analytically derived from the exact `calibration-london.json` diagnostics, `fixtures.ts` arithmetic, MUCT error tables (`real-photo-evaluation.md`), and published anthropometry (Farkas 1994, Rhodes 2006, Coetzee 2009, Fink 2006, Russell 2009) — **they MUST be verified on the user's machine with `pnpm eval:london` before claiming new `r` numbers**.
2. **Ceiling of pure 2D frontal ratings**: On 102 faces rated by 2,513 raters, even inter-rater reliability and unmeasured confounders (age correlates `r = -0.38` per `calibration-london.md:31`, hair styling, gaze intensity, lighting) cap purely geometric 2D models; realistic honest targets on London Set without overfitting are within-sex uncalibrated `r ≈ 0.42–0.52` (up from `0.29–0.31`) and cross-validated calibrated `r ≈ 0.58–0.68` (up from `0.53`).
3. **MediaPipe 3D depth (`z`) limitation**: Per `docs/research/3d-face.md`, monocular MediaPipe `z` carries a strong mean-face prior and no millimeter scale — raw `z` must NOT be used as clinical bone-projection scores; use 3D `z` only for visualization, 3D overlays, and small-angle pose de-rotation (validated against `pose-calibration.exp.ts`).
4. **Licensing & medical boundaries**: Do NOT train or tune on non-commercial datasets (`SCUT-FBP5500`, `MEBeauty`, unresolved `MUCT`, `FLAME` NC). All AI coaching recommendations must stay strictly non-medical (everyday skincare, grooming, style, posture, fitness habits; zero surgery/injectables/prescription claims) and preserve `PROJECT_GUIDELINES.md` §2 rules.

---

## 4. Conclusion & Concrete Engineering Blueprint

### 4.1 Principled Engine `1.0.0` & London Calibration Upgrades (Zero Overfitting, Zero Cheating)

**Phase A — Fix Verified Geometric & Calibration Defects (`ENGINE_VERSION = "1.0.0"`):**
1. **`harmony.midfaceRatio` (`packages/domain/src/metrics/front.ts:253-300`)**: Switch inferior landmark from `subnasale` to `labrale.superius` (`IPD / verticalExtent(pupilMid, labrale.superius)`), matching clinical/community MFR definition where `0.95–1.08` (tol `0.10`) is anatomically centered (vs `1.45` with `subnasale`). Update `metrics.test.ts:92` and add `scores-1.0.0.json` golden record.
2. **True 2D Mirrored Bilateral Symmetry (`front.ts:878-942`, `extensions.ts:46-117`)**:
   - Compute full 2D mirror error: `distance(pl, mirrorPoint(pr, axis)) / bizygomaticWidth` (captures BOTH horizontal AND vertical height asymmetry; `mirrorPoint` already exists in `geometry/lines.ts:149`!).
   - Replace the flat `kind: "maximum", max: 0.012` plateau with a continuous zero-targeted decay (`kind: "target", target: 0, tolerance: 0.022`, `bySex` not needed) so real human asymmetry (`0.008–0.045`) spans ~`35–95/100` instead of pinning everyone at `99.6/100`.
3. **Fix `brow.medial` / `brow.lateral` & `browEyeHeight` (`landmarks/catalog.ts:72,84,118,129`, `front.ts:630-656`)**:
   - Map `brow.medial.r` to `[107, 55]` (midline of medial brow), `brow.medial.l` to `[336, 285]`, `brow.lateral.r` to `[46, 70]`, `brow.lateral.l` to `[276, 300]` — eliminating the ~8° downward tilt artifact.
   - Add `brow.lower` or use vertices `[55, 65]` / `[285, 295]` (or adjust `browEyeHeight` band to the actual centerline-to-upper-lid ratio) so `browEyeHeight` matches its formula description.
4. **Fix `cheekbones` (`angularity.malarProjection`) & Add Cheek-to-Jaw Adiposity Metric (`angularity.ts:117-150`, `computations.ts:98-113`)**:
   - Replace `malar = [93, 116]` / `[323, 345]` (outer cheek silhouette) with true anterior malar prominence vertices or replace `malarProjection`'s broken `[0.012, 0.045]` band with **Cheek-to-Lower-Jaw Taper (`bizygomaticWidth / jaw.mid width`)** — Farkas/Coetzee et al. (2009) established facial adiposity & zygomatic prominence proxy (`male: 1.48–1.72, female: 1.54–1.80, tol: 0.12`), solving both the `24.26/100` cheekbones floor AND the negative jaw-adiposity Ridge weight!
5. **Trichion-Independent Morphological Facial Index (`front.ts`) + Detected-Trichion Reliability Discount (`detection.ts:822`)**:
   - Add `harmony.morphologicalFaceIndex`: `verticalExtent(nasion, menton) / bizygomaticWidth` (Farkas 1994 established norm: `male: [0.84, 0.94]`, `female: [0.80, 0.90]`, `tol: 0.055`, `evidence: "established"`). Zero dependence on unreliable hairline vertex `10`!
   - Lower detected `trichion` confidence from `0.7` to `0.35` (while manual `trichion` stays `1.0`) so `reliabilityWeighting` naturally down-weights MediaPipe's truncated vertex `10` in thirds/FHW until manually refined.
6. **Evidence-Backed `bySex` Bands on Front Harmony & Angularity (`front.ts`, `angularity.ts`)**:
   - Add Farkas (1994) / clinical `bySex` overrides to: `harmony.bigonialWidth` (`M: 0.78–0.90`, `F: 0.72–0.83`), `angularity.jawTaper` (`M: 0.10–0.22`, `F: 0.17–0.28`), `angularity.jawSlope` (`M: 16–28°`, `F: 22–35°`), `harmony.fwhr` (`M: 1.82–2.08`, `F: 1.72–1.96`), `harmony.eyeAspect` (`M: 0.27–0.36`, `F: 0.32–0.43`), `harmony.browEyeHeight` (`M: 0.75–1.35`, `F: 1.05–1.75`), `harmony.mouthFaceWidth` (`M: 0.35–0.42`, `F: 0.34–0.41`).
   - Eliminates unisex male bias and removes the negative Simpson's cross-term on pooled London Set!
7. **Fix Contradictory & Duplicate Front Metrics (`extensions.ts:374`, `profiles.ts`)**:
   - Reconcile `harmony.chinShare` (`0.50–0.60` → `0.60–0.73` matching `angularity.chinHeightShare` and canonical `2/3` lower third!).
   - Deduplicate `harmony.front.balance` pillar weights in `BUILT_IN_PROFILES` (give `0` weight in `psl.metricWeights` to exact duplicate extension IDs `interpupillaryFace`, `eyeWidthFace`, `palpebralHeight`, `noseToMouthWidth`, `chinShare`, `upperLipShare` — keeping them visible as informational ratios without double-counting noise!).
8. **Score Spread & Aggregation Relief**:
   - In `psl` profile (`version: 3`), shift `SMOOTH_EDGE_SCORE` (or `sigmaScale: 0.85`) and consider **geometric mean** (`aggregation: "geometric"`) or steeper smooth falloff so real faces spread across a realistic `35–88/100` (PSL ~`4.2–8.5`) instead of collapsing into `62–73`.

**Phase B — Deterministic Visual & Prototype Cues (Zero Paid AI, Non-Overfitting):**
1. **Deterministic ROI Skin & Contrast Module (`packages/domain/src/analysis/visualCues.ts` + `apps/web/src/lib/visualCues.ts`)**:
   - Sample CIE Lab (`L*, a*, b*`) pixels inside canonical MediaPipe mesh polygons: left/right cheeks, forehead, chin, infraorbital crescents, lips, brows, sclera.
   - Illumination-detrend `L*` with a 2D linear plane fit across facial skin (removes side-lighting gradients!).
   - Compute 5 pure, deterministic cues (clearly tagged `provenance: "measured"` with lighting-caveat reliability):
     - `visual.skinUniformity` (1 − normalized Lab patch dispersion across cheeks/forehead — Fink, Grammer & Matts 2006)
     - `visual.skinClarity` (low high-frequency redness/blemish outlier pixel share in cheek/forehead ROIs)
     - `visual.underEyeContrast` (`ΔL*` between infraorbital crescent and adjacent cheek)
     - `visual.facialContrast` (eye/brow-to-skin luminance contrast + lip-to-skin `$a^*$` redness contrast — Russell 2003, 2009, sex-differentiated!)
     - `visual.undertone` (Warm / Cool / Neutral + Low / Medium / High contrast — feeds the Wardrobe/Color-Season Coach!)
2. **Canonical Anthropometric Prototype Proximity (`harmony.prototypeProximity`)**:
   - Compute RMS standardized deviation across the 10 orthogonal core ratios (MFI, fWHR, ICD:EW, IPD:FW, MFR, L3, NW:FW, MW:FW, BG:BZ, CT) against sex-specific Farkas 1994 means — directly operationalizing facial averageness (Rhodes 2006) with zero London-Set parameter fitting.
3. **3D Small-Angle Pose Compensation (`packages/domain/src/landmarks/poseNormalize.ts`)**:
   - When MediaPipe provides `pose` with `4° < |yaw| <= 20°` or `4° < |pitch| <= 15°` and 468 3D mesh, optionally apply inverse rotation $R^{-1}$ to the centered 3D mesh before re-projecting front landmarks (gated behind benchmark validation on `pose-calibration.exp.ts`!).
4. **London Harness & Calibration Pipeline Upgrades**:
   - Update `apps/web/e2e/support/detector/detect.html` & `london.exp.ts` to run the **exact same Pass 2 crop-refine + Pass 3 mirror TTA** as `apps/web/src/lib/detection.ts` (parity!).
   - Print in `london.exp.ts` `summary.md`: overall `r`/`ρ`, `male r` + mean/SD, `female r` + mean/SD, **calibrated `LONDON_MODEL` correlation**, and **top/bottom 10 single-metric correlations** (so regressions or broken bands are caught immediately!).
   - Add `engineVersion: string` to `CalibrationModel` (`packages/domain/src/scoring/calibration.ts`) and check `model.engineVersion === ENGINE_VERSION` inside `isCalibratedProfile` (`calibration-models.ts`).
   - Refit `calibration-london.json` with `services/ml/fit_calibration.py` on Engine `1.0.0` `features.csv` (upgrading `fit_calibration.py` to output **sex-specific CV `r`** alongside pooled CV `r`, and evaluate sex-interaction terms if sample size supports them).

---

### 4.2 Interactive 3D Face Analysis Studio & Live Camera / Video Scan Architecture

#### (A) Next-Gen Interactive 3D Face Studio (`FaceMesh3D` v2)
- **Renderer Upgrade (0 KB npm cost, 60–120 FPS on mobile)**:
  - Build a lightweight **native WebGL2 renderer** (`apps/web/src/components/results/mesh3dWebgl.ts`, ~180 LOC, zero external dependency like Three.js to keep bundle tiny and avoid dependency bloat!) with perspective-correct UV mapping, per-vertex normal Phong/hemisphere studio lighting, smooth per-vertex color interpolation, and automatic fallback to existing Canvas2D (`FaceMesh3D.tsx`) when WebGL2 is unavailable (including SSR/jsdom tests!).
  - Replace dynamic Delaunay (`triangulateMesh2d`) with **canonical MediaPipe 468-vertex triangle topology** (exported static constant `CANONICAL_FACE_TRIANGLES` in `packages/domain/src/geometry/mesh3dTopology.ts`, derived from MediaPipe's standard 896-triangle mesh — eliminates mouth/nostril bridging artifacts and saves triangulation CPU time!).
- **Interactive 3D Analysis Modes (directly inside `FaceMesh3D`)**:
  1. **Surface Modes**: `Textured 3D` (own face UV), `Studio Clay` (shaded sculpt to inspect bone/contour shape without skin distractions), `Symmetry Heatmap` (vertex-colored green→amber→red by 2D/3D mirrored bilateral deviation of each left/right mesh vertex pair!), and `Cyber Wireframe`.
  2. **3D Metric & Plane Overlays**:
     - Sync directly with clicked metric in Results/Overview: draw 3D glowing arcs/segments/planes on the rotating head (Horizontal Thirds translucent planes, Vertical Fifths slices, Facial Midline plane, Jawline/Gonial contour arc, Canthal Tilt vector, Bizygomatic vs Bigonial bars, Golden Ratio proportion mask toggle!).
     - Floating 3D value callout chips anchored to projected landmark coordinates (depth-faded when occluded behind the head).
  3. **Multi-Angle Inspection & Compare**:
     - Smooth spring-damped camera presets: `Front (0°)`, `3/4 Left (-38°)`, `3/4 Right (+38°)`, `Left Profile (-78°)`, `Right Profile (+78°)`, `Auto-Orbit Turntable`, plus **Before/After 3D Synced Orbit** on `/compare`!
     - Keep explicit transparency badge: *"3D mesh depth is reconstructed from your scan; metric scores use verified 2D/multi-angle geometry."*
  4. **Zero-Cost 9:16 Video Clip Export**: `canvas.captureStream(30)` + `MediaRecorder` (`video/webm`) for smooth 4-second 3D turntable share clips on-device ($0 server cost).

#### (B) Real-Time Camera & Uploaded Video Scan (`VIDEO` Mode + Multi-Frame Stabilization)
- **Dedicated MediaPipe `VIDEO` Runner (`apps/web/src/lib/videoDetection.ts`)**:
  - Separate cached `FaceLandmarker` with `runningMode: "VIDEO"`, `numFaces: 2`, `outputFaceBlendshapes: true`, `outputFacialTransformationMatrixes: true`, `delegate: "GPU"` (with automatic `"CPU"` fallback) using `detectForVideo(video, performance.now())` at **15–30 FPS** inside `requestAnimationFrame` — eliminates the choppy 650 ms `IMAGE`-mode polling in `GuidedCamera.tsx:316`!
  - Final high-accuracy landmark extraction on captured frames still runs deterministic `"CPU"` delegate (or averages stabilized frames) to preserve cross-device determinism (`detection.ts:29-34`).
- **Live Camera Guided 3D Scan (`GuidedScanModal.tsx`)**:
  - **Real-Time HUD Overlay Canvas** drawn over `<video>`: live glowing face mesh oval, **3D Yaw/Pitch/Roll Bubble Level**, **Lighting Balance Meter** (left vs right cheek luma delta), **Camera Distance Warning** (alerts if face area > 45% = close-up selfie nose distortion!), and **Expression Neutrality Check** using `blendshapes` (`mouthSmile < 0.25`, `eyeBlink < 0.35`, `jawOpen < 0.15`, `browInnerUp < 0.35`).
  - **Apple FaceID-Style Guided Multi-Angle Ring** (10–15 seconds, user can stop after Front or complete full 3D sweep):
    1. **Step 1 — Front (0°)**: holds steady for ~1 second → captures **8 sharp neutral frames** → `stabilizeLandmarkFrames()` (`packages/domain/src/landmarks/stabilize.ts`) aligns all 8 frames via similarity transform (IPD scale + eye-line roll + centroid), computes **coordinate-wise trimmed median landmarks + averaged 468 3D mesh**, selects the single sharpest frame as the stored photo, and records `stabilityScore` (reducing single-frame MediaPipe jitter ~2.5–3×!).
    2. **Step 2 — 3/4 Turn (`±35°`, optional/recommended)**: ring segment lights up as user turns head to `30°–45°` yaw → auto-captures sharpest `threeQuarter` frame!
    3. **Step 3 — Side Profile (`±80°–90°`, optional/recommended)**: once yaw crosses `55°` (or live silhouette guide aligns), 1.5-second audio/visual countdown auto-captures sharp `side` profile!
- **Uploaded Video Scan Mode (`.mp4`, `.webm`, `.mov` in `/new`)**:
  - 100% client-side in browser (`apps/web/src/lib/videoScanner.ts`): loads local video into hidden `<video>` element (zero upload!), steps through **24–36 evenly spaced timestamps** (capped at ≤ 30 s video or smart sampling), runs `VIDEO` landmarker + `pixelStats` + `blendshapes` neutrality score on each frame.
  - Automatically ranks and extracts:
    - **Best Front Frame** + top-5 neighboring frontal frames averaged via `stabilizeLandmarkFrames()`!
    - **Best 3/4 Frame** (closest to `|yaw| ≈ 35°`, highest sharpness & neutrality).
    - **Best Side Profile Frame** (highest `|yaw|` where face/silhouette is sharp and well-lit, or user-scrubbable timeline picker showing live sharpness & yaw markers!).
  - Stages all extracted views directly into `NewAnalysis` with instant preview thumbnails so the user can approve or swap any frame in 1 click.

---

### 4.3 Zero-Cost Dual AI Assistant Architecture (Strict $0 Mandatory Cost)

**3-Tier Zero-Cost Execution Stack (Operator Cost = $0.00/mo):**
- **Tier 0 — Always-On Client-Side Intelligent Engine ($0, 0 KB model download, 0 network requests, works offline on EVERY phone/desktop, EN & PL)**: Combines deterministic pixel/geometry computer vision + structured looksmaxing knowledge graph + natural-language intent/entity NLU + sensitivity simulation (`simulate()`). **This is the default out-of-the-box experience — NO "AI is off" dead-end ever!**
- **Tier 1 — Optional In-Browser Local LLM ($0, WebGPU / Chrome Built-in AI)**: Detect `window.ai` / `LanguageModel` (Chrome built-in Gemini Nano) or opt-in WebGPU small model (`@mlc-ai/web-llm`, lazy-loaded only if user clicks "Enable Local Browser AI" on WebGPU-capable hardware) to paraphrase/expand Tier 0 grounded facts into freer prose.
- **Tier 2 — Optional Free-Tier BYOK / Local Ollama ($0 for FaceLab)**: Add one-click presets in `packages/ai/src/catalog.ts` & `apps/api/src/ai/allowlist.ts` for **Google Gemini Free Tier** (`generativelanguage.googleapis.com/v1beta/openai`), **Groq Free Tier** (`api.groq.com/openai/v1`), **OpenRouter `:free` models** (`openrouter.ai/api/v1`), and **Local Ollama**. Allow direct browser-to-provider BYOK (key in `sessionStorage` or encrypted local opt-in when `apps/api` is absent on Vercel) with explicit privacy badge, while preserving the server vault when `apps/api` is running.

#### Assistant A: AI Analysis Assistant (Engine-Integrated Interpreter & Augmentor)
- **Module**: `packages/domain/src/assistant/analysisAssistant.ts` (pure, deterministic, bilingual EN/PL) + `apps/web/src/lib/visualCues.ts` (canvas ROI skin/contrast/undertone sampler).
- **Capabilities (100% functional in Tier 0, zero API key)**:
  1. **Automated Visual & Geometric Diagnostics Card**:
     - **Face Shape Classification** (`Oval`, `Square`, `Diamond`, `Heart`, `Oblong`, `Round`) derived from `faceHeightWidth`, `bigonialRatio`, `jawTaper`, `jawContourAngle`, and upper-face width ratio.
     - **Skin & Eye-Area Pixel Audit**: Skin Uniformity, Redness/Clarity, Under-Eye Shadow Contrast, Facial Contrast level, and detected Undertone — with explicit lighting-quality confidence badge.
     - **Capture & Expression Audit**: Blendshape check (warns if smiling/blinking/tilted skewed specific metrics!) + pose/resolution reliability score.
  2. **Halo / Failo & Sensitivity Breakdown**:
     - Automatically runs marginal `simulate()` sensitivity for every evaluated metric:
       - **Top 3 Strengths ("Halos")**: highest-scoring high-weight traits with plain-language Beginner vs Pro explanation.
       - **Top 3 Highest-ROI Addressable Levers**: exact projected delta (e.g., `+0.32 PSL` from brow symmetry + posture/jaw definition + skin clarity), with 1-click **"Simulate This"** and **"Add to Habits"** buttons.
       - **Fixed Skeletal Context**: honest explanation of bone/cartilage traits (never promising impossible changes).
  3. **Interactive Grounded Chat (Zero-Key Conversational NLU)**:
     - Accepts free-form EN & PL questions (plus smart quick-chip prompts) and routes across 12 rich deterministic handlers: *score breakdown*, *why is metric X low/high?*, *face shape & best angles*, *strengths vs weaknesses*, *symmetry analysis*, *what-if simulation ("what if I improve jaw/brows/skin?")*, *photo quality & retake coaching*, *what side profile unlocks*, *sex reference comparison*, *progress delta vs previous scan*, *glossary term lookup* (pulling directly from `data/glossary.ts`), and *export/copy grounded prompt*.

#### Assistant B: Whole-Appearance AI Coach ("Glow-Up Coach")
- **Module**: `packages/domain/src/assistant/appearanceCoach.ts` (pure, deterministic, bilingual EN/PL) + `apps/web/src/store/coachProfile.ts` (localStorage/IndexedDB + optional Supabase sync).
- **60-Second Personalized Appearance Profile**: Captures non-facial inputs FaceLab cannot see from a headshot: sex/style preference, age band (18+), skin type (`oily/dry/combo/sensitive/normal`) + skin concerns (`acne/redness/dark-circles/texture/dullness`), hair type (`straight/wavy/curly/coily/thinning`) + desired length, facial hair density, current physique/posture goal (`lean-down/recomp/muscle/posture`), clothing style vibe (`minimal/smart-casual/streetwear/classic`), budget (`budget/standard`).
- **7 Whole-Appearance Coaching Pillars (Auto-Personalized from FaceLab Analysis + Profile)**:
  1. **Skincare & Under-Eye Lab**: AM/PM step-by-step routine by skin type + detected ROI skin cues (cleanser, 1–2 evidence-backed OTC actives, moisturizer, SPF 50, dark-circle/de-puffing protocol, patch-test & dermatologist referral cues for severe acne/scarring).
  2. **Hair, Hairline & Beard Blueprint**: Directly matched to detected **Face Shape** + `thirds.upper` (forehead balance) + `bigonialRatio` / `jawTaper` (jaw framing) + hair type → specific haircut geometries (e.g., volume/width zones to add or trim), beard/stubble neckline geometry, and brow shaping matched to `browTilt`/`browEyeHeight`.
  3. **Eye-Area & Grooming**: brow symmetry/density maintenance, lash/lid de-puffing, lip care, oral hygiene & smile aesthetics, glasses frame shapes matched to face shape + `bizygomaticWidth`.
  4. **Physique, Neck & Posture Protocol**: neck posture/chin-tuck & upper-back mobility (directly tied to `cervicomentalAngle` & forward head posture), shoulder/back V-taper + safe neck-training basics, sustainable body-fat & sodium/potassium/hydration guidance for facial definition.
  5. **Wardrobe & Color-Season Matcher**: Uses sampled **skin undertone (Warm/Cool/Neutral) + contrast level (Low/Medium/High)** to output personalized **Best Colors (exact hex swatches)**, **Neutrals**, **Colors to Avoid**, plus neckline/collar shapes (V-neck vs crew vs structured collar) matched to face shape and jaw taper!
  6. **Sleep, Recovery & Nutrition Habits**: 7.5–9h sleep hygiene, morning facial de-bloating protocol, hydration targets, protein & micronutrient basics.
  7. **Progressive 30/90-Day Glow-Up Roadmap + 1-Click Routine Sync**: Beginner-friendly phased checklist that pushes selected actions directly into `useRoutineStore` (`apps/web/src/lib/routines.ts`) and schedules standardized 14-day photo check-ins in `/progress` + `/compare`.
- **Unified UX Consolidation**: Replace the fragmented `/facegpt` vs `/analysis/:id/ai` confusion with a single, clean **AI Studio** (accessible from main nav AND contextually from any analysis) featuring a clean 2-tab switcher: **Analysis Assistant** (face metrics, visual cues, Halo/Failo, metric Q&A) and **Glow-Up Coach** (7 whole-appearance pillars, personalized blueprint, interactive coach chat, 1-click habit sync).

---

## 5. Verification Method

1. **Verify All Observed Source Citations**:
   - Inspect `packages/domain/src/scoring/calibration-london.json:21-48` (`cheekbones: 24.26`, `midface: 30.30`, `symmetry: 99.61`, `jaw: -0.0207`, `sexOffset`, `cvR: 0.534`).
   - Inspect `packages/domain/src/metrics/front.ts:253-289, 630-656, 878-942`, `angularity.ts:117-150`, `extensions.ts:46-117, 357-377`, `landmarks/catalog.ts:25, 72, 84, 118, 129, 478, 489`.
   - Inspect `apps/web/e2e/support/detector/detect.html:171-196` and `apps/web/e2e/datasets/london.exp.ts:194-207` confirming Pass 2/3 refinement is absent from `eval:london`.
   - Inspect `packages/domain/src/scoring/calibration-models.ts:19-32` confirming `isCalibratedProfile` ignores `ENGINE_VERSION`.
   - Inspect `apps/web/src/components/analysis/GuidedCamera.tsx:316` and `apps/web/src/lib/detection.ts:553` confirming `runningMode: "IMAGE"` polling and no `VIDEO` mode.
2. **After Engine `1.0.0` Implementation**:
   - Run full workspace verification:
     ```bash
     pnpm lint && pnpm format:check && pnpm typecheck && pnpm test && pnpm build
     ```
   - Verify all golden tests pass with `scores-1.0.0.json` added and prior golden files untouched.
   - Run on user's machine with London Set:
     ```bash
     pnpm eval:london
     python services/ml/fit_calibration.py apps/web/e2e/.artifacts/london/features.csv packages/domain/src/scoring/calibration-london.json
     ```
   - **Success / Invalidation Criteria**:
     - `cheekbones` and `midface` mean scores rise from `24/30` into realistic `60–80` range; `symmetry` mean drops from saturated `99.6` into informative `65–85` with real SD > 8; `brows` tilt bias disappears.
     - Male and female `engine_overall` means align cleanly, eliminating Simpson's paradox; within-sex `r` increases meaningfully above `0.294 / 0.308` without fitting any metric bands to London Set labels!
     - `pnpm test` passes `dependency-pin.test.ts`, `plain-language.test.tsx`, `calibration.test.ts`, `invariance.test.ts`, `face-mesh-3d.test.tsx`, `guided-camera.test.tsx`, and new unit tests for `visualCues`, `stabilize`, `analysisAssistant`, and `appearanceCoach`.
     - Zero third-party network calls in Tier 0 (`e2e/synthetic/third-party.e2e.ts`).
