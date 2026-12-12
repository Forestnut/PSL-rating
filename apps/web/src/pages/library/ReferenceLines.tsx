import { REFERENCE_LINE_PRESETS } from "@facelab/domain/analysis/measurements";
import { Badge } from "@/components/ui/Indicators";
import { Panel, PanelHeader } from "@/components/ui/Surfaces";

export const ReferenceLines = () => (
  <Panel>
    <PanelHeader
      title="Reference line presets"
      subtitle="Canonical construction lines. Add them from the editor's Measure panel; they recompute with the landmarks."
    />
    <div className="divide-y divide-line/60">
      {REFERENCE_LINE_PRESETS.map((preset) => (
        <div key={preset.id} className="flex items-start gap-2 px-3 py-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-sm text-ink">{preset.name}</span>
              <Badge tone="neutral">{preset.view}</Badge>
              <Badge tone="neutral">{preset.kind}</Badge>
            </div>
            <p className="text-xs leading-snug text-faint">{preset.description}</p>
            <div className="mt-0.5 flex flex-wrap gap-1">
              {preset.landmarkIds.map((id) => (
                <span key={id} className="numeric rounded border border-line px-1 text-2xs text-faint">
                  {id}
                </span>
              ))}
            </div>
          </div>
        </div>
      ))}
    </div>
  </Panel>
);
