/**
 * Synthetic landmark fixtures.
 *
 * These are deliberately constructed with known geometry (equal thirds, ICD equal to one eye width,
 * perfect bilateral symmetry) so metric tests can assert exact relationships instead of snapshot
 * values. They are test fixtures only — never shipped to the app.
 */
import { LandmarkResolver } from "../src/domain/landmarks/resolver";
import type { LandmarkPoint, LandmarkSet, ViewType } from "../src/domain/landmarks/types";

type Coords = [number, number];

const point = (x: number, y: number, confidence = 0.95): LandmarkPoint => ({ x, y, confidence, source: "detected" });

export const FRONT_COORDS: Record<string, Coords> = {
  trichion: [500, 200],
  glabella: [500, 433],
  nasion: [500, 460],
  sellion: [500, 466],
  // eyes: eye width 110, ICD 110, IPD 220, all level => canthal tilt 0
  "endocanthion.l": [555, 500],
  "endocanthion.r": [445, 500],
  "exocanthion.l": [665, 500],
  "exocanthion.r": [335, 500],
  "pupil.l": [610, 500],
  "pupil.r": [390, 500],
  "eyelid.upper.l": [610, 488],
  "eyelid.upper.r": [390, 488],
  "eyelid.lower.l": [610, 512],
  "eyelid.lower.r": [390, 512],
  "brow.medial.l": [558, 458],
  "brow.medial.r": [442, 458],
  "brow.lateral.l": [668, 458],
  "brow.lateral.r": [332, 458],
  "brow.peak.l": [600, 445],
  "brow.peak.r": [400, 445],
  pronasale: [500, 620],
  subnasale: [500, 666],
  "alare.l": [560, 640],
  "alare.r": [440, 640],
  "subalare.l": [556, 650],
  "subalare.r": [444, 650],
  "labrale.superius": [500, 730],
  stomion: [500, 744],
  "labrale.inferius": [500, 760],
  mentolabial: [500, 790],
  "chelion.l": [590, 748],
  "chelion.r": [410, 748],
  menton: [500, 899],
  pogonion: [500, 880],
  gnathion: [500, 890],
  "gonion.l": [670, 800],
  "gonion.r": [330, 800],
  "zygion.l": [740, 600],
  "zygion.r": [260, 600],
  "malar.l": [640, 610],
  "malar.r": [360, 610],
  "jaw.mid.l": [600, 860],
  "jaw.mid.r": [400, 860],
  "tragion.l": [770, 520],
  "tragion.r": [230, 520],
};

export const SIDE_COORDS: Record<string, Coords> = {
  // A profile facing right. Coordinates chosen so the Frankfurt horizontal is level (y = 500).
  tragion: [300, 500],
  orbitale: [430, 520],
  glabella: [440, 430],
  "forehead.side": [395, 380],
  nasion: [452, 470],
  pronasale: [530, 545],
  subnasale: [468, 590],
  "labrale.superius": [482, 615],
  "labrale.inferius": [478, 640],
  stomion: [480, 628],
  mentolabial: [462, 662],
  pogonion: [478, 700],
  menton: [452, 730],
  gnathion: [465, 715],
  gonion: [352, 610],
  condylion: [330, 455],
  submental: [420, 720],
  cervicale: [400, 790],
};

const toSet = (view: ViewType, coords: Record<string, Coords>, include?: string[]): LandmarkSet => {
  const points: Record<string, LandmarkPoint> = {};
  for (const [id, [x, y]] of Object.entries(coords)) {
    if (include && !include.includes(id)) continue;
    points[id] = point(x, y);
  }
  return { view, points, customDefs: [] };
};

/** Front fixture with an optional subset of landmark ids. */
export const frontSet = (include?: string[]): LandmarkSet => toSet("front", FRONT_COORDS, include);

/**
 * Side fixture. Profile landmarks are stored under the left-side ids so the resolver can pick them
 * the same way it would from a real detector.
 */
export const sideSet = (include?: string[]): LandmarkSet => {
  const coords: Record<string, Coords> = {
    "gonion.l": SIDE_COORDS.gonion,
    "gonion.r": SIDE_COORDS.gonion,
    "tragion.l": SIDE_COORDS.tragion,
    "tragion.r": SIDE_COORDS.tragion,
    condylion: SIDE_COORDS.condylion,
    orbitale: SIDE_COORDS.orbitale,
    glabella: SIDE_COORDS.glabella,
    "forehead.side": SIDE_COORDS["forehead.side"],
    nasion: SIDE_COORDS.nasion,
    pronasale: SIDE_COORDS.pronasale,
    subnasale: SIDE_COORDS.subnasale,
    "labrale.superius": SIDE_COORDS["labrale.superius"],
    "labrale.inferius": SIDE_COORDS["labrale.inferius"],
    stomion: SIDE_COORDS.stomion,
    mentolabial: SIDE_COORDS.mentolabial,
    pogonion: SIDE_COORDS.pogonion,
    menton: SIDE_COORDS.menton,
    gnathion: SIDE_COORDS.gnathion,
    submental: SIDE_COORDS.submental,
    cervicale: SIDE_COORDS.cervicale,
  };
  return toSet("side", coords, include);
};

export const frontResolver = (include?: string[]): LandmarkResolver =>
  new LandmarkResolver(frontSet(include), { width: 1000, height: 1200 });

export const sideResolver = (include?: string[]): LandmarkResolver =>
  new LandmarkResolver(sideSet(include), { width: 1000, height: 1200 });
