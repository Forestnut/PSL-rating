import * as React from "react";
import { Calendar, Check, Palette, Send, Sparkles } from "lucide-react";
import {
  answerCoachQuestion,
  buildAppearanceBlueprint,
  type AppearanceCoachInput,
  type BudgetTier,
} from "@facelab/domain/assistant/appearanceCoach";
import type { AssistantLocale, AssistantReply, FaceShapeId } from "@facelab/domain/assistant/analysisAssistant";
import type { AnalysisComputation } from "@facelab/domain/analysis/compute";
import type { VisualCueReport } from "@facelab/domain/analysis/visualCues";
import { Button } from "@/components/ui/Button";
import { Field, Input, SegmentedControl, Select } from "@/components/ui/Controls";
import { Badge } from "@/components/ui/Indicators";
import { Panel, PanelHeader } from "@/components/ui/Surfaces";
import { useCoachProfileStore } from "@/store/coachProfile";
import { toast } from "@/store/ui";
import { cn } from "@/lib/utils";

export interface AppearanceCoachTabProps {
  locale: AssistantLocale;
  sex?: "male" | "female" | "unknown" | null;
  faceShape?: FaceShapeId;
  visualCues?: VisualCueReport | null;
  computation?: AnalysisComputation | null;
}

const BUDGET_OPTIONS: readonly { value: BudgetTier; en: string; pl: string }[] = [
  { value: "free", en: "$0 Free", pl: "0 zł" },
  { value: "low", en: "Low", pl: "Niski" },
  { value: "moderate", en: "Moderate", pl: "Średni" },
];

const QUICK_GOALS: readonly { id: string; en: string; pl: string }[] = [
  { id: "Clearer skin", en: "Clearer skin", pl: "Czystsza cera" },
  { id: "Better hairstyle", en: "Better hairstyle", pl: "Lepsza fryzura" },
  { id: "Leaner face", en: "Leaner face", pl: "Smuklejsza twarz" },
  { id: "Posture & neck", en: "Posture & neck", pl: "Postawa i szyja" },
  { id: "Color palette", en: "Color palette", pl: "Paleta kolorów" },
];

const PRIORITY_PL: Record<string, string> = {
  high: "wysoki",
  medium: "średni",
  low: "niski",
};

interface CoachTurn {
  id: string;
  question: string;
  reply: AssistantReply;
}

export function AppearanceCoachTab({ locale, sex, faceShape, visualCues, computation }: AppearanceCoachTabProps) {
  const coachProfile = useCoachProfileStore((s) => s.profile);
  const toggleGoal = useCoachProfileStore((s) => s.toggleGoal);
  const completeOnboarding = useCoachProfileStore((s) => s.completeOnboarding);

  const [skinType, setSkinType] = React.useState<NonNullable<AppearanceCoachInput["skinType"]>>("combination");
  const [hairType, setHairType] = React.useState<NonNullable<AppearanceCoachInput["hairType"]>>("wavy");
  const [bodyGoal, setBodyGoal] = React.useState<NonNullable<AppearanceCoachInput["bodyGoal"]>>("recomp");
  const [budget, setBudget] = React.useState<BudgetTier>("free");
  const [dailyMinutes, setDailyMinutes] = React.useState(20);
  const [question, setQuestion] = React.useState("");
  const [turns, setTurns] = React.useState<CoachTurn[]>([]);

  const budgetOptions = React.useMemo(
    () => BUDGET_OPTIONS.map((o) => ({ value: o.value, label: locale === "pl" ? o.pl : o.en })),
    [locale],
  );

  const coachInput = React.useMemo<AppearanceCoachInput>(
    () => ({
      locale,
      sex: sex ?? "unknown",
      skinType,
      hairType,
      bodyGoal,
      budget,
      dailyMinutes,
      faceShape,
      visualCues: visualCues ?? null,
      analysisComputation: computation ?? null,
    }),
    [locale, sex, skinType, hairType, bodyGoal, budget, dailyMinutes, faceShape, visualCues, computation],
  );

  const blueprint = React.useMemo(() => buildAppearanceBlueprint(coachInput), [coachInput]);

  const askCoach = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const reply = answerCoachQuestion({ question: trimmed, profile: coachInput });
    setTurns((prev) => [...prev, { id: `${Date.now()}-${prev.length}`, question: trimmed, reply }]);
    setQuestion("");
  };

  return (
    <div className="space-y-4" data-testid="appearance-coach-tab">
      <Panel>
        <PanelHeader
          title={locale === "pl" ? "Szybki profil trenera (60 s)" : "60-second glow-up intake"}
          subtitle={
            locale === "pl"
              ? "Dostosuj 7 bezpiecznych filarów i plan 30/60/90 dni — wszystko lokalnie za 0 zł."
              : "Personalize all 7 safe lifestyle pillars and your 30/60/90-day roadmap — 100% local for $0."
          }
          action={
            <Button
              type="button"
              size="xs"
              variant={coachProfile.onboardingCompleted ? "secondary" : "primary"}
              leadingIcon={<Check className="h-3.5 w-3.5" />}
              onClick={() => {
                completeOnboarding();
                toast.success(
                  locale === "pl" ? "Profil trenera zapisany" : "Coach profile saved",
                  locale === "pl"
                    ? "Preferencje zapisano lokalnie w tej przeglądarce."
                    : "Your preferences are saved locally in this browser.",
                );
              }}
            >
              {coachProfile.onboardingCompleted
                ? locale === "pl"
                  ? "Zapisano"
                  : "Saved"
                : locale === "pl"
                  ? "Zapisz profil"
                  : "Save intake"}
            </Button>
          }
          dense
        />
        <div className="space-y-3 p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label={locale === "pl" ? "Typ cery" : "Skin type"}>
              <Select
                value={skinType}
                onChange={(e) => setSkinType(e.target.value as NonNullable<AppearanceCoachInput["skinType"]>)}
              >
                <option value="normal">{locale === "pl" ? "Normalna" : "Normal"}</option>
                <option value="oily">{locale === "pl" ? "Tłusta" : "Oily"}</option>
                <option value="dry">{locale === "pl" ? "Sucha" : "Dry"}</option>
                <option value="combination">{locale === "pl" ? "Mieszana" : "Combination"}</option>
                <option value="sensitive">{locale === "pl" ? "Wrażliwa" : "Sensitive"}</option>
              </Select>
            </Field>
            <Field label={locale === "pl" ? "Typ włosów" : "Hair type"}>
              <Select
                value={hairType}
                onChange={(e) => setHairType(e.target.value as NonNullable<AppearanceCoachInput["hairType"]>)}
              >
                <option value="straight">{locale === "pl" ? "Proste" : "Straight"}</option>
                <option value="wavy">{locale === "pl" ? "Falowane" : "Wavy"}</option>
                <option value="curly">{locale === "pl" ? "Kręcone" : "Curly"}</option>
                <option value="coily">{locale === "pl" ? "Sprężynki / afro" : "Coily"}</option>
                <option value="thinning">{locale === "pl" ? "Przerzedzające się" : "Thinning"}</option>
                <option value="short_buzz">{locale === "pl" ? "Krótkie / buzz" : "Short / Buzz"}</option>
              </Select>
            </Field>
            <Field label={locale === "pl" ? "Cel sylwetki" : "Body goal"}>
              <Select
                value={bodyGoal}
                onChange={(e) => setBodyGoal(e.target.value as NonNullable<AppearanceCoachInput["bodyGoal"]>)}
              >
                <option value="recomp">{locale === "pl" ? "Rekompozycja" : "Recomp"}</option>
                <option value="lean_out">{locale === "pl" ? "Redukcja" : "Lean out"}</option>
                <option value="build_muscle">{locale === "pl" ? "Budowa mięśni" : "Build muscle"}</option>
                <option value="maintain">{locale === "pl" ? "Utrzymanie" : "Maintain"}</option>
              </Select>
            </Field>
            <Field label={locale === "pl" ? "Budżet" : "Budget"}>
              <SegmentedControl value={budget} options={budgetOptions} onChange={setBudget} size="sm" />
            </Field>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div
              className="flex flex-wrap items-center gap-1.5"
              role="group"
              aria-label={locale === "pl" ? "Cele trenera" : "Coach focus goals"}
            >
              {QUICK_GOALS.map((goal) => {
                const active = coachProfile.goals.includes(goal.id);
                return (
                  <button
                    key={goal.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleGoal(goal.id)}
                    className={cn(
                      "focusring rounded-full border px-2.5 py-1 text-xs transition-colors",
                      active
                        ? "border-accent bg-accent/15 font-medium text-ink"
                        : "border-line bg-panel text-muted hover:text-ink",
                    )}
                  >
                    {locale === "pl" ? goal.pl : goal.en}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-2 text-xs text-muted">
              <span>{locale === "pl" ? `${dailyMinutes} min/dzień` : `${dailyMinutes} min/day`}</span>
              <Button size="xs" variant="ghost" onClick={() => setDailyMinutes((m) => Math.max(10, m - 5))}>
                -5m
              </Button>
              <Button size="xs" variant="ghost" onClick={() => setDailyMinutes((m) => Math.min(60, m + 5))}>
                +5m
              </Button>
            </div>
          </div>
        </div>
      </Panel>

      <Panel>
        <PanelHeader
          title={locale === "pl" ? "Paleta kolorów i fryzury" : "Color-season palette & styling"}
          subtitle={blueprint.colorPalette.label}
          action={<Palette className="h-4 w-4 text-accent" />}
          dense
        />
        <div className="space-y-3 p-4 text-xs" data-testid="coach-color-palette">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-ink">{locale === "pl" ? "Najlepsze:" : "Best colors:"}</span>
            {blueprint.colorPalette.bestColors.map((swatch) => (
              <span
                key={swatch.hex}
                className="inline-flex items-center gap-1.5 rounded-full border border-line bg-raised/60 px-2 py-0.5 text-ink"
              >
                <span
                  className="h-3 w-3 rounded-full border border-line"
                  style={{ backgroundColor: swatch.hex }}
                  aria-hidden="true"
                />
                {swatch.name}
              </span>
            ))}
          </div>
          {blueprint.colorPalette.avoidColors.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-muted">{locale === "pl" ? "Ostrożnie:" : "Use sparingly:"}</span>
              {blueprint.colorPalette.avoidColors.map((swatch) => (
                <span
                  key={swatch.hex}
                  className="inline-flex items-center gap-1.5 rounded-full border border-line bg-panel px-2 py-0.5 text-muted"
                >
                  <span
                    className="h-3 w-3 rounded-full border border-line"
                    style={{ backgroundColor: swatch.hex }}
                    aria-hidden="true"
                  />
                  {swatch.name}
                </span>
              ))}
            </div>
          )}
          <div className="text-muted">
            {locale === "pl"
              ? `Biżuteria i metale: ${blueprint.colorPalette.metals}`
              : `Metals: ${blueprint.colorPalette.metals}`}
          </div>
          <p className="leading-snug text-faint">{blueprint.colorPalette.lightingCaveat}</p>
        </div>
      </Panel>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3" data-testid="coach-pillars">
        {blueprint.pillars.map((pillar) => (
          <Panel key={pillar.id}>
            <PanelHeader
              title={pillar.title}
              action={
                <Badge tone={pillar.priority === "high" ? "accent" : pillar.priority === "medium" ? "good" : "neutral"}>
                  {locale === "pl" ? (PRIORITY_PL[pillar.priority] ?? pillar.priority) : pillar.priority}
                </Badge>
              }
              dense
            />
            <div className="space-y-2 p-3 text-xs">
              <p className="leading-snug text-muted">{pillar.summary}</p>
              <ul className="space-y-1.5">
                {pillar.habits.slice(0, 3).map((habit) => (
                  <li key={habit.id} className="rounded-lg border border-line/70 bg-raised/40 p-2">
                    <div className="flex items-center justify-between gap-1 font-medium text-ink">
                      <span>{habit.title}</span>
                      <span className="shrink-0 text-faint">{`${habit.minutes}m · ${habit.cadence}`}</span>
                    </div>
                    <p className="mt-0.5 leading-snug text-muted">{habit.rationale}</p>
                  </li>
                ))}
              </ul>
            </div>
          </Panel>
        ))}
      </div>

      <Panel>
        <PanelHeader
          title={locale === "pl" ? "Plan 30 / 60 / 90 dni" : "30 / 60 / 90-day roadmap"}
          action={<Calendar className="h-4 w-4 text-accent" />}
          dense
        />
        <div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-3" data-testid="coach-roadmap">
          {blueprint.roadmap.map((phase) => (
            <div key={phase.phase} className="space-y-2 rounded-xl border border-line bg-raised/40 p-3 text-xs">
              <div className="font-semibold text-ink">{phase.title}</div>
              <p className="text-muted">{phase.focus}</p>
              <ul className="list-disc space-y-1 pl-4 leading-snug text-muted">
                {phase.milestones.map((m, i) => (
                  <li key={i}>{m}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Panel>

      <Panel>
        <PanelHeader
          title={locale === "pl" ? "Zapytaj trenera (Tier 0 · offline)" : "Ask Appearance Coach (Tier 0 · offline)"}
          action={<Sparkles className="h-4 w-4 text-accent" />}
          dense
        />
        <div className="space-y-3 p-4">
          {turns.length > 0 && (
            <div className="space-y-2">
              {turns.map((turn) => (
                <div key={turn.id} className="space-y-1.5 rounded-xl border border-line bg-raised/50 p-3 text-xs">
                  <div className="font-medium text-ink">{turn.question}</div>
                  <p className="leading-relaxed text-muted">{turn.reply.answer}</p>
                  {turn.reply.bullets.length > 0 && (
                    <ul className="list-disc space-y-1 pl-4 text-muted">
                      {turn.reply.bullets.map((b, i) => (
                        <li key={i}>{b}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}

          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              askCoach(question);
            }}
          >
            <Input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={
                locale === "pl"
                  ? "Zapytaj o pielęgnację, fryzurę, kolory ubrań, postawę lub sen…"
                  : "Ask about skincare, hairstyle, color palette, posture, or sleep…"
              }
              aria-label={locale === "pl" ? "Pytanie do trenera wyglądu" : "Question for appearance coach"}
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

          <p className="text-xs leading-relaxed text-faint">{blueprint.disclaimer}</p>
        </div>
      </Panel>
    </div>
  );
}
