# Briefing — M1 (`sub_orch_m1_v2`)

## 🔒 Milestone Charter & Hard Constraints (Append-Only)
- **Milestone**: M1 — Foundation: Infra, Idempotent Migrations, RBAC/Social Schema & CI Automation
- **Parent Conversation ID**: `75d47b44a7368cf5325c9bfdd53ca737`
- **Repo Root**: `/home/antigravity/Forestnut/PSL-rating`
- **State Folder**: `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/sub_orch_m1_v2`
- **Hard Rules**:
  - DISPATCH-ONLY orchestrator: never edit source/SQL/config/workflow/doc files outside `.agents/teamwork/sub_orch_m1_v2/`, never run build/test/lint commands directly, never inspect source code directly.
  - Pass `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/ORIGINAL_REQUEST.md` verbatim to EVERY subagent and require reading it first.
  - Enforce exclusive file ownership from `SCOPE.md` on every Worker dispatch.
  - Never skip Forensic Auditor (`teamwork_preview_auditor`) — label as **intermediate milestone audit** naming ONLY M1 owned paths.
  - Zero paid services; do not commit or push git changes during M1.
  - Note on Heartbeat Cron: `schedule` tool is not available in this runtime environment; reactive subagent wakeup handles notifications automatically.

## 🔒 Iteration 1 Plan (Append-Only)
- **Step a**: Dispatch 3 `teamwork_preview_explorer` subagents (`m1v2_explorer_r1_1..3`) covering:
  1. Infra, Web Config, Workflows & Existing Test Contracts (`.gitignore`, `vercel.json`, `apps/web/index.html`, `apps/web/tests/index-html.test.ts`, `apps/web/tests/dependency-pin.test.ts`, `.github/workflows/ci.yml`, `docs/cloud-setup.md`, `apps/web/vite.config.ts` / build scripts for `local-release.yml`, Prettier/ESLint rules affecting M1 files).
  2. Legacy Migrations, Supabase Tests & VM Postgres/Docker Environment (`supabase/migrations/*`, `supabase/tests/*`, `supabase/` layout, live check of Postgres/Docker/apt availability in VM, exact DDL & RLS test requirements for idempotency & double-run runner).
  3. RBAC/Admin, Social Platform Schema, Seed & Downstream M3/M6 Contracts (`PROJECT.md` Interface Contracts §1, `20261214000000`–`20261217000000` schema design, `delete_my_account()` multi-table/bucket safety, `preview_rating_set_invite`, trigger/RLS edge cases, storage bucket & quota limits, existing `apps/web/src/lib/sharedSets.ts` & `apps/web/src/pages/Groups.tsx` DB contract expectations).
- **Step b**: Synthesize Explorer findings and dispatch 1 `teamwork_preview_worker` (`m1v2_worker_r1`).
- **Steps c/d/e**: Dispatch 2 Reviewers + 2 Challengers + 1 Forensic Auditor in parallel after Worker completes.
- **Step f**: Evaluate `GATE_STATUS.md` with strict AND gate.

## Team Roster
| Role | Agent Folder | Type | Iteration | Conversation ID | Status |
|---|---|---|---|---|---|
| Infra & Workflows Explorer | `m1v2_explorer_r1_1` | `m1_explorer` (`teamwork_preview_explorer`) | 1 | `106ab0fa76018d93a8be39654be4e478` | running |
| Legacy Migrations & Test Harness Explorer | `m1v2_explorer_r1_2` | `m1_explorer` (`teamwork_preview_explorer`) | 1 | `d5f8abee213fb44584d15a0c9918f5cd` | running |
| RBAC & Social Schema Explorer | `m1v2_explorer_r1_3` | `m1_explorer` (`teamwork_preview_explorer`) | 1 | `3a04fe59d8d01ee262464833600f6c15` | running |

## Succession Status
- **Generation**: 1 (`sub_orch_m1_v2`)
- **Cumulative Subagent Spawns**: 3 / 20
- **Successor**: none
