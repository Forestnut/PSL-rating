/**
 * Shared measurement computations.
 *
 * Metrics differ in category, reference range and presentation, but many read the same geometry.
 * Keeping those computations here means a dimorphism metric and a harmony metric can never drift
 * apart, and every consumer benefits from a single fix.
 */
import { distance, type Point } from "../geometry";
import type { LandmarkResolver } from "../landmarks/resolver";
import { anteriorDir, facialAxisDir, mean, profileVerticalExtent, verticalExtent } from "./util";

export const fwhr = (r: LandmarkResolver): number | null => {
  const brow = r.mid("brow.medial.l", "brow.medial.r");
  const lip = r.get("labrale.superius");
  const width = r.bizygomaticWidth();
  if (!brow || !lip || !width) return null;
  const axis = facialAxisDir(r);
  const h = Math.abs((lip.x - brow.x) * axis.x + (lip.y - brow.y) * axis.y);
  return h > 1 ? width / h : null;
};

export const bigonialRatio = (r: LandmarkResolver): number | null => r.ratio(r.bigonialWidth(), r.bizygomaticWidth());

export const nasalIndex = (r: LandmarkResolver): number | null =>
  r.ratio(r.dist("alare.l", "alare.r"), verticalExtent(r, "nasion", "subnasale"));

export const lipFullness = (r: LandmarkResolver): number | null =>
  r.ratio(r.dist("labrale.superius", "labrale.inferius"), r.bizygomaticWidth());

export const lipVermilionRatio = (r: LandmarkResolver): number | null =>
  r.ratio(r.dist("labrale.superius", "stomion"), r.dist("stomion", "labrale.inferius"));

export const gonialAngle = (r: LandmarkResolver): number | null => {
  const condyle = r.get("condylion");
  const gonion = r.pick("gonion.l", "gonion.r");
  const menton = r.get("menton");
  if (!condyle || !gonion || !menton) return null;
  return r.anglePoints(condyle, gonion, menton);
};

export const mandibularPlaneAngle = (r: LandmarkResolver): number | null => {
  const gonion = r.pick("gonion.l", "gonion.r");
  const menton = r.get("menton");
  const tragion = r.pick("tragion.l", "tragion.r");
  const orbitale = r.get("orbitale");
  if (!gonion || !menton || !tragion || !orbitale) return null;
  const fh = { x: orbitale.x - tragion.x, y: orbitale.y - tragion.y };
  const mp = { x: menton.x - gonion.x, y: menton.y - gonion.y };
  const fl = Math.hypot(fh.x, fh.y);
  const ml = Math.hypot(mp.x, mp.y);
  if (fl < 1e-6 || ml < 1e-6) return null;
  const angle =
    (Math.acos(Math.max(-1, Math.min(1, Math.abs((fh.x * mp.x + fh.y * mp.y) / (fl * ml))))) * 180) / Math.PI;
  return angle > 90 ? 180 - angle : angle;
};

export const ramusRatio = (r: LandmarkResolver): number | null => {
  const condyle = r.get("condylion");
  const gonion = r.pick("gonion.l", "gonion.r");
  const menton = r.get("menton");
  if (!condyle || !gonion || !menton) return null;
  return r.ratio(distance(condyle, gonion), distance(gonion, menton));
};

export const chinProjection = (r: LandmarkResolver): number | null => {
  const pg = r.get("pogonion");
  const sn = r.get("subnasale");
  const dir = anteriorDir(r);
  const lower = profileVerticalExtent(r, "subnasale", "menton");
  if (!pg || !sn || !dir || !lower) return null;
  const offset = (pg.x - sn.x) * dir.x + (pg.y - sn.y) * dir.y;
  return lower > 1 ? offset / lower : null;
};

/**
 * Brow ridge prominence from the profile silhouette: how far the glabella projects anteriorly
 * from the line joining a mid-forehead point to the nasion, normalised by that line's length.
 * A frontal bone landmark is required, so this is manual-assisted by design.
 */
export const browRidgeProjection = (r: LandmarkResolver): number | null => {
  const f = r.get("forehead.side");
  const g = r.get("glabella");
  const n = r.get("nasion");
  const dir = anteriorDir(r);
  if (!f || !g || !n || !dir) return null;
  const ax = n.x - f.x;
  const ay = n.y - f.y;
  const len = Math.hypot(ax, ay);
  if (len < 1e-6) return null;
  const signed = ((g.x - f.x) * ay - (g.y - f.y) * ax) / len;
  const mid = { x: (f.x + n.x) / 2, y: (f.y + n.y) / 2 };
  const probeSigned = ((mid.x + dir.x - f.x) * ay - (mid.y + dir.y - f.y) * ax) / len;
  const oriented = probeSigned >= 0 ? signed : -signed;
  return oriented / len;
};

/** Cheekbone prominence proxy on a front view: lateral offset of the malar prominence from the canthus-gonion line. */
export const malarProjection = (r: LandmarkResolver): number | null => {
  const width = r.bizygomaticWidth();
  const pairs = (["l", "r"] as const).map((side) => {
    const malar = r.get(`malar.${side}`);
    const ex = r.get(`exocanthion.${side}`);
    const go = r.get(`gonion.${side}`);
    if (!malar || !ex || !go) return null;
    const ax = go.x - ex.x;
    const ay = go.y - ex.y;
    const len = Math.hypot(ax, ay);
    if (len < 1e-6) return null;
    return Math.abs(((malar.x - ex.x) * ay - (malar.y - ex.y) * ax) / len);
  });
  const m = mean(pairs);
  return m !== null && width ? m / width : null;
};

/** Jaw taper: how much narrower the bigonial width is than bizygomatic width. */
export const jawTaper = (r: LandmarkResolver): number | null => {
  const bizygo = r.bizygomaticWidth();
  const bigonial = r.bigonialWidth();
  if (!bizygo || !bigonial) return null;
  return (bizygo - bigonial) / bizygo;
};

/** Angle at the gonion between the chin and the cheekbone — front-view jaw definition proxy. */
export const jawContourAngle = (r: LandmarkResolver): number | null => {
  const menton = r.get("menton");
  if (!menton) return null;
  const sides = (["l", "r"] as const).map((side) => {
    const go = r.get(`gonion.${side}`);
    const zy = r.get(`zygion.${side}`);
    if (!go || !zy) return null;
    return r.anglePoints(menton, go, zy);
  });
  return mean(sides);
};

/** How straight the mandibular contour is between the gonion and the chin. */
export const jawSilhouetteAngle = (r: LandmarkResolver): number | null => {
  const menton = r.get("menton");
  if (!menton) return null;
  const sides = (["l", "r"] as const).map((side) => {
    const go = r.get(`gonion.${side}`);
    const mid = r.get(`jaw.mid.${side}`);
    if (!go || !mid) return null;
    return r.anglePoints(go, mid, menton);
  });
  return mean(sides);
};

/** Chin height as a share of the lower facial third. */
export const chinHeightShare = (r: LandmarkResolver): number | null => {
  const chin = verticalExtent(r, "stomion", "menton");
  const lower = verticalExtent(r, "subnasale", "menton");
  return chin !== null && lower !== null && lower > 1 ? chin / lower : null;
};

/** Mandible height (gonion to menton) relative to total face height. */
export const mandibleHeightRatio = (r: LandmarkResolver): number | null => {
  const gonion = r.pick("gonion.l", "gonion.r");
  const menton = r.get("menton");
  const height = r.faceHeight();
  if (!gonion || !menton || !height) return null;
  return distance(gonion, menton) / height;
};

/** Mean absolute tilt of the mandibular contour from horizontal (front view). */
export const jawSlopeFront = (r: LandmarkResolver): number | null => {
  const menton = r.get("menton");
  if (!menton) return null;
  const sides = (["l", "r"] as const).map((side) => {
    const go = r.get(`gonion.${side}`);
    if (!go) return null;
    const angle = (Math.atan2(menton.y - go.y, Math.abs(menton.x - go.x)) * 180) / Math.PI;
    return Math.abs(angle);
  });
  return mean(sides);
};

/** Distance helper re-exported for metric modules that need a raw length. */
export const rawDistance = (a: Point | null, b: Point | null): number | null => (a && b ? distance(a, b) : null);
