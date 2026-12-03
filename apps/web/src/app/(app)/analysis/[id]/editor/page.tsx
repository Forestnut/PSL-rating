"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  Command,
  Eye,
  EyeOff,
  Layers,
  Redo2,
  Ruler,
  ScanFace,
  Sparkles,
  Undo2,
  Wand2,
  X,
} from "lucide-react";
import { AnalysisGuard } from "@/components/analysis/AnalysisGuard";
import { EditorCanvas, type DragPreview } from "@/components/editor/EditorCanvas";
import { LandmarkPanel } from "@/components/editor/LandmarkPanel";
import { MetricFocusBanner } from "@/components/editor/MetricFocusBanner";
import { MeasurementPanel, measurementSignature } from "@/components/editor/MeasurementPanel";
import { QualityPanel } from "@/components/editor/QualityPanel";
import { EDIT_TOOLS, TOOLS, TOOL_BY_ID, type ToolId } from "@/components/editor/tools";
import { useActiveAnalysis, useAnalysisComputation, useImageUrl } from "@/hooks/useAnalysisData";
import { useAnalysisStore } from "@/store/analysis";
import { useSettingsStore } from "@/store/settings";
import { toast } from "@/store/ui";
import { CORE_LANDMARKS_BY_VIEW, LANDMARK_BY_ID, LANDMARK_CATALOG } from "@facelab/domain/landmarks/catalog";
import {
  forgetRemoval,
  placeLandmarkInSet,
  removeLandmarkFromSet,
  removedIds,
  restoreRemovedLandmark,
} from "@facelab/domain/landmarks/removal";
import { LandmarkResolver } from "@facelab/domain/landmarks/resolver";
import { VIEW_LABEL } from "@facelab/domain/landmarks/types";
import {
  MEASUREMENT_ARITY,
  REFERENCE_LINE_PRESETS,
  evaluateMeasurement,
  measurementOverlay,
} from "@facelab/domain/analysis/measurements";
import { guidesForView, type GuideId } from "@facelab/domain/analysis/guides";
import { composeQuality } from "@facelab/domain/analysis/quality";
import type { LandmarkGroup, LandmarkPoint, LandmarkSet, ViewType } from "@facelab/domain/landmarks/types";
import type { Point } from "@facelab/domain/geometry";
import { snapKindLabel, snapPoint } from "@facelab/domain/geometry/snapping";
import type { Measurement } from "@facelab/domain/analysis/types";
import type { OverlayPrimitive } from "@facelab/domain/metrics/overlay";
import { ALL_METRICS, METRIC_BY_ID } from "@facelab/domain/metrics/registry";
import {
  DetectionError,
  detectLandmarks,
  detectionStillApplies,
  formatDetectionReport,
  mergeDetection,
  runDetectionSelfTest,
  type DetectionSelfTest,
} from "@/lib/detection";
import { getImage } from "@/lib/persistence";
import { decodeBlob, pixelStats } from "@/lib/image";
import { cn, formatRelative, uid } from "@/lib/utils";
import { Button, IconButton } from "@/components/ui/Button";
import { StatusDot } from "@/components/ui/Indicators";
import { Modal } from "@/components/ui/Overlay";
import { Field, Select } from "@/components/ui/Controls";
import { useUIStore } from "@/store/ui";

type PanelTab = "landmarks" | "measure" | "quality";

const VIEW_ORDER: ViewType[] = ["front", "side", "threeQuarter"];

const landmarkName = (id: string, set: LandmarkSet | null) =>
  LANDMARK_BY_ID[id]?.abbr ?? set?.customDefs.find((c) => c.id === id)?.name ?? id;

/** Screen-space snapping tolerance. Converted to image pixels through the live viewport. */
const SNAP_SCREEN_PX = 7;

const EditorContent = ({ id }: { id: string }) => {
  const analysis = useActiveAnalysis();
  const computation = useAnalysisComputation();
  const settings = useSettingsStore((s) => s.settings);

  const setLandmarkSet = useAnalysisStore((s) => s.setLandmarkSet);
  const patch = useAnalysisStore((s) => s.patch);
  const addMeasurement = useAnalysisStore((s) => s.addMeasurement);
  const removeMeasurement = useAnalysisStore((s) => s.removeMeasurement);
  const save = useAnalysisStore((s) => s.save);

  const [view, setView] = React.useState<ViewType>("front");
  const [tab, setTab] = React.useState<PanelTab>("landmarks");
  const [tool, setTool] = React.useState<ToolId>("select");
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<string[]>([]);
  const [hiddenGroups, setHiddenGroups] = React.useState<Set<LandmarkGroup>>(new Set());
  // Settings → Appearance → Landmark labels decides where the editor starts; the toolbar button
  // overrides it for the session without touching the preference.
  const [showLabels, setShowLabels] = React.useState(settings.ui.showLandmarkLabels);
  const [drag, setDrag] = React.useState<DragPreview | null>(null);
  const [activeGuides, setActiveGuides] = React.useState<Set<GuideId>>(() => new Set<GuideId>(["thirds", "midline"]));
  const [focusedMeasurementId, setFocusedMeasurementId] = React.useState<string | null>(null);
  const [focusedMetricId, setFocusedMetricId] = React.useState<string | null>(null);
  const [annotateGuides, setAnnotateGuides] = React.useState(true);
  const openMetricDetail = useUIStore((s) => s.openMetricDetail);
  const [past, setPast] = React.useState<LandmarkSet[]>([]);
  const [future, setFuture] = React.useState<LandmarkSet[]>([]);
  const [detecting, setDetecting] = React.useState(false);
  const [detectError, setDetectError] = React.useState<string | null>(null);
  const [detectHint, setDetectHint] = React.useState<string | null>(null);
  const [detectReport, setDetectReport] = React.useState<string | null>(null);
  /** Distinguishes "no face in this photo" and "detection cannot run here" from a real failure. */
  const [detectKind, setDetectKind] = React.useState<"no-face" | "unavailable" | "failed" | null>(null);
  /** Finished detection runs on this page; together with `detectKind` it tells a result from "not run yet". */
  const [detectRuns, setDetectRuns] = React.useState(0);
  const [selfTest, setSelfTest] = React.useState<DetectionSelfTest | null>(null);
  /** Screen px per image px, published by the canvas; keeps snapping a constant on-screen distance. */
  const [viewInfo, setViewInfo] = React.useState({ scale: 1, screenPxPerImagePx: 1 });
  const [snapGuides, setSnapGuides] = React.useState<{
    axisX: number | null;
    vertical: number | null;
    horizontal: number | null;
  } | null>(null);
  const [snapKind, setSnapKind] = React.useState<"axis" | "vertical" | "horizontal" | "corner" | null>(null);
  const [focusRequest, setFocusRequest] = React.useState<{ x: number; y: number; zoom?: number; nonce: number } | null>(
    null,
  );
  const focusNonce = React.useRef(0);
  const [selfTesting, setSelfTesting] = React.useState(false);
  const detectingRef = React.useRef(false);
  const [recomputing, setRecomputing] = React.useState(false);
  const [customPoint, setCustomPoint] = React.useState<{ x: number; y: number } | null>(null);
  const [customName, setCustomName] = React.useState("");
  const [placingQueue, setPlacingQueue] = React.useState<string[]>([]);
  const autoRan = React.useRef(false);

  // View from the query string (set by the "open in editor" deep links) without needing Suspense.
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get("view");
    if (requested === "front" || requested === "side" || requested === "threeQuarter") setView(requested);
    const metric = params.get("metric");
    if (metric && METRIC_BY_ID[metric]) setFocusedMetricId(metric);
  }, []);

  const image = analysis?.images.find((i) => i.role === view);
  const set = analysis?.landmarkSets[view] ?? null;
  const imageUrl = useImageUrl(image?.blobId);
  /** The view on screen right now, for work that finishes later (a detection run) than it started. */
  const viewRef = React.useRef(view);
  viewRef.current = view;

  // A resolver over the *previewed* landmark positions, so guides and measurement annotations follow a
  // point while it is being dragged instead of snapping into place only after the drop is committed.
  const liveResolver = React.useMemo(() => {
    if (!set || !image) return null;
    const points =
      drag && set.points[drag.id]
        ? { ...set.points, [drag.id]: { ...set.points[drag.id], x: drag.x, y: drag.y } }
        : set.points;
    return new LandmarkResolver({ ...set, points }, { width: image.width, height: image.height });
  }, [set, image, drag]);

  React.useEffect(() => {
    setSelectedId(null);
    setPending([]);
    setPast([]);
    setFuture([]);
    setPlacingQueue([]);
    setFocusedMeasurementId(null);
    // Metric focus only survives a view switch when the metric is defined for that view.
    setFocusedMetricId((current) => {
      if (!current) return current;
      return METRIC_BY_ID[current]?.views.includes(view) ? current : null;
    });
  }, [view]);

  // The open analysis was replaced by a version another tab stored (followed while this tab had
  // nothing unsaved, or chosen in a save conflict). The undo and redo steps kept here are whole
  // landmark sets of the version that was on screen before; applying one would put that version
  // back over the other tab's work. They are dropped, and so is the queue of guided placement, which
  // was made from the landmarks that were missing then.
  const replacedFromStorage = useAnalysisStore((s) => s.replacedFromStorage);
  React.useEffect(() => {
    setPast([]);
    setFuture([]);
    setPlacingQueue([]);
  }, [replacedFromStorage]);

  const edit = React.useCallback(
    (recipe: (draft: LandmarkSet) => void) => {
      const current = useAnalysisStore.getState().active?.landmarkSets[view];
      if (!current) return;
      setPast((p) => [...p.slice(-49), current]);
      setFuture([]);
      const next: LandmarkSet = {
        ...current,
        points: { ...current.points },
        customDefs: [...current.customDefs],
      };
      recipe(next);
      setLandmarkSet(view, next);
    },
    [setLandmarkSet, view],
  );

  /**
   * Replaces the set by what `make` returns from the current one, as one undo step. For changes that
   * touch more than the points — a removal also writes its record (`LandmarkSet.removed`).
   */
  const replaceSet = React.useCallback(
    (make: (current: LandmarkSet) => LandmarkSet) => {
      const current = useAnalysisStore.getState().active?.landmarkSets[view];
      if (!current) return;
      const next = make(current);
      if (next === current) return;
      setPast((p) => [...p.slice(-49), current]);
      setFuture([]);
      setLandmarkSet(view, next);
    },
    [setLandmarkSet, view],
  );

  const undo = React.useCallback(() => {
    const previous = past[past.length - 1];
    const current = useAnalysisStore.getState().active?.landmarkSets[view];
    if (!previous) return;
    if (current) setFuture((f) => [current, ...f]);
    setPast((p) => p.slice(0, -1));
    setLandmarkSet(view, previous);
  }, [past, setLandmarkSet, view]);

  const redo = React.useCallback(() => {
    const next = future[0];
    const current = useAnalysisStore.getState().active?.landmarkSets[view];
    if (!next) return;
    if (current) setPast((p) => [...p, current]);
    setFuture((f) => f.slice(1));
    setLandmarkSet(view, next);
  }, [future, setLandmarkSet, view]);

  const placeLandmark = (landmarkId: string, point: { x: number; y: number }, extra?: Partial<LandmarkPoint>) => {
    const current = useAnalysisStore.getState().active?.landmarkSets[view];
    const base: LandmarkSet = current ?? { view, points: {}, customDefs: [] };
    setPast((p) => [...p.slice(-49), base]);
    setFuture([]);
    // Placing a landmark by hand ends a removal: it has a point again.
    setLandmarkSet(view, placeLandmarkInSet(base, landmarkId, { ...point, confidence: 1, source: "manual", ...extra }));
  };

  /**
   * A person takes a landmark away. For a catalogue landmark that is written down, so that the next
   * Detect does not put it back; Undo, placing it again or "Put back" in the list ends it.
   */
  const removeLandmark = (landmarkId: string) => {
    const current = useAnalysisStore.getState().active?.landmarkSets[view];
    const wasCustom = Boolean(current?.customDefs.some((definition) => definition.id === landmarkId));
    replaceSet((existing) => removeLandmarkFromSet(existing, landmarkId));
    setSelectedId(null);
    toast.info(
      "Landmark removed",
      wasCustom
        ? "Dependent metrics now report a missing input."
        : "Detect will not put it back. Place it again, press Undo, or use “Put back” in the landmark list. Dependent metrics now report a missing input.",
    );
  };

  /** The removed point returns exactly as it was — position, confidence and source. */
  const restoreLandmark = (landmarkId: string) => {
    replaceSet((existing) => restoreRemovedLandmark(existing, landmarkId));
    setSelectedId(landmarkId);
  };

  /** The landmark is "not placed" again: nothing is put back, and the next Detect may fill it. */
  const allowDetection = (landmarkId: string) => {
    replaceSet((existing) => forgetRemoval(existing, landmarkId));
  };

  const toggleMeasurementVisible = (measurement: Measurement) => {
    patch((draft) => {
      const target = draft.measurements.find((item) => item.id === measurement.id);
      if (!target) return;
      target.visible = !target.visible;
      target.updatedAt = Date.now();
    });
  };

  const nudge = (dx: number, dy: number, step = 1) => {
    if (!selectedId) return;
    const point = set?.points[selectedId];
    if (!point) return;
    edit((draft) => {
      draft.points[selectedId] = {
        ...point,
        x: point.x + dx * step,
        y: point.y + dy * step,
        source: point.source === "detected" ? "adjusted" : point.source,
        confidence: point.source === "detected" ? point.confidence : point.confidence,
      };
    });
  };

  /**
   * The symmetry axis for snapping is estimated from committed positions only. Using the live
   * resolver would feed the dragged point back into the axis it is snapping to.
   */
  const committedResolver = React.useMemo(
    () => (set && image ? new LandmarkResolver(set, { width: image.width, height: image.height }) : null),
    [set, image],
  );
  const symmetryAxisX = React.useMemo(() => {
    if (view === "side" || !committedResolver) return null;
    const axis = committedResolver.symmetryAxis();
    return axis ? (axis.a.x + axis.b.x) / 2 : null;
  }, [committedResolver, view]);

  const handleDragMove = React.useCallback(
    (point: Point, modifiers: { altKey: boolean; shiftKey: boolean; touch: boolean }) => {
      const result = snapPoint(
        point,
        {
          axisX: symmetryAxisX,
          neighbours: Object.entries(set?.points ?? {}).map(([pointId, value]) => ({
            id: pointId,
            x: value.x,
            y: value.y,
          })),
          ignoreId: drag?.id,
        },
        {
          // 7 screen px of pull, whatever the zoom or the image resolution.
          threshold: SNAP_SCREEN_PX / Math.max(viewInfo.screenPxPerImagePx, 1e-6),
          // Hold Alt for a free move; the indicator disappears so the state is never ambiguous.
          // A finger always moves freely: it cannot hold Alt, and on a phone the landmarks are so
          // close together on screen that the 7 px pull of one neighbour or another reaches
          // everywhere — the point could only be put on a grid of other points' coordinates.
          disabled: modifiers.altKey || modifiers.touch,
        },
      );
      setDrag((current) => (current ? { ...current, x: result.point.x, y: result.point.y } : current));
      setSnapGuides(result.guides);
      setSnapKind(result.kind);
    },
    [drag?.id, set, symmetryAxisX, viewInfo.screenPxPerImagePx],
  );

  const centreOn = React.useCallback(
    (landmarkId: string) => {
      const point = useAnalysisStore.getState().active?.landmarkSets[view]?.points[landmarkId];
      if (!point) return;
      focusNonce.current += 1;
      setFocusRequest({ x: point.x, y: point.y, zoom: Math.max(viewInfo.scale, 2.5), nonce: focusNonce.current });
      setSelectedId(landmarkId);
    },
    [view, viewInfo.scale],
  );

  const commitDrag = () => {
    if (!drag) return;
    const point = useAnalysisStore.getState().active?.landmarkSets[view]?.points[drag.id];
    if (!point) {
      setDrag(null);
      return;
    }
    // A click without movement must not rewrite provenance or add an undo step.
    if (Math.abs(point.x - drag.x) < 0.5 && Math.abs(point.y - drag.y) < 0.5) {
      setDrag(null);
      return;
    }
    const finalPoint = { x: drag.x, y: drag.y };
    edit((draft) => {
      draft.points[drag.id] = {
        ...point,
        ...finalPoint,
        source: point.source === "detected" ? "adjusted" : point.source,
      };
    });
    setDrag(null);
    setSnapGuides(null);
    setSnapKind(null);
  };

  const pickLandmark = (landmarkId: string) => {
    const activeTool = TOOL_BY_ID[tool];
    if (!activeTool.measurementKind) return;
    const next = [...pending, landmarkId];
    if (next.length >= activeTool.picks) {
      createMeasurement(next, activeTool.measurementKind);
      setPending([]);
    } else {
      setPending(next);
    }
  };

  const createMeasurement = (ids: string[], kind: Measurement["kind"], nameOverride?: string) => {
    const arity = MEASUREMENT_ARITY[kind];
    const primary = ids.slice(0, arity.primary);
    const secondary = ids.slice(arity.primary, arity.primary + arity.secondary);
    const label = ids.map((landmarkId) => landmarkName(landmarkId, set)).join(kind === "angle" ? " – " : " → ");
    const measurement: Measurement = {
      id: uid("m"),
      name: nameOverride ?? `${label}`,
      kind,
      landmarkIds: primary,
      secondaryIds: secondary.length ? secondary : undefined,
      view,
      visible: true,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    addMeasurement(measurement);
    toast.success("Measurement created", `${measurement.name} is now live and updates with the landmarks.`);
  };

  const addPreset = (presetId: string) => {
    const preset = REFERENCE_LINE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const missing = [...preset.landmarkIds, ...(preset.secondaryIds ?? [])].filter(
      (landmarkId) => !set?.points[landmarkId],
    );
    if (missing.length) {
      toast.warn(
        "Landmarks missing",
        `Place ${missing.map((landmarkId) => LANDMARK_BY_ID[landmarkId]?.name ?? landmarkId).join(", ")} first.`,
      );
      return;
    }
    const targetView = preset.view === "side" && analysis?.landmarkSets.side ? "side" : view;
    const measurement: Measurement = {
      id: uid("m"),
      name: preset.name,
      kind: preset.kind,
      landmarkIds: preset.landmarkIds,
      secondaryIds: preset.secondaryIds,
      view: targetView,
      visible: true,
      referenceRole: preset.id,
      note: preset.description,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    addMeasurement(measurement);
    toast.success("Reference line added", preset.description);
  };

  /** Guided placement of one landmark: the next click on the photograph is its position. */
  const placeByHand = (landmarkId: string) => {
    setTab("landmarks");
    setTool("add");
    setPlacingQueue([landmarkId]);
    setCustomPoint(null);
  };

  const startGuidedPlacement = () => {
    const core = CORE_LANDMARKS_BY_VIEW[view];
    const missing = core.filter((landmarkId) => !set?.points[landmarkId]);
    if (missing.length === 0) {
      toast.info("Core landmarks complete", "Every core landmark for this view is placed.");
      return;
    }
    setTab("landmarks");
    setTool("add");
    setPlacingQueue(missing);
    setCustomPoint(null);
    toast.info("Guided placement", `Place ${missing.length} landmarks: click each named point in order.`);
  };

  const runDetection = React.useCallback(
    async (silent = false) => {
      if (!image || detectingRef.current) return;
      const startedOn = { analysisId: useAnalysisStore.getState().active?.id, imageId: image.id, view };
      detectingRef.current = true;
      setDetecting(true);
      setDetectError(null);
      setDetectHint(null);
      setDetectReport(null);
      setDetectKind(null);
      let bitmap: ImageBitmap | null = null;
      try {
        const record = await getImage(image.blobId);
        if (!record) throw new Error("The stored image could not be read. Re-import it from the library.");
        bitmap = await decodeBlob(record.blob);
        const result = await detectLandmarks(bitmap, view, {
          modelUrls: settings.detection.modelUrls.length ? settings.detection.modelUrls : undefined,
          delegate: settings.detection.delegate,
        });
        // The run took a while. Its result belongs to the photograph it was started on: if another
        // analysis was opened or this view's image was replaced meanwhile, it must not be written.
        const active = useAnalysisStore.getState().active;
        if (!active || !detectionStillApplies(startedOn, active)) {
          // Said aloud, also for a run nobody pressed a button for: the landmarks somebody is waiting
          // for will not appear, and the reason is not visible anywhere else.
          toast.info(
            "Detection result discarded",
            "The photograph it was started on is no longer the one on screen. Open that analysis and run Detect again.",
          );
          return;
        }
        // Merged with the set as it is *now*, so an edit made while the detector was running counts.
        // Only the detector's own points are replaced; see `mergeDetection`.
        const previous = active.landmarkSets[view];
        const merge = mergeDetection(view, result, previous);
        const nextSet = merge.set;
        // One undo step back to exactly the previous set. The history belongs to the view on screen:
        // if the user switched views meanwhile, the step must not land in the other view's history.
        if (viewRef.current === view) {
          if (previous) setPast((p) => [...p.slice(-49), previous]);
          setFuture([]);
        }
        setLandmarkSet(view, nextSet);

        const stats = pixelStats(bitmap);
        const quality = composeQuality({
          stats,
          set: nextSet,
          imageWidth: image.width,
          imageHeight: image.height,
          pose: result.pose,
          poseSource: "mediapipe",
        });
        patch((draft) => {
          const target = draft.images.find((i) => i.id === image.id);
          if (target) target.quality = quality;
        });
        if (!silent) {
          const run = `${result.runtimeMs} ms · ${result.modelUrl.split("/").pop()} · ${result.delegate}`;
          // Said every time: a landmark that stays away after Detect would otherwise look like a failure.
          const withheld = merge.withheld.length
            ? ` · ${merge.withheld.length} you removed ${merge.withheld.length === 1 ? "was" : "were"} left out`
            : "";
          if (merge.kept.total === 0) {
            toast.success(
              "Landmarks detected",
              `${Object.keys(result.points).length - merge.withheld.length} points in ${run}${withheld}`,
            );
          } else {
            const kinds = [
              merge.kept.manual ? `${merge.kept.manual} placed by hand` : "",
              merge.kept.adjusted ? `${merge.kept.adjusted} corrected` : "",
              merge.kept.custom ? `${merge.kept.custom} custom` : "",
              merge.kept.other ? `${merge.kept.other} other` : "",
            ].filter(Boolean);
            toast.success(
              "Landmarks detected",
              `${Object.keys(result.points).length - merge.superseded.length - merge.withheld.length} detector points replaced; ${merge.kept.total} of yours kept (${kinds.join(", ")}) · ${run}${withheld}`,
            );
          }
          for (const warning of result.warnings.slice(0, 2)) toast.warn("Detector note", warning);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown detection error";
        setDetectError(message);
        const code = error instanceof DetectionError ? error.code : null;
        const kind =
          code === "no-face"
            ? "no-face"
            : code === "model-load" || code === "unsupported-environment" || code === "wasm-load"
              ? "unavailable"
              : "failed";
        setDetectKind(kind);
        if (error instanceof DetectionError) {
          setDetectHint(error.hint ?? null);
          setDetectReport(formatDetectionReport(error.diagnostics));
        }
        if (!silent) {
          if (kind === "no-face")
            toast.warn("No face detected", "Place the landmarks manually, or try a clearer photograph.");
          else if (kind === "unavailable") toast.warn("Detection unavailable", message);
          else toast.error("Detection failed", message);
        }
      } finally {
        // The bitmap is closed on every path: a failed detection used to leak it.
        bitmap?.close?.();
        detectingRef.current = false;
        setDetecting(false);
        setDetectRuns((runs) => runs + 1);
      }
    },
    [image, patch, setLandmarkSet, settings.detection.delegate, settings.detection.modelUrls, view],
  );

  /**
   * Runs the real detector on a generated image. This is the only way a user (or support) can prove the
   * pipeline works in their browser without risking a real photo, and it names the failing stage.
   */
  const runSelfTest = React.useCallback(async () => {
    if (selfTesting) return;
    setSelfTesting(true);
    try {
      const result = await runDetectionSelfTest({
        modelUrls: settings.detection.modelUrls.length ? settings.detection.modelUrls : undefined,
        delegate: settings.detection.delegate,
      });
      setSelfTest(result);
      if (!result.ok) toast.warn(result.title, result.detail.slice(0, 160));
    } finally {
      setSelfTesting(false);
    }
  }, [selfTesting, settings.detection.delegate, settings.detection.modelUrls]);

  // Auto-detect once when arriving from the import flow with ?autodetect=1, or when Settings →
  // Detection asks for it on every open. Both are automatic runs, so both are refused for a set a
  // person has already worked on (see the guard below).
  React.useEffect(() => {
    if (autoRan.current || !analysis || !image) return;
    const requested = new URLSearchParams(window.location.search).get("autodetect") === "1";
    if (!requested && !settings.detection.autoRunOnOpen) return;
    const hasPoints = Object.keys(analysis.landmarkSets[view]?.points ?? {}).length > 0;
    // A set with removals has been worked on by a person: an automatic run would only repeat a
    // detection whose points they took away.
    if (hasPoints || removedIds(analysis.landmarkSets[view]).length > 0) return;
    autoRan.current = true;
    void runDetection(true);
  }, [analysis, image, runDetection, settings.detection.autoRunOnOpen, view]);

  const recomputeQuality = async () => {
    if (!image) return;
    setRecomputing(true);
    try {
      const record = await getImage(image.blobId);
      if (!record) throw new Error("Stored image missing");
      const bitmap = await decodeBlob(record.blob);
      const report = composeQuality({
        stats: pixelStats(bitmap),
        set,
        imageWidth: image.width,
        imageHeight: image.height,
        pose: set?.pose ?? null,
        poseSource: set?.pose ? "mediapipe" : "landmarks",
      });
      patch((draft) => {
        const target = draft.images.find((i) => i.id === image.id);
        if (target) target.quality = report;
      });
      bitmap.close?.();
      toast.success("Quality re-analysed", `Overall ${report.overall}/100`);
    } catch (error) {
      toast.error("Could not re-analyse", error instanceof Error ? error.message : "Unknown error");
    } finally {
      setRecomputing(false);
    }
  };

  const rotate = (delta: number) => {
    patch((draft) => {
      const target = draft.images.find((i) => i.role === view);
      if (target)
        target.transform = { ...target.transform, rotation: ((target.transform.rotation ?? 0) + delta) % 360 };
    });
  };

  // Keyboard shortcuts: tools, nudge, undo/redo, cancel.
  React.useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable)) return;
      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && key === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
        return;
      }
      if (key === "escape") {
        setPending([]);
        setPlacingQueue([]);
        setTool("select");
        setCustomPoint(null);
        return;
      }
      // F centres the view on the selection: the fast way to work at high zoom on a 51-point catalogue.
      if (key === "f" && selectedId) {
        event.preventDefault();
        centreOn(selectedId);
        return;
      }
      if (selectedId && key.startsWith("arrow")) {
        event.preventDefault();
        const step = event.shiftKey ? 10 : 1;
        if (key === "arrowleft") nudge(-1, 0, step);
        if (key === "arrowright") nudge(1, 0, step);
        if (key === "arrowup") nudge(0, -1, step);
        if (key === "arrowdown") nudge(0, 1, step);
        return;
      }
      const shortcut = TOOLS.find((t) => t.hotkey?.toLowerCase() === key);
      if (shortcut) setTool(shortcut.id);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [centreOn, nudge, redo, selectedId, undo]);

  /**
   * Snapping is drawn with the existing overlay vocabulary (dashed lines plus one label), so the
   * indicator cannot drift from the geometry it describes.
   */
  const snapPrimitives = React.useMemo<OverlayPrimitive[]>(() => {
    if (!snapGuides || !image) return [];
    const primitives: OverlayPrimitive[] = [];
    const verticalX = snapGuides.axisX ?? snapGuides.vertical;
    if (verticalX !== null) {
      primitives.push({
        kind: "line",
        through: { a: { x: verticalX, y: 0 }, b: { x: verticalX, y: image.height } },
        tone: "accent",
        dashed: true,
      });
      primitives.push({
        kind: "label",
        at: { x: verticalX, y: 14 / Math.max(viewInfo.screenPxPerImagePx, 1e-6) },
        text: snapGuides.axisX !== null ? "axis" : "aligned",
        tone: "accent",
        boxed: true,
      });
    }
    if (snapGuides.horizontal !== null) {
      primitives.push({
        kind: "line",
        through: { a: { x: 0, y: snapGuides.horizontal }, b: { x: image.width, y: snapGuides.horizontal } },
        tone: "accent",
        dashed: true,
      });
    }
    return primitives;
  }, [snapGuides, image, viewInfo.screenPxPerImagePx]);

  if (!analysis || !computation) return null;

  const activeTool = TOOL_BY_ID[tool];
  const missingCore = CORE_LANDMARKS_BY_VIEW[view].filter((landmarkId) => !set?.points[landmarkId]);
  const placingAs = placingQueue[0] ?? null;
  const placingDescription = placingAs ? (LANDMARK_BY_ID[placingAs]?.description ?? "") : "";
  const canvasHint = placingAs
    ? `Placing ${LANDMARK_BY_ID[placingAs]?.name ?? placingAs} — click its anatomical position (${placingQueue.length} left)`
    : activeTool.group === "measure"
      ? pending.length > 0
        ? `${activeTool.label}: ${pending.length} of ${activeTool.picks} picked — Esc cancels`
        : `${activeTool.label}: pick ${activeTool.picks} landmarks`
      : tool === "add"
        ? "Click anywhere on the image to place a custom landmark"
        : null;
  // The rules of `EditorCanvas` for a finger, said where a finger works. With a mouse the tool's
  // hint in the status line below the canvas says the mouse's rules.
  const touchHint =
    tool === "select"
      ? "Tap a landmark to select it, then drag it. Drag anywhere else to move the photograph; two fingers zoom."
      : tool === "delete"
        ? "Tap a landmark to remove it. Drag to move the photograph; two fingers zoom."
        : null;

  const affectedMetrics: Record<string, string[]> = {};
  for (const metric of ALL_METRICS) {
    for (const source of metric.sources) {
      (affectedMetrics[source] ??= []).push(metric.label);
    }
  }

  const visibleIds = new Set<string>(
    LANDMARK_CATALOG.filter((def) => def.views.includes(view) && !hiddenGroups.has(def.group)).map((def) => def.id),
  );
  for (const def of set?.customDefs ?? []) if (!hiddenGroups.has("custom")) visibleIds.add(def.id);

  const highlight = new Set<string>(selectedId ? [selectedId] : []);
  if (selectedId) {
    for (const pair of LANDMARK_CATALOG) {
      if (pair.mirrorOf === selectedId) highlight.add(pair.id);
      if (selectedId === pair.id && pair.mirrorOf) highlight.add(pair.mirrorOf);
    }
  }
  const pendingLabels = pending.map((landmarkId) => LANDMARK_BY_ID[landmarkId]?.name ?? landmarkId);

  // Annotated constructions: values are recomputed against the live resolver so a drag previews the
  // number as well as the geometry. `measurementOverlay` is the same function the analysis pages use.
  const measurementPrimitives: OverlayPrimitive[] = computation.measurements
    .filter((result) => result.measurement.view === view && result.measurement.visible)
    .flatMap((result) => {
      const overlay = measurementOverlay(liveResolver ? evaluateMeasurement(result.measurement, liveResolver) : result);
      if (!focusedMeasurementId || result.measurement.id === focusedMeasurementId) return overlay;
      // Isolating one measurement dims the others: geometry stays visible for context, values do not compete.
      return overlay.flatMap((primitive) =>
        primitive.kind === "label" ? [] : ([{ ...primitive, tone: "muted", label: undefined }] as OverlayPrimitive[]),
      );
    });

  // Every guide is built on each render: availability (missing landmarks) has to be known before the
  // user toggles it, and the constructions are cheap and pure.
  const guideStates =
    liveResolver && image
      ? guidesForView(view).map((guide) => ({
          guide,
          result: guide.build({ resolver: liveResolver, width: image.width, height: image.height }),
        }))
      : [];
  const guidePrimitives: OverlayPrimitive[] = guideStates
    .filter((state) => activeGuides.has(state.guide.id))
    .flatMap((state) => state.result.primitives);
  const activeCaptions = guideStates
    .filter((state) => activeGuides.has(state.guide.id) && state.result.caption)
    .map((state) => state.result.caption as string);

  // Metric focus: draw the construction the selected metric actually uses, against the live resolver.
  const focusDef = focusedMetricId ? (METRIC_BY_ID[focusedMetricId] ?? null) : null;
  const focusResult = focusDef
    ? (computation.resultsByView[view].find((result) => result.metricId === focusDef.id) ??
      [
        ...computation.resultsByView.front,
        ...computation.resultsByView.side,
        ...computation.resultsByView.threeQuarter,
      ].find((result) => result.metricId === focusDef.id))
    : undefined;
  let focusPrimitives: OverlayPrimitive[] = [];
  let focusHasConstruction = false;
  if (focusDef && liveResolver && focusDef.views.includes(view)) {
    try {
      const explicit = focusDef.overlay?.(liveResolver) ?? null;
      focusHasConstruction = !!explicit;
      if (explicit) {
        focusPrimitives = explicit.primitives;
      } else {
        // No dedicated overlay: show the source landmarks the metric declares, never an invented drawing.
        const points = focusDef.sources
          .map((landmarkId) => ({ id: landmarkId, point: liveResolver.get(landmarkId) }))
          .filter((entry): entry is { id: string; point: { x: number; y: number } } => !!entry.point);
        focusPrimitives = points.map((entry) => ({
          kind: "point" as const,
          at: entry.point,
          label: LANDMARK_BY_ID[entry.id]?.abbr ?? entry.id,
          tone: "accent" as const,
        }));
        if (points.length === 2) {
          focusPrimitives.push({
            kind: "segment",
            from: points[0].point,
            to: points[1].point,
            tone: "accent",
            dashed: true,
          });
        }
      }
    } catch {
      focusPrimitives = [];
      focusHasConstruction = false;
    }
  }

  /** Removes every text element and label from a primitive list (geometry only). */
  const withoutAnnotations = (primitives: OverlayPrimitive[]): OverlayPrimitive[] =>
    primitives.flatMap((primitive) =>
      primitive.kind === "label" ? [] : ([{ ...primitive, label: undefined }] as OverlayPrimitive[]),
    );

  const toggleGuide = (guideId: GuideId) =>
    setActiveGuides((current) => {
      const next = new Set(current);
      if (next.has(guideId)) next.delete(guideId);
      else next.add(guideId);
      return next;
    });

  const snapLabel = snapKindLabel(snapKind);

  const imageRotation = image?.transform.rotation ?? 0;
  const existingSignatures = new Set(analysis.measurements.filter((m) => m.view === view).map(measurementSignature));

  return (
    // `h-full` has nothing to resolve against (the shell is `min-h-screen`), so the page grew as tall as
    // the landmark list and the photograph was centred in a canvas far taller than the window. On wide
    // screens the editor fills the viewport below the 56 px top bar and the side panel scrolls on its own.
    <div
      className="flex min-h-0 flex-col lg:h-[calc(100vh-56px)]"
      data-testid="landmark-editor"
      data-view={view}
      data-detection={detecting ? "running" : detectRuns === 0 ? "idle" : (detectKind ?? "ok")}
      data-detection-runs={detectRuns}
      data-detection-delegate={set?.detection?.delegate ?? ""}
      data-can-undo={past.length > 0}
      data-can-redo={future.length > 0}
      data-tool={tool}
    >
      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-panel/60 px-3 py-2">
        <Link
          href={`/analysis/${id}`}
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
                onClick={() => setView(v)}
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
              onClick={() => {
                setTool(toolDef.id);
                setPending([]);
                setPlacingQueue([]);
              }}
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
            onClick={() => setTab("measure")}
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
          <IconButton label="Undo (⌘Z)" size="sm" onClick={undo} disabled={past.length === 0}>
            <Undo2 className="h-3.5 w-3.5" />
          </IconButton>
          <IconButton label="Redo (⇧⌘Z)" size="sm" onClick={redo} disabled={future.length === 0}>
            <Redo2 className="h-3.5 w-3.5" />
          </IconButton>
          <IconButton
            label={showLabels ? "Hide landmark labels" : "Show landmark labels"}
            size="sm"
            active={showLabels}
            onClick={() => setShowLabels((v) => !v)}
          >
            {showLabels ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          </IconButton>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void runDetection()}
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

      {placingAs && (
        <div
          className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-accent/30 bg-accent/[0.06] px-3 py-1.5 text-sm lg:flex-nowrap"
          data-testid="guided-placement"
          data-landmark-id={placingAs}
          data-remaining={placingQueue.length}
        >
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-accent" />
          <span className="min-w-0 flex-1 break-words text-ink lg:flex-initial">
            Placing <strong>{LANDMARK_BY_ID[placingAs]?.name ?? placingAs}</strong>
          </span>
          {/* Where the landmark is. Beside the canvas (`lg`) it is one line, cut to fit, as it was. Below
              that the four parts of this row stood as four columns, the description in one a few words
              wide — and cut all the same. There it is a line of its own, whole: it is the instruction. */}
          {placingDescription && (
            <>
              <span
                className="order-last basis-full leading-snug text-faint lg:hidden"
                data-testid="guided-placement-description"
              >
                {placingDescription}
              </span>
              <span className="hidden text-faint lg:inline">
                — {placingDescription.length > 110 ? `${placingDescription.slice(0, 110)}…` : placingDescription}
              </span>
            </>
          )}
          <span className="numeric ml-auto shrink-0 text-faint">{placingQueue.length} left</span>
          <IconButton label="Stop guided placement" size="xs" onClick={() => setPlacingQueue([])}>
            <X className="h-3 w-3" />
          </IconButton>
        </div>
      )}

      {/* geometry layers — guides are built from the same resolver the metrics use, so what is drawn is
          exactly the construction behind the numbers */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-line bg-panel/30 px-3 py-1.5">
        <span className="micro-label mr-0.5">Layers</span>
        {guideStates.map(({ guide, result }) => {
          const active = activeGuides.has(guide.id);
          const ready = result.primitives.length > 0;
          const missingLabel = result.missing
            .map((landmarkId) => LANDMARK_BY_ID[landmarkId]?.name ?? landmarkId)
            .join(", ");
          const title = ready
            ? `${guide.label} — ${guide.description}`
            : missingLabel
              ? `${guide.label} needs: ${missingLabel}.`
              : `${guide.label} is not available for this view yet.`;
          return (
            <button
              key={guide.id}
              type="button"
              onClick={() => toggleGuide(guide.id)}
              disabled={!ready}
              title={title}
              aria-pressed={active && ready}
              className={cn(
                "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs transition-colors",
                active && ready
                  ? "border-accent/50 bg-accent/10 text-accent"
                  : ready
                    ? "border-line text-muted hover:border-faint/60 hover:text-ink"
                    : "cursor-not-allowed border-line/60 text-faint",
              )}
            >
              <StatusDot tone={active && ready ? "good" : ready ? "neutral" : "warn"} />
              {guide.short}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setAnnotateGuides((value) => !value)}
          aria-pressed={annotateGuides}
          title="Show or hide values and names drawn on guides and the focused construction"
          className={cn(
            "rounded border px-1.5 py-0.5 text-xs transition-colors",
            annotateGuides ? "border-line text-muted hover:text-ink" : "border-line/60 text-faint hover:text-muted",
          )}
        >
          {annotateGuides ? "Values on" : "Values off"}
        </button>

        <div className="ml-auto flex items-center gap-1.5">
          {/* At every width: without it a phone showed a field that said "None", and not of what. */}
          <span className="text-xs text-faint" data-testid="metric-focus-label">
            Metric focus
          </span>
          <Select
            value={focusedMetricId ?? ""}
            onChange={(event) => setFocusedMetricId(event.target.value || null)}
            className="h-7 w-[190px] text-xs"
            aria-label="Focus a metric construction"
          >
            <option value="">None</option>
            {ALL_METRICS.filter((metric) => metric.views.includes(view)).map((metric) => (
              <option key={metric.id} value={metric.id}>
                {metric.label}
              </option>
            ))}
          </Select>
          <span className="hidden text-xs text-faint lg:inline">
            {measurementPrimitives.length > 0
              ? `${measurementPrimitives.length} annotation${measurementPrimitives.length === 1 ? "" : "s"}`
              : "No measurements yet"}
          </span>
        </div>
      </div>

      {focusDef && (
        <MetricFocusBanner
          definition={focusDef}
          result={focusResult}
          view={view}
          focusedView={focusResult?.view}
          hasConstruction={focusHasConstruction}
          onClear={() => setFocusedMetricId(null)}
          onOpenDetail={() => openMetricDetail(focusDef.id, view)}
        />
      )}

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[1fr_340px]">
        <div className="relative flex min-h-[420px] flex-col gap-2 p-2">
          {!image ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-line text-center">
              <Layers className="h-5 w-5 text-faint" />
              <div className="text-base text-muted">No {VIEW_LABEL[view].toLowerCase()} image in this analysis</div>
              <Link href="/new">
                <Button size="xs" variant="secondary">
                  Add an image
                </Button>
              </Link>
            </div>
          ) : (
            <EditorCanvas
              imageUrl={imageUrl}
              imageWidth={image.width}
              imageHeight={image.height}
              set={set}
              visibleIds={visibleIds}
              selectedId={selectedId}
              pendingIds={pending}
              highlightIds={highlight}
              primitives={[
                ...(annotateGuides ? focusPrimitives : withoutAnnotations(focusPrimitives)),
                ...(annotateGuides ? guidePrimitives : withoutAnnotations(guidePrimitives)),
                ...measurementPrimitives,
                ...snapPrimitives,
              ]}
              focusRequest={focusRequest}
              status={snapLabel ? `snapped · ${snapLabel}` : null}
              onViewportChange={setViewInfo}
              showLoupe
              // A finger hits the nearest landmark within reach — except while points are being placed:
              // a new point has to be able to go right next to an existing one.
              touchSlopPx={tool === "add" ? 0 : undefined}
              canDragPoints={tool === "select"}
              onDragEnd={() => {
                setSnapGuides(null);
                setSnapKind(null);
                commitDrag();
              }}
              onDragCancel={() => {
                setSnapGuides(null);
                setSnapKind(null);
                setDrag(null);
              }}
              rotation={imageRotation}
              showLabels={showLabels}
              drag={drag}
              onDragStart={(landmarkId) => {
                const point = set?.points[landmarkId];
                if (point) setDrag({ id: landmarkId, x: point.x, y: point.y });
              }}
              onDragMove={handleDragMove}
              onRotate={rotate}
              hint={canvasHint}
              touchHint={touchHint}
              onPointPointerDown={(landmarkId) => {
                if (activeTool.group === "measure") {
                  pickLandmark(landmarkId);
                  return false;
                }
                if (tool === "delete") {
                  removeLandmark(landmarkId);
                  return false;
                }
                setSelectedId(landmarkId);
                return tool === "select";
              }}
              onSurfaceClick={(point) => {
                if (tool === "add") {
                  if (placingAs) {
                    placeLandmark(placingAs, point);
                    setPlacingQueue((queue) => queue.slice(1));
                    return;
                  }
                  setCustomPoint(point);
                  setCustomName("");
                  return;
                }
                if (activeTool.group === "measure") {
                  toast.info("Pick a landmark", "Click an existing landmark dot to use it in the measurement.");
                  return;
                }
                setSelectedId(null);
              }}
            />
          )}

          {activeCaptions.length > 0 && (
            <div className="space-y-0.5 rounded-md border border-line/70 bg-panel/40 px-2 py-1 text-xs leading-relaxed text-faint">
              {activeCaptions.map((caption) => (
                // Wraps below `lg`: on one line a phone showed "…max deviation 11.4 pp from e…" and lost the end.
                <div key={caption} className="lg:truncate" title={caption} data-testid="overlay-caption">
                  {caption}
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-panel/60 px-2 py-1.5 text-xs">
            <StatusDot tone={missingCore.length === 0 ? "good" : "warn"} />
            <span className="text-muted">
              {missingCore.length === 0 ? "Core landmarks complete" : `${missingCore.length} core landmarks missing`}
            </span>
            {missingCore.length > 0 && (
              <button
                onClick={startGuidedPlacement}
                className="inline-flex items-center gap-1 rounded text-accent transition-colors hover:underline"
              >
                <Wand2 className="h-3 w-3" /> Place missing
              </button>
            )}
            <span className="ml-auto hidden items-center gap-1 text-faint sm:flex">
              <Command className="h-3 w-3" /> {activeTool.hint.split(".")[0]}.
            </span>
          </div>
        </div>

        <div className="flex min-h-0 flex-col border-l border-line bg-panel/40">
          <div className="flex border-b border-line">
            {(
              [
                { id: "landmarks" as PanelTab, label: "Landmarks" },
                { id: "measure" as PanelTab, label: "Measure" },
                { id: "quality" as PanelTab, label: "Quality" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                data-panel-tab={item.id}
                aria-pressed={tab === item.id}
                className={cn(
                  "flex-1 border-b-2 px-2 py-2 text-sm transition-colors",
                  tab === item.id ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink",
                )}
              >
                {item.label}
                {item.id === "measure" &&
                  computation.measurements.filter((m) => m.measurement.view === view).length > 0 && (
                    <span className="numeric ml-1 text-2xs text-faint">
                      {computation.measurements.filter((m) => m.measurement.view === view).length}
                    </span>
                  )}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-hidden">
            {tab === "landmarks" && (
              <LandmarkPanel
                set={set}
                view={view}
                selectedId={selectedId}
                onSelect={setSelectedId}
                onDelete={removeLandmark}
                onRestore={restoreLandmark}
                onPlace={placeByHand}
                onAllowDetection={allowDetection}
                hiddenGroups={hiddenGroups}
                onToggleGroup={(group) =>
                  setHiddenGroups((current) => {
                    const next = new Set(current);
                    if (next.has(group)) next.delete(group);
                    else next.add(group);
                    return next;
                  })
                }
                onNudge={(dx, dy) => nudge(dx, dy)}
                onFocus={centreOn}
                affectedMetrics={affectedMetrics}
              />
            )}
            {tab === "measure" && (
              <MeasurementPanel
                view={view}
                tool={tool}
                onToolSelect={(nextTool) => {
                  setTool(nextTool);
                  setPending([]);
                  setPlacingQueue([]);
                }}
                pending={pending}
                pendingLabels={pendingLabels}
                onCancelPending={() => setPending([])}
                results={computation.measurements
                  .filter((m) => m.measurement.view === view)
                  .map((m) => (liveResolver ? evaluateMeasurement(m.measurement, liveResolver) : m))}
                onRemove={removeMeasurement}
                onAddPreset={addPreset}
                existingSignatures={existingSignatures}
                focusedId={focusedMeasurementId}
                onFocus={setFocusedMeasurementId}
                onToggleVisible={toggleMeasurementVisible}
              />
            )}
            {tab === "quality" && (
              <QualityPanel
                report={image?.quality}
                onRecompute={() => void recomputeQuality()}
                recomputing={recomputing}
                onDetect={() => void runDetection()}
                detecting={detecting}
                detectError={detectError}
                detectHint={detectHint}
                detectReport={detectReport}
                detectKind={detectKind}
                detectorConfig={{
                  modelUrls: settings.detection.modelUrls.length ? settings.detection.modelUrls : undefined,
                  delegate: settings.detection.delegate,
                }}
                detection={set?.detection ?? null}
                hasLandmarks={Object.keys(set?.points ?? {}).length > 0}
                selfTest={selfTest}
                selfTesting={selfTesting}
                onSelfTest={() => void runSelfTest()}
              />
            )}
          </div>
        </div>
      </div>

      <Modal
        open={!!customPoint}
        onClose={() => setCustomPoint(null)}
        title="New custom landmark"
        description="Custom landmarks are available to your own formulas and measurements. They are never merged into the anatomical catalogue."
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setCustomPoint(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!customName.trim()}
              onClick={() => {
                if (!customPoint) return;
                const label = customName.trim();
                const landmarkId = `custom.${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${uid("x").slice(-4)}`;
                const current = useAnalysisStore.getState().active?.landmarkSets[view] ?? {
                  view,
                  points: {},
                  customDefs: [],
                };
                setPast((p) => [...p.slice(-49), current]);
                setFuture([]);
                setLandmarkSet(view, {
                  ...current,
                  points: { ...current.points, [landmarkId]: { ...customPoint, confidence: 1, source: "custom" } },
                  customDefs: [
                    ...current.customDefs,
                    { id: landmarkId, name: label, group: "custom", createdAt: Date.now() },
                  ],
                });
                setCustomPoint(null);
                setSelectedId(landmarkId);
                toast.success("Landmark added", `${label} can now be used in measurements and custom metrics.`);
              }}
            >
              Add landmark
            </Button>
          </>
        }
      >
        <Field label="Landmark name" hint="For example: “left alar crease” or “cervical point”.">
          <input
            value={customName}
            onChange={(event) => setCustomName(event.target.value)}
            autoFocus
            placeholder="Landmark name"
            className="w-full rounded border border-line bg-canvas px-2 py-1.5 text-base text-ink outline-none focus:border-accent/60"
          />
        </Field>
        {customPoint && (
          <div className="numeric mt-2 text-xs text-faint">
            x {customPoint.x.toFixed(1)} · y {customPoint.y.toFixed(1)}
          </div>
        )}
      </Modal>
    </div>
  );
};

export default function EditorPage() {
  const params = useParams<{ id: string }>();
  return (
    <AnalysisGuard id={params.id}>
      <EditorContent id={params.id} />
    </AnalysisGuard>
  );
}
