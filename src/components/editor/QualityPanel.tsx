"use client";

import * as React from "react";
import { AlertTriangle, Check, Info, Loader2, RefreshCw, ScanFace } from "lucide-react";
import type { ImageQualityReport } from "@/domain/analysis/types";
import { cn } from "@/lib/utils";
import { Badge, ConfidenceBar, StatusDot } from "@/components/ui/Indicators";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Surfaces";

const severityIcon = (severity: "info" | "warn" | "error") =>
  severity === "error" ? <AlertTriangle className="h-3 w-3 text-bad" /> : severity === "warn" ? <AlertTriangle className="h-3 w-3 text-warn" /> : <Info className="h-3 w-3 text-faint" />;

const ComponentRow = ({ label, value, suffix }: { label: string; value: number; suffix?: string }) => (
  <div className="flex items-center gap-2">
    <span className="w-24 shrink-0 text-[10.5px] text-muted">{label}</span>
    <div className="h-1 flex-1 overflow-hidden rounded-full bg-line">
      <div
        className={cn("h-full rounded-full", value >= 70 ? "bg-good" : value >= 45 ? "bg-warn" : "bg-bad")}
        style={{ width: `${Math.max(2, Math.min(100, value))}%` }}
      />
    </div>
    <span className="numeric w-10 shrink-0 text-right text-[10px] text-faint">
      {Math.round(value)}
      {suffix}
    </span>
  </div>
);

export const QualityPanel = ({
  report,
  onRecompute,
  recomputing,
  onDetect,
  detecting,
  detectError,
  modelInfo,
  hasLandmarks,
}: {
  report?: ImageQualityReport;
  onRecompute: () => void;
  recomputing: boolean;
  onDetect: () => void;
  detecting: boolean;
  detectError: string | null;
  modelInfo: string | null;
  hasLandmarks: boolean;
}) => (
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
        leadingIcon={!detecting ? <ScanFace className="h-3.5 w-3.5" /> : undefined}
      >
        {hasLandmarks ? "Re-run detection" : "Detect landmarks"}
      </Button>
      <p className="text-[10px] leading-snug text-faint">
        MediaPipe Face Landmarker runs locally in your browser. The model file is fetched once and cached; images are
        never uploaded.
      </p>
      {modelInfo && <p className="numeric break-all text-[9px] text-faint">model: {modelInfo}</p>}
      {detectError && (
        <Callout tone="warn" title="Automatic detection unavailable">
          <span className="text-[10.5px] leading-relaxed">{detectError}</span>
          <div className="mt-1.5 text-[10.5px] leading-relaxed text-faint">
            Use the <strong className="text-ink">Place missing</strong> tool: FaceLab walks you through the core landmarks
            one at a time and names each point as you click. Everything except detection works without a model.
          </div>
        </Callout>
      )}
    </div>

    <div className="space-y-2 border-b border-line p-2.5">
      <div className="flex items-center justify-between">
        <span className="micro-label">Image quality</span>
        {report && (
          <Badge tone={report.overall >= 70 ? "good" : report.overall >= 45 ? "warn" : "bad"}>{report.overall}/100</Badge>
        )}
      </div>
      {report ? (
        <>
          <ComponentRow label="Sharpness" value={report.sharpness} />
          <ComponentRow label="Exposure" value={report.exposure} />
          <ComponentRow label="Contrast" value={report.contrast} />
          <ComponentRow label="Resolution" value={report.resolution} />
          <ComponentRow label="Landmarks" value={(report.raw.landmarkCoverage ?? 0) * 100} suffix="%" />
          <div className="mt-1 grid grid-cols-2 gap-1.5 text-[10px]">
            <div className="rounded border border-line bg-canvas/40 px-1.5 py-1">
              <div className="text-faint">yaw</div>
              <div className="numeric text-ink">{report.raw.yaw === null ? "—" : `${report.raw.yaw.toFixed(0)}°`}</div>
            </div>
            <div className="rounded border border-line bg-canvas/40 px-1.5 py-1">
              <div className="text-faint">roll</div>
              <div className="numeric text-ink">{report.raw.roll === null ? "—" : `${report.raw.roll.toFixed(0)}°`}</div>
            </div>
          </div>
          <div className="text-[9.5px] text-faint">
            Fit: front {report.suitability.front} · three-quarter {report.suitability.threeQuarter} · side {report.suitability.side}
          </div>
        </>
      ) : (
        <p className="text-[10.5px] text-faint">No quality report yet for this image.</p>
      )}
      <Button size="xs" variant="ghost" onClick={onRecompute} loading={recomputing} leadingIcon={!recomputing ? <RefreshCw className="h-3 w-3" /> : undefined}>
        Re-analyse image
      </Button>
    </div>

    <div className="space-y-1.5 p-2.5">
      <div className="micro-label">Findings</div>
      {report?.issues.length ? (
        report.issues.map((issue) => (
          <div key={issue.id} className="flex items-start gap-1.5 text-[10.5px] leading-snug">
            <span className="mt-0.5">{severityIcon(issue.severity)}</span>
            <span>
              <span className={cn("text-ink", issue.severity === "info" && "text-muted")}>{issue.message}</span>
              {issue.hint && <span className="mt-0.5 block text-[9.5px] text-faint">{issue.hint}</span>}
            </span>
          </div>
        ))
      ) : (
        <div className="flex items-center gap-1.5 text-[10.5px] text-muted">
          <Check className="h-3 w-3 text-good" /> No issues detected.
        </div>
      )}
    </div>

    <div className="border-t border-line p-2.5">
      <div className="micro-label mb-1">Limits of the check</div>
      <p className="text-[9.5px] leading-relaxed text-faint">
        Focal length, camera distance and lens distortion cannot be measured from one frame. Centre-field proportions
        stay usable, but close-up selfies inflate the nose and compress the face. Always prefer the 1× rear camera at a
        distance.
      </p>
    </div>
  </div>
);

export const DetectionSpinner = () => <Loader2 className="h-3.5 w-3.5 animate-spin" />;
