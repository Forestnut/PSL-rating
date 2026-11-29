"use client";

import Link from "next/link";
import { ArrowRight, Camera, Crosshair, ListChecks, ScanLine, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Indicators";
import { Panel } from "@/components/ui/Surfaces";

const STEPS = [
  {
    title: "Add your photographs",
    body: "One straight-on front view and one true profile. The quality panel checks sharpness, exposure, head rotation and landmark coverage before you rely on any number.",
    icon: Camera,
  },
  {
    title: "Place and correct landmarks",
    body: "MediaPipe detects 45 of the 51 catalogue landmarks in the browser; the remaining six are placed by hand. Every point is draggable, and any point you disagree with can be replaced.",
    icon: Crosshair,
  },
  {
    title: "Read the geometry",
    body: "91 metrics are computed from the landmarks with plain trigonometry — thirds, fifths, canthal tilt, gonial angle, E-line. No model guesses a measurement.",
    icon: ScanLine,
  },
  {
    title: "Score, interpret, track",
    body: "Pick a scoring profile, override anything you disagree with, then snapshot the analysis to compare it later without history being rewritten.",
    icon: ListChecks,
  },
];

export const Onboarding = ({ onDismiss }: { onDismiss?: () => void }) => (
  <div className="mx-auto flex max-w-5xl flex-col gap-6">
    <div>
      <Badge tone="accent">Start here</Badge>
      <h1 className="mt-3 text-2xl font-medium tracking-tight text-ink">A measurement workbench for your face</h1>
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
        FaceLab separates what can be measured from what can only be judged. Landmarks produce deterministic geometry;
        scoring profiles decide what those numbers mean; AI, when you enable it, only interprets — it never invents a
        measurement.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Link href="/new">
          <Button variant="primary" size="lg" leadingIcon={<Camera className="h-4 w-4" />}>
            Create your first analysis
          </Button>
        </Link>
        <Link href="/library">
          <Button variant="outline" size="lg">
            Browse the metric catalogue
          </Button>
        </Link>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-faint">
        <span className="flex items-center gap-1.5">
          <ShieldCheck className="h-3 w-3 text-good" />
          Photos are stored in this browser only. Nothing is uploaded unless you explicitly send it to a provider.
        </span>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            className="tap-link rounded text-faint underline decoration-line underline-offset-2 transition-colors hover:text-muted hover:decoration-faint"
          >
            Hide this page
          </button>
        )}
      </div>
    </div>

    <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
      {STEPS.map((step, index) => (
        <Panel key={step.title} className="flex flex-col gap-2 p-4">
          <div className="flex items-center justify-between">
            <step.icon className="h-4 w-4 text-accent" strokeWidth={1.6} />
            <span className="numeric text-[10px] text-faint">0{index + 1}</span>
          </div>
          <div className="text-[13px] font-medium text-ink">{step.title}</div>
          <p className="text-[11px] leading-relaxed text-muted">{step.body}</p>
        </Panel>
      ))}
    </div>

    <Panel className="grid grid-cols-1 gap-4 p-4 md:grid-cols-3">
      <div>
        <div className="micro-label mb-1">Deterministic by design</div>
        <p className="text-[11.5px] leading-relaxed text-muted">
          Every ratio, angle and score is computed from landmark coordinates with unit-tested functions. The same inputs
          always produce the same output, and every metric shows its formula and source points.
        </p>
      </div>
      <div>
        <div className="micro-label mb-1">Honest uncertainty</div>
        <p className="text-[11.5px] leading-relaxed text-muted">
          Camera rotation, focal length and landmark confidence are quantified. Metrics that cannot be trusted are flagged
          or left empty instead of being filled with a plausible-looking guess.
        </p>
      </div>
      <div>
        <div className="micro-label mb-1">Yours to configure</div>
        <p className="text-[11.5px] leading-relaxed text-muted">
          Reference ranges, weights, region models and scales are data, not code. Clone the PSL model, reweight it, or
          build a profile that ignores everything you consider noise.
        </p>
      </div>
    </Panel>

    <div className="flex items-center justify-between rounded-lg border border-line bg-panel/60 px-4 py-3">
      <div className="text-[12px] text-muted">
        Already have analyses? They are listed on this dashboard, with the newest first.
      </div>
      <Link href="/history" className="inline-flex items-center gap-1 text-[12px] text-accent hover:underline">
        Open history <ArrowRight className="h-3 w-3" />
      </Link>
    </div>
  </div>
);
