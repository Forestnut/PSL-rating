import * as React from "react";
import { motion } from "motion/react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import {
  Box,
  Camera,
  Crosshair,
  Eye,
  EyeOff,
  ImagePlus,
  Layers,
  RotateCcw,
  Scissors,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { ImageWithOverlay, type OverlayPoint } from "@/components/analysis/ImageWithOverlay";
import { ImageActions } from "@/components/analysis/ImageActions";
import { Glass } from "@/components/ui/Glass";
import { motionReduced } from "@/lib/liquidGlass";
import { faceCutoutClipPath } from "@/lib/faceCutout";
import { cn } from "@/lib/utils";
import type { MetricOverlay } from "@facelab/domain/metrics/overlay";
import type { MetricResult } from "@facelab/domain/metrics/types";
import { METRIC_BY_ID } from "@facelab/domain/metrics/registry";
import { scoreBand } from "@facelab/domain/metrics/reference";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import type { ViewType } from "@facelab/domain/landmarks/types";
import type { LandmarkSet } from "@facelab/domain/landmarks/types";
import { LANDMARK_BY_ID } from "@facelab/domain/landmarks/catalog";
import { has3dPreview } from "@facelab/domain/geometry/mesh3d";
import { loadRecon3dModel, type StoredRecon3dModel } from "@/lib/recon3dStorage";
import { FaceMesh3D, type FaceMesh3DProps } from "./FaceMesh3D";
import { MeshLabViewer } from "./MeshLabViewer";
import { focusOf, frameFor } from "./model";
import { pickLocale, useLocale } from "@/lib/i18n";
import { localizeMetricGroup, localizeMetricLabel, localizeScoreBand } from "@/lib/metricLabels";
import { useExpertMode } from "@/hooks/useExpertMode";

/** A score colour that reads on a dark gradient (the page colours are tuned for light panels). */
const bright = (score: number): string =>
  score >= 90 ? "#6ee7b0" : score >= 70 ? "#7dd3fc" : score >= 45 ? "#fcd34d" : "#fca5a5";

const VIEW_NAME: Record<ViewType, { en: string; pl: string }> = {
  front: { en: "front", pl: "przód" },
  threeQuarter: { en: "three-quarter", pl: "półprofil" },
  side: { en: "profile", pl: "profil" },
};

const MIN_USER_ZOOM = 1;
const MAX_USER_ZOOM = 3;
const ZOOM_STEP = 0.35;

interface StageFrame {
  scale: number;
  x: number;
  y: number;
}

interface PanOffset {
  x: number;
  y: number;
}

const clampUserZoom = (value: number): number => {
  if (!Number.isFinite(value)) return MIN_USER_ZOOM;
  const clamped = Math.min(MAX_USER_ZOOM, Math.max(MIN_USER_ZOOM, value));
  return Math.round(clamped * 100) / 100;
};

const clampPanForFrame = (pan: PanOffset, frame: StageFrame, userZoom: number): PanOffset => {
  if (userZoom <= MIN_USER_ZOOM) return { x: 0, y: 0 };
  const effectiveScale = frame.scale * userZoom;
  const baseX = 0.5 - userZoom * (0.5 - frame.x);
  const baseY = 0.5 - userZoom * (0.5 - frame.y);
  const minPanX = 1 - effectiveScale - baseX;
  const maxPanX = -baseX;
  const minPanY = 1 - effectiveScale - baseY;
  const maxPanY = -baseY;
  return {
    x: Math.max(minPanX, Math.min(maxPanX, pan.x)),
    y: Math.max(minPanY, Math.min(maxPanY, pan.y)),
  };
};

const composeStageTransform = (frame: StageFrame, userZoom: number, pan: PanOffset) => {
  const effectiveScale = frame.scale * userZoom;
  const baseX = 0.5 - userZoom * (0.5 - frame.x);
  const baseY = 0.5 - userZoom * (0.5 - frame.y);
  const x = Math.max(1 - effectiveScale, Math.min(0, baseX + pan.x));
  const y = Math.max(1 - effectiveScale, Math.min(0, baseY + pan.y));
  return { scale: effectiveScale, x, y, baseX, baseY };
};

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
  auxiliaryTextures,
  overlay,
  caption,
  title,
  selected,
  overview,
}: {
  analysisId?: string;
  view: ViewType;
  image: { width: number; height: number; rotation: number } | null;
  imageUrl: string | null;
  landmarkSet: LandmarkSet | undefined;
  auxiliaryTextures?: FaceMesh3DProps["auxiliaryTextures"];
  overlay: MetricOverlay | null;
  caption?: string;
  title: string;
  selected: MetricResult | null;
  /** The key constructions of the tab drawn together; when given, a button shows them behind the selected one. */
  overview?: MetricOverlay | null;
}) => {
  const reduced = useReducedMotion();
  const expertMode = useExpertMode();
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });
  const viewLabel = pickLocale(locale, VIEW_NAME[view]);
  const [showAll, setShowAll] = React.useState(false);
  const [zoom, setZoom] = React.useState(true);
  const [userZoom, setUserZoom] = React.useState(MIN_USER_ZOOM);
  const [pan, setPan] = React.useState<PanOffset>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = React.useState(false);
  const [showOverview, setShowOverview] = React.useState(false);
  const [show3d, setShow3d] = React.useState(false);
  const [preferCanonical3d, setPreferCanonical3d] = React.useState(false);
  const [reconModel, setReconModel] = React.useState<StoredRecon3dModel | null>(null);
  const [isolateFace, setIsolateFace] = React.useState(false);
  const stageRef = React.useRef<HTMLDivElement>(null);
  const dragRef = React.useRef<{ pointerId: number; clientX: number; clientY: number; startPan: PanOffset } | null>(
    null,
  );
  const overviewOn = showOverview && !!overview;
  const canShow3d = view === "front" && (has3dPreview(landmarkSet) || Boolean(reconModel));

  React.useEffect(() => {
    if (!analysisId) {
      setReconModel(null);
      return;
    }
    let cancelled = false;
    void loadRecon3dModel(analysisId).then((loaded) => {
      if (!cancelled) {
        setReconModel(loaded);
        setPreferCanonical3d(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [analysisId]);

  const cutoutClipPath = React.useMemo(() => {
    if (view !== "front" || !image || !landmarkSet) return null;
    return faceCutoutClipPath(landmarkSet, {
      width: image.width,
      height: image.height,
      rotationDeg: image.rotation,
    });
  }, [view, image, landmarkSet]);

  React.useEffect(() => {
    if (!canShow3d) setShow3d(false);
  }, [canShow3d]);

  React.useEffect(() => {
    if (!cutoutClipPath) setIsolateFace(false);
  }, [cutoutClipPath]);

  React.useEffect(() => {
    setUserZoom(MIN_USER_ZOOM);
    setPan({ x: 0, y: 0 });
    dragRef.current = null;
    setIsDragging(false);
    setIsolateFace(false);
  }, [view, imageUrl]);

  React.useEffect(() => {
    if (userZoom <= MIN_USER_ZOOM) {
      dragRef.current = null;
      setIsDragging(false);
    }
  }, [userZoom]);

  const selectedLandmarkIds = React.useMemo(
    () => (selected?.metricId ? (METRIC_BY_ID[selected.metricId]?.sources ?? []) : []),
    [selected?.metricId],
  );

  const quarterTurn = !!image && Math.abs(Math.round(image.rotation / 90)) % 2 === 1;
  const frame = React.useMemo<StageFrame>(() => {
    if (!image || !zoom || quarterTurn || overviewOn) return { scale: 1, x: 0, y: 0 };
    return frameFor(focusOf(overlay, image.width, image.height), image.width, image.height);
  }, [image, overlay, zoom, quarterTurn, overviewOn]);

  const clampedPan = React.useMemo(() => clampPanForFrame(pan, frame, userZoom), [pan, frame, userZoom]);
  const composed = React.useMemo(
    () => composeStageTransform(frame, userZoom, clampedPan),
    [frame, userZoom, clampedPan],
  );

  const viewportRef = React.useRef({ frame, userZoom, pan: clampedPan });
  viewportRef.current = { frame, userZoom, pan: clampedPan };

  const applyZoomAt = React.useCallback((nextZoomRaw: number, anchorX = 0.5, anchorY = 0.5) => {
    const { frame: currentFrame, userZoom: prevZoom, pan: prevPan } = viewportRef.current;
    const nextZoom = clampUserZoom(nextZoomRaw);
    if (nextZoom <= MIN_USER_ZOOM) {
      setUserZoom(MIN_USER_ZOOM);
      setPan({ x: 0, y: 0 });
      return;
    }
    const prevTransform = composeStageTransform(currentFrame, prevZoom, prevPan);
    const nextBaseX = 0.5 - nextZoom * (0.5 - currentFrame.x);
    const nextBaseY = 0.5 - nextZoom * (0.5 - currentFrame.y);
    const ratio = nextZoom / (prevZoom || 1);
    const nextX = anchorX - ratio * (anchorX - prevTransform.x);
    const nextY = anchorY - ratio * (anchorY - prevTransform.y);
    const nextPan = clampPanForFrame({ x: nextX - nextBaseX, y: nextY - nextBaseY }, currentFrame, nextZoom);
    setUserZoom(nextZoom);
    setPan(nextPan);
  }, []);

  const hasImage = !!image;
  React.useEffect(() => {
    const el = stageRef.current;
    if (!el || show3d || !hasImage) return;
    const handleWheel = (event: WheelEvent) => {
      const { userZoom: currentZoom } = viewportRef.current;
      if (event.deltaY === 0) return;
      if (event.deltaY > 0 && currentZoom <= MIN_USER_ZOOM) return;
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const anchorX = rect.width > 0 ? Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) : 0.5;
      const anchorY = rect.height > 0 ? Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) : 0.5;
      const step = Math.min(ZOOM_STEP, Math.max(0.08, (Math.abs(event.deltaY) / 120) * ZOOM_STEP));
      applyZoomAt(currentZoom + (event.deltaY < 0 ? step : -step), anchorX, anchorY);
    };
    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => el.removeEventListener("wheel", handleWheel);
  }, [show3d, hasImage, applyZoomAt]);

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
        <div className="text-md font-medium text-ink">
          {L(`Add a ${viewLabel} photo`, `Dodaj zdjęcie: ${viewLabel}`)}
        </div>
        <p className="max-w-xs text-sm leading-relaxed text-muted">
          {L(
            `These measurements need a ${viewLabel} photograph. Once it is added, each one is drawn on the face here.`,
            `Te pomiary wymagają zdjęcia (${viewLabel}). Po dodaniu każda linia pojawi się bezpośrednio na twarzy.`,
          )}
        </p>
        <ImageActions view={view} />
      </Glass>
    );
  }

  const aspect = quarterTurn ? image.height / image.width : image.width / image.height;
  const animate = !(reduced || motionReduced());
  const zoomedIn = userZoom > MIN_USER_ZOOM;

  return (
    <Glass className="overflow-hidden p-2 max-lg:!bg-panel/95">
      {show3d && reconModel && !preferCanonical3d ? (
        <MeshLabViewer
          buffer={reconModel.buffer}
          format={reconModel.format}
          engineLabel={reconModel.engine}
          durationMs={reconModel.durationMs}
          peakVramMb={reconModel.peakVramMb}
          showDiagnostics={expertMode}
          onBack={() => setShow3d(false)}
          onSwitchToCanonical={has3dPreview(landmarkSet) ? () => setPreferCanonical3d(true) : undefined}
        />
      ) : show3d && canShow3d && landmarkSet ? (
        <div className="space-y-1.5">
          {reconModel && (
            <div className="flex justify-end px-1">
              <button
                type="button"
                onClick={() => setPreferCanonical3d(false)}
                className="focusring rounded-full border border-accent/30 bg-accent/10 px-3 py-1 text-xs font-medium text-accent hover:bg-accent/15"
              >
                {L(`Switch to ${reconModel.engine}`, `Przełącz na ${reconModel.engine}`)}
              </button>
            </div>
          )}
          <FaceMesh3D
            landmarkSet={landmarkSet}
            imageWidth={image.width}
            imageHeight={image.height}
            imageUrl={imageUrl}
            imageRotation={image.rotation}
            auxiliaryTextures={auxiliaryTextures}
            selectedLandmarkIds={selectedLandmarkIds}
            showDiagnostics={expertMode}
            onBack={() => setShow3d(false)}
          />
        </div>
      ) : (
        <>
          <div
            ref={stageRef}
            className="relative mx-auto overflow-hidden rounded-xl bg-canvas [--stage-h:38svh] lg:[--stage-h:calc(100svh-22rem)]"
            style={{ aspectRatio: String(aspect), width: `min(100%, calc(var(--stage-h) * ${aspect}))` }}
            data-testid="face-stage"
          >
            <div
              className={cn(
                "absolute inset-0",
                zoomedIn && "cursor-grab touch-none select-none active:cursor-grabbing",
              )}
              onPointerDown={(event) => {
                if (!zoomedIn) return;
                if (event.pointerType === "mouse" && event.button !== 0) return;
                dragRef.current = {
                  pointerId: event.pointerId,
                  clientX: event.clientX,
                  clientY: event.clientY,
                  startPan: clampedPan,
                };
                setIsDragging(true);
                event.currentTarget.setPointerCapture?.(event.pointerId);
              }}
              onPointerMove={(event) => {
                const drag = dragRef.current;
                if (!drag || drag.pointerId !== event.pointerId) return;
                const rect = stageRef.current?.getBoundingClientRect();
                if (!rect || !rect.width || !rect.height) return;
                const dx = (event.clientX - drag.clientX) / rect.width;
                const dy = (event.clientY - drag.clientY) / rect.height;
                setPan(clampPanForFrame({ x: drag.startPan.x + dx, y: drag.startPan.y + dy }, frame, userZoom));
              }}
              onPointerUp={(event) => {
                if (dragRef.current?.pointerId === event.pointerId) {
                  dragRef.current = null;
                  setIsDragging(false);
                  event.currentTarget.releasePointerCapture?.(event.pointerId);
                }
              }}
              onPointerCancel={(event) => {
                if (dragRef.current?.pointerId === event.pointerId) {
                  dragRef.current = null;
                  setIsDragging(false);
                }
              }}
            >
              <motion.div
                className="absolute inset-0"
                style={{ transformOrigin: "0 0" }}
                initial={false}
                animate={{ scale: composed.scale, x: `${composed.x * 100}%`, y: `${composed.y * 100}%` }}
                transition={
                  !animate || isDragging ? { duration: 0 } : { type: "spring", stiffness: 200, damping: 26, mass: 0.8 }
                }
              >
                <div
                  className={
                    quarterTurn
                      ? "absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
                      : "relative h-full w-full"
                  }
                  style={quarterTurn ? { width: `${(1 / aspect) * 100}%`, height: `${aspect * 100}%` } : undefined}
                >
                  {isolateFace && cutoutClipPath && imageUrl && (
                    <div
                      aria-hidden
                      className="pointer-events-none absolute inset-0 overflow-hidden bg-[#0a0c12]"
                      data-testid="stage-cutout-backdrop"
                    >
                      <img
                        src={imageUrl}
                        alt=""
                        className="h-full w-full scale-110 object-cover blur-2xl brightness-[0.28] saturate-50"
                      />
                    </div>
                  )}
                  <div
                    className="relative h-full w-full transition-[clip-path] duration-300"
                    style={
                      isolateFace && cutoutClipPath
                        ? {
                            clipPath: cutoutClipPath,
                            filter: "drop-shadow(0 18px 34px rgba(0, 0, 0, 0.45))",
                          }
                        : undefined
                    }
                  >
                    <ImageWithOverlay
                      src={imageUrl}
                      width={image.width}
                      height={image.height}
                      rotation={image.rotation}
                      viewportScale={composed.scale}
                      primitives={primitives}
                      points={allPoints}
                      className="h-full w-full"
                      alt={`${title}, ${viewLabel}`}
                    />
                  </div>
                </div>
              </motion.div>
            </div>
            <div className="pointer-events-none absolute left-2.5 top-2.5 z-10 flex flex-col items-start gap-1.5">
              <span className="lg lg-pill inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium capitalize text-ink">
                <Camera className="h-3.5 w-3.5 text-muted" /> {viewLabel}
              </span>
            </div>
            {selected && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 bg-gradient-to-t from-black/75 via-black/35 to-transparent p-4 pt-12 text-white">
                <div className="min-w-0">
                  <div className="truncate text-[17px] font-semibold leading-tight">
                    {localizeMetricLabel(selected.metricId, selected.label, locale)}
                  </div>
                  <div className="mt-0.5 truncate text-[13px] text-white/75">
                    {localizeMetricGroup(selected.group, locale)} · {selected.formatted}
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
                    <div className="mt-1 text-[12px] text-white/75">
                      {localizeScoreBand(scoreBand(selected.score), locale)}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
          <div
            data-testid="stage-2d-toolbar"
            className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line/60 bg-canvas/60 px-2 py-1.5"
          >
            <div
              className="lg lg-pill inline-flex items-center gap-0.5 p-0.5"
              role="group"
              aria-label={L("Zoom controls", "Sterowanie powiększeniem")}
            >
              <button
                type="button"
                aria-label={L("Zoom out", "Pomniejsz")}
                title={L("Zoom out", "Pomniejsz")}
                disabled={userZoom <= MIN_USER_ZOOM}
                onClick={() => applyZoomAt(userZoom - ZOOM_STEP)}
                className="focusring flex h-9 w-9 items-center justify-center rounded-full text-ink transition-colors hover:bg-panel/60 disabled:cursor-not-allowed disabled:text-muted sm:h-8 sm:w-8"
              >
                <ZoomOut className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
              </button>
              {zoomedIn && (
                <span className="numeric px-1 text-xs font-medium text-ink" aria-live="polite">
                  {Math.round(userZoom * 100)}%
                </span>
              )}
              <button
                type="button"
                aria-label={L("Zoom in", "Powiększ")}
                title={L("Zoom in", "Powiększ")}
                disabled={userZoom >= MAX_USER_ZOOM}
                onClick={() => applyZoomAt(userZoom + ZOOM_STEP)}
                className="focusring flex h-9 w-9 items-center justify-center rounded-full text-ink transition-colors hover:bg-panel/60 disabled:cursor-not-allowed disabled:text-muted sm:h-8 sm:w-8"
              >
                <ZoomIn className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
              </button>
              {zoomedIn && (
                <button
                  type="button"
                  aria-label={L("Reset zoom", "Resetuj powiększenie")}
                  title={L("Reset zoom", "Resetuj powiększenie")}
                  onClick={() => {
                    setUserZoom(MIN_USER_ZOOM);
                    setPan({ x: 0, y: 0 });
                  }}
                  className="focusring flex h-9 w-9 items-center justify-center rounded-full text-ink transition-colors hover:bg-panel/60 sm:h-8 sm:w-8"
                >
                  <RotateCcw className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                </button>
              )}
            </div>
            <div
              className="flex flex-wrap items-center justify-end gap-1.5"
              role="group"
              aria-label={L("View controls", "Sterowanie widokiem")}
            >
              {canShow3d && (
                <button
                  type="button"
                  aria-pressed={show3d}
                  aria-label={L("3D preview (visual only)", "Podgląd 3D")}
                  title={L("3D preview (visual only)", "Podgląd 3D")}
                  onClick={() => setShow3d(true)}
                  data-testid="stage-3d-toggle"
                  className="focusring inline-flex h-9 items-center gap-1.5 rounded-full border border-transparent bg-ink px-3 text-xs font-semibold text-canvas shadow-md transition-transform hover:scale-[1.03] sm:h-8"
                >
                  <Box className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                  <span>3D</span>
                </button>
              )}
              {view === "front" && cutoutClipPath && imageUrl && (
                <button
                  type="button"
                  aria-pressed={isolateFace}
                  aria-label={L("Isolate face", "Wytnij tło")}
                  title={L("Isolate face from background", "Wytnij tło wokół twarzy")}
                  onClick={() => setIsolateFace((v) => !v)}
                  data-testid="stage-cutout-toggle"
                  className={cn(
                    "lg lg-pill focusring flex h-9 w-9 items-center justify-center text-ink transition-colors sm:h-8 sm:w-8",
                    isolateFace && "border-accent/60 bg-accent/20 text-accent",
                  )}
                >
                  <Scissors className="h-4 w-4" />
                </button>
              )}
              {overview && (
                <button
                  type="button"
                  aria-pressed={showOverview}
                  aria-label={L("Show the key lines together", "Pokaż główne linie")}
                  title={
                    showOverview
                      ? L("Showing the key lines together", "Główne linie włączone")
                      : L("Show the key lines together", "Pokaż główne linie")
                  }
                  onClick={() => setShowOverview((v) => !v)}
                  data-testid="stage-overview"
                  className="lg lg-pill focusring flex h-9 w-9 items-center justify-center text-ink sm:h-8 sm:w-8"
                >
                  <Layers className={showOverview ? "h-4 w-4 text-accent" : "h-4 w-4"} />
                </button>
              )}
              <button
                type="button"
                aria-pressed={showAll}
                aria-label={L("Show all landmarks", "Pokaż wszystkie punkty")}
                title={L("Show all landmarks", "Pokaż wszystkie punkty")}
                onClick={() => setShowAll((v) => !v)}
                className="lg lg-pill focusring flex h-9 w-9 items-center justify-center text-ink sm:h-8 sm:w-8"
              >
                {showAll ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
              </button>
              <button
                type="button"
                aria-pressed={zoom}
                aria-label={L("Follow the selected measurement", "Przybliżaj wybrany pomiar")}
                title={
                  zoom
                    ? L("Following the measurement. Click to show the whole face", "Przybliżanie włączone")
                    : L("Showing the whole face. Click to follow", "Cała twarz")
                }
                onClick={() => setZoom((v) => !v)}
                className="lg lg-pill focusring flex h-9 w-9 items-center justify-center text-ink sm:h-8 sm:w-8"
              >
                <Crosshair className="h-4 w-4" />
              </button>
            </div>
          </div>
          {(overviewOn ? overview.caption : caption) && (
            <p className="px-2 pb-1 pt-2 text-sm leading-snug text-muted">{overviewOn ? overview.caption : caption}</p>
          )}
        </>
      )}
    </Glass>
  );
};
