import * as React from "react";
import { useNavigate } from "react-router";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  ChevronDown,
  CircleDot,
  Download,
  FileJson,
  ImagePlus,
  Loader2,
  Package,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { Glass } from "@/components/ui/Glass";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Indicators";
import { FileInput, Switch } from "@/components/ui/Controls";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import {
  CAPTURE16_COUNT,
  CAPTURE16_SWEEP_DURATION_MS,
  CAPTURE16_TARGET_SIZE,
  CAPTURE16_WARMUP_MS,
  CAPTURE16_YAW_PRESETS,
  buildCapture16CameraConstraints,
  buildCapture16Manifest,
  buildCapture16Slots,
  buildCapture16ZipBlob,
  buildWorkerFormData,
  captureVideoSquarePng,
  computeGuidedSweepProgress,
  createLandmarkMotionState,
  createYawSmootherState,
  describeCapture16CameraError,
  evaluateAutonomousScanFrame,
  evaluateCapture16Frame,
  evaluateGuidedSweepFrame,
  extractMotionAnchors,
  faceBoxFromMesh3d,
  formatCapture16Filename,
  imageFileToSquarePng,
  pushYawSample,
  sampleFaceRegionStats,
  sortCapture16Frames,
  summarizeCapture16Quality,
  updateLandmarkMotion,
  type AutonomousArrow,
  type Capture16Evaluation,
  type Capture16Manifest,
  type Capture16Mode,
  type Capture16Phase,
  type Capture16SlotSpec,
  type Capture16YawPresetId,
  type Captured16Frame,
  type FaceQualityMetrics,
  type GuidedSweepProgress,
} from "@/lib/capture16";
import { downloadBlob, downloadJson } from "@/lib/export";
import { faceBoxFromPoints } from "@/lib/guidedCapture";
import { pickLocale, useLocale, type Locale } from "@/lib/i18n";
import {
  Recon3dApiError,
  createHttpRecon3DProvider,
  describeRecon3dStage,
  loadSessionRecon3dConfig,
  resolveActiveWorkerConfig,
  saveSessionRecon3dConfig,
  type Recon3dJobSnapshot,
} from "@/lib/recon3dClient";
import { saveSandboxHandoffModel } from "@/lib/recon3dStorage";
import { createVideoLandmarkerSession, type VideoLandmarkerSession } from "@/lib/videoDetection";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/store/settings";
import type { PixelStats } from "@facelab/domain/analysis/quality";
import type { HeadPose } from "@facelab/domain/analysis/types";

const DETECT_INTERVAL_MS = 42;
const AUTO_CAPTURE_COOLDOWN_MS = 220;
const AUTONOMOUS_CAPTURE_COOLDOWN_MS = 110;
const SWEEP_CAPTURE_COOLDOWN_MS = 90;
const COACH_DEBOUNCE_MS = 220;

const NEUTRAL_PIXEL_STATS: PixelStats = {
  laplacianVariance: 0,
  meanLuma: 0,
  clippedHighlights: 0,
  clippedShadows: 1,
  contrast: 0,
  width: 0,
  height: 0,
};

export interface Capture16StudioProps {
  onBlobsReady?: (payload: {
    blobs: Blob[];
    filenames: string[];
    manifest: Capture16Manifest;
    totalBytes: number;
  }) => void;
  onZipExported?: (info: { filename: string; sizeBytes: number; fileCount: number }) => void;
  className?: string;
}

interface WorkerPayloadReceipt {
  field: "views";
  filenames: string[];
  mimeType: "image/png";
  totalBytes: number;
  complete: boolean;
}

type ReconFlowPhase = "idle" | "submitting" | "polling" | "downloading" | "error";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatYaw(deg: number | null | undefined): string {
  if (deg === null || deg === undefined || !Number.isFinite(deg)) return "—";
  const rounded = Math.round(deg);
  return `${rounded > 0 ? "+" : ""}${rounded}°`;
}

function getSlotLabel(slot: Capture16SlotSpec, locale: Locale): string {
  return pickLocale(locale, { en: slot.labelEn, pl: slot.labelPl });
}

function metricsToPixelStats(metrics: FaceQualityMetrics | null): PixelStats {
  if (!metrics) return NEUTRAL_PIXEL_STATS;
  return {
    laplacianVariance: metrics.laplacianVariance,
    meanLuma: metrics.meanLuma,
    clippedHighlights: metrics.overexposedRatio,
    clippedShadows: metrics.underexposedRatio,
    contrast: metrics.contrast,
    width: metrics.width,
    height: metrics.height,
  };
}

/** Best-effort request for the widest supported hardware zoom (prevents Android digital crop). */
async function tryResetHardwareZoom(stream: MediaStream): Promise<void> {
  const track = stream.getVideoTracks()[0];
  if (!track || typeof track.getCapabilities !== "function" || typeof track.applyConstraints !== "function") {
    return;
  }
  try {
    const caps = track.getCapabilities() as MediaTrackCapabilities & { zoom?: { min?: number; max?: number } };
    if (caps.zoom && typeof caps.zoom.min === "number" && Number.isFinite(caps.zoom.min)) {
      await track.applyConstraints({
        advanced: [{ zoom: caps.zoom.min } as MediaTrackConstraintSet],
      });
    }
  } catch {
    /* ignore unsupported camera zoom constraints */
  }
}

/** Polar coordinate along the top semicircle arc (`yawMin` left -> `0°` top -> `yawMax` right). */
function yawToArcPoint(
  yawDeg: number,
  cx: number,
  cy: number,
  radius: number,
  yawMin: number,
  yawMax: number,
): { x: number; y: number } {
  const clamped = Math.max(yawMin, Math.min(yawMax, yawDeg));
  const t = (clamped - yawMin) / Math.max(1, yawMax - yawMin);
  const angleRad = Math.PI * (0.14 + (1 - t) * 0.72);
  return {
    x: cx + Math.cos(angleRad) * radius,
    y: cy - Math.sin(angleRad) * radius,
  };
}

function describeArcSegment(
  yawStart: number,
  yawEnd: number,
  cx: number,
  cy: number,
  radius: number,
  yawMin: number,
  yawMax: number,
): string {
  const p1 = yawToArcPoint(yawStart, cx, cy, radius, yawMin, yawMax);
  const p2 = yawToArcPoint(yawEnd, cx, cy, radius, yawMin, yawMax);
  return `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} A ${radius} ${radius} 0 0 1 ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
}

function YawArcOverlay({
  slots,
  yawMin,
  yawMax,
  framesBySlot,
  activeSlotIndex,
  liveYaw,
  sweepGuideYaw,
  aligned,
  warnTone,
  reducedMotion,
}: {
  slots: readonly Capture16SlotSpec[];
  yawMin: number;
  yawMax: number;
  framesBySlot: Record<number, Captured16Frame | undefined>;
  activeSlotIndex: number;
  liveYaw: number | null;
  sweepGuideYaw: number | null;
  aligned: boolean;
  warnTone: boolean;
  reducedMotion: boolean;
}) {
  const cx = 160;
  const cy = 196;
  const arcRadius = 128;
  const livePoint =
    liveYaw !== null && Number.isFinite(liveYaw) ? yawToArcPoint(liveYaw, cx, cy, arcRadius, yawMin, yawMax) : null;
  const guidePoint =
    sweepGuideYaw !== null && Number.isFinite(sweepGuideYaw)
      ? yawToArcPoint(sweepGuideYaw, cx, cy, arcRadius, yawMin, yawMax)
      : null;

  return (
    <svg
      viewBox="0 0 320 320"
      className="pointer-events-none absolute inset-0 m-auto h-full w-full max-w-[440px]"
      aria-hidden="true"
      data-testid="capture16-yaw-arc"
    >
      {slots.map((slot) => {
        const halfGap = 0.6;
        const step = (yawMax - yawMin) / (CAPTURE16_COUNT - 1);
        const start = Math.max(yawMin, slot.targetYawDeg - step / 2 + halfGap);
        const end = Math.min(yawMax, slot.targetYawDeg + step / 2 - halfGap);
        const captured = Boolean(framesBySlot[slot.index]);
        const isActive = slot.index === activeSlotIndex;
        return (
          <path
            key={slot.index}
            d={describeArcSegment(start, end, cx, cy, arcRadius, yawMin, yawMax)}
            fill="none"
            stroke={captured ? "#34d399" : isActive ? (warnTone ? "#fbbf24" : "#38bdf8") : "rgba(255,255,255,0.22)"}
            strokeWidth={isActive ? 7.5 : captured ? 6 : 4.5}
            strokeLinecap="round"
            className={isActive && !captured && !reducedMotion ? "animate-pulse" : undefined}
          />
        );
      })}

      {/* Face ID framing oval */}
      <ellipse
        cx={cx}
        cy="176"
        rx="74"
        ry="100"
        fill="none"
        stroke={aligned ? "rgba(52,211,153,0.9)" : warnTone ? "rgba(251,191,36,0.85)" : "rgba(255,255,255,0.42)"}
        strokeWidth={aligned ? 2.8 : 1.75}
        strokeDasharray={aligned ? undefined : "6 6"}
        className="transition-colors duration-200"
      />

      {guidePoint && (
        <circle
          cx={guidePoint.x.toFixed(1)}
          cy={guidePoint.y.toFixed(1)}
          r="11"
          fill="none"
          stroke="rgba(56,189,248,0.85)"
          strokeWidth="2"
        />
      )}

      {livePoint && (
        <g>
          <circle cx={livePoint.x.toFixed(1)} cy={livePoint.y.toFixed(1)} r="8" fill="rgba(56,189,248,0.28)" />
          <circle
            cx={livePoint.x.toFixed(1)}
            cy={livePoint.y.toFixed(1)}
            r="4.5"
            fill={aligned ? "#34d399" : warnTone ? "#fbbf24" : "#38bdf8"}
            stroke="#0b1120"
            strokeWidth="1.5"
          />
        </g>
      )}
    </svg>
  );
}

const PHASE_SPECS: readonly {
  id: Capture16Phase;
  labelEn: string;
  labelPl: string;
  range: readonly [number, number];
}[] = [
  { id: "left", labelEn: "1. Left profile", labelPl: "1. Lewy profil", range: [0, 4] },
  { id: "front", labelEn: "2. Front", labelPl: "2. Przód", range: [5, 10] },
  { id: "right", labelEn: "3. Right profile", labelPl: "3. Prawy profil", range: [11, 15] },
];

const WORKER_STEP_SPECS: readonly {
  id: "preprocessing" | "inferring" | "coloring";
  labelEn: string;
  labelPl: string;
}[] = [
  { id: "preprocessing", labelEn: "Prepare views", labelPl: "Przygotowanie" },
  { id: "inferring", labelEn: "3D reconstruction", labelPl: "Rekonstrukcja 3D" },
  { id: "coloring", labelEn: "Apply colors", labelPl: "Nakładanie kolorów" },
];

function buildPingPongIndices(indices: readonly number[]): number[] {
  if (indices.length <= 2) return [...indices];
  const reversed = [...indices].slice(1, -1).reverse();
  return [...indices, ...reversed];
}

function formatReconError(error: unknown, locale: Locale): string {
  const L = (en: string, pl: string) => pickLocale(locale, { en, pl });
  if (error instanceof Recon3dApiError) {
    if (error.status === 401) {
      return L(
        "Worker rejected authorization token (401). Check your Bearer token in Advanced options.",
        "Worker odrzucił token autoryzacji (401). Sprawdź token Bearer w Opcjach zaawansowanych.",
      );
    }
    if (error.status === 429) {
      return L(
        "Rate limit reached on GPU worker (429). Please wait and try again.",
        "Osiągnięto limit zapytań workera GPU (429). Odczekaj chwilę i spróbuj ponownie.",
      );
    }
    return error.message;
  }
  if (error instanceof Error) {
    if (error.name === "AbortError") {
      return L("3D generation was canceled.", "Generowanie modelu 3D zostało anulowane.");
    }
    return error.message;
  }
  return L("Could not reach the 3D worker.", "Nie udało się połączyć z workerem 3D.");
}

export function Capture16Studio({ onBlobsReady, onZipExported, className }: Capture16StudioProps) {
  const navigate = useNavigate();
  const locale = useLocale();
  const L = React.useCallback(<T,>(en: T, pl: T): T => pickLocale(locale, { en, pl }), [locale]);
  const reducedMotion = useReducedMotion();
  const detection = useSettingsStore((s) => s.settings.detection);

  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const statsCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const videoSessionRef = React.useRef<VideoLandmarkerSession | null>(null);
  const framesRef = React.useRef<Record<number, Captured16Frame | undefined>>({});
  const recentYawRef = React.useRef<number | null>(null);
  const visitedLeftEdgeRef = React.useRef(false);
  const visitedRightEdgeRef = React.useRef(false);
  const cameraStartTsRef = React.useRef<number>(0);
  const yawSmootherRef = React.useRef(createYawSmootherState());
  const motionStateRef = React.useRef(createLandmarkMotionState());
  const stableCountRef = React.useRef<{ slotIndex: number; count: number }>({ slotIndex: -1, count: 0 });
  const captureCooldownRef = React.useRef<Record<number, number>>({});
  const sampleCountsRef = React.useRef<Record<number, number>>({});
  const captureBusyRef = React.useRef(false);
  const mountedRef = React.useRef(true);
  const requestIdRef = React.useRef(0);
  const autoCaptureRef = React.useRef(true);
  const focusedSlotRef = React.useRef<number | null>(null);
  const localeRef = React.useRef<Locale>(locale);
  localeRef.current = locale;
  const coachTimerRef = React.useRef<number | null>(null);
  const pendingCoachRef = React.useRef<string>("");
  const sweepStartTsRef = React.useRef<number | null>(null);
  const autoSubmittedRef = React.useRef(false);
  const reconAbortRef = React.useRef<AbortController | null>(null);
  const lastFaceBoxRef = React.useRef<ReturnType<typeof faceBoxFromPoints>>(null);

  const [facing, setFacing] = React.useState<"user" | "environment">("user");
  const [videoAspect, setVideoAspect] = React.useState<number | null>(null);
  const [yawPreset, setYawPreset] = React.useState<Capture16YawPresetId>("standard");
  const yawPresetRef = React.useRef<Capture16YawPresetId>(yawPreset);
  yawPresetRef.current = yawPreset;
  const activePreset = CAPTURE16_YAW_PRESETS[yawPreset];
  const activeSlots = React.useMemo(() => buildCapture16Slots(yawPreset), [yawPreset]);
  const activeSlotsRef = React.useRef(activeSlots);
  activeSlotsRef.current = activeSlots;

  const [captureMode, setCaptureMode] = React.useState<Capture16Mode>("auto");
  const captureModeRef = React.useRef<Capture16Mode>(captureMode);
  captureModeRef.current = captureMode;
  const [sweepActive, setSweepActive] = React.useState(false);
  const sweepActiveRef = React.useRef(sweepActive);
  sweepActiveRef.current = sweepActive;
  const [sweepProgress, setSweepProgress] = React.useState<GuidedSweepProgress | null>(null);

  const [cameraActive, setCameraActive] = React.useState(false);
  const [startingCamera, setStartingCamera] = React.useState(false);
  const [warmupRemainingMs, setWarmupRemainingMs] = React.useState(0);
  const [cameraError, setCameraError] = React.useState<string | null>(null);
  const [detectorUnavailable, setDetectorUnavailable] = React.useState(false);
  const [autoCapture, setAutoCapture] = React.useState(true);
  autoCaptureRef.current = autoCapture;

  const [framesBySlot, setFramesBySlot] = React.useState<Record<number, Captured16Frame | undefined>>({});
  const [selectedSlot, setSelectedSlot] = React.useState<number | null>(null);
  const [focusedSlot, setFocusedSlot] = React.useState<number | null>(null);
  focusedSlotRef.current = focusedSlot;
  const [liveEval, setLiveEval] = React.useState<Capture16Evaluation | null>(null);
  const [liveArrow, setLiveArrow] = React.useState<AutonomousArrow>("center");
  const [livePose, setLivePose] = React.useState<HeadPose | null>(null);
  const [livePrompt, setLivePrompt] = React.useState<string>(() =>
    L(
      "Tap Start scan and slowly turn your head following the arrow.",
      "Kliknij Rozpocznij skan i powoli obracaj głowę za strzałką.",
    ),
  );
  const [statusNotice, setStatusNotice] = React.useState<string | null>(null);
  const [exportingZip, setExportingZip] = React.useState(false);
  const [importingFiles, setImportingFiles] = React.useState(false);
  const [payloadReceipt, setPayloadReceipt] = React.useState<WorkerPayloadReceipt | null>(null);
  const [scanCompletedBanner, setScanCompletedBanner] = React.useState(false);

  // Turntable scrubber state (inside Advanced/Debug)
  const [turntablePos, setTurntablePos] = React.useState(0);
  const [turntablePlaying, setTurntablePlaying] = React.useState(false);

  // Portable GPU worker bridge config (env or sessionStorage)
  const [workerUrlInput, setWorkerUrlInput] = React.useState(() => {
    const session = loadSessionRecon3dConfig();
    if (session.url) return session.url;
    return resolveActiveWorkerConfig({ url: detection.recon3dUrl }).endpoint ?? "";
  });
  const [workerTokenInput, setWorkerTokenInput] = React.useState(() => loadSessionRecon3dConfig().token);
  const workerUrlRef = React.useRef(workerUrlInput);
  workerUrlRef.current = workerUrlInput;
  const workerTokenRef = React.useRef(workerTokenInput);
  workerTokenRef.current = workerTokenInput;
  const [workerStatus, setWorkerStatus] = React.useState<string | null>(null);
  const [workerBusy, setWorkerBusy] = React.useState(false);
  const [reconPhase, setReconPhase] = React.useState<ReconFlowPhase>("idle");
  const [reconSnapshot, setReconSnapshot] = React.useState<Recon3dJobSnapshot | null>(null);
  const [reconError, setReconError] = React.useState<string | null>(null);

  const resolvedWorker = React.useMemo(
    () => resolveActiveWorkerConfig({ url: workerUrlInput || null, token: workerTokenInput || null }),
    [workerUrlInput, workerTokenInput],
  );
  const workerConfigured = Boolean(resolvedWorker.endpoint);

  const scheduleCoachAnnouncement = React.useCallback((next: string) => {
    if (next === pendingCoachRef.current) return;
    pendingCoachRef.current = next;
    if (coachTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(coachTimerRef.current);
    }
    if (typeof window === "undefined") {
      setLivePrompt(next);
      return;
    }
    coachTimerRef.current = window.setTimeout(() => {
      coachTimerRef.current = null;
      if (mountedRef.current) setLivePrompt(next);
    }, COACH_DEBOUNCE_MS);
  }, []);

  const disposeVideoSession = React.useCallback(() => {
    videoSessionRef.current?.dispose();
    videoSessionRef.current = null;
  }, []);

  const stopStream = React.useCallback(() => {
    requestIdRef.current += 1;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    disposeVideoSession();
    yawSmootherRef.current = createYawSmootherState();
    motionStateRef.current = createLandmarkMotionState();
    stableCountRef.current = { slotIndex: -1, count: 0 };
    sweepStartTsRef.current = null;
    sweepActiveRef.current = false;
    lastFaceBoxRef.current = null;
    setSweepActive(false);
    setSweepProgress(null);
    setWarmupRemainingMs(0);
    setCameraActive(false);
    setStartingCamera(false);
  }, [disposeVideoSession]);

  const revokeAllUrls = React.useCallback((map: Record<number, Captured16Frame | undefined>) => {
    for (const frame of Object.values(map)) {
      if (frame?.previewUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(frame.previewUrl);
      }
    }
  }, []);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      reconAbortRef.current?.abort();
      if (coachTimerRef.current !== null) {
        window.clearTimeout(coachTimerRef.current);
        coachTimerRef.current = null;
      }
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      videoSessionRef.current?.dispose();
      videoSessionRef.current = null;
      revokeAllUrls(framesRef.current);
      framesRef.current = {};
    };
  }, [revokeAllUrls]);

  const commitFrame = React.useCallback((frame: Captured16Frame) => {
    const previous = framesRef.current[frame.slotIndex];
    if (previous?.previewUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(previous.previewUrl);
    }
    const count = (sampleCountsRef.current[frame.slotIndex] ?? 0) + 1;
    sampleCountsRef.current[frame.slotIndex] = count;
    const withCount: Captured16Frame = { ...frame, sampleCount: count };
    const next = { ...framesRef.current, [frame.slotIndex]: withCount };
    framesRef.current = next;
    setFramesBySlot(next);
    setPayloadReceipt(null);
  }, []);

  const clearSlot = React.useCallback(
    (slotIndex: number) => {
      const existing = framesRef.current[slotIndex];
      if (existing?.previewUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(existing.previewUrl);
      }
      const next = { ...framesRef.current };
      delete next[slotIndex];
      delete sampleCountsRef.current[slotIndex];
      framesRef.current = next;
      setFramesBySlot(next);
      setPayloadReceipt(null);
      setScanCompletedBanner(false);
      autoSubmittedRef.current = false;
      setTurntablePlaying(false);
      setStatusNotice(
        L(
          `Cleared slot ${slotIndex + 1} (${formatCapture16Filename(slotIndex)}).`,
          `Wyczyszczono klatkę ${slotIndex + 1}.`,
        ),
      );
    },
    [L],
  );

  const resetAll = React.useCallback(() => {
    reconAbortRef.current?.abort();
    reconAbortRef.current = null;
    revokeAllUrls(framesRef.current);
    framesRef.current = {};
    sampleCountsRef.current = {};
    captureCooldownRef.current = {};
    recentYawRef.current = null;
    visitedLeftEdgeRef.current = false;
    visitedRightEdgeRef.current = false;
    autoSubmittedRef.current = false;
    yawSmootherRef.current = createYawSmootherState();
    motionStateRef.current = createLandmarkMotionState();
    stableCountRef.current = { slotIndex: -1, count: 0 };
    sweepStartTsRef.current = null;
    setSweepActive(false);
    setSweepProgress(null);
    setFramesBySlot({});
    setSelectedSlot(null);
    setFocusedSlot(null);
    setPayloadReceipt(null);
    setTurntablePos(0);
    setTurntablePlaying(false);
    setLiveEval(null);
    setLiveArrow("center");
    setScanCompletedBanner(false);
    setReconPhase("idle");
    setReconSnapshot(null);
    setReconError(null);
    setStatusNotice(L("All 16 slots cleared.", "Wyczyszczono wszystkie 16 klatek."));
  }, [revokeAllUrls, L]);

  const handlePresetChange = React.useCallback(
    (nextPreset: Capture16YawPresetId) => {
      setYawPreset(nextPreset);
      yawSmootherRef.current = createYawSmootherState();
      stableCountRef.current = { slotIndex: -1, count: 0 };
      const p = CAPTURE16_YAW_PRESETS[nextPreset];
      setStatusNotice(L(`Yaw range set to ${p.labelEn}.`, `Zakres kątów ustawiono na ${p.labelPl}.`));
    },
    [L],
  );

  const startCamera = React.useCallback(
    async (requestedFacing: "user" | "environment" = facing) => {
      stopStream();
      const reqId = ++requestIdRef.current;
      setCameraError(null);
      setStartingCamera(true);
      setScanCompletedBanner(false);
      visitedLeftEdgeRef.current = false;
      visitedRightEdgeRef.current = false;
      autoSubmittedRef.current = false;
      setReconError(null);

      const isSecure = typeof window !== "undefined" ? (window.isSecureContext ?? true) : true;
      if (!isSecure) {
        if (requestIdRef.current === reqId) {
          setStartingCamera(false);
          setCameraError(describeCapture16CameraError(null, false, locale));
        }
        return;
      }

      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        if (requestIdRef.current === reqId) {
          setStartingCamera(false);
          setCameraError(
            L(
              "Live camera API is unavailable in this browser. Use photo import in Advanced options.",
              "API kamery jest niedostępne w tej przeglądarce. Użyj importu zdjęć w Opcjach zaawansowanych.",
            ),
          );
        }
        return;
      }

      const viewport =
        typeof window !== "undefined" ? { width: window.innerWidth, height: window.innerHeight } : undefined;
      const constraintsList = buildCapture16CameraConstraints(requestedFacing, viewport);

      let stream: MediaStream | null = null;
      let lastError: unknown = null;

      try {
        for (const constraints of constraintsList) {
          if (requestIdRef.current !== reqId || !mountedRef.current) return;
          try {
            stream = await navigator.mediaDevices.getUserMedia(constraints);
            break;
          } catch (error: unknown) {
            lastError = error;
            const name = error && typeof error === "object" && "name" in error ? String(error.name) : "";
            if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") break;
            streamRef.current?.getTracks().forEach((t) => t.stop());
            streamRef.current = null;
          }
        }

        if (requestIdRef.current !== reqId || !mountedRef.current) {
          stream?.getTracks().forEach((t) => t.stop());
          return;
        }

        if (!stream) {
          setCameraError(describeCapture16CameraError(lastError, isSecure, locale));
          return;
        }

        await tryResetHardwareZoom(stream);

        if (requestIdRef.current !== reqId || !mountedRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        cameraStartTsRef.current = typeof performance !== "undefined" ? performance.now() : Date.now();
        setWarmupRemainingMs(CAPTURE16_WARMUP_MS);
        setVideoAspect(null);
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => undefined);
        }
        setCameraActive(true);
      } finally {
        if (requestIdRef.current === reqId) {
          setStartingCamera(false);
        }
      }
    },
    [facing, stopStream, locale, L],
  );

  // Attach MediaStream if <video> re-mounts after camera becomes active.
  React.useEffect(() => {
    const video = videoRef.current;
    const stream = streamRef.current;
    if (video && stream && video.srcObject !== stream) {
      video.srcObject = stream;
      void video.play().catch(() => undefined);
    }
  }, [cameraActive]);

  const sortedFrames = React.useMemo(
    () => sortCapture16Frames(Object.values(framesBySlot).filter((f): f is Captured16Frame => Boolean(f))),
    [framesBySlot],
  );
  const summary = React.useMemo(() => summarizeCapture16Quality(sortedFrames), [sortedFrames]);

  const activeSlotIndex = React.useMemo(() => {
    if (focusedSlot !== null) return focusedSlot;
    return liveEval?.activeSlotIndex ?? summary.missingSlots[0] ?? CAPTURE16_COUNT - 1;
  }, [focusedSlot, liveEval?.activeSlotIndex, summary.missingSlots]);
  const activeSlotSpec = activeSlots[activeSlotIndex]!;
  const selectedFrame = selectedSlot !== null ? (framesBySlot[selectedSlot] ?? null) : null;

  const runReconstructionFlow = React.useCallback(
    async (framesToSend: readonly Captured16Frame[]) => {
      if (framesToSend.length === 0) return;
      const { endpoint, token } = resolveActiveWorkerConfig({
        url: workerUrlInput || null,
        token: workerTokenInput || null,
      });
      if (!endpoint) {
        setReconError(
          L(
            "No GPU worker URL is configured yet. Paste your Modal/worker URL below or export the ZIP.",
            "Brak adresu workera GPU. Wklej URL Modala poniżej albo pobierz paczkę ZIP.",
          ),
        );
        return;
      }

      reconAbortRef.current?.abort();
      const abortController = new AbortController();
      reconAbortRef.current = abortController;

      setReconError(null);
      setReconSnapshot(null);
      setReconPhase("submitting");

      const provider = createHttpRecon3DProvider({ endpoint, token });
      try {
        const manifest = buildCapture16Manifest(framesToSend, { facing, yawPreset });
        const queued = await provider.submitViews(
          framesToSend.map((f) => f.blob),
          {
            manifest,
            filenames: framesToSend.map((f) => f.filename),
            signal: abortController.signal,
          },
        );
        if (!mountedRef.current || abortController.signal.aborted) return;

        setReconSnapshot(queued);
        setReconPhase("polling");

        const finished = await provider.pollJob(queued.jobId, {
          signal: abortController.signal,
          onUpdate: (snap) => {
            if (mountedRef.current) setReconSnapshot(snap);
          },
        });
        if (!mountedRef.current || abortController.signal.aborted) return;

        if (finished.status === "failed") {
          setReconPhase("error");
          setReconError(
            finished.error ||
              L("3D reconstruction failed on the worker.", "Rekonstrukcja 3D nie powiodła się na workerze."),
          );
          return;
        }

        setReconPhase("downloading");
        const mesh = await provider.downloadMesh(finished.jobId, abortController.signal);
        if (!mountedRef.current || abortController.signal.aborted) return;

        await saveSandboxHandoffModel({
          buffer: mesh.buffer,
          format: mesh.metadata.format,
          engine: mesh.metadata.engine,
          durationMs: mesh.metadata.durationMs ?? finished.telemetry?.durationMs ?? null,
          peakVramMb: mesh.metadata.peakVramMb ?? finished.telemetry?.peakVramMb ?? null,
          createdAt: Date.now(),
          fileName: mesh.fileName,
          colored: mesh.metadata.colored ?? finished.telemetry?.colored ?? undefined,
          directCoveragePct: mesh.metadata.directCoveragePct ?? finished.telemetry?.directCoveragePct ?? null,
          colorMode: mesh.metadata.colorMode ?? finished.telemetry?.colorMode ?? null,
          vertexCount: finished.telemetry?.vertexCount ?? null,
          faceCount: finished.telemetry?.faceCount ?? null,
        });

        setReconPhase("idle");
        navigate("/preview/mesh-sandbox?source=capture16");
      } catch (error) {
        if (!mountedRef.current) return;
        setReconPhase("error");
        setReconError(formatReconError(error, locale));
      } finally {
        if (reconAbortRef.current === abortController) {
          reconAbortRef.current = null;
        }
      }
    },
    [workerUrlInput, workerTokenInput, facing, yawPreset, locale, L, navigate],
  );
  const runReconstructionFlowRef = React.useRef(runReconstructionFlow);
  runReconstructionFlowRef.current = runReconstructionFlow;

  const detectConfig = React.useMemo(
    () => ({
      modelUrls: detection.modelUrls.length ? detection.modelUrls : undefined,
      delegate: detection.delegate,
    }),
    [detection.modelUrls, detection.delegate],
  );

  // Live MediaPipe VIDEO-mode loop (~24 fps) reusing GuidedCamera's proven detector.
  React.useEffect(() => {
    if (!cameraActive) return;
    let active = true;
    let rafId = 0;
    let lastDetectTs = 0;

    if (!statsCanvasRef.current && typeof document !== "undefined") {
      statsCanvasRef.current = document.createElement("canvas");
    }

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
            scheduleCoachAnnouncement(
              pickLocale(localeRef.current, {
                en: "Live pose tracker unavailable — open Advanced options to capture manually or import photos.",
                pl: "Śledzenie pozy niedostępne — otwórz Opcje zaawansowane, aby zrobić zdjęcia ręcznie lub zaimportować.",
              }),
            );
          }
          return;
        }
      }

      const tick = (now: number) => {
        if (!active) return;
        rafId = window.requestAnimationFrame(tick);

        if (now - lastDetectTs < DETECT_INTERVAL_MS) return;
        lastDetectTs = now;

        const video = videoRef.current;
        if (!video || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) return;

        const elapsedMs = Math.max(0, now - cameraStartTsRef.current);
        const remainingWarmup = Math.max(0, CAPTURE16_WARMUP_MS - elapsedMs);
        setWarmupRemainingMs(remainingWarmup);

        const frame = session!.detectFrame(video, now, "front");
        const rawPose: HeadPose | null =
          frame?.pose && facing === "user" ? { ...frame.pose, yaw: -frame.pose.yaw } : (frame?.pose ?? null);

        let smoothedPose: HeadPose | null = rawPose;
        if (rawPose && Number.isFinite(rawPose.yaw)) {
          const smoothed = pushYawSample(yawSmootherRef.current, rawPose.yaw, { windowSize: 5, alpha: 0.42 });
          yawSmootherRef.current = smoothed.state;
          const yawDeg = smoothed.smoothedYawDeg ?? rawPose.yaw;
          recentYawRef.current = yawDeg;
          smoothedPose = { ...rawPose, yaw: yawDeg };

          if (yawDeg <= -(activePreset.yawMax - 12)) visitedLeftEdgeRef.current = true;
          if (yawDeg >= activePreset.yawMax - 12) visitedRightEdgeRef.current = true;
        }

        const faceBox = frame
          ? (faceBoxFromMesh3d(frame.mesh3d) ??
            faceBoxFromPoints(Object.values(frame.points), frame.width, frame.height))
          : null;
        lastFaceBoxRef.current = faceBox;

        // Sample pixel quality strictly inside the detected face ROI (never whole-frame fake defaults).
        const faceMetrics = sampleFaceRegionStats(video, statsCanvasRef.current, faceBox);
        const anchors = frame ? extractMotionAnchors(frame.mesh3d) : null;
        const motion = updateLandmarkMotion(motionStateRef.current, anchors, now);
        motionStateRef.current = motion.state;

        const slotsNow = activeSlotsRef.current;
        const presetNow = yawPresetRef.current;
        const modeNow = captureModeRef.current;
        const inSweep = modeNow === "sweep" && sweepActiveRef.current;

        let evaluation: Capture16Evaluation;
        let arrow: AutonomousArrow;
        let cooldownMs = AUTO_CAPTURE_COOLDOWN_MS;

        if (modeNow === "auto") {
          cooldownMs = AUTONOMOUS_CAPTURE_COOLDOWN_MS;
          const autoEval = evaluateAutonomousScanFrame({
            faceCount: frame?.faceCount ?? 0,
            box: faceBox,
            pose: smoothedPose,
            faceMetrics,
            landmarkVelocity: motion.velocityPerSec,
            cameraElapsedMs: elapsedMs,
            blendshapes: frame?.blendshapes,
            capturedSlots: framesRef.current,
            yawPreset: presetNow,
            visitedLeftEdge: visitedLeftEdgeRef.current,
            visitedRightEdge: visitedRightEdgeRef.current,
            recentYawDeg: recentYawRef.current,
            locale: localeRef.current,
          });
          evaluation = autoEval;
          arrow = autoEval.arrow;
        } else if (inSweep) {
          cooldownMs = SWEEP_CAPTURE_COOLDOWN_MS;
          if (sweepStartTsRef.current === null) {
            sweepStartTsRef.current = now;
          }
          const elapsed = now - sweepStartTsRef.current;
          const prog = computeGuidedSweepProgress(elapsed, presetNow, CAPTURE16_SWEEP_DURATION_MS);
          setSweepProgress(prog);

          evaluation = evaluateGuidedSweepFrame({
            faceCount: frame?.faceCount ?? 0,
            box: faceBox,
            pose: smoothedPose,
            stats: metricsToPixelStats(faceMetrics),
            blendshapes: frame?.blendshapes,
            capturedSlots: framesRef.current,
            recentYawDeg: recentYawRef.current,
            yawPreset: presetNow,
            sweepGuideYawDeg: prog.guideYawDeg,
            locale: localeRef.current,
          });
          arrow =
            evaluation.turnHint === "done" ? "done" : evaluation.turnHint === "hold" ? "center" : evaluation.turnHint;

          if (prog.finished || (evaluation.allComplete && elapsed >= 5000)) {
            sweepStartTsRef.current = null;
            sweepActiveRef.current = false;
            setSweepActive(false);
            setSweepProgress(null);
            const capturedNow = Object.values(framesRef.current).filter(Boolean).length;
            setStatusNotice(
              capturedNow >= CAPTURE16_COUNT
                ? pickLocale(localeRef.current, {
                    en: "Guided sweep complete — all 16 angles captured.",
                    pl: "Płynny obrót zakończony — zebrano wszystkie 16 ujęć.",
                  })
                : pickLocale(localeRef.current, {
                    en: `Guided sweep finished (${capturedNow}/16).`,
                    pl: `Płynny obrót zakończony (${capturedNow}/16).`,
                  }),
            );
          }
        } else {
          const prelim = evaluateCapture16Frame({
            faceCount: frame?.faceCount ?? 0,
            box: faceBox,
            pose: smoothedPose,
            stats: metricsToPixelStats(faceMetrics),
            blendshapes: frame?.blendshapes,
            capturedSlots: framesRef.current,
            focusedSlotIndex: focusedSlotRef.current,
            recentYawDeg: recentYawRef.current,
            detectorAvailable: true,
            yawPreset: presetNow,
            cameraElapsedMs: elapsedMs,
            faceMetrics,
            landmarkVelocity: motion.velocityPerSec,
            locale: localeRef.current,
          });
          if (
            prelim.matchedSlotIndex !== null &&
            prelim.checks.faceOk &&
            prelim.checks.framingOk &&
            prelim.checks.lightingOk &&
            prelim.checks.sharpnessOk &&
            prelim.checks.neutralOk
          ) {
            if (stableCountRef.current.slotIndex === prelim.matchedSlotIndex) {
              stableCountRef.current.count += 1;
            } else {
              stableCountRef.current = { slotIndex: prelim.matchedSlotIndex, count: 1 };
            }
          } else {
            stableCountRef.current = { slotIndex: -1, count: 0 };
          }
          evaluation = evaluateCapture16Frame({
            faceCount: frame?.faceCount ?? 0,
            box: faceBox,
            pose: smoothedPose,
            stats: metricsToPixelStats(faceMetrics),
            blendshapes: frame?.blendshapes,
            capturedSlots: framesRef.current,
            focusedSlotIndex: focusedSlotRef.current,
            recentYawDeg: recentYawRef.current,
            detectorAvailable: true,
            yawPreset: presetNow,
            consecutiveStableFrames: stableCountRef.current.count,
            cameraElapsedMs: elapsedMs,
            faceMetrics,
            landmarkVelocity: motion.velocityPerSec,
            locale: localeRef.current,
          });
          arrow =
            evaluation.turnHint === "done" ? "done" : evaluation.turnHint === "hold" ? "center" : evaluation.turnHint;
        }

        setLivePose(smoothedPose);
        setLiveEval(evaluation);
        setLiveArrow(arrow);
        scheduleCoachAnnouncement(evaluation.prompt);

        const autoEnabled = modeNow === "auto" || inSweep || autoCaptureRef.current;
        if (
          autoEnabled &&
          evaluation.shouldCaptureSlot !== null &&
          !captureBusyRef.current &&
          now - (captureCooldownRef.current[evaluation.shouldCaptureSlot] ?? 0) >= cooldownMs
        ) {
          const slotIndex = evaluation.shouldCaptureSlot;
          const slot = slotsNow[slotIndex]!;
          const wasFocusedRetake = focusedSlotRef.current === slotIndex;
          captureBusyRef.current = true;
          captureCooldownRef.current[slotIndex] = now;

          void captureVideoSquarePng(video, CAPTURE16_TARGET_SIZE, faceBox)
            .then(({ blob, width, height }) => {
              if (!active || !mountedRef.current) return;
              const captured: Captured16Frame = {
                slotIndex,
                filename: slot.filename,
                blob,
                previewUrl: URL.createObjectURL(blob),
                width,
                height,
                sizeBytes: blob.size,
                targetYawDeg: slot.targetYawDeg,
                measuredPose: smoothedPose,
                neutralExpression: evaluation.expression.neutral,
                expressionIssues: [...evaluation.expression.issues],
                qualityScore: evaluation.frameQuality,
                sharpness: evaluation.sharpness,
                exposure: evaluation.exposure,
                source: "auto",
                capturedAt: Date.now(),
              };
              commitFrame(captured);
              if (wasFocusedRetake) {
                setFocusedSlot(null);
              }
            })
            .catch(() => undefined)
            .finally(() => {
              captureBusyRef.current = false;
            });
        }

        if (modeNow === "auto" && evaluation.allComplete && !captureBusyRef.current && !autoSubmittedRef.current) {
          autoSubmittedRef.current = true;
          const completedFrames = sortCapture16Frames(
            Object.values(framesRef.current).filter((f): f is Captured16Frame => Boolean(f)),
          );
          if (completedFrames.length >= CAPTURE16_COUNT) {
            stopStream();
            setScanCompletedBanner(true);
            const activeCfg = resolveActiveWorkerConfig({
              url: workerUrlRef.current || null,
              token: workerTokenRef.current || null,
            });
            if (activeCfg.endpoint) {
              void runReconstructionFlowRef.current(completedFrames);
            }
          }
        }
      };

      rafId = window.requestAnimationFrame(tick);
    };

    void startLoop();
    return () => {
      active = false;
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [cameraActive, activePreset.yawMax, detectConfig, facing, commitFrame, scheduleCoachAnnouncement, stopStream]);

  const handleToggleSweep = React.useCallback(() => {
    if (sweepActive) {
      sweepStartTsRef.current = null;
      sweepActiveRef.current = false;
      setSweepActive(false);
      setSweepProgress(null);
      setStatusNotice(L("Guided sweep paused.", "Płynny obrót zatrzymany."));
      return;
    }
    setCaptureMode("sweep");
    setFocusedSlot(null);
    sweepStartTsRef.current = null;
    sweepActiveRef.current = true;
    setSweepActive(true);
    setSweepProgress(computeGuidedSweepProgress(0, yawPreset, CAPTURE16_SWEEP_DURATION_MS));
    if (!cameraActive) {
      void startCamera(facing);
    }
  }, [sweepActive, yawPreset, cameraActive, startCamera, facing, L]);

  const captureManualSlot = React.useCallback(async () => {
    const video = videoRef.current;
    if (!video || video.videoWidth <= 0 || video.videoHeight <= 0 || captureBusyRef.current) return;
    captureBusyRef.current = true;
    const slot = activeSlots[activeSlotIndex]!;
    try {
      const box = lastFaceBoxRef.current;
      const { blob, width, height } = await captureVideoSquarePng(video, CAPTURE16_TARGET_SIZE, box);
      const metrics = sampleFaceRegionStats(video, statsCanvasRef.current, box);
      const evaluation = evaluateCapture16Frame({
        faceCount: livePose ? 1 : 0,
        box,
        pose: livePose,
        stats: metricsToPixelStats(metrics),
        faceMetrics: metrics,
        capturedSlots: framesRef.current,
        focusedSlotIndex: slot.index,
        detectorAvailable: !detectorUnavailable,
        yawPreset,
        locale,
      });
      commitFrame({
        slotIndex: slot.index,
        filename: slot.filename,
        blob,
        previewUrl: URL.createObjectURL(blob),
        width,
        height,
        sizeBytes: blob.size,
        targetYawDeg: slot.targetYawDeg,
        measuredPose: livePose,
        neutralExpression: evaluation.expression.neutral,
        expressionIssues: [...evaluation.expression.issues],
        qualityScore: Math.max(50, evaluation.frameQuality),
        sharpness: evaluation.sharpness,
        exposure: evaluation.exposure,
        source: "manual",
        capturedAt: Date.now(),
        locked: true,
      });
      setSelectedSlot(slot.index);
      if (focusedSlot === slot.index) setFocusedSlot(null);
      setStatusNotice(
        L(
          `Captured slot ${slot.index + 1}/16 (${slot.filename}).`,
          `Zapisano klatkę ${slot.index + 1}/16 (${slot.filename}).`,
        ),
      );
    } catch (error) {
      setCameraError(
        error instanceof Error ? error.message : L("Could not capture frame.", "Nie udało się zapisać klatki."),
      );
    } finally {
      captureBusyRef.current = false;
    }
  }, [activeSlots, activeSlotIndex, livePose, detectorUnavailable, yawPreset, locale, commitFrame, focusedSlot, L]);

  const handleImportFiles = React.useCallback(
    async (rawFiles: File[]) => {
      const files = rawFiles.filter((file) => file.type.startsWith("image/"));
      if (files.length === 0) return;

      setImportingFiles(true);
      try {
        const emptyIndices: number[] = [];
        for (let i = 0; i < CAPTURE16_COUNT; i++) {
          if (!framesRef.current[i]) emptyIndices.push(i);
        }
        const targets =
          emptyIndices.length > 0
            ? emptyIndices.slice(0, files.length)
            : Array.from({ length: Math.min(files.length, CAPTURE16_COUNT) }, (_, i) => i);

        let imported = 0;
        for (let i = 0; i < targets.length; i++) {
          const slotIndex = targets[i]!;
          const file = files[i]!;
          const slot = activeSlots[slotIndex]!;
          const { blob, width, height } = await imageFileToSquarePng(file, CAPTURE16_TARGET_SIZE);
          if (!mountedRef.current) return;
          commitFrame({
            slotIndex,
            filename: slot.filename,
            blob,
            previewUrl: URL.createObjectURL(blob),
            width,
            height,
            sizeBytes: blob.size,
            targetYawDeg: slot.targetYawDeg,
            measuredPose: null,
            neutralExpression: true,
            expressionIssues: [],
            qualityScore: 70,
            sharpness: 70,
            exposure: 70,
            source: "upload",
            capturedAt: Date.now(),
          });
          imported += 1;
        }
        setStatusNotice(
          L(
            `Imported ${imported} image(s) as 512×512 PNG views.`,
            `Zaimportowano ${imported} zdjęć jako klatki PNG 512×512.`,
          ),
        );
      } catch (error) {
        setCameraError(
          error instanceof Error ? error.message : L("Failed to import images.", "Nie udało się zaimportować zdjęć."),
        );
      } finally {
        if (mountedRef.current) setImportingFiles(false);
      }
    },
    [activeSlots, commitFrame, L],
  );

  const handleToggleCameraFacing = React.useCallback(() => {
    const next: "user" | "environment" = facing === "user" ? "environment" : "user";
    setFacing(next);
    if (cameraActive) {
      void startCamera(next);
    }
  }, [facing, cameraActive, startCamera]);

  const handleExportZip = React.useCallback(async () => {
    if (sortedFrames.length === 0 || exportingZip) return;
    setExportingZip(true);
    try {
      const zip = await buildCapture16ZipBlob(sortedFrames, { facing, yawPreset });
      downloadBlob(zip.blob, zip.filename);
      onZipExported?.({ filename: zip.filename, sizeBytes: zip.blob.size, fileCount: zip.fileCount });
      setStatusNotice(
        L(
          `Downloaded ${zip.filename} (${zip.fileCount} files, ${formatBytes(zip.blob.size)}).`,
          `Pobrano ${zip.filename} (${zip.fileCount} plików, ${formatBytes(zip.blob.size)}).`,
        ),
      );
    } finally {
      if (mountedRef.current) setExportingZip(false);
    }
  }, [sortedFrames, exportingZip, facing, yawPreset, onZipExported, L]);

  const handleDownloadManifest = React.useCallback(() => {
    if (sortedFrames.length === 0) return;
    const manifest = buildCapture16Manifest(sortedFrames, { facing, yawPreset });
    downloadJson(manifest, "manifest.json");
    setStatusNotice(L("Downloaded manifest.json.", "Pobrano manifest.json."));
  }, [sortedFrames, facing, yawPreset, L]);

  const handlePrepareWorkerBlobs = React.useCallback(() => {
    if (sortedFrames.length === 0) return;
    const payload = buildWorkerFormData(sortedFrames, { facing, yawPreset });
    setPayloadReceipt({
      field: "views",
      filenames: payload.filenames,
      mimeType: "image/png",
      totalBytes: payload.totalBytes,
      complete: payload.manifest.complete,
    });
    onBlobsReady?.({
      blobs: payload.blobs,
      filenames: payload.filenames,
      manifest: payload.manifest,
      totalBytes: payload.totalBytes,
    });
    setStatusNotice(
      L(
        `Prepared ${payload.blobs.length} PNG blobs (${formatBytes(payload.totalBytes)}) for 3D worker.`,
        `Przygotowano ${payload.blobs.length} blobów PNG (${formatBytes(payload.totalBytes)}) pod worker 3D.`,
      ),
    );
  }, [sortedFrames, facing, yawPreset, onBlobsReady, L]);

  const handleSaveWorkerConfig = React.useCallback((nextUrl: string, nextToken: string) => {
    setWorkerUrlInput(nextUrl);
    setWorkerTokenInput(nextToken);
    saveSessionRecon3dConfig({ url: nextUrl, token: nextToken });
  }, []);

  const handleWorkerHealth = React.useCallback(async () => {
    setWorkerBusy(true);
    setWorkerStatus(null);
    try {
      const cfg = resolveActiveWorkerConfig({ url: workerUrlInput || null, token: workerTokenInput || null });
      if (!cfg.endpoint) {
        setWorkerStatus(L("Worker URL is empty or invalid.", "Adres workera jest pusty lub nieprawidłowy."));
        return;
      }
      const provider = createHttpRecon3DProvider(cfg);
      const info = await provider.health();
      setWorkerStatus(
        L(
          `OK · engine: ${info.engine} · GPU: ${info.gpuName ?? (info.gpuAvailable ? "yes" : "cpu")} · weights: ${info.weightsReady ? "ready" : "missing"}`,
          `OK · silnik: ${info.engine} · GPU: ${info.gpuName ?? (info.gpuAvailable ? "tak" : "cpu")} · wagi: ${info.weightsReady ? "gotowe" : "brak"}`,
        ),
      );
    } catch (error) {
      setWorkerStatus(formatReconError(error, locale));
    } finally {
      if (mountedRef.current) setWorkerBusy(false);
    }
  }, [workerUrlInput, workerTokenInput, locale, L]);

  // Ping-pong turntable loop for reviewing captured rotation smoothness.
  const pingPongOrder = React.useMemo(() => buildPingPongIndices(sortedFrames.map((_, i) => i)), [sortedFrames]);

  React.useEffect(() => {
    if (!turntablePlaying || reducedMotion || sortedFrames.length < 2) return;
    let step = 0;
    const timer = window.setInterval(() => {
      step = (step + 1) % pingPongOrder.length;
      setTurntablePos(pingPongOrder[step] ?? 0);
    }, 240);
    return () => window.clearInterval(timer);
  }, [turntablePlaying, reducedMotion, sortedFrames.length, pingPongOrder]);

  const clampedTurntableIdx = Math.min(turntablePos, Math.max(0, sortedFrames.length - 1));
  const turntableFrame = sortedFrames[clampedTurntableIdx] ?? null;

  const phaseCounts = React.useMemo(() => {
    return PHASE_SPECS.map((phase) => {
      let done = 0;
      const total = phase.range[1] - phase.range[0] + 1;
      for (let i = phase.range[0]; i <= phase.range[1]; i++) {
        if (framesBySlot[i]) done += 1;
      }
      return { ...phase, done, total, active: activeSlotIndex >= phase.range[0] && activeSlotIndex <= phase.range[1] };
    });
  }, [framesBySlot, activeSlotIndex]);

  const checks = liveEval?.checks;
  const alignedReady = Boolean(liveEval && (liveEval.shouldCaptureSlot !== null || liveEval.checks.angleOk));
  const warnTone = Boolean(
    liveEval &&
    (liveEval.waitingReason === "too-bright" ||
      liveEval.waitingReason === "too-dark" ||
      liveEval.waitingReason === "moving-too-fast" ||
      liveEval.waitingReason === "blurry" ||
      liveEval.waitingReason === "expression"),
  );

  const isReconBusy = reconPhase === "submitting" || reconPhase === "polling" || reconPhase === "downloading";
  const reconProgressPct =
    reconPhase === "downloading"
      ? 98
      : reconPhase === "submitting"
        ? 8
        : reconSnapshot
          ? Math.max(10, Math.round(reconSnapshot.progress))
          : 5;

  return (
    <div className={cn("space-y-4", className)} data-testid="capture16-studio">
      {/* Compact top progress header */}
      <Glass className="p-3.5 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ol
            className="flex flex-wrap items-center gap-1.5"
            aria-label={L("Capture sweep phases", "Etapy obrotu głowy")}
          >
            {phaseCounts.map((phase) => {
              const complete = phase.done === phase.total;
              return (
                <li
                  key={phase.id}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                    complete
                      ? "border-good/40 bg-good/10 text-good"
                      : phase.active
                        ? "border-accent/40 bg-accent/10 text-accent"
                        : "border-line bg-raised/60 text-muted",
                  )}
                >
                  {complete && <Check className="h-3 w-3" aria-hidden="true" />}
                  <span>{pickLocale(locale, { en: phase.labelEn, pl: phase.labelPl })}</span>
                  <span className="numeric opacity-80">
                    {phase.done}/{phase.total}
                  </span>
                </li>
              );
            })}
          </ol>

          <Badge tone={summary.complete ? "good" : "accent"}>
            {summary.captured} / {CAPTURE16_COUNT} {L("frames", "klatek")}
          </Badge>
        </div>

        <div className="mt-3">
          <label htmlFor="capture16-progress" className="sr-only">
            {L("Captured frames progress", "Postęp zbierania klatek")}
          </label>
          <progress
            id="capture16-progress"
            value={summary.captured}
            max={CAPTURE16_COUNT}
            className="h-2 w-full appearance-none overflow-hidden rounded-full border-0 bg-raised accent-accent [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-accent [&::-webkit-progress-bar]:bg-transparent [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-accent [&::-webkit-progress-value]:transition-[inline-size] [&::-webkit-progress-value]:duration-200"
          />
        </div>
      </Glass>

      {/* Main Face ID Camera Card (mobile-first, natural proportions, zero artificial zoom) */}
      <Glass className="p-3.5 sm:p-5">
        <div
          className="relative mx-auto w-full max-w-md overflow-hidden rounded-3xl border border-line/70 bg-slate-950 shadow-pop"
          style={{
            aspectRatio: videoAspect ? String(videoAspect) : "3 / 4",
            maxHeight: "66dvh",
          }}
        >
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              if (v.videoWidth > 0 && v.videoHeight > 0) {
                setVideoAspect(Math.max(0.56, Math.min(1.6, v.videoWidth / v.videoHeight)));
              }
            }}
            className={cn(
              "h-full w-full object-cover transition-opacity duration-200",
              facing === "user" && "-scale-x-100",
              cameraActive ? "opacity-100" : "opacity-0",
            )}
          />

          <YawArcOverlay
            slots={activeSlots}
            yawMin={activePreset.yawMin}
            yawMax={activePreset.yawMax}
            framesBySlot={framesBySlot}
            activeSlotIndex={activeSlotIndex}
            liveYaw={livePose?.yaw ?? null}
            sweepGuideYaw={sweepActive ? (sweepProgress?.guideYawDeg ?? null) : null}
            aligned={alignedReady}
            warnTone={warnTone}
            reducedMotion={reducedMotion}
          />

          {/* Top subtle HUD */}
          {cameraActive && (
            <div className="pointer-events-none absolute inset-x-3 top-3 flex items-center justify-between gap-2">
              <span className="rounded-full bg-slate-950/75 px-2.5 py-1 font-mono text-[11px] font-medium text-white backdrop-blur-md">
                {summary.captured}/{CAPTURE16_COUNT}
              </span>
              {warmupRemainingMs > 0 ? (
                <span className="rounded-full border border-amber-400/40 bg-amber-950/80 px-2.5 py-1 text-[11px] font-medium text-amber-200 backdrop-blur-md">
                  {L(
                    `Calibrating ${(warmupRemainingMs / 1000).toFixed(1)}s`,
                    `Kalibracja ${(warmupRemainingMs / 1000).toFixed(1)} s`,
                  )}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-950/75 px-2.5 py-1 text-[11px] font-medium text-emerald-300 backdrop-blur-md">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  {L("Quality gate active", "Filtr jakości")}
                </span>
              )}
            </div>
          )}

          {/* Animated directional guidance arrows */}
          {cameraActive && !cameraError && liveArrow === "left" && (
            <div className="pointer-events-none absolute inset-y-0 left-3 flex items-center" aria-hidden="true">
              <span
                className={cn(
                  "flex h-11 w-11 items-center justify-center rounded-full border border-white/30 bg-slate-950/65 text-white backdrop-blur-md",
                  !reducedMotion && "animate-pulse",
                )}
              >
                <ArrowLeft className="h-5 w-5" />
              </span>
            </div>
          )}
          {cameraActive && !cameraError && liveArrow === "right" && (
            <div className="pointer-events-none absolute inset-y-0 right-3 flex items-center" aria-hidden="true">
              <span
                className={cn(
                  "flex h-11 w-11 items-center justify-center rounded-full border border-white/30 bg-slate-950/65 text-white backdrop-blur-md",
                  !reducedMotion && "animate-pulse",
                )}
              >
                <ArrowRight className="h-5 w-5" />
              </span>
            </div>
          )}
          {cameraActive && !cameraError && liveArrow === "center" && warmupRemainingMs === 0 && (
            <div className="pointer-events-none absolute inset-x-0 top-12 flex justify-center" aria-hidden="true">
              <span className="flex h-8 w-8 items-center justify-center rounded-full border border-sky-300/40 bg-slate-950/55 text-sky-300 backdrop-blur-md">
                <CircleDot className="h-4 w-4" />
              </span>
            </div>
          )}

          {/* Live coaching pill inside viewfinder */}
          {cameraActive && !cameraError && (
            <div className="pointer-events-none absolute inset-x-3 bottom-3">
              <p
                role="status"
                aria-live="polite"
                aria-atomic="true"
                data-testid="capture16-live-prompt"
                className={cn(
                  "mx-auto flex max-w-sm items-center justify-center gap-2 rounded-2xl border px-3.5 py-2.5 text-center text-sm font-medium backdrop-blur-md",
                  warnTone
                    ? "border-amber-400/40 bg-amber-950/80 text-amber-100"
                    : alignedReady
                      ? "border-emerald-400/40 bg-emerald-950/75 text-emerald-100"
                      : "border-white/20 bg-slate-950/75 text-white",
                )}
              >
                {liveArrow === "left" && <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />}
                {liveArrow === "right" && <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />}
                <span>{livePrompt}</span>
              </p>
            </div>
          )}

          {/* Idle overlay with single Face ID CTA */}
          {!cameraActive && !cameraError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-slate-950/88 p-6 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white">
                <Camera className="h-7 w-7" aria-hidden="true" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-semibold text-white">{L("Face ID 3D Scan", "Skan 3D w stylu Face ID")}</h2>
                <p className="max-w-xs text-sm leading-relaxed text-slate-300">
                  {L(
                    "Hold your phone naturally, keep a neutral expression, and slowly turn left and right. Blurry or overexposed frames are rejected automatically.",
                    "Trzymaj telefon naturalnie z neutralną miną i powoli obracaj głowę w lewo i w prawo. Poruszone lub prześwietlone klatki są automatycznie odrzucane.",
                  )}
                </p>
              </div>
              <Button
                type="button"
                variant="primary"
                size="lg"
                className="min-h-[48px] px-6 text-sm font-semibold"
                loading={startingCamera}
                leadingIcon={<Camera className="h-4 w-4" aria-hidden="true" />}
                onClick={() => {
                  setCaptureMode("auto");
                  void startCamera(facing);
                }}
                data-testid="capture16-start-camera"
              >
                {L("Start scan", "Rozpocznij skan")}
              </Button>
            </div>
          )}

          {/* Error overlay */}
          {cameraError && (
            <div
              role="alert"
              className="absolute inset-x-3 bottom-3 rounded-2xl border border-bad/40 bg-slate-950/92 p-4 text-xs text-slate-100 backdrop-blur-md"
            >
              <p className="font-semibold text-rose-300">{L("Camera issue", "Problem z kamerą")}</p>
              <p className="mt-1 leading-relaxed text-slate-200">{cameraError}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="min-h-[44px]"
                  onClick={() => void startCamera(facing)}
                >
                  {L("Retry camera", "Spróbuj ponownie")}
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* Accessible live prompt when camera is idle */}
        {!cameraActive && (
          <p
            role="status"
            aria-live="polite"
            aria-atomic="true"
            data-testid="capture16-live-prompt"
            className="mt-3 text-center text-sm text-muted"
          >
            {livePrompt}
          </p>
        )}

        {/* Primary mobile-friendly controls */}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {cameraActive && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="min-h-[44px]"
              leadingIcon={<Square className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={stopStream}
            >
              {L("Stop", "Zatrzymaj")}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-[44px]"
            leadingIcon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={handleToggleCameraFacing}
          >
            {facing === "user" ? L("Rear camera", "Tylna kamera") : L("Front camera", "Przednia kamera")}
          </Button>
          {summary.captured > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-[44px]"
              leadingIcon={<RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={resetAll}
            >
              {L("Restart", "Od nowa")}
            </Button>
          )}
        </div>

        {detectorUnavailable && (
          <p className="mt-3 rounded-xl border border-warn/30 bg-warn/10 px-3 py-2 text-center text-xs text-warn">
            {L(
              "MediaPipe pose tracker could not load. Use manual capture or photo import in Advanced options.",
              "Tracker pozy MediaPipe nie załadował się. Użyj ręcznego zdjęcia lub importu w Opcjach zaawansowanych.",
            )}
          </p>
        )}
      </Glass>

      {/* Cloud 3D Reconstruction Bridge Status Card */}
      {(isReconBusy || reconPhase === "error" || scanCompletedBanner || summary.complete) && (
        <Glass className="space-y-3 p-4 sm:p-5" data-testid="capture16-recon-bridge">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
                <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
                {isReconBusy
                  ? L("Building your colored 3D model…", "Tworzenie kolorowego modelu 3D…")
                  : L("Scan complete — generate 3D model", "Skan ukończony — generowanie modelu 3D")}
              </h2>
              <p className="text-xs text-muted">
                {workerConfigured
                  ? L(`Connected worker: ${resolvedWorker.endpoint}`, `Podłączony worker: ${resolvedWorker.endpoint}`)
                  : L(
                      "GPU worker URL is not configured yet. Paste it below or download the ZIP archive.",
                      "Adres workera GPU nie jest jeszcze skonfigurowany. Wklej go poniżej lub pobierz archiwum ZIP.",
                    )}
              </p>
            </div>
            <Badge tone={isReconBusy ? "accent" : reconPhase === "error" ? "bad" : "good"}>
              {isReconBusy
                ? `${reconProgressPct}%`
                : reconPhase === "error"
                  ? L("Error", "Błąd")
                  : `${summary.captured}/${CAPTURE16_COUNT}`}
            </Badge>
          </div>

          {isReconBusy && (
            <div className="space-y-3">
              <progress
                value={reconProgressPct}
                max={100}
                aria-label={L("3D reconstruction progress", "Postęp rekonstrukcji 3D")}
                className="h-2.5 w-full appearance-none overflow-hidden rounded-full border-0 bg-raised accent-accent [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-accent [&::-webkit-progress-bar]:bg-transparent [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-accent"
              />
              <ol className="flex flex-wrap items-center gap-2 text-xs">
                {WORKER_STEP_SPECS.map((step, idx) => {
                  const stageOrder = ["queued", "preprocessing", "inferring", "coloring", "completed"];
                  const curIdx = stageOrder.indexOf(
                    reconPhase === "downloading" ? "completed" : (reconSnapshot?.status ?? "queued"),
                  );
                  const stepIdx = idx + 1;
                  const done = curIdx > stepIdx;
                  const active = curIdx === stepIdx;
                  return (
                    <li
                      key={step.id}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium",
                        done
                          ? "border-good/40 bg-good/10 text-good"
                          : active
                            ? "border-accent/40 bg-accent/10 text-accent"
                            : "border-line bg-raised/60 text-muted",
                      )}
                    >
                      {done ? (
                        <Check className="h-3 w-3" aria-hidden="true" />
                      ) : active ? (
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      ) : null}
                      {pickLocale(locale, { en: step.labelEn, pl: step.labelPl })}
                    </li>
                  );
                })}
              </ol>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <span role="status" aria-live="polite">
                  {reconPhase === "downloading"
                    ? L("Downloading colored 3D mesh…", "Pobieranie kolorowej siatki 3D…")
                    : reconSnapshot
                      ? reconSnapshot.message || describeRecon3dStage(reconSnapshot.status, locale)
                      : L("Uploading 16 frames to GPU worker…", "Wysyłanie 16 ujęć do workera GPU…")}
                </span>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  leadingIcon={<X className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={() => reconAbortRef.current?.abort()}
                >
                  {L("Cancel", "Anuluj")}
                </Button>
              </div>
            </div>
          )}

          {reconError && (
            <div role="alert" className="rounded-xl border border-bad/40 bg-bad/10 px-3 py-2 text-xs text-bad">
              {reconError}
            </div>
          )}

          {!isReconBusy && (
            <div className="flex flex-col gap-3">
              {!workerConfigured && (
                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    type="url"
                    value={workerUrlInput}
                    onChange={(e) => handleSaveWorkerConfig(e.target.value, workerTokenInput)}
                    placeholder="https://your-modal-app.modal.run"
                    aria-label={L("GPU worker URL", "Adres workera GPU")}
                    className="focusring min-h-[44px] w-full rounded-xl border border-line bg-panel px-3 font-mono text-xs text-ink"
                  />
                  <input
                    type="password"
                    value={workerTokenInput}
                    onChange={(e) => handleSaveWorkerConfig(workerUrlInput, e.target.value)}
                    placeholder={L("Optional Bearer token", "Opcjonalny token Bearer")}
                    aria-label={L("Optional Bearer token", "Opcjonalny token Bearer")}
                    className="focusring min-h-[44px] w-full rounded-xl border border-line bg-panel px-3 font-mono text-xs text-ink"
                  />
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  className="min-h-[44px]"
                  disabled={!workerConfigured || summary.captured === 0}
                  leadingIcon={<Sparkles className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => void runReconstructionFlow(sortedFrames)}
                  data-testid="capture16-generate-3d"
                >
                  {L("Generate 3D model", "Generuj model 3D")}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="min-h-[44px]"
                  loading={exportingZip}
                  disabled={summary.captured === 0}
                  leadingIcon={<Package className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => void handleExportZip()}
                >
                  {L("Download ZIP", "Pobierz ZIP")}
                </Button>
              </div>
            </div>
          )}
        </Glass>
      )}

      {/* Collapsible Advanced / Debug panel (closed by default so phone UX stays effortless) */}
      <details
        className="group rounded-2xl border border-line/80 bg-panel/70 backdrop-blur-md"
        data-testid="capture16-advanced-panel"
      >
        <summary className="flex min-h-[48px] cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium text-ink">
          <ChevronDown
            className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
          <SlidersHorizontal className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
          <span>{L("Advanced / Debug options", "Opcje zaawansowane / Debug")}</span>
        </summary>

        <div className="space-y-4 border-t border-line/70 p-4">
          {/* Mode & Yaw range presets */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div
              role="group"
              aria-label={L("Capture mode", "Tryb przechwytywania")}
              className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-canvas/70 p-0.5"
            >
              <button
                type="button"
                data-testid="capture16-mode-auto"
                aria-pressed={captureMode === "auto"}
                onClick={() => {
                  setCaptureMode("auto");
                  sweepStartTsRef.current = null;
                  sweepActiveRef.current = false;
                  setSweepActive(false);
                  setSweepProgress(null);
                }}
                className={cn(
                  "focusring rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                  captureMode === "auto" ? "bg-ink text-canvas shadow-sm" : "text-muted hover:text-ink",
                )}
              >
                {L("Face ID (Auto)", "Face ID (Auto)")}
              </button>
              <button
                type="button"
                data-testid="capture16-mode-step"
                aria-pressed={captureMode === "step"}
                onClick={() => {
                  setCaptureMode("step");
                  sweepStartTsRef.current = null;
                  sweepActiveRef.current = false;
                  setSweepActive(false);
                  setSweepProgress(null);
                }}
                className={cn(
                  "focusring rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                  captureMode === "step" ? "bg-ink text-canvas shadow-sm" : "text-muted hover:text-ink",
                )}
              >
                {L("Step-by-step", "Krok po kroku")}
              </button>
              <button
                type="button"
                data-testid="capture16-mode-sweep"
                aria-pressed={captureMode === "sweep"}
                onClick={() => {
                  setCaptureMode("sweep");
                  setFocusedSlot(null);
                }}
                className={cn(
                  "focusring rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                  captureMode === "sweep" ? "bg-ink text-canvas shadow-sm" : "text-muted hover:text-ink",
                )}
              >
                {L("Guided Sweep (~7.5 s)", "Płynny obrót (Guided Sweep)")}
              </button>
            </div>

            <div
              role="group"
              aria-label={L("Yaw range preset", "Zakres kątów yaw")}
              className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-canvas/70 p-0.5"
            >
              {(["standard", "wide"] as const).map((presetId) => {
                const preset = CAPTURE16_YAW_PRESETS[presetId];
                const active = yawPreset === presetId;
                return (
                  <button
                    key={presetId}
                    type="button"
                    data-testid={`capture16-preset-${presetId}`}
                    aria-pressed={active}
                    onClick={() => handlePresetChange(presetId)}
                    className={cn(
                      "focusring rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                      active ? "bg-accent text-white shadow-sm" : "text-muted hover:text-ink",
                    )}
                  >
                    {pickLocale(locale, { en: preset.labelEn, pl: preset.labelPl })}
                  </button>
                );
              })}
            </div>
          </div>

          {captureMode === "sweep" && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent/25 bg-accent/8 px-3 py-2 text-xs">
              <span className="text-ink">
                {sweepActive && sweepProgress
                  ? L(
                      `Sweep · ${Math.ceil(sweepProgress.remainingMs / 1000)}s left · guide ${formatYaw(sweepProgress.guideYawDeg)}`,
                      `Obrót · zostało ${Math.ceil(sweepProgress.remainingMs / 1000)} s · cel ${formatYaw(sweepProgress.guideYawDeg)}`,
                    )
                  : L("Start Guided Sweep (left → center → right).", "Start płynnego obrotu (lewo → środek → prawo).")}
              </span>
              <Button
                type="button"
                size="xs"
                variant={sweepActive ? "secondary" : "primary"}
                onClick={handleToggleSweep}
              >
                {sweepActive ? L("Stop sweep", "Zatrzymaj") : L("Start sweep", "Start obrotu")}
              </Button>
            </div>
          )}

          {/* Quality telemetry chips */}
          <div
            className="flex flex-wrap items-center gap-1.5"
            aria-label={L("Live quality checks", "Kontrole jakości")}
          >
            <Badge tone={checks?.faceOk ? "good" : "neutral"}>
              {checks?.faceOk ? L("Face OK", "Twarz OK") : L("No face", "Brak twarzy")}
            </Badge>
            <Badge tone={checks?.framingOk ? "good" : "neutral"}>
              {checks?.framingOk ? L("Framed", "Kadr OK") : L("Center face", "Wyśrodkuj")}
            </Badge>
            <Badge tone={checks?.neutralOk ? "good" : checks ? "warn" : "neutral"}>
              {checks?.neutralOk ? L("Neutral", "Neutralna") : L("Expression", "Mina")}
            </Badge>
            <Badge tone={checks?.lightingOk ? "good" : checks ? "warn" : "neutral"}>
              {checks?.lightingOk ? L("Exposure OK", "Ekspozycja OK") : L("Lighting", "Światło")}
            </Badge>
            <Badge tone={checks?.sharpnessOk ? "good" : checks ? "warn" : "neutral"}>
              {checks?.sharpnessOk ? L("Sharp", "Ostry") : L("Sharpness", "Ostrość")}
            </Badge>
            {livePose && (
              <Badge tone="measured">
                Yaw {formatYaw(livePose.yaw)} · Pitch {formatYaw(livePose.pitch)} · Roll {formatYaw(livePose.roll)}
              </Badge>
            )}
          </div>

          {/* Manual shutter & import controls */}
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!cameraActive}
              onClick={() => void captureManualSlot()}
              data-testid="capture16-manual-shutter"
            >
              {L(
                `Capture #${activeSlotIndex + 1} (${formatYaw(activeSlotSpec.targetYawDeg)})`,
                `Zrób klatkę #${activeSlotIndex + 1} (${formatYaw(activeSlotSpec.targetYawDeg)})`,
              )}
            </Button>

            <Switch checked={autoCapture} onChange={setAutoCapture} label={L("Auto-capture", "Auto-zapis")} />

            <FileInput
              accept="image/*"
              multiple
              disabled={importingFiles}
              testId="capture16-file-import"
              icon={<ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />}
              label={
                importingFiles
                  ? L("Importing…", "Importowanie…")
                  : L("Import photos (fallback)", "Importuj zdjęcia (test)")
              }
              onFiles={(files) => void handleImportFiles(files)}
            />
          </div>

          {/* 4x4 Slot preview grid */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-ink">{L("Collected frames (4×4)", "Zebrane klatki (4×4)")}</h3>
              {focusedSlot !== null && (
                <Button type="button" size="xs" variant="ghost" onClick={() => setFocusedSlot(null)}>
                  {L("Exit retake mode", "Anuluj powtórkę")}
                </Button>
              )}
            </div>

            <div
              role="list"
              aria-label={L("16 captured frame slots", "16 slotów klatek")}
              className="grid grid-cols-4 gap-2 sm:grid-cols-8"
            >
              {activeSlots.map((slot) => {
                const frame = framesBySlot[slot.index];
                const isSelected = selectedSlot === slot.index;
                const isTarget = activeSlotIndex === slot.index && !summary.complete;
                const isRetake = focusedSlot === slot.index;
                return (
                  <div key={slot.index} role="listitem">
                    <button
                      type="button"
                      data-testid={`capture16-slot-${slot.index}`}
                      aria-pressed={isSelected}
                      aria-label={
                        frame
                          ? L(
                              `Frame ${slot.index + 1}: ${getSlotLabel(slot, locale)}, ${formatYaw(slot.targetYawDeg)}, captured`,
                              `Klatka ${slot.index + 1}: ${getSlotLabel(slot, locale)}, ${formatYaw(slot.targetYawDeg)}, zapisana`,
                            )
                          : L(
                              `Frame ${slot.index + 1}: ${getSlotLabel(slot, locale)}, ${formatYaw(slot.targetYawDeg)}, empty`,
                              `Klatka ${slot.index + 1}: ${getSlotLabel(slot, locale)}, ${formatYaw(slot.targetYawDeg)}, pusta`,
                            )
                      }
                      onClick={() => setSelectedSlot(slot.index)}
                      className={cn(
                        "focusring group relative flex aspect-square min-h-[56px] w-full flex-col items-center justify-center overflow-hidden rounded-xl border text-center transition-colors",
                        frame
                          ? "border-good/50 bg-slate-900"
                          : isRetake || isTarget
                            ? "border-accent bg-accent/10"
                            : "border-line bg-raised/50 hover:border-faint",
                        isSelected && "ring-2 ring-accent ring-offset-1 ring-offset-canvas",
                      )}
                    >
                      {frame ? (
                        <img
                          src={frame.previewUrl}
                          alt={L(
                            `Captured ${getSlotLabel(slot, locale)} view`,
                            `Zapisany kadr: ${getSlotLabel(slot, locale)}`,
                          )}
                          width={96}
                          height={96}
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span className="numeric text-[11px] font-semibold text-ink">
                          {formatYaw(slot.targetYawDeg)}
                        </span>
                      )}
                      <span
                        className={cn(
                          "numeric absolute left-1 top-1 rounded px-1 py-0.5 text-[9px] font-semibold leading-none",
                          frame ? "bg-slate-950/75 text-emerald-300" : "bg-canvas/85 text-muted",
                        )}
                      >
                        {String(slot.index + 1).padStart(2, "0")}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>

            {selectedFrame && (
              <div className="rounded-xl border border-line/80 bg-canvas/70 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-mono font-semibold text-ink">{selectedFrame.filename}</p>
                    <p className="text-muted">
                      {selectedFrame.width}×{selectedFrame.height} PNG · {formatBytes(selectedFrame.sizeBytes)} · Q{" "}
                      {selectedFrame.qualityScore}/100 · {L("Sharp", "Ostrość")} {selectedFrame.sharpness} ·{" "}
                      {L("Samples", "Próbki")} {selectedFrame.sampleCount ?? 1}
                    </p>
                  </div>
                  <Badge tone={selectedFrame.neutralExpression ? "good" : "warn"}>
                    {selectedFrame.neutralExpression
                      ? L("Neutral", "Neutralna")
                      : selectedFrame.expressionIssues.join(", ")}
                  </Badge>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    onClick={() => setFocusedSlot(selectedFrame.slotIndex)}
                  >
                    {L("Retake slot", "Powtórz tę klatkę")}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    leadingIcon={<Download className="h-3 w-3" aria-hidden="true" />}
                    onClick={() => downloadBlob(selectedFrame.blob, selectedFrame.filename)}
                  >
                    {L("Download PNG", "Pobierz PNG")}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    leadingIcon={<Trash2 className="h-3 w-3" aria-hidden="true" />}
                    onClick={() => clearSlot(selectedFrame.slotIndex)}
                  >
                    {L("Clear", "Usuń")}
                  </Button>
                </div>
              </div>
            )}

            {sortedFrames.length >= 2 && turntableFrame && (
              <div className="rounded-xl border border-line/80 bg-canvas/70 p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-ink">
                    {L("Turntable preview", "Podgląd płynności obrotu")} ({turntableFrame.filename})
                  </span>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={reducedMotion}
                    leadingIcon={
                      turntablePlaying ? (
                        <Pause className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <Play className="h-3 w-3" aria-hidden="true" />
                      )
                    }
                    onClick={() => setTurntablePlaying((p) => !p)}
                  >
                    {turntablePlaying ? L("Pause", "Pauza") : L("Play", "Odtwórz")}
                  </Button>
                </div>
                <div className="flex items-center gap-3">
                  <img
                    src={turntableFrame.previewUrl}
                    alt={L("Turntable frame preview", "Podgląd klatki obrotu")}
                    width={56}
                    height={56}
                    className="h-14 w-14 shrink-0 rounded-lg border border-line object-cover"
                  />
                  <input
                    id="capture16-turntable"
                    type="range"
                    aria-label={L("Scrub captured frames", "Przewiń zebrane klatki")}
                    min={0}
                    max={sortedFrames.length - 1}
                    value={clampedTurntableIdx}
                    onChange={(e) => {
                      setTurntablePlaying(false);
                      setTurntablePos(Number(e.target.value));
                    }}
                    className="w-full accent-accent"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Export & dev worker configuration */}
          <div className="space-y-3 border-t border-line/60 pt-3">
            <h3 className="text-sm font-semibold text-ink">
              {L("Export for future 3D worker", "Eksport pod przyszły worker 3D")}
            </h3>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="primary"
                size="sm"
                loading={exportingZip}
                disabled={summary.captured === 0}
                leadingIcon={<Package className="h-4 w-4" aria-hidden="true" />}
                onClick={() => void handleExportZip()}
                data-testid="capture16-export-zip"
              >
                {L(
                  summary.complete ? "Export ZIP (16 PNG + manifest)" : `Export ZIP (${summary.captured}/16)`,
                  summary.complete ? "Eksportuj ZIP (16 PNG + manifest)" : `Eksportuj ZIP (${summary.captured}/16)`,
                )}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={summary.captured === 0}
                leadingIcon={<FileJson className="h-4 w-4" aria-hidden="true" />}
                onClick={handleDownloadManifest}
              >
                {L("Download manifest.json", "Pobierz manifest.json")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={summary.captured === 0}
                onClick={handlePrepareWorkerBlobs}
                data-testid="capture16-prepare-blobs"
              >
                {L("Prepare Blob[] payload", "Przygotuj Blob[] (worker)")}
              </Button>
            </div>

            {payloadReceipt && (
              <p className="rounded-lg border border-good/30 bg-good/10 px-3 py-2 font-mono text-[11px] text-good">
                {payloadReceipt.field}: {payloadReceipt.filenames[0]} …{" "}
                {payloadReceipt.filenames[payloadReceipt.filenames.length - 1]} ({payloadReceipt.filenames.length} ×{" "}
                {payloadReceipt.mimeType}, {formatBytes(payloadReceipt.totalBytes)})
              </p>
            )}

            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor="capture16-worker-url" className="block text-xs text-muted">
                  {L("Worker base URL (sessionStorage)", "Adres bazowy workera (sessionStorage)")}
                </label>
                <input
                  id="capture16-worker-url"
                  type="url"
                  value={workerUrlInput}
                  onChange={(e) => handleSaveWorkerConfig(e.target.value, workerTokenInput)}
                  placeholder="https://your-modal-app.modal.run"
                  className="focusring w-full rounded-lg border border-line bg-canvas px-3 py-2 font-mono text-xs text-ink"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="capture16-worker-token" className="block text-xs text-muted">
                  {L("Optional Bearer token (sessionStorage)", "Opcjonalny token Bearer (sessionStorage)")}
                </label>
                <input
                  id="capture16-worker-token"
                  type="password"
                  value={workerTokenInput}
                  onChange={(e) => handleSaveWorkerConfig(workerUrlInput, e.target.value)}
                  placeholder="RECON3D_WORKER_TOKEN"
                  className="focusring w-full rounded-lg border border-line bg-canvas px-3 py-2 font-mono text-xs text-ink"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="xs"
                variant="secondary"
                loading={workerBusy}
                disabled={!workerConfigured}
                onClick={() => void handleWorkerHealth()}
              >
                {L("Check /health", "Sprawdź /health")}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={!workerConfigured || summary.captured === 0 || isReconBusy}
                leadingIcon={<Send className="h-3 w-3" aria-hidden="true" />}
                onClick={() => void runReconstructionFlow(sortedFrames)}
              >
                {L("Send to /v1/reconstruct", "Wyślij do /v1/reconstruct")}
              </Button>
            </div>

            {workerStatus && <p className="text-xs text-muted">{workerStatus}</p>}
            {statusNotice && (
              <p className="rounded-lg border border-line/70 bg-raised/50 px-3 py-2 text-xs text-muted">
                {statusNotice}
              </p>
            )}
          </div>
        </div>
      </details>
    </div>
  );
}
