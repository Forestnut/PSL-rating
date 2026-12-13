/**
 * Photo consistency checks across two analyses.
 *
 * Pure deterministic geometry and framing heuristics so a person comparing two states can tell
 * whether a score difference comes from real change or from camera distance, head roll, crop
 * aspect, or missing views.
 */
import type { Point } from "../geometry/point";
import type { LandmarkPoint, LandmarkSet, ViewType } from "../landmarks/types";
import type { Analysis, AnalysisImage } from "./types";

export type ConsistencyStatus = "pass" | "warn" | "fail" | "missing";
export type ConsistencyGrade = "high" | "moderate" | "low";

export interface ConsistencyCheck {
  id: "scale" | "roll" | "aspect" | "coverage";
  label: { en: string; pl: string };
  status: ConsistencyStatus;
  deltaText: string;
  detail: { en: string; pl: string };
  penalty: number;
}

export interface PhotoConsistencyReport {
  score: number;
  grade: ConsistencyGrade;
  comparable: boolean;
  checks: ConsistencyCheck[];
  summary: { en: string; pl: string };
}

const VIEWS: readonly ViewType[] = ["front", "threeQuarter", "side"];

const VIEW_LABEL_BI: Record<ViewType, { en: string; pl: string }> = {
  front: { en: "front", pl: "przód" },
  threeQuarter: { en: "3/4", pl: "3/4" },
  side: { en: "side", pl: "profil" },
};

const SCALE_PAIRS: readonly (readonly [string, string])[] = [
  ["pupil.l", "pupil.r"],
  ["exocanthion.l", "exocanthion.r"],
  ["zygion.l", "zygion.r"],
];

const ROLL_PAIRS: readonly (readonly [string, string])[] = [
  ["pupil.l", "pupil.r"],
  ["exocanthion.l", "exocanthion.r"],
  ["endocanthion.l", "endocanthion.r"],
];

const EPS = 1e-6;
const BOUNDARY_EPS = 1e-9;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

const isValid = (point: LandmarkPoint | Point | null | undefined): point is Point =>
  !!point && Number.isFinite(point.x) && Number.isFinite(point.y);

const dist = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

const normalizeSignedDeg = (deg: number): number => {
  const wrapped = ((((deg + 180) % 360) + 360) % 360) - 180;
  return wrapped === -180 ? 180 : wrapped;
};

interface EffectiveDims {
  width: number;
  height: number;
  rotation: number;
}

const findViewImage = (analysis: Analysis, role: ViewType): AnalysisImage | undefined =>
  analysis.images?.find((img) => img.role === role);

const effectiveDimensions = (image: AnalysisImage | undefined): EffectiveDims | null => {
  if (!image) return null;
  if (!Number.isFinite(image.width) || !Number.isFinite(image.height) || image.width <= 0 || image.height <= 0) {
    return null;
  }
  const rotation =
    typeof image.transform?.rotation === "number" && Number.isFinite(image.transform.rotation)
      ? image.transform.rotation
      : 0;
  const quarterTurn = Math.abs(Math.round(rotation / 90)) % 2 === 1;
  return {
    width: quarterTurn ? image.height : image.width,
    height: quarterTurn ? image.width : image.height,
    rotation,
  };
};

interface SharedPairResult {
  leftA: Point;
  leftB: Point;
  rightA: Point;
  rightB: Point;
}

const pickSharedPair = (
  leftSet: LandmarkSet | undefined,
  rightSet: LandmarkSet | undefined,
  candidates: readonly (readonly [string, string])[],
): SharedPairResult | null => {
  if (!leftSet || !rightSet) return null;
  for (const [idA, idB] of candidates) {
    const leftA = leftSet.points?.[idA];
    const leftB = leftSet.points?.[idB];
    const rightA = rightSet.points?.[idA];
    const rightB = rightSet.points?.[idB];
    if (!isValid(leftA) || !isValid(leftB) || !isValid(rightA) || !isValid(rightB)) continue;
    if (dist(leftA, leftB) <= EPS || dist(rightA, rightB) <= EPS) continue;
    return { leftA, leftB, rightA, rightB };
  }
  return null;
};

const hasViewData = (analysis: Analysis, view: ViewType): boolean => {
  const hasImage = analysis.images?.some((img) => img.role === view) ?? false;
  const hasLandmarks = Object.keys(analysis.landmarkSets?.[view]?.points ?? {}).length > 0;
  return hasImage || hasLandmarks;
};

const joinViewNames = (views: readonly ViewType[], lang: "en" | "pl"): string =>
  views.map((view) => VIEW_LABEL_BI[view][lang]).join(", ");

export const comparePhotoConsistency = (left: Analysis, right: Analysis): PhotoConsistencyReport => {
  const leftFrontSet = left.landmarkSets?.front;
  const rightFrontSet = right.landmarkSets?.front;
  const leftFrontDims = effectiveDimensions(findViewImage(left, "front"));
  const rightFrontDims = effectiveDimensions(findViewImage(right, "front"));

  // 1. Face scale / camera distance (`scale`)
  const scalePair = pickSharedPair(leftFrontSet, rightFrontSet, SCALE_PAIRS);
  let scaleCheck: ConsistencyCheck;
  if (!leftFrontDims || !rightFrontDims || !scalePair) {
    scaleCheck = {
      id: "scale",
      label: { en: "Face scale & distance", pl: "Skala twarzy i dystans" },
      status: "missing",
      deltaText: "—",
      detail: {
        en: "Needs front photo dimensions and pupil, eye-corner, or cheekbone landmarks on both sides.",
        pl: "Wymaga wymiarów zdjęcia przedniego oraz punktów źrenic, kącików oczu lub kości policzkowych po obu stronach.",
      },
      penalty: 10,
    };
  } else {
    const ratioA = dist(scalePair.leftA, scalePair.leftB) / leftFrontDims.width;
    const ratioB = dist(scalePair.rightA, scalePair.rightB) / rightFrontDims.width;
    const maxRatio = Math.max(ratioA, ratioB);
    if (maxRatio <= EPS) {
      scaleCheck = {
        id: "scale",
        label: { en: "Face scale & distance", pl: "Skala twarzy i dystans" },
        status: "missing",
        deltaText: "—",
        detail: {
          en: "Front landmark span is too small to compare face scale reliably.",
          pl: "Rozstaw punktów na widoku przednim jest zbyt mały do wiarygodnego porównania skali.",
        },
        penalty: 10,
      };
    } else {
      const relDelta = Math.abs(ratioA - ratioB) / maxRatio;
      const deltaText = `${(relDelta * 100).toFixed(1)}%`;
      if (relDelta <= 0.08 + BOUNDARY_EPS) {
        scaleCheck = {
          id: "scale",
          label: { en: "Face scale & distance", pl: "Skala twarzy i dystans" },
          status: "pass",
          deltaText,
          detail: {
            en: "Face scale in the frame matches closely across both front photos.",
            pl: "Skala twarzy w kadrze jest bardzo zbliżona na obu zdjęciach przednich.",
          },
          penalty: 0,
        };
      } else if (relDelta <= 0.18 + BOUNDARY_EPS) {
        scaleCheck = {
          id: "scale",
          label: { en: "Face scale & distance", pl: "Skala twarzy i dystans" },
          status: "warn",
          deltaText,
          detail: {
            en: "Moderate scale shift — slight camera distance or crop changes can nudge width ratios.",
            pl: "Umiarkowana zmiana skali — niewielka różnica dystansu lub kadru może wpływać na proporcje szerokości.",
          },
          penalty: 18,
        };
      } else {
        scaleCheck = {
          id: "scale",
          label: { en: "Face scale & distance", pl: "Skala twarzy i dystans" },
          status: "fail",
          deltaText,
          detail: {
            en: "Large scale gap — possible lens distortion, close-up perspective shift, or heavy crop difference.",
            pl: "Duża różnica skali — możliwe zniekształcenie obiektywu, inny dystans od kamery lub mocna zmiana kadru.",
          },
          penalty: 36,
        };
      }
    }
  }

  // 2. Head roll tilt (`roll`)
  const rollPair = pickSharedPair(leftFrontSet, rightFrontSet, ROLL_PAIRS);
  let rollCheck: ConsistencyCheck;
  if (!rollPair) {
    rollCheck = {
      id: "roll",
      label: { en: "Head tilt (roll)", pl: "Przechył głowy (roll)" },
      status: "missing",
      deltaText: "—",
      detail: {
        en: "Needs front eye landmarks on both analyses to compare head roll.",
        pl: "Wymaga punktów oczu na widoku przednim obu analiz, aby porównać przechył głowy.",
      },
      penalty: 8,
    };
  } else {
    const rollA =
      (Math.atan2(rollPair.leftB.y - rollPair.leftA.y, rollPair.leftB.x - rollPair.leftA.x) * 180) / Math.PI +
      (leftFrontDims?.rotation ?? 0);
    const rollB =
      (Math.atan2(rollPair.rightB.y - rollPair.rightA.y, rollPair.rightB.x - rollPair.rightA.x) * 180) / Math.PI +
      (rightFrontDims?.rotation ?? 0);
    const deltaDeg = Math.abs(normalizeSignedDeg(rollA - rollB));
    const deltaText = `${deltaDeg.toFixed(1)}°`;
    if (deltaDeg <= 2.5 + BOUNDARY_EPS) {
      rollCheck = {
        id: "roll",
        label: { en: "Head tilt (roll)", pl: "Przechył głowy (roll)" },
        status: "pass",
        deltaText,
        detail: {
          en: "Eye-line orientation matches cleanly between both photos.",
          pl: "Kąt linii oczu jest spójny na obu zdjęciach.",
        },
        penalty: 0,
      };
    } else if (deltaDeg <= 6 + BOUNDARY_EPS) {
      rollCheck = {
        id: "roll",
        label: { en: "Head tilt (roll)", pl: "Przechył głowy (roll)" },
        status: "warn",
        deltaText,
        detail: {
          en: "Mild head tilt difference — vertical ratios and symmetry are roll-sensitive.",
          pl: "Niewielka różnica przechyłu głowy — proporcje pionowe i symetria są wrażliwe na przechylenie.",
        },
        penalty: 14,
      };
    } else {
      rollCheck = {
        id: "roll",
        label: { en: "Head tilt (roll)", pl: "Przechył głowy (roll)" },
        status: "fail",
        deltaText,
        detail: {
          en: "Noticeable head tilt mismatch — level the camera or check eye landmarks before comparing deltas.",
          pl: "Wyraźna różnica przechyłu głowy — wypoziomuj kadr lub sprawdź punkty oczu przed oceną zmian.",
        },
        penalty: 28,
      };
    }
  }

  // 3. Framing / aspect ratio (`aspect`)
  const leftPrimaryDims = effectiveDimensions(findViewImage(left, "front") ?? left.images?.[0]);
  const rightPrimaryDims = effectiveDimensions(findViewImage(right, "front") ?? right.images?.[0]);
  let aspectCheck: ConsistencyCheck;
  if (!leftPrimaryDims || !rightPrimaryDims) {
    aspectCheck = {
      id: "aspect",
      label: { en: "Framing & aspect ratio", pl: "Kadr i proporcje obrazu" },
      status: "missing",
      deltaText: "—",
      detail: {
        en: "Primary image dimensions are missing on at least one analysis.",
        pl: "Brak wymiarów zdjęcia głównego w co najmniej jednej analizie.",
      },
      penalty: 6,
    };
  } else {
    const aspectA = leftPrimaryDims.width / leftPrimaryDims.height;
    const aspectB = rightPrimaryDims.width / rightPrimaryDims.height;
    const relDelta = Math.abs(aspectA - aspectB) / Math.max(aspectA, aspectB);
    const deltaText = `${(relDelta * 100).toFixed(1)}%`;
    if (relDelta <= 0.08 + BOUNDARY_EPS) {
      aspectCheck = {
        id: "aspect",
        label: { en: "Framing & aspect ratio", pl: "Kadr i proporcje obrazu" },
        status: "pass",
        deltaText,
        detail: {
          en: "Image proportions and orientation match closely.",
          pl: "Proporcje i orientacja kadru są bardzo spójne.",
        },
        penalty: 0,
      };
    } else if (relDelta <= 0.22 + BOUNDARY_EPS) {
      aspectCheck = {
        id: "aspect",
        label: { en: "Framing & aspect ratio", pl: "Kadr i proporcje obrazu" },
        status: "warn",
        deltaText,
        detail: {
          en: "Aspect ratio differs moderately — check whether one photo was cropped differently.",
          pl: "Proporcje obrazu różnią się umiarkowanie — sprawdź, czy jedno zdjęcie nie było inaczej przycięte.",
        },
        penalty: 10,
      };
    } else {
      aspectCheck = {
        id: "aspect",
        label: { en: "Framing & aspect ratio", pl: "Kadr i proporcje obrazu" },
        status: "fail",
        deltaText,
        detail: {
          en: "Strong framing mismatch (such as portrait vs landscape or tight crop) reduces comparability.",
          pl: "Duża różnica proporcji kadru (np. pion vs poziom lub ciasne przycięcie) obniża porównywalność.",
        },
        penalty: 22,
      };
    }
  }

  // 4. View coverage parity (`coverage`)
  const leftViews = VIEWS.filter((view) => hasViewData(left, view));
  const rightViews = VIEWS.filter((view) => hasViewData(right, view));
  const sharedViews = VIEWS.filter((view) => leftViews.includes(view) && rightViews.includes(view));
  const unionViews = VIEWS.filter((view) => leftViews.includes(view) || rightViews.includes(view));
  const missingViews = unionViews.filter((view) => !sharedViews.includes(view));

  let coverageCheck: ConsistencyCheck;
  if (sharedViews.length === 0) {
    coverageCheck = {
      id: "coverage",
      label: { en: "View coverage parity", pl: "Spójność ujęć" },
      status: "fail",
      deltaText: unionViews.length === 0 ? "0/0" : `0/${unionViews.length}`,
      detail: {
        en:
          unionViews.length === 0
            ? "Neither analysis has photos or landmarks recorded yet."
            : "No overlapping views between the left and right analyses.",
        pl:
          unionViews.length === 0
            ? "Żadna z analiz nie zawiera jeszcze zdjęć ani punktów."
            : "Brak wspólnych ujęć między lewą a prawą analizą.",
      },
      penalty: 30,
    };
  } else if (sharedViews.length === unionViews.length) {
    coverageCheck = {
      id: "coverage",
      label: { en: "View coverage parity", pl: "Spójność ujęć" },
      status: "pass",
      deltaText: `${sharedViews.length}/${unionViews.length}`,
      detail: {
        en: `Both analyses cover the same views (${joinViewNames(sharedViews, "en")}).`,
        pl: `Obie analizy obejmują te same ujęcia (${joinViewNames(sharedViews, "pl")}).`,
      },
      penalty: 0,
    };
  } else {
    coverageCheck = {
      id: "coverage",
      label: { en: "View coverage parity", pl: "Spójność ujęć" },
      status: "warn",
      deltaText: `${sharedViews.length}/${unionViews.length}`,
      detail: {
        en: `Partial view overlap — missing on one side: ${joinViewNames(missingViews, "en")}.`,
        pl: `Częściowe pokrycie ujęć — brakuje po jednej stronie: ${joinViewNames(missingViews, "pl")}.`,
      },
      penalty: 14,
    };
  }

  const checks: ConsistencyCheck[] = [scaleCheck, rollCheck, aspectCheck, coverageCheck];
  const penaltySum = checks.reduce((sum, check) => sum + check.penalty, 0);
  const score = clamp(Math.round(100 - penaltySum), 0, 100);
  const nonMissingGeometryCount = [scaleCheck, rollCheck, aspectCheck].filter(
    (check) => check.status !== "missing",
  ).length;
  const comparable = nonMissingGeometryCount >= 2 && sharedViews.length > 0;
  const grade: ConsistencyGrade = score >= 80 && comparable ? "high" : score >= 55 ? "moderate" : "low";

  const summary = !comparable
    ? {
        en: "Insufficient matching front geometry to confirm standardization — add front photos and landmarks to both sides.",
        pl: "Za mało wspólnej geometrii widoku przedniego, aby potwierdzić spójność — dodaj zdjęcia przednie i punkty po obu stronach.",
      }
    : grade === "high"
      ? {
          en: "High photo consistency — framing, scale, head roll, and views align closely, so deltas reflect real changes.",
          pl: "Wysoka spójność zdjęć — kadr, skala, przechył i ujęcia są dobrze dopasowane, więc zmiany odzwierciedlają realny postęp.",
        }
      : grade === "moderate"
        ? {
            en: "Moderate photo consistency — minor framing, roll, or view differences may explain small score shifts.",
            pl: "Umiarkowana spójność zdjęć — drobne różnice kadru, przechyłu lub ujęć mogą wyjaśniać niewielkie wahania wyniku.",
          }
        : {
            en: "Low photo consistency — large scale, head tilt, or view gaps likely distort score comparisons.",
            pl: "Niska spójność zdjęć — duże różnice skali, przechyłu głowy lub ujęć prawdopodobnie zniekształcają porównanie wyników.",
          };

  return {
    score,
    grade,
    comparable,
    checks,
    summary,
  };
};
