import * as React from "react";
import { Link } from "react-router";
import { motion } from "motion/react";
import { Camera, Crosshair, Gauge, HardDrive, Lock, Sparkles } from "lucide-react";
import { BrandMark } from "@/components/layout/BrandMark";
import { Glass } from "@/components/ui/Glass";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { cn } from "@/lib/utils";

/** The page for someone who has not used FaceLab yet: what it does, shown on an illustrated face. */

type Probe = {
  id: string;
  label: string;
  value: string;
  note: string;
  /** SVG drawn over the face when the probe is selected. */
  overlay: React.ReactNode;
};

const stroke = { stroke: "rgb(var(--accent))", strokeWidth: 2, fill: "none", strokeLinecap: "round" as const };

const PROBES: Probe[] = [
  {
    id: "thirds",
    label: "Facial thirds",
    value: "32 / 31 / 37 %",
    note: "Hairline to brow, brow to nose, nose to chin.",
    overlay: (
      <>
        {[96, 188, 282, 408].map((y) => (
          <line key={y} x1="70" x2="330" y1={y} y2={y} {...stroke} strokeDasharray="5 5" />
        ))}
      </>
    ),
  },
  {
    id: "eyes",
    label: "Eye spacing",
    value: "0.98 × eye width",
    note: "The gap between the eyes against the width of one eye.",
    overlay: (
      <>
        <line x1="108" x2="176" y1="206" y2="206" {...stroke} />
        <line x1="176" x2="224" y1="206" y2="206" {...stroke} strokeWidth={3} />
        <line x1="224" x2="292" y1="206" y2="206" {...stroke} />
        {[108, 176, 224, 292].map((x) => (
          <circle key={x} cx={x} cy="206" r="4" fill="rgb(var(--accent))" />
        ))}
      </>
    ),
  },
  {
    id: "jaw",
    label: "Jaw angle",
    value: "126°",
    note: "The angle where the jaw turns from the ear towards the chin.",
    overlay: (
      <>
        <polyline points="92,300 168,396 200,420 232,396 308,300" {...stroke} strokeWidth={3} />
        {[
          [92, 300],
          [200, 420],
          [308, 300],
        ].map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r="4.5" fill="rgb(var(--accent))" />
        ))}
      </>
    ),
  },
];

const IllustratedFace = ({ probe, reduced }: { probe: Probe; reduced: boolean }) => (
  <svg
    viewBox="0 0 400 500"
    className="h-full w-full"
    role="img"
    aria-label="Illustrated example face with measurement lines"
  >
    <defs>
      <linearGradient id="wl-bg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#dfe3ea" />
        <stop offset="1" stopColor="#b4bbc7" />
      </linearGradient>
      <radialGradient id="wl-skin" cx="50%" cy="48%" r="60%">
        <stop offset="0" stopColor="#e6c0a2" />
        <stop offset="1" stopColor="#cfa183" />
      </radialGradient>
    </defs>
    <rect width="400" height="500" fill="url(#wl-bg)" />
    <ellipse cx="200" cy="520" rx="190" ry="100" fill="#3a4250" />
    <rect x="168" y="380" width="64" height="90" fill="#c79a7b" />
    <ellipse cx="200" cy="165" rx="102" ry="108" fill="#2a2220" />
    <path
      d="M114 190C111 280 131 350 165 382C188 400 212 400 235 382C269 350 289 280 286 190C280 115 120 115 114 190Z"
      fill="url(#wl-skin)"
    />
    {[-1, 1].map((s) => (
      <g key={s}>
        <path
          d={`M${200 + s * 18} 199Q${200 + s * 50} 186 ${200 + s * 75} 196`}
          stroke="#2a2220"
          strokeWidth="6"
          fill="none"
          strokeLinecap="round"
        />
        <ellipse cx={200 + s * 41} cy="216" rx="23" ry="8.5" fill="#fbfaf8" />
        <circle cx={200 + s * 40} cy="216" r="7.5" fill="#4a3a2c" />
        <circle cx={200 + s * 40} cy="216" r="3.5" fill="#111" />
      </g>
    ))}
    <path d="M196 225Q189 270 181 280M204 225Q211 270 219 280" stroke="#b07f63" strokeWidth="2.5" fill="none" />
    <path d="M182 283Q200 293 218 283" stroke="#b07f63" strokeWidth="2.5" fill="none" />
    <path d="M170 316Q200 303 230 316Q200 334 170 316Z" fill="#b5685f" />
    <motion.g
      key={probe.id}
      initial={reduced ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.35 }}
    >
      {probe.overlay}
    </motion.g>
  </svg>
);

const STEPS = [
  {
    icon: Camera,
    title: "Add photos",
    text: "A straight-on photo and, if you like, a profile. A quick check says whether they are good enough.",
  },
  {
    icon: Crosshair,
    title: "Check the landmarks",
    text: "Points are found in your browser. Drag any that sit in the wrong place.",
  },
  {
    icon: Gauge,
    title: "Read your results",
    text: "Every measurement on your face, ranked by what needs attention first.",
  },
];

const PRIVACY = [
  {
    icon: HardDrive,
    title: "Stays on this device",
    text: "Photos and measurements are stored in your browser, not on a server.",
  },
  { icon: Lock, title: "No account needed", text: "Open it and start. Accounts are optional and come later." },
  { icon: Sparkles, title: "AI is optional", text: "Everything works without it, and it never invents a measurement." },
];

export default function WelcomePage() {
  const reduced = useReducedMotion();
  const [probeId, setProbeId] = React.useState(PROBES[0]!.id);
  const probe = PROBES.find((item) => item.id === probeId) ?? PROBES[0]!;

  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-[1120px] items-center justify-between px-4 pt-5 lg:px-6">
        <div className="flex items-center gap-2">
          <BrandMark className="h-6 w-6" />
          <span className="text-sm font-semibold tracking-[0.18em] text-ink">FACELAB</span>
        </div>
        <Link to="/">
          <Glass pill interactive className="px-4 py-2 text-sm font-medium text-ink">
            Open FaceLab
          </Glass>
        </Link>
      </header>

      <main className="mx-auto max-w-[1120px] space-y-24 px-4 pb-24 pt-14 lg:px-6 lg:pt-20">
        <section className="grid items-center gap-10 lg:grid-cols-[1.05fr_0.95fr]">
          <div>
            <h1 className="text-[40px] font-semibold leading-[1.08] tracking-tight text-ink sm:text-5xl">
              Measure your face with real geometry.
            </h1>
            <p className="mt-5 max-w-lg text-lg leading-relaxed text-muted">
              Place landmarks, see every ratio and angle, and understand what each number means. No guessing, and AI is
              never needed.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link
                to="/new"
                className="inline-flex h-11 items-center rounded-full bg-ink px-6 text-sm font-medium text-canvas transition-transform hover:-translate-y-0.5"
              >
                Start your first analysis
              </Link>
              <a href="#how" className="px-3 text-sm font-medium text-muted hover:text-ink">
                How it works
              </a>
            </div>
          </div>

          <Glass className="p-4 sm:p-5" aria-label="Interactive example">
            <div className="grid grid-cols-[1fr_auto] gap-4">
              <div className="aspect-[4/5] overflow-hidden rounded-xl border border-line/60">
                <IllustratedFace probe={probe} reduced={reduced} />
              </div>
              <div className="flex w-[7.5rem] flex-col justify-between sm:w-36">
                <div>
                  <div className="text-xs text-faint">Example score</div>
                  <div className="numeric text-4xl font-semibold text-ink">
                    <AnimatedNumber value={7.8} decimals={1} />
                  </div>
                  <div className="text-xs text-muted">PSL scale, illustrative</div>
                </div>
                <div className="space-y-1.5" role="tablist" aria-label="Measurements">
                  {PROBES.map((item) => (
                    <button
                      key={item.id}
                      role="tab"
                      aria-selected={item.id === probe.id}
                      onClick={() => setProbeId(item.id)}
                      className={cn(
                        "w-full rounded-full px-3 py-1.5 text-left text-xs transition-colors",
                        item.id === probe.id ? "bg-ink text-canvas" : "bg-panel/60 text-muted hover:text-ink",
                      )}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="mt-4" aria-live="polite">
              <div className="numeric text-lg font-medium text-ink">{probe.value}</div>
              <p className="text-sm text-muted">{probe.note}</p>
            </div>
          </Glass>
        </section>

        <section id="how" className="scroll-mt-8">
          <h2 className="text-2xl font-semibold tracking-tight text-ink">How it works</h2>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            {STEPS.map((step, index) => (
              <motion.div
                key={step.title}
                initial={reduced ? false : { opacity: 0, y: 14 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-60px" }}
                transition={{ type: "spring", stiffness: 220, damping: 26, delay: index * 0.08 }}
              >
                <Glass className="h-full p-5">
                  <step.icon className="h-5 w-5 text-accent" aria-hidden />
                  <h3 className="mt-4 text-md font-medium text-ink">{step.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted">{step.text}</p>
                </Glass>
              </motion.div>
            ))}
          </div>
        </section>

        <section>
          <h2 className="text-2xl font-semibold tracking-tight text-ink">Private by default</h2>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            {PRIVACY.map((item) => (
              <div key={item.title} className="flex gap-3">
                <item.icon className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden />
                <div>
                  <h3 className="text-md font-medium text-ink">{item.title}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-muted">{item.text}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="text-center">
          <h2 className="text-3xl font-semibold tracking-tight text-ink">Ready when you are.</h2>
          <p className="mx-auto mt-3 max-w-md text-muted">
            It takes about two minutes. The numbers are an experimental aesthetic assessment, not a medical opinion.
          </p>
          <Link
            to="/new"
            className="mt-6 inline-flex h-11 items-center rounded-full bg-ink px-6 text-sm font-medium text-canvas transition-transform hover:-translate-y-0.5"
          >
            Start your first analysis
          </Link>
        </section>
      </main>
    </div>
  );
}
