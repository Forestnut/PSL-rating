# BRIEFING — 2026-12-13T14:56:00Z

## Mission
Conduct a deep, file-and-line-level technical investigation of FaceLab's face analysis engine, MediaPipe integration, London Set calibration (`eval:london`), interactive 3D/camera/video scan architecture, and zero-cost dual AI assistant design.

## 🔒 My Identity
- Archetype: Explorer (Survey Explorer 2)
- Roles: investigation, synthesis
- Working directory: `/home/antigravity/Forestnut/PSL-rating`
- State folder: `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/teamwork_preview_explorer_survey_2`
- Original parent: `a449742af3c5236f04003d040ff728e2`
- Milestone: Survey & Architecture Investigation

## 🔒 Key Constraints
- Read-only investigation — do NOT implement
- Write ONLY to own state folder
- Strict $0 mandatory cost constraint for AI assistants & platform architecture
- Principled, scientifically grounded engine & calibration upgrades (no cheating, no overfitting to London Set)
- Maintain `progress.md` with `Last visited: [timestamp]` on state changes

## Current Parent
- Conversation ID: `a449742af3c5236f04003d040ff728e2`
- Updated: 2026-12-13T14:56:00Z

## Investigation State
- **Explored paths**: `ORIGINAL_REQUEST.md`, `PROJECT_GUIDELINES.md`, `packages/domain/src/{analysis,metrics,landmarks,scoring,features,geometry,planning}/*`, `packages/domain/tests/*`, `packages/ai/src/catalog.ts`, `apps/api/src/ai/*`, `apps/web/src/lib/{detection,detectionRefine,detectionQuality,guidedCapture,photoCheck,viewClassify,routines,i18n}.ts`, `apps/web/src/components/{results/FaceMesh3D,results/FaceStage,results/ScoreCards,analysis/GuidedCamera}.tsx`, `apps/web/src/pages/{NewAnalysis,FaceGPT,Guides,Progress,analysis/Overview,analysis/Results,analysis/AI,analysis/Plan,analysis/Simulate,settings/AiSettings}.tsx`, `apps/web/e2e/datasets/{london.exp.ts,london.ts,evaluation.ts,muct.exp.ts}`, `apps/web/e2e/support/detector/detect.html`, `services/ml/fit_calibration.py`, `docs/research/{calibration-london,3d-face,landmark-improvement,sex-detection,stage1-report,real-photo-evaluation,pose-calibration}.md`, `docs/{plan-v2,commercial-architecture}.md`, `git log` & `git show 8f789d6` (PR #77).
- **Key findings**:
  1. Diagnosed exact mathematical cause of London Set `r=0.265 < male 0.294 & female 0.308` (Simpson's paradox from zero front `bySex` bands against `r=0.42` human sex gap) + 5 broken front metrics (`cheekbones 24.26`, `midface 30.30` due to `subnasale` vs `labrale.superius` + `trichion=mesh[10]`, `symmetry 99.61` flat plateau & missing Y-asymmetry, `browTilt/browEyeHeight` upper/lower brow vertex mismatch, contradictory `chinShare` vs `chinHeightShare`).
  2. Found `eval:london` (`detect.html`) bypasses PR #77's 2-pass crop-refine + mirror TTA, and `calibration-london.json` is stale from engine `0.7.0` (`isCalibratedProfile` doesn't check `ENGINE_VERSION`).
  3. Designed Engine `1.0.0`, WebGL2 3D Analysis Studio + `VIDEO`-mode multi-angle/video scan with blendshape expression guard & multi-frame landmark stabilization, and 3-tier $0 Dual AI Assistants (Analysis Assistant + Whole-Appearance Glow-Up Coach).
- **Unexplored areas**: Local London Set CSV (`datasets/london` is local-only on user's machine, absent in sandbox).

## Key Decisions Made
- Completed full read-only audit and synthesized actionable report in `handoff.md`.

## Artifact Index
- `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/teamwork_preview_explorer_survey_2/DISPATCH.md` — Dispatch log
- `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/teamwork_preview_explorer_survey_2/progress.md` — Liveness heartbeat
- `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/teamwork_preview_explorer_survey_2/handoff.md` — Complete 5-component investigation & architecture report
