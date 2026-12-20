import * as React from "react";
import { Link, useLocation } from "react-router";
import { AlertTriangle, CheckCircle2, Download, GitCompareArrows, Info, ShieldCheck, XCircle } from "lucide-react";
import { useAnalysisLibrary, useAnalysisStore } from "@/store/analysis";
import { computeAnalysis } from "@facelab/domain/analysis/compute";
import {
  comparePhotoConsistency,
  type ConsistencyCheck,
  type ConsistencyGrade,
  type ConsistencyStatus,
  type PhotoConsistencyReport,
} from "@facelab/domain/analysis/consistency";
import { METRIC_BY_ID } from "@facelab/domain/metrics/registry";
import type { MetricResult } from "@facelab/domain/metrics/types";
import { ENGINE_VERSION, type Analysis, type AnalysisSnapshot } from "@facelab/domain/analysis/types";
import { describeCoverage } from "@facelab/domain/scoring/describe";
import { formatRelative, cn } from "@/lib/utils";
import { pickLocale, useLocale, useLocaleStore, type Locale } from "@/lib/i18n";
import { downloadBlob, downloadText, slugify } from "@/lib/export";
import { escapeXml } from "@/lib/shareCard";
import { Button } from "@/components/ui/Button";
import { Badge, Delta, EvidenceBadge, ScorePill, type Tone } from "@/components/ui/Indicators";
import { EmptyState, Panel, PanelHeader, Skeleton } from "@/components/ui/Surfaces";
import { Dumbbell, MiniBars, ScoreDial } from "@/components/ui/DataViz";
import { Select } from "@/components/ui/Controls";
import { Glass } from "@/components/ui/Glass";
import { toast } from "@/store/ui";

interface Selection {
  analysisId: string;
  snapshotId: string | null;
}

interface Loaded {
  name: string;
  subtitle: string;
  results: MetricResult[];
  scores: {
    raw: number | null;
    display: number | null;
    tier: string;
    scaleLabel: string;
    scaleDecimals: number;
    scaleSuffix?: string;
    coverage: number;
    /** The score rests on only part of the model. */
    partial: boolean;
    /** Inputs scored, of those asked for. Absent from snapshots made before engine 0.6.0. */
    basis?: { scored: number; asked: number };
    /** Engine that produced the figures; coverage is comparable only between equal versions. */
    engineVersion: string;
    pillars: { id: string; label: string; score: number | null }[];
    profileName: string;
    profileVersion: number;
  };
  images: { role: string; blobId: string; width: number; height: number }[];
  analysis: Analysis;
  snapshot: AnalysisSnapshot | null;
  measurementCount: number;
}

const canonical = (results: readonly MetricResult[]): MetricResult[] => {
  const seen = new Set<string>();
  const out: MetricResult[] = [];
  for (const result of results) {
    if (seen.has(result.metricId)) continue;
    seen.add(result.metricId);
    out.push(result);
  }
  return out;
};

const load = (analysis: Analysis, snapshotId: string | null): Loaded => {
  if (!snapshotId) {
    const computation = computeAnalysis(analysis);
    return {
      name: analysis.name,
      subtitle: `current state · ${formatRelative(analysis.updatedAt)}`,
      results: computation.scoringResults,
      scores: {
        raw: computation.scores.raw,
        display: computation.scores.display,
        tier: computation.scores.tier,
        scaleLabel: computation.scores.scale.label,
        scaleDecimals: computation.scores.scale.decimals,
        scaleSuffix: computation.scores.scale.suffix,
        coverage: computation.scores.coverage,
        partial: describeCoverage(computation.scores).partial,
        basis: computation.scores.basis,
        engineVersion: ENGINE_VERSION,
        pillars: computation.scores.pillars.map((pillar) => ({
          id: pillar.id,
          label: pillar.label,
          score: pillar.score,
        })),
        profileName: computation.scores.profileName,
        profileVersion: computation.scores.profileVersion,
      },
      images: analysis.images.map((image) => ({
        role: image.role,
        blobId: image.blobId,
        width: image.width,
        height: image.height,
      })),
      analysis,
      snapshot: null,
      measurementCount: computation.measurements.length,
    };
  }
  const snapshot = analysis.snapshots.find((item) => item.id === snapshotId);
  if (!snapshot) return load(analysis, null);
  return {
    name: analysis.name,
    subtitle: `snapshot · ${formatRelative(snapshot.createdAt)}`,
    results: canonical([...snapshot.results.front, ...snapshot.results.threeQuarter, ...snapshot.results.side]),
    scores: {
      raw: snapshot.scores.raw,
      display: snapshot.scores.display,
      tier: snapshot.scores.tier,
      scaleLabel: snapshot.scores.scale.label,
      scaleDecimals: snapshot.scores.scale.decimals,
      scaleSuffix: snapshot.scores.scale.suffix,
      coverage: snapshot.scores.coverage,
      partial: describeCoverage(snapshot.scores).partial,
      basis: snapshot.scores.basis,
      engineVersion: snapshot.engineVersion,
      pillars: snapshot.scores.pillars.map((pillar) => ({ id: pillar.id, label: pillar.label, score: pillar.score })),
      profileName: snapshot.profile.name,
      profileVersion: snapshot.profile.version,
    },
    images: analysis.images.map((image) => ({
      role: image.role,
      blobId: image.blobId,
      width: image.width,
      height: image.height,
    })),
    analysis,
    snapshot,
    measurementCount: 0,
  };
};

const defaultSelections = (
  library: Analysis[],
  search = typeof window !== "undefined" ? window.location.search : "",
): { left: Selection | null; right: Selection | null } => {
  if (library.length === 0) return { left: null, right: null };
  const params = new URLSearchParams(search);
  const base = params.get("base");
  const snapshot = params.get("snapshot");
  const leftAnalysis = library.find((item) => item.id === base) ?? library[0];
  const rightAnalysis = library.find((item) => item.id !== leftAnalysis.id) ?? library[0];
  return {
    left: {
      analysisId: leftAnalysis.id,
      snapshotId: snapshot && leftAnalysis.snapshots.some((s) => s.id === snapshot) ? snapshot : null,
    },
    right: {
      analysisId: rightAnalysis.id,
      snapshotId: null,
    },
  };
};

const consistencyGradeTone = (grade: ConsistencyGrade): Tone =>
  grade === "high" ? "good" : grade === "moderate" ? "warn" : "bad";

const consistencyGradeLabel = (grade: ConsistencyGrade, locale: Locale): string =>
  grade === "high"
    ? pickLocale(locale, { en: "High", pl: "Wysoka" })
    : grade === "moderate"
      ? pickLocale(locale, { en: "Moderate", pl: "Umiarkowana" })
      : pickLocale(locale, { en: "Low", pl: "Niska" });

const statusTone = (status: ConsistencyStatus): Tone =>
  status === "pass" ? "good" : status === "warn" ? "warn" : status === "fail" ? "bad" : "neutral";

const statusLabel = (status: ConsistencyStatus, locale: Locale): string => {
  if (status === "pass") return pickLocale(locale, { en: "Pass", pl: "OK" });
  if (status === "warn") return pickLocale(locale, { en: "Warn", pl: "Uwaga" });
  if (status === "fail") return pickLocale(locale, { en: "Fail", pl: "Niezgodne" });
  return pickLocale(locale, { en: "Missing", pl: "Brak" });
};

const statusIcon = (status: ConsistencyStatus) => {
  if (status === "pass") return <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-good" aria-hidden />;
  if (status === "warn") return <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warn" aria-hidden />;
  if (status === "fail") return <XCircle className="h-3.5 w-3.5 shrink-0 text-bad" aria-hidden />;
  return <Info className="h-3.5 w-3.5 shrink-0 text-faint" aria-hidden />;
};

const clipText = (text: string, max = 24): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

const clamp01 = (value: number): number => Math.max(0, Math.min(100, value));

const checkShortLabel = (id: ConsistencyCheck["id"], locale: Locale): string => {
  if (id === "scale") return pickLocale(locale, { en: "Scale", pl: "Skala" });
  if (id === "roll") return pickLocale(locale, { en: "Roll", pl: "Przechył" });
  if (id === "aspect") return pickLocale(locale, { en: "Aspect", pl: "Kadr" });
  return pickLocale(locale, { en: "Views", pl: "Widoki" });
};

export interface ComparisonCardInput {
  leftName: string;
  rightName: string;
  leftDisplay: string;
  rightDisplay: string;
  leftScale: string;
  rightScale: string;
  leftTier: string;
  rightTier: string;
  leftProfile: string;
  rightProfile: string;
  overallDelta: number | null;
  consistency: PhotoConsistencyReport | null;
  pillars: { id: string; label: string; a: number | null; b: number | null }[];
  locale?: Locale;
}

export const COMPARISON_CARD_SIZE = 1080;

/** Builds a crisp 1080x1080 photo-free SVG summary card comparing two analyses. */
export const buildComparisonCardSvg = (input: ComparisonCardInput): string => {
  const locale = input.locale ?? "en";
  const consistencyReport = input.consistency;
  const gradeColor = consistencyReport
    ? consistencyReport.grade === "high"
      ? "#1f9d6a"
      : consistencyReport.grade === "moderate"
        ? "#d98a1e"
        : "#cc4b4b"
    : "#5b6479";
  const gradeText = consistencyReport
    ? `${consistencyGradeLabel(consistencyReport.grade, locale)} · ${consistencyReport.score}/100`
    : pickLocale(locale, { en: "Snapshots", pl: "Snapshoty" });
  const deltaStr =
    input.overallDelta === null ? "—" : `${input.overallDelta > 0 ? "+" : ""}${input.overallDelta.toFixed(1)}`;
  const deltaColor =
    input.overallDelta === null
      ? "#5b6479"
      : input.overallDelta > 0
        ? "#1f9d6a"
        : input.overallDelta < 0
          ? "#cc4b4b"
          : "#5b6479";

  const topPillars = input.pillars
    .filter((row) => row.a !== null || row.b !== null)
    .sort((rowA, rowB) => {
      const bothA = rowA.a !== null && rowA.b !== null ? 1 : 0;
      const bothB = rowB.a !== null && rowB.b !== null ? 1 : 0;
      if (bothA !== bothB) return bothB - bothA;
      const diffA = rowA.a !== null && rowA.b !== null ? Math.abs(rowA.b - rowA.a) : 0;
      const diffB = rowB.a !== null && rowB.b !== null ? Math.abs(rowB.b - rowB.a) : 0;
      return diffB - diffA;
    })
    .slice(0, 4);

  const consistencyBodySvg = consistencyReport
    ? consistencyReport.checks
        .slice(0, 4)
        .map((check, idx) => {
          const x = 114 + idx * 214;
          const dotColor =
            check.status === "pass"
              ? "#1f9d6a"
              : check.status === "warn"
                ? "#d98a1e"
                : check.status === "fail"
                  ? "#cc4b4b"
                  : "#6b7280";
          return `<rect x="${x}" y="468" width="200" height="46" rx="12" fill="#ffffff" fill-opacity="0.86" stroke="#1c22331a"/>
<circle cx="${x + 18}" cy="491" r="5" fill="${dotColor}"/>
<text x="${x + 32}" y="497" font-size="18" font-weight="500" fill="#475069">${escapeXml(checkShortLabel(check.id, locale))}</text>
<text x="${x + 186}" y="497" font-size="19" font-weight="700" text-anchor="end" fill="#1c2233">${escapeXml(check.deltaText)}</text>`;
        })
        .join("\n")
    : `<text x="114" y="492" font-size="20" fill="#5b6479">${escapeXml(
        pickLocale(locale, {
          en: "Snapshots store frozen scores without separate landmark geometry.",
          pl: "Migawki zapisują wyniki bez osobnej zamrożonej geometrii punktów.",
        }),
      )}</text>`;

  const pillarRowsSvg =
    topPillars.length > 0
      ? topPillars
          .map((row, idx) => {
            const y = 636 + idx * 80;
            const leftVal = row.a;
            const rightVal = row.b;
            const diff = leftVal !== null && rightVal !== null ? rightVal - leftVal : null;
            const diffLabel = diff === null ? "—" : `${diff > 0 ? "+" : ""}${diff.toFixed(1)}`;
            const diffColor = diff === null ? "#5b6479" : diff > 0 ? "#1f9d6a" : diff < 0 ? "#cc4b4b" : "#5b6479";
            const rightPct = rightVal === null ? 0 : clamp01(rightVal);
            const barFill = diff !== null && diff < 0 ? "#d98a1e" : "#3b6fe0";
            const scoresLabel = `${leftVal === null ? "—" : Math.round(leftVal)} → ${rightVal === null ? "—" : Math.round(rightVal)}`;
            const leftDot =
              leftVal === null
                ? ""
                : `<circle cx="${(114 + (852 * clamp01(leftVal)) / 100).toFixed(1)}" cy="${y + 24}" r="7" fill="#ffffff" stroke="#5b6479" stroke-width="3"/>`;
            return `<text x="114" y="${y}" font-size="25" font-weight="600" fill="#1c2233">${escapeXml(clipText(row.label, 30))}</text>
<text x="860" y="${y}" font-size="23" font-weight="500" text-anchor="end" fill="#5b6479">${escapeXml(scoresLabel)}</text>
<text x="966" y="${y}" font-size="24" font-weight="700" text-anchor="end" fill="${diffColor}">${escapeXml(diffLabel)}</text>
<rect x="114" y="${y + 18}" width="852" height="12" rx="6" fill="#1c223314"/>
<rect x="114" y="${y + 18}" width="${((852 * rightPct) / 100).toFixed(1)}" height="12" rx="6" fill="${barFill}"/>
${leftDot}`;
          })
          .join("\n")
      : `<text x="540" y="720" font-size="26" text-anchor="middle" fill="#5b6479">${escapeXml(
          pickLocale(locale, {
            en: "No scored pillars available for comparison yet.",
            pl: "Brak ocenionych filarów do porównania.",
          }),
        )}</text>`;

  const heading = pickLocale(locale, { en: "BEFORE / AFTER COMPARISON", pl: "PORÓWNANIE PRZED / PO" });
  const leftEyebrow = pickLocale(locale, { en: "LEFT", pl: "LEWA" });
  const rightEyebrow = pickLocale(locale, { en: "RIGHT", pl: "PRAWA" });
  const deltaEyebrow = pickLocale(locale, { en: "DELTA", pl: "ZMIANA" });
  const deltaUnit = pickLocale(locale, { en: "pts", pl: "pkt" });
  const consistencyTitle = pickLocale(locale, { en: "Photo consistency", pl: "Spójność zdjęć" });
  const pillarsHeading = pickLocale(locale, { en: "TOP CHANGED PILLARS", pl: "NAJWIĘKSZE ZMIANY FILARÓW" });
  const footerNote = pickLocale(locale, {
    en: "Geometry & scores only — zero photos exported · FaceLab",
    pl: "Wyłącznie geometria i wyniki — bez zdjęć · FaceLab",
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${COMPARISON_CARD_SIZE}" height="${COMPARISON_CARD_SIZE}" viewBox="0 0 ${COMPARISON_CARD_SIZE} ${COMPARISON_CARD_SIZE}" font-family="Inter, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif">
<defs>
<linearGradient id="cmp-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#c9dcff"/><stop offset="0.55" stop-color="#f5f3fc"/><stop offset="1" stop-color="#e5d7ff"/></linearGradient>
<linearGradient id="cmp-glass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff" stop-opacity="0.92"/><stop offset="1" stop-color="#ffffff" stop-opacity="0.72"/></linearGradient>
</defs>
<rect width="${COMPARISON_CARD_SIZE}" height="${COMPARISON_CARD_SIZE}" fill="url(#cmp-bg)"/>
<rect x="48" y="48" width="984" height="984" rx="44" fill="url(#cmp-glass)" stroke="#ffffff" stroke-opacity="0.9" stroke-width="2"/>
<text x="114" y="114" font-size="30" font-weight="700" letter-spacing="6" fill="#1c2233">FACELAB</text>
<text x="966" y="114" font-size="20" font-weight="600" letter-spacing="2" text-anchor="end" fill="#5b6479">${escapeXml(heading)}</text>
<rect x="92" y="148" width="380" height="236" rx="28" fill="#ffffff" fill-opacity="0.82" stroke="#1c223314"/>
<text x="122" y="188" font-size="17" font-weight="700" letter-spacing="2" fill="#5b6479">${escapeXml(leftEyebrow)}</text>
<text x="122" y="224" font-size="24" font-weight="600" fill="#1c2233">${escapeXml(clipText(input.leftName, 26))}</text>
<text x="122" y="308" font-size="68" font-weight="700" fill="#1c2233">${escapeXml(input.leftDisplay)}</text>
<text x="122" y="346" font-size="20" fill="#5b6479">${escapeXml(`${input.leftScale} · ${input.leftTier}`)}</text>
<text x="122" y="370" font-size="16" fill="#6b7280">${escapeXml(clipText(input.leftProfile, 30))}</text>
<rect x="488" y="210" width="104" height="114" rx="22" fill="#ffffff" fill-opacity="0.9" stroke="#1c22331a"/>
<text x="540" y="242" font-size="15" font-weight="700" letter-spacing="2" text-anchor="middle" fill="#5b6479">${escapeXml(deltaEyebrow)}</text>
<text x="540" y="286" font-size="30" font-weight="700" text-anchor="middle" fill="${deltaColor}">${escapeXml(deltaStr)}</text>
<text x="540" y="310" font-size="16" text-anchor="middle" fill="#6b7280">${escapeXml(deltaUnit)}</text>
<rect x="608" y="148" width="380" height="236" rx="28" fill="#ffffff" fill-opacity="0.82" stroke="#1c223314"/>
<text x="638" y="188" font-size="17" font-weight="700" letter-spacing="2" fill="#3b6fe0">${escapeXml(rightEyebrow)}</text>
<text x="638" y="224" font-size="24" font-weight="600" fill="#1c2233">${escapeXml(clipText(input.rightName, 26))}</text>
<text x="638" y="308" font-size="68" font-weight="700" fill="#1c2233">${escapeXml(input.rightDisplay)}</text>
<text x="638" y="346" font-size="20" fill="#5b6479">${escapeXml(`${input.rightScale} · ${input.rightTier}`)}</text>
<text x="638" y="370" font-size="16" fill="#6b7280">${escapeXml(clipText(input.rightProfile, 30))}</text>
<rect x="92" y="408" width="896" height="122" rx="24" fill="#ffffff" fill-opacity="0.72" stroke="#1c223314"/>
<text x="114" y="446" font-size="24" font-weight="700" fill="#1c2233">${escapeXml(consistencyTitle)}</text>
<text x="966" y="446" font-size="24" font-weight="700" text-anchor="end" fill="${gradeColor}">${escapeXml(gradeText)}</text>
${consistencyBodySvg}
<text x="114" y="584" font-size="18" font-weight="700" letter-spacing="2" fill="#5b6479">${escapeXml(pillarsHeading)}</text>
${pillarRowsSvg}
<line x1="114" y1="952" x2="966" y2="952" stroke="#1c22331a"/>
<text x="114" y="990" font-size="19" fill="#5b6479">${escapeXml(footerNote)}</text>
</svg>`;
};

const comparisonCardPng = async (svg: string, size = COMPARISON_CARD_SIZE, scale = 2): Promise<Blob> => {
  if (typeof document === "undefined" || typeof Image === "undefined") {
    throw new Error("PNG export is only available in the browser.");
  }
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const image = new Image();
    image.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("The comparison card could not be drawn."));
      image.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = size * scale;
    canvas.height = size * scale;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas is not available.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The PNG could not be created."))), "image/png"),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
};

const SidePicker = ({
  label,
  value,
  onChange,
  analyses,
}: {
  label: string;
  value: Selection | null;
  onChange: (selection: Selection) => void;
  analyses: Analysis[];
}) => {
  const analysis = analyses.find((item) => item.id === value?.analysisId) ?? analyses[0];
  const snapshots = analysis ? [...analysis.snapshots].sort((a, b) => b.createdAt - a.createdAt) : [];
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="micro-label w-full">{label}</span>
      <Select
        aria-label={`${label}: analysis`}
        value={analysis?.id ?? ""}
        onChange={(event) => onChange({ analysisId: event.target.value, snapshotId: null })}
        className="h-7 w-[160px] text-sm"
      >
        {analyses.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </Select>
      <Select
        aria-label={`${label}: snapshot`}
        value={value?.snapshotId ?? "current"}
        onChange={(event) =>
          onChange({
            analysisId: analysis?.id ?? "",
            snapshotId: event.target.value === "current" ? null : event.target.value,
          })
        }
        className="h-7 w-[150px] text-sm"
      >
        <option value="current">Current state</option>
        {snapshots.map((snapshot) => (
          <option key={snapshot.id} value={snapshot.id}>
            {new Date(snapshot.createdAt).toLocaleDateString()}{" "}
            {new Date(snapshot.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </option>
        ))}
      </Select>
    </div>
  );
};

export default function ComparePage() {
  const library = useAnalysisLibrary();
  const hydrated = useAnalysisStore((s) => s.hydrated);
  const store = useAnalysisStore();
  const locale = useLocale();
  const { search } = useLocation();
  const [left, setLeft] = React.useState<Selection | null>(null);
  const [right, setRight] = React.useState<Selection | null>(null);
  const [query, setQuery] = React.useState("");
  const [onlyChanges, setOnlyChanges] = React.useState(true);
  const [duplicating, setDuplicating] = React.useState(false);
  const [exportingPng, setExportingPng] = React.useState(false);

  React.useEffect(() => {
    useLocaleStore.getState().hydrate();
  }, []);

  const defaults = React.useMemo(() => defaultSelections(library, search), [library, search]);

  React.useEffect(() => {
    if (library.length === 0) return;
    if (!left || !library.some((item) => item.id === left.analysisId)) {
      setLeft(defaults.left);
    }
    if (!right || !library.some((item) => item.id === right.analysisId)) {
      setRight(defaults.right);
    }
  }, [library, left, right, defaults]);

  const activeLeft = left && library.some((item) => item.id === left.analysisId) ? left : defaults.left;
  const activeRight = right && library.some((item) => item.id === right.analysisId) ? right : defaults.right;

  const leftLoaded = React.useMemo(() => {
    if (!activeLeft) return null;
    const analysis = library.find((item) => item.id === activeLeft.analysisId);
    return analysis ? load(analysis, activeLeft.snapshotId) : null;
  }, [activeLeft, library]);

  const rightLoaded = React.useMemo(() => {
    if (!activeRight) return null;
    const analysis = library.find((item) => item.id === activeRight.analysisId);
    return analysis ? load(analysis, activeRight.snapshotId) : null;
  }, [activeRight, library]);

  const diffs = React.useMemo(() => {
    if (!leftLoaded || !rightLoaded) return [];
    const rightMap = new Map(rightLoaded.results.map((result) => [result.metricId, result]));
    const ids = new Set([...leftLoaded.results.map((r) => r.metricId), ...rightMap.keys()]);
    return [...ids]
      .map((metricId) => {
        const a = leftLoaded.results.find((result) => result.metricId === metricId) ?? null;
        const b = rightMap.get(metricId) ?? null;
        const def = METRIC_BY_ID[metricId];
        const valueDelta =
          a?.value !== null && a?.value !== undefined && b?.value !== null && b?.value !== undefined
            ? b.value - a.value
            : null;
        const scoreDelta =
          a?.score !== null && a?.score !== undefined && b?.score !== null && b?.score !== undefined
            ? b.score - a.score
            : null;
        return {
          metricId,
          label: a?.label ?? b?.label ?? def?.label ?? metricId,
          group: a?.group ?? b?.group ?? def?.group ?? "Other",
          unit: a?.unit ?? b?.unit ?? def?.unit ?? "ratio",
          a: a?.formatted ?? "—",
          b: b?.formatted ?? "—",
          aScore: a?.score ?? null,
          bScore: b?.score ?? null,
          valueDelta,
          scoreDelta,
          evidence: a?.reference?.evidence ?? b?.reference?.evidence,
          aProvenance: a?.provenance,
          bProvenance: b?.provenance,
        };
      })
      .filter((row) =>
        onlyChanges
          ? (row.scoreDelta !== null && Math.abs(row.scoreDelta) >= 1) ||
            (row.valueDelta !== null && Math.abs(row.valueDelta) > 1e-9)
          : true,
      )
      .sort((rowA, rowB) => Math.abs(rowB.scoreDelta ?? 0) - Math.abs(rowA.scoreDelta ?? 0));
  }, [leftLoaded, rightLoaded, onlyChanges]);

  const filteredDiffs = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return diffs;
    return diffs.filter((row) => row.label.toLowerCase().includes(q) || row.metricId.toLowerCase().includes(q));
  }, [diffs, query]);

  const overallDelta =
    leftLoaded?.scores.raw !== null &&
    leftLoaded?.scores.raw !== undefined &&
    rightLoaded?.scores.raw !== null &&
    rightLoaded?.scores.raw !== undefined
      ? rightLoaded.scores.raw - leftLoaded.scores.raw
      : null;

  const pillarRows = React.useMemo(
    () =>
      leftLoaded && rightLoaded
        ? leftLoaded.scores.pillars.map((pillar) => {
            const other = rightLoaded.scores.pillars.find((item) => item.id === pillar.id);
            return { id: pillar.id, label: pillar.label, a: pillar.score, b: other?.score ?? null };
          })
        : [],
    [leftLoaded, rightLoaded],
  );

  const consistency = React.useMemo(
    () =>
      leftLoaded && rightLoaded && !leftLoaded.snapshot && !rightLoaded.snapshot
        ? comparePhotoConsistency(leftLoaded.analysis, rightLoaded.analysis)
        : null,
    [leftLoaded, rightLoaded],
  );

  const comparisonSvg = React.useMemo(() => {
    if (!leftLoaded || !rightLoaded) return "";
    return buildComparisonCardSvg({
      leftName: leftLoaded.name,
      rightName: rightLoaded.name,
      leftDisplay:
        leftLoaded.scores.display === null
          ? "—"
          : `${leftLoaded.scores.display.toFixed(leftLoaded.scores.scaleDecimals)}${leftLoaded.scores.scaleSuffix ?? ""}`,
      rightDisplay:
        rightLoaded.scores.display === null
          ? "—"
          : `${rightLoaded.scores.display.toFixed(rightLoaded.scores.scaleDecimals)}${rightLoaded.scores.scaleSuffix ?? ""}`,
      leftScale: leftLoaded.scores.scaleLabel,
      rightScale: rightLoaded.scores.scaleLabel,
      leftTier: leftLoaded.scores.tier,
      rightTier: rightLoaded.scores.tier,
      leftProfile: `${leftLoaded.scores.profileName} v${leftLoaded.scores.profileVersion}`,
      rightProfile: `${rightLoaded.scores.profileName} v${rightLoaded.scores.profileVersion}`,
      overallDelta,
      consistency,
      pillars: pillarRows,
      locale,
    });
  }, [leftLoaded, rightLoaded, consistency, overallDelta, pillarRows, locale]);

  if (!hydrated) {
    return (
      <div className="mx-auto max-w-[1240px] space-y-3 p-6">
        <Skeleton className="h-24" />
        <Skeleton className="h-72" />
      </div>
    );
  }

  if (library.length === 0) {
    return (
      <div className="mx-auto max-w-[1240px] p-6">
        <EmptyState
          icon={<GitCompareArrows className="h-4 w-4" />}
          title="Nothing to compare yet"
          titleAs="h1"
          description="Comparison works over stored analyses and snapshots. Create an analysis, take a snapshot, change something, then compare the two states."
          action={
            <Link to="/new">
              <Button size="sm" variant="primary">
                Create an analysis
              </Button>
            </Link>
          }
        />
      </div>
    );
  }

  const profileMismatch =
    leftLoaded && rightLoaded
      ? leftLoaded.scores.profileName !== rightLoaded.scores.profileName ||
        leftLoaded.scores.profileVersion !== rightLoaded.scores.profileVersion
      : false;

  const exportBaseName =
    leftLoaded && rightLoaded ? `${slugify(leftLoaded.name)}-vs-${slugify(rightLoaded.name)}-card` : "comparison-card";

  const handleExportSvg = () => {
    if (!comparisonSvg) return;
    downloadText(comparisonSvg, `${exportBaseName}.svg`, "image/svg+xml;charset=utf-8");
    toast.success(
      pickLocale(locale, { en: "Comparison SVG downloaded", pl: "Pobrano kartę SVG" }),
      pickLocale(locale, {
        en: "1080×1080 photo-free summary card saved.",
        pl: "Zapisano kartę porównania 1080×1080 bez zdjęć.",
      }),
    );
  };

  const handleExportPng = async () => {
    if (!comparisonSvg) return;
    setExportingPng(true);
    try {
      const blob = await comparisonCardPng(comparisonSvg, COMPARISON_CARD_SIZE, 2);
      downloadBlob(blob, `${exportBaseName}.png`);
      toast.success(
        pickLocale(locale, { en: "Comparison PNG downloaded", pl: "Pobrano kartę PNG" }),
        pickLocale(locale, {
          en: "High-resolution photo-free Before/After card saved.",
          pl: "Zapisano kartę Przed/Po bez zdjęć w wysokiej rozdzielczości.",
        }),
      );
    } catch (error) {
      toast.error(
        pickLocale(locale, { en: "Could not export PNG", pl: "Nie udało się zapisać PNG" }),
        error instanceof Error ? error.message : undefined,
      );
    } finally {
      setExportingPng(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1240px] space-y-5 p-4 pt-8 lg:p-6 lg:pt-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">
            {pickLocale(locale, { en: "Compare", pl: "Porównaj" })}
          </h1>
          <p className="mt-1 max-w-2xl text-[15px] leading-relaxed text-muted">
            {pickLocale(locale, {
              en: "Two states side by side. Snapshots show real change, free of later edits.",
              pl: "Dwa stany obok siebie. Zapisane migawki pokazują realne zmiany bez późniejszych edycji.",
            })}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <SidePicker
            label={pickLocale(locale, { en: "Left", pl: "Lewa" })}
            value={activeLeft}
            onChange={setLeft}
            analyses={library}
          />
          <SidePicker
            label={pickLocale(locale, { en: "Right", pl: "Prawa" })}
            value={activeRight}
            onChange={setRight}
            analyses={library}
          />
        </div>
      </div>

      {profileMismatch && (
        <div className="flex items-start gap-2 rounded-xl border border-warn/30 bg-warn/[0.06] px-4 py-3 text-xs leading-relaxed text-muted">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" />
          <span>
            These two sides were scored with different profiles or profile versions. Score differences therefore mix
            real change with model change. Compare <em>values</em> for geometry, and treat score deltas as conditional
            on the profile shown.
          </span>
        </div>
      )}

      {leftLoaded && rightLoaded && (
        <>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_auto_1fr]">
            {[leftLoaded, rightLoaded].map((side, index) => (
              <React.Fragment key={index}>
                {index === 1 && (
                  <div className="flex flex-row items-center justify-center gap-2 px-2 md:flex-col md:gap-1">
                    <Delta value={overallDelta} suffix="" />
                    <span className="text-xs text-faint">overall change</span>
                  </div>
                )}
                <Glass className="flex min-w-0 items-center gap-4 p-4 sm:p-5">
                  <ScoreDial
                    score={side.scores.raw}
                    display={
                      side.scores.display === null ? "—" : side.scores.display.toFixed(side.scores.scaleDecimals)
                    }
                    label={side.scores.scaleLabel}
                    tier={side.scores.tier}
                    coverage={side.scores.coverage}
                    partial={side.scores.partial}
                    basis={side.scores.basis}
                    size={104}
                  />
                  <div className="min-w-0">
                    <div className="break-words text-md font-medium text-ink">{side.name}</div>
                    <div className="text-xs text-faint">{side.subtitle}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <Badge tone="neutral">
                        {side.scores.profileName} v{side.scores.profileVersion}
                      </Badge>
                      <Badge
                        tone={side.scores.partial ? "warn" : "good"}
                        title={`Model coverage as engine ${side.scores.engineVersion} computed it. Coverage is comparable only between equal engine versions.`}
                      >
                        {side.scores.partial ? "partial · " : ""}
                        {side.scores.basis
                          ? `${side.scores.basis.scored} of ${side.scores.basis.asked} measurements`
                          : `coverage ${Math.round(side.scores.coverage * 100)}%`}{" "}
                        · engine {side.scores.engineVersion}
                      </Badge>
                      <span className="text-2xs text-faint">{side.measurementCount} measurements</span>
                    </div>
                  </div>
                </Glass>
              </React.Fragment>
            ))}
          </div>

          <section data-testid="compare-consistency">
            <Panel as="div" className="min-w-0">
              <PanelHeader
                title={
                  <div className="flex flex-wrap items-center gap-2">
                    <span>{pickLocale(locale, { en: "Photo consistency", pl: "Spójność zdjęć" })}</span>
                    {consistency ? (
                      <>
                        <span
                          className="numeric text-sm font-semibold text-ink"
                          data-testid="compare-consistency-score"
                        >
                          {consistency.score}/100
                        </span>
                        <Badge tone={consistencyGradeTone(consistency.grade)}>
                          {consistencyGradeLabel(consistency.grade, locale)}
                        </Badge>
                      </>
                    ) : (
                      <Badge tone="neutral">{pickLocale(locale, { en: "Snapshots", pl: "Snapshoty" })}</Badge>
                    )}
                  </div>
                }
                subtitle={
                  consistency
                    ? pickLocale(locale, consistency.summary)
                    : pickLocale(locale, {
                        en: "Comparison includes a frozen snapshot.",
                        pl: "Porównanie obejmuje zapisaną migawkę.",
                      })
                }
                action={
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="secondary"
                      data-testid="compare-export-png"
                      loading={exportingPng}
                      leadingIcon={<Download className="h-3.5 w-3.5" />}
                      onClick={() => void handleExportPng()}
                    >
                      {pickLocale(locale, { en: "Download Before/After PNG", pl: "Pobierz kartę PNG" })}
                    </Button>
                    <Button size="xs" variant="secondary" data-testid="compare-export-svg" onClick={handleExportSvg}>
                      SVG
                    </Button>
                  </div>
                }
                dense
              />
              {consistency ? (
                <div className="grid grid-cols-1 gap-2.5 p-3 sm:grid-cols-2 lg:grid-cols-4">
                  {consistency.checks.map((check) => (
                    <div
                      key={check.id}
                      data-consistency-check={check.id}
                      data-consistency-status={check.status}
                      className="flex flex-col justify-between gap-1.5 rounded-lg border border-line bg-raised/50 p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-ink">
                          {statusIcon(check.status)}
                          <span className="truncate">{pickLocale(locale, check.label)}</span>
                        </div>
                        <Badge tone={statusTone(check.status)}>{statusLabel(check.status, locale)}</Badge>
                      </div>
                      <div className="numeric text-lg font-semibold text-ink">{check.deltaText}</div>
                      <p className="text-xs leading-relaxed text-muted">{pickLocale(locale, check.detail)}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <div
                  data-testid="compare-consistency-snapshots-notice"
                  className="flex items-start gap-2.5 p-3 text-xs leading-relaxed text-muted"
                >
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-faint" aria-hidden />
                  <span>
                    {pickLocale(locale, {
                      en: "Snapshots store scores without separate frozen landmark geometry — switch both sides to current analyses to run photo consistency.",
                      pl: "Migawki zapisują wyniki bez osobnej zamrożonej geometrii punktów — przełącz obie strony na bieżące analizy, aby ocenić spójność zdjęć.",
                    })}
                  </span>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2 text-2xs text-faint">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-good" aria-hidden />
                <span>
                  {pickLocale(locale, {
                    en: "Before / After comparison cards export geometry and scores only — zero photos.",
                    pl: "Karty porównania Przed / Po eksportują wyłącznie geometrię i wyniki — bez zdjęć.",
                  })}
                </span>
              </div>
            </Panel>
          </section>

          <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
            <Panel className="min-w-0">
              <PanelHeader title="Categories" subtitle="Left is the hollow marker, right is the filled marker." dense />
              <div className="p-3">
                {pillarRows.length > 0 ? (
                  <Dumbbell rows={pillarRows} />
                ) : (
                  <p className="text-sm text-faint">No category scores.</p>
                )}
              </div>
            </Panel>
            <Panel className="min-w-0">
              <PanelHeader title="Images" subtitle="Drag the handle to wipe between the two." dense />
              {(() => {
                const pick = (side: typeof leftLoaded) =>
                  side?.images.find((item) => item.role === "front") ?? side?.images[0];
                const leftImage = pick(leftLoaded);
                const rightImage = pick(rightLoaded);
                if (leftImage && rightImage) {
                  return (
                    <div className="p-3">
                      <BeforeAfter
                        leftBlobId={leftImage.blobId}
                        rightBlobId={rightImage.blobId}
                        leftLabel={pickLocale(locale, { en: "Before", pl: "Przed" })}
                        rightLabel={pickLocale(locale, { en: "After", pl: "Po" })}
                        delta={overallDelta}
                      />
                    </div>
                  );
                }
                return (
                  <div className="grid grid-cols-2 gap-1.5 p-2">
                    {[leftImage, rightImage].map((image, index) => (
                      <div key={index} className="min-w-0 space-y-0.5">
                        {image ? (
                          <ImageThumb blobId={image.blobId} />
                        ) : (
                          <div className="flex h-28 items-center justify-center rounded border border-dashed border-line text-xs text-faint">
                            no image
                          </div>
                        )}
                        <div className="text-2xs text-faint">
                          {index === 0 ? "left" : "right"} · {image?.role ?? "none"}
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </Panel>
          </div>

          <Panel>
            <PanelHeader
              title={`Metric differences · ${filteredDiffs.length}`}
              subtitle="Value deltas are in the metric's own unit; score deltas are points on the 0–100 internal scale."
              action={
                <div className="flex max-w-full flex-wrap items-center gap-1.5">
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Filter metrics"
                    aria-label="Filter metrics"
                    className="h-7 w-[140px] min-w-0 rounded border border-line bg-canvas px-2 text-sm text-ink outline-none focus:border-accent/50"
                  />
                  <Button
                    size="xs"
                    variant={onlyChanges ? "secondary" : "ghost"}
                    onClick={() => setOnlyChanges((value) => !value)}
                  >
                    {onlyChanges ? "Only changes" : "All metrics"}
                  </Button>
                </div>
              }
              dense
            />
            {/* Below `md`: one block per metric. Eight columns need about 640 px; in a 288 px panel the
                table scrolled sideways with the names and one figure in view, and dropped the evidence. */}
            <ul className="md:hidden" data-testid="compare-blocks">
              {filteredDiffs.map((row) => (
                <li
                  key={row.metricId}
                  className="border-b border-line/50 px-3 py-2 last:border-0"
                  data-compare-block={row.metricId}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm leading-snug text-ink" data-part="name">
                        {row.label}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-2xs text-faint">
                        {row.group}
                        {row.evidence && <EvidenceBadge level={row.evidence} />}
                      </div>
                    </div>
                    <div className="shrink-0 text-right" data-part="score-delta">
                      <Delta value={row.scoreDelta} suffix="" />
                      <div className="text-2xs uppercase tracking-wider text-faint">Δ score</div>
                    </div>
                  </div>
                  <dl className="mt-1.5 grid grid-cols-3 gap-2 text-sm">
                    <div data-part="left">
                      <dt className="text-2xs uppercase tracking-wider text-faint">Left</dt>
                      <dd className="numeric text-muted">{row.a}</dd>
                      <dd className="mt-0.5">
                        <ScorePill score={row.aScore} />
                      </dd>
                    </div>
                    <div data-part="right">
                      <dt className="text-2xs uppercase tracking-wider text-faint">Right</dt>
                      <dd className="numeric text-ink">{row.b}</dd>
                      <dd className="mt-0.5">
                        <ScorePill score={row.bScore} />
                      </dd>
                    </div>
                    <div data-part="value-delta">
                      <dt className="text-2xs uppercase tracking-wider text-faint">Δ value</dt>
                      <dd
                        className={cn(
                          "numeric",
                          (row.valueDelta ?? 0) > 0
                            ? "text-good"
                            : (row.valueDelta ?? 0) < 0
                              ? "text-warn"
                              : "text-faint",
                        )}
                      >
                        {row.valueDelta === null
                          ? "—"
                          : `${row.valueDelta > 0 ? "+" : ""}${row.valueDelta.toFixed(row.unit === "deg" ? 1 : 3)}`}
                      </dd>
                    </div>
                  </dl>
                </li>
              ))}
              {filteredDiffs.length === 0 && (
                <li className="px-3 py-6 text-center text-sm text-faint">
                  {onlyChanges ? "No metric changed between these two states." : "No metrics match the filter."}
                </li>
              )}
            </ul>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-2xs uppercase tracking-wider text-faint">
                    <th className="py-1.5 pl-3 pr-2 font-medium">Metric</th>
                    <th className="px-2 py-1.5 text-right font-medium">Left</th>
                    <th className="px-2 py-1.5 text-right font-medium">Right</th>
                    <th className="px-2 py-1.5 text-right font-medium">Δ value</th>
                    <th className="px-2 py-1.5 text-right font-medium">Left score</th>
                    <th className="px-2 py-1.5 text-right font-medium">Right score</th>
                    <th className="px-2 py-1.5 text-right font-medium">Δ score</th>
                    <th className="hidden px-2 py-1.5 text-right font-medium sm:table-cell">Evidence</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDiffs.map((row) => (
                    <tr key={row.metricId} className="border-b border-line/50 last:border-0">
                      <td className="py-1 pl-3 pr-2">
                        <div className="text-sm text-ink">{row.label}</div>
                        <div className="text-2xs text-faint">{row.group}</div>
                      </td>
                      <td className="numeric px-2 py-1 text-right text-muted">{row.a}</td>
                      <td className="numeric px-2 py-1 text-right text-ink">{row.b}</td>
                      <td
                        className={cn(
                          "numeric px-2 py-1 text-right",
                          (row.valueDelta ?? 0) > 0
                            ? "text-good"
                            : (row.valueDelta ?? 0) < 0
                              ? "text-warn"
                              : "text-faint",
                        )}
                      >
                        {row.valueDelta === null
                          ? "—"
                          : `${row.valueDelta > 0 ? "+" : ""}${row.valueDelta.toFixed(row.unit === "deg" ? 1 : 3)}`}
                      </td>
                      <td className="px-2 py-1 text-right">
                        <span className="inline-flex justify-end">
                          <ScorePill score={row.aScore} />
                        </span>
                      </td>
                      <td className="px-2 py-1 text-right">
                        <span className="inline-flex justify-end">
                          <ScorePill score={row.bScore} />
                        </span>
                      </td>
                      <td className="px-2 py-1 text-right">
                        <span className="inline-flex justify-end">
                          <Delta value={row.scoreDelta} suffix="" />
                        </span>
                      </td>
                      <td className="hidden px-2 py-1 text-right sm:table-cell">
                        {row.evidence && <EvidenceBadge level={row.evidence} />}
                      </td>
                    </tr>
                  ))}
                  {filteredDiffs.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-3 py-6 text-center text-sm text-faint">
                        {onlyChanges ? "No metric changed between these two states." : "No metrics match the filter."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel>
            <PanelHeader title="Pillar change" subtitle="Right minus left, in internal points." dense />
            <div className="p-3">
              <MiniBars
                items={pillarRows.map((row) => ({
                  id: row.id,
                  label: row.label,
                  value: row.a !== null && row.b !== null ? row.b - row.a : null,
                  max: 40,
                }))}
              />
            </div>
            <div className="border-t border-line px-3 py-2 text-2xs leading-relaxed text-faint">
              Note that a change in score can come from a moved landmark, a new image, a different profile or a newly
              rated feature. The table above separates the numeric change; it cannot tell you why it happened.
            </div>
          </Panel>
        </>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          size="xs"
          variant="ghost"
          loading={duplicating}
          onClick={async () => {
            const sourceId = activeLeft?.analysisId ?? library[0]?.id;
            if (!sourceId) return;
            // The copy is made from the stored record, so it can take a moment; say so, and say how
            // it ended. Before this the button did nothing visible, success or failure.
            setDuplicating(true);
            try {
              const copyId = await store.duplicateAnalysis(sourceId);
              if (!copyId) {
                toast.error("Could not duplicate", "The analysis could not be read from local storage.");
                return;
              }
              const copy = store.library.find((entry) => entry.id === copyId);
              // Snapshots are not copied on purpose: a new baseline starts a fresh timeline.
              toast.success("Analysis duplicated", `${copy?.name ?? "The copy"} was added without its snapshots.`);
            } catch (error) {
              toast.error("Could not duplicate", error instanceof Error ? error.message : "Storage refused the write.");
            } finally {
              setDuplicating(false);
            }
          }}
        >
          Duplicate left analysis as a new baseline
        </Button>
      </div>
    </div>
  );
}

const ImageThumb = ({ blobId }: { blobId: string }) => {
  const [url, setUrl] = React.useState<string | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    void import("@/lib/imageCache").then(({ getImageUrl }) =>
      getImageUrl(blobId).then((next) => {
        if (!cancelled) setUrl(next);
      }),
    );
    return () => {
      cancelled = true;
    };
  }, [blobId]);
  return url ? (
    <img src={url} alt="" className="h-28 w-full rounded border border-line object-cover object-[center_35%]" />
  ) : (
    <div className="h-28 w-full animate-pulse rounded border border-line bg-raised" />
  );
};

const useBlobUrl = (blobId: string | undefined) => {
  const [url, setUrl] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!blobId) {
      setUrl(null);
      return;
    }
    let cancelled = false;
    void import("@/lib/imageCache").then(({ getImageUrl }) =>
      getImageUrl(blobId).then((next) => {
        if (!cancelled) setUrl(next);
      }),
    );
    return () => {
      cancelled = true;
    };
  }, [blobId]);
  return url;
};

/** Two photos in one frame: drag the handle (or use the arrow keys) to wipe from left to right. */
const BeforeAfter = ({
  leftBlobId,
  rightBlobId,
  leftLabel = "Left",
  rightLabel = "Right",
  delta = null,
}: {
  leftBlobId: string;
  rightBlobId: string;
  leftLabel?: string;
  rightLabel?: string;
  delta?: number | null;
}) => {
  const leftUrl = useBlobUrl(leftBlobId);
  const rightUrl = useBlobUrl(rightBlobId);
  const [position, setPosition] = React.useState(50);
  const frame = React.useRef<HTMLDivElement>(null);

  const moveTo = (clientX: number) => {
    const box = frame.current?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    setPosition(Math.min(100, Math.max(0, ((clientX - box.left) / box.width) * 100)));
  };

  if (!leftUrl || !rightUrl) return <div className="aspect-[4/5] w-full animate-pulse rounded-xl bg-raised" />;
  return (
    <div
      ref={frame}
      data-testid="before-after"
      className="relative mx-auto aspect-[4/5] w-full max-w-[360px] cursor-ew-resize touch-none select-none overflow-hidden rounded-2xl border border-line/85 bg-[#0b0e14]"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        moveTo(event.clientX);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) moveTo(event.clientX);
      }}
    >
      <img src={rightUrl} alt={rightLabel} draggable={false} className="absolute inset-0 h-full w-full object-cover" />
      <img
        src={leftUrl}
        alt={leftLabel}
        draggable={false}
        className="absolute inset-0 h-full w-full object-cover"
        style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
      />
      <span className="pointer-events-none absolute left-3 top-3 rounded-full border border-white/15 bg-black/60 px-2.5 py-1 text-xs font-semibold text-white backdrop-blur-md">
        {leftLabel}
      </span>
      <span className="pointer-events-none absolute right-3 top-3 rounded-full border border-emerald-400/35 bg-black/60 px-2.5 py-1 text-xs font-semibold text-emerald-300 backdrop-blur-md">
        {rightLabel}
      </span>
      {delta !== null && (
        <span className="pointer-events-none absolute bottom-3 right-3 rounded-full border border-white/15 bg-black/65 px-2.5 py-1 font-mono text-xs font-semibold text-white backdrop-blur-md">
          {`${delta > 0 ? "+" : ""}${delta.toFixed(1)}`}
        </span>
      )}
      <div
        className="pointer-events-none absolute inset-y-0 w-0.5 bg-white/90 shadow-[0_0_12px_rgba(0,0,0,0.6)]"
        style={{ left: `${position}%` }}
      />
      <div
        role="slider"
        tabIndex={0}
        aria-label="Compare left and right photo"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(position)}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") setPosition((value) => Math.max(0, value - 5));
          if (event.key === "ArrowRight") setPosition((value) => Math.min(100, value + 5));
        }}
        className="focusring absolute top-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/85 bg-black/60 text-white shadow-pop backdrop-blur-md"
        style={{ left: `${position}%` }}
      >
        <GitCompareArrows className="h-4 w-4" aria-hidden />
      </div>
    </div>
  );
};
