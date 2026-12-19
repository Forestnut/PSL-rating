import * as React from "react";
import { AlertTriangle, Eye, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/Indicators";
import { Panel, PanelHeader } from "@/components/ui/Surfaces";
import { extractVisualCuesFromImage } from "@/lib/visualCues";
import {
  VISUAL_CUES_DISCLAIMER,
  type Sex,
  type VisualCueReport,
  type VisualCueValue,
} from "@facelab/domain/analysis/visualCues";
import type { LandmarkSet } from "@facelab/domain/landmarks/types";

export interface VisualCuesCardProps {
  imageUrl?: string | null;
  landmarkSet?: LandmarkSet;
  targetSex?: "male" | "female" | null;
  /** Optional precomputed report (useful for SSR and tests). */
  initialReport?: VisualCueReport | null;
}

const CUE_ROWS: readonly {
  key: keyof Pick<
    VisualCueReport,
    "skinUniformity" | "skinClarity" | "underEyeContrast" | "facialContrast" | "hairContrast"
  >;
  label: string;
}[] = [
  { key: "skinUniformity", label: "Skin tone uniformity" },
  { key: "skinClarity", label: "Cheek texture smoothness" },
  { key: "underEyeContrast", label: "Under-eye lightness match" },
  { key: "facialContrast", label: "Facial feature contrast" },
  { key: "hairContrast", label: "Hair-to-skin contrast" },
];

const formatCueScore = (cue: VisualCueValue): string =>
  cue.value === null ? "Insufficient ROI" : `${Math.round(cue.value)} / 100`;

export function VisualCuesCard({ imageUrl, landmarkSet, targetSex, initialReport = null }: VisualCuesCardProps) {
  const [report, setReport] = React.useState<VisualCueReport | null>(initialReport);

  React.useEffect(() => {
    if (initialReport) {
      setReport(initialReport);
      return;
    }
    if (typeof window === "undefined" || typeof createImageBitmap === "undefined") return;
    if (!imageUrl || !landmarkSet || landmarkSet.view === "side" || Object.keys(landmarkSet.points).length < 6) {
      setReport(null);
      return;
    }

    let cancelled = false;
    const run = async () => {
      let bitmap: ImageBitmap | null = null;
      try {
        const res = await fetch(imageUrl);
        if (!res.ok) return;
        const blob = await res.blob();
        bitmap = await createImageBitmap(blob);
        if (cancelled) return;
        const sex: Sex = targetSex === "male" || targetSex === "female" ? targetSex : "unknown";
        const computed = extractVisualCuesFromImage(bitmap, landmarkSet, sex);
        if (!cancelled) setReport(computed);
      } catch {
        if (!cancelled) setReport(null);
      } finally {
        bitmap?.close?.();
      }
    };
    void run();

    return () => {
      cancelled = true;
    };
  }, [imageUrl, landmarkSet, targetSex, initialReport]);

  if (!report) return null;

  const hasAnyCue = hasAnyCueData(report) || report.undertone.label !== "unknown";
  if (!hasAnyCue) return null;

  return (
    <div data-testid="visual-cues-card">
      <Panel>
        <PanelHeader
          title="Local visual cues (CIE L*a*b*)"
          subtitle="Lighting-sensitive pixel heuristics computed strictly on your device."
          action={
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone="neutral">Heuristic</Badge>
              <Badge tone="warn">Lighting-sensitive</Badge>
            </div>
          }
          dense
        />
        <div className="space-y-3 p-4">
          {report.lighting.warning !== "none" && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-warn/40 bg-warn/[0.08] px-3 py-2 text-xs leading-relaxed text-ink"
              data-testid="visual-cues-lighting-warning"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" />
              <span>
                {report.lighting.warning === "strong-asymmetry"
                  ? "Strong left/right cheek lighting asymmetry detected — visual cue confidence is heavily reduced. Use soft, even front light for cleaner readings."
                  : "Mild left/right lighting imbalance detected — visual cues may shift with ambient lighting."}
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {CUE_ROWS.map(({ key, label }) => {
              const cue = report[key];
              return (
                <div key={key} className="rounded-xl border border-line bg-raised/50 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-ink">{label}</span>
                    <span className="numeric text-xs font-semibold text-ink">{formatCueScore(cue)}</span>
                  </div>
                  {cue.value !== null && (
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-canvas">
                      <div
                        className="h-full rounded-full bg-accent"
                        style={{ width: `${Math.max(0, Math.min(100, cue.value))}%` }}
                      />
                    </div>
                  )}
                  <p className="mt-1.5 text-xs leading-snug text-muted">{cue.note}</p>
                </div>
              );
            })}

            <div className="rounded-xl border border-line bg-raised/50 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1 text-xs font-medium text-ink">
                  <Sparkles className="h-3.5 w-3.5 text-accent" />
                  Undertone estimate
                </span>
                <Badge tone="neutral">{report.undertone.label}</Badge>
              </div>
              <p className="mt-1.5 text-xs leading-snug text-muted">{report.undertone.note}</p>
            </div>
          </div>

          <p
            className="flex items-start gap-1.5 text-xs leading-relaxed text-muted"
            data-testid="visual-cues-disclaimer"
          >
            <Eye className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" />
            <span>{report.disclaimer || VISUAL_CUES_DISCLAIMER}</span>
          </p>
        </div>
      </Panel>
    </div>
  );
}

const hasAnyCueData = (report: VisualCueReport): boolean => CUE_ROWS.some(({ key }) => report[key].value !== null);
