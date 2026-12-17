# Handoff Report — Explorer 2 (`e2ev2_explorer_r1_2`): Headless Chrome CDP Harness & Browser Runtime Architecture

## 1. Observation

### 1.1 Existing `apps/web/e2e/` Architecture (`support/` & `synthetic/`)
Direct inspection of every file under `apps/web/e2e/support/` (13 files) and `apps/web/e2e/synthetic/` (11 specs) plus `apps/web/e2e/global-setup.ts`, `vitest.config.ts`, and `README.md`:

- **Browser launcher (`apps/web/e2e/support/browser.ts:1-106`)**:
  - Depends on `puppeteer-core` (`^25.17.0` in `apps/web/package.json:51`).
  - `resolveChrome()` (`L73-86`) checks `FACELAB_CHROME` / `CHROME_PATH` / `PUPPETEER_EXECUTABLE_PATH`, then `SYSTEM_CANDIDATES.linux` (`L28-35`, starting with `/usr/bin/google-chrome-stable` and `/usr/bin/google-chrome`), then optional `@sparticuz/chromium`.
  - `gpuArgs()` (`L89-92`) defaults to software WebGL: `["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]`.
- **App server (`apps/web/e2e/support/server.ts:1-94`)**:
  - `startApp()` (`L44-93`) reuses `FACELAB_BASE_URL` if set; otherwise verifies `apps/web/dist/index.html` exists (`L50`, note `REPO_ROOT` in `e2e/support/env.ts:11` is `apps/web`, NOT monorepo root) and spawns:
    `node apps/web/node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port <freePort> --strictPort` (`L57-73`).
  - Polls `fetch(baseUrl)` until HTTP status `< 500` (`L23-42`), kills child with `SIGTERM` + 5s `SIGKILL` fallback (`L85-91`).
- **Static server (`apps/web/e2e/support/static-server.ts:1-76`)**:
  - Prefix-mounted static file server used ONLY for Three.js head scan rendering (`fixtures.ts:222`) and detector experiments.
  - **Does NOT perform SPA fallback** (`L62` returns HTTP `404` for unknown routes) and its `MIME` map (`L7-20`) omits `.css`, `.svg`, `.woff2`, `.webmanifest`, `.map`. Cannot directly serve the SPA without adding SPA fallback & missing MIME types.
- **Fixtures & global setup (`apps/web/e2e/global-setup.ts:1-35`, `support/fixtures.ts:1-247`)**:
  - Existing `pnpm test:e2e` requires downloading a 3.7 MB MediaPipe model (`storage.googleapis.com`) + Lee Perry-Smith `.glb` scan + `three@0.187.0` into `e2e/.cache`. **Incompatible with offline/restricted sandboxes** (like this VM where outbound hosts are blocked) and far too heavyweight for fast UI/route/responsive E2E verification.
- **Network & console capture (`apps/web/e2e/support/network.ts:1-152`)**:
  - `recordConsole()` (`L135-142`) collects `console` + `pageerror`; `applicationErrors()` (`L148-151`) filters `error`/`pageerror` excluding expected intentionally-blocked `Failed to load resource`.
- **Page & viewport helpers (`apps/web/e2e/support/app.ts:1-1513`, `synthetic/views.e2e.ts:1-198`, `synthetic/routes.e2e.ts:1-120`)**:
  - `views.e2e.ts` tests 18 routes across `PHONE_WIDTHS = [320, 360, 375, 390, 430]` (`app.ts:1269`) and desktop (`1280×900`, `app.ts:1288`).
  - `asPhone()` (`app.ts:1284-1285`) passes `isMobile: true, hasTouch: true`, noting: *"a page wider than the screen is zoomed out to fit, which `scrollWidth` alone does not show"*.
  - `pageFit()` (`app.ts:1339-1378`) checks `root.scrollWidth`, `root.clientWidth`, `window.innerWidth`, `window.visualViewport?.scale`, `matchMedia("(pointer: coarse)")`, unclipped elements outside viewport (`beyond`), and undersized touch controls (`< 40px` height or `< 24px` width).
  - `basicAccessibility()` (`views.e2e.ts:45-101`) checks visible controls have accessible names, visible inputs have labels, visible `<img>` have `alt`, no duplicate `id`, `<main>` landmark present, exactly one visible `<h1>`, `<html lang>`, and non-empty `document.title`.
  - All 11 specs under `apps/web/e2e/synthetic/` (`autosave`, `detection-failure`, `editor`, `import-detect`, `redetect`, `removal`, `routes`, `scoring`, `third-party`, `two-tabs`, `views`) use `openSession()` (`e2e/support/context.ts:42`) via `puppeteer-core`.
  - Remaining `e2e/support/` files (`dotenv.ts`, `landmark-error.ts`, `mesh-visibility.ts`, `pose-calibration.ts`, `detector/detect.html`, `render/render.html`) are pure math / `.env` / MediaPipe / Three.js render helpers unrelated to SPA browser testing.

### 1.2 Live-Probe of `/usr/bin/google-chrome` CDP Capabilities in This Linux VM
Executed 3 self-cleaning live probes using Node `v22.23.5` (built-in `globalThis.WebSocket` + `globalThis.fetch`, zero npm dependencies, temp `--user-data-dir` via `fs.mkdtempSync` removed in `finally`):

| Capability Probed | Verified Empirical Result |
|---|---|
| Node runtime & built-ins | `v22.23.5`; `typeof globalThis.WebSocket === "function"`, `typeof globalThis.fetch === "function"` |
| Chrome binaries | `/usr/bin/google-chrome` & `/usr/bin/google-chrome-stable` → `Google Chrome 158.0.8127.36` |
| Headless startup flags | `--headless=new --no-sandbox --disable-gpu --use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist --disable-dev-shm-usage --remote-debugging-port=0 --user-data-dir=<tmp> --no-first-run --no-default-browser-check` |
| DevTools endpoint discovery | Stderr reliably emits `DevTools listening on ws://127.0.0.1:<port>/devtools/browser/<guid>` **before** `DevToolsActivePort` is flushed to disk (`activePortExists` was `true` in Probe 1 and `false` at stderr-match time in Probe 2). Stderr regex is primary; `DevToolsActivePort` file is fallback. |
| HTTP `/json/new` vs Browser WS | `GET /json/new?about:blank` returns **HTTP `405`** in Chrome 158; `PUT /json/new?about:blank` returns `200`. Connecting `WebSocket` directly to the browser `wsUrl` and calling `Target.createTarget` + `Target.attachToTarget({ targetId, flatten: true })` requires **zero HTTP calls** and works cleanly over one multiplexed WS connection. |
| Viewport & touch emulation | `Emulation.setDeviceMetricsOverride` + `Emulation.setTouchEmulationEnabled` verified at `1440×900` (`mobile: false`, `dpr: 1`, `coarse: false`), `390×844` (`mobile: true`, `dpr: 2`, `coarse: true`), `375×812` (`mobile: true`, `dpr: 2`, `coarse: true`). |
| **CRITICAL: Mobile overflow behavior** | On a page with `<meta name="viewport" content="width=device-width, initial-scale=1">` and a `1200px` overflowing div at `375×812` (`mobile: true`), Chrome 158 reported: `scrollWidth = 1200`, **`clientWidth = 375`**, **`window.innerWidth = 1200`**, `visualViewport.scale = 1`. Checking `scrollWidth <= innerWidth` alone **falsely passes (`1200 <= 1200`)**! |
| **CRITICAL: WebGL2 & SwiftShader flag** | With `--disable-gpu` alone, `canvas.getContext("webgl2")` succeeds via SwiftShader (`pixel: [255, 0, 0, 255]`) **but emits a Chrome `Log.entryAdded` warning**: `"Automatic fallback to software WebGL has been deprecated. Please use the --enable-unsafe-swiftshader flag..."`. Adding `--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist` keeps WebGL2 pixel-verified (`ANGLE Vulkan 1.3.0 SwiftShader`) and eliminates the deprecation warning! |
| `Page.captureScreenshot` | Returns valid base64 PNG (`10,704`–`11,356` bytes; PNG magic header `0x89 0x50 0x4E 0x47` verified). |
| Error, console & HTTP capture | Verified live capture of `Runtime.consoleAPICalled` (`type: "error"` → `"synthetic console error"`), `Runtime.exceptionThrown` (`"Error: synthetic uncaught error..."`), `Log.entryAdded` (`level: "error"`), and `Network.responseReceived` (`status >= 400`, e.g. `404 /missing.js`). |
| Pre-load injection (`localStorage`) | `Page.addScriptToEvaluateOnNewDocument` reliably seeds `localStorage` before page scripts run (verified `localStorage.getItem("facelab.theme") === "dark"`). |
| **CRITICAL: Clean process & profile teardown** | In Probe 2, plain `fs.rmSync(profileDir, { recursive: true, force: true })` right after main PID exit threw `ENOTEMPTY` on `Default/` due to Chrome helper processes still flushing. In Probe 3, spawning with `{ detached: true }`, sending CDP `Browser.close` → `process.kill(-child.pid, "SIGTERM")` → wait for exit (3s timeout → `SIGKILL`) → final `SIGKILL` to process group → `fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })` removed `profileDir` cleanly (`profileRemoved: true`) with **0 leftover processes** (`pgrep` empty). |

### 1.3 Vite Config, Router, Vercel Rewrites, Locale & Theme Persistence, Lint/TS Rules
- **`apps/web/vite.config.ts:1-73`**:
  - `server` & `preview` bind `127.0.0.1:3000` with `/api` proxy (`L9-10, 42-43`), `build.outDir = "dist"` (`L45`), default Vite `appType: "spa"` (so `vite preview` serves SPA fallback `dist/index.html` with HTTP `200` for HTML navigation requests and `404` for missing asset files).
  - `define.__FACELAB_CLOUD__` injects only `FACELAB_SUPABASE_*` / `FACELAB_AUTH_*` via `pickCloudEnv()` (`L16-21, 38`).
  - `test.include` (`L70`) is strictly `["tests/**/*.test.ts", "tests/**/*.test.tsx"]` — isolated from `e2e/suite/`.
- **`vercel.json:6-11, 56-58`**:
  - SPA rewrite: `source: "/((?!api/).*)"` → `destination: "/index.html"`.
  - Current bug at `L57`: `Permissions-Policy: camera=()` (M1 updates to `camera=(self)`).
- **`apps/web/src/router.tsx:33-89`, `NotFound.tsx:8`, `RouteError.tsx:28`**:
  - Uses `createBrowserRouter(routes)` (`L88`), lazy route chunks (`L11-13`), catch-all `{ path: "*", element: <NotFound /> }` (`L83`).
  - Current `router.tsx` has `/welcome`, `/share`, `/`, `/new`, `/library`, `/history`, `/compare`, `/profiles`, `/facegpt`, `/guides`, `/progress`, `/community`, `/groups`, `/rate`, `/account`, `/settings`, `/privacy`, `/terms`, `/analysis/:id/*`. Target M4/M5/M6 routes add `/auth`, `/app`, `/ai`, `/invite/:token`, `/groups/:setId`, `/post/:postId`, `/forum/:threadId`, `/admin`.
  - **Built-in failure sentinels**:
    - Unknown route renders `data-testid="not-found"` (`apps/web/src/pages/NotFound.tsx:8`).
    - Unhandled React render/route error renders `data-testid="app-error"` (`apps/web/src/pages/RouteError.tsx:28`) and logs `console.error("FaceLab screen error", error)`.
- **Locale persistence (`apps/web/src/lib/i18n.ts:9-83`, `TopNav.tsx:285-287, 335-345`, `Welcome.tsx:290-292, 319-328`)**:
  - `DEFAULT_LOCALE = "en"`, `LOCALE_KEY = "facelab.locale.v1"`, valid values `"en" | "pl"`.
  - On mount, `useLocaleStore.getState().hydrate()` reads `localStorage.getItem("facelab.locale.v1")` and sets `document.documentElement.lang`.
  - `toggleLocale()` writes `"pl"` or `"en"` to `localStorage["facelab.locale.v1"]` and immediately updates `document.documentElement.lang`.
  - Existing toggle button carries `data-testid="locale-toggle"` and `aria-label="Switch language"` on both `TopNav.tsx:338-339` and `Welcome.tsx:322-323`.
- **Theme persistence (`apps/web/src/lib/theme.ts:6-69`, `apps/web/index.html:12-24`, `apps/web/src/main.tsx:8`)**:
  - `THEMES = ["dark", "light", "warm"]`, `DEFAULT_THEME = "light"`, `THEME_KEY = "facelab.theme"`.
  - Inline `<script>` in `apps/web/index.html:12-24` reads `localStorage.getItem("facelab.theme")` before first paint and sets `document.documentElement.setAttribute("data-theme", t)` + `<meta name="theme-color">`.
  - `saveTheme("light")` removes `facelab.theme` from `localStorage`; `"dark"` and `"warm"` store `"dark"` / `"warm"`.
- **Repo Lint, Format & TypeScript Constraints (CRITICAL for `apps/web/e2e/suite/browser-e2e.mjs`)**:
  - `eslint.config.mjs:23, 40-42`: `...tseslint.configs.recommended` and ESLint 10 `js.configs.recommended` apply to `**/*.mjs`, while the `argsIgnorePattern: "^_"` rule (`L33-36`) is scoped ONLY to `**/*.{ts,tsx}`. Therefore in `.mjs`:
    - Zero unused variables/params/catch bindings (use bare `catch { ... }`).
    - Zero `no-useless-assignment` (never initialize `let x = null` before immediate reassignment).
    - Always pass `{ cause: err }` if rethrowing inside `catch (err)` (ESLint 10 `preserve-caught-error`).
    - Use `globalThis.WebSocket` and `globalThis.fetch` (always defined in Node 22 & avoids any `no-undef` mismatch across `globals` versions).
  - `.prettierrc.json`: `printWidth: 120`, `semi: true`, `singleQuote: false`, `trailingComma: "all"`.
  - `apps/web/tsconfig.json:9`: includes `e2e` (`allowJs` is off, so `tsc` ignores `.mjs` while strictly checking all `.ts` files in `e2e/suite/`).

---

## 2. Logic Chain

1. **Why zero-dependency CDP in `browser-e2e.mjs` instead of `puppeteer-core` / Playwright?**
   - `playwright` has no browser binaries installed in this VM (`~/.cache/ms-playwright` empty) and outbound downloads are blocked.
   - `puppeteer-core` works only when `node_modules` is installed AND couples the standalone verification runner to `apps/web/node_modules`.
   - Using Node 22's built-in `WebSocket`, `fetch`, `http`, `child_process`, `fs`, `os`, `path` directly against `/usr/bin/google-chrome` gives `apps/web/e2e/suite/browser-e2e.mjs` **zero external runtime dependencies**, allowing `--smoke` self-testing even before `node_modules` or `dist` exist, while still driving the exact real Chrome 158 engine + WebGL2 SwiftShader!
2. **Why mobile overflow check MUST compare against `clientWidth`, `viewport.width`, `innerWidth`, and `visualViewport.scale`:**
   - Live Probe 2 proved that on Chrome 158 with `mobile: true`, an overflowing `1200px` element at `375×812` expands `window.innerWidth` to `1200` (`scrollWidth === innerWidth === 1200`) while `document.documentElement.clientWidth` stays `375`.
   - Therefore, checking:
     ```js
     const ok =
       metrics.scrollWidth <= metrics.clientWidth + 1 &&
       metrics.scrollWidth <= vp.width + 1 &&
       metrics.innerWidth <= vp.width + 1 &&
       metrics.scale >= 0.99;
     ```
     eliminates false passes on zoomed/expanded mobile viewports.
3. **Why SPA static server fallback + `vite preview` dual support is optimal:**
   - Default `--app` mode prefers real `vite preview` (`node apps/web/node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port <freePort> --strictPort`) when `apps/web/node_modules/vite/bin/vite.js` and `apps/web/dist/index.html` exist, faithfully testing Vite's preview server as specified in `SCOPE.md:16`.
   - If `--server static` is passed (or Vite binary is absent while `dist/index.html` exists), an embedded zero-dep SPA HTTP server serves `apps/web/dist` with full MIME types, `vercel.json`-parity SPA fallback (HTTP `200 index.html` for extensionless non-`/api/` routes; HTTP `404` for missing `/assets/*`, `/api/*`, or files with extensions), and `Permissions-Policy: camera=(self)`.
   - `--url <baseUrl>` skips starting any server and tests an already-running preview/dev/deployment server directly.
   - `--smoke` / `--self-test` starts an in-process synthetic test HTTP server (valid SPA routes + WebGL2 canvas + interactive controls + deliberate error/overflow negative verification pages) so the CDP harness itself can be proved green right now in Wave 1 before `apps/web/dist` is built!

### 2.1 Exact CLI & Verification Blueprint for `apps/web/e2e/suite/browser-e2e.mjs`

#### CLI Interface
```bash
node apps/web/e2e/suite/browser-e2e.mjs [options]
```
| Flag | Default | Behavior |
|---|---|---|
| `--smoke` / `--self-test` | `false` | Runs deterministic self-verification against an embedded local HTTP fixture server proving Chrome CDP startup, viewport emulation (`1440×900`, `390×844`, `375×812`), WebGL2 rendering, interactive DOM + `localStorage`, screenshot PNG capture, console/exception detection (negative probe), mobile overflow detection (negative probe), and clean zero-zombie teardown. Works with zero `dist/` or `node_modules/`. |
| `--app` | default when `--smoke` not passed | Runs full FaceLab SPA verification against `--url`, or auto-starts `vite preview` (fallback: built-in SPA static server) serving `apps/web/dist`. Fails cleanly with actionable message if neither `--url` nor `apps/web/dist/index.html` exists. |
| `--url <baseUrl>` | unset | Target an already-running app URL (strips trailing `/`). |
| `--server <auto\|vite-preview\|static>` | `auto` | Choose server strategy when `--url` is omitted (`auto` prefers `vite preview`, falls back to built-in SPA static server). |
| `--dist <path>` | `apps/web/dist` | Override path to built Vite bundle. |
| `--chrome <path>` | auto-detect | Override browser binary (checks `--chrome`, `FACELAB_CHROME`, `CHROME_PATH`, `/usr/bin/google-chrome`, `/usr/bin/google-chrome-stable`, `/usr/bin/chromium`, `/usr/bin/chromium-browser`). |
| `--screenshots-dir <path>` | auto `mktemp` (cleaned up on exit) | When omitted, screenshots are written to an `os.tmpdir()` `mktemp` folder, verified (non-empty PNG magic bytes), and deleted in `finally` (zero repo clutter). When passed, screenshots are retained in `<path>` for inspection. |
| `--json` | `false` | Emit machine-readable JSON summary to stdout in addition to exit code. |
| `--timeout <ms>` | `15000` | Per-navigation / waitFor condition timeout. |

#### Core CDP Engine Design (Inside `browser-e2e.mjs` or reusable helper)
1. **Launch Chrome (`launchChrome`)**:
   - Create `profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "facelab-cdp-"))`.
   - Spawn Chrome with `{ detached: true, stdio: ["ignore", "pipe", "pipe"] }` and exact flags verified in Section 1.2 (`--headless=new --no-sandbox --disable-gpu --use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist --disable-dev-shm-usage --remote-debugging-port=0 --user-data-dir=${profileDir} --no-first-run --no-default-browser-check --disable-background-networking --mute-audio about:blank`).
   - Parse `ws://127.0.0.1:<port>/devtools/browser/<id>` from stderr (fallback: poll `DevToolsActivePort` file inside `profileDir`).
   - Connect single `new globalThis.WebSocket(wsUrl)` with request-ID multiplexing (`send(method, params, sessionId)`), event subscription (`onEvent`), and automatic cleanup on `SIGINT`/`SIGTERM`.
   - Open target via `Target.createTarget({ url: "about:blank" })` + `Target.attachToTarget({ targetId, flatten: true })`.
   - Enable `Page`, `Runtime`, `Log`, `Network`, `DOM` domains on the flattened session.
2. **Error Collector (per check scope)**:
   - Captures:
     - `Runtime.exceptionThrown` (uncaught JS errors & unhandled promise rejections)
     - `Runtime.consoleAPICalled` where `type === "error"`
     - `Log.entryAdded` where `entry.level === "error"` (ignoring benign `/favicon.ico` only if needed — FaceLab ships `/favicon.svg` so even zero 404s is realistic, except intentionally offline third-party/API calls if any; filter ONLY explicitly documented benign entries, NEVER swallow app errors!)
     - `Network.responseReceived` for same-origin requests with `status >= 400` (catches broken JS/CSS chunks or missing routes!)
   - Also fail if any route renders `[data-testid="app-error"]` or (for expected valid routes) `[data-testid="not-found"]`.
3. **Deterministic Readiness Wait (`waitForSpaReady`)**:
   - Wait for `Page.loadEventFired` (or `document.readyState === "complete"`), then poll `Runtime.evaluate` until:
     - `document.getElementById("root")?.children.length > 0`
     - `document.body.innerText.trim().length > 20`
     - Optional route-specific CSS/semantic readiness predicate.
   - Wait 2 animation frames (`requestAnimationFrame` twice) before measuring layout or taking screenshots.
4. **Viewports Checked**:
   - Desktop: `{ name: "desktop-1440", width: 1440, height: 900, dpr: 1, mobile: false }`
   - Mobile iPhone 12–15: `{ name: "mobile-390", width: 390, height: 844, dpr: 2, mobile: true }`
   - Mobile compact: `{ name: "mobile-375", width: 375, height: 812, dpr: 2, mobile: true }`
   - On every route × viewport:
     - Zero uncaught exceptions / zero console errors / zero same-origin 4xx/5xx asset failures.
     - Zero `[data-testid="app-error"]` and zero `[data-testid="not-found"]` (for valid routes).
     - Zero horizontal overflow (`scrollWidth <= clientWidth + 1 && scrollWidth <= vp.width + 1 && innerWidth <= vp.width + 1 && scale >= 0.99`).
     - Basic DOM invariants: non-empty `document.title`, `<html lang>` in `["en", "pl"]`, `<main>` present, visible `<h1>` count === 1 (excluding redirect stubs).
     - Capture verified PNG screenshot (`Page.captureScreenshot({ format: "png" })`) to screenshot dir.
5. **Interactive DOM Journeys (`--app` mode)**:
   - **J1 — Flagship Landing Page (`/welcome`, Desktop `1440×900` + Mobile `390×844` & `375×812`)**:
     - Assert non-empty hero `<h1>`, zero `"Cloud Pro (Planned)"` / `"No checkout yet"` text, primary CTA link/button present and clickable (navigates to `/auth` or `/new` without errors), interactive hero/demo element present (canvas or interactive tab switches state on click).
   - **J2 — EN/PL Locale Toggle & Persistence (`/welcome` + workspace)**:
     - Verify initial `document.documentElement.lang === "en"` (`DEFAULT_LOCALE`).
     - Click `[data-testid="locale-toggle"]` (or fallback button with `aria-label="Switch language"`).
     - Assert `document.documentElement.lang === "pl"`, `localStorage.getItem("facelab.locale.v1") === "pl"`, visible text changes, and after `Page.reload`, `lang` stays `"pl"`. Toggle back to `"en"` and confirm persistence.
   - **J3 — Theme Persistence (`light` / `dark` / `warm`)**:
     - Verify `document.documentElement.getAttribute("data-theme")` reacts to `localStorage["facelab.theme"]` across reload (`dark` → `data-theme="dark"`, `warm` → `data-theme="warm"`, default → `"light"`).
   - **J4 — Auth Route (`/auth`)**:
     - Navigate to `/auth?next=/invite/TESTCODE`.
     - Assert no `[data-testid="not-found"]` or `[data-testid="app-error"]`.
     - Verify email & password inputs exist, mode switch (Sign in / Sign up / Magic link if present) toggles form controls interactively, and submitting invalid input displays validation feedback without uncaught JS exceptions.
   - **J5 — Navigation Switching (Desktop TopNav + Mobile BottomNav/Drawer)**:
     - On desktop (`1440×900`), click primary nav links (`Home`/`App`, `Scan`/`/new`, `Analyses`/`/history`, `AI Studio`/`/ai` or `/facegpt`, `Community`/`/community`, `Progress`/`/progress`) and verify `location.pathname` updates cleanly with zero errors.
     - On mobile (`390×844`), verify mobile navigation bar / drawer opens and closes cleanly without horizontal overflow.
   - **J6 — Unified AI Studio (`/ai`, aliasing `/facegpt`)**:
     - Navigate to `/ai`; assert no `not-found`/`app-error`.
     - Verify both tabs/modes exist (Analysis Assistant & Glow-Up / Whole-Appearance Coach), click between them, verify DOM content updates cleanly with zero errors and zero horizontal overflow on mobile `375×812`.
   - **J7 — Looksmaxing Community Hub (`/community`)**:
     - Navigate to `/community`; assert no `not-found`/`app-error`.
     - Click through tabs (`Feed`, `Reels`/`Videos`, `Forum`, `Guides`, `Products` — matched via `role="tab"` / tab buttons) and assert each renders meaningful non-empty content without console errors or mobile overflow.
   - **J8 — Shareable Invite Preview (`/invite/TESTCODE`)**:
     - Navigate to `/invite/TESTCODE` (direct SPA deep-link load!).
     - Assert HTTP `200`, no `[data-testid="not-found"]`, no `[data-testid="app-error"]`, meaningful invite preview / invalid-or-sandbox invite card rendered cleanly, zero raw SQL instructions (`CREATE TABLE` / `SQL Editor`) shown in body text.
   - **J9 — Admin & Account Routes (`/admin`, `/account`, `/groups`, `/settings`)**:
     - Navigate to `/account`, `/groups`, `/settings`, and `/admin` (direct deep links); verify clean render (either authorized admin dashboard in Local Mode or clean access-denied/auth-redirect in Production Mode — never a crash or 404).
   - **J10 — Unknown Route 404 Guard (`/no-such-route-e2e`)**:
     - Verify `[data-testid="not-found"]` is rendered cleanly with zero uncaught exceptions.
6. **Exit Code & Teardown Guarantee**:
   - Record pass/fail + failure reasons + timing per check.
   - Always close Chrome process group (`Browser.close` → `SIGTERM` → `SIGKILL`), stop `vite preview`/static server, remove temp `profileDir` (with `maxRetries: 10, retryDelay: 100`), and remove auto-created temp screenshots dir (unless `--screenshots-dir` was explicitly supplied).
   - Exit `0` ONLY if 100% of checks pass; exit `1` on ANY check failure, uncaught error, console error, overflow violation, or runtime crash.

---

## 3. Caveats

1. **Chrome 158 Mobile `innerWidth` Trap**: Never rely solely on `document.documentElement.scrollWidth <= window.innerWidth` when `mobile: true` is set in `Emulation.setDeviceMetricsOverride`. Always compare `scrollWidth` against `document.documentElement.clientWidth` AND the requested `vp.width`, AND assert `window.innerWidth <= vp.width + 1` and `(window.visualViewport?.scale ?? 1) >= 0.99`.
2. **Production vs Local Mode Auth Gating**: Once M3/M4 land, a production-mode build (`VITE_APP_MODE=production` with cloud env) redirects unauthenticated visits to `/ai`, `/community`, `/admin`, etc. to `/auth?next=<path>`, whereas a local-mode build (`VITE_APP_MODE=local`, default when no cloud env is present in `pnpm build`) opens all workspace routes directly via Local Sandbox! `browser-e2e.mjs` should detect or accept `--mode local|production` (defaulting to `local` for unconfigured local builds) so it asserts the exact expected behavior for each mode without false failures.
3. **ESLint 10 Strict Rules on `.mjs` Files**: Remember `eslint.config.mjs` applies `tseslint.configs.recommended` and ESLint 10 `js.configs.recommended` (`no-useless-assignment`, `preserve-caught-error`, `@typescript-eslint/no-unused-vars` WITHOUT `argsIgnorePattern: "^_"` on `.mjs`!). Always run `pnpm lint` and `pnpm format:check` after writing `browser-e2e.mjs`.
4. **Offline Sandbox Network Behavior**: In this VM, external hosts are blocked. If any page (e.g. a Reels embed or external avatar) attempts an external request, `Network.responseReceived` should strictly fail on **same-origin** `status >= 400` and log (or gate via a flag) third-party failures, while `Log.entryAdded` must distinguish same-origin broken resources from expected offline third-party failures if applicable. Never ignore `Runtime.exceptionThrown` or `Runtime.consoleAPICalled(error)`.
5. **Concurrent M1 Dependency Install**: At inspection time, `node_modules/` and `apps/web/dist/` did not exist yet while M1 owns `pnpm install`. The `--smoke` mode of `browser-e2e.mjs` can therefore be executed and verified immediately with zero dependency on M1!

---

## 4. Conclusion

`/usr/bin/google-chrome` (`158.0.8127.36`) + Node `v22.23.5` built-in `WebSocket` & `fetch` support a completely zero-dependency, fast, leak-free CDP E2E harness at `apps/web/e2e/suite/browser-e2e.mjs` without needing Playwright or `puppeteer-core`.

Three live-probed technical safeguards make the harness bulletproof:
1. **Browser-level WS + flattened `Target.attachToTarget`** (avoiding Chrome 158's HTTP `405` on `GET /json/new`) with stderr `DevTools listening on ws://...` parsing (avoiding the `DevToolsActivePort` flush race).
2. **WebGL2 SwiftShader flags (`--disable-gpu --use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist`)** so WebGL2 3D canvases render real pixels cleanly with zero deprecation warnings.
3. **Four-point mobile overflow assertion (`scrollWidth <= clientWidth + 1`, `scrollWidth <= vp.width + 1`, `innerWidth <= vp.width + 1`, `visualViewport.scale >= 0.99`)** + **detached process-group teardown with `rmSync` retry**, preventing both silent mobile overflow false-passes and `ENOTEMPTY` / zombie Chrome leaks.

---

## 5. Verification Method

1. **Immediate Wave 1 Self-Test (requires ZERO `node_modules` or `dist/`):**
   ```bash
   node apps/web/e2e/suite/browser-e2e.mjs --smoke
   ```
   Verify exit code `0`, JSON/console report confirms: Chrome 158 launch, 3 viewports (`1440×900`, `390×844`, `375×812`), WebGL2 pixel check, PNG screenshot verification, deliberate error/exception capture negative probe, deliberate mobile `1200px`-at-`375px` overflow negative probe, and `pgrep -f facelab-cdp-` returns empty (0 zombie Chrome processes) + 0 leftover temp dirs in `/tmp`.
2. **Repo Lint & Format Gate (once M1 finishes `pnpm install`):**
   ```bash
   pnpm lint && pnpm format:check && pnpm typecheck
   ```
   Confirm `apps/web/e2e/suite/browser-e2e.mjs` passes ESLint 10 (including `no-useless-assignment`, `no-unused-vars`, `preserve-caught-error`) and Prettier (`printWidth: 120`, double quotes, semicolons, trailing commas).
3. **Full App Verification (once `apps/web/dist` is built in Wave 4 / Final Milestone):**
   ```bash
   pnpm --filter @facelab/web build
   node apps/web/e2e/suite/browser-e2e.mjs --app
   ```
   And optionally against an external server:
   ```bash
   node apps/web/e2e/suite/browser-e2e.mjs --url http://127.0.0.1:3000 --screenshots-dir /tmp/facelab-e2e-shots
   ```
   Confirm exit code `0`, all 10 interactive journeys (J1–J10) pass across desktop (`1440×900`) and mobile (`390×844`, `375×812`) with zero console errors, zero uncaught exceptions, zero same-origin 4xx/5xx responses, zero horizontal overflow, and clean teardown.
