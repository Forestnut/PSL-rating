import * as React from "react";
import { Link, useParams } from "react-router";
import { Download, FileJson, FileText, Printer } from "lucide-react";
import { AnalysisGuard } from "@/components/analysis/AnalysisGuard";
import { AdvancedSection } from "@/components/analysis/AdvancedSection";
import { useActiveAnalysis, useAnalysisComputation, useImageUrl } from "@/hooks/useAnalysisData";
import { useExpertMode } from "@/hooks/useExpertMode";
import { FEATURE_BY_ID } from "@facelab/domain/features/catalog";
import { ENGINE_VERSION } from "@facelab/domain/analysis/types";
import { METRIC_BY_ID, METRIC_COLLECTIONS } from "@facelab/domain/metrics/registry";
import { EVIDENCE_HINT, EVIDENCE_LABEL, plainReference } from "@facelab/domain/metrics/reference";
import { coverageLine } from "@facelab/domain/scoring/describe";
import { analysisToMarkdown, downloadJson, downloadText, metricsToCsv, slugify } from "@/lib/export";
import { pickLocale, useLocale } from "@/lib/i18n";
import { localizeMetricLabel, localizePillarLabel } from "@/lib/metricLabels";
import { formatRelative } from "@/lib/utils";
import type { MetricResult } from "@facelab/domain/metrics/types";
import { Button } from "@/components/ui/Button";
import { CopyButton } from "@/components/ui/CopyButton";
import { Badge, EvidenceBadge, ScorePill } from "@/components/ui/Indicators";
import { ScoreDial, scoreColor } from "@/components/ui/DataViz";
import { CoverageNote } from "@/components/scoring/CoverageSummary";
import { Page } from "@/components/layout/Page";

const Section = ({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) => (
  <section className="break-inside-avoid border-t border-line/70 pt-5 print:border-line">
    <div className="mb-3">
      <h2 className="text-section font-semibold tracking-tight text-ink">{title}</h2>
      {subtitle && <p className="mt-0.5 text-sm leading-relaxed text-faint">{subtitle}</p>}
    </div>
    {children}
  </section>
);

const MetricRows = ({ results }: { results: readonly MetricResult[] }) => {
  const locale = useLocale();
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-line text-3xs uppercase tracking-wider text-faint">
            <th className="py-1.5 pr-2 font-medium">{pickLocale(locale, { en: "Metric", pl: "Pomiar" })}</th>
            <th className="px-2 py-1.5 font-medium">{pickLocale(locale, { en: "Value", pl: "Wartość" })}</th>
            <th className="px-2 py-1.5 font-medium">{pickLocale(locale, { en: "Reference", pl: "Norma" })}</th>
            <th className="px-2 py-1.5 text-right font-medium">{pickLocale(locale, { en: "Score", pl: "Wynik" })}</th>
            <th className="hidden px-2 py-1.5 text-right font-medium sm:table-cell">
              {pickLocale(locale, { en: "Evidence", pl: "Źródło" })}
            </th>
            <th className="hidden px-2 py-1.5 text-right font-medium sm:table-cell">
              {pickLocale(locale, { en: "Reliability", pl: "Pewność" })}
            </th>
          </tr>
        </thead>
        <tbody>
          {results.map((result) => (
            <tr key={`${result.metricId}-${result.view}`} className="border-b border-line/40 last:border-0">
              <td className="py-2 pr-2 text-ink">
                <span className="break-words font-medium">
                  {localizeMetricLabel(result.metricId, result.label, locale)}
                </span>
                {/* Below `sm` the two right-hand columns do not fit; what they say moves under the name. */}
                <span className="mt-0.5 block text-2xs text-faint sm:hidden" data-testid="report-row-evidence">
                  {result.reference?.evidence ?? "no reference"} · reliability {Math.round(result.reliability * 100)}%
                </span>
              </td>
              <td className="numeric px-2 py-2 text-muted">{result.formatted}</td>
              <td className="numeric px-2 py-2 text-faint" data-testid="report-row-reference">
                {plainReference(result.reference)}
              </td>
              <td className="numeric px-2 py-2 text-right font-medium text-ink">
                {result.score === null ? "—" : Math.round(result.score)}
              </td>
              <td className="hidden px-2 py-2 text-right sm:table-cell">
                <span className="text-2xs text-faint">{result.reference?.evidence ?? "—"}</span>
              </td>
              <td className="numeric hidden px-2 py-2 text-right text-faint sm:table-cell">
                {Math.round(result.reliability * 100)}%
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

const ReportContent = ({ id }: { id: string }) => {
  const expertMode = useExpertMode();
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });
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
  const scoredMetrics = [...computation.scoringResults].filter((r) => r.value !== null && r.score !== null);
  const standoutMetrics = [...scoredMetrics].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, 3);
  const weakest = [...scoredMetrics].sort((a, b) => (a.score ?? 0) - (b.score ?? 0)).slice(0, 6);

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

  const thumbnails = [
    { url: frontUrl, role: "Front view" },
    { url: sideUrl, role: "Side profile" },
  ].filter((item): item is { url: string; role: string } => Boolean(item.url));

  const jsonPayload = JSON.stringify({ engineVersion: ENGINE_VERSION, analysis }, null, 2);

  return (
    <Page width="report">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Report</h1>
          <p className="mt-1 text-[15px] text-muted">
            Editorial aesthetic dossier for{" "}
            <Link to={`/analysis/${id}`} className="tap-link text-ink underline-offset-2 hover:underline">
              {analysis.name}
            </Link>
            . Choose “Save as PDF” in your browser print dialog for an archival copy.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button
            size="sm"
            variant="primary"
            className="min-h-[44px] sm:min-h-0"
            leadingIcon={<Printer className="h-3.5 w-3.5" />}
            onClick={() => window.print()}
          >
            {L("Save as PDF", "Zapisz jako PDF")}
          </Button>
          {expertMode && (
            <>
              <Button
                size="sm"
                variant="outline"
                className="min-h-[44px] sm:min-h-0"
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
                className="min-h-[44px] sm:min-h-0"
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
                className="min-h-[44px] sm:min-h-0"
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
            </>
          )}
        </div>
      </div>

      <article className="space-y-6 rounded-2xl border border-line/70 bg-panel p-5 shadow-sm sm:p-8 print:rounded-none print:border-0 print:p-0 print:shadow-none">
        {scores.partial && (
          <div
            className="rounded-xl border border-warn/40 bg-warn/[0.08] px-4 py-3 text-sm leading-relaxed text-muted"
            data-testid="report-partial"
          >
            <strong className="text-ink">This dossier is incomplete.</strong> Some measurements are missing, so the
            composite score reflects only the evaluated inputs.{" "}
            {(scores.gaps ?? [])[0]?.action ?? "Add the missing photo or landmarks and the dossier updates live."}
          </div>
        )}

        <header className="rounded-xl border border-line/70 bg-canvas/40 p-4 sm:p-5 print:border-line print:bg-transparent">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="micro-label">FaceLab · Aesthetic Dossier</div>
              <h2 className="break-words text-2xl font-semibold tracking-tight text-ink">{analysis.name}</h2>
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-faint">
                <Badge tone="neutral">
                  {scores.profileName} v{scores.profileVersion}
                </Badge>
                {analysis.settings.targetSex && <Badge tone="neutral">{analysis.settings.targetSex} reference</Badge>}
                <span>updated {formatRelative(analysis.updatedAt)}</span>
                {analysis.snapshot && <span>· snapshot {formatRelative(analysis.snapshot.createdAt)}</span>}
              </div>

              {thumbnails.length > 0 && (
                <div className="flex flex-wrap gap-3 pt-2">
                  {thumbnails.map(({ url, role }) => (
                    <figure
                      key={role}
                      className="overflow-hidden rounded-lg border border-line bg-panel/70 print:border-line"
                    >
                      <img
                        src={url}
                        alt={role}
                        className="h-24 w-20 object-cover sm:h-28 sm:w-24"
                        style={{ objectPosition: "center 35%" }}
                      />
                      <figcaption className="border-t border-line/60 px-2 py-0.5 text-center text-2xs text-faint">
                        {role}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              )}
            </div>

            <div className="flex shrink-0 flex-col items-center self-start sm:self-center">
              <ScoreDial
                score={scores.raw}
                display={scores.display === null ? "—" : scores.display.toFixed(scores.scale.decimals)}
                label={scores.scale.label}
                tier={scores.tier}
                coverage={scores.coverage}
                partial={scores.partial}
                basis={scores.basis}
                size={122}
              />
            </div>
          </div>
        </header>

        {/* A printed score must carry its own caveat: the page may be read without the app. */}
        <CoverageNote report={scores} className="rounded-xl border border-line px-4 py-2.5 text-xs leading-relaxed" />

        <div className="rounded-xl border border-warn/30 bg-warn/[0.06] px-4 py-3 text-xs leading-relaxed text-muted">
          <strong className="text-ink">Experimental aesthetic assessment, not a medical document.</strong> Ratios and
          angles are compared against published or modelled reference bands. This dossier cannot diagnose health
          conditions and says nothing about personal worth.
        </div>

        <Section
          title="Executive highlights"
          subtitle="Standout categories on the left and priority focus areas on the right."
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2" data-testid="report-glance">
            <div className="min-w-0 rounded-xl border border-good/25 bg-good/[0.04] p-4 print:border-line print:bg-transparent">
              <div className="micro-label text-good">Top strengths</div>
              <div className="mt-2.5 space-y-2">
                {strongestPillars.length > 0 ? (
                  strongestPillars.map((pillar) => (
                    <div key={pillar.id} className="flex items-center justify-between gap-2 text-sm">
                      <span className="min-w-0 break-words font-medium text-ink">
                        {localizePillarLabel(pillar.id, pillar.label, locale)}
                      </span>
                      <ScorePill score={pillar.score} />
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-faint">Add landmarks to see strongest categories.</p>
                )}
              </div>
              {standoutMetrics.length > 0 && (
                <div className="mt-3 border-t border-line/60 pt-2.5">
                  <div className="text-2xs uppercase tracking-wider text-faint">Standout measurements</div>
                  <ul className="mt-1 space-y-1 text-xs text-muted">
                    {standoutMetrics.map((metric) => (
                      <li key={metric.metricId} className="flex items-center justify-between gap-2">
                        <span className="min-w-0 break-words">
                          {localizeMetricLabel(metric.metricId, metric.label, locale)}
                        </span>
                        <span className="numeric shrink-0 text-good">{Math.round(metric.score ?? 0)}/100</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="min-w-0 rounded-xl border border-warn/25 bg-warn/[0.04] p-4 print:border-line print:bg-transparent">
              <div className="micro-label text-warn">Priority focus areas</div>
              <div className="mt-2.5 space-y-2">
                {weakestPillars.length > 0 ? (
                  weakestPillars.map((pillar) => (
                    <div key={pillar.id} className="flex items-center justify-between gap-2 text-sm">
                      <span className="min-w-0 break-words font-medium text-ink">
                        {localizePillarLabel(pillar.id, pillar.label, locale)}
                      </span>
                      <ScorePill score={pillar.score} />
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-faint">No lower-scoring categories identified yet.</p>
                )}
              </div>
              {weakest.length > 0 && (
                <div className="mt-3 border-t border-line/60 pt-2.5">
                  <div className="text-2xs uppercase tracking-wider text-faint">Furthest from reference</div>
                  <ul className="mt-1 space-y-1 text-xs text-muted">
                    {weakest.slice(0, 3).map((metric) => (
                      <li key={metric.metricId} className="flex items-center justify-between gap-2">
                        <span className="min-w-0 break-words">
                          {localizeMetricLabel(metric.metricId, metric.label, locale)}
                        </span>
                        <span className="numeric shrink-0 text-ink">{Math.round(metric.score ?? 0)}/100</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {(scores.gaps ?? []).length > 0 && (
                <ul
                  className="mt-3 space-y-1 border-t border-line/60 pt-2.5 text-xs text-muted"
                  data-testid="report-next-steps"
                >
                  {(scores.gaps ?? []).map((gap) => (
                    <li key={`${gap.state}:${(gap.views ?? []).join("+")}`} className="break-words">
                      · {gap.action}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </Section>

        <Section
          title="Category profile"
          subtitle="Visual pillar scores combining deterministic geometry and optional feature ratings."
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {scores.pillars.map((pillar) => {
              const widthPct = pillar.score === null ? 0 : Math.max(0, Math.min(100, pillar.score));
              return (
                <div
                  key={pillar.id}
                  className="min-w-0 rounded-lg border border-line/70 bg-canvas/30 p-3 print:bg-transparent"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="min-w-0 break-words font-medium text-ink">
                      {localizePillarLabel(pillar.id, pillar.label, locale)}
                      {pillar.manualOverride && <span className="ml-1 text-manual">(manual)</span>}
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className="numeric text-faint" title="Share of the total score that this category carries.">
                        {(pillar.weight * 100).toFixed(0)}% wt
                      </span>
                      <span className="numeric font-semibold text-ink">
                        {pillar.score === null ? "—" : pillar.score.toFixed(0)}
                      </span>
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-line/70">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${widthPct}%`, background: scoreColor(pillar.score) }}
                    />
                  </div>
                  <div className="mt-1 flex justify-between text-2xs text-faint">
                    <span>{Math.round(pillar.coverage * 100)}% coverage</span>
                    <span>
                      {pillar.contributions.filter((c) => c.present).length}/{pillar.contributions.length} inputs
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
          <p className="mt-2 text-xs leading-relaxed text-faint">Coverage: {coverageLine(scores)}</p>
        </Section>

        {weakest.length > 0 && (
          <Section
            title="Values furthest from their reference band"
            subtitle="Lowest scoring values first; these are geometric comparisons, not defects."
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
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <tbody>
                  {computation.measurements.map((result) => (
                    <tr key={result.measurement.id} className="border-b border-line/40 last:border-0">
                      <td className="py-1.5 pr-2 text-ink">{result.measurement.name}</td>
                      <td className="px-2 py-1.5 text-faint">{result.measurement.view}</td>
                      <td className="numeric px-2 py-1.5 text-right text-muted">{result.formatted}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        )}

        {analysis.featureRatings.length > 0 && (
          <Section
            title="Feature ratings"
            subtitle="Observational, partly subjective, and always attributed to a human or a model."
          >
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <tbody>
                  {analysis.featureRatings.map((rating) => (
                    <tr key={rating.featureId} className="border-b border-line/40 last:border-0">
                      <td className="py-1.5 pr-2 text-ink">
                        {FEATURE_BY_ID[rating.featureId]?.label ?? rating.featureId}
                      </td>
                      <td className="numeric px-2 py-1.5 text-right text-muted">{Math.round(rating.value)}</td>
                      <td className="px-2 py-1.5 text-faint">
                        {rating.source}
                        {rating.source === "ai" && rating.model ? ` · ${rating.model}` : ""}
                      </td>
                      <td className="px-2 py-1.5 text-faint">{rating.note ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        )}

        {analysis.interpretations && Object.keys(analysis.interpretations).length > 0 && (
          <Section
            title="Model explanations"
            subtitle="AI-generated text, stored with provider and model. It explains the numbers above; it did not produce them."
          >
            <div className="space-y-2">
              {Object.entries(analysis.interpretations).map(([key, entry]) => (
                <div key={key} className="min-w-0 rounded-lg border border-line/70 px-3 py-2">
                  <div className="text-xs font-medium text-ink">
                    {key === "overall"
                      ? L("Overall", "Ogólny")
                      : localizeMetricLabel(key, METRIC_BY_ID[key]?.label ?? key, locale)}
                  </div>
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-xs leading-relaxed text-muted">
                    {entry.text}
                  </p>
                  <div className="mt-1 text-3xs uppercase tracking-wide text-faint">
                    {entry.provider} · {entry.model} · {formatRelative(entry.at)}
                  </div>
                </div>
              ))}
            </div>
          </Section>
        )}

        {expertMode && (
          <AdvancedSection
            title="Technical audit & methodology"
            hint="engine metadata, provenance, evidence tags & raw JSON payload"
            testId="report-methodology"
            className="print:shadow-none"
          >
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-line/70 bg-canvas/50 p-3 text-xs">
                  <div className="micro-label mb-1.5">Engine &amp; profile audit</div>
                  <dl className="space-y-1">
                    {[
                      ["Engine version", ENGINE_VERSION],
                      ["Profile", `${scores.profileName} v${scores.profileVersion}`],
                      ["Analysis ID", analysis.id],
                      [
                        "Missing-data policy",
                        analysis.profile.missingData === "penalize"
                          ? `penalty ${analysis.profile.missingPenalty}`
                          : "renormalise",
                      ],
                      ["Aggregation", analysis.profile.aggregation],
                      ["Curve", `${analysis.profile.curve.kind} (σ×${analysis.profile.curve.sigmaScale})`],
                    ].map(([k, v]) => (
                      <div key={k} className="flex justify-between gap-2">
                        <dt className="text-faint">{k}</dt>
                        <dd className="numeric break-all text-right text-muted">{v}</dd>
                      </div>
                    ))}
                  </dl>
                </div>

                <div className="rounded-lg border border-line/70 bg-canvas/50 p-3 text-xs">
                  <div className="micro-label mb-1.5">How this was calculated</div>
                  <ul className="space-y-1 leading-relaxed text-faint">
                    <li>· Landmarks were placed manually or detected locally via MediaPipe Face Landmarker.</li>
                    <li>· Every ratio, angle, and distance is deterministic; no language model alters scores.</li>
                    <li>
                      · Metrics compare coordinates to reference bands using a {analysis.profile.curve.kind} curve.
                    </li>
                    <li>· Missing inputs either renormalise weights or apply the profile penalty.</li>
                  </ul>
                </div>
              </div>

              <div>
                <div className="micro-label mb-1.5">Evidence used</div>
                <div className="flex flex-wrap gap-1.5">
                  {evidenceUsed.map((level) => (
                    <span key={level} className="rounded border border-line px-2 py-1 text-2xs text-muted">
                      <EvidenceBadge level={level as "established" | "contested" | "heuristic"} />{" "}
                      <span className="text-faint">
                        {EVIDENCE_LABEL[level as "established" | "contested" | "heuristic"]} —{" "}
                        {EVIDENCE_HINT[level as "established" | "contested" | "heuristic"]}
                      </span>
                    </span>
                  ))}
                  {evidenceUsed.length === 0 && <span className="text-xs text-faint">No references evaluated.</span>}
                </div>
              </div>

              <div className="rounded-lg border border-line/70 bg-canvas/50 p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="micro-label">Raw JSON payload</span>
                  <div className="no-print flex items-center gap-1.5">
                    <CopyButton value={jsonPayload} label="Copy JSON" size="xs" />
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() =>
                        downloadJson(
                          { engineVersion: ENGINE_VERSION, exportedAt: Date.now(), analysis },
                          `${slugify(analysis.name)}.json`,
                        )
                      }
                    >
                      Download JSON
                    </Button>
                  </div>
                </div>
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded border border-line bg-canvas p-2.5 font-mono text-2xs leading-relaxed text-muted">
                  {jsonPayload}
                </pre>
              </div>

              <footer className="border-t border-line pt-2 text-2xs leading-relaxed text-faint">
                Generated by FaceLab {ENGINE_VERSION} from analysis {analysis.id}. Provenance tags: measured =
                deterministic geometry, derived = score under a declared profile, manual = human input, ai = model
                output. Files and measurements stay in this browser unless you export them. {scores.explanation.at(-1)}
              </footer>
            </div>
          </AdvancedSection>
        )}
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
