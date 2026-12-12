import * as React from "react";
import { useParams } from "react-router";
import { Link } from "react-router";
import { AlertTriangle, ChevronRight, Sparkles, Trash2 } from "lucide-react";
import { AnalysisGuard } from "@/components/analysis/AnalysisGuard";
import { SectionHeader } from "@/components/analysis/SectionHeader";
import { useActiveAnalysis, useAnalysisComputation } from "@/hooks/useAnalysisData";
import { useAI } from "@/hooks/useAI";
import { useAnalysisStore } from "@/store/analysis";
import { useSettingsStore } from "@/store/settings";
import { toast } from "@/store/ui";
import {
  AI_TASK_DESCRIPTION,
  AI_TASK_LABEL,
  PROVIDER_BY_ID,
  providerIsLocal,
  supportsVision,
  type AITask,
} from "@facelab/ai/catalog";
import { interpretMetric, AIError } from "@/ai/client";
import { ALL_METRICS } from "@facelab/domain/metrics/registry";
import type { MetricResult } from "@facelab/domain/metrics/types";
import { cn, formatRelative } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Badge, ProvenanceBadge, ScorePill } from "@/components/ui/Indicators";
import { Callout, Panel, PanelHeader, Stat } from "@/components/ui/Surfaces";
import { Select } from "@/components/ui/Controls";
import { getImage } from "@/lib/persistence";
import { decodeBlob, encodeForVision } from "@/lib/image";
import { Page } from "@/components/layout/Page";
import { AIOffCard } from "@/components/analysis/AIOffCard";
import { AdvancedSection } from "@/components/analysis/AdvancedSection";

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
        title="AI explanations"
        description="AI is optional. Your score, plan and report work without it. When on, it only explains your numbers in plain words; it never measures or scores."
        actions={
          <Link to="/settings#ai">
            <Button size="sm" variant="secondary" leadingIcon={<Sparkles className="h-3.5 w-3.5" />}>
              AI setup
            </Button>
          </Link>
        }
      />

      {!aiOff && (
        <p className="-mt-2 text-[14px] text-muted" data-testid="ai-status">
          {binding?.label} · {binding?.model} · {stored.length} stored{" "}
          {stored.length === 1 ? "explanation" : "explanations"}
        </p>
      )}

      {aiOff && <AIOffCard id={id} unreachable={!!ai.error} />}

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
        <Panel>
          <PanelHeader
            title="Task routing"
            subtitle="Each AI task can use a different provider and model. Vision tasks need a vision-capable model."
            action={
              <div className="flex items-center gap-1.5">
                <Select
                  aria-label="AI task"
                  value={task}
                  onChange={(event) => setTask(event.target.value as AITask)}
                  className="h-7 w-[170px] text-sm"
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
          <div className="grid grid-cols-1 gap-2 p-3 md:grid-cols-2">
            <div className="rounded border border-line bg-canvas/30 p-2">
              <div className="flex items-center justify-between">
                <span className="text-sm text-ink">{AI_TASK_LABEL[task]}</span>
                {binding ? (
                  <Badge tone="ai">{binding.local ? "local" : "remote"}</Badge>
                ) : (
                  <Badge tone="warn">unbound</Badge>
                )}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-faint">{AI_TASK_DESCRIPTION[task]}</p>
              <div className="mt-1.5 text-xs text-muted">
                {binding
                  ? `${PROVIDER_BY_ID[binding.providerId]?.label} · ${binding.model}`
                  : "No provider resolved — the app stays fully usable without one."}
              </div>
            </div>
            <div className="rounded border border-line bg-canvas/30 p-2">
              <div className="micro-label mb-1">Interpretation settings</div>
              <div className="space-y-0.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-faint">temperature</span>
                  <span className="numeric text-muted">{settings.ai.temperature}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-faint">max tokens</span>
                  <span className="numeric text-muted">{settings.ai.maxTokens}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-faint">timeout</span>
                  <span className="numeric text-muted">{Math.round(settings.ai.requestTimeoutMs / 1000)} s</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-faint">image</span>
                  <span className="numeric text-muted" data-testid="image-attached">
                    {!canAttachImage ? "not available" : attachImage ? "attached" : "text only"}
                  </span>
                </div>
              </div>
              {/* The photograph is a per-run choice, never something the preference does silently. */}
              {canAttachImage ? (
                <label className="mt-2 flex cursor-pointer items-start gap-2 rounded border border-line/70 bg-panel/40 px-2 py-1.5">
                  <input
                    type="checkbox"
                    checked={attachImage}
                    onChange={(event) => setAttachImage(event.target.checked)}
                    className="mt-0.5 h-3 w-3 shrink-0 accent-[rgb(var(--accent))]"
                    data-testid="attach-image"
                  />
                  <span className="min-w-0 text-xs leading-snug text-muted">
                    Attach the photograph to this run
                    {remoteProvider ? (
                      <span className="mt-0.5 block text-warn">
                        {PROVIDER_BY_ID[binding!.providerId]?.label} is remote: the photograph leaves this device and is
                        sent to that provider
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
                <p className="mt-2 text-xs leading-snug text-faint">
                  {!binding
                    ? "Bind a model to interpret with images."
                    : !photograph
                      ? "This analysis has no photograph to attach."
                      : `${binding.label} is not listed as vision-capable, so only the numbers are sent.`}
                </p>
              )}
              {sendingImage && <p className="mt-1 text-xs text-accent">Preparing the photograph…</p>}
              <Link to="/settings#ai" className="mt-1 inline-block text-xs text-accent hover:underline tap-link">
                Change in settings
              </Link>
            </div>
          </div>
        </Panel>
      </AdvancedSection>

      <div className={cn("grid grid-cols-1 gap-4", !aiOff && "lg:grid-cols-[1.2fr_1fr]")}>
        {!aiOff && (
          <div className="space-y-3">
            <Panel>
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
              <div className="p-3">
                {analysis.interpretations.overall ? (
                  <>
                    <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted">
                      {analysis.interpretations.overall.text}
                    </p>
                    <div className="mt-2 flex items-center gap-2 text-2xs text-faint">
                      <ProvenanceBadge provenance="ai" withHint={false} />
                      <span>
                        {analysis.interpretations.overall.provider} · {analysis.interpretations.overall.model}
                      </span>
                      <span>· {formatRelative(analysis.interpretations.overall.at)}</span>
                      <span>· {(analysis.interpretations.overall.durationMs / 1000).toFixed(1)} s</span>
                      <button
                        onClick={() => setInterpretation("overall", null)}
                        className="ml-auto rounded p-0.5 text-faint transition-colors hover:text-bad"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="space-y-1">
                    <p className="text-sm text-muted">
                      No overall explanation yet. The engine already states how the score was assembled; a model can
                      turn that into readable prose, but the components below are the authoritative account.
                    </p>
                    <ol className="mt-1 space-y-0.5 text-xs text-faint">
                      {scores.explanation.map((line, index) => (
                        <li key={index}>· {line}</li>
                      ))}
                    </ol>
                  </div>
                )}
              </div>
            </Panel>

            <Panel>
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
                    <div key={result.metricId} className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="min-w-[min(100%,9rem)] flex-1 text-sm text-ink sm:truncate">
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
                        <div className="mt-1.5 rounded border border-ai/25 bg-ai/[0.04] p-2">
                          <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted">{entry.text}</p>
                          <div className="mt-1 flex items-center gap-2 text-2xs text-faint">
                            <ProvenanceBadge provenance="ai" withHint={false} />
                            <span>
                              {entry.provider} · {entry.model}
                            </span>
                            <span>· {formatRelative(entry.at)}</span>
                            <button
                              onClick={() => setInterpretation(result.metricId, null)}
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
                  <div className="px-3 py-4 text-sm text-muted">
                    Every scored metric currently sits at or above 75. Nothing needs an explanation.
                  </div>
                )}
              </div>
            </Panel>
          </div>
        )}

        <div className="space-y-3">
          {(!aiOff || stored.length > 0) && (
            <Panel>
              <PanelHeader
                title="Stored explanations"
                subtitle={`${stored.length} entries attached to this analysis`}
                dense
              />
              <div className="max-h-[320px] divide-y divide-line/60 overflow-y-auto">
                {stored.length === 0 && <div className="px-3 py-4 text-sm text-faint">Nothing stored yet.</div>}
                {stored.map(([key, entry]) => (
                  <button
                    key={key}
                    onClick={() => {
                      const target = document.getElementById(`metric-${key}`);
                      if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
                    }}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left transition-colors hover:bg-raised/40"
                  >
                    <span className="min-w-0 flex-1 truncate text-sm text-muted">
                      {key === "overall" ? "Overall explanation" : key}
                    </span>
                    <span className="text-2xs text-faint">{entry.model}</span>
                    <ChevronRight className="h-3 w-3 text-faint" />
                  </button>
                ))}
              </div>
            </Panel>
          )}

          {!aiOff && (
            <>
              <Panel className="p-3">
                <div className="micro-label mb-1.5">What the model is told</div>
                <p className="mb-1.5 text-xs leading-relaxed text-muted">
                  AI text can be wrong or too confident. Treat it as a second opinion on numbers you can check.
                </p>
                <ul className="space-y-1 text-xs leading-relaxed text-faint">
                  <li>
                    · Every number, band, score and reliability value is computed locally first and passed in as text.
                  </li>
                  <li>· The model is instructed never to recalculate or invent values.</li>
                  <li>· No photograph is sent by this screen. Vision tasks are separate and gated by consent.</li>
                  <li>· Responses are stored with provider, model, duration and a fingerprint of the inputs.</li>
                </ul>
              </Panel>

              <Panel className="p-3">
                <div className="micro-label mb-1.5">Without a model</div>
                <p className="text-xs leading-relaxed text-faint">
                  Interpretations are optional. The “Interpretation” section of every metric detail panel already
                  contains author-written meaning for low, typical and high values, and the scoring page shows the full
                  aggregation trail. Nothing is locked behind an AI provider.
                </p>
              </Panel>
            </>
          )}
        </div>
      </div>

      {!aiOff && (
        <div className="flex items-center justify-between gap-3 rounded-md border border-line bg-panel/50 px-3 py-2 text-xs text-faint">
          <span>
            {binding
              ? `Requests go to ${binding.label}${binding.local ? " on this machine" : " over the internet"}.`
              : "No provider is bound, so every AI action will explain what is missing instead of pretending to work."}
          </span>
          <span className={cn("numeric", ai.loading && "text-accent")}>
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
