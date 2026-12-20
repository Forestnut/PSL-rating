import * as React from "react";
import { AlertTriangle, ChevronDown, Eye, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/Indicators";
import { Panel, PanelHeader } from "@/components/ui/Surfaces";
import { pickLocale, useLocale } from "@/lib/i18n";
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
  label: { en: string; pl: string };
}[] = [
  { key: "skinUniformity", label: { en: "Skin tone uniformity", pl: "Jednolitość kolorytu skóry" } },
  { key: "skinClarity", label: { en: "Cheek texture smoothness", pl: "Gładkość tekstury policzków" } },
  { key: "underEyeContrast", label: { en: "Under-eye lightness match", pl: "Dopasowanie jasności pod oczami" } },
  { key: "facialContrast", label: { en: "Facial feature contrast", pl: "Kontrast rysów twarzy" } },
  { key: "hairContrast", label: { en: "Hair-to-skin contrast", pl: "Kontrast włosów do skóry" } },
];

export function VisualCuesCard({ imageUrl, landmarkSet, targetSex, initialReport = null }: VisualCuesCardProps) {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });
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

  const formatCueScore = (cue: VisualCueValue): string =>
    cue.value === null ? L("Insufficient ROI", "Za mało danych") : `${Math.round(cue.value)} / 100`;

  return (
    <div data-testid="visual-cues-card">
      <Panel>
        <PanelHeader
          title={L("Visual cues (Skin & contrast)", "Wskaźniki wizualne (skóra i kontrast)")}
          subtitle={L(
            "Computed strictly on your device. Results depend on lighting.",
            "Obliczane wyłącznie na tym urządzeniu. Wynik zależy od oświetlenia.",
          )}
          action={
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone="neutral">{L("Heuristic", "Heurystyka")}</Badge>
              <Badge tone="warn">{L("Lighting-sensitive", "Wrażliwe na światło")}</Badge>
            </div>
          }
          dense
        />
        <div className="space-y-3 p-4">
          {report.lighting.warning !== "none" && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-xl border border-warn/40 bg-warn/[0.08] px-3 py-2 text-xs leading-relaxed text-ink"
              data-testid="visual-cues-lighting-warning"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" />
              <span>
                {report.lighting.warning === "strong-asymmetry"
                  ? L(
                      "Strong left/right cheek lighting asymmetry detected — visual cue confidence is heavily reduced. Use soft, even front light for cleaner readings.",
                      "Wykryto silną asymetrię oświetlenia policzków — pewność wskaźników jest mocno obniżona. Użyj miękkiego, równego światła z przodu.",
                    )
                  : L(
                      "Mild left/right lighting imbalance detected — visual cues may shift with ambient lighting.",
                      "Wykryto lekką różnicę oświetlenia lewej i prawej strony — odczyty mogą się nieznacznie różnić.",
                    )}
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {CUE_ROWS.map(({ key, label }) => {
              const cue = report[key];
              return (
                <div key={key} className="rounded-xl border border-line/80 bg-raised/50 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-ink">{pickLocale(locale, label)}</span>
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

            <div className="rounded-xl border border-line/80 bg-raised/50 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1 text-xs font-medium text-ink">
                  <Sparkles className="h-3.5 w-3.5 text-accent" />
                  {L("Undertone estimate", "Szacowany podton")}
                </span>
                <Badge tone="neutral">{report.undertone.label}</Badge>
              </div>
              <p className="mt-1.5 text-xs leading-snug text-muted">{report.undertone.note}</p>
            </div>
          </div>

          <details className="group rounded-lg border border-line/70 bg-canvas/50 px-3 py-2">
            <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-medium text-muted hover:text-ink">
              <span className="inline-flex items-center gap-1.5">
                <Eye className="h-3.5 w-3.5 text-muted" />
                {L("About visual estimates", "O szacunkach wizualnych")}
              </span>
              <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <p className="mt-2 text-xs leading-relaxed text-muted" data-testid="visual-cues-disclaimer">
              {report.disclaimer || VISUAL_CUES_DISCLAIMER}
            </p>
          </details>
        </div>
      </Panel>
    </div>
  );
}

const hasAnyCueData = (report: VisualCueReport): boolean => CUE_ROWS.some(({ key }) => report[key].value !== null);
