import * as React from "react";
import { motion } from "motion/react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { Box, Camera, Crosshair, Eye, EyeOff, ImagePlus, Layers } from "lucide-react";
import { ImageWithOverlay, type OverlayPoint } from "@/components/analysis/ImageWithOverlay";
import { ImageActions } from "@/components/analysis/ImageActions";
import { Glass } from "@/components/ui/Glass";
import { motionReduced } from "@/lib/liquidGlass";
import type { MetricOverlay } from "@facelab/domain/metrics/overlay";
import type { MetricResult } from "@facelab/domain/metrics/types";
import { METRIC_BY_ID } from "@facelab/domain/metrics/registry";
import { SCORE_BAND_LABEL, scoreBand } from "@facelab/domain/metrics/reference";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import type { ViewType } from "@facelab/domain/landmarks/types";
import type { LandmarkSet } from "@facelab/domain/landmarks/types";
import { LANDMARK_BY_ID } from "@facelab/domain/landmarks/catalog";
import { has3dPreview } from "@facelab/domain/geometry/mesh3d";
import { FaceMesh3D } from "./FaceMesh3D";
import { focusOf, frameFor } from "./model";

/** A score colour that reads on a dark gradient (the page colours are tuned for light panels). */
const bright = (score: number): string =>
  score >= 90 ? "#6ee7b0" : score >= 70 ? "#7dd3fc" : score >= 45 ? "#fcd34d" : "#fca5a5";

const VIEW_NAME: Record<ViewType, string> = { front: "front", threeQuarter: "three-quarter", side: "profile" };

/**
 * The face, with the construction of the selected metric drawn on it. Picking another metric swings
 * the frame to the part of the face it measures.
 */
export const FaceStage = ({
  view,
  image,
  imageUrl,
  landmarkSet,
  overlay,
  caption,
  title,
  selected,
  overview,
}: {
  view: ViewType;
  image: { width: number; height: number; rotation: number } | null;
  imageUrl: string | null;
  landmarkSet: LandmarkSet | undefined;
  overlay: MetricOverlay | null;
  caption?: string;
  title: string;
  selected: MetricResult | null;
  /** The key constructions of the tab drawn together; when given, a button shows them behind the selected one. */
  overview?: MetricOverlay | null;
}) => {
  const reduced = useReducedMotion();
  const [showAll, setShowAll] = React.useState(false);
  const [zoom, setZoom] = React.useState(true);
  const [showOverview, setShowOverview] = React.useState(false);
  const [show3d, setShow3d] = React.useState(false);
  const overviewOn = showOverview && !!overview;
  const canShow3d = view === "front" && has3dPreview(landmarkSet);

  React.useEffect(() => {
    if (!canShow3d) setShow3d(false);
  }, [canShow3d]);

  const selectedLandmarkIds = React.useMemo(
    () => (selected?.metricId ? (METRIC_BY_ID[selected.metricId]?.sources ?? []) : []),
    [selected?.metricId],
  );

  // A photograph turned a quarter in the editor is shown turned: the stage takes its turned shape.
  const quarterTurn = !!image && Math.abs(Math.round(image.rotation / 90)) % 2 === 1;
  const frame = React.useMemo(() => {
    if (!image || !zoom || quarterTurn || overviewOn) return { scale: 1, x: 0, y: 0 };
    return frameFor(focusOf(overlay, image.width, image.height), image.width, image.height);
  }, [image, overlay, zoom, quarterTurn, overviewOn]);

  const primitives = React.useMemo(
    () => (overviewOn ? [...overview.primitives, ...(overlay?.primitives ?? [])] : (overlay?.primitives ?? [])),
    [overviewOn, overview, overlay],
  );

  const allPoints = React.useMemo<OverlayPoint[]>(() => {
    if (!showAll || !landmarkSet) return [];
    return Object.entries(landmarkSet.points).map(([id, p]) => ({
      id,
      point: { x: p.x, y: p.y },
      tone: "ground",
      label: LANDMARK_BY_ID[id]?.abbr ?? id,
      source: p.source,
      confidence: p.confidence,
    }));
  }, [showAll, landmarkSet]);

  if (!image) {
    return (
      <Glass className="flex min-h-[360px] flex-col items-center justify-center gap-3 p-8 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-accent/10 text-accent">
          <ImagePlus className="h-5 w-5" />
        </span>
        <div className="text-md font-medium text-ink">Add a {VIEW_NAME[view]} photo</div>
        <p className="max-w-xs text-sm leading-relaxed text-muted">
          These measurements need a {VIEW_NAME[view]} photograph. Once it is added, each one is drawn on the face here.
        </p>
        <ImageActions view={view} />
      </Glass>
    );
  }

  const aspect = quarterTurn ? image.height / image.width : image.width / image.height;
  const animate = !(reduced || motionReduced());

  return (
    <Glass className="overflow-hidden p-2 max-lg:!bg-panel/95">
      {show3d && canShow3d && landmarkSet ? (
        <FaceMesh3D
          landmarkSet={landmarkSet}
          imageWidth={image.width}
          imageHeight={image.height}
          selectedLandmarkIds={selectedLandmarkIds}
          onBack={() => setShow3d(false)}
        />
      ) : (
        <>
          <div
            className="relative mx-auto overflow-hidden rounded-xl bg-canvas [--stage-h:36svh] lg:[--stage-h:calc(100svh-22rem)]"
            style={{ aspectRatio: String(aspect), width: `min(100%, calc(var(--stage-h) * ${aspect}))` }}
            data-testid="face-stage"
          >
            <motion.div
              className="absolute inset-0"
              style={{ transformOrigin: "0 0" }}
              initial={false}
              animate={{ scale: frame.scale, x: `${frame.x * 100}%`, y: `${frame.y * 100}%` }}
              transition={animate ? { type: "spring", stiffness: 120, damping: 22, mass: 0.9 } : { duration: 0 }}
            >
              <div
                className={
                  quarterTurn ? "absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" : "h-full w-full"
                }
                style={quarterTurn ? { width: `${(1 / aspect) * 100}%`, height: `${aspect * 100}%` } : undefined}
              >
                <ImageWithOverlay
                  src={imageUrl}
                  width={image.width}
                  height={image.height}
                  rotation={image.rotation}
                  viewportScale={frame.scale}
                  primitives={primitives}
                  points={allPoints}
                  className="h-full w-full"
                  alt={`${title}, ${VIEW_NAME[view]} photograph`}
                />
              </div>
            </motion.div>
            <div className="absolute left-2.5 top-2.5">
              <span className="lg lg-pill inline-flex items-center gap-1.5 px-3 py-1 text-sm font-medium text-ink">
                <Camera className="h-3.5 w-3.5 text-muted" /> {VIEW_NAME[view]}
              </span>
            </div>
            <div className="absolute right-2.5 top-2.5 flex gap-1.5">
              {canShow3d && (
                <button
                  type="button"
                  aria-pressed={show3d}
                  aria-label="3D preview (visual only)"
                  title="3D preview (visual only)"
                  onClick={() => setShow3d(true)}
                  data-testid="stage-3d-toggle"
                  className="lg lg-pill focusring flex h-9 w-9 items-center justify-center text-ink"
                >
                  <Box className="h-4 w-4" />
                </button>
              )}
              {overview && (
                <button
                  type="button"
                  aria-pressed={showOverview}
                  aria-label="Show the key lines together"
                  title={showOverview ? "Showing the key lines together" : "Show the key lines together"}
                  onClick={() => setShowOverview((v) => !v)}
                  data-testid="stage-overview"
                  className="lg lg-pill focusring flex h-9 w-9 items-center justify-center text-ink"
                >
                  <Layers className={showOverview ? "h-4 w-4 text-accent" : "h-4 w-4"} />
                </button>
              )}
              <button
                type="button"
                aria-pressed={showAll}
                aria-label="Show all landmarks"
                title="Show all landmarks"
                onClick={() => setShowAll((v) => !v)}
                className="lg lg-pill focusring flex h-9 w-9 items-center justify-center text-ink"
              >
                {showAll ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
              </button>
              <button
                type="button"
                aria-pressed={zoom}
                aria-label="Follow the selected measurement"
                title={
                  zoom
                    ? "Following the measurement. Click to show the whole face"
                    : "Showing the whole face. Click to follow"
                }
                onClick={() => setZoom((v) => !v)}
                className="lg lg-pill focusring flex h-9 w-9 items-center justify-center text-ink"
              >
                <Crosshair className="h-4 w-4" />
              </button>
            </div>
            {selected && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 bg-gradient-to-t from-black/70 via-black/35 to-transparent p-4 pt-12 text-white">
                <div className="min-w-0">
                  <div className="truncate text-[17px] font-semibold leading-tight">{selected.label}</div>
                  <div className="mt-0.5 truncate text-[13px] text-white/75">
                    {selected.group} · {selected.formatted}
                  </div>
                </div>
                {selected.score !== null && (
                  <div className="shrink-0 text-right" aria-live="polite">
                    <div
                      className="numeric text-[34px] font-semibold leading-none"
                      style={{ color: bright(selected.score) }}
                    >
                      <AnimatedNumber value={Math.round(selected.score)} duration={0.5} />
                    </div>
                    <div className="mt-1 text-[12px] text-white/75">{SCORE_BAND_LABEL[scoreBand(selected.score)]}</div>
                  </div>
                )}
              </div>
            )}
          </div>
          {(overviewOn ? overview.caption : caption) && (
            <p className="px-2 pb-1 pt-2 text-sm leading-snug text-muted">{overviewOn ? overview.caption : caption}</p>
          )}
        </>
      )}
    </Glass>
  );
};
