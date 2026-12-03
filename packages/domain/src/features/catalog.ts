/**
 * Feature assessment catalogue.
 *
 * Everything in this file describes a quality that landmark geometry *cannot* measure: skin,
 * grooming, soft-tissue definition, dental display. Each feature therefore has an explicit rating
 * scale with written anchors, and every stored rating records whether a human or a vision model
 * produced it. No feature is ever presented as a measurement.
 */
import type { EvidenceLevel } from "../metrics/reference";

export type FeatureCategory =
  "skin" | "underEye" | "eyes" | "brows" | "nose" | "lips" | "teeth" | "hair" | "jawline" | "symmetry";

export const FEATURE_CATEGORY_LABEL: Record<FeatureCategory, string> = {
  skin: "Skin",
  underEye: "Under-eye area",
  eyes: "Eyes",
  brows: "Brows",
  nose: "Nose",
  lips: "Lips",
  teeth: "Teeth & smile",
  hair: "Hair",
  jawline: "Jawline & soft tissue",
  symmetry: "Facial symmetry",
};

export interface RatingAnchor {
  value: number;
  label: string;
}

export interface FeatureDef {
  id: string;
  label: string;
  category: FeatureCategory;
  description: string;
  /** Concrete things to inspect, shown to the user and to vision models. */
  lookFor: readonly string[];
  /** Anchor descriptions for the 0–100 rating scale. */
  anchors: readonly RatingAnchor[];
  evidence: EvidenceLevel;
  /** Guidance injected into vision-model prompts. */
  aiHint: string;
  /** Where on the face the model should attend (used to crop the AI request). */
  region: "full" | "upper" | "mid" | "lower" | "eyes" | "mouth" | "jaw" | "skin";
  weight: number;
  /** Quality domains affected; used by recommendation and plan generation. */
  domains: readonly ("skincare" | "grooming" | "haircare" | "dental" | "lifestyle" | "clinical")[];
}

const S = (value: number, label: string): RatingAnchor => ({ value, label });

const STANDARD_ANCHORS: readonly RatingAnchor[] = [
  S(0, "Marked concern"),
  S(25, "Noticeable"),
  S(50, "Average"),
  S(75, "Good"),
  S(100, "Excellent"),
];

const PRESENCE_ANCHORS: readonly RatingAnchor[] = [
  S(0, "Absent"),
  S(25, "Faint"),
  S(50, "Moderate"),
  S(75, "Strong"),
  S(100, "Very strong"),
];

export const FEATURES: readonly FeatureDef[] = [
  // ------------------------------------------------------------------------- skin
  {
    id: "skin.clarity",
    label: "Skin clarity (acne & blemishes)",
    category: "skin",
    description: "Presence and severity of active inflammatory lesions and blemishes.",
    lookFor: [
      "Active papules or pustules",
      "Cystic lesions",
      "Post-inflammatory redness",
      "Blemish frequency across the face",
    ],
    anchors: [
      S(0, "Widespread active acne"),
      S(25, "Several active lesions"),
      S(50, "Occasional blemishes"),
      S(75, "Mostly clear"),
      S(100, "Clear skin"),
    ],
    evidence: "established",
    aiHint:
      "Count and grade visible inflammatory lesions. Distinguish active inflammation from flat post-inflammatory marks.",
    region: "skin",
    weight: 1,
    domains: ["skincare", "clinical"],
  },
  {
    id: "skin.uniformity",
    label: "Tone uniformity",
    category: "skin",
    description: "Evenness of skin tone across the face — redness, hyperpigmentation and colour banding.",
    lookFor: [
      "Cheek redness",
      "Perioral or periorbital darkening",
      "Patchy pigmentation",
      "Sun-exposed colour differences",
    ],
    anchors: STANDARD_ANCHORS,
    evidence: "contested",
    aiHint: "Assess colour evenness only. Ignore lighting gradients from the photograph's own illumination.",
    region: "skin",
    weight: 0.9,
    domains: ["skincare"],
  },
  {
    id: "skin.texture",
    label: "Skin texture",
    category: "skin",
    description: "Surface smoothness — roughness, enlarged pores and textural irregularity.",
    lookFor: ["Visible pore size", "Roughness on cheeks", "Fine bumps", "Texture in the T-zone"],
    anchors: STANDARD_ANCHORS,
    evidence: "contested",
    aiHint: "Judge texture from specular highlights and shadow detail. Be conservative at low resolution.",
    region: "skin",
    weight: 0.8,
    domains: ["skincare"],
  },
  {
    id: "skin.scarring",
    label: "Scarring",
    category: "skin",
    description: "Atrophic or hypertrophic scarring, including acne scarring.",
    lookFor: ["Ice-pick or boxcar scars", "Rolling scars", "Hypertrophic marks", "Scars on cheeks and temples"],
    anchors: PRESENCE_ANCHORS,
    evidence: "established",
    aiHint: "Differentiate textural shadow from true scar depth. Report confidence with the rating.",
    region: "skin",
    weight: 0.7,
    domains: ["skincare", "clinical"],
  },
  {
    id: "skin.radiance",
    label: "Radiance & hydration",
    category: "skin",
    description: "Light reflection and apparent skin hydration — dull versus luminous.",
    lookFor: ["Specular sheen", "Dullness", "Flaking", "Overall luminosity"],
    anchors: STANDARD_ANCHORS,
    evidence: "heuristic",
    aiHint:
      "Note that oily shine and healthy radiance look similar; describe what you see rather than inferring skin type.",
    region: "skin",
    weight: 0.5,
    domains: ["skincare", "lifestyle"],
  },
  // ------------------------------------------------------------------------- under-eye
  {
    id: "underEye.darkCircles",
    label: "Dark circles",
    category: "underEye",
    description: "Darkening of the infraorbital region relative to surrounding skin.",
    lookFor: ["Pigmentary darkening", "Vascular blue/purple tone", "Shadow from tear-trough depth"],
    anchors: PRESENCE_ANCHORS,
    evidence: "contested",
    aiHint: "Separate pigmentation from cast shadow. Overhead lighting exaggerates dark circles.",
    region: "eyes",
    weight: 1,
    domains: ["skincare", "lifestyle"],
  },
  {
    id: "underEye.puffiness",
    label: "Under-eye puffiness",
    category: "underEye",
    description: "Infraorbital oedema or visible fat pads producing a bulge.",
    lookFor: ["Lower-lid bulge", "Fluid retention", "Malar mound", "Difference between eyes"],
    anchors: PRESENCE_ANCHORS,
    evidence: "contested",
    aiHint: "Distinguish puffiness from a shadow line at the tear trough.",
    region: "eyes",
    weight: 0.8,
    domains: ["skincare", "lifestyle"],
  },
  {
    id: "underEye.tearTrough",
    label: "Tear-trough hollowing",
    category: "underEye",
    description: "Depth of the groove between the lower lid and the cheek.",
    lookFor: ["Shadow line under the lid", "Volume loss", "Cheek-lid junction"],
    anchors: STANDARD_ANCHORS,
    evidence: "contested",
    aiHint: "Look for a defined diagonal shadow running from the inner corner outward.",
    region: "eyes",
    weight: 0.6,
    domains: ["skincare", "clinical"],
  },
  // ------------------------------------------------------------------------- eyes
  {
    id: "eyes.aperture",
    label: "Eye aperture",
    category: "eyes",
    description: "Vertical opening of the palpebral fissure and overall eye shape.",
    lookFor: ["Upper lid coverage of the iris", "Lower lid position", "Overall shape (almond, round, hooded)"],
    anchors: STANDARD_ANCHORS,
    evidence: "contested",
    aiHint: "Describe shape and aperture. Do not assume ethnicity-linked ideals.",
    region: "eyes",
    weight: 0.8,
    domains: [],
  },
  {
    id: "eyes.upperLidExposure",
    label: "Upper eyelid exposure",
    category: "eyes",
    description: "Visible lid space above the iris (a 'hunter' versus 'round' eye descriptor).",
    lookFor: ["Lid show above the iris", "Hooding", "Crease position"],
    anchors: [
      S(0, "No visible lid space"),
      S(25, "Minimal"),
      S(50, "Moderate"),
      S(75, "Pronounced"),
      S(100, "Extensive lid show"),
    ],
    evidence: "heuristic",
    aiHint: "Estimate the fraction of the upper lid visible with the eye in neutral gaze.",
    region: "eyes",
    weight: 0.5,
    domains: [],
  },
  {
    id: "eyes.scleralShow",
    label: "Scleral show",
    category: "eyes",
    description: "Visible sclera below the iris, often associated with lower-lid laxity.",
    lookFor: ["White below the iris", "Lower-lid descent", "Negative vector"],
    anchors: PRESENCE_ANCHORS,
    evidence: "established",
    aiHint: "Only report this when the eye is in neutral gaze and the head is level.",
    region: "eyes",
    weight: 0.6,
    domains: ["clinical"],
  },
  {
    id: "eyes.lashes",
    label: "Eyelashes",
    category: "eyes",
    description: "Length, density and curl of the lashes.",
    lookFor: ["Lash density", "Length", "Curl", "Gaps"],
    anchors: STANDARD_ANCHORS,
    evidence: "heuristic",
    aiHint: "Note mascara or lash enhancements if they are visible.",
    region: "eyes",
    weight: 0.3,
    domains: ["grooming"],
  },
  // ------------------------------------------------------------------------- brows
  {
    id: "brows.density",
    label: "Brow density",
    category: "brows",
    description: "Hair density and fullness across the brow.",
    lookFor: ["Sparse regions", "Tail density", "Medial density", "Visible skin through the brow"],
    anchors: STANDARD_ANCHORS,
    evidence: "heuristic",
    aiHint: "Distinguish sparse growth from a light hair colour or over-plucking.",
    region: "upper",
    weight: 0.8,
    domains: ["grooming"],
  },
  {
    id: "brows.shape",
    label: "Brow shape",
    category: "brows",
    description: "Arch, taper and tail direction, and how the shape frames the eye.",
    lookFor: ["Arch position", "Tail taper", "Straight versus curved", "Unibrow / gap"],
    anchors: STANDARD_ANCHORS,
    evidence: "heuristic",
    aiHint: "Describe the shape neutrally before judging harmony with the eye region.",
    region: "upper",
    weight: 0.8,
    domains: ["grooming"],
  },
  {
    id: "brows.symmetry",
    label: "Brow symmetry",
    category: "brows",
    description: "Left/right agreement in height, arch and tail.",
    lookFor: ["Height difference", "Arch mismatch", "Tail length difference"],
    anchors: STANDARD_ANCHORS,
    evidence: "contested",
    aiHint: "Compare the two brows side by side; ignore expression asymmetry.",
    region: "upper",
    weight: 0.6,
    domains: ["grooming"],
  },
  // ------------------------------------------------------------------------- nose
  {
    id: "nose.dorsum",
    label: "Dorsal contour",
    category: "nose",
    description: "Straightness of the nasal bridge and presence of a dorsal hump or deviation.",
    lookFor: ["Hump", "Deviation", "Bridge width", "Saddle"],
    anchors: STANDARD_ANCHORS,
    evidence: "heuristic",
    aiHint:
      "A profile or three-quarter view is required to judge the dorsum; state the limitation if only a front view is available.",
    region: "mid",
    weight: 0.9,
    domains: ["clinical"],
  },
  {
    id: "nose.tipDefinition",
    label: "Tip definition",
    category: "nose",
    description: "Refinement of the nasal tip — bulbous versus defined.",
    lookFor: ["Tip highlight", "Alar cartilage definition", "Boxiness"],
    anchors: STANDARD_ANCHORS,
    evidence: "heuristic",
    aiHint: "Judge from specular highlights on the tip, not from overall nose size.",
    region: "mid",
    weight: 0.7,
    domains: [],
  },
  {
    id: "nose.alarBase",
    label: "Alar base",
    category: "nose",
    description: "Width and flare of the nasal base relative to the rest of the face.",
    lookFor: ["Flare", "Width versus intercanthal distance", "Nostril show"],
    anchors: STANDARD_ANCHORS,
    evidence: "contested",
    aiHint: "Cross-check against the measured nose-width metrics rather than judging in isolation.",
    region: "mid",
    weight: 0.6,
    domains: [],
  },
  // ------------------------------------------------------------------------- lips
  {
    id: "lips.shape",
    label: "Lip shape",
    category: "lips",
    description: "Vermilion contour, cupid's bow definition and mouth corners.",
    lookFor: ["Cupid's bow", "Vermilion border clarity", "Corner position", "Asymmetry"],
    anchors: STANDARD_ANCHORS,
    evidence: "heuristic",
    aiHint: "Describe the contour. Do not rate in relation to filler use.",
    region: "mouth",
    weight: 0.8,
    domains: ["grooming"],
  },
  {
    id: "lips.hydration",
    label: "Lip condition",
    category: "lips",
    description: "Hydration, cracking and colour of the lips.",
    lookFor: ["Dryness", "Chapping", "Colour", "Peeling"],
    anchors: STANDARD_ANCHORS,
    evidence: "heuristic",
    aiHint: "Distinguish lip balm, gloss or makeup from the natural condition.",
    region: "mouth",
    weight: 0.4,
    domains: ["skincare"],
  },
  // ------------------------------------------------------------------------- teeth
  {
    id: "teeth.alignment",
    label: "Dental alignment",
    category: "teeth",
    description: "Straightness and spacing of the visible upper teeth.",
    lookFor: ["Crowding", "Rotation", "Spacing", "Midline alignment"],
    anchors: STANDARD_ANCHORS,
    evidence: "established",
    aiHint: "Only rate when teeth are visible. Say so explicitly when the mouth is closed.",
    region: "mouth",
    weight: 0.9,
    domains: ["dental"],
  },
  {
    id: "teeth.colour",
    label: "Tooth colour",
    category: "teeth",
    description: "Shade and evenness of the visible dentition.",
    lookFor: ["Shade", "Staining", "Evenness across teeth"],
    anchors: STANDARD_ANCHORS,
    evidence: "heuristic",
    aiHint: "Photographic white balance strongly affects perceived shade; state that limitation.",
    region: "mouth",
    weight: 0.6,
    domains: ["dental", "grooming"],
  },
  {
    id: "teeth.smile",
    label: "Smile character",
    category: "teeth",
    description: "How the smile frames the lower face — width, gingival display, commissure position.",
    lookFor: ["Smile width", "Gingival display", "Corner lift", "Buccal corridors"],
    anchors: STANDARD_ANCHORS,
    evidence: "heuristic",
    aiHint: "A relaxed neutral expression is the default; note if the subject is smiling.",
    region: "mouth",
    weight: 0.6,
    domains: ["dental"],
  },
  // ------------------------------------------------------------------------- hair
  {
    id: "hair.density",
    label: "Hair density",
    category: "hair",
    description: "Thickness and coverage of scalp hair.",
    lookFor: ["Scalp visibility", "Temple recession", "Crown density", "Overall thickness"],
    anchors: STANDARD_ANCHORS,
    evidence: "established",
    aiHint: "Judge from the hairline region. Distinguish styling from actual density.",
    region: "upper",
    weight: 0.8,
    domains: ["haircare", "clinical"],
  },
  {
    id: "hair.hairline",
    label: "Hairline",
    category: "hair",
    description: "Shape and integrity of the frontal hairline, including recession.",
    lookFor: ["Recession at temples", "Maturity of the hairline", "Density along the edge"],
    anchors: STANDARD_ANCHORS,
    evidence: "contested",
    aiHint: "Note that the measured trichion depends on the visible hairline, so hairstyle affects both.",
    region: "upper",
    weight: 0.7,
    domains: ["haircare"],
  },
  {
    id: "hair.texture",
    label: "Hair condition",
    category: "hair",
    description: "Health and appearance of the hair shaft — shine, frizz, dryness.",
    lookFor: ["Shine", "Frizz", "Split ends", "Product residue"],
    anchors: STANDARD_ANCHORS,
    evidence: "heuristic",
    aiHint: "Describe appearance only; hair health cannot be diagnosed from a photo.",
    region: "upper",
    weight: 0.4,
    domains: ["haircare"],
  },
  // ------------------------------------------------------------------------- jawline
  {
    id: "jaw.definition",
    label: "Jawline definition",
    category: "jawline",
    description: "Visibility and sharpness of the mandibular border against the neck and soft tissue.",
    lookFor: ["Shadow under the mandible", "Soft-tissue blur", "Gonial visibility", "Jaw-neck separation"],
    anchors: STANDARD_ANCHORS,
    evidence: "contested",
    aiHint: "Lighting direction determines whether a jawline shadow is visible — report lighting as a confounder.",
    region: "jaw",
    weight: 1,
    domains: ["lifestyle", "clinical"],
  },
  {
    id: "jaw.submental",
    label: "Submental fullness",
    category: "jawline",
    description: "Soft tissue under the chin and its effect on the cervicomental contour.",
    lookFor: ["Under-chin fullness", "Double contour", "Neck blending"],
    anchors: PRESENCE_ANCHORS,
    evidence: "contested",
    aiHint: "Head posture changes this substantially; assume neutral posture unless clearly otherwise.",
    region: "jaw",
    weight: 0.9,
    domains: ["lifestyle", "clinical"],
  },
  {
    id: "jaw.chinShape",
    label: "Chin shape",
    category: "jawline",
    description: "Width, squareness and vertical proportion of the chin.",
    lookFor: ["Square versus pointed", "Cleft", "Vertical height", "Width against jaw"],
    anchors: STANDARD_ANCHORS,
    evidence: "heuristic",
    aiHint: "Describe shape rather than rating against a single ideal.",
    region: "jaw",
    weight: 0.6,
    domains: [],
  },
  {
    id: "jaw.neck",
    label: "Neck definition",
    category: "jawline",
    description: "Neck width, posture and the transition from jaw to neck.",
    lookFor: ["Neck width", "Posture", "Thyroid prominence", "Skin quality"],
    anchors: STANDARD_ANCHORS,
    evidence: "heuristic",
    aiHint: "Posture dominates this assessment; note forward head posture if present.",
    region: "jaw",
    weight: 0.4,
    domains: ["lifestyle"],
  },
  // ------------------------------------------------------------------------- symmetry
  {
    id: "symmetry.visual",
    label: "Facial symmetry (visual)",
    category: "symmetry",
    description: "Holistic symmetry impression including features geometry does not cover.",
    lookFor: ["Eye level", "Nasal deviation", "Mouth cant", "Jaw asymmetry"],
    anchors: STANDARD_ANCHORS,
    evidence: "contested",
    aiHint: "Compare against the measured symmetry value; large disagreement usually means head rotation.",
    region: "full",
    weight: 0.7,
    domains: [],
  },
  {
    id: "symmetry.expression",
    label: "Expression balance",
    category: "symmetry",
    description: "Symmetry of resting expression — brow height, mouth corners, eyelid aperture.",
    lookFor: ["Brow height difference", "Mouth corner asymmetry", "Eyelid aperture difference"],
    anchors: STANDARD_ANCHORS,
    evidence: "contested",
    aiHint: "Resting expression asymmetry is normal and often muscular rather than structural.",
    region: "full",
    weight: 0.5,
    domains: [],
  },
];

export const FEATURE_BY_ID: Readonly<Record<string, FeatureDef>> = Object.freeze(
  Object.fromEntries(FEATURES.map((f) => [f.id, f])),
);

export const FEATURE_CATEGORIES: readonly FeatureCategory[] = [
  "skin",
  "underEye",
  "eyes",
  "brows",
  "nose",
  "lips",
  "teeth",
  "hair",
  "jawline",
  "symmetry",
];

export const featuresByCategory = (category: FeatureCategory): FeatureDef[] =>
  FEATURES.filter((f) => f.category === category);

/** Anchor label nearest to a rating, used in compact tables and AI prompts. */
export const ratingLabel = (featureId: string, value: number | null | undefined): string => {
  if (value === null || value === undefined || !Number.isFinite(value)) return "Not rated";
  const def = FEATURE_BY_ID[featureId];
  if (!def) return value.toFixed(0);
  let best = def.anchors[0];
  for (const anchor of def.anchors) {
    if (Math.abs(anchor.value - value) < Math.abs(best.value - value)) best = anchor;
  }
  return best.label;
};

export type FeatureRatingSource = "manual" | "ai";

export interface FeatureRating {
  featureId: string;
  /** 0–100, aligned with the definition's anchors. */
  value: number;
  source: FeatureRatingSource;
  note?: string;
  /** Set when a manual rating overrides a model rating. */
  supersedes?: FeatureRatingSource;
  at: number;
  confidence?: number;
  /** Model/provider provenance for AI ratings. */
  model?: string;
  provider?: string;
}
