import * as React from "react";
import { Camera, RefreshCw } from "lucide-react";
import { Modal } from "@/components/ui/Overlay";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Indicators";
import { FileInput, SegmentedControl, Switch } from "@/components/ui/Controls";
import { detectLandmarks } from "@/lib/detection";
import { createVideoLandmarkerSession, type VideoLandmarkerSession } from "@/lib/videoDetection";
import {
  AUTO_CAPTURE_STABLE_FRAMES,
  evaluateGuidedFrame,
  faceBoxFromPoints,
  nextStableCount,
  type CaptureMode,
  type GuidedEvaluation,
} from "@/lib/guidedCapture";
import { canvasToBlob, pixelStats } from "@/lib/image";
import { useSettingsStore } from "@/store/settings";
import { cn } from "@/lib/utils";
import type { HeadPose } from "@facelab/domain/analysis/types";
import { stabilizeLandmarkFrames, type LandmarkFrameInput } from "@facelab/domain/landmarks/stabilize";
import type { LandmarkSet } from "@facelab/domain/landmarks/types";

const STABILIZE_BUFFER_MAX = 8;

const MODE_OPTIONS = [
  { value: "front" as const, label: "Front" },
  { value: "side" as const, label: "Side profile" },
];

const CHECK_ORDER = ["face", "framing", "angle", "lighting", "sharpness"] as const;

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
): string {
  if (!isSecureContext) {
    return "Live camera requires HTTPS (a secure connection). Open this page over https:// or localhost, or use Take photo with phone camera below.";
  }

  const name = getErrorName(error);
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
      return "Camera permission was denied or blocked. Tap Enable camera or Try camera again to allow access, check browser site permissions, or use Take photo with phone camera below.";
    case "NotFoundError":
    case "DevicesNotFoundError":
      return "No camera was found on this device. Connect a camera or use Take photo with phone camera below.";
    case "NotReadableError":
    case "TrackStartError":
      return "Your camera is already in use by another app or tab. Close the other app, then tap Try camera again.";
    case "OverconstrainedError":
    case "ConstraintNotSatisfiedError":
      return "This camera could not match the requested resolution or lens. Tap Try camera again or switch front/rear camera.";
    case "SecurityError":
      return "Camera access was blocked by browser security settings. Check site permissions or use Take photo with phone camera below.";
    case "AbortError":
      return "Camera startup was interrupted. Tap Try camera again or use Take photo with phone camera below.";
    default:
      return "Could not start the camera. Tap Try camera again, check camera permissions, or use Take photo with phone camera below.";
  }
}

export function GuidedCamera({
  open,
  initialMode = "front",
  onCancel,
  onCapture,
}: {
  open: boolean;
  initialMode?: CaptureMode;
  onCancel: () => void;
  onCapture: (file: File, mode: CaptureMode, stabilizedSet?: LandmarkSet) => void | Promise<void>;
}) {
  const detection = useSettingsStore((s) => s.settings.detection);
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const videoSessionRef = React.useRef<VideoLandmarkerSession | null>(null);
  const frameBufferRef = React.useRef<LandmarkFrameInput[]>([]);
  const busyCheckRef = React.useRef(false);
  const requestIdRef = React.useRef(0);
  const openRef = React.useRef(open);
  openRef.current = open;

  const [mode, setMode] = React.useState<CaptureMode>(initialMode);
  const [facing, setFacing] = React.useState<"user" | "environment">("user");
  const [autoCapture, setAutoCapture] = React.useState(initialMode === "front");
  const [cameraError, setCameraError] = React.useState<string | null>(null);
  const [cameraReady, setCameraReady] = React.useState(false);
  const [startingCamera, setStartingCamera] = React.useState(false);
  const [evaluation, setEvaluation] = React.useState<GuidedEvaluation | null>(null);
  const [stableCount, setStableCount] = React.useState(0);
  const [livePose, setLivePose] = React.useState<HeadPose | null>(null);
  const [expressionIssues, setExpressionIssues] = React.useState<string[]>([]);
  const [bufferedFrames, setBufferedFrames] = React.useState(0);
  const [capturing, setCapturing] = React.useState(false);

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
        setCameraError(describeCameraError(null, false));
      }
      return;
    }

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      if (requestIdRef.current === requestId) {
        setStartingCamera(false);
        setCameraError(
          "Camera access is not available in this browser. Use Take photo with phone camera or choose an image file instead.",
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
        setCameraError(describeCameraError(lastError, isSecure));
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
  }, [facing, stopStream]);

  React.useEffect(() => {
    if (!open) {
      stopStream();
      setCameraError(null);
      setStartingCamera(false);
      return;
    }
    setMode(initialMode);
    setAutoCapture(initialMode === "front");
    setEvaluation(null);
    setStableCount(0);
  }, [open, initialMode, stopStream]);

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

  const handleFallbackFiles = React.useCallback(
    async (files: File[]) => {
      const file = files[0];
      if (!file || capturing) return;
      setCapturing(true);
      try {
        stopStream();
        await onCapture(file, mode);
        onCancel();
      } catch (error) {
        setCameraError(error instanceof Error ? error.message : "Could not read photograph.");
      } finally {
        setCapturing(false);
      }
    },
    [capturing, mode, onCancel, onCapture, stopStream],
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
      const file = new File([blob], `guided-${mode}-${Date.now()}.jpg`, { type: "image/jpeg" });

      let stabilizedSet: LandmarkSet | undefined;
      if (mode === "front" && frameBufferRef.current.length >= 2) {
        const stabilized = stabilizeLandmarkFrames(frameBufferRef.current, { view: "front" });
        if (Object.keys(stabilized.points).length > 0) {
          stabilizedSet = {
            view: "front",
            points: stabilized.points,
            customDefs: [],
            ...(stabilized.pose ? { pose: stabilized.pose } : {}),
            ...(stabilized.blendshapes ? { blendshapes: stabilized.blendshapes } : {}),
            ...(stabilized.mesh3d ? { mesh3d: stabilized.mesh3d } : {}),
            detection: { provider: "mediapipe", at: Date.now() },
          };
        }
      }

      stopStream();
      await onCapture(file, mode, stabilizedSet);
      onCancel();
    } catch (error) {
      setCameraError(error instanceof Error ? error.message : "Could not capture photograph.");
    } finally {
      setCapturing(false);
    }
  }, [capturing, mode, onCancel, onCapture, stopStream]);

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

    const inspect = async () => {
      const video = videoRef.current;
      if (!video || video.videoWidth <= 0 || video.videoHeight <= 0 || busyCheckRef.current) return;
      busyCheckRef.current = true;
      let bitmap: ImageBitmap | null = null;
      try {
        bitmap = await createImageBitmap(video);
        const stats = pixelStats(bitmap);
        if (mode === "side") {
          const next = evaluateGuidedFrame({ mode, faceCount: 0, box: null, pose: null, stats });
          if (active) {
            setEvaluation(next);
            setStableCount(0);
            setLivePose(null);
            setExpressionIssues([]);
          }
          return;
        }

        const session = await ensureVideoSession();
        if (session && active) {
          const frame = session.detectFrame(video, performance.now(), "front");
          if (frame) {
            const box = faceBoxFromPoints(Object.values(frame.points), frame.width, frame.height);
            const next = evaluateGuidedFrame({
              mode,
              faceCount: frame.faceCount,
              box,
              pose: frame.pose,
              stats,
              detectorAvailable: true,
            });
            const neutralOk = frame.assessment.neutralExpression;
            const ready = next.ready && neutralOk;
            if (ready) {
              const buf = frameBufferRef.current;
              buf.push({
                points: frame.points,
                pose: frame.pose,
                blendshapes: frame.blendshapes,
                mesh3d: frame.mesh3d,
                timestampMs: frame.timestampMs,
              });
              if (buf.length > STABILIZE_BUFFER_MAX) buf.shift();
              setBufferedFrames(buf.length);
            }
            setLivePose(frame.pose);
            setExpressionIssues(frame.assessment.expressionIssues);
            setEvaluation({ ...next, ready });
            setStableCount((current) => nextStableCount(current, ready));
            return;
          }
        }

        try {
          const result = await detectLandmarks(bitmap, "front", detectConfig);
          const box = faceBoxFromPoints(Object.values(result.points), bitmap.width, bitmap.height);
          const next = evaluateGuidedFrame({
            mode,
            faceCount: result.faceCount ?? (Object.keys(result.points).length > 0 ? 1 : 0),
            box,
            pose: result.pose,
            stats,
            detectorAvailable: true,
          });
          if (!active) return;
          if (next.ready) {
            const buf = frameBufferRef.current;
            buf.push({
              points: result.points,
              pose: result.pose,
              blendshapes: result.blendshapes,
              mesh3d: result.mesh3d,
              timestampMs: performance.now(),
            });
            if (buf.length > STABILIZE_BUFFER_MAX) buf.shift();
            setBufferedFrames(buf.length);
          }
          setLivePose(result.pose);
          setExpressionIssues([]);
          setEvaluation(next);
          setStableCount((current) => nextStableCount(current, next.ready));
        } catch (error: unknown) {
          if (!active) return;
          const noFace = Boolean(error && typeof error === "object" && (error as { code?: string }).code === "no-face");
          const next = evaluateGuidedFrame({
            mode,
            faceCount: 0,
            box: null,
            pose: null,
            stats,
            detectorAvailable: noFace,
          });
          setLivePose(null);
          setExpressionIssues([]);
          setEvaluation(next);
          setStableCount(0);
        }
      } catch {
        // Ignore transient frame decode failures while camera settles.
      } finally {
        bitmap?.close?.();
        busyCheckRef.current = false;
      }
    };

    const timer = window.setInterval(() => void inspect(), 380);
    return () => {
      active = false;
      window.clearInterval(timer);
      videoSessionRef.current?.dispose();
      videoSessionRef.current = null;
    };
  }, [open, cameraReady, cameraError, capturing, mode, detectConfig]);

  React.useEffect(() => {
    if (open && mode === "front" && autoCapture && stableCount >= AUTO_CAPTURE_STABLE_FRAMES && !capturing) {
      void captureFrame();
    }
  }, [open, mode, autoCapture, stableCount, capturing, captureFrame]);

  const changeMode = (nextMode: CaptureMode) => {
    setMode(nextMode);
    setAutoCapture(nextMode === "front");
    setStableCount(0);
    setEvaluation(null);
    setLivePose(null);
    setExpressionIssues([]);
    frameBufferRef.current = [];
    setBufferedFrames(0);
  };

  return (
    <Modal
      open={open}
      onClose={onCancel}
      size="lg"
      title="Guided camera"
      description="Everything runs on this device. Nothing is sent anywhere."
      footer={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={capturing}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => void captureFrame()}
            disabled={!cameraReady || Boolean(cameraError) || capturing}
            loading={capturing}
            leadingIcon={<Camera className="h-4 w-4" />}
          >
            Take photo
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SegmentedControl value={mode} options={MODE_OPTIONS} onChange={changeMode} size="sm" />
          <div className="flex items-center gap-3">
            {mode === "front" && (
              <Switch checked={autoCapture} onChange={setAutoCapture} label="Auto-capture when ready" />
            )}
            <Button
              size="xs"
              variant="secondary"
              onClick={() => setFacing((prev) => (prev === "user" ? "environment" : "user"))}
              leadingIcon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              {facing === "user" ? "Rear camera" : "Front camera"}
            </Button>
          </div>
        </div>

        {cameraError ? (
          <div role="alert" className="space-y-3 rounded-xl border border-warn/40 bg-warn/[0.08] p-4 text-sm text-ink">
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
                Try camera again
              </Button>
              <FileInput
                variant="button"
                accept="image/*"
                capture={facing}
                label="Take photo with phone camera"
                icon={<Camera className="h-4 w-4" />}
                disabled={capturing}
                onFiles={(files) => void handleFallbackFiles(files)}
              />
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="relative mx-auto aspect-[3/4] max-h-[55vh] w-full max-w-sm overflow-hidden rounded-2xl bg-black">
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className={cn("h-full w-full object-cover", facing === "user" && "-scale-x-100")}
              />
              <svg viewBox="0 0 300 400" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
                <ellipse
                  cx="150"
                  cy="195"
                  rx={mode === "front" ? 84 : 74}
                  ry="114"
                  fill="none"
                  stroke={evaluation?.ready ? "#34d399" : "rgba(255,255,255,0.7)"}
                  strokeWidth="2.5"
                  strokeDasharray={evaluation?.ready ? undefined : "6 6"}
                />
                {mode === "front" && (
                  <line x1="150" y1="81" x2="150" y2="309" stroke="rgba(255,255,255,0.35)" strokeWidth="1" />
                )}
              </svg>
              {!cameraReady && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/75 p-4 text-center">
                  <p className="max-w-xs text-sm leading-relaxed text-white">
                    {startingCamera
                      ? "Starting camera… Allow permission if prompted, or tap Enable camera."
                      : "Tap Enable camera to allow live preview, or use your phone camera below."}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => void startCamera()}
                    disabled={capturing}
                    leadingIcon={<Camera className="h-3.5 w-3.5" />}
                  >
                    Enable camera
                  </Button>
                </div>
              )}
              {cameraReady && livePose && (
                <div
                  className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-center justify-between gap-1.5"
                  data-testid="guided-pose-hud"
                >
                  <span className="rounded-lg bg-black/70 px-2 py-1 text-xs font-medium text-white">
                    {`Yaw ${Math.round(livePose.yaw)}° · Pitch ${Math.round(livePose.pitch)}° · Roll ${Math.round(livePose.roll)}°`}
                  </span>
                  {bufferedFrames > 0 && (
                    <span className="rounded-lg bg-emerald-950/85 px-2 py-1 text-xs font-medium text-emerald-300">
                      {`${bufferedFrames}/${STABILIZE_BUFFER_MAX} frames`}
                    </span>
                  )}
                </div>
              )}
              {cameraReady && evaluation && (
                <div className="absolute inset-x-3 bottom-3 rounded-xl bg-black/70 px-3 py-2 text-center text-sm font-medium text-white">
                  {expressionIssues.length > 0
                    ? `Relax expression (${expressionIssues.join(", ")})`
                    : evaluation.prompt}
                  {mode === "front" && autoCapture && stableCount > 0 && stableCount < AUTO_CAPTURE_STABLE_FRAMES && (
                    <span className="ml-2 text-xs text-emerald-300">
                      {`(${stableCount}/${AUTO_CAPTURE_STABLE_FRAMES})`}
                    </span>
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
                  label="Take photo with phone camera"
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
    </Modal>
  );
}
