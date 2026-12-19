import * as React from "react";
import { AlertTriangle, CheckCircle2, Film, Loader2, ShieldCheck, Sparkles, X } from "lucide-react";
import { Modal } from "@/components/ui/Overlay";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Indicators";
import { FileInput } from "@/components/ui/Controls";
import {
  isSupportedVideoFile,
  scanUploadedVideo,
  type UploadedVideoScanResult,
  type VideoScanProgress,
} from "@/lib/videoScanner";
import { useSettingsStore } from "@/store/settings";
import { VIEW_LABEL, type ViewType } from "@facelab/domain/landmarks/types";
import { formatBytes } from "@/lib/utils";

export interface VideoScanImportProps {
  open: boolean;
  onClose: () => void;
  onComplete: (result: UploadedVideoScanResult, fileName: string) => void | Promise<void>;
}

const STAGE_LABEL: Record<VideoScanProgress["stage"], string> = {
  loading: "Loading local MediaPipe video detector…",
  sampling: "Sampling frames & checking pose/sharpness…",
  stabilizing: "Running multi-frame landmark stabilization…",
  done: "Stabilized scan ready",
};

const VIEW_ORDER: readonly ViewType[] = ["front", "threeQuarter", "side"];

export function VideoScanImport({ open, onClose, onComplete }: VideoScanImportProps) {
  const detection = useSettingsStore((s) => s.settings.detection);
  const abortRef = React.useRef<AbortController | null>(null);

  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [scanning, setScanning] = React.useState(false);
  const [applying, setApplying] = React.useState(false);
  const [progress, setProgress] = React.useState<VideoScanProgress | null>(null);
  const [result, setResult] = React.useState<UploadedVideoScanResult | null>(null);

  const detectConfig = React.useMemo(
    () => ({
      modelUrls: detection.modelUrls.length ? detection.modelUrls : undefined,
      delegate: detection.delegate,
    }),
    [detection.modelUrls, detection.delegate],
  );

  React.useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      abortRef.current = null;
      setScanning(false);
      setApplying(false);
      setProgress(null);
      setError(null);
    }
  }, [open]);

  const handleFiles = async (files: File[]) => {
    const file = files[0];
    if (!file) return;

    const check = isSupportedVideoFile(file);
    if (!check.ok) {
      setError(check.reason ?? "Unsupported video file.");
      setSelectedFile(null);
      setResult(null);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setSelectedFile(file);
    setError(null);
    setResult(null);
    setScanning(true);
    setProgress({ stage: "loading", current: 0, total: 1 });

    try {
      const scanned = await scanUploadedVideo(file, {
        detectorConfig: detectConfig,
        signal: controller.signal,
        onProgress: (next) => setProgress(next),
      });
      if (controller.signal.aborted) return;
      setResult(scanned);
      if (scanned.report.coveredViews.length === 0) {
        setError(
          "No clear face frames were detected in this clip. Try a well-lit 3–10 second clip pausing briefly facing forward.",
        );
      }
    } catch (err: unknown) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : "Could not scan the uploaded video.");
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setScanning(false);
    }
  };

  const handleCancelScan = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setScanning(false);
    setProgress(null);
  };

  const handleApply = async () => {
    if (!result || applying) return;
    setApplying(true);
    try {
      await onComplete(result, selectedFile?.name ?? "video-scan.mp4");
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not stage extracted frames.");
    } finally {
      setApplying(false);
    }
  };

  const pct =
    progress && progress.total > 0 ? Math.min(100, Math.round((progress.current / progress.total) * 100)) : 0;

  return (
    <Modal
      open={open}
      onClose={() => {
        handleCancelScan();
        onClose();
      }}
      size="lg"
      title="Scan a short video"
      description="Extract and stabilize Front, 3/4, and Side frames from a short .mp4, .webm, or .mov clip."
      footer={
        <>
          <Button
            variant="ghost"
            onClick={() => {
              handleCancelScan();
              onClose();
            }}
            disabled={applying}
          >
            Cancel
          </Button>
          {result && result.report.coveredViews.length > 0 && (
            <Button
              variant="primary"
              onClick={() => void handleApply()}
              loading={applying}
              leadingIcon={<CheckCircle2 className="h-4 w-4" />}
              data-testid="video-scan-apply"
            >
              Stage stabilized frames
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4" data-testid="video-scan-import">
        <div className="rounded-xl border border-line bg-panel/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-medium text-ink">
                <Film className="h-4 w-4 text-accent" />
                <span>Choose a 3–15 second clip</span>
              </div>
              <p className="text-xs leading-relaxed text-muted">
                Pause 1 second looking straight ahead, then turn gently to 3/4 and profile in soft, even lighting.
              </p>
            </div>
            <FileInput
              variant="button"
              accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
              label={selectedFile ? "Choose another clip" : "Select video clip"}
              icon={<Film className="h-4 w-4" />}
              disabled={scanning || applying}
              onFiles={(files) => void handleFiles(files)}
            />
          </div>

          {selectedFile && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5 text-xs text-muted">
              <span className="truncate font-medium text-ink">{selectedFile.name}</span>
              <span>{formatBytes(selectedFile.size)}</span>
            </div>
          )}
        </div>

        {scanning && progress && (
          <div className="space-y-2 rounded-xl border border-line bg-panel p-4" data-testid="video-scan-progress">
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="flex items-center gap-2 font-medium text-ink">
                <Loader2 className="h-4 w-4 animate-spin text-accent" />
                {STAGE_LABEL[progress.stage]}
              </span>
              <span className="numeric text-xs text-muted">{`${pct}%`}</span>
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
              className="h-2 w-full overflow-hidden rounded-full bg-raised"
            >
              <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${pct}%` }} />
            </div>
            <div className="flex items-center justify-between text-xs text-muted">
              <span>{`Frame ${progress.current} of ${progress.total}`}</span>
              <Button size="xs" variant="ghost" onClick={handleCancelScan} leadingIcon={<X className="h-3 w-3" />}>
                Stop scan
              </Button>
            </div>
          </div>
        )}

        {error && (
          <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-warn/40 bg-warn/[0.08] p-3.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
            <p className="text-sm leading-relaxed text-ink">{error}</p>
          </div>
        )}

        {result && (
          <div className="space-y-3 rounded-xl border border-line bg-panel p-4" data-testid="video-scan-summary">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-medium text-ink">
                <Sparkles className="h-4 w-4 text-accent" />
                <span>Multi-frame stabilization summary</span>
              </div>
              <Badge tone="neutral">
                {`${result.report.usableFrames} / ${result.report.totalFrames} usable frames`}
              </Badge>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {VIEW_ORDER.map((view) => {
                const scan = result.report.views[view];
                if (!scan) {
                  return (
                    <div key={view} className="rounded-lg border border-line/70 bg-canvas/50 p-3 text-xs">
                      <div className="font-medium text-muted">{VIEW_LABEL[view]}</div>
                      <div className="mt-1 text-faint">Not captured in clip</div>
                    </div>
                  );
                }
                const stabilityPct = Math.round(scan.stabilized.stabilityScore * 100);
                return (
                  <div key={view} className="rounded-lg border border-line bg-raised/60 p-3 text-xs">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-medium text-ink">{VIEW_LABEL[view]}</span>
                      <Badge tone={stabilityPct >= 65 ? "good" : "warn"}>{`${stabilityPct}% stable`}</Badge>
                    </div>
                    <div className="mt-1.5 text-muted">
                      {`${scan.candidateCount} frame${scan.candidateCount === 1 ? "" : "s"} fused · quality ${Math.round(scan.bestScore)}/100`}
                    </div>
                  </div>
                );
              })}
            </div>

            {result.report.warnings.length > 0 && (
              <ul className="space-y-1 rounded-lg border border-warn/30 bg-warn/[0.06] p-3 text-xs leading-relaxed text-muted">
                {result.report.warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="flex items-start gap-2 text-xs leading-relaxed text-muted">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-good" />
          <span>
            100% local in-browser processing — your video never leaves this device. Even lighting and minimal motion
            give the cleanest landmark stabilization.
          </span>
        </div>
      </div>
    </Modal>
  );
}
