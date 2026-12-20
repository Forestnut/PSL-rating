import { SCORE_BAND_LABEL, type ScoreBand } from "@facelab/domain/metrics/reference";
import type { Locale } from "./i18n";

/**
 * Clean Polish display names for every registered facial measurement in `@facelab/domain`.
 * Keeps internal IDs and English defaults intact for scoring, exports, and English locale.
 */
export const METRIC_LABELS_PL: Readonly<Record<string, string>> = {
  // Front harmony & symmetry (front.ts)
  "harmony.thirds.upper": "Górna tercja twarzy",
  "harmony.thirds.middle": "Środkowa tercja twarzy",
  "harmony.thirds.lower": "Dolna tercja twarzy",
  "harmony.thirds.balance": "Równowaga tercji twarzy",
  "harmony.faceHeightWidth": "Stosunek wysokości do szerokości twarzy",
  "harmony.morphologicalFaceIndex": "Morfologiczny indeks twarzy",
  "harmony.fwhr": "Proporcja szerokości do wysokości twarzy (fWHR)",
  "harmony.midfaceRatio": "Proporcja środkowego piętra twarzy",
  "harmony.lowerThirdProportion": "Dolna tercja: proporcja warg do brody",
  "harmony.chinToPhiltrum": "Stosunek wysokości brody do rynienki podnosowej",
  "harmony.noseLength": "Długość nosa względem środkowej tercji",
  "harmony.fifths.balance": "Równowaga piątych części twarzy",
  "harmony.intercanthalEyeWidth": "Odległość między oczami do szerokości oka",
  "harmony.eyeSeparation": "Rozstaw źrenic do szerokości twarzy",
  "harmony.eyeWidth": "Szerokość oka do szerokości twarzy",
  "harmony.eyeAspect": "Stosunek wysokości do szerokości oka",
  "harmony.canthalTilt": "Nachylenie kącików oczu",
  "harmony.browLength": "Długość brwi do szerokości twarzy",
  "harmony.browTilt": "Nachylenie brwi",
  "harmony.browEyeHeight": "Odległość brwi od oka",
  "harmony.noseWidthFace": "Szerokość nosa do szerokości twarzy",
  "harmony.noseWidthIntercanthal": "Szerokość nosa do odstępu między oczami",
  "harmony.nasalIndex": "Proporcja szerokości do długości nosa",
  "harmony.mouthNoseWidth": "Szerokość ust do szerokości nosa",
  "harmony.mouthFaceWidth": "Szerokość ust do szerokości twarzy",
  "harmony.lipRatio": "Stosunek górnej do dolnej wargi",
  "harmony.lipFullness": "Pełność warg do szerokości twarzy",
  "harmony.bizygomaticWidth": "Szerokość kości policzkowych do wysokości twarzy",
  "harmony.bigonialWidth": "Szerokość żuchwy do kości policzkowych",
  "symmetry.overall": "Ogólna symetria twarzy",

  // Side profile (side.ts)
  "profile.facialConvexity": "Wypukłość profilu twarzy",
  "profile.nasofrontal": "Kąt nosowo-czołowy",
  "profile.nasolabial": "Kąt nosowo-wargowy",
  "profile.mentolabial": "Kąt wargowo-bródkowy",
  "profile.nasofacial": "Kąt nosowo-twarzowy",
  "profile.noseProjection": "Projekcja nosa do jego długości",
  "profile.gonialAngle": "Kąt żuchwy (gonialny)",
  "profile.mandibularPlaneAngle": "Kąt nachylenia podstawy żuchwy",
  "profile.facialPlaneAngle": "Kąt płaszczyzny twarzy",
  "profile.chinProjection": "Wysunięcie brody",
  "profile.eLineUpper": "Górna warga względem linii E",
  "profile.eLineLower": "Dolna warga względem linii E",
  "profile.hAngle": "Kąt Holdawaya (linia H)",
  "profile.zAngle": "Kąt Merrifielda (kąt Z)",
  "profile.cervicomentalAngle": "Kąt szyjno-bródkowy",
  "profile.ramusHeight": "Wysokość gałęzi do długości żuchwy",
  "profile.jawLength": "Długość żuchwy do dolnej tercji",
  "profile.foreheadSlope": "Nachylenie czoła",

  // Angularity (angularity.ts)
  "angularity.jawContourAngle": "Kąt konturu żuchwy",
  "angularity.jawSilhouetteAngle": "Prostolinijność linii żuchwy",
  "angularity.jawTaper": "Zwężenie żuchwy",
  "angularity.malarProjection": "Wyrazistość kości policzkowych",
  "angularity.mandibleHeight": "Wysokość żuchwy do wysokości twarzy",
  "angularity.chinHeightShare": "Udział brody w dolnej tercji",
  "angularity.jawSlope": "Nachylenie linii żuchwy",

  // Dimorphism (dimorphism.ts)
  "dimorphism.bigonialRatio": "Szerokość żuchwy (kątowa do policzkowej)",
  "dimorphism.fwhr": "Proporcja szerokości do wysokości twarzy (fWHR)",
  "dimorphism.gonialAngle": "Kąt żuchwy (gonialny)",
  "dimorphism.mandibularPlaneAngle": "Kąt nachylenia podstawy żuchwy",
  "dimorphism.ramusRatio": "Stosunek gałęzi do trzonu żuchwy",
  "dimorphism.chinProjection": "Projekcja brody",
  "dimorphism.nasalIndex": "Indeks nosowy",
  "dimorphism.lipFullness": "Pełność warg do szerokości twarzy",
  "dimorphism.jawTaper": "Zwężenie żuchwy",
  "dimorphism.browRidge": "Projekcja łuku brwiowego",

  // Extended metrics & regional symmetry (extensions.ts)
  "harmony.thirds.upperToMiddle": "Stosunek górnej do środkowej tercji",
  "harmony.thirds.middleToLower": "Stosunek środkowej do dolnej tercji",
  "harmony.fifths.intercanthal": "Odstęp między oczami do szerokości twarzy",
  "harmony.eyeWidthFace": "Szerokość oka do szerokości twarzy",
  "harmony.palpebralHeight": "Otwarcie powieki (wysokość do szerokości)",
  "harmony.interpupillaryFace": "Rozstaw źrenic do szerokości twarzy",
  "harmony.noseToMouthWidth": "Szerokość nosa do szerokości ust",
  "harmony.mouthEyeWidth": "Szerokość ust do szerokości oka",
  "harmony.philtrumShare": "Długość rynienki podnosowej w dolnej twarzy",
  "harmony.upperLipShare": "Wysokość górnej wargi w dolnej twarzy",
  "harmony.chinShare": "Wysokość brody w dolnej twarzy",
  "harmony.malarWidth": "Szerokość policzków do kości jarzmowych",
  "harmony.chinWidth": "Szerokość brody do szerokości twarzy",
  "harmony.browSpan": "Rozpiętość brwi do szerokości twarzy",
  "harmony.browPeakPosition": "Położenie łuku brwi",
  "profile.nasalTipAngle": "Kąt czubka nosa",
  "profile.noseHeightShare": "Wysokość nosa do wysokości twarzy",
  "profile.upperLipShareSide": "Wysokość górnej wargi (profil)",
  "profile.chinHeightShareSide": "Wysokość brody w dolnej twarzy (profil)",
  "profile.mentolabialDepth": "Głębokość bruzdy wargowo-bródkowej",
  "profile.submentalShare": "Długość podbródka do dolnej twarzy",
  "profile.foreheadDepth": "Projekcja czoła",
  "profile.orbitotragionSpan": "Odcinek oczodół–ucho do długości żuchwy",
  "profile.cheekDepth": "Głębokość policzka do wysokości twarzy",
  "symmetry.eyes": "Symetria oczu",
  "symmetry.brows": "Symetria brwi",
  "symmetry.nose": "Symetria nosa",
  "symmetry.mouth": "Symetria ust",
  "symmetry.jaw": "Symetria żuchwy",
};

export const METRIC_GROUP_LABELS_PL: Readonly<Record<string, string>> = {
  "Facial thirds": "Tercje twarzy",
  "Overall proportions": "Proporcje ogólne",
  Overall: "Ogólne",
  "Facial fifths": "Piąte części twarzy",
  Eyes: "Oczy",
  Brows: "Brwi",
  Nose: "Nos",
  Mouth: "Usta",
  Lips: "Wargi",
  Jaw: "Żuchwa",
  "Jaw & chin": "Żuchwa i broda",
  Mandible: "Żuchwa",
  Chin: "Broda",
  "Chin & lips": "Broda i wargi",
  Cheekbones: "Kości policzkowe",
  Symmetry: "Symetria",
  "Regional symmetry": "Symetria obszarów",
  "Profile contour": "Kontur profilu",
  "Submental & neck": "Podbródek i szyja",
  Submental: "Podbródek",
  Forehead: "Czoło",
  "Skull base": "Podstawa czaszki",
  "Vertical proportions": "Proporcje pionowe",
  "Horizontal proportions": "Proporcje poziome",
  "Nose & mouth": "Nos i usta",
  Custom: "Własne",
};

export const PILLAR_LABELS_PL: Readonly<Record<string, string>> = {
  "harmony.front.balance": "Harmonia przodu",
  "harmony.front.window": "Harmonia przodu (okno)",
  "harmony.side": "Harmonia profilu",
  angularity: "Wyrazistość rysów",
  dimorphism: "Dymorfizm",
  symmetry: "Symetria",
  features: "Cechy twarzy",
  proportion: "Proporcje",
  custom: "Własne metryki",
  "Front harmony": "Harmonia przodu",
  "Front harmony — window": "Harmonia przodu (okno)",
  "Side harmony": "Harmonia profilu",
  Angularity: "Wyrazistość rysów",
  Dimorphism: "Dymorfizm",
  Symmetry: "Symetria",
  Features: "Cechy twarzy",
  Proportions: "Proporcje",
  "Custom metrics": "Własne metryki",
  Jawline: "Linia żuchwy",
  Chin: "Broda",
  Cheekbones: "Kości policzkowe",
  Eyes: "Oczy",
  Brows: "Brwi",
  Nose: "Nos",
  Lips: "Wargi",
  Midface: "Środkowa część twarzy",
  Skin: "Skóra",
  Hair: "Włosy",
};

export const SCORE_BAND_LABELS_PL: Readonly<Record<ScoreBand, string>> = {
  optimal: "W normie",
  near: "Blisko normy",
  off: "Poza normą",
  far: "Wyraźne odchylenie",
};

export const localizeMetricLabel = (metricId: string, fallback: string, locale: Locale): string => {
  if (locale !== "pl") return fallback;
  return METRIC_LABELS_PL[metricId] ?? fallback;
};

export const localizeMetricGroup = (group: string, locale: Locale): string => {
  if (locale !== "pl") return group;
  return METRIC_GROUP_LABELS_PL[group] ?? PILLAR_LABELS_PL[group] ?? group;
};

export const localizePillarLabel = (idOrLabel: string, fallback: string, locale: Locale): string => {
  if (locale !== "pl") return fallback;
  return PILLAR_LABELS_PL[idOrLabel] ?? PILLAR_LABELS_PL[fallback] ?? fallback;
};

export const localizeScoreBand = (band: ScoreBand, locale: Locale): string =>
  locale === "pl" ? SCORE_BAND_LABELS_PL[band] : SCORE_BAND_LABEL[band];
