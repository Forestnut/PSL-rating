import { useReducedMotion as useSystemReducedMotion } from "motion/react";
import { useSettingsStore } from "@/store/settings";

/**
 * True when the system asks for less motion or the in-app "Reduce animations" setting is on. Motion
 * only knows the first, and the global CSS rule only shortens CSS transitions, so every spring in the
 * app reads this instead of Motion's own hook.
 */
export const useReducedMotion = (): boolean => {
  const system = useSystemReducedMotion();
  const app = useSettingsStore((s) => s.settings.ui.reduceMotion);
  return !!system || app;
};
