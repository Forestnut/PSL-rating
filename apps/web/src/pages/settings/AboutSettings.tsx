import * as React from "react";
import { CheckCircle2 } from "lucide-react";
import { ENGINE_VERSION } from "@facelab/domain/analysis/types";
import { Panel } from "@/components/ui/Surfaces";

export function AboutSettings() {
  return (
    <div className="space-y-3">
      <Panel className="p-3">
        <div className="text-base text-ink">FaceLab</div>
        <div className="numeric text-xs text-faint">
          app 0.1.0 · engine {ENGINE_VERSION} · React / Vite / TypeScript
        </div>
        <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-muted">
          An experimental facial anthropometry workbench. Geometry is computed deterministically from landmarks; models
          only explain what the engine already produced. Reference bands are drawn from clinical anthropometry,
          published aesthetic literature and clearly-labelled heuristics — each metric declares which.
        </p>
        <div className="mt-2 grid grid-cols-1 gap-1 text-xs text-faint sm:grid-cols-2">
          <div className="flex items-center gap-1">
            <CheckCircle2 className="h-3 w-3 text-good" /> Deterministic measurements
          </div>
          <div className="flex items-center gap-1">
            <CheckCircle2 className="h-3 w-3 text-good" /> Local-first storage
          </div>
          <div className="flex items-center gap-1">
            <CheckCircle2 className="h-3 w-3 text-good" /> Provenance on every value
          </div>
          <div className="flex items-center gap-1">
            <CheckCircle2 className="h-3 w-3 text-good" /> No key in the browser
          </div>
          <div className="flex items-center gap-1">
            <CheckCircle2 className="h-3 w-3 text-good" /> Optional AI, never required
          </div>
          <div className="flex items-center gap-1">
            <CheckCircle2 className="h-3 w-3 text-good" /> Full export and deletion
          </div>
        </div>
      </Panel>
      <Panel className="p-3">
        <div className="micro-label mb-1">Not medical</div>
        <p className="text-xs leading-relaxed text-muted">
          FaceLab does not diagnose, does not assess health and does not rate human worth. It is a measurement and
          visualisation tool for aesthetic self-study. Scores express agreement with a declared model, nothing more.
        </p>
      </Panel>
    </div>
  );
}
