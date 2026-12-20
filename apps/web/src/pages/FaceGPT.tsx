import * as React from "react";
import { Link } from "react-router";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  Eye,
  MessageSquarePlus,
  Send,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useAnalysisLibrary } from "@/store/analysis";
import { useSettingsStore } from "@/store/settings";
import { useAI } from "@/hooks/useAI";
import { toast } from "@/store/ui";
import { buildGrounding, suggestedPrompts } from "@/ai/grounding";
import { computeAnalysis, type AnalysisComputation } from "@facelab/domain/analysis/compute";
import type { Analysis } from "@facelab/domain/analysis/types";
import type { ViewType } from "@facelab/domain/landmarks/types";
import { CHANGEABILITY_LABEL } from "@facelab/domain/planning/levers";
import { buildPlan } from "@facelab/domain/planning/plan";
import { describeCoverage } from "@facelab/domain/scoring/describe";
import type { PillarScore, ScoreRequest } from "@facelab/domain/scoring/types";
import { chatWithFaceGPT, fetchModels, AIError } from "@/ai/client";
import { getProviderCatalogMeta } from "@/ai/browserDirect";
import { type ModelInfo } from "@facelab/ai/catalog";
import { useExpertMode } from "@/hooks/useExpertMode";
import { copyText } from "@/lib/clipboard";
import {
  deleteChat,
  listChats,
  listPrompts,
  saveChat,
  type ChatMessageRecord,
  type ChatRecord,
  type SavedPrompt,
} from "@/lib/persistence";
import { cn, formatRelative, uid } from "@/lib/utils";
import { Button, IconButton } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Indicators";
import { Callout, EmptyState, Panel, PanelHeader } from "@/components/ui/Surfaces";
import { Select } from "@/components/ui/Controls";
import { Modal } from "@/components/ui/Overlay";
import { Page } from "@/components/layout/Page";
import { AIOffCard } from "@/components/analysis/AIOffCard";
import { AdvancedSection } from "@/components/analysis/AdvancedSection";
import { AIStudioPanel } from "@/components/ai/AIStudioPanel";
import { pickLocale, useLocale } from "@/lib/i18n";

const VIEWS: readonly ViewType[] = ["front", "threeQuarter", "side"];

type OfflineQuestionId = "top-priorities" | "why-score" | "missing-inputs";

interface OfflineAnswer {
  id: OfflineQuestionId;
  question: string;
  badge: string;
  headline: string;
  bullets: string[];
  cta?: { label: string; to: string };
}

interface OfflineBundle {
  groundedPrompt: string;
  answers: OfflineAnswer[];
}

const buildOfflineBundle = (analysis: Analysis, computation: AnalysisComputation, grounding: string): OfflineBundle => {
  const { scores, scoringResults } = computation;
  const coverage = describeCoverage(scores);
  const request: ScoreRequest = {
    profile: analysis.profile,
    results: scoringResults,
    features: analysis.featureRatings,
    regionOverrides: analysis.regionOverrides ?? {},
    pillarOverrides: analysis.pillarOverrides ?? {},
    availableViews: VIEWS.filter(
      (view) => !!computation.resolvers[view] || analysis.images.some((image) => image.role === view),
    ),
  };
  const plan = buildPlan(request);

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

  const topItems = plan.items.slice(0, 3);
  const priorityBullets: string[] =
    topItems.length > 0
      ? topItems.map((item, index) => {
          const areaNames = item.areas.map((area) => area.title).join(" + ") || CHANGEABILITY_LABEL[item.changeability];
          const gainText =
            item.overallGain > 0 ? ` (+${item.overallGain.toFixed(Math.max(1, scores.scale.decimals))} overall)` : "";
          return `${index + 1}. ${item.label} (${Math.round(item.score)}/100, ${CHANGEABILITY_LABEL[item.changeability]}): ${areaNames}${gainText}.`;
        })
      : [
          ...(plan.fixed.length > 0
            ? [
                `Remaining lowest traits (${plan.fixed
                  .slice(0, 3)
                  .map((item) => item.label)
                  .join(", ")}) are structural bone or cartilage — everyday habits cannot move them.`,
              ]
            : ["No adjustable metrics currently sit below the plan threshold."]),
          ...(coverage.actions.length > 0 ? [`Next measurement step: ${coverage.actions[0]}`] : []),
        ];

  const scoreBullets: string[] = [];
  if (topPillars.length > 0) {
    scoreBullets.push(
      `Strongest categories: ${topPillars.map((pillar) => `${pillar.label} (${pillar.score?.toFixed(0)}/100)`).join(", ")}.`,
    );
  }
  if (lowPillars.length > 0) {
    scoreBullets.push(
      `Holding the score back: ${lowPillars.map((pillar) => `${pillar.label} (${pillar.score?.toFixed(0)}/100)`).join(", ")}.`,
    );
  }
  if (lowestMetrics.length > 0) {
    scoreBullets.push(
      `Furthest from reference bands: ${lowestMetrics
        .map((metric) => `${metric.label} (${metric.formatted}, ${Math.round(metric.score ?? 0)}/100)`)
        .join("; ")}.`,
    );
  }
  if (coverage.note) scoreBullets.push(coverage.note);
  if (scoreBullets.length === 0) {
    scoreBullets.push("Place landmarks on a front photograph to calculate deterministic scores.");
  }

  const missingBullets: string[] =
    scores.missing.length > 0
      ? [
          ...coverage.actions,
          ...scores.missing.slice(0, 4).map((item) => `${item.label}: ${item.reason.replace(/\.$/, "")}.`),
          ...(scores.missing.length > 4
            ? [`+${scores.missing.length - 4} more missing inputs listed on the Scoring page.`]
            : []),
        ]
      : ["All profile inputs are present — 100% of the scoring model is evaluated."];

  const displayScore =
    scores.display === null
      ? "not yet scored"
      : `${scores.display.toFixed(scores.scale.decimals)} ${scores.scale.label}`;

  const answers: OfflineAnswer[] = [
    {
      id: "top-priorities",
      question: "Top 3 priorities",
      badge: topItems.length > 0 ? `${topItems.length} actionable` : "Realistic limits",
      headline:
        topItems.length > 0 && plan.overall.now !== null && plan.overall.projected !== null
          ? `Adjustable priorities could lift your score from ${plan.overall.now.toFixed(scores.scale.decimals)} toward ${plan.overall.projected.toFixed(scores.scale.decimals)} ${scores.scale.label}.`
          : scores.raw === null
            ? "Add landmarks to rank everyday grooming, posture, and photo-capture priorities."
            : "Everyday suggestions only cover adjustable levers — structural traits are listed honestly without hype.",
      bullets: priorityBullets,
      cta: { label: "Open Improvement Plan", to: `/analysis/${analysis.id}/plan` },
    },
    {
      id: "why-score",
      question: "Why is my score here?",
      badge: scores.raw === null ? "Needs landmarks" : `${scores.tier} · ${coverage.model} model`,
      headline:
        scores.raw === null
          ? `No composite score yet under ${scores.profileName}.`
          : `${analysis.name} scores ${displayScore} (${scores.tier}) across ${coverage.headline ?? `${coverage.model} of the model`}.`,
      bullets: scoreBullets,
      cta: { label: "Open Scoring breakdown", to: `/analysis/${analysis.id}/scoring` },
    },
    {
      id: "missing-inputs",
      question: "Missing inputs & next step",
      badge: scores.missing.length === 0 ? "Complete" : `${scores.missing.length} missing`,
      headline:
        scores.missing.length === 0
          ? "Every metric and feature asked for by this profile has an input."
          : `${scores.missing.length} inputs are missing (model coverage ${coverage.model}${coverage.photo ? `, photo coverage ${coverage.photo}` : ""}).`,
      bullets: missingBullets,
      cta:
        scores.missing.length > 0
          ? { label: "Open Landmark editor", to: `/analysis/${analysis.id}/editor` }
          : { label: "Open printable Report", to: `/analysis/${analysis.id}/report` },
    },
  ];

  const groundedPrompt = [
    "You are reviewing deterministic facial geometry measurements from FaceLab.",
    "Use only the measurements and references below. Do not recalculate scores, invent missing numbers, or treat reference bands as medical diagnoses.",
    "",
    grounding,
    "",
    "Please answer concisely:",
    "1. What are my top 3 realistic priorities vs. fixed structural traits?",
    "2. Why did my score land here, and which categories moved it most?",
    "3. Which missing photographs or inputs should I capture next?",
  ].join("\n");

  return { groundedPrompt, answers };
};

const OfflinePromptHelper = ({
  analysis,
  computation,
  grounding,
}: {
  analysis: Analysis | null;
  computation: AnalysisComputation | null;
  grounding: string;
}) => {
  const [selectedId, setSelectedId] = React.useState<OfflineQuestionId>("top-priorities");
  const [copied, setCopied] = React.useState(false);
  const [fallbackOpen, setFallbackOpen] = React.useState(false);
  const [copyError, setCopyError] = React.useState<string | null>(null);
  const fallbackRef = React.useRef<HTMLTextAreaElement>(null);

  const bundle = React.useMemo(
    () => (analysis && computation ? buildOfflineBundle(analysis, computation, grounding) : null),
    [analysis, computation, grounding],
  );

  React.useEffect(() => {
    if (!fallbackOpen) return;
    fallbackRef.current?.focus();
    fallbackRef.current?.select();
  }, [fallbackOpen]);

  const copyPrompt = async () => {
    if (!bundle) return;
    const result = await copyText(bundle.groundedPrompt);
    if (result.ok) {
      setCopied(true);
      toast.success("Grounded prompt copied", "Paste it into local Ollama or any free external chat.");
      setTimeout(() => setCopied(false), 2200);
      return;
    }
    setCopyError(result.error ?? "Clipboard access was blocked.");
    setFallbackOpen(true);
  };

  if (!analysis || !bundle) {
    return (
      <div className="min-w-0" data-testid="facegpt-offline-helper">
        <Panel className="min-w-0 overflow-hidden">
          <PanelHeader
            title="Free Offline Q&A & Copy Prompt Helper"
            subtitle="Deterministic answers and a copyable prompt built on your device — zero paid keys needed."
          />
          <div className="p-4">
            <EmptyState
              icon={<Sparkles className="h-4 w-4" />}
              title="No analysis selected yet"
              description="Create an analysis with a front photo to unlock instant offline answers for your top priorities, score drivers, and missing inputs."
              action={
                <Link to="/new">
                  <Button size="sm" variant="primary">
                    New analysis
                  </Button>
                </Link>
              }
            />
          </div>
        </Panel>
      </div>
    );
  }

  const activeAnswer = bundle.answers.find((item) => item.id === selectedId) ?? bundle.answers[0];

  return (
    <div className="min-w-0" data-testid="facegpt-offline-helper">
      <Panel className="min-w-0 overflow-hidden">
        <PanelHeader
          title="Free Offline Q&A & Copy Prompt Helper"
          subtitle={`Instant deterministic answers for ${analysis.name} — works with zero paid APIs or external accounts.`}
          action={
            <Button
              size="sm"
              variant="primary"
              leadingIcon={copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              onClick={() => void copyPrompt()}
            >
              {copied ? "Copied!" : "Copy grounded prompt"}
            </Button>
          }
        />

        <div className="min-w-0 space-y-4 p-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="tablist" aria-label="Instant offline questions">
            {bundle.answers.map((item) => {
              const active = item.id === activeAnswer.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedId(item.id)}
                  className={cn(
                    "focusring flex min-w-0 flex-col items-start gap-1 overflow-hidden rounded-xl border p-3 text-left transition-colors",
                    active
                      ? "border-accent/50 bg-accent/[0.08] text-ink"
                      : "border-line/70 bg-canvas/40 text-muted hover:border-faint/60 hover:text-ink",
                  )}
                >
                  <span className="min-w-0 break-words text-sm font-medium text-ink">{item.question}</span>
                  <span className="text-2xs text-faint">{item.badge}</span>
                </button>
              );
            })}
          </div>

          <div
            className="min-w-0 overflow-hidden rounded-xl border border-line/70 bg-canvas/50 p-4"
            data-testid="facegpt-offline-answer"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="min-w-0 break-words text-sm font-semibold text-ink">{activeAnswer.question}</h3>
              <Badge tone="measured">{activeAnswer.badge}</Badge>
            </div>
            <p className="mt-2 break-words text-sm leading-relaxed text-ink">{activeAnswer.headline}</p>
            <ul className="mt-2.5 space-y-1.5 text-sm leading-relaxed text-muted">
              {activeAnswer.bullets.map((bullet, index) => (
                <li key={index} className="flex min-w-0 gap-2">
                  <span className="shrink-0 text-accent">·</span>
                  <span className="min-w-0 break-words">{bullet}</span>
                </li>
              ))}
            </ul>
            {activeAnswer.cta && (
              <div className="mt-3 border-t border-line/60 pt-2.5">
                <Link
                  to={activeAnswer.cta.to}
                  className="tap-link inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                >
                  {activeAnswer.cta.label}
                  <ArrowUpRight className="h-3 w-3" />
                </Link>
              </div>
            )}
          </div>

          <details className="min-w-0 overflow-hidden rounded-xl border border-line/70 bg-canvas/30">
            <summary className="cursor-pointer select-none px-3 py-2 text-xs font-medium text-muted hover:text-ink">
              Preview grounded prompt ({bundle.groundedPrompt.split("\n").length} lines)
            </summary>
            <div className="border-t border-line/60 p-3">
              <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words font-mono text-2xs leading-relaxed text-muted">
                {bundle.groundedPrompt}
              </pre>
            </div>
          </details>
        </div>
      </Panel>

      <Modal
        open={fallbackOpen}
        onClose={() => setFallbackOpen(false)}
        title="Copy grounded prompt"
        description="Clipboard access is blocked here. The prompt is selected below — copy it with your keyboard and paste it into any chat."
        footer={
          <Button size="sm" variant="primary" onClick={() => setFallbackOpen(false)}>
            Done
          </Button>
        }
      >
        <textarea
          ref={fallbackRef}
          readOnly
          value={bundle.groundedPrompt}
          rows={8}
          onFocus={(event) => event.currentTarget.select()}
          className="w-full resize-none rounded-md border border-line bg-canvas p-2 font-mono text-xs text-ink outline-none focus:border-accent/60"
        />
        {copyError && <p className="mt-1.5 text-xs text-faint">{copyError}</p>}
      </Modal>
    </div>
  );
};

const ModeClarifier = ({ activeAnalysis }: { activeAnalysis: Analysis | null }) => (
  <div className="min-w-0" data-testid="facegpt-mode-clarifier">
    <Panel className="min-w-0 overflow-hidden p-3.5 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="neutral">100% optional</Badge>
            <span className="text-sm font-medium text-ink">FaceGPT chat vs. single-metric AI insights</span>
          </div>
          <p className="break-words text-sm leading-relaxed text-muted">
            <strong className="text-ink">FaceGPT</strong> is a multi-turn chat you can switch across any of your
            analyses. <strong className="text-ink">AI insights</strong> attaches short explanations to individual
            metrics inside one analysis. Core geometry and scoring need zero AI, and local Ollama runs free on your
            device.
          </p>
        </div>
        {activeAnalysis && (
          <Link to={`/analysis/${activeAnalysis.id}/ai`} className="shrink-0">
            <Button size="xs" variant="outline" trailingIcon={<ArrowUpRight className="h-3 w-3" />}>
              Open AI insights
            </Button>
          </Link>
        )}
      </div>
    </Panel>
  </div>
);

const MessageBubble = ({ message }: { message: ChatMessageRecord }) => {
  const isUser = message.role === "user";
  return (
    <div className={cn("flex min-w-0 gap-2", isUser ? "justify-end" : "justify-start")}>
      {!isUser && (
        <span className="mt-1 h-5 w-5 shrink-0 rounded-full border border-ai/40 bg-ai/10 text-center text-2xs leading-[18px] text-ai">
          AI
        </span>
      )}
      <div className={cn("min-w-0 max-w-[82%] space-y-1 sm:max-w-[78%]", isUser && "text-right")}>
        <div
          className={cn(
            "min-w-0 overflow-hidden whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-base leading-relaxed",
            isUser ? "bg-raised text-ink" : "border border-ai/25 bg-ai/[0.04] text-muted",
          )}
        >
          {message.content}
        </div>
        <div
          className={cn(
            "flex min-w-0 flex-wrap items-center gap-1.5 break-words text-2xs text-faint",
            isUser ? "justify-end" : "justify-start",
          )}
        >
          {message.error && <span className="text-bad">error</span>}
          {!isUser && message.model && (
            <span className="min-w-0 break-words">
              {message.provider} · {message.model}
            </span>
          )}
          <span>{formatRelative(message.at)}</span>
        </div>
      </div>
    </div>
  );
};

export default function FaceGPTPage() {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });
  const expertMode = useExpertMode();
  const library = useAnalysisLibrary();
  const settings = useSettingsStore((s) => s.settings);
  const ai = useAI();

  const [showClassicConsole, setShowClassicConsole] = React.useState(false);
  const [chats, setChats] = React.useState<ChatRecord[]>([]);
  /** The folded list of conversations shown below `lg`; closed again when one of them is opened. */
  const foldRef = React.useRef<HTMLDetailsElement>(null);
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [messages, setMessages] = React.useState<ChatMessageRecord[]>([]);
  const [analysisId, setAnalysisId] = React.useState<string | null>(() => library[0]?.id ?? null);
  const [providerId, setProviderId] = React.useState<string>("");
  const [model, setModel] = React.useState<string>("");
  const [models, setModels] = React.useState<ModelInfo[]>([]);
  const [loadingModels, setLoadingModels] = React.useState(false);
  const [input, setInput] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [showGrounding, setShowGrounding] = React.useState(false);
  const [prompts, setPrompts] = React.useState<SavedPrompt[]>([]);

  const activeAnalysis = library.find((analysis) => analysis.id === analysisId) ?? library[0] ?? null;

  const computation = React.useMemo(() => (activeAnalysis ? computeAnalysis(activeAnalysis) : null), [activeAnalysis]);

  const grounding = React.useMemo(() => {
    if (!activeAnalysis || !computation)
      return "No analysis is selected. Answer only general questions and say that no measurements are loaded.";
    return buildGrounding(activeAnalysis, computation);
  }, [activeAnalysis, computation]);

  // Deep link from the metric detail panel: /facegpt?q=…
  React.useEffect(() => {
    const query = new URLSearchParams(window.location.search).get("q");
    if (query) setInput(query);
  }, []);

  // Load chats and saved prompts.
  React.useEffect(() => {
    if (!settings.privacy.rememberChats) return;
    void listChats().then((next) => {
      const sorted = next.sort((a, b) => b.updatedAt - a.updatedAt);
      setChats(sorted);
      if (sorted[0]) {
        setActiveId(sorted[0].id);
        setMessages(sorted[0].messages);
        setAnalysisId(sorted[0].analysisId);
        if (sorted[0].provider) setProviderId(sorted[0].provider);
        if (sorted[0].model) setModel(sorted[0].model);
      }
    });
    void listPrompts().then((next) => setPrompts(next.slice(0, 4)));
  }, [settings.privacy.rememberChats]);

  // Initial analysis + provider selection.
  React.useEffect(() => {
    if (!analysisId && library.length > 0) setAnalysisId(library[0].id);
  }, [library, analysisId]);

  React.useEffect(() => {
    if (providerId) return;
    const binding = ai.bindingFor("facegpt");
    if (binding) {
      setProviderId(binding.providerId);
      setModel(binding.model);
    }
  }, [ai, providerId]);

  // Load the model list for the selected provider.
  React.useEffect(() => {
    if (!providerId) return;
    let cancelled = false;
    setLoadingModels(true);
    void fetchModels(providerId)
      .then((result) => {
        if (cancelled) return;
        setModels(result.models);
        if (!model || !result.models.some((item) => item.id === model)) {
          setModel(result.models[0]?.id ?? getProviderCatalogMeta(providerId)?.suggestedModels[0] ?? "");
        }
      })
      .catch(() => {
        if (!cancelled)
          setModels((getProviderCatalogMeta(providerId)?.suggestedModels ?? []).map((id) => ({ id, label: id })));
      })
      .finally(() => {
        if (!cancelled) setLoadingModels(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerId]);

  const persist = async (nextMessages: ChatMessageRecord[], title?: string) => {
    if (!settings.privacy.rememberChats) return;
    const id = activeId ?? uid("chat");
    const record: ChatRecord = {
      id,
      title:
        title ??
        chats.find((chat) => chat.id === id)?.title ??
        nextMessages.find((m) => m.role === "user")?.content.slice(0, 60) ??
        "New conversation",
      createdAt: chats.find((chat) => chat.id === id)?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
      analysisId: activeAnalysis?.id ?? analysisId,
      provider: providerId || null,
      model: model || null,
      messages: nextMessages,
    };
    await saveChat(record);
    setChats((current) =>
      [record, ...current.filter((chat) => chat.id !== id)].sort((a, b) => b.updatedAt - a.updatedAt),
    );
    if (!activeId) setActiveId(id);
  };

  const send = async () => {
    const text = input.trim();
    if (!text || sending) return;
    if (!providerId || !model) {
      setError("Choose a provider and model first. Configure one in Settings → Advanced → AI providers.");
      return;
    }
    const userMessage: ChatMessageRecord = { id: uid("msg"), role: "user", content: text, at: Date.now() };
    const history = [...messages, userMessage];
    setMessages(history);
    setInput("");
    setSending(true);
    setError(null);
    try {
      const response = await chatWithFaceGPT({
        providerId,
        model,
        messages: history
          .filter((message) => message.role !== "system" && !message.error)
          .map((message) => ({ role: message.role as "user" | "assistant", content: message.content })),
        grounding,
        temperature: settings.ai.temperature,
        maxTokens: settings.ai.maxTokens,
        // Settings → AI → Request timeout; clamped again on the server.
        timeoutMs: settings.ai.requestTimeoutMs,
      });
      const assistantMessage: ChatMessageRecord = {
        id: uid("msg"),
        role: "assistant",
        content: response.text,
        at: response.at,
        provider: response.providerId,
        model: response.model,
      };
      const next = [...history, assistantMessage];
      setMessages(next);
      await persist(next);
    } catch (err) {
      const message =
        err instanceof AIError
          ? `${err.message}${err.detail ? `\n\n${err.detail}` : ""}`
          : err instanceof Error
            ? err.message
            : "Unknown error";
      setError(message);
      const failure: ChatMessageRecord = {
        id: uid("msg"),
        role: "assistant",
        content: `The request failed: ${message}`,
        at: Date.now(),
        provider: providerId,
        model,
        error: message,
      };
      const next = [...history, failure];
      setMessages(next);
      await persist(next);
    } finally {
      setSending(false);
    }
  };

  const newChat = () => {
    setActiveId(null);
    setMessages([]);
    setError(null);
    setInput("");
  };

  const providerOptions = ai.providers.filter((provider) =>
    ai.serverConfigured
      ? provider.hasKey || !(getProviderCatalogMeta(provider.id)?.requiresKey ?? true)
      : provider.hasKey || (provider.configured && provider.id !== "demo"),
  );

  const analysisSelector = (
    <Select
      aria-label="Analysis to talk about"
      value={activeAnalysis?.id ?? ""}
      onChange={(event) => setAnalysisId(event.target.value)}
      className="h-9 w-full text-sm sm:h-8 sm:w-[180px]"
    >
      {library.length === 0 && <option value="">No analysis</option>}
      {library.map((analysis) => (
        <option key={analysis.id} value={analysis.id}>
          {analysis.name}
        </option>
      ))}
    </Select>
  );

  // The saved conversations and prompts, written once and shown twice: as a column beside the chat
  // from `lg`, and folded above it below that — where the column used to be left out altogether, so a
  // phone could neither open nor delete a saved conversation.
  const conversationList = (
    <>
      {chats.length === 0 && <div className="px-2.5 py-3 text-xs text-faint">No saved chats.</div>}
      {chats.map((chat) => (
        <div
          key={chat.id}
          className={cn(
            "group flex min-w-0 items-start gap-1 overflow-hidden border-b border-line/50 px-2 py-1.5",
            activeId === chat.id && "bg-raised/50",
          )}
          data-testid="conversation"
          data-chat-id={chat.id}
        >
          <button
            type="button"
            onClick={() => {
              setActiveId(chat.id);
              setMessages(chat.messages);
              setAnalysisId(chat.analysisId);
              if (chat.provider) setProviderId(chat.provider);
              if (chat.model) setModel(chat.model);
              foldRef.current?.removeAttribute("open"); // the chat it opened is under the fold
            }}
            className="min-w-0 flex-1 text-left"
          >
            {/* One line in the 220 px column; the whole title where there is the width of the screen. */}
            <div className="break-words text-sm text-ink lg:truncate">{chat.title}</div>
            <div className="text-2xs text-faint">
              {formatRelative(chat.updatedAt)} · {chat.messages.length} msg
            </div>
          </button>
          <IconButton
            label="Delete conversation"
            size="xs"
            // Shown at rest on a touch screen: nothing hovers there, and a button nobody sees still took the tap.
            className="shrink-0 opacity-0 focus-visible:opacity-100 group-hover:opacity-100 coarse:opacity-100"
            onClick={async () => {
              await deleteChat(chat.id);
              setChats((current) => current.filter((item) => item.id !== chat.id));
              if (activeId === chat.id) newChat();
            }}
          >
            <Trash2 className="h-3 w-3" />
          </IconButton>
        </div>
      ))}
    </>
  );

  const savedPrompts =
    prompts.length > 0 ? (
      <>
        <div className="micro-label mb-1">Saved prompts</div>
        <div className="min-w-0 space-y-1">
          {prompts.map((prompt) => (
            <button
              key={prompt.id}
              type="button"
              onClick={() => {
                setInput(prompt.body);
                foldRef.current?.removeAttribute("open");
              }}
              className="block w-full min-w-0 break-words text-left text-xs text-muted hover:text-ink lg:truncate"
            >
              {prompt.title}
            </button>
          ))}
        </div>
        <Link to="/library" className="tap-link mt-1 inline-block text-2xs text-accent hover:underline">
          Manage prompts
        </Link>
      </>
    ) : null;

  const hasUsableProvider = !ai.loading && !ai.error && providerOptions.length > 0;
  const useSimpleChat = !hasUsableProvider || (!expertMode && !showClassicConsole);

  if (useSimpleChat) {
    return (
      <Page width="form" data-testid={!hasUsableProvider ? "facegpt-ai-off" : "facegpt-simple-chat"}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
              {L("FaceLab AI", "FaceLab AI")}
            </h1>
            <p className="mt-1 max-w-2xl break-words text-sm leading-relaxed text-muted">
              {L(
                "Chat directly about your facial proportions, strengths, and glow-up plan — free or with your own key.",
                "Rozmawiaj o proporcjach, mocnych stronach i planie glow-up — za darmo lub z własnym kluczem.",
              )}
            </p>
          </div>
          <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">
            {library.length > 0 && <div className="min-w-0 flex-1 sm:flex-none">{analysisSelector}</div>}
            {hasUsableProvider && (
              <Button size="sm" variant="secondary" onClick={() => setShowClassicConsole(true)}>
                {L("Classic console", "Konsola pro")}
              </Button>
            )}
          </div>
        </div>

        <AIStudioPanel
          analysis={activeAnalysis}
          computation={computation}
          advanced={expertMode}
          onKeysChanged={() => void ai.refresh()}
        />

        <details className="group rounded-2xl border border-line/75 bg-panel/60 p-4">
          <summary className="flex min-h-[36px] cursor-pointer list-none items-center justify-between text-sm font-medium text-muted hover:text-ink">
            <span>
              {L("Tools, provider setup & offline prompt helper", "Narzędzia, konfiguracja dostawcy i eksport promptu")}
            </span>
            <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <div className="space-y-4 pt-4">
            <ModeClarifier activeAnalysis={activeAnalysis} />

            <div className="min-w-0" data-testid="ai-off-card">
              <AIOffCard id={activeAnalysis?.id} unreachable={Boolean(ai.error)} />
            </div>

            <OfflinePromptHelper analysis={activeAnalysis} computation={computation} grounding={grounding} />
          </div>
        </details>

        {chats.length > 0 && (
          <Panel className="min-w-0 overflow-hidden">
            <PanelHeader title={L("Saved conversations", "Zapisane rozmowy")} dense />
            <div className="divide-y divide-line/60">
              {chats.map((chat) => (
                <div key={chat.id} className="min-w-0 px-3 py-2 text-sm text-muted">
                  <div className="break-words font-medium text-ink">{chat.title}</div>
                  <div className="text-2xs text-faint">
                    {formatRelative(chat.updatedAt)} · {chat.messages.length} msg
                  </div>
                </div>
              ))}
            </div>
          </Panel>
        )}
      </Page>
    );
  }

  const activeProviderMeta = providerId ? getProviderCatalogMeta(providerId) : null;

  return (
    <Page className="min-h-[calc(100vh-56px)] w-full gap-3 lg:min-h-[calc(100vh-56px)] lg:gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">FaceGPT</h1>
          <p className="mt-1 max-w-2xl break-words text-[15px] leading-relaxed text-muted">
            {L(
              "Ask about your measurements across analyses. It sees only numeric summaries and never changes scores.",
              "Zapytaj o swoje pomiary między analizami. Model widzi tylko liczby i nigdy nie zmienia wyników.",
            )}
          </p>
        </div>
        <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">
          {!expertMode && (
            <Button size="sm" variant="ghost" onClick={() => setShowClassicConsole(false)}>
              {L("Simple chat", "Prosty czat")}
            </Button>
          )}
          <div className="min-w-0 flex-1 sm:flex-none">{analysisSelector}</div>
          <div className="min-w-0 flex-1 sm:flex-none">
            <Select
              aria-label="Provider"
              value={providerId}
              onChange={(event) => {
                setProviderId(event.target.value);
                setModel("");
              }}
              className="h-8 w-full text-sm sm:w-[155px]"
            >
              {providerOptions.length === 0 && <option value="">No provider</option>}
              {providerOptions.map((provider) => (
                <option key={provider.id} value={provider.id}>
                  {getProviderCatalogMeta(provider.id)?.label ?? provider.id}
                </option>
              ))}
            </Select>
          </div>
          <div className="min-w-0 flex-1 sm:flex-none">
            <Select
              aria-label="Model"
              value={model}
              onChange={(event) => setModel(event.target.value)}
              className="h-8 w-full text-sm sm:w-[165px]"
            >
              {loadingModels && <option value="">loading…</option>}
              {models.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label ?? item.id}
                </option>
              ))}
              {!loadingModels && models.length === 0 && model && <option value={model}>{model}</option>}
            </Select>
          </div>
          <Button
            size="sm"
            variant="secondary"
            onClick={newChat}
            leadingIcon={<MessageSquarePlus className="h-3.5 w-3.5" />}
          >
            New
          </Button>
        </div>
      </div>

      <ModeClarifier activeAnalysis={activeAnalysis} />

      <details
        ref={foldRef}
        className="min-w-0 overflow-hidden rounded-lg border border-line bg-panel/60 lg:hidden"
        data-testid="conversations-fold"
      >
        <summary className="cursor-pointer select-none px-3 py-2 text-sm leading-6 text-muted">
          Conversations <span className="numeric text-faint">· {chats.length} saved</span>
          {prompts.length > 0 && <span className="numeric text-faint"> · {prompts.length} prompts</span>}
        </summary>
        <div className="max-h-[40vh] overflow-y-auto border-t border-line">
          {conversationList}
          {savedPrompts && <div className="p-2">{savedPrompts}</div>}
        </div>
      </details>

      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[220px_minmax(0,1fr)]">
        <div className="hidden min-w-0 flex-col gap-2 lg:flex">
          <Panel className="min-h-0 flex-1 overflow-hidden">
            <PanelHeader title="Conversations" dense />
            <div className="max-h-full overflow-y-auto">{conversationList}</div>
          </Panel>
          {savedPrompts && <Panel className="min-w-0 overflow-hidden p-2">{savedPrompts}</Panel>}
        </div>

        <Panel className="flex min-h-[26rem] min-w-0 flex-col overflow-hidden lg:min-h-[28rem]">
          {/* Wraps: beside three labels the button was a column one word wide on a narrow screen. */}
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-line px-3 py-2">
            <button
              type="button"
              onClick={() => setShowGrounding((value) => !value)}
              className="flex shrink-0 items-center gap-1 whitespace-nowrap text-xs text-faint hover:text-ink"
            >
              <Eye className="h-3 w-3" />
              {showGrounding ? "Hide what the model sees" : "Show what the model sees"}
              <ChevronDown className={cn("h-3 w-3 transition-transform", showGrounding && "rotate-180")} />
            </button>
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {activeAnalysis && <Badge tone="neutral">{activeAnalysis.name}</Badge>}
              {providerId && <Badge tone="ai">{activeProviderMeta?.label ?? providerId}</Badge>}
              {activeProviderMeta?.local && <Badge tone="good">local</Badge>}
            </div>
          </div>

          {showGrounding && (
            <pre className="max-h-[220px] overflow-auto whitespace-pre-wrap break-words border-b border-line bg-canvas/60 p-2.5 text-2xs leading-relaxed text-faint">
              {grounding}
            </pre>
          )}

          <div className="min-h-0 min-w-0 flex-1 space-y-3 overflow-y-auto p-3 sm:p-4" data-testid="chat-messages">
            {messages.length === 0 && (
              <div className="mx-auto max-w-md min-w-0 space-y-3 pt-4">
                {!activeAnalysis && (
                  <EmptyState
                    icon={<AlertTriangle className="h-4 w-4" />}
                    title="No analysis selected"
                    description="Pick an analysis above. Without one, FaceGPT can only answer general questions and will say so."
                  />
                )}
                <div>
                  <div className="micro-label mb-1.5">Try one of these</div>
                  <div className="space-y-1.5">
                    {suggestedPrompts.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => setInput(prompt)}
                        className="block w-full min-w-0 break-words rounded-lg border border-line px-3 py-2 text-left text-sm text-muted transition-colors hover:border-accent/30 hover:text-ink"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {messages.map((message) => (
              <MessageBubble key={message.id} message={message} />
            ))}
            {sending && (
              <div className="flex items-center gap-2 text-sm text-faint">
                <span className="h-3 w-3 animate-spin rounded-full border border-ai/50 border-t-transparent" />
                {activeProviderMeta?.label ?? "Model"} is answering…
              </div>
            )}
          </div>

          {error && (
            <div className="min-w-0 border-t border-line px-3 py-2">
              <Callout tone="warn" title="Request failed">
                <span className="min-w-0 whitespace-pre-wrap break-words text-xs">{error}</span>
              </Callout>
            </div>
          )}

          <div className="min-w-0 border-t border-line p-2.5">
            {/* The field over the button below `sm`: beside it the field was 190 px wide at 320 px, and
                what it asks for — the placeholder — did not fit its two lines. */}
            <div className="flex min-w-0 flex-col gap-1.5 sm:flex-row sm:items-end">
              <textarea
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    void send();
                  }
                }}
                rows={2}
                placeholder={
                  providerId
                    ? "Ask about your measurements… (Enter to send, Shift+Enter for a new line)"
                    : "Configure a provider in Settings → Advanced → AI providers to start a conversation"
                }
                aria-label="Message"
                className="min-h-[44px] w-full min-w-0 resize-none rounded-lg border border-line bg-canvas px-2.5 py-2 text-base text-ink outline-none focus:border-accent/50 sm:w-auto sm:flex-1"
              />
              <Button
                size="sm"
                variant="primary"
                className="self-end"
                onClick={() => void send()}
                disabled={!input.trim() || sending}
                leadingIcon={<Send className="h-3.5 w-3.5" />}
              >
                Send
              </Button>
            </div>
            <div className="mt-1.5 break-words px-0.5 text-2xs leading-relaxed text-faint">
              {activeProviderMeta?.local
                ? "This provider runs locally: your text and measurements do not leave the machine."
                : "Your message, the numeric summary above and the conversation history are sent to the selected provider. No photograph is attached."}
            </div>
          </div>
        </Panel>
      </div>

      <AdvancedSection
        title="Free Offline Q&A & Copy Prompt Helper"
        hint="instant deterministic answers & copyable prompt"
        testId="facegpt-offline-section"
      >
        <OfflinePromptHelper analysis={activeAnalysis} computation={computation} grounding={grounding} />
      </AdvancedSection>
    </Page>
  );
}
