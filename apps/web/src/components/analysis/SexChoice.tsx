import { pickLocale, useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export type Sex = "male" | "female";

const OPTIONS: { value: Sex; en: string; pl: string }[] = [
  { value: "female", en: "Woman", pl: "Kobieta" },
  { value: "male", en: "Man", pl: "Mężczyzna" },
];

/**
 * "Which describes this person?" as two large buttons. Nothing is chosen for the person: a value that
 * comes from an earlier choice is shown as a suggestion (`suggested`) until it is pressed.
 */
export const SexChoice = ({
  value,
  onChange,
  suggested,
  onSkip,
  skipped,
  className,
}: {
  value: Sex | null;
  onChange: (value: Sex) => void;
  /** Last choice, highlighted lightly so it is one tap to confirm. */
  suggested?: Sex | null;
  /** Offer "Prefer not to say" (scores dimorphism neutrally). */
  onSkip?: () => void;
  skipped?: boolean;
  className?: string;
}) => {
  const locale = useLocale();
  const L = (en: string, pl: string) => pickLocale(locale, { en, pl });

  return (
    <div className={cn("space-y-2", className)}>
      <div id="sex-choice-label" className="text-sm font-medium text-ink">
        {L("Which describes this person?", "Jakie normy referencyjne zastosować?")}
      </div>
      <div role="radiogroup" aria-labelledby="sex-choice-label" className="grid grid-cols-2 gap-2">
        {OPTIONS.map((option) => {
          const checked = value === option.value;
          const hint = !checked && value === null && !skipped && suggested === option.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={checked}
              data-testid={`sex-${option.value}`}
              onClick={() => onChange(option.value)}
              className={cn(
                "min-h-[44px] rounded-xl border px-4 text-[15px] font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50",
                checked
                  ? "border-accent bg-accent/10 text-ink"
                  : hint
                    ? "border-accent/50 bg-panel text-ink"
                    : "border-line bg-panel text-muted hover:border-faint/60 hover:text-ink",
              )}
            >
              {L(option.en, option.pl)}
              {hint && <span className="ml-1.5 text-xs font-normal text-faint">{L("(last time)", "(ostatnio)")}</span>}
            </button>
          );
        })}
      </div>
      {onSkip && (
        <button
          type="button"
          onClick={onSkip}
          aria-pressed={skipped}
          className={cn(
            "text-sm underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50",
            skipped ? "text-ink" : "text-muted",
          )}
        >
          {L("Prefer not to say", "Wolę nie podawać")}
        </button>
      )}
      <p className="text-[13px] leading-relaxed text-faint">
        {L(
          "Only used to compare with the right reference ranges. It is never guessed from the photo.",
          "Używane wyłącznie do wyboru odpowiednich zakresów referencyjnych. Nigdy nie jest zgadywane ze zdjęcia.",
        )}
      </p>
    </div>
  );
};
