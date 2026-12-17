# BRIEFING — 2026-12-13T14:48:30Z

## Mission
Orchestrate the complete, production-grade transformation of FaceLab (`Forestnut/PSL-rating`) covering London engine calibration, idempotent/automated Supabase migrations, modern mobile-first UI/UX + public landing page surpassing FaceIQ Labs, RBAC/Admin/Production-vs-Local modes, full looksmaxing social platform with shareable links, 3D + camera/video face analysis + zero-cost AI assistants, and full CI/E2E verification.

## 🔒 My Identity
- Archetype: teamwork_preview_orchestrator (Project Orchestrator)
- Roles: orchestrator, user_liaison, human_reporter, successor
- Level: Top-level Project Orchestrator
- Parent: Sentinel (`acc3544113f7369f1b7511fc9da43151`)
- Scope: Entire FaceLab (`PSL-rating`) transformation project
- Working directory: `/home/antigravity/Forestnut/PSL-rating`
- State folder: `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/orchestrator_1`
- Original parent: Sentinel
- Original parent conversation ID: `acc3544113f7369f1b7511fc9da43151`

## 🔒 My Workflow
- **Pattern**: Project Pattern (Dual Track: Implementation Track + E2E Testing Track)
- **Scope document**: `/home/antigravity/Forestnut/PSL-rating/PROJECT.md` (to be created after Step 0 Survey; note: check whether PROJECT.md should be untracked or removed before git push/kept clean, wait — keep repo clean of stray agent docs if needed or track per repo hygiene; verify during survey)
- **Counts**: Survey = 3 Explorers; Iteration Loop = 3 Explorers, 1 Worker, 2 Reviewers, 2 Challengers, 1 Forensic Auditor (non-skippable).
0. **Survey**: Spawn 3 Explorers in parallel to map frontend/UX/competitor, face-engine/3D/camera/AI, and backend/Supabase/RBAC/social/CI-CD. Merge into `PROJECT.md § Feature Inventory`.
1. **Assess**: Scope is multi-module and large → 2A (Decompose & Delegate).
2. **Decompose & Delegate**:
   - Define 3–7 clean milestones at module boundaries with explicit interface contracts and exclusive file ownership in `PROJECT.md`.
   - Spawn Implementation Track sub-orchestrators (respecting dependencies) + parallel E2E Testing Track Orchestrator (publishes `TEST_INFRA.md` and `TEST_READY.md`).
   - Final Milestone: Phase 1 (Tiers 1–4 E2E pass) → Phase 2 (Tier 5 adversarial hardening).
3. **On failure** (in this order): Retry → Replace → Skip (never skip Auditor) → Redistribute → Redesign (Project Orchestrator cannot escalate).
4. **Succession**: Self-succeed at 20 spawns (once non-sub-orchestrator subagents complete); pass parent ID `acc3544113f7369f1b7511fc9da43151`.
- **Work items**:
  1. Step 0 Survey (3 parallel Explorers) [done]
  2. Architecture & Milestone Decomposition (`PROJECT.md`) [done]
  3. Implementation Track Milestones (M1 -> M2+M3 -> M4+M5+M6) [in-progress]
  4. E2E Testing Track (`TEST_INFRA.md` → `TEST_READY.md`) [in-progress]
  5. Final Milestone (Phase 1 Tiers 1-4 + Phase 2 Tier 5 + CI/Git/PR Hygiene) [pending]
- **Current phase**: 2 (Decompose & Delegate)
- **Current focus**: Launching M1 (Foundation: Infra, Migrations, RBAC/Social Schema, CI) + parallel E2E Testing Track Orchestrator

## 🔒 Key Constraints
- DISPATCH-ONLY: never write/modify source code directly, never run build/test commands directly, never investigate code directly.
- Include `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/ORIGINAL_REQUEST.md` verbatim in EVERY subagent dispatch and require reading it first.
- Never reuse a subagent after it delivers its handoff — always spawn fresh.
- Forensic Auditor verdict is a BINARY VETO (non-skippable).
- Zero paid solutions / zero mandatory paid APIs.
- Do NOT purchase anything or publish externally in the user's name.
- Never commit `.agents/teamwork/` files to git! (Check gitignore / git status hygiene).
- All CI checks & invariants must pass (`pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm build`, Postgres RLS tests if available).
- Final report to Sentinel must include thorough Polish explanation + clear artifact docs + any manual user setup steps.

## Current Parent
- Conversation ID: `acc3544113f7369f1b7511fc9da43151`
- Updated: 2026-12-13T15:01:00Z

## Key Decisions Made
- Classified as **Project** pattern (multi-module transformation + full E2E verification).
- Step 0 Survey completed by 3 Explorers; synthesized conflicts: (a) chose zero-dependency native WebGL2 over `three` for 3D Face Studio + Landing Hero; (b) strictly preserved `storage.download()` RLS invariant in `sharedSets.ts` per `groups.test.tsx`; (c) adopted 3-Tier Zero-Cost AI Studio (Tier 0 client-side deterministic + pixel ROI + EN/PL NLU + 7-pillar Glow-Up Coach); (d) consolidated 27 routes into 6 crisp destinations.
- Defined reusable `milestone_orchestrator` subagent type; decomposed into 6 module-boundary Implementation Milestones (M1 → M2‖M3 → M4‖M5‖M6) + parallel E2E Testing Track + Final Milestone.

## Team Roster
| Agent | Type | Work Item | Status | Conv ID |
|-------|------|-----------|--------|---------|
| explorer_survey_1 | teamwork_preview_explorer | Frontend UX, invariants & FaceIQ benchmark | completed | `5a4553c7d56c3a9daa134f55ab6faa56` |
| explorer_survey_2 | teamwork_preview_explorer | Engine, London eval, 3D/camera & zero-cost AI | completed | `1b1b9c3b8bd62317cdbc0cd9868c6182` |
| explorer_survey_3 | teamwork_preview_explorer | Supabase, migrations, RBAC, social & CI/CD | completed | `dd4463f7756640ef494d2dafce2d148c` |
| sub_orch_m1 | milestone_orchestrator | M1: Infra, Idempotent Migrations, RBAC/Social DB & CI | in-progress | `7893774307721b50738600d40ef2258c` |
| sub_orch_e2e | milestone_orchestrator | E2E Testing Track: Opaque-Box Tiers 1-4 (`TEST_READY.md`) | in-progress | `c4906a08e30d8759528092815a8c6762` |

## Succession Status
- Succession required: no
- Spawn count: 5 / 20
- Pending subagents: `7893774307721b50738600d40ef2258c`, `c4906a08e30d8759528092815a8c6762`
- Predecessor: none
- Successor spawned: not yet spawned
- Successor generation: none
- Successor state folder: none

## Active Timers
- Heartbeat cron: `a449742af3c5236f04003d040ff728e2/task-16`
- Safety timer: none

## Artifact Index
- `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/ORIGINAL_REQUEST.md` — immutable original user request
- `/home/antigravity/Forestnut/PSL-rating/PROJECT.md` — master architecture, Feature Inventory, Milestones, Interface Contracts & Code Layout
- `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/orchestrator_1/DISPATCH.md` — Sentinel dispatch log
- `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/orchestrator_1/progress.md` — live workflow progress
- `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/teamwork_preview_explorer_survey_1/handoff.md` — Survey 1 (Frontend/UX/Benchmark)
- `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/teamwork_preview_explorer_survey_2/handoff.md` — Survey 2 (Engine/London/3D/Video/AI)
- `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/teamwork_preview_explorer_survey_3/handoff.md` — Survey 3 (Supabase/RBAC/Social/CI)
