/** Vector overlay primitives produced by metric definitions and rendered over the image. */
import type { Point, Segment } from "../geometry";

export type OverlayPrimitive =
  | { kind: "point"; at: Point; label?: string; tone?: OverlayTone }
  | {
      kind: "segment";
      from: Point;
      to: Point;
      label?: string;
      tone?: OverlayTone;
      dashed?: boolean;
      /** Draw an arrowhead at the end (and optionally the start) of the segment. */
      arrow?: "end" | "start" | "both";
    }
  | { kind: "line"; through: Segment; label?: string; tone?: OverlayTone; dashed?: boolean }
  | {
      kind: "arc";
      vertex: Point;
      from: Point;
      to: Point;
      label?: string;
      /** Fraction of the shorter side used as the arc radius (0.1–0.8). Defaults to 0.34. */
      radius?: number;
      tone?: OverlayTone;
    }
  | {
      kind: "label";
      at: Point;
      text: string;
      tone?: OverlayTone;
      /** Where the text sits relative to `at`. */
      align?: "start" | "middle" | "end";
      /** Draw a dark rounded chip behind the text (default true). */
      boxed?: boolean;
    };

export type OverlayTone = "accent" | "muted" | "warn" | "manual" | "ai";

export interface MetricOverlay {
  primitives: OverlayPrimitive[];
  /** Optional caption displayed under the image when the overlay is active. */
  caption?: string;
  /** Zoom hint in image-space pixels the viewer should frame. */
  focus?: { center: Point; radius: number };
}
