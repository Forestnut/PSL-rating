"use client";

import { create } from "zustand";
import { DEFAULT_SETTINGS, readSettings, writeSettings, type AppSettings } from "../lib/settings";

interface SettingsState {
  settings: AppSettings;
  hydrated: boolean;
  hydrate: () => void;
  update: (recipe: (draft: AppSettings) => void) => void;
  /** Replaces the whole blob (used by a backup restore). */
  replace: (next: AppSettings) => void;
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
  replace: (next) => {
    const merged = clone(next);
    writeSettings(merged);
    set({ settings: merged, hydrated: true });
  },
  reset: () => {
    const next = clone(DEFAULT_SETTINGS);
    writeSettings(next);
    set({ settings: next });
  },
}));

export const useSettings = () => useSettingsStore((s) => s.settings);
export const useHydratedSettings = () => useSettingsStore((s) => s.settings);
