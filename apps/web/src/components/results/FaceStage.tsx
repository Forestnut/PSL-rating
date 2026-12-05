import * as React from "react";
import { Link } from "react-router";
import { motion, useReducedMotion } from "motion/react";
import { Camera, Crosshair, Eye, EyeOff, ImagePlus } from "lucide-react";
import { ImageWithOverlay, type OverlayPoint } from "@/components/analysis/ImageWithOverlay";
import { ImageActions } from "@/components/analysis/ImageActions";
import { Glass } from "@/components/ui/Glass";
import { motionReduced } from "@/lib/liquidGlass";
import type { MetricOverlay } from "@facelab/domain/metrics/overlay";
import type { ViewType } from "@facelab/domain/landmarks/types";
import type { LandmarkSet } from "@facelab/domain/landmarks/types";
import { LANDMARK_BY_ID } from "@facelab/domain/landmarks/catalog";
import { focusOf, frameFor } from "./model";

const VIEW_NAME: Record<ViewType, string> = { front: "front", threeQuarter: "three-quarter", side: "profile" };

/**
 * The face, with the construction of the selected metric drawn on it. Picking another metric swings
 * the frame to the part of the face it measures.
 */
export const FaceStage = ({
  analysisId,
  view,
  image,
  imageUrl,
  landmarkSet,
  overlay,
  caption,
  title,
}: {
  analysisId: string;
  view: ViewType;
  image: { width: number; height: number; rotation: number } | null;
  imageUrl: string | null;
  landmarkSet: LandmarkSet | undefined;
  overlay: MetricOverlay | null;
  caption?: string;
  title: string;
}) => {
  const reduced = useReducedMotion();
  const [showAll, setShowAll] = React.useState(false);
  const [zoom, setZoom] = React.useState(true);

  // A photograph turned a quarter in the editor is shown turned: the stage takes its turned shape.
  const quarterTurn = !!image && Math.abs(Math.round(image.rotation / 90)) % 2 === 1;
  const frame = React.useMemo(() => {
    if (!image || !zoom || quarterTurn) return { scale: 1, x: 0, y: 0 };
    return frameFor(focusOf(overlay, image.width, image.height), image.width, image.height);
  }, [image, overlay, zoom, quarterTurn]);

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
      <div
        className="relative mx-auto overflow-hidden rounded-xl bg-canvas [--stage-h:36svh] lg:[--stage-h:calc(100svh-18rem)]"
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
            className={quarterTurn ? "absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" : "h-full w-full"}
            style={quarterTurn ? { width: `${(1 / aspect) * 100}%`, height: `${aspect * 100}%` } : undefined}
          >
            <ImageWithOverlay
              src={imageUrl}
              width={image.width}
              height={image.height}
              rotation={image.rotation}
              viewportScale={frame.scale}
              primitives={overlay?.primitives ?? []}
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
        <div className="absolute bottom-2.5 left-2.5 right-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-1.5">
            <button
              type="button"
              aria-pressed={showAll}
              aria-label="Show all landmarks"
              onClick={() => setShowAll((v) => !v)}
              className="lg lg-pill focusring inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-ink"
            >
              {showAll ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}{" "}
              <span className="hidden sm:inline">All landmarks</span>
            </button>
            <button
              type="button"
              aria-pressed={zoom}
              aria-label="Follow the selected measurement"
              onClick={() => setZoom((v) => !v)}
              className="lg lg-pill focusring inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-ink"
            >
              <Crosshair className="h-3.5 w-3.5" />{" "}
              <span className="hidden sm:inline">{zoom ? "Following" : "Whole face"}</span>
            </button>
          </div>
          <Link
            to={`/analysis/${analysisId}/editor?view=${view}`}
            className="lg lg-pill focusring tap-link px-3 py-1.5 text-sm font-medium text-ink"
          >
            Edit landmarks
          </Link>
        </div>
      </div>
      {caption && <p className="px-2 pb-1 pt-2 text-sm leading-snug text-muted">{caption}</p>}
    </Glass>
  );
};
