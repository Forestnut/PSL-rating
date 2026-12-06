import * as React from "react";
import { Crosshair, Eye, EyeOff, MapPin, MapPinOff, Trash2 } from "lucide-react";
import {
  LANDMARK_CATALOG,
  LANDMARK_GROUPS,
  CORE_LANDMARKS_BY_VIEW,
  isCorePlaced,
} from "@facelab/domain/landmarks/catalog";
import { isRemoved } from "@facelab/domain/landmarks/removal";
import {
  GROUP_LABEL,
  type LandmarkGroup,
  type LandmarkPoint,
  type LandmarkSet,
  type ViewType,
} from "@facelab/domain/landmarks/types";
import { cn } from "@/lib/utils";
import { Badge, ConfidenceBar } from "@/components/ui/Indicators";
import { IconButton } from "@/components/ui/Button";
import { SearchInput } from "@/components/ui/Controls";

export const LandmarkPanel = ({
  set,
  view,
  selectedId,
  onSelect,
  onDelete,
  onRestore,
  onPlace,
  onAllowDetection,
  hiddenGroups,
  onToggleGroup,
  onNudge,
  onFocus,
  affectedMetrics,
}: {
  set: LandmarkSet | null;
  view: ViewType;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onDelete: (id: string) => void;
  /** Puts a landmark a person removed back exactly as it was. */
  onRestore?: (id: string) => void;
  /** Starts placing this one landmark by hand: the next click on the photograph is its position. */
  onPlace?: (id: string) => void;
  /** Ends a removal without putting anything back: the next Detect may fill the landmark. */
  onAllowDetection?: (id: string) => void;
  hiddenGroups: Set<LandmarkGroup>;
  onToggleGroup: (group: LandmarkGroup) => void;
  onNudge: (dx: number, dy: number) => void;
  /** Centres the canvas on this landmark (precision work at high zoom). */
  onFocus?: (id: string) => void;
  affectedMetrics: Record<string, string[]>;
}) => {
  const [query, setQuery] = React.useState("");
  const [onlyPlaced, setOnlyPlaced] = React.useState(false);

  const available = React.useMemo(() => LANDMARK_CATALOG.filter((l) => l.views.includes(view)), [view]);
  const core = CORE_LANDMARKS_BY_VIEW[view];
  const placed = set ? Object.keys(set.points) : [];
  const placedCore = core.filter((id) => isCorePlaced(view, set?.points ?? {}, id));
  const selected = selectedId ? (set?.points[selectedId] as LandmarkPoint | undefined) : undefined;
  const selectedDef = selectedId ? LANDMARK_CATALOG.find((l) => l.id === selectedId) : undefined;
  const selectedCustom = selectedId ? set?.customDefs.find((c) => c.id === selectedId) : undefined;
  const selectedRemoval = selectedId && !selected ? set?.removed?.[selectedId] : undefined;

  const filtered = available.filter((def) => {
    const has = !!set?.points[def.id];
    if (onlyPlaced && !has) return false;
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return def.name.toLowerCase().includes(q) || def.id.toLowerCase().includes(q) || def.abbr.toLowerCase().includes(q);
  });

  const grouped = React.useMemo(() => {
    const map = new Map<LandmarkGroup, typeof filtered>();
    for (const def of filtered) {
      const list = map.get(def.group) ?? [];
      list.push(def);
      map.set(def.group, list);
    }
    return LANDMARK_GROUPS.filter((g) => map.has(g)).map((g) => ({ group: g, items: map.get(g)! }));
  }, [filtered]);

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-line p-2.5">
        <div
          className="mb-2 flex items-center justify-between text-xs"
          data-testid="core-completeness"
          data-placed={placedCore.length}
          data-total={core.length}
        >
          <span className="text-faint">Core completeness</span>
          <span className="numeric text-muted">
            {placedCore.length}/{core.length}
          </span>
        </div>
        <ConfidenceBar value={core.length ? placedCore.length / core.length : 0} />
        <div className="mt-2 flex gap-2">
          <SearchInput value={query} onChange={setQuery} placeholder="Find landmark…" className="flex-1" />
          <IconButton
            label={onlyPlaced ? "Show all landmarks" : "Show only placed landmarks"}
            size="sm"
            variant={onlyPlaced ? "secondary" : "ghost"}
            active={onlyPlaced}
            onClick={() => setOnlyPlaced((v) => !v)}
          >
            {onlyPlaced ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          </IconButton>
        </div>
      </div>

      {selected && selectedId && (
        <div
          className="border-b border-line bg-canvas/40 p-2.5"
          data-testid="selected-landmark"
          data-landmark-id={selectedId}
          data-source={selected.source}
          data-confidence={selected.confidence}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-base text-ink">{selectedDef?.name ?? selectedCustom?.name ?? selectedId}</div>
              <div className="numeric text-xs text-faint">{selectedId}</div>
            </div>
            <div className="flex items-center gap-1">
              {onFocus && (
                <IconButton
                  label="Centre the canvas on this landmark (F)"
                  size="xs"
                  variant="ghost"
                  onClick={() => onFocus(selectedId)}
                >
                  <Crosshair className="h-3 w-3" />
                </IconButton>
              )}
              <Badge
                tone={
                  selected.source === "manual" || selected.source === "custom" || selected.source === "adjusted"
                    ? "manual"
                    : selected.confidence < 0.6
                      ? "warn"
                      : "measured"
                }
              >
                {selected.source}
              </Badge>
            </div>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
            <div className="rounded border border-line bg-panel px-2 py-1">
              <div className="text-faint">x</div>
              <div className="numeric text-ink">{selected.x.toFixed(1)}</div>
            </div>
            <div className="rounded border border-line bg-panel px-2 py-1">
              <div className="text-faint">y</div>
              <div className="numeric text-ink">{selected.y.toFixed(1)}</div>
            </div>
          </div>
          <div className="mt-2 flex items-center justify-between">
            <span className="text-xs text-faint">confidence</span>
            <ConfidenceBar value={selected.confidence} showLabel />
          </div>
          <div className="mt-2 flex items-center gap-1">
            <span className="text-xs text-faint">nudge</span>
            {[
              { label: "←", dx: -1, dy: 0 },
              { label: "↑", dx: 0, dy: -1 },
              { label: "↓", dx: 0, dy: 1 },
              { label: "→", dx: 1, dy: 0 },
            ].map((btn) => (
              <button
                key={btn.label}
                onClick={() => onNudge(btn.dx, btn.dy)}
                className="h-5 w-6 rounded border border-line bg-raised text-xs text-muted hover:text-ink"
                title="Nudge by 1 px (Shift = 10 px)"
              >
                {btn.label}
              </button>
            ))}
            <IconButton
              label="Delete landmark"
              size="xs"
              variant="ghost"
              className="ml-auto"
              onClick={() => onDelete(selectedId)}
            >
              <Trash2 className="h-3 w-3" />
            </IconButton>
          </div>
          {affectedMetrics[selectedId]?.length > 0 && (
            <div className="mt-2">
              <div className="text-xs text-faint">Used by {affectedMetrics[selectedId].length} metrics</div>
              <div className="mt-1 flex flex-wrap gap-1">
                {affectedMetrics[selectedId].slice(0, 6).map((metric) => (
                  <span key={metric} className="rounded border border-line px-1 py-0.5 text-2xs text-muted">
                    {metric}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {selectedRemoval && selectedId && (
        <div
          className="border-b border-line bg-canvas/40 p-2.5"
          data-testid="removed-landmark"
          data-landmark-id={selectedId}
          data-source={selectedRemoval.point.source}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-base text-ink">{selectedDef?.name ?? selectedId}</div>
              <div className="numeric text-xs text-faint">{selectedId}</div>
            </div>
            <Badge tone="warn">removed</Badge>
          </div>
          <p className="mt-2 text-xs leading-snug text-muted">
            You removed this landmark. Detect leaves it out until you place it by hand, put it back, or allow detection
            for it.
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {onRestore && (
              <button
                type="button"
                data-testid="restore-landmark"
                onClick={() => onRestore(selectedId)}
                className="min-h-7 rounded border border-line bg-raised px-2 text-xs text-ink hover:border-accent"
                title={`Put the point back where it was (${selectedRemoval.point.source}, ${selectedRemoval.point.x.toFixed(0)}, ${selectedRemoval.point.y.toFixed(0)})`}
              >
                Put back
              </button>
            )}
            {onPlace && (
              <button
                type="button"
                data-testid="place-landmark"
                onClick={() => onPlace(selectedId)}
                className="min-h-7 rounded border border-line bg-raised px-2 text-xs text-ink hover:border-accent"
                title="Place this landmark yourself: click its position on the photograph"
              >
                Place by hand
              </button>
            )}
            {onAllowDetection && (
              <button
                type="button"
                data-testid="allow-detection"
                onClick={() => onAllowDetection(selectedId)}
                className="min-h-7 rounded border border-line bg-raised px-2 text-xs text-muted hover:text-ink"
                title="Forget the removal: the landmark counts as not placed, and the next Detect may fill it"
              >
                Allow detection
              </button>
            )}
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-1 border-b border-line px-2.5 py-2">
        {LANDMARK_GROUPS.filter((g) => g !== "custom").map((group) => {
          const hidden = hiddenGroups.has(group);
          return (
            <button
              key={group}
              onClick={() => onToggleGroup(group)}
              className={cn(
                "rounded border px-1.5 py-0.5 text-2xs uppercase tracking-wide transition-colors",
                hidden ? "border-line/60 text-faint line-through" : "border-line text-muted hover:text-ink",
              )}
              title={hidden ? `Show ${GROUP_LABEL[group]}` : `Hide ${GROUP_LABEL[group]}`}
            >
              {GROUP_LABEL[group].split(" ")[0]}
            </button>
          );
        })}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {grouped.map(({ group, items }) => (
          <div key={group}>
            <div className="sticky top-0 z-10 flex items-center justify-between bg-panel/95 px-2.5 py-1 backdrop-blur">
              <span className="micro-label">{GROUP_LABEL[group]}</span>
              <span className="text-2xs text-faint">
                {items.filter((d) => set?.points[d.id]).length}/{items.length}
              </span>
            </div>
            {items.map((def) => {
              const point = set?.points[def.id];
              const isCore = core.includes(def.id);
              const removed = !point && isRemoved(set, def.id);
              return (
                <button
                  key={def.id}
                  onClick={() => onSelect(def.id)}
                  data-testid="landmark-row"
                  data-landmark-id={def.id}
                  data-state={point ? "placed" : removed ? "removed" : "absent"}
                  className={cn(
                    "flex w-full items-center gap-2 border-l-2 px-2.5 py-1 text-left transition-colors",
                    selectedId === def.id ? "border-accent bg-raised/70" : "border-transparent hover:bg-raised/40",
                  )}
                >
                  {removed ? (
                    <MapPinOff className="h-3 w-3 shrink-0 text-warn" />
                  ) : (
                    <MapPin className={cn("h-3 w-3 shrink-0", point ? "text-measured" : "text-line")} />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate text-sm", point ? "text-ink" : "text-faint")}>{def.name}</span>
                    <span className="numeric block text-2xs text-faint">{def.abbr}</span>
                  </span>
                  {point ? (
                    <ConfidenceBar value={point.confidence} />
                  ) : removed ? (
                    <Badge tone="warn" className="text-3xs">
                      removed
                    </Badge>
                  ) : isCore ? (
                    <Badge tone="warn" className="text-3xs">
                      needs
                    </Badge>
                  ) : null}
                </button>
              );
            })}
          </div>
        ))}
        {(set?.customDefs.length ?? 0) > 0 && (
          <div>
            <div className="sticky top-0 z-10 bg-panel/95 px-2.5 py-1 backdrop-blur">
              <span className="micro-label">Custom</span>
            </div>
            {set!.customDefs.map((def) => (
              <button
                key={def.id}
                onClick={() => onSelect(def.id)}
                className={cn(
                  "flex w-full items-center gap-2 border-l-2 px-2.5 py-1 text-left transition-colors",
                  selectedId === def.id ? "border-manual bg-raised/70" : "border-transparent hover:bg-raised/40",
                )}
              >
                <span className="h-2 w-2 rounded-full bg-manual" />
                <span className="truncate text-sm text-ink">{def.name}</span>
              </button>
            ))}
          </div>
        )}
        {filtered.length === 0 && <div className="px-3 py-6 text-center text-sm text-faint">No landmarks match.</div>}
      </div>
    </div>
  );
};
