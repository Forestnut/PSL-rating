import { Link } from "react-router";
import { ArrowLeft, Eye, EyeOff, Redo2, Ruler, ScanFace, Undo2 } from "lucide-react";
import type { Analysis } from "@facelab/domain/analysis/types";
import { VIEW_LABEL, type ViewType } from "@facelab/domain/landmarks/types";
import { Button, IconButton } from "@/components/ui/Button";
import { EDIT_TOOLS, TOOL_BY_ID, type ToolId } from "@/components/editor/tools";
import { useAnalysisStore } from "@/store/analysis";
import { toast } from "@/store/ui";
import { cn, formatRelative } from "@/lib/utils";

const VIEW_ORDER: ViewType[] = ["front", "side", "threeQuarter"];

interface EditorToolbarProps {
  analysis: Analysis;
  view: ViewType;
  tool: ToolId;
  canUndo: boolean;
  canRedo: boolean;
  showLabels: boolean;
  detecting: boolean;
  onView: (view: ViewType) => void;
  onSelectTool: (tool: ToolId) => void;
  onOpenMeasureTab: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleLabels: () => void;
  onDetect: () => void;
}

/** The row above the canvas: way back, view, tools, undo and redo, labels, detection and save. */
export const EditorToolbar = ({
  analysis,
  view,
  tool,
  canUndo,
  canRedo,
  showLabels,
  detecting,
  onView,
  onSelectTool,
  onOpenMeasureTab,
  onUndo,
  onRedo,
  onToggleLabels,
  onDetect,
}: EditorToolbarProps) => {
  const save = useAnalysisStore((s) => s.save);
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-line bg-panel/60 px-3 py-2">
      <Link
        to={`/analysis/${analysis.id}`}
        className="tap-link text-faint transition-colors hover:text-ink"
        aria-label="Back to overview"
      >
        <ArrowLeft className="h-4 w-4" />
      </Link>
      {/* Below `lg` the title takes what is left of the first row, whatever its text says, so the rows
        of controls break in the same places when "1 min ago" becomes "just now". Sized by its text,
        the block let the view buttons onto its row or pushed them off it (375 px), and the canvas
        under the toolbar moved by a row in the middle of a correction. A long name wraps here. */}
      <div className="mr-1 min-w-0 flex-1 basis-48 lg:flex-none lg:basis-auto" data-testid="editor-title">
        <div className="text-base font-medium leading-tight text-ink">Landmark editor</div>
        <div className="break-words text-xs text-faint">
          {analysis.name} · {formatRelative(analysis.updatedAt)}
        </div>
      </div>

      <div className="flex items-center gap-0.5 rounded-md border border-line bg-canvas/60 p-0.5">
        {VIEW_ORDER.map((v) => {
          const has = analysis.images.some((i) => i.role === v);
          return (
            <button
              key={v}
              onClick={() => onView(v)}
              className={cn(
                "rounded px-2 py-1 text-sm transition-colors",
                view === v ? "bg-raised text-ink" : has ? "text-muted hover:text-ink" : "text-faint",
              )}
              title={has ? VIEW_LABEL[v] : `No ${VIEW_LABEL[v].toLowerCase()} image`}
            >
              {VIEW_LABEL[v].split("-")[0]}
            </button>
          );
        })}
      </div>

      {/* Editing tools stay on the canvas; the eight measurement tools live in the Measurements
        panel, where their descriptions and pick order have room. One active tool is shown here so
        the current mode is never ambiguous. */}
      <div className="flex items-center gap-0.5 rounded-md border border-line bg-canvas/60 p-0.5">
        {EDIT_TOOLS.map((toolDef) => (
          <button
            key={toolDef.id}
            onClick={() => onSelectTool(toolDef.id)}
            title={`${toolDef.label}${toolDef.hotkey ? ` (${toolDef.hotkey})` : ""} — ${toolDef.hint}`}
            className={cn(
              "rounded px-1.5 py-1 text-xs transition-colors",
              tool === toolDef.id ? "bg-accent/15 text-accent" : "text-muted hover:text-ink",
            )}
          >
            {toolDef.short}
          </button>
        ))}
        <span className="mx-0.5 h-4 w-px bg-line" />
        <button
          onClick={onOpenMeasureTab}
          title="Measurement tools (1–8) — distance, angle, ratio, reference line, parallelism, perpendicularity, midpoint, symmetry"
          className={cn(
            "flex items-center gap-1 rounded px-1.5 py-1 text-xs transition-colors",
            TOOL_BY_ID[tool].group === "measure" ? "bg-accent/15 text-accent" : "text-muted hover:text-ink",
          )}
        >
          <Ruler className="h-3 w-3" />
          {TOOL_BY_ID[tool].group === "measure" ? TOOL_BY_ID[tool].short : "Measure"}
        </button>
      </div>

      <div className="ml-auto flex items-center gap-1">
        <IconButton label="Undo (⌘Z)" size="sm" onClick={onUndo} disabled={!canUndo}>
          <Undo2 className="h-3.5 w-3.5" />
        </IconButton>
        <IconButton label="Redo (⇧⌘Z)" size="sm" onClick={onRedo} disabled={!canRedo}>
          <Redo2 className="h-3.5 w-3.5" />
        </IconButton>
        <IconButton
          label={showLabels ? "Hide landmark labels" : "Show landmark labels"}
          size="sm"
          active={showLabels}
          onClick={onToggleLabels}
        >
          {showLabels ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
        </IconButton>
        <Button
          size="sm"
          variant="secondary"
          onClick={onDetect}
          loading={detecting}
          leadingIcon={!detecting ? <ScanFace className="h-3.5 w-3.5" /> : undefined}
        >
          Detect
        </Button>
        <Button
          size="sm"
          variant="primary"
          onClick={async () => {
            // `save()` reports what happened: an emptied queue is not proof of a write. Saying
            // "Saved" over a failed or refused write is how a person loses work believing it is safe.
            const outcome = await save();
            if (outcome.ok) toast.success("Saved", "Every change is in local storage.");
            else if (outcome.reason === "conflict")
              toast.warn(
                "Not saved yet",
                "Another tab changed this analysis. Choose which version to keep in the notice above.",
              );
            else
              toast.error(
                "Could not save",
                outcome.message ?? "Storage refused the write. Nothing was discarded — try again.",
              );
          }}
        >
          Save
        </Button>
      </div>
    </div>
  );
};
