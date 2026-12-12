import * as React from "react";
import { useParams } from "react-router";
import { Link } from "react-router";
import { Download, FileJson, FileText, Printer } from "lucide-react";
import { AnalysisGuard } from "@/components/analysis/AnalysisGuard";
import { useActiveAnalysis, useAnalysisComputation, useImageUrl } from "@/hooks/useAnalysisData";
import { FEATURE_BY_ID } from "@facelab/domain/features/catalog";
import { ENGINE_VERSION } from "@facelab/domain/analysis/types";
import { METRIC_COLLECTIONS, METRIC_BY_ID } from "@facelab/domain/metrics/registry";
import { EVIDENCE_HINT, EVIDENCE_LABEL, plainReference } from "@facelab/domain/metrics/reference";
import { analysisToMarkdown, downloadJson, downloadText, metricsToCsv, slugify } from "@/lib/export";
import { formatRelative } from "@/lib/utils";
import type { MetricResult } from "@facelab/domain/metrics/types";
import { Button } from "@/components/ui/Button";
import { Badge, EvidenceBadge } from "@/components/ui/Indicators";
import { ScoreDial } from "@/components/ui/DataViz";
import { CoverageNote } from "@/components/scoring/CoverageSummary";
import { coverageLine } from "@facelab/domain/scoring/describe";
import { Page } from "@/components/layout/Page";

const Section = ({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) => (
  <section className="break-inside-avoid border-t border-line/70 pt-5">
    <h2 className="text-section font-semibold tracking-tight text-ink">{title}</h2>
    {subtitle && <p className="mb-3 mt-1 text-sm leading-relaxed text-faint">{subtitle}</p>}
    {children}
  </section>
);

const MetricRows = ({ results }: { results: readonly MetricResult[] }) => (
  <table className="w-full border-collapse text-left text-xs">
    <thead>
      <tr className="border-b border-line text-3xs uppercase tracking-wider text-faint">
        <th className="py-1 pr-2 font-medium">Metric</th>
        <th className="px-2 py-1 font-medium">Value</th>
        <th className="px-2 py-1 font-medium">Reference</th>
        <th className="px-2 py-1 text-right font-medium">Score</th>
        <th className="hidden px-2 py-1 text-right font-medium sm:table-cell">Evidence</th>
        <th className="hidden px-2 py-1 text-right font-medium sm:table-cell">Reliability</th>
      </tr>
    </thead>
    <tbody>
      {results.map((result) => (
        <tr key={`${result.metricId}-${result.view}`} className="border-b border-line/40 last:border-0">
          <td className="py-1 pr-2 text-ink">
            {result.label}
            {/* Below `sm` the two right-hand columns do not fit; what they say moves under the name. */}
            <span className="mt-0.5 block text-2xs text-faint sm:hidden" data-testid="report-row-evidence">
              {result.reference?.evidence ?? "no reference"} · reliability {Math.round(result.reliability * 100)}%
            </span>
          </td>
          <td className="numeric px-2 py-1 text-muted">{result.formatted}</td>
          <td className="numeric px-2 py-1 text-faint" data-testid="report-row-reference">
            {plainReference(result.reference)}
          </td>
          <td className="numeric px-2 py-1 text-right text-ink">
            {result.score === null ? "—" : Math.round(result.score)}
          </td>
          <td className="hidden px-2 py-1 text-right sm:table-cell">
            <span className="text-2xs text-faint">{result.reference?.evidence ?? "—"}</span>
          </td>
          <td className="numeric hidden px-2 py-1 text-right text-faint sm:table-cell">
            {Math.round(result.reliability * 100)}%
          </td>
        </tr>
      ))}
    </tbody>
  </table>
);

const ReportContent = ({ id }: { id: string }) => {
  const analysis = useActiveAnalysis();
  const computation = useAnalysisComputation();
  const frontImage = analysis?.images.find((i) => i.role === "front");
  const sideImage = analysis?.images.find((i) => i.role === "side");
  const frontUrl = useImageUrl(frontImage?.blobId);
  const sideUrl = useImageUrl(sideImage?.blobId);

  if (!analysis || !computation) return null;
  const { scores } = computation;

  const dedupe = (results: readonly MetricResult[]) => {
    const seen = new Set<string>();
    return results.filter((result) => {
      if (seen.has(result.metricId)) return false;
      seen.add(result.metricId);
      return true;
    });
  };
  const harmonyFront = dedupe(
    computation.resultsByView.front.filter((r) => METRIC_COLLECTIONS["harmony.front"].metricIds.includes(r.metricId)),
  );
  const harmonySide = dedupe(
    computation.resultsByView.side.filter((r) => METRIC_COLLECTIONS["harmony.side"].metricIds.includes(r.metricId)),
  );
  const angularity = dedupe(
    computation.scoringResults.filter((r) => METRIC_COLLECTIONS.angularity.metricIds.includes(r.metricId)),
  );
  const dimorphism = dedupe(
    computation.scoringResults.filter((r) => METRIC_COLLECTIONS.dimorphism.metricIds.includes(r.metricId)),
  );
  const weakest = [...computation.scoringResults]
    .filter((r) => r.value !== null && r.score !== null)
    .sort((a, b) => (a.score ?? 0) - (b.score ?? 0))
    .slice(0, 6);

  const ranked = scores.pillars
    .filter((pillar) => pillar.score !== null)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  // A category appears on one side only: with few categories the list is split in half instead of
  // naming the same one as both a strength and the thing holding the score back.
  const strongCount = Math.min(3, Math.ceil(ranked.length / 2));
  const strongestPillars = ranked.slice(0, strongCount);
  const weakestPillars = ranked.slice(strongCount).slice(-3).reverse();

  const evidenceUsed = [
    ...new Set(computation.scoringResults.map((r) => r.reference?.evidence).filter(Boolean)),
  ] as string[];

  return (
    <Page width="report">
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Report</h1>
          <p className="mt-1 text-[15px] text-muted">
            A printable summary of{" "}
            <Link to={`/analysis/${id}`} className="tap-link text-ink underline-offset-2 hover:underline">
              {analysis.name}
            </Link>
            . To get a PDF, press “Save as PDF” and choose “Save as PDF” as the printer in your browser.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button
            size="sm"
            variant="primary"
            leadingIcon={<Printer className="h-3.5 w-3.5" />}
            onClick={() => window.print()}
          >
            Save as PDF
          </Button>
          <Button
            size="sm"
            variant="outline"
            leadingIcon={<FileText className="h-3.5 w-3.5" />}
            onClick={() =>
              downloadText(
                analysisToMarkdown(analysis, computation),
                `${slugify(analysis.name)}-report.md`,
                "text/markdown",
              )
            }
          >
            Markdown
          </Button>
          <Button
            size="sm"
            variant="outline"
            leadingIcon={<Download className="h-3.5 w-3.5" />}
            onClick={() =>
              downloadText(metricsToCsv(analysis, computation), `${slugify(analysis.name)}-metrics.csv`, "text/csv")
            }
          >
            CSV
          </Button>
          <Button
            size="sm"
            variant="outline"
            leadingIcon={<FileJson className="h-3.5 w-3.5" />}
            onClick={() =>
              downloadJson(
                { engineVersion: ENGINE_VERSION, exportedAt: Date.now(), analysis },
                `${slugify(analysis.name)}.json`,
              )
            }
          >
            JSON
          </Button>
        </div>
      </div>

      <article className="space-y-6 rounded-2xl border border-line/60 bg-panel p-6 shadow-sm sm:p-8 print:rounded-none print:border-0 print:p-0 print:shadow-none">
        {scores.partial && (
          <div
            className="rounded-xl border border-warn/40 bg-warn/[0.08] px-4 py-3 text-sm leading-relaxed text-muted"
            data-testid="report-partial"
          >
            <strong className="text-ink">This report is incomplete.</strong> Some measurements are missing, so the score
            above rests on part of the picture only.{" "}
            {(scores.gaps ?? [])[0]?.action ?? "Add the missing photo or landmarks and the report updates itself."}
          </div>
        )}

        <header className="flex items-start justify-between gap-4 border-b border-line pb-3">
          <div>
            <div className="micro-label">FaceLab · face analysis report</div>
            <h2 className="mt-1 text-xl font-semibold tracking-tight text-ink">{analysis.name}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-faint">
              <Badge tone="neutral">engine {ENGINE_VERSION}</Badge>
              <Badge tone="neutral">
                {scores.profileName} v{scores.profileVersion}
              </Badge>
              <span>updated {formatRelative(analysis.updatedAt)}</span>
              {analysis.snapshot && <span>snapshot {formatRelative(analysis.snapshot.createdAt)}</span>}
            </div>
          </div>
          <ScoreDial
            score={scores.raw}
            display={scores.display === null ? "—" : scores.display.toFixed(scores.scale.decimals)}
            label={scores.scale.label}
            tier={scores.tier}
            coverage={scores.coverage}
            partial={scores.partial}
            basis={scores.basis}
            size={116}
          />
        </header>

        {/* A printed score must carry its own caveat: the page may be read without the app. */}
        <CoverageNote report={scores} className="rounded-xl border border-line px-4 py-3 text-xs leading-relaxed" />

        <div className="rounded-xl border border-warn/30 bg-warn/[0.06] px-4 py-3 text-xs leading-relaxed text-muted">
          <strong className="text-ink">This is an experimental aesthetic assessment, not a medical document.</strong> It
          compares measured geometry with published or modelled reference bands. It cannot diagnose, cannot assess
          health and says nothing about a person's worth. Reference bands are population averages; most people fall
          outside several of them.
        </div>

        {(frontUrl || sideUrl) && (
          <div className="grid grid-cols-2 gap-2">
            {[
              { url: frontUrl, role: "Front" },
              { url: sideUrl, role: "Side" },
            ].map(({ url, role }) =>
              url ? (
                <img
                  key={role}
                  src={url}
                  alt={role}
                  className="max-h-[260px] w-full rounded-xl border border-line object-cover"
                />
              ) : null,
            )}
          </div>
        )}

        <Section title="At a glance" subtitle="Strongest and weakest categories, and what to do next.">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="report-glance">
            <div>
              <div className="micro-label mb-1">Strongest</div>
              {strongestPillars.map((pillar) => (
                <div key={pillar.id} className="flex justify-between text-sm text-muted">
                  <span>{pillar.label}</span>
                  <span className="numeric text-ink">{pillar.score?.toFixed(0)}</span>
                </div>
              ))}
            </div>
            <div>
              <div className="micro-label mb-1">Holding it back</div>
              {weakestPillars.map((pillar) => (
                <div key={pillar.id} className="flex justify-between text-sm text-muted">
                  <span>{pillar.label}</span>
                  <span className="numeric text-ink">{pillar.score?.toFixed(0)}</span>
                </div>
              ))}
            </div>
          </div>
          {(scores.gaps ?? []).length > 0 && (
            <ul className="mt-3 space-y-0.5 text-sm text-muted" data-testid="report-next-steps">
              {(scores.gaps ?? []).map((gap) => (
                <li key={`${gap.state}:${(gap.views ?? []).join("+")}`}>· {gap.action}</li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Categories" subtitle="Each category combines measured geometry and, for features, ratings.">
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {scores.pillars.map((pillar) => (
              <div
                key={pillar.id}
                className="flex items-center justify-between rounded border border-line/70 px-2 py-1 text-xs"
              >
                <span className="text-muted">
                  {pillar.label}
                  {pillar.manualOverride && <span className="ml-1 text-manual">(manual)</span>}
                </span>
                <span className="flex items-center gap-2">
                  <span className="text-faint" title="Share of the total score that this category carries.">
                    {(pillar.weight * 100).toFixed(0)}% of score
                  </span>
                  <span className="numeric text-ink">{pillar.score === null ? "—" : pillar.score.toFixed(0)}</span>
                </span>
              </div>
            ))}
          </div>
          <p className="mt-1.5 text-2xs leading-relaxed text-faint">
            Coverage: {coverageLine(scores)} · missing-data policy{" "}
            {analysis.profile.missingData === "penalize" ? `penalty ${analysis.profile.missingPenalty}` : "renormalise"}{" "}
            · aggregation {analysis.profile.aggregation}. {scores.explanation.at(-1)}
          </p>
        </Section>

        {weakest.length > 0 && (
          <Section
            title="Values furthest from their reference band"
            subtitle="Lowest scoring values first; these are comparisons, not defects."
          >
            <MetricRows results={weakest} />
          </Section>
        )}

        {harmonyFront.length > 0 && (
          <Section title="Front harmony" subtitle="Vertical and horizontal proportions from the frontal view.">
            <MetricRows results={harmonyFront} />
          </Section>
        )}

        {harmonySide.length > 0 && (
          <Section title="Side harmony" subtitle="Profile angles relative to the Frankfurt horizontal.">
            <MetricRows results={harmonySide} />
          </Section>
        )}

        {angularity.length > 0 && (
          <Section title="Angularity" subtitle="Mandible, chin and malar geometry.">
            <MetricRows results={angularity} />
          </Section>
        )}

        {dimorphism.length > 0 && (
          <Section
            title="Dimorphism"
            subtitle={`Scored against ${analysis.settings.targetSex ? `${analysis.settings.targetSex}-typical` : "pooled"} reference bands.`}
          >
            <MetricRows results={dimorphism} />
          </Section>
        )}

        {computation.measurements.length > 0 && (
          <Section title="Manual measurements" subtitle="User-constructed geometry, recomputed live from landmarks.">
            <table className="w-full border-collapse text-left text-xs">
              <tbody>
                {computation.measurements.map((result) => (
                  <tr key={result.measurement.id} className="border-b border-line/40 last:border-0">
                    <td className="py-1 pr-2 text-ink">{result.measurement.name}</td>
                    <td className="px-2 py-1 text-faint">{result.measurement.view}</td>
                    <td className="numeric px-2 py-1 text-right text-muted">{result.formatted}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
        )}

        {analysis.featureRatings.length > 0 && (
          <Section
            title="Feature ratings"
            subtitle="Observational, partly subjective, and always attributed to a human or a model."
          >
            <table className="w-full border-collapse text-left text-xs">
              <tbody>
                {analysis.featureRatings.map((rating) => (
                  <tr key={rating.featureId} className="border-b border-line/40 last:border-0">
                    <td className="py-1 pr-2 text-ink">{FEATURE_BY_ID[rating.featureId]?.label ?? rating.featureId}</td>
                    <td className="numeric px-2 py-1 text-right text-muted">{Math.round(rating.value)}</td>
                    <td className="px-2 py-1 text-faint">
                      {rating.source}
                      {rating.source === "ai" && rating.model ? ` · ${rating.model}` : ""}
                    </td>
                    <td className="px-2 py-1 text-faint">{rating.note ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
        )}

        {analysis.interpretations && Object.keys(analysis.interpretations).length > 0 && (
          <Section
            title="Model explanations"
            subtitle="AI-generated text, stored with provider and model. It explains the numbers above; it did not produce them."
          >
            <div className="space-y-2">
              {Object.entries(analysis.interpretations).map(([key, entry]) => (
                <div key={key} className="rounded border border-line/70 px-2 py-1.5">
                  <div className="text-xs text-muted">
                    {key === "overall" ? "Overall" : (METRIC_BY_ID[key]?.label ?? key)}
                  </div>
                  <p className="mt-0.5 whitespace-pre-wrap text-xs leading-relaxed text-faint">{entry.text}</p>
                  <div className="mt-1 text-3xs uppercase tracking-wide text-faint">
                    {entry.provider} · {entry.model} · {formatRelative(entry.at)}
                  </div>
                </div>
              ))}
            </div>
          </Section>
        )}

        <Section title="How this was calculated" subtitle="The short version of the method.">
          <ul className="space-y-1 text-xs leading-relaxed text-faint">
            <li>
              · Landmarks were placed manually, detected locally with MediaPipe Face Landmarker, or both. No image left
              the device unless you enabled remote vision explicitly.
            </li>
            <li>
              · Every ratio, angle and distance is computed from those coordinates with deterministic arithmetic; no
              language model participates in measurement or scoring.
            </li>
            <li>
              · Each metric declares its source landmarks, formula and reference band. Scores express distance from that
              band through a {analysis.profile.curve.kind} curve.
            </li>
            <li>
              · The score is a property of the declared profile, not a standard. Profiles are editable data; the report
              records the exact version used.
            </li>
            <li>· Missing landmarks either renormalise the weights or are penalised, according to the profile.</li>
          </ul>
        </Section>

        <Section title="Evidence used" subtitle="Reference bands are tagged by how well-supported they are.">
          <div className="flex flex-wrap gap-1.5">
            {evidenceUsed.map((level) => (
              <span key={level} className="rounded border border-line px-1.5 py-0.5 text-2xs text-muted">
                <EvidenceBadge level={level as "established" | "contested" | "heuristic"} />{" "}
                <span className="text-faint">
                  {EVIDENCE_LABEL[level as "established" | "contested" | "heuristic"]} —{" "}
                  {EVIDENCE_HINT[level as "established" | "contested" | "heuristic"]}
                </span>
              </span>
            ))}
            {evidenceUsed.length === 0 && <span className="text-xs text-faint">No references evaluated.</span>}
          </div>
        </Section>

        <footer className="border-t border-line pt-2 text-2xs leading-relaxed text-faint">
          Generated by FaceLab {ENGINE_VERSION} on {new Date().toLocaleString()} from analysis {analysis.id}. Provenance
          tags: measured = deterministic geometry, derived = score under a declared profile, manual = human input, ai =
          model output. Files and measurements stay in this browser unless you export them.
        </footer>
      </article>
    </Page>
  );
};

export default function ReportPage() {
  const params = useParams() as { id: string };
  return (
    <AnalysisGuard id={params.id}>
      <ReportContent id={params.id} />
    </AnalysisGuard>
  );
}
