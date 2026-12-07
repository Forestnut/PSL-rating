import * as React from "react";
import { Link } from "react-router";
import { ChevronDown } from "lucide-react";
import { Page } from "@/components/layout/Page";
import { Callout } from "@/components/ui/Surfaces";
import { cn } from "@/lib/utils";
import { Catalogue } from "./library/Catalogue";
import { CustomMetrics } from "./library/CustomMetrics";
import { Prompts } from "./library/Prompts";
import { ReferenceLines } from "./library/ReferenceLines";

type Advanced = "custom" | "lines" | "prompts";

const ADVANCED: { id: Advanced; label: string; hint: string }[] = [
  { id: "custom", label: "Custom metrics", hint: "Write your own measurement from face points." },
  { id: "lines", label: "Reference lines", hint: "Construction lines you can add in the editor." },
  { id: "prompts", label: "Saved prompts", hint: "Reusable questions for FaceGPT." },
];

export default function LibraryPage() {
  const [open, setOpen] = React.useState<Advanced | null>(null);
  return (
    <Page>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Metric library</h1>
        <p className="mt-1 max-w-2xl text-[15px] leading-relaxed text-muted">
          Everything FaceLab measures on your face, in plain words. Tap a measurement to see what it means.
        </p>
      </div>

      <Catalogue />

      <section className="space-y-2">
        <Callout tone="neutral" title="Advanced">
          Most people never need this. Build your own measurements, browse reference lines and manage saved prompts.
        </Callout>
        {ADVANCED.map((item) => {
          const isOpen = open === item.id;
          return (
            <div key={item.id} className="rounded-lg border border-line bg-surface/50">
              <div className="flex items-center justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink">{item.label}</p>
                  <p className="text-xs text-faint">{item.hint}</p>
                </div>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-label={item.label}
                  onClick={() => setOpen(isOpen ? null : item.id)}
                  className="shrink-0 rounded-full border border-line p-1.5 text-muted hover:text-ink"
                >
                  <ChevronDown className={cn("h-4 w-4 transition-transform", isOpen && "rotate-180")} />
                </button>
              </div>
              {isOpen && (
                <div className="border-t border-line p-3">
                  {item.id === "custom" && <CustomMetrics />}
                  {item.id === "lines" && <ReferenceLines />}
                  {item.id === "prompts" && <Prompts />}
                </div>
              )}
            </div>
          );
        })}
      </section>

      <p className="text-xs leading-relaxed text-faint">
        Measurements are computed from your face points; a missing point is reported as missing, never guessed. Weight
        them in{" "}
        <Link to="/profiles" className="text-accent hover:underline">
          scoring profiles
        </Link>
        .
      </p>
    </Page>
  );
}
