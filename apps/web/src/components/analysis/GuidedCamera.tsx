import * as React from "react";
import { Camera, RefreshCw } from "lucide-react";
import { Modal } from "@/components/ui/Overlay";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Indicators";
import { SegmentedControl, Switch } from "@/components/ui/Controls";
import { detectLandmarks } from "@/lib/detection";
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

const MODE_OPTIONS = [
  { value: "front" as const, label: "Front" },
  { value: "side" as const, label: "Side profile" },
];

const CHECK_ORDER = ["face", "framing", "angle", "lighting", "sharpness"] as const;

export function GuidedCamera({
  open,
  initialMode = "front",
  onCancel,
  onCapture,
}: {
  open: boolean;
  initialMode?: CaptureMode;
  onCancel: () => void;
  onCapture: (file: File, mode: CaptureMode) => void | Promise<void>;
}) {
  const detection = useSettingsStore((s) => s.settings.detection);
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const busyCheckRef = React.useRef(false);

  const [mode, setMode] = React.useState<CaptureMode>(initialMode);
  const [facing, setFacing] = React.useState<"user" | "environment">("user");
  const [autoCapture, setAutoCapture] = React.useState(initialMode === "front");
  const [cameraError, setCameraError] = React.useState<string | null>(null);
  const [cameraReady, setCameraReady] = React.useState(false);
  const [evaluation, setEvaluation] = React.useState<GuidedEvaluation | null>(null);
  const [stableCount, setStableCount] = React.useState(0);
  const [capturing, setCapturing] = React.useState(false);

  const stopStream = React.useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setCameraReady(false);
  }, []);

  React.useEffect(() => {
    if (!open) {
      stopStream();
      return;
    }
    setMode(initialMode);
    setAutoCapture(initialMode === "front");
    setEvaluation(null);
    setStableCount(0);
  }, [open, initialMode, stopStream]);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setCameraError(null);
    setCameraReady(false);

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCameraError("Camera access is not available in this browser. Choose an image file instead.");
      return;
    }

    navigator.mediaDevices
      .getUserMedia({
        video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 1280 } },
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => undefined);
        }
        setCameraReady(true);
      })
      .catch(() => {
        if (cancelled) return;
        setCameraError("Could not start the camera. Check camera permissions or upload a photo from your device.");
      });

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [open, facing, stopStream]);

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
      stopStream();
      await onCapture(file, mode);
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
          }
          return;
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

    const timer = window.setInterval(() => void inspect(), 650);
    return () => {
      active = false;
      window.clearInterval(timer);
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
          <div className="rounded-xl border border-warn/40 bg-warn/[0.08] p-4 text-sm text-muted">{cameraError}</div>
        ) : (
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
            {evaluation && (
              <div className="absolute inset-x-3 bottom-3 rounded-xl bg-black/70 px-3 py-2 text-center text-sm font-medium text-white">
                {evaluation.prompt}
                {mode === "front" && autoCapture && stableCount > 0 && stableCount < AUTO_CAPTURE_STABLE_FRAMES && (
                  <span className="ml-2 text-xs text-emerald-300">
                    ({stableCount}/{AUTO_CAPTURE_STABLE_FRAMES})
                  </span>
                )}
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
