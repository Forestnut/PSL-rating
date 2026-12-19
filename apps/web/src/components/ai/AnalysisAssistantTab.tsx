import * as React from "react";
import { AlertTriangle, CheckCircle2, MessageSquare, Send, Sparkles, TrendingUp } from "lucide-react";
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
}

interface Turn {
  id: string;
  question: string;
  reply: AssistantReply;
}

export function AnalysisAssistantTab({ analysis, computation, visualCues, locale }: AnalysisAssistantTabProps) {
  const [question, setQuestion] = React.useState("");
  const [turns, setTurns] = React.useState<Turn[]>([]);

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

  const ask = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || !analysis) return;
    const reply = answerAnalysisQuestion({
      question: trimmed,
      analysis,
      computation: computation ?? undefined,
      visualCues: visualCues ?? null,
      locale,
    });
    setTurns((prev) => [...prev, { id: `${Date.now()}-${prev.length}`, question: trimmed, reply }]);
    setQuestion("");
  };

  if (!analysis || !report) {
    return (
      <Panel>
        <EmptyState
          title={
            locale === "pl" ? "Wybierz analizę, aby uruchomić asystenta" : "Select an analysis to run the assistant"
          }
          description={
            locale === "pl"
              ? "Asystent analizy działa w 100% lokalnie (Tier 0, $0) na Twoich pomiarach bez wysyłania zdjęć."
              : "The Analysis Assistant runs 100% locally (Tier 0, $0) on your measurements without uploading photos."
          }
        />
      </Panel>
    );
  }

  return (
    <div className="space-y-4" data-testid="analysis-assistant-tab">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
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

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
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

      <Panel>
        <PanelHeader
          title={locale === "pl" ? "Zapytaj asystenta (Tier 0 · offline)" : "Ask Analysis Assistant (Tier 0 · offline)"}
          subtitle={
            locale === "pl"
              ? "Odpowiedzi generowane deterministycznie na podstawie Twoich pomiarów — 0 zł, bez sieci."
              : "Deterministic answers grounded directly in your measurements — $0, zero network."
          }
          action={<Sparkles className="h-4 w-4 text-accent" />}
          dense
        />
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap gap-1.5">
            {report.suggestedQuestions.map((q) => (
              <Button
                key={q}
                type="button"
                size="xs"
                variant="secondary"
                onClick={() => ask(q)}
                leadingIcon={<MessageSquare className="h-3 w-3" />}
              >
                {q}
              </Button>
            ))}
          </div>

          {turns.length > 0 && (
            <div className="space-y-2.5" data-testid="assistant-chat-turns">
              {turns.map((turn) => (
                <div key={turn.id} className="space-y-1.5 rounded-xl border border-line bg-raised/50 p-3 text-xs">
                  <div className="font-medium text-ink">{turn.question}</div>
                  <p className="leading-relaxed text-muted">{turn.reply.answer}</p>
                  {turn.reply.bullets.length > 0 && (
                    <ul className="list-disc space-y-1 pl-4 leading-relaxed text-muted">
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
                </div>
              ))}
            </div>
          )}

          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              ask(question);
            }}
          >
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
              disabled={!question.trim()}
              leadingIcon={<Send className="h-3.5 w-3.5" />}
            >
              {locale === "pl" ? "Zapytaj" : "Ask"}
            </Button>
          </form>

          <p className="text-xs leading-relaxed text-faint">{report.disclaimer}</p>
        </div>
      </Panel>
    </div>
  );
}
