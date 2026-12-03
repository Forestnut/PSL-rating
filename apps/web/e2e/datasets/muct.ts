/**
 * The MUCT face database as a source of hand-placed reference landmarks.
 *
 *   S. Milborrow, J. Morkel, F. Nicolls: "The MUCT Landmarked Face Database", PRASA 2010.
 *   https://milbo.org/muct — images and landmarks: https://github.com/StephenMilborrow/muct
 *
 * 3755 photographs of 276 people, 480 × 640 px, taken with five webcams at once (a: frontal; b and c:
 * to the subject's right; d: above; e: below) under ten lighting set-ups, each with 76 landmarks
 * placed by hand. "Freely available for academic use"; the photographs must not be reproduced in
 * any public document. NOTHING of it belongs in this repository — no image, no coordinate, no
 * per-image result. This file knows the format and the meaning of the points, nothing else.
 *
 * Whether this project's use is "academic use" is unresolved (docs/research/real-photo-evaluation.md, §1).
 * Until it is settled the dataset is not used further and this file is not extended.
 *
 * What the annotation gives beyond coordinates: a point that another part of the face hides (behind
 * the nose, round the side of the face) is marked *unavailable* instead of guessed — only in the
 * turned views b and c. Points behind hair or glasses were estimated by the annotators.
 */
import type { Point } from "../support/landmark-error";

export type MuctCamera = "a" | "b" | "c" | "d" | "e";

export interface MuctImage {
  /** Name without extension, e.g. `i000qa-fn`. */
  name: string;
  file: string;
  subject: string;
  /** Lighting set, `q` … `z`. */
  lighting: string;
  camera: MuctCamera;
  sex: "f" | "m";
  glasses: boolean;
  /** 76 points in pixels of the file, origin top left. `null`: marked unavailable by the annotators. */
  points: (Point | null)[];
}

export const MUCT_POINTS = 76;
export const MUCT_SIZE = { width: 480, height: 640 } as const;

const NAME = /^i(\d{3})([q-z])([a-e])-([fm])(.)$/;

/**
 * Parses `muct76-opencv.csv` (origin top left). The file also lists every image mirrored (`ir…`);
 * those rows are skipped — a mirrored photograph is made from the original when it is wanted.
 */
export const parseMuctCsv = (text: string): MuctImage[] => {
  const images: MuctImage[] = [];
  const lines = text.split(/\r?\n/);
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line) continue;
    const cells = line.split(",");
    const name = cells[0];
    if (name.startsWith("ir")) continue;
    const match = NAME.exec(name);
    if (!match)
      throw new Error(`MUCT landmarks, line ${index + 1}: "${name}" is not an image name of the form i000qa-fn.`);
    if (cells.length !== 2 + MUCT_POINTS * 2)
      throw new Error(
        `MUCT landmarks, line ${index + 1}: ${cells.length - 2} coordinates, expected ${MUCT_POINTS * 2}.`,
      );
    const points: (Point | null)[] = [];
    for (let point = 0; point < MUCT_POINTS; point += 1) {
      const x = Number(cells[2 + point * 2]);
      const y = Number(cells[3 + point * 2]);
      if (!Number.isFinite(x) || !Number.isFinite(y))
        throw new Error(`MUCT landmarks, line ${index + 1}: point ${point} is not a number.`);
      // "Unavailable points are marked with coordinates 0,0" (README of the landmark files).
      points.push(x === 0 && y === 0 ? null : { x, y });
    }
    // The last letter is `g` (glasses) or `n` (none); three files carry a digit there, and for those
    // the attribute bits of the landmark file say the same thing (bit 1: glasses).
    const flag = match[5];
    const glasses = flag === "g" ? true : flag === "n" ? false : (Number.parseInt(cells[1], 16) & 0x2) !== 0;
    images.push({
      name,
      file: `${name}.jpg`,
      subject: match[1],
      lighting: match[2],
      camera: match[3] as MuctCamera,
      sex: match[4] as "f" | "m",
      glasses,
      points,
    });
  }
  return images;
};

/**
 * FaceLab landmark → the MUCT point that means the same spot of the face.
 *
 * `same`: both definitions name one anatomical point (a corner of the eye, a corner of the mouth).
 * `close`: the two markups put the point on the same feature but may not mean exactly the same spot
 * (where an eyebrow "ends", which point of the ala is "the" ala). A constant offset between
 * detector and reference on a `close` landmark is as likely to be a difference of definition as an
 * error; the evaluation therefore reports that offset separately from the scatter around it.
 *
 * Sides are the subject's own: MUCT's image-left eye (points 27–31) is the subject's right eye.
 */
export const MUCT_TO_FACELAB: Record<string, { point: number; match: "same" | "close" }> = {
  "exocanthion.r": { point: 27, match: "same" },
  "endocanthion.r": { point: 29, match: "same" },
  "exocanthion.l": { point: 32, match: "same" },
  "endocanthion.l": { point: 34, match: "same" },
  "pupil.r": { point: 31, match: "same" },
  "pupil.l": { point: 36, match: "same" },
  "eyelid.upper.r": { point: 28, match: "close" },
  "eyelid.lower.r": { point: 30, match: "close" },
  "eyelid.upper.l": { point: 33, match: "close" },
  "eyelid.lower.l": { point: 35, match: "close" },
  "brow.lateral.r": { point: 21, match: "close" },
  "brow.medial.r": { point: 24, match: "close" },
  "brow.lateral.l": { point: 15, match: "close" },
  "brow.medial.l": { point: 18, match: "close" },
  pronasale: { point: 67, match: "same" },
  subnasale: { point: 41, match: "same" },
  "alare.r": { point: 39, match: "close" },
  "alare.l": { point: 43, match: "close" },
  "subalare.r": { point: 40, match: "close" },
  "subalare.l": { point: 42, match: "close" },
  "chelion.r": { point: 48, match: "same" },
  "chelion.l": { point: 54, match: "same" },
  "labrale.superius": { point: 51, match: "same" },
  "labrale.inferius": { point: 57, match: "same" },
  stomion: { point: 66, match: "close" },
  menton: { point: 7, match: "close" },
};

/**
 * FaceLab landmarks that have no MUCT point of their own but must lie on a line the annotators
 * drew: the outline of the face (points 0–14, temple – chin – temple) or the upper edge of an
 * eyebrow. For these the distance to that line is measured — a weaker statement than a point error:
 * it says the landmark sits on the outline, not where along it.
 */
export const MUCT_OUTLINES: Record<string, number[]> = {
  "zygion.r": [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
  "zygion.l": [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
  "gonion.r": [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
  "gonion.l": [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
  "jaw.mid.r": [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
  "jaw.mid.l": [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
  "brow.peak.r": [21, 22, 23, 24],
  "brow.peak.l": [18, 17, 16, 15],
};

/** The pupils: the length every error is expressed against is the distance between them. */
export const MUCT_PUPILS = { right: 31, left: 36 } as const;

/** Reference points for the FaceLab landmarks, in the file's pixels; `null` where the annotators marked the point unavailable. */
export const referenceLandmarks = (image: MuctImage): Record<string, Point | null> =>
  Object.fromEntries(Object.entries(MUCT_TO_FACELAB).map(([id, { point }]) => [id, image.points[point]]));

/** The annotated line a landmark must lie on, with the unavailable points left out. */
export const referenceOutlines = (image: MuctImage): Record<string, Point[]> =>
  Object.fromEntries(
    Object.entries(MUCT_OUTLINES).map(([id, indices]) => [
      id,
      indices.map((index) => image.points[index]).filter((point): point is Point => point !== null),
    ]),
  );

/** Photographs taken at the same instant share this key: same subject, same lighting set. */
export const sessionKey = (image: Pick<MuctImage, "subject" | "lighting">): string =>
  `${image.subject}${image.lighting}`;
