# Explorer 3 Handoff Report — Opaque-Box Contract Architecture & 4-Tier E2E Requirement Mapping

**Agent:** `e2ev2_explorer_r1_3` (read-only Technical Explorer, E2E Testing Track `sub_orch_e2e_v2`)  
**Workspace:** `/home/antigravity/Forestnut/PSL-rating`  
**Scope:** Opaque-box contract architecture, typed dynamic module/SSR/SQL/browser helpers, complete 4-tier requirement-driven test specification (148 Vitest tests + headless Chrome `browser-e2e.mjs`) covering 100% of `ORIGINAL_REQUEST.md`, `PROJECT.md § Feature Inventory` (#1–#30), and all 10 Major Feature Areas in `SCOPE.md`, plus anti-brittleness trap analysis.

---

## 1. Observation

All facts below were directly inspected from repository files and line numbers (zero guesswork).

### 1.1 Workspace Build, Typecheck, Lint, Format & Test Runner Constraints

| Tool / Config | Exact File & Lines | Directly Verified Behavior & Impact on `apps/web/e2e/suite/` |
|---|---|---|
| TypeScript | `apps/web/tsconfig.json:1-12`, `tsconfig.base.json:1-15` | `"strict": true`, `"jsx": "react-jsx"`, `"allowImportingTsExtensions": true`, `"paths": { "@/*": ["./src/*"] }`, **`"include": ["src", "tests", "e2e", "vite.config.ts", "tailwind.config.ts"]`**. Because `"e2e"` IS included in `pnpm typecheck`, ANY static `import` of a not-yet-created M2–M6 file under `apps/web/e2e/suite/` will break `pnpm typecheck` immediately! |
| ESLint 10 | `eslint.config.mjs:8-45`, `package.json:31-38` | Uses `@eslint/js` recommended (ESLint 10 — includes `no-useless-assignment`, `no-control-regex`), `typescript-eslint` recommended (includes `@typescript-eslint/no-explicit-any`, `@typescript-eslint/no-unused-vars` ignoring `^_`), `react-hooks`, `prettier`. **Critical trap (`eslint.config.mjs:39-42`)**: `**/*.{js,mjs,cjs}` ONLY loads `globals.node` (NOT `globals.browser`), so bare `document` / `window` inside `page.evaluate()` in `browser-e2e.mjs` will fail `pnpm lint` with `no-undef` unless accessed via `globalThis.document` / `globalThis.window`! |
| Prettier 3.10 | `.prettierrc.json:1-7`, `.prettierignore:1-13` | `printWidth: 120`, `semi: true`, `singleQuote: false`, `trailingComma: "all"`. Only `e2e/.cache/`, `e2e/.artifacts/`, `*.md`, etc. are ignored — all `.ts`/`.tsx`/`.mjs` files in `apps/web/e2e/suite/` MUST pass `pnpm format:check`. |
| Unit Vitest | `apps/web/vite.config.ts:31-72` | `test.environment: "node"`, `test.include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"]`. Therefore `apps/web/e2e/suite/**/*.test.ts` is **100% isolated** from `pnpm test`! |
| Vite Globals | `apps/web/vite.config.ts:38`, `apps/web/src/vite-env.d.ts:4`, `apps/web/src/lib/supabase.ts:4-7` | `apps/web/src/lib/supabase.ts:4` reads bare compile-time global `__FACELAB_CLOUD__`. Any Vitest config that imports pages/stores touching `lib/supabase.ts` MUST define `define: { __FACELAB_CLOUD__: JSON.stringify({}) }` AND `plugins: [react()]` + `@` alias, otherwise SSR imports crash with `ReferenceError: __FACELAB_CLOUD__ is not defined`! |
| Domain Exports | `packages/domain/package.json:7-11` | **NO root `.` export!** Exports are `"./geometry": "./src/geometry/index.ts"`, `"./*": "./src/*.ts"`, `"./testing/*": "./testing/*.ts"`. Always import via subpath (`@facelab/domain/analysis/compute`, `@facelab/domain/testing/fixtures`, etc.). |
| AI Exports | `packages/ai/package.json:7-9` | **NO root `.` export!** Exports `"./*": "./src/*.ts"` (`@facelab/ai/catalog`, `@facelab/ai/contracts`). |
| Web Deps | `apps/web/package.json:23-56` | React `19.3.1`, React Router `8.5.3`, Vite `8.4.1`, Vitest `5.1.0`, Zustand `5.1.0`, `motion` `15.0.1`, `@mediapipe/tasks-vision` **`0.10.35` (exact pin)**, `puppeteer-core` `^25.17.0` (already installed for Chrome CDP!), `fake-indexeddb` `^6.2.8`. |

### 1.2 Existing Contract & Invariant Tests Verified Directly

1. **`apps/web/tests/contrast.test.ts:13-144`**:
   - Reads `:root` (dark), `:root[data-theme="light"]`, `:root[data-theme="warm"]` RGB triplets from `apps/web/src/styles/globals.css`.
   - Enforces WCAG AA `>= 4.5:1` for `["ink", "muted", "faint", "accent", "measured", "manual", "ai", "good", "warn", "bad"]` against `["canvas", "panel", "raised"]` AND translucent glass blended over `["wash-1", "wash-2", "wash-3"]` at `--glass-alpha`.
   - Enforces `luminance(ink) > luminance(muted) > luminance(faint)` in dark theme, focus ring contrast `>= 3`, zero `/text-(faint|muted)\/\d+/` in `apps/web/src/**/*.{ts,tsx}`, zero `/opacity:\s*0?\.\d/` in `globals.css`, zero `disabled:opacity` in `Button.tsx`.
2. **`apps/web/tests/controls.test.tsx:15-53`**:
   - Recursively walks `apps/web/src/**/*.tsx` excluding `components/ui/Controls.tsx`; forbids `/<select[\s>]|type="file"/`.
   - Asserts `FileInput` (`class="hidden"`, `role="alert"`) and `Select` (`<select`, `<svg`, no `▼`, `pointer:coarse)]:h-11`).
3. **`apps/web/tests/plain-language.test.tsx:9-32`**:
   - Renders `SettingsPage` and `LibraryPage` inside `<MemoryRouter>` via `renderToStaticMarkup` and forbids `[/\benv\b/i, /FACELAB_/, /base url/i, /\btoken/i, /landmark id/i, /expression (language|syntax)/i, /formula/i]`.
4. **`apps/web/tests/dependency-pin.test.ts:18-79`**:
   - Enforces exact `"0.10.35"` in `apps/web/package.json`, `pnpm-lock.yaml`, `node_modules/@mediapipe/tasks-vision`, and byte-identical WASM files in `public/mediapipe/wasm`, with zero references to `odml.pa.googleapis.com`.
5. **`apps/web/tests/share-card.test.ts:20-40` & `apps/web/src/lib/shareLink.ts:44-82`**:
   - `shareCardSvg()` never emits `/<image|href=|data:image/i`, escapes XML, omits name unless asked, handles `display: null`.
   - `shareLink.ts` strips control chars via `charCodeAt` (avoiding ESLint `no-control-regex`), strips `data:`, `javascript:`, `vbscript:`, `blob:`, `mailto:`, URL schemes, and enforces `MAX_TOKEN_LEN = 8192`.
6. **`apps/web/tests/shortcuts.test.tsx:16-56`**:
   - Bidirectional parity between `TOOLS` hotkeys and `editorToolShortcuts(TOOLS)`, and between `GLOBAL_SHORTCUTS` (`G` + key) and `Object.keys(GO_TO_ROUTES)`.
7. **`apps/web/tests/index-html.test.ts:7-37` & `apps/web/index.html:1-51`**:
   - Viewport allows pinch-zoom (no `maximum-scale`, no `user-scalable=no/0`); favicon/apple-touch-icon/manifest/OG/Twitter tags and `public/*` files exist.
   - **Verified defect (`apps/web/index.html:7`)**: `<meta name="robots" content="noindex, nofollow" />` currently blocks search indexing.
8. **`apps/web/tests/groups.test.tsx:215-278, 325-345`**:
   - **Critical security invariant (`L215-278`)**: `signThumbUrls` and `loadFullPhotoUrls` MUST use RLS-checked `storage.download()` (NEVER `createSignedUrls`/`createSignedUrl`) and revoke every `blob:` URL via `revokeObjectUrls`. (Note: `PROJECT.md:18,42,63,98,134` explicitly preserves this invariant!)
   - **Verified UX defect (`L325-345`)**: Currently renders raw SQL migration instructions (`supabase/migrations/20261206000000_shared_sets.sql`, `SQL Editor → Run`) in end-user UI.
9. **Existing SSR & Fixtures Conventions**:
   - `apps/web/tests/render.test.tsx`, `public-share.test.tsx`, `landing-legal.test.tsx`, `community-hub.test.tsx`, `face-mesh-3d.test.tsx`, `guided-camera.test.tsx` all run in Node (`environment: "node"`) using `renderToString` / `renderToStaticMarkup` from `react-dom/server` wrapped in `<MemoryRouter initialEntries={[...]}>` from `react-router`, with `normalizeHtml()` + `visibleText()` helpers.
   - `apps/web/src/router.tsx:10-86` mounts pages via `lazy: async () => ({ Component: (await load()).default })` inside `RootLayout` (`<AppProviders><Outlet /></AppProviders>`) and `WorkspaceLayout` (`<AppShell><Outlet /></AppShell>`).
   - `packages/domain/testing/fixtures.ts:15-133` exports `FRONT_COORDS`, `SIDE_COORDS`, `frontSet(include?)`, `sideSet(include?)`, `frontResolver(include?)`, `sideResolver(include?)`.
   - `apps/web/src/lib/i18n.ts:9-155` exports `DEFAULT_LOCALE = "en"`, `useLocaleStore` (with `.getState().setLocale("pl")`), `readLocale`, `saveLocale`, `pickLocale`, `t`.
   - `apps/web/src/lib/routines.ts:10-200` exports `DEFAULT_HABITS`, `useRoutineStore`, `computeStreak`, `weeklyCompletionRate`, `toIsoDate`.
   - `packages/domain/src/analysis/types.ts:267` currently has `ENGINE_VERSION = "0.9.0"`; `packages/domain/src/scoring/calibration.ts:7-24` has no `engineVersion` field; `packages/domain/src/scoring/calibration-models.ts:19-32` does not check `ENGINE_VERSION`.
   - `apps/web/src/pages/Dashboard.tsx:150,238` plots 0–100 `s.summary.overall` onto `<TrendChart yMin={0} yMax={10} />` (verified clipping bug!).
   - `vercel.json:57` currently has `"Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()"`.
   - `supabase/tests/run.sh:1-20` runs each migration ONLY ONCE (`for f in migrations/*.sql`) into a single shared DB `t` (no double-run idempotency gate, no per-test DB isolation).
   - `apps/web/e2e/support/browser.ts` & `server.ts` already demonstrate `puppeteer-core` launching `/usr/bin/google-chrome` with SwiftShader WebGL flags against `vite preview --host 127.0.0.1 --port <freePort> --strictPort`.

---

## 2. Logic Chain

### 2.1 Typed Dynamic Module Loading, SSR & SQL Helper Architecture (Zero-Typecheck-Break + Zero-Tautology)

Because Wave 1 runs the E2E Track in parallel with M1 while M2–M6 do not yet exist, AND `apps/web/tsconfig.json:9` typechecks `"e2e"`, the E2E suite must satisfy **three simultaneous invariants**:
1. **`pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm test` pass 100% immediately** when the E2E files are committed/present before M1–M6 exist.
2. **Zero tautologies / zero vacuous skips**: every test for an unimplemented M1–M6 feature MUST execute a genuine assertion that FAILS meaningfully today (stating the exact missing contract file, export, SQL object, or behavior) and PASSES genuinely once M1–M6 implement it.
3. **Opaque-box & progressive-testable**: tests anchor strictly to `ORIGINAL_REQUEST.md` + `PROJECT.md § Interface Contracts` + user-visible behavior, and can be executed sequentially Tier 1 → Tier 2 → Tier 3 → Tier 4 via `vitest.suite.config.ts`.

#### A. Isolated Vitest Configuration (`apps/web/e2e/suite/vitest.suite.config.ts`)
```ts
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  define: { __FACELAB_CLOUD__: JSON.stringify({}) },
  resolve: {
    alias: { "@": fileURLToPath(new URL("../../src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["e2e/suite/tier*.test.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    retry: 0,
  },
});
```
- **Why every line matters**:
  - `plugins: [react()]` transforms dynamically loaded `.tsx` pages/components (`Welcome.tsx`, `Auth.tsx`, `Admin.tsx`, `FaceMesh3D.tsx`, etc.).
  - `define: { __FACELAB_CLOUD__: JSON.stringify({}) }` prevents `ReferenceError` when any page transitively imports `src/lib/supabase.ts:4`.
  - `alias: { "@": ... }` resolves `@/...` imports identically to `apps/web/vite.config.ts`.
  - `fileParallelism: false` prevents shared Zustand/storage cross-talk between files while keeping the full 148-test suite under ~10–15 seconds.

#### B. Helper Modules (`apps/web/e2e/suite/helpers/`)

1. **`helpers/paths.ts`** — Canonical filesystem anchors & safe file readers:
   - `REPO_ROOT`, `WEB_ROOT` (`apps/web`), `DOMAIN_ROOT` (`packages/domain`), `AI_ROOT` (`packages/ai`), `SUPABASE_ROOT` (`supabase`).
   - `repoPath(...segments)`: resolves absolute path under `REPO_ROOT`.
   - `readRequiredText(relPath: string): string`: asserts `existsSync(abs)` with Vitest `expect(..., \`Missing required file: ${relPath}\`).toBe(true)` and returns UTF-8 text. Never returns empty string silently!
   - `walkFiles(relDir: string, extRegex: RegExp): string[]`: recursive deterministic sorted file listing.

2. **`helpers/loader.ts`** — Typed dynamic module loader (ZERO `/* @vite-ignore */`, ZERO `any`, ZERO static TS resolution errors):
   - `toVitestSpecifier(repoRelPath: string): string`:
     - `apps/web/src/<subpath>.(ts|tsx)` → `@/<subpath>` (preserves Vite alias + singleton Zustand store identity!).
     - `packages/domain/src/<subpath>.ts` → `@facelab/domain/<subpath>` (matches `packages/domain/package.json` export map!).
     - `packages/ai/src/<subpath>.ts` → `@facelab/ai/<subpath>` (matches `packages/ai/package.json` export map!).
     - Fallback → absolute path `repoPath(repoRelPath)`.
   - `loadRequiredModule(candidates: string | readonly string[]): Promise<Record<string, unknown>>`:
     1. Accepts either one canonical repo-relative path (e.g. `"apps/web/src/lib/appMode.ts"`) or a small list of valid contract locations (e.g. `["apps/web/src/pages/Admin.tsx", "apps/web/src/pages/admin/Admin.tsx"]`).
     2. Checks `existsSync(repoPath(candidate))` for each candidate.
     3. Asserts `expect(found, \`Missing required module (checked: ${list.join(", ")})\`).not.toBeNull()`. (Fails meaningfully when absent — zero skip!)
     4. Loads via **`await vi.importActual<Record<string, unknown>>(toVitestSpecifier(found!))`**!
     - **Why `vi.importActual` beats `import(/* @vite-ignore */)`**:
       - `tsc --noEmit` sees `vi.importActual<Record<string, unknown>>(string)` → 100% valid strict TypeScript even before M2–M6 files exist.
       - Vitest routes `vi.importActual` directly through Vite's SSR TS/TSX/alias module runner (whereas `/* @vite-ignore */` bypasses Vite and crashes Node on `.tsx` and `@/`!).
       - Zero `vite-plugin-dynamic-import-vars` warnings.
       - Exact singleton store identity with statically imported app modules.

3. **`helpers/contracts.ts`** — Typed runtime contract guards (strict `unknown` narrowing, zero `any`):
   - `isRecord(v: unknown): v is Record<string, unknown>`
   - `isNonEmptyString(v: unknown): v is string`
   - `isFiniteNumber(v: unknown): v is number`
   - `isHexColor(v: unknown): v is string` (`/^#[0-9a-fA-F]{6}$/`)
   - `requireExport<T>(mod, name, guard, label?): T`: asserts `name in mod` and `guard(mod[name])` via `expect`, returning narrowed `T`.
   - `requireFunction<Args extends unknown[], Ret = unknown>(mod, name): (...args: Args) => Ret`: asserts `typeof mod[name] === "function"`, returns callable wrapper.
   - `requireAnyFunction(mod, names: readonly string[]): (...args: unknown[]) => unknown`: for non-locked helper names (e.g., M3 service methods), finds the first matching function among documented semantic names and fails cleanly listing all checked names if none exist.
   - `requireComponent(mod, preferredNames?: readonly string[]): React.ComponentType<Record<string, unknown>>`: checks `mod.default` then `preferredNames`, validates function or React element-wrapper object (`$$typeof`).
   - `requireZustandStore(mod, exportName): { getState: () => Record<string, unknown>; setState: (partial: Record<string, unknown>) => void }`.

4. **`helpers/ssr.ts`** — React Router 8 + `renderToString` SSR helpers (pure `.ts` using `React.createElement`):
   - `normalizeHtml(html: string): string` & `visibleText(html: string): string` (matches `apps/web/tests/landing-legal.test.tsx:21-32`).
   - `renderComponent(Component, props?, options?: { url?: string }): { html: string; text: string }`: wraps in `MemoryRouter` (`initialEntries: [options.url ?? "/"]`) and calls `renderToString`.
   - `collectRoutePaths(routes: readonly RouteObject[], prefix?: string): string[]`: traverses nested `RouteObject[]` cleanly.
   - `resolveAndRenderRoute(url: string): Promise<{ html: string; text: string; matchedPaths: string[]; isCatchAll: boolean; redirectTo: string | null }>`:
     - Loads `routes` from `@/router` via `loadRequiredModule`.
     - Calls `matchRoutes(routes, url)` from `react-router`.
     - Asserts `matches && matches.length > 0`.
     - Detects catch-all `*` (`isCatchAll`).
     - Awaits every matched route's `route.lazy()` to resolve its `Component`!
     - Renders the matched route hierarchy (or invokes `createStaticHandler(routes).query(new Request("http://facelab.local" + url))` first to detect loader `302` redirects cleanly, falling back to `renderToString` over resolved components in `MemoryRouter`).
     - Guarantees testing BOTH loader-based and component-based route guards cleanly without false failures!

5. **`helpers/fixtures.ts`** — Deterministic synthetic domain & mock cloud fixtures:
   - `makeSyntheticAnalysis(opts?: { id?: string; sex?: "male" | "female" | null; includeSide?: boolean; includeMesh3d?: boolean; omitLandmarks?: string[]; profileId?: string; snapshots?: number[] })`: builds a complete `Analysis` using `emptyAnalysis`, `BUILT_IN_PROFILES`, `frontSet`, `sideSet`, and realistic 468-pt `mesh3d`.
   - `makePerturbedLandmarkFrames(count: number, opts?: { jitterPx?: number; outlierIndex?: number; outlierOffsetPx?: number })`: deterministic seeded PRNG (LCG, zero `Math.random()` flakiness!) producing multi-frame `LandmarkFrameInput[]` with small translation/rotation/noise + optional severe outlier.
   - `makeRoiLabSamples(preset: "balanced-warm" | "balanced-cool" | "uneven-redness" | "extreme-dark" | "empty")`: realistic deterministic CIE Lab (`L*, a*, b*`) ROI patch arrays for `computeVisualCues`.
   - `makeSpyStorageClient(downloadMap?)`: mock `SupabaseClient` spying on `storage.download`, `createSignedUrls`, `createSignedUrl` to enforce the `storage.download()` RLS invariant.

6. **`helpers/sql.ts`** — Comment/dollar-quote-aware SQL parser & migration contract auditor:
   - `stripSqlComments(sql: string): string`: strips `--...\n` and `/*...*/` while preserving string literals (`'...'`) and dollar-quoted blocks (`$$...$$`, `$tag$...$tag$`).
   - `splitTopLevelStatements(sql: string): string[]`: splits on `;` ONLY outside single quotes and dollar-quoted blocks (prevents false positives on `CREATE TEMP TABLE` inside PL/pgSQL function bodies!).
   - `auditMigrationIdempotency(relPath: string, sql: string): string[]`: returns list of concrete violations (empty array = 100% idempotent!):
     - Bare `CREATE TABLE` without `IF NOT EXISTS`.
     - Bare `CREATE [UNIQUE] INDEX` without `IF NOT EXISTS`.
     - Bare `CREATE FUNCTION` without `OR REPLACE`.
     - Bare `ALTER TABLE ... ADD COLUMN` without `IF NOT EXISTS`.
     - Bare `DROP POLICY` without `IF EXISTS`.
     - `CREATE TRIGGER <name> ... ON <table>` without preceding `DROP TRIGGER IF EXISTS <name> ON <table>`.
     - `CREATE POLICY <name> ON <table>` without preceding `DROP POLICY IF EXISTS <name> ON <table>`.
     - Bare `CREATE TYPE` outside an idempotent `DO $$ ... END $$` block.
   - `extractFunctions(sql)` / `extractTables(sql)` / `extractPolicies(sql)` / `extractRlsEnabledTables(sql)` / `extractStorageBuckets(sql)` for security, RBAC, quota, and seed assertions.

7. **`helpers/storage.ts`** — Deterministic state isolation:
   - `createMemoryStorage(): Storage` (full `getItem`, `setItem`, `removeItem`, `clear`, `key`, `length`).
   - `installCleanStorage()` + `resetAppStores()`: resets `localStorage`/`sessionStorage`, resets `useLocaleStore` to `"en"`, resets `useRoutineStore`, and (if loaded) resets `useAuthStore` dev role overrides and `useCoachProfileStore` — ALWAYS invoked in `afterEach` / `finally` so zero state leaks between tests!

---

### 2.2 Complete File-by-File, Test-by-Test 4-Tier Specification (148 Tests + Browser E2E)

Every single Feature #1–#30 in `PROJECT.md` and every Major Feature Area #1–#10 in `SCOPE.md` maps cleanly below.

#### Summary Counts
| Tier | File(s) | Test Count | Requirement |
|---|---|---:|---|
| **Tier 1** (Feature Coverage — Happy Path) | `tier1-landing-auth-rbac.test.ts` (18), `tier1-engine-3d-ai.test.ts` (18), `tier1-social-invites.test.ts` (12), `tier1-ux-infra.test.ts` (12) | **60** (6/area × 10 areas) | ≥50 (≥5/area) |
| **Tier 2** (Boundary, Corner, Negative & Security) | `tier2-landing-auth-rbac.test.ts` (18), `tier2-engine-3d-ai.test.ts` (18), `tier2-social-invites.test.ts` (12), `tier2-ux-infra.test.ts` (12) | **60** (6/area × 10 areas) | ≥50 (≥5/area) |
| **Tier 3** (Cross-Feature Pairwise Combinations) | `tier3-cross-feature.test.ts` | **18** | ≥15 |
| **Tier 4** (Real-World End-to-End Scenarios) | `tier4-e2e-scenarios.test.ts` | **10** | ≥8 |
| **Headless Chrome E2E** | `browser-e2e.mjs` (Desktop `1440×900` + Mobile `390×844` & `375×812`) | **Full DOM + Viewport Suite** | Required |
| **Total Vitest Suite** | **10 test files + 7 helpers + config + browser script** | **148 tests** | All 30 Features |

---

#### Tier 1: Feature Coverage (60 Happy-Path Tests)

##### `apps/web/e2e/suite/tier1-landing-auth-rbac.test.ts` (18 tests: Areas 1, 2, 3)

| ID | Area | Features | Test Assertion (Opaque-Box Contract) |
|---|---|---|---|
| `T1.1.1` | 1: Landing | #3 | `apps/web/index.html` removes `<meta name="robots" content="noindex, nofollow">` while preserving pinch-zoom viewport, OG/Twitter tags, manifest, and existing `public/*` assets. |
| `T1.1.2` | 1: Landing | #19 | `WelcomePage` SSR renders 4-pillar showcase (`Harmony`, `Angularity`, `Dimorphism`, `Features`), primary CTAs, legal links (`/privacy`, `/terms`), and transparent $0-free positioning with ZERO `"Cloud Pro (Planned)"` / `"No checkout yet"` copy. |
| `T1.1.3` | 1: Landing | #19 | `components/landing/HeroFace3D.tsx` exists, renders cleanly in Node SSR with `<canvas` / interactive 3D hero markup, and is wired into `WelcomePage`. |
| `T1.1.4` | 1: Landing | #19, #23 | `WelcomePage` presents a beginner-friendly 3-step onboarding flow and renders distinct localized copy when `useLocaleStore` toggles `"en"` → `"pl"`. |
| `T1.1.5` | 1: Landing | #19 | `WelcomePage` showcases AI Studio / Coach and Community / looksmaxing platform pillars alongside 3D facial analysis. |
| `T1.1.6` | 1: Landing | #20 | `apps/web/src/router.tsx` mounts all canonical routes (`/welcome`, `/auth`, `/app`, `/new`, `/ai`, `/facegpt`, `/community`, `/post/:postId`, `/forum/:threadId`, `/guides`, `/groups`, `/groups/:setId`, `/invite/:token`, `/progress`, `/account`, `/admin`, `/settings`, `/share`, `/privacy`, `/terms`). |
| `T1.2.1` | 2: Auth/Modes | #15 | `src/lib/appMode.ts` exports `getAppMode`, `isProductionMode`, `isLocalMode`, `isDevRoleSwitcherEnabled` with mutually exclusive mode booleans and safe `"local"` default in offline test runtime. |
| `T1.2.2` | 2: Auth/Modes | #16 | `src/store/auth.ts` exports `useAuthStore` with full contract state & actions (`initialized`, `status`, `session`, `user`, `profile`, `role`, `effectiveRole`, `isAdmin`, `isModerator`, `error`, `init`, `refreshProfile`, `signOut`, `setDevRoleOverride`, `consumePostLoginRedirect`, `setPostLoginRedirect`). |
| `T1.2.3` | 2: Auth/Modes | #16 | `useAuthStore` `setPostLoginRedirect("/invite/A7K9M2P4")` → `consumePostLoginRedirect()` returns `"/invite/A7K9M2P4"` once and clears to `null` on second consume. |
| `T1.2.4` | 2: Auth/Modes | #22 | `src/pages/Auth.tsx` SSR renders Email/Password form, Magic Link option, Sign Up mode with 18+ GDPR Art. 9 consent control and `/privacy` + `/terms` links, preserving `?next=` context. |
| `T1.2.5` | 2: Auth/Modes | #22, #23 | `src/pages/Account.tsx` SSR localizes cleanly in `"en"` and `"pl"` (`enText !== plText`), includes profile management controls, and removes `"Needed only for the cloud features. The app works without it."`. |
| `T1.2.6` | 2: Auth/Modes | #16, #17 | `src/lib/social/authService.ts` exists, imports safely in Node SSR, and runs Local Sandbox profile/consent operations cleanly without crashing. |
| `T1.3.1` | 3: RBAC/Admin | #7 | `supabase/migrations/20261214000000_profiles_rbac_admin.sql` defines `app_role`, `account_status`, and RLS-enabled tables `profiles`, `biometric_consents`, `moderation_reports`, `admin_audit_logs`. |
| `T1.3.2` | 3: RBAC/Admin | #7 | `20261214000000_profiles_rbac_admin.sql` defines `private.{current_user_role,is_admin,is_moderator_or_admin,is_active_account}` with `SECURITY DEFINER`, `set search_path = ''`, and `authenticated`-only grants. |
| `T1.3.3` | 3: RBAC/Admin | #7 | All 6 Admin/Mod RPCs (`admin_set_user_role`, `admin_set_user_status`, `admin_moderate_content`, `admin_resolve_report`, `admin_get_dashboard_stats`, `admin_list_users`) are defined with `SECURITY DEFINER`, `set search_path = ''`, and audit-log writes. |
| `T1.3.4` | 3: RBAC/Admin | #17 | `src/lib/social/adminService.ts` executes dashboard stats, user list, report list, and audit log queries cleanly in Local Sandbox mode returning structured KPIs and lists. |
| `T1.3.5` | 3: RBAC/Admin | #22 | `src/pages/Admin.tsx` SSR renders KPI overview, user/role management, moderation report queue, and audit log sections for an admin role in both `"en"` and `"pl"`. |
| `T1.3.6` | 3: RBAC/Admin | #7 | `supabase/tests/rbac_admin.test.sql` exists and asserts privilege escalation refusal, non-admin RPC denial, moderator hierarchy ceiling, last-admin lock, banned-user write denial, auto-quarantine, and audit-log immutability. |

##### `apps/web/e2e/suite/tier1-engine-3d-ai.test.ts` (18 tests: Areas 4, 5, 6)

| ID | Area | Features | Test Assertion (Opaque-Box Contract) |
|---|---|---|---|
| `T1.4.1` | 4: Engine `1.0.0` | #9 | `ENGINE_VERSION === "1.0.0"` in `@facelab/domain/analysis/types`; `packages/domain/tests/golden/scores-1.0.0.json` and `score-golden-1.0.0.test.ts` exist. |
| `T1.4.2` | 4: Engine `1.0.0` | #9 | Fixed front metrics: `harmony.midfaceRatio` uses `labrale.superius` (`220/230 ≈ 0.9565` on `FRONT_COORDS`), `harmony.morphologicalFaceIndex` exists & evaluates without `trichion`, `harmony.chinShare` band aligns with `angularity.chinHeightShare` (lower bound `>= 0.58`), `validateRegistry()` has 0 errors. |
| `T1.4.3` | 4: Engine `1.0.0` | #9 | Front harmony & angularity metrics include Farkas `bySex` overrides (`>= 6` front/angularity metrics incl. `bigonialWidth`, `fwhr`, `eyeAspect`, `browEyeHeight`, `jawTaper`, `jawSlope`), producing distinct male vs female reference evaluation. |
| `T1.4.4` | 4: Engine `1.0.0` | #9 | Cheekbones / Cheek-to-Jaw taper metric produces realistic mid-high scores on synthetic/adult proportions (not crushed `< 40`), and `brow.medial`/`brow.lateral` landmark mappings use balanced medial/lateral vertices. |
| `T1.4.5` | 4: Engine `1.0.0` | #10 | `@facelab/domain/analysis/visualCues` exports deterministic `computeVisualCues` returning bounded `0..100` `skinUniformity`, `skinClarity`, `underEyeContrast`, `facialContrast` & valid `undertone`; `apps/web/src/lib/visualCues.ts` exports `extractVisualCuesFromImage`; `harmony.prototypeProximity` exists in `ALL_METRICS`. |
| `T1.4.6` | 4: Engine `1.0.0` | #11 | `LONDON_MODEL.engineVersion === "1.0.0"`, `isCalibratedProfile(psl)` returns `true` for matching version, `detect.html`/`london.exp.ts` includes crop-refine/mirror parity & per-metric/sex diagnostics, `services/ml/fit_calibration.py` emits `engineVersion` & per-sex CV `r`. |
| `T1.5.1` | 5: 3D/Video | #2 | `vercel.json` `Permissions-Policy` allows `camera=(self)` (not `camera=()`); `@mediapipe/tasks-vision` remains exact `"0.10.35"` in `apps/web/package.json`. |
| `T1.5.2` | 5: 3D/Video | #12 | `@facelab/domain/geometry/mesh3dTopology` exports `CANONICAL_FACE_TRIANGLES` (`>= 700` non-degenerate triangles with all indices integers in `0..467`). |
| `T1.5.3` | 5: 3D/Video | #12 | `@facelab/domain/landmarks/stabilize` exports `stabilizeLandmarkFrames`; 8 noisy transformed frames stabilize with strictly lower landmark coordinate variance than single noisy frames and finite stability score. |
| `T1.5.4` | 5: 3D/Video | #24 | `apps/web/src/components/results/mesh3dWebgl.ts` imports safely in Node SSR; `FaceMesh3D` v2 SSR renders Textured, Studio Clay, Symmetry Heatmap, and Wireframe surface mode controls + visual-only notice. |
| `T1.5.5` | 5: 3D/Video | #13 | `apps/web/src/lib/videoDetection.ts` (MediaPipe `runningMode: "VIDEO"` + `detectForVideo`) and `apps/web/src/lib/videoScanner.ts` (client-side `.mp4`/`.webm`/`.mov` best-frame extractor) exist and import cleanly in Node SSR. |
| `T1.5.6` | 5: 3D/Video | #25 | `GuidedCamera`, `components/analysis/VideoScanImport.tsx`, and `NewAnalysis.tsx` render cleanly in SSR with multi-angle sweep guidance (Front, 3/4, Side) + uploaded video scan option + EN/PL localization. |
| `T1.6.1` | 6: AI Studio | #14 | `@facelab/domain/assistant/analysisAssistant` `runAnalysisAssistant` returns deterministic `faceShape`, strengths/halos, prioritized addressable levers with finite deltas, fixed-trait context, and distinct EN vs PL text. |
| `T1.6.2` | 6: AI Studio | #14 | `answerAnalysisQuestion` answers EN & PL free-form metric/symmetry/glossary/what-if questions grounded in actual computed analysis metrics with zero network calls. |
| `T1.6.3` | 6: AI Studio | #14 | `@facelab/domain/assistant/appearanceCoach` `buildAppearanceBlueprint` outputs all 7 whole-appearance pillars (Skincare, Hair/Beard, Eye/Grooming, Physique/Posture, Wardrobe with `#RRGGBB` hex color-season swatches, Sleep/Recovery, 30/90-day roadmap). |
| `T1.6.4` | 6: AI Studio | #14, #17 | `answerCoachQuestion` responds in EN & PL with grounded non-medical appearance advice; `src/store/coachProfile.ts` (`useCoachProfileStore`) updates and resets cleanly in Node SSR. |
| `T1.6.5` | 6: AI Studio | #14 | `@facelab/ai/catalog` `PROVIDERS` includes zero-cost free-tier BYOK presets (Google Gemini Free Tier, Groq Free Tier, OpenRouter `:free`, Local Ollama). |
| `T1.6.6` | 6: AI Studio | #27 | Unified AI Studio renders at `/ai`, `/facegpt`, and `/analysis/:id/ai` in SSR with both Analysis Assistant & Glow-Up Coach tabs active out of the box (no dead-end `"AI is off"` blocker). |

##### `apps/web/e2e/suite/tier1-social-invites.test.ts` (12 tests: Areas 7, 8)

| ID | Area | Features | Test Assertion (Opaque-Box Contract) |
|---|---|---|---|
| `T1.7.1` | 7: Social | #8 | Migrations `20261215`, `20261216`, `20261217` define all 12 social tables with RLS, `avatars` & `social-media` buckets, FTS `tsvector` GIN index on `forum_threads`, `mark_forum_solution` RPC, and `ON CONFLICT DO NOTHING` bilingual catalog seed. |
| `T1.7.2` | 7: Social | #17 | `src/lib/social/feedService.ts` Local Sandbox creates post + embed-first Reel, toggles likes/bookmarks/follows, adds comments, and updates counts accurately. |
| `T1.7.3` | 7: Social | #17 | `src/lib/social/forumService.ts` Local Sandbox creates threads across 7 categories, searches by keyword, adds replies, upvotes, and marks an accepted solution (`is_solved === true`). |
| `T1.7.4` | 7: Social | #17 | `src/lib/social/catalogService.ts` Local Sandbox serves `>= 8` bilingual guides + `>= 10` curated products, persists guide step checklist progress, and recalculates product `avg_rating` on community reviews. |
| `T1.7.5` | 7: Social | #28 | `src/pages/Community.tsx` SSR renders all 5 live tabs (`feed`, `reels`, `forum`, `guides`, `products`) in EN & PL with zero `"Coming in Stage 5+"` / `"Forum & Reels Roadmap"` stubs. |
| `T1.7.6` | 7: Social | #8, #28 | `supabase/tests/social_platform.test.sql` exists covering social RLS/triggers/quotas; `/post/:postId`, `/forum/:threadId`, and `/guides` resolve cleanly in `router.tsx` and SSR. |
| `T1.8.1` | 8: Invites | #7 | `preview_rating_set_invite(p_code text)` SQL RPC is `SECURITY DEFINER`, `set search_path = ''`, granted to `anon` and `authenticated`, returning safe preview fields. |
| `T1.8.2` | 8: Invites | #17 | `src/lib/social/inviteService.ts` builds `${origin}/invite/${code}` URLs, parses both full invite URLs and raw codes, generates inline SVG QR / share metadata, and previews cleanly in Local Sandbox. |
| `T1.8.3` | 8: Invites | #29 | `src/pages/Invite.tsx` SSR renders `/invite/A7K9M2P4` preview card cleanly in EN & PL with `/auth?next=/invite/...` sign-in return CTA when signed out. |
| `T1.8.4` | 8: Invites | #29 | `src/pages/Groups.tsx` SSR removes raw SQL Editor instructions, supports shareable invite links & EN/PL localization (`enText !== plText`), and renders member/photo workflows cleanly. |
| `T1.8.5` | 8: Invites | #17, #29 | `src/lib/sharedSets.ts` `signThumbUrls` & `loadFullPhotoUrls` strictly call RLS-checked `storage.download()` (NEVER `createSignedUrls`/`createSignedUrl`) and `revokeObjectUrls` revokes every `blob:` URL. |
| `T1.8.6` | 8: Invites | #29 | `src/pages/Rate.tsx` SSR localizes cleanly in `"en"` and `"pl"`, and `/groups/:setId` is mounted in `router.tsx`. |

##### `apps/web/e2e/suite/tier1-ux-infra.test.ts` (12 tests: Areas 9, 10)

| ID | Area | Features | Test Assertion (Opaque-Box Contract) |
|---|---|---|---|
| `T1.9.1` | 9: UX/A11y/i18n | #20 | Consolidated 6-destination primary IA in `navigation.ts` (Home, Scan, Analyses, AI Studio, Community, Progress — no sprawling 9-item `CONFIG_NAV` dump!) and 100% icon registration in `NAV_ICONS`. |
| `T1.9.2` | 9: UX/A11y/i18n | #18 | Zero `bg-surface` undefined Tailwind classes, zero hardcoded light-mode `rgba(255,255,255,0.95)` inset shadows in nav/results, WCAG AA `>= 4.5:1` across all 3 themes + glass washes, zero `opacity: 0.x` in `globals.css`, zero `disabled:opacity` in `Button.tsx`. |
| `T1.9.3` | 9: UX/A11y/i18n | #21 | `Dashboard.tsx` renders 3 snapshots with 0–100 `summary.overall` (`62, 70, 78`) inside `<TrendChart>` with ALL plotted SVG `y` coordinates strictly inside `[0, height]` (no `yMax={10}` clipping!). |
| `T1.9.4` | 9: UX/A11y/i18n | #23 | `DEFAULT_LOCALE === "en"` AND all previously unlocalized core pages/shell (`BottomNav`, `Dashboard`, `NewAnalysis`, `History`, `Settings`, `Account`, `Progress`, `Community`) render distinct localized output in `"pl"`. |
| `T1.9.5` | 9: UX/A11y/i18n | #23 | Zero raw `<select`/`type="file"` outside `Controls.tsx`; default `Settings`/`Library` SSR free of developer jargon; `GLOBAL_SHORTCUTS` `G`-keys match `GO_TO_ROUTES`; `shareCardSvg()` zero-photo invariant holds. |
| `T1.9.6` | 9: UX/A11y/i18n | #26 | Mobile `FaceStage` no longer hogs `36svh` sticky viewport height; all canonical pages render cleanly in Node SSR without throwing `window`/`document` `ReferenceError`. |
| `T1.10.1` | 10: DB/CI | #1, #4 | `.gitignore` ignores `.agents/`; `supabase/config.toml` exists and is non-empty valid config. |
| `T1.10.2` | 10: DB/CI | #4, #7, #8 | All 7+ SQL files in `supabase/migrations/*.sql` pass `auditMigrationIdempotency()` with **0 violations** (permanently eliminating `42P07`/`42710`/`42723`/`42701`/`42704`). |
| `T1.10.3` | 10: DB/CI | #4, #7 | `supabase/tests/run.sh` runs migrations TWICE (double-run idempotency gate) and isolates each `*.test.sql` DB; `supabase/tests/stub.sql` adds `email` & `raw_user_meta_data` on `auth.users`. |
| `T1.10.4` | 10: DB/CI | #5 | `.github/workflows/supabase-migrations.yml` exists with `push` (`main`, `supabase/migrations/**`) + `workflow_dispatch` (`dry_run`, `repair_legacy`), runs `supabase/tests/run.sh` before deploy, uses `supabase/setup-cli`, `supabase link`, and `supabase db push`. |
| `T1.10.5` | 10: DB/CI | #5, #6 | `.github/workflows/local-release.yml` builds with `VITE_APP_MODE=local` and packages Local Edition release; `.github/workflows/ci.yml` runs `apt-get update` before `apt-get install ... postgresql`. |
| `T1.10.6` | 10: DB/CI | #5 | Repo docs document the 3 GitHub Secrets (`SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_ID`, `SUPABASE_DB_PASSWORD`) cleanly for the user; zero paid billing/telemetry SDKs in workspace `package.json` files. |

---

#### Tier 2: Boundary, Corner Cases, Negative & Security Tests (60 Tests)

##### `apps/web/e2e/suite/tier2-landing-auth-rbac.test.ts` (18 tests: Areas 1, 2, 3)

| ID | Area | Test Assertion (Boundary / Negative / Security) |
|---|---|---|
| `T2.1.1` | 1 | `HeroFace3D` renders safely when `WebGL2RenderingContext` is undefined (Node SSR / fallback mode) with zero errors. |
| `T2.1.2` | 1 | Neither EN nor PL `WelcomePage` contains `"Cloud Pro (Planned)"`, `"No checkout yet"`, subscription price traps (`$24.99`/`$49.99`), or insecure `http://` external asset links. |
| `T2.1.3` | 1 | `readLocale` falls back to `"en"` on invalid/unknown locale strings (`"fr"`, `""`, `null`) and cold SSR renders English cleanly. |
| `T2.1.4` | 1 | Unknown route `/no-such-page-e2e-999` matches catch-all `*` and renders `NotFound` cleanly without leaking stack traces. |
| `T2.1.5` | 1 | `apps/web/index.html` contains zero `maximum-scale`, `user-scalable=no`, `user-scalable=0`, `noindex`, or `nofollow`. |
| `T2.1.6` | 1 | `WelcomePage`, `PrivacyPage`, and `TermsPage` preserve 18+ age requirement and non-medical notice in EN & PL. |
| `T2.2.1` | 2 | In production mode, `isDevRoleSwitcherEnabled()` is strictly `false` and `setDevRoleOverride("admin")` cannot elevate `effectiveRole` to `"admin"`. |
| `T2.2.2` | 2 | Open-redirect protection: `setPostLoginRedirect` rejects/sanitizes `https://evil.com`, `//evil.com`, `javascript:alert(1)`, `data:text/html,x`, and `/\evil.com`. |
| `T2.2.3` | 2 | `pickCloudEnv` drops secret env vars (`SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_PASSWORD`, `OPENAI_API_KEY`) and `readCloudConfig` rejects `sb_secret_*`, `service_role` JWTs, and non-`*.supabase.co` URLs. |
| `T2.2.4` | 2 | Auth error descriptions handle `null`, `undefined`, `{}` (empty), rate-limit `429`, `weak_password`, `otp_expired`, and network errors gracefully without raw stack/code leaks. |
| `T2.2.5` | 2 | `suspended` and `banned` auth store states force `isAdmin === false`, `isModerator === false`, and render `/account` without throwing. |
| `T2.2.6` | 2 | Sign-up validation rejects missing 18+ GDPR consent (`ageConfirmed18Plus: false`), invalid usernames (`"a"`, `"../admin"`, `"UPPER CASE"`), and weak passwords (`< 8` chars). |
| `T2.3.1` | 3 | 3-layer anti-privilege-escalation SQL check: column `REVOKE UPDATE (role, status, status_reason, suspended_until)` + `protect_profile_privileged_columns` trigger + owner-only `UPDATE` RLS policy on `public.profiles`. |
| `T2.3.2` | 3 | Last-admin lock: `admin_set_user_role` SQL enforces `count(*) > 1` remaining admins check AND Local Sandbox `adminService` refuses demoting the sole remaining admin. |
| `T2.3.3` | 3 | Role hierarchy ceiling: `admin_set_user_role` requires `private.is_admin()` (blocks moderators), and `admin_set_user_status` forbids moderators from suspending/banning admins or other moderators. |
| `T2.3.4` | 3 | Auto-quarantine safety trigger on `moderation_reports` quarantines target content automatically when reason is `'minor_suspected'` or `'non_consensual'`. |
| `T2.3.5` | 3 | Regular `"user"` role or signed-out state renders an access-denied/unauthorized gate on `/admin` SSR — NEVER exposing admin mutation panels or user tables! |
| `T2.3.6` | 3 | `admin_audit_logs` has ZERO `UPDATE`/`DELETE` policies (append-only) and ALL `admin_*` + legacy `SECURITY DEFINER` helpers (`is_set_member`, `photo_visible_in_my_sets`, `path_visible_in_my_sets`) revoke execute from `PUBLIC` and `anon`. |

##### `apps/web/e2e/suite/tier2-engine-3d-ai.test.ts` (18 tests: Areas 4, 5, 6)

| ID | Area | Test Assertion (Boundary / Negative / Security) |
|---|---|---|
| `T2.4.1` | 4 | Pure vertical asymmetry (`+25px` Y shift on `pupil.l`/`exocanthion.l`, zero X shift) produces non-zero `symmetry.overall` deviation and score strictly `< 90` (proves 2D mirrored symmetry replaced horizontal-only flat plateau). |
| `T2.4.2` | 4 | Omitting `"trichion"` entirely from `frontSet()` still evaluates `harmony.morphologicalFaceIndex` to a finite value & score with zero `NaN`/`Infinity` anywhere in `computeAnalysis`. |
| `T2.4.3` | 4 | Stale `CalibrationModel` with `engineVersion: "0.7.0"` (or mutated profile weights) is rejected by version/profile calibration check; `applyCalibration` with `sex: null` returns `null`. |
| `T2.4.4` | 4 | `computeVisualCues` handles extreme dark/overexposed/uneven lighting and empty/NaN Lab arrays without throwing or emitting `NaN`, reporting reduced confidence/reliability. |
| `T2.4.5` | 4 | `psl` profile zeroes out duplicate extension metric weights (`interpupillaryFace`, `eyeWidthFace`, `palpebralHeight`, `noseToMouthWidth`, `chinShare`, `upperLipShare`); empty 0-photo analysis returns `display: null`, `partial: true`, zero crashes. |
| `T2.4.6` | 4 | Uniform scaling (`2.3×`) and translation (`+150, -80`) of all `FRONT_COORDS` leaves every Engine `1.0.0` ratio & angle metric invariant within `1e-4`. |
| `T2.5.1` | 5 | `stabilizeLandmarkFrames` handles empty input safely, single-frame passthrough cleanly, and rejects a `+400px` severe outlier frame in an 8-frame sequence (`< 5px` residual error from ground truth). |
| `T2.5.2` | 5 | `CANONICAL_FACE_TRIANGLES` contains zero out-of-bounds indices (`< 0` or `> 467`), zero degenerate triangles, and zero duplicate canonical triangle faces. |
| `T2.5.3` | 5 | `FaceMesh3D` SSR handles `mesh3d: undefined`, `mesh3d: []`, and missing `imageUrl` cleanly without throwing, disabling textured mode when `imageUrl` is absent. |
| `T2.5.4` | 5 | `describeCameraError` handles insecure HTTP context, `NotAllowedError`, `NotFoundError`, `NotReadableError`, `OverconstrainedError`, `SecurityError`, and `null` cleanly. |
| `T2.5.5` | 5 | `videoScanner.ts` rejects unsupported MIME types (`application/pdf`, `image/gif`), zero-byte files, and over-limit durations/sizes cleanly with structured user-facing errors. |
| `T2.5.6` | 5 | Zero references to `odml.pa.googleapis.com` across `apps/web/src/` and `apps/web/package.json`; `@mediapipe/tasks-vision` has no `^`/`~` range prefix. |
| `T2.6.1` | 6 | `runAnalysisAssistant` handles 0-landmark draft and front-only analysis cleanly (zero `NaN`, clear guidance on adding side profile). |
| `T2.6.2` | 6 | `answerAnalysisQuestion` handles `""`, whitespace, `<script>alert(1)</script>` (zero raw script echo), and surgical/prescription queries (explicit non-medical boundary) safely in EN & PL. |
| `T2.6.3` | 6 | `buildAppearanceBlueprint` with `visualCues: undefined` and minimal profile still produces all 7 pillars and valid `#RRGGBB` hex palette swatches with zero `undefined` leaks. |
| `T2.6.4` | 6 | `answerCoachQuestion` handles Polish diacritics and enforces non-medical safety boundaries on medication/surgery prompts while delivering face-shape-grounded grooming advice. |
| `T2.6.5` | 6 | `@facelab/ai/catalog` contains zero embedded credentials/keys in `PROVIDERS`, local/demo providers have `requiresKey: false`, and `supportsVision("unknown", "x") === false`. |
| `T2.6.6` | 6 | Unified AI Studio `/ai` & `/facegpt` SSR renders cleanly with zero saved analyses and zero `apps/api` server (no `"Failed to fetch"` crash). |

##### `apps/web/e2e/suite/tier2-social-invites.test.ts` (12 tests: Areas 7, 8)

| ID | Area | Test Assertion (Boundary / Negative / Security) |
|---|---|---|
| `T2.7.1` | 7 | Reel/video embed URL sanitizer rejects `javascript:`, `data:`, `http://`, and non-allowlisted spoofed hosts (`https://evil.com/youtube.com/embed/x`) while accepting valid YouTube Shorts / TikTok / Vimeo URLs. |
| `T2.7.2` | 7 | `feedService` & `forumService` reject empty post bodies, `> 2000` char posts, `> 6` tags, `> 4` media URLs, `< 4` char thread titles, and `< 10` char thread bodies. |
| `T2.7.3` | 7 | Social SQL enforces `not is_quarantined and not is_deleted` on public `SELECT` RLS, defines free-tier quota trigger (`<= 20` posts/24h, `<= 100` comments/24h, `<= 3` uploaded videos), and `CHECK (follower_id <> following_id)` on `user_follows`. |
| `T2.7.4` | 7 | Seed migration `20261217000000_seed_guides_and_products.sql` inserts ZERO fake rows into `social_posts`, `social_comments`, `forum_threads`, `forum_replies`, or `product_reviews`. |
| `T2.7.5` | 7 | `curated_products.info_url` SQL enforces `https://` check; `product_reviews` enforces `rating` in `1..5` & `unique (product_id, author_id)`; `catalogService` rejects out-of-range ratings (`0`, `6`) and empty reviews. |
| `T2.7.6` | 7 | `feedService` blocks self-follow (`followerId === followingId`); `/post/nonexistent-id` and `/forum/nonexistent-id` render clean not-found fallback in SSR without throwing. |
| `T2.8.1` | 8 | `inviteService` / `sharedSets` safely rejects empty, path-traversal (`../../etc/passwd`), XSS (`<script>`), and expired/unknown invite tokens (`valid: false` or safe error). |
| `T2.8.2` | 8 | `sharePhotoToGroup` rejects `consentToSet: false` (`consent_required`), `castGroupVote` rejects `winnerId === loserId`, and `leaveGroup` blocks owner from leaving (`owner_cannot_leave`). |
| `T2.8.3` | 8 | `preview_rating_set_invite` SQL body leaks ZERO `storage_path`, `set_photos`, `photos`, or member `email` fields. |
| `T2.8.4` | 8 | `rankSetPhotos` strictly ignores cross-sex votes and excludes uncompared photos while preserving separate per-sex Bradley-Terry rankings. |
| `T2.8.5` | 8 | `GroupsPage` SSR never exposes raw developer SQL pasting instructions (`SQL Editor → Run`, `20261206000000_shared_sets.sql`) in cloud-disabled or error states. |
| `T2.8.6` | 8 | Rendering `/invite/BAD!!<script>alert(1)</script>` in SSR escapes/rejects malicious token characters cleanly with zero raw `<script>` in HTML. |

##### `apps/web/e2e/suite/tier2-ux-infra.test.ts` (12 tests: Areas 9, 10)

| ID | Area | Test Assertion (Boundary / Negative / Security) |
|---|---|---|
| `T2.9.1` | 9 | `shareLink.ts` strips/rejects `data:image`, `javascript:`, `blob:`, control chars, invalid base64, and `> 8192` char tokens; `/share` never renders `<img`. |
| `T2.9.2` | 9 | `TrendChart` SSR handles `[]`, single point, all-`null` points, and extreme `[0, 50, 100]` series with zero `NaN` attributes and all SVG `y` coordinates within `[0, height]`. |
| `T2.9.3` | 9 | `globals.css` preserves `@media (prefers-reduced-motion: reduce)` and `@media (pointer: coarse)` 44px touch targets; `AppProviders.tsx` keeps `data-reduce-motion` binding. |
| `T2.9.4` | 9 | `readLocale` & `saveLocale` survive corrupt storage values (`"xx"`) and throwing `Storage` implementations with deterministic `"en"` fallback. |
| `T2.9.5` | 9 | Recursive scan across ALL `apps/web/src/**/*.tsx` (incl. all new M4/M5/M6 pages/components) finds ZERO raw `<select` or `type="file"` outside `components/ui/Controls.tsx`. |
| `T2.9.6` | 9 | Recursive scan across ALL `apps/web/src/**/*.{ts,tsx}` finds ZERO `/text-(faint|muted)\/\d+/` contrast regressions. |
| `T2.10.1` | 10 | Every file in `supabase/migrations/*.sql` matches `^\d{14}_[a-z0-9_]+\.sql$` with strictly increasing unique timestamps and non-empty SQL. |
| `T2.10.2` | 10 | Zero destructive `DROP TABLE` or `TRUNCATE` statements across all `supabase/migrations/*.sql` (protects live production data on `supabase db push`). |
| `T2.10.3` | 10 | RLS policies wrap `auth.uid()` inside `(select auth.uid())` initPlan caching, and critical FK columns (`photos.owner_id`, `rating_sets.owner_id`, `social_posts.author_id`, `forum_threads.author_id`, etc.) have indexes. |
| `T2.10.4` | 10 | `.github/workflows/supabase-migrations.yml` sets `concurrency:` with `cancel-in-progress: false`, gates deploy via `needs:` verify job, and supports `--dry-run`. |
| `T2.10.5` | 10 | `.github/workflows/local-release.yml` sets `VITE_APP_MODE: local` and never passes `SUPABASE_DB_PASSWORD` or `SUPABASE_ACCESS_TOKEN` into the web build step. |
| `T2.10.6` | 10 | Storage bucket DDL enforces Free-Tier safety caps: `avatars` `<= 512 KB` (images only), `social-media` `<= 10 MB` (allowlisted image/video MIME only), `photos` remains `public = false`. |

---

#### Tier 3: Cross-Feature Pairwise Combinations (18 Tests in `tier3-cross-feature.test.ts`)

| ID | Pairwise Combination | Real End-to-End Integration Assertion |
|---|---|---|
| `T3.1` | Engine `1.0.0` × Visual Cues × Analysis Assistant | `computeAnalysis` + `computeVisualCues` → `runAnalysisAssistant` reflects BOTH measured geometric halos/levers AND CIE Lab skin/contrast cues. |
| `T3.2` | Visual Cues × Appearance Coach × Routine Store | Warm high-contrast `VisualCueReport` → `buildAppearanceBlueprint` hex palette + 30/90-day roadmap → syncs habit into `useRoutineStore` and verifies persistence. |
| `T3.3` | Multi-Frame Stabilization × Engine `1.0.0` Scoring | 8 jittered frames → `stabilizeLandmarkFrames` → `computeAnalysis` produces finite scores closely matching ground-truth geometry. |
| `T3.4` | Canonical 468-pt Topology × `FaceMesh3D` v2 × i18n | `CANONICAL_FACE_TRIANGLES` validated mesh → `FaceMesh3D` SSR renders localized modes & disclaimer in both `"en"` and `"pl"`. |
| `T3.5` | Engine `1.0.0` × Share Link × PublicShare × Social `scan_share` | `computeAnalysis` → `scoreReportToSharePayload` → `/share#<token>` (zero `<img`) → publish `scan_share` post via `feedService` carrying score summary with zero photo data. |
| `T3.6` | Auth `?next=` × Invite `/invite/:token` × Friend Groups | Logged-out `/invite/A7K9M2P4` stores `?next` in `useAuthStore` → post-login consumes exact redirect → parses link via `inviteService` → joins group. |
| `T3.7` | App Mode (`prod` vs `local`) × Dev Role Switcher × Admin Panel | Local mode `setDevRoleOverride("admin")` unlocks `/admin` SSR; production mode disables switcher and blocks non-admin access. |
| `T3.8` | Social Feed × Moderation Report × Admin Quarantine | Create post in `feedService` → file report & quarantine via `adminService` → post disappears from public feed and `admin_audit_logs` records action. |
| `T3.9` | Forum Threads × Replies × Mark Solution × Search | Create 2 threads across categories in `forumService` → reply → mark solution → keyword search returns solved thread with accurate `replies_count`. |
| `T3.10` | Curated Guides × Step Checklists × Bilingual EN/PL | Load guides from `catalogService` → toggle step completion → progress persists & EN/PL titles/summaries/steps are both non-empty and distinct. |
| `T3.11` | Curated Products × Budget Filter × Community Reviews | Filter products by `budget_tier: "budget"` → submit 5★ and 3★ reviews from two users → `reviews_count` and recalculated `avg_rating` (`4.00`) stay exact. |
| `T3.12` | Sex-Specific Engine `1.0.0` × Assistant NLU × Polish Locale | `computeAnalysis` (`referenceSex: "female"`) → Polish question to `answerAnalysisQuestion` → grounded Polish answer reflecting female-reference scores. |
| `T3.13` | `simulate()` Sensitivity × Analysis Assistant Levers | Marginal `simulate()` deltas align with non-fixed (`changeability !== "fixed"`) addressable levers returned by `runAnalysisAssistant`. |
| `T3.14` | Dashboard Snapshots × 0–100 `TrendChart` × Progress Habits | 3 rising snapshots (`64, 71, 76`) + 7-day habit completions in `useRoutineStore` → `Dashboard` & `Progress` SSR render unclipped chart & accurate streak. |
| `T3.15` | RBAC SQL × Social Platform SQL Cross-Migration Integrity | All 7+ SQL migrations analyzed together: every FK resolves to a declared table and social write policies enforce `private.is_active_account()`. |
| `T3.16` | Unified AI Studio `/ai` × `/analysis/:id/ai` × Coach Profile Store | Updating `useCoachProfileStore` feeds cleanly into `/ai` and `/analysis/test-id/ai` SSR without `"AI is off"` dead-ends. |
| `T3.17` | Consolidated Navigation × Keyboard `GO_TO_ROUTES` × Router | Every primary nav `href` AND every `GO_TO_ROUTES` target resolves to a real non-catch-all route in `router.tsx`. |
| `T3.18` | `vercel.json` Camera Policy × `VIDEO` Runner × MediaPipe Pin | `vercel.json` `camera=(self)` + `videoDetection.ts` (`VIDEO` mode) + exact `0.10.35` pin + `GuidedCamera` SSR sweep UI form a consistent camera pipeline. |

---

#### Tier 4: Real-World End-to-End Application Scenarios (10 Scenarios in `tier4-e2e-scenarios.test.ts`)

1. **`T4.1` — Beginner Discovery → Sign-Up → Stabilized Scan → 3D & AI Glow-Up Plan (EN)**: `/welcome` → `/auth?mode=signup` (18+ consent) → `stabilizeLandmarkFrames` → `computeAnalysis` (`1.0.0`) + `computeVisualCues` → `FaceMesh3D` v2 → `runAnalysisAssistant` + `answerAnalysisQuestion` → `buildAppearanceBlueprint` → 1-click habit sync to `useRoutineStore`.
2. **`T4.2` — Complete Polish-Language User Journey (`PL`)**: Toggle `useLocaleStore` to `"pl"` → render `/welcome`, `/auth`, `/new`, `/ai`, `/community`, `/groups`, `/progress`, `/account`, `/settings` → run Analysis Assistant & Glow-Up Coach Q&A in Polish → browse Polish Guides & Products → verify end-to-end Polish parity (restoring `"en"` in `finally`).
3. **`T4.3` — Multi-Angle Front + Side Analysis → Male vs Female Reference → Zero-Photo Share Card → Social `scan_share`**: Full front+side `computeAnalysis` (`male` vs `female`) → `shareCardSvg` + `encodeSharePayload` → `/share#<token>` (zero `<img`) → post `scan_share` to `feedService` cleanly.
4. **`T4.4` — Viral Friend Group Invite Link Flow**: Create group & `/invite/<CODE>` link → logged-out recipient renders `/invite/<CODE>` preview → `?next=` saved & consumed on login → normalized link joins group → explicit consent photo share + pairwise vote → Bradley-Terry ranking + `storage.download()` RLS invariant verified.
5. **`T4.5` — Full Community Creator Journey**: Publish `before_after` post + sanitized YouTube Shorts `reel` → like & comment → create Forum thread, reply, mark solution → check off Curated Guide steps → submit Curated Product review → verify all feed/forum/guide/product counters and ratings stay consistent.
6. **`T4.6` — Moderator Safety & Auto-Quarantine Workflow**: Report offensive/unsafe post (`minor_suspected`) → verify auto-quarantine rule → Moderator opens `/admin` → resolves report with audit log entry → verify moderator cannot promote to admin or ban an admin.
7. **`T4.7` — Admin Platform Governance Workflow**: Admin opens `/admin` → reads dashboard KPIs → searches users → promotes user to `moderator` → suspends spammer → checks append-only audit log → verifies last-admin lockout protection prevents self-demotion of sole admin.
8. **`T4.8` — 6-Week Glow-Up Progress & Habit Tracking Journey**: 3 sequential snapshots (`61 → 69 → 75`) + 7-day habit check-ins → `computeStreak` & `weeklyCompletionRate` exact → `Dashboard` & `Progress` SSR render unclipped 0–100 `TrendChart` and streak cards.
9. **`T4.9` — Commercial Launch & Zero-Cost Compliance Gate**: End-to-end check across `vercel.json` (`camera=(self)`), `index.html` (public SEO + pinch-zoom), `.gitignore` (`.agents/`), WCAG AA contrast (3 themes), zero raw controls, plain-language defaults, MediaPipe `0.10.35` pin, zero paid SDKs, and CI/migration/release workflows.
10. **`T4.10` — Full Database Migration Idempotency & RLS Pipeline Gate**: Runs complete cross-file SQL schema/idempotency/RBAC/social/seed/test-runner verification across all `supabase/migrations/*.sql`, `supabase/tests/*.sql`, and `supabase/tests/run.sh` (always strictly enforced — zero vacuous skips!), AND when local Postgres binaries exist (`PG_BIN` or `/usr/lib/postgresql/*/bin/initdb`), also executes `bash supabase/tests/run.sh` directly and asserts exit code `0` + `"supabase tests passed"`.

---

#### Real Headless Chrome E2E Harness (`apps/web/e2e/suite/browser-e2e.mjs`)
- Launches `vite preview --host 127.0.0.1 --port <freePort> --strictPort` serving `apps/web/dist` (or connects to `FACELAB_BASE_URL`), cleans up server in `finally`.
- Connects `puppeteer-core` via CDP to `/usr/bin/google-chrome` (with `--no-sandbox --disable-setuid-sandbox --disable-dev-shm-usage` + SwiftShader WebGL flags), cleans up browser in `finally`.
- Writes screenshots to `mkdtempSync(path.join(os.tmpdir(), "facelab-e2e-"))` and removes temp dir in `finally` unless `KEEP_SCREENSHOTS=1` (zero repo pollution!).
- Uses `globalThis.document` / `globalThis.window` inside `page.evaluate()` so ESLint 10 (`globals.node` on `*.mjs`) passes with zero warnings/errors!
- Verifies **Desktop (`1440×900`)**, **Mobile (`390×844`)**, and **Compact Mobile (`375×812`)**:
  - Zero uncaught `pageerror`, zero `console.error`, zero `RouteError` screens.
  - Zero horizontal overflow (`scrollWidth <= innerWidth + 1`) on `/welcome`, `/auth`, `/app`, `/new`, `/ai`, `/community`, `/invite/DEMO1234`, `/progress`, `/settings`.
  - Real interactive DOM flows: Landing CTAs, EN/PL locale switcher flipping `document.documentElement.lang` & body text, Auth Sign In/Sign Up form interaction, Top/Bottom navigation transitions, AI Studio Analysis Assistant ↔ Glow-Up Coach tab switching, Community 5-tab switching (verifying zero `"Coming in Stage 5+"`), and `/invite/DEMO1234` preview rendering.

---

## 3. Caveats

### Subtle Anti-Brittleness & Toolchain Traps (Mandatory Checklist for Test-Writer)

1. **`apps/web/tsconfig.json` includes `"e2e"`**: NEVER use static `import` for M2–M6 files that do not exist yet — ALWAYS use `loadRequiredModule()` (`existsSync` assertion + `vi.importActual`).
2. **Never use `/* @vite-ignore */` on `.ts`/`.tsx` files**: It bypasses Vitest's SSR transform runner and fails on JSX and `@/` aliases. Use `vi.importActual<Record<string, unknown>>(toVitestSpecifier(path))` instead.
3. **Define `__FACELAB_CLOUD__` & `react()` in `vitest.suite.config.ts`**: Without `define: { __FACELAB_CLOUD__: JSON.stringify({}) }`, importing anything touching `src/lib/supabase.ts:4` throws `ReferenceError`.
4. **ESLint 10 `globals.node` on `browser-e2e.mjs`**: Never reference bare `window` or `document` inside `page.evaluate()` in `.mjs` files — always use `globalThis.window` / `globalThis.document`, or `pnpm lint` will fail with `no-undef`.
5. **Zero `any`, zero control-char regexes, zero useless assignments**: ESLint 10 + `typescript-eslint` strict rules apply to every file under `apps/web/e2e/suite/`. Use `unknown` + typed narrowing helpers in `helpers/contracts.ts`, `charCodeAt` instead of control-char regexes, and Prettier (`printWidth: 120`, double quotes, semicolons, trailing commas).
6. **`@facelab/domain` and `@facelab/ai` have NO root `.` export**: Always import explicit subpaths (`@facelab/domain/analysis/compute`, `@facelab/ai/catalog`).
7. **React Router `lazy` routes & `<Navigate>` in Node SSR**: `<MemoryRouter><Routes>` does not run `route.lazy()`, and `<Navigate>` returns `""` in `renderToString`. Use `matchRoutes` + `await route.lazy()` (plus `createStaticHandler` to detect loader `302` redirects) in `helpers/ssr.ts`, and verify full client redirect navigation in `browser-e2e.mjs`.
8. **Avoid brittle marketing prose or internal helper coupling**: Assert exact symbols ONLY where locked by `PROJECT.md § Interface Contracts`; assert semantic regexes, structural HTML elements (`<canvas`, `<form`, `type="email"`, `href="..."`), EN≠PL behavioral parity, and mathematical/security invariants elsewhere.
9. **Flexible property normalization for new M2/M3 return objects**: Where `PROJECT.md` specifies the function name (`stabilizeLandmarkFrames`, `runAnalysisAssistant`, `buildAppearanceBlueprint`, `feedService`, etc.) without locking every inner field key, normalize documented field aliases in `helpers/contracts.ts` while strictly rejecting empty/stub/NaN results.
10. **Strict test isolation for Zustand stores & `localStorage`**: Always reset `useLocaleStore` (`"en"`), `useAuthStore` (clear dev role override), `useRoutineStore`, `useCoachProfileStore`, and storage in `afterEach`/`finally`.
11. **SQL comment & dollar-quote awareness**: Strip `--` / `/* */` comments and respect `$$...$$` / `$tag$...$tag$` blocks in `helpers/sql.ts` so idempotency checks never trigger false positives on comments or function bodies.
12. **`storage.download()` RLS invariant overrides Survey 3**: `PROJECT.md:18,42,63,98,134` explicitly preserves `groups.test.tsx:215-278` (`storage.download()` + `URL.revokeObjectURL`, NEVER `createSignedUrls`). Assert this strictly in `T1.8.5`.
13. **Node `node_modules` concurrency**: M1 runs `pnpm install --frozen-lockfile` concurrently; wait until `node_modules` exists before running `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, and `vitest run --config e2e/suite/vitest.suite.config.ts`.

---

## 4. Conclusion

1. **Architecture Ready for Immediate Implementation**: The isolated `apps/web/e2e/suite/` layout (`vitest.suite.config.ts` + 7 strict-typed helpers + 10 Vitest test files totaling **148 tests** across Tiers 1–4 + `browser-e2e.mjs`) provides **100% traceability** to `ORIGINAL_REQUEST.md`, `PROJECT.md § Feature Inventory` (#1–#30), and all 10 Major Feature Areas in `SCOPE.md`.
2. **Zero Regressions, Zero Tautologies, Progressive Verification**:
   - Compiles, typechecks, lints, formats, and leaves `pnpm test` 100% green immediately on day 1 before M1–M6 land.
   - Produces genuine, informative failures today for every missing M1–M6 feature, and turns cleanly green progressively as Wave 1 (M1) → Wave 2 (M2, M3) → Wave 3 (M5, M6) → Wave 4 (M4) complete.
   - Enables strict sequential Final Milestone verification: Tier 1 (60) → Tier 2 (60) → Tier 3 (18) → Tier 4 (10) → Headless Chrome Desktop & Mobile (`browser-e2e.mjs`).

---

## 5. Verification Method

Once the Test-Writer creates `apps/web/e2e/suite/**` and `node_modules` is present from M1, verify all invariants with:

```bash
# 1. Zero regressions to repo CI gates (MUST ALL EXIT 0)
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test

# 2. Verify E2E suite executes cleanly with ZERO syntax/config/crash errors and genuine assertions
pnpm --filter @facelab/web exec vitest run --config e2e/suite/vitest.suite.config.ts e2e/suite/tier1-
pnpm --filter @facelab/web exec vitest run --config e2e/suite/vitest.suite.config.ts e2e/suite/tier2-
pnpm --filter @facelab/web exec vitest run --config e2e/suite/vitest.suite.config.ts e2e/suite/tier3-
pnpm --filter @facelab/web exec vitest run --config e2e/suite/vitest.suite.config.ts e2e/suite/tier4-

# 3. Verify browser-e2e.mjs syntax & execution (once `pnpm build` exists)
node --check apps/web/e2e/suite/browser-e2e.mjs
node apps/web/e2e/suite/browser-e2e.mjs

# 4. Anti-tautology static audit (MUST return 0 matches inside apps/web/e2e/suite/)
grep -rn "expect(true).toBe(true)\|\.skip(\|skipIf(" apps/web/e2e/suite/ || echo "CLEAN: zero tautologies/skips"
```

**Invalidation Conditions:**
- If M2–M6 alter any locked file path or symbol in `PROJECT.md § Interface Contracts`, `PROJECT.md` and the corresponding contract entry in `apps/web/e2e/suite/` must be updated in lockstep.
- If `apps/web/tsconfig.json` or `eslint.config.mjs` rules change, re-run `pnpm lint && pnpm format:check && pnpm typecheck` immediately.
