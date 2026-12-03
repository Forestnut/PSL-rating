"use client";

/**
 * Metric detail panel — every number in the product can be opened into this view.
 *
 * It shows where the value came from (landmarks + reliability), how it maps onto its reference range,
 * the exact formula, the visual construction, any manual override, the historical trajectory and any
 * stored AI interpretation — with each of those clearly separated by provenance.
 */
import * as React from "react";
import Link from "next/link";
import { AlertTriangle, ArrowUpRight, History, Info, RotateCcw, Save, Sparkles } from "lucide-react";
import { METRIC_BY_ID } from "@facelab/domain/metrics/registry";
import { EVIDENCE_HINT, EVIDENCE_LABEL, formatReference, formatValue } from "@facelab/domain/metrics/reference";
import { LANDMARK_BY_ID } from "@facelab/domain/landmarks/catalog";
import { missingLandmarkNames } from "@facelab/domain/metrics/evaluate";
import { METRIC_CATEGORY_LABEL } from "@facelab/domain/scoring/types";
import { viewList } from "@facelab/domain/scoring/engine";
import type { ViewType } from "@facelab/domain/landmarks/types";
import { useActiveAnalysis, useAnalysisComputation, useImageUrl } from "@/hooks/useAnalysisData";
import { useAnalysisStore } from "@/store/analysis";
import { useSettingsStore } from "@/store/settings";
import { useAI } from "@/hooks/useAI";
import { interpretMetric, AIError } from "@/ai/client";
import { toast } from "@/store/ui";
import { cn } from "@/lib/utils";
import { Badge, ConfidenceBar, EvidenceBadge, ProvenanceBadge, ScorePill } from "@/components/ui/Indicators";
import { Button } from "@/components/ui/Button";
import { Callout, Divider, EmptyState } from "@/components/ui/Surfaces";
import { Field, NumberInput, Textarea } from "@/components/ui/Controls";
import { RangeBar, Sparkline } from "@/components/ui/DataViz";
import { ImageWithOverlay } from "@/components/analysis/ImageWithOverlay";
import type { OverlayPrimitive } from "@facelab/domain/metrics/overlay";

export const MetricDetail = ({ metricId, view }: { metricId: string; view?: ViewType | null }) => {
  const analysis = useActiveAnalysis();
  const computation = useAnalysisComputation();
  const setMetricOverride = useAnalysisStore((s) => s.setMetricOverride);
  const setInterpretation = useAnalysisStore((s) => s.setInterpretation);
  const settings = useSettingsStore((s) => s.settings);
  const ai = useAI();
  const [explaining, setExplaining] = React.useState(false);
  /** Local override for the overlay switch: this panel explains geometry, so it can show it anyway. */
  const [showConstruction, setShowConstruction] = React.useState(false);
  const [overrideScore, setOverrideScore] = React.useState<string>("");
  const [overrideNote, setOverrideNote] = React.useState<string>("");

  const def = METRIC_BY_ID[metricId];
  const result = React.useMemo(() => {
    if (!computation) return undefined;
    if (view) {
      const direct = computation.resultsByView[view]?.find((r) => r.metricId === metricId);
      if (direct) return direct;
    }
    return computation.scoringResults.find((r) => r.metricId === metricId);
  }, [computation, metricId, view]);

  // The photograph the value was measured on. A scoring result is filed under the metric's canonical
  // view; when the value came from another image (a front metric read from a three-quarter photograph)
  // the overlay belongs on that image, not on a front view that may not exist.
  const activeView: ViewType = result?.sourceView ?? result?.view ?? view ?? def?.views[0] ?? "front";
  const image = analysis?.images.find((i) => i.role === activeView);
  const imageUrl = useImageUrl(image?.blobId);
  const resolver = computation?.resolvers[activeView];
  const interpretation = analysis?.interpretations[metricId];

  React.useEffect(() => {
    setOverrideScore(result?.override?.score !== undefined ? String(result.override.score) : "");
    setOverrideNote(result?.override?.note ?? "");
  }, [result?.override?.score, result?.override?.note, metricId]);

  const explain = async () => {
    if (!def || !result) return;
    const binding = ai.bindingFor("interpretation");
    if (!binding) {
      toast.error("No model bound", "Configure a provider in Settings → AI to generate explanations.");
      return;
    }
    setExplaining(true);
    try {
      const response = await interpretMetric({
        providerId: binding.providerId,
        model: binding.model,
        temperature: settings.ai.temperature,
        metric: {
          metricId: def.id,
          label: def.label,
          group: def.group,
          view: result.view,
          value: result.value,
          formatted: result.formatted,
          unit: result.unit,
          score: result.score,
          reliability: result.reliability,
          evidence: def.evidence,
          reference: result.reference
            ? {
                kind: result.reference.kind,
                min: result.reference.min,
                max: result.reference.max,
                target: result.reference.target,
                evidence: result.reference.evidence,
                source: result.reference.source,
                note: result.reference.note,
              }
            : undefined,
          deviation: result.deviation,
          provenance: result.provenance,
          sources: [...def.sources],
          interpretation: def.interpretation,
          profileName: analysis?.profile.name,
          scaleLabel: analysis?.profile.scale.label,
          targetPresentation: analysis?.settings.targetSex ?? null,
        },
      });
      setInterpretation(def.id, {
        targetId: def.id,
        text: response.text,
        model: response.model,
        provider: response.providerId,
        at: response.at,
        durationMs: response.durationMs,
        fingerprint: response.fingerprint,
      });
      toast.success("Explanation stored", `${binding.label} · ${response.model}`);
    } catch (error) {
      toast.error(
        "Explanation failed",
        error instanceof AIError
          ? `${error.message}${error.detail ? ` — ${error.detail}` : ""}`
          : error instanceof Error
            ? error.message
            : "Unknown error",
      );
    } finally {
      setExplaining(false);
    }
  };

  const overlay = React.useMemo(() => {
    if (!def || !resolver) return null;
    try {
      const explicit = def.overlay?.(resolver);
      if (explicit) return explicit;
      const primitives: OverlayPrimitive[] = [];
      const points = def.sources
        .map((id) => ({ id, p: resolver.get(id) }))
        .filter((entry): entry is { id: string; p: { x: number; y: number } } => !!entry.p);
      for (const point of points)
        primitives.push({ kind: "point", at: point.p, label: LANDMARK_BY_ID[point.id]?.abbr ?? point.id });
      if (points.length === 2) primitives.push({ kind: "segment", from: points[0].p, to: points[1].p, tone: "accent" });
      return primitives.length ? { primitives } : null;
    } catch {
      return null;
    }
  }, [def, resolver]);

  const history = React.useMemo(() => {
    if (!analysis) return [];
    return [...analysis.snapshots].reverse().map((snapshot) => {
      const found = snapshot.results[activeView]?.find((r) => r.metricId === metricId);
      return found?.value ?? null;
    });
  }, [analysis, metricId, activeView]);

  if (!def) {
    return <EmptyState title="Unknown metric" description={`No metric is registered under "${metricId}".`} />;
  }

  if (!analysis || !computation) {
    return (
      <EmptyState
        icon={<Info className="h-4 w-4" />}
        title="No analysis open"
        description="Open an analysis to inspect individual metrics, their landmarks and reference ranges."
        action={
          <Link href="/new">
            <Button size="sm">Create an analysis</Button>
          </Link>
        }
      />
    );
  }

  const needsAnotherView = !result;

  return (
    <div className="space-y-5">
      {/* ------------------------------------------------------------ header */}
      <div>
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
          <Badge tone="neutral">{METRIC_CATEGORY_LABEL[def.category]}</Badge>
          <EvidenceBadge level={def.evidence} />
          {result && <ProvenanceBadge provenance={result.provenance} />}
          {result?.override && <Badge tone="manual">Overridden</Badge>}
        </div>
        <h2 className="text-section font-medium leading-tight text-ink">{def.label}</h2>
        <div className="mt-1 flex items-center gap-2 text-sm text-faint">
          <span className="numeric">{def.id}</span>
          <span>·</span>
          <span>{def.group}</span>
          <span>·</span>
          <span className="uppercase tracking-wide">{def.views.join(" / ")}</span>
        </div>
      </div>

      {needsAnotherView ? (
        <Callout tone="warn" icon={<AlertTriangle className="h-4 w-4" />} title="This metric cannot be evaluated yet">
          It needs a <strong className="text-ink">{viewList(def.views)}</strong> image with landmarks. Add that view in
          the landmark editor and the value, score and overlay will appear here.
        </Callout>
      ) : (
        <>
          {result.sourceView && (
            <div
              className="flex items-start gap-1.5 text-sm text-muted"
              data-testid="metric-source-view"
              data-source-view={result.sourceView}
            >
              <Info className="mt-0.5 h-3 w-3 shrink-0 text-faint" />
              <span>
                Measured on the <strong className="text-ink">{viewList([result.sourceView])}</strong> image. This is a{" "}
                {viewList([result.view])}-view metric: the value is what that photograph shows, read with reduced
                reliability.
              </span>
            </div>
          )}
          {/* -------------------------------------------------------- value */}
          <div className="rounded-lg border border-line bg-canvas/50 p-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="micro-label">Value</div>
                <div className="numeric mt-0.5 text-2xl font-medium text-ink">{result.formatted}</div>
                {result.deviation && result.reference && (
                  <div className="mt-1 text-sm text-muted">
                    {result.deviation.direction === "inside"
                      ? "Inside the reference range"
                      : `${formatValue(result.deviation.signed * -1, def.unit)} from the nearest bound (${Math.round(
                          result.deviation.relative * 100,
                        )}% of band width)`}
                  </div>
                )}
              </div>
              <div className="flex flex-col items-end gap-1.5">
                <div className="flex items-center gap-1.5">
                  <span className="micro-label">Score</span>
                  <ScorePill score={result.score} />
                </div>
                {result.baseScore !== null &&
                  result.score !== null &&
                  Math.abs(result.baseScore - result.score) > 0.05 && (
                    <span className="numeric text-xs text-faint">computed {result.baseScore.toFixed(0)}</span>
                  )}
                <div className="flex items-center gap-1.5">
                  <span className="micro-label">Reliability</span>
                  <ConfidenceBar value={result.reliability} showLabel />
                </div>
              </div>
            </div>

            <div className="mt-3">
              <RangeBar value={result.value} reference={result.reference} unit={def.unit} score={result.score} />
            </div>

            {result.error && (
              <div className="mt-2 flex items-start gap-1.5 text-sm text-warn">
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                {result.error}
              </div>
            )}
            {result.value === null && result.missingSources && result.missingSources.length > 0 && (
              <div className="mt-2 flex items-start gap-1.5 text-sm text-warn" data-testid="metric-missing-landmarks">
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                <span>
                  No value yet. Not placed on the {viewList([result.sourceView ?? result.view])} image:{" "}
                  {missingLandmarkNames(result.missingSources, result.sourceView ?? result.view).join(", ")}.
                </span>
              </div>
            )}
          </div>
        </>
      )}

      {/* ------------------------------------------------------------ overlay */}
      {image && imageUrl && overlay && (
        <div>
          <div className="flex items-center justify-between gap-2">
            <div className="micro-label mb-1.5">Measurement construction</div>
            {/* Turning overlays off in Settings hides this drawing too, but a metric's definition is
                exactly this construction — so it can be shown for this panel without changing the
                preference. */}
            {!settings.ui.showOverlays && (
              <button
                type="button"
                onClick={() => setShowConstruction(true)}
                className="mb-1.5 rounded text-xs text-accent underline decoration-accent/40 underline-offset-2 transition-colors hover:decoration-accent"
              >
                {showConstruction ? "Shown for this panel" : "Overlays are off — show it"}
              </button>
            )}
          </div>
          {(settings.ui.showOverlays || showConstruction) && (
            <ImageWithOverlay
              src={imageUrl}
              width={image.width}
              height={image.height}
              rotation={image.transform.rotation}
              primitives={overlay.primitives}
              className="aspect-[4/5] w-full rounded-lg border border-line bg-canvas"
              showLabels
            />
          )}
          {overlay.caption && <p className="mt-1.5 text-sm leading-snug text-faint">{overlay.caption}</p>}
          {analysis && (
            <Link
              href={`/analysis/${analysis.id}/editor?view=${activeView}&metric=${def.id}`}
              className="mt-1.5 inline-block text-xs text-accent hover:underline"
            >
              Inspect in the editor with live landmarks →
            </Link>
          )}
        </div>
      )}

      {/* ------------------------------------------------------------ definition */}
      <div className="space-y-3">
        <div>
          <div className="micro-label mb-1">Definition</div>
          <p className="text-base leading-relaxed text-muted">{def.description}</p>
        </div>
        <div>
          <div className="micro-label mb-1">Formula</div>
          <code className="block rounded border border-line bg-canvas/70 px-2.5 py-2 font-mono text-sm leading-relaxed text-accent">
            {def.formula}
          </code>
        </div>
        <div>
          <div className="micro-label mb-1">Reference</div>
          <div className="flex flex-wrap items-center gap-2 text-base text-muted">
            <span className="numeric text-ink">{formatReference(result?.reference ?? def.reference, def.unit)}</span>
            <Badge tone={def.evidence === "established" ? "good" : def.evidence === "contested" ? "warn" : "neutral"}>
              {EVIDENCE_LABEL[def.evidence]}
            </Badge>
            {def.source && <span className="text-sm text-faint">{def.source}</span>}
          </div>
          <p className="mt-1 text-sm leading-snug text-faint">{EVIDENCE_HINT[def.evidence]}</p>
          {(result?.reference ?? def.reference)?.note && (
            <p className="mt-1 text-sm leading-snug text-faint">{(result?.reference ?? def.reference)?.note}</p>
          )}
        </div>
      </div>

      {/* ------------------------------------------------------------ interpretation */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {(
          [
            ["Low", def.interpretation.low, "border-bad/20"],
            ["Typical", def.interpretation.typical, "border-line"],
            ["High", def.interpretation.high, "border-warn/20"],
          ] as const
        ).map(([label, text, border]) => (
          <div key={label} className={cn("rounded-md border bg-canvas/40 p-2", border)}>
            <div className="micro-label mb-0.5">{label}</div>
            <div className="text-sm leading-snug text-muted">{text ?? "—"}</div>
          </div>
        ))}
      </div>

      {/* ------------------------------------------------------------ landmarks */}
      <div>
        <div className="flex items-center justify-between">
          <div className="micro-label">Source landmarks</div>
          <span className="text-xs text-faint">{def.sources.length} points</span>
        </div>
        <div className="mt-1.5 space-y-1">
          {def.sources.map((id) => {
            const landmark = LANDMARK_BY_ID[id];
            const confidence = resolver?.confidence(id) ?? 0;
            const missing = confidence === 0;
            return (
              <div
                key={id}
                className="flex items-center justify-between gap-2 rounded border border-line/60 bg-canvas/40 px-2 py-1"
              >
                {/* Below `sm` both lines wrap: on one line a phone showed half of a description that had
                    already been shortened to 74 characters. */}
                <div className="min-w-0" data-source-landmark={id}>
                  <div className="text-sm text-ink sm:truncate">{landmark?.name ?? id}</div>
                  <div className="text-xs leading-snug text-faint sm:truncate">
                    {landmark?.description.slice(0, 74)}
                    {(landmark?.description.length ?? 0) > 74 ? "…" : ""}
                  </div>
                </div>
                {missing ? <Badge tone="bad">missing</Badge> : <ConfidenceBar value={confidence} showLabel />}
              </div>
            );
          })}
        </div>
      </div>

      {/* ------------------------------------------------------------ override */}
      <div className="rounded-lg border border-manual/25 bg-manual/[0.04] p-3">
        <div className="mb-2 flex items-center gap-2">
          <Badge tone="manual">Manual override</Badge>
          <span className="text-sm text-muted">Replace the computed score with your own judgement.</span>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[120px_1fr]">
          <Field label="Score (0–100)">
            <NumberInput
              value={overrideScore === "" ? Number.NaN : Number(overrideScore)}
              onChange={(value) => setOverrideScore(String(value))}
              min={0}
              max={100}
              ariaLabel="Override score"
            />
          </Field>
          <Field label="Reason">
            <Textarea
              value={overrideNote}
              onChange={(event) => setOverrideNote(event.target.value)}
              placeholder="Why does your assessment differ from the computed value?"
              className="min-h-[34px]"
            />
          </Field>
        </div>
        <div className="mt-2 flex items-center gap-2">
          <Button
            size="sm"
            variant="primary"
            leadingIcon={<Save className="h-3 w-3" />}
            onClick={() => {
              const score = Number(overrideScore);
              if (!Number.isFinite(score) || score < 0 || score > 100) {
                toast.error("Override needs a score between 0 and 100");
                return;
              }
              setMetricOverride(metricId, { score, note: overrideNote || undefined, at: Date.now() });
              toast.success("Override saved", "The metric is now marked as manual input.");
            }}
          >
            Save override
          </Button>
          {result?.override && (
            <Button
              size="sm"
              variant="ghost"
              leadingIcon={<RotateCcw className="h-3 w-3" />}
              onClick={() => {
                setMetricOverride(metricId, null);
                setOverrideScore("");
                setOverrideNote("");
                toast.info("Override cleared");
              }}
            >
              Reset to computed
            </Button>
          )}
        </div>
      </div>

      {/* ------------------------------------------------------------ history */}
      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <History className="h-3 w-3 text-faint" />
            <span className="micro-label">History</span>
          </div>
          <span className="text-xs text-faint">{analysis.snapshots.length} snapshots</span>
        </div>
        {history.filter((v) => v !== null).length >= 2 ? (
          <div className="flex items-center justify-between gap-3 rounded border border-line bg-canvas/40 px-2.5 py-2">
            <Sparkline values={history} width={220} height={32} />
            <div className="text-right">
              <div className="numeric text-sm text-ink">{formatValue(history.at(-1) ?? null, def.unit)}</div>
              <div className="text-xs text-faint">latest snapshot</div>
            </div>
          </div>
        ) : (
          <p className="text-sm leading-snug text-faint">
            Take a snapshot from the analysis overview to start tracking this metric over time.
          </p>
        )}
      </div>

      {/* ------------------------------------------------------------ AI */}
      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Sparkles className="h-3 w-3 text-ai" />
            <span className="micro-label">AI interpretation</span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="xs"
              variant={interpretation ? "ghost" : "outline"}
              loading={explaining}
              onClick={() => void explain()}
              leadingIcon={!explaining ? <Sparkles className="h-3 w-3" /> : undefined}
            >
              {interpretation ? "Regenerate" : "Explain"}
            </Button>
            <Link
              href={`/facegpt?q=${encodeURIComponent(`Explain my ${def.label} value of ${result?.formatted ?? "?"} in context.`)}`}
              className="inline-flex items-center gap-1 text-xs text-accent hover:underline"
            >
              FaceGPT <ArrowUpRight className="h-2.5 w-2.5" />
            </Link>
          </div>
        </div>
        {interpretation ? (
          <div className="rounded border border-ai/25 bg-ai/[0.05] p-2.5">
            <div className="mb-1 flex flex-wrap items-center gap-1.5">
              <ProvenanceBadge provenance="ai" withHint={false} />
              <span className="text-xs text-faint">
                {interpretation.provider} · {interpretation.model} · {new Date(interpretation.at).toLocaleString()}
              </span>
            </div>
            <p className="whitespace-pre-wrap text-base leading-relaxed text-muted">{interpretation.text}</p>
          </div>
        ) : (
          <p className="text-sm leading-snug text-faint">
            No interpretation stored. Use <strong className="text-muted">Explain</strong> to ask the bound model about
            this single value; the response is stored with its provider and model and never mixed into measured values
            or scores.
          </p>
        )}
      </div>

      <Divider />
      <p className="text-xs leading-relaxed text-faint">
        FaceLab reports experimental aesthetic assessments. Reference ranges are descriptive population summaries, not
        medical norms, and no score measures a person&apos;s worth.
      </p>
    </div>
  );
};
