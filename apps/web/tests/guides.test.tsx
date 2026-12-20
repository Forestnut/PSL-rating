import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import * as React from "react";
import { MemoryRouter } from "react-router";
import { METRIC_BY_ID } from "@facelab/domain/metrics/registry";
import { GLOSSARY, GLOSSARY_CATEGORIES, PHOTO_PROTOCOL_STEPS, searchGlossary } from "@/data/glossary";
import GuidesPage from "@/pages/Guides";

const normalizeHtml = (html: string): string =>
  html
    .replace(/<!--.*?-->/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'");

describe("glossary data", () => {
  it("contains at least 16 rich, distinct entries backed by valid metric ids", () => {
    expect(GLOSSARY.length).toBeGreaterThanOrEqual(16);

    const ids = new Set<string>();
    for (const entry of GLOSSARY) {
      expect(ids.has(entry.id)).toBe(false);
      ids.add(entry.id);

      expect(entry.term.trim().length).toBeGreaterThan(0);
      expect(entry.plTerm.trim().length).toBeGreaterThan(0);
      expect(entry.beginnerSummary.en.trim().length).toBeGreaterThan(10);
      expect(entry.beginnerSummary.pl.trim().length).toBeGreaterThan(10);
      expect(entry.proDetail.en.trim().length).toBeGreaterThan(10);
      expect(entry.proDetail.pl.trim().length).toBeGreaterThan(10);
      expect(entry.typicalRange.en.trim().length).toBeGreaterThan(0);
      expect(entry.typicalRange.pl.trim().length).toBeGreaterThan(0);
      expect(entry.improvesWith.en.trim().length).toBeGreaterThan(10);
      expect(entry.improvesWith.pl.trim().length).toBeGreaterThan(10);
      expect(entry.photoTip.en.trim().length).toBeGreaterThan(10);
      expect(entry.photoTip.pl.trim().length).toBeGreaterThan(10);

      for (const metricId of entry.metricIds) {
        expect(METRIC_BY_ID[metricId]).toBeDefined();
      }
    }

    for (const category of GLOSSARY_CATEGORIES) {
      expect(GLOSSARY.some((entry) => entry.category === category.id)).toBe(true);
    }
  });

  it("includes a 4-step bilingual photo acquisition protocol", () => {
    expect(PHOTO_PROTOCOL_STEPS.length).toBeGreaterThanOrEqual(4);
    const stepIds = new Set(PHOTO_PROTOCOL_STEPS.map((s) => s.id));
    expect(stepIds.size).toBe(PHOTO_PROTOCOL_STEPS.length);
    for (const step of PHOTO_PROTOCOL_STEPS) {
      expect(step.title.en.trim().length).toBeGreaterThan(0);
      expect(step.title.pl.trim().length).toBeGreaterThan(0);
      expect(step.body.en.trim().length).toBeGreaterThan(10);
      expect(step.body.pl.trim().length).toBeGreaterThan(10);
      expect(step.avoid.en.trim().length).toBeGreaterThan(10);
      expect(step.avoid.pl.trim().length).toBeGreaterThan(10);
    }
  });

  it("filters glossary entries by query, category, and difficulty level", () => {
    expect(searchGlossary(GLOSSARY)).toHaveLength(GLOSSARY.length);

    const gonial = searchGlossary(GLOSSARY, "gonial", "all", "all");
    expect(gonial.some((e) => e.id === "gonial-angle")).toBe(true);

    const polishMatch = searchGlossary(GLOSSARY, "kat gonialny", "jaw", "beginner");
    expect(polishMatch.map((e) => e.id)).toContain("gonial-angle");

    const proOnly = searchGlossary(GLOSSARY, "", "all", "pro");
    expect(proOnly.length).toBeGreaterThan(0);
    expect(proOnly.every((e) => e.difficulty === "pro")).toBe(true);

    const softMaxing = searchGlossary(GLOSSARY, "", "softMaxing", "all");
    expect(softMaxing.length).toBeGreaterThanOrEqual(2);
    expect(softMaxing.every((e) => e.category === "softMaxing")).toBe(true);
  });
});

describe("GuidesPage SSR", () => {
  it("renders Beginner mode cleanly with controls, key terms, and photo protocol", () => {
    const html = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/guides"]}>
          <GuidesPage />
        </MemoryRouter>,
      ),
    );

    expect(html).toContain('data-testid="guides-level-toggle"');
    expect(html).toContain('data-testid="guides-search"');
    expect(html).toContain("Beginner (plain language)");
    expect(html).toContain("Pro / Looksmaxer (clinical & PSL terms)");
    expect(html).toContain("Canthal tilt");
    expect(html).toContain("Gonial angle");
    expect(html).toContain("Midface ratio");
    expect(html).toContain("Photo acquisition protocol");
    expect(html).toContain('href="/new"');
    expect(html).toContain('href="/library"');
  });

  it("renders Pro mode with clinical/PSL terminology cleanly", () => {
    const html = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/guides"]}>
          <GuidesPage initialLevel="pro" />
        </MemoryRouter>,
      ),
    );

    expect(html).toContain("endocanthion to exocanthion");
    expect(html).toContain("condylion");
    expect(html).toContain("Ricketts");
  });

  it("renders bilingual action checklists alongside glossary on /guides", () => {
    const html = normalizeHtml(
      renderToString(
        <MemoryRouter initialEntries={["/guides"]}>
          <GuidesPage />
        </MemoryRouter>,
      ),
    );

    expect(html).toContain('data-testid="guides-curated-checklists"');
    expect(html).toContain('data-testid="curated-guides-checklists"');
    expect(html).toContain('data-testid="curated-guide-skin-barrier-spf-foundation"');
  });
});
