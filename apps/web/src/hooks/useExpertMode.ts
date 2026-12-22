import { useSettingsStore } from "@/store/settings";

/**
 * Returns true when technical diagnostics, raw exports, formulas, and advanced scoring profile
 * tools should be visible. Controlled solely by the explicit `ui.expertMode` toggle (including
 * for staff/admin accounts, whose moderation privileges remain gated by `useIsStaff()`).
 */
export const useExpertMode = (): boolean => useSettingsStore((s) => s.settings.ui.expertMode);
