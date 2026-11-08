"use client";

import { create } from "zustand";
import { DEFAULT_SETTINGS, readSettings, writeSettings, type AppSettings } from "../lib/settings";

interface SettingsState {
  settings: AppSettings;
  hydrated: boolean;
  hydrate: () => void;
  update: (recipe: (draft: AppSettings) => void) => void;
  reset: () => void;
}

const clone = (s: AppSettings): AppSettings => structuredClone(s);

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: clone(DEFAULT_SETTINGS),
  hydrated: false,
  hydrate: () => {
    if (get().hydrated) return;
    set({ settings: readSettings(), hydrated: true });
  },
  update: (recipe) => {
    const next = clone(get().settings);
    recipe(next);
    writeSettings(next);
    set({ settings: next });
  },
  reset: () => {
    const next = clone(DEFAULT_SETTINGS);
    writeSettings(next);
    set({ settings: next });
  },
}));

export const useSettings = () => useSettingsStore((s) => s.settings);
export const useHydratedSettings = () => useSettingsStore((s) => s.settings);
