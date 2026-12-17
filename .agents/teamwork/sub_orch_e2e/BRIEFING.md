# Briefing — E2E Testing Track (`sub_orch_e2e`)

## Mission
Build a comprehensive, opaque-box, requirement-driven 4-tier E2E test suite for the FaceLab (`Forestnut/PSL-rating`) Commercial Transformation under `apps/web/e2e/suite/**`, accompanied by `TEST_INFRA.md` and `TEST_READY.md`.

## Key Architectural Inputs
- `ORIGINAL_REQUEST.md`: Polish user request for commercial-grade redesign surpassing `faceiqlabs.com`, $0/month cost, idempotent Supabase migrations + CI automation, RBAC/Admin panel, Prod vs Local modes, shareable invite links, Engine `1.0.0` calibration, WebGL2 3D Face Studio + live camera/video scan, zero-cost Dual AI Studio, Looksmaxing Social Platform (Feed/Reels/Forum/Guides/Products), full mobile responsiveness & EN/PL i18n.
- `PROJECT.md`: 30 inventoried features across M1–M6 + E2E + Final, complete `§ Interface Contracts` (DB schema & RPCs, Domain Engine `1.0.0` exports, App Mode & Auth Store & Social Services, Canonical Routes & Non-Negotiable CI/UI Invariants).
- Survey Handoffs:
  - `.agents/teamwork/teamwork_preview_explorer_survey_1/handoff.md` (UI/UX, routes, static test invariants, `vercel.json` camera bug, `Dashboard` chart clip, `faceiqlabs.com`)
  - `.agents/teamwork/teamwork_preview_explorer_survey_2/handoff.md` (Engine `1.0.0`, London Set diagnostics, WebGL2 3D, MediaPipe `VIDEO` mode, Dual Zero-Cost AI)
  - `.agents/teamwork/teamwork_preview_explorer_survey_3/handoff.md` (Supabase idempotency, RBAC/Admin SQL/RPCs, Social DB, Prod vs Local mode, VM tooling: Node v22.23.5, Chrome 158 at `/usr/bin/google-chrome`, pnpm 10.28.0)

## Current Status
- Phase: Iteration 1 — Setup & Explorer Wave Dispatch
- Next Action: Dispatch 3 parallel `teamwork_preview_explorer` subagents to inspect test/lint/typecheck/build configs, headless Chrome CDP mechanics, and exact opaque-box test matrix across all 4 tiers.
