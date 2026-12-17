# Dispatch Record — `sub_orch_e2e` (E2E Testing Track Orchestrator)

- **Parent Orchestrator ID**: `a449742af3c5236f04003d040ff728e2`
- **Track**: E2E Testing Track (Opaque-Box, Requirement-Driven 4-Tier Suite — Project Pattern Dual Track)
- **Working Directory**: `/home/antigravity/Forestnut/PSL-rating`
- **State Folder**: `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/sub_orch_e2e`
- **Dispatched At**: 2026-12-13T15:01:10Z

## Exclusive Ownership Boundaries
- `/home/antigravity/Forestnut/PSL-rating/TEST_INFRA.md`
- `/home/antigravity/Forestnut/PSL-rating/TEST_READY.md`
- `/home/antigravity/Forestnut/PSL-rating/apps/web/e2e/suite/**`
- `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/sub_orch_e2e/*.md`

### Strictly Forbidden (Owned by Concurrent Milestones M1–M6)
- `package.json`, `apps/web/package.json`, `pnpm-lock.yaml`
- `apps/web/src/**`, `apps/web/tests/**`, `apps/web/e2e/datasets/**`, `apps/web/e2e/synthetic/**`, `apps/web/e2e/support/**`
- `packages/**`, `services/**`, `supabase/**`, `.github/**`, `vercel.json`, `apps/web/index.html`

## Mandatory Requirements
1. Pass `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/ORIGINAL_REQUEST.md` verbatim to EVERY subagent and require reading it FIRST.
2. Author `TEST_INFRA.md` early and publish `TEST_READY.md` upon completion.
3. Run full Project Pattern 2B loop: 3 Explorers → 1 Test Writer → Parallel Verification Wave (2 Reviewers + 2 Challengers + 1 Forensic Auditor on intermediate track scope).
4. Zero tautologies / zero vacuous skips (`if (!exists) return` is FORBIDDEN); genuine failing assertions for unimplemented M1–M6 features while maintaining 100% green `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, and untouched `pnpm test`.
5. Complete 4-tier coverage (Tier 1 ≥5 tests/area, Tier 2 ≥5 tests/area, Tier 3 pairwise combinations, Tier 4 ≥8 real-world E2E scenarios + real headless Google Chrome `browser-e2e.mjs` checking desktop 1440×900 & mobile 390×844 viewports, zero console/page errors, zero horizontal scroll overflow, interactive DOM transitions, and screenshots).
