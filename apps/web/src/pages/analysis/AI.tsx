import * as React from "react";
import { Link, useParams } from "react-router";
import { AlertTriangle, ArrowUpRight, Check, ChevronRight, Copy, MessageSquare, Sparkles, Trash2 } from "lucide-react";
import { AnalysisGuard } from "@/components/analysis/AnalysisGuard";
import { SectionHeader } from "@/components/analysis/SectionHeader";
import { useActiveAnalysis, useAnalysisComputation } from "@/hooks/useAnalysisData";
import { useAI } from "@/hooks/useAI";
import { useAnalysisStore } from "@/store/analysis";
import { useSettingsStore } from "@/store/settings";
import { toast } from "@/store/ui";
import { AI_TASK_DESCRIPTION, AI_TASK_LABEL, providerIsLocal, supportsVision, type AITask } from "@facelab/ai/catalog";
import { AIError, interpretMetric } from "@/ai/client";
import { getProviderCatalogMeta } from "@/ai/browserDirect";
import { useExpertMode } from "@/hooks/useExpertMode";
import { buildGrounding } from "@/ai/grounding";
import { computeAnalysis, type AnalysisComputation } from "@facelab/domain/analysis/compute";
import type { Analysis } from "@facelab/domain/analysis/types";
import type { ViewType } from "@facelab/domain/landmarks/types";
import { LOW_RELIABILITY_THRESHOLD } from "@facelab/domain/landmarks/correction";
import { ALL_METRICS } from "@facelab/domain/metrics/registry";
import type { MetricResult } from "@facelab/domain/metrics/types";
import { CHANGEABILITY_LABEL } from "@facelab/domain/planning/levers";
import { buildPlan } from "@facelab/domain/planning/plan";
import { describeCoverage } from "@facelab/domain/scoring/describe";
import type { PillarScore, ScoreRequest } from "@facelab/domain/scoring/types";
import { copyText } from "@/lib/clipboard";
import { decodeBlob, encodeForVision } from "@/lib/image";
import { getImage } from "@/lib/persistence";
import { cn, formatRelative } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Badge, ProvenanceBadge, ScorePill } from "@/components/ui/Indicators";
import { Callout, Panel, PanelHeader, Stat } from "@/components/ui/Surfaces";
import { Select } from "@/components/ui/Controls";
import { Modal } from "@/components/ui/Overlay";
import { Page } from "@/components/layout/Page";
import { AIOffCard } from "@/components/analysis/AIOffCard";
import { AdvancedSection } from "@/components/analysis/AdvancedSection";
import { AIStudioPanel } from "@/components/ai/AIStudioPanel";

const VIEWS: readonly ViewType[] = ["front", "threeQuarter", "side"];

export interface OfflineInsightItem {
  id: "score-drivers" | "top-improvements" | "missing-inputs" | "strengths-reliability";
  question: string;
  badge: string;
  headline: string;
  bullets: string[];
  cta?: { label: string; to: string };
}

export interface OfflineInsightsBundle {
  promptText: string;
  grounding: string;
  qaItems: OfflineInsightItem[];
}

export const buildOfflineInsights = (
  analysis: Analysis,
  providedComputation?: AnalysisComputation,
): OfflineInsightsBundle => {
  const computation = providedComputation ?? computeAnalysis(analysis);
  const { scores, scoringResults } = computation;
  const coverage = describeCoverage(scores);

  const request: ScoreRequest = {
    profile: analysis.profile,
    results: scoringResults,
    features: analysis.featureRatings,
    regionOverrides: analysis.regionOverrides ?? {},
    pillarOverrides: analysis.pillarOverrides ?? {},
    availableViews: VIEWS.filter(
      (view) => !!computation.resolvers[view] || analysis.images.some((i) => i.role === view),
    ),
  };
  const plan = buildPlan(request);
  const grounding = buildGrounding(analysis, computation);

  const displayScore =
    scores.display === null
      ? "not yet scored"
      : `${scores.display.toFixed(scores.scale.decimals)} ${scores.scale.label}`;
  const rankedPillars = (scores.pillars as PillarScore[])
    .filter((pillar) => pillar.score !== null)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const topPillars = rankedPillars.slice(0, 2);
  const lowPillars = rankedPillars
    .slice(Math.min(2, Math.ceil(rankedPillars.length / 2)))
    .slice(-2)
    .reverse();
  const lowestMetrics = [...scoringResults]
    .filter((result) => result.value !== null && result.score !== null)
    .sort((a, b) => (a.score ?? 0) - (b.score ?? 0))
    .slice(0, 3);
  const highestMetrics = [...scoringResults]
    .filter((result) => result.value !== null && result.score !== null)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .slice(0, 3);
  const lowReliability = scoringResults.filter(
    (result) => result.value !== null && result.reliability < LOW_RELIABILITY_THRESHOLD,
  );

  const scoreDriversBullets: string[] = [];
  if (topPillars.length > 0) {
    scoreDriversBullets.push(
      `Strongest categories: ${topPillars.map((p) => `${p.label} (${p.score?.toFixed(0)}/100)`).join(", ")}.`,
    );
  }
  if (lowPillars.length > 0) {
    scoreDriversBullets.push(
      `Holding the score back: ${lowPillars.map((p) => `${p.label} (${p.score?.toFixed(0)}/100)`).join(", ")}.`,
    );
  }
  if (lowestMetrics.length > 0) {
    scoreDriversBullets.push(
      `Furthest from reference bands: ${lowestMetrics
        .map((m) => `${m.label} (${m.formatted}, ${Math.round(m.score ?? 0)}/100)`)
        .join("; ")}.`,
    );
  }
  if (coverage.note) scoreDriversBullets.push(coverage.note);
  if (scoreDriversBullets.length === 0) {
    scoreDriversBullets.push("Place landmarks on a front photograph to compute deterministic scores.");
  }

  const topImprovements = plan.items.slice(0, 3);
  const improvementBullets: string[] =
    topImprovements.length > 0
      ? topImprovements.map((item) => {
          const areaSummary =
            item.areas.map((area) => area.title).join(" + ") || CHANGEABILITY_LABEL[item.changeability];
          const gainText = item.overallGain > 0 ? `+${item.overallGain.toFixed(2)} overall` : "improves metric fit";
          return `${item.label} (${Math.round(item.score)}/100, ${CHANGEABILITY_LABEL[item.changeability]}): ${areaSummary} (${gainText}).`;
        })
      : [
          ...(plan.fixed.length > 0
            ? [
                `Lowest evaluated traits (${plan.fixed
                  .slice(0, 3)
                  .map((item) => item.label)
                  .join(", ")}) are mostly fixed skeletal structure — everyday habits will not move them.`,
              ]
            : ["No evaluated metrics currently sit below the plan threshold."]),
          ...(coverage.actions.length > 0 ? [`Next measurement step: ${coverage.actions[0]}`] : []),
        ];

  const missingBullets: string[] =
    scores.missing.length > 0
      ? [
          ...coverage.actions,
          ...scores.missing.slice(0, 5).map((item) => `${item.label}: ${item.reason.replace(/\.$/, "")}.`),
          ...(scores.missing.length > 5
            ? [`+${scores.missing.length - 5} more missing inputs listed in Scoring.`]
            : []),
        ]
      : ["All profile inputs are present — 100% of the scoring model was evaluated."];

  const reliabilityBullets: string[] = [];
  if (highestMetrics.length > 0) {
    reliabilityBullets.push(
      `Closest to reference bands: ${highestMetrics
        .map((m) => `${m.label} (${m.formatted}, ${Math.round(m.score ?? 0)}/100)`)
        .join("; ")}.`,
    );
  }
  if (lowReliability.length === 0) {
    reliabilityBullets.push("All currently evaluated metrics meet the 70%+ landmark reliability threshold.");
  } else {
    const viewGuidance: Record<ViewType, { label: string; tip: string }> = {
      front: {
        label: "front",
        tip: "Retake a level, straight-on photo from ~1.5 m away in even lighting.",
      },
      threeQuarter: {
        label: "three-quarter",
        tip: "Retake a steady 45° three-quarter photo with your chin level.",
      },
      side: {
        label: "side-profile",
        tip: "Retake a clear 90° side-profile photo facing purely sideways with your head level.",
      },
    };
    for (const view of VIEWS) {
      const group = lowReliability.filter((m) => (m.sourceView ?? m.view) === view);
      if (group.length === 0) continue;
      const { label, tip } = viewGuidance[view];
      reliabilityBullets.push(
        `${group.length} ${label} value${group.length === 1 ? " has" : "s have"} reliability below 70% (${group
          .slice(0, 3)
          .map((m) => m.label)
          .join(", ")}). ${tip}`,
      );
    }
  }

  const qaItems: OfflineInsightItem[] = [
    {
      id: "score-drivers",
      question: "Why did my score land here?",
      badge: scores.raw === null ? "Waiting for landmarks" : `${scores.tier} · ${coverage.model} model`,
      headline:
        scores.raw === null
          ? `No composite score yet under ${scores.profileName}.`
          : `Your current composite sits at ${displayScore} (${scores.tier}) across ${coverage.headline ?? `${coverage.model} of the model`}.`,
      bullets: scoreDriversBullets,
      cta: { label: "Open Scoring breakdown", to: `/analysis/${analysis.id}/scoring` },
    },
    {
      id: "top-improvements",
      question: "Top 3 improvements",
      badge: topImprovements.length > 0 ? `${topImprovements.length} actionable levers` : "Honest limits",
      headline:
        topImprovements.length > 0 && plan.overall.projected !== null && plan.overall.now !== null
          ? `Everyday adjustable levers could move your score from ${plan.overall.now.toFixed(scores.scale.decimals)} toward ${plan.overall.projected.toFixed(scores.scale.decimals)} ${scores.scale.label}.`
          : "Everyday grooming and capture habits only target realistic, non-surgical levers.",
      bullets: improvementBullets,
      cta: { label: "Open Improvement Plan", to: `/analysis/${analysis.id}/plan` },
    },
    {
      id: "missing-inputs",
      question: "Missing measurements",
      badge: scores.missing.length === 0 ? "Complete" : `${scores.missing.length} missing`,
      headline:
        scores.missing.length === 0
          ? "Every metric and feature in this scoring profile has an input."
          : `${scores.missing.length} inputs are missing (model coverage ${coverage.model}${coverage.photo ? `, photo coverage ${coverage.photo}` : ""}).`,
      bullets: missingBullets,
      cta: { label: "Edit landmarks", to: `/analysis/${analysis.id}/editor` },
    },
    {
      id: "strengths-reliability",
      question: "Strongest traits & reliability",
      badge: `${lowReliability.length} low reliability`,
      headline:
        highestMetrics.length > 0
          ? `Top measured alignment is led by ${highestMetrics[0].label} (${Math.round(highestMetrics[0].score ?? 0)}/100).`
          : "Evaluate front or side landmarks to inspect strongest traits and capture reliability.",
      bullets: reliabilityBullets,
      cta: { label: "View full Report", to: `/analysis/${analysis.id}/report` },
    },
  ];

  const promptText = [
    "You are reviewing deterministic facial geometry measurements from FaceLab.",
    "Do not recalculate scores or invent missing measurements. Treat reference bands as population averages, not medical findings.",
    "",
    grounding,
    "",
    "Please answer concisely:",
    "1. Why did the score land where it did, and which 3 metrics lifted or lowered it most?",
    "2. Which top improvements are realistic everyday adjustments vs. fixed skeletal geometry?",
    "3. Which missing photographs or low-reliability landmarks should be captured first?",
  ].join("\n");

  return { promptText, grounding, qaItems };
};

export const OfflineInsightsCard = ({
  analysis,
  computation,
  headerAction,
}: {
  analysis: Analysis;
  computation?: AnalysisComputation;
  headerAction?: React.ReactNode;
}) => {
  const bundle = React.useMemo(() => buildOfflineInsights(analysis, computation), [analysis, computation]);
  const [selectedId, setSelectedId] = React.useState<OfflineInsightItem["id"]>("score-drivers");
  const [copied, setCopied] = React.useState(false);
  const [fallbackOpen, setFallbackOpen] = React.useState(false);
  const [copyError, setCopyError] = React.useState<string | null>(null);
  const fallbackRef = React.useRef<HTMLTextAreaElement>(null);

  const activeItem = bundle.qaItems.find((item) => item.id === selectedId) ?? bundle.qaItems[0];

  const handleCopyPrompt = async () => {
    const result = await copyText(bundle.promptText);
    if (result.ok) {
      setCopied(true);
      toast.success("Analysis prompt copied", "Paste it into any free external chat or local Ollama.");
      setTimeout(() => setCopied(false), 2200);
      return;
    }
    setCopyError(result.error ?? "Clipboard access was blocked.");
    setFallbackOpen(true);
  };

  React.useEffect(() => {
    if (!fallbackOpen) return;
    fallbackRef.current?.focus();
    fallbackRef.current?.select();
  }, [fallbackOpen]);

  return (
    <div className="min-w-0" data-testid="offline-insights-card">
      <Panel className="min-w-0 overflow-hidden">
        <PanelHeader
          title="Free offline insights & prompt builder"
          subtitle="100% deterministic answers computed on your device — no AI model or paid API key needed."
          action={
            <div className="flex flex-wrap items-center gap-2">
              {headerAction}
              <Button
                size="sm"
                variant="primary"
                leadingIcon={copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                onClick={() => void handleCopyPrompt()}
              >
                {copied ? "Copied!" : "Copy analysis prompt"}
              </Button>
            </div>
          }
        />

        <div className="space-y-4 p-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="tablist" aria-label="Offline analysis questions">
            {bundle.qaItems.map((item) => {
              const active = item.id === activeItem.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedId(item.id)}
                  className={cn(
                    "focusring flex min-w-0 flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors",
                    active
                      ? "border-accent/50 bg-accent/[0.08] text-ink"
                      : "border-line/70 bg-canvas/40 text-muted hover:border-faint/60 hover:text-ink",
                  )}
                >
                  <span className="break-words text-sm font-medium text-ink">{item.question}</span>
                  <span className="text-2xs text-faint">{item.badge}</span>
                </button>
              );
            })}
          </div>

          {bundle.qaItems.map((item) => {
            const active = item.id === activeItem.id;
            return (
              <div
                key={item.id}
                role="tabpanel"
                hidden={!active}
                className="min-w-0 overflow-hidden rounded-xl border border-line/70 bg-canvas/50 p-4"
                data-testid={active ? "offline-qa-answer" : undefined}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="min-w-0 break-words text-sm font-semibold text-ink">{item.question}</h3>
                  <Badge tone="measured">{item.badge}</Badge>
                </div>
                <p className="mt-2 break-words text-sm leading-relaxed text-ink">{item.headline}</p>
                <ul className="mt-2.5 space-y-1.5 text-sm leading-relaxed text-muted">
                  {item.bullets.map((bullet, idx) => (
                    <li key={idx} className="flex gap-2">
                      <span className="shrink-0 text-accent">·</span>
                      <span className="min-w-0 break-words">{bullet}</span>
                    </li>
                  ))}
                </ul>
                {item.cta && (
                  <div className="mt-3 border-t border-line/60 pt-2">
                    <Link
                      to={item.cta.to}
                      className="tap-link inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                    >
                      {item.cta.label}
                      <ArrowUpRight className="h-3 w-3" />
                    </Link>
                  </div>
                )}
              </div>
            );
          })}

          <details className="rounded-xl border border-line/70 bg-canvas/30">
            <summary className="cursor-pointer select-none px-3 py-2 text-xs font-medium text-muted hover:text-ink">
              Preview structured geometry prompt ({bundle.promptText.split("\n").length} lines)
            </summary>
            <div className="border-t border-line/60 p-3">
              <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words font-mono text-2xs leading-relaxed text-muted">
                {bundle.promptText}
              </pre>
            </div>
          </details>
        </div>

        <Modal
          open={fallbackOpen}
          onClose={() => setFallbackOpen(false)}
          title="Copy analysis prompt"
          description="Clipboard access is restricted here. The prompt is selected below — copy it with your keyboard and paste it into any chat."
          footer={
            <Button size="sm" variant="primary" onClick={() => setFallbackOpen(false)}>
              Done
            </Button>
          }
        >
          <textarea
            ref={fallbackRef}
            readOnly
            value={bundle.promptText}
            rows={8}
            onFocus={(event) => event.currentTarget.select()}
            className="w-full resize-none rounded-md border border-line bg-canvas p-2 font-mono text-xs text-ink outline-none focus:border-accent/60"
          />
          {copyError && <p className="mt-1.5 text-xs text-faint">{copyError}</p>}
        </Modal>
      </Panel>
    </div>
  );
};

const metricPayload = (result: MetricResult, profileName: string, scaleLabel: string) => {
  const def = ALL_METRICS.find((metric) => metric.id === result.metricId);
  return {
    metricId: result.metricId,
    label: result.label,
    group: result.group,
    view: result.view,
    value: result.value,
    formatted: result.formatted,
    unit: result.unit,
    score: result.score,
    reliability: result.reliability,
    evidence: def?.evidence,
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
    sources: def?.sources ? [...def.sources] : undefined,
    interpretation: def?.interpretation,
    profileName,
    scaleLabel,
  };
};

const AIContent = ({ id }: { id: string }) => {
  const expertMode = useExpertMode();
  const analysis = useActiveAnalysis();
  const computation = useAnalysisComputation();
  const ai = useAI();
  const settings = useSettingsStore((s) => s.settings);
  const setInterpretation = useAnalysisStore((s) => s.setInterpretation);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [task, setTask] = React.useState<AITask>("interpretation");
  const [batch, setBatch] = React.useState<{ done: number; total: number } | null>(null);
  /**
   * The photograph is attached to a run only when the person ticks this box for that run — the
   * preference in Settings decides whether the box starts ticked, never whether an image is sent
   * silently. It is offered only for a bound model the catalogue marks as vision-capable.
   */
  const [attachImage, setAttachImage] = React.useState(false);
  const [attachmentInitialised, setAttachmentInitialised] = React.useState(false);
  const [sendingImage, setSendingImage] = React.useState(false);

  const binding = ai.bindingFor(task);

  /** The photograph a run could carry: the front view, or the first one stored. */
  const photograph = analysis?.images.find((entry) => entry.role === "front") ?? analysis?.images[0] ?? null;
  const modelReadsImages = binding ? supportsVision(binding.providerId, binding.model) : false;
  const canAttachImage = !!photograph && modelReadsImages;

  // The preference pre-ticks the box once the panel knows an image can be sent; it never sends one
  // on its own, and a person can untick it for a single run.
  React.useEffect(() => {
    if (attachmentInitialised || !canAttachImage) return;
    setAttachImage(settings.ai.includeImageInInterpretation);
    setAttachmentInitialised(true);
  }, [attachmentInitialised, canAttachImage, settings.ai.includeImageInInterpretation]);

  if (!analysis || !computation) return null;
  const { scores, scoringResults } = computation;
  // Nothing usable: no bound model for the default task. The page then says so instead of showing forms.
  const aiOff = !ai.loading && !binding;
  const remoteProvider = binding ? !providerIsLocal(binding.providerId) : false;

  const stored = Object.entries(analysis.interpretations).sort((a, b) => b[1].at - a[1].at);
  const flagged = [...scoringResults]
    .filter((result) => result.value !== null && (result.score ?? 100) < 75)
    .sort((a, b) => (a.score ?? 0) - (b.score ?? 0));

  const runFor = async (target: { key: string; payload: ReturnType<typeof metricPayload> }, showToast = true) => {
    if (!binding) {
      toast.error("No model bound", "Configure a provider and bind it to “Metric interpretation” in Settings → AI.");
      return false;
    }
    setBusy(target.key);
    try {
      // Prepared only for this run, and only when the box is ticked. Nothing is read from storage or
      // encoded otherwise, so a text-only interpretation stays exactly as it was.
      let image: { mimeType: string; base64: string } | undefined;
      if (attachImage && canAttachImage) {
        setSendingImage(true);
        const record = await getImage(photograph.blobId);
        if (record) {
          const bitmap = await decodeBlob(record.blob);
          const encoded = await encodeForVision(bitmap, 1024, 0.82);
          bitmap.close?.();
          image = { mimeType: encoded.mimeType, base64: encoded.data };
        }
      }
      setSendingImage(false);
      const response = await interpretMetric({
        providerId: binding.providerId,
        model: binding.model,
        metric: target.payload,
        temperature: settings.ai.temperature,
        timeoutMs: settings.ai.requestTimeoutMs,
        ...(image ? { image, consentExternalImages: settings.ai.consentExternalImages } : {}),
      });
      setInterpretation(target.key, {
        targetId: target.key,
        text: response.text,
        model: response.model,
        provider: response.providerId,
        at: response.at,
        durationMs: response.durationMs,
        fingerprint: response.fingerprint,
      });
      if (showToast)
        toast.success(
          "Interpretation stored",
          `${binding.label} · ${response.model} · ${(response.durationMs / 1000).toFixed(1)} s`,
        );
      return true;
    } catch (error) {
      const message =
        error instanceof AIError
          ? `${error.message}${error.detail ? ` — ${error.detail}` : ""}`
          : error instanceof Error
            ? error.message
            : "Unknown error";
      toast.error("Interpretation failed", message);
      return false;
    } finally {
      setSendingImage(false);
      setBusy(null);
    }
  };

  const runBatch = async () => {
    const targets = flagged.slice(0, 6);
    if (targets.length === 0) {
      toast.info("Nothing to interpret", "No scored metric currently sits below 75.");
      return;
    }
    setBatch({ done: 0, total: targets.length });
    for (let index = 0; index < targets.length; index++) {
      const result = targets[index];
      const ok = await runFor(
        { key: result.metricId, payload: metricPayload(result, scores.profileName, scores.scale.label) },
        false,
      );
      if (!ok) break;
      setBatch({ done: index + 1, total: targets.length });
    }
    setBatch(null);
    toast.success("Batch complete", `${targets.length} interpretations requested.`);
  };

  const overallPayload = metricPayload(
    {
      metricId: "overall",
      label: "Overall composite score",
      category: "proportion",
      group: "Composite",
      view: "front",
      unit: "index",
      value: scores.raw,
      formatted:
        scores.display === null ? "—" : `${scores.display.toFixed(scores.scale.decimals)}${scores.scale.suffix ?? ""}`,
      score: scores.raw,
      baseScore: scores.raw,
      reliability: scores.coverage,
      provenance: "derived",
      reference: undefined,
    },
    scores.profileName,
    scores.scale.label,
  );

  return (
    <Page>
      <SectionHeader
        id={id}
        title="AI insights"
        description="100% optional single-metric explanations for this analysis. Core scoring needs zero AI — or use local Ollama free on your computer."
        actions={
          <>
            <Link to="/facegpt">
              <Button size="sm" variant="secondary" leadingIcon={<MessageSquare className="h-3.5 w-3.5" />}>
                Open FaceGPT chat
              </Button>
            </Link>
            <Link to="/settings#ai">
              <Button size="sm" variant="outline" leadingIcon={<Sparkles className="h-3.5 w-3.5" />}>
                AI setup
              </Button>
            </Link>
          </>
        }
      />

      <div className="min-w-0" data-testid="ai-mode-clarifier">
        <Panel className="min-w-0 overflow-hidden p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="neutral">100% optional</Badge>
                <span className="text-sm font-medium text-ink">AI insights vs. FaceGPT</span>
              </div>
              <p className="break-words text-sm leading-relaxed text-muted">
                <strong className="text-ink">AI insights</strong> attaches plain-language explanations to individual
                metrics on this analysis. <strong className="text-ink">FaceGPT</strong> is an interactive Q&amp;A chat
                across all your analyses. Local Ollama runs free on your computer, and core scoring needs zero AI.
              </p>
            </div>
            <Link to="/facegpt" className="shrink-0">
              <Button size="xs" variant="outline" trailingIcon={<ArrowUpRight className="h-3 w-3" />}>
                Go to FaceGPT
              </Button>
            </Link>
          </div>
        </Panel>
      </div>

      {!aiOff && (
        <p className="break-words text-[14px] text-muted" data-testid="ai-status">
          {binding?.label} · {binding?.model} · {stored.length} stored{" "}
          {stored.length === 1 ? "explanation" : "explanations"}
        </p>
      )}

      <AIStudioPanel
        analysis={analysis}
        computation={computation}
        advanced={expertMode}
        onKeysChanged={() => void ai.refresh()}
      />

      {aiOff && (
        <div className="min-w-0" data-testid="ai-off-card">
          <AIOffCard id={id} unreachable={!!ai.error} />
        </div>
      )}

      {aiOff && <OfflineInsightsCard analysis={analysis} computation={computation} />}

      {ai.error && !aiOff && (
        <Callout tone="warn" title="Provider status unavailable" icon={<AlertTriangle className="h-4 w-4" />}>
          {ai.error}
        </Callout>
      )}

      <AdvancedSection
        title="Advanced: models and tasks"
        hint="provider, model, temperature, photo"
        testId="ai-advanced"
      >
        <Panel className="min-w-0 overflow-hidden">
          <PanelHeader
            title="Task routing"
            subtitle="Each AI task can use a different provider and model. Vision tasks need a vision-capable model."
            action={
              <div className="flex w-full items-center gap-1.5 sm:w-auto">
                <Select
                  aria-label="AI task"
                  value={task}
                  onChange={(event) => setTask(event.target.value as AITask)}
                  className="h-8 w-full text-sm sm:w-[190px]"
                >
                  {(Object.keys(AI_TASK_LABEL) as AITask[]).map((key) => (
                    <option key={key} value={key}>
                      {AI_TASK_LABEL[key]}
                    </option>
                  ))}
                </Select>
              </div>
            }
          />
          <div className="grid grid-cols-1 gap-3 p-3 md:grid-cols-2">
            <div className="min-w-0 overflow-hidden rounded-lg border border-line bg-canvas/40 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 break-words text-sm font-medium text-ink">{AI_TASK_LABEL[task]}</span>
                {binding ? (
                  <Badge tone="ai">{binding.local ? "local" : "remote"}</Badge>
                ) : (
                  <Badge tone="warn">unbound</Badge>
                )}
              </div>
              <p className="mt-1.5 break-words text-xs leading-relaxed text-faint">{AI_TASK_DESCRIPTION[task]}</p>
              <div className="mt-2 break-words text-xs text-muted">
                {binding
                  ? `${getProviderCatalogMeta(binding.providerId)?.label ?? binding.providerId} · ${binding.model}`
                  : "No provider resolved — the app stays fully usable without one."}
              </div>
            </div>
            <div className="min-w-0 overflow-hidden rounded-lg border border-line bg-canvas/40 p-3">
              <div className="micro-label mb-1.5">Interpretation settings</div>
              <div className="space-y-1 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-faint">temperature</span>
                  <span className="numeric text-muted">{settings.ai.temperature}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-faint">max tokens</span>
                  <span className="numeric text-muted">{settings.ai.maxTokens}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-faint">timeout</span>
                  <span className="numeric text-muted">{Math.round(settings.ai.requestTimeoutMs / 1000)} s</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-faint">image</span>
                  <span className="numeric text-muted" data-testid="image-attached">
                    {!canAttachImage ? "not available" : attachImage ? "attached" : "text only"}
                  </span>
                </div>
              </div>
              {/* The photograph is a per-run choice, never something the preference does silently. */}
              {canAttachImage ? (
                <label className="mt-2.5 flex cursor-pointer items-start gap-2 rounded border border-line/70 bg-panel/40 px-2.5 py-2">
                  <input
                    type="checkbox"
                    checked={attachImage}
                    onChange={(event) => setAttachImage(event.target.checked)}
                    className="mt-0.5 h-3 w-3 shrink-0 accent-[rgb(var(--accent))]"
                    data-testid="attach-image"
                  />
                  <span className="min-w-0 break-words text-xs leading-snug text-muted">
                    Attach the photograph to this run
                    {remoteProvider ? (
                      <span className="mt-0.5 block text-warn">
                        {getProviderCatalogMeta(binding!.providerId)?.label ?? binding!.providerId} is remote: the
                        photograph leaves this device and is sent to that provider
                        {settings.ai.consentExternalImages
                          ? "."
                          : " — allow it first under Settings → AI → External image processing."}
                      </span>
                    ) : (
                      <span className="mt-0.5 block text-faint">
                        The provider runs on this machine, so nothing leaves it.
                      </span>
                    )}
                  </span>
                </label>
              ) : (
                <p className="mt-2 break-words text-xs leading-snug text-faint">
                  {!binding
                    ? "Bind a model to interpret with images."
                    : !photograph
                      ? "This analysis has no photograph to attach."
                      : `${binding.label} is not listed as vision-capable, so only the numbers are sent.`}
                </p>
              )}
              {sendingImage && <p className="mt-1 text-xs text-accent">Preparing the photograph…</p>}
              <Link to="/settings#ai" className="tap-link mt-1.5 inline-block text-xs text-accent hover:underline">
                Change in settings
              </Link>
            </div>
          </div>
        </Panel>
      </AdvancedSection>

      <div className={cn("grid min-w-0 grid-cols-1 gap-4", !aiOff && "lg:grid-cols-[1.2fr_minmax(0,1fr)]")}>
        {!aiOff && (
          <div className="min-w-0 space-y-4">
            <Panel className="min-w-0 overflow-hidden">
              <PanelHeader
                title="Overall explanation"
                subtitle="Uses the composite score and its layer breakdown as context."
                action={
                  <Button
                    size="xs"
                    variant="secondary"
                    loading={busy === "overall"}
                    onClick={() => void runFor({ key: "overall", payload: overallPayload })}
                  >
                    {analysis.interpretations.overall ? "Regenerate" : "Generate"}
                  </Button>
                }
                dense
              />
              <div className="p-3.5">
                {analysis.interpretations.overall ? (
                  <>
                    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-muted">
                      {analysis.interpretations.overall.text}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-2xs text-faint">
                      <ProvenanceBadge provenance="ai" withHint={false} />
                      <span className="min-w-0 break-words">
                        {analysis.interpretations.overall.provider} · {analysis.interpretations.overall.model}
                      </span>
                      <span>· {formatRelative(analysis.interpretations.overall.at)}</span>
                      <span>· {(analysis.interpretations.overall.durationMs / 1000).toFixed(1)} s</span>
                      <button
                        type="button"
                        onClick={() => setInterpretation("overall", null)}
                        aria-label="Delete overall explanation"
                        className="ml-auto rounded p-0.5 text-faint transition-colors hover:text-bad"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="space-y-1.5">
                    <p className="break-words text-sm text-muted">
                      No overall explanation yet. The engine already states how the score was assembled; a model can
                      turn that into readable prose, but the components below are the authoritative account.
                    </p>
                    <ol className="mt-1 space-y-0.5 text-xs text-faint">
                      {scores.explanation.map((line, index) => (
                        <li key={index} className="break-words">
                          · {line}
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </div>
            </Panel>

            <Panel className="min-w-0 overflow-hidden">
              <PanelHeader
                title="Metrics furthest from their band"
                subtitle="Generate an explanation per metric; it is stored with model provenance."
                action={
                  <Button size="xs" variant="secondary" loading={!!batch} onClick={() => void runBatch()}>
                    {batch ? `${batch.done}/${batch.total}` : "Interpret top 6"}
                  </Button>
                }
                dense
              />
              <div className="divide-y divide-line/60">
                {flagged.slice(0, 10).map((result) => {
                  const entry = analysis.interpretations[result.metricId];
                  return (
                    <div key={result.metricId} id={`metric-${result.metricId}`} className="min-w-0 px-3.5 py-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="min-w-[min(100%,9rem)] flex-1 break-words text-sm text-ink">
                          {result.label}
                        </span>
                        <span className="numeric text-xs text-faint">{result.formatted}</span>
                        <ScorePill score={result.score} />
                        <Button
                          size="xs"
                          variant={entry ? "ghost" : "outline"}
                          loading={busy === result.metricId}
                          onClick={() =>
                            void runFor({
                              key: result.metricId,
                              payload: metricPayload(result, scores.profileName, scores.scale.label),
                            })
                          }
                        >
                          {entry ? "Redo" : "Explain"}
                        </Button>
                      </div>
                      {entry && (
                        <div className="mt-2 min-w-0 overflow-hidden rounded-lg border border-ai/25 bg-ai/[0.04] p-2.5">
                          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-muted">
                            {entry.text}
                          </p>
                          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-2xs text-faint">
                            <ProvenanceBadge provenance="ai" withHint={false} />
                            <span className="min-w-0 break-words">
                              {entry.provider} · {entry.model}
                            </span>
                            <span>· {formatRelative(entry.at)}</span>
                            <button
                              type="button"
                              onClick={() => setInterpretation(result.metricId, null)}
                              aria-label={`Delete explanation for ${result.label}`}
                              className="ml-auto rounded p-0.5 text-faint transition-colors hover:text-bad"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
                {flagged.length === 0 && (
                  <div className="px-3.5 py-4 text-sm text-muted">
                    Every scored metric currently sits at or above 75. Nothing needs an explanation.
                  </div>
                )}
              </div>
            </Panel>
          </div>
        )}

        <div className="min-w-0 space-y-4">
          {(!aiOff || stored.length > 0) && (
            <Panel className="min-w-0 overflow-hidden">
              <PanelHeader
                title="Stored explanations"
                subtitle={`${stored.length} entries attached to this analysis`}
                dense
              />
              <div className="max-h-[320px] divide-y divide-line/60 overflow-y-auto">
                {stored.length === 0 && <div className="px-3.5 py-4 text-sm text-faint">Nothing stored yet.</div>}
                {stored.map(([key, entry]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      const target = document.getElementById(`metric-${key}`);
                      if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
                    }}
                    className="flex w-full min-w-0 items-center gap-2 px-3.5 py-2 text-left transition-colors hover:bg-raised/40"
                  >
                    <span className="min-w-0 flex-1 truncate text-sm text-muted">
                      {key === "overall" ? "Overall explanation" : key}
                    </span>
                    <span className="shrink-0 text-2xs text-faint">{entry.model}</span>
                    <ChevronRight className="h-3 w-3 shrink-0 text-faint" />
                  </button>
                ))}
              </div>
            </Panel>
          )}

          {!aiOff && (
            <>
              <Panel className="min-w-0 overflow-hidden p-4">
                <div className="micro-label mb-1.5">What the model is told</div>
                <p className="mb-2 break-words text-xs leading-relaxed text-muted">
                  AI text can be wrong or too confident. Treat it as a second opinion on numbers you can check.
                </p>
                <ul className="space-y-1 text-xs leading-relaxed text-faint">
                  <li className="break-words">
                    · Every number, band, score and reliability value is computed locally first and passed in as text.
                  </li>
                  <li className="break-words">· The model is instructed never to recalculate or invent values.</li>
                  <li className="break-words">
                    · No photograph is sent by this screen unless you tick the attachment box.
                  </li>
                  <li className="break-words">
                    · Responses are stored with provider, model, duration and an input fingerprint.
                  </li>
                </ul>
              </Panel>

              <Panel className="min-w-0 overflow-hidden p-4">
                <div className="micro-label mb-1.5">Without a model</div>
                <p className="break-words text-xs leading-relaxed text-faint">
                  Interpretations are optional. Every metric detail panel already contains author-written guidance for
                  low, typical and high values, and the scoring page shows the full aggregation trail.
                </p>
              </Panel>
            </>
          )}
        </div>
      </div>

      {!aiOff && (
        <AdvancedSection
          title="Free offline insights & prompt builder"
          hint="deterministic Q&A & copyable prompt for external chats"
          testId="ai-offline-builder"
        >
          <OfflineInsightsCard analysis={analysis} computation={computation} />
        </AdvancedSection>
      )}

      {!aiOff && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-panel/50 px-3.5 py-2.5 text-xs text-faint">
          <span className="min-w-0 break-words">
            {binding
              ? `Requests go to ${binding.label}${binding.local ? " on this machine" : " over the internet"}.`
              : "No provider is bound, so every AI action will explain what is missing instead of pretending to work."}
          </span>
          <span className={cn("numeric shrink-0", ai.loading && "text-accent")}>
            {ai.loading ? "checking providers…" : `${ai.providers.length} providers known`}
          </span>
        </div>
      )}

      {!aiOff && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Stat
            label="Measured inputs"
            value={`${scoringResults.filter((r) => r.value !== null).length}`}
            hint="deterministic values"
          />
          <Stat label="AI outputs stored" value={`${stored.length}`} hint="all labelled with model" />
          <Stat
            label="Manual inputs"
            value={`${analysis.featureRatings.filter((r) => r.source === "manual").length}`}
            hint="human ratings"
          />
        </div>
      )}
    </Page>
  );
};

export default function AIPage() {
  const params = useParams() as { id: string };
  return (
    <AnalysisGuard id={params.id}>
      <AIContent id={params.id} />
    </AnalysisGuard>
  );
}
