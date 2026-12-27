import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  Download,
  FileJson,
  ImagePlus,
  Package,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Square,
  Trash2,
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
  CAPTURE16_YAW_PRESETS,
  buildCapture16Manifest,
  buildCapture16Slots,
  buildCapture16ZipBlob,
  buildWorkerFormData,
  captureVideoSquarePng,
  computeGuidedSweepProgress,
  createYawSmootherState,
  describeCapture16CameraError,
  evaluateCapture16Frame,
  evaluateGuidedSweepFrame,
  formatCapture16Filename,
  imageFileToSquarePng,
  pushYawSample,
  sortCapture16Frames,
  summarizeCapture16Quality,
  type Capture16Evaluation,
  type Capture16Manifest,
  type Capture16Mode,
  type Capture16Phase,
  type Capture16SlotSpec,
  type Capture16YawPresetId,
  type Captured16Frame,
  type GuidedSweepProgress,
} from "@/lib/capture16";
import { downloadBlob, downloadJson } from "@/lib/export";
import { faceBoxFromPoints } from "@/lib/guidedCapture";
import { pickLocale, useLocale, type Locale } from "@/lib/i18n";
import { checkRecon3dHealth, reconstructFace3d, resolveRecon3dEndpoint, type Recon3dResult } from "@/lib/recon3dClient";
import { createVideoLandmarkerSession, type VideoLandmarkerSession } from "@/lib/videoDetection";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/store/settings";
import { analysePixels, type PixelStats } from "@facelab/domain/analysis/quality";
import type { HeadPose } from "@facelab/domain/analysis/types";

const DETECT_INTERVAL_MS = 50;
const STATS_INTERVAL_MS = 260;
const AUTO_CAPTURE_COOLDOWN_MS = 220;
const SWEEP_CAPTURE_COOLDOWN_MS = 90;
const COACH_DEBOUNCE_MS = 260;

const DEFAULT_PIXEL_STATS: PixelStats = {
  laplacianVariance: 160,
  meanLuma: 128,
  clippedHighlights: 0,
  clippedShadows: 0,
  contrast: 48,
  width: 160,
  height: 160,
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
}: {
  slots: readonly Capture16SlotSpec[];
  yawMin: number;
  yawMax: number;
  framesBySlot: Record<number, Captured16Frame | undefined>;
  activeSlotIndex: number;
  liveYaw: number | null;
  sweepGuideYaw: number | null;
  aligned: boolean;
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
      className="pointer-events-none absolute inset-0 h-full w-full"
      aria-hidden="true"
      data-testid="capture16-yaw-arc"
    >
      {/* 16-segment yaw sweep arc from left profile (yawMin) to right profile (yawMax). */}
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
            stroke={captured ? "#34d399" : isActive ? "#38bdf8" : "rgba(255,255,255,0.22)"}
            strokeWidth={isActive ? 7.5 : captured ? 6 : 4.5}
            strokeLinecap="round"
            className={isActive && !captured ? "animate-pulse" : undefined}
          />
        );
      })}

      {/* Center face framing oval */}
      <ellipse
        cx={cx}
        cy="176"
        rx="72"
        ry="96"
        fill="none"
        stroke={aligned ? "rgba(52,211,153,0.85)" : "rgba(255,255,255,0.34)"}
        strokeWidth={aligned ? 2.5 : 1.5}
        strokeDasharray={aligned ? undefined : "6 6"}
        className="transition-colors duration-200"
      />

      {/* Moving guide marker during Guided Sweep */}
      {guidePoint && (
        <g>
          <circle
            cx={guidePoint.x.toFixed(1)}
            cy={guidePoint.y.toFixed(1)}
            r="11"
            fill="none"
            stroke="rgba(56,189,248,0.85)"
            strokeWidth="2"
          />
        </g>
      )}

      {/* Live yaw marker dot */}
      {livePoint && (
        <g>
          <circle cx={livePoint.x.toFixed(1)} cy={livePoint.y.toFixed(1)} r="8" fill="rgba(56,189,248,0.28)" />
          <circle
            cx={livePoint.x.toFixed(1)}
            cy={livePoint.y.toFixed(1)}
            r="4.5"
            fill={aligned ? "#34d399" : "#38bdf8"}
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

function buildPingPongIndices(indices: readonly number[]): number[] {
  if (indices.length <= 2) return [...indices];
  const reversed = [...indices].slice(1, -1).reverse();
  return [...indices, ...reversed];
}

export function Capture16Studio({ onBlobsReady, onZipExported, className }: Capture16StudioProps) {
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
  const yawSmootherRef = React.useRef(createYawSmootherState());
  const stableCountRef = React.useRef<{ slotIndex: number; count: number }>({ slotIndex: -1, count: 0 });
  const captureCooldownRef = React.useRef<Record<number, number>>({});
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

  const [facing, setFacing] = React.useState<"user" | "environment">("user");
  const [yawPreset, setYawPreset] = React.useState<Capture16YawPresetId>("standard");
  const yawPresetRef = React.useRef<Capture16YawPresetId>(yawPreset);
  yawPresetRef.current = yawPreset;
  const activePreset = CAPTURE16_YAW_PRESETS[yawPreset];
  const activeSlots = React.useMemo(() => buildCapture16Slots(yawPreset), [yawPreset]);
  const activeSlotsRef = React.useRef(activeSlots);
  activeSlotsRef.current = activeSlots;

  const [captureMode, setCaptureMode] = React.useState<Capture16Mode>("step");
  const captureModeRef = React.useRef<Capture16Mode>(captureMode);
  captureModeRef.current = captureMode;
  const [sweepActive, setSweepActive] = React.useState(false);
  const sweepActiveRef = React.useRef(sweepActive);
  sweepActiveRef.current = sweepActive;
  const [sweepProgress, setSweepProgress] = React.useState<GuidedSweepProgress | null>(null);

  const [cameraActive, setCameraActive] = React.useState(false);
  const [startingCamera, setStartingCamera] = React.useState(false);
  const [cameraError, setCameraError] = React.useState<string | null>(null);
  const [detectorUnavailable, setDetectorUnavailable] = React.useState(false);
  const [autoCapture, setAutoCapture] = React.useState(true);
  autoCaptureRef.current = autoCapture;

  const [framesBySlot, setFramesBySlot] = React.useState<Record<number, Captured16Frame | undefined>>({});
  const [selectedSlot, setSelectedSlot] = React.useState<number | null>(null);
  const [focusedSlot, setFocusedSlot] = React.useState<number | null>(null);
  focusedSlotRef.current = focusedSlot;
  const [liveEval, setLiveEval] = React.useState<Capture16Evaluation | null>(null);
  const [livePose, setLivePose] = React.useState<HeadPose | null>(null);
  const [livePrompt, setLivePrompt] = React.useState<string>(() =>
    L(
      "Start the camera or try Guided Sweep (left → center → right).",
      "Uruchom kamerę lub wypróbuj Płynny obrót (lewo → środek → prawo).",
    ),
  );
  const [statusNotice, setStatusNotice] = React.useState<string | null>(null);
  const [exportingZip, setExportingZip] = React.useState(false);
  const [importingFiles, setImportingFiles] = React.useState(false);
  const [payloadReceipt, setPayloadReceipt] = React.useState<WorkerPayloadReceipt | null>(null);

  // Turntable scrubber state
  const [turntablePos, setTurntablePos] = React.useState(0);
  const [turntablePlaying, setTurntablePlaying] = React.useState(false);

  // Optional dev-only worker test state (strictly opt-in inside <details>)
  const [workerUrlInput, setWorkerUrlInput] = React.useState(() => resolveRecon3dEndpoint(detection.recon3dUrl) ?? "");
  const [workerStatus, setWorkerStatus] = React.useState<string | null>(null);
  const [workerBusy, setWorkerBusy] = React.useState(false);
  const [workerResult, setWorkerResult] = React.useState<Recon3dResult | null>(null);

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

  const stopStream = React.useCallback(() => {
    requestIdRef.current += 1;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    yawSmootherRef.current = createYawSmootherState();
    stableCountRef.current = { slotIndex: -1, count: 0 };
    sweepStartTsRef.current = null;
    sweepActiveRef.current = false;
    setSweepActive(false);
    setSweepProgress(null);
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

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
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

  const resetAll = React.useCallback(() => {
    revokeAllUrls(framesRef.current);
    framesRef.current = {};
    captureCooldownRef.current = {};
    recentYawRef.current = null;
    yawSmootherRef.current = createYawSmootherState();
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
    setWorkerResult(null);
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
              "Live camera API is unavailable in this browser. Use photo import below to test the 16-frame workflow.",
              "API kamery jest niedostępne w tej przeglądarce. Użyj importu zdjęć poniżej, aby przetestować 16 klatek.",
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
          setCameraError(describeCapture16CameraError(lastError, isSecure, locale));
          return;
        }

        streamRef.current = stream;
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
    }),
    [detection.modelUrls, detection.delegate],
  );

  // Live MediaPipe VIDEO-mode detection loop (~20 fps) with neutral-expression gating & auto-capture.
  React.useEffect(() => {
    if (!cameraActive) return;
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
            scheduleCoachAnnouncement(
              pickLocale(localeRef.current, {
                en: "Live pose tracker unavailable — use Capture button or photo import.",
                pl: "Śledzenie pozy niedostępne — użyj przycisku Zrób klatkę lub importu zdjęć.",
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
          const yawDeg = smoothed.smoothedYawDeg ?? rawPose.yaw;
          recentYawRef.current = yawDeg;
          smoothedPose = { ...rawPose, yaw: yawDeg };
        }

        const box = frame ? faceBoxFromPoints(Object.values(frame.points), frame.width, frame.height) : null;
        const slotsNow = activeSlotsRef.current;
        const presetNow = yawPresetRef.current;
        const inSweep = captureModeRef.current === "sweep" && sweepActiveRef.current;

        let evaluation: Capture16Evaluation;
        let cooldownMs = AUTO_CAPTURE_COOLDOWN_MS;

        if (inSweep) {
          cooldownMs = SWEEP_CAPTURE_COOLDOWN_MS;
          if (sweepStartTsRef.current === null) {
            sweepStartTsRef.current = now;
          }
          const elapsed = now - sweepStartTsRef.current;
          const prog = computeGuidedSweepProgress(elapsed, presetNow, CAPTURE16_SWEEP_DURATION_MS);
          setSweepProgress(prog);

          evaluation = evaluateGuidedSweepFrame({
            faceCount: frame?.faceCount ?? 0,
            box,
            pose: smoothedPose,
            stats: cachedStats,
            blendshapes: frame?.blendshapes,
            capturedSlots: framesRef.current,
            recentYawDeg: recentYawRef.current,
            yawPreset: presetNow,
            sweepGuideYawDeg: prog.guideYawDeg,
            locale: localeRef.current,
          });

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
                    en: `Guided sweep finished (${capturedNow}/16). Fill any remaining slot in step mode or sweep again.`,
                    pl: `Płynny obrót zakończony (${capturedNow}/16). Uzupełnij brakujące sloty lub powtórz obrót.`,
                  }),
            );
          }
        } else {
          // Track consecutive ready frames on core slots; edge profiles require 1 frame.
          const prelim = evaluateCapture16Frame({
            faceCount: frame?.faceCount ?? 0,
            box,
            pose: smoothedPose,
            stats: cachedStats,
            blendshapes: frame?.blendshapes,
            capturedSlots: framesRef.current,
            focusedSlotIndex: focusedSlotRef.current,
            recentYawDeg: recentYawRef.current,
            detectorAvailable: true,
            yawPreset: presetNow,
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
            box,
            pose: smoothedPose,
            stats: cachedStats,
            blendshapes: frame?.blendshapes,
            capturedSlots: framesRef.current,
            focusedSlotIndex: focusedSlotRef.current,
            recentYawDeg: recentYawRef.current,
            detectorAvailable: true,
            yawPreset: presetNow,
            consecutiveStableFrames: stableCountRef.current.count,
            locale: localeRef.current,
          });
        }

        setLivePose(smoothedPose);
        setLiveEval(evaluation);
        scheduleCoachAnnouncement(evaluation.prompt);

        const autoEnabled = inSweep || autoCaptureRef.current;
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

          void captureVideoSquarePng(video, CAPTURE16_TARGET_SIZE)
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
      };

      rafId = window.requestAnimationFrame(tick);
    };

    void startLoop();
    return () => {
      active = false;
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [cameraActive, detectConfig, facing, commitFrame, scheduleCoachAnnouncement]);

  const sortedFrames = React.useMemo(
    () => sortCapture16Frames(Object.values(framesBySlot).filter((f): f is Captured16Frame => Boolean(f))),
    [framesBySlot],
  );
  const summary = React.useMemo(() => summarizeCapture16Quality(sortedFrames), [sortedFrames]);

  const activeSlotIndex = React.useMemo(() => {
    if (focusedSlot !== null) return focusedSlot;
    return summary.missingSlots[0] ?? CAPTURE16_COUNT - 1;
  }, [focusedSlot, summary.missingSlots]);
  const activeSlotSpec = activeSlots[activeSlotIndex]!;
  const selectedFrame = selectedSlot !== null ? (framesBySlot[selectedSlot] ?? null) : null;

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
    setStatusNotice(
      L(
        "Turn smoothly from left profile to right profile over ~7.5 s.",
        "Obracaj płynnie głowę od lewego do prawego profilu przez ok. 7,5 s.",
      ),
    );
  }, [sweepActive, yawPreset, cameraActive, startCamera, facing, L]);

  const captureManualSlot = React.useCallback(async () => {
    const video = videoRef.current;
    if (!video || video.videoWidth <= 0 || video.videoHeight <= 0 || captureBusyRef.current) return;
    captureBusyRef.current = true;
    const slot = activeSlots[activeSlotIndex]!;
    try {
      const { blob, width, height } = await captureVideoSquarePng(video, CAPTURE16_TARGET_SIZE);
      const stats = sampleVideoStats(video, statsCanvasRef.current) ?? DEFAULT_PIXEL_STATS;
      const evaluation = evaluateCapture16Frame({
        faceCount: livePose ? 1 : 0,
        box: null,
        pose: livePose,
        stats,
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
        `Prepared ${payload.blobs.length} PNG blobs (${formatBytes(payload.totalBytes)}) for future 3D worker.`,
        `Przygotowano ${payload.blobs.length} blobów PNG (${formatBytes(payload.totalBytes)}) pod worker 3D.`,
      ),
    );
  }, [sortedFrames, facing, yawPreset, onBlobsReady, L]);

  const handleWorkerHealth = React.useCallback(async () => {
    setWorkerBusy(true);
    setWorkerStatus(null);
    try {
      const ok = await checkRecon3dHealth({ endpoint: workerUrlInput || undefined });
      setWorkerStatus(
        ok
          ? L("Worker /health responded OK.", "Worker /health odpowiada poprawnie (OK).")
          : L("Worker /health is unreachable or not configured.", "Worker /health niedostępny lub brak adresu."),
      );
    } finally {
      if (mountedRef.current) setWorkerBusy(false);
    }
  }, [workerUrlInput, L]);

  const handleWorkerSend = React.useCallback(async () => {
    if (sortedFrames.length === 0) return;
    setWorkerBusy(true);
    setWorkerResult(null);
    try {
      const res = await reconstructFace3d(
        sortedFrames.map((f) => f.blob),
        { endpoint: workerUrlInput || undefined },
      );
      setWorkerResult(res);
      setWorkerStatus(
        res.status === "ok"
          ? L(
              `Received ${res.metadata.format.toUpperCase()} model (${formatBytes(res.buffer.byteLength)}).`,
              `Otrzymano model ${res.metadata.format.toUpperCase()} (${formatBytes(res.buffer.byteLength)}).`,
            )
          : res.message,
      );
    } finally {
      if (mountedRef.current) setWorkerBusy(false);
    }
  }, [sortedFrames, workerUrlInput, L]);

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

  return (
    <div className={cn("space-y-4", className)} data-testid="capture16-studio">
      {/* Phase & progress header */}
      <Glass className="p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <ol
            className="flex flex-wrap items-center gap-2"
            aria-label={L("Capture sweep phases", "Etapy obrotu głowy")}
          >
            {phaseCounts.map((phase) => {
              const complete = phase.done === phase.total;
              return (
                <li
                  key={phase.id}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                    complete
                      ? "border-good/40 bg-good/10 text-good"
                      : phase.active
                        ? "border-accent/40 bg-accent/10 text-accent"
                        : "border-line bg-raised/60 text-muted",
                  )}
                >
                  {complete && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                  <span>{pickLocale(locale, { en: phase.labelEn, pl: phase.labelPl })}</span>
                  <span className="numeric opacity-80">
                    {phase.done}/{phase.total}
                  </span>
                </li>
              );
            })}
          </ol>

          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={summary.complete ? "good" : "accent"}>
              {summary.captured} / {CAPTURE16_COUNT} {L("frames", "klatek")}
            </Badge>
            <Badge tone="neutral">{activePreset.labelEn.replace("Standard ", "").replace("Wide ", "")}</Badge>
            <Badge tone="neutral">512×512 PNG</Badge>
          </div>
        </div>

        {/* Mode & Yaw range segmented switches */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 border-t border-line/60 pt-3">
          <div
            role="group"
            aria-label={L("Capture mode", "Tryb przechwytywania")}
            className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-canvas/70 p-0.5"
          >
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

        <div className="mt-3">
          <label htmlFor="capture16-progress" className="sr-only">
            {L("Captured frames progress", "Postęp zbierania klatek")}
          </label>
          <progress
            id="capture16-progress"
            value={summary.captured}
            max={CAPTURE16_COUNT}
            className="h-2 w-full overflow-hidden rounded-full bg-raised accent-accent"
          >
            {summary.captured} / {CAPTURE16_COUNT}
          </progress>
        </div>

        {captureMode === "sweep" && (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent/25 bg-accent/8 px-3 py-2 text-xs">
            <span className="text-ink">
              {sweepActive && sweepProgress
                ? L(
                    `Sweep in progress · ${Math.ceil(sweepProgress.remainingMs / 1000)}s left · guide ${formatYaw(sweepProgress.guideYawDeg)}`,
                    `Obrót trwa · zostało ${Math.ceil(sweepProgress.remainingMs / 1000)} s · cel ${formatYaw(sweepProgress.guideYawDeg)}`,
                  )
                : L(
                    "Tap Start Sweep and rotate smoothly left → center → right over ~7.5 s.",
                    "Kliknij Start płynnego obrotu i obracaj głowę lewo → środek → prawo (~7,5 s).",
                  )}
            </span>
            <Button
              type="button"
              size="xs"
              variant={sweepActive ? "secondary" : "primary"}
              data-testid="capture16-sweep-toggle"
              onClick={handleToggleSweep}
            >
              {sweepActive ? L("Stop sweep", "Zatrzymaj obrót") : L("Start sweep", "Start płynnego obrotu")}
            </Button>
          </div>
        )}

        <p
          role="status"
          aria-live="polite"
          aria-atomic="true"
          data-testid="capture16-live-prompt"
          className="mt-2.5 flex items-center gap-2 text-sm text-ink"
        >
          {liveEval?.turnHint === "left" && <ArrowLeft className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />}
          {liveEval?.turnHint === "right" && <ArrowRight className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />}
          <span>{livePrompt}</span>
        </p>
      </Glass>

      {/* Main 2-column layout */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
        {/* Left: Live camera & guided sweep */}
        <Glass className="flex flex-col gap-3 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-ink">
                {L("Guided 16-angle camera", "Kierowana kamera 16 ujęć")}
              </h2>
              <p className="text-xs text-muted">
                {captureMode === "sweep"
                  ? L(
                      `Guided Sweep (${activePreset.labelEn}) · auto-keeps sharpest frame per bucket`,
                      `Płynny obrót (${activePreset.labelPl}) · automatycznie zapisuje najostrzejsze klatki`,
                    )
                  : L(
                      `Next target: ${getSlotLabel(activeSlotSpec, locale)} (${formatYaw(activeSlotSpec.targetYawDeg)}) · neutral expression`,
                      `Cel: ${getSlotLabel(activeSlotSpec, locale)} (${formatYaw(activeSlotSpec.targetYawDeg)}) · neutralna mina`,
                    )}
              </p>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full border border-good/30 bg-good/10 px-2.5 py-0.5 text-[11px] font-medium text-good">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              {L("100% local", "100% lokalnie")}
            </span>
          </div>

          <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl border border-line/70 bg-slate-950 sm:aspect-square">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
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
            />

            {/* Top yaw telemetry chip */}
            {cameraActive && (
              <div className="pointer-events-none absolute left-3 right-3 top-3 flex items-center justify-between gap-2">
                <span className="rounded-full bg-slate-950/75 px-2.5 py-1 font-mono text-[11px] text-white backdrop-blur-md">
                  {L("Target", "Cel")} {formatYaw(activeSlotSpec.targetYawDeg)}
                </span>
                <span className="rounded-full bg-slate-950/75 px-2.5 py-1 font-mono text-[11px] text-sky-300 backdrop-blur-md">
                  Yaw {formatYaw(livePose?.yaw)}
                </span>
              </div>
            )}

            {/* Idle overlay */}
            {!cameraActive && !cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white">
                  <Camera className="h-6 w-6" aria-hidden="true" />
                </div>
                <p className="max-w-xs text-sm text-slate-200">
                  {L(
                    "Keep a neutral face (closed mouth, relaxed brows) and slowly rotate from left profile to right profile.",
                    "Zachowaj neutralną minę (zamknięte usta, luźne brwi) i powoli obróć głowę od lewego do prawego profilu.",
                  )}
                </p>
                <Button
                  type="button"
                  variant="primary"
                  size="lg"
                  loading={startingCamera}
                  leadingIcon={<Camera className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => void startCamera(facing)}
                  data-testid="capture16-start-camera"
                >
                  {L("Start camera", "Uruchom kamerę")}
                </Button>
              </div>
            )}

            {/* Error overlay */}
            {cameraError && (
              <div
                role="alert"
                className="absolute inset-x-3 bottom-3 rounded-xl border border-bad/40 bg-slate-950/90 p-3 text-xs text-slate-100 backdrop-blur-md"
              >
                <p className="font-medium text-rose-300">{L("Camera issue", "Problem z kamerą")}</p>
                <p className="mt-1 leading-relaxed text-slate-200">{cameraError}</p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <Button type="button" size="xs" variant="secondary" onClick={() => void startCamera(facing)}>
                    {L("Retry camera", "Spróbuj ponownie")}
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Quality & expression status chips */}
          <div className="flex flex-wrap gap-1.5" aria-label={L("Live quality checks", "Kontrole jakości")}>
            <Badge tone={checks?.faceOk ? "good" : "neutral"}>
              {checks?.faceOk ? L("Face OK", "Twarz OK") : L("No face", "Brak twarzy")}
            </Badge>
            <Badge tone={checks?.framingOk ? "good" : "neutral"}>
              {checks?.framingOk ? L("Framed", "Kadr OK") : L("Center face", "Wyśrodkuj")}
            </Badge>
            <Badge tone={checks?.neutralOk ? "good" : checks ? "warn" : "neutral"}>
              {checks?.neutralOk
                ? L("Neutral expression", "Neutralna mina")
                : checks
                  ? L("Relax face", "Rozluźnij minę")
                  : L("Expression check", "Mina neutralna")}
            </Badge>
            <Badge tone={checks?.lightingOk ? "good" : checks ? "warn" : "neutral"}>
              {checks?.lightingOk ? L("Light OK", "Światło OK") : L("Lighting", "Światło")}
            </Badge>
            <Badge tone={checks?.sharpnessOk ? "good" : checks ? "warn" : "neutral"}>
              {checks?.sharpnessOk ? L("Sharp", "Ostry") : L("Sharpness", "Ostrość")}
            </Badge>
          </div>

          {/* Controls */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {cameraActive ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                leadingIcon={<Square className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={stopStream}
              >
                {L("Stop camera", "Zatrzymaj")}
              </Button>
            ) : (
              <Button
                type="button"
                variant="primary"
                size="sm"
                loading={startingCamera}
                leadingIcon={<Camera className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={() => void startCamera(facing)}
              >
                {L("Start camera", "Uruchom kamerę")}
              </Button>
            )}

            <Button
              type="button"
              variant={cameraActive ? "primary" : "secondary"}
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

            <Button
              type="button"
              variant="outline"
              size="sm"
              leadingIcon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={handleToggleCameraFacing}
            >
              {facing === "user" ? L("Rear camera", "Tylna kamera") : L("Front camera", "Przednia kamera")}
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={summary.captured === 0}
              leadingIcon={<RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={resetAll}
            >
              {L("Reset all", "Wyczyść")}
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/60 pt-3">
            <div className="flex items-center gap-2">
              <Switch checked={autoCapture} onChange={setAutoCapture} label={L("Auto-capture", "Auto-zapis")} />
              <span className="text-xs text-muted">
                {L("Auto-capture when angle & neutral face match", "Auto-zapis przy dobrym kącie i neutralnej minie")}
              </span>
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
          </div>

          {detectorUnavailable && (
            <p className="rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-xs text-warn">
              {L(
                "MediaPipe pose tracker could not load. Manual shutter and photo import remain fully functional.",
                "Tracker pozy MediaPipe nie załadował się. Ręczne robienie klatek i import zdjęć działają normalnie.",
              )}
            </p>
          )}

          {statusNotice && (
            <p className="rounded-lg border border-line/70 bg-raised/50 px-3 py-2 text-xs text-muted">{statusNotice}</p>
          )}
        </Glass>

        {/* Right: 16-slot preview grid, turntable & export */}
        <div className="flex flex-col gap-4">
          <Glass className="p-4 sm:p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-ink">
                {L("Collected frames (4×4)", "Zebrane klatki (4×4)")}
              </h2>
              {focusedSlot !== null && (
                <Button type="button" size="xs" variant="ghost" onClick={() => setFocusedSlot(null)}>
                  {L("Exit retake mode", "Anuluj powtórkę")}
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
                        "focusring group relative flex aspect-square min-h-[72px] w-full flex-col items-center justify-center overflow-hidden rounded-xl border text-center transition-colors",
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
                          width={128}
                          height={128}
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex flex-col items-center gap-0.5 px-1">
                          <span className="numeric text-xs font-semibold text-ink">{formatYaw(slot.targetYawDeg)}</span>
                          <span className="line-clamp-1 text-[10px] text-muted">
                            {slot.phase === "left" ? "L" : slot.phase === "right" ? "R" : "F"}
                          </span>
                        </div>
                      )}
                      <span
                        className={cn(
                          "numeric absolute left-1 top-1 rounded px-1 py-0.5 text-[10px] font-semibold leading-none",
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

            {/* Selected frame inspector */}
            {selectedFrame ? (
              <div className="mt-3 rounded-xl border border-line/80 bg-canvas/70 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-mono font-semibold text-ink">{selectedFrame.filename}</p>
                    <p className="text-muted">
                      {selectedFrame.width}×{selectedFrame.height} PNG · {formatBytes(selectedFrame.sizeBytes)} ·{" "}
                      {L("Quality", "Jakość")} {selectedFrame.qualityScore}/100
                    </p>
                  </div>
                  <Badge tone={selectedFrame.neutralExpression ? "good" : "warn"}>
                    {selectedFrame.neutralExpression
                      ? L("Neutral", "Neutralna")
                      : selectedFrame.expressionIssues.join(", ")}
                  </Badge>
                </div>
                <p className="mt-1.5 text-muted">
                  {L("Target", "Cel")}: {formatYaw(selectedFrame.targetYawDeg)} · {L("Measured", "Zmierzone")}: yaw{" "}
                  {formatYaw(selectedFrame.measuredPose?.yaw)}, pitch {formatYaw(selectedFrame.measuredPose?.pitch)},
                  roll {formatYaw(selectedFrame.measuredPose?.roll)}
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    onClick={() => {
                      setFocusedSlot(selectedFrame.slotIndex);
                      setStatusNotice(
                        L(
                          `Retaking slot ${selectedFrame.slotIndex + 1} (${selectedFrame.filename}).`,
                          `Powtórka klatki ${selectedFrame.slotIndex + 1} (${selectedFrame.filename}).`,
                        ),
                      );
                    }}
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
                    {L("Clear slot", "Usuń")}
                  </Button>
                </div>
              </div>
            ) : (
              selectedSlot !== null && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line/80 bg-canvas/70 p-3 text-xs">
                  <span className="text-muted">
                    {L(
                      `Slot ${selectedSlot + 1} (${formatCapture16Filename(selectedSlot)}) is empty · target ${formatYaw(activeSlots[selectedSlot]!.targetYawDeg)}`,
                      `Slot ${selectedSlot + 1} (${formatCapture16Filename(selectedSlot)}) jest pusty · cel ${formatYaw(activeSlots[selectedSlot]!.targetYawDeg)}`,
                    )}
                  </span>
                  <Button type="button" size="xs" variant="secondary" onClick={() => setFocusedSlot(selectedSlot)}>
                    {L("Target this slot", "Celuj w ten slot")}
                  </Button>
                </div>
              )
            )}

            {/* Turntable rotation scrubber */}
            {sortedFrames.length >= 2 && turntableFrame && (
              <div className="mt-3 rounded-xl border border-line/80 bg-canvas/70 p-3">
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
                    width={64}
                    height={64}
                    className="h-16 w-16 shrink-0 rounded-lg border border-line object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <label htmlFor="capture16-turntable" className="sr-only">
                      {L("Scrub captured frames", "Przewiń zebrane klatki")}
                    </label>
                    <input
                      id="capture16-turntable"
                      type="range"
                      min={0}
                      max={sortedFrames.length - 1}
                      value={clampedTurntableIdx}
                      onChange={(e) => {
                        setTurntablePlaying(false);
                        setTurntablePos(Number(e.target.value));
                      }}
                      className="w-full accent-accent"
                    />
                    <div className="mt-1 flex justify-between font-mono text-[10px] text-muted">
                      <span>{formatYaw(sortedFrames[0]!.targetYawDeg)}</span>
                      <span>{formatYaw(turntableFrame.targetYawDeg)}</span>
                      <span>{formatYaw(sortedFrames[sortedFrames.length - 1]!.targetYawDeg)}</span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </Glass>

          {/* Export for future 3D worker */}
          <Glass className="p-4 sm:p-5">
            <h2 className="text-base font-semibold text-ink">
              {L("Export for future 3D worker", "Eksport pod przyszły worker 3D")}
            </h2>
            <p className="mt-1 text-xs text-muted">
              {L(
                "Exports deterministic 00000.png..00015.png (512×512 RGB) plus manifest.json compatible with UVFaceFusion and POST /reconstruct.",
                "Eksportuje pliki 00000.png..00015.png (512×512 RGB) oraz manifest.json zgodny z UVFaceFusion i POST /reconstruct.",
              )}
            </p>

            <dl className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              <div className="rounded-lg border border-line/70 bg-canvas/60 px-2.5 py-2">
                <dt className="text-muted">{L("Captured", "Zebrane")}</dt>
                <dd className="numeric mt-0.5 font-semibold text-ink">
                  {summary.captured}/{CAPTURE16_COUNT}
                </dd>
              </div>
              <div className="rounded-lg border border-line/70 bg-canvas/60 px-2.5 py-2">
                <dt className="text-muted">{L("Neutral", "Neutralna")}</dt>
                <dd className="numeric mt-0.5 font-semibold text-ink">
                  {summary.neutralCount}/{summary.captured || 0}
                </dd>
              </div>
              <div className="rounded-lg border border-line/70 bg-canvas/60 px-2.5 py-2">
                <dt className="text-muted">{L("Avg sharp", "Śr. ostrość")}</dt>
                <dd className="numeric mt-0.5 font-semibold text-ink">{summary.avgSharpness}</dd>
              </div>
              <div className="rounded-lg border border-line/70 bg-canvas/60 px-2.5 py-2">
                <dt className="text-muted">{L("Payload", "Rozmiar")}</dt>
                <dd className="numeric mt-0.5 font-semibold text-ink">{formatBytes(summary.totalBytes)}</dd>
              </div>
            </dl>

            <div className="mt-3 flex flex-wrap gap-2">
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
              <div className="mt-3 rounded-lg border border-good/30 bg-good/10 p-2.5 text-xs text-ink">
                <p className="font-medium text-good">
                  {L("Worker FormData ready", "Payload FormData gotowy")} — field <code>{payloadReceipt.field}</code>
                </p>
                <p className="mt-1 font-mono text-[11px] text-muted">
                  {payloadReceipt.filenames[0]} … {payloadReceipt.filenames[payloadReceipt.filenames.length - 1]} (
                  {payloadReceipt.filenames.length} × {payloadReceipt.mimeType},{" "}
                  {formatBytes(payloadReceipt.totalBytes)})
                </p>
              </div>
            )}

            <details className="mt-3 rounded-xl border border-line/70 bg-canvas/50 p-3">
              <summary className="cursor-pointer text-xs font-medium text-ink">
                {L("Optional 3D worker send test (dev)", "Podgląd wysyłki do workera 3D (opcjonalnie)")}
              </summary>
              <div className="mt-2.5 space-y-2">
                <label htmlFor="capture16-worker-url" className="block text-xs text-muted">
                  {L(
                    "Worker base URL (e.g. http://localhost:8000)",
                    "Adres bazowy workera (np. http://localhost:8000)",
                  )}
                </label>
                <input
                  id="capture16-worker-url"
                  type="url"
                  value={workerUrlInput}
                  onChange={(e) => setWorkerUrlInput(e.target.value)}
                  placeholder="https://worker.example.com"
                  className="focusring w-full rounded-lg border border-line bg-panel px-3 py-1.5 font-mono text-xs text-ink"
                />
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    loading={workerBusy}
                    disabled={!workerUrlInput.trim()}
                    onClick={() => void handleWorkerHealth()}
                  >
                    {L("Check /health", "Sprawdź /health")}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    loading={workerBusy}
                    disabled={!workerUrlInput.trim() || summary.captured === 0}
                    leadingIcon={<Send className="h-3 w-3" aria-hidden="true" />}
                    onClick={() => void handleWorkerSend()}
                  >
                    {L("Send blobs to /reconstruct", "Wyślij bloby do /reconstruct")}
                  </Button>
                </div>
                {workerStatus && <p className="text-xs text-muted">{workerStatus}</p>}
                {workerResult?.status === "ok" && (
                  <Button
                    type="button"
                    size="xs"
                    variant="primary"
                    leadingIcon={<Download className="h-3 w-3" aria-hidden="true" />}
                    onClick={() =>
                      downloadBlob(
                        new Blob([workerResult.buffer], { type: "application/octet-stream" }),
                        `result.${workerResult.metadata.format}`,
                      )
                    }
                  >
                    {L(
                      `Download result.${workerResult.metadata.format}`,
                      `Pobierz result.${workerResult.metadata.format}`,
                    )}
                  </Button>
                )}
              </div>
            </details>
          </Glass>
        </div>
      </div>
    </div>
  );
}
