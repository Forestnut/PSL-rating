import * as React from "react";
import { Link } from "react-router";
import { AlertTriangle, CheckCircle2, ChevronDown, Send, Sparkles, TrendingUp } from "lucide-react";
import { FREE_BYOK_PRESETS, type AITierId } from "@facelab/ai/catalog";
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
import { Badge } from "@/components/ui/Indicators";
import { EmptyState, Panel, PanelHeader } from "@/components/ui/Surfaces";

export interface AnalysisAssistantTabProps {
  analysis: Analysis | null;
  computation?: AnalysisComputation | null;
  visualCues?: VisualCueReport | null;
  locale: AssistantLocale;
  activeTier?: AITierId;
  activePresetId?: string | null;
}

interface Turn {
  id: string;
  question: string;
  reply: AssistantReply;
  runtimeNote?: string | null;
}

interface BrowserPromptSession {
  prompt: (input: string) => Promise<string>;
  destroy?: () => void;
}

interface BrowserPromptApi {
  create?: (options?: { systemPrompt?: string }) => Promise<BrowserPromptSession>;
}

async function tryChromePromptApi(systemPrompt: string, question: string): Promise<string | null> {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    ai?: { languageModel?: BrowserPromptApi };
    LanguageModel?: BrowserPromptApi;
  };
  const api = win.LanguageModel ?? win.ai?.languageModel;
  if (!api?.create) return null;
  let session: BrowserPromptSession | null = null;
  try {
    session = await api.create({ systemPrompt });
    const text = await session.prompt(question);
    return typeof text === "string" && text.trim() ? text.trim() : null;
  } catch {
    return null;
  } finally {
    session?.destroy?.();
  }
}

export function AnalysisAssistantTab({
  analysis,
  computation,
  visualCues,
  locale,
  activeTier = "tier0-builtin",
  activePresetId = null,
}: AnalysisAssistantTabProps) {
  const [question, setQuestion] = React.useState("");
  const [turns, setTurns] = React.useState<Turn[]>([]);
  const [busy, setBusy] = React.useState(false);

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
  }, [analysis?.id, locale]);

  const presetLabel = React.useMemo(() => {
    if (!activePresetId) return null;
    return FREE_BYOK_PRESETS.find((p) => p.id === activePresetId)?.label ?? activePresetId;
  }, [activePresetId]);

  const engineLabel =
    activeTier === "tier0-builtin"
      ? locale === "pl"
        ? "Offline · Tier 0"
        : "Offline · Tier 0"
      : activeTier === "tier1-local"
        ? locale === "pl"
          ? "Chrome / Lokalny"
          : "Browser / Local"
        : presetLabel
          ? `BYOK · ${presetLabel}`
          : "BYOK";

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

    if (activeTier === "tier1-local") {
      setBusy(true);
      const localText = await tryChromePromptApi(
        `You are FaceLab AI. Answer concisely in ${locale === "pl" ? "Polish" : "English"} using only this summary: ${report.summary}`,
        trimmed,
      );
      setBusy(false);
      if (localText) {
        setTurns((prev) => [
          ...prev,
          {
            id: `${Date.now()}-${prev.length}`,
            question: trimmed,
            reply: { ...grounded, answer: localText },
            runtimeNote:
              locale === "pl"
                ? "Odpowiedź wygenerowana lokalnie w przeglądarce (Chrome AI)."
                : "Answered on-device via Chrome Built-in AI.",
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
          runtimeNote:
            locale === "pl"
              ? "Chrome Built-in AI jest niedostępne w tej przeglądarce — użyto natychmiastowego silnika Offline (Tier 0)."
              : "Chrome Built-in AI is unavailable in this browser — fell back to the instant Offline engine (Tier 0).",
        },
      ]);
      return;
    }

    const byokNote =
      activeTier === "tier2-free-byok"
        ? locale === "pl"
          ? `Preset ${presetLabel ?? "BYOK"} wymaga klucza API w Ustawieniach → AI. Tymczasem odpowiedział silnik Offline (Tier 0).`
          : `${presetLabel ?? "BYOK"} needs an API key in Settings → AI. Showing an instant Offline (Tier 0) answer.`
        : null;

    setTurns((prev) => [
      ...prev,
      { id: `${Date.now()}-${prev.length}`, question: trimmed, reply: grounded, runtimeNote: byokNote },
    ]);
  };

  if (!analysis || !report) {
    return (
      <Panel>
        <EmptyState
          title={locale === "pl" ? "Wybierz analizę, aby rozpocząć rozmowę" : "Select an analysis to start chatting"}
          description={
            locale === "pl"
              ? "Czat działa od razu offline za 0 zł na podstawie Twoich pomiarów — bez wysyłania zdjęć."
              : "Chat runs immediately offline for $0 on your measurements — without uploading photos."
          }
        />
      </Panel>
    );
  }

  return (
    <div className="space-y-4" data-testid="analysis-assistant-tab">
      {/* Chat-first hero card (ChatGPT / Perplexity style) */}
      <div className="overflow-hidden rounded-3xl border border-line/85 bg-panel shadow-panel">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/80 px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-accent/15 text-accent">
              <Sparkles className="h-4 w-4" aria-hidden />
            </span>
            <div>
              <div className="text-sm font-semibold text-ink">FaceLab AI</div>
              <div className="text-xs text-muted">{analysis.name}</div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone="neutral">{`${locale === "pl" ? "Kształt" : "Face shape"}: ${report.faceShape.label}`}</Badge>
            <Badge tone={activeTier === "tier0-builtin" ? "good" : "accent"}>{engineLabel}</Badge>
          </div>
        </div>

        <div className="min-h-[260px] space-y-4 p-4 sm:p-5">
          {turns.length === 0 ? (
            <div className="mx-auto max-w-2xl space-y-4 py-3">
              <div className="text-center">
                <h2 className="text-xl font-semibold tracking-tight text-ink sm:text-2xl">
                  {locale === "pl"
                    ? "O co chcesz zapytać w sprawie swojej twarzy?"
                    : "What would you like to know about your face?"}
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">{report.summary}</p>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {report.suggestedQuestions.slice(0, 4).map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => void ask(q)}
                    className="focusring rounded-2xl border border-line/80 bg-canvas px-4 py-3 text-left text-sm font-medium text-ink transition-colors hover:border-accent/50 hover:bg-raised"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-4" data-testid="assistant-chat-turns">
              {turns.map((turn) => (
                <div key={turn.id} className="space-y-2.5">
                  <div className="flex justify-end">
                    <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-ink px-4 py-2.5 text-sm font-medium text-canvas">
                      {turn.question}
                    </div>
                  </div>
                  <div className="flex justify-start">
                    <div className="max-w-[92%] space-y-2 rounded-2xl rounded-tl-sm border border-line/80 bg-canvas px-4 py-3 text-sm">
                      <p className="leading-relaxed text-ink">{turn.reply.answer}</p>
                      {turn.reply.bullets.length > 0 && (
                        <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed text-muted">
                          {turn.reply.bullets.map((b, i) => (
                            <li key={i}>{b}</li>
                          ))}
                        </ul>
                      )}
                      {turn.reply.citedMetrics.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {turn.reply.citedMetrics.slice(0, 4).map((m) => (
                            <Badge key={m.metricId} tone="neutral">
                              {`${m.label}: ${m.formatted}`}
                            </Badge>
                          ))}
                        </div>
                      )}
                      {turn.runtimeNote && (
                        <div className="flex flex-wrap items-center gap-2 border-t border-line/70 pt-2 text-xs text-muted">
                          <span>{turn.runtimeNote}</span>
                          {activeTier === "tier2-free-byok" && (
                            <Link to="/settings#ai" className="font-medium text-accent hover:underline">
                              {locale === "pl" ? "Otwórz ustawienia" : "Open settings"}
                            </Link>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
              {busy && (
                <div className="flex items-center gap-2 text-xs text-muted">
                  <span className="h-3 w-3 animate-spin rounded-full border-2 border-accent border-t-transparent" />
                  {locale === "pl" ? "Generowanie odpowiedzi…" : "Thinking…"}
                </div>
              )}
            </div>
          )}
        </div>

        <form
          className="border-t border-line/80 bg-canvas/70 p-3 sm:p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(question);
          }}
        >
          <div className="flex items-center gap-2">
            <Input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={
                locale === "pl"
                  ? "Zapytaj o kształt twarzy, symetrię, proporcje lub priorytety…"
                  : "Ask about face shape, symmetry, ratios, or priorities…"
              }
              aria-label={locale === "pl" ? "Pytanie do asystenta analizy" : "Question for analysis assistant"}
            />
            <Button
              type="submit"
              variant="primary"
              disabled={!question.trim() || busy}
              leadingIcon={<Send className="h-3.5 w-3.5" />}
            >
              {locale === "pl" ? "Wyślij" : "Ask"}
            </Button>
          </div>
          <p className="mt-2 px-1 text-xs text-faint">{report.disclaimer}</p>
        </form>
      </div>

      {/* Structured breakdown cleanly positioned below the conversation */}
      <details open className="group space-y-3 rounded-2xl border border-line/80 bg-panel/60 p-3 sm:p-4">
        <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-semibold text-ink">
          <span>{locale === "pl" ? "Szczegółowe podsumowanie pomiarów" : "Detailed breakdown"}</span>
          <ChevronDown className="h-4 w-4 text-muted transition-transform group-open:rotate-180" aria-hidden />
        </summary>

        <div className="grid grid-cols-1 gap-3 pt-3 md:grid-cols-2">
          <Panel>
            <PanelHeader
              title={locale === "pl" ? "Kształt twarzy i podsumowanie" : "Face shape & summary"}
              action={<Badge tone="accent">{report.faceShape.label}</Badge>}
              dense
            />
            <div className="space-y-2.5 p-4 text-sm">
              <p className="leading-relaxed text-ink">{report.summary}</p>
              <p className="text-xs leading-relaxed text-muted">{report.faceShape.rationale}</p>
              <div className="rounded-lg border border-line bg-raised/50 p-2.5 text-xs leading-relaxed text-muted">
                {report.calibrationNote}
              </div>
            </div>
          </Panel>

          <Panel>
            <PanelHeader
              title={locale === "pl" ? "Audyt wizualny i jakość" : "Visual audit & data quality"}
              action={
                <Badge tone={report.visualAudit.lightingWarning === "none" ? "neutral" : "warn"}>
                  {report.visualAudit.available ? "Heuristic ROI" : "Geometry only"}
                </Badge>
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
              title={locale === "pl" ? "Mocne strony (Halos)" : "Strongest traits (Halos)"}
              action={<CheckCircle2 className="h-4 w-4 text-good" />}
              dense
            />
            <div className="divide-y divide-line">
              {report.halos.length === 0 ? (
                <p className="p-4 text-xs text-muted">
                  {locale === "pl" ? "Brak wystarczających pomiarów." : "Not enough measured metrics yet."}
                </p>
              ) : (
                report.halos.slice(0, 4).map((item) => (
                  <div key={item.metricId} className="space-y-1 p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-ink">{item.label}</span>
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
              title={locale === "pl" ? "Priorytety o największym wpływie" : "Highest-impact focus areas"}
              action={<TrendingUp className="h-4 w-4 text-accent" />}
              dense
            />
            <div className="divide-y divide-line">
              {report.failos.length === 0 ? (
                <p className="p-4 text-xs text-muted">
                  {locale === "pl" ? "Brak istotnych odchyleń w pomiarach." : "No major outliers detected."}
                </p>
              ) : (
                report.failos.slice(0, 4).map((item) => (
                  <div key={item.metricId} className="space-y-1 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-medium text-ink">{item.label}</span>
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
