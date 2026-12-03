"use client";

import * as React from "react";
import { Sparkles, Trash2, Camera, ChevronDown } from "lucide-react";
import type { FeatureDef, FeatureRating } from "@facelab/domain/features/catalog";
import { ratingLabel } from "@facelab/domain/features/catalog";
import { EVIDENCE_LABEL, EVIDENCE_HINT } from "@facelab/domain/metrics/reference";
import { cn, formatRelative } from "@/lib/utils";
import { Badge, EvidenceBadge, ProvenanceBadge } from "@/components/ui/Indicators";
import { IconButton } from "@/components/ui/Button";
import { Slider } from "@/components/ui/Controls";

const REGION_POSITION: Record<string, { position: string; scale: number }> = {
  full: { position: "center 38%", scale: 1 },
  upper: { position: "center 24%", scale: 1.5 },
  mid: { position: "center 45%", scale: 1.7 },
  lower: { position: "center 70%", scale: 1.6 },
  eyes: { position: "center 34%", scale: 2.2 },
  mouth: { position: "center 62%", scale: 2 },
  jaw: { position: "center 74%", scale: 1.7 },
  skin: { position: "center 38%", scale: 1.25 },
};

export const RegionThumb = ({ url, region, className }: { url: string | null; region: string; className?: string }) => {
  const config = REGION_POSITION[region] ?? REGION_POSITION.full;
  return (
    <div className={cn("relative overflow-hidden rounded border border-line bg-canvas", className)}>
      {url ? (
        <img
          src={url}
          alt=""
          className="h-full w-full object-cover"
          style={{
            objectPosition: config.position,
            transform: `scale(${config.scale})`,
            transformOrigin: config.position,
          }}
        />
      ) : (
        <div className="flex h-full items-center justify-center text-faint">
          <Camera className="h-3.5 w-3.5" />
        </div>
      )}
      <span className="absolute bottom-0.5 left-1 rounded bg-black/60 px-1 text-3xs uppercase tracking-wide text-white/80">
        {region}
      </span>
    </div>
  );
};

export const FeatureCard = ({
  def,
  rating,
  imageUrl,
  onRate,
  onClear,
  onNote,
  onAssess,
  assessing,
}: {
  def: FeatureDef;
  rating?: FeatureRating;
  imageUrl: string | null;
  onRate: (value: number) => void;
  onClear: () => void;
  onNote: (note: string) => void;
  onAssess: () => void;
  assessing: boolean;
}) => {
  const [open, setOpen] = React.useState(false);
  const [note, setNote] = React.useState(rating?.note ?? "");

  React.useEffect(() => setNote(rating?.note ?? ""), [rating?.note]);

  const value = rating?.value;

  return (
    <div className="rounded-lg border border-line bg-panel">
      <div className="flex items-start gap-2.5 p-2.5">
        <RegionThumb url={imageUrl} region={def.region} className="h-12 w-12 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-base text-ink sm:truncate">{def.label}</span>
            {rating && <ProvenanceBadge provenance={rating.source === "ai" ? "ai" : "manual"} withHint={false} />}
          </div>
          <div className="mt-0.5 text-xs text-faint">
            {rating ? (
              <>
                {ratingLabel(def.id, rating.value)} · {Math.round(rating.value)}/100
                {rating.source === "ai" && rating.model ? ` · ${rating.model}` : ""} · {formatRelative(rating.at)}
              </>
            ) : (
              "Not rated"
            )}
          </div>
          <div className="mt-1.5">
            <Slider
              value={rating?.value ?? 50}
              min={0}
              max={100}
              step={5}
              onChange={(next) => onRate(next)}
              label={undefined}
            />
            <div className="mt-0.5 flex justify-between text-3xs uppercase tracking-wide text-faint">
              {def.anchors.map((anchor) => (
                <span
                  key={anchor.value}
                  className={cn(value !== undefined && Math.abs(value - anchor.value) <= 10 && "text-ink")}
                >
                  {anchor.value}
                </span>
              ))}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 flex-col gap-0.5">
          <IconButton label="AI assessment" size="xs" onClick={onAssess} disabled={assessing} active={assessing}>
            <Sparkles className={cn("h-3 w-3", assessing && "animate-pulse")} />
          </IconButton>
          {rating && (
            <IconButton label="Clear rating" size="xs" onClick={onClear}>
              <Trash2 className="h-3 w-3" />
            </IconButton>
          )}
          <IconButton label={open ? "Hide details" : "Show details"} size="xs" onClick={() => setOpen((v) => !v)}>
            <ChevronDown className={cn("h-3 w-3 transition-transform", open && "rotate-180")} />
          </IconButton>
        </div>
      </div>

      {open && (
        <div className="space-y-2 border-t border-line px-2.5 py-2">
          <p className="text-xs leading-relaxed text-muted">{def.description}</p>
          <div>
            <div className="micro-label mb-0.5">Look for</div>
            <ul className="grid grid-cols-1 gap-0.5 sm:grid-cols-2">
              {def.lookFor.map((item) => (
                <li key={item} className="flex items-start gap-1 text-xs text-faint">
                  <span className="mt-1 h-0.5 w-0.5 shrink-0 rounded-full bg-faint" />
                  {item}
                </li>
              ))}
            </ul>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-2xs text-faint">Scale anchors</span>
            {def.anchors.map((anchor) => (
              <span key={anchor.value} className="rounded border border-line px-1 py-0.5 text-2xs text-muted">
                {anchor.value} · {anchor.label}
              </span>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <EvidenceBadge level={def.evidence} title={EVIDENCE_HINT[def.evidence]} />
            <span className="text-2xs text-faint">{EVIDENCE_LABEL[def.evidence]} guidance</span>
            {rating?.supersedes && <Badge tone="manual">overrides {rating.supersedes}</Badge>}
          </div>
          <label className="block">
            <span className="micro-label">Note</span>
            <textarea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              onBlur={() => onNote(note.trim())}
              rows={2}
              placeholder="What you observed, lighting conditions, anything that would change the rating later."
              className="mt-1 w-full resize-none rounded border border-line bg-canvas px-2 py-1 text-sm text-ink outline-none focus:border-accent/50"
            />
          </label>
        </div>
      )}
    </div>
  );
};
