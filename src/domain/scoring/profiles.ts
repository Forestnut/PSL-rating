/**
 * Built-in scoring profiles.
 *
 * A profile is a complete, serialisable assessment model: scale, aggregation, weights, regions and
 * missing-data policy. Analyses store a *snapshot* of the profile they were scored with, so editing
 * a profile later never rewrites history. No profile is a scientific standard; the PSL profile is
 * explicitly labelled as a community-style, configurable model.
 */
import { DEFAULT_TRUST, type CategoryConfig, type RegionConfig, type ScoringProfile } from "./types";
import { FEATURES } from "../features/catalog";

const now = 1;

const allFeatureWeights = (): Record<string, number> =>
  Object.fromEntries(FEATURES.map((f) => [f.id, f.weight]));

const pslRegions = (): RegionConfig[] => [
  {
    id: "jaw",
    label: "Jawline",
    description: "Mandibular width, jaw definition and gonial geometry.",
    metrics: {
      "angularity.jawContourAngle": 1,
      "harmony.bigonialWidth": 1,
      "angularity.jawSilhouetteAngle": 0.6,
      "angularity.jawSlope": 0.4,
      "angularity.jawTaper": 0.6,
      "profile.gonialAngle": 0.8,
      "profile.ramusHeight": 0.5,
      "angularity.mandibleHeight": 0.4,
    },
    features: { "jaw.definition": 1, "jaw.submental": 0.6 },
    weight: 1.15,
    enabled: true,
  },
  {
    id: "chin",
    label: "Chin",
    description: "Anterior projection, height and mentolabial transition.",
    metrics: {
      "profile.chinProjection": 1,
      "angularity.chinHeightShare": 0.7,
      "harmony.chinToPhiltrum": 0.4,
      "profile.mentolabial": 0.4,
      "harmony.thirds.lower": 0.3,
    },
    features: { "jaw.chinShape": 0.5 },
    weight: 0.75,
    enabled: true,
  },
  {
    id: "cheekbones",
    label: "Cheekbones",
    description: "Malar projection and facial width at the zygomatic level.",
    metrics: {
      "angularity.malarProjection": 1,
      "harmony.bizygomaticWidth": 0.4,
      "harmony.fifths.balance": 0.3,
    },
    features: {},
    weight: 0.8,
    enabled: true,
  },
  {
    id: "eyes",
    label: "Eyes",
    description: "Spacing, tilt, aperture and intercanthal proportion.",
    metrics: {
      "harmony.intercanthalEyeWidth": 1,
      "harmony.canthalTilt": 0.9,
      "harmony.eyeAspect": 0.5,
      "harmony.eyeWidth": 0.35,
      "harmony.eyeSeparation": 0.25,
    },
    features: { "eyes.aperture": 0.7, "eyes.scleralShow": 0.3, "eyes.upperLidExposure": 0.3 },
    weight: 1.05,
    enabled: true,
  },
  {
    id: "brows",
    label: "Brows",
    description: "Brow length, tilt and vertical relationship to the eye.",
    metrics: {
      "harmony.browLength": 0.8,
      "harmony.browTilt": 0.6,
      "harmony.browEyeHeight": 0.5,
    },
    features: { "brows.density": 0.6, "brows.shape": 0.6, "brows.symmetry": 0.3 },
    weight: 0.55,
    enabled: true,
  },
  {
    id: "nose",
    label: "Nose",
    description: "Width, length, dorsal profile and tip projection.",
    metrics: {
      "harmony.noseWidthFace": 0.8,
      "harmony.noseWidthIntercanthal": 0.7,
      "harmony.nasalIndex": 0.45,
      "profile.nasofrontal": 0.6,
      "profile.nasolabial": 0.6,
      "profile.noseProjection": 0.4,
    },
    features: { "nose.dorsum": 0.6, "nose.tipDefinition": 0.4 },
    weight: 0.7,
    enabled: true,
  },
  {
    id: "lips",
    label: "Lips",
    description: "Vermilion proportion, mouth width and profile position.",
    metrics: {
      "harmony.lipRatio": 0.8,
      "harmony.lipFullness": 0.5,
      "harmony.mouthNoseWidth": 0.5,
      "harmony.mouthFaceWidth": 0.3,
      "profile.eLineUpper": 0.35,
      "profile.eLineLower": 0.35,
    },
    features: { "lips.shape": 0.6 },
    weight: 0.5,
    enabled: true,
  },
  {
    id: "midface",
    label: "Midface",
    description: "Midface compactness and middle-third balance.",
    metrics: {
      "harmony.midfaceRatio": 1,
      "harmony.thirds.middle": 0.6,
      "harmony.thirds.upper": 0.3,
      "harmony.faceHeightWidth": 0.4,
    },
    features: {},
    weight: 0.85,
    enabled: true,
  },
  {
    id: "symmetry",
    label: "Symmetry",
    description: "Measured bilateral symmetry and its visual counterpart.",
    metrics: { "symmetry.overall": 1 },
    features: { "symmetry.visual": 0.6, "symmetry.expression": 0.3 },
    weight: 0.9,
    enabled: true,
  },
  {
    id: "skin",
    label: "Skin",
    description: "Clarity, tone uniformity, texture, scarring and radiance.",
    metrics: {},
    features: {
      "skin.clarity": 1,
      "skin.uniformity": 0.8,
      "skin.texture": 0.6,
      "skin.scarring": 0.5,
      "skin.radiance": 0.3,
      "underEye.darkCircles": 0.6,
      "underEye.puffiness": 0.5,
    },
    weight: 0.6,
    enabled: true,
  },
  {
    id: "hair",
    label: "Hair",
    description: "Density, hairline and condition.",
    metrics: {},
    features: { "hair.density": 0.8, "hair.hairline": 0.6, "hair.texture": 0.3 },
    weight: 0.35,
    enabled: true,
  },
];

const pslCategories = (): CategoryConfig[] => [
  { id: "harmony.front.balance", weight: 1.2, enabled: true, aggregation: "weighted-mean" },
  { id: "harmony.side", weight: 1.0, enabled: true, aggregation: "weighted-mean" },
  { id: "symmetry", weight: 0.6, enabled: true, aggregation: "weighted-mean" },
  { id: "angularity", weight: 1.0, enabled: true, aggregation: "weighted-mean" },
  { id: "dimorphism", weight: 0.4, enabled: true, aggregation: "weighted-mean" },
  { id: "features", weight: 0.7, enabled: true, aggregation: "weighted-mean" },
];

export const BUILT_IN_PROFILES: readonly ScoringProfile[] = [
  {
    id: "psl",
    name: "PSL Assessment",
    description:
      "A community-style, region-weighted aesthetic model on a 1–10 scale. Blends measured geometry with feature ratings. Not a scientific standard — every weight is editable and analyses store the exact snapshot used.",
    builtIn: true,
    version: 1,
    createdAt: now,
    updatedAt: now,
    scale: { min: 1, max: 10, decimals: 2, label: "PSL", suffix: "/ 10" },
    curve: { kind: "gaussian", sigmaScale: 1 },
    aggregation: "weighted-mean",
    categories: pslCategories(),
    metricWeights: {},
    featureWeights: allFeatureWeights(),
    trustWeights: DEFAULT_TRUST,
    reliabilityWeighting: true,
    missingData: "renormalize",
    missingPenalty: 40,
    regions: pslRegions(),
    layers: { pillars: 0.35, regions: 0.65 },
    targetSex: null,
    isPslStyle: true,
  },
  {
    id: "proportion",
    name: "Proportion Analysis",
    description:
      "Measured geometry only, 0–100 scale, no feature ratings and no dimorphism. Intended for people who want a purely anthropometric read-out with maximum coverage transparency.",
    builtIn: true,
    version: 1,
    createdAt: now,
    updatedAt: now,
    scale: { min: 0, max: 100, decimals: 1, label: "Index", suffix: "/ 100" },
    curve: { kind: "gaussian", sigmaScale: 1 },
    aggregation: "weighted-mean",
    categories: [
      { id: "harmony.front.balance", weight: 1.3, enabled: true, aggregation: "weighted-mean" },
      { id: "harmony.side", weight: 1.1, enabled: true, aggregation: "weighted-mean" },
      { id: "symmetry", weight: 0.7, enabled: true, aggregation: "weighted-mean" },
      { id: "angularity", weight: 0.8, enabled: true, aggregation: "weighted-mean" },
      { id: "dimorphism", weight: 0, enabled: false, aggregation: "weighted-mean" },
      { id: "features", weight: 0, enabled: false, aggregation: "weighted-mean" },
    ],
    metricWeights: {},
    featureWeights: {},
    trustWeights: DEFAULT_TRUST,
    reliabilityWeighting: true,
    missingData: "renormalize",
    missingPenalty: 40,
    regions: [],
    layers: { pillars: 1, regions: 0 },
    targetSex: null,
    isPslStyle: false,
  },
  {
    id: "angularity-focus",
    name: "Angularity Focus",
    description:
      "Weights bone-structure geometry heavily: gonial angle, ramus, jaw width and chin projection. Useful for tracking structural changes such as body-fat shifts.",
    builtIn: true,
    version: 1,
    createdAt: now,
    updatedAt: now,
    scale: { min: 0, max: 100, decimals: 1, label: "Index", suffix: "/ 100" },
    curve: { kind: "gaussian", sigmaScale: 1 },
    aggregation: "weighted-mean",
    categories: [
      { id: "angularity", weight: 2, enabled: true, aggregation: "weighted-mean" },
      { id: "harmony.side", weight: 0.8, enabled: true, aggregation: "weighted-mean" },
      { id: "harmony.front.balance", weight: 0.6, enabled: true, aggregation: "weighted-mean" },
      { id: "dimorphism", weight: 0.5, enabled: true, aggregation: "weighted-mean" },
      { id: "symmetry", weight: 0.2, enabled: true, aggregation: "weighted-mean" },
      { id: "features", weight: 0.2, enabled: true, aggregation: "weighted-mean" },
    ],
    metricWeights: {},
    featureWeights: { "jaw.definition": 1, "jaw.submental": 1, "jaw.chinShape": 0.6, "jaw.neck": 0.4 },
    trustWeights: DEFAULT_TRUST,
    reliabilityWeighting: true,
    missingData: "renormalize",
    missingPenalty: 40,
    regions: [],
    layers: { pillars: 1, regions: 0 },
    targetSex: null,
    isPslStyle: false,
  },
];

export const DEFAULT_PROFILE_ID = "psl";

export const profileById = (id: string): ScoringProfile | undefined =>
  BUILT_IN_PROFILES.find((p) => p.id === id);

/** Deep clone used when snapshotting a profile into an analysis. */
export const cloneProfile = (profile: ScoringProfile): ScoringProfile => structuredClone(profile);

export const cloneBuiltIn = (id: string, name?: string): ScoringProfile => {
  const base = profileById(id) ?? BUILT_IN_PROFILES[0];
  const clone = cloneProfile(base);
  clone.id = `custom-${Math.random().toString(36).slice(2, 9)}`;
  clone.name = name ?? `${base.name} (custom)`;
  clone.builtIn = false;
  clone.createdAt = Date.now();
  clone.updatedAt = Date.now();
  return clone;
};
