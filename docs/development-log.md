# Development log

Concise, factual record of what changed, why, and what was actually verified. Newest entries first.

---

## 2026-11-08 — Application layer, AI integration, verification

### Domain foundation (commit `cb96b5f`)
- Pure geometry (`point`, `lines`), landmark catalogue (51 anatomical points with mesh indices, view flags,
  `manualOnly`/`hiddenInProfile` markers), confidence-aware resolver.
- Metric registry: front harmony (thirds, fifths, eye/brow/nose/mouth ratios, canthal tilt, fWHR…), side harmony
  (convexity, nasofrontal/nasolabial/mentolabial angles, E-line, S-line, gonial, cervicomental…), angularity,
  dimorphism and symmetry (62 metrics), each with formula, sources, evidence-tagged band and optional overlay; a later
  pass added 29 more harmony/profile/regional-symmetry metrics (`domain/metrics/extensions.ts`) for 91 total.
- Scoring engine: data-only profiles, Gaussian/linear/step falloff, weighted/geometric/trimmed aggregation, trust
  weights, missing-data policy, region layer, explanation trail.
- Safe expression language: tokenizer → Pratt parser → static type check → evaluation with fixed function library,
  400-char cap, guarded division (returns `null`), dependency extraction.
- Analysis model: images + quality, per-view landmark sets, measurements, custom metrics, feature ratings,
  overrides, cloned profile, interpretations, immutable snapshots.
- Tests: 93 passing (geometry, metrics, expression, scoring, quality).

### Application layer
- Routing shell with code-driven navigation, sidebar, top bar, command palette, metric detail drawer.
- Dashboard (stat tiles, trend, analysis grid, onboarding), import page (staged blobs, roles, quality, profile setup).
- Analysis overview with images, coverage, pillars, radar, highlights, snapshots, delete flow.
- Landmark editor: SVG canvas resolving pointer coordinates through the screen CTM (zoom/pan/rotation safe),
  local drag preview committed once (meaningful undo), tool registry, guided placement, dependency highlighting,
  quality panel with recompute, detection with typed failure messages.
- Harmony / angularity / dimorphism pages (metric explorers, construction overlays, trait positions, reference
  presentation switch), features page (anchors, notes, AI assessment), scoring page (explanation trail, pillar and
  region overrides, snapshots, exports), AI page, report page (print stylesheet + Markdown/CSV/JSON), history,
  compare, library (custom metric DSL editor + catalogue + reference lines + saved prompts), profiles editor,
  settings, FaceGPT chat.
- Server AI layer: credential vault (env → `.facelab/keys.json` 0600), provider transport for Ollama, OpenAI,
  Anthropic, Mistral, OpenAI-compatible and a labelled offline demo, routes for providers/keys/models/chat/interpret/
  features, prompts with house rules and strict JSON parsing for feature ratings.
- Added `pillarOverrides` to the analysis model (was requested by the engine but not stored).
- Added retention pruning at hydrate and optional auto-snapshot on explicit save.

### Verified here
- `npx tsc --noEmit` clean.
- `npx vitest run` → **118 passing** (added AI prompt/parse, grounding, export tests, plus
  server-render smoke tests that exercise the metric table, explorer, charts, indicators, feature card
  and landmark panel with real computed results and with empty/null inputs).
- `npx next build` succeeds; all 17 routes + 6 API routes compile; first-load JS 168–186 kB per route.
- `next dev` served every route with HTTP 200 (dashboard, new, history, compare, library, profiles, settings,
  facegpt, analysis overview, editor, harmony, angularity, dimorphism, features, scoring, ai, report).
- `/api/ai/providers` returns masked status; `/api/ai/models` and `/api/ai/chat` and `/api/ai/interpret` exercised
  against the offline demo provider and returned the labelled demonstration text.

### Not verified (be explicit)
- **No browser automation available** (no Chromium/Playwright in the sandbox): layout, drag interactions, canvas
  pointer mapping under zoom/rotation and print output were not visually verified.
- **MediaPipe detection path untested**: needs the `.task` model and a browser; the fallback and typed error paths
  are what the code guarantees.
- No live call to a hosted provider (no keys here). Request construction follows each documented API, but response
  shapes for edge cases are unverified.
- PDF export is the browser print pipeline, not a generated PDF file.

### Decisions worth remembering
- Server-side prompts and keys; the client never imports `src/server/*` except for types.
- Formula DSL instead of JavaScript for user metrics.
- Snapshots clone the scoring profile so historical scores stay interpretable.
- Profile provides `explanation[]` rather than the UI inventing prose.
- Offline `demo` provider exists so every AI surface can be explored without pretending to be a model.
- `next.config.mjs` (not `.ts`) because the sandbox's TypeScript cannot load the TS config transpiler; TypeScript is
  pinned to 5.9 because Next 15 does not support the TS 7 native compiler.

### Next improvements
- Automated browser tests (Playwright) for the editor and compare flows.
- Migration runner for the IndexedDB schema.
- Recommendation/plan module and simulation previews (explicitly out of scope so far).
- Vendor the MediaPipe model optionally behind a download prompt with a checksum.
- Per-metric interpretation caching keyed by an input fingerprint (the data is already stored).
