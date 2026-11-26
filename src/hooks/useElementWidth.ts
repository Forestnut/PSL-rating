"use client";

import * as React from "react";

/**
 * The width an element actually has on screen, kept up to date as the layout changes.
 *
 * Charts are drawn in SVG units. A chart with a fixed coordinate width that is scaled into its
 * container also scales its text: a 640-unit chart in a 260 px panel prints 9 px labels at under
 * 4 px. Drawing in the container's own width keeps text at the size it was set in.
 *
 * `null` until the element has been measured (server render and the first client render).
 */
export const useElementWidth = <T extends Element>(): [React.RefObject<T | null>, number | null] => {
  const ref = React.useRef<T | null>(null);
  const [width, setWidth] = React.useState<number | null>(null);

  React.useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const read = () => {
      const next = Math.round(element.getBoundingClientRect().width);
      setWidth((current) => (current === next ? current : next));
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return [ref, width];
};
