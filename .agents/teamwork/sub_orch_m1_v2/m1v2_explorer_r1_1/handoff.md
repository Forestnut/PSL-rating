# M1 Explorer 1 Handoff Report (`m1v2_explorer_r1_1`) — Infra, Web Config, Workflows, Formatting & Docs

**Executive Summary:** Every M1 infrastructure, web configuration, CI/CD workflow, formatting/linting, packaging, and documentation target has been audited line-by-line against the actual repository files, tests, and GitHub Actions run logs (`#49109723517`). No hidden test regressions block the M1 edits (`index-html.test.ts` does not assert `robots`/`noindex`; `dependency-pin.test.ts` will activate full WASM byte-parity checks once `pnpm install --frozen-lockfile` runs `sync-mediapipe.mjs`). Critical implementation details uncovered: (1) `node_modules` and `apps/web/public/mediapipe/wasm` are currently absent on disk and require `pnpm install --frozen-lockfile`; (2) `vercel.json` has no CSP header (and M1 should NOT add one yet because of the inline theme script in `index.html:12-24` and upcoming media/AI origins) — only line 57 needs `camera=(self)`; (3) `apps/web/dist/` is a History-API SPA with root-relative asset/WASM paths, so `.github/workflows/local-release.yml` MUST bundle a zero-dependency Node SPA launcher (`start-local.mjs`) + Windows/Unix scripts alongside `dist/` so the Local Testing Edition genuinely runs out of the box; and (4) `apt-cache policy postgresql` shows `16+257build1.1` in Ubuntu Noble's cache on this VM.

---

## 1. Observation

### 1.1 `.gitignore`
- **File:** `/home/antigravity/Forestnut/PSL-rating/.gitignore` (28 lines).
- **Exact current layout:**
  - `L1–13`: `node_modules/`, `.next/`, `out/`, `dist/`, `coverage/`, `*.tsbuildinfo`, `next-env.d.ts`, `.env`, `.env.local`, `.data/`, `**/public/mediapipe/`, `**/public/models/`, `.DS_Store`
  - `L15–16`: `# server-side credential vault (never commit)` / `.facelab/`
  - `L18–20`: `# browser harness: downloaded fixtures, rendered images, screenshots and reports` / `**/e2e/.cache/` / `**/e2e/.artifacts/`
  - `L22–24`: `# datasets for the evaluations (CC-BY / research data): never in the repository` / `datasets/` / `*.zip`
  - `L26–27`: `__pycache__/` / `.pytest_cache/`
- **Current `git status --short`:** `?? .agents/` and `?? PROJECT.md`.
- **Clean insertion point:** Append after `L27` (preserving the file's grouped comment style):
  ```gitignore
  # local agent coordination artifacts (never commit)
  .agents/
  ```

### 1.2 `vercel.json`
- **File:** `/home/antigravity/Forestnut/PSL-rating/vercel.json` (63 lines).
- **Build & output (`L3–5`):**
  - `installCommand`: `"pnpm install --frozen-lockfile"`
  - `buildCommand`: `"pnpm --filter @facelab/web build"`
  - `outputDirectory`: `"apps/web/dist"`
- **Rewrites (`L6–11`):**
  - `source`: `"/((?!api/).*)"` → `destination`: `"/index.html"` (already routes all SPA paths including `/auth`, `/invite/:token`, `/community`, `/post/:postId`, `/forum/:threadId`, `/admin` cleanly to `index.html`).
- **Headers (`L12–61`):**
  - `L13–21`: `/assets/(.*)` → `Cache-Control: public, max-age=31536000, immutable`
  - `L22–30`: `/mediapipe/(.*)` → `Cache-Control: public, max-age=604800, stale-while-revalidate=2592000`
  - `L31–39`: `/(favicon.svg|icon-192.png|icon-512.png|icon-maskable-512.png|apple-touch-icon.png|og-image.png|manifest.webmanifest)` → `Cache-Control: public, max-age=86400, stale-while-revalidate=604800`
  - `L40–60`: `/(.*)` →
    - `L44–45`: `X-Content-Type-Options: nosniff`
    - `L48–49`: `Referrer-Policy: strict-origin-when-cross-origin`
    - `L52–53`: `X-Frame-Options: DENY`
    - `L56–57`: `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`
- **CSP status:** No `Content-Security-Policy` header exists in `vercel.json`.
- **Exact M1 edit:** Change ONLY `vercel.json:57` from:
  ```json
  "value": "camera=(), microphone=(), geolocation=(), payment=()"
  ```
  to:
  ```json
  "value": "camera=(self), microphone=(), geolocation=(), payment=()"
  ```
  (Prettier checks `vercel.json`; 2-space indent, double quotes, trailing newline remain valid.)

### 1.3 `apps/web/index.html`, `index-html.test.ts` & `dependency-pin.test.ts`
- **`apps/web/index.html` (51 lines):**
  - `L5`: `<meta name="viewport" content="width=device-width, initial-scale=1" />`
  - `L6`: `<meta name="theme-color" content="#f5f5f7" />`
  - `L7`: `<meta name="robots" content="noindex, nofollow" />` ← **Target line to remove in M1.**
  - `L8–11`: `<meta name="description" ... />`
  - `L12–24`: Inline IIFE reading `localStorage.getItem("facelab.theme")` (`light` | `dark` | `warm`) to set `data-theme` and sync `meta[name="theme-color"]`.
  - `L25–44`: `<title>`, icon links (`/favicon.svg`, `/icon-192.png`, `/apple-touch-icon.png`), `/manifest.webmanifest`, `application-name`, `apple-mobile-web-app-title`, Open Graph (`og:type`, `og:site_name`, `og:title`, `og:description`, `og:image="%SITE_URL%/og-image.png"`, `og:image:width/height`), and Twitter Card (`twitter:card="summary_large_image"`, `twitter:title`, `twitter:image="%SITE_URL%/og-image.png"`).
- **`apps/web/tests/index-html.test.ts` (38 lines) — Complete assertion inventory:**
  1. `L7–11` (`"lets a person pinch-zoom (WCAG 1.4.4)"`): parses `/<meta name="viewport" content="([^"]*)"/`, asserts `toContain("width=device-width")` and `.not.toMatch(/maximum-scale|user-scalable\s*=\s*(no|0)/)`.
  2. `L13–24` (`"has an icon, a manifest and a link preview"`): asserts `html` contains all 6 exact strings: `'rel="icon"'`, `'rel="apple-touch-icon"'`, `'rel="manifest"'`, `'property="og:title"'`, `'property="og:image"'`, `'name="twitter:card"'`.
  3. `L26–36` (`"points at files that exist"`): asserts `readFileSync` succeeds for 5 files under `apps/web/public/`: `favicon.svg`, `icon-192.png`, `apple-touch-icon.png`, `og-image.png`, `manifest.webmanifest` (all 5 verified present on disk via `ls -la apps/web/public`).
  - **Confirmed:** Zero assertions on `robots` or `noindex` anywhere in `apps/web/tests/` (verified via `grep -rn`). Deleting `apps/web/index.html:7` keeps `index-html.test.ts` 100% green.
- **`apps/web/tests/dependency-pin.test.ts` (80 lines) — Complete assertion inventory:**
  1. `L24–30`: `apps/web/package.json` `dependencies["@mediapipe/tasks-vision"]` === `"0.10.35"` matching `/^\d+\.\d+\.\d+$/`.
  2. `L32–42`: Root `pnpm-lock.yaml` `apps/web:` importer specifies `specifier: 0.10.35` and `version: 0.10.35`, with exactly one resolved integrity hash (`sha512-...`).
  3. `L47–66` (`it.skipIf(!installed)`): verifies `apps/web/node_modules/@mediapipe/tasks-vision/package.json` version === `"0.10.35"`, exactly `8` files matching `/\.(mjs|cjs|js|wasm)$/` across package root + `wasm/`, and none contain `"odml.pa.googleapis.com"`.
  4. `L70–78` (`it.skipIf(!installed || !existsSync(served))`): verifies `apps/web/public/mediapipe/wasm` contains the exact sorted filenames and byte-identical contents of `apps/web/node_modules/@mediapipe/tasks-vision/wasm`.

### 1.4 Packages, Prettier, ESLint, Vite & Disk State
- **Workspace packages (`pnpm-workspace.yaml:1–7`):**
  - `apps/*` (`@facelab/web`, `@facelab/api`), `packages/*` (`@facelab/domain`, `@facelab/ai`).
  - `onlyBuiltDependencies: [esbuild]` (pnpm 10 restricts third-party dep build scripts, while workspace script `apps/web/package.json:21` `"postinstall": "node scripts/sync-mediapipe.mjs"` STILL executes during `pnpm install --frozen-lockfile`, confirmed in CI run `#49109723517`).
- **Root `package.json` (41 lines):**
  - `packageManager`: `"pnpm@10.28.0"`, `engines.node`: `">=22"`, `type`: `"module"`.
  - Scripts: `lint` (`eslint .`), `format` (`prettier --write .`), `format:check` (`prettier --check .`), `typecheck` (`pnpm -r typecheck`), `test` (`pnpm -r test`), `build` (`pnpm -r build` → runs `apps/api` `tsup` producing `apps/api/dist/main.js` + `apps/web` `vite build` producing `apps/web/dist/`).
  - DevDependencies (`L30–39`): `@eslint/js ^10.0.1`, `eslint ^10.16.0`, `eslint-config-prettier ^10.1.9`, `eslint-plugin-react-hooks ^7.1.1`, `globals ^17.15.0`, `prettier ^3.10.2`, `typescript ^5.9.3`, `typescript-eslint ^8.74.0`. **No Prettier plugins installed.**
- **Prettier config (`.prettierrc.json:1–7`, `.prettierignore:1–13`):**
  - `.prettierrc.json`: `printWidth: 120`, `semi: true`, `singleQuote: false`, `trailingComma: "all"`.
  - `.prettierignore`: `node_modules/`, `.next/`, `out/`, `dist/`, `coverage/`, `public/`, `pnpm-lock.yaml`, `e2e/.cache/`, `e2e/.artifacts/`, `packages/domain/tests/golden/`, `*.md`, `datasets/`.
  - **File-extension scan behavior of `pnpm format:check` (`prettier --check .`):**
    | File / Pattern | Checked by `prettier --check .`? | Checked by `eslint .`? | Notes |
    |---|---|---|---|
    | `vercel.json` (`.json`) | **YES** | No | Must match 2-space JSON, `printWidth: 120`, trailing LF |
    | `apps/web/index.html` (`.html`) | **YES** | No | Must match Prettier HTML formatting |
    | `.github/workflows/*.yml` | Skipped by default glob (dot-dir `.github/`), **but keep Prettier-clean 2-space YAML** | No | Non-dot `.yaml` like `pnpm-workspace.yaml` IS checked |
    | `docs/*.md` (`.md`) | **NO** (`*.md` in `.prettierignore:11`) | No | Safe for rich EN/PL markdown tables & fences |
    | `supabase/config.toml` (`.toml`) | **NO** (no TOML parser/plugin) | No | Valid TOML syntax verified by Supabase CLI |
    | `supabase/migrations/*.sql`, `supabase/tests/*.sql` | **NO** (no SQL parser/plugin) | No | Verified by Postgres `supabase/tests/run.sh` |
    | `supabase/tests/run.sh` (`.sh`) | **NO** (no shell parser/plugin) | No | Keep executable bit `0755` (`-rwxr-xr-x`) |
    | `.agents/**` | **NO** (dot-dir + `.md` ignored) | No | Also added to `.gitignore` in M1 |
- **ESLint config (`eslint.config.mjs:1–45`):**
  - Ignores `**/node_modules/`, `**/.next/`, `**/out/`, `**/dist/`, `**/coverage/`, `**/public/`, `**/e2e/.cache/`, `**/e2e/.artifacts/`, `**/next-env.d.ts`.
  - Applies `js.configs.recommended`, `...tseslint.configs.recommended`, `react-hooks` (`rules-of-hooks: error`, `exhaustive-deps: warn`), `@typescript-eslint/no-unused-vars` (ignoring `^_`), and `eslint-config-prettier` to `**/*.{ts,tsx}` and `**/*.{js,mjs,cjs}`.
- **Current disk state (verified via `ls -ld`):**
  - `node_modules`: **absent**
  - `apps/web/node_modules`: **absent**
  - `apps/web/public/mediapipe` and `apps/web/public/mediapipe/wasm`: **absent**
  - **Action required in M1:** Run `pnpm install --frozen-lockfile` (does NOT touch `package.json` or `pnpm-lock.yaml`; triggers `apps/web/scripts/sync-mediapipe.mjs` copying `@mediapipe/tasks-vision@0.10.35` WASM files into `apps/web/public/mediapipe/wasm/`).
- **VM Postgres & Docker readiness (read-only probe):**
  - `apt-cache policy postgresql` → `Installed: (none)`, `Candidate: 16+257build1.1` from `http://us-central1.gce.archive.ubuntu.com/ubuntu noble-updates/main amd64 Packages`.
  - Docker server `29.10.0` is running.
- **`apps/web/vite.config.ts` (73 lines) & `apps/web/dist/` build layout:**
  - `L16–21, L38`: `pickCloudEnv(loadEnv(..., ["FACELAB_SUPABASE_", "FACELAB_AUTH_"]))` injects ONLY `FACELAB_SUPABASE_URL`, `FACELAB_SUPABASE_ANON_KEY`, `FACELAB_AUTH_GOOGLE` into `__FACELAB_CLOUD__` (verified against `apps/web/tests/cloud-config.test.ts:49–64`).
  - `L26–35`: `%SITE_URL%` in `index.html` is replaced by `FACELAB_SITE_URL` or `https://${VERCEL_PROJECT_PRODUCTION_URL}`, or `""` when unset.
  - `L44–67`: Outputs to `apps/web/dist/` with `sourcemap: true`, `vendor-react` & `vendor-motion` chunks, bundled `@fontsource-variable/inter` and `@fontsource/jetbrains-mono` font files, plus everything in `apps/web/public/**` (icons, `manifest.webmanifest`, `og-image.png`, and `mediapipe/wasm/*` created by `sync-mediapipe.mjs`).
  - **Standard Vite env prefix:** `envPrefix` is NOT overridden, so passing `VITE_APP_MODE=local` in the build environment automatically binds `import.meta.env.VITE_APP_MODE === "local"` without modifying `vite.config.ts` or `pickCloudEnv` (and succeeds cleanly in M1 even before M3 introduces `appMode.ts`).
  - **Model file note (`apps/web/src/lib/detection.ts:4–7`, `README.md:42–49`):** `face_landmarker.task` is NOT vendored in git; at runtime the app checks `/models/face_landmarker.task` first and falls back to Google's model CDN (or manual landmark placement offline).

### 1.5 `.github/workflows/ci.yml`, GitHub Secrets & Existing CI Behavior
- **Existing workflow:** Only `.github/workflows/ci.yml` (49 lines) exists in `.github/workflows/`.
  - `on`: `pull_request:` and `push: branches: [main]`.
  - `concurrency`: `group: ci-${{ github.ref }}`, `cancel-in-progress: true`.
  - `permissions`: `contents: read`.
  - Job `check` (`runs-on: ubuntu-latest`, `timeout-minutes: 20`): `actions/checkout@v6`, `pnpm/action-setup@v4`, `actions/setup-node@v6` (`node-version: 22`, `cache: pnpm`), `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm build`.
  - Job `database` (`runs-on: ubuntu-latest`, `timeout-minutes: 10`): `actions/checkout@v6`, `sudo apt-get install -y --no-install-recommends postgresql` (**missing `sudo apt-get update` before install at `L46`!**), `supabase/tests/run.sh`.
- **GitHub Secrets (`gh secret list`):** Only `SUPABASE_DB_URL` (`2026-11-30T23:22:36Z`, unused by any workflow). None of `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_ID`, `SUPABASE_DB_PASSWORD` are configured yet.
- **`supabase/tests/run.sh` permissions:** `-rwxr-xr-x` (`0755`). Since `ci.yml:48` invokes `supabase/tests/run.sh` directly, the executable bit MUST be preserved when `run.sh` is edited in M1.

### 1.6 `docs/cloud-setup.md` & `docs/deploy.md`
- **`docs/cloud-setup.md` (100 lines, Polish):**
  - `L5–19`: Only documents `photos`, `comparisons`, and `20261207000000_limits_and_account_deletion.sql`.
  - `L21–35`: Recommends manual SQL Editor ("Droga B") or Supabase GitHub integration ("Droga A") and warns that manual execution crashes on `create table`.
  - `L54`: Outdated note saying account deletion must be done manually in dashboard.
  - `L57–66`: Outdated section calling shared sets "jeszcze niewłączony / nie musisz jej uruchamiać".
  - `L76, L80`: Lists `https://facelab-alpha.vercel.app/account` and `http://localhost:3000/account` instead of wildcard `/**` redirect URLs (whereas `docs/deploy.md:44` already uses `https://facelab-alpha.vercel.app/**` and `http://localhost:3000/**`).
  - `L67–99`: Accurate Google OAuth setup steps, Free Tier SMTP limitations, and `supabase/email-templates/` guide — MUST be preserved.
- **`docs/deploy.md` (78 lines, Polish):** Read-only reference (NOT in M1 Owned Files per `SCOPE.md`). Documents Vercel Hobby setup, `vercel.json` build config, wildcard Supabase Redirect URLs (`/**`), and `scripts/vercel-retention.sh`.

---

## 2. Logic Chain

1. **Production Camera & SEO Fixes (`vercel.json:57` + `apps/web/index.html:7`):**
   - `vercel.json:57` currently blocks `getUserMedia()` on `https://facelab-alpha.vercel.app` via `camera=()`. Changing ONLY `camera=()` → `camera=(self)` enables live 2D/3D camera scanning while keeping `microphone=()`, `geolocation=()`, `payment=()`, `X-Frame-Options: DENY`, `Referrer-Policy`, and `X-Content-Type-Options: nosniff` intact.
   - Deferring CSP out of M1 avoids breaking the inline theme script (`index.html:12–24`), MediaPipe WASM (`'wasm-unsafe-eval'`), and upcoming M5/M6 video embeds/AI providers.
   - Removing `apps/web/index.html:7` (`<meta name="robots" content="noindex, nofollow" />`) unblocks indexing for the public landing page while keeping all 3 tests in `apps/web/tests/index-html.test.ts` green.

2. **CI Hardening & Automated Supabase Migration Pipeline (`ci.yml` + `supabase-migrations.yml`):**
   - Adding `sudo apt-get update &&` before `sudo apt-get install -y --no-install-recommends postgresql` in `.github/workflows/ci.yml:46` prevents stale apt index 404 failures on `ubuntu-latest`.
   - For `.github/workflows/supabase-migrations.yml`:
     - **Triggers:** `push` to `main` on `paths: ["supabase/migrations/**", "supabase/config.toml", ".github/workflows/supabase-migrations.yml"]` + `workflow_dispatch` with `dry_run: boolean` (default `false`) and `repair_legacy: boolean` (default `false`).
     - **Concurrency:** `group: supabase-migrations-prod`, `cancel-in-progress: false` (never interrupt an active schema push).
     - **Job 1 (`verify`, `permissions: contents: read`):** Installs Postgres (`sudo apt-get update && sudo apt-get install -y --no-install-recommends postgresql`) and executes `supabase/tests/run.sh` (Pass 1 clean apply + Pass 2 idempotency re-apply + Pass 3 isolated RLS test DBs) BEFORE touching production.
     - **Job 2 (`deploy`, `needs: verify`):**
       1. Validates `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_ID`, `SUPABASE_DB_PASSWORD` via `env:` (never direct `${{ secrets.* }}` shell interpolation). If any are missing: writes a bilingual EN/PL setup checklist to `$GITHUB_STEP_SUMMARY` pointing to `docs/migrations-setup.md`; exits `0` gracefully with `ready=false` on `push` so unrelated merges stay green, and exits `1` loudly on manual `workflow_dispatch`.
       2. Runs `supabase/setup-cli@v1` (`version: latest`).
       3. Links project via `supabase link --project-ref "$SUPABASE_PROJECT_ID" --password "$SUPABASE_DB_PASSWORD"` (uses IPv4 Session Pooler automatically, bypassing GitHub Actions' IPv4-only limitation against Supabase Free Tier's IPv6 direct DB host).
       4. If `github.event_name == 'workflow_dispatch' && inputs.repair_legacy == true`, executes `supabase migration repair --status applied 20261205000000 20261206000000 20261207000000`.
       5. Executes `supabase db push --dry-run --include-all` when `dry_run == true`, else `supabase db push --include-all`.
       6. Appends `supabase migration list --linked` to `$GITHUB_STEP_SUMMARY`.
   - **Subtle `repair_legacy` insight for `docs/migrations-setup.md`:** Because M1 makes `20261205000000`, `20261206000000`, and `20261207000000` 100% idempotent AND adds missing FK indexes / `(select auth.uid())` / `SECURITY DEFINER` revokes to them, running `dry_run=true` first shows whether those 3 versions are absent from `schema_migrations`. Running `dry_run=false, repair_legacy=false` cleanly upgrades prod objects AND records all 3 versions without `42P07`; `repair_legacy=true` serves as the one-click reconciliation switch if remote migration history differs or the user wants to skip replaying those 3 legacy timestamps.

3. **Working Local Testing Edition Archive (`.github/workflows/local-release.yml`):**
   - `apps/web/dist/` uses History-API routing (`createBrowserRouter`) and root-relative `/assets/...` + `/mediapipe/wasm/...` URLs; double-clicking `dist/index.html` over `file://` will fail.
   - Therefore, `.github/workflows/local-release.yml` MUST:
     - Trigger on `push: tags: ["v*"]` and `workflow_dispatch` with optional `version: string` and `publish_release: boolean` (default `false` so manual test runs never accidentally publish a public GitHub Release).
     - Use least-privilege split jobs: `build` (`permissions: { contents: read }`) and `release` (`needs: build`, `permissions: { contents: write }`, gated on `startsWith(github.ref, 'refs/tags/v') || (github.event_name == 'workflow_dispatch' && inputs.publish_release == true)`).
     - Build with `env: { VITE_APP_MODE: local }` and NO `FACELAB_SUPABASE_*` vars (keeping `__FACELAB_CLOUD__` empty for pure offline-first Local Mode).
     - Verify `apps/web/dist/index.html` and `apps/web/dist/mediapipe/wasm/` exist.
     - Package `facelab-local-${VERSION}/` containing:
       - `dist/` (full `apps/web/dist/` including bundled MediaPipe `0.10.35` WASM)
       - `start-local.mjs` (zero-dependency Node >= 20 HTTP SPA server using `node:http`/`node:fs`/`node:path`, safe path-traversal guard, MIME map including `.wasm` → `application/wasm`, SPA fallback to `dist/index.html`, `Permissions-Policy: camera=(self), microphone=(), geolocation=(), payment=()`, `X-Content-Type-Options: nosniff`, `127.0.0.1:${PORT || 3000}`)
       - `start-windows.bat` (for the user's Windows environment!) and `start.sh` (`chmod +x`)
       - `README-LOCAL.md` (EN + PL launch instructions + optional offline `dist/models/face_landmarker.task` download instructions)
     - Smoke-test `start-local.mjs` inside the CI `build` job (`curl` `/` → 200 HTML, `/invite/TEST` → SPA fallback 200 HTML, headers include `camera=(self)`).
     - Produce `facelab-local-${VERSION}.zip`, `facelab-local-${VERSION}.tar.gz`, and `SHA256SUMS.txt`; always upload via `actions/upload-artifact@v4`; publish to GitHub Releases via built-in `gh release` (`GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}`) only when tagged or `publish_release == true`.

4. **Documentation (`docs/cloud-setup.md` + `docs/migrations-setup.md`):**
   - Update `docs/cloud-setup.md` to replace obsolete "paste SQL manually" / "shared sets not enabled" / "manual account deletion" notes with the new automated migration pipeline, full schema/bucket inventory (`photos`, `avatars`, `social-media`), wildcard `/**` Supabase Redirect URLs, and production `camera=(self)` note — while keeping all existing Google OAuth & SMTP sections intact.
   - Author bilingual EN + PL `docs/migrations-setup.md` covering: (a) why `42P07` happened and why it is permanently fixed, (b) exact 3 GitHub Secrets (`SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_ID`, `SUPABASE_DB_PASSWORD`) + cleanup of legacy unused `SUPABASE_DB_URL`, (c) `dry_run=true` first → `repair_legacy` guidance → automatic deploys on `main`, (d) safe one-time SQL Editor Admin bootstrap (`update public.profiles set role = 'admin' where id = (select id from auth.users where lower(email) = lower('...'));`), and (e) Free Tier troubleshooting.

---

## 3. Caveats

1. **Node 20 deprecation notice in CI logs (`pnpm/action-setup@v4`):** Run `#49108329766` logged a non-fatal GitHub Actions warning (`pnpm/action-setup@v4` targets Node 20 and is auto-promoted to Node 24). Keep `actions/checkout@v6`, `pnpm/action-setup@v4`, and `actions/setup-node@v6` consistent across `ci.yml` and `local-release.yml` unless upgrading intentionally across all workflows.
2. **Forbidden files discipline (`SCOPE.md:29–33`):** Do NOT edit `docs/deploy.md`, `apps/web/vite.config.ts`, `apps/web/package.json`, `pnpm-lock.yaml`, or `apps/web/tests/**` during M1. (`VITE_APP_MODE` works out-of-the-box via Vite's default `VITE_` prefix without touching `vite.config.ts`.)
3. **Executable mode on `supabase/tests/run.sh`:** Both `ci.yml` and `supabase-migrations.yml` execute `supabase/tests/run.sh` directly. Ensure file mode remains `0755` (`chmod +x supabase/tests/run.sh`).
4. **Prettier formatting pitfalls:** While `docs/*.md`, `supabase/**/*.sql`, `supabase/config.toml`, and `supabase/tests/run.sh` are not checked by `prettier --check .`, `vercel.json` and `apps/web/index.html` ARE strictly checked; always run `pnpm format:check` after edits.
5. **Local Release `version` sanitization in YAML:** In `.github/workflows/local-release.yml`, sanitize `inputs.version` (allow only `[A-Za-z0-9._-]` via env var, never interpolating `${{ inputs.version }}` directly inside `run:` shell commands) to prevent workflow command injection (a common Codex AI PR review catch!).

---

## 4. Conclusion

All M1 infra, config, workflow, formatting, and documentation changes are small, surgical, and fully compatible with existing repository invariants:
- **`.gitignore`**: append `.agents/` cleanly at EOF.
- **`vercel.json:57`**: change `camera=()` to `camera=(self)` (keep all other headers & rewrites unchanged; defer CSP).
- **`apps/web/index.html:7`**: delete `<meta name="robots" content="noindex, nofollow" />` (`index-html.test.ts` remains 100% green).
- **Bootstrap**: run `pnpm install --frozen-lockfile` so `node_modules` and `apps/web/public/mediapipe/wasm` (`0.10.35`) exist with zero lockfile diff.
- **`.github/workflows/ci.yml:46`**: add `sudo apt-get update &&` before `postgresql` install.
- **`.github/workflows/supabase-migrations.yml`**: new 2-job (`verify` → `deploy`) pipeline using `supabase/setup-cli@v1`, `supabase link`, optional `repair_legacy`, `dry_run`, and `$GITHUB_STEP_SUMMARY`.
- **`.github/workflows/local-release.yml`**: new 2-job (`build` → conditional `release`) workflow building `VITE_APP_MODE=local`, bundling `dist/` + MediaPipe WASM + zero-dep `start-local.mjs` + `start-windows.bat`/`start.sh` + `README-LOCAL.md`, smoke-testing the HTTP SPA server in CI, and archiving `.zip` + `.tar.gz` + `SHA256SUMS.txt`.
- **`docs/cloud-setup.md` & `docs/migrations-setup.md`**: modernized Polish cloud setup + complete bilingual EN/PL guide for the 3 GitHub Secrets, `repair_legacy=true`, and safe Admin SQL bootstrap.

---

## 5. Verification Method

1. **Install & Pin Parity:**
   - Run `pnpm install --frozen-lockfile`.
   - Confirm `git diff -- package.json apps/web/package.json pnpm-lock.yaml` is empty and `ls apps/web/public/mediapipe/wasm` shows the 6 WASM loader/binary files.
2. **Repo Quality & Test Gates:**
   - Run `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test && pnpm build`.
   - Confirm `apps/web/tests/index-html.test.ts` (3/3) and `apps/web/tests/dependency-pin.test.ts` (all 4 tests executed, 0 skipped!) pass.
3. **Config & Git Hygiene Checks:**
   - Verify `git status --short` no longer shows `.agents/`.
   - Verify `grep 'Permissions-Policy' -A1 vercel.json` shows `camera=(self), microphone=(), geolocation=(), payment=()`.
   - Verify `grep -i 'noindex' apps/web/index.html` returns no matches.
   - Validate all `.github/workflows/*.yml` syntax (e.g., via Python `yaml.safe_load` / Ruby `YAML.load_file` — check YAML parses cleanly with zero syntax errors and zero raw `${{ inputs.* }}` or `${{ secrets.* }}` inside shell `run:` strings).
4. **Local Edition Build Verification:**
   - Run `VITE_APP_MODE=local pnpm --filter @facelab/web build` and confirm `apps/web/dist/index.html` and `apps/web/dist/mediapipe/wasm/` exist.
5. **Database Verification (with Explorer 2/3 SQL deliverables):**
   - Check `ls -l supabase/tests/run.sh` has `-rwxr-xr-x`.
   - Install `postgresql` (`sudo apt-get update && sudo apt-get install -y --no-install-recommends postgresql`, candidate `16+257build1.1` verified in apt cache) and run `supabase/tests/run.sh` end-to-end.
