/**
 * Pure Tier-0 deterministic bilingual (EN / PL) analysis assistant.
 *
 * Grounded solely in computed anthropometric metrics, scoring engine `simulate()` sensitivity,
 * optional local CIE L*a*b* visual cues, and honest London calibration gating. Zero network calls,
 * zero DOM access, zero medical/surgical/injectable recommendations.
 */
import { computeAnalysis, type AnalysisComputation } from "../analysis/compute";
import { ENGINE_VERSION, type Analysis } from "../analysis/types";
import { VISUAL_CUES_DISCLAIMER, type LightingDiagnostics, type VisualCueReport } from "../analysis/visualCues";
import type { EvidenceLevel } from "../metrics/reference";
import { METRIC_BY_ID } from "../metrics/registry";
import { leverFor, type Changeability } from "../planning/levers";
import { buildPlan, PLAN_DISCLAIMER, stepTowardsReference } from "../planning/plan";
import { reachBasis, simulate } from "../planning/simulate";
import { estimateFromRegions, isCalibratedProfile, LONDON_MODEL } from "../scoring/calibration-models";
import type { ScoreRequest } from "../scoring/types";

export type AssistantLocale = "en" | "pl";

export type FaceShapeId = "oval" | "square" | "round" | "oblong" | "heart" | "diamond" | "triangle" | "indeterminate";

export interface AnalysisAssistantInput {
  analysis: Analysis;
  computation?: AnalysisComputation;
  visualCues?: VisualCueReport | null;
  locale?: AssistantLocale;
}

export interface HaloFailoItem {
  metricId: string;
  label: string;
  group: string;
  formatted: string;
  score: number;
  reliability: number;
  evidence: EvidenceLevel;
  impactDelta: number;
  changeability: Changeability;
  kind: "halo" | "failo";
  summary: string;
}

export interface AnalysisAssistantReport {
  locale: AssistantLocale;
  faceShape: {
    id: FaceShapeId;
    label: string;
    confidence: number;
    rationale: string;
    secondary?: FaceShapeId;
  };
  summary: string;
  halos: HaloFailoItem[];
  failos: HaloFailoItem[];
  visualAudit: {
    available: boolean;
    lightingWarning: LightingDiagnostics["warning"];
    headline: string;
    bullets: string[];
    caveat: string;
  };
  calibrationNote: string;
  dataQualityWarnings: string[];
  suggestedQuestions: string[];
  disclaimer: string;
}

export interface AnalysisQuestionInput {
  question: string;
  analysis: Analysis;
  computation?: AnalysisComputation;
  visualCues?: VisualCueReport | null;
  locale?: AssistantLocale;
}

export interface AssistantReply {
  intent: string;
  answer: string;
  bullets: string[];
  citedMetrics: { metricId: string; label: string; formatted: string; score: number | null }[];
  followUps: string[];
  tier: "tier0-deterministic";
  disclaimer: string;
}

const FACE_SHAPE_LABEL: Record<FaceShapeId, Record<AssistantLocale, string>> = {
  oval: { en: "Oval", pl: "Owalna" },
  square: { en: "Square", pl: "Kwadratowa" },
  round: { en: "Round", pl: "Okrągła" },
  oblong: { en: "Oblong", pl: "Podłużna" },
  heart: { en: "Heart", pl: "Serce" },
  diamond: { en: "Diamond", pl: "Diament" },
  triangle: { en: "Triangle", pl: "Trójkąt" },
  indeterminate: { en: "Indeterminate", pl: "Nieokreślony" },
};

const ASSISTANT_DISCLAIMER: Record<AssistantLocale, string> = {
  en: `${PLAN_DISCLAIMER} Readings reflect deterministic geometry and heuristic visual cues from uploaded images — never a clinical assessment or objective measure of human worth.`,
  pl: "To deterministyczne podsumowanie geometrii oraz heurystycznych wskazówek wizualnych ze zdjęć — nie jest diagnozą medyczną ani obiektywną miarą wartości człowieka. Obejmuje wyłącznie bezpieczne nawyki codzienne, bez procedur medycznych czy inwazyjnych.",
};

const normalizeQuery = (query: string): string =>
  query
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ł/g, "l")
    .trim();

const metricValue = (computation: AnalysisComputation, metricId: string): number | null => {
  const found = computation.scoringResults.find((r) => r.metricId === metricId);
  return found && typeof found.value === "number" && Number.isFinite(found.value) ? found.value : null;
};

const makeScoreRequest = (analysis: Analysis, computation: AnalysisComputation): ScoreRequest => ({
  profile: analysis.profile,
  results: computation.scoringResults,
  features: analysis.featureRatings,
  regionOverrides: analysis.regionOverrides ?? {},
  pillarOverrides: analysis.pillarOverrides ?? {},
});

const evidenceOf = (metricId: string): EvidenceLevel => METRIC_BY_ID[metricId]?.evidence ?? "heuristic";

/**
 * Transparent geometric face-shape classifier using measured height/width, jaw taper,
 * mandibular contour angle, and fWHR. Returns `indeterminate` when core dimensions are missing.
 */
export function classifyFaceShape(
  computation: AnalysisComputation,
  locale: AssistantLocale = "en",
): AnalysisAssistantReport["faceShape"] {
  const mfi = metricValue(computation, "harmony.morphologicalFaceIndex"); // 100 * n-me / zy-zy (~77..99)
  const fhw = metricValue(computation, "harmony.faceHeightWidth"); // tr-me / zy-zy (~1.3..1.6)
  const bigonial = metricValue(computation, "harmony.bigonialWidth"); // go-go / zy-zy (~0.74..0.90)
  const jawTaper = metricValue(computation, "angularity.jawTaper"); // (zy-go)/zy (~0.08..0.38)
  const jawAngle = metricValue(computation, "angularity.jawContourAngle"); // deg (~112..138)
  const fwhr = metricValue(computation, "harmony.fwhr");

  const hasLength = mfi !== null || fhw !== null;
  const hasJawWidth = bigonial !== null || jawTaper !== null;
  if (!hasLength || !hasJawWidth) {
    return {
      id: "indeterminate",
      label: FACE_SHAPE_LABEL.indeterminate[locale],
      confidence: 0,
      rationale:
        locale === "pl"
          ? "Brakuje kluczowych proporcji frontu (wysokość/szerokość twarzy oraz szerokość żuchwy względem kości policzkowych)."
          : "Missing core front-view ratios (face height/width and jaw-to-cheekbone width).",
    };
  }

  // Normalized length signal: > 0 means longer/narrower face, < 0 means shorter/wider.
  const lengthScore = mfi !== null ? (mfi - 87.5) / 6.0 : ((fhw ?? 1.44) - 1.44) / 0.11;
  const jawWidthRatio = bigonial ?? 1 - (jawTaper ?? 0.2);
  const angular = jawAngle !== null ? jawAngle < 126 : false;
  const soft = jawAngle !== null ? jawAngle >= 131 : false;

  let id: FaceShapeId;
  let secondary: FaceShapeId | undefined;
  let rationale: string;

  if (jawWidthRatio >= 0.92 && lengthScore <= 0.6) {
    id = angular ? "square" : "triangle";
    secondary = angular ? "triangle" : "square";
    rationale =
      locale === "pl"
        ? `Szeroka żuchwa względem kości policzkowych (${(jawWidthRatio * 100).toFixed(0)}%) przy umiarkowanej długości twarzy.`
        : `Wide jaw relative to cheekbones (${(jawWidthRatio * 100).toFixed(0)}%) with moderate facial length.`;
  } else if (lengthScore >= 0.85) {
    id = "oblong";
    secondary = jawWidthRatio >= 0.82 ? "square" : "oval";
    rationale =
      locale === "pl"
        ? "Wyraźnie dłuższe proporcje pionowe względem szerokości bizygomatycznej."
        : "Noticeably elongated vertical proportions relative to bizygomatic width.";
  } else if (lengthScore <= -0.75 || (fwhr !== null && fwhr >= 2.04 && lengthScore < 0.2)) {
    id = angular || jawWidthRatio >= 0.83 ? "square" : "round";
    secondary = id === "square" ? "round" : "oval";
    rationale =
      locale === "pl"
        ? `Kompaktowa długość twarzy (${mfi !== null ? `MFI ${mfi.toFixed(1)}` : `FHW ${fhw?.toFixed(2)}`}) z ${id === "square" ? "zaznaczonym kątem żuchwy" : "łagodniejszym konturem żuchwy"}.`
        : `Compact facial length (${mfi !== null ? `MFI ${mfi.toFixed(1)}` : `FHW ${fhw?.toFixed(2)}`}) with a ${id === "square" ? "more angular jaw" : "softer jawline contour"}.`;
  } else if (jawWidthRatio <= 0.72) {
    id = angular ? "diamond" : "heart";
    secondary = id === "diamond" ? "heart" : "oval";
    rationale =
      locale === "pl"
        ? `Silne zwężenie ku żuchwie (${(jawWidthRatio * 100).toFixed(0)}% szerokości policzków).`
        : `Pronounced taper toward the jaw (${(jawWidthRatio * 100).toFixed(0)}% of cheekbone width).`;
  } else if (jawWidthRatio >= 0.83 && angular) {
    id = "square";
    secondary = "oval";
    rationale =
      locale === "pl"
        ? `Wyrazista szerokość żuchwy (${(jawWidthRatio * 100).toFixed(0)}%) i ostrzejszy kontur żuchwy (${jawAngle?.toFixed(0)}°).`
        : `Broad jaw ratio (${(jawWidthRatio * 100).toFixed(0)}%) paired with a crisper jaw contour (${jawAngle?.toFixed(0)}°).`;
  } else {
    id = soft || jawWidthRatio < 0.83 ? "oval" : "square";
    secondary = id === "oval" && jawWidthRatio < 0.77 ? "heart" : undefined;
    rationale =
      locale === "pl"
        ? "Zrównoważona relacja długości, szerokości policzków oraz zwężenia żuchwy."
        : "Balanced relationship between facial length, cheekbone width, and jaw taper.";
  }

  let confidence = 0.45;
  if (mfi !== null) confidence += 0.2;
  else if (fhw !== null) confidence += 0.1;
  if (bigonial !== null) confidence += 0.15;
  if (jawAngle !== null) confidence += 0.1;
  if (fwhr !== null) confidence += 0.05;

  return {
    id,
    label: FACE_SHAPE_LABEL[id][locale],
    confidence: Math.min(0.95, Math.max(0.35, confidence)),
    rationale,
    ...(secondary ? { secondary } : {}),
  };
}

const buildVisualAudit = (
  visualCues: VisualCueReport | null | undefined,
  locale: AssistantLocale,
): AnalysisAssistantReport["visualAudit"] => {
  if (!visualCues) {
    return {
      available: false,
      lightingWarning: "none",
      headline:
        locale === "pl"
          ? "Wskazówki wizualne skóry i kontrastu nie są jeszcze dołączone."
          : "Pixel-derived skin and contrast cues are not attached to this session yet.",
      bullets: [],
      caveat: VISUAL_CUES_DISCLAIMER,
    };
  }

  const bullets: string[] = [];
  if (visualCues.lighting.warning !== "none" && visualCues.lighting.cheekAsymmetryDeltaE !== null) {
    bullets.push(
      locale === "pl"
        ? `Oświetlenie asymetryczne (ΔE policzków L/P = ${visualCues.lighting.cheekAsymmetryDeltaE.toFixed(1)}) — pewność odczytów obniżona.`
        : `Uneven side lighting (L/R cheek ΔE = ${visualCues.lighting.cheekAsymmetryDeltaE.toFixed(1)}) — cue confidence is discounted.`,
    );
  }
  if (visualCues.skinUniformity.value !== null && visualCues.skinUniformity.rawValue !== null) {
    bullets.push(
      locale === "pl"
        ? `Jednolitość kolorytu: ${Math.round(visualCues.skinUniformity.value)}/100 (dyspersja ΔE = ${visualCues.skinUniformity.rawValue.toFixed(1)}, heurystyka).`
        : `Tone uniformity: ${Math.round(visualCues.skinUniformity.value)}/100 (ΔE dispersion = ${visualCues.skinUniformity.rawValue.toFixed(1)}, heuristic).`,
    );
  }
  if (visualCues.skinClarity.value !== null && visualCues.skinClarity.rawValue !== null) {
    bullets.push(
      locale === "pl"
        ? `Gładkość tekstury (2D Laplasjan): ${Math.round(visualCues.skinClarity.value)}/100 (raw = ${visualCues.skinClarity.rawValue.toFixed(2)}).`
        : `Texture smoothness (2D Laplacian): ${Math.round(visualCues.skinClarity.value)}/100 (raw = ${visualCues.skinClarity.rawValue.toFixed(2)}).`,
    );
  }
  if (visualCues.underEyeContrast.value !== null && visualCues.underEyeContrast.rawValue !== null) {
    bullets.push(
      locale === "pl"
        ? `Kontrast pod oczami (ΔL*): ${visualCues.underEyeContrast.rawValue >= 0 ? "+" : ""}${visualCues.underEyeContrast.rawValue.toFixed(1)} (wskaźnik ${Math.round(visualCues.underEyeContrast.value)}/100).`
        : `Under-eye luminance shift (ΔL*): ${visualCues.underEyeContrast.rawValue >= 0 ? "+" : ""}${visualCues.underEyeContrast.rawValue.toFixed(1)} (index ${Math.round(visualCues.underEyeContrast.value)}/100).`,
    );
  }
  if (visualCues.facialContrast.value !== null) {
    bullets.push(
      locale === "pl"
        ? `Kontrast twarzy (oczy/usta vs skóra): ${Math.round(visualCues.facialContrast.value)}/100.`
        : `Facial contrast (eyes/lips vs skin): ${Math.round(visualCues.facialContrast.value)}/100.`,
    );
  }
  if (visualCues.undertone.label !== "unknown") {
    bullets.push(
      locale === "pl"
        ? `Szacowany podton skóry (wrażliwy na balans bieli): ${visualCues.undertone.label}.`
        : `Estimated undertone (white-balance sensitive): ${visualCues.undertone.label}.`,
    );
  }

  return {
    available: true,
    lightingWarning: visualCues.lighting.warning,
    headline:
      locale === "pl"
        ? "Lokalne obserwacje CIE L*a*b* (wrażliwe na oświetlenie)"
        : "Local CIE L*a*b* appearance observations (lighting-sensitive)",
    bullets,
    caveat: VISUAL_CUES_DISCLAIMER,
  };
};

const buildCalibrationNote = (
  analysis: Analysis,
  computation: AnalysisComputation,
  locale: AssistantLocale,
): string => {
  const sex = analysis.settings.referenceSex ?? analysis.settings.targetSex;
  const calibrated = isCalibratedProfile(analysis.profile);

  if (LONDON_MODEL.engineVersion !== ENGINE_VERSION) {
    return locale === "pl"
      ? `Kalibracja London Set (zbudowana dla silnika ${LONDON_MODEL.engineVersion}) jest celowo nieaktywna dla silnika ${ENGINE_VERSION}, aby uniknąć niedopasowanych przewidywań.`
      : `London Set calibration (fitted for engine ${LONDON_MODEL.engineVersion}) is intentionally inactive on engine ${ENGINE_VERSION} to avoid mismatched estimates.`;
  }
  if (!calibrated) {
    return locale === "pl"
      ? "Ten profil punktacji nie ma dopasowanej kalibracji London Set — wyświetlane są surowe indeksy modelu."
      : "This scoring profile does not have a matching London Set calibration — raw model indices are shown.";
  }
  if (!sex) {
    return locale === "pl"
      ? "Ustaw płeć referencyjną, aby sprawdzić skalibrowany przedział London Set (1–7)."
      : "Set a reference sex to view the calibrated London Set interval (1–7).";
  }
  const estimate = estimateFromRegions(computation.scores.regions, sex);
  if (!estimate) {
    return locale === "pl"
      ? "Brakuje części regionów wymaganych przez kalibrację London Set (dodaj kompletny widok front/profil)."
      : "Some regions required by the London Set calibration are missing (add complete front/side views).";
  }
  return locale === "pl"
    ? `Estymacja London Set: ${estimate.rating.toFixed(2)}/7 (przedział 80%: ${estimate.low.toFixed(2)}–${estimate.high.toFixed(2)}, CV r = ${LONDON_MODEL.cvR.toFixed(2)}).`
    : `London Set estimate: ${estimate.rating.toFixed(2)}/7 (80% interval: ${estimate.low.toFixed(2)}–${estimate.high.toFixed(2)}, CV r = ${LONDON_MODEL.cvR.toFixed(2)}).`;
};

/** Generate a complete deterministic analysis report with halos, failo impact, visual audit, and calibration status. */
export function runAnalysisAssistant(input: AnalysisAssistantInput): AnalysisAssistantReport {
  const locale: AssistantLocale = input.locale ?? "en";
  const computation = input.computation ?? computeAnalysis(input.analysis);
  const request = makeScoreRequest(input.analysis, computation);
  const faceShape = classifyFaceShape(computation, locale);

  const scored = computation.scoringResults.filter(
    (r): r is typeof r & { value: number; score: number } =>
      r.value !== null && r.score !== null && Number.isFinite(r.score) && r.reliability >= 0.5,
  );

  // Deduplicate by metric label so shared harmony/dimorphism metrics only appear once.
  const seenHalos = new Set<string>();
  const halos: HaloFailoItem[] = [...scored]
    .filter((r) => r.score >= 80)
    .sort((a, b) => b.score * b.reliability - a.score * a.reliability)
    .filter((r) => {
      if (seenHalos.has(r.label)) return false;
      seenHalos.add(r.label);
      return true;
    })
    .slice(0, 4)
    .map((r) => ({
      metricId: r.metricId,
      label: r.label,
      group: r.group,
      formatted: r.formatted,
      score: r.score,
      reliability: r.reliability,
      evidence: evidenceOf(r.metricId),
      impactDelta: 0,
      changeability: leverFor(r.metricId).changeability,
      kind: "halo",
      summary:
        locale === "pl"
          ? `${r.label} (${r.formatted}) — mocna cecha (${Math.round(r.score)}/100, pewność ${Math.round(r.reliability * 100)}%).`
          : `${r.label} (${r.formatted}) — strong harmony trait (${Math.round(r.score)}/100, ${Math.round(r.reliability * 100)}% reliability).`,
    }));

  const seenFailos = new Set<string>();
  const failos: HaloFailoItem[] = [...scored]
    .filter((r) => r.score < 88)
    .sort((a, b) => a.score - b.score)
    .filter((r) => {
      if (seenFailos.has(r.label)) return false;
      seenFailos.add(r.label);
      return true;
    })
    .slice(0, 8)
    .map((r) => {
      const lever = leverFor(r.metricId);
      let impactDelta = 0;
      if (lever.changeability !== "fixed" && r.reference) {
        const target = stepTowardsReference(r.value, r, lever.reach * reachBasis(r.reference));
        const outcome = simulate(request, { [r.metricId]: target });
        impactDelta = Math.max(0, outcome.overallDelta ?? 0);
      }
      return {
        metricId: r.metricId,
        label: r.label,
        group: r.group,
        formatted: r.formatted,
        score: r.score,
        reliability: r.reliability,
        evidence: evidenceOf(r.metricId),
        impactDelta,
        changeability: lever.changeability,
        kind: "failo" as const,
        summary:
          lever.changeability === "fixed"
            ? locale === "pl"
              ? `${r.label} (${r.formatted}, ${Math.round(r.score)}/100) — głównie cecha szkieletowa (niezmienna w planie codziennym).`
              : `${r.label} (${r.formatted}, ${Math.round(r.score)}/100) — mostly skeletal/fixed trait (no everyday change target).`
            : locale === "pl"
              ? `${r.label} (${r.formatted}, ${Math.round(r.score)}/100) — potencjalna dźwignia ${lever.changeability === "adjustable" ? "codzienna" : "częściowa"} (szacowany wpływ +${impactDelta.toFixed(2)}).`
              : `${r.label} (${r.formatted}, ${Math.round(r.score)}/100) — ${lever.changeability} everyday lever (simulated impact +${impactDelta.toFixed(2)}).`,
      };
    })
    .sort((a, b) => b.impactDelta - a.impactDelta || a.score - b.score)
    .slice(0, 4);

  const visualAudit = buildVisualAudit(input.visualCues, locale);
  const calibrationNote = buildCalibrationNote(input.analysis, computation, locale);

  const dataQualityWarnings: string[] = [];
  if (!input.analysis.landmarkSets.front) {
    dataQualityWarnings.push(
      locale === "pl"
        ? "Brak widoku front — dodaj zdjęcie na wprost, aby uruchomić kluczowe proporcje."
        : "Front view is missing — add a straight-on photograph for core proportions.",
    );
  }
  if (!input.analysis.landmarkSets.side) {
    dataQualityWarnings.push(
      locale === "pl"
        ? "Brak widoku profilu (side) — kąty nosa, brody i żuchwy są niedostępne."
        : "Side profile is missing — nose, chin, and gonial angles are unavailable.",
    );
  }
  if (computation.scores.coverage < 0.65) {
    dataQualityWarnings.push(
      locale === "pl"
        ? `Niskie pokrycie modelu (${Math.round(computation.scores.coverage * 100)}%) — wynik jest częściowy.`
        : `Low model coverage (${Math.round(computation.scores.coverage * 100)}%) — overall score is partial.`,
    );
  }
  if (input.visualCues?.lighting.warning === "strong-asymmetry") {
    dataQualityWarnings.push(
      locale === "pl"
        ? "Silna asymetria oświetlenia między policzkami obniża pewność analizy koloru i cieni pod oczami."
        : "Strong left-right lighting asymmetry reduces confidence in color and under-eye cues.",
    );
  }
  const hasTrichionDiscount = computation.scoringResults.some(
    (r) => r.value !== null && METRIC_BY_ID[r.metricId]?.sources.includes("trichion"),
  );
  if (hasTrichionDiscount) {
    dataQualityWarnings.push(
      locale === "pl"
        ? "Metryki zależne od linii włosów (trichion) mają obniżoną wiarygodność (×0.8) z powodu fryzury i cofania linii."
        : "Hairline-dependent (trichion) metrics carry discounted reliability (×0.8) due to styling and recession variance.",
    );
  }

  const displayScore = computation.scores.display;
  const scaleLabel = input.analysis.profile.scale.label;
  const summary =
    displayScore === null
      ? locale === "pl"
        ? "Dodaj zdjęcia z wyraźnymi landmarkami, aby wyliczyć kompletne podsumowanie."
        : "Add photographs with detected landmarks to compute a complete summary."
      : locale === "pl"
        ? `Wynik modelu ${input.analysis.profile.name}: ${displayScore.toFixed(input.analysis.profile.scale.decimals)} ${scaleLabel} (pokrycie ${Math.round(computation.scores.coverage * 100)}%). Kształt twarzy: ${faceShape.label}.`
        : `${input.analysis.profile.name} readout: ${displayScore.toFixed(input.analysis.profile.scale.decimals)} ${scaleLabel} (${Math.round(computation.scores.coverage * 100)}% coverage). Face shape: ${faceShape.label}.`;

  const suggestedQuestions =
    locale === "pl"
      ? [
          "Jakie są moje najsilniejsze cechy (halos)?",
          "Co najbardziej obniża mój wynik (failos)?",
          "Jaki mam kształt twarzy?",
          "Jak wygląda moja symetria i oświetlenie?",
          "Dlaczego kalibracja London jest aktywna lub wyłączona?",
        ]
      : [
          "What are my strongest halos?",
          "Which failos matter most?",
          "What is my face shape?",
          "How reliable are my skin and lighting cues?",
          "What is my improvement plan?",
        ];

  return {
    locale,
    faceShape,
    summary,
    halos,
    failos,
    visualAudit,
    calibrationNote,
    dataQualityWarnings,
    suggestedQuestions,
    disclaimer: ASSISTANT_DISCLAIMER[locale],
  };
}

const detectIntent = (normalized: string): string => {
  if (/face ?shape|ksztalt|owal|kwadrat|okragl|oval|square|round|oblong|diamond/.test(normalized)) return "face_shape";
  if (/halo|strength|strongest|best|mocn|zalet|najlepsz|atut/.test(normalized)) return "halos_strengths";
  if (/failo|weak|worst|flaw|slab|obniz|problem|minus/.test(normalized)) return "failos_weaknesses";
  if (/skin|tone|undertone|texture|under.?eye|dark circle|skor|cer|cieni|podton|koloryt|oswietl/.test(normalized)) {
    return "skin_visual_cues";
  }
  if (/eye|brow|canth|icd|oko|ocz|brwi|spojrz/.test(normalized)) return "eyes_brows";
  if (/jaw|chin|gonion|ramus|mandib|szczek|zuchw|brod|podbrod/.test(normalized)) return "jaw_chin";
  if (/midface|nose|nasal|philtrum|nos|srodkow|sredni.*twarz/.test(normalized)) return "midface_nose";
  if (/lip|mouth|vermilion|ust|warg/.test(normalized)) return "lips_mouth";
  if (/symmetr|asymmetr|symetri|asymet|krzyw/.test(normalized)) return "symmetry";
  if (/calibrat|london|engine|accurate|reliable|kalibr|dokladn|silnik|wiarygodn/.test(normalized)) {
    return "calibration_accuracy";
  }
  if (/plan|improve|fix|better|routine|popraw|co zmienic|jak ulepsz|kroki/.test(normalized)) return "improvement_plan";
  if (/score|overall|rating|result|psl|wynik|ocen|ile mam/.test(normalized)) return "overall_score";
  return "overview";
};

const citeGroup = (computation: AnalysisComputation, predicate: (group: string, id: string) => boolean) =>
  computation.scoringResults
    .filter((r) => r.value !== null && predicate(r.group.toLowerCase(), r.metricId.toLowerCase()))
    .slice(0, 5)
    .map((r) => ({ metricId: r.metricId, label: r.label, formatted: r.formatted, score: r.score }));

/**
 * Deterministic bilingual Q&A grounded strictly in the analysis report and metrics.
 */
export function answerAnalysisQuestion(input: AnalysisQuestionInput): AssistantReply {
  const locale: AssistantLocale = input.locale ?? "en";
  const computation = input.computation ?? computeAnalysis(input.analysis);
  const report = runAnalysisAssistant({
    analysis: input.analysis,
    computation,
    visualCues: input.visualCues,
    locale,
  });
  const intent = detectIntent(normalizeQuery(input.question));

  const reply = (answer: string, bullets: string[], citedMetrics: AssistantReply["citedMetrics"]): AssistantReply => ({
    intent,
    answer,
    bullets,
    citedMetrics,
    followUps: report.suggestedQuestions.slice(0, 3),
    tier: "tier0-deterministic",
    disclaimer: ASSISTANT_DISCLAIMER[locale],
  });

  switch (intent) {
    case "face_shape":
      return reply(
        locale === "pl"
          ? `Szacowany kształt twarzy: ${report.faceShape.label} (pewność ${Math.round(report.faceShape.confidence * 100)}%). ${report.faceShape.rationale}`
          : `Estimated face shape: ${report.faceShape.label} (${Math.round(report.faceShape.confidence * 100)}% confidence). ${report.faceShape.rationale}`,
        report.faceShape.secondary
          ? [
              locale === "pl"
                ? `Bliski typ wtórny: ${FACE_SHAPE_LABEL[report.faceShape.secondary].pl}.`
                : `Secondary close match: ${FACE_SHAPE_LABEL[report.faceShape.secondary].en}.`,
            ]
          : [],
        citeGroup(computation, (_g, id) =>
          ["morphologicalfaceindex", "faceheightwidth", "bigonialwidth", "jawcontourangle", "fwhr"].some((k) =>
            id.includes(k),
          ),
        ),
      );
    case "halos_strengths":
      return reply(
        report.halos.length
          ? locale === "pl"
            ? `Twoje najsilniejsze zmierzone cechy (${report.halos.length}):`
            : `Your strongest reliable traits (${report.halos.length}):`
          : locale === "pl"
            ? "Brakuje wystarczająco wiarygodnych pomiarów powyżej 80/100."
            : "No reliable measurements above 80/100 are available yet.",
        report.halos.map((h) => h.summary),
        report.halos.map((h) => ({ metricId: h.metricId, label: h.label, formatted: h.formatted, score: h.score })),
      );
    case "failos_weaknesses":
      return reply(
        report.failos.length
          ? locale === "pl"
            ? "Największe obszary do uwagi (posortowane według symulowanego wpływu i z podziałem na zmienne vs stałe):"
            : "Primary areas lowering the model readout (ranked by simulated impact, separating adjustable vs fixed traits):"
          : locale === "pl"
            ? "Nie znaleziono wyraźnie słabych wiarygodnych metryk."
            : "No clear low-scoring reliable metrics were found.",
        report.failos.map((f) => f.summary),
        report.failos.map((f) => ({ metricId: f.metricId, label: f.label, formatted: f.formatted, score: f.score })),
      );
    case "eyes_brows": {
      const cited = citeGroup(computation, (g) => g.includes("eye") || g.includes("brow"));
      return reply(
        locale === "pl"
          ? `Odczyty okolicy oczu i brwi (${cited.length} metryk):`
          : `Eye and brow measurements (${cited.length} metrics):`,
        cited.map((c) => `${c.label}: ${c.formatted}${c.score !== null ? ` (${Math.round(c.score)}/100)` : ""}`),
        cited,
      );
    }
    case "jaw_chin": {
      const cited = citeGroup(computation, (g, id) => g.includes("jaw") || g.includes("chin") || id.includes("gonial"));
      return reply(
        locale === "pl"
          ? `Odczyty żuchwy i brody (${cited.length} metryk):`
          : `Jaw and chin measurements (${cited.length} metrics):`,
        cited.map((c) => `${c.label}: ${c.formatted}${c.score !== null ? ` (${Math.round(c.score)}/100)` : ""}`),
        cited,
      );
    }
    case "midface_nose": {
      const cited = citeGroup(
        computation,
        (g, id) => g.includes("nose") || id.includes("midface") || id.includes("nasal") || id.includes("philtrum"),
      );
      return reply(
        locale === "pl"
          ? `Proporcje środka twarzy i nosa (${cited.length} metryk):`
          : `Midface and nose proportions (${cited.length} metrics):`,
        cited.map((c) => `${c.label}: ${c.formatted}${c.score !== null ? ` (${Math.round(c.score)}/100)` : ""}`),
        cited,
      );
    }
    case "lips_mouth": {
      const cited = citeGroup(computation, (g, id) => g.includes("mouth") || id.includes("lip"));
      return reply(
        locale === "pl"
          ? `Proporcje ust (${cited.length} metryk):`
          : `Lip and mouth proportions (${cited.length} metrics):`,
        cited.map((c) => `${c.label}: ${c.formatted}${c.score !== null ? ` (${Math.round(c.score)}/100)` : ""}`),
        cited,
      );
    }
    case "symmetry": {
      const cited = citeGroup(computation, (g, id) => g.includes("symmetr") || id.includes("symmetr"));
      return reply(
        locale === "pl"
          ? "Symetria 2D zależy mocno od prostego ustawienia głowy i braku przechyłu."
          : "2D facial symmetry is highly sensitive to straight-on head alignment and lens perspective.",
        cited.map((c) => `${c.label}: ${c.formatted}${c.score !== null ? ` (${Math.round(c.score)}/100)` : ""}`),
        cited,
      );
    }
    case "skin_visual_cues":
      return reply(report.visualAudit.headline, report.visualAudit.bullets, []);
    case "calibration_accuracy":
      return reply(report.calibrationNote, report.dataQualityWarnings, []);
    case "improvement_plan": {
      const plan = buildPlan(makeScoreRequest(input.analysis, computation));
      return reply(
        locale === "pl"
          ? `Plan codziennych dźwigni (${plan.items.length} możliwych zmian, ${plan.fixed.length} cech stałych):`
          : `Everyday improvement levers (${plan.items.length} adjustable items, ${plan.fixed.length} mostly fixed):`,
        plan.items.map((item) =>
          locale === "pl"
            ? `${item.label}: szacowany wpływ +${item.overallGain.toFixed(2)} (${item.areas.map((a) => a.title).join(", ") || "nawyki codzienne"}).`
            : `${item.label}: simulated impact +${item.overallGain.toFixed(2)} (${item.areas.map((a) => a.title).join(", ") || "everyday habits"}).`,
        ),
        plan.items.map((i) => ({ metricId: i.metricId, label: i.label, formatted: i.formatted, score: i.score })),
      );
    }
    case "overall_score":
    case "overview":
    default:
      return reply(
        report.summary,
        [report.calibrationNote, ...report.dataQualityWarnings.slice(0, 3)],
        report.halos.slice(0, 3).map((h) => ({
          metricId: h.metricId,
          label: h.label,
          formatted: h.formatted,
          score: h.score,
        })),
      );
  }
}
