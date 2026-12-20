import * as React from "react";
import { Sparkles, UserCheck } from "lucide-react";
import { FREE_BYOK_PRESETS, type AITierId } from "@facelab/ai/catalog";
import { computeAnalysis, type AnalysisComputation } from "@facelab/domain/analysis/compute";
import type { Analysis } from "@facelab/domain/analysis/types";
import type { VisualCueReport } from "@facelab/domain/analysis/visualCues";
import { runAnalysisAssistant, type AssistantLocale } from "@facelab/domain/assistant/analysisAssistant";
import { SegmentedControl } from "@/components/ui/Controls";
import { useLocale, useLocaleStore } from "@/lib/i18n";
import { useCoachProfileStore } from "@/store/coachProfile";
import { toast } from "@/store/ui";
import { AnalysisAssistantTab } from "./AnalysisAssistantTab";
import { AppearanceCoachTab } from "./AppearanceCoachTab";
import { FreeAITiersBar, readSavedAITier, writeSavedAITier } from "./FreeAITiersBar";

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
  const globalLocale = useLocale();
  const setGlobalLocale = useLocaleStore((s) => s.setLocale);
  const hydrateCoach = useCoachProfileStore((s) => s.hydrate);
  const updateCoach = useCoachProfileStore((s) => s.update);

  const [tab, setTab] = React.useState<AIStudioTab>(defaultTab);
  const [activeTier, setActiveTier] = React.useState<AITierId>("tier0-builtin");
  const [activePresetId, setActivePresetId] = React.useState<string | null>(null);

  React.useEffect(() => {
    hydrateCoach();
    const saved = readSavedAITier();
    setActiveTier(saved.tier);
    setActivePresetId(saved.presetId);
  }, [hydrateCoach]);

  const locale: AssistantLocale = globalLocale;

  const handleSelectTier = (nextTier: AITierId) => {
    setActiveTier(nextTier);
    const nextPreset =
      nextTier === "tier2-free-byok" ? (activePresetId ?? FREE_BYOK_PRESETS[0]?.id ?? null) : activePresetId;
    setActivePresetId(nextPreset);
    writeSavedAITier({ tier: nextTier, presetId: nextPreset });
    if (nextTier === "tier0-builtin") {
      toast.info(locale === "pl" ? "Aktywny: Asystent Offline" : "Active: Built-in Offline Assistant");
    } else if (nextTier === "tier1-local") {
      toast.info(locale === "pl" ? "Wybrano: Lokalny model / Chrome AI" : "Selected: Browser / Local AI");
    } else {
      toast.info(locale === "pl" ? "Wybrano: Własny klucz API (BYOK)" : "Selected: BYOK Free-Tier Key");
    }
  };

  const handleSelectPreset = (presetId: string) => {
    setActivePresetId(presetId);
    writeSavedAITier({ tier: activeTier, presetId });
    const found = FREE_BYOK_PRESETS.find((p) => p.id === presetId);
    if (found) {
      toast.info(
        locale === "pl" ? `Wybrano preset: ${found.label}` : `Preset selected: ${found.label}`,
        locale === "pl" ? "Dodaj klucz w Ustawieniach → AI, aby wysyłać zapytania." : "Add your key in Settings → AI.",
      );
    }
  };

  const handleLocaleChange = (next: AssistantLocale) => {
    setGlobalLocale(next);
    updateCoach({ locale: next });
  };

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
        label: locale === "pl" ? "Czat i analiza" : "Analysis Chat",
      },
      {
        value: "coach" as const,
        label: locale === "pl" ? "Trener wyglądu" : "Appearance Coach",
      },
    ],
    [locale],
  );

  return (
    <div className="space-y-3" data-testid="ai-studio-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {tab === "assistant" ? (
            <Sparkles className="h-4 w-4 text-accent" aria-hidden />
          ) : (
            <UserCheck className="h-4 w-4 text-accent" aria-hidden />
          )}
          <SegmentedControl value={tab} options={tabOptions} onChange={setTab} size="sm" />
        </div>
        <SegmentedControl value={locale} options={LOCALE_OPTIONS} onChange={handleLocaleChange} size="sm" />
      </div>

      <FreeAITiersBar
        activeTier={activeTier}
        onSelectTier={handleSelectTier}
        activePresetId={activePresetId}
        onSelectPreset={handleSelectPreset}
        locale={locale}
      />

      {tab === "assistant" ? (
        <AnalysisAssistantTab
          analysis={analysis}
          computation={computation}
          visualCues={visualCues}
          locale={locale}
          activeTier={activeTier}
          activePresetId={activePresetId}
        />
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
