import { useIsStaff } from "@/store/auth";
import { useSettingsStore } from "@/store/settings";

/**
 * Returns true when technical diagnostics, raw exports, formulas, and advanced scoring profile
 * tools should be visible (either for staff/admin accounts or when the user enables Expert mode).
 */
export const useExpertMode = (): boolean => {
  const isStaff = useIsStaff();
  const expertMode = useSettingsStore((s) => s.settings.ui.expertMode);
  return isStaff || expertMode;
};
