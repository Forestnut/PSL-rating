/**
 * Profile (side-view) metric definitions.
 *
 * Profile analysis needs a reference plane that survives camera roll, so everything here is
 * expressed relative to the Frankfurt horizontal (tragion → orbitale) where an absolute
 * orientation is required. When those anchors are missing the metric returns null and the UI
 * tells the user exactly which landmark to place — it never guesses.
 */
import { distance, midpoint as mid2, type Point } from "../geometry";
import type { LandmarkResolver } from "../landmarks/resolver";
import type { MetricDef } from "./types";
import type { OverlayPrimitive } from "./overlay";
import { anteriorDir, frankfurtHorizontal, frankfurtVertical, offsetFromLine, profileVerticalExtent } from "./util";
import { chinProjection, gonialAngle, mandibularPlaneAngle, ramusRatio } from "./computations";

const profileSide = (r: LandmarkResolver, id: "gonion" | "tragion") => r.pick(`${id}.l`, `${id}.r`);

/** Unit vector pointing anteriorly (toward the face) in profile. */
const anterior = (r: LandmarkResolver): Point | null => anteriorDir(r);

/**
 * Signed distance of `p` from the line a→b, positive when `p` lies on the anterior side.
 * Used by the E-line and chin-projection metrics.
 */
const anteriorOffset = (r: LandmarkResolver, p: Point | null, a: string, b: string): number | null => {
  const pa = r.get(a);
  const pb = r.get(b);
  const dir = anterior(r);
  if (!p || !pa || !pb || !dir) return null;
  const ax = pb.x - pa.x;
  const ay = pb.y - pa.y;
  const len = Math.hypot(ax, ay);
  if (len < 1e-6) return null;
  // Signed perpendicular distance: + when p is on the left of a→b.
  const signed = ((p.x - pa.x) * ay - (p.y - pa.y) * ax) / len;
  // Disambiguate: compare with the anterior direction at the midpoint.
  const mid = mid2(pa, pb);
  const probe = { x: mid.x + dir.x, y: mid.y + dir.y };
  const probeSigned = ((probe.x - pa.x) * ay - (probe.y - pa.y) * ax) / len;
  return probeSigned >= 0 ? signed : -signed;
};

export const SIDE_METRICS: readonly MetricDef[] = [
  {
    id: "profile.facialConvexity",
    label: "Facial convexity",
    abbreviation: "G-Sn-Pg",
    category: "harmony.side",
    group: "Profile contour",
    views: ["side"],
    unit: "deg",
    formula: "angle(glabella, subnasale, pogonion)",
    description:
      "The total facial convexity angle. Values near 180° describe a straight profile; lower values describe a convex (forward-bulging) profile, higher values a concave one.",
    interpretation: {
      low: "Convex profile — midface or incisor protrusion.",
      typical: "Straight to slightly convex profile.",
      high: "Concave profile — midface retrusion or prominent chin.",
    },
    evidence: "established",
    source:
      "Legan & Burstone 1980: convexity 12° ± 4° of a straight line, i.e. 168° ± 4° here (checked in a reproduction of their table)",
    sources: ["glabella", "subnasale", "pogonion"],
    reference: { kind: "band", min: 160, max: 176, tolerance: 7, evidence: "established" },
    weight: 1,
    compute: (r) => r.angle("glabella", "subnasale", "pogonion"),
    overlay: (r) => {
      const g = r.get("glabella");
      const sn = r.get("subnasale");
      const pg = r.get("pogonion");
      if (!g || !sn || !pg) return null;
      return {
        primitives: [
          { kind: "segment", from: g, to: sn, tone: "muted" },
          { kind: "segment", from: sn, to: pg },
        ],
        caption: "G–Sn–Pg angle",
      };
    },
  },
  {
    id: "profile.nasofrontal",
    label: "Nasofrontal angle",
    abbreviation: "G-N-Prn",
    category: "harmony.side",
    group: "Nose",
    views: ["side"],
    unit: "deg",
    formula: "angle(glabella, nasion, pronasale)",
    description: "Depth of the nasal root. A sharp, deep angle reads as a strongly projecting nasal bridge.",
    interpretation: {
      low: "Very prominent, sharp nasal root.",
      typical: "Typical nasal root depth (roughly 115–130°).",
      high: "Flat nasal root.",
    },
    evidence: "established",
    source: "Powell & Humphreys 1984 (about 115–130°); textbook value, not re-checked against the paper",
    sources: ["glabella", "nasion", "pronasale"],
    reference: { kind: "band", min: 115, max: 132, tolerance: 9, evidence: "established" },
    weight: 0.7,
    compute: (r) => r.angle("glabella", "nasion", "pronasale"),
    overlay: (r) => {
      const g = r.get("glabella");
      const n = r.get("nasion");
      const p = r.get("pronasale");
      if (!g || !n || !p) return null;
      return {
        primitives: [
          { kind: "segment", from: g, to: n },
          { kind: "segment", from: n, to: p },
        ],
      };
    },
  },
  {
    id: "profile.nasolabial",
    label: "Nasolabial angle",
    abbreviation: "Prn-Sn-Ls",
    category: "harmony.side",
    group: "Nose",
    views: ["side"],
    unit: "deg",
    formula: "angle(pronasale, subnasale, labrale superius)",
    description:
      "Angle between the columella and the upper lip. A key determinant of how upturned or drooping the nasal tip appears.",
    interpretation: {
      low: "Acute angle — drooping tip, retruded upper lip.",
      typical: "Approximately right-angled to slightly obtuse.",
      high: "Obtuse angle — upturned tip and/or prominent upper lip.",
    },
    evidence: "established",
    source: "Legan & Burstone 1980: 102° ± 8° (checked in a reproduction of their table); Björk/Polish baseline 110°",
    sources: ["pronasale", "subnasale", "labrale.superius"],
    reference: {
      kind: "band",
      min: 90,
      max: 110,
      tolerance: 8,
      evidence: "established",
      bySex: {
        female: {
          kind: "band",
          min: 95,
          max: 115,
          tolerance: 8,
          evidence: "established",
          note: "Reported female means are slightly higher.",
        },
      },
    },
    weight: 0.8,
    compute: (r) => r.angle("pronasale", "subnasale", "labrale.superius"),
    overlay: (r) => {
      const p = r.get("pronasale");
      const sn = r.get("subnasale");
      const ls = r.get("labrale.superius");
      if (!p || !sn || !ls) return null;
      return {
        primitives: [
          { kind: "segment", from: p, to: sn },
          { kind: "segment", from: sn, to: ls },
        ],
      };
    },
  },
  {
    id: "profile.mentolabial",
    label: "Mentolabial angle",
    abbreviation: "Li-MLs-Pg",
    category: "harmony.side",
    group: "Chin & lips",
    views: ["side"],
    unit: "deg",
    formula: "angle(labrale inferius, mentolabial sulcus, pogonion)",
    description:
      "Depth of the groove between the lower lip and the chin. A shallow angle reads as a weak, flat chin-lip transition.",
    interpretation: {
      low: "Deep mentolabial fold / strong chin pad.",
      typical: "Typical chin-lip transition (roughly 115–135°).",
      high: "Flat transition — retruded chin or protruding lower lip.",
    },
    evidence: "contested",
    source: "Quoted ranges for the mentolabial angle vary between sources; no single norm",
    sources: ["labrale.inferius", "mentolabial", "pogonion"],
    reference: { kind: "band", min: 115, max: 135, tolerance: 10, evidence: "contested" },
    weight: 0.6,
    compute: (r) => r.angle("labrale.inferius", "mentolabial", "pogonion"),
  },
  {
    id: "profile.nasofacial",
    label: "Nasofacial angle",
    abbreviation: "Prn-N-Pg",
    category: "harmony.side",
    group: "Nose",
    views: ["side"],
    unit: "deg",
    formula: "angle(pronasale, nasion, pogonion)",
    description: "Angle between the nasal dorsum and the facial plane. Combines nose projection with chin projection.",
    interpretation: {
      low: "Flat dorsum or retruded chin.",
      typical: "Typical (roughly 30–40°).",
      high: "Strong dorsal projection.",
    },
    evidence: "established",
    source: "Powell & Humphreys 1984 (about 30–40°); textbook value, not re-checked against the paper",
    sources: ["pronasale", "nasion", "pogonion"],
    reference: { kind: "band", min: 30, max: 40, tolerance: 5, evidence: "established" },
    weight: 0.6,
    compute: (r) => r.angle("pronasale", "nasion", "pogonion"),
  },
  {
    id: "profile.noseProjection",
    label: "Nose projection / length",
    abbreviation: "NP",
    category: "harmony.side",
    group: "Nose",
    views: ["side"],
    unit: "ratio",
    formula: "perpendicular distance(pronasale, nasion → subnasale) / (nasion → subnasale)",
    description:
      "How far the nasal tip stands forward of the nasal base line, relative to nose length. Related to Goode's projection ratio.",
    interpretation: {
      low: "Under-projected nose.",
      typical: "Balanced projection.",
      high: "Strongly projecting nose.",
    },
    evidence: "contested",
    source: "Goode's nasal projection ratio (adapted)",
    sources: ["pronasale", "nasion", "subnasale"],
    reference: { kind: "band", min: 0.5, max: 0.68, tolerance: 0.08, evidence: "contested" },
    weight: 0.5,
    compute: (r) => {
      const length = profileVerticalExtent(r, "nasion", "subnasale");
      const offset = offsetFromLine(r, r.get("pronasale"), "nasion", "subnasale");
      return length && offset !== null && length > 1 ? Math.abs(offset) / length : null;
    },
  },
  {
    id: "profile.gonialAngle",
    label: "Gonial angle",
    abbreviation: "Go",
    category: "angularity",
    group: "Mandible",
    views: ["side"],
    unit: "deg",
    formula: "angle(condylion, gonion, menton)",
    description:
      "Angle of the mandibular angle between the ramus plane and the mandibular plane. A frequent focus of angularity analysis because a lower angle reads as a squarer, more defined jaw.",
    interpretation: {
      low: "Sharp, low gonial angle — square jaw, strong ramus.",
      typical: "Typical adult range (roughly 118–130°).",
      high: "Obtuse gonial angle — steeper mandibular plane, softer jaw angle.",
    },
    evidence: "established",
    source: "Cephalometric norms; Ricketts, Steiner",
    sources: ["condylion", "gonion.l", "gonion.r", "menton"],
    reference: {
      kind: "band",
      min: 115,
      max: 130,
      tolerance: 6,
      evidence: "established",
      bySex: { female: { kind: "band", min: 118, max: 133, tolerance: 6, evidence: "established" } },
    },
    weight: 1.1,
    compute: gonialAngle,
    overlay: (r) => {
      const c = r.get("condylion");
      const g = profileSide(r, "gonion");
      const m = r.get("menton");
      if (!c || !g || !m) return null;
      return {
        primitives: [
          { kind: "segment", from: c, to: g, label: "ramus" },
          { kind: "segment", from: g, to: m, label: "mandibular plane" },
          { kind: "arc", vertex: g, from: c, to: m, label: "gonial angle" },
        ],
        caption: "Vertex at the gonion; ramus plane vs mandibular plane",
      };
    },
  },
  {
    id: "profile.mandibularPlaneAngle",
    label: "Mandibular plane angle",
    abbreviation: "FMA",
    category: "angularity",
    group: "Mandible",
    views: ["side"],
    unit: "deg",
    formula: "angle between (gonion → menton) and the Frankfurt horizontal",
    description:
      "Steepness of the mandibular plane relative to the Frankfurt horizontal. Steeper planes accompany a longer, more downward-growing lower face.",
    interpretation: {
      low: "Flat mandibular plane — short lower face.",
      typical: "Typical 20–30°.",
      high: "Steep mandibular plane — long lower face.",
    },
    evidence: "established",
    source: "Tweed FMA 25° ± 5 and Steiner; textbook values, not re-checked against the papers",
    sources: ["gonion.l", "gonion.r", "menton", "tragion.l", "tragion.r", "orbitale"],
    reference: { kind: "band", min: 18, max: 30, tolerance: 5, evidence: "established" },
    weight: 0.9,
    compute: mandibularPlaneAngle,
    overlay: (r) => {
      const g = profileSide(r, "gonion");
      const m = r.get("menton");
      const fh = frankfurtHorizontal(r);
      if (!g || !m || !fh) return null;
      return {
        primitives: [
          { kind: "line", through: fh, label: "Frankfurt horizontal", tone: "muted", dashed: true },
          { kind: "segment", from: g, to: m, label: "mandibular plane" },
        ],
      };
    },
  },
  {
    id: "profile.facialPlaneAngle",
    label: "Facial plane angle",
    abbreviation: "N-Pg",
    category: "harmony.side",
    group: "Profile contour",
    views: ["side"],
    unit: "deg",
    formula: "angle between (nasion → pogonion) and the Frankfurt vertical",
    description:
      "Inclination of the facial plane. Values near zero describe a chin sitting under the nasion; positive values describe a retruded chin relative to the upper face.",
    interpretation: {
      low: "Chin forward of the nasion.",
      typical: "Nearly vertical facial plane.",
      high: "Retruded chin.",
    },
    evidence: "contested",
    source:
      "Downs facial angle 87.8° ± 3.6 and Holdaway soft-tissue facial angle 91° (84–98°); converted to a lean from the vertical",
    sources: ["nasion", "pogonion", "tragion.l", "tragion.r", "orbitale"],
    reference: { kind: "band", min: -2, max: 7, tolerance: 5, evidence: "contested" },
    weight: 0.6,
    compute: (r) => {
      const fh = frankfurtHorizontal(r);
      const n = r.get("nasion");
      const pg = r.get("pogonion");
      if (!fh || !n || !pg) return null;
      const d = anteriorDir(r);
      if (!d) return null;
      const vertical = { x: -d.y, y: d.x };
      const v = { x: pg.x - n.x, y: pg.y - n.y };
      const alongVertical = v.x * vertical.x + v.y * vertical.y;
      const alongAnterior = v.x * d.x + v.y * d.y;
      if (Math.abs(alongVertical) < 1e-6) return null;
      return (Math.atan2(-alongAnterior, Math.abs(alongVertical)) * 180) / Math.PI;
    },
  },
  {
    id: "profile.chinProjection",
    label: "Chin projection",
    abbreviation: "Pg v",
    category: "angularity",
    group: "Chin",
    views: ["side"],
    unit: "ratio",
    formula: "(pogonion − subnasale) · anterior_unit / (subnasale → menton)",
    description:
      "Anterior position of the chin relative to a vertical through the nasal base, normalised by lower-face height. A compact, orientation-independent way to describe chin projection.",
    interpretation: { low: "Retruded chin.", typical: "Balanced chin projection.", high: "Strongly projecting chin." },
    evidence: "heuristic",
    sources: ["pogonion", "subnasale", "menton", "orbitale", "tragion.l", "tragion.r"],
    reference: { kind: "band", min: -0.08, max: 0.02, tolerance: 0.06, evidence: "heuristic" },
    weight: 0.9,
    compute: chinProjection,
    overlay: (r) => {
      const pg = r.get("pogonion");
      const sn = r.get("subnasale");
      const dir = anteriorDir(r);
      const fh = frankfurtHorizontal(r);
      if (!pg || !sn || !dir || !fh) return null;
      const span = distance(sn, pg) * 3;
      const vertical = { x: -dir.y, y: dir.x };
      return {
        primitives: [
          {
            kind: "line",
            through: {
              a: { x: sn.x - vertical.x * span, y: sn.y - vertical.y * span },
              b: { x: sn.x + vertical.x * span, y: sn.y + vertical.y * span },
            },
            tone: "muted",
            dashed: true,
          },
          { kind: "segment", from: sn, to: pg },
          { kind: "line", through: fh, tone: "muted", dashed: true },
        ],
      };
    },
  },
  {
    id: "profile.eLineUpper",
    label: "Upper lip to E-line",
    abbreviation: "E-UL",
    category: "harmony.side",
    group: "Chin & lips",
    views: ["side"],
    unit: "ratio",
    formula: "(labrale superius − E-line) · anterior_unit / (pronasale → pogonion)",
    description:
      "Ricketts' aesthetic line runs from the nasal tip to the chin. Both lips normally sit slightly behind it; positive values mean a lip crossing anterior to the line.",
    interpretation: {
      low: "Upper lip well behind the E-line.",
      typical: "Slightly behind the line (typical).",
      high: "Upper lip protruding past the line.",
    },
    evidence: "established",
    source:
      "Ricketts 1957: upper lip −4 mm, lower −2 mm to the E-line (checked in the Polish baseline, Head & Face Medicine 2015); here as a share of nose-tip–pogonion length",
    sources: ["pronasale", "pogonion", "labrale.superius"],
    reference: { kind: "band", min: -0.09, max: 0.01, tolerance: 0.035, evidence: "established" },
    weight: 0.8,
    compute: (r) => {
      const line = distance(r.get("pronasale") ?? { x: 0, y: 0 }, r.get("pogonion") ?? { x: 0, y: 0 });
      const offset = anteriorOffset(r, r.get("labrale.superius"), "pronasale", "pogonion");
      return line > 1 && offset !== null ? offset / line : null;
    },
    overlay: (r) => {
      const p = r.get("pronasale");
      const pg = r.get("pogonion");
      const ls = r.get("labrale.superius");
      const li = r.get("labrale.inferius");
      const primitives: OverlayPrimitive[] = [];
      if (p && pg) primitives.push({ kind: "segment", from: p, to: pg, label: "E-line" });
      if (ls) primitives.push({ kind: "point", at: ls, label: "UL" });
      if (li) primitives.push({ kind: "point", at: li, label: "LL" });
      return { primitives, caption: "Both lips should sit just behind the E-line" };
    },
  },
  {
    id: "profile.eLineLower",
    label: "Lower lip to E-line",
    abbreviation: "E-LL",
    category: "harmony.side",
    group: "Chin & lips",
    views: ["side"],
    unit: "ratio",
    formula: "(labrale inferius − E-line) · anterior_unit / (pronasale → pogonion)",
    description: "Position of the lower lip relative to Ricketts' aesthetic line.",
    interpretation: {
      low: "Lower lip well behind the line.",
      typical: "Just behind the line.",
      high: "Lower lip protruding past the line.",
    },
    evidence: "established",
    source:
      "Ricketts 1957: lower lip −2 mm to the E-line (checked in the Polish baseline, Head & Face Medicine 2015); here as a share of nose-tip–pogonion length",
    sources: ["pronasale", "pogonion", "labrale.inferius"],
    reference: { kind: "band", min: -0.06, max: 0.03, tolerance: 0.03, evidence: "established" },
    weight: 0.7,
    compute: (r) => {
      const line = distance(r.get("pronasale") ?? { x: 0, y: 0 }, r.get("pogonion") ?? { x: 0, y: 0 });
      const offset = anteriorOffset(r, r.get("labrale.inferius"), "pronasale", "pogonion");
      return line > 1 && offset !== null ? offset / line : null;
    },
  },
  {
    id: "profile.hAngle",
    label: "Holdaway H angle",
    abbreviation: "H",
    category: "harmony.side",
    group: "Chin & lips",
    views: ["side"],
    unit: "deg",
    formula:
      "angle between the soft-tissue facial plane (nasion → pogonion) and the H-line (pogonion → labrale superius); negative when the lip lies behind the plane",
    description:
      "How far the upper lip stands in front of the facial plane, as an angle. It reads the lip against the chin, so a strong chin and a full lip can balance.",
    interpretation: {
      low: "Upper lip flat or behind the facial plane, or a very prominent chin.",
      typical: "Harmonious lip-to-chin relationship (Holdaway: about 7–15°).",
      high: "Upper lip protrusive relative to the chin.",
    },
    evidence: "established",
    source: "Holdaway 1983 (H angle); Polish baseline 7–14° (Head & Face Medicine 2015)",
    sources: ["nasion", "pogonion", "labrale.superius", "pronasale"],
    reference: { kind: "band", min: 7, max: 15, tolerance: 5, evidence: "established" },
    weight: 0.6,
    compute: (r) => {
      const n = r.get("nasion");
      const pg = r.get("pogonion");
      const ls = r.get("labrale.superius");
      const tip = r.get("pronasale");
      if (!n || !pg || !ls || !tip) return null;
      const a = { x: n.x - pg.x, y: n.y - pg.y };
      const b = { x: ls.x - pg.x, y: ls.y - pg.y };
      const la = Math.hypot(a.x, a.y);
      const lb = Math.hypot(b.x, b.y);
      if (la < 1e-6 || lb < 1e-6) return null;
      const angle = (Math.acos(Math.max(-1, Math.min(1, (a.x * b.x + a.y * b.y) / (la * lb)))) * 180) / Math.PI;
      // Which side of the facial plane the lip lies on, judged against the nose tip, which is in front of it.
      const side = (p: Point) => (p.x - pg.x) * a.y - (p.y - pg.y) * a.x;
      return side(ls) * side(tip) >= 0 ? angle : -angle;
    },
    overlay: (r) => {
      const n = r.get("nasion");
      const pg = r.get("pogonion");
      const ls = r.get("labrale.superius");
      if (!n || !pg || !ls) return null;
      return {
        primitives: [
          { kind: "segment", from: n, to: pg, tone: "muted", label: "facial plane" },
          { kind: "segment", from: pg, to: ls, label: "H-line" },
          { kind: "arc", vertex: pg, from: n, to: ls },
        ],
        caption: "Holdaway H angle: upper lip against the facial plane",
      };
    },
  },
  {
    id: "profile.zAngle",
    label: "Merrifield Z angle",
    abbreviation: "Z",
    category: "harmony.side",
    group: "Chin & lips",
    views: ["side"],
    unit: "deg",
    formula: "angle between the Frankfurt horizontal and the profile line (pogonion → the more prominent lip)",
    description:
      "Tilt of the line that touches the chin and the more prominent lip, against the Frankfurt horizontal. A smaller angle means the lips lean further forward of the chin.",
    interpretation: {
      low: "Protrusive lips, or a retruded chin.",
      typical: "Balanced lips and chin (Merrifield: about 80° ± 9).",
      high: "Retrusive lips, or a prominent chin.",
    },
    evidence: "contested",
    source: "Merrifield 1966 (Z angle). The 80° ± 9° value is quoted from textbooks, not re-checked against the paper.",
    sources: ["pogonion", "labrale.superius", "labrale.inferius", "tragion.l", "tragion.r", "orbitale"],
    reference: { kind: "band", min: 71, max: 89, tolerance: 8, evidence: "contested" },
    weight: 0.5,
    compute: (r) => {
      const pg = r.get("pogonion");
      const ls = r.get("labrale.superius");
      const li = r.get("labrale.inferius");
      const dir = anteriorDir(r);
      const up = frankfurtVertical(r);
      if (!pg || !ls || !li || !dir || !up) return null;
      const ahead = (p: Point) => (p.x - pg.x) * dir.x + (p.y - pg.y) * dir.y;
      const lip = ahead(ls) >= ahead(li) ? ls : li;
      const v = { x: lip.x - pg.x, y: lip.y - pg.y };
      const len = Math.hypot(v.x, v.y);
      if (len < 1e-6 || v.x * up.x + v.y * up.y <= 0) return null;
      return (Math.acos(Math.max(-1, Math.min(1, (v.x * dir.x + v.y * dir.y) / len))) * 180) / Math.PI;
    },
    overlay: (r) => {
      const pg = r.get("pogonion");
      const ls = r.get("labrale.superius");
      const li = r.get("labrale.inferius");
      const fh = frankfurtHorizontal(r);
      const dir = anteriorDir(r);
      if (!pg || !ls || !li || !fh || !dir) return null;
      const ahead = (p: Point) => (p.x - pg.x) * dir.x + (p.y - pg.y) * dir.y;
      const lip = ahead(ls) >= ahead(li) ? ls : li;
      return {
        primitives: [
          { kind: "line", through: fh, tone: "muted", dashed: true, label: "Frankfurt" },
          { kind: "segment", from: pg, to: lip, label: "profile line" },
        ],
        caption: "Merrifield Z angle: chin and most prominent lip against the Frankfurt horizontal",
      };
    },
  },
  {
    id: "profile.cervicomentalAngle",
    label: "Cervicomental angle",
    abbreviation: "CMA",
    category: "angularity",
    group: "Submental & neck",
    views: ["side"],
    unit: "deg",
    formula: "angle(menton, submental, cervicale)",
    description:
      "The angle under the chin between the submental plane and the anterior neck. A sharp angle correlates with a defined jawline and low submental fullness.",
    interpretation: {
      low: "Sharp cervicomental angle — very defined submental contour.",
      typical: "Defined (roughly 90–110°).",
      high: "Obtuse angle — submental fullness or a low hyoid.",
    },
    evidence: "contested",
    source:
      "Powell & Humphreys 1984 quote about 105–120°; the band here is lower and not yet reconciled (see docs/research/profile-norms.md)",
    sources: ["menton", "submental", "cervicale"],
    reference: {
      kind: "band",
      min: 90,
      max: 115,
      tolerance: 12,
      evidence: "contested",
      note: "Soft-tissue dependent and highly sensitive to head posture.",
    },
    weight: 0.8,
    compute: (r) => r.angle("menton", "submental", "cervicale"),
    overlay: (r) => {
      const m = r.get("menton");
      const sm = r.get("submental");
      const c = r.get("cervicale");
      if (!m || !sm || !c) return null;
      return {
        primitives: [
          { kind: "segment", from: m, to: sm },
          { kind: "segment", from: sm, to: c },
          { kind: "arc", vertex: sm, from: m, to: c },
        ],
      };
    },
  },
  {
    id: "profile.ramusHeight",
    label: "Ramus height / jaw length",
    abbreviation: "Rh:Jl",
    category: "angularity",
    group: "Mandible",
    views: ["side"],
    unit: "ratio",
    formula: "(condylion → gonion) / (gonion → menton)",
    description:
      "Vertical ramus length against mandibular body length. A long ramus with a short body reads as a square, tall lower face.",
    interpretation: {
      low: "Short ramus relative to the mandibular body.",
      typical: "Balanced ramus-to-body ratio.",
      high: "Long ramus, compact body.",
    },
    evidence: "contested",
    sources: ["condylion", "gonion.l", "gonion.r", "menton"],
    reference: { kind: "band", min: 0.5, max: 0.72, tolerance: 0.09, evidence: "contested" },
    weight: 0.7,
    compute: ramusRatio,
  },
  {
    id: "profile.jawLength",
    label: "Jaw length / lower face height",
    abbreviation: "Jl:LFH",
    category: "angularity",
    group: "Mandible",
    views: ["side"],
    unit: "ratio",
    formula: "(gonion → menton) / (subnasale → menton)",
    description: "Mandibular body length relative to the lower facial third.",
    interpretation: {
      low: "Short mandibular body.",
      typical: "Typical mandibular length.",
      high: "Long mandibular body.",
    },
    evidence: "heuristic",
    sources: ["gonion.l", "gonion.r", "menton", "subnasale"],
    reference: { kind: "band", min: 0.85, max: 1.12, tolerance: 0.12, evidence: "heuristic" },
    weight: 0.5,
    compute: (r) => {
      const gonion = profileSide(r, "gonion");
      const menton = r.get("menton");
      const lower = profileVerticalExtent(r, "subnasale", "menton");
      if (!gonion || !menton || !lower) return null;
      return lower > 1 ? distance(gonion, menton) / lower : null;
    },
  },
  {
    id: "profile.foreheadSlope",
    label: "Forehead slope",
    abbreviation: "Fs",
    category: "harmony.side",
    group: "Profile contour",
    views: ["side"],
    unit: "deg",
    formula: "angle between (forehead point → glabella) and the Frankfurt vertical",
    description: "Inclination of the forehead. Larger values describe a more sloped, less vertical forehead.",
    interpretation: {
      low: "Vertical forehead.",
      typical: "Slight posterior slope.",
      high: "Strongly sloping forehead.",
    },
    evidence: "heuristic",
    sources: ["forehead.side", "glabella", "tragion.l", "tragion.r", "orbitale"],
    reference: { kind: "band", min: 5, max: 20, tolerance: 8, evidence: "heuristic" },
    weight: 0.3,
    compute: (r) => {
      const f = r.get("forehead.side");
      const g = r.get("glabella");
      const dir = anteriorDir(r);
      if (!f || !g || !dir) return null;
      const vertical = { x: -dir.y, y: dir.x };
      const v = { x: g.x - f.x, y: g.y - f.y };
      const alongVertical = Math.abs(v.x * vertical.x + v.y * vertical.y);
      const alongAnterior = v.x * dir.x + v.y * dir.y;
      if (alongVertical < 1e-6) return null;
      return (Math.atan2(alongAnterior, alongVertical) * 180) / Math.PI;
    },
  },
];
