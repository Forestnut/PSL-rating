"use client";

import * as React from "react";
import { useSettingsStore } from "@/store/settings";
import { installAutosaveGuards, useAnalysisStore } from "@/store/analysis";
import { toast, useUIStore } from "@/store/ui";
import { Toaster } from "@/components/ui/Overlay";
import { CommandPalette } from "./CommandPalette";
import { MetricDetailDrawer } from "./MetricDetailDrawer";

export const AppProviders = ({ children }: { children: React.ReactNode }) => {
  const hydrateSettings = useSettingsStore((s) => s.hydrate);
  const hydrateAnalysis = useAnalysisStore((s) => s.hydrate);
  const setPaletteOpen = useUIStore((s) => s.setPaletteOpen);

  const recovered = useAnalysisStore((s) => s.recovered);

  // Pending changes are written the moment the page is hidden, reloaded or closed, and other tabs
  // are told about stored changes. Installed before start-up reads storage, so a change recovered
  // from the journal at start-up is announced as well.
  React.useEffect(() => installAutosaveGuards(), []);

  React.useEffect(() => {
    hydrateSettings();
    void hydrateAnalysis();
  }, [hydrateSettings, hydrateAnalysis]);

  // Say so when the last session ended before its final change reached the store and it was restored now.
  React.useEffect(() => {
    if (recovered.length === 0) return;
    toast.info(
      "Unsaved change restored",
      recovered.length === 1
        ? "The last edit of one analysis had not reached storage when the page closed. It has been restored."
        : `The last edits of ${recovered.length} analyses had not reached storage when the page closed. They have been restored.`
    );
  }, [recovered]);

  React.useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const isPalette = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";
      if (isPalette) {
        event.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [setPaletteOpen]);

  return (
    <>
    {children}
    <Toaster />
    <CommandPalette />
    <MetricDetailDrawer />
    </>
  );
};
