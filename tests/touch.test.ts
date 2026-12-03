/**
 * Touch input on the editor canvas: which landmark a finger is on, when a contact becomes a drag,
 * and what two fingers do to the view. The canvas wires these to pointer events; the rules are here.
 */
import { describe, expect, it } from "vitest";
import {
  TOUCH_MOVE_THRESHOLD_PX,
  TOUCH_SLOP_PX,
  isTouchDrag,
  nearestWithin,
  pinchViewport,
} from "../src/domain/geometry/touch";
import { MAX_SCALE, MIN_SCALE, type Viewport } from "../src/domain/geometry/viewport";
import { plainReference, tidyBound } from "../src/domain/metrics/reference";

describe("which landmark a finger is on", () => {
  const eye = [
    { id: "endocanthion", x: 100, y: 100 },
    { id: "pupil", x: 112, y: 99 },
    { id: "exocanthion", x: 124, y: 100 },
  ];

  it("is the nearest one, not the first one within reach", () => {
    // All three are within 22 px of x = 114; a list order or a DOM order would answer "endocanthion".
    expect(nearestWithin(eye, { x: 114, y: 100 }, TOUCH_SLOP_PX)).toBe("pupil");
    expect(nearestWithin(eye, { x: 120, y: 100 }, TOUCH_SLOP_PX)).toBe("exocanthion");
    expect(nearestWithin(eye, { x: 103, y: 104 }, TOUCH_SLOP_PX)).toBe("endocanthion");
  });

  it("is none when the nearest is out of reach", () => {
    expect(nearestWithin(eye, { x: 100, y: 100 + TOUCH_SLOP_PX + 0.01 }, TOUCH_SLOP_PX)).toBeNull();
    expect(nearestWithin(eye, { x: 100, y: 100 + TOUCH_SLOP_PX }, TOUCH_SLOP_PX)).toBe("endocanthion"); // the edge is inside
    expect(nearestWithin([], { x: 0, y: 0 }, TOUCH_SLOP_PX)).toBeNull();
  });

  it("needs an exact hit decided elsewhere when the reach is zero", () => {
    // The add tool: a new point has to be able to go next to an existing one.
    expect(nearestWithin(eye, { x: 100, y: 100 }, 0)).toBeNull();
    expect(nearestWithin(eye, { x: 100, y: 100 }, -5)).toBeNull();
    expect(nearestWithin(eye, { x: 100, y: 100 }, Number.NaN)).toBeNull();
  });

  it("keeps the earlier of two at the same distance, and skips a candidate without a position", () => {
    const pair = [
      { id: "left", x: 90, y: 100 },
      { id: "right", x: 110, y: 100 },
    ];
    expect(nearestWithin(pair, { x: 100, y: 100 }, TOUCH_SLOP_PX)).toBe("left");
    expect(nearestWithin([{ id: "broken", x: Number.NaN, y: 0 }, ...pair], { x: 108, y: 100 }, TOUCH_SLOP_PX)).toBe(
      "right",
    );
  });

  it("gives a 44 px target around a marker that is about 7 px wide", () => {
    expect(TOUCH_SLOP_PX * 2).toBe(44);
  });
});

describe("when a contact becomes a drag", () => {
  it("is a tap below the threshold and a drag from it on, in any direction", () => {
    const from = { x: 50, y: 50 };
    expect(isTouchDrag(from, { x: 50, y: 50 })).toBe(false);
    expect(isTouchDrag(from, { x: 50 + TOUCH_MOVE_THRESHOLD_PX - 0.1, y: 50 })).toBe(false);
    expect(isTouchDrag(from, { x: 50 + TOUCH_MOVE_THRESHOLD_PX, y: 50 })).toBe(true);
    expect(isTouchDrag(from, { x: 50, y: 50 - TOUCH_MOVE_THRESHOLD_PX })).toBe(true);
    // 6 px across and 6 px down is 8.49 px of travel.
    expect(isTouchDrag(from, { x: 56, y: 56 })).toBe(true);
    expect(isTouchDrag(from, { x: 55, y: 55 })).toBe(false);
  });
});

describe("two fingers on the photograph", () => {
  const origin: Viewport = { scale: 1, x: 0, y: 0 };
  /** Where a point of the content is on screen, relative to the centre of the container. */
  const onScreen = (viewport: Viewport, content: { x: number; y: number }) => ({
    x: viewport.x + content.x * viewport.scale,
    y: viewport.y + content.y * viewport.scale,
  });
  /** The content under a screen point. */
  const content = (viewport: Viewport, screen: { x: number; y: number }) => ({
    x: (screen.x - viewport.x) / viewport.scale,
    y: (screen.y - viewport.y) / viewport.scale,
  });

  it("keeps under each finger what was under it: spreading zooms about the point between them", () => {
    const start = [
      { x: -40, y: 10 },
      { x: 40, y: 10 },
    ] as const;
    const now = [
      { x: -80, y: 10 },
      { x: 80, y: 10 },
    ] as const;
    const next = pinchViewport(origin, start, now);
    expect(next.scale).toBe(2);
    for (const index of [0, 1] as const) {
      const under = content(origin, start[index]);
      const at = onScreen(next, under);
      expect(at.x).toBeCloseTo(now[index].x, 9);
      expect(at.y).toBeCloseTo(now[index].y, 9);
    }
  });

  it("moves the view when both fingers move the same way, without changing the scale", () => {
    const start = [
      { x: 0, y: 0 },
      { x: 60, y: 0 },
    ] as const;
    const now = [
      { x: 25, y: -15 },
      { x: 85, y: -15 },
    ] as const;
    expect(pinchViewport({ scale: 1.5, x: 10, y: 20 }, start, now)).toEqual({ scale: 1.5, x: 35, y: 5 });
  });

  it("zooms and moves in one gesture, from a view that is already zoomed and moved", () => {
    const from: Viewport = { scale: 2, x: -30, y: 12 };
    const start = [
      { x: -20, y: -20 },
      { x: 20, y: 20 },
    ] as const;
    const now = [
      { x: -10, y: -40 },
      { x: 50, y: 20 },
    ] as const; // 1.5 times as far apart, midpoint moved by (20, -10)
    const next = pinchViewport(from, start, now);
    expect(next.scale).toBeCloseTo(3, 9);
    const under = content(from, { x: 0, y: 0 }); // what was between the fingers
    const at = onScreen(next, under);
    expect(at.x).toBeCloseTo(20, 9);
    expect(at.y).toBeCloseTo(-10, 9);
  });

  it("stops at the limits of the scale and still follows the fingers", () => {
    const wide = pinchViewport(
      origin,
      [
        { x: -5, y: 0 },
        { x: 5, y: 0 },
      ],
      [
        { x: -200, y: 0 },
        { x: 200, y: 0 },
      ],
    );
    expect(wide.scale).toBe(MAX_SCALE);
    const tight = pinchViewport(
      origin,
      [
        { x: -200, y: 0 },
        { x: 200, y: 0 },
      ],
      [
        { x: -5, y: 30 },
        { x: 5, y: 30 },
      ],
    );
    expect(tight.scale).toBe(MIN_SCALE);
    expect(tight.y).toBe(30);
  });

  it("only moves the view when the fingers started on one spot — there is no ratio to scale by", () => {
    const next = pinchViewport(
      { scale: 1.2, x: 0, y: 0 },
      [
        { x: 10, y: 10 },
        { x: 10, y: 10 },
      ],
      [
        { x: 0, y: 0 },
        { x: 60, y: 0 },
      ],
    );
    expect(next.scale).toBe(1.2);
    expect(Number.isFinite(next.x) && Number.isFinite(next.y)).toBe(true);
    expect(next).toEqual({ scale: 1.2, x: 20, y: -10 });
  });

  it("returns the view unchanged for fingers that have not moved", () => {
    const from: Viewport = { scale: 1.7, x: 4, y: -9 };
    const fingers = [
      { x: -33, y: 8 },
      { x: 41, y: -12 },
    ] as const;
    expect(pinchViewport(from, fingers, fingers)).toEqual(from);
  });
});

describe("a reference range as it was declared", () => {
  it("drops the noise of binary arithmetic and leaves a short bound alone", () => {
    // The pooled dimorphism bands: printed raw, one cell of the report was 22 characters wide and
    // pushed the page past a 320 px screen.
    expect(tidyBound(0.33999999999999997)).toBe("0.34");
    expect(tidyBound(0.5800000000000001)).toBe("0.58");
    expect(tidyBound(0.026000000000000002)).toBe("0.026");
    expect(tidyBound(0.11399999999999999)).toBe("0.114");
    expect(tidyBound(-0.04000000000000001)).toBe("-0.04");
    for (const declared of [0.3, 0.37, 1.618, 90, 115, -8, 0.012, 2.1, 0])
      expect(tidyBound(declared)).toBe(String(declared));
  });

  it("says so when a bound is absent instead of printing 'undefined'", () => {
    expect(tidyBound(undefined)).toBe("—");
    expect(tidyBound(Number.NaN)).toBe("—");
    expect(tidyBound(Number.POSITIVE_INFINITY)).toBe("—");
  });

  it("writes each kind of range the way the report always did", () => {
    expect(plainReference({ kind: "band", min: 0.3, max: 0.37, evidence: "heuristic" })).toBe("0.3–0.37");
    expect(plainReference({ kind: "band", min: 0.33999999999999997, max: 0.88, evidence: "contested" })).toBe(
      "0.34–0.88",
    );
    expect(plainReference({ kind: "minimum", min: 90, evidence: "established" })).toBe("≥ 90");
    expect(plainReference({ kind: "maximum", max: 0.1, evidence: "heuristic" })).toBe("≤ 0.1");
    expect(plainReference({ kind: "target", target: 1.618, evidence: "contested" })).toBe("≈ 1.618");
    expect(plainReference(undefined)).toBe("—");
  });
});
