import * as React from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  Check,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Modal } from "@/components/ui/Overlay";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Indicators";
import { FileInput, SegmentedControl, Switch } from "@/components/ui/Controls";
import { useExpertMode } from "@/hooks/useExpertMode";
import { detectLandmarks } from "@/lib/detection";
import { createVideoLandmarkerSession, type VideoLandmarkerSession } from "@/lib/videoDetection";
import {
  AUTO_CAPTURE_STABLE_FRAMES,
  SWEEP_RING_SECTORS,
  advanceContinuousSweep,
  createContinuousSweepState,
  evaluateGuidedFrame,
  faceBoxFromPoints,
  nextStableCount,
  projectArMeshPoint,
  type CaptureMode,
  type ContinuousSweepBucket,
  type ContinuousSweepDirection,
  type ContinuousSweepState,
  type GuidedEvaluation,
  type SweepStepId,
} from "@/lib/guidedCapture";
import { canvasToBlob, pixelStats } from "@/lib/image";
import { pickLocale, useLocale, type Locale } from "@/lib/i18n";
import { useSettingsStore } from "@/store/settings";
import { cn } from "@/lib/utils";
import { analysePixels, type PixelStats } from "@facelab/domain/analysis/quality";
import type { HeadPose } from "@facelab/domain/analysis/types";
import { MESH_CONTOURS } from "@facelab/domain/geometry/mesh3d";
import { CANONICAL_FACE_TRIANGLES } from "@facelab/domain/geometry/mesh3dTopology";
import { stabilizeLandmarkFrames, type LandmarkFrameInput } from "@facelab/domain/landmarks/stabilize";
import type { LandmarkSet, ViewType } from "@facelab/domain/landmarks/types";

const STABILIZE_BUFFER_MAX = 8;
const CHECK_ORDER = ["face", "framing", "angle", "lighting", "sharpness"] as const;
const RING_TICKS = 60;
const AR_FRAME_INTERVAL_MS = 42;
const PIXEL_STATS_INTERVAL_MS = 280;
const KEYFRAME_CAPTURE_COOLDOWN_MS = 320;
const AR_DOT_INDICES: readonly number[] = [
  10, 151, 9, 8, 168, 6, 197, 195, 5, 4, 1, 2, 164, 0, 17, 152, 33, 133, 159, 145, 263, 362, 386, 374, 70, 105, 107,
  300, 334, 336, 61, 291, 13, 14, 129, 358, 234, 93, 132, 58, 172, 136, 150, 149, 176, 148, 454, 323, 361, 288, 397,
  365, 379, 378, 400, 377, 127, 162, 21, 54, 103, 67, 109, 356, 389, 251, 284, 332, 297, 338, 116, 123, 147, 213, 192,
  345, 352, 376, 433, 416,
];

const DEFAULT_PIXEL_STATS: PixelStats = {
  laplacianVariance: 160,
  meanLuma: 128,
  clippedHighlights: 0,
  clippedShadows: 0,
  contrast: 48,
  width: 160,
  height: 160,
};

const BUCKET_TARGET_VIEW: Record<ContinuousSweepBucket, ViewType> = {
  front: "front",
  threeQuarterLeft: "threeQuarter",
  threeQuarterRight: "threeQuarter",
  sideLeft: "side",
  sideRight: "side",
};

const BUCKET_CAPTURE_MODE: Record<ContinuousSweepBucket, CaptureMode> = {
  front: "front",
  threeQuarterLeft: "front",
  threeQuarterRight: "front",
  sideLeft: "side",
  sideRight: "side",
};

const ALL_BUCKETS: readonly ContinuousSweepBucket[] = [
  "front",
  "threeQuarterLeft",
  "threeQuarterRight",
  "sideLeft",
  "sideRight",
];

interface KeyframeSnapshot {
  file: File;
  score: number;
  pose: HeadPose | null;
  capturedAt: number;
}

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

function sampleVideoPixelStats(video: HTMLVideoElement, scratchCanvas: HTMLCanvasElement | null): PixelStats | null {
  if (!scratchCanvas || video.videoWidth <= 0 || video.videoHeight <= 0) return null;
  const maxEdge = 160;
  const scale = Math.min(1, maxEdge / Math.max(video.videoWidth, video.videoHeight));
  const w = Math.max(24, Math.round(video.videoWidth * scale));
  const h = Math.max(24, Math.round(video.videoHeight * scale));
  if (scratchCanvas.width !== w || scratchCanvas.height !== h) {
    scratchCanvas.width = w;
    scratchCanvas.height = h;
  }
  const ctx = scratchCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  return analysePixels(data, w, h);
}

/** Draws lightweight real-time AR facial contours, subtle mesh links, and tracking dots onto the video preview. */
function drawLiveArMesh(
  canvas: HTMLCanvasElement,
  mesh3d: readonly (readonly [number, number, number])[] | null,
  smoothedRef: React.MutableRefObject<[number, number][] | null>,
  videoWidth: number,
  videoHeight: number,
  mirrored: boolean,
  progress: number,
  complete: boolean,
) {
  const rect = canvas.getBoundingClientRect();
  const cw = Math.max(1, Math.round(rect.width));
  const ch = Math.max(1, Math.round(rect.height));
  const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;
  const targetW = Math.round(cw * dpr);
  const targetH = Math.round(ch * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, ch);

  if (!mesh3d || mesh3d.length < 468 || videoWidth <= 0 || videoHeight <= 0) {
    smoothedRef.current = null;
    return;
  }

  // Smooth raw normalized positions via EMA so live AR tracking stays steady without jitter.
  const prev = smoothedRef.current;
  const alpha = 0.52;
  const smoothed: [number, number][] = new Array(468);
  for (let i = 0; i < 468; i++) {
    const cur = mesh3d[i]!;
    if (prev && prev[i]) {
      smoothed[i] = [prev[i]![0] + (cur[0] - prev[i]![0]) * alpha, prev[i]![1] + (cur[1] - prev[i]![1]) * alpha];
    } else {
      smoothed[i] = [cur[0], cur[1]];
    }
  }
  smoothedRef.current = smoothed;

  const projected: { x: number; y: number }[] = new Array(468);
  for (let i = 0; i < 468; i++) {
    const pt = smoothed[i]!;
    projected[i] = projectArMeshPoint(pt[0], pt[1], videoWidth, videoHeight, cw, ch, mirrored);
  }

  const emeraldMix = complete ? 1 : Math.max(0, Math.min(1, progress));
  const r = Math.round(56 + (52 - 56) * emeraldMix);
  const g = Math.round(189 + (211 - 189) * emeraldMix);
  const b = Math.round(248 + (153 - 248) * emeraldMix);

  // 1. Subtle lightweight triangulated AR mesh web (strided to stay airy and fast).
  ctx.beginPath();
  ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.16)`;
  ctx.lineWidth = 0.7;
  for (let t = 0; t < CANONICAL_FACE_TRIANGLES.length; t += 2) {
    const [aIdx, bIdx, cIdx] = CANONICAL_FACE_TRIANGLES[t]!;
    const pa = projected[aIdx]!;
    const pb = projected[bIdx]!;
    const pc = projected[cIdx]!;
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.lineTo(pc.x, pc.y);
    ctx.closePath();
  }
  ctx.stroke();

  // 2. Crisp facial contour paths (oval, brows, eyes, nose, lips, midline).
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const contour of MESH_CONTOURS) {
    const isFeature = contour.id.includes("eye") || contour.id.includes("lips") || contour.id === "nose-bridge";
    ctx.strokeStyle = isFeature ? `rgba(${r}, ${g}, ${b}, 0.72)` : `rgba(226, 232, 240, 0.56)`;
    ctx.lineWidth = contour.id === "face-oval" ? 1.5 : isFeature ? 1.25 : 1.0;
    ctx.beginPath();
    contour.indices.forEach((vIdx, idx) => {
      const p = projected[vIdx];
      if (!p) return;
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    if (contour.closed) ctx.closePath();
    ctx.stroke();
  }

  // 3. Luminous micro-dots across key facial anchor points.
  ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.92)`;
  for (const vIdx of AR_DOT_INDICES) {
    const p = projected[vIdx];
    if (!p) continue;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
}

const DIRECTION_ARC_PATH: Partial<Record<ContinuousSweepDirection, string>> = {
  left: "M 122 44 A 124 124 0 0 0 122 276",
  right: "M 198 44 A 124 124 0 0 1 198 276",
  up: "M 76 76 A 124 124 0 0 1 244 76",
  down: "M 76 244 A 124 124 0 0 0 244 244",
};

/** 60-tick radial Apple FaceID-style progress ring with continuous sector illumination and directional arc cue. */
function FaceIdRing({
  progress,
  ready,
  captured,
  mode,
  direction = "center",
  sectorMask,
}: {
  progress: number;
  ready: boolean;
  captured: boolean;
  mode: CaptureMode;
  direction?: ContinuousSweepDirection;
  sectorMask?: readonly boolean[];
}) {
  const clamped = Math.max(0, Math.min(1, progress));
  const litTicks = captured ? RING_TICKS : Math.round(clamped * RING_TICKS);
  const arcPath = !captured ? DIRECTION_ARC_PATH[direction] : undefined;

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
        rx={mode === "front" ? 88 : 76}
        ry="114"
        fill="none"
        stroke={captured ? "#34d399" : ready ? "rgba(52,211,153,0.72)" : "rgba(255,255,255,0.28)"}
        strokeWidth="1.5"
        strokeDasharray={ready || captured ? undefined : "5 7"}
        className="transition-colors duration-300"
      />
      {arcPath && (
        <path
          d={arcPath}
          fill="none"
          stroke={ready ? "#34d399" : "#38bdf8"}
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeDasharray="10 10"
          className="animate-pulse"
        />
      )}
      {Array.from({ length: RING_TICKS }, (_, idx) => {
        const angle = (idx / RING_TICKS) * Math.PI * 2 - Math.PI / 2;
        const sectorIdx = sectorMask ? Math.floor((idx / RING_TICKS) * sectorMask.length) % sectorMask.length : -1;
        const active = captured
          ? true
          : sectorMask
            ? Boolean(sectorMask[sectorIdx]) || idx < Math.round(clamped * RING_TICKS * 0.35)
            : idx < litTicks;
        const inner = active ? 129 : 134;
        const outer = active ? 148 : 144;
        const x1 = 160 + Math.cos(angle) * inner;
        const y1 = 160 + Math.sin(angle) * inner;
        const x2 = 160 + Math.cos(angle) * outer;
        const y2 = 160 + Math.sin(angle) * outer;
        return (
          <line
            key={idx}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke={
              active ? (captured || sectorMask ? "#34d399" : ready ? "#34d399" : "#38bdf8") : "rgba(255,255,255,0.2)"
            }
            strokeWidth={active ? 3.2 : 1.9}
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
  /** Runs a continuous FaceID-style live 3D sweep (Front → Left → Right → Up/Down) without manual shutter clicks. */
  sweep?: boolean;
  onCancel: () => void;
  onCapture: (file: File, mode: CaptureMode, stabilizedSet?: LandmarkSet) => void | Promise<void>;
  onSweepComplete?: (captures: GuidedCaptureItem[]) => void | Promise<void>;
}) {
  const expertMode = useExpertMode();
  const locale = useLocale();
  const L = React.useCallback(<T,>(en: T, pl: T): T => pickLocale(locale, { en, pl }), [locale]);

  const detection = useSettingsStore((s) => s.settings.detection);
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const arCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const statsCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const smoothedArRef = React.useRef<[number, number][] | null>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const videoSessionRef = React.useRef<VideoLandmarkerSession | null>(null);
  const frameBufferRef = React.useRef<LandmarkFrameInput[]>([]);
  const bucketBuffersRef = React.useRef<Record<ContinuousSweepBucket, LandmarkFrameInput[]>>({
    front: [],
    threeQuarterLeft: [],
    threeQuarterRight: [],
    sideLeft: [],
    sideRight: [],
  });
  const pitchFramesRef = React.useRef<LandmarkFrameInput[]>([]);
  const keyframesRef = React.useRef<Partial<Record<ContinuousSweepBucket, KeyframeSnapshot>>>({});
  const snapshotBusyRef = React.useRef<Set<ContinuousSweepBucket>>(new Set());
  const sweepStateRef = React.useRef<ContinuousSweepState>(createContinuousSweepState());
  const finalizingSweepRef = React.useRef(false);
  const busyCheckRef = React.useRef(false);
  const requestIdRef = React.useRef(0);
  const openRef = React.useRef(open);
  openRef.current = open;
  const livePoseRef = React.useRef<HeadPose | null>(null);
  const capturingRef = React.useRef(false);
  const localeRef = React.useRef(locale);
  localeRef.current = locale;
  const LRef = React.useRef(L);
  LRef.current = L;
  const onSweepCompleteRef = React.useRef(onSweepComplete);
  onSweepCompleteRef.current = onSweepComplete;
  const onCaptureRef = React.useRef(onCapture);
  onCaptureRef.current = onCapture;
  const onCancelRef = React.useRef(onCancel);
  onCancelRef.current = onCancel;
  const sweepRunIdRef = React.useRef(0);
  const pendingSnapshotsRef = React.useRef<Set<Promise<void>>>(new Set());
  const autoFinishTimerRef = React.useRef<number | null>(null);
  const finishContinuousSweepRef = React.useRef<() => Promise<void>>(async () => {});

  const [mode, setMode] = React.useState<CaptureMode>(initialMode);
  const [facing, setFacing] = React.useState<"user" | "environment">("user");
  const [autoCapture, setAutoCapture] = React.useState(sweep || initialMode === "front");
  const [cameraError, setCameraError] = React.useState<string | null>(null);
  const [cameraReady, setCameraReady] = React.useState(false);
  const [startingCamera, setStartingCamera] = React.useState(false);
  const [detectorUnavailable, setDetectorUnavailable] = React.useState(false);
  const [evaluation, setEvaluation] = React.useState<GuidedEvaluation | null>(null);
  const [stableCount, setStableCount] = React.useState(0);
  const [livePose, setLivePose] = React.useState<HeadPose | null>(null);
  const [expressionIssues, setExpressionIssues] = React.useState<string[]>([]);
  const [bufferedFrames, setBufferedFrames] = React.useState(0);
  const [capturing, setCapturing] = React.useState(false);
  capturingRef.current = capturing;
  const [showAngles, setShowAngles] = React.useState(false);
  const [sweepState, setSweepState] = React.useState<ContinuousSweepState>(() => createContinuousSweepState());
  const [sweepPrompt, setSweepPrompt] = React.useState<string>("");
  const [sweepTrackingOk, setSweepTrackingOk] = React.useState(false);
  const [capturedBucketsCount, setCapturedBucketsCount] = React.useState(0);
  const [flashDone, setFlashDone] = React.useState(false);

  const effectiveMode: CaptureMode = sweep ? "front" : mode;
  const activeDirection: ContinuousSweepDirection = sweep
    ? sweepState.nextDirection
    : mode === "side"
      ? "right"
      : "center";

  const modeOptions = React.useMemo(
    () => [
      { value: "front" as const, label: L("Front", "Przód") },
      { value: "side" as const, label: L("Side profile", "Profil boczny") },
    ],
    [L],
  );

  React.useEffect(() => {
    const pending = pendingSnapshotsRef.current;
    return () => {
      sweepRunIdRef.current += 1;
      if (autoFinishTimerRef.current !== null) {
        window.clearTimeout(autoFinishTimerRef.current);
        autoFinishTimerRef.current = null;
      }
      pending.clear();
    };
  }, []);

  const resetSweepBuffers = React.useCallback(() => {
    sweepRunIdRef.current += 1;
    if (autoFinishTimerRef.current !== null) {
      window.clearTimeout(autoFinishTimerRef.current);
      autoFinishTimerRef.current = null;
    }
    pendingSnapshotsRef.current.clear();
    livePoseRef.current = null;
    const fresh = createContinuousSweepState();
    sweepStateRef.current = fresh;
    setSweepState(fresh);
    setSweepPrompt("");
    setSweepTrackingOk(false);
    setCapturedBucketsCount(0);
    setFlashDone(false);
    finalizingSweepRef.current = false;
    bucketBuffersRef.current = {
      front: [],
      threeQuarterLeft: [],
      threeQuarterRight: [],
      sideLeft: [],
      sideRight: [],
    };
    pitchFramesRef.current = [];
    keyframesRef.current = {};
    snapshotBusyRef.current.clear();
    smoothedArRef.current = null;
    setBufferedFrames(0);
  }, []);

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
      setDetectorUnavailable(false);
      resetSweepBuffers();
      return;
    }
    setMode(initialMode);
    setAutoCapture(sweep || initialMode === "front");
    setEvaluation(null);
    setStableCount(0);
    setDetectorUnavailable(false);
    resetSweepBuffers();
  }, [open, initialMode, sweep, stopStream, resetSweepBuffers]);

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

  const snapshotVideoToFile = React.useCallback(async (video: HTMLVideoElement, nameTag: string): Promise<File> => {
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context is unavailable");
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await canvasToBlob(canvas, "image/jpeg", 0.92);
    return new File([blob], `guided-${nameTag}-${Date.now()}.jpg`, { type: "image/jpeg" });
  }, []);

  const buildStabilizedSet = React.useCallback(
    (frames: readonly LandmarkFrameInput[], targetView: ViewType): { set?: LandmarkSet; usedFrames: number } => {
      if (frames.length >= 2) {
        const stabilized = stabilizeLandmarkFrames(frames, { view: targetView });
        if (Object.keys(stabilized.points).length > 0) {
          return {
            usedFrames: stabilized.usedFrameCount,
            set: {
              view: targetView,
              points: stabilized.points,
              customDefs: [],
              ...(stabilized.pose ? { pose: stabilized.pose } : {}),
              ...(stabilized.blendshapes ? { blendshapes: stabilized.blendshapes } : {}),
              ...(stabilized.mesh3d ? { mesh3d: stabilized.mesh3d } : {}),
              detection: { provider: "mediapipe", at: Date.now() },
            },
          };
        }
      } else if (frames.length === 1) {
        const single = frames[0]!;
        if (Object.keys(single.points).length > 0) {
          return {
            usedFrames: 1,
            set: {
              view: targetView,
              points: { ...single.points },
              customDefs: [],
              ...(single.pose ? { pose: single.pose } : {}),
              ...(single.blendshapes ? { blendshapes: single.blendshapes } : {}),
              ...(single.mesh3d
                ? { mesh3d: single.mesh3d.map(([x, y, z]) => [x, y, z] as [number, number, number]) }
                : {}),
              detection: { provider: "mediapipe", at: Date.now() },
            },
          };
        }
      }
      return { usedFrames: 0 };
    },
    [],
  );

  const finishContinuousSweep = React.useCallback(async () => {
    if (finalizingSweepRef.current || capturingRef.current) return;
    if (autoFinishTimerRef.current !== null) {
      window.clearTimeout(autoFinishTimerRef.current);
      autoFinishTimerRef.current = null;
    }
    const runId = sweepRunIdRef.current;
    finalizingSweepRef.current = true;
    setCapturing(true);
    try {
      if (pendingSnapshotsRef.current.size > 0) {
        await Promise.allSettled(Array.from(pendingSnapshotsRef.current));
      }
      if (sweepRunIdRef.current !== runId || !openRef.current) {
        finalizingSweepRef.current = false;
        return;
      }

      // Ensure we always have a front keyframe if the camera is running.
      const video = videoRef.current;
      if (!keyframesRef.current.front && video && video.videoWidth > 0 && video.videoHeight > 0) {
        const frontFile = await snapshotVideoToFile(video, "front");
        keyframesRef.current.front = {
          file: frontFile,
          score: 50,
          pose: livePoseRef.current,
          capturedAt: performance.now(),
        };
      }

      const items: GuidedCaptureItem[] = [];
      for (const bucket of ALL_BUCKETS) {
        const snap = keyframesRef.current[bucket];
        if (!snap) continue;
        const targetView = BUCKET_TARGET_VIEW[bucket];
        const frames = bucketBuffersRef.current[bucket];
        const { set: stabilizedSet, usedFrames } = buildStabilizedSet(frames, targetView);
        items.push({
          file: snap.file,
          mode: BUCKET_CAPTURE_MODE[bucket],
          step: bucket,
          pose: snap.pose,
          stabilizedSet,
          stabilizedFrames: usedFrames,
        });
      }

      if (items.length === 0) {
        finalizingSweepRef.current = false;
        setCapturing(false);
        return;
      }

      stopStream();
      if (onSweepCompleteRef.current) {
        await onSweepCompleteRef.current(items);
      } else {
        for (const item of items) {
          await onCaptureRef.current(item.file, item.mode, item.stabilizedSet);
        }
      }
      onCancelRef.current();
    } catch (error) {
      finalizingSweepRef.current = false;
      setCameraError(
        error instanceof Error
          ? error.message
          : LRef.current("Could not finalize 3D scan.", "Nie udało się zapisać skanu 3D."),
      );
    } finally {
      setCapturing(false);
    }
  }, [snapshotVideoToFile, buildStabilizedSet, stopStream]);
  finishContinuousSweepRef.current = finishContinuousSweep;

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

  const captureSingleFrame = React.useCallback(async () => {
    const video = videoRef.current;
    if (!video || video.videoWidth <= 0 || video.videoHeight <= 0 || capturing) return;
    setCapturing(true);
    try {
      const file = await snapshotVideoToFile(video, effectiveMode);
      const { set: stabilizedSet } = buildStabilizedSet(frameBufferRef.current, effectiveMode);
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
  }, [capturing, effectiveMode, snapshotVideoToFile, buildStabilizedSet, stopStream, onCapture, onCancel, L]);

  const detectConfig = React.useMemo(
    () => ({
      modelUrls: detection.modelUrls.length ? detection.modelUrls : undefined,
      delegate: detection.delegate,
    }),
    [detection.modelUrls, detection.delegate],
  );

  // Continuous real-time VIDEO-mode sweep loop with live AR face mesh rendering (~24 fps).
  React.useEffect(() => {
    if (!sweep || !open || !cameraReady || cameraError || capturing) return;
    let active = true;
    let rafId = 0;
    let lastArTs = 0;
    let lastStatsTs = 0;
    let cachedStats: PixelStats = DEFAULT_PIXEL_STATS;

    if (!statsCanvasRef.current && typeof document !== "undefined") {
      statsCanvasRef.current = document.createElement("canvas");
    }

    const normalizeMirrorPose = (pose: HeadPose | null): HeadPose | null => {
      if (!pose) return null;
      return facing === "user" ? { ...pose, yaw: -pose.yaw } : pose;
    };

    const pushBucketFrame = (bucket: ContinuousSweepBucket, frame: LandmarkFrameInput) => {
      const buf = bucketBuffersRef.current[bucket];
      buf.push(frame);
      if (buf.length > STABILIZE_BUFFER_MAX) buf.shift();
      const total = ALL_BUCKETS.reduce((sum, key) => sum + bucketBuffersRef.current[key].length, 0);
      setBufferedFrames(total);
    };

    const maybeCaptureKeyframe = (
      video: HTMLVideoElement,
      bucket: ContinuousSweepBucket,
      score: number,
      pose: HeadPose | null,
    ) => {
      const existing = keyframesRef.current[bucket];
      const now = performance.now();
      if (snapshotBusyRef.current.has(bucket)) return;
      if (existing && (now - existing.capturedAt < KEYFRAME_CAPTURE_COOLDOWN_MS || score <= existing.score + 4)) {
        return;
      }
      const runId = sweepRunIdRef.current;
      snapshotBusyRef.current.add(bucket);
      const task: Promise<void> = snapshotVideoToFile(video, bucket)
        .then((file) => {
          if (sweepRunIdRef.current !== runId) return;
          const latest = keyframesRef.current[bucket];
          if (!latest || score > latest.score) {
            keyframesRef.current[bucket] = { file, score, pose, capturedAt: performance.now() };
            setCapturedBucketsCount(Object.keys(keyframesRef.current).length);
          }
        })
        .catch(() => undefined)
        .finally(() => {
          snapshotBusyRef.current.delete(bucket);
          pendingSnapshotsRef.current.delete(task);
        });
      pendingSnapshotsRef.current.add(task);
    };

    const startLoop = async () => {
      let session = videoSessionRef.current;
      if (!session) {
        try {
          session = await createVideoLandmarkerSession(detectConfig);
          if (!active) {
            session.dispose();
            return;
          }
          videoSessionRef.current = session;
          setDetectorUnavailable(false);
        } catch {
          if (active) {
            setDetectorUnavailable(true);
            setSweepPrompt(
              LRef.current(
                "Live 3D tracker unavailable — tap Capture below or upload photos.",
                "Śledzenie 3D na żywo niedostępne — użyj przycisku poniżej lub wgraj zdjęcia.",
              ),
            );
          }
          return;
        }
      }

      const tick = (now: number) => {
        if (!active) return;
        rafId = window.requestAnimationFrame(tick);

        if (now - lastArTs < AR_FRAME_INTERVAL_MS) return;
        lastArTs = now;

        const video = videoRef.current;
        if (!video || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) return;

        if (now - lastStatsTs >= PIXEL_STATS_INTERVAL_MS) {
          lastStatsTs = now;
          const nextStats = sampleVideoPixelStats(video, statsCanvasRef.current);
          if (nextStats) cachedStats = nextStats;
        }

        const frame = session!.detectFrame(video, now, "front");
        const arCanvas = arCanvasRef.current;

        if (!frame) {
          if (arCanvas) {
            drawLiveArMesh(
              arCanvas,
              null,
              smoothedArRef,
              video.videoWidth,
              video.videoHeight,
              facing === "user",
              sweepStateRef.current.progress,
              sweepStateRef.current.complete,
            );
          }
          const stepped = advanceContinuousSweep(sweepStateRef.current, {
            faceCount: 0,
            box: null,
            pose: null,
            stats: cachedStats,
            locale: localeRef.current,
          });
          setSweepTrackingOk(false);
          setSweepPrompt(stepped.prompt);
          livePoseRef.current = null;
          setLivePose(null);
          return;
        }

        const displayPose = normalizeMirrorPose(frame.pose);
        const box = faceBoxFromPoints(Object.values(frame.points), frame.width, frame.height);
        const stepped = advanceContinuousSweep(sweepStateRef.current, {
          faceCount: frame.faceCount,
          box,
          pose: displayPose,
          stats: cachedStats,
          neutralExpression: frame.assessment.neutralExpression,
          expressionIssues: frame.assessment.expressionIssues,
          locale: localeRef.current,
        });

        sweepStateRef.current = stepped.state;
        setSweepState(stepped.state);
        setSweepPrompt(stepped.prompt);
        setSweepTrackingOk(stepped.trackingOk);
        livePoseRef.current = displayPose;
        setLivePose(displayPose);
        setExpressionIssues(stepped.state.milestones.front ? [] : frame.assessment.expressionIssues);

        if (arCanvas) {
          drawLiveArMesh(
            arCanvas,
            frame.mesh3d ?? null,
            smoothedArRef,
            video.videoWidth,
            video.videoHeight,
            facing === "user",
            stepped.state.progress,
            stepped.state.complete,
          );
        }

        if (stepped.trackingOk && frame.faceCount === 1 && Object.keys(frame.points).length > 10) {
          const landmarkFrame: LandmarkFrameInput = {
            points: frame.points,
            pose: frame.pose,
            blendshapes: frame.blendshapes,
            mesh3d: frame.mesh3d,
            timestampMs: frame.timestampMs,
            qualityScore: stepped.frameQuality,
          };
          if (stepped.bucket) {
            pushBucketFrame(stepped.bucket, landmarkFrame);
            maybeCaptureKeyframe(video, stepped.bucket, stepped.frameQuality, frame.pose);
          } else if (displayPose && Math.abs(displayPose.pitch) >= 6.5) {
            pitchFramesRef.current.push(landmarkFrame);
            if (pitchFramesRef.current.length > STABILIZE_BUFFER_MAX) pitchFramesRef.current.shift();
          }
        }

        if (stepped.state.complete && !finalizingSweepRef.current && autoFinishTimerRef.current === null) {
          const runId = sweepRunIdRef.current;
          setFlashDone(true);
          autoFinishTimerRef.current = window.setTimeout(() => {
            autoFinishTimerRef.current = null;
            if (active && sweepRunIdRef.current === runId) {
              void finishContinuousSweepRef.current();
            }
          }, 480);
        }
      };

      rafId = window.requestAnimationFrame(tick);
    };

    void startLoop();

    return () => {
      active = false;
      if (rafId) window.cancelAnimationFrame(rafId);
      videoSessionRef.current?.dispose();
      videoSessionRef.current = null;
    };
  }, [sweep, open, cameraReady, cameraError, capturing, facing, detectConfig, snapshotVideoToFile]);

  // Single-photo modal mode loop (unchanged behavior for non-sweep captures).
  React.useEffect(() => {
    if (sweep || !open || !cameraReady || cameraError || capturing) return;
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

    const normalizeMirrorPose = (pose: HeadPose | null): HeadPose | null => {
      if (!pose) return null;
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

        if (effectiveMode === "side") {
          const next = evaluateGuidedFrame({ mode: "side", faceCount: 0, box: null, pose: null, stats });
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
            const displayPose = normalizeMirrorPose(frame.pose);
            const next = evaluateGuidedFrame({
              mode: effectiveMode,
              faceCount: frame.faceCount,
              box,
              pose: displayPose,
              stats,
              detectorAvailable: true,
            });
            const ready = next.ready && frame.assessment.neutralExpression;
            if (ready) {
              pushBuffer({
                points: frame.points,
                pose: frame.pose,
                blendshapes: frame.blendshapes,
                mesh3d: frame.mesh3d,
                timestampMs: frame.timestampMs,
              });
            }
            if (arCanvasRef.current) {
              drawLiveArMesh(
                arCanvasRef.current,
                frame.mesh3d ?? null,
                smoothedArRef,
                video.videoWidth,
                video.videoHeight,
                facing === "user",
                ready ? 1 : 0.2,
                ready,
              );
            }
            setLivePose(displayPose);
            setExpressionIssues(frame.assessment.expressionIssues);
            setEvaluation({ ...next, ready });
            setStableCount((current) => nextStableCount(current, ready));
            return;
          }
        }

        try {
          const result = await detectLandmarks(bitmap, "front", detectConfig);
          const box = faceBoxFromPoints(Object.values(result.points), bitmap.width, bitmap.height);
          const displayPose = normalizeMirrorPose(result.pose);
          const next = evaluateGuidedFrame({
            mode: effectiveMode,
            faceCount: result.faceCount ?? (Object.keys(result.points).length > 0 ? 1 : 0),
            box,
            pose: displayPose,
            stats,
            detectorAvailable: true,
          });
          if (!active) return;
          if (next.ready) {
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
          const next = evaluateGuidedFrame({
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
          setStableCount(0);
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
  }, [sweep, open, cameraReady, cameraError, capturing, effectiveMode, facing, detectConfig]);

  React.useEffect(() => {
    if (sweep) return;
    if (open && effectiveMode === "front" && autoCapture && stableCount >= AUTO_CAPTURE_STABLE_FRAMES && !capturing) {
      void captureSingleFrame();
    }
  }, [open, sweep, effectiveMode, autoCapture, stableCount, capturing, captureSingleFrame]);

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

  if (!open) return null;

  const frontLocked = sweepState.milestones.front || capturedBucketsCount > 0;
  const ringProgress = sweep
    ? sweepState.progress
    : effectiveMode === "front"
      ? Math.max(evaluation?.ready ? 0.25 : 0.06, stableCount / AUTO_CAPTURE_STABLE_FRAMES)
      : cameraReady
        ? 0.55
        : 0;

  const statusPrompt = sweep
    ? flashDone || sweepState.complete
      ? L("3D scan complete — building model…", "Skan 3D gotowy — tworzenie modelu…")
      : sweepPrompt ||
        L(
          "Look straight ahead, then slowly turn left, right, up and down",
          "Spójrz prosto, a potem powoli obróć głowę w lewo, prawo, w górę i w dół",
        )
    : expressionIssues.length > 0
      ? L(`Relax your expression (${expressionIssues.join(", ")})`, `Rozluźnij twarz (${expressionIssues.join(", ")})`)
      : evaluation
        ? evaluation.prompt
        : effectiveMode === "front"
          ? L("Center your face in the ring", "Ustaw twarz w środku pierścienia")
          : L("Turn gently 90° to the side and tap capture", "Obróć głowę o 90° bokiem i zrób zdjęcie");

  const milestoneChips: { key: keyof ContinuousSweepState["milestones"]; label: string }[] = [
    { key: "front", label: L("Front", "Przód") },
    { key: "left", label: L("Left", "Lewo") },
    { key: "right", label: L("Right", "Prawo") },
    { key: "up", label: L("Up", "Góra") },
    { key: "down", label: L("Down", "Dół") },
  ];

  const sweepPercent = Math.round(sweepState.progress * 100);

  const body = (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {!sweep ? (
          <SegmentedControl value={mode} options={modeOptions} onChange={changeMode} size="sm" />
        ) : (
          <div className="flex items-center gap-2">
            <span className="numeric text-xs font-semibold text-ink">{`${sweepPercent}%`}</span>
            <span className="text-xs text-muted">{L("Continuous 3D sweep", "Ciągły skan 3D")}</span>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {!sweep && effectiveMode === "front" && (
            <Switch
              checked={autoCapture}
              onChange={setAutoCapture}
              label={L("Auto-capture when ready", "Auto-zdjęcie gdy gotowe")}
            />
          )}
          {expertMode && (
            <Button
              size="xs"
              variant="ghost"
              className="min-h-[40px] sm:min-h-0"
              onClick={() => setShowAngles((prev) => !prev)}
              leadingIcon={<SlidersHorizontal className="h-3.5 w-3.5" />}
            >
              {L("Angles", "Kąty")}
            </Button>
          )}
          {sweep && sweepState.progress > 0 && !capturing && (
            <Button
              size="xs"
              variant="ghost"
              className="min-h-[40px] sm:min-h-0"
              onClick={resetSweepBuffers}
              leadingIcon={<RotateCcw className="h-3.5 w-3.5" />}
            >
              {L("Restart", "Od nowa")}
            </Button>
          )}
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
          className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5 text-xs font-medium sm:justify-center"
          data-testid="sweep-steps"
        >
          {milestoneChips.map((chip) => {
            const done = sweepState.milestones[chip.key];
            const isNext = (chip.key === "front" && activeDirection === "center") || chip.key === activeDirection;
            return (
              <span
                key={chip.key}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-3 py-1 transition-colors",
                  done ? "bg-good/15 text-good" : isNext ? "bg-ink text-canvas" : "bg-raised text-muted",
                )}
              >
                {done && <Check className="h-3 w-3" aria-hidden />}
                {chip.label}
              </span>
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

            <canvas
              ref={arCanvasRef}
              data-testid="live-ar-mesh"
              className="pointer-events-none absolute inset-0 h-full w-full"
              aria-hidden
            />

            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_44%,rgba(7,8,12,0.72)_100%)]"
            />

            <FaceIdRing
              progress={ringProgress}
              ready={sweep ? sweepTrackingOk : Boolean(evaluation?.ready)}
              captured={flashDone || sweepState.complete}
              mode={effectiveMode}
              direction={activeDirection}
              sectorMask={sweep ? sweepState.ringSectors : undefined}
            />

            {cameraReady && activeDirection === "left" && !flashDone && (
              <div className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center" aria-hidden>
                <span className="flex h-9 w-9 items-center justify-center rounded-full border border-white/25 bg-black/50 text-white backdrop-blur-md">
                  <ArrowLeft className="h-4 w-4 animate-pulse" />
                </span>
              </div>
            )}

            {cameraReady && activeDirection === "right" && !flashDone && (
              <div className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center" aria-hidden>
                <span className="flex h-9 w-9 items-center justify-center rounded-full border border-white/25 bg-black/50 text-white backdrop-blur-md">
                  <ArrowRight className="h-4 w-4 animate-pulse" />
                </span>
              </div>
            )}

            {cameraReady && activeDirection === "up" && !flashDone && (
              <div className="pointer-events-none absolute inset-x-0 top-4 flex justify-center" aria-hidden>
                <span className="flex h-9 w-9 items-center justify-center rounded-full border border-white/25 bg-black/50 text-white backdrop-blur-md">
                  <ArrowUp className="h-4 w-4 animate-pulse" />
                </span>
              </div>
            )}

            {cameraReady && activeDirection === "down" && !flashDone && (
              <div className="pointer-events-none absolute inset-x-0 bottom-16 flex justify-center" aria-hidden>
                <span className="flex h-9 w-9 items-center justify-center rounded-full border border-white/25 bg-black/50 text-white backdrop-blur-md">
                  <ArrowDown className="h-4 w-4 animate-pulse" />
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

            {cameraReady && expertMode && showAngles && livePose && (
              <div
                className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-center justify-between gap-1.5"
                data-testid="guided-pose-hud"
              >
                <span className="rounded-lg bg-black/75 px-2 py-1 text-xs font-medium text-white backdrop-blur-md">
                  {`Yaw ${Math.round(livePose.yaw)}° · Pitch ${Math.round(livePose.pitch)}° · Roll ${Math.round(livePose.roll)}°`}
                </span>
                {bufferedFrames > 0 && (
                  <span className="rounded-lg bg-emerald-950/90 px-2 py-1 text-xs font-medium text-emerald-300">
                    {sweep
                      ? `${bufferedFrames} pts · ${SWEEP_RING_SECTORS}s`
                      : `${bufferedFrames}/${STABILIZE_BUFFER_MAX}`}
                  </span>
                )}
              </div>
            )}

            {cameraReady && (
              <div className="absolute inset-x-3 bottom-3 rounded-2xl border border-white/15 bg-black/70 px-3.5 py-2.5 text-center text-sm font-medium text-white backdrop-blur-md">
                <span>{statusPrompt}</span>
                {!sweep &&
                  effectiveMode === "front" &&
                  autoCapture &&
                  stableCount > 0 &&
                  stableCount < AUTO_CAPTURE_STABLE_FRAMES && (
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

      {!sweep && evaluation && (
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
      {sweep ? (
        <>
          {frontLocked && (
            <Button
              variant="primary"
              className="min-h-[44px] sm:min-h-0"
              onClick={() => void finishContinuousSweep()}
              disabled={capturing}
              loading={capturing}
              leadingIcon={!capturing ? <Check className="h-4 w-4" /> : undefined}
            >
              {L(`Finish scan (${sweepPercent}%)`, `Zakończ skan (${sweepPercent}%)`)}
            </Button>
          )}
          {detectorUnavailable && (
            <Button
              variant="secondary"
              className="min-h-[44px] sm:min-h-0"
              onClick={() => void captureSingleFrame()}
              disabled={!cameraReady || Boolean(cameraError) || capturing}
              loading={capturing}
              leadingIcon={<Camera className="h-4 w-4" />}
            >
              {L("Capture photo", "Zrób zdjęcie")}
            </Button>
          )}
        </>
      ) : (
        <Button
          variant="primary"
          className="min-h-[44px] sm:min-h-0"
          onClick={() => void captureSingleFrame()}
          disabled={!cameraReady || Boolean(cameraError) || capturing}
          loading={capturing}
          leadingIcon={<Camera className="h-4 w-4" />}
        >
          {L("Take photo", "Zrób zdjęcie")}
        </Button>
      )}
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
                "Turn your head smoothly inside the ring — key angles capture automatically.",
                "Obracaj głowę płynnie w pierścieniu — kluczowe ujęcia zapisują się automatycznie.",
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
