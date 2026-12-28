import * as React from "react";
import { Link, useNavigate } from "react-router";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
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
  Settings,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { FileInput, Switch } from "@/components/ui/Controls";
import { Badge } from "@/components/ui/Indicators";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import {
  CAPTURE16_CENTER_CALIBRATION_MS,
  CAPTURE16_COUNT,
  CAPTURE16_TARGET_SIZE,
  CAPTURE16_YAW_PRESETS,
  buildCapture16Manifest,
  buildCapture16Slots,
  buildCapture16ZipBlob,
  buildWorkerFormData,
  captureVideoSquarePng,
  createLandmarkMotionState,
  createLightBaseline,
  createPromptHysteresisState,
  createYawSmootherState,
  describeCapture16CameraError,
  evaluateFaceIdFrame,
  formatCapture16Filename,
  imageFileToSquarePng,
  measureLandmarkMotion,
  pushYawSample,
  sortCapture16Frames,
  summarizeCapture16Quality,
  updateLightBaseline,
  updatePromptHysteresis,
  type AdaptiveLightBaseline,
  type Capture16Manifest,
  type Capture16SlotSpec,
  type Capture16YawPresetId,
  type Captured16Frame,
  type FaceIdArrow,
  type FaceIdEvaluation,
  type FaceIdPhase,
} from "@/lib/capture16";
import { createCaptureFeedback, type CaptureFeedbackController } from "@/lib/captureFeedback";
import { downloadBlob, downloadJson } from "@/lib/export";
import { faceBoxFromPoints, projectArMeshPoint } from "@/lib/guidedCapture";
import { pickLocale, useLocale, type Locale } from "@/lib/i18n";
import {
  Recon3dApiError,
  createHttpRecon3DProvider,
  describeRecon3dStage,
  loadSessionRecon3dConfig,
  resolveActiveWorkerConfig,
  saveSessionRecon3dConfig,
  type Recon3dJobStatus,
} from "@/lib/recon3dClient";
import { saveSandboxHandoffModel } from "@/lib/recon3dStorage";
import { cn } from "@/lib/utils";
import { createVideoLandmarkerSession, type VideoLandmarkerSession } from "@/lib/videoDetection";
import { useSettingsStore } from "@/store/settings";
import { analysePixels, type PixelStats } from "@facelab/domain/analysis/quality";
import type { HeadPose } from "@facelab/domain/analysis/types";
import { MESH_CONTOURS } from "@facelab/domain/geometry/mesh3d";
import { CANONICAL_FACE_TRIANGLES } from "@facelab/domain/geometry/mesh3dTopology";

const DETECT_INTERVAL_MS = 45;
const STATS_INTERVAL_MS = 240;
const CAPTURE_COOLDOWN_MS = 100;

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

const WORKER_STEP_SPECS: readonly {
  id: "preprocessing" | "inferring" | "coloring";
  labelEn: string;
  labelPl: string;
}[] = [
  { id: "preprocessing", labelEn: "Prepare", labelPl: "Przygotowanie" },
  { id: "inferring", labelEn: "Reconstruct", labelPl: "Rekonstrukcja 3D" },
  { id: "coloring", labelEn: "Color", labelPl: "Kolorowanie" },
];

type ScannerStage = "preview" | "scanning" | "complete";

type ReconStageState =
  | { stage: "idle" }
  | { stage: "submitting" | "polling" | "downloading"; status: Recon3dJobStatus; progress: number; message: string }
  | { stage: "ready"; fileName: string; durationMs: number | null; directCoveragePct: number | null }
  | { stage: "error"; message: string };

export interface Capture16StudioProps {
  onBlobsReady?: (payload: {
    blobs: Blob[];
    filenames: string[];
    manifest: Capture16Manifest;
    totalBytes: number;
  }) => void;
  onZipExported?: (info: { filename: string; sizeBytes: number; fileCount: number }) => void;
  /** Opens the slide-over debug/settings drawer initially (useful for deterministic SSR testing). */
  initialDrawerOpen?: boolean;
  className?: string;
}

interface WorkerPayloadReceipt {
  field: "views";
  filenames: string[];
  mimeType: "image/png";
  totalBytes: number;
  complete: boolean;
}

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

function sampleVideoStats(video: HTMLVideoElement, canvas: HTMLCanvasElement | null): PixelStats | null {
  if (!canvas || video.videoWidth <= 0 || video.videoHeight <= 0) return null;
  const maxEdge = 160;
  const scale = Math.min(1, maxEdge / Math.max(video.videoWidth, video.videoHeight));
  const w = Math.max(24, Math.round(video.videoWidth * scale));
  const h = Math.max(24, Math.round(video.videoHeight * scale));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, w, h);
  return analysePixels(ctx.getImageData(0, 0, w, h).data, w, h);
}

/** Best-effort request for widest hardware zoom to prevent Android digital crop. */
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

/** Draws the EMA-smoothed Sci-Fi cyan-to-emerald 468-pt facial AR mesh overlay onto the camera feed. */
function drawLiveArMesh(
  canvas: HTMLCanvasElement,
  mesh3d: readonly (readonly [number, number, number])[] | null,
  smoothedRef: React.MutableRefObject<[number, number][] | null>,
  videoWidth: number,
  videoHeight: number,
  mirrored: boolean,
  progress: number,
  complete: boolean,
): void {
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

  const prev = smoothedRef.current;
  const alpha = 0.5;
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

  // 1. Airy strided triangulated mesh web.
  ctx.beginPath();
  ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.14)`;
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

  // 2. Crisp facial contours (oval, brows, eyes, nose, lips, midline).
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const contour of MESH_CONTOURS) {
    const isFeature = contour.id.includes("eye") || contour.id.includes("lips") || contour.id === "nose-bridge";
    ctx.strokeStyle = isFeature ? `rgba(${r}, ${g}, ${b}, 0.72)` : "rgba(226, 232, 240, 0.48)";
    ctx.lineWidth = contour.id === "face-oval" ? 1.5 : isFeature ? 1.2 : 0.95;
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

  // 3. Subtle luminous micro-dots across key facial anchor points.
  ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.88)`;
  for (const vIdx of AR_DOT_INDICES) {
    const p = projected[vIdx];
    if (!p) continue;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 1.65, 0, Math.PI * 2);
    ctx.fill();
  }
}

/**
 * 16-segment Apple Face ID circular progress ring surrounding the head oval.
 * Slots 7 & 8 sit at 12 o'clock; 6 → 0 sweep counter-clockwise (left) and 9 → 15 sweep clockwise (right).
 */
function FaceId16Ring({
  slots,
  framesBySlot,
  activeSlotIndex,
  scanning,
  aligned,
  complete,
  reducedMotion,
}: {
  slots: readonly Capture16SlotSpec[];
  framesBySlot: Record<number, Captured16Frame | undefined>;
  activeSlotIndex: number;
  scanning: boolean;
  aligned: boolean;
  complete: boolean;
  reducedMotion: boolean;
}) {
  const cx = 160;
  const cy = 160;

  return (
    <svg
      viewBox="0 0 320 320"
      className="pointer-events-none h-full w-full"
      aria-hidden="true"
      data-testid="capture16-faceid-ring"
    >
      <circle cx={cx} cy={cy} r="144" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="1" />
      <ellipse
        cx={cx}
        cy={cy}
        rx="78"
        ry="104"
        fill="none"
        stroke={
          complete ? "rgba(52,211,153,0.9)" : scanning && aligned ? "rgba(52,211,153,0.72)" : "rgba(255,255,255,0.3)"
        }
        strokeWidth={complete || (scanning && aligned) ? 2 : 1.5}
        strokeDasharray={complete || (scanning && aligned) ? undefined : "6 7"}
        className="transition-colors duration-300"
      />
      {slots.map((slot) => {
        const captured = complete || Boolean(framesBySlot[slot.index]);
        const isActive = scanning && !captured && slot.index === activeSlotIndex;
        const centerDeg = slot.index < 8 ? -101.25 - (7 - slot.index) * 22.5 : -78.75 + (slot.index - 8) * 22.5;
        const inner = captured ? 125 : isActive ? 129 : 133;
        const outer = captured ? 150 : isActive ? 147 : 144;
        const tickOffsets = [-4.2, 4.2];
        const stroke = captured ? "#34d399" : isActive ? "#38bdf8" : "rgba(255,255,255,0.24)";

        return (
          <g
            key={slot.index}
            data-slot={slot.index}
            data-captured={captured ? "true" : "false"}
            className={isActive && !reducedMotion ? "animate-pulse" : undefined}
          >
            {tickOffsets.map((offset) => {
              const rad = ((centerDeg + offset) * Math.PI) / 180;
              const x1 = cx + Math.cos(rad) * inner;
              const y1 = cy + Math.sin(rad) * inner;
              const x2 = cx + Math.cos(rad) * outer;
              const y2 = cy + Math.sin(rad) * outer;
              return (
                <line
                  key={offset}
                  x1={x1.toFixed(1)}
                  y1={y1.toFixed(1)}
                  x2={x2.toFixed(1)}
                  y2={y2.toFixed(1)}
                  stroke={stroke}
                  strokeWidth={captured ? 4.2 : isActive ? 3.8 : 2.8}
                  strokeLinecap="round"
                  className="transition-all duration-200"
                />
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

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
        "Worker rejected authorization token (401). Check your Bearer token in settings.",
        "Worker odrzucił token autoryzacji (401). Sprawdź token Bearer w ustawieniach.",
      );
    }
    if (error.status === 429) {
      return L(
        "Rate limit reached on GPU worker (429). Please wait and try again.",
        "Limit zapytań workera GPU (429). Odczekaj chwilę i spróbuj ponownie.",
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

export function Capture16Studio({
  onBlobsReady,
  onZipExported,
  initialDrawerOpen = false,
  className,
}: Capture16StudioProps) {
  const navigate = useNavigate();
  const locale = useLocale();
  const L = React.useCallback(<T,>(en: T, pl: T): T => pickLocale(locale, { en, pl }), [locale]);
  const reducedMotion = useReducedMotion();
  const detection = useSettingsStore((s) => s.settings.detection);

  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const arCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const statsCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const smoothedArRef = React.useRef<[number, number][] | null>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const videoSessionRef = React.useRef<VideoLandmarkerSession | null>(null);
  const feedbackRef = React.useRef<CaptureFeedbackController | null>(null);

  const framesRef = React.useRef<Record<number, Captured16Frame | undefined>>({});
  const yawSmootherRef = React.useRef(createYawSmootherState());
  const motionStateRef = React.useRef(createLandmarkMotionState());
  const lightBaselineRef = React.useRef<AdaptiveLightBaseline>(createLightBaseline());
  const hysteresisRef = React.useRef(createPromptHysteresisState());
  const phaseRef = React.useRef<FaceIdPhase>("center");
  const centerStartedAtRef = React.useRef<number | null>(null);
  const captureCooldownRef = React.useRef<Record<number, number>>({});
  const sampleCountsRef = React.useRef<Record<number, number>>({});
  const captureBusyRef = React.useRef(false);
  const lastFaceBoxRef = React.useRef<ReturnType<typeof faceBoxFromPoints>>(null);
  const autoSubmittedRef = React.useRef(false);
  const reconAbortRef = React.useRef<AbortController | null>(null);
  const mountedRef = React.useRef(true);
  const requestIdRef = React.useRef(0);
  const localeRef = React.useRef<Locale>(locale);
  localeRef.current = locale;

  const [scannerStage, setScannerStage] = React.useState<ScannerStage>("preview");
  const scannerStageRef = React.useRef<ScannerStage>(scannerStage);
  scannerStageRef.current = scannerStage;

  const [facing, setFacing] = React.useState<"user" | "environment">("user");
  const [muted, setMuted] = React.useState(false);
  const [drawerOpen, setDrawerOpen] = React.useState(initialDrawerOpen);
  const [yawPreset, setYawPreset] = React.useState<Capture16YawPresetId>("standard");
  const yawPresetRef = React.useRef<Capture16YawPresetId>(yawPreset);
  yawPresetRef.current = yawPreset;
  const activePreset = CAPTURE16_YAW_PRESETS[yawPreset];
  const activeSlots = React.useMemo(() => buildCapture16Slots(yawPreset), [yawPreset]);
  const activeSlotsRef = React.useRef(activeSlots);
  activeSlotsRef.current = activeSlots;

  const [cameraActive, setCameraActive] = React.useState(false);
  const [startingCamera, setStartingCamera] = React.useState(false);
  const [cameraError, setCameraError] = React.useState<string | null>(null);
  const [detectorUnavailable, setDetectorUnavailable] = React.useState(false);

  const [framesBySlot, setFramesBySlot] = React.useState<Record<number, Captured16Frame | undefined>>({});
  const [selectedSlot, setSelectedSlot] = React.useState<number | null>(null);
  const [focusedSlot, setFocusedSlot] = React.useState<number | null>(null);
  const focusedSlotRef = React.useRef<number | null>(null);
  focusedSlotRef.current = focusedSlot;

  const [liveEval, setLiveEval] = React.useState<FaceIdEvaluation | null>(null);
  const [livePose, setLivePose] = React.useState<HeadPose | null>(null);
  const [liveArrow, setLiveArrow] = React.useState<FaceIdArrow>("center");
  const [livePrompt, setLivePrompt] = React.useState<string>(() => L("Position face in oval", "Ustaw twarz w owalu"));
  const [baselineSnapshot, setBaselineSnapshot] = React.useState<AdaptiveLightBaseline>(() => createLightBaseline());
  const [exportingZip, setExportingZip] = React.useState(false);
  const [importingFiles, setImportingFiles] = React.useState(false);
  const [payloadReceipt, setPayloadReceipt] = React.useState<WorkerPayloadReceipt | null>(null);
  const [statusNotice, setStatusNotice] = React.useState<string | null>(null);

  // Turntable preview state
  const [turntablePos, setTurntablePos] = React.useState(0);
  const [turntablePlaying, setTurntablePlaying] = React.useState(false);

  // Worker configuration (token stored in sessionStorage only — never localStorage)
  const [workerUrlInput, setWorkerUrlInput] = React.useState(() => {
    const session = loadSessionRecon3dConfig();
    return session.url || resolveActiveWorkerConfig({ url: detection.recon3dUrl }).endpoint || "";
  });
  const [workerTokenInput, setWorkerTokenInput] = React.useState(() => loadSessionRecon3dConfig().token);
  const [autoSubmitWorker, setAutoSubmitWorker] = React.useState(true);
  const [workerHealthNote, setWorkerHealthNote] = React.useState<string | null>(null);
  const [workerHealthBusy, setWorkerHealthBusy] = React.useState(false);
  const [reconState, setReconState] = React.useState<ReconStageState>({ stage: "idle" });

  const getFeedback = React.useCallback((): CaptureFeedbackController => {
    if (!feedbackRef.current) {
      feedbackRef.current = createCaptureFeedback({ initialMuted: muted });
    }
    return feedbackRef.current;
  }, [muted]);

  const stopStream = React.useCallback(() => {
    requestIdRef.current += 1;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    smoothedArRef.current = null;
    setCameraActive(false);
    setStartingCamera(false);
  }, []);

  const revokeAllUrls = React.useCallback((map: Record<number, Captured16Frame | undefined>) => {
    for (const frame of Object.values(map)) {
      if (frame?.previewUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(frame.previewUrl);
      }
    }
  }, []);

  const resetTrackingState = React.useCallback((promptText: string) => {
    yawSmootherRef.current = createYawSmootherState();
    motionStateRef.current = createLandmarkMotionState();
    lightBaselineRef.current = createLightBaseline();
    hysteresisRef.current = createPromptHysteresisState(promptText);
    phaseRef.current = "center";
    centerStartedAtRef.current = null;
    captureCooldownRef.current = {};
    sampleCountsRef.current = {};
    lastFaceBoxRef.current = null;
    smoothedArRef.current = null;
    setBaselineSnapshot(lightBaselineRef.current);
    setLiveEval(null);
    setLivePose(null);
    setLiveArrow("center");
    setLivePrompt(promptText);
  }, []);

  const clearArCanvas = React.useCallback(() => {
    const canvas = arCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }, []);

  // Cleanup everything on unmount.
  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      reconAbortRef.current?.abort();
      reconAbortRef.current = null;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      videoSessionRef.current?.dispose();
      videoSessionRef.current = null;
      feedbackRef.current?.dispose();
      feedbackRef.current = null;
      revokeAllUrls(framesRef.current);
      framesRef.current = {};
    };
  }, [revokeAllUrls]);

  // Dismiss debug drawer with Escape.
  React.useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setDrawerOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen]);

  const commitFrame = React.useCallback((frame: Captured16Frame) => {
    const previous = framesRef.current[frame.slotIndex];
    if (previous?.previewUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(previous.previewUrl);
    }
    const next = { ...framesRef.current, [frame.slotIndex]: frame };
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
      framesRef.current = next;
      setFramesBySlot(next);
      setPayloadReceipt(null);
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

  const resetAll = React.useCallback(
    (nextStage: ScannerStage = "preview") => {
      reconAbortRef.current?.abort();
      reconAbortRef.current = null;
      autoSubmittedRef.current = false;
      revokeAllUrls(framesRef.current);
      framesRef.current = {};
      setFramesBySlot({});
      setSelectedSlot(null);
      setFocusedSlot(null);
      setPayloadReceipt(null);
      setTurntablePos(0);
      setTurntablePlaying(false);
      setReconState({ stage: "idle" });
      setStatusNotice(null);
      resetTrackingState(
        nextStage === "scanning"
          ? L("Look straight ahead", "Spójrz prosto")
          : L("Position face in oval", "Ustaw twarz w owalu"),
      );
      setScannerStage(nextStage);
    },
    [revokeAllUrls, resetTrackingState, L],
  );

  const startCamera = React.useCallback(
    async (requestedFacing: "user" | "environment" = facing) => {
      stopStream();
      const reqId = ++requestIdRef.current;
      setCameraError(null);
      setStartingCamera(true);

      const isSecure = typeof window !== "undefined" ? (window.isSecureContext ?? true) : true;
      if (!isSecure) {
        if (requestIdRef.current === reqId) {
          setStartingCamera(false);
          setCameraError(describeCapture16CameraError(null, false, localeRef.current));
        }
        return;
      }

      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        if (requestIdRef.current === reqId) {
          setStartingCamera(false);
          setCameraError(
            L(
              "Live camera API is unavailable in this browser. Open settings to import photos.",
              "API kamery jest niedostępne w tej przeglądarce. Otwórz ustawienia, aby zaimportować zdjęcia.",
            ),
          );
        }
        return;
      }

      const constraintsList: MediaStreamConstraints[] = [
        {
          video: { facingMode: { ideal: requestedFacing }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        },
        { video: { facingMode: requestedFacing }, audio: false },
        { video: true, audio: false },
      ];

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
          setCameraError(describeCapture16CameraError(lastError, isSecure, localeRef.current));
          return;
        }

        streamRef.current = stream;
        void tryResetHardwareZoom(stream);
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
    [facing, stopStream, L],
  );

  // Auto-start live camera preview immediately on mount.
  const autoStartedRef = React.useRef(false);
  React.useEffect(() => {
    if (autoStartedRef.current) return;
    autoStartedRef.current = true;
    void startCamera("user");
  }, [startCamera]);

  // Attach MediaStream if the <video> element re-mounts after camera becomes active.
  React.useEffect(() => {
    const video = videoRef.current;
    const stream = streamRef.current;
    if (video && stream && video.srcObject !== stream) {
      video.srcObject = stream;
      void video.play().catch(() => undefined);
    }
  }, [cameraActive]);

  const detectConfig = React.useMemo(
    () => ({
      modelUrls: detection.modelUrls.length ? detection.modelUrls : undefined,
      delegate: detection.delegate,
      numFaces: 3,
    }),
    [detection.modelUrls, detection.delegate],
  );

  const sortedFrames = React.useMemo(
    () => sortCapture16Frames(Object.values(framesBySlot).filter((f): f is Captured16Frame => Boolean(f))),
    [framesBySlot],
  );
  const summary = React.useMemo(() => summarizeCapture16Quality(sortedFrames), [sortedFrames]);

  const activeSlotIndex = React.useMemo(() => {
    if (focusedSlot !== null) return focusedSlot;
    return liveEval?.activeSlotIndex ?? summary.missingSlots[0] ?? 7;
  }, [focusedSlot, liveEval, summary.missingSlots]);
  const activeSlotSpec = activeSlots[activeSlotIndex] ?? activeSlots[7]!;
  const selectedFrame = selectedSlot !== null ? (framesBySlot[selectedSlot] ?? null) : null;

  // Submit 16 frames to the configured GPU worker and store result for /preview/mesh-sandbox.
  const handleSendToWorker = React.useCallback(
    async (autoRedirect = true) => {
      const frames = sortCapture16Frames(
        Object.values(framesRef.current).filter((f): f is Captured16Frame => Boolean(f)),
      );
      if (frames.length === 0) return;

      const resolved = resolveActiveWorkerConfig({ url: workerUrlInput, token: workerTokenInput });
      if (!resolved.endpoint) {
        setDrawerOpen(true);
        setWorkerHealthNote(
          L("Enter a worker URL to send your 16 frames.", "Wpisz adres URL workera, aby wysłać 16 klatek."),
        );
        return;
      }

      reconAbortRef.current?.abort();
      const controller = new AbortController();
      reconAbortRef.current = controller;

      const provider = createHttpRecon3DProvider({
        endpoint: resolved.endpoint,
        token: resolved.token,
      });

      try {
        setReconState({
          stage: "submitting",
          status: "queued",
          progress: 5,
          message: L("Uploading 16 views…", "Wysyłanie 16 ujęć…"),
        });

        const manifest = buildCapture16Manifest(frames, { facing, yawPreset });
        const queued = await provider.submitViews(
          frames.map((f) => f.blob),
          {
            manifest,
            filenames: frames.map((f) => f.filename),
            signal: controller.signal,
          },
        );

        setReconState({
          stage: "polling",
          status: queued.status,
          progress: Math.max(10, queued.progress),
          message: describeRecon3dStage(queued.status, localeRef.current),
        });

        const finished = await provider.pollJob(queued.jobId, {
          signal: controller.signal,
          onUpdate: (snap) => {
            if (!mountedRef.current) return;
            setReconState({
              stage: "polling",
              status: snap.status,
              progress: snap.progress,
              message: describeRecon3dStage(snap.status, localeRef.current),
            });
          },
        });

        if (finished.status === "failed") {
          throw new Error(finished.error || finished.message || "3D reconstruction failed.");
        }

        setReconState({
          stage: "downloading",
          status: "coloring",
          progress: 96,
          message: L("Downloading 3D mesh…", "Pobieranie modelu 3D…"),
        });

        const mesh = await provider.downloadMesh(queued.jobId, controller.signal);
        await saveSandboxHandoffModel({
          format: mesh.metadata.format,
          buffer: mesh.buffer,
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

        if (!mountedRef.current) return;
        setReconState({
          stage: "ready",
          fileName: mesh.fileName,
          durationMs: mesh.metadata.durationMs ?? finished.telemetry?.durationMs ?? null,
          directCoveragePct: mesh.metadata.directCoveragePct ?? finished.telemetry?.directCoveragePct ?? null,
        });

        if (autoRedirect) {
          navigate("/preview/mesh-sandbox?source=capture16");
        }
      } catch (err) {
        if (!mountedRef.current) return;
        if (controller.signal.aborted) {
          setReconState({ stage: "idle" });
          return;
        }
        setReconState({
          stage: "error",
          message: formatReconError(err, localeRef.current),
        });
      } finally {
        if (reconAbortRef.current === controller) {
          reconAbortRef.current = null;
        }
      }
    },
    [workerUrlInput, workerTokenInput, facing, yawPreset, navigate, L],
  );

  // Trigger optional auto-submit when scan finishes 16/16 and worker is configured.
  React.useEffect(() => {
    if (scannerStage !== "complete" || !summary.complete || !autoSubmitWorker || autoSubmittedRef.current) return;
    const resolved = resolveActiveWorkerConfig({ url: workerUrlInput, token: workerTokenInput });
    if (!resolved.endpoint) return;
    autoSubmittedRef.current = true;
    void handleSendToWorker(true);
  }, [scannerStage, summary.complete, autoSubmitWorker, workerUrlInput, workerTokenInput, handleSendToWorker]);

  // Live MediaPipe VIDEO-mode loop (~22 fps) for AR mesh preview + autonomous Face ID capture.
  React.useEffect(() => {
    if (!cameraActive || scannerStage === "complete") return;
    let active = true;
    let rafId = 0;
    let lastDetectTs = 0;
    let lastStatsTs = 0;
    let cachedStats: PixelStats = DEFAULT_PIXEL_STATS;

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
            setLivePrompt(
              pickLocale(localeRef.current, {
                en: "Tracker unavailable — open settings",
                pl: "Brak śledzenia — otwórz ustawienia",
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
        const arCanvas = arCanvasRef.current;
        if (!video || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) return;

        if (now - lastStatsTs >= STATS_INTERVAL_MS) {
          lastStatsTs = now;
          const sampled = sampleVideoStats(video, statsCanvasRef.current);
          if (sampled) cachedStats = sampled;
        }

        const frame = session!.detectFrame(video, now, "front");
        const rawPose: HeadPose | null =
          frame?.pose && facing === "user" ? { ...frame.pose, yaw: -frame.pose.yaw } : (frame?.pose ?? null);

        let smoothedPose: HeadPose | null = rawPose;
        if (rawPose && Number.isFinite(rawPose.yaw)) {
          const smoothed = pushYawSample(yawSmootherRef.current, rawPose.yaw, { windowSize: 5, alpha: 0.42 });
          yawSmootherRef.current = smoothed.state;
          smoothedPose = { ...rawPose, yaw: smoothed.smoothedYawDeg ?? rawPose.yaw };
        }

        const capturedCountNow = Object.values(framesRef.current).filter(Boolean).length;
        if (arCanvas) {
          drawLiveArMesh(
            arCanvas,
            frame?.mesh3d ?? null,
            smoothedArRef,
            video.videoWidth,
            video.videoHeight,
            facing === "user",
            capturedCountNow / CAPTURE16_COUNT,
            scannerStageRef.current === "complete",
          );
        }

        if (scannerStageRef.current !== "scanning") {
          setLivePose(smoothedPose);
          return;
        }

        const motion = measureLandmarkMotion(motionStateRef.current, frame?.mesh3d ?? null, now);
        motionStateRef.current = motion.state;

        if (phaseRef.current === "center") {
          if (centerStartedAtRef.current === null && frame && frame.faceCount >= 1) {
            centerStartedAtRef.current = now;
          }
          const elapsedCenter = centerStartedAtRef.current !== null ? now - centerStartedAtRef.current : 0;
          const forceCalibrated = elapsedCenter >= CAPTURE16_CENTER_CALIBRATION_MS;
          const nextBaseline = updateLightBaseline(lightBaselineRef.current, cachedStats.meanLuma, {
            forceCalibrated,
          });
          if (
            nextBaseline.sampleCount !== lightBaselineRef.current.sampleCount ||
            nextBaseline.calibrated !== lightBaselineRef.current.calibrated
          ) {
            lightBaselineRef.current = nextBaseline;
            setBaselineSnapshot(nextBaseline);
          }
        }

        const box = frame ? faceBoxFromPoints(Object.values(frame.points), frame.width, frame.height) : null;
        if (box) lastFaceBoxRef.current = box;

        const evaluation = evaluateFaceIdFrame({
          faceCount: frame?.faceCount ?? 0,
          mesh3d: frame?.mesh3d ?? null,
          box,
          pose: smoothedPose,
          stats: cachedStats,
          blendshapes: frame?.blendshapes,
          capturedSlots: framesRef.current,
          focusedSlotIndex: focusedSlotRef.current,
          yawPreset: yawPresetRef.current,
          frameWidth: video.videoWidth,
          frameHeight: video.videoHeight,
          phase: phaseRef.current,
          centerElapsedMs: centerStartedAtRef.current !== null ? now - centerStartedAtRef.current : 0,
          lightBaseline: lightBaselineRef.current,
          stillnessScore: motion.stillness,
          motionOk: motion.motionOk,
          locale: localeRef.current,
        });

        const prevPhase = phaseRef.current;
        if (evaluation.nextPhase !== prevPhase) {
          phaseRef.current = evaluation.nextPhase;
          if (evaluation.sideJustCompleted === "left") {
            feedbackRef.current?.playSideComplete(now);
          }
        }

        const nextHysteresis = updatePromptHysteresis(
          hysteresisRef.current,
          {
            nowMs: now,
            guidancePrompt: evaluation.guidancePrompt,
            issue: evaluation.correctiveIssue,
            issuePrompt: evaluation.correctivePrompt,
          },
          { immediate: evaluation.nextPhase === "done" },
        );
        hysteresisRef.current = nextHysteresis;

        setLivePose(smoothedPose);
        setLiveEval(evaluation);
        setLiveArrow(evaluation.arrow);
        setLivePrompt(nextHysteresis.displayedPrompt);

        const isFocusedRetake = focusedSlotRef.current !== null;
        if (evaluation.allComplete && !isFocusedRetake) {
          feedbackRef.current?.playScanComplete(now);
          clearArCanvas();
          stopStream();
          setScannerStage("complete");
          return;
        }

        if (
          evaluation.shouldCaptureSlot !== null &&
          !captureBusyRef.current &&
          now - (captureCooldownRef.current[evaluation.shouldCaptureSlot] ?? 0) >= CAPTURE_COOLDOWN_MS
        ) {
          const slotIndex = evaluation.shouldCaptureSlot;
          const slot = activeSlotsRef.current[slotIndex]!;
          const wasFocusedRetake = focusedSlotRef.current === slotIndex;
          const wasEmpty = !framesRef.current[slotIndex];
          captureBusyRef.current = true;
          captureCooldownRef.current[slotIndex] = now;
          const cropBox = evaluation.fullFace.box ?? box;

          void captureVideoSquarePng(video, CAPTURE16_TARGET_SIZE, cropBox)
            .then(({ blob, width, height }) => {
              if (!active || !mountedRef.current) return;
              const nextSampleCount = (sampleCountsRef.current[slotIndex] ?? 0) + 1;
              sampleCountsRef.current[slotIndex] = nextSampleCount;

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
                neutralExpression: evaluation.expression.neutral && evaluation.eyeOpen.open,
                expressionIssues: [...evaluation.expression.issues],
                qualityScore: evaluation.frameQuality,
                sharpness: evaluation.sharpness,
                exposure: evaluation.exposure,
                source: "auto",
                capturedAt: Date.now(),
                sampleCount: nextSampleCount,
              };
              commitFrame(captured);

              if (wasEmpty) {
                feedbackRef.current?.playTick(performance.now());
              }
              if (wasFocusedRetake) {
                setFocusedSlot(null);
              }

              const totalNow = Object.values(framesRef.current).filter(Boolean).length;
              if (totalNow >= CAPTURE16_COUNT && !wasFocusedRetake) {
                phaseRef.current = "done";
                feedbackRef.current?.playScanComplete(performance.now());
                clearArCanvas();
                stopStream();
                setLiveArrow("done");
                setLivePrompt(pickLocale(localeRef.current, { en: "3D scan ready!", pl: "Skan 3D gotowy!" }));
                setScannerStage("complete");
              }
            })
            .catch(() => undefined)
            .finally(() => {
              captureBusyRef.current = false;
            });
        }
      };

      rafId = window.requestAnimationFrame(tick);
    };

    void startLoop();
    return () => {
      active = false;
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [cameraActive, scannerStage, detectConfig, facing, commitFrame, stopStream, clearArCanvas]);

  const handleStartScan = React.useCallback(() => {
    getFeedback().unlock();
    resetAll("scanning");
    if (!cameraActive && !startingCamera) {
      void startCamera(facing);
    }
  }, [getFeedback, resetAll, cameraActive, startingCamera, startCamera, facing]);

  const handleToggleMute = React.useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      const fb = feedbackRef.current ?? createCaptureFeedback({ initialMuted: next });
      feedbackRef.current = fb;
      fb.setMuted(next);
      if (!next) fb.unlock();
      return next;
    });
  }, []);

  const handleToggleCameraFacing = React.useCallback(() => {
    const next: "user" | "environment" = facing === "user" ? "environment" : "user";
    setFacing(next);
    if (cameraActive) {
      void startCamera(next);
    }
  }, [facing, cameraActive, startCamera]);

  const handlePresetChange = React.useCallback(
    (nextPreset: Capture16YawPresetId) => {
      setYawPreset(nextPreset);
      yawSmootherRef.current = createYawSmootherState();
      const p = CAPTURE16_YAW_PRESETS[nextPreset];
      setStatusNotice(L(`Yaw range set to ${p.labelEn}.`, `Zakres kątów ustawiono na ${p.labelPl}.`));
    },
    [L],
  );

  const captureManualSlot = React.useCallback(async () => {
    const video = videoRef.current;
    if (!video || video.videoWidth <= 0 || video.videoHeight <= 0 || captureBusyRef.current) return;
    captureBusyRef.current = true;
    const slot = activeSlots[activeSlotIndex] ?? activeSlots[7]!;
    try {
      const { blob, width, height } = await captureVideoSquarePng(video, CAPTURE16_TARGET_SIZE, lastFaceBoxRef.current);
      const stats = sampleVideoStats(video, statsCanvasRef.current) ?? DEFAULT_PIXEL_STATS;
      const evalRes = evaluateFaceIdFrame({
        faceCount: livePose ? 1 : 0,
        box: lastFaceBoxRef.current,
        pose: livePose,
        stats,
        capturedSlots: framesRef.current,
        focusedSlotIndex: slot.index,
        yawPreset,
        frameWidth: video.videoWidth,
        frameHeight: video.videoHeight,
        phase: phaseRef.current,
        centerElapsedMs: CAPTURE16_CENTER_CALIBRATION_MS,
        lightBaseline: lightBaselineRef.current,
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
        neutralExpression: evalRes.expression.neutral && evalRes.eyeOpen.open,
        expressionIssues: [...evalRes.expression.issues],
        qualityScore: Math.max(55, evalRes.frameQuality),
        sharpness: evalRes.sharpness,
        exposure: evalRes.exposure,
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
  }, [activeSlots, activeSlotIndex, livePose, yawPreset, locale, commitFrame, focusedSlot, L]);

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
        setStatusNotice(
          error instanceof Error ? error.message : L("Failed to import images.", "Nie udało się zaimportować zdjęć."),
        );
      } finally {
        if (mountedRef.current) setImportingFiles(false);
      }
    },
    [activeSlots, commitFrame, L],
  );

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
        `Prepared ${payload.blobs.length} PNG blobs (${formatBytes(payload.totalBytes)}) for GPU worker.`,
        `Przygotowano ${payload.blobs.length} blobów PNG (${formatBytes(payload.totalBytes)}) pod worker GPU.`,
      ),
    );
  }, [sortedFrames, facing, yawPreset, onBlobsReady, L]);

  const handleWorkerConfigSave = React.useCallback((nextUrl: string, nextToken: string) => {
    setWorkerUrlInput(nextUrl);
    setWorkerTokenInput(nextToken);
    saveSessionRecon3dConfig({ url: nextUrl, token: nextToken });
  }, []);

  const handleCheckWorkerHealth = React.useCallback(async () => {
    setWorkerHealthBusy(true);
    setWorkerHealthNote(null);
    try {
      const resolved = resolveActiveWorkerConfig({ url: workerUrlInput, token: workerTokenInput });
      if (!resolved.endpoint) {
        setWorkerHealthNote(L("Enter a valid http(s) worker URL.", "Wpisz poprawny adres URL workera (http/https)."));
        return;
      }
      const provider = createHttpRecon3DProvider({ endpoint: resolved.endpoint, token: resolved.token });
      const info = await provider.health();
      setWorkerHealthNote(
        info.ok
          ? L(
              `OK · ${info.engine}${info.gpuName ? ` · ${info.gpuName}` : ""}`,
              `OK · ${info.engine}${info.gpuName ? ` · ${info.gpuName}` : ""}`,
            )
          : L("Worker reported not ready.", "Worker nie jest jeszcze gotowy."),
      );
    } catch (err) {
      setWorkerHealthNote(formatReconError(err, locale));
    } finally {
      if (mountedRef.current) setWorkerHealthBusy(false);
    }
  }, [workerUrlInput, workerTokenInput, locale, L]);

  const pingPongOrder = React.useMemo(() => buildPingPongIndices(sortedFrames.map((_, i) => i)), [sortedFrames]);

  React.useEffect(() => {
    if (!turntablePlaying || reducedMotion || sortedFrames.length < 2) return;
    let step = 0;
    const timer = window.setInterval(() => {
      step = (step + 1) % pingPongOrder.length;
      setTurntablePos(pingPongOrder[step] ?? 0);
    }, 220);
    return () => window.clearInterval(timer);
  }, [turntablePlaying, reducedMotion, sortedFrames.length, pingPongOrder]);

  const clampedTurntableIdx = Math.min(turntablePos, Math.max(0, sortedFrames.length - 1));
  const turntableFrame = sortedFrames[clampedTurntableIdx] ?? null;

  const isScanning = scannerStage === "scanning";
  const isComplete = scannerStage === "complete";
  const showFallbackCard = !cameraActive && !startingCamera && !isComplete;
  const activeWorkerEndpoint = resolveActiveWorkerConfig({ url: workerUrlInput, token: workerTokenInput }).endpoint;

  const workerBusy =
    reconState.stage === "submitting" || reconState.stage === "polling" || reconState.stage === "downloading";
  const reconStepIdx =
    reconState.stage === "polling" || reconState.stage === "submitting" || reconState.stage === "downloading"
      ? reconState.status === "coloring"
        ? 2
        : reconState.status === "inferring"
          ? 1
          : 0
      : -1;

  return (
    <div
      className={cn("fixed inset-0 z-50 h-[100dvh] w-full select-none overflow-hidden bg-black text-white", className)}
      data-testid="capture16-studio"
    >
      <h1 className="sr-only">{L("16-Frame 3D Face ID Scanner", "Skaner 3D Face ID (16 klatek)")}</h1>

      {/* Fullscreen live camera video feed */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className={cn(
          "absolute inset-0 h-full w-full object-cover transition-opacity duration-300",
          facing === "user" && "-scale-x-100",
          cameraActive && !isComplete ? "opacity-100" : "opacity-0",
        )}
      />

      {/* Sci-Fi EMA-smoothed cyan AR facial landmark mesh canvas */}
      <canvas
        ref={arCanvasRef}
        data-testid="capture16-ar-canvas"
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-0 h-full w-full transition-opacity duration-300",
          cameraActive && !isComplete ? "opacity-100" : "opacity-0",
        )}
      />

      {/* Soft cinematic vignette */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_38%,rgba(0,0,0,0.68)_100%)]"
      />

      {/* Centered 16-segment Apple Face ID ring + directional side arrow */}
      {!isComplete && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-4">
          <div className="relative flex aspect-square w-[min(86vw,56dvh,380px)] items-center justify-center">
            <FaceId16Ring
              slots={activeSlots}
              framesBySlot={framesBySlot}
              activeSlotIndex={activeSlotIndex}
              scanning={isScanning}
              aligned={Boolean(liveEval?.checks.faceOk)}
              complete={summary.complete}
              reducedMotion={reducedMotion}
            />

            {isScanning && liveArrow === "left" && (
              <div
                aria-hidden="true"
                className={cn(
                  "absolute left-1 flex h-12 w-12 items-center justify-center rounded-full border border-sky-300/45 bg-black/55 text-sky-300 shadow-lg backdrop-blur-md",
                  !reducedMotion && "animate-pulse",
                )}
              >
                <ArrowLeft className="h-7 w-7" />
              </div>
            )}

            {isScanning && liveArrow === "right" && (
              <div
                aria-hidden="true"
                className={cn(
                  "absolute right-1 flex h-12 w-12 items-center justify-center rounded-full border border-sky-300/45 bg-black/55 text-sky-300 shadow-lg backdrop-blur-md",
                  !reducedMotion && "animate-pulse",
                )}
              >
                <ArrowRight className="h-7 w-7" />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Minimal top bar (safe-area aware) */}
      <div
        className="pointer-events-none fixed inset-x-0 top-0 z-20 flex items-center justify-between gap-2 px-4 pt-3"
        style={{
          paddingTop: "max(0.75rem, env(safe-area-inset-top, 0px))",
          paddingLeft: "max(1rem, env(safe-area-inset-left, 0px))",
          paddingRight: "max(1rem, env(safe-area-inset-right, 0px))",
        }}
      >
        <Link
          to="/new"
          data-testid="capture16-close"
          aria-label={L("Close scanner and return to /new", "Zamknij skaner i wróć do /new")}
          className="focusring pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white backdrop-blur-md transition-colors hover:bg-black/70"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </Link>

        {(isScanning || summary.captured > 0) && (
          <span
            data-testid="capture16-counter"
            className="numeric rounded-full border border-white/15 bg-black/45 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur-md"
          >
            {summary.captured} / {CAPTURE16_COUNT}
          </span>
        )}

        <div className="pointer-events-auto flex items-center gap-2">
          <button
            type="button"
            data-testid="capture16-switch-camera"
            aria-label={
              facing === "user"
                ? L("Switch to rear camera", "Przełącz na tylną kamerę")
                : L("Switch to front camera", "Przełącz na przednią kamerę")
            }
            onClick={handleToggleCameraFacing}
            className="focusring flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white backdrop-blur-md transition-colors hover:bg-black/70"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            data-testid="capture16-toggle-mute"
            aria-pressed={muted}
            aria-label={
              muted
                ? L("Unmute audio and haptics", "Włącz dźwięk i wibracje")
                : L("Mute audio and haptics", "Wycisz dźwięk i wibracje")
            }
            onClick={handleToggleMute}
            className={cn(
              "focusring flex h-11 w-11 items-center justify-center rounded-full border backdrop-blur-md transition-colors",
              muted
                ? "border-amber-300/45 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
                : "border-white/15 bg-black/45 text-white hover:bg-black/70",
            )}
          >
            {muted ? (
              <VolumeX className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Volume2 className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            data-testid="capture16-open-drawer"
            aria-expanded={drawerOpen}
            aria-controls="capture16-debug-drawer"
            aria-label={L("Open debug and advanced options", "Otwórz ustawienia i podgląd klatek")}
            onClick={() => setDrawerOpen(true)}
            className="focusring flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white backdrop-blur-md transition-colors hover:bg-black/70"
          >
            <Settings className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Camera blocked / permission fallback */}
      {showFallbackCard && (
        <div className="absolute inset-0 z-10 flex items-center justify-center px-6">
          <div className="w-full max-w-sm space-y-4 rounded-3xl border border-white/15 bg-black/75 p-6 text-center shadow-2xl backdrop-blur-xl">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-sky-400/35 bg-sky-500/15 text-sky-300">
              <Camera className="h-6 w-6" aria-hidden="true" />
            </div>
            <div className="space-y-1.5">
              <p className="text-base font-semibold text-white">
                {cameraError
                  ? L("Camera unavailable", "Kamera niedostępna")
                  : L("Enable camera preview", "Włącz podgląd kamery")}
              </p>
              <p className="text-xs leading-relaxed text-slate-300">
                {cameraError ??
                  L(
                    "Allow camera access to position your face inside the oval before starting.",
                    "Zezwól na dostęp do kamery, aby ustawić twarz w owalu przed startem.",
                  )}
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <Button
                type="button"
                variant="primary"
                size="lg"
                className="min-h-[48px] w-full rounded-full"
                data-testid="capture16-enable-camera"
                onClick={() => void startCamera(facing)}
                leadingIcon={<Camera className="h-4 w-4" aria-hidden="true" />}
              >
                {L("Enable camera", "Włącz kamerę")}
              </Button>
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                className="focusring min-h-[44px] rounded-full text-xs font-medium text-slate-300 transition-colors hover:text-white"
              >
                {L("Import photos instead", "Zaimportuj zdjęcia")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Minimal bottom overlay area (safe-area aware) */}
      {!isComplete && (
        <div
          className="pointer-events-none fixed inset-x-0 bottom-0 z-20 flex flex-col items-center gap-3 px-4"
          style={{
            paddingBottom: "max(1.5rem, env(safe-area-inset-bottom, 0px))",
            paddingLeft: "max(1rem, env(safe-area-inset-left, 0px))",
            paddingRight: "max(1rem, env(safe-area-inset-right, 0px))",
          }}
        >
          <p
            role="status"
            aria-live="polite"
            aria-atomic="true"
            data-testid="capture16-live-prompt"
            className="inline-flex max-w-full items-center gap-2 rounded-full border border-white/15 bg-black/60 px-4 py-2 text-center text-sm font-medium text-white shadow-lg backdrop-blur-md"
          >
            {startingCamera && (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-300" aria-hidden="true" />
            )}
            <span>{startingCamera ? L("Starting camera…", "Uruchamianie kamery…") : livePrompt}</span>
          </p>

          {scannerStage === "preview" && (
            <Button
              type="button"
              variant="primary"
              size="lg"
              data-testid="capture16-start-scan"
              onClick={handleStartScan}
              className="pointer-events-auto min-h-[48px] min-w-[200px] rounded-full px-7 text-base font-semibold shadow-lg"
            >
              {L("Start scan", "Rozpocznij skan")}
            </Button>
          )}
        </div>
      )}

      {/* Scan complete summary card */}
      {isComplete && (
        <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div
            data-testid="capture16-complete-summary"
            className="w-full max-w-md space-y-4 rounded-3xl border border-white/15 bg-[#0b1018]/92 p-5 text-white shadow-2xl backdrop-blur-xl sm:p-6"
          >
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-emerald-400/40 bg-emerald-400/15 text-emerald-300">
                <Check className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h2 className="text-lg font-semibold text-white">
                  {L(`3D scan ready! (${summary.captured}/16)`, `Skan 3D gotowy! (${summary.captured}/16)`)}
                </h2>
                <p className="text-xs text-slate-300">
                  {L(
                    `Avg sharpness ${summary.avgSharpness} · ${formatBytes(summary.totalBytes)}`,
                    `Śr. ostrość ${summary.avgSharpness} · ${formatBytes(summary.totalBytes)}`,
                  )}
                </p>
              </div>
            </div>

            {sortedFrames.length >= 2 && turntableFrame && (
              <div className="rounded-2xl border border-white/10 bg-black/40 p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="numeric text-xs font-medium text-slate-200">
                    {turntableFrame.filename} · {formatYaw(turntableFrame.targetYawDeg)}
                  </span>
                  <button
                    type="button"
                    disabled={reducedMotion}
                    onClick={() => setTurntablePlaying((p) => !p)}
                    className="focusring inline-flex min-h-[32px] items-center gap-1 rounded-full border border-white/15 bg-white/5 px-2.5 text-xs font-medium text-white hover:bg-white/10"
                  >
                    {turntablePlaying ? (
                      <>
                        <Pause className="h-3 w-3" aria-hidden="true" />
                        {L("Pause", "Pauza")}
                      </>
                    ) : (
                      <>
                        <Play className="h-3 w-3" aria-hidden="true" />
                        {L("Play", "Odtwórz")}
                      </>
                    )}
                  </button>
                </div>
                <div className="flex items-center gap-3">
                  <img
                    src={turntableFrame.previewUrl}
                    alt={L("Captured angle preview", "Podgląd zebranego kąta")}
                    width={72}
                    height={72}
                    className="h-[72px] w-[72px] shrink-0 rounded-xl border border-white/15 object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <label htmlFor="capture16-summary-turntable" className="sr-only">
                      {L("Scrub captured frames", "Przewiń zebrane klatki")}
                    </label>
                    <input
                      id="capture16-summary-turntable"
                      type="range"
                      min={0}
                      max={sortedFrames.length - 1}
                      value={clampedTurntableIdx}
                      onChange={(e) => {
                        setTurntablePlaying(false);
                        setTurntablePos(Number(e.target.value));
                      }}
                      className="w-full accent-emerald-400"
                    />
                    <div className="numeric mt-1 flex justify-between text-[10px] text-slate-400">
                      <span>{formatYaw(sortedFrames[0]!.targetYawDeg)}</span>
                      <span>{formatYaw(sortedFrames[sortedFrames.length - 1]!.targetYawDeg)}</span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* GPU worker status stepper */}
            {workerBusy && (
              <div className="space-y-2.5 rounded-2xl border border-sky-400/25 bg-sky-500/10 p-3.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-medium text-sky-200">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    {reconState.message}
                  </span>
                  <span className="numeric text-sky-300">{Math.round(reconState.progress)}%</span>
                </div>
                <div className="grid grid-cols-3 gap-1.5 text-center text-[11px]">
                  {WORKER_STEP_SPECS.map((step, idx) => (
                    <div
                      key={step.id}
                      className={cn(
                        "rounded-lg border px-2 py-1",
                        idx < reconStepIdx
                          ? "border-emerald-400/35 bg-emerald-400/15 text-emerald-200"
                          : idx === reconStepIdx
                            ? "border-sky-300/45 bg-sky-400/20 text-white"
                            : "border-white/10 bg-white/5 text-slate-400",
                      )}
                    >
                      {pickLocale(locale, { en: step.labelEn, pl: step.labelPl })}
                    </div>
                  ))}
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => reconAbortRef.current?.abort()}
                  className="text-slate-300 hover:text-white"
                >
                  {L("Cancel", "Anuluj")}
                </Button>
              </div>
            )}

            {reconState.stage === "error" && (
              <div
                role="alert"
                className="space-y-2 rounded-2xl border border-rose-400/35 bg-rose-500/10 p-3 text-xs text-rose-200"
              >
                <p>{reconState.message}</p>
                <Button type="button" size="xs" variant="secondary" onClick={() => void handleSendToWorker(true)}>
                  {L("Retry worker", "Spróbuj ponownie")}
                </Button>
              </div>
            )}

            {reconState.stage === "ready" && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-400/35 bg-emerald-500/15 p-3 text-xs">
                <span className="font-medium text-emerald-200">{L("3D mesh ready!", "Model 3D gotowy!")}</span>
                <Link
                  to="/preview/mesh-sandbox?source=capture16"
                  className="focusring inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-emerald-400 px-3.5 font-semibold text-slate-950"
                >
                  {L("Open 3D model", "Otwórz model 3D")}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            )}

            <div className="flex flex-col gap-2">
              <Button
                type="button"
                variant="primary"
                size="lg"
                loading={exportingZip}
                disabled={summary.captured === 0}
                data-testid="capture16-summary-export-zip"
                leadingIcon={<Package className="h-4 w-4" aria-hidden="true" />}
                onClick={() => void handleExportZip()}
                className="min-h-[48px] w-full rounded-full"
              >
                {L("Export ZIP (16 PNG)", "Eksportuj ZIP (16 PNG)")}
              </Button>

              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={workerBusy || summary.captured === 0}
                  leadingIcon={<Send className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={() => {
                    if (activeWorkerEndpoint) void handleSendToWorker(true);
                    else setDrawerOpen(true);
                  }}
                  className="min-h-[44px] rounded-full"
                >
                  {L("Send to 3D worker", "Wyślij do workera 3D")}
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setDrawerOpen(true)}
                  className="min-h-[44px] rounded-full"
                >
                  {L("Preview 4×4", "Podgląd 4×4")}
                </Button>
              </div>

              <button
                type="button"
                data-testid="capture16-rescan"
                onClick={() => {
                  resetAll("scanning");
                  void startCamera(facing);
                }}
                className="focusring min-h-[44px] rounded-full text-xs font-medium text-slate-300 transition-colors hover:text-white"
              >
                <span className="inline-flex items-center gap-1.5">
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  {L("Scan again", "Skanuj ponownie")}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Slide-over Debug / Advanced Drawer (⚙️) */}
      {drawerOpen && (
        <div
          id="capture16-debug-drawer"
          role="dialog"
          aria-modal="true"
          aria-label={L("Debug and advanced scanner options", "Ustawienia i diagnostyka skanera")}
          data-testid="capture16-debug-drawer"
          className="fixed inset-0 z-40 flex justify-end"
        >
          <div
            className="absolute inset-0 bg-black/65 backdrop-blur-sm"
            aria-hidden="true"
            onClick={() => setDrawerOpen(false)}
          />
          <aside
            className="relative flex h-full w-full max-w-[420px] flex-col border-l border-white/15 bg-[#0b1018]/96 text-slate-100 shadow-2xl backdrop-blur-xl"
            style={{
              paddingTop: "env(safe-area-inset-top, 0px)",
              paddingBottom: "env(safe-area-inset-bottom, 0px)",
            }}
          >
            <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-white">
                  {L("Scanner options & debug", "Opcje zaawansowane i debug")}
                </h2>
                <p className="text-[11px] text-slate-400">
                  {summary.captured} / {CAPTURE16_COUNT} · {activePreset.labelEn} · 512×512 PNG
                </p>
              </div>
              <button
                type="button"
                aria-label={L("Close drawer", "Zamknij panel")}
                onClick={() => setDrawerOpen(false)}
                className="focusring flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/5 text-white hover:bg-white/15"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-4">
              {statusNotice && (
                <p className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-200">
                  {statusNotice}
                </p>
              )}

              {/* Live telemetry diagnostics */}
              <section className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  {L("Live telemetry", "Telemetria na żywo")}
                </h3>
                <dl className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-xl border border-white/10 bg-white/[0.03] px-2.5 py-2">
                    <dt className="text-slate-400">Pose</dt>
                    <dd className="numeric mt-0.5 text-white">
                      Y {formatYaw(livePose?.yaw)} · P {formatYaw(livePose?.pitch)} · R {formatYaw(livePose?.roll)}
                    </dd>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-white/[0.03] px-2.5 py-2">
                    <dt className="text-slate-400">{L("Phase", "Etap")}</dt>
                    <dd className="numeric mt-0.5 text-white">{phaseRef.current}</dd>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-white/[0.03] px-2.5 py-2">
                    <dt className="text-slate-400">{L("Baseline luma", "Jasność bazowa")}</dt>
                    <dd className="numeric mt-0.5 text-white">
                      {baselineSnapshot.baselineLuma} ({baselineSnapshot.calibrated ? "cal" : "raw"})
                    </dd>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-white/[0.03] px-2.5 py-2">
                    <dt className="text-slate-400">{L("Eyes / Face gate", "Oczy / Bramka")}</dt>
                    <dd className="numeric mt-0.5 text-white">
                      {liveEval ? `${liveEval.eyeOpen.open ? "OK" : "BLINK"} · ${liveEval.fullFace.reason}` : "—"}
                    </dd>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-white/[0.03] px-2.5 py-2">
                    <dt className="text-slate-400">{L("Sharpness", "Ostrość")}</dt>
                    <dd className="numeric mt-0.5 text-white">{liveEval ? `${liveEval.sharpness}/100` : "—"}</dd>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-white/[0.03] px-2.5 py-2">
                    <dt className="text-slate-400">{L("Target", "Cel")}</dt>
                    <dd className="numeric mt-0.5 text-white">
                      #{activeSlotIndex + 1} ({formatYaw(activeSlotSpec.targetYawDeg)})
                    </dd>
                  </div>
                </dl>
                {detectorUnavailable && (
                  <p className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                    {L(
                      "MediaPipe tracker unavailable. Use manual shutter or photo import below.",
                      "Tracker MediaPipe niedostępny. Użyj ręcznego zdjęcia lub importu poniżej.",
                    )}
                  </p>
                )}
              </section>

              {/* Yaw range preset & manual controls */}
              <section className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  {L("Capture controls", "Sterowanie przechwytywaniem")}
                </h3>
                <div
                  role="group"
                  aria-label={L("Yaw range preset", "Zakres kątów yaw")}
                  className="inline-flex w-full items-center gap-1 rounded-xl border border-white/10 bg-black/40 p-1"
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
                          "focusring min-h-[36px] flex-1 rounded-lg px-2.5 text-xs font-medium transition-colors",
                          active ? "bg-sky-500 text-slate-950" : "text-slate-300 hover:text-white",
                        )}
                      >
                        {pickLocale(locale, { en: preset.labelEn, pl: preset.labelPl })}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={!cameraActive}
                    data-testid="capture16-manual-shutter"
                    onClick={() => void captureManualSlot()}
                    className="min-h-[40px]"
                  >
                    {L(`Capture #${activeSlotIndex + 1}`, `Zrób klatkę #${activeSlotIndex + 1}`)}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={summary.captured === 0}
                    leadingIcon={<RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />}
                    onClick={() => resetAll("preview")}
                    className="min-h-[40px]"
                  >
                    {L("Reset all", "Wyczyść")}
                  </Button>
                </div>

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
              </section>

              {/* 4x4 frame preview grid */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    {L("Collected frames (4×4)", "Zebrane klatki (4×4)")}
                  </h3>
                  {focusedSlot !== null && (
                    <Button type="button" size="xs" variant="ghost" onClick={() => setFocusedSlot(null)}>
                      {L("Exit retake", "Anuluj powtórkę")}
                    </Button>
                  )}
                </div>

                <div
                  role="list"
                  aria-label={L("16 captured frame slots", "16 slotów klatek")}
                  className="grid grid-cols-4 gap-2"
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
                            "focusring relative flex aspect-square min-h-[64px] w-full flex-col items-center justify-center overflow-hidden rounded-xl border text-center transition-colors",
                            frame
                              ? "border-emerald-400/50 bg-slate-900"
                              : isRetake || isTarget
                                ? "border-sky-400 bg-sky-500/15"
                                : "border-white/10 bg-white/[0.04] hover:border-white/30",
                            isSelected && "ring-2 ring-sky-400 ring-offset-1 ring-offset-[#0b1018]",
                          )}
                        >
                          {frame ? (
                            <img
                              src={frame.previewUrl}
                              alt={L(
                                `Captured ${getSlotLabel(slot, locale)} view`,
                                `Zapisany kadr: ${getSlotLabel(slot, locale)}`,
                              )}
                              width={128}
                              height={128}
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <span className="numeric text-[11px] font-semibold text-slate-300">
                              {formatYaw(slot.targetYawDeg)}
                            </span>
                          )}
                          <span
                            className={cn(
                              "numeric absolute left-1 top-1 rounded px-1 py-0.5 text-[9px] font-semibold leading-none",
                              frame ? "bg-black/75 text-emerald-300" : "bg-black/60 text-slate-300",
                            )}
                          >
                            {String(slot.index + 1).padStart(2, "0")}
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </div>

                {selectedFrame ? (
                  <div className="rounded-xl border border-white/10 bg-black/40 p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-white">{selectedFrame.filename}</span>
                      <Badge tone={selectedFrame.neutralExpression ? "good" : "warn"}>
                        {selectedFrame.neutralExpression ? L("Neutral", "Neutralna") : L("Check", "Sprawdź")}
                      </Badge>
                    </div>
                    <p className="mt-1 text-slate-400">
                      {L("Quality", "Jakość")} {selectedFrame.qualityScore}/100 · {L("Sharp", "Ostrość")}{" "}
                      {selectedFrame.sharpness} · {formatBytes(selectedFrame.sizeBytes)}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        onClick={() => {
                          setFocusedSlot(selectedFrame.slotIndex);
                          setDrawerOpen(false);
                          setScannerStage("scanning");
                          if (!cameraActive) void startCamera(facing);
                        }}
                      >
                        {L("Retake slot", "Powtórz")}
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        leadingIcon={<Download className="h-3 w-3" aria-hidden="true" />}
                        onClick={() => downloadBlob(selectedFrame.blob, selectedFrame.filename)}
                      >
                        PNG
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
                ) : (
                  selectedSlot !== null && (
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/40 p-2.5 text-xs">
                      <span className="text-slate-300">
                        #{selectedSlot + 1} ({formatCapture16Filename(selectedSlot)}) ·{" "}
                        {formatYaw(activeSlots[selectedSlot]!.targetYawDeg)}
                      </span>
                      <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        onClick={() => {
                          setFocusedSlot(selectedSlot);
                          setDrawerOpen(false);
                          setScannerStage("scanning");
                          if (!cameraActive) void startCamera(facing);
                        }}
                      >
                        {L("Target", "Celuj")}
                      </Button>
                    </div>
                  )
                )}
              </section>

              {/* GPU worker configuration */}
              <section className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  {L("3D GPU Worker", "Worker GPU 3D")}
                </h3>
                <div className="space-y-2">
                  <div>
                    <label htmlFor="capture16-worker-url" className="mb-1 block text-xs text-slate-300">
                      {L("Worker URL", "Adres URL workera")}
                    </label>
                    <input
                      id="capture16-worker-url"
                      type="url"
                      value={workerUrlInput}
                      onChange={(e) => handleWorkerConfigSave(e.target.value, workerTokenInput)}
                      placeholder="https://worker.example.com"
                      className="focusring w-full rounded-lg border border-white/15 bg-black/50 px-3 py-2 font-mono text-xs text-white placeholder:text-slate-500"
                    />
                  </div>
                  <div>
                    <label htmlFor="capture16-worker-token" className="mb-1 block text-xs text-slate-300">
                      {L("Bearer token (session only)", "Token Bearer (tylko sesja)")}
                    </label>
                    <input
                      id="capture16-worker-token"
                      type="password"
                      value={workerTokenInput}
                      onChange={(e) => handleWorkerConfigSave(workerUrlInput, e.target.value)}
                      placeholder="••••••••"
                      className="focusring w-full rounded-lg border border-white/15 bg-black/50 px-3 py-2 font-mono text-xs text-white placeholder:text-slate-500"
                    />
                  </div>
                  <Switch
                    checked={autoSubmitWorker}
                    onChange={setAutoSubmitWorker}
                    label={L("Auto-send on 16/16", "Automatycznie wyślij po 16/16")}
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      loading={workerHealthBusy}
                      disabled={!workerUrlInput.trim()}
                      onClick={() => void handleCheckWorkerHealth()}
                    >
                      {L("Check /health", "Sprawdź /health")}
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      loading={workerBusy}
                      disabled={!activeWorkerEndpoint || summary.captured === 0}
                      leadingIcon={<Send className="h-3 w-3" aria-hidden="true" />}
                      onClick={() => void handleSendToWorker(true)}
                    >
                      {L("Send to worker", "Wyślij do workera")}
                    </Button>
                  </div>
                  {workerHealthNote && <p className="text-xs text-slate-300">{workerHealthNote}</p>}
                </div>
              </section>

              {/* Exports */}
              <section className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  {L("Export", "Eksport")}
                </h3>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    loading={exportingZip}
                    disabled={summary.captured === 0}
                    leadingIcon={<Package className="h-3.5 w-3.5" aria-hidden="true" />}
                    data-testid="capture16-export-zip"
                    onClick={() => void handleExportZip()}
                  >
                    {L(
                      summary.complete ? "Export ZIP (16 PNG)" : `Export ZIP (${summary.captured}/16)`,
                      summary.complete ? "Eksportuj ZIP (16 PNG)" : `Eksportuj ZIP (${summary.captured}/16)`,
                    )}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={summary.captured === 0}
                    leadingIcon={<FileJson className="h-3.5 w-3.5" aria-hidden="true" />}
                    onClick={handleDownloadManifest}
                  >
                    manifest.json
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={summary.captured === 0}
                    data-testid="capture16-prepare-blobs"
                    onClick={handlePrepareWorkerBlobs}
                  >
                    Blob[]
                  </Button>
                </div>
                {payloadReceipt && (
                  <p className="rounded-lg border border-emerald-400/30 bg-emerald-500/10 p-2 font-mono text-[11px] text-emerald-200">
                    {payloadReceipt.field}: {payloadReceipt.filenames.length} × {payloadReceipt.mimeType} (
                    {formatBytes(payloadReceipt.totalBytes)})
                  </p>
                )}
              </section>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
