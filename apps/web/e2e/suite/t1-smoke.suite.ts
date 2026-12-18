/**
 * Tier 1 - smoke / route reachability. Every route of the route contract (PROJECT.md "Routing &
 * Navigation Contract", features #18-#29) must render something at desktop and mobile size with a
 * clean console, no failed same-origin request and no horizontal overflow on mobile.
 */
import { describe, expect, it } from "vitest";
import { DESKTOP, MOBILE, bodyText, horizontalOverflow, browserHarness, visit } from "./support";

const ROUTES = [
  "/",
  "/welcome",
  "/auth",
  "/app",
  "/new",
  "/history",
  "/compare",
  "/ai",
  "/facegpt",
  "/community",
  "/guides",
  "/groups",
  "/rate",
  "/invite/e2e-demo-token",
  "/progress",
  "/account",
  "/admin",
  "/settings",
  "/profiles",
  "/library",
  "/share",
  "/privacy",
  "/terms",
];

const { probe } = browserHarness();

for (const [label, viewport] of [
  ["desktop 1280x800", DESKTOP],
  ["mobile 390x844", MOBILE],
] as const) {
  describe(`T1 smoke - ${label}`, () => {
    for (const route of ROUTES) {
      it(`${route} loads cleanly`, async () => {
        const tab = await probe(viewport);
        try {
          await visit(tab.page, route);
          const text = (await bodyText(tab.page)).trim();
          expect(text.length, `${route} rendered an empty page`).toBeGreaterThan(20);
          expect(await tab.page.$("h1, h2, [role=heading]"), `${route} has no heading`).not.toBeNull();
          expect(tab.errors(), `console errors on ${route}`).toEqual([]);
          expect(tab.failed, `failed requests on ${route}`).toEqual([]);
          if (viewport === MOBILE) {
            expect(await horizontalOverflow(tab.page), `${route} overflows horizontally on mobile`).toBeLessThanOrEqual(
              1,
            );
          }
        } finally {
          await tab.close();
        }
      });
    }
  });
}
