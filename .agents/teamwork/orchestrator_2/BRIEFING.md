# BRIEFING — 2026-12-13T18:16:30Z

## Mission
Resume and execute the complete, production-grade transformation of FaceLab (`Forestnut/PSL-rating`) from Wave 1 through Final Milestone (Tiers 1–4 E2E + Tier 5 adversarial hardening + green CI & PR/Codex review hygiene), reusing Phase 0 Survey and finalized `PROJECT.md`.

## 🔒 My Identity
- Archetype: teamwork_preview_orchestrator (Project Orchestrator, Resumption Generation)
- Roles: orchestrator, user_liaison, human_reporter, successor
- Level: Top-level Project Orchestrator
- Working directory: `/home/antigravity/Forestnut/PSL-rating`
- State folder: `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/orchestrator_2`
- Original parent: Sentinel (`acc3544113f7369f1b7511fc9da43151`)
- Original parent conversation ID: `acc3544113f7369f1b7511fc9da43151`

## 🔒 My Workflow
- **Pattern**: Project Pattern (Dual Track: Implementation Track + E2E Testing Track)
- **Scope document**: `/home/antigravity/Forestnut/PSL-rating/PROJECT.md`
- **Counts**: Survey = DONE (reused from `orchestrator_1`); Iteration Loop per sub-orchestrator = 3 Explorers, 1 Worker (or Test Writer for E2E), 2 Reviewers, 2 Challengers, 1 Forensic Auditor (non-skippable BINARY VETO).
1. **Decompose**: Reused completed Phase 0 Survey (`survey_1..3`) and finalized `PROJECT.md` with 30 features mapped to 6 module-boundary Implementation Milestones + E2E Track + Final Milestone in zero-file-conflict waves:
   - Wave 1 (parallel): `M1` ‖ `E2E Track`
   - Wave 2 (parallel): `M2` ‖ `M3`
   - Wave 3 (parallel): `M5` ‖ `M6`
   - Wave 4: `M4` (flagship design system, landing `/`, streamlined 6-destination shell, `router.tsx` wiring all M4/M5/M6 routes, Auth/Account/Admin/Dashboard/Settings polish)
   - Wave 5 (Final): Phase 1 sequential Tiers 1→2→3→4 E2E pass → Phase 2 Tier 5 adversarial challenger hardening → Full CI + Postgres RLS + PR/Codex review & merge to `main`.
2. **Dispatch & Execute**: Delegate every milestone to a fresh `milestone_orchestrator` sub-orchestrator with fresh state folder (`sub_orch_m1_v2`, `sub_orch_e2e_v2`, etc.). Never run iteration loops directly.
3. **On failure** (in this order): Retry → Replace → Skip (NEVER skip Auditor) → Redistribute → Redesign (Project Orchestrator cannot escalate).
4. **Succession**: Self-succeed at 20 spawns (once non-sub-orchestrator subagents complete); pass parent ID `acc3544113f7369f1b7511fc9da43151`.
- **Work items**:
  1. Phase 0 Survey (reused from `orchestrator_1`) [done]
  2. Finalize `PROJECT.md` (wave ordering, file ownership, git/PR hygiene) [done]
  3. Wave 1: `M1` Foundation (`sub_orch_m1_v2`) ‖ `E2E` Track (`sub_orch_e2e_v2`) [pending]
  4. Wave 2: `M2` Engine 1.0/Video/AI Domain ‖ `M3` Auth/Modes/Social Services [pending]
  5. Wave 3: `M5` WebGL2 3D/Camera/Analysis/AI Studio ‖ `M6` Social UI/Invite Links [pending]
  6. Wave 4: `M4` Design System/Landing/Shell/Router/Auth-Account-Admin [pending]
  7. Wave 5: Final Milestone (Tiers 1–4 E2E + Tier 5 Hardening + PR/CI/Codex Merge) [pending]
- **Current phase**: 2 (Dispatch & Execute — launching Wave 1)
- **Current focus**: Launching `sub_orch_m1_v2` and `sub_orch_e2e_v2` in parallel

## 🔒 Key Constraints
- DISPATCH-ONLY: never write/modify source code directly, never run build/test commands directly, never investigate code directly.
- Include `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/ORIGINAL_REQUEST.md` verbatim in EVERY subagent dispatch and require reading it first.
- Never reuse a subagent after it delivers its handoff — always spawn fresh. Never share state folders with terminated agents.
- Forensic Auditor verdict is a BINARY VETO (non-skippable).
- Zero paid services/APIs; do NOT buy anything or publish externally in the user's name.
- Green-CI PRs may be merged; always inspect and address Codex AI review comments.
- Never commit `.agents/` or orchestration root docs (`PROJECT.md`, `TEST_INFRA.md`, `TEST_READY.md`) to git; keep `main` clean and green.
- Final report to Sentinel must include clear Polish explanation, verified results, artifact paths, and any manual setup steps for the user.

## Current Parent
- Conversation ID: `acc3544113f7369f1b7511fc9da43151`
- Updated: 2026-12-13T18:16:30Z

## Key Decisions Made
- Reused completed Phase 0 Survey (`survey_1..3`) without re-auditing per user instruction.
- Reordered Wave 3 (`M5 ‖ M6`) ahead of Wave 4 (`M4`) in `PROJECT.md` so concurrent workers have strict zero file overlap and `M4` wires `router.tsx`, `navigation.ts`, CSS, and coupled nav/route tests cleanly after `Invite.tsx` and all M5/M6 pages exist.
- Created fresh Wave 1 state folders (`sub_orch_m1_v2`, `sub_orch_e2e_v2`) and defined reusable `milestone_orchestrator` subagent type.

## Team Roster
| Agent | Type | Work Item | Status | Conv ID |
|-------|------|-----------|--------|---------|
| sub_orch_m1_v2 | milestone_orchestrator | M1: Foundation (Infra, Idempotent Migrations, RBAC/Social DB, CI) | in-progress | `a9e469550edfad7c2ad6ff45716fec9b` |
| sub_orch_e2e_v2 | milestone_orchestrator | E2E Testing Track (Opaque-Box Tiers 1–4, TEST_INFRA + TEST_READY) | in-progress | `b1ae6789e15e6aa7f795f30ac9c5c70b` |

## Succession Status
- Succession required: no
- Spawn count: 2 / 20
- Pending subagents: `a9e469550edfad7c2ad6ff45716fec9b`, `b1ae6789e15e6aa7f795f30ac9c5c70b`
- Predecessor: `orchestrator_1` (terminated on quota error prior to source edits)
- Successor spawned: not yet spawned
- Successor generation: none
- Successor state folder: none

## Active Timers
- Heartbeat cron: `75d47b44a7368cf5325c9bfdd53ca737/task-29`
- Safety timer: none

## Artifact Index
- `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/ORIGINAL_REQUEST.md` — immutable user request + resumption follow-up
- `/home/antigravity/Forestnut/PSL-rating/PROJECT.md` — finalized architecture, Feature Inventory, Wave Plan, Interface Contracts & Code Layout
- `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/orchestrator_2/DISPATCH.md` — Sentinel resumption dispatch
- `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/orchestrator_2/progress.md` — live liveness & milestone progress
- `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/teamwork_preview_explorer_survey_1/handoff.md` — Survey 1 (Frontend/UX/Benchmark)
- `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/teamwork_preview_explorer_survey_2/handoff.md` — Survey 2 (Engine/London/3D/Video/AI)
- `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/teamwork_preview_explorer_survey_3/handoff.md` — Survey 3 (Supabase/RBAC/Social/CI)
