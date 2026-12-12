import { FUNCTIONS } from "@facelab/domain/expression/functions";
import { LANDMARK_CATALOG } from "@facelab/domain/landmarks/catalog";
import { CopyButton } from "@/components/ui/CopyButton";
import { Panel, PanelHeader } from "@/components/ui/Surfaces";

export const CustomMetricsHelp = () => (
  <div className="space-y-3">
    <Panel>
      <PanelHeader
        title="Language reference"
        subtitle="Every function is fixed; nothing is evaluated as JavaScript."
        dense
      />
      <div className="max-h-[320px] overflow-y-auto p-2.5">
        {FUNCTIONS.map((fn) => (
          <div key={fn.name} className="border-b border-line/50 py-1 last:border-0">
            <div className="flex items-center gap-1.5">
              <code className="text-xs text-accent">
                {fn.name}({fn.args.join(", ")})
              </code>
              <span className="text-2xs text-faint">→ {fn.returns}</span>
            </div>
            <p className="text-2xs leading-snug text-faint">{fn.description}</p>
            <code className="text-2xs text-faint">{fn.example}</code>
          </div>
        ))}
      </div>
    </Panel>
    <Panel>
      <PanelHeader title="Landmark ids" subtitle={`${LANDMARK_CATALOG.length} canonical points`} dense />
      <div className="max-h-[280px] overflow-y-auto p-2.5">
        <div className="flex flex-wrap gap-1">
          {LANDMARK_CATALOG.map((landmark) => (
            <CopyButton
              key={landmark.id}
              value={landmark.id}
              label={`Copy ${landmark.id}`}
              title={landmark.description}
              className="numeric rounded border border-line px-1 py-0.5 text-2xs text-muted transition-colors hover:border-accent/40 hover:text-ink"
            >
              {landmark.id}
            </CopyButton>
          ))}
        </div>
      </div>
    </Panel>
  </div>
);
