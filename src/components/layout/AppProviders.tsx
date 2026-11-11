"use client";

import * as React from "react";
import { useSettingsStore } from "@/store/settings";
import { useAnalysisStore } from "@/store/analysis";
import { useUIStore } from "@/store/ui";
import { Toaster } from "@/components/ui/Overlay";
import { CommandPalette } from "./CommandPalette";
import { MetricDetailDrawer } from "./MetricDetailDrawer";

export const AppProviders = ({ children }: { children: React.ReactNode }) => {
  const hydrateSettings = useSettingsStore((s) => s.hydrate);
  const hydrateAnalysis = useAnalysisStore((s) => s.hydrate);
  const setPaletteOpen = useUIStore((s) => s.setPaletteOpen);

  React.useEffect(() => {
    hydrateSettings();
    void hydrateAnalysis();
  }, [hydrateSettings, hydrateAnalysis]);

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
