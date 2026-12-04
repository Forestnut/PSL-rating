/**
 * Where to put landmark labels so that neighbouring ones do not sit on top of each other.
 *
 * Every label used to go to the upper right of its point, so landmarks that lie close together
 * (the corners of an eye, the nostril points, the lip) wrote their names over one another. Here each
 * label tries the four corners around its point — upper right, lower right, upper left, lower left —
 * and takes the first one that touches no label placed before it and no marker. Labels of the active
 * and selected points are placed first, so the one being worked on is never the one that moves. When
 * all four corners are taken the upper right is kept, as before: a label is never dropped.
 *
 * All sizes are in the same unit as the points (image pixels in the overlay).
 */
export interface LabelCandidate {
  id: string;
  x: number;
  y: number;
  text: string;
  /** Placed before the others and therefore never displaced by them. */
  priority?: boolean;
}

export interface PlacedLabel {
  id: string;
  x: number;
  y: number;
  align: "start" | "end";
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const overlaps = (a: Box, b: Box): boolean =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

export const placeLabels = (
  candidates: LabelCandidate[],
  options: { fontSize: number; markerRadius: number; gap: number },
  /** Every marker that is drawn, labelled or not: a label must not cover a neighbour's marker. */
  otherMarkers: { x: number; y: number }[] = [],
): PlacedLabel[] => {
  const { fontSize, markerRadius, gap } = options;
  const height = fontSize * 1.3;
  const markers: Box[] = [...candidates, ...otherMarkers].map((c) => ({
    left: c.x - markerRadius,
    right: c.x + markerRadius,
    top: c.y - markerRadius,
    bottom: c.y + markerRadius,
  }));
  const taken: Box[] = [];
  const result = new Map<string, PlacedLabel>();
  const ordered = [...candidates].sort((a, b) => Number(!!b.priority) - Number(!!a.priority));
  const offset = markerRadius + gap;

  for (const c of ordered) {
    const width = c.text.length * fontSize * 0.6;
    const options4: { dx: number; dy: number; align: "start" | "end" }[] = [
      { dx: offset, dy: -offset, align: "start" },
      { dx: offset, dy: offset, align: "start" },
      { dx: -offset, dy: -offset, align: "end" },
      { dx: -offset, dy: offset, align: "end" },
    ];
    let chosen: PlacedLabel | null = null;
    let chosenBox: Box | null = null;
    for (const o of options4) {
      const x = c.x + o.dx;
      const y = c.y + o.dy;
      const box: Box = {
        left: o.align === "start" ? x : x - width,
        right: o.align === "start" ? x + width : x,
        top: y - height / 2,
        bottom: y + height / 2,
      };
      if (!chosen) {
        chosen = { id: c.id, x, y, align: o.align };
        chosenBox = box; // fallback: the first corner
      }
      if (taken.some((t) => overlaps(t, box))) continue;
      if (markers.some((m) => overlaps(m, box))) continue;
      chosen = { id: c.id, x, y, align: o.align };
      chosenBox = box;
      break;
    }
    if (chosen && chosenBox) {
      result.set(c.id, chosen);
      taken.push(chosenBox);
    }
  }
  return candidates.map((c) => result.get(c.id)).filter((p): p is PlacedLabel => !!p);
};
