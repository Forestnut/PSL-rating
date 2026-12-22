import * as React from "react";
import { Link } from "react-router";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Plus,
  ScanFace,
  Send,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import { FREE_BYOK_PRESETS, type AITierId } from "@facelab/ai/catalog";
import {
  DIRECT_PRESET_BY_ID,
  callChromeBuiltinAI,
  chatDirectBrowser,
  getActiveBrowserByokProvider,
  type DirectChatMessage,
} from "@/ai/browserDirect";
import {
  answerAnalysisQuestion,
  runAnalysisAssistant,
  type AssistantLocale,
  type AssistantReply,
} from "@facelab/domain/assistant/analysisAssistant";
import type { AnalysisComputation } from "@facelab/domain/analysis/compute";
import type { Analysis } from "@facelab/domain/analysis/types";
import type { VisualCueReport } from "@facelab/domain/analysis/visualCues";
import { CHANGEABILITY_LABEL } from "@facelab/domain/planning/levers";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Controls";
import { Glass } from "@/components/ui/Glass";
import { Badge } from "@/components/ui/Indicators";
import { EmptyState, Panel, PanelHeader } from "@/components/ui/Surfaces";
import { useImageUrl } from "@/hooks/useAnalysisData";
import { localizeMetricLabel } from "@/lib/metricLabels";
import { MAX_HABIT_TITLE_LENGTH, useRoutineStore, type HabitCategory } from "@/lib/routines";
import { toast } from "@/store/ui";
import { cn } from "@/lib/utils";

export interface AnalysisAssistantTabProps {
  analysis: Analysis | null;
  computation?: AnalysisComputation | null;
  visualCues?: VisualCueReport | null;
  locale: AssistantLocale;
  activeTier?: AITierId;
  activePresetId?: string | null;
  advanced?: boolean;
  keysVersion?: number;
}

interface Turn {
  id: string;
  question: string;
  reply: AssistantReply;
  runtimeNote?: string | null;
  liveAi?: boolean;
}

interface ActionStepItem {
  key: string;
  title: string;
  detail: string;
  category: HabitCategory;
}

const inferHabitCategory = (text: string): HabitCategory => {
  const lower = text.toLowerCase();
  if (/skin|spf|retin|acne|cera|skór|nawilż|bariera|eye|under-eye|cienie/.test(lower)) return "skincare";
  if (/posture|neck|chin|jaw|postaw|szyj|żuchw/.test(lower)) return "posture";
  if (/sleep|sen|rest|odpocz/.test(lower)) return "sleep";
  if (/lean|body|fat|train|cardio|trening|redukc|dieta|hydrat|wod/.test(lower)) return "fitness";
  if (/brow|hair|beard|groom|brwi|fryzur|zarost/.test(lower)) return "grooming";
  return "custom";
};

const toShortHabitTitle = (raw: string): string => {
  const cleaned = raw
    .replace(/^\d+[.)]\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
  const primary = cleaned.split(/[—–.:;]/)[0]?.trim() || cleaned;
  return primary.slice(0, MAX_HABIT_TITLE_LENGTH).trim();
};

export function AnalysisAssistantTab({
  analysis,
  computation,
  visualCues,
  locale,
  activeTier = "tier0-builtin",
  activePresetId = null,
  advanced = false,
  keysVersion = 0,
}: AnalysisAssistantTabProps) {
  const pl = locale === "pl";
  const [question, setQuestion] = React.useState("");
  const [turns, setTurns] = React.useState<Turn[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [addedSteps, setAddedSteps] = React.useState<Record<string, boolean>>({});
  const addHabit = useRoutineStore((s) => s.addHabit);

  const frontImage = analysis?.images.find((i) => i.role === "front") ?? analysis?.images[0];
  const frontThumbUrl = useImageUrl(frontImage?.blobId);

  const report = React.useMemo(() => {
    if (!analysis) return null;
    return runAnalysisAssistant({
      analysis,
      computation: computation ?? undefined,
      visualCues: visualCues ?? null,
      locale,
    });
  }, [analysis, computation, visualCues, locale]);

  React.useEffect(() => {
    setTurns([]);
    setAddedSteps({});
  }, [analysis?.id, locale]);

  const activeByok = React.useMemo(() => {
    void keysVersion;
    return getActiveBrowserByokProvider(activePresetId);
  }, [activePresetId, keysVersion]);

  const presetLabel = React.useMemo(() => {
    if (!activePresetId) return null;
    return (
      DIRECT_PRESET_BY_ID[activePresetId]?.label ??
      FREE_BYOK_PRESETS.find((p) => p.id === activePresetId)?.label ??
      activePresetId
    );
  }, [activePresetId]);

  const engineLabel = React.useMemo(() => {
    if (!advanced) {
      if (activeTier === "tier2-free-byok") {
        return activeByok ? activeByok.label : pl ? "Własny klucz" : "Own key";
      }
      return pl ? "Darmowy" : "Free";
    }
    if (activeTier === "tier0-builtin") return "Offline · Tier 0";
    if (activeTier === "tier1-local") return pl ? "Chrome / Lokalny" : "Browser / Local";
    return activeByok ? `${activeByok.label} · Live` : presetLabel ? `BYOK · ${presetLabel}` : "BYOK";
  }, [advanced, activeTier, activeByok, presetLabel, pl]);

  const starterSteps = React.useMemo<ActionStepItem[]>(() => {
    if (!report) return [];
    const fromFailos = report.failos
      .filter((item) => item.changeability !== "fixed")
      .slice(0, 3)
      .map((item) => {
        const label = localizeMetricLabel(item.metricId, item.label, locale);
        return {
          key: `starter-${item.metricId}`,
          title: label,
          detail: item.summary,
          category: inferHabitCategory(`${label} ${item.summary}`),
        };
      });
    if (fromFailos.length > 0) return fromFailos;
    return [
      {
        key: "starter-spf",
        title: pl ? "Krem SPF 50 + bariera skórna" : "Daily SPF 50 & skin barrier",
        detail: pl
          ? "Codzienna ochrona UV i nawilżenie stabilizują koloryt oraz teksturę skóry."
          : "Daily UV protection and barrier care keep skin tone and texture even.",
        category: "skincare",
      },
      {
        key: "starter-posture",
        title: pl ? "Postawa szyi i ustawienie głowy" : "Neck posture & alignment check",
        detail: pl
          ? "Prosta linia szyi i regularne rozluźnienie karku poprawiają kontur podbródka."
          : "Neutral head-over-shoulders alignment sharpens the submental contour.",
        category: "posture",
      },
    ];
  }, [report, locale, pl]);

  const handleAddRoutineStep = (stepKey: string, rawTitle: string, category?: HabitCategory) => {
    const habitTitle = toShortHabitTitle(rawTitle);
    if (!habitTitle) return;
    useRoutineStore.getState().hydrate();
    addHabit(habitTitle, category ?? inferHabitCategory(rawTitle));
    setAddedSteps((prev) => ({ ...prev, [stepKey]: true }));
    toast.success(
      pl ? "Dodano do rutyny" : "Added to routine",
      pl ? `„${habitTitle}” pojawiło się w Postępach.` : `“${habitTitle}” is now in your Progress checklist.`,
    );
  };

  const groundingText = React.useMemo(() => {
    if (!report) return "";
    const halos = report.halos
      .slice(0, 4)
      .map((h) => `${h.label}: ${h.formatted} (${Math.round(h.score)}/100)`)
      .join("; ");
    const failos = report.failos
      .slice(0, 4)
      .map((f) => `${f.label}: ${Math.round(f.score)}/100`)
      .join("; ");
    return [
      `Summary: ${report.summary}`,
      `Face shape: ${report.faceShape.label} — ${report.faceShape.rationale}`,
      halos ? `Strongest traits: ${halos}` : "",
      failos ? `Focus areas: ${failos}` : "",
      `Respond in ${pl ? "Polish" : "English"}.`,
    ]
      .filter(Boolean)
      .join("\n");
  }, [report, pl]);

  const ask = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || !analysis || !report || busy) return;
    setQuestion("");

    const grounded = answerAnalysisQuestion({
      question: trimmed,
      analysis,
      computation: computation ?? undefined,
      visualCues: visualCues ?? null,
      locale,
    });

    if (activeTier === "tier2-free-byok") {
      const target = getActiveBrowserByokProvider(activePresetId);
      if (target) {
        setBusy(true);
        const history: DirectChatMessage[] = turns
          .filter((t) => t.liveAi)
          .flatMap((t) => [
            { role: "user" as const, content: t.question },
            { role: "assistant" as const, content: t.reply.answer },
          ]);
        try {
          const result = await chatDirectBrowser({
            providerId: target.providerId,
            model: target.model,
            grounding: groundingText,
            messages: [...history, { role: "user", content: trimmed }],
          });
          setTurns((prev) => [
            ...prev,
            {
              id: `${Date.now()}-${prev.length}`,
              question: trimmed,
              reply: { ...grounded, answer: result.text, bullets: [] },
              liveAi: true,
              runtimeNote: `${target.label} · ${result.model}`,
            },
          ]);
          return;
        } catch (err) {
          const message = err instanceof Error ? err.message : "Request failed";
          setTurns((prev) => [
            ...prev,
            {
              id: `${Date.now()}-${prev.length}`,
              question: trimmed,
              reply: grounded,
              runtimeNote: pl
                ? `${message} — poniżej pokazano natychmiastową odpowiedź z Twoich pomiarów.`
                : `${message} — showing an instant grounded answer from your measurements instead.`,
            },
          ]);
          return;
        } finally {
          setBusy(false);
        }
      }

      setTurns((prev) => [
        ...prev,
        {
          id: `${Date.now()}-${prev.length}`,
          question: trimmed,
          reply: grounded,
          runtimeNote: pl
            ? "Wklej swój klucz API powyżej, aby włączyć odpowiedzi na żywo. Tymczasem odpowiedział wbudowany asystent."
            : "Paste your API key above to enable live replies. Showing an instant answer from your measurements.",
        },
      ]);
      return;
    }

    if (activeTier === "tier1-local") {
      setBusy(true);
      const localResult = await callChromeBuiltinAI({
        systemPrompt: `You are FaceLab AI. Answer concisely using only this analysis summary:\n${groundingText}`,
        question: trimmed,
        locale,
      });
      setBusy(false);
      if (localResult) {
        const note = localResult.translatedFallback
          ? pl
            ? "Chrome AI nie wspiera jeszcze języka polskiego — odpowiedź wygenerowano po angielsku."
            : "Answered on-device via Chrome Built-in AI."
          : pl
            ? "Odpowiedź wygenerowana lokalnie w przeglądarce (Chrome AI)."
            : "Answered on-device via Chrome Built-in AI.";
        setTurns((prev) => [
          ...prev,
          {
            id: `${Date.now()}-${prev.length}`,
            question: trimmed,
            reply: { ...grounded, answer: localResult.text, bullets: [] },
            runtimeNote: note,
            liveAi: true,
          },
        ]);
        return;
      }
      setTurns((prev) => [
        ...prev,
        {
          id: `${Date.now()}-${prev.length}`,
          question: trimmed,
          reply: grounded,
          runtimeNote: pl
            ? "Chrome Built-in AI jest niedostępne w tej przeglądarce — użyto natychmiastowego silnika Offline."
            : "Chrome Built-in AI is unavailable in this browser — fell back to the instant grounded engine.",
        },
      ]);
      return;
    }

    setTurns((prev) => [...prev, { id: `${Date.now()}-${prev.length}`, question: trimmed, reply: grounded }]);
  };

  if (!analysis || !report) {
    return (
      <Glass className="p-6">
        <EmptyState
          title={pl ? "Wybierz analizę, aby rozpocząć rozmowę" : "Select an analysis to start chatting"}
          description={
            pl
              ? "Czat działa od razu za darmo na podstawie Twoich pomiarów — bez wysyłania zdjęć."
              : "Chat works immediately for free on your measurements — without uploading photos."
          }
          action={
            <Link to="/new">
              <Button variant="primary" size="sm">
                {pl ? "Rozpocznij skan 3D" : "Start 3D scan"}
              </Button>
            </Link>
          }
        />
      </Glass>
    );
  }

  const displayScore =
    computation && computation.scores.display !== null
      ? `${computation.scores.display.toFixed(computation.scores.scale.decimals)} ${computation.scores.scale.label}`
      : null;

  return (
    <div className="space-y-4" data-testid="analysis-assistant-tab">
      {/* Light iOS Liquid Glass Chat Shell */}
      <Glass className="flex flex-col overflow-hidden rounded-[28px] border border-line/70 shadow-[0_12px_36px_rgba(15,23,42,0.08)]">
        {/* Compact Pinned Active Scan Card */}
        <div
          className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2.5 border-b border-line/65 bg-panel/85 px-4 py-3 backdrop-blur-xl sm:px-5"
          data-testid="pinned-scan-card"
        >
          <div className="flex min-w-0 items-center gap-3">
            {frontThumbUrl ? (
              <img
                src={frontThumbUrl}
                alt={analysis.name}
                className="h-10 w-10 shrink-0 rounded-2xl border border-line/70 object-cover shadow-sm"
              />
            ) : (
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-accent/12 text-accent">
                <ScanFace className="h-5 w-5" aria-hidden />
              </span>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-sm font-semibold text-ink">{analysis.name}</span>
                {displayScore && <Badge tone="measured">{displayScore}</Badge>}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                <span>{`${pl ? "Kształt" : "Face shape"}: ${report.faceShape.label}`}</span>
                <span aria-hidden>·</span>
                <span className="text-good">{engineLabel}</span>
              </div>
            </div>
          </div>

          <Link
            to={`/analysis/${analysis.id}`}
            className="focusring inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-full border border-line/70 bg-canvas/80 px-3 py-1 text-xs font-medium text-ink transition-colors hover:bg-raised"
          >
            <span>{pl ? "Wyniki" : "Results"}</span>
            <ArrowUpRight className="h-3.5 w-3.5 text-muted" aria-hidden />
          </Link>
        </div>

        {/* Conversation Feed */}
        <div className="min-h-[300px] flex-1 space-y-4 px-4 py-4 sm:px-5 sm:py-5">
          {/* Welcome assistant bubble with numbered actionable steps + Add to routine */}
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent/15 text-accent">
              <Sparkles className="h-3.5 w-3.5" aria-hidden />
            </span>
            <div className="min-w-0 max-w-[92%] flex-1 space-y-3 rounded-[22px] rounded-tl-md border border-line/65 bg-canvas/80 px-4 py-3.5 shadow-sm">
              <div className="space-y-1">
                <h2 className="text-base font-semibold tracking-tight text-ink">
                  {pl ? "O co chcesz zapytać w sprawie swojej twarzy?" : "What would you like to know about your face?"}
                </h2>
                <p className="text-sm leading-relaxed text-muted">{report.summary}</p>
              </div>

              {starterSteps.length > 0 && (
                <div className="space-y-2 pt-1" data-testid="ai-action-steps">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-faint">
                    {pl ? "Plan działania" : "Action steps"}
                  </div>
                  <ol className="space-y-2">
                    {starterSteps.map((step, index) => {
                      const added = Boolean(addedSteps[step.key]);
                      return (
                        <li
                          key={step.key}
                          className="flex flex-col gap-2 rounded-2xl border border-line/65 bg-panel/90 p-3 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="flex min-w-0 items-start gap-2.5">
                            <span className="numeric flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent/12 text-xs font-semibold text-accent">
                              {index + 1}
                            </span>
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-ink">{step.title}</div>
                              <p className="mt-0.5 text-xs leading-relaxed text-muted">{step.detail}</p>
                            </div>
                          </div>
                          <button
                            type="button"
                            data-testid="add-step-to-routine"
                            disabled={added}
                            onClick={() => handleAddRoutineStep(step.key, step.title, step.category)}
                            className={cn(
                              "focusring inline-flex min-h-[34px] shrink-0 items-center justify-center gap-1 self-start rounded-full border px-3 py-1 text-xs font-medium transition-colors sm:self-center",
                              added
                                ? "border-good/35 bg-good/12 text-good"
                                : "border-line/80 bg-canvas text-ink hover:border-accent/50 hover:bg-raised",
                            )}
                          >
                            {added ? (
                              <Check className="h-3.5 w-3.5" aria-hidden />
                            ) : (
                              <Plus className="h-3.5 w-3.5" aria-hidden />
                            )}
                            <span>
                              {added ? (pl ? "W rutynie" : "In routine") : pl ? "Dodaj do rutyny" : "Add to routine"}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              )}
            </div>
          </div>

          {/* Quick suggestion pills when no custom turn yet */}
          {turns.length === 0 && (
            <div className="no-scrollbar flex flex-nowrap gap-2 overflow-x-auto pb-1 pl-9 sm:flex-wrap">
              {report.suggestedQuestions.slice(0, 4).map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void ask(q)}
                  className="focusring min-h-[38px] shrink-0 whitespace-nowrap rounded-full border border-line/75 bg-panel/90 px-3.5 py-1.5 text-xs font-medium text-ink shadow-sm transition-colors hover:border-accent/50 hover:bg-raised sm:whitespace-normal sm:text-left"
                >
                  {q}
                </button>
              ))}
            </div>
          )}

          {/* Conversation Turns */}
          {turns.length > 0 && (
            <div className="space-y-4" data-testid="assistant-chat-turns">
              {turns.map((turn) => (
                <div key={turn.id} className="space-y-3">
                  <div className="flex justify-end">
                    <div className="max-w-[85%] rounded-[22px] rounded-br-md bg-ink px-4 py-2.5 text-sm font-medium text-canvas shadow-sm">
                      {turn.question}
                    </div>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent/15 text-accent">
                      <Sparkles className="h-3.5 w-3.5" aria-hidden />
                    </span>
                    <div className="min-w-0 max-w-[92%] flex-1 space-y-2.5 rounded-[22px] rounded-tl-md border border-line/65 bg-canvas/85 px-4 py-3 text-sm shadow-sm">
                      <p className="whitespace-pre-wrap leading-relaxed text-ink">{turn.reply.answer}</p>
                      {turn.reply.bullets.length > 0 && (
                        <ol className="space-y-2 pt-1">
                          {turn.reply.bullets.map((b, i) => {
                            const key = `${turn.id}-b-${i}`;
                            const added = Boolean(addedSteps[key]);
                            return (
                              <li
                                key={key}
                                className="flex flex-col gap-2 rounded-2xl border border-line/60 bg-panel/85 p-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                              >
                                <div className="flex min-w-0 items-start gap-2">
                                  <span className="numeric flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent/12 text-[11px] font-semibold text-accent">
                                    {i + 1}
                                  </span>
                                  <span className="leading-relaxed text-ink">{b}</span>
                                </div>
                                <button
                                  type="button"
                                  data-testid="add-step-to-routine"
                                  disabled={added}
                                  onClick={() => handleAddRoutineStep(key, b)}
                                  className={cn(
                                    "focusring inline-flex min-h-[30px] shrink-0 items-center gap-1 self-start rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors sm:self-center",
                                    added
                                      ? "border-good/35 bg-good/12 text-good"
                                      : "border-line/80 bg-canvas text-ink hover:border-accent/50",
                                  )}
                                >
                                  {added ? (
                                    <Check className="h-3 w-3" aria-hidden />
                                  ) : (
                                    <Plus className="h-3 w-3" aria-hidden />
                                  )}
                                  <span>
                                    {added
                                      ? pl
                                        ? "W rutynie"
                                        : "In routine"
                                      : pl
                                        ? "Dodaj do rutyny"
                                        : "Add to routine"}
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                        </ol>
                      )}
                      {turn.reply.citedMetrics.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {turn.reply.citedMetrics.slice(0, 4).map((m) => (
                            <Badge key={m.metricId} tone="neutral">
                              {`${localizeMetricLabel(m.metricId, m.label, locale)}: ${m.formatted}`}
                            </Badge>
                          ))}
                        </div>
                      )}
                      {turn.runtimeNote && (
                        <div className="flex flex-wrap items-center gap-2 border-t border-line/60 pt-2 text-xs text-muted">
                          <span>{turn.runtimeNote}</span>
                          {advanced && activeTier === "tier2-free-byok" && !activeByok && (
                            <Link to="/settings#ai" className="font-medium text-accent hover:underline">
                              {pl ? "Otwórz ustawienia" : "Open settings"}
                            </Link>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
              {busy && (
                <div className="flex items-center gap-2 pl-9 text-xs text-muted">
                  <span className="h-3 w-3 animate-spin rounded-full border-2 border-accent border-t-transparent" />
                  {pl ? "Generowanie odpowiedzi…" : "Thinking…"}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Pinned Bottom Composer Bar */}
        <form
          className="sticky bottom-0 z-10 border-t border-line/65 bg-panel/90 p-3 backdrop-blur-xl sm:p-4"
          data-testid="ai-chat-composer"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(question);
          }}
        >
          <div className="flex items-center gap-2 rounded-full border border-line/80 bg-canvas/90 p-1 pl-3.5 shadow-sm focus-within:border-accent/60">
            <Input
              className="h-10 min-w-0 flex-1 border-0 bg-transparent px-0 shadow-none focus:ring-0"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={
                pl
                  ? "Zapytaj o kształt twarzy, symetrię lub rutynę…"
                  : "Ask about face shape, symmetry, ratios, or routine…"
              }
              aria-label={pl ? "Pytanie do asystenta analizy" : "Question for analysis assistant"}
            />
            <Button
              type="submit"
              variant="primary"
              className="h-10 shrink-0 rounded-full px-4"
              disabled={!question.trim() || busy}
              leadingIcon={<Send className="h-3.5 w-3.5" />}
            >
              {pl ? "Wyślij" : "Ask"}
            </Button>
          </div>
          <p className="mt-2 px-2 text-[11px] text-faint">{report.disclaimer}</p>
        </form>
      </Glass>

      {/* Structured breakdown folded cleanly below the chat */}
      <details open={advanced} className="group space-y-3 rounded-2xl border border-line/70 bg-panel/75 p-3 sm:p-4">
        <summary className="flex min-h-[38px] cursor-pointer list-none items-center justify-between text-sm font-semibold text-ink sm:min-h-0">
          <span>{pl ? "Szczegółowe podsumowanie pomiarów" : "Detailed breakdown"}</span>
          <ChevronDown className="h-4 w-4 text-muted transition-transform group-open:rotate-180" aria-hidden />
        </summary>

        <div className="grid grid-cols-1 gap-3 pt-3 md:grid-cols-2">
          <Panel>
            <PanelHeader
              title={pl ? "Kształt twarzy i podsumowanie" : "Face shape & summary"}
              action={<Badge tone="accent">{report.faceShape.label}</Badge>}
              dense
            />
            <div className="space-y-2.5 p-4 text-sm">
              <p className="leading-relaxed text-ink">{report.summary}</p>
              <p className="text-xs leading-relaxed text-muted">{report.faceShape.rationale}</p>
              {advanced && (
                <div className="rounded-lg border border-line/70 bg-raised/50 p-2.5 text-xs leading-relaxed text-muted">
                  {report.calibrationNote}
                </div>
              )}
            </div>
          </Panel>

          <Panel>
            <PanelHeader
              title={pl ? "Audyt wizualny i jakość" : "Visual audit & data quality"}
              action={
                advanced ? (
                  <Badge tone={report.visualAudit.lightingWarning === "none" ? "neutral" : "warn"}>
                    {report.visualAudit.available ? "Heuristic ROI" : "Geometry only"}
                  </Badge>
                ) : undefined
              }
              dense
            />
            <div className="space-y-2 p-4 text-xs">
              <p className="font-medium text-ink">{report.visualAudit.headline}</p>
              {report.visualAudit.bullets.length > 0 && (
                <ul className="list-disc space-y-1 pl-4 leading-relaxed text-muted">
                  {report.visualAudit.bullets.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
              )}
              {report.dataQualityWarnings.length > 0 && (
                <div className="flex items-start gap-2 rounded-lg border border-warn/40 bg-warn/[0.08] p-2.5 text-ink">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" />
                  <span>{report.dataQualityWarnings[0]}</span>
                </div>
              )}
              <p className="leading-snug text-faint">{report.visualAudit.caveat}</p>
            </div>
          </Panel>
        </div>

        <div className="grid grid-cols-1 gap-3 pt-1 md:grid-cols-2">
          <Panel>
            <PanelHeader
              title={pl ? "Mocne strony (Halos)" : "Strongest traits (Halos)"}
              action={<CheckCircle2 className="h-4 w-4 text-good" />}
              dense
            />
            <div className="divide-y divide-line">
              {report.halos.length === 0 ? (
                <p className="p-4 text-xs text-muted">
                  {pl ? "Brak wystarczających pomiarów." : "Not enough measured metrics yet."}
                </p>
              ) : (
                report.halos.slice(0, 4).map((item) => (
                  <div key={item.metricId} className="space-y-1 p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 font-medium text-ink">
                        {localizeMetricLabel(item.metricId, item.label, locale)}
                      </span>
                      <Badge tone="good">{`${Math.round(item.score)}/100 · ${item.formatted}`}</Badge>
                    </div>
                    <p className="leading-snug text-muted">{item.summary}</p>
                  </div>
                ))
              )}
            </div>
          </Panel>

          <Panel>
            <PanelHeader
              title={pl ? "Priorytety o największym wpływie" : "Highest-impact focus areas"}
              action={<TrendingUp className="h-4 w-4 text-accent" />}
              dense
            />
            <div className="divide-y divide-line">
              {report.failos.length === 0 ? (
                <p className="p-4 text-xs text-muted">
                  {pl ? "Brak istotnych odchyleń w pomiarach." : "No major outliers detected."}
                </p>
              ) : (
                report.failos.slice(0, 4).map((item) => (
                  <div key={item.metricId} className="space-y-1 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="min-w-0 font-medium text-ink">
                        {localizeMetricLabel(item.metricId, item.label, locale)}
                      </span>
                      <div className="flex items-center gap-1">
                        <Badge tone="neutral">{CHANGEABILITY_LABEL[item.changeability]}</Badge>
                        <Badge tone="warn">{`${Math.round(item.score)}/100`}</Badge>
                      </div>
                    </div>
                    <p className="leading-snug text-muted">{item.summary}</p>
                  </div>
                ))
              )}
            </div>
          </Panel>
        </div>
      </details>
    </div>
  );
}
