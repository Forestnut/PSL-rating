/**
 * What a person can realistically do about a measurement.
 *
 * This is a deliberately modest, hand-written table, not a prediction. For each metric it says how
 * changeable the measurement is (`changeability`), how far it can realistically move
 * (`reach`, a fraction of the reference band's width), and which everyday areas touch it. Anything
 * that rests on bone or on the shape of cartilage is `fixed`: FaceLab has no plan for it and says so.
 *
 * Nothing here is medical advice. Surgery, injectables, devices and supplements are never suggested.
 */

/** `adjustable`: everyday habits move it; `partly`: soft tissue, posture or capture move it a little; `fixed`: skeletal. */
export type Changeability = "adjustable" | "partly" | "fixed";

export const CHANGEABILITY_LABEL: Record<Changeability, string> = {
  adjustable: "Adjustable",
  partly: "Partly adjustable",
  fixed: "Mostly fixed",
};

export const CHANGEABILITY_HINT: Record<Changeability, string> = {
  adjustable: "Everyday choices such as grooming or how the photo is taken can move this.",
  partly: "Soft tissue, posture or photo capture can shift it a little. Expect small changes.",
  fixed: "Set mostly by bone or cartilage. Nothing in an everyday plan changes it.",
};

export type AreaId =
  | "brows"
  | "hairstyle"
  | "facial-hair"
  | "leanness"
  | "skin-sleep"
  | "posture"
  | "photo-capture"
  | "eyewear"
  | "relaxed-face";

export interface ImprovementArea {
  id: AreaId;
  title: string;
  /** What to do, in one or two plain sentences. */
  detail: string;
  /**
   * `measured`: the next photograph would really measure differently. `perceived`: the geometry stays,
   * only how the face reads changes (a hairstyle does not move the jaw).
   */
  effect: "measured" | "perceived";
  /** A limit worth saying out loud next to the advice. */
  caution?: string;
}

export const AREAS: Record<AreaId, ImprovementArea> = {
  brows: {
    id: "brows",
    title: "Brow grooming and shape",
    detail:
      "Tidy the lower edge, keep the natural length, and keep the tail at or slightly above the inner end. Do not over-thin: brows grow back slowly.",
    effect: "measured",
    caution: "Small, careful steps. A barber or brow professional can show you a shape before you commit.",
  },
  hairstyle: {
    id: "hairstyle",
    title: "Hairstyle and hairline framing",
    detail:
      "A cut that frames the forehead and sides can change which proportions read first. Try a few lengths and parts on photos before cutting.",
    effect: "perceived",
  },
  "facial-hair": {
    id: "facial-hair",
    title: "Beard or stubble shaping",
    detail:
      "A clean neckline and a short, even beard can sharpen the jaw outline in a photograph; a patchy or heavy beard hides it.",
    effect: "perceived",
  },
  leanness: {
    id: "leanness",
    title: "Overall leanness",
    detail:
      "If you carry excess weight, steady, sensible weight loss makes the lower face and neck look more defined. This is not a target to chase if you are already at a healthy weight.",
    effect: "measured",
    caution:
      "Not medical advice. Talk to a doctor before changing your diet or weight, and never use a face score as the reason.",
  },
  "skin-sleep": {
    id: "skin-sleep",
    title: "Skin, sleep and puffiness",
    detail:
      "Regular sleep, hydration, sun protection and a simple skin routine reduce puffiness and make the eye area read as more open.",
    effect: "measured",
  },
  posture: {
    id: "posture",
    title: "Neck and head posture",
    detail:
      "A neutral head position (ears over shoulders, chin level) keeps the jaw and neck lines from collapsing. Check it against a wall or a mirror.",
    effect: "measured",
  },
  "photo-capture": {
    id: "photo-capture",
    title: "Retake the photograph",
    detail:
      "Shoot at eye level from about 1.5 m with a zoomed lens, head level and square to the camera, even light. Much of what looks like asymmetry or odd proportions is the angle of the photo.",
    effect: "measured",
  },
  eyewear: {
    id: "eyewear",
    title: "Glasses frame choice",
    detail:
      "Frames shift where the eye area and brow line read. Pick a width close to your face width and a top edge that follows the brow.",
    effect: "perceived",
  },
  "relaxed-face": {
    id: "relaxed-face",
    title: "Relaxed, neutral expression",
    detail:
      "Let the jaw and lips rest. A held smile or tension changes mouth, lip and cheek measurements; photograph a neutral face.",
    effect: "measured",
  },
};

export interface LeverRule {
  ids: readonly string[];
  changeability: Changeability;
  /** How far the value can realistically move, as a fraction of the reference width. 0 for `fixed`. */
  reach: number;
  areas: readonly AreaId[];
  /** One sentence on why, for a measurement the person cannot change. */
  note?: string;
}

const FIXED_BONE = "Set mostly by bone structure. Only a qualified clinician can say whether anything could change it.";
const FIXED_CARTILAGE = "Set mostly by bone and cartilage. An everyday plan does not change it.";

export const LEVER_RULES: readonly LeverRule[] = [
  {
    ids: [
      "harmony.browLength",
      "harmony.browTilt",
      "harmony.browEyeHeight",
      "harmony.browSpan",
      "harmony.browPeakPosition",
    ],
    changeability: "adjustable",
    reach: 0.6,
    areas: ["brows", "photo-capture"],
  },
  { ids: ["symmetry.brows"], changeability: "adjustable", reach: 0.6, areas: ["brows", "photo-capture"] },
  {
    ids: ["harmony.thirds.upper", "harmony.thirds.upperToMiddle", "profile.foreheadDepth"],
    changeability: "partly",
    reach: 0.2,
    areas: ["hairstyle", "photo-capture"],
  },
  {
    ids: [
      "harmony.thirds.middle",
      "harmony.thirds.lower",
      "harmony.thirds.balance",
      "harmony.thirds.middleToLower",
      "harmony.faceHeightWidth",
      "harmony.midfaceRatio",
    ],
    changeability: "partly",
    reach: 0.2,
    areas: ["photo-capture", "hairstyle", "leanness"],
  },
  {
    ids: [
      "harmony.fwhr",
      "harmony.bizygomaticWidth",
      "dimorphism.fwhr",
      "angularity.malarProjection",
      "harmony.malarWidth",
    ],
    changeability: "partly",
    reach: 0.25,
    areas: ["leanness", "photo-capture"],
  },
  {
    ids: [
      "harmony.bigonialWidth",
      "dimorphism.bigonialRatio",
      "angularity.jawContourAngle",
      "angularity.jawSilhouetteAngle",
      "angularity.jawTaper",
      "dimorphism.jawTaper",
      "angularity.jawSlope",
      "angularity.mandibleHeight",
    ],
    changeability: "partly",
    reach: 0.3,
    areas: ["leanness", "facial-hair", "posture", "photo-capture"],
  },
  {
    ids: ["profile.cervicomentalAngle", "profile.submentalShare", "profile.mentolabialDepth", "profile.mentolabial"],
    changeability: "partly",
    reach: 0.35,
    areas: ["posture", "leanness"],
  },
  { ids: ["profile.facialPlaneAngle"], changeability: "partly", reach: 0.3, areas: ["posture", "photo-capture"] },
  {
    ids: ["harmony.eyeAspect", "harmony.palpebralHeight"],
    changeability: "partly",
    reach: 0.3,
    areas: ["skin-sleep", "eyewear", "relaxed-face"],
  },
  {
    ids: [
      "harmony.lipRatio",
      "harmony.lipFullness",
      "dimorphism.lipFullness",
      "harmony.upperLipShare",
      "harmony.philtrumShare",
    ],
    changeability: "partly",
    reach: 0.2,
    areas: ["relaxed-face", "skin-sleep"],
  },
  {
    ids: ["harmony.fifths.balance", "harmony.mouthFaceWidth", "harmony.mouthNoseWidth", "harmony.mouthEyeWidth"],
    changeability: "partly",
    reach: 0.15,
    areas: ["relaxed-face", "photo-capture"],
  },
  {
    ids: ["symmetry.overall", "symmetry.eyes", "symmetry.nose", "symmetry.mouth", "symmetry.jaw"],
    changeability: "partly",
    reach: 0.5,
    areas: ["photo-capture", "posture", "relaxed-face"],
    note: "A lot of measured asymmetry is head tilt and angle in the photo.",
  },
];

const FIXED_IDS_BONE = new Set([
  "profile.gonialAngle",
  "dimorphism.gonialAngle",
  "profile.mandibularPlaneAngle",
  "dimorphism.mandibularPlaneAngle",
  "profile.ramusHeight",
  "dimorphism.ramusRatio",
  "profile.jawLength",
  "profile.chinProjection",
  "dimorphism.chinProjection",
  "profile.facialConvexity",
  "profile.nasofrontal",
  "profile.foreheadSlope",
  "dimorphism.browRidge",
  "angularity.chinHeightShare",
  "harmony.chinShare",
  "harmony.chinWidth",
  "harmony.chinToPhiltrum",
  "harmony.lowerThirdProportion",
  "profile.chinHeightShareSide",
  "profile.orbitotragionSpan",
  "profile.cheekDepth",
]);

export interface Lever {
  metricId: string;
  changeability: Changeability;
  reach: number;
  areas: readonly ImprovementArea[];
  note?: string;
}

const RULE_BY_ID = new Map<string, LeverRule>();
for (const rule of LEVER_RULES) for (const id of rule.ids) RULE_BY_ID.set(id, rule);

/** The lever of a metric. Anything not listed is treated as fixed: nothing is promised by default. */
export const leverFor = (metricId: string): Lever => {
  const rule = RULE_BY_ID.get(metricId);
  if (rule) {
    return {
      metricId,
      changeability: rule.changeability,
      reach: rule.reach,
      areas: rule.areas.map((id) => AREAS[id]),
      note: rule.note,
    };
  }
  return {
    metricId,
    changeability: "fixed",
    reach: 0,
    areas: [],
    note: FIXED_IDS_BONE.has(metricId) ? FIXED_BONE : FIXED_CARTILAGE,
  };
};
