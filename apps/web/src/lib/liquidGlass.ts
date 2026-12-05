/**
 * Refraction needs `backdrop-filter: url(#filter)`, which only Chromium supports. Other engines keep
 * the blur-and-saturate material, which is the same glass without the bend at the edges.
 */
export const supportsRefraction = (): boolean => {
  if (typeof navigator === "undefined" || typeof CSS === "undefined") return false;
  const brands = (navigator as Navigator & { userAgentData?: { brands: { brand: string }[] } }).userAgentData?.brands;
  const chromium = !!brands?.some((b) => /chromium/i.test(b.brand));
  return chromium && CSS.supports("backdrop-filter", "blur(1px)");
};

/** True when the person (or the system) asked for less motion. */
export const motionReduced = (): boolean => {
  if (typeof document === "undefined") return false;
  return (
    document.documentElement.dataset.reduceMotion === "true" ||
    (typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches)
  );
};
