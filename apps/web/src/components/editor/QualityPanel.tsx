"use client";

import * as React from "react";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  FlaskConical,
  Info,
  Loader2,
  RefreshCw,
  ScanFace,
  Stethoscope,
} from "lucide-react";
import type { ImageQualityReport } from "@facelab/domain/analysis/types";
import type { LandmarkSet } from "@facelab/domain/landmarks/types";
import {
  clearDetectionCaches,
  describeDetection,
  runDetectionDiagnostics,
  type DetectionSelfTest,
  type DetectorConfig,
  type DetectorDiagnosticCheck,
} from "@/lib/detection";
import { cn } from "@/lib/utils";
import { Badge, StatusDot } from "@/components/ui/Indicators";
import { Button } from "@/components/ui/Button";
import { CopyButton } from "@/components/ui/CopyButton";
import { Callout } from "@/components/ui/Surfaces";

const severityIcon = (severity: "info" | "warn" | "error") =>
  severity === "error" ? (
    <AlertTriangle className="h-3 w-3 text-bad" />
  ) : severity === "warn" ? (
    <AlertTriangle className="h-3 w-3 text-warn" />
  ) : (
    <Info className="h-3 w-3 text-faint" />
  );

const ComponentRow = ({ label, value, suffix }: { label: string; value: number; suffix?: string }) => (
  <div className="flex items-center gap-2">
    <span className="w-24 shrink-0 text-xs text-muted">{label}</span>
    <div className="h-1 flex-1 overflow-hidden rounded-full bg-line">
      <div
        className={cn("h-full rounded-full", value >= 70 ? "bg-good" : value >= 45 ? "bg-warn" : "bg-bad")}
        style={{ width: `${Math.max(2, Math.min(100, value))}%` }}
      />
    </div>
    <span className="numeric w-10 shrink-0 text-right text-xs text-faint">
      {Math.round(value)}
      {suffix}
    </span>
  </div>
);

const checkTone = (status: DetectorDiagnosticCheck["status"]) =>
  status === "ok" ? "good" : status === "warn" ? "warn" : "bad";

export const QualityPanel = ({
  report,
  onRecompute,
  recomputing,
  onDetect,
  detecting,
  detectError,
  detectHint,
  detectReport,
  detectKind,
  detectorConfig,
  detection,
  hasLandmarks,
  selfTest,
  selfTesting,
  onSelfTest,
}: {
  report?: ImageQualityReport;
  onRecompute: () => void;
  recomputing: boolean;
  onDetect: () => void;
  detecting: boolean;
  detectError: string | null;
  detectHint?: string | null;
  detectReport?: string | null;
  detectKind?: "no-face" | "unavailable" | "failed" | null;
  detectorConfig?: DetectorConfig;
  /** How the points of this view were detected: model, delegate, duration. */
  detection: LandmarkSet["detection"] | null;
  hasLandmarks: boolean;
  selfTest: DetectionSelfTest | null;
  selfTesting: boolean;
  onSelfTest: () => void;
}) => {
  const [diagnosing, setDiagnosing] = React.useState(false);
  const [checks, setChecks] = React.useState<DetectorDiagnosticCheck[] | null>(null);
  const [diagnosticReport, setDiagnosticReport] = React.useState<string | null>(null);
  const detectionInfo = describeDetection(detection);

  const runChecks = async () => {
    setDiagnosing(true);
    try {
      const result = await runDetectionDiagnostics(detectorConfig ?? {});
      setChecks(result.checks);
      setDiagnosticReport(result.report);
    } catch (error) {
      setChecks([
        {
          id: "runner",
          label: "Diagnostics",
          status: "fail",
          detail: error instanceof Error ? error.message : String(error),
        },
      ]);
    } finally {
      setDiagnosing(false);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="space-y-2 border-b border-line p-2.5">
        <div className="flex items-center justify-between">
          <span className="micro-label">Detection</span>
          <StatusDot tone={detecting ? "accent" : hasLandmarks ? "good" : "warn"} pulse={detecting} />
        </div>
        <Button
          size="sm"
          variant="secondary"
          className="w-full"
          onClick={onDetect}
          loading={detecting}
          disabled={detecting}
          leadingIcon={!detecting ? <ScanFace className="h-3.5 w-3.5" /> : undefined}
        >
          {hasLandmarks ? "Re-run detection" : "Detect landmarks"}
        </Button>
        <p className="text-xs leading-snug text-faint">
          MediaPipe Face Landmarker runs locally in your browser. The model file is fetched once and cached; images are
          never uploaded.
        </p>
        {hasLandmarks && (
          <p className="text-xs leading-snug text-faint">
            Re-running replaces only the detector&apos;s own points. Points you placed, corrected or defined stay where
            they are; remove one first if the detector should place it again. Undo restores the previous set.
          </p>
        )}
        {detectionInfo && (
          <p
            className="numeric break-all text-2xs text-faint"
            data-testid="detection-info"
            data-delegate={detection?.delegate ?? ""}
            data-requested-delegate={detection?.requestedDelegate ?? ""}
          >
            {detectionInfo}
          </p>
        )}
        {detectError && (
          <Callout
            tone={detectKind === "no-face" ? "neutral" : "warn"}
            title={
              detectKind === "no-face"
                ? "No face detected"
                : detectKind === "unavailable"
                  ? "Detection is not available"
                  : "Automatic detection failed"
            }
          >
            <span className="text-xs leading-relaxed">{detectError}</span>
            {detectHint && <p className="mt-1 text-xs leading-relaxed text-muted">{detectHint}</p>}
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              {detectReport && <CopyButton value={detectReport} label="Copy diagnostics" size="sm" />}
              <span className="text-xs leading-relaxed text-faint">
                Or use <strong className="text-ink">Place missing</strong>: FaceLab walks through the core landmarks one
                at a time. Everything except detection works without a model.
              </span>
            </div>
          </Callout>
        )}
      </div>

      {/* Progressive disclosure: diagnostics are a support tool, not part of the normal workflow. */}
      <details className="group border-b border-line">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 px-2.5 py-2 text-xs text-muted transition-colors hover:text-ink [&::-webkit-details-marker]:hidden">
          <ChevronRight className="h-3 w-3 transition-transform group-open:rotate-90" />
          <span className="micro-label">Detector diagnostics</span>
          {selfTest && (
            <span className={cn("ml-auto text-2xs", selfTest.ok ? "text-good" : "text-warn")}>
              {selfTest.ok ? "pipeline verified" : "needs attention"}
            </span>
          )}
        </summary>
        <div className="space-y-2 px-2.5 pb-2.5">
          <p className="text-xs leading-snug text-faint">
            <strong className="text-muted">Check environment</strong> verifies WASM, SIMD, WebGL2 and the model assets.{" "}
            <strong className="text-muted">Test pipeline</strong> runs the real detector on a generated test image — no
            photograph is used — so you can prove detection works in this browser.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="xs"
              variant="ghost"
              onClick={() => void runChecks()}
              loading={diagnosing}
              disabled={diagnosing}
              leadingIcon={!diagnosing ? <Stethoscope className="h-3 w-3" /> : undefined}
            >
              {checks ? "Check again" : "Check environment"}
            </Button>
            <Button
              size="xs"
              variant="ghost"
              onClick={onSelfTest}
              loading={selfTesting}
              disabled={selfTesting}
              leadingIcon={!selfTesting ? <FlaskConical className="h-3 w-3" /> : undefined}
            >
              Test pipeline
            </Button>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                // Drops the cached landmarker and the probe results: the supported way out of a
                // detector that got into a bad state without reloading the page.
                clearDetectionCaches();
                setChecks(null);
                setDiagnosticReport(null);
              }}
              title="Dispose the cached detector and re-probe the model assets"
            >
              Reset detector
            </Button>
          </div>

          {selfTest && (
            <Callout tone={selfTest.ok ? "neutral" : "warn"} title={selfTest.title}>
              <span className="text-xs leading-relaxed">{selfTest.detail}</span>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <span className="numeric text-2xs text-faint">{selfTest.durationMs} ms</span>
                <CopyButton value={selfTest.report} label="Copy report" size="xs" />
              </div>
            </Callout>
          )}

          {checks && (
            <>
              <div className="space-y-1">
                {checks.map((check) => (
                  <div key={check.id} className="flex items-start gap-1.5 text-xs leading-snug">
                    <span className="mt-1">
                      <StatusDot tone={checkTone(check.status)} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="text-ink">{check.label}</span>
                      <span className="block break-all text-faint">{check.detail}</span>
                    </span>
                  </div>
                ))}
              </div>
              {diagnosticReport && (
                <CopyButton value={diagnosticReport} label="Copy environment report" size="xs" className="w-full" />
              )}
            </>
          )}
        </div>
      </details>

      <div className="space-y-2 border-b border-line p-2.5">
        <div className="flex items-center justify-between">
          <span className="micro-label">Image quality</span>
          {report && (
            <Badge tone={report.overall >= 70 ? "good" : report.overall >= 45 ? "warn" : "bad"}>
              {report.overall}/100
            </Badge>
          )}
        </div>
        {report ? (
          <>
            <ComponentRow label="Sharpness" value={report.sharpness} />
            <ComponentRow label="Exposure" value={report.exposure} />
            <ComponentRow label="Contrast" value={report.contrast} />
            <ComponentRow label="Resolution" value={report.resolution} />
            <ComponentRow label="Landmarks" value={(report.raw.landmarkCoverage ?? 0) * 100} suffix="%" />
            <div className="mt-1 grid grid-cols-2 gap-1.5 text-xs">
              <div className="rounded border border-line bg-canvas/40 px-1.5 py-1">
                <div className="text-faint">yaw</div>
                <div className="numeric text-ink">
                  {report.raw.yaw === null ? "—" : `${report.raw.yaw.toFixed(0)}°`}
                </div>
              </div>
              <div className="rounded border border-line bg-canvas/40 px-1.5 py-1">
                <div className="text-faint">roll</div>
                <div className="numeric text-ink">
                  {report.raw.roll === null ? "—" : `${report.raw.roll.toFixed(0)}°`}
                </div>
              </div>
            </div>
            <div className="text-2xs text-faint">
              Fit: front {report.suitability.front} · three-quarter {report.suitability.threeQuarter} · side{" "}
              {report.suitability.side}
            </div>
          </>
        ) : (
          <p className="text-xs text-faint">No quality report yet for this image.</p>
        )}
        <Button
          size="xs"
          variant="ghost"
          onClick={onRecompute}
          loading={recomputing}
          leadingIcon={!recomputing ? <RefreshCw className="h-3 w-3" /> : undefined}
        >
          Re-analyse image
        </Button>
      </div>

      <div className="space-y-1.5 p-2.5">
        <div className="micro-label">Findings</div>
        {report?.issues.length ? (
          report.issues.map((issue) => (
            <div key={issue.id} className="flex items-start gap-1.5 text-xs leading-snug">
              <span className="mt-0.5">{severityIcon(issue.severity)}</span>
              <span>
                <span className={cn("text-ink", issue.severity === "info" && "text-muted")}>{issue.message}</span>
                {issue.hint && <span className="mt-0.5 block text-2xs text-faint">{issue.hint}</span>}
              </span>
            </div>
          ))
        ) : (
          <div className="flex items-center gap-1.5 text-xs text-muted">
            <Check className="h-3 w-3 text-good" /> No issues detected.
          </div>
        )}
      </div>

      <div className="border-t border-line p-2.5">
        <div className="micro-label mb-1">Limits of the check</div>
        <p className="text-2xs leading-relaxed text-faint">
          Focal length, camera distance and lens distortion cannot be measured from one frame. Centre-field proportions
          stay usable, but close-up selfies inflate the nose and compress the face. Always prefer the 1× rear camera at
          a distance.
        </p>
      </div>
    </div>
  );
};

export const DetectionSpinner = () => <Loader2 className="h-3.5 w-3.5 animate-spin" />;
