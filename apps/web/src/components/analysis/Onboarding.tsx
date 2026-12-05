import { Link } from "react-router";
import { motion } from "motion/react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { Camera, Crosshair, Gauge, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Glass } from "@/components/ui/Glass";

const STEPS = [
  {
    title: "Add photos",
    body: "A straight-on front view and a true profile. A quick quality check tells you if they are good enough.",
    icon: Camera,
  },
  {
    title: "Check the landmarks",
    body: "Points are found in your browser. Drag any that sit in the wrong place.",
    icon: Crosshair,
  },
  {
    title: "Read your results",
    body: "See every measurement on your face, ranked by what needs attention first.",
    icon: Gauge,
  },
];

/** First run: what the app does in three steps and one button. The detail lives in Results. */
export const Onboarding = ({ onDismiss }: { onDismiss?: () => void }) => {
  const reduced = useReducedMotion();
  return (
    <div className="mx-auto flex max-w-3xl flex-col items-center gap-10 pt-6 text-center lg:pt-12">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight text-ink sm:text-4xl">Measure your face, step by step</h1>
        <p className="mx-auto mt-3 max-w-xl text-[17px] leading-relaxed text-muted">
          Landmarks give exact geometry. A scoring profile decides what the numbers mean. AI is optional and never
          invents a measurement.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
          <Link to="/new">
            <Button variant="primary" size="lg" leadingIcon={<Camera className="h-4 w-4" />}>
              Create your first analysis
            </Button>
          </Link>
          <Link to="/library">
            <Button variant="ghost" size="lg">
              Browse the metric catalogue
            </Button>
          </Link>
        </div>
      </div>

      <ol className="grid w-full grid-cols-1 gap-3 text-left md:grid-cols-3">
        {STEPS.map((step, index) => (
          <motion.li
            key={step.title}
            initial={reduced ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.08 * index, type: "spring", stiffness: 160, damping: 22 }}
          >
            <Glass className="h-full p-5">
              <step.icon className="h-5 w-5 text-accent" strokeWidth={1.7} aria-hidden />
              <h2 className="mt-3 text-[16px] font-semibold text-ink">
                <span className="sr-only">Step {index + 1}: </span>
                {step.title}
              </h2>
              <p className="mt-1 text-[14px] leading-relaxed text-muted">{step.body}</p>
            </Glass>
          </motion.li>
        ))}
      </ol>

      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-[14px] text-muted">
        <span className="flex items-center gap-1.5">
          <ShieldCheck className="h-4 w-4 text-good" aria-hidden />
          Photos stay on this device unless you send them to a provider.
        </span>
        <Link to="/history" className="tap-link text-accent hover:underline">
          Already have analyses? Open history
        </Link>
        {onDismiss && (
          <button type="button" onClick={onDismiss} className="tap-link underline underline-offset-2 hover:text-ink">
            Hide this page
          </button>
        )}
      </div>
    </div>
  );
};
