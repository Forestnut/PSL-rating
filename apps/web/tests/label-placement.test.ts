import { describe, expect, it } from "vitest";
import { placeLabels } from "@/lib/labelPlacement";

const options = { fontSize: 11, markerRadius: 4, gap: 4 };

describe("placeLabels", () => {
  it("keeps the upper right corner for a point with no neighbour", () => {
    const [placed] = placeLabels([{ id: "a", x: 100, y: 100, text: "ex" }], options);
    expect(placed).toMatchObject({ id: "a", x: 108, y: 92, align: "start" });
  });

  it("moves the label of a close neighbour to another corner instead of writing over it", () => {
    const placed = placeLabels(
      [
        { id: "a", x: 100, y: 100, text: "ex-R" },
        { id: "b", x: 104, y: 100, text: "en-R" },
      ],
      options,
    );
    const [a, b] = placed;
    expect(a).toMatchObject({ x: 108, y: 92, align: "start" });
    expect(b.x === a.x && b.y === a.y).toBe(false);
  });

  it("places the active point's label first, so it is the other one that moves", () => {
    const placed = placeLabels(
      [
        { id: "a", x: 100, y: 100, text: "ex-R" },
        { id: "b", x: 104, y: 100, text: "en-R", priority: true },
      ],
      options,
    );
    expect(placed.find((p) => p.id === "b")).toMatchObject({ y: 92, align: "start" });
    expect(placed.find((p) => p.id === "a")).not.toMatchObject({ y: 92, align: "start" });
  });

  it("never drops a label, even when every corner is taken", () => {
    const crowd = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, x: 100 + i, y: 100, text: "abcd" }));
    expect(placeLabels(crowd, options)).toHaveLength(12);
  });

  it("avoids the markers of points that carry no label", () => {
    // A marker sits where the upper right label of "a" would be.
    const [placed] = placeLabels([{ id: "a", x: 100, y: 100, text: "ex" }], options, [{ x: 112, y: 92 }]);
    expect(placed).not.toMatchObject({ x: 108, y: 92, align: "start" });
  });
});
