"use client";

import * as React from "react";
import { Eye, EyeOff, Ruler, Trash2, X } from "lucide-react";
import { MEASURE_TOOLS, TOOL_BY_ID, type ToolId } from "./tools";
import {
  MEASUREMENT_KIND_LABEL,
  REFERENCE_LINE_PRESETS,
  type MeasurementResult,
} from "@facelab/domain/analysis/measurements";
import type { Measurement } from "@facelab/domain/analysis/types";
import type { ViewType } from "@facelab/domain/landmarks/types";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/Indicators";
import { IconButton } from "@/components/ui/Button";
import { Divider } from "@/components/ui/Surfaces";

export const MeasurementPanel = ({
  view,
  tool,
  onToolSelect,
  pending,
  pendingLabels,
  onCancelPending,
  results,
  onRemove,
  onAddPreset,
  existingSignatures,
  focusedId,
  onFocus,
  onToggleVisible,
}: {
  view: ViewType;
  tool: ToolId;
  onToolSelect: (tool: ToolId) => void;
  pending: readonly string[];
  pendingLabels: readonly string[];
  onCancelPending: () => void;
  results: readonly MeasurementResult[];
  onRemove: (id: string) => void;
  onAddPreset: (presetId: string) => void;
  existingSignatures: Set<string>;
  /** Isolated measurement id, or null when all constructions are shown. */
  focusedId: string | null;
  onFocus: (id: string | null) => void;
  onToggleVisible: (measurement: Measurement) => void;
}) => {
  const activeTool = TOOL_BY_ID[tool];
  const presets = REFERENCE_LINE_PRESETS.filter((preset) => preset.view === view || preset.view === "front");

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="border-b border-line p-2.5">
        <div className="micro-label mb-1.5">Measurement tools</div>
        <div className="grid grid-cols-2 gap-1">
          {MEASURE_TOOLS.map((measureTool) => (
            <button
              key={measureTool.id}
              onClick={() => onToolSelect(measureTool.id)}
              title={measureTool.hint}
              data-measure-tool={measureTool.id}
              aria-pressed={tool === measureTool.id}
              className={cn(
                "flex items-center justify-between rounded border px-2 py-1 text-left text-sm transition-colors",
                tool === measureTool.id
                  ? "border-accent/50 bg-accent/10 text-ink"
                  : "border-line text-muted hover:border-faint/50 hover:text-ink",
              )}
            >
              <span>{measureTool.short}</span>
              <span className="numeric text-2xs text-faint">{measureTool.picks}</span>
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs leading-snug text-faint">{activeTool.hint}</p>
      </div>

      {pending.length > 0 && (
        <div className="border-b border-line bg-accent/[0.05] p-2.5">
          <div className="flex items-center justify-between">
            <span className="micro-label text-accent">Picking — {activeTool.short}</span>
            <IconButton label="Cancel measurement" size="xs" onClick={onCancelPending}>
              <X className="h-3 w-3" />
            </IconButton>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {pendingLabels.map((label, index) => (
              <Badge key={`${label}-${index}`} tone="accent">
                {label}
              </Badge>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-faint">
            {pending.length} / {activeTool.picks} landmarks selected
          </p>
        </div>
      )}

      <div className="border-b border-line p-2.5">
        <div className="micro-label mb-1.5">Reference lines</div>
        <div className="flex flex-wrap gap-1">
          {presets.map((preset) => {
            const exists = existingSignatures.has(preset.id);
            return (
              <button
                key={preset.id}
                onClick={() => onAddPreset(preset.id)}
                disabled={exists}
                title={preset.description}
                className={cn(
                  "rounded border px-1.5 py-0.5 text-xs transition-colors",
                  exists
                    ? "border-good/30 bg-good/10 text-good/80"
                    : "border-line text-muted hover:border-faint/60 hover:text-ink",
                )}
              >
                {exists ? "✓ " : "+ "}
                {preset.name}
              </button>
            );
          })}
        </div>
      </div>

      <div className="min-h-0 flex-1">
        <div className="flex items-center justify-between px-2.5 py-1.5">
          <span className="micro-label">Measurements</span>
          <span className="numeric text-2xs text-faint">{focusedId ? "1 isolated" : results.length}</span>
        </div>
        {results.length === 0 ? (
          <div className="px-3 pb-6 pt-2 text-center text-sm leading-relaxed text-faint">
            No measurements on this view. Pick a tool above, then click the landmarks on the image.
          </div>
        ) : (
          <div className="divide-y divide-line/60">
            {results.map((result) => {
              const id = result.measurement.id;
              const focused = focusedId === id;
              const hidden = !result.measurement.visible;
              return (
                <div
                  key={id}
                  role="button"
                  tabIndex={0}
                  aria-pressed={focused}
                  data-testid="measurement-row"
                  data-measurement-id={id}
                  onClick={() => onFocus(focused ? null : id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onFocus(focused ? null : id);
                    }
                  }}
                  className={cn(
                    "group flex cursor-pointer items-start gap-2 px-2.5 py-1.5 transition-colors",
                    focused ? "bg-accent/[0.07]" : "hover:bg-raised/30",
                    hidden && "opacity-60",
                  )}
                >
                  <Ruler className={cn("mt-0.5 h-3 w-3 shrink-0", focused ? "text-accent" : "text-faint")} />
                  <div className="min-w-0 flex-1">
                    {/* One line beside the canvas (`lg`); the whole name where the panel is as wide as a phone. */}
                    <div className="flex flex-wrap items-center gap-x-1.5 lg:flex-nowrap">
                      <span className="min-w-0 break-words text-sm text-ink lg:truncate" data-part="name">
                        {result.measurement.name}
                      </span>
                      <span className="rounded border border-line px-1 text-3xs uppercase tracking-wide text-faint">
                        {MEASUREMENT_KIND_LABEL[result.measurement.kind]}
                      </span>
                    </div>
                    <div
                      className={cn(
                        "numeric text-sm",
                        hidden ? "text-faint" : focused ? "text-accent" : "text-accent/90",
                      )}
                    >
                      {result.formatted}
                    </div>
                    {result.details && result.details.length > 0 && (
                      <div className="mt-0.5 space-y-0 text-2xs text-faint">
                        {result.details.slice(0, 2).map((detail) => (
                          <div key={detail}>{detail}</div>
                        ))}
                      </div>
                    )}
                    {result.error && <div className="text-2xs text-warn">{result.error}</div>}
                  </div>
                  <IconButton
                    label={hidden ? "Show measurement on image" : "Hide measurement on image"}
                    size="xs"
                    variant="ghost"
                    // Shown at rest on a touch screen: nothing hovers there, and a button nobody sees still took the tap.
                    className={
                      hidden
                        ? ""
                        : "opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 coarse:opacity-100"
                    }
                    onClick={(event) => {
                      event.stopPropagation();
                      onToggleVisible(result.measurement);
                    }}
                  >
                    {hidden ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                  </IconButton>
                  <IconButton
                    label="Delete measurement"
                    size="xs"
                    variant="ghost"
                    className="opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 coarse:opacity-100"
                    onClick={(event) => {
                      event.stopPropagation();
                      onRemove(id);
                    }}
                  >
                    <Trash2 className="h-3 w-3" />
                  </IconButton>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <Divider />
      <p className="px-2.5 py-2 text-2xs leading-relaxed text-faint">
        Measurements recompute automatically whenever a landmark moves. Distances are in image pixels; ratios and angles
        are scale-free.
      </p>
    </div>
  );
};

export const measurementSignature = (measurement: Measurement): string => {
  if (measurement.referenceRole) return measurement.referenceRole;
  return `${measurement.kind}:${[...measurement.landmarkIds, ...(measurement.secondaryIds ?? [])].join(",")}`;
};
