import * as React from "react";
import { Sparkles, UserCheck } from "lucide-react";
import type { AITierId } from "@facelab/ai/catalog";
import { computeAnalysis, type AnalysisComputation } from "@facelab/domain/analysis/compute";
import type { Analysis } from "@facelab/domain/analysis/types";
import type { VisualCueReport } from "@facelab/domain/analysis/visualCues";
import { runAnalysisAssistant, type AssistantLocale } from "@facelab/domain/assistant/analysisAssistant";
import { SegmentedControl } from "@/components/ui/Controls";
import { useCoachProfileStore } from "@/store/coachProfile";
import { AnalysisAssistantTab } from "./AnalysisAssistantTab";
import { AppearanceCoachTab } from "./AppearanceCoachTab";
import { FreeAITiersBar } from "./FreeAITiersBar";

export type AIStudioTab = "assistant" | "coach";

export interface AIStudioPanelProps {
  analysis: Analysis | null;
  computation?: AnalysisComputation | null;
  visualCues?: VisualCueReport | null;
  defaultTab?: AIStudioTab;
}

const LOCALE_OPTIONS: readonly { value: AssistantLocale; label: string }[] = [
  { value: "en", label: "EN" },
  { value: "pl", label: "PL" },
];

export function AIStudioPanel({
  analysis,
  computation: providedComputation,
  visualCues = null,
  defaultTab = "assistant",
}: AIStudioPanelProps) {
  const coachProfile = useCoachProfileStore((s) => s.profile);
  const hydrateCoach = useCoachProfileStore((s) => s.hydrate);
  const updateCoach = useCoachProfileStore((s) => s.update);

  const [tab, setTab] = React.useState<AIStudioTab>(defaultTab);
  const [activeTier, setActiveTier] = React.useState<AITierId>("tier0-builtin");

  React.useEffect(() => {
    hydrateCoach();
  }, [hydrateCoach]);

  const locale: AssistantLocale = coachProfile.locale;

  const computation = React.useMemo(() => {
    if (providedComputation) return providedComputation;
    if (!analysis) return null;
    return computeAnalysis(analysis);
  }, [analysis, providedComputation]);

  const faceShape = React.useMemo(() => {
    if (!analysis) return undefined;
    return runAnalysisAssistant({ analysis, computation: computation ?? undefined, visualCues, locale }).faceShape.id;
  }, [analysis, computation, visualCues, locale]);

  const tabOptions = React.useMemo(
    () => [
      {
        value: "assistant" as const,
        label: locale === "pl" ? "Asystent analizy" : "Analysis Assistant",
      },
      {
        value: "coach" as const,
        label: locale === "pl" ? "Trener wyglądu" : "Appearance Coach",
      },
    ],
    [locale],
  );

  return (
    <div className="space-y-4" data-testid="ai-studio-panel">
      <FreeAITiersBar activeTier={activeTier} onSelectTier={setActiveTier} locale={locale} />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {tab === "assistant" ? (
            <Sparkles className="h-4 w-4 text-accent" />
          ) : (
            <UserCheck className="h-4 w-4 text-accent" />
          )}
          <SegmentedControl value={tab} options={tabOptions} onChange={setTab} size="sm" />
        </div>
        <SegmentedControl
          value={locale}
          options={LOCALE_OPTIONS}
          onChange={(next) => updateCoach({ locale: next })}
          size="sm"
        />
      </div>

      {tab === "assistant" ? (
        <AnalysisAssistantTab analysis={analysis} computation={computation} visualCues={visualCues} locale={locale} />
      ) : (
        <AppearanceCoachTab
          locale={locale}
          sex={analysis?.settings.targetSex ?? "unknown"}
          faceShape={faceShape}
          visualCues={visualCues}
          computation={computation}
        />
      )}
    </div>
  );
}
