import { Link } from "react-router";
import { motion } from "motion/react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { Camera, Crosshair, Gauge, ScanFace, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { pickLocale, useLocale } from "@/lib/i18n";

const STEPS = [
  {
    title: { en: "Quick face scan", pl: "Szybki skan twarzy" },
    body: {
      en: "Use the live guided camera ring or upload a clear front photo and optional side profile.",
      pl: "Użyj prowadzonego skanu na żywo lub wgraj wyraźne zdjęcie z przodu i opcjonalny profil.",
    },
    icon: Camera,
  },
  {
    title: { en: "Instant 3D geometry", pl: "Geometria 3D w sekundę" },
    body: {
      en: "Points are mapped locally in your browser. Fine-tune any point whenever you want.",
      pl: "Punkty wykrywane są lokalnie w przeglądarce. W każdej chwili możesz je precyzyjnie poprawić.",
    },
    icon: Crosshair,
  },
  {
    title: { en: "Clear score & plan", pl: "Wynik i konkretny plan" },
    body: {
      en: "Explore your 3D model, key proportions, and practical next steps ranked by real impact.",
      pl: "Obracaj model 3D, sprawdź proporcje i poznaj praktyczne kroki uszeregowane wg wpływu.",
    },
    icon: Gauge,
  },
];

/** First run: what the app does in three steps and one clear action. */
export const Onboarding = ({ onDismiss }: { onDismiss?: () => void }) => {
  const reduced = useReducedMotion();
  const locale = useLocale();
  const L = <T,>(copy: { en: T; pl: T }): T => pickLocale(locale, copy);

  return (
    <div className="mx-auto flex max-w-3xl flex-col items-center gap-10 pt-6 text-center lg:pt-12">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
          {L({ en: "Your face in 3D, made clear.", pl: "Twoja twarz w 3D, jasno i konkretnie." })}
        </h1>
        <p className="mx-auto mt-3 max-w-xl text-md leading-relaxed text-muted">
          {L({
            en: "Private geometry analysis and realistic glow-up guidance — everything runs right in your browser.",
            pl: "Prywatna analiza proporcji i realny plan zmian — wszystko działa lokalnie w Twojej przeglądarce.",
          })}
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          <Link to="/new">
            <Button variant="primary" size="lg" leadingIcon={<ScanFace className="h-4 w-4" />}>
              {L({ en: "Start your first scan", pl: "Rozpocznij pierwszy skan" })}
            </Button>
          </Link>
          <Link to="/guides">
            <Button variant="outline" size="lg">
              {L({ en: "Explore guides", pl: "Zobacz poradniki" })}
            </Button>
          </Link>
        </div>
      </div>

      <ol className="grid w-full grid-cols-1 gap-3 text-left md:grid-cols-3">
        {STEPS.map((step, index) => (
          <motion.li
            key={step.title.en}
            initial={reduced ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.08 * index, type: "spring", stiffness: 160, damping: 22 }}
          >
            <div className="panel h-full p-5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-raised text-accent">
                <step.icon className="h-4.5 w-4.5" strokeWidth={1.8} aria-hidden />
              </div>
              <h2 className="mt-4 text-md font-semibold text-ink">
                <span className="sr-only">{L({ en: `Step ${index + 1}: `, pl: `Krok ${index + 1}: ` })}</span>
                {L(step.title)}
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{L(step.body)}</p>
            </div>
          </motion.li>
        ))}
      </ol>

      <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm text-muted">
        <span className="flex items-center gap-1.5">
          <ShieldCheck className="h-4 w-4 text-good" aria-hidden />
          {L({
            en: "Photos stay on this device unless you opt into cloud sync.",
            pl: "Zdjęcia zostają na tym urządzeniu bez zgody na chmurę.",
          })}
        </span>
        <Link to="/history" className="tap-link text-accent hover:underline">
          {L({ en: "Open history", pl: "Otwórz historię" })}
        </Link>
        {onDismiss && (
          <button type="button" onClick={onDismiss} className="tap-link underline underline-offset-2 hover:text-ink">
            {L({ en: "Hide this guide", pl: "Ukryj przewodnik" })}
          </button>
        )}
      </div>
    </div>
  );
};
