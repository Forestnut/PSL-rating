import * as React from "react";
import { ArrowLeft, ArrowRight, Camera, Check, RefreshCw, SkipForward, SlidersHorizontal, X } from "lucide-react";
import { Modal } from "@/components/ui/Overlay";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Indicators";
import { FileInput, SegmentedControl, Switch } from "@/components/ui/Controls";
import { detectLandmarks } from "@/lib/detection";
import { createVideoLandmarkerSession, type VideoLandmarkerSession } from "@/lib/videoDetection";
import {
  AUTO_CAPTURE_STABLE_FRAMES,
  SWEEP_STEPS,
  SWEEP_STEP_SPECS,
  evaluateGuidedFrame,
  evaluateSweepFrame,
  faceBoxFromPoints,
  nextStableCount,
  type CaptureMode,
  type GuidedEvaluation,
  type SweepStepId,
  type TurnDirection,
} from "@/lib/guidedCapture";
import { canvasToBlob, pixelStats } from "@/lib/image";
import { pickLocale, useLocale, type Locale } from "@/lib/i18n";
import { useSettingsStore } from "@/store/settings";
import { cn } from "@/lib/utils";
import type { HeadPose } from "@facelab/domain/analysis/types";
import { stabilizeLandmarkFrames, type LandmarkFrameInput } from "@facelab/domain/landmarks/stabilize";
import type { LandmarkSet } from "@facelab/domain/landmarks/types";

const STABILIZE_BUFFER_MAX = 8;
const CHECK_ORDER = ["face", "framing", "angle", "lighting", "sharpness"] as const;
const RING_TICKS = 60;

export interface GuidedCaptureItem {
  file: File;
  mode: CaptureMode;
  step?: SweepStepId;
  pose?: HeadPose | null;
  stabilizedSet?: LandmarkSet;
  stabilizedFrames?: number;
}

function getErrorName(error: unknown): string {
  if (error && typeof error === "object" && "name" in error && typeof error.name === "string") {
    return error.name;
  }
  return "";
}

/** Translates browser camera startup errors and insecure origins into plain-language recovery guidance. */
export function describeCameraError(
  error: unknown,
  isSecureContext: boolean = typeof window !== "undefined" ? (window.isSecureContext ?? true) : true,
  locale: Locale = "en",
): string {
  const L = (en: string, pl: string) => pickLocale(locale, { en, pl });
  if (!isSecureContext) {
    return L(
      "Live camera requires HTTPS (a secure connection). Open this page over https:// or localhost, or use Take photo with phone camera below.",
      "Kamera na żywo wymaga połączenia HTTPS. Otwórz stronę przez https:// lub localhost albo użyj przycisku zrobienia zdjęcia aparatem telefonu.",
    );
  }

  const name = getErrorName(error);
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
      return L(
        "Camera permission was denied or blocked. Tap Enable camera or Try camera again to allow access, check browser site permissions, or use Take photo with phone camera below.",
        "Dostęp do kamery został zablokowany. Zezwól na użycie kamery w przeglądarce lub użyj przycisku aparatu telefonu poniżej.",
      );
    case "NotFoundError":
    case "DevicesNotFoundError":
      return L(
        "No camera was found on this device. Connect a camera or use Take photo with phone camera below.",
        "Nie wykryto kamery na tym urządzeniu. Podłącz kamerę albo użyj przycisku aparatu telefonu poniżej.",
      );
    case "NotReadableError":
    case "TrackStartError":
      return L(
        "Your camera is already in use by another app or tab. Close the other app, then tap Try camera again.",
        "Kamera jest używana przez inną aplikację lub kartę. Zamknij ją i spróbuj ponownie.",
      );
    case "OverconstrainedError":
    case "ConstraintNotSatisfiedError":
      return L(
        "This camera could not match the requested resolution or lens. Tap Try camera again or switch front/rear camera.",
        "Kamera nie obsługuje wybranej rozdzielczości lub obiektywu. Spróbuj ponownie albo przełącz aparat.",
      );
    case "SecurityError":
      return L(
        "Camera access was blocked by browser security settings. Check site permissions or use Take photo with phone camera below.",
        "Dostęp do kamery zablokowały ustawienia bezpieczeństwa przeglądarki. Sprawdź uprawnienia strony lub użyj aparatu telefonu.",
      );
    case "AbortError":
      return L(
        "Camera startup was interrupted. Tap Try camera again or use Take photo with phone camera below.",
        "Uruchamianie kamery zostało przerwane. Spróbuj ponownie albo użyj aparatu telefonu poniżej.",
      );
    default:
      return L(
        "Could not start the camera. Tap Try camera again, check camera permissions, or use Take photo with phone camera below.",
        "Nie udało się uruchomić kamery. Spróbuj ponownie, sprawdź uprawnienia lub użyj aparatu telefonu poniżej.",
      );
  }
}

/** 60-tick radial Apple FaceID-style progress ring with directional head-turn arc cue. */
function FaceIdRing({
  progress,
  ready,
  captured,
  mode,
  direction = "center",
}: {
  progress: number;
  ready: boolean;
  captured: boolean;
  mode: CaptureMode;
  direction?: TurnDirection;
}) {
  const clamped = Math.max(0, Math.min(1, progress));
  const litTicks = captured ? RING_TICKS : Math.round(clamped * RING_TICKS);

  return (
    <svg
      viewBox="0 0 320 320"
      className="pointer-events-none absolute inset-0 m-auto h-[84%] w-[84%] max-w-[320px]"
      data-testid="faceid-ring"
      data-progress={clamped.toFixed(2)}
      data-direction={direction}
      aria-hidden
    >
      <circle cx="160" cy="160" r="144" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="1" />
      <ellipse
        cx="160"
        cy="160"
        rx={mode === "front" ? 90 : 78}
        ry="116"
        fill="none"
        stroke={captured ? "#34d399" : ready ? "#34d399" : "rgba(255,255,255,0.34)"}
        strokeWidth="1.5"
        strokeDasharray={ready || captured ? undefined : "5 7"}
        className="transition-colors duration-300"
      />
      {direction !== "center" && !captured && (
        <path
          d={direction === "left" ? "M 160 36 A 124 124 0 0 0 56 154" : "M 160 36 A 124 124 0 0 1 264 154"}
          fill="none"
          stroke={ready ? "#34d399" : "#38bdf8"}
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray="12 10"
          className="animate-pulse"
        />
      )}
      {Array.from({ length: RING_TICKS }, (_, idx) => {
        const angle = (idx / RING_TICKS) * Math.PI * 2 - Math.PI / 2;
        const inner = idx < litTicks ? 129 : 133;
        const outer = idx < litTicks ? 148 : 144;
        const x1 = 160 + Math.cos(angle) * inner;
        const y1 = 160 + Math.sin(angle) * inner;
        const x2 = 160 + Math.cos(angle) * outer;
        const y2 = 160 + Math.sin(angle) * outer;
        const active = idx < litTicks;
        return (
          <line
            key={idx}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke={active ? (captured || ready ? "#34d399" : "#38bdf8") : "rgba(255,255,255,0.22)"}
            strokeWidth={active ? 3.2 : 2}
            strokeLinecap="round"
            className="transition-all duration-150"
          />
        );
      })}
    </svg>
  );
}

export function GuidedCamera({
  open,
  initialMode = "front",
  inline = false,
  sweep = false,
  onCancel,
  onCapture,
  onSweepComplete,
}: {
  open: boolean;
  initialMode?: CaptureMode;
  /** Renders inline inside the Live Scan stage instead of inside a modal dialog. */
  inline?: boolean;
  /** Auto-advances through the 5-step multi-angle sweep: Front → 3/4 L → 3/4 R → Profile L → Profile R. */
  sweep?: boolean;
  onCancel: () => void;
  onCapture: (file: File, mode: CaptureMode, stabilizedSet?: LandmarkSet) => void | Promise<void>;
  onSweepComplete?: (captures: GuidedCaptureItem[]) => void | Promise<void>;
}) {
  const locale = useLocale();
  const L = React.useCallback(<T,>(en: T, pl: T): T => pickLocale(locale, { en, pl }), [locale]);

  const detection = useSettingsStore((s) => s.settings.detection);
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const videoSessionRef = React.useRef<VideoLandmarkerSession | null>(null);
  const frameBufferRef = React.useRef<LandmarkFrameInput[]>([]);
  const recentYawRef = React.useRef<number | null>(null);
  const busyCheckRef = React.useRef(false);
  const requestIdRef = React.useRef(0);
  const openRef = React.useRef(open);
  openRef.current = open;

  const [mode, setMode] = React.useState<CaptureMode>(initialMode);
  const [sweepStepIndex, setSweepStepIndex] = React.useState(0);
  const [facing, setFacing] = React.useState<"user" | "environment">("user");
  const [autoCapture, setAutoCapture] = React.useState(sweep || initialMode === "front");
  const [cameraError, setCameraError] = React.useState<string | null>(null);
  const [cameraReady, setCameraReady] = React.useState(false);
  const [startingCamera, setStartingCamera] = React.useState(false);
  const [evaluation, setEvaluation] = React.useState<GuidedEvaluation | null>(null);
  const [stableCount, setStableCount] = React.useState(0);
  const [livePose, setLivePose] = React.useState<HeadPose | null>(null);
  const [expressionIssues, setExpressionIssues] = React.useState<string[]>([]);
  const [bufferedFrames, setBufferedFrames] = React.useState(0);
  const [capturing, setCapturing] = React.useState(false);
  const [showAngles, setShowAngles] = React.useState(false);
  const [sweepCaptures, setSweepCaptures] = React.useState<GuidedCaptureItem[]>([]);
  const [flashDone, setFlashDone] = React.useState(false);

  const activeStep: SweepStepId = SWEEP_STEPS[sweepStepIndex] ?? "front";
  const activeSpec = SWEEP_STEP_SPECS[activeStep];
  const effectiveMode: CaptureMode = sweep ? activeSpec.mode : mode;
  const activeDirection: TurnDirection = sweep ? activeSpec.direction : mode === "side" ? "right" : "center";

  const modeOptions = React.useMemo(
    () => [
      { value: "front" as const, label: L("Front", "Przód") },
      { value: "side" as const, label: L("Side profile", "Profil boczny") },
    ],
    [L],
  );

  const stopStream = React.useCallback(() => {
    requestIdRef.current += 1;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
  }, []);

  const startCamera = React.useCallback(async () => {
    stopStream();
    const requestId = ++requestIdRef.current;

    setCameraError(null);
    setCameraReady(false);
    setStartingCamera(true);

    const isSecure = typeof window !== "undefined" ? (window.isSecureContext ?? true) : true;
    if (!isSecure) {
      if (requestIdRef.current === requestId) {
        setStartingCamera(false);
        setCameraError(describeCameraError(null, false, locale));
      }
      return;
    }

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      if (requestIdRef.current === requestId) {
        setStartingCamera(false);
        setCameraError(
          L(
            "Camera access is not available in this browser. Use Take photo with phone camera or choose an image file instead.",
            "Dostęp do kamery nie jest dostępny w tej przeglądarce. Użyj aparatu telefonu lub wybierz zdjęcie z galerii.",
          ),
        );
      }
      return;
    }

    const constraintsList: MediaStreamConstraints[] = [
      { video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
      { video: { facingMode: facing }, audio: false },
      { video: true, audio: false },
    ];

    let stream: MediaStream | null = null;
    let lastError: unknown = null;

    try {
      for (const constraints of constraintsList) {
        if (requestIdRef.current !== requestId || !openRef.current) return;
        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints);
          break;
        } catch (error: unknown) {
          lastError = error;
          const name = getErrorName(error);
          if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
            break;
          }
          streamRef.current?.getTracks().forEach((track) => track.stop());
          streamRef.current = null;
        }
      }

      if (requestIdRef.current !== requestId || !openRef.current) {
        stream?.getTracks().forEach((track) => track.stop());
        return;
      }

      if (!stream) {
        setCameraError(describeCameraError(lastError, isSecure, locale));
        return;
      }

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        void videoRef.current.play().catch(() => undefined);
      }
      setCameraReady(true);
    } finally {
      if (requestIdRef.current === requestId) {
        setStartingCamera(false);
      }
    }
  }, [facing, stopStream, locale, L]);

  React.useEffect(() => {
    if (!open) {
      stopStream();
      setCameraError(null);
      setStartingCamera(false);
      setSweepCaptures([]);
      setSweepStepIndex(0);
      setFlashDone(false);
      recentYawRef.current = null;
      return;
    }
    setMode(initialMode);
    setSweepStepIndex(0);
    setAutoCapture(sweep || initialMode === "front");
    setEvaluation(null);
    setStableCount(0);
    setSweepCaptures([]);
    setFlashDone(false);
    recentYawRef.current = null;
  }, [open, initialMode, sweep, stopStream]);

  React.useEffect(() => {
    if (!open) return;
    void startCamera();
    return () => {
      stopStream();
    };
  }, [open, startCamera, stopStream]);

  React.useEffect(() => {
    const video = videoRef.current;
    const stream = streamRef.current;
    if (video && stream && video.srcObject !== stream) {
      video.srcObject = stream;
      void video.play().catch(() => undefined);
    }
  }, [cameraReady, cameraError]);

  const finishSweep = React.useCallback(
    async (items: GuidedCaptureItem[]) => {
      stopStream();
      if (onSweepComplete) {
        await onSweepComplete(items);
      } else {
        for (const item of items) {
          await onCapture(item.file, item.mode, item.stabilizedSet);
        }
      }
      onCancel();
    },
    [onCancel, onCapture, onSweepComplete, stopStream],
  );

  const resetStepBuffer = React.useCallback(() => {
    setStableCount(0);
    setEvaluation(null);
    setLivePose(null);
    setExpressionIssues([]);
    frameBufferRef.current = [];
    recentYawRef.current = null;
    setBufferedFrames(0);
  }, []);

  const advanceSweepStep = React.useCallback(
    (nextIndex: number) => {
      resetStepBuffer();
      const target = SWEEP_STEPS[nextIndex];
      if (target) {
        setSweepStepIndex(nextIndex);
        setMode(SWEEP_STEP_SPECS[target].mode);
      }
    },
    [resetStepBuffer],
  );

  const skipStep = React.useCallback(() => {
    if (!sweep || capturing) return;
    if (sweepStepIndex >= SWEEP_STEPS.length - 1) {
      if (sweepCaptures.length > 0) void finishSweep(sweepCaptures);
      return;
    }
    advanceSweepStep(sweepStepIndex + 1);
  }, [sweep, capturing, sweepStepIndex, sweepCaptures, finishSweep, advanceSweepStep]);

  const handleFallbackFiles = React.useCallback(
    async (files: File[]) => {
      const file = files[0];
      if (!file || capturing) return;
      setCapturing(true);
      try {
        stopStream();
        await onCapture(file, effectiveMode);
        onCancel();
      } catch (error) {
        setCameraError(
          error instanceof Error ? error.message : L("Could not read photograph.", "Nie udało się odczytać zdjęcia."),
        );
      } finally {
        setCapturing(false);
      }
    },
    [capturing, effectiveMode, onCancel, onCapture, stopStream, L],
  );

  const captureFrame = React.useCallback(async () => {
    const video = videoRef.current;
    if (!video || video.videoWidth <= 0 || video.videoHeight <= 0 || capturing) return;
    setCapturing(true);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas 2D context is unavailable");
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await canvasToBlob(canvas, "image/jpeg", 0.92);
      const nameTag = sweep ? activeStep : effectiveMode;
      const file = new File([blob], `guided-${nameTag}-${Date.now()}.jpg`, { type: "image/jpeg" });

      const targetView = sweep ? activeSpec.targetView : effectiveMode;
      let stabilizedSet: LandmarkSet | undefined;
      let stabilizedFrames = 0;
      if (frameBufferRef.current.length >= 2) {
        const stabilized = stabilizeLandmarkFrames(frameBufferRef.current, { view: targetView });
        if (Object.keys(stabilized.points).length > 0) {
          stabilizedFrames = stabilized.usedFrameCount;
          stabilizedSet = {
            view: targetView,
            points: stabilized.points,
            customDefs: [],
            ...(stabilized.pose ? { pose: stabilized.pose } : {}),
            ...(stabilized.blendshapes ? { blendshapes: stabilized.blendshapes } : {}),
            ...(stabilized.mesh3d ? { mesh3d: stabilized.mesh3d } : {}),
            detection: { provider: "mediapipe", at: Date.now() },
          };
        }
      } else if (frameBufferRef.current.length === 1) {
        const single = frameBufferRef.current[0]!;
        if (Object.keys(single.points).length > 0) {
          stabilizedFrames = 1;
          stabilizedSet = {
            view: targetView,
            points: { ...single.points },
            customDefs: [],
            ...(single.pose ? { pose: single.pose } : {}),
            ...(single.blendshapes ? { blendshapes: single.blendshapes } : {}),
            ...(single.mesh3d
              ? { mesh3d: single.mesh3d.map(([x, y, z]) => [x, y, z] as [number, number, number]) }
              : {}),
            detection: { provider: "mediapipe", at: Date.now() },
          };
        }
      }

      const item: GuidedCaptureItem = {
        file,
        mode: effectiveMode,
        step: sweep ? activeStep : undefined,
        pose: livePose,
        stabilizedSet,
        stabilizedFrames,
      };

      if (sweep) {
        const nextList = [...sweepCaptures.filter((c) => c.step !== activeStep), item];
        setSweepCaptures(nextList);
        const isLast = sweepStepIndex >= SWEEP_STEPS.length - 1;
        if (isLast) {
          await finishSweep(nextList);
          return;
        }
        setFlashDone(true);
        resetStepBuffer();
        const nextIdx = sweepStepIndex + 1;
        window.setTimeout(() => {
          setFlashDone(false);
          advanceSweepStep(nextIdx);
        }, 520);
        return;
      }

      stopStream();
      await onCapture(file, effectiveMode, stabilizedSet);
      onCancel();
    } catch (error) {
      setCameraError(
        error instanceof Error
          ? error.message
          : L("Could not capture photograph.", "Nie udało się zapisać klatki z kamery."),
      );
    } finally {
      setCapturing(false);
    }
  }, [
    capturing,
    sweep,
    activeStep,
    activeSpec.targetView,
    effectiveMode,
    livePose,
    sweepCaptures,
    sweepStepIndex,
    finishSweep,
    resetStepBuffer,
    advanceSweepStep,
    stopStream,
    onCapture,
    onCancel,
    L,
  ]);

  const detectConfig = React.useMemo(
    () => ({
      modelUrls: detection.modelUrls.length ? detection.modelUrls : undefined,
      delegate: detection.delegate,
    }),
    [detection.modelUrls, detection.delegate],
  );

  React.useEffect(() => {
    if (!open || !cameraReady || cameraError || capturing) return;
    let active = true;
    let sessionFailed = false;
    frameBufferRef.current = [];
    recentYawRef.current = null;
    setBufferedFrames(0);
    setLivePose(null);
    setExpressionIssues([]);

    const ensureVideoSession = async (): Promise<VideoLandmarkerSession | null> => {
      if (videoSessionRef.current) return videoSessionRef.current;
      if (sessionFailed) return null;
      try {
        const session = await createVideoLandmarkerSession(detectConfig);
        if (!active) {
          session.dispose();
          return null;
        }
        videoSessionRef.current = session;
        return session;
      } catch {
        sessionFailed = true;
        return null;
      }
    };

    const normalizeMirrorPose = (pose: HeadPose | null): HeadPose | null => {
      if (!pose) return null;
      // Front-facing preview is mirrored (-scale-x-100); invert yaw so screen-left turns read negative.
      return facing === "user" ? { ...pose, yaw: -pose.yaw } : pose;
    };

    const pushBuffer = (frame: {
      points: LandmarkSet["points"];
      pose: HeadPose | null;
      blendshapes?: Record<string, number>;
      mesh3d?: [number, number, number][];
      timestampMs: number;
    }) => {
      const buf = frameBufferRef.current;
      buf.push(frame);
      if (buf.length > STABILIZE_BUFFER_MAX) buf.shift();
      setBufferedFrames(buf.length);
    };

    const inspect = async () => {
      const video = videoRef.current;
      if (!video || video.videoWidth <= 0 || video.videoHeight <= 0 || busyCheckRef.current) return;
      busyCheckRef.current = true;
      let bitmap: ImageBitmap | null = null;
      try {
        bitmap = await createImageBitmap(video);
        const stats = pixelStats(bitmap);

        // Single-shot side mode stays manual so existing modal behavior is unchanged.
        if (!sweep && effectiveMode === "side") {
          const next = evaluateGuidedFrame({ mode: "side", faceCount: 0, box: null, pose: null, stats });
          if (active) {
            setEvaluation(next);
            setStableCount(0);
            setLivePose(null);
            setExpressionIssues([]);
          }
          return;
        }

        const targetView = sweep ? activeSpec.targetView : "front";
        const session = await ensureVideoSession();
        if (session && active) {
          const frame = session.detectFrame(video, performance.now(), targetView);
          if (frame) {
            const box = faceBoxFromPoints(Object.values(frame.points), frame.width, frame.height);
            const displayPose = normalizeMirrorPose(frame.pose);
            if (displayPose && Number.isFinite(displayPose.yaw)) {
              recentYawRef.current = displayPose.yaw;
            }
            const next = sweep
              ? evaluateSweepFrame(activeStep, {
                  faceCount: frame.faceCount,
                  box,
                  pose: displayPose,
                  stats,
                  detectorAvailable: true,
                  recentYawDeg: recentYawRef.current,
                  locale,
                })
              : evaluateGuidedFrame({
                  mode: effectiveMode,
                  faceCount: frame.faceCount,
                  box,
                  pose: displayPose,
                  stats,
                  detectorAvailable: true,
                });
            const neutralOk = activeStep === "front" || !sweep ? frame.assessment.neutralExpression : true;
            const ready = next.ready && neutralOk;
            // Buffer frames when ready, or whenever a valid face is tracked in 3/4/side sweep steps.
            if (ready || (sweep && frame.faceCount === 1 && Object.keys(frame.points).length > 10)) {
              pushBuffer({
                points: frame.points,
                pose: frame.pose,
                blendshapes: frame.blendshapes,
                mesh3d: frame.mesh3d,
                timestampMs: frame.timestampMs,
              });
            }
            setLivePose(displayPose);
            setExpressionIssues(activeStep === "front" || !sweep ? frame.assessment.expressionIssues : []);
            setEvaluation({ ...next, ready });
            setStableCount((current) => nextStableCount(current, ready));
            return;
          }
          if (sweep) {
            // No face in this frame — allow profile-lock assist when the user already rotated past ±38°.
            const next = evaluateSweepFrame(activeStep, {
              faceCount: 0,
              box: null,
              pose: null,
              stats,
              detectorAvailable: true,
              recentYawDeg: recentYawRef.current,
              locale,
            });
            setLivePose(null);
            setExpressionIssues([]);
            setEvaluation(next);
            setStableCount((current) => nextStableCount(current, next.ready));
            return;
          }
        }

        try {
          const result = await detectLandmarks(bitmap, targetView, detectConfig);
          const box = faceBoxFromPoints(Object.values(result.points), bitmap.width, bitmap.height);
          const displayPose = normalizeMirrorPose(result.pose);
          if (displayPose && Number.isFinite(displayPose.yaw)) {
            recentYawRef.current = displayPose.yaw;
          }
          const next = sweep
            ? evaluateSweepFrame(activeStep, {
                faceCount: result.faceCount ?? (Object.keys(result.points).length > 0 ? 1 : 0),
                box,
                pose: displayPose,
                stats,
                detectorAvailable: true,
                recentYawDeg: recentYawRef.current,
                locale,
              })
            : evaluateGuidedFrame({
                mode: effectiveMode,
                faceCount: result.faceCount ?? (Object.keys(result.points).length > 0 ? 1 : 0),
                box,
                pose: displayPose,
                stats,
                detectorAvailable: true,
              });
          if (!active) return;
          if (next.ready || (sweep && Object.keys(result.points).length > 10)) {
            pushBuffer({
              points: result.points,
              pose: result.pose,
              blendshapes: result.blendshapes,
              mesh3d: result.mesh3d,
              timestampMs: performance.now(),
            });
          }
          setLivePose(displayPose);
          setExpressionIssues([]);
          setEvaluation(next);
          setStableCount((current) => nextStableCount(current, next.ready));
        } catch (error: unknown) {
          if (!active) return;
          const noFace = Boolean(error && typeof error === "object" && (error as { code?: string }).code === "no-face");
          const next = sweep
            ? evaluateSweepFrame(activeStep, {
                faceCount: 0,
                box: null,
                pose: null,
                stats,
                detectorAvailable: noFace,
                recentYawDeg: recentYawRef.current,
                locale,
              })
            : evaluateGuidedFrame({
                mode: effectiveMode,
                faceCount: 0,
                box: null,
                pose: null,
                stats,
                detectorAvailable: noFace,
              });
          setLivePose(null);
          setExpressionIssues([]);
          setEvaluation(next);
          setStableCount((current) => (sweep && next.ready ? nextStableCount(current, true) : 0));
        }
      } catch {
        // Ignore transient frame decode failures while camera settles.
      } finally {
        bitmap?.close?.();
        busyCheckRef.current = false;
      }
    };

    const timer = window.setInterval(() => void inspect(), 340);
    return () => {
      active = false;
      window.clearInterval(timer);
      videoSessionRef.current?.dispose();
      videoSessionRef.current = null;
    };
  }, [
    open,
    cameraReady,
    cameraError,
    capturing,
    effectiveMode,
    sweep,
    activeStep,
    activeSpec.targetView,
    facing,
    locale,
    detectConfig,
  ]);

  React.useEffect(() => {
    const allowAuto = sweep || effectiveMode === "front";
    if (open && allowAuto && autoCapture && stableCount >= AUTO_CAPTURE_STABLE_FRAMES && !capturing) {
      void captureFrame();
    }
  }, [open, sweep, effectiveMode, autoCapture, stableCount, capturing, captureFrame]);

  const changeMode = (nextMode: CaptureMode) => {
    setMode(nextMode);
    setAutoCapture(nextMode === "front");
    resetStepBuffer();
  };

  if (!open) return null;

  const frontDone = sweepCaptures.some((c) => c.step === "front" || c.mode === "front");
  const canAutoCapture = sweep || effectiveMode === "front";
  const ringProgress = canAutoCapture
    ? Math.max(evaluation?.ready ? 0.25 : 0.06, stableCount / AUTO_CAPTURE_STABLE_FRAMES)
    : cameraReady
      ? 0.55
      : 0;

  const nextSpec = sweepStepIndex < SWEEP_STEPS.length - 1 ? SWEEP_STEP_SPECS[SWEEP_STEPS[sweepStepIndex + 1]!] : null;
  const statusPrompt = flashDone
    ? nextSpec
      ? L(`Saved! Now turn gently to ${nextSpec.labelEn}`, `Zapisano! Teraz obróć głowę: ${nextSpec.labelPl}`)
      : L("Scan complete!", "Skan zakończony!")
    : expressionIssues.length > 0
      ? L(`Relax your expression (${expressionIssues.join(", ")})`, `Rozluźnij twarz (${expressionIssues.join(", ")})`)
      : evaluation
        ? evaluation.prompt
        : sweep
          ? L(`Align your face for ${activeSpec.labelEn}`, `Ustaw twarz: ${activeSpec.labelPl}`)
          : effectiveMode === "front"
            ? L("Center your face in the ring", "Ustaw twarz w środku pierścienia")
            : L("Turn gently 90° to the side and tap capture", "Obróć głowę o 90° bokiem i zrób zdjęcie");

  const body = (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {!sweep ? (
          <SegmentedControl value={mode} options={modeOptions} onChange={changeMode} size="sm" />
        ) : (
          <span className="text-xs font-medium text-muted">
            {L(
              `Step ${sweepStepIndex + 1} of ${SWEEP_STEPS.length} · ${activeSpec.labelEn}`,
              `Krok ${sweepStepIndex + 1} z ${SWEEP_STEPS.length} · ${activeSpec.labelPl}`,
            )}
          </span>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {canAutoCapture && (
            <Switch
              checked={autoCapture}
              onChange={setAutoCapture}
              label={L("Auto-capture when ready", "Auto-zdjęcie gdy gotowe")}
            />
          )}
          <Button
            size="xs"
            variant="ghost"
            className="min-h-[40px] sm:min-h-0"
            onClick={() => setShowAngles((prev) => !prev)}
            leadingIcon={<SlidersHorizontal className="h-3.5 w-3.5" />}
          >
            {L("Angles", "Kąty")}
          </Button>
          <Button
            size="xs"
            variant="secondary"
            className="min-h-[40px] sm:min-h-0"
            onClick={() => setFacing((prev) => (prev === "user" ? "environment" : "user"))}
            leadingIcon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            {facing === "user" ? L("Rear camera", "Tylna kamera") : L("Front camera", "Przednia kamera")}
          </Button>
        </div>
      </div>

      {sweep && (
        <div
          className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-1 text-xs font-medium sm:justify-center"
          data-testid="sweep-steps"
        >
          {SWEEP_STEPS.map((stepId, idx) => {
            const spec = SWEEP_STEP_SPECS[stepId];
            const done = sweepCaptures.some((c) => c.step === stepId);
            const isCurrent = idx === sweepStepIndex;
            return (
              <React.Fragment key={stepId}>
                <span
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-3 py-1.5",
                    done ? "bg-good/15 text-good" : isCurrent ? "bg-ink text-canvas" : "bg-raised text-muted",
                  )}
                >
                  {done ? <Check className="h-3.5 w-3.5" aria-hidden /> : <span>{idx + 1}</span>}
                  {L(spec.labelEn, spec.labelPl)}
                </span>
                {idx < SWEEP_STEPS.length - 1 && <ArrowRight className="h-3 w-3 shrink-0 text-faint" aria-hidden />}
              </React.Fragment>
            );
          })}
        </div>
      )}

      {cameraError ? (
        <div role="alert" className="space-y-3 rounded-2xl border border-warn/40 bg-warn/[0.08] p-4 text-sm text-ink">
          <p className="leading-relaxed text-muted">{cameraError}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={() => void startCamera()}
              disabled={capturing}
              leadingIcon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              {L("Try camera again", "Spróbuj ponownie")}
            </Button>
            <FileInput
              variant="button"
              accept="image/*"
              capture={facing}
              label={L("Take photo with phone camera", "Zrób zdjęcie aparatem telefonu")}
              icon={<Camera className="h-4 w-4" />}
              disabled={capturing}
              onFiles={(files) => void handleFallbackFiles(files)}
            />
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="relative mx-auto aspect-[3/4] max-h-[58vh] w-full max-w-sm overflow-hidden rounded-3xl bg-[#07080c] shadow-pop">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className={cn("h-full w-full object-cover", facing === "user" && "-scale-x-100")}
            />

            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_44%,rgba(7,8,12,0.72)_100%)]"
            />

            <FaceIdRing
              progress={ringProgress}
              ready={Boolean(evaluation?.ready)}
              captured={flashDone}
              mode={effectiveMode}
              direction={activeDirection}
            />

            {cameraReady && activeDirection === "left" && (
              <div className="pointer-events-none absolute inset-y-0 left-4 flex items-center" aria-hidden>
                <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/25 bg-black/50 text-white backdrop-blur-md">
                  <ArrowLeft className="h-5 w-5 animate-pulse" />
                </span>
              </div>
            )}

            {cameraReady && activeDirection === "right" && (
              <div className="pointer-events-none absolute inset-y-0 right-4 flex items-center" aria-hidden>
                <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/25 bg-black/50 text-white backdrop-blur-md">
                  <ArrowRight className="h-5 w-5 animate-pulse" />
                </span>
              </div>
            )}

            {!cameraReady && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/80 p-5 text-center">
                <p className="max-w-xs text-sm leading-relaxed text-white">
                  {startingCamera
                    ? L(
                        "Starting camera… Allow permission if prompted, or tap Enable camera.",
                        "Uruchamianie kamery… Zezwól na dostęp lub kliknij Włącz kamerę.",
                      )
                    : L(
                        "Tap Enable camera to allow live preview, or use your phone camera below.",
                        "Kliknij Włącz kamerę, aby uruchomić podgląd na żywo, albo użyj aparatu telefonu poniżej.",
                      )}
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => void startCamera()}
                  disabled={capturing}
                  leadingIcon={<Camera className="h-3.5 w-3.5" />}
                >
                  {L("Enable camera", "Włącz kamerę")}
                </Button>
              </div>
            )}

            {cameraReady && showAngles && livePose && (
              <div
                className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-center justify-between gap-1.5"
                data-testid="guided-pose-hud"
              >
                <span className="rounded-lg bg-black/75 px-2 py-1 text-xs font-medium text-white backdrop-blur-md">
                  {`Yaw ${Math.round(livePose.yaw)}° · Pitch ${Math.round(livePose.pitch)}° · Roll ${Math.round(livePose.roll)}°`}
                </span>
                {bufferedFrames > 0 && (
                  <span className="rounded-lg bg-emerald-950/90 px-2 py-1 text-xs font-medium text-emerald-300">
                    {`${bufferedFrames}/${STABILIZE_BUFFER_MAX}`}
                  </span>
                )}
              </div>
            )}

            {cameraReady && (
              <div className="absolute inset-x-3 bottom-3 rounded-2xl border border-white/15 bg-black/70 px-3.5 py-2.5 text-center text-sm font-medium text-white backdrop-blur-md">
                <span>{statusPrompt}</span>
                {canAutoCapture && autoCapture && stableCount > 0 && stableCount < AUTO_CAPTURE_STABLE_FRAMES && (
                  <span className="ml-2 text-xs text-emerald-300">{`(${stableCount}/${AUTO_CAPTURE_STABLE_FRAMES})`}</span>
                )}
              </div>
            )}
          </div>

          {!cameraReady && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              <FileInput
                variant="button"
                accept="image/*"
                capture={facing}
                label={L("Take photo with phone camera", "Zrób zdjęcie aparatem telefonu")}
                icon={<Camera className="h-4 w-4" />}
                disabled={capturing}
                onFiles={(files) => void handleFallbackFiles(files)}
              />
            </div>
          )}
        </div>
      )}

      {evaluation && (
        <div className="flex flex-wrap justify-center gap-1.5" data-testid="guided-checks">
          {CHECK_ORDER.map((id) => {
            const check = evaluation.checks[id];
            return (
              <Badge key={id} tone={check.ok ? "good" : "warn"}>
                {check.label}
              </Badge>
            );
          })}
        </div>
      )}
    </div>
  );

  const actions = (
    <>
      <Button
        variant="ghost"
        className="min-h-[44px] sm:min-h-0"
        onClick={onCancel}
        disabled={capturing}
        leadingIcon={inline ? <X className="h-4 w-4" /> : undefined}
      >
        {L("Cancel", "Anuluj")}
      </Button>
      {sweep && frontDone && sweepStepIndex < SWEEP_STEPS.length - 1 && (
        <Button
          variant="ghost"
          className="min-h-[44px] sm:min-h-0"
          onClick={skipStep}
          disabled={capturing}
          leadingIcon={<SkipForward className="h-4 w-4" />}
        >
          {L("Skip angle", "Pomiń kąt")}
        </Button>
      )}
      {sweep && frontDone && (
        <Button
          variant="secondary"
          className="min-h-[44px] sm:min-h-0"
          onClick={() => void finishSweep(sweepCaptures)}
          disabled={capturing}
        >
          {L(`Finish (${sweepCaptures.length})`, `Zakończ (${sweepCaptures.length})`)}
        </Button>
      )}
      <Button
        variant="primary"
        className="min-h-[44px] sm:min-h-0"
        onClick={() => void captureFrame()}
        disabled={!cameraReady || Boolean(cameraError) || capturing}
        loading={capturing}
        leadingIcon={<Camera className="h-4 w-4" />}
      >
        {sweep ? L(`Capture ${activeSpec.labelEn}`, `Zapisz: ${activeSpec.labelPl}`) : L("Take photo", "Zrób zdjęcie")}
      </Button>
    </>
  );

  if (inline) {
    return (
      <div
        className="space-y-4 rounded-3xl border border-line/85 bg-panel p-4 shadow-panel sm:p-6"
        data-testid="guided-camera-inline"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-ink">{L("Live face scan", "Skan twarzy na żywo")}</h2>
            <p className="text-xs text-muted">
              {L(
                "Runs privately on this device. Nothing is uploaded.",
                "Działa prywatnie na tym urządzeniu. Nic nie jest wysyłane.",
              )}
            </p>
          </div>
          <Badge tone="good">{L("100% local", "100% lokalnie")}</Badge>
        </div>
        {body}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-4">{actions}</div>
      </div>
    );
  }

  return (
    <Modal
      open={open}
      onClose={onCancel}
      size="lg"
      title={L("Guided camera", "Kamera z prowadzeniem")}
      description={L(
        "Everything runs on this device. Nothing is sent anywhere.",
        "Wszystko działa lokalnie na tym urządzeniu. Nic nie trafia do sieci.",
      )}
      footer={actions}
    >
      {body}
    </Modal>
  );
}
